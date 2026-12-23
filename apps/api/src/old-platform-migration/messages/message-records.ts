import type { MessageDeliveryStatus } from "@ds/db";
import type pg from "pg";

import {
  parseDirectualDate,
  parsePayloadDate,
} from "../cleansing/source-dates.js";
import { email } from "../cleansing/value-rules.js";
import { ImportRefusal } from "../import-run.js";
import {
  missingRawColumns,
  readRawTable,
  type RawCells,
  type RawTable,
} from "../raw-layer.js";
import { assertDistinctIds, type SourceRecordKey } from "../source-traces.js";

/** #4613 — the raw layer's part of the old mail history; no letter body is read. */
export const RAW_MESSAGE_TABLES = {
  sendmail: {
    schema: "directual",
    table: "sendmail",
    columns: ["id", "to", "theme", "@dateCreated", "@dateChanged"],
  },
  maillog: {
    schema: "directual",
    table: "maillog",
    columns: ["id", "emailTo", "title", "dateCreated", "@dateChanged"],
  },
  sendler: {
    schema: "directual",
    table: "sendler",
    columns: ["id", "template_id"],
  },
  sendlerLog: {
    schema: "directual",
    table: "sendler_log",
    columns: [
      "id",
      "user",
      "newsletter",
      "resend_id",
      "email_sent",
      "email_delivered",
      "email_bounced",
      "@dateCreated",
      "@dateChanged",
    ],
  },
} as const satisfies Record<string, RawTable>;

export type RawMessages = Readonly<
  Record<keyof typeof RAW_MESSAGE_TABLES, readonly RawCells[]>
>;

export async function readRawMessages(
  client: pg.ClientBase,
  prefix: string,
): Promise<RawMessages> {
  const t = RAW_MESSAGE_TABLES;
  const missing = await missingRawColumns(client, prefix, Object.values(t));
  if (missing.length > 0)
    throw new ImportRefusal(`missing raw column(s): ${missing.join(", ")}`);
  return {
    sendmail: await readRawTable(client, prefix, t.sendmail),
    maillog: await readRawTable(client, prefix, t.maillog),
    sendler: await readRawTable(client, prefix, t.sendler),
    sendlerLog: await readRawTable(client, prefix, t.sendlerLog),
  };
}

export const LETTER_TABLES = ["sendmail", "maillog", "sendler_log"] as const;
export type LetterTable = (typeof LETTER_TABLES)[number];

/** One old letter, or one recipient of an old mailing. */
export interface Letter extends SourceRecordKey {
  readonly entity: LetterTable;
  readonly recipient:
    | { readonly address: string }
    /** Directual's WebUser id. */
    | { readonly oldUser: string };
  readonly template: string;
  /** Null: the source date cannot be read. */
  readonly sentAt: Date | null;
  readonly status: MessageDeliveryStatus;
  readonly statusAt: Date | null;
  readonly providerMessageId: string | null;
}

/** A subject fewer addresses received can hold personal data. */
export const SUBJECT_MIN_ADDRESSES = 20;
export const OTHER_TEMPLATE = "legacy:other";

const cell = (r: RawCells, column: string) => (r[column] ?? "").trim();

/** The template of a subject, over the letters of both tables. */
function subjectTemplates(
  letters: readonly { readonly subject: string; readonly to: string }[],
): (subject: string) => string {
  const addresses = new Map<string, Set<string>>();
  for (const { subject, to } of letters) {
    const address = email(to).result;
    if (address === "") continue;
    addresses.set(subject, (addresses.get(subject) ?? new Set()).add(address));
  }
  return (subject) =>
    subject !== "" &&
    !subject.includes("@") &&
    (addresses.get(subject)?.size ?? 0) >= SUBJECT_MIN_ADDRESSES
      ? `legacy:${subject}`
      : OTHER_TEMPLATE;
}

const FLAGS: ReadonlyMap<string, boolean> = new Map([
  ["true", true],
  ["false", false],
  ["", false],
]);

/** A bounce wins over a delivery, a delivery over a send; no flag is `queued`. */
function mailingStatus(r: RawCells): MessageDeliveryStatus {
  if (FLAGS.get(cell(r, "email_bounced"))) return "bounced";
  if (FLAGS.get(cell(r, "email_delivered"))) return "delivered";
  return FLAGS.get(cell(r, "email_sent")) ? "sent" : "queued";
}

/** The raw rows → the letters. Pure. */
export function buildLetters(raw: RawMessages): Letter[] {
  const direct = [
    ...raw.sendmail.map((r) => ({
      entity: "sendmail" as const,
      row: r,
      to: cell(r, "to"),
      subject: cell(r, "theme"),
      sentAt: parseDirectualDate(cell(r, "@dateCreated")),
    })),
    ...raw.maillog.map((r) => ({
      entity: "maillog" as const,
      row: r,
      to: cell(r, "emailTo"),
      subject: cell(r, "title"),
      sentAt: parsePayloadDate(cell(r, "dateCreated")),
    })),
  ];
  const templateOf = subjectTemplates(direct);

  const unread = raw.sendlerLog.filter((r) =>
    ["email_bounced", "email_delivered", "email_sent"].some(
      (flag) => !FLAGS.has(cell(r, flag)),
    ),
  ).length;
  if (unread > 0)
    throw new ImportRefusal(
      `${unread} row(s) of raw_directual.sendler_log hold a flag that is neither true, false nor empty`,
    );
  const campaigns = new Map(
    raw.sendler.map((r) => [cell(r, "id"), cell(r, "template_id")]),
  );

  const letters = [
    ...direct.map(({ entity, row, to, subject, sentAt }): Letter => ({
      system: "directual",
      entity,
      id: cell(row, "id"),
      modifiedAt: parseDirectualDate(cell(row, "@dateChanged")),
      recipient: { address: to },
      template: templateOf(subject),
      sentAt,
      status: "sent",
      statusAt: sentAt,
      providerMessageId: null,
    })),
    ...raw.sendlerLog.map((r): Letter => {
      const template = campaigns.get(cell(r, "newsletter")) ?? "";
      const changedAt = parseDirectualDate(cell(r, "@dateChanged"));
      return {
        system: "directual",
        entity: "sendler_log",
        id: cell(r, "id"),
        modifiedAt: changedAt,
        recipient: { oldUser: cell(r, "user") },
        template: template === "" ? OTHER_TEMPLATE : `legacy:${template}`,
        sentAt: parseDirectualDate(cell(r, "@dateCreated")),
        status: mailingStatus(r),
        statusAt: changedAt,
        providerMessageId: cell(r, "resend_id") || null,
      };
    }),
  ];
  assertDistinctIds(letters);
  return letters;
}
