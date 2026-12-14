import "reflect-metadata";

import { NestFactory, ModulesContainer } from "@nestjs/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { IDP_CLIENT } from "../../src/auth/idp/idp.types.js";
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
