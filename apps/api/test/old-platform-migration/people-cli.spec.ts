import { describe, expect, it, vi } from "vitest";

import {
  parsePeopleArgs,
  runPeopleCli,
} from "../../src/old-platform-migration/people/people.cli.js";
import type {
  AccountCheckOptions,
  PeopleRunOptions,
} from "../../src/old-platform-migration/people/people.service.js";
import type { AccountCheckReport } from "../../src/old-platform-migration/people/people-account-check.js";
import type { PeopleReport } from "../../src/old-platform-migration/people/people-report.js";
import { PeopleRefusal } from "../../src/old-platform-migration/people/source-records.js";

/** #4490 — the `old-platform:people` operator entry. */
function io(
  run: (o: PeopleRunOptions) => Promise<PeopleReport>,
  checkAccounts: (o: AccountCheckOptions) => Promise<{
    accounts: AccountCheckReport;
  }> = async () => ({ accounts: accounts() }),
) {
  const out: string[] = [];
  const err: string[] = [];
  const close = vi.fn(async () => undefined);
  const open = vi.fn(async () => ({ people: { run, checkAccounts }, close }));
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
    expect(check).toHaveBeenCalledExactlyOnceWith({ repairLimit: 40 });
  });

  it("4894: a refused mass miss exits 1 and says to check the IdP search first", async () => {
    const t = io(
      async () => report(),
      async () => ({
        accounts: accounts({
          checked: 900,
          missing: 400,
          notRepaired: 400,
          failures: { "refused:over-limit": 400 },
        }),
      }),
    );
    expect(await runPeopleCli(["--check-accounts"], t.io)).toBe(1);
    expect(t.err.join("")).toContain(
      "REFUSED — 400 accounts missing at the IdP is a search fault, not a loss (refused:over-limit); nothing deleted — check the IdP search first, then run it again",
    );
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
