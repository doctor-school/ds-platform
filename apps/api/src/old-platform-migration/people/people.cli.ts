import type { AccountCheckReport } from "./people-account-check.js";
import type { PeopleReport } from "./people-report.js";
import { MAX_CONCURRENCY, type PeopleRunOptions } from "./people.service.js";
import { PeopleRefusal } from "./source-records.js";

const USAGE = `usage: old-platform:people [--raw-prefix <prefix>] [--limit <n>] [--concurrency <1..${MAX_CONCURRENCY}>] [--dry-run] | --check-accounts`;
const TAG = "[old-platform:people]";
const PREFIX = /^[a-z_][a-z0-9_]*$/;
const VALUES = ["--raw-prefix", "--limit", "--concurrency"] as const;

export type PeopleCliOptions = Omit<PeopleRunOptions, "progress"> & {
  /** #4894: only the account check and repair over every account the import owns. */
  readonly checkAccounts?: true;
};

/** A value flag is `--flag <v>` or `--flag=<v>`; pnpm's `--` is ignored. */
export function parsePeopleArgs(argv: readonly string[]): PeopleCliOptions {
  const given = new Map<string, string>();
  let dryRun = false;
  let checkAccounts = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === "--") continue;
    if (arg === "--dry-run") {
      dryRun = true;
      continue;
    }
    if (arg === "--check-accounts") {
      if (checkAccounts) throw new Error(USAGE);
      checkAccounts = true;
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
  // The check writes no person: a person option has no meaning beside it.
  if (checkAccounts && (dryRun || given.size > 0)) throw new Error(USAGE);
  return {
    rawPrefix,
    dryRun,
    ...(limit === undefined ? {} : { limit }),
    ...(concurrency === undefined ? {} : { concurrency }),
    ...(checkAccounts ? { checkAccounts: true as const } : {}),
  };
}

export interface PeopleCliIo {
  readonly open: () => Promise<{
    people: {
      run(o: PeopleRunOptions): Promise<PeopleReport>;
      checkAccounts(): Promise<{ accounts: AccountCheckReport }>;
    };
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
    if (options.checkAccounts) {
      const checked = await people.checkAccounts();
      io.stdout(`${JSON.stringify(checked)}\n`);
      return notRepaired(checked.accounts, io) ? 1 : 0;
    }
    const { checkAccounts: _, ...runOptions } = options;
    const report = await people.run({
      ...runOptions,
      progress: (line) => io.stderr(`${TAG} ${line}\n`),
    });
    io.stdout(`${JSON.stringify(report)}\n`);
    const { persons, failures, stopped, closedUnfinished, accounts } =
      report.run;
    const failed = stopped !== null || Object.keys(failures).length > 0;
    if (failed)
      io.stderr(
        `${TAG} ${stopped === null ? "INCOMPLETE" : `STOPPED (${stopped})`} — ${persons.failed} persons failed, ${persons.remaining} remain; run it again\n`,
      );
    if (closedUnfinished > 0)
      io.stderr(
        `${TAG} INCOMPLETE — ${closedUnfinished} unfinished accounts are deactivated or retired; run it again when they are active\n`,
      );
    const lost = accounts !== null && notRepaired(accounts, io);
    return failed || closedUnfinished > 0 || lost ? 1 : 0;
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

/** #4894: an account the IdP does not list and the repair did not mend; its reason on stderr. */
function notRepaired(accounts: AccountCheckReport, io: PeopleCliIo): boolean {
  if (accounts.notRepaired === 0) return false;
  io.stderr(
    `${TAG} INCOMPLETE — ${accounts.missing} accounts the import made are missing at the IdP, ${accounts.notRepaired} not repaired — failed at ${Object.keys(accounts.failures).join(", ")}\n`,
  );
  return true;
}
