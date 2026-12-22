import { Logger } from "@nestjs/common";
import {
  type DrizzleHandle,
  type MessageFailureClass,
  type MessageProvider,
  messageLog,
  users,
} from "@ds/db";
import { eq, sql } from "drizzle-orm";
import { Counter, register } from "prom-client";
import type { MailTemplate, SmsTemplate } from "./message-templates.js";

/**
 * Whose message it is: the account by its `users.id` or by its IdP subject,
 * whichever the caller holds. `null` — the recipient has no account, so the
 * message gets no row and is only counted.
 */
export type MessageAccount = { userId: string } | { idpSubject: string } | null;

/** One finished send. It never carries an address, a subject, a body or a code. */
export type MessageLogEntry = { account: MessageAccount } & (
  | {
      channel: "email";
      template: MailTemplate;
      status: "sent";
      provider: MessageProvider;
      /** A promise when the provider returns the id after its acceptance; the sender bounds it. */
      providerMessageId?: string | Promise<string | undefined> | undefined;
    }
  | {
      channel: "email";
      template: MailTemplate;
      status: "failed";
      /** The last provider tried; none when nothing was attempted. */
      provider?: MessageProvider | undefined;
      failureClass: MessageFailureClass;
    }
  /** The IdP was asked to text a code; what became of it is not reported. */
  | { channel: "sms"; template: SmsTemplate; status: "queued" }
);

/**
 * The message log port (ADR-0016 design §2.22). `record` returns at once and
 * reports nothing back: a caller has no promise to wait on and no failure to
 * handle, so the log cannot delay, repeat or fail a send.
 */
export interface MessageLog {
  record(entry: MessageLogEntry): void;
}

/** DI token for the {@link MessageLog} port. */
export const MESSAGE_LOG = Symbol("MESSAGE_LOG");

/** Rows by what became of them: `message_log_rows_total{channel, outcome}`. */
export const MESSAGE_LOG_ROWS_METRIC = "message_log_rows_total";
type RowOutcome = "written" | "no-account" | "failed" | "dropped";

function rowCounter(): Counter<"channel" | "outcome"> {
  const existing = register.getSingleMetric(MESSAGE_LOG_ROWS_METRIC);
  if (existing) return existing as Counter<"channel" | "outcome">;
  return new Counter({
    name: MESSAGE_LOG_ROWS_METRIC,
    help: "Message log rows by channel and outcome: written, no-account (no row by design), failed (the insert failed), dropped (too many rows waiting).",
    labelNames: ["channel", "outcome"],
  });
}

/** Hand an entry to the log; whatever the log does, the send goes on. */
export function recordMessage(
  log: MessageLog | undefined,
  entry: MessageLogEntry,
): void {
  try {
    log?.record(entry);
  } catch {
    rowCounter().inc({ channel: entry.channel, outcome: "failed" });
  }
}

/** Rows waiting in memory, for a slow database or a late provider id; past it a row is dropped and counted. */
export const MESSAGE_LOG_MAX_WAITING = 1_000;

/**
 * Writes one row per entry, one insert at a time: a stalled database holds a
 * single pooled connection, never the pool the sends themselves read through.
 * A row joins that line only when its provider message id is known, so a slow
 * provider answer holds up its own row alone.
 * The insert is not retried. A crash loses the rows in memory, a normal stop
 * flushes them (`MailerModule.onModuleDestroy`).
 */
export class DrizzleMessageLog implements MessageLog {
  private static readonly logger = new Logger("MessageLog");
  private tail: Promise<void> = Promise.resolve();
  /** Every accepted row until it is settled, those awaiting a provider id included. */
  private readonly waiting = new Set<Promise<void>>();

  constructor(
    private readonly db: DrizzleHandle["db"],
    private readonly warn: (line: string) => void = (line) =>
      DrizzleMessageLog.logger.warn(line),
  ) {}

  record(entry: MessageLogEntry): void {
    if (entry.account === null) return this.count(entry, "no-account");
    if (this.waiting.size >= MESSAGE_LOG_MAX_WAITING)
      return this.count(entry, "dropped");
    const at = new Date();
    const row = Promise.resolve(
      entry.status === "sent" ? entry.providerMessageId : undefined,
    )
      .catch(() => undefined)
      .then((messageId) => this.enqueue(entry, at, messageId ?? null));
    this.waiting.add(row);
    void row.then(() => this.waiting.delete(row));
  }

  /** The row takes its place in the line of inserts; never rejects. */
  private enqueue(
    entry: MessageLogEntry,
    at: Date,
    messageId: string | null,
  ): Promise<void> {
    this.tail = this.tail
      .then(() => this.write(entry, at, messageId))
      .then((written) => this.count(entry, written ? "written" : "no-account"))
      .catch((err: unknown) => {
        this.count(entry, "failed");
        // The driver's text repeats the statement and its values: code only.
        this.warn(
          JSON.stringify({
            event: "message_log_write_failed",
            channel: entry.channel,
            template: entry.template,
            code: errorCode(err),
          }),
        );
      });
    return this.tail;
  }

  /** Resolves when every row accepted so far is settled. */
  async flush(): Promise<void> {
    while (this.waiting.size > 0) await Promise.all(this.waiting);
  }

  /** `false` when no account carries the reference (its mirror row is absent). */
  private async write(
    entry: MessageLogEntry,
    at: Date,
    messageId: string | null,
  ): Promise<boolean> {
    const account = entry.account!;
    const provider =
      entry.channel === "email" ? (entry.provider ?? null) : null;
    const failureClass = entry.status === "failed" ? entry.failureClass : null;
    // One statement resolves the account and writes the row, so an unknown
    // account is «no row», never a second read or a foreign-key error.
    const result = await this.db.insert(messageLog).select(
      this.db
        .select({
          id: sql<string>`gen_random_uuid()`.as("id"),
          personId: users.id,
          channel: sql<"email" | "sms">`${entry.channel}::text`.as("channel"),
          template: sql<string>`${entry.template}::text`.as("template"),
          sentAt: sql<Date>`${at.toISOString()}::timestamptz`.as("sent_at"),
          deliveryStatus: sql<
            "queued" | "sent" | "failed"
          >`${entry.status}::text`.as("delivery_status"),
          statusAt: sql<Date>`${at.toISOString()}::timestamptz`.as("status_at"),
          provider: sql<MessageProvider | null>`${provider}::text`.as(
            "provider",
          ),
          failureClass:
            sql<MessageFailureClass | null>`${failureClass}::text`.as(
              "failure_class",
            ),
          providerMessageId: sql<string | null>`${messageId}::text`.as(
            "provider_message_id",
          ),
          source: sql<"ds">`'ds'::text`.as("source"),
        })
        .from(users)
        .where(
          "userId" in account
            ? eq(users.id, account.userId)
            : eq(users.zitadelSub, account.idpSubject),
        ),
    );
    return (result.rowCount ?? 0) > 0;
  }

  private count(entry: MessageLogEntry, outcome: RowOutcome): void {
    rowCounter().inc({ channel: entry.channel, outcome });
  }
}

/** The SQLSTATE or errno of a driver error, found through its causes. */
function errorCode(err: unknown): string {
  for (let e = err; e; e = (e as { cause?: unknown }).cause) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === "string" && /^[A-Z0-9_]{1,40}$/.test(code)) return code;
  }
  return "unknown";
}

type Writer = Pick<DrizzleHandle["db"], "update">;

/**
 * The per-table step of the ADR-0009 §2.3 account erasure: the provider
 * message id, by which the provider finds the address, is nulled in the
 * caller's transaction; the rows stay (ADR-0003 design §3.6). A merge leaves
 * the rows on the retired account (`PeopleMerge`), so the accounts merged into
 * this one are erased with it, through every active merge. Idempotent.
 *
 * The order the caller (#816) must keep: a row still in memory is inserted
 * after this step with its message id, so (1) end every send to the account,
 * (2) `flush` the log of every running API process, (3) run this step. Where
 * (2) is not possible, as from another process, run the step again once those
 * processes have settled their rows; a stalled database can hold them longer
 * than the 2 s an id is waited for.
 *
 * @returns how many rows it changed.
 */
export async function eraseMessageLogOfAccount(
  userId: string,
  tx: Writer,
): Promise<number> {
  const result = await tx
    .update(messageLog)
    .set({ providerMessageId: null })
    .where(
      sql`${messageLog.providerMessageId} IS NOT NULL AND ${messageLog.personId} IN (
        WITH RECURSIVE person (id) AS (
          SELECT ${userId}::uuid
          UNION
          SELECT m.merged_id FROM person p
            JOIN merge_log m
              ON m.entity = 'person' AND m.survivor_id = p.id AND m.undone_at IS NULL
        )
        SELECT id FROM person
      )`,
    );
  return result.rowCount ?? 0;
}
