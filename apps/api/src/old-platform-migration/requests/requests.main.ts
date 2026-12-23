import "reflect-metadata";

import { runImportProcess } from "../import-cli.js";
import { OldPlatformRequests, REQUESTS_COMMAND } from "./requests.service.js";

/**
 * #4613 — the operator entry of the old support requests import
 * (`./README.md`, «Running»: the condition for production). Run it after
 * `old-platform:people`. It lives under `src/` so it compiles into the api
 * image's `dist/`; no module imports it.
 *
 *   # on a box, a one-off api container against its database:
 *   sudo docker compose run --rm --no-deps api \
 *     node dist/old-platform-migration/requests/requests.main.js [--dry-run]
 *   # on a workstation, against the dev stand (synthetic raw only):
 *   pnpm --filter @ds/api old-platform:requests -- [--raw-prefix <p>] [--dry-run]
 *
 * Stdout is one JSON line, `RequestsReport`.
 */
runImportProcess(REQUESTS_COMMAND, async () => {
  const { NestFactory } = await import("@nestjs/core");
  const { OldPlatformRequestsModule } = await import("./requests.module.js");
  const app = await NestFactory.createApplicationContext(
    OldPlatformRequestsModule,
    { logger: ["warn", "error"] },
  );
  const requests = app.get(OldPlatformRequests);
  return { run: (o) => requests.run(o), close: () => app.close() };
});
