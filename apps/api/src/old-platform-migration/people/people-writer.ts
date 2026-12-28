import {
  BadRequestException,
  ServiceUnavailableException,
} from "@nestjs/common";
import type { DrizzleHandle } from "@ds/db";

import { auditContextStore } from "../../audit/audit-context.js";
import {
  withRequestAuditContext,
  type AuditedTransaction,
} from "../../audit/audit-context.tx.js";
import { isUniqueViolation } from "../../database/unique-violation.js";
import {
  IdpInvalidArgumentError,
  IdpUnavailableError,
} from "../../auth/idp/idp.types.js";
import type { PasswordlessAccounts } from "../../auth/passwordless-accounts.js";
import {
  changesOf,
  isEmpty,
  type ChangeSet,
  type Known,
} from "./people-changes.js";
import type { PersonPlan } from "./people-plan.js";
import { accountStates, isUnclaimed, writeChanges } from "./people-state.js";

/** How many failures in a row of an unreachable IdP or database stop the run. */
export const UNAVAILABLE_FAILURES_TO_STOP = 5;
/**
 * How many failures of any other one class in a row stop it: a role grant
 * refused to everyone, a missing setting. Persons refused for their own data
 * ({@link isPersonRefused}) are not among them.
 */
export const REPEATED_FAILURES_TO_STOP = 25;

/** One person whose account needs a write. */
export interface PersonTask {
  readonly person: PersonPlan;
  /** The existing account; null — to be created. */
  readonly userId: string | null;
  /**
   * The account misses its role grant and its `Registered` row:
   * `made` — an earlier run committed its rows; `unclaimed` — nobody's yet, the
   * earlier run stopped at the IdP.
   */
  readonly unfinished: "made" | "unclaimed" | null;
}

export interface PersonResult {
  readonly userId: string;
  /** The IdP id of the account. */
  readonly sub: string;
  /** `closed` — the account was deactivated or retired after the plan; nothing is written. */
  readonly outcome: "created" | "updated" | "unchanged" | "closed";
  readonly changes: ChangeSet;
  /** The create call met the IdP user an interrupted run left without a `users` row or with a bare one. */
  readonly foundAtIdp: boolean;
  /** The grant and the ledger row of an earlier, interrupted create were made good. */
  readonly finished: boolean;
}

/** Somebody registered at the account between the plan and the write; the next run plans it anew. */
export class AccountClaimed extends Error {}

/** The per-person writes of the people import, each in one audited account transaction. */
export class PeopleWriter {
  constructor(
    private readonly db: DrizzleHandle["db"],
    private readonly accounts: Pick<
      PasswordlessAccounts,
      "createPasswordlessAccount" | "completePasswordlessAccount"
    >,
    private readonly known: Known,
    private readonly subOf: (userId: string) => string,
  ) {}

  write(task: PersonTask): Promise<PersonResult> {
    return auditContextStore.run({ actorSub: null, source: "migration" }, () =>
      task.userId === null
        ? this.create(task.person)
        : this.fill(task.person, task.userId, task.unfinished),
    );
  }

  private async create(person: PersonPlan): Promise<PersonResult> {
    let changes!: ChangeSet;
    const account = await this.accounts.createPasswordlessAccount(
      {
        email: person.email!,
        ...(person.name?.surname ? { surname: person.name.surname } : {}),
        ...(person.name?.given ? { firstName: person.name.given } : {}),
        consent: [],
      },
      async (tx, userId, alreadyExisted) => {
        const state = await locked(tx, userId);
        // A found user nobody claimed is what an earlier run left at the IdP.
        // Any other came after the plan: the matcher never judged it, and its
        // e-mail may be unverified.
        if (alreadyExisted && !(await isUnclaimed(tx, userId)))
          throw new AccountClaimed();
        changes = changesOf(person, state, this.known, !alreadyExisted);
        await writeChanges(tx, userId, person, changes, true);
      },
    );
    const found = account.alreadyExisted;
    if (found) await this.accounts.completePasswordlessAccount(account.sub, []);
    return {
      userId: account.userId,
      sub: account.sub,
      outcome: found ? "updated" : "created",
      changes,
      foundAtIdp: found,
      finished: found,
    };
  }

  private async fill(
    person: PersonPlan,
    userId: string,
    unfinished: PersonTask["unfinished"],
  ): Promise<PersonResult> {
    const { changes, closed } = await withRequestAuditContext(
      this.db,
      async (tx) => {
        const state = await locked(tx, userId);
        const changes = changesOf(person, state, this.known);
        if (state.closed) return { changes, closed: true };
        if (unfinished === "unclaimed" && !(await isUnclaimed(tx, userId)))
          throw new AccountClaimed();
        await writeChanges(
          tx,
          userId,
          person,
          changes,
          unfinished === "unclaimed",
        );
        return { changes, closed: false };
      },
    ).catch((err: unknown) => {
      // As the create path maps it: rolled back, a conflict of this person's data.
      throw isUniqueViolation(err)
        ? new BadRequestException("unique violation", { cause: err })
        : err;
    });
    if (closed)
      return {
        userId,
        sub: this.subOf(userId),
        outcome: "closed",
        changes,
        foundAtIdp: false,
        finished: false,
      };
    if (unfinished !== null)
      await this.accounts.completePasswordlessAccount(this.subOf(userId), []);
    return {
      userId,
      sub: this.subOf(userId),
      outcome:
        unfinished !== null || !isEmpty(changes) ? "updated" : "unchanged",
      changes,
      foundAtIdp: false,
      finished: unfinished !== null,
    };
  }
}

/**
 * The account as it stands, its `users` row locked until the transaction ends:
 * the bulk read may be minutes old, so the set is computed again over this.
 */
const locked = async (tx: AuditedTransaction, userId: string) =>
  (await accountStates(tx, [userId], { lock: true })).get(userId)!;

// ── failures ──────────────────────────────────────────────────────────────────

/** `err` and what it wraps; drizzle wraps the driver error. */
function chain(err: unknown): unknown[] {
  const out: unknown[] = [];
  let e = err;
  while (e != null && out.length < 5) {
    out.push(e);
    e = (e as { cause?: unknown }).cause;
  }
  return out;
}
const codeOf = (e: unknown) => {
  const code = (e as { code?: unknown }).code;
  return typeof code === "string" && /^[A-Z0-9_]{5,30}$/.test(code)
    ? code
    : null;
};

/** The error class and the driver code; never a message — one can echo a value. */
export function failureClass(err: unknown): string {
  const name = err instanceof Error ? err.constructor.name : "unknown";
  const code = chain(err)
    .map(codeOf)
    .find((c) => c !== null);
  return code == null ? name : `${name}:${code}`;
}

/**
 * This one person's data was refused and no row was written for them: the IdP
 * found the request invalid, or a unique value is taken. Both reach the import
 * as `BadRequestException`. A failure after the account's transaction (the
 * grant, the ledger row) is never one, and neither is an IdP 4xx that is about
 * the caller: a rejected token (401, 403), a wrong address (404), a limit (429).
 */
export function isPersonRefused(err: unknown): boolean {
  if (!(err instanceof BadRequestException)) return false;
  const refusal = chain(err).find((e) => e instanceof IdpInvalidArgumentError);
  return [undefined, 400, 422].includes(refusal?.status);
}

const DOWN_CODE =
  /^(08...|57P0.|53300|ECONN[A-Z]+|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|EPIPE|EHOSTUNREACH|ENETUNREACH|UND_ERR_[A-Z_]+)$/;
const DOWN_MESSAGE =
  /fetch failed|HTTP 5\d\d|timeout exceeded when trying to connect|Connection terminated/;

/** The IdP or the database cannot be reached, as opposed to a person it refuses. */
export function isUnavailable(err: unknown): boolean {
  return chain(err).some(
    (e) =>
      e instanceof ServiceUnavailableException ||
      e instanceof IdpUnavailableError ||
      DOWN_CODE.test(codeOf(e) ?? "") ||
      (e instanceof Error && DOWN_MESSAGE.test(e.message)),
  );
}
