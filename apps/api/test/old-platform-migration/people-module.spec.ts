import "reflect-metadata";

import { NestFactory, ModulesContainer } from "@nestjs/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ZitadelIdpClient } from "../../src/auth/idp/zitadel.idp.js";
import { IDP_CLIENT } from "../../src/auth/idp/idp.types.js";
import { DRIZZLE_POOL } from "../../src/database/database.tokens.js";
import { runPeopleCli } from "../../src/old-platform-migration/people/people.cli.js";
import { OldPlatformPeopleModule } from "../../src/old-platform-migration/people/people.module.js";
import { OldPlatformPeople } from "../../src/old-platform-migration/people/people.service.js";

/**
 * #4490 — the process of the import: the context `people.main.ts` opens. The
 * database pool connects on its first query, so booting reaches no server.
 */
describe("#4490 old-platform:people process", () => {
  beforeEach(() => {
    vi.stubEnv("DATABASE_URL", "postgres://u:p@127.0.0.1:1/none");
    vi.stubEnv("IDP_ISSUER", "");
    vi.stubEnv("IDP_SERVICE_TOKEN", "");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  /** The command over the real module; the pool refuses every connection. */
  const command = async (...argv: string[]) => {
    const app = await NestFactory.createApplicationContext(
      OldPlatformPeopleModule,
      { logger: false, abortOnError: false },
    );
    const connect = vi
      .spyOn(app.get(DRIZZLE_POOL), "connect")
      .mockRejectedValue(new Error("no database here"));
    const err: string[] = [];
    const code = await runPeopleCli(argv, {
      open: async () => ({
        people: app.get(OldPlatformPeople),
        close: () => app.close(),
      }),
      stdout: () => undefined,
      stderr: (s) => void err.push(s),
    });
    return { code, err: err.join(""), connected: connect.mock.calls.length };
  };

  it("#4490: a writing run without a real IdP is refused by the missing names before any connection; a dry run needs no IdP", async () => {
    for (const [issuer, token, names] of [
      ["", "", "IDP_ISSUER, IDP_SERVICE_TOKEN"],
      ["https://idp.example", "", "IDP_SERVICE_TOKEN"],
      ["", "secret-value", "IDP_ISSUER"],
    ] as const) {
      vi.stubEnv("IDP_ISSUER", issuer);
      vi.stubEnv("IDP_SERVICE_TOKEN", token);
      expect(await command()).toEqual({
        code: 1,
        err: `[old-platform:people] REFUSED — no IdP to write to, not set: ${names}; nothing written\n`,
        connected: 0,
      });
      expect((await command("--dry-run")).connected).toBe(1);
    }
  });

  it("#4490: with both IdP settings the real adapter is used and the run goes on to the database", async () => {
    vi.stubEnv("IDP_ISSUER", "https://idp.example");
    vi.stubEnv("IDP_SERVICE_TOKEN", "secret-value");
    const app = await NestFactory.createApplicationContext(
      OldPlatformPeopleModule,
      { logger: false, abortOnError: false },
    );
    expect(app.get(IDP_CLIENT)).toBeInstanceOf(ZitadelIdpClient);
    await app.close();
    expect((await command()).connected).toBe(1);
  });

  it("#4490: boots the import alone — no timer, no startup hook, no scheduler, no mailer", async () => {
    const timers = [
      vi.spyOn(globalThis, "setInterval"),
      vi.spyOn(globalThis, "setTimeout"),
    ];
    const app = await NestFactory.createApplicationContext(
      OldPlatformPeopleModule,
      { logger: false, abortOnError: false },
    );
    try {
      expect(app.get(OldPlatformPeople)).toBeInstanceOf(OldPlatformPeople);
      for (const t of timers) expect(t).not.toHaveBeenCalled();
      const modules = [...app.get(ModulesContainer).values()];
      expect(modules.map((m) => m.metatype.name).sort()).toEqual([
        "DatabaseModule",
        "InternalCoreModule",
        "OldPlatformPeopleModule",
      ]);
      const started = modules
        .flatMap((m) => [...m.providers.values()])
        .map((p) => p.instance as Record<string, unknown> | null)
        .filter(
          (i) =>
            typeof i?.["onModuleInit"] === "function" ||
            typeof i?.["onApplicationBootstrap"] === "function",
        );
      expect(started).toEqual([]);
      expect(
        (app.get(IDP_CLIENT) as { mailer?: unknown }).mailer,
      ).toBeUndefined();
    } finally {
      await app.close();
    }
  });
});
