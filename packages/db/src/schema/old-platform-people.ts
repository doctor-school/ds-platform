import { pgEnum, pgTable, timestamp, uuid } from "drizzle-orm/pg-core";

import { users } from "./users.js";

/**
 * 043 EARS-7, ADR-0016 design §2.1 — the kind of consent evidence the person
 * came with: `form-checkbox` (registered through a form with the consent
 * checkbox) or `no-evidence` (came in with no consent evidence). The values
 * name the evidence, not the load batch (#4604 renamed them in place).
 */
export const oldPlatformConsentSource = pgEnum("old_platform_consent_source", [
  "form-checkbox",
  "no-evidence",
]);

/**
 * 043 EARS-5, ADR-0016 design §2.1 — `old_platform_people`: the facts of one
 * person's move from the old platform. One row per migrated account, keyed by
 * the account it belongs to.
 *
 * - `user_id` — the account; `restrict`, because the row is provenance of a
 *   `users` row that itself is never deleted (no `record_status` here for the
 *   same reason: append-or-update, never deleted, retained with `users`).
 * - `consent_source` — 043 EARS-7: the person's one consent source, written
 *   when the row is first inserted and never changed by a later run; no
 *   `consent_records` row is written for it.
 * - `old_registered_at` — 043 EARS-7: the old-platform registration date, the
 *   earliest creation date over the person's old-platform records; null when
 *   the export carries none, filled by a later run only while empty.
 *
 * The old-platform ids, the source modification date and the run times are
 * traced in `migration_crosswalk` (ADR-0016 design §2.20), one row per source
 * record, never here.
 *
 * Written only by the people import (#4490, `old-platform:people`) inside the
 * audited transaction that writes the rest of the account: for a new account
 * the one `PasswordlessAccounts.createPasswordlessAccount` opens, so the row and its
 * `users` row commit or fail together; for an existing account one of its own.
 */
export const oldPlatformPeople = pgTable("old_platform_people", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "restrict" }),
  consentSource: oldPlatformConsentSource("consent_source").notNull(),
  oldRegisteredAt: timestamp("old_registered_at", { withTimezone: true }),
});

export type OldPlatformPersonRow = typeof oldPlatformPeople.$inferSelect;
