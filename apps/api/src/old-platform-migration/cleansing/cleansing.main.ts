import "reflect-metadata";

import { runCleansingCli } from "./cleansing.cli.js";
import { OldPlatformCleansing } from "./cleansing.service.js";

/**
 * #4604 — the operator entry of the old-platform cleansing step (`./README.md`).
 * Boots an HTTP-less Nest application context and drives
 * `OldPlatformCleansing` once over the raw layer. The entry lives under `src/`
 * so it compiles into the api image's `dist/`; it exports nothing and no
 * module imports it.
 *
 *   # on a box, a one-off api container against its database:
 *   sudo docker compose run --rm --no-deps api \
 *     node dist/old-platform-migration/cleansing/cleansing.main.js [--dry-run]
 *   # on a workstation, against the dev stand (synthetic raw only):
 *   pnpm --filter @ds/api old-platform:cleanse -- [--raw-prefix <p>] [--dry-run]
 *
 * Stdout is one JSON line, `CleansingReport` — counts and rule ids only.
 */
async function open() {
  const { NestFactory } = await import("@nestjs/core");
  const { AppModule } = await import("../../app.module.js");
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ["warn", "error"],
  });
  return { cleansing: app.get(OldPlatformCleansing), close: () => app.close() };
}

// Stdout is the operator's machine contract: it carries the report line only.
const writeReport = process.stdout.write.bind(process.stdout);
process.stdout.write = process.stderr.write.bind(
  process.stderr,
) as typeof process.stdout.write;

// The exit CODE is set, never forced with `process.exit()`: the Nest context
// and the pg pool are still closing their handles when the run resolves.
void runCleansingCli(process.argv.slice(2), {
  open,
  stdout: (s) => void writeReport(s),
  stderr: (s) => void process.stderr.write(s),
}).then(
  (code) => {
    process.exitCode = code;
  },
  () => {
    process.stderr.write("[old-platform:cleanse] FAILED; nothing written\n");
    process.exitCode = 1;
  },
);
