import type pg from "pg";

import {
  bubbleExport,
  parseBubbleDate,
  parseDirectualDate,
} from "../cleansing/source-dates.js";
import { comparisonKey, whitespace } from "../cleansing/value-rules.js";
import { isCarriedEvent } from "../events/event-records.js";
import { ImportRefusal } from "../import-run.js";
import { bubbleUserFinder } from "../people/source-records.js";
import {
  missingRawColumns,
  rawTableName,
  readRawTable,
  type RawCells,
  type RawTable,
} from "../raw-layer.js";
import { assertDistinctIds, type SourceRecordKey } from "../source-traces.js";
import { cell, flagColumn, idInstant } from "../source-values.js";

/** #4491 — the raw layer's part of the old registrations. */
export const RAW_REGISTRATION_TABLES = {
  registrations: {
    schema: "bubble",
    table: "user_events",
    columns: [
      "unique id",
      "user",
      "emailUser",
      "event",
      "статус",
      "offlinePresence",
      "time",
      "Creation Date",
      "Modified Date",
    ],
  },
  directualRegistrations: {
    schema: "directual",
    table: "userevent",
    columns: [
      "id",
      "user",
      "event",
      "status",
      "offlinePresence",
      "time",
      "@dateCreated",
      "@dateChanged",
    ],
  },
  bubbleUsers: {
    schema: "bubble",
    table: "users",
    columns: ["unique id", "email"],
  },
  /** Only to see that the events import has run. */
  events: {
    schema: "bubble",
    table: "events",
    columns: ["unique id", "title", "start_date", "Creation Date"],
  },
} as const satisfies Record<string, RawTable>;

/** The presence log: read as sums per person and event, it holds millions of rows. */
export const RAW_BEATS = {
  schema: "supabase",
  table: "views_logs",
  columns: ["created_at", "user_id", "event_id"],
} as const satisfies RawTable<"supabase">;

/** The beats of one person at one event. */
export interface RawBeats {
  /** Id of a user of Bubble. */
  readonly userId: string;
  readonly eventId: string;
  readonly beats: number;
  /** Clock minutes with a beat: the browser sent one every 60 seconds. */
  readonly minutes: number;
  readonly firstAt: Date;
  readonly lastAt: Date;
}

export type RawRegistrations = Readonly<
  Record<keyof typeof RAW_REGISTRATION_TABLES, readonly RawCells[]>
> & { readonly beats: readonly RawBeats[] };

export async function readRawRegistrations(
  client: pg.ClientBase,
  prefix: string,
): Promise<RawRegistrations> {
  const t = RAW_REGISTRATION_TABLES;
  const missing = await missingRawColumns(client, prefix, [
    ...Object.values(t),
    RAW_BEATS,
  ]);
  if (missing.length > 0)
    throw new ImportRefusal(`missing raw column(s): ${missing.join(", ")}`);
  const { rows: beats } = await client.query<RawBeats>(
    `SELECT coalesce(btrim(user_id), '') AS "userId", coalesce(btrim(event_id), '') AS "eventId",
            count(*)::int AS beats,
            count(DISTINCT date_trunc('minute', created_at))::int AS minutes,
            min(created_at) AS "firstAt", max(created_at) AS "lastAt"
       FROM ${rawTableName(prefix, RAW_BEATS)}
      GROUP BY 1, 2`,
  );
  return {
    registrations: await readRawTable(client, prefix, t.registrations),
    directualRegistrations: await readRawTable(
      client,
      prefix,
      t.directualRegistrations,
    ),
    bubbleUsers: await readRawTable(client, prefix, t.bubbleUsers),
    events: await readRawTable(client, prefix, t.events),
    beats,
  };
}

/** What the old platform says came of a registration; each one includes the one before it. */
export const VERDICTS = ["registered", "attended", "completed"] as const;
export type Verdict = (typeof VERDICTS)[number];

/** Who registered. */
export type PersonRef =
  | {
      readonly system: "bubble";
      /** The user of Bubble that the cell names, when the export has one. */
      readonly oldUser: string | undefined;
      /** The address in the cell, or that of the user whose id it holds; "" for an unknown id. */
      readonly address: string;
    }
  /** Id of a `WebUser`. */
  | { readonly system: "directual"; readonly oldUser: string }
  /** The row names nobody. */
  | null;

/** One row of `user_events`, or one that only `userevent` has. */
export interface OldRegistration extends SourceRecordKey {
  readonly system: "bubble" | "directual";
  readonly entity: "user_events" | "userevent";
  /** Null: no readable date. */
  readonly registeredAt: Date | null;
  /** The instant in the id is earlier than the date of the copy, so it is the date. */
  readonly dateFromId: boolean;
  /** `dateFromId`, and the copy does not explain the distance: the clock of the device may have been wrong. */
  readonly dateFarApart: boolean;
  readonly person: PersonRef;
  /** Bubble names nobody, and the copy of the row in Directual names somebody. */
  readonly personOnlyInMirror: boolean;
  /** Id of an old event; "" when the row names none. */
  readonly eventId: string;
  /** Bubble's cell is empty, and the row of Directual names the event. */
  readonly eventFromMirror: boolean;
  readonly verdict: Verdict;
  /** The status says no more than «registered»; the mark of presence in the hall says more. */
  readonly attendedInHall: boolean;
  /** Null: empty, or `minutesUnread`. */
  readonly minutes: number | null;
  /** The cell holds something else than a whole number of minutes. */
  readonly minutesUnread: boolean;
}

export interface OldRegistrations {
  readonly rows: { readonly bubble: number; readonly directual: number };
  /** Rows of Directual that Bubble has too: Bubble's row is carried. */
  readonly mirrored: number;
  readonly registrations: readonly OldRegistration[];
  /** Rows whose id gives another offset than the zone of the export. */
  readonly rowsWithOtherOffset: number;
  /** Bubble events that the events import carries always. */
  readonly expectedEvents: readonly string[];
  readonly beats: readonly BeatSum[];
}

export interface BeatSum extends Omit<RawBeats, "userId"> {
  readonly person: PersonRef;
}

const STATUSES: ReadonlyMap<string, Verdict> = new Map([
  ["зарегистрирован", "registered"],
  ["присутствовал", "attended"],
  ["прошел", "completed"],
]);

function statuses(table: string, rows: readonly RawCells[], column: string) {
  const read = (r: RawCells) =>
    STATUSES.get(comparisonKey(whitespace(cell(r, column)).result).value);
  const unknown = rows.filter((r) => read(r) === undefined).length;
  if (unknown > 0)
    throw new ImportRefusal(
      `${unknown} row(s) of ${table} have an unknown status`,
    );
  return (r: RawCells) => read(r)!;
}

/** The most an `integer` column holds. */
const MAX_MINUTES = 2 ** 31 - 1;
function minutesOf(text: string) {
  const minutes = /^\d+$/.test(text) ? Number(text) : null;
  const usable = minutes !== null && minutes <= MAX_MINUTES;
  return {
    minutes: usable ? minutes : null,
    minutesUnread: text !== "" && !usable,
  };
}

const DAY = 24 * 60 * 60_000;
/** The month Directual copied all that Bubble had; since then it copies a row as it is made. */
const copiedAtOnce = (at: Date) => at.toISOString().startsWith("2024-05");

/** The raw rows → cleansed records. Pure. */
export function buildRegistrations(raw: RawRegistrations): OldRegistrations {
  const inBubble = new Set(raw.registrations.map((r) => cell(r, "unique id")));
  const mirror = new Map(
    raw.directualRegistrations.map((r) => [cell(r, "id"), r]),
  );
  const onlyDirectual = raw.directualRegistrations.filter(
    (r) => !inBubble.has(cell(r, "id")),
  );
  // A doctor's browser made these ids, and its clock may be wrong.
  const zone = bubbleExport(
    "raw_bubble.user_events",
    raw.registrations,
    ImportRefusal,
    { idsFromDevice: true },
  );
  const findUser = bubbleUserFinder(raw.bubbleUsers);
  const addressOf = new Map(
    raw.bubbleUsers.map((r) => [cell(r, "unique id"), cell(r, "email")]),
  );
  const bubblePerson = (key: string): PersonRef =>
    key === ""
      ? null
      : {
          system: "bubble",
          oldUser: findUser(key),
          address: key.includes("@") ? key : (addressOf.get(key) ?? ""),
        };
  const verdicts = (
    table: string,
    rows: readonly RawCells[],
    status: string,
  ) => {
    const statusOf = statuses(table, rows, status);
    const inHall = flagColumn(table, rows, "offlinePresence");
    return (r: RawCells) => {
      const verdict = statusOf(r);
      const attendedInHall = verdict === "registered" && inHall(r);
      return {
        verdict: attendedInHall ? ("attended" as const) : verdict,
        attendedInHall,
      };
    };
  };
  const bubble = verdicts(
    "raw_bubble.user_events",
    raw.registrations,
    "статус",
  );
  const directual = verdicts(
    "raw_directual.userevent",
    onlyDirectual,
    "status",
  );
  const firstInBubble = new Date(
    raw.registrations.reduce(
      (first, r) =>
        Math.min(
          first,
          parseBubbleDate(cell(r, "Creation Date"), zone)?.getTime() ?? first,
        ),
      // The latest instant a date can hold.
      8.64e15,
    ),
  );
  const registrations = [
    ...raw.registrations.map((r): OldRegistration => {
      const id = cell(r, "unique id");
      const copy = mirror.get(id) ?? {};
      const key = cell(r, "user") || cell(r, "emailUser");
      const ownEvent = cell(r, "event");
      const eventId = ownEvent || cell(copy, "event");
      return {
        system: "bubble",
        entity: "user_events",
        id,
        modifiedAt: parseBubbleDate(cell(r, "Modified Date"), zone),
        registeredAt: parseBubbleDate(cell(r, "Creation Date"), zone),
        dateFromId: false,
        dateFarApart: false,
        person: bubblePerson(key),
        personOnlyInMirror: key === "" && cell(copy, "user") !== "",
        eventId,
        eventFromMirror: ownEvent === "" && eventId !== "",
        ...bubble(r),
        ...minutesOf(cell(r, "time")),
      };
    }),
    ...onlyDirectual.map((r): OldRegistration => {
      const id = cell(r, "id");
      const user = cell(r, "user");
      // `@dateCreated` may be the time of the copy from Bubble.
      const copied = parseDirectualDate(cell(r, "@dateCreated"));
      const made = idInstant(id);
      const dateFromId = made !== null && (copied === null || made < copied);
      return {
        system: "directual",
        entity: "userevent",
        id,
        modifiedAt: parseDirectualDate(cell(r, "@dateChanged")),
        registeredAt: dateFromId ? made : copied,
        dateFromId,
        dateFarApart:
          dateFromId &&
          (made < firstInBubble ||
            (copied !== null &&
              !copiedAtOnce(copied) &&
              copied.getTime() - made.getTime() > DAY)),
        person: user === "" ? null : { system: "directual", oldUser: user },
        personOnlyInMirror: false,
        eventId: cell(r, "event"),
        eventFromMirror: false,
        ...directual(r),
        ...minutesOf(cell(r, "time")),
      };
    }),
  ];
  assertDistinctIds(registrations);
  const eventZone = bubbleExport(
    "raw_bubble.events",
    raw.events,
    ImportRefusal,
  );
  return {
    rows: {
      bubble: raw.registrations.length,
      directual: raw.directualRegistrations.length,
    },
    mirrored: raw.directualRegistrations.length - onlyDirectual.length,
    registrations,
    rowsWithOtherOffset: zone.otherOffsetRows,
    expectedEvents: raw.events
      .filter((r) => isCarriedEvent(r, eventZone))
      .map((r) => cell(r, "unique id")),
    beats: raw.beats.map(({ userId, ...sum }) => ({
      ...sum,
      person: bubblePerson(userId),
    })),
  };
}
