import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { organisations } from "./taxonomy.js";
import { users } from "./users.js";

/**
 * What a person is in an organisation (ADR-0016 design §2.4): four staff roles,
 * and the association member, who is no staff.
 */
export const membershipRole = pgEnum("membership_role", [
  "admin",
  "investor-representative",
  "medical-representative",
  "finance",
  "association-member",
]);

/** Where a membership came from: the organisation granted it, the doctor entered it, or the old platform's data. */
export const membershipSource = pgEnum("membership_source", [
  "organisation",
  "doctor",
  "migration",
]);

/**
 * `memberships` — the person ↔ organisation link (ADR-0016 design §2.4, #4608).
 *
 * - `organisation_id` — empty only for an association mark of the old platform
 *   that is not matched yet; `source_text` then holds the mark.
 * - `source_text` — the old platform's association string as written; never
 *   edited, kept beside the link once there is one.
 * - `valid_from` / `valid_to` — the period the organisation or the doctor
 *   states. It is information: the database rules do not read the clock.
 *
 * Lifecycle: revocation, no `record_status`. «Active» is `revoked_at IS NULL`,
 * so whoever ends a staff membership sets `revoked_at`, also when `valid_to`
 * has passed; until then the person cannot hold another one. A migration revokes
 * with no `revoked_by`. Both partial unique indexes count active rows only:
 *
 * - one staff membership per person (Q-33);
 * - one membership per person, organisation and role. Unmatched marks have no
 *   organisation and do not collide.
 *
 * Personal data under ADR-0009: the organisation and the source string are
 * masked in the audit ledger (`AUDIT_PD_COLUMNS`).
 */
export const memberships = pgTable(
  "memberships",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    personId: uuid("person_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    organisationId: uuid("organisation_id").references(() => organisations.id, {
      onDelete: "restrict",
    }),
    roleInOrganisation: membershipRole("role_in_organisation").notNull(),
    validFrom: timestamp("valid_from", { withTimezone: true }),
    validTo: timestamp("valid_to", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedBy: uuid("revoked_by").references(() => users.id, {
      onDelete: "restrict",
    }),
    source: membershipSource("source").notNull(),
    sourceText: text("source_text"),
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("memberships_staff_active_uniq")
      .on(t.personId)
      .where(
        sql`${t.revokedAt} IS NULL AND ${t.roleInOrganisation} <> 'association-member'`,
      ),
    uniqueIndex("memberships_person_organisation_role_active_uniq")
      .on(t.personId, t.organisationId, t.roleInOrganisation)
      .where(sql`${t.revokedAt} IS NULL`),
    index("memberships_person_idx").on(t.personId),
    index("memberships_organisation_idx").on(t.organisationId),
    check(
      "memberships_organisation_or_source_text",
      sql`${t.organisationId} IS NOT NULL OR (${t.roleInOrganisation} = 'association-member' AND length(btrim(coalesce(${t.sourceText}, ''))) > 0)`,
    ),
    check(
      "memberships_source_text_association_only",
      sql`${t.sourceText} IS NULL OR ${t.roleInOrganisation} = 'association-member'`,
    ),
    check(
      "memberships_period_ordered",
      sql`${t.validFrom} IS NULL OR ${t.validTo} IS NULL OR ${t.validFrom} <= ${t.validTo}`,
    ),
    check(
      "memberships_revoked_by_needs_revoked_at",
      sql`${t.revokedBy} IS NULL OR ${t.revokedAt} IS NOT NULL`,
    ),
    check("memberships_version_positive", sql`${t.version} >= 1`),
  ],
);

export type Membership = typeof memberships.$inferSelect;
export type NewMembership = typeof memberships.$inferInsert;
