import type { PeopleReport } from "./people-report.js";
import { MAX_CONCURRENCY, type PeopleRunOptions } from "./people.service.js";
import { PeopleRefusal } from "./source-records.js";

const USAGE = `usage: old-platform:people [--raw-prefix <prefix>] [--limit <n>] [--concurrency <1..${MAX_CONCURRENCY}>] [--dry-run]`;
const TAG = "[old-platform:people]";
const PREFIX = /^[a-z_][a-z0-9_]*$/;
const VALUES = ["--raw-prefix", "--limit", "--concurrency"] as const;

export type PeopleCliOptions = Omit<PeopleRunOptions, "progress">;

/** A value flag is `--flag <v>` or `--flag=<v>`; pnpm's `--` is ignored. */
export function parsePeopleArgs(argv: readonly string[]): PeopleCliOptions {
  const given = new Map<string, string>();
  let dryRun = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === "--") continue;
    if (arg === "--dry-run") {
      dryRun = true;
      continue;
    }
    const flag = VALUES.find((f) => arg === f || arg.startsWith(`${f}=`));
    if (flag === undefined || given.has(flag)) throw new Error(USAGE);
    const value = arg === flag ? argv[(i += 1)] : arg.slice(flag.length + 1);
    if (value === undefined || value.startsWith("--")) throw new Error(USAGE);
    given.set(flag, value);
  }
  const rawPrefix = given.get("--raw-prefix") ?? "raw_";
  if (!PREFIX.test(rawPrefix)) throw new Error(USAGE);
  const count = (flag: string, max: number) => {
    const v = given.get(flag);
    if (v === undefined) return undefined;
    if (!/^[1-9]\d{0,8}$/.test(v) || Number(v) > max) throw new Error(USAGE);
    return Number(v);
  };
  const limit = count("--limit", Infinity);
  const concurrency = count("--concurrency", MAX_CONCURRENCY);
  return {
    rawPrefix,
    dryRun,
    ...(limit === undefined ? {} : { limit }),
    ...(concurrency === undefined ? {} : { concurrency }),
  };
}

export interface PeopleCliIo {
  readonly open: () => Promise<{
    people: { run(o: PeopleRunOptions): Promise<PeopleReport> };
    close: () => Promise<void>;
  }>;
  readonly stdout: (s: string) => void;
  readonly stderr: (s: string) => void;
}

/**
 * #4490 — the operator entry's logic: parse, open the application context,
 * run once. Exit 0 with one JSON report line on stdout; 1 with the same line
 * and a reason on stderr when a person failed, the run stopped or an
 * unfinished account is closed; 1 with a reason only when the run ended before it wrote anything. A refusal prints
 * its message (table, column and entity names, counts); any other failure
 * prints the error class only — a driver message can echo a value.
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
  const { people, close } = await io.open();
  try {
    const report = await people.run({
      ...options,
      progress: (line) => io.stderr(`${TAG} ${line}\n`),
    });
    io.stdout(`${JSON.stringify(report)}\n`);
    const { persons, failures, stopped, closedUnfinished } = report.run;
    const failed = stopped !== null || Object.keys(failures).length > 0;
    if (failed)
      io.stderr(
        `${TAG} ${stopped === null ? "INCOMPLETE" : `STOPPED (${stopped})`} — ${persons.failed} persons failed, ${persons.remaining} remain; run it again\n`,
      );
    if (closedUnfinished > 0)
      io.stderr(
        `${TAG} INCOMPLETE — ${closedUnfinished} unfinished accounts are deactivated or retired; run it again when they are active\n`,
      );
    return failed || closedUnfinished > 0 ? 1 : 0;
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
