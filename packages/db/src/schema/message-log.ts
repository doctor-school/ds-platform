import { sql } from "drizzle-orm";
import {
  check,
  index,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

import { users } from "./users.js";

/** ADR-0016 design §2.22 — the channel a message went through. */
export const MESSAGE_CHANNELS = ["email", "sms", "telegram", "push"] as const;
export type MessageChannel = (typeof MESSAGE_CHANNELS)[number];

/** `queued` is all the platform can prove for an SMS: the IdP sends it and reports nothing back. */
export const MESSAGE_DELIVERY_STATUSES = [
  "queued",
  "sent",
  "delivered",
  "bounced",
  "failed",
] as const;
export type MessageDeliveryStatus = (typeof MESSAGE_DELIVERY_STATUSES)[number];

/** The provider that ended the e-mail relay chain (003 §14.3). */
export const MESSAGE_PROVIDERS = [
  "postbox",
  "mail.ru",
  "resend",
  "mailpit",
] as const;
export type MessageProvider = (typeof MESSAGE_PROVIDERS)[number];

/**
 * Why a message failed, from the terminal relay outcome (003 EARS-32):
 * `recipient-permanent` — the address does not exist; `ambiguous` — the
 * provider may have accepted it, no answer proves it; `budget` — the chain ran
 * out of time; `exhausted` — every provider refused; `configuration` — nothing
 * was attempted.
 */
export const MESSAGE_FAILURE_CLASSES = [
  "recipient-permanent",
  "ambiguous",
  "budget",
  "exhausted",
  "configuration",
] as const;
export type MessageFailureClass = (typeof MESSAGE_FAILURE_CLASSES)[number];

export const MESSAGE_SOURCES = ["ds", "migration"] as const;
export type MessageSource = (typeof MESSAGE_SOURCES)[number];

const oneOf = (values: readonly string[]) =>
  sql.raw(values.map((v) => `'${v}'`).join(", "));

/**
 * `message_log` — one row per message sent to a person (ADR-0016 design §2.22,
 * #4613), RANGE-partitioned by month on `sent_at` (hand-written in the
 * migration; drizzle does not model partitions). Rows older than the first
 * monthly partition — the old platform's mail history — sit in the DEFAULT one.
 *
 * No address, body or code is stored: `template` names the text by code and
 * version. A `ds` row holds no subject either: it takes its template from the
 * closed list of the API (`apps/api/src/mailer/message-templates.ts`). The
 * template of a `migration` row is `legacy:` and the old mail subject, for a
 * mailing `legacy:<template id>` of its campaign, or `legacy:other` for a rare
 * subject, one that can hold personal data or an unknown campaign.
 *
 * Append-only. Account erasure (ADR-0009 design §3) nulls `provider_message_id`,
 * by which the provider finds the address; the rows stay (ADR-0003 design §3.6).
 */
export const messageLog = pgTable(
  "message_log",
  {
    id: uuid("id").defaultRandom().notNull(),
    personId: uuid("person_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    channel: text("channel").$type<MessageChannel>().notNull(),
    template: text("template").notNull(),
    /** Partition key: when the send ended, or when the IdP was asked for an SMS. */
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull(),
    deliveryStatus: text("delivery_status")
      .$type<MessageDeliveryStatus>()
      .notNull(),
    statusAt: timestamp("status_at", { withTimezone: true }).notNull(),
    /** The provider that accepted the message, or the last one tried. */
    provider: text("provider").$type<MessageProvider>(),
    failureClass: text("failure_class").$type<MessageFailureClass>(),
    providerMessageId: text("provider_message_id"),
    source: text("source").$type<MessageSource>().notNull(),
  },
  (table) => [
    // Postgres requires the partition key in the primary key.
    primaryKey({
      name: "message_log_pkey",
      columns: [table.id, table.sentAt],
    }),
    check(
      "message_log_channel_check",
      sql`${table.channel} IN (${oneOf(MESSAGE_CHANNELS)})`,
    ),
    check(
      "message_log_delivery_status_check",
      sql`${table.deliveryStatus} IN (${oneOf(MESSAGE_DELIVERY_STATUSES)})`,
    ),
    check(
      "message_log_provider_check",
      sql`${table.provider} IS NULL OR ${table.provider} IN (${oneOf(MESSAGE_PROVIDERS)})`,
    ),
    check(
      "message_log_failure_class_check",
      sql`${table.failureClass} IS NULL OR ${table.failureClass} IN (${oneOf(MESSAGE_FAILURE_CLASSES)})`,
    ),
    check(
      "message_log_failure_only_when_failed_check",
      sql`${table.failureClass} IS NULL OR ${table.deliveryStatus} = 'failed'`,
    ),
    check(
      "message_log_source_check",
      sql`${table.source} IN (${oneOf(MESSAGE_SOURCES)})`,
    ),
    // A person's messages, newest first.
    index("message_log_person_sent_idx").on(
      table.personId,
      // The order of a plain `ORDER BY sent_at DESC`.
      table.sentAt.desc().nullsFirst(),
    ),
  ],
);

export type MessageLogRow = typeof messageLog.$inferSelect;
export type NewMessageLogRow = typeof messageLog.$inferInsert;
