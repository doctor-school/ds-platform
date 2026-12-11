import { getTableConfig } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";

import {
  mergeCandidateStatus,
  mergeCandidates,
  mergeLog,
  mergeLogEntity,
  migrationCrosswalk,
  migrationSourceSystem,
  valueCrosswalk,
  valueCrosswalkDomain,
  valueCrosswalkMethod,
  valueCrosswalkReviewStatus,
} from "./migration-provenance.js";
import {
  oldPlatformConsentSource,
  oldPlatformPeople,
} from "./old-platform-people.js";

/**
 * ADR-0016 design §2.20 (#4604) — the three provenance tables of the
 * old-platform migration. The column lists, the enum value sets and the keys
 * are pinned here, not left to the migration diff: PR B/C of #4604 and every
 * domain transform write against exactly this shape.
 */
const columnsOf = (table: Parameters<typeof getTableConfig>[0]) =>
  Object.fromEntries(
    getTableConfig(table).columns.map((c) => [
      c.name,
      { type: c.getSQLType(), notNull: c.notNull },
    ]),
  );

const indexesOf = (table: Parameters<typeof getTableConfig>[0]) =>
  Object.fromEntries(
    getTableConfig(table).indexes.map((i) => [
      i.config.name,
      {
        unique: i.config.unique,
        on: i.config.columns.map((c) => ("name" in c ? c.name : "?")),
      },
    ]),
  );

describe("#4604 ADR-0016 §2.20: migration_crosswalk", () => {
  it("§2.20: carries exactly the crosswalk fields", () => {
    expect(columnsOf(migrationCrosswalk)).toEqual({
      id: { type: "uuid", notNull: true },
      source_system: { type: "migration_source_system", notNull: true },
      source_entity: { type: "text", notNull: true },
      source_id: { type: "text", notNull: true },
      target_table: { type: "text", notNull: true },
      target_id: { type: "uuid", notNull: true },
      source_modified_at: {
        type: "timestamp with time zone",
        notNull: false,
      },
      first_run_at: { type: "timestamp with time zone", notNull: true },
      last_run_at: { type: "timestamp with time zone", notNull: true },
    });
  });

  it("§2.20: one row per source record — unique (source_system, source_entity, source_id) — and a lookup by the DS row", () => {
    expect(indexesOf(migrationCrosswalk)).toEqual({
      migration_crosswalk_source_key: {
        unique: true,
        on: ["source_system", "source_entity", "source_id"],
      },
      migration_crosswalk_target_idx: {
        unique: false,
        on: ["target_table", "target_id"],
      },
    });
  });

  it("§2.20: a source system is an enum value — one per landed source", () => {
    expect(migrationSourceSystem.enumValues).toEqual([
      "bubble",
      "directual",
      "intake-2024",
      "shared-folder-2026-12-08",
      "getcourse",
      "external",
    ]);
  });
});

describe("#4604 ADR-0016 §2.20: merge_log", () => {
  it("§2.20: carries the merge fields; merged_by / undone_by name a reviewer account or a migration run", () => {
    expect(columnsOf(mergeLog)).toEqual({
      id: { type: "uuid", notNull: true },
      entity: { type: "merge_log_entity", notNull: true },
      survivor_id: { type: "uuid", notNull: true },
      merged_id: { type: "uuid", notNull: true },
      rule: { type: "text", notNull: true },
      confidence: { type: "numeric(4, 3)", notNull: true },
      merged_at: { type: "timestamp with time zone", notNull: true },
      merged_by_user_id: { type: "uuid", notNull: false },
      merged_by_run: { type: "text", notNull: false },
      undone_at: { type: "timestamp with time zone", notNull: false },
      undone_by_user_id: { type: "uuid", notNull: false },
      undone_by_run: { type: "text", notNull: false },
    });
    expect(mergeLogEntity.enumValues).toEqual(["person", "expert"]);
  });

  it("§2.20: exactly one actor per merge and per undo, an undo carries its time, a row never merges into itself", () => {
    expect(
      getTableConfig(mergeLog)
        .checks.map((c) => c.name)
        .sort(),
    ).toEqual([
      "merge_log_confidence_range",
      "merge_log_merged_by_one",
      "merge_log_not_self",
      "merge_log_undone_by_one",
    ]);
  });
});

describe("#4604 ADR-0016 §2.20: merge_candidates", () => {
  it("§2.20: carries the register fields; the decider names an account or a migration run", () => {
    expect(columnsOf(mergeCandidates)).toEqual({
      id: { type: "uuid", notNull: true },
      entity: { type: "merge_log_entity", notNull: true },
      left_id: { type: "uuid", notNull: true },
      right_id: { type: "uuid", notNull: true },
      rule: { type: "text", notNull: true },
      confidence: { type: "numeric(4, 3)", notNull: true },
      hold_reason: { type: "text", notNull: true },
      status: { type: "merge_candidate_status", notNull: true },
      decided_at: { type: "timestamp with time zone", notNull: false },
      decided_by_user_id: { type: "uuid", notNull: false },
      decided_by_run: { type: "text", notNull: false },
      merge_log_id: { type: "uuid", notNull: false },
      first_seen_run: { type: "text", notNull: true },
      created_at: { type: "timestamp with time zone", notNull: true },
    });
    expect(mergeCandidateStatus.enumValues).toEqual([
      "queued",
      "confirmed",
      "rejected",
    ]);
  });

  it("§2.20: one row per ordered pair and entity, indexed by status and by the right side; the checks hold the decision shape", () => {
    expect(indexesOf(mergeCandidates)).toEqual({
      merge_candidates_pair_key: {
        unique: true,
        on: ["entity", "left_id", "right_id"],
      },
      merge_candidates_right_idx: { unique: false, on: ["entity", "right_id"] },
      merge_candidates_status_idx: { unique: false, on: ["entity", "status"] },
    });
    expect(
      getTableConfig(mergeCandidates)
        .checks.map((c) => c.name)
        .sort(),
    ).toEqual([
      "merge_candidates_confidence_range",
      "merge_candidates_decided_by_one",
      "merge_candidates_merge_log_confirmed",
      "merge_candidates_ordered",
    ]);
  });
});

describe("#4604 ADR-0016 §2.20: value_crosswalk", () => {
  it("§2.20: carries the value-matching fields", () => {
    expect(columnsOf(valueCrosswalk)).toEqual({
      id: { type: "uuid", notNull: true },
      domain: { type: "value_crosswalk_domain", notNull: true },
      source_value: { type: "text", notNull: true },
      normalised_key: { type: "text", notNull: true },
      target_id: { type: "uuid", notNull: false },
      target_value: { type: "text", notNull: false },
      method: { type: "value_crosswalk_method", notNull: false },
      confidence: { type: "numeric(4, 3)", notNull: false },
      review_status: { type: "value_crosswalk_review_status", notNull: true },
      reviewed_by_user_id: { type: "uuid", notNull: false },
      reviewed_at: { type: "timestamp with time zone", notNull: false },
    });
  });

  it("§2.20: one row per source string of a domain; grouped by normalised key; the review queue by status", () => {
    expect(indexesOf(valueCrosswalk)).toEqual({
      value_crosswalk_source_key: {
        unique: true,
        on: ["domain", "source_value"],
      },
      value_crosswalk_normalised_idx: {
        unique: false,
        on: ["domain", "normalised_key"],
      },
      value_crosswalk_review_status_idx: {
        unique: false,
        on: ["review_status"],
      },
    });
  });

  it("§2.20: the domain, method and review-status vocabularies", () => {
    expect(valueCrosswalkDomain.enumValues).toEqual([
      "settlement",
      "med-organisation",
      "specialty",
      "position",
      "association",
    ]);
    expect(valueCrosswalkMethod.enumValues).toEqual([
      "exact",
      "normalised-key",
      "similarity",
      "reference-lookup",
      "manual",
    ]);
    expect(valueCrosswalkReviewStatus.enumValues).toEqual([
      "auto-applied",
      "queued",
      "confirmed",
      "rejected",
    ]);
  });
});

describe("#4604 ADR-0016 §2.1: old_platform_people", () => {
  it("§2.1: the consent source names the kind of evidence — form-checkbox / no-evidence", () => {
    expect(oldPlatformConsentSource.enumValues).toEqual([
      "form-checkbox",
      "no-evidence",
    ]);
  });

  it("§2.1: the row holds the account, its consent source and the old registration date — the old ids and the run times live in migration_crosswalk", () => {
    expect(columnsOf(oldPlatformPeople)).toEqual({
      user_id: { type: "uuid", notNull: true },
      consent_source: { type: "old_platform_consent_source", notNull: true },
      old_registered_at: {
        type: "timestamp with time zone",
        notNull: false,
      },
    });
    const config = getTableConfig(oldPlatformPeople);
    expect(config.checks).toEqual([]);
    expect(config.uniqueConstraints).toEqual([]);
  });
});
