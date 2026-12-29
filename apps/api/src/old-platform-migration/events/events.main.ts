import "reflect-metadata";

import { runImportProcess } from "../import-cli.js";
import { OldPlatformEvents, EVENTS_COMMAND } from "./events.service.js";

/**
 * #4612 — the operator entry of the old events import; `old-platform:projects`
 * runs before it. It lives under `src/` so it compiles into the
 * api image's `dist/`; no module imports it.
 *
 *   # on a box, a one-off api container against its database:
 *   sudo docker compose run --rm --no-deps api \
 *     node dist/old-platform-migration/events/events.main.js [--dry-run]
 *   # on a workstation, against the dev stand (synthetic raw only):
 *   pnpm --filter @ds/api old-platform:events -- [--raw-prefix <p>] [--dry-run]
 *
 * Stdout is one JSON line, `EventsReport`.
 */
runImportProcess(EVENTS_COMMAND, async () => {
  const { NestFactory } = await import("@nestjs/core");
  const { OldPlatformEventsModule } = await import("./events.module.js");
  const app = await NestFactory.createApplicationContext(
    OldPlatformEventsModule,
    { logger: ["warn", "error"] },
  );
  const events = app.get(OldPlatformEvents);
  return { run: (o) => events.run(o), close: () => app.close() };
});
