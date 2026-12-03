import {
  date,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

import { events } from "./events.js";
import { users } from "./users.js";

/**
 * `nmo_codes` — the old platform's НМО codes with their holder (ADR-0016
 * design §5; mapping register, #4500).
 *
 * НМО codes are not platform points (025): no `points_*` table holds them, and
 * nothing sums, converts or posts them to the points ledger. The doctor's code
 * history migrates now and is shown later (023/024).
 *
 * - `code` — the code itself; unique, so a code met in several old sources is
 *   stored once (the register's source order decides which row wins).
 * - `credits` — the credits the code certifies, when the source records them.
 * - `issued_on` — the date the code was issued, when the source records it.
 * - `event_id` — the DS event the code was issued for; null when the source
 *   event has no DS event. `event_title` keeps the source's event title.
 * - `user_id` — the holder; null for a code of an event's pool never given out,
 *   and for a code whose holder does not resolve to a DS account.
 * - `created_at` — when the code entered the old platform (else the import).
 *
 * Both references are `restrict`: `users` and `events` rows are retained, never
 * hard-deleted.
 */
export const nmoCodes = pgTable(
  "nmo_codes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    code: text("code").notNull().unique(),
    credits: integer("credits"),
    issuedOn: date("issued_on", { mode: "string" }),
    eventId: uuid("event_id").references(() => events.id, {
      onDelete: "restrict",
    }),
    eventTitle: text("event_title"),
    userId: uuid("user_id").references(() => users.id, {
      onDelete: "restrict",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  // The one read is «this doctor's codes» (the history of 023/024).
  (t) => [index("nmo_codes_user_idx").on(t.userId)],
);

export type NmoCode = typeof nmoCodes.$inferSelect;
