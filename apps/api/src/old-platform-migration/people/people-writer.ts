import { ServiceUnavailableException } from "@nestjs/common";
import type { DrizzleHandle } from "@ds/db";

import { auditContextStore } from "../../audit/audit-context.js";
import {
  withRequestAuditContext,
  type AuditedTransaction,
} from "../../audit/audit-context.tx.js";
import type { AuthService } from "../../auth/auth.service.js";
import { IdpUnavailableError } from "../../auth/idp/idp.types.js";
import {
  changesOf,
  isEmpty,
  type ChangeSet,
  type Trace,
} from "./people-changes.js";
import type { PersonPlan } from "./people-plan.js";
import { accountStates, isUnclaimed, writeChanges } from "./people-state.js";

/** How many failures of the IdP or the database in a row stop the run. */
export const UNAVAILABLE_FAILURES_TO_STOP = 5;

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
  readonly outcome: "created" | "updated" | "unchanged";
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
    private readonly auth: Pick<
      AuthService,
      "createPasswordlessAccount" | "completePasswordlessAccount"
    >,
    private readonly traces: ReadonlyMap<string, Trace>,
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
    const account = await this.auth.createPasswordlessAccount(
      {
        email: person.email!,
        ...(person.name?.surname ? { surname: person.name.surname } : {}),
        ...(person.name?.given ? { firstName: person.name.given } : {}),
        consent: [],
      },
      async (tx, userId, alreadyExisted) => {
        // A found user nobody claimed is what an earlier run left at the IdP.
        // Any other came after the plan: the matcher never judged it, and its
        // e-mail may be unverified.
        if (alreadyExisted && !(await isUnclaimed(tx, userId)))
          throw new AccountClaimed();
        changes = await this.change(tx, person, userId, true);
      },
    );
    const found = account.alreadyExisted;
    if (found) await this.auth.completePasswordlessAccount(account.sub, []);
    return {
      userId: account.userId,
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
    const changes = await withRequestAuditContext(this.db, async (tx) => {
      if (unfinished === "unclaimed" && !(await isUnclaimed(tx, userId)))
        throw new AccountClaimed();
      return this.change(tx, person, userId, unfinished === "unclaimed");
    });
    if (unfinished !== null)
      await this.auth.completePasswordlessAccount(this.subOf(userId), []);
    return {
      userId,
      outcome:
        unfinished !== null || !isEmpty(changes) ? "updated" : "unchanged",
      changes,
      foundAtIdp: false,
      finished: unfinished !== null,
    };
  }

  /** The set is computed again over the locked row: the bulk read may be minutes old. */
  private async change(
    tx: AuditedTransaction,
    person: PersonPlan,
    userId: string,
    made: boolean,
  ): Promise<ChangeSet> {
    const state = (await accountStates(tx, [userId], { lock: true })).get(
      userId,
    )!;
    const changes = changesOf(person, state, this.traces);
    await writeChanges(tx, userId, person, changes, made);
    return changes;
  }
}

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
