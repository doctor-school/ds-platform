import type pg from "pg";

import {
  bubbleExport,
  parseBubbleDate,
  parseDirectualDate,
} from "../cleansing/source-dates.js";
import { ImportRefusal } from "../import-run.js";
import { bubbleUserFinder } from "../people/source-records.js";
import {
  missingRawColumns,
  readRawTable,
  type RawCells,
  type RawTable,
} from "../raw-layer.js";
import { assertDistinctIds, type SourceRecordKey } from "../source-traces.js";

/** #4613 — the raw layer's part of the old support requests. */
export const RAW_REQUEST_TABLES = {
  feedback: {
    schema: "directual",
    table: "feedback_form_ds",
    columns: [
      "id",
      "email",
      "email_user_base",
      "theme",
      "text",
      "fio",
      "phone",
      "@dateCreated",
      "@dateChanged",
    ],
  },
  questions: {
    schema: "bubble",
    table: "support_questions",
    columns: [
      "unique id",
      "id",
      "email",
      "phone",
      "username",
      "message",
      "status",
      "Creator",
      "Creation Date",
      "Modified Date",
    ],
  },
  bubbleUsers: {
    schema: "bubble",
    table: "users",
    columns: ["unique id", "email"],
  },
} as const satisfies Record<string, RawTable>;

export type RawRequests = Readonly<
  Record<keyof typeof RAW_REQUEST_TABLES, readonly RawCells[]>
>;

export async function readRawRequests(
  client: pg.ClientBase,
  prefix: string,
): Promise<RawRequests> {
  const t = RAW_REQUEST_TABLES;
  const missing = await missingRawColumns(client, prefix, Object.values(t));
  if (missing.length > 0)
    throw new ImportRefusal(`missing raw column(s): ${missing.join(", ")}`);
  return {
    feedback: await readRawTable(client, prefix, t.feedback),
    questions: await readRawTable(client, prefix, t.questions),
    bubbleUsers: await readRawTable(client, prefix, t.bubbleUsers),
  };
}

export const REQUEST_TABLES = [
  "feedback_form_ds",
  "support_questions",
] as const;
export type RequestTable = (typeof REQUEST_TABLES)[number];

/** One old support request; an empty cell is an absent key. */
export interface OldRequest extends SourceRecordKey {
  readonly entity: RequestTable;
  /** Who sent it: an address, the Bubble user, or nobody the source names. */
  readonly sender:
    | { readonly address: string }
    /** Undefined: `Creator` holds an address no Bubble user has. */
    | { readonly oldUser: string | undefined };
  readonly payload: Readonly<Record<string, string>>;
  readonly contact: Readonly<Record<string, string>>;
  readonly submittedAt: Date | null;
  readonly closed: boolean;
  /** Of a closed one; null: the source date cannot be read. */
  readonly closedAt: Date | null;
}

const cell = (r: RawCells, column: string) => (r[column] ?? "").trim();
const filled = (cells: Record<string, string>) =>
  Object.fromEntries(Object.entries(cells).filter(([, v]) => v !== ""));

/** `{"value": "…"}`; a text that is no JSON object is the theme itself. */
function themeText(theme: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(theme);
  } catch {
    return theme;
  }
  if (typeof parsed !== "object" || parsed === null) return theme;
  const value = (parsed as { value?: unknown }).value;
  return typeof value === "string" ? value.trim() : "";
}

/** The two states of `support_questions`, by «closed». */
const QUESTION_CLOSED: ReadonlyMap<string, boolean> = new Map([
  ["В процессе", false],
  ["Одобрено", true],
]);

export interface OldRequests {
  readonly requests: readonly OldRequest[];
  /** Rows of `support_questions` sent from a device with a wrong clock. */
  readonly questionsWithOtherOffset: number;
}

/** The raw rows → the requests. Pure. */
export function buildRequests(raw: RawRequests): OldRequests {
  const unknown = raw.questions.filter(
    (r) => !QUESTION_CLOSED.has(cell(r, "status")),
  ).length;
  if (unknown > 0)
    throw new ImportRefusal(
      `${unknown} row(s) of raw_bubble.support_questions have an unknown status`,
    );
  const findUser = bubbleUserFinder(raw.bubbleUsers);
  const dates = bubbleExport(
    "raw_bubble.support_questions",
    raw.questions,
    ImportRefusal,
    { idsFromDevice: true },
  );
  const requests = [
    ...raw.feedback.map((r): OldRequest => {
      const submittedAt = parseDirectualDate(cell(r, "@dateCreated"));
      return {
        system: "directual",
        entity: "feedback_form_ds",
        id: cell(r, "id"),
        modifiedAt: parseDirectualDate(cell(r, "@dateChanged")),
        sender: { address: cell(r, "email_user_base") },
        payload: filled({
          subject: themeText(cell(r, "theme")),
          message: cell(r, "text"),
        }),
        contact: filled({
          name: cell(r, "fio"),
          email: cell(r, "email"),
          phone: cell(r, "phone"),
        }),
        submittedAt,
        // The form had no status: an old request is history, not open work.
        closed: true,
        closedAt: submittedAt,
      };
    }),
    ...raw.questions.map((r): OldRequest => {
      const creator = cell(r, "Creator");
      const modifiedAt = parseBubbleDate(cell(r, "Modified Date"), dates);
      const closed = QUESTION_CLOSED.get(cell(r, "status"))!;
      return {
        system: "bubble",
        entity: "support_questions",
        id: cell(r, "unique id"),
        modifiedAt,
        // Without an `@` it is empty or a label of the system: nobody.
        sender: creator.includes("@")
          ? { oldUser: findUser(creator) }
          : { address: "" },
        payload: filled({
          number: cell(r, "id"),
          message: cell(r, "message"),
        }),
        contact: filled({
          name: cell(r, "username"),
          email: cell(r, "email"),
          phone: cell(r, "phone"),
        }),
        submittedAt: parseBubbleDate(cell(r, "Creation Date"), dates),
        closed,
        closedAt: closed ? modifiedAt : null,
      };
    }),
  ];
  assertDistinctIds(requests);
  return { requests, questionsWithOtherOffset: dates.otherOffsetRows };
}
