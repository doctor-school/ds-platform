import "reflect-metadata";

import { runImportProcess } from "../import-cli.js";
import {
  FILES_COMMAND,
  OldPlatformFiles,
  parseFilesArgs,
} from "./files.service.js";

/**
 * #4606 — the operator entry of the old files import (`./README.md`). Run it
 * after `old-platform:people` and `old-platform:speakers`, and again after
 * #4612. It lives under `src/` so it compiles into the api image's `dist/`; no
 * module imports it.
 *
 *   # on a box, a one-off api container against its database and store:
 *   sudo docker compose run --rm --no-deps -v <dir>:/old-files:ro api \
 *     node dist/old-platform-migration/files/files.main.js --files /old-files [--dry-run]
 *   # on a workstation, against the dev stand (synthetic raw and files only):
 *   pnpm --filter @ds/api old-platform:files -- --files <dir> [--raw-prefix <p>] [--dry-run]
 *
 * Stdout is one JSON line, `FilesReport`.
 */
runImportProcess(
  FILES_COMMAND,
  async () => {
    const { NestFactory } = await import("@nestjs/core");
    const { OldPlatformFilesModule } = await import("./files.module.js");
    const app = await NestFactory.createApplicationContext(
      OldPlatformFilesModule,
      { logger: ["warn", "error"] },
    );
    const files = app.get(OldPlatformFiles);
    return { run: (o) => files.run(o), close: () => app.close() };
  },
  parseFilesArgs,
);
