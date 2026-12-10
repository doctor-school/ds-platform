import "reflect-metadata";

import { runOldPlatformImportCli } from "./old-platform-import.cli.js";
import { OldPlatformImport } from "./old-platform-import.service.js";

/**
 * 043 EARS-1 (#4358) — the operator entry of the old-platform people import
 * (043-design §1). It validates the exports first, then boots an HTTP-less
 * Nest application context and drives `OldPlatformImport` once. The entry
 * lives under `src/` so it compiles into the api image's `dist/`; it exports
 * nothing and no module imports it.
 *
 *   # on the API host — a one-off api container, the export mounted read-only:
 *   sudo docker compose run --rm --no-deps -v /srv/old-platform-export:/import:ro api \
 *     node dist/old-platform-import/old-platform-import.main.js --source /import [--dry-run]
 *   # on a workstation, against the dev stand (synthetic fixtures only):
 *   pnpm --filter @ds/api old-platform:import -- --source <dir> [--dry-run]
 *
 * Stdout is one JSON line, `OldPlatformImportReport` — counts only.
 */
async function open() {
  const { NestFactory } = await import("@nestjs/core");
  const { AppModule } = await import("../app.module.js");
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ["warn", "error"],
  });
  return { importer: app.get(OldPlatformImport), close: () => app.close() };
}

// Stdout is the operator's machine contract: it carries the report line only.
// Every other line the booted application writes (Nest's console logger, the
// modules' start-up diagnostics) goes to stderr.
const writeReport = process.stdout.write.bind(process.stdout);
process.stdout.write = process.stderr.write.bind(
  process.stderr,
) as typeof process.stdout.write;

// The exit CODE is set, never forced with `process.exit()`: the Nest context
// and the pg pool are still closing their handles when the run resolves.
void runOldPlatformImportCli(process.argv.slice(2), {
  open,
  stdout: (s) => void writeReport(s),
  stderr: (s) => void process.stderr.write(s),
}).then(
  (code) => {
    process.exitCode = code;
  },
  () => {
    process.stderr.write(
      "[old-platform:import] FAILED; nothing more written\n",
    );
    process.exitCode = 1;
  },
);
