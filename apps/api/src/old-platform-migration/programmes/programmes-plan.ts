import { FIRST_PROGRAMME_FILE_POSITION, PROGRAMME_TITLE_MAX } from "@ds/db";

import { groupBy, isEmpty } from "../count-by.js";
import type { PlaceOffsets } from "../events/event-tables.js";
import type { OldFile } from "../files/old-files.js";
import { ImportRefusal } from "../import-run.js";
import { byCodeUnit } from "../people/source-records.js";
import { sourceChanges, type Authorship } from "../row-history.js";
import {
  touchedRecords,
  traceKey,
  type Carried,
  type SourceRecordKey,
} from "../source-traces.js";
import { titleKey } from "../source-values.js";
import {
  expertFinder,
  NO_EXPERT,
  type ExpertFinder,
  type NewExpert,
  type PeopleState,
} from "./programme-people.js";
import type {
  OldDay,
  OldPerson,
  OldProgrammes,
  OldSection,
  OldTalk,
} from "./programme-records.js";

interface Stored extends Authorship {
  readonly id: string;
  /** False: retired. It is not made again. */
  readonly active: boolean;
}
export interface EventRow {
  readonly id: string;
  readonly startsAt: Date;
  readonly retired: boolean;
}
export interface ProjectRow {
  readonly id: string;
  readonly status: "draft" | "published" | "retired";
}
export interface PersonValues {
  readonly programRole: "speaker" | "moderator";
  readonly role: string | null;
}
export interface PersonLink extends Stored, PersonValues {
  readonly eventId: string;
  readonly expertId: string;
  readonly position: number;
}
type ProjectRole = "curator" | "member";
export interface ProjectPersonLink extends Stored {
  readonly projectId: string;
  readonly expertId: string;
  readonly role: ProjectRole;
}
export interface DayValues {
  readonly date: string;
}
export interface SectionValues {
  readonly startsAt: Date;
  readonly title: string;
}
export interface TalkValues {
  readonly startsAt: Date;
  readonly endsAt: Date | null;
  readonly topic: string;
  readonly organisationId: string | null;
}
interface Child extends Stored {
  /** The event of a day, the day of a section, the section of a talk. */
  readonly parentId: string;
  readonly position: number;
}
export type DayRow = Child & DayValues;
export type SectionRow = Child & SectionValues;
export type TalkRow = Child & TalkValues;
/** A moderator of a section or a speaker of a talk. */
export interface ReferenceRow extends Child {
  readonly expertId: string;
}
/** A file or a photo of an event: a link alone, deleted when it goes. */
export interface FileLink {
  readonly id: string;
  readonly eventId: string;
  readonly fileId: string;
  readonly position: number;
}
export interface RecordingRow extends Stored {
  readonly eventId: string;
  readonly posterFileId: string | null;
  readonly posterRef: string | null;
  /** It had a poster file at some time (the audit ledger). */
  readonly hadPoster: boolean;
}

type Traces = ReadonlyMap<string, Carried>;
export interface DsState {
  readonly events: readonly EventRow[];
  readonly projects: readonly ProjectRow[];
  /** The active links of events to projects. */
  readonly eventProjects: readonly {
    readonly eventId: string;
    readonly projectId: string;
  }[];
  readonly people: PeopleState;
  readonly eventExperts: readonly PersonLink[];
  readonly projectExperts: readonly ProjectPersonLink[];
  readonly days: readonly DayRow[];
  readonly sections: readonly SectionRow[];
  readonly talks: readonly TalkRow[];
  readonly moderators: readonly ReferenceRow[];
  readonly speakers: readonly ReferenceRow[];
  readonly programmeFiles: readonly FileLink[];
  readonly photos: readonly FileLink[];
  /** `<event id> <file id>` of every link an earlier run made. */
  readonly madeFileLinks: Readonly<
    Record<"programmeFiles" | "photos", ReadonlySet<string>>
  >;
  readonly recordings: readonly RecordingRow[];
  readonly files: ReadonlyMap<string, OldFile>;
  readonly carried: Readonly<
    Record<
      | "events"
      | "projects"
      | "organisations"
      | "speakers"
      | "eventExperts"
      | "projectExperts"
      | "days"
      | "sections"
      | "talks"
      | "programmeFiles",
      Traces
    >
  >;
}

interface Dates {
  readonly createdAt: Date | null;
  readonly updatedAt: Date | null;
}
export interface NewPersonLink extends PersonValues, Dates {
  readonly id: string;
  readonly eventId: string;
  readonly expertId: string;
  readonly position: number;
}
export interface NewProjectPersonLink extends Dates {
  readonly id: string;
  readonly projectId: string;
  readonly expertId: string;
  readonly role: ProjectRole;
}
interface NewChild {
  readonly id: string;
  readonly parentId: string;
  readonly position: number;
}
export type NewReference = NewChild & { readonly expertId: string };
export type NewFileLink = FileLink;
export interface Change<V> {
  readonly id: string;
  /** The event whose lock the write needs; none for a project. */
  readonly eventId: string | null;
  readonly patch: Partial<V>;
}

export const NO_EVENT = [
  "event-not-carried",
  /** A row of Directual that repeats an event of Bubble: the event has Bubble's contents. */
  "event-repeats",
  "event-retired",
] as const;
type NoEvent = (typeof NO_EVENT)[number];
export const NO_PROJECT = [
  "project-unknown",
  "project-not-carried",
  "project-retired",
] as const;
type NoProject = (typeof NO_PROJECT)[number];
export const PERSON_REFUSED = [
  /** The row names neither an event nor a project. */
  "names-nothing",
  ...NO_EVENT,
  ...NO_PROJECT,
  ...NO_EXPERT,
  "expert-retired",
] as const;
export const CURATOR_REFUSED = [
  /** The event has no project. */
  "no-project",
  "project-retired",
  "expert-retired",
] as const;
export const PROGRAMME_REFUSED = [
  /** No list of an event, a day or a section names the row. */
  "listed-nowhere",
  ...NO_EVENT,
  "date-unreadable",
  "title-missing",
  "title-too-long",
  "start-unreadable",
  /** A talk without a topic and a start. */
  "empty",
  /** The day or the section above it is not carried. */
  "parent-not-carried",
  "parent-retired",
  /** The row above it hangs under another parent in DS. */
  "parent-moved",
] as const;
export type ProgrammeRefused = (typeof PROGRAMME_REFUSED)[number];
export const REFERENCE_REFUSED = [
  "parent-not-carried",
  "parent-retired",
  "parent-moved",
  ...NO_EXPERT,
] as const;
export const FILE_REFUSED = [
  "names-nothing",
  ...NO_EVENT,
  "no-address",
  /** The files import has not stored the address. */
  "file-missing",
  /** The stored file is gone: somebody removed it. */
  "file-gone",
  "not-a-programme",
  "not-a-picture",
  /** An earlier run linked it, and an editor took it away. */
  "taken-away",
] as const;
export const POSTER_REFUSED = [
  ...NO_EVENT,
  "no-recording",
  "file-missing",
  "file-gone",
  "not-a-picture",
  /** An editor typed an address or set another file. */
  "own-poster",
  "taken-away",
] as const;

type Outcome<Refused extends string> =
  "created" | "same-link" | "carried" | Refused;
export type PersonOutcome = Outcome<(typeof PERSON_REFUSED)[number]>;
export type ProgrammeOutcome = Outcome<ProgrammeRefused>;
export interface Use<Refused extends string> {
  readonly system: SourceRecordKey["system"];
  /** The old row that holds the list. */
  readonly owner: string;
  /** The place in the list, or the id it names; never an address or a name. */
  readonly entry: string;
  readonly outcome: Outcome<Refused>;
}
type Target =
  | "event_experts"
  | "project_experts"
  | "programme_days"
  | "programme_sections"
  | "programme_talks"
  | "programme_section_moderators"
  | "programme_talk_speakers"
  | "event_programme_files"
  | "event_photos"
  | "event_recordings";
export interface KeptRow {
  readonly target: Target;
  readonly id: string;
  readonly fields: readonly string[];
}
interface Trace {
  readonly record: SourceRecordKey;
  readonly targetId: string;
}
export type TraceTarget =
  | "eventExperts"
  | "projectExperts"
  | "days"
  | "sections"
  | "talks"
  | "programmeFiles";

export interface ProgrammesPlan {
  readonly old: OldProgrammes;
  readonly drafts: readonly NewExpert[];
  readonly people: readonly NewPersonLink[];
  readonly peopleChanges: readonly Change<PersonValues>[];
  readonly projectPeople: readonly NewProjectPersonLink[];
  readonly projectPeopleChanges: readonly (Change<{ role: ProjectRole }> & {
    readonly projectId: string;
  })[];
  readonly days: readonly (NewChild & DayValues)[];
  readonly dayChanges: readonly Change<DayValues>[];
  readonly sections: readonly (NewChild & SectionValues)[];
  readonly sectionChanges: readonly Change<SectionValues>[];
  readonly talks: readonly (NewChild & TalkValues)[];
  readonly talkChanges: readonly Change<TalkValues>[];
  readonly moderators: readonly NewReference[];
  readonly speakers: readonly NewReference[];
  readonly programmeFiles: readonly NewFileLink[];
  readonly photos: readonly NewFileLink[];
  readonly posters: readonly {
    readonly recordingId: string;
    readonly eventId: string;
    readonly fileId: string;
  }[];
  /** Every event a row is written under. */
  readonly eventIds: readonly string[];
  readonly traces: Readonly<Record<TraceTarget, readonly Trace[]>>;
  readonly touched: Readonly<Record<TraceTarget, readonly SourceRecordKey[]>>;

  readonly personOutcomes: ReadonlyMap<
    OldPerson,
    {
      readonly scope: "event" | "project" | null;
      readonly outcome: PersonOutcome;
    }
  >;
  /** «This person curates the project of their event»: one per row and project. */
  readonly curatorUses: readonly Use<(typeof CURATOR_REFUSED)[number]>[];
  /** Entries of a list that name no row. */
  readonly listedMissing: readonly {
    readonly list: "people" | "days" | "sections" | "talks" | "files";
    readonly owner: string;
    /** The place in the list: what stands there may be no id. */
    readonly entry: string;
  }[];
  readonly dayOutcomes: ReadonlyMap<OldDay, ProgrammeOutcome>;
  readonly sectionOutcomes: ReadonlyMap<OldSection, ProgrammeOutcome>;
  readonly talkOutcomes: ReadonlyMap<OldTalk, ProgrammeOutcome>;
  /** Events whose programme moved to the day of their start. */
  readonly moved: readonly {
    readonly event: string;
    readonly from: string;
    readonly to: string;
  }[];
  /** Sections whose time is that of their first talk, or of their event. */
  readonly startsTaken: readonly {
    readonly section: string;
    readonly from: "first-talk" | "event";
  }[];
  /** Talks whose end is unreadable or not after their start: stored without one. */
  readonly endsLeftOut: readonly string[];
  readonly partnersUnknown: readonly string[];
  readonly moderatorUses: readonly Use<(typeof REFERENCE_REFUSED)[number]>[];
  readonly speakerUses: readonly Use<(typeof REFERENCE_REFUSED)[number]>[];
  /** The rows of `eventprogramfiles`. */
  readonly fileUses: readonly Use<(typeof FILE_REFUSED)[number]>[];
  /** The older cell `program_file`; `same-link`: a row has the address. */
  readonly fileCellUses: readonly Use<(typeof FILE_REFUSED)[number]>[];
  /** Old events that offer a picture as a programme. */
  readonly pictures: readonly string[];
  readonly photoUses: readonly Use<(typeof FILE_REFUSED)[number]>[];
  readonly posterUses: readonly Use<(typeof POSTER_REFUSED)[number]>[];
  readonly kept: readonly KeptRow[];
  readonly noLongerNamed: readonly {
    readonly target: Target;
    readonly link: string;
  }[];
}

const WEBP = "image/webp";
const PDF = "application/pdf";
const MOSCOW = 3 * 60;
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const byId = (a: SourceRecordKey, b: SourceRecordKey) =>
  byCodeUnit(traceKey(a), traceKey(b));
const missing = (
  list: ProgrammesPlan["listedMissing"][number]["list"],
  owner: string,
  place: number,
) => ({ list, owner, entry: String(place + 1) });
const time = (d: Date | null) => d?.getTime() ?? 0;
const dayOf = (date: string) => Date.parse(`${date}T00:00:00Z`);
const dateOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const pair = (a: string, b: string) => `${a} ${b}`;
const nextPosition = (
  rows: readonly { readonly position: number }[],
  first: number,
) => Math.max(first - 1, ...rows.map((r) => r.position)) + 1;

const titleRefused = (text: string) =>
  text === ""
    ? ("title-missing" as const)
    : [...text].length > PROGRAMME_TITLE_MAX
      ? ("title-too-long" as const)
      : null;

/** The run needs the rows of three imports before it. */
function assertCarried(old: OldProgrammes, { carried, files }: DsState): void {
  const events = old.events.filter(
    (e) => e.expected && !carried.events.has(traceKey(e)),
  ).length;
  if (events > 0)
    throw new ImportRefusal(
      `${events} old event(s) are not carried yet: run old-platform:events first`,
    );
  if (old.speakerUser.size > 0 && carried.speakers.size === 0)
    throw new ImportRefusal(
      "no old speaker is carried yet: run old-platform:speakers first",
    );
  const named = [
    ...old.files.flatMap((f) => f.address ?? []),
    ...old.events.flatMap((e) => [
      ...e.programmeFile,
      ...e.photos,
      ...e.poster,
    ]),
  ];
  if (named.length > 0 && !named.some((a) => files.has(a)))
    throw new ImportRefusal(
      "no old file is stored yet: run old-platform:files first",
    );
}

/**
 * The people, programmes, files and pictures of the old events + the DS state →
 * the rows to make and to change. Pure but for `newId`; the result does not
 * depend on the order of the raw rows. `./README.md` holds the rules.
 */
export function planProgrammes(
  old: OldProgrammes,
  state: DsState,
  offsets: PlaceOffsets,
  newId: () => string,
): ProgrammesPlan {
  assertCarried(old, state);
  const ctx = context(old, state, newId);
  // The drafts of the programmes come first: a role may name the same person.
  const programme = planProgramme(ctx, offsets);
  const people = planPeople(ctx);
  const files = planFiles(ctx);
  const written = new Set<string>([
    ...programme.eventIds,
    ...people.people.map((l) => l.eventId),
    ...people.peopleChanges.map((c) => c.eventId!),
    ...files.programmeFiles.map((l) => l.eventId),
    ...files.photos.map((l) => l.eventId),
    ...files.posters.map((p) => p.eventId),
  ]);
  return {
    old,
    drafts: ctx.experts.drafts(),
    ...programme,
    ...people,
    ...files,
    eventIds: [...written].sort(byCodeUnit),
    traces: ctx.traces,
    touched: ctx.touched,
    listedMissing: ctx.listedMissing,
    kept: ctx.kept,
    noLongerNamed: ctx.noLongerNamed,
  };
}

/** What the parts of the plan share. */
function context(old: OldProgrammes, state: DsState, newId: () => string) {
  const { carried } = state;
  const rows = new Map(state.events.map((e) => [e.id, e]));
  const targetOf = (system: "bubble" | "directual", id: string) =>
    carried.events.get(
      traceKey({
        system,
        entity: system === "bubble" ? "events" : "event",
        id,
      }),
    )?.targetId;
  const madeByBubble = new Set(
    [...carried.events].flatMap(([key, c]) =>
      key.startsWith("bubble:") ? c.targetId : [],
    ),
  );
  const eventOf = (id: string): { row: EventRow } | { refused: NoEvent } => {
    const bubble = targetOf("bubble", id);
    const target = bubble ?? targetOf("directual", id);
    if (target === undefined) return { refused: "event-not-carried" };
    if (bubble === undefined && madeByBubble.has(target))
      return { refused: "event-repeats" };
    const row = rows.get(target)!;
    return row.retired ? { refused: "event-retired" } : { row };
  };
  const touchedOf = (rows: readonly SourceRecordKey[], t: TraceTarget) =>
    touchedRecords([...rows].sort(byId), carried[t]);
  const touched = {
    eventExperts: touchedOf(old.people, "eventExperts"),
    projectExperts: touchedOf(old.people, "projectExperts"),
    days: touchedOf(old.days, "days"),
    sections: touchedOf(old.sections, "sections"),
    talks: touchedOf(old.talks, "talks"),
    programmeFiles: touchedOf(old.files, "programmeFiles"),
  } satisfies Record<TraceTarget, SourceRecordKey[]>;
  const isTouched = new Set<SourceRecordKey>(Object.values(touched).flat());
  const traces: Record<TraceTarget, Trace[]> = {
    eventExperts: [],
    projectExperts: [],
    days: [],
    sections: [],
    talks: [],
    programmeFiles: [],
  };
  const kept: KeptRow[] = [];
  return {
    old,
    state,
    newId,
    experts: expertFinder(old, state.people, newId) as ExpertFinder,
    events: [...old.events].sort(byId),
    eventOf,
    touched,
    traces,
    kept,
    noLongerNamed: [] as ProgrammesPlan["noLongerNamed"][number][],
    listedMissing: [] as ProgrammesPlan["listedMissing"][number][],
    trace: (target: TraceTarget, record: SourceRecordKey, targetId: string) => {
      if (!carried[target].has(traceKey(record)))
        traces[target].push({ record, targetId });
    },
    isTouched: (r: SourceRecordKey) => isTouched.has(r),
    /** The changes of a stored row; what an editor holds is named while the source moves. */
    changes: <V extends object>(
      target: Target,
      held: Stored & V,
      records: readonly SourceRecordKey[],
      values: Partial<V>,
    ): Partial<V> => {
      const { patch, kept: fields } = sourceChanges<V>(
        held,
        held.active,
        values,
      );
      if (fields.length > 0 && records.some((r) => isTouched.has(r)))
        kept.push({ target, id: held.id, fields });
      return patch;
    },
  };
}
type Context = ReturnType<typeof context>;

/** `event_people` → `event_experts` and `project_experts`. */
function planPeople(ctx: Context) {
  const { old, state, experts, eventOf, newId, kept, noLongerNamed } = ctx;
  const outcomes = new Map<
    OldPerson,
    { scope: "event" | "project" | null; outcome: PersonOutcome }
  >();
  const rows = [...old.people].sort(byId);

  const listedBy = new Map<string, string>();
  const places = new Map<string, number>();
  const known = new Set(rows.map((r) => r.id));
  for (const e of ctx.events)
    e.people.forEach((entry, place) => {
      if (!known.has(entry))
        ctx.listedMissing.push(missing("people", e.id, place));
      if (!listedBy.has(entry)) listedBy.set(entry, e.id);
      places.set(pair(e.id, entry), place);
    });
  const ownerProject = new Map(
    old.projects.flatMap((p) => p.people.map((id) => [id, p] as const)),
  );
  const scopeOf = (r: OldPerson) =>
    r.eventId !== ""
      ? { scope: "event" as const, id: r.eventId }
      : r.project !== "" || ownerProject.has(r.id)
        ? { scope: "project" as const, id: "" }
        : listedBy.has(r.id)
          ? { scope: "event" as const, id: listedBy.get(r.id)! }
          : null;

  const ofEvent = new Map<string, OldPerson[]>();
  const ofProject: OldPerson[] = [];
  for (const r of rows) {
    const scope = scopeOf(r);
    if (scope === null)
      outcomes.set(r, { scope: null, outcome: "names-nothing" });
    else if (scope.scope === "project") ofProject.push(r);
    else ofEvent.set(scope.id, [...(ofEvent.get(scope.id) ?? []), r]);
  }

  const links = new Map(state.eventExperts.map((l) => [l.id, l]));
  const linksOf = groupBy(state.eventExperts, (l) => l.eventId);
  const people: NewPersonLink[] = [];
  const peopleChanges: Change<PersonValues>[] = [];
  /** Which project each row makes a curator of, beside its own project. */
  const curators: { row: OldPerson; expertId: string; eventId: string }[] = [];
  const wanted = new Set<string>();
  const inSource = new Set<string>();
  const projectLinks = new Map(state.projectExperts.map((l) => [l.id, l]));
  const projectWanted = new Set<string>();
  for (const r of ofProject) {
    const led = links.get(
      state.carried.eventExperts.get(traceKey(r))?.targetId ?? "",
    );
    if (led !== undefined) wanted.add(led.id);
  }

  for (const [eventId, own] of ofEvent) {
    const found = eventOf(eventId);
    const event = "row" in found ? found.row : null;
    if (event !== null) inSource.add(event.id);
    const stored = event === null ? [] : (linksOf.get(event.id) ?? []);
    const byExpert = new Map(stored.map((l) => [l.expertId, l]));
    const place = (r: OldPerson) => places.get(pair(eventId, r.id)) ?? Infinity;
    const groups = new Map<string, OldPerson[]>();
    // The list of the event first, then the rows it does not name by age.
    own.sort((a, b) => {
      const [x, y] = [place(a), place(b)];
      return x !== y
        ? x - y
        : time(a.createdAt) - time(b.createdAt) || byId(a, b);
    });
    for (const r of own) {
      const outcome = ((): PersonOutcome => {
        // One source record has one crosswalk row, so the link it made stays.
        const ofProject = projectLinks.get(
          state.carried.projectExperts.get(traceKey(r))?.targetId ?? "",
        );
        if (ofProject !== undefined) {
          projectWanted.add(ofProject.id);
          if (ofProject.active)
            kept.push({
              target: "project_experts",
              id: ofProject.id,
              fields: ["projectId"],
            });
          return "carried";
        }
        const led = links.get(
          state.carried.eventExperts.get(traceKey(r))?.targetId ?? "",
        );
        const person = experts.find(r.person);
        const expertId = "expertId" in person ? person.expertId : null;
        if (led !== undefined) {
          wanted.add(led.id);
          if (led.eventId === event?.id && led.expertId === expertId)
            groups.set(expertId, [...(groups.get(expertId) ?? []), r]);
          else if (
            event !== null &&
            led.active &&
            // A list may have moved it, and then its own date says nothing.
            (led.eventId !== event.id || ctx.isTouched(r))
          )
            kept.push({
              target: "event_experts",
              id: led.id,
              fields: [led.eventId === event.id ? "expertId" : "eventId"],
            });
          return "carried";
        }
        if (event === null) return (found as { refused: NoEvent }).refused;
        if ("refused" in person) return person.refused;
        const group = groups.get(person.expertId);
        if (group !== undefined) {
          group.push(r);
          return byExpert.has(person.expertId) ? "carried" : "same-link";
        }
        groups.set(person.expertId, [r]);
        return byExpert.has(person.expertId) ? "carried" : "created";
      })();
      outcomes.set(r, { scope: "event", outcome });
    }

    let position = nextPosition(
      stored.filter((l) => l.active),
      0,
    );
    for (const [expertId, records] of groups) {
      const main = records[0]!;
      const values: PersonValues = {
        programRole: main.roles.programRole,
        role: main.roles.caption,
      };
      const held = byExpert.get(expertId);
      const id = held?.id ?? newId();
      if (held === undefined) {
        people.push({
          id,
          eventId: event!.id,
          expertId,
          ...values,
          position,
          createdAt: main.createdAt,
          updatedAt: main.updatedAt,
        });
        position += 1;
      } else {
        wanted.add(held.id);
        if (records.some((r) => ctx.touched.eventExperts.includes(r))) {
          const patch = ctx.changes<PersonValues>(
            "event_experts",
            held,
            records,
            {
              programRole: values.programRole,
              ...(main.roles.captionTooLong ? {} : { role: values.role }),
            },
          );
          if (!isEmpty(patch))
            peopleChanges.push({ id, eventId: event!.id, patch });
        }
      }
      for (const r of records) {
        ctx.trace("eventExperts", r, id);
        // Whoever an editor took from the event does not curate its project.
        if (r.roles.curates && held?.active !== false)
          curators.push({ row: r, expertId, eventId: event!.id });
      }
    }
  }
  for (const l of state.eventExperts)
    if (inSource.has(l.eventId) && l.active && l.made && !wanted.has(l.id))
      noLongerNamed.push({ target: "event_experts", link: l.id });

  return {
    people,
    peopleChanges,
    ...planProjectPeople(
      ctx,
      ofProject,
      ownerProject,
      curators,
      projectWanted,
      outcomes,
    ),
    personOutcomes: outcomes as ProgrammesPlan["personOutcomes"],
  };
}

interface Candidate {
  readonly row: OldPerson;
  readonly expertId: string;
  readonly curator: boolean;
  /** Its own project, not that of its event. */
  readonly scoped: boolean;
}

function planProjectPeople(
  ctx: Context,
  scoped: readonly OldPerson[],
  ownerProject: ReadonlyMap<string, OldProgrammes["projects"][number]>,
  curators: readonly { row: OldPerson; expertId: string; eventId: string }[],
  /** Links the source still names. */
  wanted: Set<string>,
  outcomes: Map<
    OldPerson,
    { scope: "event" | "project" | null; outcome: PersonOutcome }
  >,
) {
  const { old, state, experts, newId, kept, noLongerNamed } = ctx;
  const rows = new Map(state.projects.map((p) => [p.id, p]));
  const byTitle = groupBy(
    old.projects.filter((p) => p.titleKey !== ""),
    (p) => p.titleKey,
  );
  const byOldId = new Map(old.projects.map((p) => [p.id, p]));
  const projectOf = (
    r: OldPerson,
  ): { row: ProjectRow } | { refused: NoProject } => {
    const titled = byTitle.get(titleKey(r.project));
    const project =
      ownerProject.get(r.id) ??
      byOldId.get(r.project) ??
      (titled?.length === 1 ? titled[0] : undefined);
    if (project === undefined) return { refused: "project-unknown" };
    const target = state.carried.projects.get(
      traceKey({
        system: project.system,
        entity: project.system === "bubble" ? "projects" : "project",
        id: project.id,
      }),
    );
    if (target === undefined) return { refused: "project-not-carried" };
    const row = rows.get(target.targetId)!;
    return row.status === "retired" ? { refused: "project-retired" } : { row };
  };

  const links = new Map(state.projectExperts.map((l) => [l.id, l]));
  const byPair = new Map(
    state.projectExperts.map((l) => [pair(l.projectId, l.expertId), l]),
  );
  const inSource = new Set<string>();
  const candidates = new Map<string, Candidate[]>();
  /** Whether the pair is new, stored, or already asked for by another entry. */
  const add = (projectId: string, c: Candidate) => {
    const list = candidates.get(projectId) ?? [];
    const seen = list.some((x) => x.expertId === c.expertId);
    candidates.set(projectId, [...list, c]);
    return byPair.has(pair(projectId, c.expertId))
      ? ("carried" as const)
      : seen
        ? ("same-link" as const)
        : ("created" as const);
  };
  const refusedExpert = (projectId: string, expertId: string) =>
    experts.retired(expertId) && !byPair.has(pair(projectId, expertId));

  const eventLinks = new Map(state.eventExperts.map((l) => [l.id, l]));
  for (const r of scoped) {
    const outcome = ((): PersonOutcome => {
      const ofEvent = eventLinks.get(
        state.carried.eventExperts.get(traceKey(r))?.targetId ?? "",
      );
      if (ofEvent !== undefined) {
        if (ofEvent.active)
          kept.push({
            target: "event_experts",
            id: ofEvent.id,
            fields: ["eventId"],
          });
        return "carried";
      }
      const led = links.get(
        state.carried.projectExperts.get(traceKey(r))?.targetId ?? "",
      );
      const project = projectOf(r);
      const person = experts.find(r.person);
      if ("row" in project) inSource.add(project.row.id);
      if (led !== undefined) {
        wanted.add(led.id);
        if (
          "row" in project &&
          "expertId" in person &&
          led.projectId === project.row.id &&
          led.expertId === person.expertId
        )
          add(led.projectId, {
            row: r,
            expertId: led.expertId,
            curator: r.roles.leadsProject,
            scoped: true,
          });
        else if (
          "row" in project &&
          led.active &&
          (led.projectId !== project.row.id || ctx.isTouched(r))
        )
          kept.push({
            target: "project_experts",
            id: led.id,
            fields: [
              led.projectId === project.row.id ? "expertId" : "projectId",
            ],
          });
        return "carried";
      }
      if ("refused" in project) return project.refused;
      if ("refused" in person) return person.refused;
      if (refusedExpert(project.row.id, person.expertId))
        return "expert-retired";
      return add(project.row.id, {
        row: r,
        expertId: person.expertId,
        curator: r.roles.leadsProject,
        scoped: true,
      });
    })();
    outcomes.set(r, { scope: "project", outcome });
  }

  const projectsOf = groupBy(state.eventProjects, (l) => l.eventId);
  const curatorUses: ProgrammesPlan["curatorUses"][number][] = [];
  for (const { row, expertId, eventId } of curators) {
    const own = projectsOf.get(eventId) ?? [];
    if (own.length === 0)
      curatorUses.push({
        system: row.system,
        owner: row.id,
        entry: "",
        outcome: "no-project",
      });
    for (const { projectId } of own) {
      inSource.add(projectId);
      curatorUses.push({
        system: row.system,
        owner: row.id,
        entry: projectId,
        outcome:
          rows.get(projectId)!.status === "retired"
            ? "project-retired"
            : refusedExpert(projectId, expertId)
              ? "expert-retired"
              : add(projectId, { row, expertId, curator: true, scoped: false }),
      });
    }
  }

  const projectPeople: NewProjectPersonLink[] = [];
  const projectPeopleChanges: ProgrammesPlan["projectPeopleChanges"][number][] =
    [];
  const storedOf = groupBy(state.projectExperts, (l) => l.projectId);
  for (const [projectId, list] of [...candidates].sort(([a], [b]) =>
    byCodeUnit(a, b),
  )) {
    const stored = storedOf.get(projectId) ?? [];
    const published = rows.get(projectId)!.status === "published";
    const holder = stored.find((l) => l.active && l.role === "curator");
    const latest = list
      .filter((c) => c.curator)
      .sort(
        (a, b) =>
          time(b.row.createdAt) - time(a.row.createdAt) || byId(a.row, b.row),
      )[0];
    const winner =
      latest === undefined
        ? undefined
        : byPair.get(pair(projectId, latest.expertId));
    // A curator an editor chose stays, and so does that of a public project:
    // it has to have a published one at every moment. So does the one whose
    // place the latest cannot take, because its stored row is an editor's.
    const fixed =
      holder !== undefined &&
      (published ||
        !holder.made ||
        holder.edited.has("role") ||
        !list.some((c) => c.expertId === holder.expertId) ||
        (winner !== undefined &&
          (!winner.active || !winner.made || winner.edited.has("role"))));
    const curator = fixed ? holder.expertId : latest?.expertId;
    for (const [expertId, own] of groupBy(list, (c) => c.expertId)) {
      const role: ProjectRole =
        expertId === curator && !(published && holder === undefined)
          ? "curator"
          : "member";
      const held = byPair.get(pair(projectId, expertId));
      const id = held?.id ?? newId();
      if (held === undefined) {
        const main = own.find((c) => c.scoped) ?? own[0]!;
        projectPeople.push({
          id,
          projectId,
          expertId,
          role,
          createdAt: main.row.createdAt,
          updatedAt: main.row.updatedAt,
        });
      } else {
        wanted.add(held.id);
        const patch = published
          ? {}
          : ctx.changes<{ role: ProjectRole }>(
              "project_experts",
              held,
              own.map((c) => c.row),
              { role },
            );
        if (!isEmpty(patch))
          projectPeopleChanges.push({ id, eventId: null, projectId, patch });
      }
      for (const c of own) if (c.scoped) ctx.trace("projectExperts", c.row, id);
    }
  }
  for (const l of state.projectExperts)
    if (inSource.has(l.projectId) && l.active && l.made && !wanted.has(l.id))
      noLongerNamed.push({ target: "project_experts", link: l.id });
  return { projectPeople, projectPeopleChanges, curatorUses };
}

/** Why nothing is written under a stored row. */
type Closed = "parent-not-carried" | "parent-retired" | "parent-moved";
interface Parent {
  readonly id: string;
  readonly closed: Closed | null;
  readonly eventId: string;
}

/** Days, sections and talks with their moderators and speakers. */
function planProgramme(ctx: Context, offsets: PlaceOffsets) {
  const { old, state, experts, eventOf, newId, noLongerNamed } = ctx;
  const finder = <R extends SourceRecordKey>(rows: readonly R[]) => {
    const byKey = new Map(rows.map((r) => [`${r.system} ${r.id}`, r]));
    return (id: string) =>
      byKey.get(`bubble ${id}`) ?? byKey.get(`directual ${id}`);
  };
  const dayRow = finder(old.days);
  const sectionRow = finder(old.sections);
  const talkRow = finder(old.talks);
  const partner = (cell: string) => {
    const id = old.partnerIds.get(cell) ?? old.partnerIds.get(titleKey(cell));
    return id === undefined
      ? undefined
      : state.carried.organisations.get(
          traceKey({ system: "bubble", entity: "partners", id }),
        )?.targetId;
  };

  const eventIds = new Set<string>();
  const dayOutcomes = new Map<OldDay, ProgrammeOutcome>();
  const sectionOutcomes = new Map<OldSection, ProgrammeOutcome>();
  const talkOutcomes = new Map<OldTalk, ProgrammeOutcome>();
  const moved: ProgrammesPlan["moved"][number][] = [];
  const startsTaken: ProgrammesPlan["startsTaken"][number][] = [];
  const endsLeftOut: string[] = [];
  const partnersUnknown: string[] = [];
  const moderatorUses: ProgrammesPlan["moderatorUses"][number][] = [];
  const speakerUses: ProgrammesPlan["speakerUses"][number][] = [];
  const moderators: NewReference[] = [];
  const speakers: NewReference[] = [];
  const wanted = new Set<string>();

  /** One level of the programme: new rows, changes and positions. */
  const level = <V extends object>(
    target: "programme_days" | "programme_sections" | "programme_talks",
    name: "days" | "sections" | "talks",
    stored: readonly (Child & V)[],
  ) => {
    const rows = new Map(stored.map((r) => [r.id, r]));
    const under = groupBy(
      stored.filter((r) => r.active),
      (r) => r.parentId,
    );
    const last = new Map<string, number>();
    const made: (NewChild & V)[] = [];
    const changes: Change<V>[] = [];
    return {
      made,
      changes,
      stored,
      heldOf: (record: SourceRecordKey) =>
        rows.get(state.carried[name].get(traceKey(record))?.targetId ?? ""),
      /** The id of the row and whether rows can be added under it. */
      put: (
        record: SourceRecordKey,
        eventId: string,
        parentId: string,
        values: V,
        /** What a stored row takes of them, when that is less. */
        readable: Partial<V> = values,
        settle?: (
          held: Child & V,
          patch: { -readonly [K in keyof V]?: V[K] },
        ) => void,
      ): Omit<Parent, "eventId"> & { outcome: "created" | "carried" } => {
        const held = rows.get(
          state.carried[name].get(traceKey(record))?.targetId ?? "",
        );
        if (held !== undefined) {
          wanted.add(held.id);
          const patch = ctx.changes<V>(target, held, [record], readable);
          settle?.(held, patch);
          if (!isEmpty(patch)) {
            changes.push({ id: held.id, eventId, patch });
            eventIds.add(eventId);
          }
          return {
            id: held.id,
            closed: held.active ? null : "parent-retired",
            outcome: "carried",
          };
        }
        const position =
          last.get(parentId) ?? nextPosition(under.get(parentId) ?? [], 0);
        last.set(parentId, position + 1);
        const id = newId();
        made.push({ ...values, id, parentId, position });
        eventIds.add(eventId);
        ctx.trace(name, record, id);
        return { id, closed: null, outcome: "created" };
      },
      /** A stored row the run does not touch, nor what hangs under it. */
      leave: (
        record: SourceRecordKey,
        eventId: string,
        closed: Closed,
        field?: string,
      ): Parent => {
        const id = state.carried[name].get(traceKey(record))!.targetId;
        const held = rows.get(id)!;
        wanted.add(id);
        // Another list moved it, so the date of its own record says nothing.
        if (
          field !== undefined &&
          held.active &&
          (field === "parentId" || ctx.isTouched(record))
        )
          ctx.kept.push({ target, id, fields: [field] });
        return { id, closed, eventId };
      },
    };
  };
  const days = level<DayValues>("programme_days", "days", state.days);
  const sections = level<SectionValues>(
    "programme_sections",
    "sections",
    state.sections,
  );
  const talks = level<TalkValues>("programme_talks", "talks", state.talks);

  const storedModerators = groupBy(state.moderators, (r) => r.parentId);
  const storedSpeakers = groupBy(state.speakers, (r) => r.parentId);
  /** The people of a section or a talk, each once, in the order of the list. */
  const refer = (
    owner: OldSection | OldTalk,
    refs: OldTalk["speakers"],
    parent: Parent | null,
    stored: ReadonlyMap<string, readonly ReferenceRow[]>,
    into: NewReference[],
    uses: Use<(typeof REFERENCE_REFUSED)[number]>[],
  ) => {
    const held = parent === null ? [] : (stored.get(parent.id) ?? []);
    const byExpert = new Map(held.map((r) => [r.expertId, r]));
    let position = nextPosition(
      held.filter((r) => r.active),
      0,
    );
    if (parent !== null && parent.closed !== null)
      for (const r of held) wanted.add(r.id);
    const seen = new Set<string>();
    refs.forEach((ref, place) => {
      const outcome = ((): Outcome<(typeof REFERENCE_REFUSED)[number]> => {
        if (parent === null) return "parent-not-carried";
        if (parent.closed !== null) return parent.closed;
        const person = experts.findOrDraft(ref);
        if ("refused" in person) {
          // Any of the stored people may be the one the entry means.
          for (const r of held) wanted.add(r.id);
          return person.refused;
        }
        const before = byExpert.get(person.expertId);
        if (before !== undefined) wanted.add(before.id);
        if (seen.has(person.expertId)) return "same-link";
        seen.add(person.expertId);
        if (before !== undefined) return "carried";
        into.push({
          id: newId(),
          parentId: parent.id,
          expertId: person.expertId,
          position,
        });
        position += 1;
        eventIds.add(parent.eventId);
        return "created";
      })();
      uses.push({
        system: owner.system,
        owner: owner.id,
        entry: String(place + 1),
        outcome,
      });
    });
  };

  const planTalk = (
    talk: OldTalk,
    section: Parent | null,
    eventId: string,
    at: (minutes: number) => Date,
  ) => {
    let parent: Parent | null = null;
    const outcome = ((): ProgrammeOutcome => {
      const held = talks.heldOf(talk);
      if (section === null) return held ? "carried" : "parent-not-carried";
      const leave = (closed: Closed, field?: string) => {
        parent = talks.leave(talk, eventId, closed, field);
        return "carried" as const;
      };
      if (section.closed !== null)
        return held ? leave(section.closed) : section.closed;
      if (held && held.parentId !== section.id)
        return leave("parent-moved", "parentId");
      const refused =
        talk.topic === "" && talk.startsAt === null
          ? "empty"
          : titleRefused(talk.topic);
      if (refused !== null)
        return held ? leave("parent-not-carried", "topic") : refused;
      if (talk.startsAt === null)
        return held
          ? leave("parent-not-carried", "startsAt")
          : "start-unreadable";
      const startsAt = at(talk.startsAt);
      const end = talk.endsAt === null ? null : at(talk.endsAt);
      const endsAt = end !== null && end > startsAt ? end : null;
      if (talk.hasEnd && endsAt === null) endsLeftOut.push(talk.id);
      const organisationId =
        talk.partner === "" ? null : (partner(talk.partner) ?? null);
      if (talk.partner !== "" && organisationId === null)
        partnersUnknown.push(talk.id);
      const values = { startsAt, endsAt, topic: talk.topic, organisationId };
      const put = talks.put(
        talk,
        eventId,
        section.id,
        values,
        // A cell nobody can read clears nothing.
        {
          startsAt,
          topic: talk.topic,
          ...(talk.hasEnd && endsAt === null ? {} : { endsAt }),
          ...(talk.partner !== "" && organisationId === null
            ? {}
            : { organisationId }),
        },
        (stored, patch) => {
          const passes = () => {
            const end =
              patch.endsAt === undefined ? stored.endsAt : patch.endsAt;
            return end === null || end > (patch.startsAt ?? stored.startsAt);
          };
          if (passes()) return;
          if (patch.endsAt && stored.edited.has("startsAt")) {
            // The start of an editor stands, and the end of the source is not
            // after it: the stored end stays.
            delete patch.endsAt;
            ctx.kept.push({
              target: "programme_talks",
              id: stored.id,
              fields: ["endsAt"],
            });
            return;
          }
          if (stored.made && !stored.edited.has("endsAt")) {
            patch.endsAt = null;
            return;
          }
          // The end of an editor stands, and a talk cannot start after it.
          delete patch.startsAt;
          if (ctx.isTouched(talk))
            ctx.kept.push({
              target: "programme_talks",
              id: stored.id,
              fields: ["startsAt"],
            });
        },
      );
      parent = { ...put, eventId };
      return put.outcome;
    })();
    talkOutcomes.set(talk, outcome);
    refer(talk, talk.speakers, parent, storedSpeakers, speakers, speakerUses);
  };

  const planSection = (
    section: OldSection,
    day: (Parent & { readonly date: string }) | null,
    event: { row: EventRow; localStart: number } | null,
    offset: number,
  ) => {
    const list = section.talks.length > 0 ? section.talks : section.mirrorTalks;
    const own = list.flatMap((entry, place) => {
      const talk = talkRow(entry);
      if (talk === undefined)
        ctx.listedMissing.push(missing("talks", section.id, place));
      return talk === undefined || talkOutcomes.has(talk) ? [] : [talk];
    });
    const at = (minutes: number) =>
      new Date(dayOf(day!.date) + (minutes - offset) * MINUTE);
    let parent: Parent | null = null;
    const outcome = ((): ProgrammeOutcome => {
      const held = sections.heldOf(section);
      if (day === null || event === null)
        return held ? "carried" : "parent-not-carried";
      const leave = (closed: Closed, field?: string) => {
        parent = sections.leave(section, event.row.id, closed, field);
        return "carried" as const;
      };
      if (day.closed !== null) return held ? leave(day.closed) : day.closed;
      if (held && held.parentId !== day.id)
        return leave("parent-moved", "parentId");
      const refused = titleRefused(section.title);
      if (refused !== null)
        return held ? leave("parent-not-carried", "title") : refused;
      let minutes = section.startsAt;
      if (minutes === null) {
        const first = own.find((t) => t.startsAt !== null)?.startsAt ?? null;
        startsTaken.push({
          section: section.id,
          from: first === null ? "event" : "first-talk",
        });
        minutes = first ?? event.localStart;
      }
      const put = sections.put(section, event.row.id, day.id, {
        startsAt: at(minutes),
        title: section.title,
      });
      parent = { ...put, eventId: event.row.id };
      return put.outcome;
    })();
    sectionOutcomes.set(section, outcome);
    refer(
      section,
      section.moderators,
      parent,
      storedModerators,
      moderators,
      moderatorUses,
    );
    for (const talk of own) planTalk(talk, parent, event?.row.id ?? "", at);
  };

  for (const e of ctx.events) {
    const own = e.days.flatMap((entry, place) => {
      const day = dayRow(entry);
      if (day === undefined)
        ctx.listedMissing.push(missing("days", e.id, place));
      return day === undefined || dayOutcomes.has(day) ? [] : [day];
    });
    if (own.length === 0) continue;
    const found = eventOf(e.id);
    const row = "row" in found ? found.row : null;
    const offset = offsets.get(e.id) ?? MOSCOW;
    const local = row === null ? 0 : row.startsAt.getTime() + offset * MINUTE;
    const start = dateOf(local);
    /** The day stands in another event of DS. */
    const elsewhere = (d: OldDay) => {
      const held = days.heldOf(d);
      return held !== undefined && held.parentId !== row?.id;
    };
    const dates = own
      .flatMap((d) => (d.date === null || elsewhere(d) ? [] : d.date))
      .sort(byCodeUnit);
    // Decision 2 of the lead, 2026-12-30.
    const shift =
      row === null || dates.length === 0 || dates.includes(start)
        ? 0
        : dayOf(start) - dayOf(dates[0]!);
    if (shift !== 0) moved.push({ event: e.id, from: dates[0]!, to: start });
    for (const day of own) {
      let parent: (Parent & { date: string }) | null = null;
      const outcome = ((): ProgrammeOutcome => {
        if (row === null)
          return days.heldOf(day)
            ? "carried"
            : (found as { refused: NoEvent }).refused;
        const stored = days.heldOf(day);
        const leave = (closed: Closed, field: string) => {
          parent = {
            ...days.leave(day, row.id, closed, field),
            date: stored!.date,
          };
          return "carried" as const;
        };
        if (elsewhere(day)) return leave("parent-moved", "parentId");
        if (day.date === null)
          return stored
            ? leave("parent-not-carried", "date")
            : "date-unreadable";
        const date = dateOf(dayOf(day.date) + shift);
        const put = days.put(day, row.id, row.id, { date });
        parent = {
          ...put,
          eventId: row.id,
          date: stored?.edited.has("date") ? stored.date : date,
        };
        return put.outcome;
      })();
      dayOutcomes.set(day, outcome);
      day.sections
        .flatMap((entry, place) => {
          const section = sectionRow(entry);
          if (section === undefined)
            ctx.listedMissing.push(missing("sections", day.id, place));
          return section === undefined || sectionOutcomes.has(section)
            ? []
            : [{ section, place }];
        })
        .sort((a, b) =>
          a.section.itemNumber === b.section.itemNumber
            ? a.place - b.place
            : a.section.itemNumber - b.section.itemNumber,
        )
        .forEach(({ section }) => {
          if (sectionOutcomes.has(section)) return;
          planSection(
            section,
            parent,
            row === null
              ? null
              : {
                  row,
                  localStart: Math.floor((local % DAY) / MINUTE),
                },
            offset,
          );
        });
    }
  }
  for (const day of old.days)
    if (!dayOutcomes.has(day)) dayOutcomes.set(day, "listed-nowhere");
  for (const section of old.sections)
    if (!sectionOutcomes.has(section)) {
      sectionOutcomes.set(section, "listed-nowhere");
      refer(section, section.moderators, null, new Map(), [], moderatorUses);
    }
  for (const talk of old.talks)
    if (!talkOutcomes.has(talk)) {
      talkOutcomes.set(talk, "listed-nowhere");
      refer(talk, talk.speakers, null, new Map(), [], speakerUses);
    }

  // The import made every programme row of a carried event of the export.
  const inSource = new Set(
    ctx.events.flatMap((e) => {
      const found = eventOf(e.id);
      return "row" in found ? found.row.id : [];
    }),
  );
  const lost = (
    target: Target,
    rows: readonly Child[],
    under: ReadonlySet<string>,
  ) => {
    const here = rows.filter((r) => under.has(r.parentId));
    for (const r of here)
      if (r.active && r.made && !wanted.has(r.id))
        noLongerNamed.push({ target, link: r.id });
    // What hangs under a named row is named by that row.
    return new Set(here.filter((r) => wanted.has(r.id)).map((r) => r.id));
  };
  const namedDays = lost("programme_days", state.days, inSource);
  const namedSections = lost("programme_sections", state.sections, namedDays);
  const namedTalks = lost("programme_talks", state.talks, namedSections);
  lost("programme_section_moderators", state.moderators, namedSections);
  lost("programme_talk_speakers", state.speakers, namedTalks);

  return {
    days: days.made,
    dayChanges: days.changes,
    sections: sections.made,
    sectionChanges: sections.changes,
    talks: talks.made,
    talkChanges: talks.changes,
    moderators,
    speakers,
    eventIds,
    dayOutcomes: dayOutcomes as ProgrammesPlan["dayOutcomes"],
    sectionOutcomes: sectionOutcomes as ProgrammesPlan["sectionOutcomes"],
    talkOutcomes: talkOutcomes as ProgrammesPlan["talkOutcomes"],
    moved,
    startsTaken,
    endsLeftOut,
    partnersUnknown,
    moderatorUses,
    speakerUses,
  };
}

/** Programme files, photo reports and posters. */
function planFiles(ctx: Context) {
  const { old, state, eventOf, newId, noLongerNamed, kept } = ctx;
  type FileRefused = (typeof FILE_REFUSED)[number];
  type FileUse = Use<FileRefused>;
  const stored = (address: string) => {
    const file = state.files.get(address);
    if (file === undefined) return { refused: "file-missing" as const };
    if (file.held === null) return { refused: "file-gone" as const };
    return { fileId: file.fileId, mimeType: file.held.mimeType };
  };
  const inSource = new Set<string>();

  /** The links of one table: `event_programme_files` or `event_photos`. */
  const linker = (
    name: "programmeFiles" | "photos",
    accepts: (mimeType: string) => FileRefused | null,
  ) => {
    const made: NewFileLink[] = [];
    const wanted = new Set<string>();
    const linksOf = groupBy(state[name], (l) => l.eventId);
    const own = new Map<string, Map<string, string>>();
    const last = new Map<string, number>();
    return {
      made,
      wanted,
      put: (
        eventId: string,
        address: string,
      ): { outcome: Outcome<FileRefused>; id?: string; mimeType?: string } => {
        const file = stored(address);
        if ("refused" in file) return { outcome: file.refused! };
        const refused = accepts(file.mimeType);
        if (refused !== null) return { outcome: refused };
        const held = linksOf.get(eventId) ?? [];
        const before = held.find((l) => l.fileId === file.fileId);
        if (before !== undefined) {
          wanted.add(before.id);
          return { outcome: "carried", id: before.id, mimeType: file.mimeType };
        }
        const links = own.get(eventId) ?? new Map<string, string>();
        own.set(eventId, links);
        const twin = links.get(file.fileId);
        if (twin !== undefined)
          return { outcome: "same-link", id: twin, mimeType: file.mimeType };
        if (state.madeFileLinks[name].has(pair(eventId, file.fileId)))
          return { outcome: "taken-away" };
        const position =
          last.get(eventId) ??
          nextPosition(held, FIRST_PROGRAMME_FILE_POSITION);
        last.set(eventId, position + 1);
        const id = newId();
        links.set(file.fileId, id);
        made.push({ id, eventId, fileId: file.fileId, position });
        return { outcome: "created", id, mimeType: file.mimeType };
      },
      lost: (target: Target) => {
        for (const l of state[name])
          if (
            inSource.has(l.eventId) &&
            state.madeFileLinks[name].has(pair(l.eventId, l.fileId)) &&
            !wanted.has(l.id)
          )
            noLongerNamed.push({ target, link: l.id });
      },
    };
  };
  // The event page offers the first file as a link that opens it, so a picture
  // serves as well as a PDF; no browser shows any other type.
  const files = linker("programmeFiles", (mime) =>
    mime === PDF || mime === WEBP ? null : "not-a-programme",
  );
  // Decision 4 of the lead, 2026-12-30: HEIC photos are linked too.
  const photos = linker("photos", (mime) =>
    mime.startsWith("image/") ? null : "not-a-picture",
  );

  const fileUses: FileUse[] = [];
  const fileCellUses: FileUse[] = [];
  const photoUses: FileUse[] = [];
  const posterUses: ProgrammesPlan["posterUses"][number][] = [];
  const pictures = new Set<string>();
  const posters: ProgrammesPlan["posters"][number][] = [];

  const listing = new Map<string, { eventId: string; place: number }>();
  const known = new Set(old.files.map((f) => f.id));
  for (const e of ctx.events)
    e.files.forEach((entry, place) => {
      if (!known.has(entry))
        ctx.listedMissing.push(missing("files", e.id, place));
      if (!listing.has(entry)) listing.set(entry, { eventId: e.id, place });
    });
  const eventIdOf = (f: OldProgrammes["files"][number]) =>
    f.eventId || (listing.get(f.id)?.eventId ?? "");
  const rowsOf = groupBy([...old.files].sort(byId), eventIdOf);
  const recordingsOf = groupBy(state.recordings, (r) => r.eventId);

  const planRows = (
    eventId: string,
    rows: readonly (typeof old.files)[number][],
  ) => {
    const found = eventOf(eventId);
    const place = (f: (typeof rows)[number]) =>
      listing.get(f.id)?.place ?? Infinity;
    const compare = (a: number, b: number) => (a === b ? 0 : a - b);
    for (const f of [...rows].sort(
      (a, b) => compare(a.order, b.order) || compare(place(a), place(b)),
    )) {
      const outcome = ((): Outcome<FileRefused> => {
        const before = state.carried.programmeFiles.get(traceKey(f));
        if (before !== undefined) {
          const link = state.programmeFiles.find(
            (l) => l.id === before.targetId,
          );
          if (link === undefined) return "taken-away";
          files.wanted.add(link.id);
          const file = f.address === undefined ? null : stored(f.address);
          // An editor, or the source, put another file in its place.
          if (
            ctx.touched.programmeFiles.includes(f) &&
            (file === null || "refused" in file || file.fileId !== link.fileId)
          )
            kept.push({
              target: "event_programme_files",
              id: link.id,
              fields: ["fileId"],
            });
          return "carried";
        }
        if (eventId === "") return "names-nothing";
        if ("refused" in found) return found.refused;
        if (f.address === undefined) return "no-address";
        const put = files.put(found.row.id, f.address);
        if (put.id !== undefined) ctx.trace("programmeFiles", f, put.id);
        if (put.mimeType === WEBP) pictures.add(eventId);
        return put.outcome;
      })();
      fileUses.push({ system: f.system, owner: f.id, entry: "1", outcome });
    }
  };
  const planned = new Set<string>();
  for (const e of ctx.events) {
    const found = eventOf(e.id);
    if ("row" in found) inSource.add(found.row.id);
    const rows = rowsOf.get(e.id) ?? [];
    planRows(e.id, rows);
    planned.add(e.id);
    const inRows = new Set(rows.map((f) => f.address));
    const each = <R extends string>(
      addresses: readonly string[],
      uses: Use<R>[],
      put: (address: string, eventId: string) => Outcome<R | NoEvent>,
    ) =>
      addresses.forEach((address, place) =>
        uses.push({
          system: e.system,
          owner: e.id,
          entry: String(place + 1),
          outcome: ("refused" in found
            ? found.refused
            : put(address, found.row.id)) as Outcome<R>,
        }),
      );
    each<FileRefused>(e.programmeFile, fileCellUses, (address, eventId) => {
      if (inRows.has(address)) return "same-link";
      const put = files.put(eventId, address);
      if (put.mimeType === WEBP) pictures.add(e.id);
      return put.outcome;
    });
    each<FileRefused>(
      e.photos,
      photoUses,
      (address, eventId) => photos.put(eventId, address).outcome,
    );
    each<(typeof POSTER_REFUSED)[number]>(
      e.poster.slice(0, 1),
      posterUses,
      (address, eventId) => {
        const recording = (recordingsOf.get(eventId) ?? []).find(
          (r) => r.made && r.active,
        );
        if (recording === undefined) return "no-recording";
        const file = stored(address);
        if (recording.posterFileId !== null)
          return "fileId" in file && file.fileId === recording.posterFileId
            ? "carried"
            : "own-poster";
        if (recording.hadPoster) return "taken-away";
        if (recording.posterRef !== null) return "own-poster";
        if ("refused" in file) return file.refused!;
        if (file.mimeType !== WEBP) return "not-a-picture";
        posters.push({
          recordingId: recording.id,
          eventId,
          fileId: file.fileId,
        });
        return "created";
      },
    );
  }
  for (const [eventId, rows] of rowsOf)
    if (!planned.has(eventId)) planRows(eventId, rows);
  files.lost("event_programme_files");
  photos.lost("event_photos");

  return {
    programmeFiles: files.made,
    photos: photos.made,
    posters,
    fileUses,
    fileCellUses,
    pictures: [...pictures].sort(byCodeUnit),
    photoUses,
    posterUses,
  };
}
