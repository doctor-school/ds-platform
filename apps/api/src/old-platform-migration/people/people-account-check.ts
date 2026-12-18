import {
  IdpInvalidArgumentError,
  type IdpClient,
} from "../../auth/idp/idp.types.js";
import { sorted } from "./people-report.js";
import { failureClass } from "./people-writer.js";
import { PeopleRefusal } from "./source-records.js";

/** An account the import made or owns, under the IdP id its `users` row holds. */
export interface ImportedAccount {
  readonly userId: string;
  readonly sub: string;
}

/** What the IdP needs to make the user again, from the account's `users` row. */
export interface AccountIdentity {
  readonly email: string | null;
  readonly firstName: string | null;
  readonly surname: string | null;
}

export interface AccountCheckReport {
  /** Accounts looked up at the IdP by their id. */
  readonly checked: number;
  /** Of them, the ones the IdP did not list on any read: the IdP made the user and lost it from its search. */
  readonly missing: number;
  /** Of `missing`: deleted at the IdP, made again, rebound, completed and found. */
  readonly repaired: number;
  /** Of `missing`: deleted at the IdP before this run; left as they are (#4904). */
  readonly removed: number;
  /** Of `missing`: the repair failed; `failures` says at which step. */
  readonly notRepaired: number;
  readonly failures: Readonly<Record<string, number>>;
}

export interface AccountRestoreReport {
  readonly restored: boolean;
  /** The step that failed and its error class; null once restored. */
  readonly failure: string | null;
}

/**
 * An account a repair or a restore did not bring back whole. A later check
 * cannot tell it from one deleted on purpose, so the run that did it names it,
 * with what mends it: `restore` — the account holds its old, deleted user;
 * `check` — the account holds another user, and the IdP was not seen to list it;
 * `unknown` — the delete got no answer, so the user may be lost still, deleted
 * by this run, or removed on purpose before it: the IdP's events tell;
 * `taken` — a user at the IdP holds the address, and it may be one the person
 * made; `leftover` — the user this run made could not be deleted again.
 */
export interface HalfDoneRepair {
  readonly userId: string;
  readonly next: "restore" | "check" | "unknown" | "taken" | "leftover";
}

export interface AccountCheckDeps {
  readonly idp: Pick<
    IdpClient,
    "listUsersBySub" | "deleteUser" | "createUser" | "getUserOrThrow"
  >;
  readonly identity: (userId: string) => Promise<AccountIdentity | null>;
  /**
   * Point the account at `newSub` and open it again, only while it still holds
   * `oldSub`; false — it no longer does, nothing written.
   */
  readonly rebind: (
    userId: string,
    oldSub: string,
    newSub: string,
  ) => Promise<boolean>;
  /** The project-role grant and the `Registered` ledger row of the new IdP user. */
  readonly complete: (sub: string) => Promise<void>;
  /** Told before the repair's delete: the only trace of it if the process dies there. */
  readonly deleting: (userId: string) => void;
  /** Told at once, before the next account: the operator's only trace of it. */
  readonly halfDone: (repair: HalfDoneRepair) => void;
  /** The waits before each re-read of the accounts still missing, in ms. */
  readonly waits: readonly number[];
  readonly sleep: (ms: number) => Promise<void>;
  /** More confirmed misses than this is a search fault, not lost accounts: nothing is deleted. */
  readonly repairLimit: number;
  /** Non-null once the run lock is lost: no further delete. */
  readonly interrupted: () => string | null;
}

/**
 * The proven loss is 2 accounts in 144,690 creates: more misses than this at
 * once says the IdP search is failing, and a repair would delete real users.
 */
export const ACCOUNT_REPAIR_LIMIT = 10;

/**
 * The IdP search can trail a create by seconds: the first re-read waits 30 s,
 * three more follow over about two minutes.
 */
export const ACCOUNT_CHECK_WAITS: readonly number[] = [
  30_000, 30_000, 45_000, 45_000,
];

/** Under the IdP's page of 1000 users a search returns. */
export const ACCOUNT_CHECK_BATCH = 500;

class RepairFailed extends Error {
  constructor(
    readonly reason: string,
    /** Set once the account's old IdP user is, or may be, gone: what mends the account. */
    readonly next: HalfDoneRepair["next"] | null = null,
  ) {
    super(reason);
  }
}

/**
 * #4894 — Zitadel can make a user (its id answered to the create) and leave it
 * out of its users projection when two creates overlap: it is then absent from
 * every search, so nobody can sign in with it and the account sweep closes its
 * `users` row. Only the creation event fills that row, so no later write mends
 * it. Look every account up again by its id; a user still absent after the
 * re-reads is deleted at the IdP and made again from the same address and
 * name, and the account is pointed at the new id and opened again.
 *
 * #4904 — only a delete the IdP accepts proves the loss. A user that is not
 * there to delete was removed on purpose, by staff or at the person's own
 * request: it is counted and never made again.
 *
 * A search that fails for many users at once (a projection rebuild, a narrowed
 * permission filter) answers 200 with rows left out, like a lost user. Like the
 * account sweep on an incomplete listing (#4447), the repair then refuses and
 * deletes nothing: more misses than `repairLimit`, or a batch of the first read
 * that listed none of its accounts.
 */
export async function checkImportedAccounts(
  deps: AccountCheckDeps,
  accounts: readonly ImportedAccount[],
): Promise<AccountCheckReport> {
  const first = await unlisted(deps, accounts);
  const missing = await stillMissing(deps, first.missing);
  const failures = new Map<string, number>();
  const refusal =
    missing.length > deps.repairLimit
      ? "refused:over-limit"
      : first.emptyBatch && missing.length > 0
        ? "refused:empty-batch"
        : null;
  if (refusal !== null) failures.set(refusal, missing.length);
  let repaired = 0;
  let removed = 0;
  for (const account of refusal === null ? missing : []) {
    if (deps.interrupted() !== null) {
      failures.set(
        "refused:lock-lost",
        (failures.get("refused:lock-lost") ?? 0) + 1,
      );
      continue;
    }
    try {
      if ((await repair(deps, account)) === "removed") removed++;
      else repaired++;
    } catch (err) {
      const name = failed(deps, account, err);
      failures.set(name, (failures.get(name) ?? 0) + 1);
    }
  }
  return {
    checked: accounts.length,
    missing: missing.length,
    repaired,
    removed,
    notRepaired: missing.length - repaired - removed,
    failures: sorted(failures),
  };
}

/**
 * #4904 — bring back the one account the operator names: the steps of the
 * repair after its delete. It deletes no user of the account, so a user the
 * IdP has and does not list keeps its address and the create is refused.
 */
export async function restoreImportedAccount(
  deps: AccountCheckDeps,
  account: ImportedAccount,
): Promise<AccountRestoreReport> {
  if ((await unlisted(deps, [account])).missing.length === 0)
    throw new PeopleRefusal(
      "the IdP lists this account's user: there is nothing to restore",
    );
  try {
    await remake(deps, account, await identityOf(deps, account));
    return { restored: true, failure: null };
  } catch (err) {
    return { restored: false, failure: failed(deps, account, err) };
  }
}

/** The reason to count; a half-done repair is told first. */
function failed(
  deps: AccountCheckDeps,
  account: ImportedAccount,
  err: unknown,
): string {
  if (!(err instanceof RepairFailed)) return `repair:${failureClass(err)}`;
  if (err.next !== null)
    deps.halfDone({ userId: account.userId, next: err.next });
  return err.reason;
}

/** Of the accounts a read did not list, the ones no re-read after a wait lists either. */
async function stillMissing(
  deps: AccountCheckDeps,
  unlistedOnce: readonly ImportedAccount[],
): Promise<ImportedAccount[]> {
  let missing = [...unlistedOnce];
  for (const wait of deps.waits) {
    if (missing.length === 0) break;
    await deps.sleep(wait);
    missing = (await unlisted(deps, missing)).missing;
  }
  return missing;
}

/**
 * One read. `emptyBatch` — a batch of two or more accounts listed none: a
 * search fault, never a loss. A lone account unlisted is the loss itself, so a
 * batch of one does not count; the repair limit bounds it.
 */
async function unlisted(
  deps: AccountCheckDeps,
  accounts: readonly ImportedAccount[],
): Promise<{ missing: ImportedAccount[]; emptyBatch: boolean }> {
  const found = new Set<string>();
  let emptyBatch = false;
  for (let i = 0; i < accounts.length; i += ACCOUNT_CHECK_BATCH) {
    const subs = accounts.slice(i, i + ACCOUNT_CHECK_BATCH).map((a) => a.sub);
    const listed = await deps.idp.listUsersBySub(subs);
    if (listed.length === 0 && subs.length > 1) emptyBatch = true;
    for (const user of listed) found.add(user.sub);
  }
  return { missing: accounts.filter((a) => !found.has(a.sub)), emptyBatch };
}

/** One step of a repair; its failure carries the step's name and `next`. */
async function step<T>(
  name: string,
  fn: () => Promise<T>,
  next: HalfDoneRepair["next"] | null = null,
): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    throw err instanceof RepairFailed
      ? err
      : new RepairFailed(`${name}:${failureClass(err)}`, next);
  }
}

async function identityOf(
  deps: AccountCheckDeps,
  account: ImportedAccount,
): Promise<AccountIdentity & { readonly email: string }> {
  const identity = await step("identity", () => deps.identity(account.userId));
  if (identity === null) throw new RepairFailed("identity:gone");
  if (identity.email === null) throw new RepairFailed("identity:no-email");
  return { ...identity, email: identity.email };
}

/**
 * False — the user was removed at the IdP before: the delete answers 404 and
 * the read by id finds nobody either. A 404 for a user the read finds is a
 * refused delete.
 */
async function deleteAtIdp(
  deps: AccountCheckDeps,
  sub: string,
): Promise<boolean> {
  try {
    await deps.idp.deleteUser(sub);
    return true;
  } catch (err) {
    const refused = err instanceof IdpInvalidArgumentError;
    if (
      refused &&
      err.status === 404 &&
      (await step("read", () => deps.idp.getUserOrThrow(sub))) === null
    )
      return false;
    // Not a refusal: the IdP may have deleted the user and not answered.
    throw new RepairFailed(
      `delete:${failureClass(err)}`,
      refused ? null : "unknown",
    );
  }
}

async function repair(
  deps: AccountCheckDeps,
  account: ImportedAccount,
): Promise<"repaired" | "removed"> {
  // Before the delete: a lost account with no address could not be made again.
  // A removed account with none fails here too: the read by id misses a lost
  // user just as it misses a removed one, so only the delete tells them apart.
  const identity = await identityOf(deps, account);
  deps.deleting(account.userId);
  if (!(await deleteAtIdp(deps, account.sub))) return "removed";
  await remake(deps, account, identity);
  return "repaired";
}

/**
 * Make the user again and bind the account to it. The account is bound last:
 * until then a failure leaves its row on the old id and deletes the user made
 * here, the one state the restore starts from.
 */
async function remake(
  deps: AccountCheckDeps,
  account: ImportedAccount,
  identity: AccountIdentity & { readonly email: string },
): Promise<void> {
  // The same create the import made: both name parts or the IdP's placeholder.
  const created = await step(
    "create",
    () =>
      deps.idp.createUser({
        email: identity.email,
        credential: "none",
        ...(identity.firstName && identity.surname
          ? {
              profile: {
                givenName: identity.firstName,
                familyName: identity.surname,
              },
            }
          : {}),
      }),
    "restore",
  );
  if (created.alreadyExisted || created.sub === "")
    throw new RepairFailed("create:already-exists", "taken");
  try {
    await step("complete", () => deps.complete(created.sub), "restore");
    const rebound = await step(
      "rebind",
      () => deps.rebind(account.userId, account.sub, created.sub),
      "restore",
    );
    if (!rebound) throw new RepairFailed("rebind:changed", "check");
  } catch (err) {
    if (!(err instanceof RepairFailed)) throw err;
    await step(
      `${err.reason}+undo`,
      () => deps.idp.deleteUser(created.sub),
      "leftover",
    );
    throw err;
  }
  const lost = await step(
    "recheck",
    async () => {
      const made = [{ userId: account.userId, sub: created.sub }];
      return stillMissing(deps, (await unlisted(deps, made)).missing);
    },
    "check",
  );
  if (lost.length > 0) throw new RepairFailed("recheck:missing", "check");
}
