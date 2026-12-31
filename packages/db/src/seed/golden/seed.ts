// #2063 — the executor of the golden seed plan.
//
// Deliberately thin. Every decision (order, conflict targets, refreshed columns,
// referential soundness) lives in `plan.ts` and is unit-tested without a
// database; what remains here is the part that genuinely needs Postgres.

import {
  and,
  eq,
  getTableColumns,
  getTableName,
  gte,
  inArray,
  lte,
  notInArray,
  or,
  sql,
} from "drizzle-orm";

import { goldenUuid } from "./ids.js";
import { GOLDEN_VOLUME_ORDINAL_BASE } from "./volume.js";
import { eventPolls } from "../../schema/event-polls.js";
import { messageLog } from "../../schema/message-log.js";
import { specialtiesMinzdrav } from "../../schema/specialties.js";
import { users, type NewUser } from "../../schema/users.js";
import { learningPresets } from "../../schema/learning.js";
import {
  pointsAccounts,
  pointsPostingKeys,
  pointsRuleVersions,
} from "../../schema/points-ledger.js";
import {
  GOLDEN_POINTS_RULE_IDS,
  goldenLedgerEventId,
  type GoldenPointsContext,
  type GoldenPointsLedger,
} from "./points-ledger.js";
import { seedSpecialtiesMinzdrav } from "../specialties-minzdrav.js";
import {
  buildGoldenDataset,
  GoldenDatasetError,
  type GoldenDataset,
} from "./dataset.js";
import { resolveGoldenSubjects, type GoldenSubjectMap } from "./idp.js";
import {
  buildGoldenMediaPlan,
  goldenFileRows,
  writeGoldenMedia,
  type GoldenMediaStore,
} from "./media.js";
import { goldenReviewerCities } from "./learning-reviews.js";
import { resolveGoldenNow } from "./now.js";
import {
  buildGoldenSeedPlan,
  goldenReferentialIssues,
  GoldenPlanError,
  type GoldenLearningPresetRow,
  type GoldenSeedStep,
} from "./plan.js";

/** Per-table row counts of one seed run. */
export interface GoldenSeedResult {
  now: string;
  steps: { name: string; rows: number }[];
  total: number;
  /** Objects PUT into the media store, or `null` when no store was supplied. */
  mediaWritten: number | null;
  /**
   * Objects the store already had and the plan left alone — the committed
   * portraits. Generated programmes are always re-PUT, so they never land here.
   */
  mediaSkipped: number | null;
  /** Objects the dataset's rows reference in total. */
  mediaPlanned: number;
}

/** The minimum of a Drizzle handle this module uses. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- accepts both a db and a tx handle
type GoldenExecutor = any;

/**
 * Reads the Минздрав book as `name → id`.
 *
 * The golden dataset references specialties by name because their ids are
 * generated per database by the book seed (017). An empty book is a hard stop,
 * not an empty map: it means the migrations ran but the book seed did not, and
 * every doctor↔specialty link would be silently dropped.
 */
export async function loadSpecialtyIdByName(
  db: GoldenExecutor,
): Promise<Map<string, string>> {
  const rows: { id: string; name: string }[] = await db
    .select({ id: specialtiesMinzdrav.id, name: specialtiesMinzdrav.name })
    .from(specialtiesMinzdrav);
  if (rows.length === 0) {
    throw new GoldenPlanError(
      "specialties_minzdrav is empty — the Минздрав book seed must run before the golden seed",
    );
  }
  return new Map(rows.map((row) => [row.name, row.id]));
}

/**
 * 024 (#4059) — reads `learning_presets` as `name → { id, values }`. The rows
 * are inserted by migration 0065 with generated ids, so the golden course's
 * rule layer resolves its preset here; an empty table is a hard stop (the
 * migration did not run), never a layer without its preset.
 */
export async function loadLearningPresetByName(
  db: GoldenExecutor,
): Promise<Map<string, GoldenLearningPresetRow>> {
  const rows: { id: string; name: string; values: unknown }[] = await db
    .select({
      id: learningPresets.id,
      name: learningPresets.name,
      values: learningPresets.values,
    })
    .from(learningPresets);
  if (rows.length === 0) {
    throw new GoldenPlanError(
      "learning_presets is empty — migration 0065 inserts the presets the golden course applies",
    );
  }
  return new Map(
    rows.map((row) => [
      row.name,
      { id: row.id, values: row.values as Record<string, unknown> },
    ]),
  );
}

/**
 * #4021 — gives the golden reviewers a city from the settlement book, where the
 * GAR loader has filled it: the golden seed never writes the book, and a review
 * without a city is a state the screen shows. A profile that has a city keeps it.
 */
async function linkGoldenReviewerCities(tx: GoldenExecutor): Promise<void> {
  const links = goldenReviewerCities();
  await tx.execute(sql`
    UPDATE users u SET settlement_id = book.id
    FROM (VALUES ${sql.join(
      links.map((l) => sql`(${l.personId}::uuid, ${l.city}::text)`),
      sql`, `,
    )}) AS link (person_id, city)
    CROSS JOIN LATERAL (
      SELECT id FROM settlements
      WHERE title = link.city AND kind = 'г' AND retired_at IS NULL
      ORDER BY fias_id LIMIT 1
    ) book
    WHERE u.id = link.person_id AND u.settlement_id IS NULL`);
}

/**
 * #4172 — what the database answers for the golden ledger
 * (`points-ledger.ts`): the doctors' person accounts are opened first (an
 * existing account keeps its id, as `resolvePersonAccount` converges on the
 * (subject, unit) key), then the open account ids — the issuance account is
 * migration 0059's — the latest version of each cited rule, and the ledger
 * events and dedupe keys already recorded, which the plan skips as the engine
 * answers `duplicate`.
 */
export async function loadGoldenPointsContext(
  db: GoldenExecutor,
  ledger: GoldenPointsLedger,
): Promise<GoldenPointsContext> {
  if (ledger.accounts.length > 0) {
    await db
      .insert(pointsAccounts)
      .values(ledger.accounts)
      .onConflictDoNothing({
        target: [
          pointsAccounts.subjectKind,
          pointsAccounts.subjectId,
          pointsAccounts.unit,
        ],
      });
  }
  const personIds = ledger.accounts.map((a) => a.subjectId!);
  const accounts: {
    id: string;
    subjectId: string | null;
    systemCode: string | null;
  }[] = await db
    .select({
      id: pointsAccounts.id,
      subjectId: pointsAccounts.subjectId,
      systemCode: pointsAccounts.systemCode,
    })
    .from(pointsAccounts)
    .where(
      and(
        eq(pointsAccounts.unit, "attention_points"),
        sql`${pointsAccounts.closedAt} IS NULL`,
        or(
          eq(pointsAccounts.systemCode, "issuance"),
          personIds.length > 0
            ? and(
                eq(pointsAccounts.subjectKind, "person"),
                inArray(pointsAccounts.subjectId, personIds),
              )
            : undefined,
        ),
      ),
    );
  const versions: { ruleId: string; version: number }[] = await db
    .select({
      ruleId: pointsRuleVersions.ruleId,
      version: sql<number>`max(${pointsRuleVersions.version})::int`,
    })
    .from(pointsRuleVersions)
    .where(inArray(pointsRuleVersions.ruleId, [...GOLDEN_POINTS_RULE_IDS]))
    .groupBy(pointsRuleVersions.ruleId);
  const eventIds = ledger.facts.flatMap((f) =>
    f.applied.map((a) => goldenLedgerEventId(f, a.ruleId)),
  );
  const dedupeKeys = ledger.facts.flatMap((f) =>
    f.applied.map((a) => a.dedupeKey),
  );
  const recorded: { eventId: string; dedupeKey: string | null }[] =
    eventIds.length === 0
      ? []
      : await db
          .select({
            eventId: pointsPostingKeys.eventId,
            dedupeKey: pointsPostingKeys.dedupeKey,
          })
          .from(pointsPostingKeys)
          .where(
            or(
              inArray(pointsPostingKeys.eventId, eventIds),
              inArray(pointsPostingKeys.dedupeKey, dedupeKeys),
            ),
          );
  return {
    accountIdByRef: new Map(
      accounts.map((a) => [
        a.systemCode ? `s:${a.systemCode}` : `p:${a.subjectId}`,
        a.id,
      ]),
    ),
    ruleVersionById: new Map(versions.map((v) => [v.ruleId, v.version])),
    recordedEventIds: new Set(recorded.map((r) => r.eventId)),
    recordedDedupeKeys: new Set(
      recorded.flatMap((r) => (r.dedupeKey ? [r.dedupeKey] : [])),
    ),
  };
}

/**
 * Deletes the volume ordinal namespace of a step that declares it owns one.
 *
 * Runs inside the seed transaction, immediately before the step's upsert, so a
 * failure anywhere later restores every row it removed. The range is the id
 * group's volume ordinals ALONE: named catalogue rows live below
 * `GOLDEN_VOLUME_ORDINAL_BASE` and product-created rows carry no golden uuid,
 * so neither can fall inside it.
 *
 * This replaces a per-table name check in the writer loop: which tables need it
 * is a property of the plan (`replacesVolumeNamespace`), declared next to the
 * rows whose pairing walks with the pin.
 */
async function clearVolumeNamespace(
  tx: GoldenExecutor,
  step: GoldenSeedStep,
): Promise<void> {
  const group = step.replacesVolumeNamespace;
  if (group === undefined) return;
  const id = getTableColumns(step.table).id;
  if (!id) {
    throw new GoldenPlanError(
      `${step.name}: declares a volume namespace but has no "id" column`,
    );
  }
  const range = and(
    gte(id, goldenUuid(group, GOLDEN_VOLUME_ORDINAL_BASE)),
    lte(id, goldenUuid(group, 0xffff_ffff_ffff)),
  );
  // Declared children first, in plan order: they reference the range
  // `ON DELETE RESTRICT` (#1278), so the parent delete below would otherwise
  // abort the whole seed transaction.
  for (const child of step.volumeNamespaceChildren ?? []) {
    const parentColumn = getTableColumns(child.table)[child.parentKey];
    if (!parentColumn) {
      throw new GoldenPlanError(
        `${step.name}: child ${child.name} has no "${child.parentKey}" column`,
      );
    }
    await tx
      .delete(child.table)
      .where(
        inArray(parentColumn, tx.select({ id }).from(step.table).where(range)),
      );
  }
  await tx.delete(step.table).where(range);
}

/** Deletes what hangs off the parents whose rows the step owns. */
async function clearRowsOfParents(
  tx: GoldenExecutor,
  step: GoldenSeedStep,
): Promise<void> {
  if (!step.replacesRowsOf) return;
  const { parentKey, ids } = step.replacesRowsOf;
  const column = getTableColumns(step.table)[parentKey];
  if (!column) {
    throw new GoldenPlanError(`${step.name}: has no "${parentKey}" column`);
  }
  await tx.delete(step.table).where(inArray(column, ids));
}

/**
 * #2875 — adopts the IdP mirror's own row of a golden identity.
 *
 * Every slot api runs the reconcile sweep against the SHARED stage Zitadel
 * (`ReconcileService.sweep` → `UserMirrorService.upsert`), and the sweep mirrors
 * each enumerated account under a fresh uuid. A long-lived slot database (stage
 * `main`) therefore holds a golden account's row BEFORE the golden seed ever
 * writes it whenever the account is provisioned after that database was last
 * seeded — the #2805 worker pool, created by a PR slot's `reset-identities`, is
 * the first such case. The users upsert targets `id`, so that row would trip
 * `users_email_unique` / `users_zitadel_sub_unique`.
 *
 * Such a row is the same identity under a non-golden key and carries only what
 * Zitadel already holds, so it is removed and the golden row takes its place.
 * Its `message_log` rows go with it (#4613): any code sent to the account writes
 * one, so they are no sign of product data. A
 * row that has gathered product data (consents, registrations, …) is NOT
 * discarded: every FK into `users` is `ON DELETE RESTRICT`, and the refusal names
 * the identity so the operator decides.
 */
async function adoptMirroredGoldenIdentities(
  tx: GoldenExecutor,
  goldenUsers: readonly NewUser[],
): Promise<void> {
  const present = <T>(values: (T | null | undefined)[]): T[] =>
    values.filter((v): v is T => v !== null && v !== undefined);
  const ids = present(goldenUsers.map((u) => u.id));
  const subs = present(goldenUsers.map((u) => u.zitadelSub));
  const emails = present(goldenUsers.map((u) => u.email));
  const strays: { id: string; zitadelSub: string; email: string | null }[] =
    await tx
      .select({
        id: users.id,
        zitadelSub: users.zitadelSub,
        email: users.email,
      })
      .from(users)
      .where(
        and(
          notInArray(users.id, ids),
          or(inArray(users.zitadelSub, subs), inArray(users.email, emails)),
        ),
      );
  for (const stray of strays) {
    try {
      await tx.delete(messageLog).where(eq(messageLog.personId, stray.id));
      await tx.delete(users).where(eq(users.id, stray.id));
    } catch (err) {
      const cause =
        err instanceof Error && err.cause instanceof Error ? err.cause : err;
      throw new GoldenPlanError(
        `users: cannot adopt the IdP-mirrored row ${stray.id} of golden identity ${stray.email ?? stray.zitadelSub} — it already carries product data (${cause instanceof Error ? cause.message : String(cause)})`,
      );
    }
  }
}

/**
 * #5025 — closes a poll that is not the seed's own and is still open on a
 * golden event.
 *
 * The seed opens a poll of its own there, and an event holds one open poll
 * (`event_polls_one_open_per_event`): a poll a tester forgot to close would
 * fail every later seed, and stage `main` seeds itself before each automatic
 * release. The poll row gets the values the API gives it
 * (`EventPollsRepository.close` / `settleExpired`), so its options and votes
 * stay; unlike the API, the seed writes no `event_poll.closed` audit row. The
 * instant is the clock's and not the pin's, because a tester opened the poll on
 * the clock.
 */
async function closeOpenPollsOfGoldenEvents(
  tx: GoldenExecutor,
  dataset: Pick<GoldenDataset, "events" | "eventPolls">,
): Promise<void> {
  const at = new Date();
  const foreignOpen = and(
    eq(eventPolls.state, "open"),
    inArray(
      eventPolls.eventId,
      dataset.events.map((e) => e.id!),
    ),
    notInArray(
      eventPolls.id,
      dataset.eventPolls.map((p) => p.id!),
    ),
  );
  const closed = {
    state: "closed" as const,
    transitions: sql`${eventPolls.transitions} + 1`,
    updatedAt: at,
  };
  await tx
    .update(eventPolls)
    .set({
      ...closed,
      closedAt: sql`${eventPolls.closesAt}`,
      closedBy: "deadline",
    })
    .where(and(foreignOpen, lte(eventPolls.closesAt, at)));
  await tx
    .update(eventPolls)
    .set({ ...closed, closedAt: at, closedBy: "staff" })
    .where(foreignOpen);
}

/**
 * The bind parameters one statement may carry (the Postgres wire protocol's
 * 16-bit count): a step whose rows would carry more is written in several
 * INSERTs of the same transaction.
 */
export const GOLDEN_MAX_BIND_PARAMS = 65_535;

/** Executes one planned step as an idempotent upsert. */
export async function applyGoldenStep(
  tx: GoldenExecutor,
  step: GoldenSeedStep,
): Promise<number> {
  if (step.rows.length === 0) return 0;
  const columns = getTableColumns(step.table);

  const target = step.conflictKeys.map((key) => {
    const column = columns[key];
    if (!column) {
      throw new GoldenPlanError(
        `${step.name}: conflict key "${key}" is not a column of the table`,
      );
    }
    return column;
  });

  const set: Record<string, unknown> = {};
  for (const key of step.updateKeys) {
    const column = columns[key];
    if (!column) {
      throw new GoldenPlanError(
        `${step.name}: update key "${key}" is not a column of the table`,
      );
    }
    set[key] = sql.raw(`excluded."${column.name}"`);
  }
  for (const key of step.fillKeys) {
    const column = columns[key];
    if (!column) {
      throw new GoldenPlanError(
        `${step.name}: fill key "${key}" is not a column of the table`,
      );
    }
    set[key] = sql.raw(
      `coalesce("${getTableName(step.table)}"."${column.name}", excluded."${column.name}")`,
    );
  }

  // A key-only row (a link table such as `organisation_role_assignments`)
  // has no column to refresh: `ON CONFLICT DO UPDATE` needs a non-empty SET,
  // and a re-run of such a row is a no-op on its conflict target.
  // Every row binds at most one parameter per column of the table.
  const perStatement = Math.max(
    1,
    Math.floor(GOLDEN_MAX_BIND_PARAMS / Object.keys(columns).length),
  );
  for (let i = 0; i < step.rows.length; i += perStatement) {
    const insert = tx
      .insert(step.table)
      .values(step.rows.slice(i, i + perStatement));
    await (Object.keys(set).length === 0
      ? insert.onConflictDoNothing({ target })
      : insert.onConflictDoUpdate({ target, set }));
  }
  return step.rows.length;
}

export interface RunGoldenSeedOptions {
  /** Defaults to `process.env`; the drift test injects a pinned `GOLDEN_NOW`. */
  env?: Record<string, string | undefined>;
  /** Pre-resolved subjects, for a caller that already asserted the IdP state. */
  subjects?: GoldenSubjectMap;
  /**
   * Seed the Минздрав book (017) in the same transaction first. Default `true`:
   * a freshly migrated template database has an empty book — in production the
   * API seeds it at boot, and the template build never boots the API — while the
   * golden doctor↔specialty links require it. The book seed is itself
   * idempotent, so running it here costs nothing on a re-seed.
   */
  ensureSpecialtyBook?: boolean;
  /**
   * Where expert portraits and programme PDFs are written.
   *
   * `run.ts` — the only production entry point — resolves an S3 store and
   * REFUSES to start without one, because the rows reference those objects
   * unconditionally. It stays optional here for the unit suite, which injects
   * an in-memory store, and for a caller that wants rows alone; a run without
   * it reports `mediaWritten: null` rather than pretending the objects exist.
   */
  media?: GoldenMediaStore;
}

/**
 * Seeds the golden dataset in ONE transaction.
 *
 * All-or-nothing on purpose: a half-written template database that still looks
 * buildable is worse than a failed build, because every preview slot cloned from
 * it would inherit the gap.
 */
export async function seedGolden(
  db: GoldenExecutor,
  options: RunGoldenSeedOptions = {},
): Promise<GoldenSeedResult> {
  const env = options.env ?? process.env;
  const now = resolveGoldenNow(env);
  const subjects = options.subjects ?? resolveGoldenSubjects(env);

  const dataset = buildGoldenDataset(
    now,
    subjects,
    env.DS_STAGE_AGENT_COMMITTEE_SUB?.trim(),
    env.DS_STAGE_AGENT_COMMITTEE_EMAIL?.trim() || undefined,
  );
  const issues = goldenReferentialIssues(dataset);
  if (issues.length > 0) {
    throw new GoldenDatasetError(
      `golden dataset is not referentially sound:\n  ${issues.join("\n  ")}`,
    );
  }

  // Media BEFORE rows: a row that references an object which is not there yet
  // is a broken portrait and a 404 programme for as long as the gap lasts, and
  // an interrupted seed must never leave the database ahead of the bucket.
  const mediaPlan = await buildGoldenMediaPlan(dataset);
  const media = options.media
    ? await writeGoldenMedia(options.media, mediaPlan)
    : null;

  const fileRows = goldenFileRows(dataset, mediaPlan);

  return db.transaction(async (tx: GoldenExecutor) => {
    if (options.ensureSpecialtyBook !== false) {
      await seedSpecialtiesMinzdrav(tx, { now });
    }
    const specialtyIdByName = await loadSpecialtyIdByName(tx);
    const plan = buildGoldenSeedPlan(
      dataset,
      specialtyIdByName,
      await loadLearningPresetByName(tx),
      await loadGoldenPointsContext(tx, dataset.pointsLedger),
      fileRows,
    );
    const steps: { name: string; rows: number }[] = [];
    await adoptMirroredGoldenIdentities(tx, dataset.users);
    for (const step of plan) {
      // Right before the step: a poll opened while the earlier steps ran counts too.
      if (step.table === eventPolls)
        await closeOpenPollsOfGoldenEvents(tx, dataset);
      await clearVolumeNamespace(tx, step);
      await clearRowsOfParents(tx, step);
      steps.push({ name: step.name, rows: await applyGoldenStep(tx, step) });
    }
    await linkGoldenReviewerCities(tx);
    return {
      now: now.toISOString(),
      steps,
      total: steps.reduce((sum, s) => sum + s.rows, 0),
      mediaWritten: media?.written ?? null,
      mediaSkipped: media?.skipped ?? null,
      mediaPlanned: mediaPlan.length,
    };
  });
}
