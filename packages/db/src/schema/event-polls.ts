import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { events } from "./events.js";
import { recordStatus } from "./lifecycle.js";
import { users } from "./users.js";

// 052 — polls of the broadcast room (052-design «Data»).

export const eventPollKind = pgEnum("event_poll_kind", ["single", "multiple"]);

/** The poll's own lifecycle, apart from its `record_status`. */
export const eventPollState = pgEnum("event_poll_state", [
  "draft",
  "open",
  "closed",
]);

export const eventPollClosedBy = pgEnum("event_poll_closed_by", [
  "staff",
  "deadline",
  "event_end",
]);

/**
 * A row whose `closes_at` has passed may still say `open`: the deadline is
 * settled by whoever meets it first (052-design «The deadline»), so a reader
 * compares `closes_at` with the clock and never trusts `state` alone.
 */
export const eventPolls = pgTable(
  "event_polls",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "restrict" }),
    question: text("question").notNull(),
    kind: eventPollKind("kind").notNull().default("single"),
    state: eventPollState("state").notNull().default("draft"),
    /** The last opening. */
    openedAt: timestamp("opened_at", { withTimezone: true }),
    /** Deadline of the last opening; null = no limit. */
    closesAt: timestamp("closes_at", { withTimezone: true }),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    closedBy: eventPollClosedBy("closed_by"),
    /** Openings and closings so far; their sum over an event is its poll version. */
    transitions: integer("transitions").notNull().default(0),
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
    uniqueIndex("event_polls_one_open_per_event")
      .on(t.eventId)
      .where(sql`${t.state} = 'open'`),
    index("event_polls_event_id_idx").on(t.eventId),
    check(
      "event_polls_retired_iff_deleted",
      sql`(${t.recordStatus} = 'retired') = (${t.deletedAt} IS NOT NULL)`,
    ),
    // An opened poll is never removed: the version would go down (052-design
    // «Keeping every room current»).
    check(
      "event_polls_retired_only_as_draft",
      sql`${t.recordStatus} = 'active' OR ${t.state} = 'draft'`,
    ),
    check(
      "event_polls_state_shape",
      sql`CASE ${t.state}
        WHEN 'draft' THEN ${t.transitions} = 0 AND ${t.openedAt} IS NULL AND ${t.closesAt} IS NULL AND ${t.closedAt} IS NULL AND ${t.closedBy} IS NULL
        WHEN 'open' THEN ${t.transitions} > 0 AND ${t.openedAt} IS NOT NULL AND ${t.closedAt} IS NULL AND ${t.closedBy} IS NULL
        ELSE ${t.transitions} > 1 AND ${t.openedAt} IS NOT NULL AND ${t.closedAt} IS NOT NULL AND ${t.closedBy} IS NOT NULL
      END`,
    ),
  ],
);

/** A replaced option of a draft is retired and its row stays (ADR-0003 §3.6). */
export const eventPollOptions = pgTable(
  "event_poll_options",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    pollId: uuid("poll_id")
      .notNull()
      .references(() => eventPolls.id, { onDelete: "restrict" }),
    /** From 0, in the order staff gave. */
    position: integer("position").notNull(),
    label: text("label").notNull(),
    recordStatus: recordStatus("record_status").notNull().default("active"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    // Target of the composite key of `event_poll_vote_options`.
    unique("event_poll_options_poll_id_id_key").on(t.pollId, t.id),
    uniqueIndex("event_poll_options_active_position")
      .on(t.pollId, t.position)
      .where(sql`${t.recordStatus} = 'active'`),
    check("event_poll_options_position_from_zero", sql`${t.position} >= 0`),
    check(
      "event_poll_options_retired_iff_deleted",
      sql`(${t.recordStatus} = 'retired') = (${t.deletedAt} IS NOT NULL)`,
    ),
  ],
);

/**
 * One vote per account per poll (052 EARS-6).
 *
 * #1278 classification: IMMUTABLE / APPEND-ONLY, with `event_poll_vote_options`
 * — a vote is final, so neither table has a lifecycle column. An erasure
 * request depersonalises the account and leaves the vote (052-design
 * «Personal data»).
 */
export const eventPollVotes = pgTable(
  "event_poll_votes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    pollId: uuid("poll_id")
      .notNull()
      .references(() => eventPolls.id, { onDelete: "restrict" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    /** When the vote reached the API, not when it was stored. */
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    unique("event_poll_votes_poll_id_user_id_key").on(t.pollId, t.userId),
    // Target of the composite key of `event_poll_vote_options`.
    unique("event_poll_votes_poll_id_id_key").on(t.pollId, t.id),
    index("event_poll_votes_user_id_idx").on(t.userId),
  ],
);

/**
 * The options a vote chose. `poll_id` is repeated so that both keys below carry
 * it: a chosen option of another poll cannot be stored.
 */
export const eventPollVoteOptions = pgTable(
  "event_poll_vote_options",
  {
    voteId: uuid("vote_id").notNull(),
    optionId: uuid("option_id").notNull(),
    pollId: uuid("poll_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.voteId, t.optionId] }),
    index("event_poll_vote_options_poll_id_option_id_idx").on(
      t.pollId,
      t.optionId,
    ),
    foreignKey({
      name: "event_poll_vote_options_vote_fk",
      columns: [t.pollId, t.voteId],
      foreignColumns: [eventPollVotes.pollId, eventPollVotes.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "event_poll_vote_options_option_fk",
      columns: [t.pollId, t.optionId],
      foreignColumns: [eventPollOptions.pollId, eventPollOptions.id],
    }).onDelete("restrict"),
  ],
);

export type EventPoll = typeof eventPolls.$inferSelect;
export type EventPollOption = typeof eventPollOptions.$inferSelect;
