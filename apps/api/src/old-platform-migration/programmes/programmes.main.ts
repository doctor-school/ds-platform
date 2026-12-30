import "reflect-metadata";

import { runImportProcess } from "../import-cli.js";
import {
  OldPlatformProgrammes,
  PROGRAMMES_COMMAND,
} from "./programmes.service.js";

/**
 * #4612 — the operator entry of the import of old programmes, people, files and
 * pictures; `old-platform:events` runs before it. It lives under `src/` so it
 * compiles into the api image's `dist/`; no module imports it.
 *
 *   # on a box, a one-off api container against its database:
 *   sudo docker compose run --rm --no-deps api \
 *     node dist/old-platform-migration/programmes/programmes.main.js [--dry-run]
 *   # on a workstation, against the dev stand (synthetic raw only):
 *   pnpm --filter @ds/api old-platform:programmes -- [--raw-prefix <p>] [--dry-run]
 *
 * Stdout is one JSON line, `ProgrammesReport`.
 */
runImportProcess(PROGRAMMES_COMMAND, async () => {
  const { NestFactory } = await import("@nestjs/core");
  const { OldPlatformProgrammesModule } =
    await import("./programmes.module.js");
  const app = await NestFactory.createApplicationContext(
    OldPlatformProgrammesModule,
    { logger: ["warn", "error"] },
  );
  const programmes = app.get(OldPlatformProgrammes);
  return { run: (o) => programmes.run(o), close: () => app.close() };
});
