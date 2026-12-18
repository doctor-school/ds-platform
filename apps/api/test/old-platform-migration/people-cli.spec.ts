import { describe, expect, it, vi } from "vitest";

import {
  parsePeopleArgs,
  runPeopleCli,
} from "../../src/old-platform-migration/people/people.cli.js";
import type {
  AccountCheckOptions,
  PeopleRunOptions,
} from "../../src/old-platform-migration/people/people.service.js";
import type {
  AccountCheckReport,
  AccountRestoreReport,
} from "../../src/old-platform-migration/people/people-account-check.js";
import type { PeopleReport } from "../../src/old-platform-migration/people/people-report.js";
import { PeopleRefusal } from "../../src/old-platform-migration/people/source-records.js";

/** #4490 — the `old-platform:people` operator entry. */
function io(
  run: (o: PeopleRunOptions) => Promise<PeopleReport>,
  checkAccounts: (o: AccountCheckOptions) => Promise<{
    accounts: AccountCheckReport;
  }> = async () => ({ accounts: accounts() }),
  restoreAccount: (
    userId: string,
    o: AccountCheckOptions,
  ) => Promise<AccountRestoreReport> = async () => ({
    restored: true,
    failure: null,
  }),
) {
  const out: string[] = [];
  const err: string[] = [];
  const close = vi.fn(async () => undefined);
  const open = vi.fn(async () => ({
    people: { run, checkAccounts, restoreAccount },
    close,
  }));
  return {
    out,
    err,
    close,
    open,
    io: {
      open,
      stdout: (s: string) => void out.push(s),
      stderr: (s: string) => void err.push(s),
    },
  };
}
const accounts = (
  over: Partial<AccountCheckReport> = {},
): AccountCheckReport => ({
  checked: 0,
  missing: 0,
  repaired: 0,
  removed: 0,
  notRepaired: 0,
  failures: {},
  ...over,
});
const report = (run: Partial<PeopleReport["run"]> = {}) =>
  ({
    run: {
      persons: { failed: 0, remaining: 0 },
      closedUnfinished: 0,
      accounts: accounts(),
      failures: {},
      stopped: null,
      ...run,
    },
  }) as unknown as PeopleReport;

describe("#4490 old-platform:people CLI", () => {
  it("#4490: the options and their defaults; the pnpm `--` separator is ignored; a bad value, a repeated or an unknown flag is a usage error", () => {
    expect(parsePeopleArgs([])).toEqual({ rawPrefix: "raw_", dryRun: false });
    expect(
      parsePeopleArgs([
        "--",
        "--raw-prefix",
        "t_",
        "--limit=50",
        "--concurrency",
        "16",
        "--dry-run",
      ]),
    ).toEqual({ rawPrefix: "t_", limit: 50, concurrency: 16, dryRun: true });
    for (const bad of [
      ["--raw-prefix", 'a"; drop'],
      ["--apply"],
      ["--limit"],
      ["--limit", "0"],
      ["--limit", "--dry-run"],
      ["--limit=1", "--limit=2"],
      ["--concurrency", "17"],
      ["--concurrency", "1.5"],
    ])
      expect(() => parsePeopleArgs(bad)).toThrow(/usage/);
  });

  it("#4490: a usage error opens nothing", async () => {
    const t = io(async () => report());
    expect(await runPeopleCli(["--apply"], t.io)).toBe(1);
    expect(t.open).not.toHaveBeenCalled();
  });

  it("#4490: a run prints one JSON line on stdout and its progress on stderr, closes the context and exits 0", async () => {
    const t = io(async (o) => {
      o.progress?.("500/900 persons, 0 failed");
      return report();
    });
    expect(await runPeopleCli([], t.io)).toBe(0);
    expect(t.out).toEqual([`${JSON.stringify(report())}\n`]);
    expect(t.err).toEqual([
      "[old-platform:people] 500/900 persons, 0 failed\n",
    ]);
    expect(t.close).toHaveBeenCalledOnce();
  });

  it("#4490: a failed person or a stopped run still prints the report and exits 1", async () => {
    for (const run of [
      { failures: { BadRequestException: 1 } },
      { stopped: "unavailable" },
    ]) {
      const t = io(async () => report(run));
      expect(await runPeopleCli([], t.io)).toBe(1);
      expect(t.out).toEqual([`${JSON.stringify(report(run))}\n`]);
      expect(t.err.join("")).toContain("run it again");
    }
  });

  it("#4490: an unfinished account that is closed makes the exit non-zero with no failure", async () => {
    const t = io(async () => report({ closedUnfinished: 2 }));
    expect(await runPeopleCli([], t.io)).toBe(1);
    expect(t.err.join("")).toContain("2 unfinished accounts are deactivated");
    expect(t.err.join("")).not.toContain("failed");
  });

  it("4894: an account the IdP does not list and the repair could not mend makes the exit non-zero with its reason", async () => {
    const missed = accounts({
      checked: 3,
      missing: 2,
      repaired: 1,
      notRepaired: 1,
      failures: { "delete:IdpInvalidArgumentError": 1 },
    });
    const t = io(async () => report({ accounts: missed }));
    expect(await runPeopleCli([], t.io)).toBe(1);
    expect(t.err.join("")).toContain(
      "INCOMPLETE — 2 accounts the import made are missing at the IdP, 1 not repaired",
    );
  });

  it("4894: repaired accounts leave the exit 0; a dry run has no check", async () => {
    const t = io(async () =>
      report({ accounts: accounts({ checked: 2, missing: 2, repaired: 2 }) }),
    );
    expect(await runPeopleCli([], t.io)).toBe(0);
    expect(t.err).toEqual([]);
    const dry = io(async () => report({ accounts: null }));
    expect(await runPeopleCli(["--dry-run"], dry.io)).toBe(0);
  });

  it("4894: --check-accounts checks and repairs the accounts of earlier runs, writes no person, and exits by the result", async () => {
    expect(parsePeopleArgs(["--check-accounts"])).toEqual({
      rawPrefix: "raw_",
      dryRun: false,
      checkAccounts: true,
    });
    for (const bad of [
      ["--check-accounts", "--dry-run"],
      ["--check-accounts", "--limit", "5"],
      ["--check-accounts", "--check-accounts"],
    ])
      expect(() => parsePeopleArgs(bad)).toThrow(/usage/);
    const run = vi.fn(async () => report());
    const repaired = io(run, async () => ({
      accounts: accounts({ checked: 9, missing: 2, repaired: 2 }),
    }));
    expect(await runPeopleCli(["--check-accounts"], repaired.io)).toBe(0);
    expect(run).not.toHaveBeenCalled();
    expect(JSON.parse(repaired.out.join(""))).toEqual({
      accounts: accounts({ checked: 9, missing: 2, repaired: 2 }),
    });
    const not = io(run, async () => ({
      accounts: accounts({
        checked: 9,
        missing: 2,
        repaired: 1,
        notRepaired: 1,
      }),
    }));
    expect(await runPeopleCli(["--check-accounts"], not.io)).toBe(1);
    expect(not.err.join("")).toContain("1 not repaired");
  });

  it("4894: --repair-limit raises the misses a repair may mend, on a writing run and on --check-accounts; not on a dry run", async () => {
    expect(
      parsePeopleArgs(["--check-accounts", "--repair-limit", "40"]),
    ).toEqual({
      rawPrefix: "raw_",
      dryRun: false,
      checkAccounts: true,
      repairLimit: 40,
    });
    expect(parsePeopleArgs(["--repair-limit=40"])).toMatchObject({
      dryRun: false,
      repairLimit: 40,
    });
    for (const bad of [
      ["--repair-limit", "40", "--dry-run"],
      ["--repair-limit", "0"],
      ["--repair-limit"],
    ])
      expect(() => parsePeopleArgs(bad)).toThrow(/usage/);
    const check = vi.fn(async () => ({ accounts: accounts() }));
    const t = io(async () => report(), check);
    expect(
      await runPeopleCli(["--check-accounts", "--repair-limit", "40"], t.io),
    ).toBe(0);
    expect(check).toHaveBeenCalledExactlyOnceWith({
      deleting: expect.any(Function),
      halfDone: expect.any(Function),
      repairLimit: 40,
    });
  });

  it("4904: a refused mass miss exits 1, names a failing search and removed accounts as its reasons, and offers --repair-limit only where it lifts the refusal", async () => {
    const refused = async (failure: string) => {
      const t = io(
        async () => report(),
        async () => ({
          accounts: accounts({
            checked: 900,
            missing: 400,
            notRepaired: 400,
            failures: { [failure]: 400 },
          }),
        }),
      );
      expect(await runPeopleCli(["--check-accounts"], t.io)).toBe(1);
      const err = t.err.join("");
      expect(err).toContain(
        `REFUSED (${failure}) — 400 accounts missing at the IdP; nothing deleted`,
      );
      expect(err).toMatch(/search is failing/);
      expect(err).toMatch(/removed at the IdP/);
      expect(err).toContain("user.removed");
      return err;
    };
    expect(await refused("refused:over-limit")).toContain("--repair-limit");
    expect(await refused("refused:empty-batch")).not.toContain(
      "--repair-limit",
    );
  });

  const ID = "0b9f6a52-3c1d-4e7a-9f00-5d2c8e1b7a34";
  const COMMAND =
    "sudo docker compose run --rm --no-deps api node dist/old-platform-migration/people/people.main.js";

  it("4904: a run whose only misses are accounts removed at the IdP exits 0 and prints that count", async () => {
    const removed = accounts({ checked: 9, missing: 2, removed: 2 });
    for (const argv of [["--check-accounts"], []]) {
      const t = io(
        async () => report({ accounts: removed }),
        async () => ({ accounts: removed }),
      );
      expect(await runPeopleCli(argv, t.io)).toBe(0);
      expect(t.err.join("")).toContain("2 accounts were removed at the IdP");
    }
  });

  it("4904: a repair that failed after its own delete prints the users.id with the command that mends it, and exits 1", async () => {
    const failed = accounts({
      checked: 9,
      missing: 2,
      notRepaired: 2,
      failures: { "create:IdpUnavailableError": 1, "recheck:missing": 1 },
    });
    const broken = (o: AccountCheckOptions) => {
      o.halfDone?.({ userId: ID, next: "restore" });
      o.halfDone?.({ userId: ID, next: "check" });
    };
    for (const argv of [["--check-accounts"], []]) {
      const t = io(
        async (o) => {
          broken(o);
          return report({ accounts: failed });
        },
        async (o) => {
          broken(o);
          return { accounts: failed };
        },
      );
      expect(await runPeopleCli(argv, t.io)).toBe(1);
      const err = t.err.join("");
      expect(err).toContain(`${COMMAND} --restore-account ${ID}\n`);
      expect(err).toContain(`account ${ID}`);
      expect(err).toContain(`${COMMAND} --check-accounts\n`);
      expect(t.out.join("")).not.toContain(ID);
    }
  });

  it("4904: --restore-account takes one users.id and no other option, and exits by the result", async () => {
    expect(parsePeopleArgs(["--restore-account", ID])).toEqual({
      rawPrefix: "raw_",
      dryRun: false,
      restoreAccount: ID,
    });
    for (const bad of [
      ["--restore-account"],
      ["--restore-account", "someone@example.test"],
      ["--restore-account", `${ID},${ID}`],
      ["--restore-account", ID, "--restore-account", ID],
      ["--restore-account", ID, "--check-accounts"],
      ["--restore-account", ID, "--dry-run"],
      ["--restore-account", ID, "--repair-limit", "2"],
      ["--restore-account", ID, "--limit", "2"],
    ])
      expect(() => parsePeopleArgs(bad)).toThrow(/usage/);
    const run = vi.fn(async () => report());
    const check = vi.fn(async () => ({ accounts: accounts() }));
    const restore = vi.fn(async () => ({ restored: true, failure: null }));
    const done = io(run, check, restore);
    expect(await runPeopleCli(["--restore-account", ID], done.io)).toBe(0);
    expect(restore).toHaveBeenCalledExactlyOnceWith(ID, {
      halfDone: expect.any(Function),
    });
    expect(run).not.toHaveBeenCalled();
    expect(check).not.toHaveBeenCalled();
    const not = io(run, check, async () => ({
      restored: false,
      failure: "create:already-exists",
    }));
    expect(await runPeopleCli(["--restore-account", ID], not.io)).toBe(1);
    expect(not.err.join("")).toContain("create:already-exists");
  });

  it("4904: a failed --restore-account never says that the run deleted the account, and a taken address never gets the restore command again", async () => {
    const told = async (
      argv: readonly string[],
      next: Parameters<NonNullable<AccountCheckOptions["halfDone"]>>[0]["next"],
    ) => {
      const t = io(
        async () => report(),
        async (o) => {
          o.halfDone?.({ userId: ID, next });
          return { accounts: accounts({ missing: 1, notRepaired: 1 }) };
        },
        async (_id, o) => {
          o.halfDone?.({ userId: ID, next });
          return { restored: false, failure: "create:X" };
        },
      );
      expect(await runPeopleCli(argv, t.io)).toBe(1);
      const err = t.err.join("");
      expect(err).toContain(`account ${ID}`);
      return err;
    };
    for (const next of ["restore", "taken", "leftover", "check"] as const) {
      const err = await told(["--restore-account", ID], next);
      expect(err).not.toContain("this run deleted its IdP user");
      expect(err).not.toContain("has no user at the IdP");
      // The command is the repair's word that it deleted the user: a restore has none to give.
      expect(err).not.toContain(`${COMMAND} --restore-account`);
    }
    expect(await told(["--restore-account", ID], "restore")).toContain(
      "this run deleted no user of it",
    );
    expect(await told(["--check-accounts"], "restore")).toContain(
      "this run deleted its IdP user",
    );
    for (const argv of [["--check-accounts"], ["--restore-account", ID]])
      for (const next of ["taken", "leftover"] as const) {
        const err = await told(argv, next);
        expect(err).not.toContain(`${COMMAND} --restore-account`);
        expect(err).toContain("whose user");
      }
  });

  it("4904: an account is named on stderr by its users.id when its delete starts, in both repairing modes", async () => {
    for (const argv of [["--check-accounts"], []]) {
      const t = io(
        async (o) => {
          o.deleting?.(ID);
          return report();
        },
        async (o) => {
          o.deleting?.(ID);
          return { accounts: accounts() };
        },
      );
      expect(await runPeopleCli(argv, t.io)).toBe(0);
      expect(t.err.join("")).toContain(`account ${ID}: deleting`);
      expect(t.out.join("")).not.toContain(ID);
    }
  });

  it("#4490: a refusal prints its reason; any other failure prints the error class only", async () => {
    const refused = io(async () => {
      throw new PeopleRefusal("missing raw column(s): raw_bubble.users.email");
    });
    expect(await runPeopleCli(["--dry-run"], refused.io)).toBe(1);
    expect(refused.err.join("")).toContain("raw_bubble.users.email");
    const failed = io(async () => {
      throw new TypeError("leaked value");
    });
    expect(await runPeopleCli(["--dry-run"], failed.io)).toBe(1);
    expect(failed.err.join("")).toContain("FAILED — TypeError");
    expect(failed.err.join("")).not.toContain("leaked");
    expect(failed.close).toHaveBeenCalledOnce();
  });
});
