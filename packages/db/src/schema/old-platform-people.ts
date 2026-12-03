import { sql } from "drizzle-orm";
import {
  check,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

import { users } from "./users.js";

/** 043 EARS-7 — how the person's consent was given on the old platform. */
export const oldPlatformConsentSource = pgEnum("old_platform_consent_source", [
  "form-registrant",
  "bulk-2023",
  "intake-2024",
]);

/**
 * The 2024 intake tables of the old platform (Directual) a person can be
 * created from when they carry neither a Bubble nor a `WebUser` id (#4505).
 */
export const OLD_PLATFORM_INTAKE_TABLES = [
  "all_users",
  "new_users",
  "loose_users",
  "exchange_datawebhookdata",
] as const;
export type OldPlatformIntakeTable =
  (typeof OLD_PLATFORM_INTAKE_TABLES)[number];

/**
 * 043 EARS-5 — `old_platform_people`: the provenance of an account the
 * old-platform import created or filled (043-design §4). One row per migrated
 * account, keyed by the account it belongs to.
 *
 * - `user_id` — the account; `restrict`, because the row is provenance of a
 *   `users` row that itself is never deleted (no `record_status` here for the
 *   same reason: append-or-update, never deleted, retained with `users`).
 * - `webuser_id` / `bubble_user_id` — the person's old-platform ids (the
 *   Directual `WebUser` id, the Bubble `Users` unique id); each unique.
 * - `intake_table` / `intake_row_id` — the provenance row of a person the
 *   2024 intake created (#4505: they have neither old id): the intake table
 *   ({@link OLD_PLATFORM_INTAKE_TABLES}) and its row id; both set or both null,
 *   unique as a pair. At least one of `webuser_id`, `bubble_user_id`,
 *   `intake_row_id` is non-null (`old_platform_people_old_id_present`).
 * - `consent_source` — 043 EARS-7: the person's one consent source
 *   (`form-registrant` | `bulk-2023` | `intake-2024`, 043-design §5), written when the row is
 *   first inserted and never changed by a later run; no `consent_records` row
 *   is written for it.
 * - `old_registered_at` — 043 EARS-7: the old-platform registration date, the
 *   earliest creation date over the person's Bubble and `WebUser` rows; null
 *   when the export carries none, filled by a later run only while empty.
 * - `source_modified_at` — the person's latest old-platform modification date
 *   (EARS-13 compares a re-run against it); null when the export carries none.
 * - `first_imported_at` / `last_imported_at` — the run that wrote the row
 *   first, and the latest run that wrote it.
 *
 * Written only inside the audited account transaction of
 * `AuthService.createPasswordlessAccount` (043-design §2: the callback is the
 * only writer), so the row and its `users` row commit or fail together.
 */
export const oldPlatformPeople = pgTable(
  "old_platform_people",
  {
    userId: uuid("user_id")
      .primaryKey()
      .references(() => users.id, { onDelete: "restrict" }),
    webuserId: text("webuser_id").unique(),
    bubbleUserId: text("bubble_user_id").unique(),
    intakeTable: text("intake_table").$type<OldPlatformIntakeTable>(),
    intakeRowId: text("intake_row_id"),
    consentSource: oldPlatformConsentSource("consent_source").notNull(),
    oldRegisteredAt: timestamp("old_registered_at", { withTimezone: true }),
    sourceModifiedAt: timestamp("source_modified_at", { withTimezone: true }),
    firstImportedAt: timestamp("first_imported_at", {
      withTimezone: true,
    }).notNull(),
    lastImportedAt: timestamp("last_imported_at", {
      withTimezone: true,
    }).notNull(),
  },
  (table) => [
    check(
      "old_platform_people_old_id_present",
      sql`${table.webuserId} IS NOT NULL OR ${table.bubbleUserId} IS NOT NULL OR ${table.intakeRowId} IS NOT NULL`,
    ),
    check(
      "old_platform_people_intake_pair",
      sql`(${table.intakeTable} IS NULL) = (${table.intakeRowId} IS NULL)`,
    ),
    check(
      "old_platform_people_intake_table_check",
      sql`${table.intakeTable} IN ('all_users', 'new_users', 'loose_users', 'exchange_datawebhookdata')`,
    ),
    unique("old_platform_people_intake_row_unique").on(
      table.intakeTable,
      table.intakeRowId,
    ),
  ],
);

export type OldPlatformPersonRow = typeof oldPlatformPeople.$inferSelect;
