import type pg from "pg";

import { email, emailKey } from "./cleansing/value-rules.js";
import { mergeSurvivors } from "./merge-survivors.js";

/** Why a source record leads to no account. */
export const NO_ACCOUNT = [
  /** Empty, or not one address. */
  "no-address",
  /** Several open accounts hold the address as a contact. */
  "address-shared",
  "account-unknown",
  /** A closed account (retired or deactivated, no merge leads on) holds it. */
  "account-erased",
] as const;
export type NoAccount = (typeof NO_ACCOUNT)[number];

export type AccountMatch =
  | {
      readonly accountId: string;
      readonly via: "email" | "contact" | "source";
    }
  | { readonly accountId: null; readonly reason: NoAccount };

export interface AccountRows {
  readonly users: readonly {
    readonly id: string;
    readonly email: string | null;
    /** `record_status = 'active'` and not deactivated at the IdP. */
    readonly open: boolean;
  }[];
  /** The e-mail contacts. */
  readonly contacts: readonly {
    readonly userId: string;
    readonly value: string;
  }[];
  /** Old user id → the account the people import made of it. */
  readonly sources: ReadonlyMap<string, string>;
  /** The account that stands now for one that was merged. */
  readonly survivor: (id: string) => string;
}

export interface AccountMatcher {
  /**
   * The open account whose sign-in e-mail the address is, else the only
   * account that holds it as a contact. Merges are followed first, so two
   * holders merged into one account are one. The address of a closed account
   * leads to nobody: never to another person who holds it too.
   */
  readonly byAddress: (value: string) => AccountMatch;
  /** The account an old user became. */
  readonly byOldUser: (sourceId: string) => AccountMatch;
}

const none = (reason: NoAccount): AccountMatch => ({ accountId: null, reason });

/** Pure: the one address and old-user resolution of the letters and the requests. */
export function accountMatcher(rows: AccountRows): AccountMatcher {
  const open = new Map(rows.users.map((u) => [u.id, u.open]));
  const primary = new Map<string, string>();
  for (const u of rows.users) {
    if (u.email === null) continue;
    const key = emailKey(u.email);
    const held = primary.get(key);
    // An open account wins over a closed one, whatever the order of the rows.
    if (held === undefined || open.get(held) !== true)
      primary.set(key, rows.survivor(u.id));
  }
  const contacts = new Map<string, Set<string>>();
  for (const c of rows.contacts) {
    const key = emailKey(c.value);
    contacts.set(
      key,
      (contacts.get(key) ?? new Set()).add(rows.survivor(c.userId)),
    );
  }
  return {
    byAddress: (value) => {
      const address = email(value).result;
      if (address === "") return none("no-address");
      const own = primary.get(address);
      if (own !== undefined)
        return open.get(own) === true
          ? { accountId: own, via: "email" }
          : none("account-erased");
      const holders = [...(contacts.get(address) ?? [])];
      if (holders.length === 0) return none("account-unknown");
      if (holders.some((id) => open.get(id) !== true))
        return none("account-erased");
      return holders.length === 1
        ? { accountId: holders[0]!, via: "contact" }
        : none("address-shared");
    },
    byOldUser: (sourceId) => {
      const target = rows.sources.get(sourceId);
      const id = target === undefined ? undefined : rows.survivor(target);
      const state = id === undefined ? undefined : open.get(id);
      if (id === undefined || state === undefined)
        return none("account-unknown");
      return state ? { accountId: id, via: "source" } : none("account-erased");
    },
  };
}

/** Whole-table reads; the join is made in memory. */
export async function readAccountRows(
  client: pg.ClientBase,
): Promise<Omit<AccountRows, "sources">> {
  const survivor = await mergeSurvivors(client, "person");
  const users = await client.query<AccountRows["users"][number]>(
    `SELECT id, email::text AS email,
            (record_status = 'active' AND deactivated_at IS NULL) AS open
       FROM users`,
  );
  const contacts = await client.query<AccountRows["contacts"][number]>(
    `SELECT user_id AS "userId", value FROM user_contacts WHERE kind = 'email'`,
  );
  return { users: users.rows, contacts: contacts.rows, survivor };
}

/** The old users of one table → the accounts the people import made of them. */
export async function readOldUsers(
  client: pg.ClientBase,
  oldUsers: {
    readonly system: "bubble" | "directual";
    readonly entity: string;
  },
): Promise<AccountRows["sources"]> {
  const { rows } = await client.query<{ source: string; target: string }>(
    `SELECT source_id AS source, target_id AS target
       FROM migration_crosswalk
      WHERE source_system = $1 AND source_entity = $2 AND target_table = 'users'`,
    [oldUsers.system, oldUsers.entity],
  );
  return new Map(rows.map((r) => [r.source, r.target]));
}

export async function readAccountMatcher(
  client: pg.ClientBase,
  oldUsers: Parameters<typeof readOldUsers>[1],
): Promise<AccountMatcher> {
  return accountMatcher({
    ...(await readAccountRows(client)),
    sources: await readOldUsers(client, oldUsers),
  });
}
