import type { INestApplicationContext } from "@nestjs/common";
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

/**
 * Keep stdout for the JSON of the command: from here on everything else written
 * to it (the Nest logger, a `console` call of the api) goes to stderr. Returns
 * the one writer of the real stdout. It resolves when the last byte is handed
 * over and rejects when the reader has closed the pipe, so the caller may exit
 * only after it: `process.exit` drops what a full pipe has not taken yet.
 */
export function reserveStdout(): (text: string) => Promise<void> {
  const write = process.stdout.write.bind(process.stdout);
  process.stdout.write = process.stderr.write.bind(
    process.stderr,
  ) as typeof process.stdout.write;
  return (text) =>
    new Promise((done, failed) => {
      // A closed pipe is also an `error` event, which kills the process unheard.
      process.stdout.on("error", failed);
      write(text, (err) => (err ? failed(err) : done()));
    });
}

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
 * Boot an HTTP-less Nest application context, run one export, report the number
 * of doctors on stderr and return the export.
 * The entry script ({@link file://../../scripts/presence-export.ts}) calls this;
 * it is also importable for an ops harness.
 */
export async function bootstrapAndExport(
  idOrSlug: string,
): Promise<EventPresence> {
  // Lazy imports so a unit test of `runPresenceExport` never boots Nest.
  const { NestFactory } = await import("@nestjs/core");
  const { AppModule } = await import("../app.module.js");
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ["warn", "error"],
  });
  const result = await runPresenceExport(app, idOrSlug);
  process.stderr.write(
    `[presence:export] ${idOrSlug} — ${result.doctors.length} doctor(s)\n`,
  );
  return result;
}
