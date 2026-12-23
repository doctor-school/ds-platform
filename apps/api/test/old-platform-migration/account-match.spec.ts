import { describe, expect, it } from "vitest";

import {
  accountMatcher,
  type AccountRows,
} from "../../src/old-platform-migration/account-match.js";

/** #4613 — the address and old-user resolution; every value is made up. */
const user = (id: string, email: string | null = null, open = true) => ({
  id,
  email,
  open,
});
const matcher = (
  over: Partial<Omit<AccountRows, "survivor">> & {
    merged?: Record<string, string>;
  },
) =>
  accountMatcher({
    users: [],
    contacts: [],
    sources: new Map(),
    ...over,
    survivor: (id) => over.merged?.[id] ?? id,
  });
const reason = (why: string) => ({ accountId: null, reason: why });

describe("#4613 account match", () => {
  it("#4613: an address leads to the account that signs in with it, whatever its case and spaces; a contact of another account gives way", () => {
    const m = matcher({
      users: [user("a", "One@x.example"), user("b")],
      contacts: [{ userId: "b", value: "one@x.example" }],
    });
    expect(m.byAddress("  ONE@X.example ")).toEqual({
      accountId: "a",
      via: "email",
    });
  });

  it("#4613: a contact of one open account leads to it; of two, the address is shared; of two merged into one, it is not", () => {
    const rows = {
      users: [user("a"), user("b")],
      contacts: [
        { userId: "a", value: "one@x.example" },
        { userId: "a", value: "two@x.example" },
        { userId: "b", value: "two@x.example" },
      ],
    };
    expect(matcher(rows).byAddress("one@x.example")).toEqual({
      accountId: "a",
      via: "contact",
    });
    expect(matcher(rows).byAddress("two@x.example")).toEqual(
      reason("address-shared"),
    );
    expect(
      matcher({ ...rows, merged: { b: "a" } }).byAddress("two@x.example"),
    ).toEqual({ accountId: "a", via: "contact" });
  });

  it("#4613: a merged account leads to the survivor; a closed one with no survivor is erased; no holder is unknown", () => {
    const users = [
      user("old", "old@x.example", false),
      user("new", "new@x.example"),
      user("gone", "gone@x.example", false),
    ];
    const contacts = [{ userId: "gone", value: "gone.too@x.example" }];
    const m = matcher({ users, contacts, merged: { old: "new" } });
    expect(m.byAddress("old@x.example")).toEqual({
      accountId: "new",
      via: "email",
    });
    expect(m.byAddress("gone@x.example")).toEqual(reason("account-erased"));
    expect(m.byAddress("gone.too@x.example")).toEqual(reason("account-erased"));
    expect(m.byAddress("nobody@x.example")).toEqual(reason("account-unknown"));
  });

  it("#4613: the address of a closed account never leads to another person who holds it as a contact", () => {
    const users = [user("gone", "gone@x.example", false), user("a"), user("b")];
    const contacts = [
      { userId: "a", value: "gone@x.example" },
      { userId: "gone", value: "one@x.example" },
      { userId: "a", value: "one@x.example" },
      { userId: "gone", value: "two@x.example" },
      { userId: "a", value: "two@x.example" },
      { userId: "b", value: "two@x.example" },
    ];
    for (const rows of [contacts, [...contacts].reverse()]) {
      const m = matcher({ users, contacts: rows });
      for (const { value } of contacts)
        expect(m.byAddress(value)).toEqual(reason("account-erased"));
    }
  });

  it("#4613: a closed and an open account with one sign-in e-mail: the open one, in either row order", () => {
    const users = [
      user("gone", "One@x.example", false),
      user("a", "one@x.example"),
    ];
    for (const rows of [users, [...users].reverse()])
      expect(matcher({ users: rows }).byAddress("one@x.example")).toEqual({
        accountId: "a",
        via: "email",
      });
  });

  it("#4613: an empty value, a label and two addresses in one cell are no address", () => {
    const m = matcher({ users: [user("a", "one@x.example")] });
    for (const value of [
      "",
      "  ",
      "admin",
      "one@x.example, two@x.example",
      "one@x.example;two@x.example",
    ])
      expect(m.byAddress(value)).toEqual(reason("no-address"));
  });

  it("#4613: an old user leads to its account through the crosswalk and the merges", () => {
    const m = matcher({
      users: [user("old", null, false), user("new"), user("gone", null, false)],
      sources: new Map([
        ["w1", "old"],
        ["w2", "gone"],
        ["w3", "absent"],
      ]),
      merged: { old: "new" },
    });
    expect(m.byOldUser("w1")).toEqual({ accountId: "new", via: "source" });
    expect(m.byOldUser("w2")).toEqual(reason("account-erased"));
    expect(m.byOldUser("w3")).toEqual(reason("account-unknown"));
    expect(m.byOldUser("w4")).toEqual(reason("account-unknown"));
  });
});
