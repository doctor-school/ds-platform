import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  customType,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

import { recordStatus } from "./lifecycle.js";

// `citext` (case-insensitive text) is a Postgres extension type, not a native
// drizzle column. The migration prepends `CREATE EXTENSION IF NOT EXISTS citext`
// by hand (drizzle-kit never emits CREATE EXTENSION) — same pattern as `vector`
// in 0000_initial.sql. Case-insensitive email matching closes the duplicate-
// account / enumeration seam called out in ADR-0001 §3.
const citext = customType<{ data: string }>({
  dataType() {
    return "citext";
  },
});

/** The person's gender as the old platform recorded it (ADR-0016 design §2.1). */
export const userGender = pgEnum("user_gender", ["female", "male"]);

/**
 * `users.social_links` — the person's public profile links, each an `http(s)`
 * URL; a key is absent when the person has none.
 */
export type UserSocialLinks = {
  telegram?: string;
  instagram?: string;
  youtube?: string;
  website?: string;
};

// Domain mirror of the Zitadel identity (003-design §5). `apps/api` (the BFF)
// owns this row; Zitadel owns the credential. `zitadel_sub` is the join key back
// to the IdP. At least one of email / phone must be present (ADR-0001 §3).
export const users = pgTable(
  "users",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    zitadelSub: text("zitadel_sub").notNull().unique(),
    email: citext("email").unique(),
    phone: text("phone").unique(),
    // Display name SSOT (006-design §11). Nullable — collected just-in-time at
    // first webinar-room entry via the JIT prompt (EARS-14), never at
    // registration. No backfill: existing users hit the prompt on first entry.
    // Served only to the owner's own session (EARS-16); never in chat payloads.
    displayName: text("display_name"),
    // 046 EARS-19 (#2434) — the holder's birth date, asked once in the poster
    // flow and reused across events; written only by the holder through
    // `PUT /v1/me/birth-date`. Nullable:
    // no backfill, an account without it is asked before its first poster.
    birthDate: date("birth_date", { mode: "string" }),
    // Profile fields (ADR-0016 design §2.1). The old-platform migration fills
    // them for the old platform's people (owner В-5 «Перенести всё», mapping
    // register `tools/old-platform/mapping/register/`); nullable personal data
    // under ADR-0009, masked in the audit ledger (`AUDIT_PD_COLUMNS`).
    patronymic: text("patronymic"),
    gender: userGender("gender"),
    // The city title (the old city dictionary's title, else the free text).
    city: text("city"),
    // Position and association titles, in source order.
    positions: text("positions").array(),
    associations: text("associations").array(),
    socialLinks: jsonb("social_links").$type<UserSocialLinks>(),
    // Object-storage key of the profile photo.
    avatarKey: text("avatar_key"),
    emailVerified: boolean("email_verified").notNull().default(false),
    phoneVerified: boolean("phone_verified").notNull().default(false),
    role: text("role").notNull().default("doctor_guest"),
    // Soft-delete flag (EARS-19 reconcile depth, #753). Null = active; a
    // timestamp = the mirror row was deactivated because Zitadel (the identity
    // SoT) reported the user removed or inactive. The row is NEVER hard-deleted:
    // `audit_ledger` / `consent_records` / `registrations` / sessions reference
    // `users` (the audit trail must survive) and the `users_email_or_phone`
    // CHECK requires identifiers to persist. This is a downstream projection
    // flag, NOT an authz gate — authz stays Zitadel-token-driven (a
    // Zitadel-deactivated user already cannot obtain tokens). Reactivation
    // clears it back to null when the user reappears active in Zitadel.
    deactivatedAt: timestamp("deactivated_at", { withTimezone: true }),
    /**
     * #1278 retained-row lifecycle (ADR-0003 design §3.6) — a SEPARATE axis from
     * `deactivated_at`, not a rename of it:
     *
     *   * `deactivated_at` is the IdP MIRROR flag (EARS-19, #753) — Zitadel, the
     *     identity SoT, reported this user removed or inactive. It says nothing
     *     about the platform's own record and is cleared again when the user
     *     reappears active upstream.
     *   * `record_status` / `deleted_at` is the PLATFORM record lifecycle: is
     *     this row part of the live domain at all. Retiring is
     *     `record_status = 'retired'` + `deleted_at = now()` in one transaction.
     *
     * A user row is never physically deleted — `audit_ledger`,
     * `consent_records`, `registrations` and `presence_beats` all reference it
     * with `RESTRICT` FKs (§3.6 rule 4), and the `users_email_or_phone` CHECK
     * requires the identifiers to persist. Erasing the PERSON's data is ADR-0009
     * value erasure on the retained row, orthogonal to this lifecycle (§3.6 rule
     * 6): a readable email behind a set `deleted_at` does not satisfy an erasure
     * request.
     */
    recordStatus: recordStatus("record_status").notNull().default("active"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check(
      "users_email_or_phone",
      sql`${t.email} IS NOT NULL OR ${t.phone} IS NOT NULL`,
    ),
    check(
      "users_retired_iff_deleted",
      sql`(${t.recordStatus} = 'retired') = (${t.deletedAt} IS NOT NULL)`,
    ),
    // §3.6 rule 3: every product read path resolves a LIVE mirror row by
    // `zitadel_sub`; the partial index serves exactly that lookup, predicated
    // on `record_status = 'active'` — the expression the readers use, and the
    // only one the planner can match (the `retired ⇔ deleted_at` CHECK does not
    // bridge predicates).
    index("users_active_zitadel_sub_idx")
      .on(t.zitadelSub)
      .where(sql`${t.recordStatus} = 'active'`),
  ],
);

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;

/**
 * `user_workplaces` — a person's places of work, one row per workplace in
 * source order (ADR-0016 design §2.1). A row, not a `users` array, because each
 * workplace carries its own kind.
 *
 * - `kind` — the old platform's workplace kind as its dictionary names it; null
 *   when the title is held under both kinds of that dictionary.
 * - `position` — the workplace's place in the person's list, from 0.
 *
 * Personal data under ADR-0009 (`title` masked in the audit ledger); retained
 * with `users` (`restrict`).
 */
export const userWorkplaces = pgTable(
  "user_workplaces",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    title: text("title").notNull(),
    kind: text("kind"),
    position: integer("position").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("user_workplaces_user_id_position_unique").on(t.userId, t.position),
    check("user_workplaces_position_non_negative", sql`${t.position} >= 0`),
  ],
);

/** The kind of an additional contact. */
export const userContactKind = pgEnum("user_contact_kind", ["email", "phone"]);

/**
 * `user_contacts` — a person's contact e-mails and phones besides the sign-in
 * identifiers (ADR-0016 design §2.1).
 *
 * Contact data, never a sign-in identifier: neither 003 sign-in nor the IdP
 * reads it, and no value moves into `users.email` / `users.phone`. Unique per
 * `(user_id, kind, value)`, not across accounts — one address may be one
 * person's primary e-mail and another person's additional one, and the old
 * platform's phones recur across people.
 *
 * - `value` — an e-mail lower-cased, a phone in E.164.
 * - `is_primary` — the source's primary phone of the person.
 *
 * Personal data under ADR-0009 (`value` masked in the audit ledger); retained
 * with `users` (`restrict`).
 */
export const userContacts = pgTable(
  "user_contacts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    kind: userContactKind("kind").notNull(),
    value: text("value").notNull(),
    isPrimary: boolean("is_primary").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("user_contacts_user_id_kind_value_unique").on(
      t.userId,
      t.kind,
      t.value,
    ),
  ],
);

export type UserWorkplace = typeof userWorkplaces.$inferSelect;
export type UserContact = typeof userContacts.$inferSelect;
