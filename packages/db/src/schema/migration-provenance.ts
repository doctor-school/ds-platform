import { sql } from "drizzle-orm";
import {
  check,
  index,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { users } from "./users.js";

// ADR-0016 design §2.20 (#4604) — how old data entered the model: the
// provenance crosswalk, the merge log and the value crosswalk. None of the
// three is shown in the product or served by the API; the old-platform
// migration's transforms and its review write them, and they are retained for
// audit (invariants 8 and 9 of ADR-0016 design §3).

/**
 * §2.20 — the source system a migrated record came from: one value per landed
 * source, named after the raw layer that holds it.
 *
 * - `bubble` — the old platform's system of record (`raw_bubble`).
 * - `directual` — its mirror, mail and presence aggregation (`raw_directual`).
 * - `intake-2024` — the 2024 registration flow; its tables (`all_users`,
 *   `new_users`, `loose_users`) landed in `raw_directual`, but they are a
 *   source of their own: the accounts created from them are traced to it.
 * - `shared-folder-2026-12-08` — the archive of the shared folder handed over
 *   on 2026-12-08.
 * - `getcourse` — the GetCourse school.
 * - `external` — the past-congress registration base.
 *
 * The Supabase presence log (`raw_supabase`) has no value: it stays raw and
 * no DS row is made from it. A new source is a new value.
 */
export const migrationSourceSystem = pgEnum("migration_source_system", [
  "bubble",
  "directual",
  "intake-2024",
  "shared-folder-2026-12-08",
  "getcourse",
  "external",
]);

/**
 * §2.20 — `migration_crosswalk`: one row per source record that became a DS
 * row, for every entity. A re-run finds what it has already carried by
 * `(source_system, source_entity, source_id)` and updates the row instead of
 * inserting; several source records may point at one DS row (a merged person
 * or expert keeps every old id). It replaces the per-table old-id columns: no
 * entity gains one, except a programme's moderator or speaker with no expert
 * yet, whose source record became no DS row (§2.18).
 *
 * - `source_entity` — the source table or sheet, named as the raw layer names
 *   it (`users` for Bubble's users, `webuser` for Directual's `WebUser`).
 * - `target_table` / `target_id` — the DS row the record became; a plain uuid
 *   with no foreign key, because the target table varies by row.
 * - `source_modified_at` — the record's last change in the source, null when
 *   the source carries none; a re-run compares against it.
 * - `first_run_at` / `last_run_at` — the run that wrote the row first, and the
 *   latest run that wrote it.
 */
export const migrationCrosswalk = pgTable(
  "migration_crosswalk",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    sourceSystem: migrationSourceSystem("source_system").notNull(),
    sourceEntity: text("source_entity").notNull(),
    sourceId: text("source_id").notNull(),
    targetTable: text("target_table").notNull(),
    targetId: uuid("target_id").notNull(),
    sourceModifiedAt: timestamp("source_modified_at", { withTimezone: true }),
    firstRunAt: timestamp("first_run_at", { withTimezone: true }).notNull(),
    lastRunAt: timestamp("last_run_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    uniqueIndex("migration_crosswalk_source_key").on(
      t.sourceSystem,
      t.sourceEntity,
      t.sourceId,
    ),
    // «Where did this DS row come from»: every source record of one row.
    index("migration_crosswalk_target_idx").on(t.targetTable, t.targetId),
  ],
);

/** §2.20 — the entity whose two rows a `merge_log` row merged. */
export const mergeLogEntity = pgEnum("merge_log_entity", ["person", "expert"]);

/**
 * §2.20 — `merge_log`: every merge of two DS rows of one entity — people
 * (§2.1) and experts (§2.10). The merged row is retired, not deleted, so an
 * undo restores it together with its crosswalk rows.
 *
 * - `survivor_id` / `merged_id` — the row that stays and the row folded into
 *   it; plain uuids, because the table they point into follows `entity`.
 * - `rule` / `confidence` — the merge rule that matched and its score in
 *   [0, 1].
 * - Who merged and who undid: a merge is made either by a migration run or by
 *   the reviewer who confirmed it, and a run is not an account. So each actor
 *   is two columns, exactly one of them set: `*_by_user_id` (the reviewer's
 *   account, `restrict`, like every retained reference to `users`) or
 *   `*_by_run` (the migration run's identifier).
 * - `undone_at` with its actor — empty until the merge is undone.
 */
export const mergeLog = pgTable(
  "merge_log",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    entity: mergeLogEntity("entity").notNull(),
    survivorId: uuid("survivor_id").notNull(),
    mergedId: uuid("merged_id").notNull(),
    rule: text("rule").notNull(),
    confidence: numeric("confidence", { precision: 4, scale: 3 }).notNull(),
    mergedAt: timestamp("merged_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    mergedByUserId: uuid("merged_by_user_id").references(() => users.id, {
      onDelete: "restrict",
    }),
    mergedByRun: text("merged_by_run"),
    undoneAt: timestamp("undone_at", { withTimezone: true }),
    undoneByUserId: uuid("undone_by_user_id").references(() => users.id, {
      onDelete: "restrict",
    }),
    undoneByRun: text("undone_by_run"),
  },
  (t) => [
    check("merge_log_not_self", sql`${t.survivorId} <> ${t.mergedId}`),
    check(
      "merge_log_confidence_range",
      sql`${t.confidence} >= 0 AND ${t.confidence} <= 1`,
    ),
    check(
      "merge_log_merged_by_one",
      sql`(${t.mergedByUserId} IS NULL) <> (${t.mergedByRun} IS NULL)`,
    ),
    check(
      "merge_log_undone_by_one",
      sql`(${t.undoneAt} IS NULL AND ${t.undoneByUserId} IS NULL AND ${t.undoneByRun} IS NULL) OR (${t.undoneAt} IS NOT NULL AND (${t.undoneByUserId} IS NULL) <> (${t.undoneByRun} IS NULL))`,
    ),
    index("merge_log_survivor_idx").on(t.entity, t.survivorId),
    index("merge_log_merged_idx").on(t.entity, t.mergedId),
  ],
);

/**
 * §2.20 — a merge candidate's decision: `queued` until it is decided,
 * `confirmed` (the two rows are one — merged through the merge log) or
 * `rejected` (two people — never queued or merged again).
 */
export const mergeCandidateStatus = pgEnum("merge_candidate_status", [
  "queued",
  "confirmed",
  "rejected",
]);

/**
 * §2.20 — `merge_candidates`: the merge-candidate register. Every disputed
 * pair of two DS rows of one entity — a pair the merge rules matched but hold
 * back from an automatic merge — and its decision. A disputed pair is not
 * merged during the migration: the two rows stay two accounts until the
 * person confirms they are one, or support decides.
 *
 * - `left_id` / `right_id` — the pair, ordered (`left_id < right_id`), one row
 *   per pair and entity; plain uuids, because the table they point into
 *   follows `entity` (like `merge_log`).
 * - `rule` / `confidence` / `hold_reason` — the rule that matched, its score
 *   in [0, 1] and why the pair was held, as first seen; a re-run that queues
 *   the pair again writes nothing.
 * - `status` with `decided_at` and its actor — the actor is two columns,
 *   exactly one set once decided and none while queued, like the merge log's:
 *   `decided_by_user_id` (the person or the support member, `restrict`) or
 *   `decided_by_run`.
 * - `merge_log_id` — the merge a confirmed pair became.
 * - `first_seen_run` — the migration run that queued the pair first.
 */
export const mergeCandidates = pgTable(
  "merge_candidates",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    entity: mergeLogEntity("entity").notNull(),
    leftId: uuid("left_id").notNull(),
    rightId: uuid("right_id").notNull(),
    rule: text("rule").notNull(),
    confidence: numeric("confidence", { precision: 4, scale: 3 }).notNull(),
    holdReason: text("hold_reason").notNull(),
    status: mergeCandidateStatus("status").notNull().default("queued"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decidedByUserId: uuid("decided_by_user_id").references(() => users.id, {
      onDelete: "restrict",
    }),
    decidedByRun: text("decided_by_run"),
    mergeLogId: uuid("merge_log_id").references(() => mergeLog.id, {
      onDelete: "restrict",
    }),
    firstSeenRun: text("first_seen_run").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check("merge_candidates_ordered", sql`${t.leftId} < ${t.rightId}`),
    check(
      "merge_candidates_confidence_range",
      sql`${t.confidence} >= 0 AND ${t.confidence} <= 1`,
    ),
    check(
      "merge_candidates_decided_by_one",
      sql`(${t.status} = 'queued' AND ${t.decidedAt} IS NULL AND ${t.decidedByUserId} IS NULL AND ${t.decidedByRun} IS NULL) OR (${t.status} <> 'queued' AND ${t.decidedAt} IS NOT NULL AND (${t.decidedByUserId} IS NULL) <> (${t.decidedByRun} IS NULL))`,
    ),
    check(
      "merge_candidates_merge_log_confirmed",
      sql`${t.mergeLogId} IS NULL OR ${t.status} = 'confirmed'`,
    ),
    uniqueIndex("merge_candidates_pair_key").on(t.entity, t.leftId, t.rightId),
    index("merge_candidates_right_idx").on(t.entity, t.rightId),
    index("merge_candidates_status_idx").on(t.entity, t.status),
  ],
);

/** §2.20 — the reference book an old reference-field string is matched to. */
export const valueCrosswalkDomain = pgEnum("value_crosswalk_domain", [
  "settlement",
  "med-organisation",
  "specialty",
  "position",
  "association",
]);

/**
 * §2.20 — how a value was matched: exact, by normalised key, by similarity,
 * by a reference lookup (Minzdrav, GAR, FRMO) or by hand.
 */
export const valueCrosswalkMethod = pgEnum("value_crosswalk_method", [
  "exact",
  "normalised-key",
  "similarity",
  "reference-lookup",
  "manual",
]);

/**
 * §2.20 — a high-confidence match is `auto-applied`; a disputed one is
 * `queued` (the review queue is the set of `queued` rows) until a reviewer
 * `confirmed` or `rejected` it.
 */
export const valueCrosswalkReviewStatus = pgEnum(
  "value_crosswalk_review_status",
  ["auto-applied", "queued", "confirmed", "rejected"],
);

/**
 * §2.20 — `value_crosswalk`: one row per old reference-field string of a
 * domain, mapped to its DS reference book. The §2.1 reference-field rule reads
 * its link from here: a matched value sets the link, an unmatched one leaves
 * it empty with the source string shown read-only.
 *
 * - `normalised_key` — the value after value-level cleansing; equal keys group
 *   together.
 * - `target_id` / `target_value` — the reference-book row (a plain uuid: the
 *   table follows `domain`), or for a domain with no reference book (position)
 *   the normalised value; both empty while unmatched, and `method` /
 *   `confidence` with them.
 * - `reviewed_by_user_id` / `reviewed_at` — the reviewer who checked a queued
 *   value: only a person reviews, so the actor is an account (`restrict`).
 */
export const valueCrosswalk = pgTable(
  "value_crosswalk",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    domain: valueCrosswalkDomain("domain").notNull(),
    sourceValue: text("source_value").notNull(),
    normalisedKey: text("normalised_key").notNull(),
    targetId: uuid("target_id"),
    targetValue: text("target_value"),
    method: valueCrosswalkMethod("method"),
    confidence: numeric("confidence", { precision: 4, scale: 3 }),
    reviewStatus: valueCrosswalkReviewStatus("review_status")
      .notNull()
      .default("queued"),
    reviewedByUserId: uuid("reviewed_by_user_id").references(() => users.id, {
      onDelete: "restrict",
    }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("value_crosswalk_source_key").on(t.domain, t.sourceValue),
    index("value_crosswalk_normalised_idx").on(t.domain, t.normalisedKey),
    index("value_crosswalk_review_status_idx").on(t.reviewStatus),
    check(
      "value_crosswalk_confidence_range",
      sql`${t.confidence} IS NULL OR (${t.confidence} >= 0 AND ${t.confidence} <= 1)`,
    ),
    check(
      "value_crosswalk_reviewed_together",
      sql`(${t.reviewedByUserId} IS NULL) = (${t.reviewedAt} IS NULL)`,
    ),
  ],
);

export type MigrationCrosswalkRow = typeof migrationCrosswalk.$inferSelect;
export type MergeLogRow = typeof mergeLog.$inferSelect;
export type MergeCandidateRow = typeof mergeCandidates.$inferSelect;
export type ValueCrosswalkRow = typeof valueCrosswalk.$inferSelect;
