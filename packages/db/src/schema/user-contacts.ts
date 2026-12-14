import {
  boolean,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

import { users } from "./users.js";

/** The kind of an additional contact. */
export const userContactKind = pgEnum("user_contact_kind", ["email", "phone"]);

/**
 * Where a contact came from. `migration` — the old platform's data; a new
 * origin is a new value.
 */
export const userContactSource = pgEnum("user_contact_source", ["migration"]);

/**
 * `user_contacts` — a person's additional e-mails and phones (ADR-0016 design
 * §2.1, #4490).
 *
 * Contact data, NEVER a sign-in identifier: neither 003 sign-in nor the IdP
 * reads it, and no value moves into `users.email` / `users.phone`. Unique per
 * `(user_id, kind, value)` and deliberately not across accounts — one address
 * may be one person's primary e-mail and another person's additional one.
 *
 * - `value` — an e-mail lower-cased, a phone in E.164; the writer normalises.
 * - `is_primary` — the source's primary phone.
 *
 * Personal data under ADR-0009: `value` is masked in the audit ledger
 * (`AUDIT_PD_COLUMNS`). Retained with `users` (`restrict`).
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
    source: userContactSource("source").notNull(),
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

export type UserContact = typeof userContacts.$inferSelect;
export type NewUserContact = typeof userContacts.$inferInsert;
