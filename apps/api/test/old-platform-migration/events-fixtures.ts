import {
  buildEvents,
  type RawEvents,
} from "../../src/old-platform-migration/events/event-records.js";
import {
  videoFingerprint,
  type EventTables,
} from "../../src/old-platform-migration/events/event-tables.js";
import type {
  DsState,
  EventState,
  OrganisationLinkState,
  RecordingState,
} from "../../src/old-platform-migration/events/events-plan.js";
import {
  CHANGED,
  CREATED,
  id,
  LEVELS,
  rawProjects,
} from "./projects-fixtures.js";

/** #4612 — synthetic builders of the events import specs; every value is made up. */

type Cells = Record<string, string>;

/** The export of the fixtures renders zone +07. */
export const START = "Oct 7, 2025 8:30 pm";
export const START_AT = new Date("2025-10-07T13:30:00Z");
export const YOUTUBE = "abcdefghi_1";
export const HEX = "0123456789abcdef0123456789abcdef";
export const RUTUBE = `https://rutube.ru/play/embed/${HEX}`;

export const event = (name: string, title: string, over: Cells = {}) => ({
  "unique id": id(name),
  title,
  archive: "да",
  format: "Онлайн",
  offline_format_types: "Вебинар",
  start_date: START,
  end_date: START,
  duration: "120",
  main_specialties: "Кардиология",
  Slug: name,
  "Creation Date": CREATED,
  "Modified Date": CHANGED,
  ...over,
});
export const directualEvent = (
  name: string,
  title: string,
  over: Cells = {},
) => ({
  id: id(name),
  title,
  archive: "false",
  draft: "false",
  start_date: "2025-10-07T13:30:00.000Z",
  end_date: "2025-10-07T15:00:00.000Z",
  "@dateChanged": "Wed Jun 07 10:00:00 UTC 2023",
  ...over,
});
/** «this project lists these events». */
export const lists = (project: string, ...events: string[]) => ({
  "unique id": id(project),
  events: events.map(id).join(" , "),
});

export const rawEvents = (over: Partial<RawEvents> = {}): RawEvents => ({
  events: [],
  directualEvents: [],
  projectEvents: [],
  partnerLinkEvents: [],
  specialities: [],
  associations: [],
  cities: [],
  registeredEvents: [],
  ...over,
  projects: rawProjects(over.projects),
});
export const old = (over: Partial<RawEvents> = {}, book: string[] = []) =>
  buildEvents(rawEvents(over), book);

export const tables = (
  recordings: Record<
    string,
    [durationSec: number | null, playable: boolean, video?: string]
  > = {},
  starts: Record<string, string> = {},
): EventTables => ({
  recordings: new Map(
    Object.entries(recordings).map(
      ([
        name,
        [durationSec, playable, video = videoFingerprint("youtube", YOUTUBE)],
      ]) => [id(name), { durationSec, playable, video }],
    ),
  ),
  starts: new Map(
    Object.entries(starts).map(([name, at]) => [id(name), new Date(at)]),
  ),
});

const kind = (
  slug: string,
  title: string,
  ...allowedFormats: DsState["kinds"][number]["allowedFormats"]
) => ({
  id: `k-${slug}`,
  slug,
  title,
  allowedFormats,
  status: "published" as const,
});
export const KINDS = [
  kind("vebinar", "Вебинар", "online"),
  kind("kongress", "Конгресс", "offline", "hybrid"),
  kind("vstrecha-kluba", "Встреча клуба", "online", "offline", "hybrid"),
];

const ours = { made: true, edited: new Set<string>(), version: 1 };
export const dsEvent = (
  key: string,
  over: Partial<EventState> = {},
): EventState => ({
  ...ours,
  id: key,
  slug: `legacy-${key}`,
  title: "Эфир",
  school: "Doctor.School",
  startsAt: START_AT,
  durationMin: 120,
  description: "",
  venue: null,
  participationFormat: "online",
  kindId: "k-vebinar",
  state: "hidden",
  audience: "doctors",
  retired: false,
  ...over,
});
export const dsRecording = (
  key: string,
  eventId: string,
  over: Partial<RecordingState> = {},
): RecordingState => ({
  ...ours,
  id: key,
  eventId,
  kind: "edited",
  provider: "youtube",
  embedRef: YOUTUBE,
  durationSec: 3600,
  status: "published",
  firstPublishedAt: START_AT,
  active: true,
  ...over,
});
export const dsOrganisationLink = (
  key: string,
  eventId: string,
  organisationId: string,
  over: Partial<OrganisationLinkState> = {},
): OrganisationLinkState => ({
  ...ours,
  id: key,
  eventId,
  organisationId,
  partnershipLevelId: null,
  note: null,
  isPrimary: true,
  active: true,
  ...over,
});

export const organisation = (key: string, ...roles: string[]) => ({
  id: key,
  retired: false,
  roles: new Set(roles.length > 0 ? roles : ["investor"]),
});
export const project = (key: string, title: string) => ({
  id: key,
  title,
  retired: false,
});

export const ds = (
  over: Omit<Partial<DsState>, "carried"> & {
    carried?: Partial<DsState["carried"]>;
  } = {},
): DsState => ({
  events: [],
  kinds: KINDS,
  projects: [],
  organisations: [],
  levels: LEVELS,
  specialties: new Map([
    ["Кардиология", "s-cardio"],
    ["Терапия", "s-therapy"],
    ["Терапевт", "s-therapy"],
    ["Другое", null],
  ]),
  associations: new Map(),
  associationKeys: new Map(),
  projectLinks: [],
  organisationLinks: [],
  specialtyLinks: [],
  recordings: [],
  ...over,
  carried: {
    events: new Map(),
    projects: new Map(),
    organisations: new Map(),
    eventOrganisations: new Map(),
    projectOrganisations: new Map(),
    ...over.carried,
  },
});

export const RUTUBE_VIDEO = videoFingerprint("rutube", HEX);
