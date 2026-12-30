import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  integer,
  pgEnum,
  pgTable,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

import { registrations } from "./registrations.js";

/**
 * ADR-0016 design §2.19 — where an outcome comes from:
 *
 * - `computed` — the platform's own rule over the presence of the event;
 * - `migrated` — the old platform's status and minutes, taken as they are;
 * - `corrected-manually` — a person's decision; no rule and no import changes it.
 */
export const participationOutcomeBasis = pgEnum("participation_outcome_basis", [
  "computed",
  "migrated",
  "corrected-manually",
]);

/**
 * ADR-0016 design §2.19 (#4491) — `participation_outcomes`: what came of a
 * registration, one row for each. The doctor's history, the sponsor reports and
 * the attention points are to read the outcome and nothing below it.
 *
 * - `attended` / `completed` — the person was there; the person passed. Who
 *   passed was there.
 * - `minutes` — whole minutes of presence, NULL when nobody measured them; 0 is
 *   a measured zero.
 * - `rule_version` — the version of the rule that computed the row. A migrated
 *   outcome was made by no rule of the platform and has none.
 * - `computed_at` — when the outcome was set or last changed.
 *
 * The row is changed in place; who changed it is the answer of the audit ledger.
 */
export const participationOutcomes = pgTable(
  "participation_outcomes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    registrationId: uuid("registration_id")
      .notNull()
      .references(() => registrations.id, { onDelete: "restrict" }),
    attended: boolean("attended").notNull(),
    minutes: integer("minutes"),
    completed: boolean("completed").notNull(),
    basis: participationOutcomeBasis("basis").notNull(),
    ruleVersion: integer("rule_version"),
    computedAt: timestamp("computed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("participation_outcomes_registration_id_unique").on(
      t.registrationId,
    ),
    check(
      "participation_outcomes_completed_attended",
      sql`${t.attended} OR NOT ${t.completed}`,
    ),
    check("participation_outcomes_minutes_nonnegative", sql`${t.minutes} >= 0`),
    check(
      "participation_outcomes_rule_version_positive",
      sql`${t.ruleVersion} >= 1`,
    ),
    // `corrected-manually` may keep the version of the outcome it corrected.
    check(
      "participation_outcomes_rule_version_by_basis",
      sql`CASE ${t.basis} WHEN 'computed' THEN ${t.ruleVersion} IS NOT NULL WHEN 'migrated' THEN ${t.ruleVersion} IS NULL ELSE true END`,
    ),
  ],
);

export type ParticipationOutcome = typeof participationOutcomes.$inferSelect;
export type NewParticipationOutcome = typeof participationOutcomes.$inferInsert;
