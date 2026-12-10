import { mkdtemp, cp, rm, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { OldPlatformImportReportSchema } from "@ds/schemas";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  parseOldPlatformImportArgs,
  runOldPlatformImportCli,
} from "../../src/old-platform-import/old-platform-import.cli.js";
import { OldPlatformImport } from "../../src/old-platform-import/old-platform-import.service.js";

/**
 * A dry run reads only the `users` mirror e-mails (the EARS-5 plan); this
 * unit-level importer sees an empty mirror, holds no account path and no
 * field writer — a dry run over an empty mirror calls neither.
 */
const emptyMirrorImporter = () =>
  new OldPlatformImport(
    {
      select: () => ({ from: () => ({ where: async () => [] }) }),
    } as never,
    {} as never,
    [],
  );

/**
 * 043 EARS-1 — the operator entry: arguments, exit codes and stdout. The
 * exports are validated before the application context (and so the database
 * pool and the identity-provider client) is ever opened: a refused run cannot
 * write anything.
 */
const FIXTURE = join(
  dirname(fileURLToPath(import.meta.url)),
  "fixtures",
  "minimal",
);

function harness() {
  const out: string[] = [];
  const err: string[] = [];
  const close = vi.fn(async () => {});
  const run = vi.spyOn(OldPlatformImport.prototype, "run");
  const open = vi.fn(async () => ({
    importer: emptyMirrorImporter(),
    close,
  }));
  return {
    out,
    err,
    open,
    close,
    run,
    io: {
      open,
      stdout: (s: string) => void out.push(s),
      stderr: (s: string) => void err.push(s),
    },
  };
}

const dirs: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});

describe("043 EARS-1 — old-platform:import CLI", () => {
  it("EARS-1: arguments — --source is required, --dry-run is a flag, the pnpm `--` separator is ignored", () => {
    expect(
      parseOldPlatformImportArgs(["--", "--source", "/x", "--dry-run"]),
    ).toEqual({ source: "/x", dryRun: true });
    expect(parseOldPlatformImportArgs(["--source=/y"])).toEqual({
      source: "/y",
      dryRun: false,
    });
    expect(() => parseOldPlatformImportArgs([])).toThrow(/usage/);
    expect(() => parseOldPlatformImportArgs(["--source"])).toThrow(/usage/);
    expect(() =>
      parseOldPlatformImportArgs(["--source", "/x", "--force"]),
    ).toThrow(/usage/);
  });

  it("EARS-1: when a required file is missing, the CLI exits non-zero without opening the application context and prints no report", async () => {
    const dir = await mkdtemp(join(tmpdir(), "old-platform-import-cli-"));
    dirs.push(dir);
    await cp(FIXTURE, dir, { recursive: true });
    await unlink(join(dir, "directual", "speciality.csv"));
    const h = harness();
    const code = await runOldPlatformImportCli(
      ["--source", dir, "--dry-run"],
      h.io,
    );
    expect(code).not.toBe(0);
    expect(h.open).not.toHaveBeenCalled();
    expect(h.out).toEqual([]);
    expect(h.err.join("")).toContain("missing-file: directualSpecialities");
    expect(h.err.join("")).toContain("nothing written");
  });

  it("EARS-1: a usage error exits non-zero without opening the application context", async () => {
    const h = harness();
    expect(await runOldPlatformImportCli(["--dry-run"], h.io)).not.toBe(0);
    expect(h.open).not.toHaveBeenCalled();
  });

  it("EARS-1: with --dry-run the CLI runs the import in dry-run mode, prints one JSON report line, closes the context and exits 0", async () => {
    const h = harness();
    const code = await runOldPlatformImportCli(
      ["--source", FIXTURE, "--dry-run"],
      h.io,
    );
    expect(code).toBe(0);
    expect(h.run).toHaveBeenCalledWith(expect.anything(), { dryRun: true });
    expect(h.close).toHaveBeenCalledOnce();
    expect(h.out).toHaveLength(1);
    expect(h.out[0]!.endsWith("\n")).toBe(true);
    const report = OldPlatformImportReportSchema.parse(JSON.parse(h.out[0]!));
    expect(report.dryRun).toBe(true);
    expect(report.read.bubbleUsers).toBe(2);
    expect(report.read.webUsers).toBe(4);
    expect(h.out[0]).not.toMatch(/example\.test|Синтетиков|1700000000000x/);
  });

  it("EARS-1: a failure inside the run exits non-zero, closes the context and prints the error class only — never its message", async () => {
    const h = harness();
    h.run.mockRejectedValueOnce(new Error("value synthetic.one@example.test"));
    const code = await runOldPlatformImportCli(["--source", FIXTURE], h.io);
    expect(code).not.toBe(0);
    expect(h.close).toHaveBeenCalledOnce();
    expect(h.out).toEqual([]);
    expect(h.err.join("")).toContain("Error");
    expect(h.err.join("")).not.toContain("example.test");
  });
});
