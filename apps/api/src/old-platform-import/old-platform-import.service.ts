import { Inject, Injectable } from "@nestjs/common";
import {
  migrationCrosswalk,
  oldPlatformPeople,
  users,
  type DrizzleHandle,
} from "@ds/db";
import { inArray, isNotNull, sql } from "drizzle-orm";
import {
  OLD_PLATFORM_IMPORT_SOURCES,
  OldPlatformImportReportSchema,
  emptyOldPlatformImportReport,
  type OldPlatformImportReport,
} from "@ds/schemas";

import {
  consentSource,
  type OldPlatformConsentSource,
} from "../old-platform-migration/people/consent-source.js";
import type { OldPlatformExports } from "./export-reader.js";
import {
  OLD_PLATFORM_FIELD_WRITERS,
  type OldPlatformFieldWriter,
} from "./field-writers.js";
import { joinPeople } from "./join.js";
import { keyPeople, type KeyedPerson } from "./person-key.js";
import { provenanceRecords } from "./provenance.js";
import { AuthService } from "../auth/auth.service.js";
import type { AuditedTransaction } from "../audit/audit-context.tx.js";
import { DRIZZLE_DB } from "../database/database.tokens.js";

type Db = DrizzleHandle["db"];

/**
 * 043-design §2 — how many people are written at once: a small fixed number,
 * so the identity provider is never flooded by a 10k-person run.
 */
export const OLD_PLATFORM_IMPORT_CONCURRENCY = 4;

export interface OldPlatformImportOptions {
  /** EARS-1: compute every decision, write nothing (no DB, IdP or object write). */
  readonly dryRun: boolean;
}

/**
 * 043 — the import of the old platform's people (043-design §2). `run` takes
 * exports the reader has already validated (EARS-1) and returns the counts-only
 * report the CLI prints.
 *
 * The pipeline grows one EARS slice at a time; until a slice lands its counters
 * stay at zero and nothing is written in either mode:
 *   - join (EARS-2) — `joinPeople`: the people of the union, the join and
 *     the `WebUser`-row merge counts;
 *   - skip, then key + merge (EARS-4, EARS-3) — `keyPeople`: a person with
 *     no key or an invalid one is skipped, the rest are grouped by key and
 *     each group is folded into one person; the merge and skip counts;
 *   - plan (EARS-5, EARS-6) — `plan` reads the `users` mirror once and
 *     classifies each keyed person by e-mail, compared case-insensitively:
 *     a key no account holds is to be created, a key the mirror holds is an
 *     existing account;
 *   - create and fill (EARS-5, EARS-6) — every person goes through
 *     `AuthService.createPasswordlessAccount` (the 044 path), whose callback
 *     is the only writer and runs in the account transaction. A created
 *     account gets its `old_platform_people` row and its `migration_crosswalk`
 *     rows (`created`). A found account — the planned existing ones and an
 *     account the IdP holds while the mirror missed it — keeps every
 *     non-empty value, its role, its e-mail verification and its consent
 *     rows: the callback writes or updates its `old_platform_people` row and
 *     its crosswalk rows (a missing old id is added, a source date only where
 *     empty, `last_run_at` always) and runs the field writers
 *     (`field-writers.ts`), each filling only an empty target; `updated` when
 *     one filled, `unchanged` otherwise. The dry run counts the same
 *     decisions from the mirror and the writers' read-only `wouldFill`,
 *     writing nothing and calling no identity provider;
 *   - the re-run lookup by old-platform ids — #4370 (EARS-13), then the
 *     per-field writers #4364…#4369 (EARS-7…12);
 *   - the reconciliation identity and the abort codes — #4371 (EARS-14).
 */
@Injectable()
export class OldPlatformImport {
  constructor(
    @Inject(DRIZZLE_DB) private readonly db: Db,
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(OLD_PLATFORM_FIELD_WRITERS)
    private readonly writers: readonly OldPlatformFieldWriter[],
  ) {}

  async run(
    exports: OldPlatformExports,
    opts: OldPlatformImportOptions,
  ): Promise<OldPlatformImportReport> {
    const report = emptyOldPlatformImportReport({ dryRun: opts.dryRun });
    for (const source of OLD_PLATFORM_IMPORT_SOURCES)
      report.read[source] = exports[source].rows.length;

    const { people, joined, mergedWebUserRows } = joinPeople(
      exports.bubbleUsers.rows,
      exports.webUsers.rows,
    );
    report.joined = { ...joined };
    report.union = people.length;
    report.merged.webUserRows = mergedWebUserRows;

    const { persons, mergedByKey, skipped } = keyPeople(people);
    report.merged.byKey = mergedByKey;
    report.skipped["no-email"] = skipped["no-email"];
    report.skipped["invalid-email"] = skipped["invalid-email"];

    const { create, existing } = await this.plan(persons);
    if (opts.dryRun) {
      report.created = create.length;
      // EARS-7 / EARS-1: the dry run counts the source the real run would
      // report — the one an existing account's `old_platform_people` row
      // already holds, else the one computed from this export.
      const recorded = await this.recordedSources(
        existing.map((e) => e.userId),
      );
      for (const person of create)
        report.consentSource[consentSource(person.members)] += 1;
      for (const { person, userId } of existing)
        report.consentSource[
          recorded.get(userId) ?? consentSource(person.members)
        ] += 1;
      for (const { person, userId } of existing) {
        const fills = await this.wouldFillAny(userId, person);
        if (fills) report.updated += 1;
        else report.unchanged += 1;
      }
    } else {
      const importedAt = new Date();
      const outcomes = await mapBounded(
        [...create, ...existing.map((e) => e.person)],
        OLD_PLATFORM_IMPORT_CONCURRENCY,
        (person) => this.importPerson(person, importedAt),
      );
      for (const { outcome, source } of outcomes) {
        report[outcome] += 1;
        report.consentSource[source] += 1;
      }
    }
    return OldPlatformImportReportSchema.parse(report);
  }

  /**
   * 043-design §2 — the per-person plan, by the `users` mirror e-mail (no
   * identity-provider call, so the dry run needs none): a key no mirror row
   * holds, compared case-insensitively, is to be created (EARS-5); a key a
   * mirror row holds is that existing account (EARS-6).
   */
  private async plan(persons: readonly KeyedPerson[]): Promise<{
    create: readonly KeyedPerson[];
    existing: readonly { person: KeyedPerson; userId: string }[];
  }> {
    const rows = await this.db
      .select({ id: users.id, email: sql<string>`lower(${users.email})` })
      .from(users)
      .where(isNotNull(users.email));
    const held = new Map(rows.map((r) => [r.email, r.id]));
    const create: KeyedPerson[] = [];
    const existing: { person: KeyedPerson; userId: string }[] = [];
    for (const person of persons) {
      const userId = held.get(person.key);
      if (userId === undefined) create.push(person);
      else existing.push({ person, userId });
    }
    return { create, existing };
  }

  /**
   * EARS-7, dry run: the consent source each of these accounts'
   * `old_platform_people` rows already holds (a recorded source never
   * changes), read in one query.
   */
  private async recordedSources(
    userIds: readonly string[],
  ): Promise<Map<string, OldPlatformConsentSource>> {
    if (userIds.length === 0) return new Map();
    const rows = await this.db
      .select({
        userId: oldPlatformPeople.userId,
        consentSource: oldPlatformPeople.consentSource,
      })
      .from(oldPlatformPeople)
      .where(inArray(oldPlatformPeople.userId, [...userIds]));
    return new Map(rows.map((r) => [r.userId, r.consentSource]));
  }

  /** EARS-6, dry run: whether any field writer would fill this account. */
  private async wouldFillAny(
    userId: string,
    person: KeyedPerson,
  ): Promise<boolean> {
    let fills = false;
    for (const writer of this.writers)
      if (await writer.wouldFill(this.db, userId, person)) fills = true;
    return fills;
  }

  /**
   * 043 EARS-5 / EARS-6 — one person through the 044 path. The callback is
   * the only writer and runs inside the account transaction, so the account's
   * writes, its `old_platform_people` row and its crosswalk rows commit or
   * fail together.
   *
   * - Created (EARS-5): no name is passed to the path and no consent is
   *   recorded (`consent: []`, so the `Registered` ledger row names none);
   *   the provenance rows are inserted and the field writers fill the fresh
   *   account's empty targets.
   * - Found (EARS-6): the path writes nothing to the account itself. The
   *   `old_platform_people` row is inserted or kept, and the crosswalk rows
   *   are traced (`traceProvenance`); then every field writer fills only an
   *   empty target.
   * - EARS-7: the insert carries the consent source and the old registration
   *   date; a later run never sets the source (a recorded one never changes)
   *   and fills the date only while empty. The source returned is the one the
   *   row holds after the write, so the report counts a recorded source.
   */
  private async importPerson(
    person: KeyedPerson,
    importedAt: Date,
  ): Promise<{
    outcome: "created" | "updated" | "unchanged";
    source: OldPlatformConsentSource;
  }> {
    let outcome: "created" | "updated" | "unchanged" = "unchanged";
    let source: OldPlatformConsentSource = consentSource(person.members);
    await this.auth.createPasswordlessAccount(
      { email: person.key, consent: [] },
      async (tx: AuditedTransaction, userId, alreadyExisted) => {
        const row = {
          userId,
          consentSource: source,
          oldRegisteredAt: person.createdAt,
        };
        if (!alreadyExisted) {
          await tx.insert(oldPlatformPeople).values(row);
          await traceProvenance(tx, userId, person, importedAt);
          // Every target of a fresh account is empty: the writers fill it.
          for (const writer of this.writers)
            await writer.fill(tx, userId, person);
          outcome = "created";
          return;
        }
        const [held] = await tx
          .insert(oldPlatformPeople)
          .values(row)
          .onConflictDoUpdate({
            target: oldPlatformPeople.userId,
            set: {
              oldRegisteredAt: sql`coalesce(${oldPlatformPeople.oldRegisteredAt}, excluded.old_registered_at)`,
            },
          })
          .returning({ consentSource: oldPlatformPeople.consentSource });
        source = held!.consentSource;
        await traceProvenance(tx, userId, person, importedAt);
        let filled = false;
        for (const writer of this.writers)
          if (await writer.fill(tx, userId, person)) filled = true;
        outcome = filled ? "updated" : "unchanged";
      },
    );
    return { outcome, source };
  }
}

/**
 * ADR-0016 design §2.20 (#4604) — traces the account to every old-platform
 * record of the person in `migration_crosswalk`, idempotently by the unique
 * `(source_system, source_entity, source_id)`: a record no run traced yet is
 * inserted with this run as its first and last; a record already traced to
 * this account keeps its first run and a recorded source date (one is filled
 * only while empty, 043-design §2) and moves its last run to this one.
 *
 * A record already traced to another row is not re-pointed: the upsert's
 * `WHERE` skips it, and the run fails, rolling the account transaction back
 * (043 EARS-14 owns the per-person failure count).
 */
async function traceProvenance(
  tx: AuditedTransaction,
  userId: string,
  person: KeyedPerson,
  runAt: Date,
): Promise<void> {
  const records = provenanceRecords(person);
  if (records.length === 0) return;
  const traced = await tx
    .insert(migrationCrosswalk)
    .values(
      records.map((r) => ({
        ...r,
        targetTable: "users",
        targetId: userId,
        firstRunAt: runAt,
        lastRunAt: runAt,
      })),
    )
    .onConflictDoUpdate({
      target: [
        migrationCrosswalk.sourceSystem,
        migrationCrosswalk.sourceEntity,
        migrationCrosswalk.sourceId,
      ],
      set: {
        sourceModifiedAt: sql`coalesce(${migrationCrosswalk.sourceModifiedAt}, excluded.source_modified_at)`,
        lastRunAt: runAt,
      },
      setWhere: sql`${migrationCrosswalk.targetTable} = excluded.target_table AND ${migrationCrosswalk.targetId} = excluded.target_id`,
    })
    .returning({ id: migrationCrosswalk.id });
  if (traced.length !== records.length)
    throw new Error(
      `old-platform import: ${records.length - traced.length} old-platform record(s) of one person are already traced to another row`,
    );
}

/**
 * Runs `fn` over `items` with at most `limit` calls in flight. The first
 * failure rejects the whole map and no further item is started (the run fails
 * loud; the per-person `write-failed` count is #4371, EARS-14).
 */
async function mapBounded<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  let failed = false;
  const worker = async () => {
    while (!failed && next < items.length) {
      const i = next++;
      try {
        out[i] = await fn(items[i]!);
      } catch (err) {
        failed = true;
        throw err;
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  );
  return out;
}
