import type { AccountMatch } from "../../src/old-platform-migration/account-match.js";
import type { OldFile } from "../../src/old-platform-migration/files/old-files.js";
import {
  buildProgrammes,
  type RawProgrammes,
} from "../../src/old-platform-migration/programmes/programme-records.js";
import type {
  ExpertRow,
  PeopleState,
} from "../../src/old-platform-migration/programmes/programme-people.js";
import {
  planProgrammes,
  type DsState,
} from "../../src/old-platform-migration/programmes/programmes-plan.js";
import { programmesReport } from "../../src/old-platform-migration/programmes/programmes-report.js";
import { CHANGED, CREATED, held, id } from "./projects-fixtures.js";

/** #4612 — synthetic builders of the programmes import specs; every value is made up. */

type Cells = Record<string, string>;
const dates = { "Creation Date": CREATED, "Modified Date": CHANGED };
const DIRECTUAL_DATE = "Wed Jun 07 10:00:00 UTC 2023";
export const DIRECTUAL_LATER = "Wed May 01 10:00:00 UTC 2024";
const bubble = (name: string, over: Cells) => ({
  "unique id": id(name),
  ...dates,
  ...over,
});
const directual = (name: string, over: Cells) => ({
  id: id(name),
  "@dateChanged": DIRECTUAL_DATE,
  ...over,
});
/** A list cell of Bubble. */
export const list = (...names: string[]) => names.map(id).join(" , ");

export const oldEvent = (name: string, over: Cells = {}) =>
  bubble(name, {
    title: "Эфир",
    start_date: "Oct 7, 2025 8:30 pm",
    ...over,
  });
export const oldPerson = (name: string, over: Cells = {}) => bubble(name, over);
export const directualPerson = (name: string, over: Cells = {}) =>
  directual(name, { "@dateCreated": DIRECTUAL_DATE, ...over });
export const day = (name: string, date: string, ...sections: string[]) =>
  bubble(name, { date, blocks: list(...sections) });
export const section = (name: string, over: Cells = {}) =>
  bubble(name, { title: `Секция ${name}`, itemNumber: "1", ...over });
export const talk = (name: string, over: Cells = {}) =>
  bubble(name, {
    theme: `Тема ${name}`,
    start: "Jan 1, 2024 1:00 pm",
    ...over,
  });
export const programmeFile = (name: string, over: Cells = {}) =>
  bubble(name, { order: "1", file: `//cdn.test/${name}.pdf`, ...over });
export const directualRow = directual;
export const speaker = (name: string, user = "") =>
  bubble(name, { title: `Иванов ${name}`, user });
export const bubbleUser = (name: string) => ({
  "unique id": id(name),
  email: `${name}@example.test`,
});

export type RawOver = Partial<Omit<RawProgrammes, "speakers">> & {
  speakers?: Partial<RawProgrammes["speakers"]>;
};
export const rawProgrammes = ({
  speakers,
  ...over
}: RawOver = {}): RawProgrammes => ({
  events: [],
  directualEvents: [],
  projects: [],
  directualProjects: [],
  people: [],
  directualPeople: [],
  days: [],
  directualDays: [],
  sections: [],
  directualSections: [],
  talks: [],
  directualTalks: [],
  files: [],
  partners: [],
  webUserEmails: [],
  ...over,
  speakers: { speakers: [], bubbleUsers: [], webUsers: [], ...speakers },
});

export const ours = { made: true, edited: new Set<string>(), active: true };
export const expert = (
  key: string,
  over: Partial<ExpertRow> = {},
): ExpertRow => ({
  id: key,
  accountId: null,
  familyName: "Петров",
  givenName: key,
  patronymic: null,
  retired: false,
  removed: false,
  ...over,
});
/** The start of `oldEvent`: 16:30 in Moscow. */
export const START_AT = new Date("2025-10-07T13:30:00Z");
export const dsEvent = (key: string, over: object = {}) => ({
  id: key,
  startsAt: START_AT,
  retired: false,
  ...over,
});
export const file = (fileId: string, mimeType: string): OldFile => ({
  fileId,
  held: { kind: "programme_file", storageKey: `k/${fileId}`, mimeType },
});
export const recording = (key: string, eventId: string, over: object = {}) => ({
  ...ours,
  id: key,
  eventId,
  posterFileId: null,
  posterRef: null,
  hadPoster: false,
  ...over,
});

const unknown: AccountMatch = { accountId: null, reason: "account-unknown" };
export type StateOver = Partial<Omit<DsState, "people" | "carried">> & {
  people?: Partial<Omit<PeopleState, "accountOf">> & {
    /** Old user, web user or address → its account. */
    accounts?: Record<string, AccountMatch | string>;
  };
  carried?: Partial<DsState["carried"]>;
};
export const ds = ({
  people: { accounts = {}, ...people } = {},
  carried,
  ...over
}: StateOver = {}): DsState => {
  const match = (key: string): AccountMatch => {
    const found = accounts[key];
    return found === undefined
      ? unknown
      : typeof found === "string"
        ? { accountId: found, via: "source" }
        : found;
  };
  return {
    events: [],
    projects: [],
    eventProjects: [],
    eventExperts: [],
    projectExperts: [],
    days: [],
    sections: [],
    talks: [],
    moderators: [],
    speakers: [],
    programmeFiles: [],
    photos: [],
    madeFileLinks: { programmeFiles: new Set(), photos: new Set() },
    recordings: [],
    files: new Map(),
    ...over,
    people: {
      experts: [],
      expertOfSpeaker: new Map(),
      draftOf: new Map(),
      names: new Map(),
      accountOf: { bubbleUser: match, webUser: match, address: match },
      ...people,
    },
    carried: {
      events: new Map(),
      projects: new Map(),
      organisations: new Map(),
      speakers: held({ "bubble:speakers:any": "x" }),
      eventExperts: new Map(),
      projectExperts: new Map(),
      days: new Map(),
      sections: new Map(),
      talks: new Map(),
      programmeFiles: new Map(),
      ...carried,
    },
  };
};

export const run = (
  raw: RawOver,
  state: StateOver = {},
  offsets: Record<string, number> = {},
) => {
  let n = 0;
  const plan = planProgrammes(
    buildProgrammes(rawProgrammes(raw)),
    ds(state),
    new Map(Object.entries(offsets).map(([name, o]) => [id(name), o])),
    () => `new${(n += 1)}`,
  );
  return { plan, report: programmesReport(plan, true) };
};
