import "reflect-metadata";

import { runSpeakersCli } from "./speakers.cli.js";
import { OldPlatformSpeakers } from "./speakers.service.js";

/**
 * #4611 — the operator entry of the old-platform speakers import
 * (`./README.md`). Run it after `old-platform:people`. It lives under `src/`
 * so it compiles into the api image's `dist/`; no module imports it.
 *
 *   # on a box, a one-off api container against its database:
 *   sudo docker compose run --rm --no-deps api \
 *     node dist/old-platform-migration/speakers/speakers.main.js [--dry-run]
 *   # on a workstation, against the dev stand (synthetic raw only):
 *   pnpm --filter @ds/api old-platform:speakers -- [--raw-prefix <p>] [--dry-run]
 *
 * Stdout is one JSON line, `SpeakersReport` — counts, reasons and DS ids only.
 */
async function open() {
  const { NestFactory } = await import("@nestjs/core");
  const { OldPlatformSpeakersModule } = await import("./speakers.module.js");
  const app = await NestFactory.createApplicationContext(
    OldPlatformSpeakersModule,
    { logger: ["warn", "error"] },
  );
  return { speakers: app.get(OldPlatformSpeakers), close: () => app.close() };
}

// Stdout is the operator's machine contract: it carries the report line only.
const writeReport = process.stdout.write.bind(process.stdout);
process.stdout.write = process.stderr.write.bind(
  process.stderr,
) as typeof process.stdout.write;

// The exit CODE is set, never forced with `process.exit()`: the Nest context
// and the pg pool are still closing their handles when the run resolves.
void runSpeakersCli(process.argv.slice(2), {
  open,
  stdout: (s) => void writeReport(s),
  stderr: (s) => void process.stderr.write(s),
}).then(
  (code) => {
    process.exitCode = code;
  },
  () => {
    process.stderr.write("[old-platform:speakers] FAILED\n");
    process.exitCode = 1;
  },
);
