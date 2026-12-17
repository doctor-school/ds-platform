import type { IdpClient } from "../../auth/idp/idp.types.js";
import { sorted } from "./people-report.js";
import { failureClass } from "./people-writer.js";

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
  /** Of `missing`: the repair failed; `failures` says at which step. */
  readonly notRepaired: number;
  readonly failures: Readonly<Record<string, number>>;
}

export interface AccountCheckDeps {
  readonly idp: Pick<IdpClient, "listUsersBySub" | "deleteUser" | "createUser">;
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
  /** The waits before each re-read of the accounts still missing, in ms. */
  readonly waits: readonly number[];
  readonly sleep: (ms: number) => Promise<void>;
}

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
  constructor(readonly reason: string) {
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
 */
export async function checkImportedAccounts(
  deps: AccountCheckDeps,
  accounts: readonly ImportedAccount[],
): Promise<AccountCheckReport> {
  const missing = await stillMissing(deps, accounts);
  const failures = new Map<string, number>();
  let repaired = 0;
  for (const account of missing)
    try {
      await repair(deps, account);
      repaired++;
    } catch (err) {
      const name =
        err instanceof RepairFailed
          ? err.reason
          : `repair:${failureClass(err)}`;
      failures.set(name, (failures.get(name) ?? 0) + 1);
    }
  return {
    checked: accounts.length,
    missing: missing.length,
    repaired,
    notRepaired: missing.length - repaired,
    failures: sorted(failures),
  };
}

/** The accounts the IdP lists on no read, the first and every re-read after a wait. */
async function stillMissing(
  deps: AccountCheckDeps,
  accounts: readonly ImportedAccount[],
): Promise<ImportedAccount[]> {
  let missing = await unlisted(deps, accounts);
  for (const wait of deps.waits) {
    if (missing.length === 0) break;
    await deps.sleep(wait);
    missing = await unlisted(deps, missing);
  }
  return missing;
}

async function unlisted(
  deps: AccountCheckDeps,
  accounts: readonly ImportedAccount[],
): Promise<ImportedAccount[]> {
  const found = new Set<string>();
  for (let i = 0; i < accounts.length; i += ACCOUNT_CHECK_BATCH) {
    const subs = accounts.slice(i, i + ACCOUNT_CHECK_BATCH).map((a) => a.sub);
    for (const user of await deps.idp.listUsersBySub(subs)) found.add(user.sub);
  }
  return accounts.filter((a) => !found.has(a.sub));
}

async function repair(
  deps: AccountCheckDeps,
  account: ImportedAccount,
): Promise<void> {
  const step = async <T>(name: string, fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (err) {
      throw err instanceof RepairFailed
        ? err
        : new RepairFailed(`${name}:${failureClass(err)}`);
    }
  };
  const identity = await step("identity", () => deps.identity(account.userId));
  if (identity === null) throw new RepairFailed("identity:gone");
  if (identity.email === null) throw new RepairFailed("identity:no-email");
  const email = identity.email;
  await step("delete", () => deps.idp.deleteUser(account.sub));
  // The same create the import made: both name parts or the IdP's placeholder.
  const created = await step("create", () =>
    deps.idp.createUser({
      email,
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
  );
  if (created.alreadyExisted || created.sub === "")
    throw new RepairFailed("create:already-exists");
  const rebound = await step("rebind", () =>
    deps.rebind(account.userId, account.sub, created.sub),
  );
  if (!rebound) throw new RepairFailed("rebind:changed");
  await step("complete", () => deps.complete(created.sub));
  const lost = await step("recheck", () =>
    stillMissing(deps, [{ userId: account.userId, sub: created.sub }]),
  );
  if (lost.length > 0) throw new RepairFailed("recheck:missing");
}
