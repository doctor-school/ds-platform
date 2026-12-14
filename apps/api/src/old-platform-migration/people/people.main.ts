import "reflect-metadata";

import { runPeopleCli } from "./people.cli.js";
import { OldPlatformPeople } from "./people.service.js";

/**
 * #4490 — the operator entry of the old-platform people import (`./README.md`).
 * Boots an HTTP-less Nest application context and drives `OldPlatformPeople`
 * once over the raw layer. The entry lives under `src/` so it compiles into
 * the api image's `dist/`; it exports nothing and no module imports it.
 *
 *   # on a box, a one-off api container against its database:
 *   sudo docker compose run --rm --no-deps api \
 *     node dist/old-platform-migration/people/people.main.js [--dry-run]
 *   # on a workstation, against the dev stand (synthetic raw only):
 *   pnpm --filter @ds/api old-platform:people -- [--raw-prefix <p>] [--dry-run]
 *
 * Stdout is one JSON line, `PeopleReport` — counts and rule ids only.
 */
async function open() {
  // The periodic reconcile sweep belongs to the API process. Here it would
  // enumerate the IdP beside the import, and its error line can echo a value.
  process.env["RECONCILE_SWEEP_INTERVAL_MS"] = "0";
  const { NestFactory } = await import("@nestjs/core");
  const { AppModule } = await import("../../app.module.js");
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ["warn", "error"],
  });
  return { people: app.get(OldPlatformPeople), close: () => app.close() };
}

// Stdout is the operator's machine contract: it carries the report line only.
const writeReport = process.stdout.write.bind(process.stdout);
process.stdout.write = process.stderr.write.bind(
  process.stderr,
) as typeof process.stdout.write;

// The exit CODE is set, never forced with `process.exit()`: the Nest context
// and the pg pool are still closing their handles when the run resolves.
void runPeopleCli(process.argv.slice(2), {
  open,
  stdout: (s) => void writeReport(s),
  stderr: (s) => void process.stderr.write(s),
}).then(
  (code) => {
    process.exitCode = code;
  },
  () => {
    process.stderr.write("[old-platform:people] FAILED\n");
    process.exitCode = 1;
  },
);
