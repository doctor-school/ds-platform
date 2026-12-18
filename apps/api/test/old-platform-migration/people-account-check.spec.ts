import { describe, expect, it, vi } from "vitest";

import { FakeIdpClient } from "../../src/auth/idp/idp.fake.js";
import {
  IdpInvalidArgumentError,
  IdpUnavailableError,
} from "../../src/auth/idp/idp.types.js";
import {
  ACCOUNT_REPAIR_LIMIT,
  checkImportedAccounts,
  restoreImportedAccount,
  type AccountCheckDeps,
  type ImportedAccount,
} from "../../src/old-platform-migration/people/people-account-check.js";

/**
 * #4894 — the IdP can accept a create and never list the user it made (its
 * users projection skipped the `user.human.added` event). The import looks
 * every account it made up again, and repairs a confirmed miss.
 */
function setup(emails: readonly string[]) {
  const idp = new FakeIdpClient();
  const accounts: ImportedAccount[] = [];
  return {
    idp,
    accounts,
    async seed() {
      for (const [i, email] of emails.entries()) {
        const { sub } = await idp.createUser({ email, credential: "none" });
        accounts.push({ userId: `user-${i}`, sub });
      }
    },
    deps(over: Partial<AccountCheckDeps> = {}): AccountCheckDeps {
      const emailOf = new Map(
        accounts.map((a, i) => [a.userId, emails[i]!] as const),
      );
      return {
        idp,
        identity: async (userId) => ({
          email: emailOf.get(userId) ?? null,
          firstName: "Анна",
          surname: "Иванова",
        }),
        rebind: vi.fn(async () => true),
        complete: vi.fn(async () => undefined),
        deleting: vi.fn(),
        halfDone: vi.fn(),
        waits: [0, 0, 0],
        sleep: async () => undefined,
        repairLimit: ACCOUNT_REPAIR_LIMIT,
        interrupted: () => null,
        ...over,
      };
    },
  };
}

describe("#4894 the check of the accounts the import made", () => {
  it("4894: every account the IdP lists is no miss, and nothing is repaired", async () => {
    const t = setup(["a@example.test", "b@example.test"]);
    await t.seed();
    const deps = t.deps();
    expect(await checkImportedAccounts(deps, t.accounts)).toEqual({
      checked: 2,
      missing: 0,
      repaired: 0,
      removed: 0,
      notRepaired: 0,
      failures: {},
    });
    expect(deps.rebind).not.toHaveBeenCalled();
  });

  it("4894: an account listed only on the second read is not a miss", async () => {
    const t = setup(["a@example.test"]);
    await t.seed();
    t.idp.hideFromSearch(t.accounts[0]!.sub, 1);
    const sleep = vi.fn(async () => undefined);
    const deps = t.deps({ waits: [30_000, 40_000], sleep });
    const report = await checkImportedAccounts(deps, t.accounts);
    expect(report).toMatchObject({ checked: 1, missing: 0, notRepaired: 0 });
    expect(sleep).toHaveBeenCalledExactlyOnceWith(30_000);
    expect(deps.rebind).not.toHaveBeenCalled();
  });

  it("4894: a confirmed miss is deleted at the IdP, made again with the same address and name, rebound, completed and found", async () => {
    const t = setup(["a@example.test", "b@example.test"]);
    await t.seed();
    const [kept, lost] = t.accounts as [ImportedAccount, ImportedAccount];
    t.idp.hideFromSearch(lost.sub);
    const create = vi.spyOn(t.idp, "createUser");
    const deps = t.deps();
    const report = await checkImportedAccounts(deps, t.accounts);
    expect(report).toEqual({
      checked: 2,
      missing: 1,
      repaired: 1,
      removed: 0,
      notRepaired: 0,
      failures: {},
    });
    expect(await t.idp.getUser(lost.sub)).toBeNull();
    const [[userId, oldSub, newSub]] = vi.mocked(deps.rebind).mock
      .calls as unknown as [[string, string, string]];
    expect([userId, oldSub]).toEqual([lost.userId, lost.sub]);
    expect(newSub).not.toBe(lost.sub);
    expect(await t.idp.listUsersBySub([newSub])).toMatchObject([
      { sub: newSub, email: "b@example.test" },
    ]);
    expect(create).toHaveBeenCalledExactlyOnceWith({
      email: "b@example.test",
      credential: "none",
      profile: { givenName: "Анна", familyName: "Иванова" },
    });
    expect(deps.complete).toHaveBeenCalledExactlyOnceWith(newSub);
    expect(await t.idp.listUsersBySub([kept.sub])).toHaveLength(1);
  });

  it("4894: a delete the IdP refuses is a miss not repaired, with its reason; nothing is made or rebound", async () => {
    const t = setup(["a@example.test"]);
    await t.seed();
    t.idp.hideFromSearch(t.accounts[0]!.sub);
    vi.spyOn(t.idp, "deleteUser").mockRejectedValue(
      new IdpInvalidArgumentError("not found", 404),
    );
    const create = vi.spyOn(t.idp, "createUser");
    const deps = t.deps();
    expect(await checkImportedAccounts(deps, t.accounts)).toEqual({
      checked: 1,
      missing: 1,
      repaired: 0,
      removed: 0,
      notRepaired: 1,
      failures: { "delete:IdpInvalidArgumentError": 1 },
    });
    expect(create).not.toHaveBeenCalled();
    expect(deps.rebind).not.toHaveBeenCalled();
  });

  it("4894: a create that meets the address taken is a miss not repaired; nothing is rebound", async () => {
    const t = setup(["a@example.test"]);
    await t.seed();
    t.idp.hideFromSearch(t.accounts[0]!.sub);
    vi.spyOn(t.idp, "deleteUser").mockResolvedValue(undefined);
    const deps = t.deps();
    expect(await checkImportedAccounts(deps, t.accounts)).toMatchObject({
      missing: 1,
      repaired: 0,
      removed: 0,
      notRepaired: 1,
      failures: { "create:already-exists": 1 },
    });
    expect(deps.rebind).not.toHaveBeenCalled();
  });

  it("4894: a new account the IdP does not list either is not repaired", async () => {
    const t = setup(["a@example.test"]);
    await t.seed();
    t.idp.hideFromSearch(t.accounts[0]!.sub);
    const create = t.idp.createUser.bind(t.idp);
    vi.spyOn(t.idp, "createUser").mockImplementation(async (input) => {
      const made = await create(input);
      t.idp.hideFromSearch(made.sub);
      return made;
    });
    const report = await checkImportedAccounts(t.deps(), t.accounts);
    expect(report).toMatchObject({
      missing: 1,
      repaired: 0,
      removed: 0,
      notRepaired: 1,
      failures: { "recheck:missing": 1 },
    });
  });

  it("4894: more misses than the repair limit is a search fault: nothing is deleted, the refusal is the reason", async () => {
    const emails = Array.from(
      { length: ACCOUNT_REPAIR_LIMIT + 2 },
      (_, i) => `p${i}@example.test`,
    );
    const t = setup(emails);
    await t.seed();
    for (const a of t.accounts.slice(1)) t.idp.hideFromSearch(a.sub);
    const del = vi.spyOn(t.idp, "deleteUser");
    const deps = t.deps();
    const missing = ACCOUNT_REPAIR_LIMIT + 1;
    expect(await checkImportedAccounts(deps, t.accounts)).toEqual({
      checked: ACCOUNT_REPAIR_LIMIT + 2,
      missing,
      repaired: 0,
      removed: 0,
      notRepaired: missing,
      failures: { "refused:over-limit": missing },
    });
    expect(del).not.toHaveBeenCalled();
    expect(deps.rebind).not.toHaveBeenCalled();
  });

  it("4894: a raised repair limit repairs that many misses", async () => {
    const emails = Array.from(
      { length: ACCOUNT_REPAIR_LIMIT + 2 },
      (_, i) => `p${i}@example.test`,
    );
    const t = setup(emails);
    await t.seed();
    for (const a of t.accounts.slice(1)) t.idp.hideFromSearch(a.sub);
    const report = await checkImportedAccounts(
      t.deps({ repairLimit: ACCOUNT_REPAIR_LIMIT + 1 }),
      t.accounts,
    );
    expect(report).toMatchObject({
      missing: ACCOUNT_REPAIR_LIMIT + 1,
      repaired: ACCOUNT_REPAIR_LIMIT + 1,
      failures: {},
    });
  });

  it("4894: a search batch that lists none of its accounts is a search fault: nothing is deleted", async () => {
    const t = setup(["a@example.test", "b@example.test"]);
    await t.seed();
    for (const a of t.accounts) t.idp.hideFromSearch(a.sub);
    const del = vi.spyOn(t.idp, "deleteUser");
    const deps = t.deps();
    expect(await checkImportedAccounts(deps, t.accounts)).toEqual({
      checked: 2,
      missing: 2,
      repaired: 0,
      removed: 0,
      notRepaired: 2,
      failures: { "refused:empty-batch": 2 },
    });
    expect(del).not.toHaveBeenCalled();
  });

  it("4894: a check whose run lock is lost deletes nothing more", async () => {
    const t = setup(["a@example.test", "b@example.test"]);
    await t.seed();
    t.idp.hideFromSearch(t.accounts[1]!.sub);
    const del = vi.spyOn(t.idp, "deleteUser");
    const deps = t.deps({ interrupted: () => "lock-lost" });
    expect(await checkImportedAccounts(deps, t.accounts)).toMatchObject({
      missing: 1,
      repaired: 0,
      removed: 0,
      notRepaired: 1,
      failures: { "refused:lock-lost": 1 },
    });
    expect(del).not.toHaveBeenCalled();
  });

  it("4894: the look-ups go in batches under the IdP's page limit", async () => {
    const t = setup([]);
    const many = Array.from({ length: 1201 }, (_, i) => ({
      userId: `u${i}`,
      sub: `s${i}`,
    }));
    const list = vi.fn(async (subs: readonly string[]) =>
      subs.map((sub) => ({
        sub,
        emailVerified: false,
        phoneVerified: false,
        active: true,
      })),
    );
    const deps = t.deps({
      idp: Object.assign(Object.create(t.idp) as FakeIdpClient, {
        listUsersBySub: list,
      }),
    });
    expect(await checkImportedAccounts(deps, many)).toMatchObject({
      checked: 1201,
      missing: 0,
    });
    expect(list.mock.calls.map(([subs]) => subs.length)).toEqual([
      500, 500, 201,
    ]);
  });
});

describe("#4904 the repair never brings back an account deleted at the IdP", () => {
  it("4904: an account deleted at the IdP is counted apart: no create, no rebind, no failure, nothing to restore", async () => {
    const t = setup(["a@example.test", "b@example.test"]);
    await t.seed();
    await t.idp.deleteUser(t.accounts[1]!.sub);
    const create = vi.spyOn(t.idp, "createUser");
    const deps = t.deps();
    expect(await checkImportedAccounts(deps, t.accounts)).toEqual({
      checked: 2,
      missing: 1,
      repaired: 0,
      removed: 1,
      notRepaired: 0,
      failures: {},
    });
    expect(create).not.toHaveBeenCalled();
    expect(deps.rebind).not.toHaveBeenCalled();
    expect(deps.complete).not.toHaveBeenCalled();
    expect(deps.halfDone).not.toHaveBeenCalled();
  });

  it("4904: a lost account beside a removed one is still repaired", async () => {
    const t = setup(["a@example.test", "b@example.test", "c@example.test"]);
    await t.seed();
    await t.idp.deleteUser(t.accounts[1]!.sub);
    t.idp.hideFromSearch(t.accounts[2]!.sub);
    const deps = t.deps();
    expect(await checkImportedAccounts(deps, t.accounts)).toMatchObject({
      missing: 2,
      repaired: 1,
      removed: 1,
      notRepaired: 0,
      failures: {},
    });
    expect(vi.mocked(deps.rebind).mock.calls.map(([id]) => id)).toEqual([
      "user-2",
    ]);
  });

  it("4904: a delete that fails any other way is a failure, not a removed account, and leaves nothing to restore", async () => {
    const t = setup(["a@example.test"]);
    await t.seed();
    t.idp.hideFromSearch(t.accounts[0]!.sub);
    vi.spyOn(t.idp, "deleteUser").mockRejectedValue(
      new IdpInvalidArgumentError("denied", 403),
    );
    const deps = t.deps();
    expect(await checkImportedAccounts(deps, t.accounts)).toMatchObject({
      removed: 0,
      notRepaired: 1,
      failures: { "delete:IdpInvalidArgumentError": 1 },
    });
    expect(deps.halfDone).not.toHaveBeenCalled();
  });

  it("4904: a delete the IdP did not answer names the account as unknown: the user may be gone", async () => {
    const t = setup(["a@example.test"]);
    await t.seed();
    t.idp.hideFromSearch(t.accounts[0]!.sub);
    vi.spyOn(t.idp, "deleteUser").mockRejectedValue(
      new IdpUnavailableError("timeout"),
    );
    const create = vi.spyOn(t.idp, "createUser");
    const deps = t.deps();
    expect(await checkImportedAccounts(deps, t.accounts)).toMatchObject({
      removed: 0,
      notRepaired: 1,
      failures: { "delete:IdpUnavailableError": 1 },
    });
    expect(deps.halfDone).toHaveBeenCalledExactlyOnceWith({
      userId: "user-0",
      next: "unknown",
    });
    expect(create).not.toHaveBeenCalled();
  });

  it.each(["create", "complete", "rebind"])(
    "4904: a repair whose %s fails after its own delete names the account, a later check leaves it, and the restore brings it back",
    async (failing) => {
      const t = setup(["a@example.test", "b@example.test"]);
      await t.seed();
      const lost = t.accounts[1]!;
      t.idp.hideFromSearch(lost.sub);
      const down = async () => {
        throw new IdpUnavailableError("down");
      };
      if (failing === "create")
        vi.spyOn(t.idp, "createUser").mockImplementationOnce(down);
      const broken = t.deps(
        failing === "create" ? {} : { [failing]: vi.fn(down) },
      );
      expect(await checkImportedAccounts(broken, t.accounts)).toMatchObject({
        repaired: 0,
        removed: 0,
        notRepaired: 1,
        failures: { [`${failing}:IdpUnavailableError`]: 1 },
      });
      expect(broken.halfDone).toHaveBeenCalledExactlyOnceWith({
        userId: lost.userId,
        next: "restore",
      });
      // The user the failed repair made is not left at the IdP.
      expect(await t.idp.findUserByEmail("b@example.test")).toBeNull();

      const later = t.deps();
      expect(await checkImportedAccounts(later, t.accounts)).toMatchObject({
        repaired: 0,
        removed: 1,
      });
      expect(later.rebind).not.toHaveBeenCalled();

      const deps = t.deps();
      expect(await restoreImportedAccount(deps, lost)).toEqual({
        restored: true,
        failure: null,
      });
      const [[userId, oldSub, newSub]] = vi.mocked(deps.rebind).mock
        .calls as unknown as [[string, string, string]];
      expect([userId, oldSub]).toEqual([lost.userId, lost.sub]);
      expect(await t.idp.listUsersBySub([newSub])).toHaveLength(1);
      expect(deps.complete).toHaveBeenCalledExactlyOnceWith(newSub);
    },
  );

  it("4904: a remade user the IdP does not list either is left to the next check, not to the restore", async () => {
    const t = setup(["a@example.test"]);
    await t.seed();
    t.idp.hideFromSearch(t.accounts[0]!.sub);
    const create = t.idp.createUser.bind(t.idp);
    vi.spyOn(t.idp, "createUser").mockImplementation(async (input) => {
      const made = await create(input);
      t.idp.hideFromSearch(made.sub);
      return made;
    });
    const deps = t.deps();
    await checkImportedAccounts(deps, t.accounts);
    expect(deps.halfDone).toHaveBeenCalledExactlyOnceWith({
      userId: "user-0",
      next: "check",
    });
  });

  it("4904: the restore refuses an account the IdP lists, and never deletes a user it did not make", async () => {
    const t = setup(["a@example.test"]);
    await t.seed();
    const [account] = t.accounts as [ImportedAccount];
    const del = vi.spyOn(t.idp, "deleteUser");
    const create = vi.spyOn(t.idp, "createUser");
    const deps = t.deps();
    await expect(restoreImportedAccount(deps, account)).rejects.toThrow(
      /lists/,
    );
    expect(create).not.toHaveBeenCalled();
    // A lost account was never deleted: its create meets the address.
    t.idp.hideFromSearch(account.sub);
    expect(await restoreImportedAccount(deps, account)).toEqual({
      restored: false,
      failure: "create:already-exists",
    });
    expect(del).not.toHaveBeenCalled();
    expect(deps.rebind).not.toHaveBeenCalled();
    expect(deps.deleting).not.toHaveBeenCalled();
    expect(deps.halfDone).toHaveBeenCalledExactlyOnceWith({
      userId: account.userId,
      next: "taken",
    });
  });

  it("4904: the account is named before its IdP user is deleted, so a run killed there has named it", async () => {
    const t = setup(["a@example.test", "b@example.test"]);
    await t.seed();
    const lost = t.accounts[1]!;
    t.idp.hideFromSearch(lost.sub);
    const order: string[] = [];
    const del = t.idp.deleteUser.bind(t.idp);
    vi.spyOn(t.idp, "deleteUser").mockImplementation(async (sub) => {
      order.push(`delete ${sub}`);
      return del(sub);
    });
    const deps = t.deps({ deleting: (id) => void order.push(`name ${id}`) });
    await checkImportedAccounts(deps, t.accounts);
    expect(order).toEqual([`name ${lost.userId}`, `delete ${lost.sub}`]);
  });

  it("4904: an account somebody changed during its repair keeps that change: the user made here is deleted, and the next check is named", async () => {
    const t = setup(["a@example.test"]);
    await t.seed();
    t.idp.hideFromSearch(t.accounts[0]!.sub);
    const deps = t.deps({ rebind: vi.fn(async () => false) });
    expect(await checkImportedAccounts(deps, t.accounts)).toMatchObject({
      repaired: 0,
      notRepaired: 1,
      failures: { "rebind:changed": 1 },
    });
    expect(deps.halfDone).toHaveBeenCalledExactlyOnceWith({
      userId: "user-0",
      next: "check",
    });
    expect(await t.idp.findUserByEmail("a@example.test")).toBeNull();
  });

  it.each([
    ["complete:IdpUnavailableError", "complete"],
    ["rebind:changed", "rebind"],
  ])(
    "4904: after %s, an undo delete that fails too is counted with both reasons and names the account as leaving a user behind",
    async (reason, failing) => {
      const t = setup(["a@example.test"]);
      await t.seed();
      const lost = t.accounts[0]!;
      t.idp.hideFromSearch(lost.sub);
      const del = t.idp.deleteUser.bind(t.idp);
      vi.spyOn(t.idp, "deleteUser").mockImplementation(async (sub) => {
        if (sub !== lost.sub) throw new IdpUnavailableError("down");
        return del(sub);
      });
      const deps = t.deps(
        failing === "rebind"
          ? { rebind: vi.fn(async () => false) }
          : {
              complete: vi.fn(async () => {
                throw new IdpUnavailableError("down");
              }),
            },
      );
      expect(await checkImportedAccounts(deps, t.accounts)).toMatchObject({
        repaired: 0,
        notRepaired: 1,
        failures: { [`${reason}+undo:IdpUnavailableError`]: 1 },
      });
      expect(deps.halfDone).toHaveBeenCalledExactlyOnceWith({
        userId: lost.userId,
        next: "leftover",
      });
      expect(await t.idp.findUserByEmail("a@example.test")).not.toBeNull();
    },
  );
});
