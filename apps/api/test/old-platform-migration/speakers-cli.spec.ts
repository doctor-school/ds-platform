import "reflect-metadata";

import { NestFactory } from "@nestjs/core";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SpeakersRefusal } from "../../src/old-platform-migration/speakers/speaker-records.js";
import {
  parseSpeakersArgs,
  runSpeakersCli,
} from "../../src/old-platform-migration/speakers/speakers.cli.js";
import { OldPlatformSpeakersModule } from "../../src/old-platform-migration/speakers/speakers.module.js";
import type { SpeakersReport } from "../../src/old-platform-migration/speakers/speakers-report.js";
import { OldPlatformSpeakers } from "../../src/old-platform-migration/speakers/speakers.service.js";

/** #4611 — the `old-platform:speakers` operator entry. */
const command = async (argv: string[], run: () => Promise<SpeakersReport>) => {
  const out: string[] = [];
  const err: string[] = [];
  const close = vi.fn(async () => undefined);
  const open = vi.fn(async () => ({ speakers: { run }, close }));
  const code = await runSpeakersCli(argv, {
    open,
    stdout: (s) => void out.push(s),
    stderr: (s) => void err.push(s),
  });
  return { code, out, err: err.join(""), open, close };
};
const REPORT = { dryRun: true } as unknown as SpeakersReport;

describe("#4611 old-platform:speakers CLI", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("#4611: the options and their defaults; anything else is a usage error that opens nothing", async () => {
    expect(parseSpeakersArgs([])).toEqual({ rawPrefix: "raw_", dryRun: false });
    expect(
      parseSpeakersArgs(["--", "--raw-prefix", "t_", "--dry-run"]),
    ).toEqual({ rawPrefix: "t_", dryRun: true });
    for (const bad of [
      ["--raw-prefix", 'a"; drop'],
      ["--raw-prefix"],
      ["--raw-prefix=a", "--raw-prefix=b"],
      ["--limit=1"],
    ]) {
      const r = await command(bad, async () => REPORT);
      expect(r).toMatchObject({ code: 1, out: [] });
      expect(r.err).toContain("usage");
      expect(r.open).not.toHaveBeenCalled();
    }
  });

  it("#4611: one JSON line on stdout and exit 0; a refusal prints its reason, any other failure its class only", async () => {
    const ok = await command([], async () => REPORT);
    expect(ok).toMatchObject({ code: 0, err: "" });
    expect(ok.out).toEqual([`${JSON.stringify(REPORT)}\n`]);
    const refused = await command([], async () => {
      throw new SpeakersRefusal(
        "missing raw column(s): raw_bubble.users.email",
      );
    });
    expect(refused).toMatchObject({ code: 1, out: [] });
    expect(refused.err).toContain("raw_bubble.users.email");
    const failed = await command([], async () => {
      throw Object.assign(new TypeError("leaked value"), { code: "40001" });
    });
    expect(failed.err).toBe(
      "[old-platform:speakers] FAILED — TypeError:40001; nothing written\n",
    );
    expect(failed.close).toHaveBeenCalledOnce();
  });

  it("#4611: the module boots with the database alone", async () => {
    vi.stubEnv("DATABASE_URL", "postgres://u:p@127.0.0.1:1/none");
    const app = await NestFactory.createApplicationContext(
      OldPlatformSpeakersModule,
      { logger: false, abortOnError: false },
    );
    expect(app.get(OldPlatformSpeakers)).toBeInstanceOf(OldPlatformSpeakers);
    await app.close();
  });
});
