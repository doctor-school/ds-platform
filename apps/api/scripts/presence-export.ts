#!/usr/bin/env tsx
import "reflect-metadata";

import {
  bootstrapAndExport,
  reserveStdout,
} from "../src/room/presence-export-cli.js";

/**
 * 006 EARS-5 manual sponsor export (design §5). Boots an HTTP-less Nest
 * application context, reads the outcomes of those who attended one ended event,
 * prints the `EventPresence` JSON, and exits. NOT an HTTP endpoint — the
 * per-doctor presence data is never exposed on a public surface (EARS-8).
 *
 * Run with the dev-stand env injected (no dotenv autoload — see
 * `.claude/rules/dev-stand.md` / `reference_local_api_portal_live_run_recipe`):
 *
 *   set -a; source ~/.ds-platform/.env.local; set +a
 *   pnpm --filter @ds/api presence:export -- <event-id-or-slug>
 *
 * The machine-readable JSON is the script's stdout contract: nothing else goes
 * there, and the code is 0 only when all of it was handed over. It exits non-zero
 * on failure (an event that has not ended and a reader that closed early included)
 * so an ops wrapper sees it.
 */
async function main(): Promise<void> {
  // `pnpm --filter @ds/api presence:export -- <slug>` forwards the `--` separator
  // as a literal argv token — drop a single leading `--` so the documented recipe
  // resolves `<slug>` as the event ref, not the separator.
  const rawArgs = process.argv.slice(2);
  const args = rawArgs[0] === "--" ? rawArgs.slice(1) : rawArgs;
  const [idOrSlug] = args;
  if (!idOrSlug || args.length > 1) {
    process.stderr.write(
      "[presence:export] usage: presence:export -- <event-id-or-slug>\n",
    );
    process.exit(2);
  }
  const writeResult = reserveStdout();
  const result = await bootstrapAndExport(idOrSlug);
  await writeResult(`${JSON.stringify(result, null, 2)}\n`);
}

main()
  .then(() => process.exit(0))
  .catch((err: unknown) => {
    process.stderr.write(
      `[presence:export] FAILED — ${
        err instanceof Error ? (err.stack ?? err.message) : String(err)
      }\n`,
    );
    process.exit(1);
  });
