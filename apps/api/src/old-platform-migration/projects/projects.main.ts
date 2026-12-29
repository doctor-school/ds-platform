import "reflect-metadata";

import { runImportProcess } from "../import-cli.js";
import { OldPlatformProjects, PROJECTS_COMMAND } from "./projects.service.js";

/**
 * #4612 — the operator entry of the old partners and projects import. Run
 * `old-platform:files` after it. It lives under `src/` so it compiles into the
 * api image's `dist/`; no module imports it.
 *
 *   # on a box, a one-off api container against its database:
 *   sudo docker compose run --rm --no-deps api \
 *     node dist/old-platform-migration/projects/projects.main.js [--dry-run]
 *   # on a workstation, against the dev stand (synthetic raw only):
 *   pnpm --filter @ds/api old-platform:projects -- [--raw-prefix <p>] [--dry-run]
 *
 * Stdout is one JSON line, `ProjectsReport`.
 */
runImportProcess(PROJECTS_COMMAND, async () => {
  const { NestFactory } = await import("@nestjs/core");
  const { OldPlatformProjectsModule } = await import("./projects.module.js");
  const app = await NestFactory.createApplicationContext(
    OldPlatformProjectsModule,
    { logger: ["warn", "error"] },
  );
  const projects = app.get(OldPlatformProjects);
  return { run: (o) => projects.run(o), close: () => app.close() };
});
