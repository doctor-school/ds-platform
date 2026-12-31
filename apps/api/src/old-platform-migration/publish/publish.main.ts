import "reflect-metadata";

import { runImportProcess } from "../import-cli.js";
import { OldPlatformPublish, PUBLISH_COMMAND } from "./publish.service.js";

/**
 * #4498 — the operator entry that publishes the old speakers and partners. Run
 * it after `old-platform:programmes`. It lives under `src/` so it compiles into
 * the api image's `dist/`; no module imports it.
 *
 *   # on a box, a one-off api container against its database:
 *   sudo docker compose run --rm --no-deps api \
 *     node dist/old-platform-migration/publish/publish.main.js [--dry-run]
 *   # on a workstation, against the dev stand:
 *   pnpm --filter @ds/api old-platform:publish -- [--dry-run]
 *
 * It reads no raw table, so `--raw-prefix` changes nothing. Stdout is one JSON
 * line, `PublishReport`.
 */
runImportProcess(PUBLISH_COMMAND, async () => {
  const { NestFactory } = await import("@nestjs/core");
  const { OldPlatformPublishModule } = await import("./publish.module.js");
  const app = await NestFactory.createApplicationContext(
    OldPlatformPublishModule,
    { logger: ["warn", "error"] },
  );
  const publish = app.get(OldPlatformPublish);
  return { run: (o) => publish.run(o), close: () => app.close() };
});
