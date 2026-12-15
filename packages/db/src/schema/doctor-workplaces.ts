import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { recordStatus } from "./lifecycle.js";
import { medOrganisations } from "./med-organisations.js";
import { users } from "./users.js";

/** Where a workplace came from: entered by the doctor, or the old platform's data. */
export const doctorWorkplaceSource = pgEnum("doctor_workplace_source", [
  "doctor",
  "migration",
]);

/** Whether the workplace is linked to its FRMO organisation. */
export const doctorWorkplaceMatchStatus = pgEnum(
  "doctor_workplace_match_status",
  ["unmatched", "matched"],
);

/**
 * `doctor_workplaces` — the doctor ↔ medical organisation link (ADR-0016 design
 * §2.1, #4607), never a link to `organisations`.
 *
 * - `med_organisation_id` — the FRMO organisation; empty until matched.
 * - `source_text` — the old platform's workplace string as written; never edited.
 * - `position` — the position held at this workplace; empty when the old
 *   platform names none.
 *
 * A row with neither link nor source string carries only a position (the
 * workplace is unknown) and is never matched (§3 invariant 7). `matched` means
 * exactly «has a link», so the database refuses such a row as matched.
 *
 * Lifecycle as `doctor_specialties`: a row is retired, never deleted; both
 * foreign keys are `restrict`; a partial unique index allows one active primary
 * workplace per doctor.
 *
 * Personal data under ADR-0009: the organisation, the source string and the
 * position are masked in the audit ledger (`AUDIT_PD_COLUMNS`).
 */
export const doctorWorkplaces = pgTable(
  "doctor_workplaces",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    doctorId: uuid("doctor_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    medOrganisationId: uuid("med_organisation_id").references(
      () => medOrganisations.id,
      { onDelete: "restrict" },
    ),
    sourceText: text("source_text"),
    position: text("position"),
    isPrimary: boolean("is_primary").notNull().default(false),
    validFrom: date("valid_from", { mode: "string" }),
    /** Empty = works there now. */
    validTo: date("valid_to", { mode: "string" }),
    source: doctorWorkplaceSource("source").notNull(),
    matchStatus: doctorWorkplaceMatchStatus("match_status")
      .notNull()
      .default("unmatched"),
    status: recordStatus("status").notNull().default("active"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("doctor_workplaces_primary_active_uniq")
      .on(t.doctorId)
      .where(sql`${t.status} = 'active' AND ${t.isPrimary}`),
    index("doctor_workplaces_doctor_idx").on(t.doctorId),
    index("doctor_workplaces_med_organisation_idx").on(t.medOrganisationId),
    check(
      "doctor_workplaces_matched_iff_linked",
      sql`(${t.matchStatus} = 'matched') = (${t.medOrganisationId} IS NOT NULL)`,
    ),
    // A blank text says nothing, so it does not count.
    check(
      "doctor_workplaces_says_something",
      sql`${t.medOrganisationId} IS NOT NULL OR length(btrim(coalesce(${t.sourceText}, ''))) > 0 OR length(btrim(coalesce(${t.position}, ''))) > 0`,
    ),
    check(
      "doctor_workplaces_period_ordered",
      sql`${t.validFrom} IS NULL OR ${t.validTo} IS NULL OR ${t.validFrom} <= ${t.validTo}`,
    ),
    check(
      "doctor_workplaces_retired_iff_deleted",
      sql`(${t.status} = 'retired') = (${t.deletedAt} IS NOT NULL)`,
    ),
    check("doctor_workplaces_version_positive", sql`${t.version} >= 1`),
  ],
);

export type DoctorWorkplace = typeof doctorWorkplaces.$inferSelect;
export type NewDoctorWorkplace = typeof doctorWorkplaces.$inferInsert;
