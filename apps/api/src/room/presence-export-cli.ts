import { Logger, type INestApplicationContext } from "@nestjs/common";
import type { EventPresence } from "@ds/schemas";

import { PresenceExportService } from "./presence-export.service.js";

/**
 * 006 EARS-5 — the **manual sponsor export** trigger (design §5). The operator
 * runs this standalone CLI to print the `EventPresence` JSON of one ended event.
 * Keeping it a script (not an HTTP route) is deliberate — the presence data is
 * never exposed on a public surface (EARS-8), so there is no under-authorized
 * read endpoint to secure. Run via `pnpm --filter @ds/api presence:export --
 * <event-id-or-slug>`.
 *
 * The pure {@link runPresenceExport} is testable with a context double; the
 * Nest-boot half ({@link bootstrapAndExport}) is exercised live against the
 * dev-stand (mirrors the #119 reconcile CLI).
 */

/** Export one event against an already-booted Nest context, then close it. */
export async function runPresenceExport(
  app: INestApplicationContext,
  idOrSlug: string,
): Promise<EventPresence> {
  try {
    return await app
      .get(PresenceExportService, { strict: false })
      .exportEvent(idOrSlug);
  } finally {
    await app.close();
  }
}

/**
 * Boot an HTTP-less Nest application context, run one export, log + return it.
 * The entry script ({@link file://../../scripts/presence-export.ts}) calls this;
 * it is also importable for an ops harness.
 */
export async function bootstrapAndExport(
  idOrSlug: string,
): Promise<EventPresence> {
  const logger = new Logger("PresenceExportCli");
  // Lazy imports so a unit test of `runPresenceExport` never boots Nest.
  const { NestFactory } = await import("@nestjs/core");
  const { AppModule } = await import("../app.module.js");
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ["warn", "error"],
  });
  const result = await runPresenceExport(app, idOrSlug);
  logger.log(
    `presence export for ${idOrSlug} — ${result.doctors.length} doctor(s)`,
  );
  return result;
}
