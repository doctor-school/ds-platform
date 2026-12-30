import { UpdateEventRequestSchema } from "@ds/schemas";
import type pg from "pg";

import {
  bubbleExport,
  bubbleTimeOfDay,
  isoTimeOfDay,
  parseBubbleDate,
  parseDirectualDate,
  parseIsoDate,
  type BubbleExport,
} from "../cleansing/source-dates.js";
import { emailKey, whitespace } from "../cleansing/value-rules.js";
import { addressesIn } from "../files/old-files.js";
import { ImportRefusal } from "../import-run.js";
import { bubbleUserFinder } from "../people/source-records.js";
import {
  missingRawColumns,
  readRawTable,
  type RawCells,
  type RawTable,
} from "../raw-layer.js";
import { assertDistinctIds, type SourceRecordKey } from "../source-traces.js";
import {
  buildSpeakers,
  RAW_SPEAKER_TABLES,
  readRawSpeakers,
  type RawSpeakers,
} from "../speakers/speaker-records.js";
import {
  cell,
  idInstant,
  idList,
  titleKey,
  type Dated,
} from "../source-values.js";
import { oldRoles, type OldRoles } from "./person-roles.js";

const DATES = ["Creation Date", "Modified Date"] as const;
const bubble = (table: string, ...columns: string[]) =>
  ({
    schema: "bubble",
    table,
    columns: ["unique id", ...columns, ...DATES],
  }) as const satisfies RawTable;
const directual = (table: string, ...columns: string[]) =>
  ({
    schema: "directual",
    table,
    columns: ["id", ...columns, "@dateChanged"],
  }) as const satisfies RawTable;
/** The cells of an event both systems name alike. */
const CONTENTS = [
  "speakers",
  "time_blocks",
  "program_file",
  "report_photos",
  "place_image",
] as const;

/** #4612 — the raw layer's part of the people, programmes, files and pictures of old events. */
export const RAW_PROGRAMME_TABLES = {
  events: bubble(
    "events",
    "title",
    "start_date",
    "eventProgramFiless",
    ...CONTENTS,
  ),
  directualEvents: directual("event", ...CONTENTS),
  projects: bubble("projects", "title", "speakers"),
  directualProjects: directual("project", "speakers"),
  people: bubble(
    "event_people",
    "event",
    "project",
    "role",
    "speaker (suppler)",
  ),
  directualPeople: directual(
    "event_people",
    "event",
    "project",
    "role",
    "user",
    "@dateCreated",
  ),
  days: bubble("time_blocks", "date", "blocks"),
  directualDays: directual("time_blocks", "date", "blocks"),
  sections: bubble(
    "blocks",
    "date",
    "itemNumber",
    "moderators",
    "programs",
    "title",
  ),
  directualSections: directual("block", "programs"),
  talks: bubble(
    "programms",
    "start",
    "end",
    "theme",
    "partners",
    "speakers",
    "userSpeakers",
  ),
  directualTalks: directual(
    "program",
    "start",
    "end",
    "theme",
    "partners",
    "speakers",
  ),
  files: bubble("eventprogramfiles", "event", "file", "order"),
  partners: {
    schema: "bubble",
    table: "partners",
    columns: ["unique id", "title"],
  },
  webUserEmails: {
    schema: "directual",
    table: "webuser",
    columns: ["id", "bubble_id", "email"],
  },
} as const satisfies Record<string, RawTable>;

export type RawProgrammes = Readonly<
  Record<keyof typeof RAW_PROGRAMME_TABLES, readonly RawCells[]>
> & { readonly speakers: RawSpeakers };

export async function readRawProgrammes(
  client: pg.ClientBase,
  prefix: string,
): Promise<RawProgrammes> {
  const tables = Object.entries(RAW_PROGRAMME_TABLES) as [
    keyof typeof RAW_PROGRAMME_TABLES,
    RawTable,
  ][];
  const missing = await missingRawColumns(client, prefix, [
    ...tables.map(([, t]) => t),
    ...Object.values(RAW_SPEAKER_TABLES),
  ]);
  if (missing.length > 0)
    throw new ImportRefusal(`missing raw column(s): ${missing.join(", ")}`);
  const read: Partial<Record<keyof typeof RAW_PROGRAMME_TABLES, RawCells[]>> =
    {};
  for (const [name, t] of tables)
    read[name] = await readRawTable(client, prefix, t);
  return {
    ...(read as Omit<RawProgrammes, "speakers">),
    speakers: await readRawSpeakers(client, prefix),
  };
}

/** Whom a source cell names. */
export type PersonRef =
  | { readonly kind: "none" }
  | { readonly kind: "speaker"; readonly speakerId: string }
  /** An account of the old platform; every key is "" where the source has none. */
  | {
      readonly kind: "user";
      readonly bubbleUser: string;
      readonly webUser: string;
      readonly email: string;
    };

/** One row of `event_people`: a person of an event or a project. */
export interface OldPerson extends SourceRecordKey, Dated {
  readonly eventId: string;
  /** Of Bubble a title, of Directual an id. */
  readonly project: string;
  readonly roles: OldRoles;
  readonly person: PersonRef;
}
/** The cells of an old event this import reads. */
export interface OldEventContents extends SourceRecordKey {
  /** The events import carries every such row of Bubble. */
  readonly expected: boolean;
  readonly people: readonly string[];
  readonly days: readonly string[];
  readonly files: readonly string[];
  readonly programmeFile: readonly string[];
  readonly photos: readonly string[];
  readonly poster: readonly string[];
  /** Cells Bubble leaves empty and the mirror of Directual fills. */
  readonly onlyInMirror: readonly string[];
}
export interface OldProjectPeople {
  readonly system: "bubble" | "directual";
  readonly id: string;
  readonly titleKey: string;
  readonly people: readonly string[];
}
export interface OldDay extends SourceRecordKey {
  /** The calendar day, `YYYY-MM-DD`. Null: it cannot be read. */
  readonly date: string | null;
  readonly sections: readonly string[];
}
export interface OldSection extends SourceRecordKey {
  readonly title: string;
  /** Minutes from midnight. Null: the source has no time. */
  readonly startsAt: number | null;
  readonly itemNumber: number;
  readonly talks: readonly string[];
  /** The talks of the mirror, read where Bubble's list is empty. */
  readonly mirrorTalks: readonly string[];
  readonly moderators: readonly PersonRef[];
}
export interface OldTalk extends SourceRecordKey {
  readonly topic: string;
  readonly startsAt: number | null;
  readonly endsAt: number | null;
  /** The cell `end` holds something. */
  readonly hasEnd: boolean;
  /** The title (Bubble) or the id (Directual) of the partner. */
  readonly partner: string;
  /** A row of `event_people`, or an account. */
  readonly speakers: readonly (
    PersonRef | { readonly kind: "row"; readonly rowId: string }
  )[];
}
export interface OldProgrammeFile extends SourceRecordKey {
  readonly eventId: string;
  readonly order: number;
  /** Undefined: the cell holds no address. */
  readonly address: string | undefined;
}

export interface OldProgrammes {
  readonly rows: Readonly<Record<keyof typeof RAW_PROGRAMME_TABLES, number>>;
  /** Bubble's events and the ones only Directual has. */
  readonly events: readonly OldEventContents[];
  readonly projects: readonly OldProjectPeople[];
  /** Bubble's rows and the ones only Directual has, and so below. */
  readonly people: readonly OldPerson[];
  readonly days: readonly OldDay[];
  readonly sections: readonly OldSection[];
  /** Sections of Directual that Bubble does not have: they reach no event. */
  readonly sectionsOnlyInDirectual: number;
  readonly talks: readonly OldTalk[];
  readonly files: readonly OldProgrammeFile[];
  /** Old partner by the key of its title, and by its id. */
  readonly partnerIds: ReadonlyMap<string, string>;
  /** Old speaker → the Bubble user it names. */
  readonly speakerUser: ReadonlyMap<string, string | null>;
}

const MOSCOW = 3 * 60;
const DAY = 24 * 60;
/** Minutes from midnight UTC → from midnight in Moscow, whose offset has been one since 2014. */
const inMoscow = (minutes: number | null) =>
  minutes === null ? null : (minutes + MOSCOW) % DAY;
const moscowDay = (at: Date | null) =>
  at === null
    ? null
    : new Date(at.getTime() + MOSCOW * 60_000).toISOString().slice(0, 10);

/** E-mails of a list cell, « , » between them. */
const emails = (text: string) => text.split(/[\s,;]+/).filter((e) => e !== "");
const number = (text: string) => {
  const n = Number(text);
  return text === "" || !Number.isFinite(n) ? Infinity : n;
};

/** The raw rows → cleansed records. Pure. */
export function buildProgrammes(raw: RawProgrammes): OldProgrammes {
  const id = (r: RawCells) => cell(r, "unique id");
  const zoneOf = (table: string, rows: readonly RawCells[]) =>
    bubbleExport(`raw_bubble.${table}`, rows, ImportRefusal);
  const fromBubble = (entity: string, r: RawCells, zone: BubbleExport) => {
    const modifiedAt = parseBubbleDate(cell(r, "Modified Date"), zone);
    return {
      system: "bubble" as const,
      entity,
      id: id(r),
      modifiedAt,
      createdAt: parseBubbleDate(cell(r, "Creation Date"), zone),
      updatedAt: modifiedAt,
    };
  };
  const fromDirectual = (entity: string, r: RawCells) => ({
    system: "directual" as const,
    entity,
    id: cell(r, "id"),
    modifiedAt: parseDirectualDate(cell(r, "@dateChanged")),
  });
  /** The rows only Directual has, and the mirror of each of Bubble's. */
  const split = (rows: readonly RawCells[], mirrors: readonly RawCells[]) => {
    const own = new Set(rows.map(id));
    const mirror = new Map(mirrors.map((r) => [cell(r, "id"), r]));
    return {
      only: mirrors.filter((r) => !own.has(cell(r, "id"))),
      mirrorOf: (r: RawCells): RawCells => mirror.get(id(r)) ?? {},
    };
  };

  const findBubbleUser = bubbleUserFinder(raw.speakers.bubbleUsers);
  const webById = new Map(raw.webUserEmails.map((w) => [cell(w, "id"), w]));
  const webByEmail = new Map(
    raw.webUserEmails.flatMap((w) => {
      const e = emailKey(cell(w, "email"));
      return e === "" ? [] : [[e, w] as const];
    }),
  );
  /** An account by its e-mail or its id in either system. */
  const user = (text: string): PersonRef => {
    if (text === "") return { kind: "none" };
    const web = webById.get(text) ?? webByEmail.get(emailKey(text));
    return {
      kind: "user",
      bubbleUser:
        findBubbleUser(text) ??
        (web === undefined
          ? undefined
          : (findBubbleUser(cell(web, "bubble_id")) ??
            findBubbleUser(cell(web, "email")))) ??
        "",
      webUser: web === undefined ? "" : cell(web, "id"),
      email: text.includes("@") ? text : web ? cell(web, "email") : "",
    };
  };

  const contents = (r: RawCells) => ({
    people: idList(cell(r, "speakers")),
    days: idList(cell(r, "time_blocks")),
    files: idList(cell(r, "eventProgramFiless")),
    programmeFile: addressesIn(cell(r, "program_file")),
    photos: addressesIn(cell(r, "report_photos")),
    poster: addressesIn(cell(r, "place_image")),
  });
  const eventZone = zoneOf("events", raw.events);
  const events = split(raw.events, raw.directualEvents);
  const projects = split(raw.projects, raw.directualProjects);

  const peopleZone = zoneOf("event_people", raw.people);
  const people = split(raw.people, raw.directualPeople);
  const dayZone = zoneOf("time_blocks", raw.days);
  const days = split(raw.days, raw.directualDays);
  const sectionZone = zoneOf("blocks", raw.sections);
  const sections = split(raw.sections, raw.directualSections);
  const talkZone = zoneOf("programms", raw.talks);
  const talks = split(raw.talks, raw.directualTalks);
  const fileZone = zoneOf("eventprogramfiles", raw.files);

  const talkSpeakers = (r: RawCells, mirror: RawCells) => {
    const rows = idList(cell(r, "userSpeakers"));
    return rows.length > 0
      ? rows.map((rowId) => ({ kind: "row" as const, rowId }))
      : emails(cell(r, "speakers") || cell(mirror, "speakers")).map(user);
  };

  const old: OldProgrammes = {
    rows: Object.fromEntries(
      Object.keys(RAW_PROGRAMME_TABLES).map((name) => [
        name,
        raw[name as keyof typeof RAW_PROGRAMME_TABLES].length,
      ]),
    ) as OldProgrammes["rows"],
    events: [
      ...raw.events.map((r) => {
        const own = contents(r);
        const mirror = events.mirrorOf(r);
        return {
          ...fromBubble("events", r, eventZone),
          expected:
            UpdateEventRequestSchema.shape.title.safeParse(
              whitespace(cell(r, "title")).result,
            ).success &&
            parseBubbleDate(cell(r, "start_date"), eventZone) !== null,
          ...own,
          people:
            own.people.length > 0
              ? own.people
              : idList(cell(mirror, "speakers")),
          onlyInMirror: [
            "time_blocks",
            "program_file",
            "report_photos",
            "place_image",
          ].filter((c) => cell(r, c) === "" && cell(mirror, c) !== ""),
        };
      }),
      ...events.only.map((r) => ({
        ...fromDirectual("event", r),
        expected: false,
        ...contents(r),
        onlyInMirror: [],
      })),
    ],
    projects: [
      ...raw.projects.map((r) => ({
        system: "bubble" as const,
        id: id(r),
        titleKey: titleKey(cell(r, "title")),
        people: idList(
          cell(r, "speakers") || cell(projects.mirrorOf(r), "speakers"),
        ),
      })),
      ...projects.only.map((r) => ({
        system: "directual" as const,
        id: cell(r, "id"),
        titleKey: "",
        people: idList(cell(r, "speakers")),
      })),
    ],
    people: [
      ...raw.people.map((r): OldPerson => {
        const mirror = people.mirrorOf(r);
        const speakerId = cell(r, "speaker (suppler)");
        return {
          ...fromBubble("event_people", r, peopleZone),
          eventId: cell(r, "event") || cell(mirror, "event"),
          project: cell(r, "project"),
          roles: oldRoles(cell(r, "role")),
          person:
            speakerId === ""
              ? { kind: "none" }
              : { kind: "speaker", speakerId },
        };
      }),
      ...people.only.map((r): OldPerson => {
        const createdAt =
          parseDirectualDate(cell(r, "@dateCreated")) ??
          idInstant(cell(r, "id"));
        return {
          ...fromDirectual("event_people", r),
          createdAt,
          updatedAt: createdAt,
          eventId: cell(r, "event"),
          project: cell(r, "project"),
          roles: oldRoles(cell(r, "role")),
          person: user(cell(r, "user")),
        };
      }),
    ],
    days: [
      ...raw.days.map((r) => ({
        ...fromBubble("time_blocks", r, dayZone),
        date: moscowDay(parseBubbleDate(cell(r, "date"), dayZone)),
        sections: idList(cell(r, "blocks")),
      })),
      ...days.only.map((r) => ({
        ...fromDirectual("time_blocks", r),
        date: moscowDay(parseIsoDate(cell(r, "date"))),
        sections: idList(cell(r, "blocks")),
      })),
    ],
    sections: raw.sections.map((r) => ({
      ...fromBubble("blocks", r, sectionZone),
      title: whitespace(cell(r, "title")).result,
      startsAt: inMoscow(bubbleTimeOfDay(cell(r, "date"), sectionZone)),
      itemNumber: number(cell(r, "itemNumber")),
      talks: idList(cell(r, "programs")),
      mirrorTalks: idList(cell(sections.mirrorOf(r), "programs")),
      moderators: emails(cell(r, "moderators")).map(user),
    })),
    sectionsOnlyInDirectual: sections.only.length,
    talks: [
      ...raw.talks.map((r) => ({
        ...fromBubble("programms", r, talkZone),
        topic: whitespace(cell(r, "theme")).result,
        startsAt: inMoscow(bubbleTimeOfDay(cell(r, "start"), talkZone)),
        endsAt: inMoscow(bubbleTimeOfDay(cell(r, "end"), talkZone)),
        hasEnd: cell(r, "end") !== "",
        partner: cell(r, "partners"),
        speakers: talkSpeakers(r, talks.mirrorOf(r)),
      })),
      ...talks.only.map((r) => ({
        ...fromDirectual("program", r),
        topic: whitespace(cell(r, "theme")).result,
        startsAt: inMoscow(isoTimeOfDay(cell(r, "start"))),
        endsAt: inMoscow(isoTimeOfDay(cell(r, "end"))),
        hasEnd: cell(r, "end") !== "",
        partner: cell(r, "partners"),
        speakers: talkSpeakers(r, {}),
      })),
    ],
    files: raw.files.map((r) => ({
      ...fromBubble("eventprogramfiles", r, fileZone),
      eventId: cell(r, "event"),
      order: number(cell(r, "order")),
      address: addressesIn(cell(r, "file"))[0],
    })),
    partnerIds: new Map(
      [...raw.partners]
        .sort((a, b) => (id(a) < id(b) ? 1 : -1))
        .flatMap((r) => [
          [titleKey(cell(r, "title")), id(r)] as const,
          [id(r), id(r)] as const,
        ])
        .filter(([k]) => k !== ""),
    ),
    speakerUser: new Map(
      buildSpeakers(raw.speakers).map((s) => [s.id, s.bubbleUser]),
    ),
  };
  for (const rows of [
    old.events,
    old.people,
    old.days,
    old.sections,
    old.talks,
    old.files,
  ])
    assertDistinctIds(rows);
  return old;
}
