import { describe, expect, it, vi } from "vitest";

import {
  parsePeopleArgs,
  runPeopleCli,
} from "../../src/old-platform-migration/people/people.cli.js";
import type { PeopleReport } from "../../src/old-platform-migration/people/people-report.js";
import { PeopleRefusal } from "../../src/old-platform-migration/people/source-records.js";

/** #4490 — the `old-platform:people` operator entry. */
function io(dryRun: () => Promise<PeopleReport>) {
  const out: string[] = [];
  const err: string[] = [];
  const close = vi.fn(async () => undefined);
  const open = vi.fn(async () => ({ people: { dryRun }, close }));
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
const report = { dryRun: true } as unknown as PeopleReport;

describe("#4490 old-platform:people CLI", () => {
  it("#4490: the raw prefix defaults to raw_, the pnpm `--` separator is ignored, a bad prefix or unknown flag is a usage error", () => {
    expect(parsePeopleArgs([])).toEqual({ rawPrefix: "raw_", dryRun: false });
    expect(parsePeopleArgs(["--", "--raw-prefix", "t_", "--dry-run"])).toEqual({
      rawPrefix: "t_",
      dryRun: true,
    });
    expect(() => parsePeopleArgs(["--raw-prefix", 'a"; drop'])).toThrow(
      /usage/,
    );
    expect(() => parsePeopleArgs(["--apply"])).toThrow(/usage/);
  });

  it("#4490: without --dry-run the command refuses with the reason before anything is opened", async () => {
    const t = io(async () => report);
    expect(await runPeopleCli([], t.io)).toBe(1);
    expect(t.err.join("")).toContain("writes land with #4490 PR B2");
    expect(t.open).not.toHaveBeenCalled();
  });

  it("#4490: a dry run prints one JSON line, closes the context and exits 0", async () => {
    const t = io(async () => report);
    expect(await runPeopleCli(["--dry-run"], t.io)).toBe(0);
    expect(t.out).toEqual([`${JSON.stringify(report)}\n`]);
    expect(t.close).toHaveBeenCalledOnce();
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
