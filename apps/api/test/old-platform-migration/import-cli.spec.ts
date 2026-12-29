import "reflect-metadata";

import { NestFactory } from "@nestjs/core";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  parseImportArgs,
  runImportCli,
} from "../../src/old-platform-migration/import-cli.js";
import { ImportRefusal } from "../../src/old-platform-migration/import-run.js";
import { OldPlatformMessagesModule } from "../../src/old-platform-migration/messages/messages.module.js";
import { OldPlatformMessages } from "../../src/old-platform-migration/messages/messages.service.js";
import { OldPlatformProjectsModule } from "../../src/old-platform-migration/projects/projects.module.js";
import { OldPlatformProjects } from "../../src/old-platform-migration/projects/projects.service.js";
import { OldPlatformRequestsModule } from "../../src/old-platform-migration/requests/requests.module.js";
import { OldPlatformRequests } from "../../src/old-platform-migration/requests/requests.service.js";

/** #4613 — the operator entry the later imports share. */
const NAME = "old-platform:messages";
const REPORT = { dryRun: true };
const command = async (argv: string[], run: () => Promise<object>) => {
  const out: string[] = [];
  const err: string[] = [];
  const close = vi.fn(async () => undefined);
  const open = vi.fn(async () => ({ run, close }));
  const code = await runImportCli(NAME, argv, {
    open,
    stdout: (s) => void out.push(s),
    stderr: (s) => void err.push(s),
  });
  return { code, out, err: err.join(""), open, close };
};

describe("#4613 the import CLI", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("#4613: the options and their defaults; anything else is a usage error that opens nothing", async () => {
    expect(parseImportArgs(NAME, [])).toEqual({
      rawPrefix: "raw_",
      dryRun: false,
    });
    expect(
      parseImportArgs(NAME, ["--", "--raw-prefix", "t_", "--dry-run"]),
    ).toEqual({ rawPrefix: "t_", dryRun: true });
    for (const bad of [
      ["--raw-prefix", 'a"; drop'],
      ["--raw-prefix"],
      ["--raw-prefix=a", "--raw-prefix=b"],
      ["--limit=1"],
    ]) {
      const r = await command(bad, async () => REPORT);
      expect(r).toMatchObject({ code: 1, out: [] });
      expect(r.err).toContain(`usage: ${NAME}`);
      expect(r.open).not.toHaveBeenCalled();
    }
  });

  it("#4613: one JSON line on stdout and exit 0; a refusal prints its reason, any other failure its class only", async () => {
    const ok = await command([], async () => REPORT);
    expect(ok).toMatchObject({ code: 0, err: "" });
    expect(ok.out).toEqual([`${JSON.stringify(REPORT)}\n`]);
    const refused = await command([], async () => {
      throw new ImportRefusal(
        "missing raw column(s): raw_directual.sendmail.to",
      );
    });
    expect(refused).toMatchObject({ code: 1, out: [] });
    expect(refused.err).toContain("raw_directual.sendmail.to");
    const failed = await command([], async () => {
      throw Object.assign(new TypeError("leaked value"), { code: "40001" });
    });
    expect(failed.err).toBe(
      `[${NAME}] FAILED — TypeError:40001; nothing written\n`,
    );
    expect(failed.close).toHaveBeenCalledOnce();
  });

  it("#4613, #4612: the modules boot with the database alone", async () => {
    vi.stubEnv("DATABASE_URL", "postgres://u:p@127.0.0.1:1/none");
    for (const [module, service] of [
      [OldPlatformMessagesModule, OldPlatformMessages],
      [OldPlatformRequestsModule, OldPlatformRequests],
      [OldPlatformProjectsModule, OldPlatformProjects],
    ] as const) {
      const app = await NestFactory.createApplicationContext(module, {
        logger: false,
        abortOnError: false,
      });
      expect(app.get<object>(service)).toBeInstanceOf(service);
      await app.close();
    }
  });
});
