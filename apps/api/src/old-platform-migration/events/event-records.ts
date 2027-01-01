import {
  EMBED_REF_SHAPES,
  UpdateEventRequestSchema,
  type StreamProvider,
} from "@ds/schemas";
import type pg from "pg";

import {
  domainKey,
  listDictionary,
  splitList,
} from "../cleansing/reference-level.js";
import {
  bubbleExport,
  parseBubbleDate,
  parseDirectualDate,
  parseIsoDate,
  type BubbleExport,
} from "../cleansing/source-dates.js";
import { comparisonKey, whitespace } from "../cleansing/value-rules.js";
import { ImportRefusal } from "../import-run.js";
import {
  buildProjects,
  readRawProjects,
  type OldProjects,
  type RawProjects,
} from "../projects/project-records.js";
import {
  missingRawColumns,
  rawTableName,
  readRawTable,
  type RawCells,
  type RawTable,
} from "../raw-layer.js";
import { assertDistinctIds, type SourceRecordKey } from "../source-traces.js";
import {
  archiveFlags,
  cell,
  idInstant,
  idList,
  titleKey,
  within,
  type Dated,
  type OldValue,
} from "../source-values.js";

/** The columns both systems name alike. */
const EVENT_COLUMNS = [
  "title",
  "archive",
  "desc",
  "address",
  "city",
  "format",
  "offline_format_types",
  "start_date",
  "end_date",
  "duration",
  "project",
  "partners",
  "associations",
  "main_specialties",
  "other_specialties",
  "report_videos",
] as const;

/** #4612 — the raw layer's part of the old events, beside `RAW_PROJECT_TABLES`. */
export const RAW_EVENT_TABLES = {
  events: {
    schema: "bubble",
    table: "events",
    columns: [
      "unique id",
      ...EVENT_COLUMNS,
      "Slug",
      "Creation Date",
      "Modified Date",
    ],
  },
  directualEvents: {
    schema: "directual",
    table: "event",
    columns: ["id", ...EVENT_COLUMNS, "draft", "@dateChanged"],
  },
  /** The link of an event to its projects is the list on the project. */
  projectEvents: {
    schema: "bubble",
    table: "projects",
    columns: ["unique id", "events"],
  },
  partnerLinkEvents: {
    schema: "bubble",
    table: "partners_projects",
    columns: ["unique id", "event"],
  },
  specialities: {
    schema: "directual",
    table: "speciality",
    columns: ["id", "title"],
  },
  associations: {
    schema: "directual",
    table: "association",
    columns: ["id", "title"],
  },
  cities: { schema: "directual", table: "city", columns: ["id", "fullName"] },
} as const satisfies Record<string, RawTable>;

/** Read as a set of ids, not as rows: it is the largest table of the export. */
export const RAW_REGISTRATIONS = {
  schema: "directual",
  table: "userevent",
  columns: ["event"],
} as const satisfies RawTable;

export type RawEvents = Readonly<
  Record<keyof typeof RAW_EVENT_TABLES, readonly RawCells[]>
> & {
  readonly projects: RawProjects;
  /** Ids of the events of Directual that somebody registered for. */
  readonly registeredEvents: readonly string[];
};

export async function readRawEvents(
  client: pg.ClientBase,
  prefix: string,
): Promise<RawEvents> {
  const t = RAW_EVENT_TABLES;
  const missing = await missingRawColumns(client, prefix, [
    ...Object.values(t),
    RAW_REGISTRATIONS,
  ]);
  if (missing.length > 0)
    throw new ImportRefusal(`missing raw column(s): ${missing.join(", ")}`);
  const read = (table: RawTable) => readRawTable(client, prefix, table);
  const registered = await client.query<{ event: string }>(
    `SELECT DISTINCT btrim(event) AS event
       FROM ${rawTableName(prefix, RAW_REGISTRATIONS)} WHERE event <> ''`,
  );
  return {
    projects: await readRawProjects(client, prefix),
    events: await read(t.events),
    directualEvents: await read(t.directualEvents),
    projectEvents: await read(t.projectEvents),
    partnerLinkEvents: await read(t.partnerLinkEvents),
    specialities: await read(t.specialities),
    associations: await read(t.associations),
    cities: await read(t.cities),
    registeredEvents: registered.rows.map((r) => r.event),
  };
}

export const RECORDING_REFUSED = [
  /** The link of a Rutube video that opens with a key only. */
  "private-link",
  /** Neither a YouTube id nor a Rutube link. */
  "not-a-link",
] as const;
export type OldRecording =
  | { readonly provider: StreamProvider; readonly embedRef: string }
  /** It is not stored; its video still says how long the event was. */
  | {
      readonly refused: "private-link";
      readonly provider: StreamProvider;
      readonly embedRef: string | undefined;
    }
  | { readonly refused: "not-a-link"; readonly embedRef?: undefined };

const CLUB = { slug: "vstrecha-kluba", title: "Встреча клуба" };
/** The options of the old platform; the empty one is a webinar. */
export const OLD_KINDS = {
  вебинар: { slug: "vebinar", title: "Вебинар" },
  "практическая школа": {
    slug: "prakticheskaya-shkola",
    title: "Практическая школа",
  },
  клуб: CLUB,
  // Directual has the club in the plural on some rows.
  клубы: CLUB,
  "образовательная школа": {
    slug: "obrazovatelnaya-shkola",
    title: "Образовательная школа",
  },
  конгресс: { slug: "kongress", title: "Конгресс" },
  слет: { slug: "slet", title: "Слёт" },
} as const satisfies Record<string, OldKind>;
export interface OldKind {
  /** The permanent address of the kind in DS. */
  readonly slug: string;
  readonly title: string;
}

export interface OldEvent extends SourceRecordKey, Dated {
  readonly entity: "events" | "event";
  readonly title: OldValue;
  readonly titleKey: string;
  /** What the page address is made from. */
  readonly slugText: string;
  /** Whole minutes, as exported. Null: no readable date. */
  readonly startsAt: Date | null;
  readonly endsAt: Date | null;
  /** Minutes. Null: empty or 0. */
  readonly duration: number | null;
  readonly description: OldValue;
  /** The city and the address. */
  readonly venue: OldValue;
  readonly namesCity: boolean;
  /** The city is an id that the list of cities does not hold; it is left out. */
  readonly cityUnknown: boolean;
  /** A length or an end the source fills and nobody can read or use. */
  readonly lengthUnread: boolean;
  /** Null: empty. */
  readonly format: "online" | "offline" | null;
  readonly kind: OldKind;
  readonly archived: boolean;
  readonly draft: boolean;
  /** The project the event itself names: Bubble by its title, Directual by its id. */
  readonly namedProject: string;
  /** Ids of the partner links, in the order of the source. */
  readonly partnerLinks: readonly string[];
  readonly associations: readonly string[];
  /** The main ones first. */
  readonly specialties: readonly string[];
  /** Null: the event has none. */
  readonly recording: OldRecording | null;
  /** Bubble's cell is empty, and the row of Directual has the link. */
  readonly recordingFromDirectual: boolean;
}

export interface OldEvents {
  /** Partners, projects and all partner links, as the projects import reads them. */
  readonly projects: OldProjects;
  readonly rows: { readonly bubble: number; readonly directual: number };
  /** Bubble's events and the rows only Directual has. */
  readonly events: readonly OldEvent[];
  /** Directual rows of events Bubble has: Bubble's row is carried. */
  readonly mirrored: number;
  /** One entry per event a project lists; both ids as the source has them. */
  readonly projectEntries: readonly {
    readonly projectId: string;
    readonly eventId: string;
  }[];
  /** What the partner link row itself names as its event: an id or a title. */
  readonly linkEvent: ReadonlyMap<string, string>;
  readonly registered: ReadonlySet<string>;
}

const FORMATS: ReadonlyMap<string, OldEvent["format"]> = new Map([
  ["", null],
  ["онлайн", "online"],
  ["online", "online"],
  ["офлайн", "offline"],
  ["оффлайн", "offline"],
  ["offline", "offline"],
]);

const MINUTE = 60_000;
/** An editor saves the wall clock in minutes, so a second would not survive a save. */
const wholeMinute = (d: Date | null) =>
  d && new Date(Math.floor(d.getTime() / MINUTE) * MINUTE);

/** The longest length the import takes; an in-person event may be longer (007 EARS-27). */
export const DAY_MINUTES = 24 * 60;
function minutes(text: string): number | null {
  const n = Math.round(Number(text));
  return n > 0 && n <= DAY_MINUTES ? n : null;
}

function lengthUnread(r: RawCells, date: (text: string) => Date | null) {
  const duration = cell(r, "duration");
  const endsAt = cell(r, "end_date");
  const start = date(cell(r, "start_date"));
  const end = date(endsAt);
  return (
    (duration !== "" && Number(duration) !== 0 && minutes(duration) === null) ||
    (endsAt !== "" && end === null) ||
    (start !== null && end !== null && end < start)
  );
}

const RUTUBE = /^(?:https?:)?\/\/(?:www\.)?rutube\.ru\//i;
export function oldRecording(text: string): OldRecording | null {
  if (text === "") return null;
  if (EMBED_REF_SHAPES.youtube.test(text))
    return { provider: "youtube", embedRef: text };
  if (RUTUBE.test(text)) {
    const id =
      /\/(play\/embed|video|video\/private)\/([0-9a-f]{32})(?:[/?#]|$)/i.exec(
        text,
      );
    const embedRef = id?.[2]!.toLowerCase();
    if (/\/video\/private\//i.test(text))
      return { refused: "private-link", provider: "rutube", embedRef };
    if (embedRef !== undefined) return { provider: "rutube", embedRef };
  }
  return { refused: "not-a-link" };
}

/** «город, адрес»; the address alone when it names the city already. */
export function oldVenue(city: string, address: string): string {
  if (city === "" || address === "") return city || address;
  const key = (text: string) =>
    ` ${comparisonKey(text)
      .value.replace(/[^\p{L}\d]+/gu, " ")
      .trim()} `;
  const name = domainKey("settlement", city).key;
  return name !== "" && key(address).includes(key(name))
    ? address
    : `${city}, ${address}`;
}

/**
 * Refuses a table with a value outside a closed list: the values are counted,
 * not shown. A row without a title is no event and is not asked.
 */
function closedList<T>(
  column: string,
  values: ReadonlyMap<string, T>,
  key: (text: string) => string,
) {
  return (table: string, rows: readonly RawCells[]) => {
    const unknown = rows.filter(
      (r) => cell(r, "title") !== "" && !values.has(key(cell(r, column))),
    );
    if (unknown.length > 0)
      throw new ImportRefusal(
        `${unknown.length} row(s) of ${table} have an unknown ${column}`,
      );
    return (r: RawCells): T =>
      values.get(key(cell(r, column))) ?? values.get("")!;
  };
}
const formats = closedList("format", FORMATS, (text) => text.toLowerCase());
const kinds = closedList<OldKind>(
  "offline_format_types",
  new Map<string, OldKind>([
    ["", OLD_KINDS.вебинар],
    ...Object.entries(OLD_KINDS),
  ]),
  (text) => comparisonKey(whitespace(text).result).value,
);

/** The events import carries every such row of Bubble. */
export const isCarriedEvent = (r: RawCells, zone: BubbleExport) =>
  UpdateEventRequestSchema.shape.title.safeParse(
    whitespace(cell(r, "title")).result,
  ).success && parseBubbleDate(cell(r, "start_date"), zone) !== null;

/** The raw rows → cleansed records. Pure. */
export function buildEvents(
  raw: RawEvents,
  bookTitles: Iterable<string>,
): OldEvents {
  const inBubble = new Set(raw.events.map((r) => cell(r, "unique id")));
  const onlyDirectual = raw.directualEvents.filter(
    (r) => !inBubble.has(cell(r, "id")),
  );
  const mirror = new Map(raw.directualEvents.map((r) => [cell(r, "id"), r]));
  const titles = (rows: readonly RawCells[]) =>
    new Map(rows.map((r) => [cell(r, "id"), cell(r, "title")]));
  const specialtyOf = titles(raw.specialities);
  const associationOf = titles(raw.associations);
  const cityOf = new Map(
    raw.cities.map((r) => [cell(r, "id"), cell(r, "fullName")]),
  );
  // Titles hold commas, so a list is split by the titles that are known.
  const specialtyTitles = listDictionary([
    ...specialtyOf.values(),
    ...bookTitles,
  ]);
  const associationTitles = listDictionary(associationOf.values());

  const text = (r: RawCells, city: string) => {
    const place = whitespace(city).result;
    const title = whitespace(cell(r, "title")).result;
    return {
      title: within(UpdateEventRequestSchema.shape.title, title),
      titleKey: titleKey(title),
      duration: minutes(cell(r, "duration")),
      description: within(
        UpdateEventRequestSchema.shape.description,
        cell(r, "desc"),
      ),
      venue: within(
        UpdateEventRequestSchema.shape.venue,
        oldVenue(place, whitespace(cell(r, "address")).result),
      ),
      namesCity: place !== "",
      cityUnknown: false,
      partnerLinks: idList(cell(r, "partners")),
    };
  };
  const readers = (table: string, rows: readonly RawCells[]) => ({
    archived: archiveFlags(table, rows),
    format: formats(table, rows),
    kind: kinds(table, rows),
  });

  const zone = bubbleExport("raw_bubble.events", raw.events, ImportRefusal);
  const bubble = readers("raw_bubble.events", raw.events);
  const directual = readers("raw_directual.event", onlyDirectual);
  const events = [
    ...raw.events.map((r): OldEvent => {
      const id = cell(r, "unique id");
      const modifiedAt = parseBubbleDate(cell(r, "Modified Date"), zone);
      const own = oldRecording(cell(r, "report_videos"));
      const other =
        own === null
          ? oldRecording(cell(mirror.get(id) ?? {}, "report_videos"))
          : null;
      return {
        system: "bubble",
        entity: "events",
        id,
        createdAt: parseBubbleDate(cell(r, "Creation Date"), zone),
        updatedAt: modifiedAt,
        modifiedAt,
        ...text(r, cell(r, "city")),
        slugText: cell(r, "Slug") || id,
        startsAt: parseBubbleDate(cell(r, "start_date"), zone),
        endsAt: parseBubbleDate(cell(r, "end_date"), zone),
        lengthUnread: lengthUnread(r, (text) => parseBubbleDate(text, zone)),
        format: bubble.format(r),
        kind: bubble.kind(r),
        archived: bubble.archived(r),
        draft: false,
        namedProject: cell(r, "project"),
        associations: splitList(cell(r, "associations"), associationTitles)
          .items,
        specialties: ["main_specialties", "other_specialties"].flatMap(
          (c) => splitList(cell(r, c), specialtyTitles).items,
        ),
        recording: own ?? other,
        recordingFromDirectual: other !== null,
      };
    }),
    ...onlyDirectual.map((r): OldEvent => {
      const id = cell(r, "id");
      // `@dateCreated` is the time of the sync, so the id gives the date.
      const createdAt = idInstant(id);
      const city = cell(r, "city");
      const cityUnknown = !cityOf.has(city) && idInstant(city) !== null;
      const named = (column: string, of: ReadonlyMap<string, string>) =>
        idList(cell(r, column)).map((x) => of.get(x) ?? x);
      return {
        system: "directual",
        entity: "event",
        id,
        createdAt,
        updatedAt: createdAt,
        modifiedAt: parseDirectualDate(cell(r, "@dateChanged")),
        ...text(r, cityUnknown ? "" : (cityOf.get(city) ?? city)),
        cityUnknown,
        slugText: id,
        startsAt: wholeMinute(parseIsoDate(cell(r, "start_date"))),
        endsAt: wholeMinute(parseIsoDate(cell(r, "end_date"))),
        lengthUnread: lengthUnread(r, parseIsoDate),
        format: directual.format(r),
        kind: directual.kind(r),
        archived: directual.archived(r),
        draft: cell(r, "draft").toLowerCase() === "true",
        namedProject: cell(r, "project"),
        associations: named("associations", associationOf),
        specialties: [
          ...named("main_specialties", specialtyOf),
          ...named("other_specialties", specialtyOf),
        ],
        recording: oldRecording(cell(r, "report_videos")),
        recordingFromDirectual: false,
      };
    }),
  ];
  assertDistinctIds(events);
  return {
    projects: buildProjects(raw.projects),
    rows: { bubble: raw.events.length, directual: raw.directualEvents.length },
    events,
    mirrored: raw.directualEvents.length - onlyDirectual.length,
    projectEntries: raw.projectEvents.flatMap((r) =>
      idList(cell(r, "events")).map((eventId) => ({
        projectId: cell(r, "unique id"),
        eventId,
      })),
    ),
    linkEvent: new Map(
      raw.partnerLinkEvents.map((r) => [
        cell(r, "unique id"),
        cell(r, "event"),
      ]),
    ),
    registered: new Set(raw.registeredEvents),
  };
}
