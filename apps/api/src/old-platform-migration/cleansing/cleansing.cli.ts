import { failureClass } from "../people/people-writer.js";
import {
  CleansingRefusal,
  type CleansingReport,
  type CleansingRunOptions,
} from "./cleansing.service.js";

const USAGE = "usage: old-platform:cleanse [--raw-prefix <prefix>] [--dry-run]";
const TAG = "[old-platform:cleanse]";
const PREFIX = /^[a-z_][a-z0-9_]*$/;

/** `--raw-prefix <p>` / `--raw-prefix=<p>` (default `raw_`) and `--dry-run`; pnpm's `--` is ignored. */
export function parseCleansingArgs(
  argv: readonly string[],
): CleansingRunOptions {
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

export interface CleansingCliIo {
  readonly open: () => Promise<{
    cleansing: { run(o: CleansingRunOptions): Promise<CleansingReport> };
    close: () => Promise<void>;
  }>;
  readonly stdout: (s: string) => void;
  readonly stderr: (s: string) => void;
}

/**
 * #4604 — the operator entry's logic: parse, open the application context,
 * run once. Exit 0 with one JSON report line on stdout; 1 with a reason on
 * stderr. A refusal prints its message (feed names only); any other failure
 * prints the error class and the SQLSTATE only — a driver message can echo a value.
 */
export async function runCleansingCli(
  argv: readonly string[],
  io: CleansingCliIo,
): Promise<number> {
  let options: CleansingRunOptions;
  try {
    options = parseCleansingArgs(argv);
  } catch (err) {
    io.stderr(`${TAG} ${(err as Error).message}\n`);
    return 1;
  }
  const { cleansing, close } = await io.open();
  try {
    const report = await cleansing.run(options);
    io.stdout(`${JSON.stringify(report)}\n`);
    return 0;
  } catch (err) {
    if (err instanceof CleansingRefusal)
      io.stderr(`${TAG} REFUSED — ${err.message}; nothing written\n`);
    else io.stderr(`${TAG} FAILED — ${failureClass(err)}; nothing written\n`);
    return 1;
  } finally {
    await close();
  }
}
