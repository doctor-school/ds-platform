import {
  ACCOUNT_REPAIR_LIMIT,
  type AccountCheckReport,
  type AccountRestoreReport,
  type HalfDoneRepair,
} from "./people-account-check.js";
import type { PeopleReport } from "./people-report.js";
import {
  MAX_CONCURRENCY,
  type AccountCheckOptions,
  type PeopleRunOptions,
} from "./people.service.js";
import { PeopleRefusal } from "./source-records.js";

const USAGE = `usage: old-platform:people [--raw-prefix <prefix>] [--limit <n>] [--concurrency <1..${MAX_CONCURRENCY}>] [--repair-limit <n>] [--dry-run] | --check-accounts [--repair-limit <n>] | --restore-account <users.id>`;
const TAG = "[old-platform:people]";
/** The box run of `./README.md`, «Run»: what the operator pastes to mend an account. */
const COMMAND =
  "sudo docker compose run --rm --no-deps api node dist/old-platform-migration/people/people.main.js";
const PREFIX = /^[a-z_][a-z0-9_]*$/;
const USER_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const VALUES = [
  "--raw-prefix",
  "--limit",
  "--concurrency",
  "--repair-limit",
  "--restore-account",
] as const;

export type PeopleCliOptions = Omit<
  PeopleRunOptions,
  "progress" | "deleting" | "halfDone"
> & {
  /** #4894: only the account check and repair over every account the import owns. */
  readonly checkAccounts?: true;
  /** #4904: only the restore of this one account, by its `users.id`. */
  readonly restoreAccount?: string;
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
  const repairLimit = count("--repair-limit", Infinity);
  // The check writes no person: a person option has no meaning beside it.
  const personOptions = [...given.keys()].filter((f) => f !== "--repair-limit");
  if (checkAccounts && (dryRun || personOptions.length > 0))
    throw new Error(USAGE);
  // A dry run repairs nothing.
  if (dryRun && repairLimit !== undefined) throw new Error(USAGE);
  const restoreAccount = given.get("--restore-account");
  if (
    restoreAccount !== undefined &&
    (dryRun || given.size > 1 || !USER_ID.test(restoreAccount))
  )
    throw new Error(USAGE);
  return {
    rawPrefix,
    dryRun,
    ...(limit === undefined ? {} : { limit }),
    ...(concurrency === undefined ? {} : { concurrency }),
    ...(repairLimit === undefined ? {} : { repairLimit }),
    ...(checkAccounts ? { checkAccounts: true as const } : {}),
    ...(restoreAccount === undefined ? {} : { restoreAccount }),
  };
}

export interface PeopleCliIo {
  readonly open: () => Promise<{
    people: {
      run(o: PeopleRunOptions): Promise<PeopleReport>;
      checkAccounts(
        o: AccountCheckOptions,
      ): Promise<{ accounts: AccountCheckReport }>;
      restoreAccount(
        userId: string,
        o: AccountCheckOptions,
      ): Promise<AccountRestoreReport>;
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
  const { checkAccounts, restoreAccount, ...runOptions } = options;
  const deleting = (userId: string) =>
    io.stderr(
      `${TAG} account ${userId}: deleting its IdP user to make it again\n`,
    );
  const halfDone = (repair: HalfDoneRepair) =>
    io.stderr(mendLine(repair, restoreAccount !== undefined));
  try {
    if (restoreAccount !== undefined) {
      const result = await people.restoreAccount(restoreAccount, { halfDone });
      io.stdout(`${JSON.stringify(result)}\n`);
      if (result.restored) return 0;
      io.stderr(`${TAG} NOT RESTORED — failed at ${result.failure}\n`);
      return 1;
    }
    if (checkAccounts) {
      const checked = await people.checkAccounts({
        deleting,
        halfDone,
        ...(options.repairLimit === undefined
          ? {}
          : { repairLimit: options.repairLimit }),
      });
      io.stdout(`${JSON.stringify(checked)}\n`);
      return notRepaired(checked.accounts, io) ? 1 : 0;
    }
    const report = await people.run({
      ...runOptions,
      deleting,
      halfDone,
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

/**
 * #4904: the account a repair or a restore left half done, by its `users.id`
 * only, and what mends it. A restore deletes no user the account had.
 */
function mendLine(
  { userId, next }: HalfDoneRepair,
  restoring: boolean,
): string {
  const account = `${TAG} account ${userId}`;
  const restore = `${COMMAND} --restore-account ${userId}\n`;
  const did = restoring
    ? "is not restored; this run deleted no user of it"
    : "is not repaired; this run deleted its IdP user";
  const whose =
    "Remove no user before you establish whose user holds the address: the people README, «The address is taken»";
  switch (next) {
    case "restore":
      return restoring
        ? `${account} ${did}. Run the same command again only if a repair named this account as one to restore\n`
        : `${account} ${did}. Restore it: ${restore}`;
    case "taken":
      return `${account} ${did}. Its address is taken at the IdP. ${whose}\n`;
    case "leftover":
      return `${account} is not ${restoring ? "restored" : "repaired"}: the delete of the new IdP user this run made for it failed, so that user may still be there. ${whose}\n`;
    case "check":
      return `${account} was not confirmed at the IdP after its new user was made. Check it again: ${COMMAND} --check-accounts\n`;
    case "unknown":
      return `${account}: the IdP did not answer its delete. Read the user's events at the IdP first; only if this run deleted it, restore it: ${restore}`;
  }
}

/** #4904: a mass miss has two reasons; only the IdP's events tell which. */
const REFUSALS = {
  "refused:over-limit": `If such events explain all but ${ACCOUNT_REPAIR_LIMIT} or fewer of the missing accounts, the search is sound: run it again with --repair-limit set to the missing count above. If not, mend the IdP search first`,
  "refused:empty-batch":
    "If such events do not explain all the missing accounts, mend the IdP search first, then run it again. If they do, stop and escalate: no option lifts this refusal",
} as const;

/**
 * #4894: an account the IdP does not list and the repair did not mend; its
 * reason on stderr. An account removed at the IdP (#4904) is told and is no failure.
 */
function notRepaired(accounts: AccountCheckReport, io: PeopleCliIo): boolean {
  if (accounts.removed > 0)
    io.stderr(
      `${TAG} ${accounts.removed} accounts were removed at the IdP and stay as they are\n`,
    );
  if (accounts.notRepaired === 0) return false;
  const refusal = (Object.keys(REFUSALS) as (keyof typeof REFUSALS)[]).find(
    (f) => f in accounts.failures,
  );
  if (refusal !== undefined) {
    io.stderr(
      `${TAG} REFUSED (${refusal}) — ${accounts.missing} accounts missing at the IdP; nothing deleted. Either the IdP search is failing, or accounts removed at the IdP have added up: every check counts them again. A removed account has a user.removed event at the IdP. ${REFUSALS[refusal]}\n`,
    );
    return true;
  }
  io.stderr(
    `${TAG} INCOMPLETE — ${accounts.missing} accounts the import made are missing at the IdP, ${accounts.notRepaired} not repaired — failed at ${Object.keys(accounts.failures).join(", ")}\n`,
  );
  return true;
}
