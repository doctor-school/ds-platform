import "reflect-metadata";

import { runImportProcess } from "../import-cli.js";
import {
  OldPlatformRegistrations,
  REGISTRATIONS_COMMAND,
} from "./registrations.service.js";

/**
 * #4491 — the operator entry of the old registrations import;
 * `old-platform:people` and `old-platform:events` run before it. It lives under
 * `src/` so it compiles into the api image's `dist/`; no module imports it.
 *
 *   # on a box, a one-off api container against its database:
 *   sudo docker compose run --rm --no-deps api \
 *     node dist/old-platform-migration/registrations/registrations.main.js [--dry-run]
 *   # on a workstation, against the dev stand (synthetic raw only):
 *   pnpm --filter @ds/api old-platform:registrations -- [--raw-prefix <p>] [--dry-run]
 *
 * Stdout is one JSON line, `RegistrationsReport`.
 */
runImportProcess(REGISTRATIONS_COMMAND, async () => {
  const { NestFactory } = await import("@nestjs/core");
  const { OldPlatformRegistrationsModule } =
    await import("./registrations.module.js");
  const app = await NestFactory.createApplicationContext(
    OldPlatformRegistrationsModule,
    { logger: ["warn", "error"] },
  );
  const registrations = app.get(OldPlatformRegistrations);
  return { run: (o) => registrations.run(o), close: () => app.close() };
});
