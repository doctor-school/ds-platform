import { describe, expect, it, vi } from "vitest";

import {
  parseCleansingArgs,
  runCleansingCli,
} from "../../src/old-platform-migration/cleansing/cleansing.cli.js";
import {
  CleansingRefusal,
  type CleansingReport,
} from "../../src/old-platform-migration/cleansing/cleansing.service.js";

/** #4604 — the `old-platform:cleanse` operator entry. */
function io(run: () => Promise<CleansingReport>) {
  const out: string[] = [];
  const err: string[] = [];
  const close = vi.fn(async () => undefined);
  const open = vi.fn(async () => ({ cleansing: { run }, close }));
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

describe("#4604 old-platform:cleanse CLI", () => {
  it("#4604 arguments: the raw prefix defaults to raw_, --dry-run is a flag, the pnpm `--` separator is ignored, a bad prefix or unknown flag is a usage error", () => {
    expect(parseCleansingArgs([])).toEqual({
      rawPrefix: "raw_",
      dryRun: false,
    });
    expect(
      parseCleansingArgs(["--", "--raw-prefix", "t_", "--dry-run"]),
    ).toEqual({
      rawPrefix: "t_",
      dryRun: true,
    });
    expect(parseCleansingArgs(["--raw-prefix=x_"]).rawPrefix).toBe("x_");
    expect(() => parseCleansingArgs(["--raw-prefix", 'a"; drop'])).toThrow(
      /usage/,
    );
    expect(() => parseCleansingArgs(["--source", "x"])).toThrow(/usage/);
  });

  it("#4604 a run prints one JSON report line, closes the context and exits 0", async () => {
    const report = { dryRun: true } as unknown as CleansingReport;
    const t = io(async () => report);
    expect(await runCleansingCli(["--dry-run"], t.io)).toBe(0);
    expect(t.out).toEqual([`${JSON.stringify(report)}\n`]);
    expect(t.close).toHaveBeenCalledOnce();
  });

  it("#4604 a refusal prints its reason; any other failure prints the error class only — never its message", async () => {
    const refused = io(async () => {
      throw new CleansingRefusal(
        "missing raw feed column(s): raw_bubble.users.city",
      );
    });
    expect(await runCleansingCli([], refused.io)).toBe(1);
    expect(refused.err.join("")).toMatch(
      /REFUSED — missing raw feed column\(s\): raw_bubble\.users\.city/,
    );

    const failed = io(async () => {
      throw new TypeError("value Квазиградск leaked");
    });
    expect(await runCleansingCli([], failed.io)).toBe(1);
    expect(failed.err.join("")).toContain("FAILED — TypeError");
    expect(failed.err.join("")).not.toContain("Квазиградск");
    expect(failed.close).toHaveBeenCalledOnce();
  });

  it("#4852 a database failure prints its SQLSTATE, not its message", async () => {
    const cancelled = io(async () => {
      throw Object.assign(new Error("value Квазиградск leaked"), {
        code: "57014",
      });
    });
    expect(await runCleansingCli([], cancelled.io)).toBe(1);
    expect(cancelled.err.join("")).toContain("FAILED — Error:57014");
    expect(cancelled.err.join("")).not.toContain("Квазиградск");
  });

  it("#4604 a usage error exits 1 without opening the application context", async () => {
    const t = io(async () => ({}) as CleansingReport);
    expect(await runCleansingCli(["--nope"], t.io)).toBe(1);
    expect(t.open).not.toHaveBeenCalled();
  });
});
