import type { PeopleReport } from "./people-report.js";
import type { PeopleRunOptions } from "./people.service.js";
import { PeopleRefusal } from "./source-records.js";

const USAGE = "usage: old-platform:people [--raw-prefix <prefix>] --dry-run";
const TAG = "[old-platform:people]";
const PREFIX = /^[a-z_][a-z0-9_]*$/;

export interface PeopleCliOptions extends PeopleRunOptions {
  readonly dryRun: boolean;
}

/** `--raw-prefix <p>` / `--raw-prefix=<p>` (default `raw_`) and `--dry-run`; pnpm's `--` is ignored. */
export function parsePeopleArgs(argv: readonly string[]): PeopleCliOptions {
  let rawPrefix = "raw_";
  let dryRun = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === "--") continue;
    if (arg === "--dry-run") dryRun = true;
    else if (arg.startsWith("--raw-prefix="))
      rawPrefix = arg.slice("--raw-prefix=".length);
    else if (arg === "--raw-prefix") {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) throw new Error(USAGE);
      rawPrefix = next;
      i += 1;
    } else throw new Error(USAGE);
  }
  if (!PREFIX.test(rawPrefix)) throw new Error(USAGE);
  return { rawPrefix, dryRun };
}

export interface PeopleCliIo {
  readonly open: () => Promise<{
    people: { dryRun(o: PeopleRunOptions): Promise<PeopleReport> };
    close: () => Promise<void>;
  }>;
  readonly stdout: (s: string) => void;
  readonly stderr: (s: string) => void;
}

/**
 * #4490 — the operator entry's logic: parse, open the application context,
 * plan once. Exit 0 with one JSON report line on stdout; 1 with a reason on
 * stderr. Only a dry run exists so far: without `--dry-run` the command
 * refuses before anything is opened. A refusal prints its message (table,
 * column and entity names, counts); any other failure prints the error class
 * only — a driver message can echo a value.
 */
export async function runPeopleCli(
  argv: readonly string[],
  io: PeopleCliIo,
): Promise<number> {
  let options: PeopleCliOptions;
  try {
    options = parsePeopleArgs(argv);
  } catch (err) {
    io.stderr(`${TAG} ${(err as Error).message}\n`);
    return 1;
  }
  if (!options.dryRun) {
    io.stderr(
      `${TAG} REFUSED — writes land with #4490 PR B2; run with --dry-run; nothing written\n`,
    );
    return 1;
  }
  const { people, close } = await io.open();
  try {
    const report = await people.dryRun({ rawPrefix: options.rawPrefix });
    io.stdout(`${JSON.stringify(report)}\n`);
    return 0;
  } catch (err) {
    if (err instanceof PeopleRefusal)
      io.stderr(`${TAG} REFUSED — ${err.message}; nothing written\n`);
    else
      io.stderr(
        `${TAG} FAILED — ${err instanceof Error ? err.name : "unknown error"}; nothing written\n`,
      );
    return 1;
  } finally {
    await close();
  }
}
