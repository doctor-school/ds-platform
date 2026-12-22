import { setTimeout as delay } from "node:timers/promises";

import { Inject, Injectable } from "@nestjs/common";
import { users, type DrizzleHandle } from "@ds/db";
import { and, eq, sql } from "drizzle-orm";
import type pg from "pg";

import { auditContextStore } from "../../audit/audit-context.js";
import { withRequestAuditContext } from "../../audit/audit-context.tx.js";
import { IDP_CLIENT, type IdpClient } from "../../auth/idp/idp.types.js";
import { PasswordlessAccounts } from "../../auth/passwordless-accounts.js";
import { DRIZZLE_DB, DRIZZLE_POOL } from "../../database/database.tokens.js";
import { queuePairs, type PairToQueue } from "../cleansing/merge-candidates.js";
import type { PeopleRule } from "../cleansing/people-level.js";
import {
  inMedOrganisationBook,
  medOrganisationBook,
} from "../cleansing/med-organisation-book.js";
import {
  listDictionary,
  medOrganisationByRegion,
  type RegionalOrganisation,
  type InBook,
} from "../cleansing/reference-level.js";
import {
  addWrites,
  applied,
  changesOf,
  isEmpty,
  newAccount,
  noWrites,
  writesOf,
  type ChangeSet,
  type Known,
} from "./people-changes.js";
import { mergeSurvivors } from "../merge-survivors.js";
import {
  ACCOUNT_CHECK_WAITS,
  ACCOUNT_REPAIR_LIMIT,
  checkImportedAccounts,
  restoreImportedAccount,
  type AccountCheckDeps,
  type AccountCheckReport,
  type AccountRestoreReport,
  type HalfDoneRepair,
  type ImportedAccount,
} from "./people-account-check.js";
import { accountPairs } from "./people-pairs.js";
import {
  planPeople,
  type AccountRow,
  type PeoplePlan,
  type PersonPlan,
  type PlanInput,
} from "./people-plan.js";
import {
  peopleReport,
  sorted,
  type PeopleReport,
  type PeopleRunReport,
} from "./people-report.js";
import {
  accountStates,
  BULK_STATEMENT_TIMEOUT,
  UNCLAIMED_SQL,
  UNFINISHED_SQL,
} from "./people-state.js";
import {
  failureClass,
  isPersonRefused,
  isUnavailable,
  AccountClaimed,
  PeopleWriter,
  REPEATED_FAILURES_TO_STOP,
  UNAVAILABLE_FAILURES_TO_STOP,
  type PersonTask,
} from "./people-writer.js";
import { readRawPeople } from "./raw-people.js";
import { payloadCity } from "./source-fields.js";
import {
  buildSourceRecords,
  byCodeUnit,
  PeopleRefusal,
  type RawPeople,
  type ReferenceLinks,
  type SourceRecords,
} from "./source-records.js";

export interface PeoplePlanOptions {
  /** Raw schema prefix: `raw_` reads `raw_bubble` / `raw_directual`. */
  readonly rawPrefix: string;
}

export interface PeopleRunOptions extends PeoplePlanOptions {
  /** Report the changes; write nothing. */
  readonly dryRun: boolean;
  /** Write only the first n persons that need a write. */
  readonly limit?: number;
  readonly concurrency?: number;
  /** Counts only, every `PROGRESS_EVERY` persons. */
  readonly progress?: (line: string) => void;
  /** The waits of the account check (`ACCOUNT_CHECK_WAITS`); tests pass none. */
  readonly checkWaits?: readonly number[];
  /** The most misses the account check repairs (`ACCOUNT_REPAIR_LIMIT`); more is refused. */
  readonly repairLimit?: number;
  /** Told of every account before a repair deletes its IdP user, by `users.id` alone. */
  readonly deleting?: (userId: string) => void;
  /** Told of every account a repair or a restore left half done, by `users.id` alone. */
  readonly halfDone?: (repair: HalfDoneRepair) => void;
}

export type AccountCheckOptions = Pick<
  PeopleRunOptions,
  "checkWaits" | "repairLimit" | "deleting" | "halfDone"
>;

/** SQL over `users u`: an active record the import owns, its account open or closed. */
const IMPORTED_ACCOUNT_SQL = `u.record_status = 'active'
  AND EXISTS (SELECT 1 FROM migration_crosswalk x
               WHERE x.target_table = 'users' AND x.target_id = u.id)`;

/** Persons written at once, so the IdP is never flooded. */
export const DEFAULT_CONCURRENCY = 4;
export const MAX_CONCURRENCY = 16;
export const PROGRESS_EVERY = 500;
/** One run at a time, whoever starts it: a session advisory lock on this name. */
export const PEOPLE_LOCK = "old-platform:people";
/** The names of the absent IdP settings (`string[]`); any — a writing run is refused. */
export const MISSING_IDP_SETTINGS = Symbol("MISSING_IDP_SETTINGS");
/** `merge_candidates.first_seen_run`. */
const RUN = "old-platform:people";

/** The accounts as the run finds them, beside what the planner reads. */
interface DsState extends Omit<PlanInput, "records"> {
  readonly known: Known;
  readonly subs: ReadonlyMap<string, string>;
}

/** The persons with an account to make or fill, and what each one needs. */
interface Work {
  readonly items: readonly {
    readonly task: PersonTask;
    readonly changes: ChangeSet;
  }[];
  /** Persons whose account already holds everything. */
  readonly unchanged: number;
  /** Persons whose account is deactivated or retired. */
  readonly closed: number;
  /** Of those accounts, the ones an interrupted run left unfinished. */
  readonly closedUnfinished: number;
  readonly unchangedConflicts: number;
  /** Accounts with a stored settlement link whose text the crosswalk does not hold. */
  readonly settlementLinksUnsupported: number;
  /** Workplaces with no link: the organisation lies in another region than the doctor's settlement. */
  readonly workplaceLinksRefused: number;
  /** Accounts whose workplaces wait for the cleansing step. */
  readonly workplacesHeld: number;
  /** Association marks with no link: another active membership of the doctor holds their organisation. */
  readonly membershipLinksTaken: number;
}

/**
 * #4490 — the people import. It reads the raw people, the value crosswalk and
 * the accounts already in DS in one READ ONLY snapshot, groups the source
 * records into persons, computes what each account lacks and writes exactly
 * that, one account per transaction. The same input a second time writes
 * nothing; a run stopped at any point is finished by the next one.
 */
@Injectable()
export class OldPlatformPeople {
  // Explicit @Inject tokens — the API boots under `tsx`, which emits no
  // `design:paramtypes`.
  constructor(
    @Inject(DRIZZLE_POOL) private readonly pool: pg.Pool,
    @Inject(DRIZZLE_DB) private readonly db: DrizzleHandle["db"],
    @Inject(PasswordlessAccounts)
    private readonly passwordless: Pick<
      PasswordlessAccounts,
      "createPasswordlessAccount" | "completePasswordlessAccount"
    >,
    @Inject(MISSING_IDP_SETTINGS)
    private readonly missingIdp: readonly string[],
    @Inject(IDP_CLIENT)
    private readonly idp: Pick<
      IdpClient,
      "listUsersBySub" | "deleteUser" | "createUser" | "getUserOrThrow"
    >,
  ) {}

  /**
   * A throw means nothing was written. Once writing starts every failure is
   * counted in the report instead: `run.failures`, `run.stopped`.
   */
  async run(options: PeopleRunOptions): Promise<PeopleReport> {
    if (options.dryRun) return this.execute(options, () => null);
    return this.exclusive((interrupted) => this.execute(options, interrupted));
  }

  /**
   * #4894 — the account check of a writing run over every account the import
   * owns (`migration_crosswalk` → `users`), with its repair: the accounts an
   * earlier run made before the check existed. It writes no person.
   */
  async checkAccounts(
    options: AccountCheckOptions = {},
  ): Promise<{ accounts: AccountCheckReport }> {
    return this.exclusive(async (interrupted) => {
      const { rows } = await this.pool.query<ImportedAccount>(
        `SELECT u.id AS "userId", u.zitadel_sub AS sub
           FROM users u
          WHERE ${IMPORTED_ACCOUNT_SQL}
          ORDER BY u.id`,
      );
      return { accounts: await this.check(rows, options, interrupted) };
    });
  }

  /**
   * #4904 — make the IdP user of one imported account again, because the
   * operator names it: a repair deleted the user and could not finish.
   */
  async restoreAccount(
    userId: string,
    options: AccountCheckOptions = {},
  ): Promise<AccountRestoreReport> {
    return this.exclusive(async (interrupted) => {
      const { rows } = await this.pool.query<ImportedAccount>(
        `SELECT u.id AS "userId", u.zitadel_sub AS sub
           FROM users u
          WHERE u.id = $1 AND ${IMPORTED_ACCOUNT_SQL}`,
        [userId],
      );
      const [account] = rows;
      if (account === undefined)
        throw new PeopleRefusal(
          "no active account the import owns has this users.id",
        );
      return restoreImportedAccount(this.deps(options, interrupted), account);
    });
  }

  /** One writing run at a time, under the session advisory lock. */
  private async exclusive<T>(
    fn: (interrupted: () => string | null) => Promise<T>,
  ): Promise<T> {
    if (this.missingIdp.length > 0)
      throw new PeopleRefusal(
        `no IdP to write to, not set: ${this.missingIdp.join(", ")}`,
      );
    const lock = await this.pool.connect();
    let lost: string | null = null;
    // Without a listener a dropped idle connection ends the process.
    const onError = () => (lost = "lock-lost");
    lock.on("error", onError);
    try {
      const { rows } = await lock.query<{ taken: boolean }>(
        `SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS taken`,
        [PEOPLE_LOCK],
      );
      if (!rows[0]!.taken)
        throw new PeopleRefusal("another people import is running");
      return await fn(() => lost);
    } finally {
      await lock
        .query(`SELECT pg_advisory_unlock_all()`)
        .catch(() => (lost = "lock-lost"));
      lock.off("error", onError);
      lock.release(lost !== null);
    }
  }

  async plan(
    options: PeoplePlanOptions,
  ): Promise<{ source: SourceRecords; plan: PeoplePlan; ds: DsState }> {
    const { source, ds } = await this.read(options.rawPrefix);
    return { source, plan: planPeople({ ...ds, records: source.records }), ds };
  }

  private async execute(
    options: PeopleRunOptions,
    interrupted: () => string | null,
  ): Promise<PeopleReport> {
    const { source, plan, ds } = await this.plan(options);
    const report = peopleReport(source, plan, options.dryRun);
    if (!options.dryRun && report.persons.blocked > 0)
      throw new PeopleRefusal(
        `${report.persons.blocked} persons with a blocked record: the import has no rule for them`,
      );
    const work = await this.work(plan, ds);
    const run = await this.write(options, plan, ds, work, interrupted);
    const p = run.persons;
    const placed =
      p.created + p.updated + p.unchanged + p.closed + p.failed + p.remaining;
    if (placed !== report.persons.create + report.persons.existing)
      run.failures["report-mismatch"] = 1;
    return { ...report, run };
  }

  /** The change set of every person with a target, over the accounts as they stand. */
  private async work(plan: PeoplePlan, ds: DsState): Promise<Work> {
    const ids = [
      ...new Set(
        plan.persons.flatMap((p) =>
          p.target.kind === "existing" ? [p.target.userId] : [],
        ),
      ),
    ];
    const { states, made } = await this.db.transaction(
      async (tx) => {
        await tx.execute(
          sql.raw(`SET LOCAL statement_timeout = '${BULK_STATEMENT_TIMEOUT}'`),
        );
        const { rows } = await tx.execute<{ id: string }>(
          sql`SELECT u.id FROM users u
               WHERE u.id = ANY(${sql.param(ids)}::uuid[])
                 AND ${sql.raw(UNFINISHED_SQL)}`,
        );
        return {
          states: await accountStates(tx, ids),
          made: new Set(rows.map((r) => r.id)),
        };
      },
      { accessMode: "read only", isolationLevel: "repeatable read" },
    );
    const unclaimed = new Set(
      ds.accounts.filter((a) => a.unclaimed === true).map((a) => a.id),
    );
    const items: { task: PersonTask; changes: ChangeSet }[] = [];
    let unchanged = 0;
    let closed = 0;
    let closedUnfinished = 0;
    let unchangedConflicts = 0;
    const unsupported = new Set<string>();
    // Per account, as it stands after its last person.
    const refused = new Map<string, number>();
    const held = new Set<string>();
    const taken = new Map<string, number>();
    const countLinks = (account: string, c: ChangeSet) => {
      taken.set(account, c.associationLinksTaken);
      refused.set(account, c.workplaceLinksRefused);
      if (c.workplacesHeld) held.add(account);
      else if (c.workplaces.length > 0) held.delete(account);
    };
    for (const person of plan.persons) {
      if (person.target.kind === "skip") continue;
      if (person.target.kind === "create") {
        const changes = changesOf(
          person,
          newAccount("", person.email!),
          ds.known,
        );
        countLinks(`new:${person.records[0]!.id}`, changes);
        items.push({
          task: { person, userId: null, unfinished: null },
          changes,
        });
        continue;
      }
      const { userId } = person.target;
      const state = states.get(userId)!;
      if (state.closed) {
        closed++;
        if (made.delete(userId)) closedUnfinished++;
        continue;
      }
      const changes = changesOf(person, state, ds.known);
      if (changes.settlementUnsupported) unsupported.add(userId);
      countLinks(userId, changes);
      states.set(userId, applied(state, person, changes));
      // The first person of the account finishes it.
      const unfinished = unclaimed.delete(userId)
        ? "unclaimed"
        : made.delete(userId)
          ? "made"
          : null;
      if (unfinished !== null || !isEmpty(changes)) {
        items.push({ task: { person, userId, unfinished }, changes });
        continue;
      }
      unchanged++;
      if (changes.nameConflict) unchangedConflicts++;
    }
    return {
      items,
      unchanged,
      closed,
      closedUnfinished,
      unchangedConflicts,
      settlementLinksUnsupported: unsupported.size,
      workplaceLinksRefused: total(refused),
      workplacesHeld: held.size,
      membershipLinksTaken: total(taken),
    };
  }

  private async write(
    options: PeopleRunOptions,
    plan: PeoplePlan,
    ds: DsState,
    work: Work,
    interrupted: () => string | null,
  ) {
    const items = work.items.slice(0, options.limit ?? work.items.length);
    const persons = {
      created: 0,
      updated: 0,
      unchanged: work.unchanged,
      closed: work.closed,
      failed: 0,
      remaining: work.items.length - items.length,
    };
    const writes = noWrites();
    const failures = new Map<string, number>();
    const accountOf = new Map<PersonPlan, string>();
    let nameConflicts = work.unchangedConflicts;
    let foundAtIdp = 0;
    let finished = 0;
    let closedUnfinished = work.closedUnfinished;
    let stopped: string | null = null;
    // The IdP users this run made, or met where an earlier run had made them.
    const made: ImportedAccount[] = [];
    let accounts: AccountCheckReport | null = null;

    const done = (person: PersonPlan, userId: string, changes: ChangeSet) => {
      accountOf.set(person, userId);
      addWrites(writes, writesOf(changes));
      if (changes.nameConflict) nameConflicts++;
    };

    if (options.dryRun)
      for (const { task, changes } of items) {
        persons[task.userId === null ? "created" : "updated"]++;
        if (task.unfinished !== null) finished++;
        // No id yet: the person's first record stands for the account.
        done(
          task.person,
          task.userId ?? `new:${task.person.records[0]!.id}`,
          changes,
        );
      }
    else {
      const writer = new PeopleWriter(
        this.db,
        this.passwordless,
        ds.known,
        (id) => ds.subs.get(id)!,
      );
      // The failures in a row of one class. A claimed account and a person
      // refused for their own data say nothing about the next person: they
      // neither count nor end a row, or the refused ones, next to each other in
      // every later run, would keep it from reaching the persons behind them.
      let row = { name: "", length: 0 };
      let seen = 0;
      const one = async (task: PersonTask) => {
        try {
          const r = await writer.write(task);
          row = { name: "", length: 0 };
          persons[r.outcome]++;
          if (r.outcome === "closed" && task.unfinished !== null)
            closedUnfinished++;
          if (r.foundAtIdp) foundAtIdp++;
          if (task.userId === null) made.push({ userId: r.userId, sub: r.sub });
          if (r.finished) finished++;
          done(task.person, r.userId, r.changes);
        } catch (err) {
          persons.failed++;
          const name = failureClass(err);
          failures.set(name, (failures.get(name) ?? 0) + 1);
          if (!(err instanceof AccountClaimed) && !isPersonRefused(err)) {
            const down = isUnavailable(err);
            const reason = down ? "unavailable" : `repeated:${name}`;
            row = {
              name: reason,
              length: row.name === reason ? row.length + 1 : 1,
            };
            if (
              row.length >=
              (down ? UNAVAILABLE_FAILURES_TO_STOP : REPEATED_FAILURES_TO_STOP)
            )
              stopped ??= reason;
          }
        }
        seen++;
        if (seen % PROGRESS_EVERY === 0 || seen === items.length)
          options.progress?.(
            `${seen}/${items.length} persons, ${persons.failed} failed`,
          );
      };
      // Persons of one account go one after another, in plan order.
      const units = new Map<string, PersonTask[]>();
      for (const { task } of items) {
        const key = task.userId ?? `new:${task.person.records[0]!.id}`;
        units.set(key, [...(units.get(key) ?? []), task]);
      }
      const queue = [...units.values()];
      let next = 0;
      const worker = async () => {
        while (next < queue.length)
          for (const task of queue[next++]!) {
            stopped ??= interrupted();
            if (stopped === null) await one(task);
            else persons.remaining++;
          }
      };
      await Promise.all(
        Array.from(
          { length: options.concurrency ?? DEFAULT_CONCURRENCY },
          worker,
        ),
      );
      // A run that stopped or lost its lock checks nothing: another run may
      // hold the lock, and the next run or `--check-accounts` checks them.
      stopped ??= interrupted();
      if (stopped !== null) failures.set("accounts:skipped", 1);
      else
        try {
          accounts = await this.check(made, options, interrupted);
        } catch (err) {
          // The look-up itself failed: no account is known to be there.
          failures.set(`accounts:${failureClass(err)}`, 1);
        }
    }

    const postponed = persons.remaining > 0;
    const retired = new Set(
      ds.accounts.filter((a) => !a.active).map((a) => a.id),
    );
    const pairs = {
      queued: 0,
      registered: 0,
      sameAccount: 0,
      withoutAccount: 0,
      repeated: 0,
      postponed,
    };
    if (!postponed)
      try {
        const found = accountPairs(
          [
            ...plan.match.pairs.filter((p) => p.decision === "queued"),
            ...plan.additionalEmailPairs,
          ],
          plan.accountsApart,
          accountFinder(plan, accountOf),
          (id) => retired.has(id),
        );
        pairs.sameAccount = found.sameAccount;
        pairs.withoutAccount = found.withoutAccount;
        pairs.repeated = found.repeated;
        pairs.queued = options.dryRun
          ? await this.notRegistered(found.pairs)
          : await this.queue(found.pairs);
        pairs.registered = found.pairs.length - pairs.queued;
      } catch (err) {
        if (options.dryRun) throw err;
        const name = `pairs:${failureClass(err)}`;
        failures.set(name, 1);
        stopped ??= "pairs";
      }
    return {
      persons,
      foundAtIdp,
      finished,
      closedUnfinished,
      writes,
      nameConflicts,
      settlementLinksUnsupported: work.settlementLinksUnsupported,
      workplaceLinksRefused: work.workplaceLinksRefused,
      workplacesHeld: work.workplacesHeld,
      membershipLinksTaken: work.membershipLinksTaken,
      pairs,
      accounts,
      failures: sorted(failures),
      stopped,
    } satisfies PeopleRunReport;
  }

  /** #4894 — `checkImportedAccounts` over the database and the IdP of this process. */
  private check(
    accounts: readonly ImportedAccount[],
    options: AccountCheckOptions,
    interrupted: () => string | null,
  ): Promise<AccountCheckReport> {
    return checkImportedAccounts(this.deps(options, interrupted), accounts);
  }

  private deps(
    options: AccountCheckOptions,
    interrupted: () => string | null,
  ): AccountCheckDeps {
    return {
      idp: this.idp,
      identity: async (userId) => {
        const [row] = await this.db
          .select({
            email: users.email,
            firstName: users.firstName,
            surname: users.surname,
          })
          .from(users)
          .where(eq(users.id, userId));
        return row ?? null;
      },
      // Keyed by the old id too: an account somebody rebound meanwhile is left
      // alone. Open again: the sweep closed it for the user the IdP did not list.
      rebind: (userId, oldSub, newSub) =>
        auditContextStore.run(
          { actorSub: null, source: "migration" },
          async () => {
            const rows = await withRequestAuditContext(this.db, (tx) =>
              tx
                .update(users)
                .set({
                  zitadelSub: newSub,
                  deactivatedAt: null,
                  updatedAt: new Date(),
                })
                .where(and(eq(users.id, userId), eq(users.zitadelSub, oldSub)))
                .returning({ id: users.id }),
            );
            return rows.length > 0;
          },
        ),
      complete: (sub) => this.passwordless.completePasswordlessAccount(sub, []),
      deleting: (userId) => options.deleting?.(userId),
      halfDone: (repair) => options.halfDone?.(repair),
      waits: options.checkWaits ?? ACCOUNT_CHECK_WAITS,
      sleep: (ms) => delay(ms),
      repairLimit: options.repairLimit ?? ACCOUNT_REPAIR_LIMIT,
      interrupted,
    };
  }

  private async queue(pairs: readonly PairToQueue[]): Promise<number> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `SET LOCAL statement_timeout = '${BULK_STATEMENT_TIMEOUT}'`,
      );
      const written = await queuePairs(client, "person", pairs, RUN);
      await client.query("COMMIT");
      return written;
    } catch (err) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  private async notRegistered(
    pairs: readonly { readonly a: string; readonly b: string }[],
  ): Promise<number> {
    const { rows } = await this.pool.query<{ pair: string }>(
      `SELECT left_id || ' ' || right_id AS pair
         FROM merge_candidates WHERE entity = 'person'`,
    );
    const held = new Set(rows.map((r) => r.pair));
    return pairs.filter((p) => !held.has(`${p.a} ${p.b}`)).length;
  }

  /**
   * Everything the plan needs, from one snapshot. The raw rows stay inside:
   * they are free again before the matching, the memory peak of the run.
   */
  private async read(prefix: string) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      await client.query(
        `SET LOCAL statement_timeout = '${BULK_STATEMENT_TIMEOUT}'`,
      );
      // Before the raw rows: of the book only its names stay in memory.
      const { known, inBook } = await this.places(client);
      const raw = await readRawPeople(client, prefix);
      const links = await this.links(client, raw, inBook);
      const payloadRegions = await this.regionsOf(client, [
        ...links.settlementsByFias.values(),
      ]);
      const places = {
        ...known,
        settlementRegions: new Map([
          ...known.settlementRegions,
          ...payloadRegions,
        ]),
      };
      const { traces, ...state } = await this.dsState(client);
      const ds: DsState = { ...state, known: { ...places, traces } };
      await client.query("COMMIT");
      return { source: buildSourceRecords(raw, links), ds };
    } catch (err) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  private async links(
    client: pg.ClientBase,
    raw: RawPeople,
    inBook: InBook,
  ): Promise<ReferenceLinks> {
    const { rows } = await client.query<{
      domain: "settlement" | "specialty" | "position";
      source_value: string;
      target_id: string | null;
      candidate_id: string | null;
      target_value: string | null;
    }>(
      // A settlement row that is not applied is read as such: it withdraws the
      // link the import made from it. A rejected position is no position; a
      // queued one is undecided, like one the crosswalk does not hold.
      `SELECT domain, source_value,
              CASE WHEN review_status IN ('auto-applied', 'confirmed')
                   THEN target_id END AS target_id,
              CASE WHEN review_status = 'queued'
                   THEN target_id END AS candidate_id,
              CASE WHEN review_status IN ('auto-applied', 'confirmed')
                   THEN target_value END AS target_value
         FROM value_crosswalk
        WHERE (domain IN ('settlement', 'specialty')
               AND review_status IN ('auto-applied', 'confirmed')
               AND target_id IS NOT NULL)
           OR (domain = 'settlement'
               AND review_status IN ('queued', 'rejected'))
           OR (domain = 'position'
               AND (review_status = 'rejected'
                    OR (review_status IN ('auto-applied', 'confirmed')
                        AND btrim(target_value) <> '')))`,
    );
    const settlements = new Map<string, string | null>();
    const settlementCandidates = new Map<string, string>();
    const specialties = new Map<string, string>();
    const positions = new Map<string, string | null>();
    for (const r of rows)
      if (r.domain === "settlement") {
        settlements.set(r.source_value, r.target_id);
        if (r.candidate_id !== null)
          settlementCandidates.set(r.source_value, r.candidate_id);
      } else if (r.domain === "position")
        positions.set(r.source_value, r.target_value);
      else if (r.target_id !== null)
        specialties.set(r.source_value, r.target_id);
    // The same titles the cleansing run splits a list of the domain on.
    const dictionary = (titles: readonly string[]) =>
      listDictionary([...new Set(titles)].sort(byCodeUnit));
    const titlesOf = (rows: RawPeople["specialities"]) =>
      rows.map((r) => r["title"] ?? "");
    const book = await client.query<{ name: string }>(
      `SELECT name FROM specialties_minzdrav`,
    );
    const codes = raw.exchange.flatMap(
      (r) => payloadCity(r["city"] ?? "")?.code ?? [],
    );
    const coded = await client.query<{ code: string; id: string }>(
      `SELECT fias_id AS code, id FROM settlements
        WHERE retired_at IS NULL AND fias_id::text = ANY($1::text[])`,
      [[...new Set(codes)]],
    );
    return {
      settlements,
      settlementCandidates,
      settlementsByFias: new Map(coded.rows.map((r) => [r.code, r.id])),
      specialties,
      specialtyTitles: dictionary([
        ...titlesOf(raw.specialities),
        ...book.rows.map((r) => r.name),
      ]),
      positions,
      positionTitles: dictionary(titlesOf(raw.positions)),
      medOrganisationTitles: dictionary(titlesOf(raw.workPlaces)),
      inMedOrganisationBook: inBook,
      associationTitles: dictionary(titlesOf(raw.associations)),
    };
  }

  /**
   * The organisation of every workplace and association title, and the regions
   * the region rule compares. A retired organisation is none: the title reads as
   * not applied. A queued title has the organisation of each region instead.
   */
  private async places(
    client: pg.ClientBase,
  ): Promise<{ known: Omit<Known, "traces">; inBook: InBook }> {
    const book = await medOrganisationBook(client);
    const organisations = await client.query<{
      title: string;
      key: string;
      queued: boolean;
      id: string | null;
      regionId: string | null;
    }>(
      `SELECT v.source_value AS title, v.normalised_key AS key,
              v.review_status = 'queued' AS queued,
              o.id, s.region_id AS "regionId"
         FROM value_crosswalk v
         LEFT JOIN med_organisations o
           ON o.id = v.target_id
          AND v.review_status IN ('auto-applied', 'confirmed')
          AND o.retired_at IS NULL
         LEFT JOIN settlements s ON s.id = o.settlement_id
        WHERE v.domain = 'med-organisation'`,
    );
    // A draft is a valid target: the loader adds the associations as drafts.
    const associations = await client.query<{
      title: string;
      id: string | null;
    }>(
      `SELECT v.source_value AS title, o.id
         FROM value_crosswalk v
         LEFT JOIN organisations o
           ON o.id = v.target_id
          AND v.review_status IN ('auto-applied', 'confirmed')
          AND o.status <> 'retired'
        WHERE v.domain = 'association'`,
    );
    const regions = await client.query<{ id: string; regionId: string }>(
      `SELECT id, region_id AS "regionId" FROM settlements
        WHERE id IN (SELECT target_id FROM value_crosswalk
                      WHERE domain = 'settlement')`,
    );
    const byRegion = new Map<
      string,
      ReadonlyMap<string, RegionalOrganisation>
    >();
    const inRegions = (key: string) => {
      const found =
        byRegion.get(key) ?? medOrganisationByRegion(key, book.get(key) ?? []);
      byRegion.set(key, found);
      return found.size === 0 ? null : { byRegion: found };
    };
    const known = {
      medOrganisations: new Map(
        organisations.rows.map(({ title, key, queued, id, regionId }) => [
          title,
          queued ? inRegions(key) : id === null ? null : { id, regionId },
        ]),
      ),
      associations: new Map(associations.rows.map((r) => [r.title, r.id])),
      settlementRegions: new Map(regions.rows.map((r) => [r.id, r.regionId])),
    };
    return { known, inBook: inMedOrganisationBook(new Set(book.keys())) };
  }

  /** The regions of the settlements the intake payload names by their code. */
  private async regionsOf(
    client: pg.ClientBase,
    settlementIds: readonly string[],
  ): Promise<ReadonlyMap<string, string>> {
    const { rows } = await client.query<{ id: string; regionId: string }>(
      `SELECT id, region_id AS "regionId" FROM settlements
        WHERE id = ANY($1::uuid[])`,
      [settlementIds],
    );
    return new Map(rows.map((r) => [r.id, r.regionId]));
  }

  private async dsState(
    client: pg.ClientBase,
  ): Promise<Omit<DsState, "known"> & Pick<Known, "traces">> {
    const accounts = await client.query<AccountRow & { sub: string }>(
      `SELECT id, zitadel_sub AS sub, email::text AS email, phone,
              email_verified AS "emailVerified",
              phone_verified AS "phoneVerified",
              display_name AS "displayName",
              birth_date::text AS "birthDate",
              (record_status = 'active' AND deactivated_at IS NULL) AS active
         FROM users
        ORDER BY id`,
    );
    const unclaimed = await client.query<{ id: string }>(
      `SELECT u.id FROM users u WHERE ${UNCLAIMED_SQL}`,
    );
    const isUnclaimed = new Set(unclaimed.rows.map((r) => r.id));
    const standing = await mergeSurvivors(client, "person");
    const crosswalk = await client.query<{
      record: string;
      user: string;
      modifiedAt: Date | null;
    }>(
      `SELECT source_system::text || ':' || source_entity || ':' || source_id AS record,
              target_id AS "user", source_modified_at AS "modifiedAt"
         FROM migration_crosswalk
        WHERE target_table = 'users'`,
    );
    const undone = await client.query<{
      survivorId: string;
      mergedId: string;
      rule: PeopleRule;
      confidence: number;
    }>(
      `SELECT survivor_id AS "survivorId", merged_id AS "mergedId", rule,
              confidence::float8 AS confidence
         FROM merge_log
        WHERE entity = 'person' AND undone_at IS NOT NULL
        ORDER BY id`,
    );
    const rejected = await client.query<{ a: string; b: string }>(
      `SELECT left_id AS a, right_id AS b
         FROM merge_candidates
        WHERE entity = 'person' AND status = 'rejected'
        ORDER BY id`,
    );
    const traces = new Map(
      crosswalk.rows.map((r) => [
        r.record,
        { userId: standing(r.user), modifiedAt: r.modifiedAt },
      ]),
    );
    return {
      accounts: accounts.rows.map((a) => ({
        ...a,
        unclaimed: isUnclaimed.has(a.id),
      })),
      subs: new Map(accounts.rows.map((a) => [a.id, a.sub])),
      traces,
      crosswalk: new Map([...traces].map(([id, t]) => [id, t.userId])),
      undoneMerges: undone.rows,
      rejectedPairs: rejected.rows,
    };
  }
}

const total = (counts: ReadonlyMap<string, number>) =>
  [...counts.values()].reduce((a, b) => a + b, 0);

const LIVE = "ds:users:";

/** A candidate of the matcher → its account after the run; a skipped or failed person has none. */
function accountFinder(
  plan: PeoplePlan,
  written: ReadonlyMap<PersonPlan, string>,
): (id: string) => string | undefined {
  const of = new Map<string, string>();
  for (const p of plan.persons) {
    const userId =
      written.get(p) ??
      (p.target.kind === "existing" ? p.target.userId : undefined);
    if (userId !== undefined) for (const r of p.records) of.set(r.id, userId);
  }
  return (id) => (id.startsWith(LIVE) ? id.slice(LIVE.length) : of.get(id));
}
