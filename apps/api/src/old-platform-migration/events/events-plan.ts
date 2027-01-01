import {
  ProjectOrganisationNoteSchema,
  slugifyTaxonomyTitle,
  taxonomySlugCandidate,
  type StreamProvider,
} from "@ds/schemas";

import { sourceChanges, type Authorship } from "../row-history.js";
import { domainKey } from "../cleansing/reference-level.js";
import { comparisonKey } from "../cleansing/value-rules.js";
import { groupBy, isEmpty } from "../count-by.js";
import { ImportRefusal } from "../import-run.js";
import { byCodeUnit } from "../people/source-records.js";
import { staysFirst } from "../projects/joined-partners.js";
import {
  linkPartnership,
  mainLink,
  partnershipOf,
  type LinkPartnership,
  type PartnershipLevelRow,
} from "../projects/partnership-level.js";
import {
  linkRowFinder,
  partnerFinder,
  type OldPartnerLink,
  type OldProject,
} from "../projects/project-records.js";
import {
  touchedRecords,
  traceKey,
  type Carried,
  type SourceRecordKey,
} from "../source-traces.js";
import {
  titleKey,
  titleRefused,
  valueOf,
  TITLE_REFUSED,
  type OldValue,
} from "../source-values.js";
import {
  DAY_MINUTES,
  OLD_KINDS,
  RECORDING_REFUSED,
  type OldEvent,
  type OldEvents,
  type OldKind,
} from "./event-records.js";
import {
  videoFingerprint,
  type EventTables,
  type KnownRecording,
} from "./event-tables.js";

export type ParticipationFormat = "online" | "offline" | "hybrid";

interface StoredRow extends Authorship {
  readonly id: string;
}
export interface EventValues {
  readonly title: string;
  readonly school: string;
  readonly startsAt: Date;
  readonly durationMin: number;
  readonly description: string;
  readonly venue: string | null;
  readonly participationFormat: ParticipationFormat;
  readonly kindId: string;
}
export interface EventState extends StoredRow, EventValues {
  readonly slug: string;
  readonly version: number;
  readonly state: string;
  readonly audience: "doctors" | "experts";
  readonly retired: boolean;
}
export interface KindRow extends OldKind {
  readonly id: string;
  readonly allowedFormats: readonly ParticipationFormat[];
  readonly status: "draft" | "published" | "retired";
}
export interface OrganisationRow {
  readonly id: string;
  readonly retired: boolean;
  /** The slugs of the roles it holds. */
  readonly roles: ReadonlySet<string>;
}
export interface ProjectRow {
  readonly id: string;
  readonly title: string;
  readonly retired: boolean;
}
/** A stored link of an event, a retired one too. */
interface StoredLink extends StoredRow {
  readonly eventId: string;
  readonly active: boolean;
}
export interface ProjectLinkState extends StoredLink {
  readonly projectId: string;
}
type LevelValues = LinkPartnership["values"];
export interface OrganisationLinkState extends StoredLink, LevelValues {
  readonly organisationId: string;
  readonly version: number;
  readonly isPrimary: boolean;
}
export interface SpecialtyLinkState extends StoredLink {
  readonly specialtyId: string;
  readonly isPrimary: boolean;
  readonly position: number;
}
export interface RecordingValues {
  readonly provider: StreamProvider;
  readonly embedRef: string;
  readonly durationSec: number | null;
  readonly status: "draft" | "published";
}
export interface RecordingState
  extends StoredLink, Omit<RecordingValues, "status"> {
  readonly kind: "edited" | "raw";
  readonly status: "draft" | "published" | "retired";
  readonly version: number;
  readonly firstPublishedAt: Date | null;
}

/** An old title → the row of the reference book; null while nobody has decided. */
export type ValueBook = ReadonlyMap<string, string | null>;

export interface DsState {
  readonly events: readonly EventState[];
  readonly kinds: readonly KindRow[];
  readonly projects: readonly ProjectRow[];
  readonly organisations: readonly OrganisationRow[];
  readonly levels: readonly PartnershipLevelRow[];
  /** By the old title. «Другое» is no specialty of an event and is null here. */
  readonly specialties: ValueBook;
  readonly associations: ValueBook;
  /** By the key of the old title, for a spelling the cleansing has not seen. */
  readonly associationKeys: ValueBook;
  /** Of the events earlier runs carried. */
  readonly projectLinks: readonly ProjectLinkState[];
  readonly organisationLinks: readonly OrganisationLinkState[];
  readonly specialtyLinks: readonly SpecialtyLinkState[];
  readonly recordings: readonly RecordingState[];
  /** What earlier runs carried, by `traceKey`. */
  readonly carried: Readonly<
    Record<
      | "events"
      | "projects"
      | "organisations"
      | "eventOrganisations"
      | "projectOrganisations",
      ReadonlyMap<string, Carried>
    >
  >;
}

/** An event the run makes, changes, or adds a row to. */
export interface EventTarget {
  readonly record: OldEvent;
  /** Null: a new row, made of `values`. */
  readonly held: EventState | null;
  readonly values: EventValues;
  readonly kind: OldKind;
  readonly state: "in_archive" | "hidden";
  readonly slug: string;
  /** The changes of a stored row. */
  readonly patch: Partial<EventValues> & {
    readonly state?: "in_archive" | "hidden";
  };
}
export interface NewLink {
  readonly event: EventTarget;
}
export interface NewProjectLink extends NewLink {
  readonly projectId: string;
}
export interface NewOrganisationLink extends NewLink, LevelValues {
  readonly organisationId: string;
  readonly role: Role;
  readonly isPrimary: boolean;
  readonly createdAt: Date | null;
  readonly updatedAt: Date | null;
}
export interface NewSpecialtyLink extends NewLink {
  readonly specialtyId: string;
  readonly isPrimary: boolean;
  readonly position: number;
}
export interface RecordingTarget extends NewLink {
  readonly held: RecordingState | null;
  readonly values: RecordingValues;
  readonly patch: Partial<RecordingValues>;
  /** The end of the event: when a recording it publishes was first public. */
  readonly publishedAt: Date;
}
export type Role = "investor" | "professional-association";

export const EVENT_REFUSED = [
  ...TITLE_REFUSED,
  "start-unreadable",
  /** Of the rows only Directual has. */
  "unused-draft",
  "start-1970",
  /** An earlier run carried the row of Bubble, and Bubble has deleted it since. */
  "gone-from-bubble",
] as const;
export type EventRefused = (typeof EVENT_REFUSED)[number];
export type EventOutcome =
  | "created"
  | "carried"
  /** A Directual row that repeats an event of Bubble: only its crosswalk row. */
  | "repeats"
  | EventRefused;

export const PROJECT_LINK_REFUSED = [
  "event-not-carried",
  "event-retired",
  "project-not-carried",
  "project-retired",
] as const;
export const PARTNER_LINK_REFUSED = [
  "link-missing",
  "event-not-carried",
  "event-retired",
  "not-confirmed",
  "partner-unknown",
  "partner-not-carried",
  "organisation-retired",
  "role-not-held",
  "label-too-long",
] as const;
export const ASSOCIATION_REFUSED = [
  "event-not-carried",
  "event-retired",
  /** The name waits for a reviewer. */
  "not-matched",
  "organisation-retired",
  "role-not-held",
] as const;
export const SPECIALTY_REFUSED = [
  "event-not-carried",
  "event-retired",
  /** An editor gave the event to experts; it has no specialties there. */
  "audience-changed",
  "not-matched",
] as const;
export const RECORDING_NOT_STORED = [
  "event-not-carried",
  "event-retired",
  ...RECORDING_REFUSED,
  /** An editor attached a recording of the same kind. */
  "place-taken",
] as const;
type LinkOutcome<Refused extends string> =
  "created" | "same-link" | "carried" | Refused;

export type LengthSource =
  "duration" | "same-day" | "several-days" | "recording" | "usual";
export type HiddenBecause =
  | "no-recording"
  | "recording-does-not-play"
  | "recording-not-checked"
  | "not-archived"
  | "only-in-directual"
  | "start-1970";

interface Use<Refused extends string> {
  /** The system whose list names it. */
  readonly system: OldEvent["system"];
  readonly eventId: string;
  /** The id or the place of the entry in its list; never a title. */
  readonly entry: string;
  readonly outcome: LinkOutcome<Refused>;
}
export interface KeptRow {
  readonly target: "events" | "event_organisations" | "event_recordings";
  readonly id: string;
  readonly fields: readonly string[];
}

export interface EventsPlan {
  readonly old: OldEvents;
  /** Kinds an event needs and the book does not hold. */
  readonly newKinds: readonly KindRow[];
  readonly events: readonly EventTarget[];
  readonly projectLinks: readonly NewProjectLink[];
  readonly organisationLinks: readonly NewOrganisationLink[];
  readonly organisationLinkChanges: readonly {
    readonly held: OrganisationLinkState;
    readonly patch: Partial<LevelValues>;
  }[];
  readonly specialtyLinks: readonly NewSpecialtyLink[];
  readonly recordings: readonly RecordingTarget[];
  readonly eventTraces: readonly {
    readonly record: OldEvent;
    readonly event: EventTarget;
  }[];
  readonly linkTraces: readonly {
    readonly record: OldPartnerLink;
    readonly link: OrganisationLinkState | NewOrganisationLink;
  }[];
  readonly touched: Readonly<
    Record<"events" | "links", readonly SourceRecordKey[]>
  >;
  /** One per old event. */
  readonly outcomes: ReadonlyMap<OldEvent, EventOutcome>;
  /** The row of every carried old event, a new one included. */
  readonly eventOf: ReadonlyMap<OldEvent, EventTarget>;
  readonly lengths: ReadonlyMap<OldEvent, LengthSource>;
  readonly startsFromTable: ReadonlySet<OldEvent>;
  readonly hidden: ReadonlyMap<OldEvent, HiddenBecause>;
  /** Events whose kind does not allow their format: they take the usual kind of the format. */
  readonly kindsReplaced: readonly OldEvent[];
  readonly projectUses: readonly Use<(typeof PROJECT_LINK_REFUSED)[number]>[];
  readonly partnerUses: readonly (Use<(typeof PARTNER_LINK_REFUSED)[number]> & {
    readonly record: OldPartnerLink | undefined;
    readonly partnership?: LinkPartnership["kind"];
  })[];
  readonly associationUses: readonly Use<
    (typeof ASSOCIATION_REFUSED)[number]
  >[];
  readonly specialtyUses: readonly Use<(typeof SPECIALTY_REFUSED)[number]>[];
  readonly recordingUses: readonly Use<(typeof RECORDING_NOT_STORED)[number]>[];
  readonly kept: readonly KeptRow[];
  /** Active links the import made and the source no longer names. */
  readonly noLongerNamed: readonly {
    readonly target:
      "event_projects" | "event_organisations" | "event_specialties";
    readonly link: string;
  }[];
  /** Old events with the title and the start of an event of DS's own. */
  readonly sameInDs: readonly {
    readonly event: OldEvent;
    readonly inDs: readonly EventState[];
  }[];
}

const NO_PROJECT_SCHOOL = "Doctor.School";
/** The most frequent length and kind of a format (lead decisions, 2026-12-29). */
const USUAL = {
  online: { minutes: 90, kind: OLD_KINDS["вебинар"] },
  offline: { minutes: 480, kind: OLD_KINDS["практическая школа"] },
} as const;
/** What a kind made by the import allows. */
const NEW_KIND_FORMATS = ["online", "offline", "hybrid"] as const;
const MINUTE = 60_000;

const time = (d: Date | null) => d?.getTime() ?? 0;
const byId = (a: SourceRecordKey, b: SourceRecordKey) =>
  byCodeUnit(traceKey(a), traceKey(b));
const from1970 = (d: Date) => d.getUTCFullYear() <= 1970;
const formatOf = (e: OldEvent) => e.format ?? "online";

/** Decision 2 of the lead, 2026-12-29: the first that applies. */
export function oldLength(
  e: Pick<OldEvent, "duration" | "startsAt" | "endsAt" | "format">,
  recordingSec: number | null,
): { readonly minutes: number; readonly source: LengthSource } {
  if (e.duration !== null) return { minutes: e.duration, source: "duration" };
  if (e.startsAt !== null && e.endsAt !== null) {
    const span = (e.endsAt.getTime() - e.startsAt.getTime()) / MINUTE;
    if (span > 0 && span <= DAY_MINUTES)
      return { minutes: span, source: "same-day" };
    if (span > DAY_MINUTES && span % DAY_MINUTES > 0)
      return { minutes: span % DAY_MINUTES, source: "several-days" };
  }
  if (recordingSec !== null)
    return {
      minutes: Math.max(1, Math.round(recordingSec / 60)),
      source: "recording",
    };
  return { minutes: USUAL[e.format ?? "online"].minutes, source: "usual" };
}

/**
 * The line of the table that speaks of the video the event has now. A line that
 * measured another video says nothing of this one.
 */
function knownRecording(
  { id, recording }: OldEvent,
  tables: EventTables,
): KnownRecording | undefined {
  const line = tables.recordings.get(id);
  return recording?.embedRef !== undefined &&
    line?.video === videoFingerprint(recording.provider, recording.embedRef)
    ? line
    : undefined;
}

/** The import needs the rows of `old-platform:projects`. */
function assertProjectsCarried(old: OldEvents, { carried }: DsState): void {
  const missing = <R extends SourceRecordKey & { readonly title: OldValue }>(
    rows: readonly R[],
    of: ReadonlyMap<string, Carried>,
  ) =>
    rows.filter((r) => r.title.value !== null && !of.has(traceKey(r))).length;
  const partners = missing(old.projects.partners, carried.organisations);
  const projects = missing(old.projects.projects, carried.projects);
  if (partners + projects > 0)
    throw new ImportRefusal(
      `${partners} old partner(s) and ${projects} old project(s) are not carried yet: run old-platform:projects first`,
    );
}

/**
 * The old events with their projects, partners, associations, specialties and
 * recordings + the DS state → the rows to make and to change. Pure; the result
 * does not depend on the order of the raw rows. `./README.md` holds the rules.
 */
export function planEvents(
  old: OldEvents,
  state: DsState,
  tables: EventTables,
): EventsPlan {
  assertProjectsCarried(old, state);
  if (state.specialties.size === 0)
    throw new ImportRefusal(
      "no old specialty is matched to the book yet: run old-platform:cleanse first",
    );
  const kept: KeptRow[] = [];
  const noLongerNamed: EventsPlan["noLongerNamed"][number][] = [];
  const events = [...old.events].sort(byId);
  const stored = new Map(state.events.map((e) => [e.id, e]));
  const heldOf = (r: SourceRecordKey) => {
    const before = state.carried.events.get(traceKey(r));
    return before === undefined ? null : stored.get(before.targetId)!;
  };
  const touchedEvents = touchedRecords(events, state.carried.events);
  const isTouched = new Set<SourceRecordKey>(touchedEvents);

  const { outcomes, repeats, repeatOf } = classify(old, events, state);
  const isCarried = (e: OldEvent) => {
    const o = outcomes.get(e);
    return o === "created" || (o === "carried" && !repeats.has(e));
  };
  const carriedEvents = events.filter(isCarried);

  const kinds = kindPicker(state.kinds);
  const slugs = slugMaker(state.events);
  const projects = projectsOfEvents(old, state);
  const recordingsOf = groupBy(state.recordings, (r) => r.eventId);

  const eventOf = new Map<OldEvent, EventTarget>();
  const lengths = new Map<OldEvent, LengthSource>();
  const startsFromTable = new Set<OldEvent>();
  const hidden = new Map<OldEvent, HiddenBecause>();
  const kindsReplaced: OldEvent[] = [];
  const recordings: RecordingTarget[] = [];
  const recordingUses: EventsPlan["recordingUses"][number][] = [];

  for (const record of carriedEvents) {
    const held = heldOf(record);
    const known = knownRecording(record, tables);
    const recording = planRecording({
      record,
      held,
      playable: known?.playable,
      durationSec: known?.durationSec ?? null,
      stored: held === null ? [] : (recordingsOf.get(held.id) ?? []),
      touched: isTouched.has(record),
      kept,
    });
    const length = oldLength(
      record,
      recording.keptSec ??
        (recording.ownVideo ? null : (known?.durationSec ?? null)),
    );
    lengths.set(record, length.source);
    const settled = tables.starts.get(record.id);
    if (settled !== undefined) startsFromTable.add(record);
    const picked = kinds.pick(record);
    if (picked.replaced) kindsReplaced.push(record);
    const values: EventValues = {
      title: record.title.value ?? held!.title,
      school: projects.schoolOf(record),
      startsAt: settled ?? record.startsAt ?? held!.startsAt,
      durationMin: length.minutes,
      description: record.description.value ?? "",
      venue: record.venue.value,
      participationFormat: formatOf(record),
      kindId: picked.kind.id,
    };
    const publishedAt = new Date(
      values.startsAt.getTime() + values.durationMin * MINUTE,
    );

    if (record.recording !== null)
      recordingUses.push({
        system: record.system,
        eventId: record.id,
        entry: record.id,
        outcome: recording.outcome!,
      });

    const because: HiddenBecause | null =
      record.system === "directual"
        ? "only-in-directual"
        : from1970(values.startsAt)
          ? "start-1970"
          : !recording.published
            ? recording.row === null
              ? "no-recording"
              : known === undefined
                ? "recording-not-checked"
                : "recording-does-not-play"
            : !record.archived
              ? "not-archived"
              : null;
    if (because !== null) hidden.set(record, because);
    const lifecycle = because === null ? "in_archive" : "hidden";

    let patch: EventTarget["patch"] = {};
    if (held !== null && !held.retired) {
      const touched = isTouched.has(record);
      const description = valueOf(record.description);
      const venue = valueOf(record.venue);
      const changes = sourceChanges<EventValues & { state: string }>(
        held as EventState,
        true,
        {
          // Both follow the committed tables as well as the export.
          startsAt: values.startsAt,
          // Nothing says how long the video is that an editor put there.
          ...(recording.ownVideo && length.source === "usual"
            ? {}
            : { durationMin: values.durationMin }),
          ...(touched
            ? {
                ...(record.title.value === null ? {} : { title: values.title }),
                school: values.school,
                ...(description === undefined
                  ? {}
                  : { description: values.description }),
                ...(venue === undefined ? {} : { venue: values.venue }),
                participationFormat: values.participationFormat,
                kindId: values.kindId,
              }
            : {}),
          ...(touched || recording.moved ? { state: lifecycle } : {}),
        },
      );
      patch = changes.patch as EventTarget["patch"];
      if (touched && changes.kept.length > 0)
        kept.push({ target: "events", id: held.id, fields: changes.kept });
    }
    const target: EventTarget = {
      record,
      held,
      values,
      kind: picked.kind,
      state: lifecycle,
      slug: held?.slug ?? slugs(record),
      patch,
    };
    eventOf.set(record, target);
    if (
      recording.row !== null &&
      (recording.row.held === null || !isEmpty(recording.row.patch))
    )
      recordings.push({ ...recording.row, event: target, publishedAt });
  }
  for (const e of events)
    if (e.recording !== null && !eventOf.has(e))
      recordingUses.push({
        system: e.system,
        eventId: e.id,
        entry: e.id,
        outcome: "event-not-carried",
      });

  const projectLinks = planProjectLinks(
    projects.entries,
    eventOf,
    state,
    noLongerNamed,
  );
  const organisationLinks = planOrganisationLinks(
    old,
    events,
    eventOf,
    state,
    kept,
    noLongerNamed,
  );
  const specialtyLinks = planSpecialties(events, eventOf, state, noLongerNamed);

  const own = new Set(
    [...state.carried.events.values()].map((c) => c.targetId),
  );
  const startKey = (title: string, at: Date) =>
    `${titleKey(title)} ${at.getTime()}`;
  const inDs = groupBy(
    state.events
      .filter((e) => !own.has(e.id) && !e.retired)
      .sort((a, b) => byCodeUnit(a.id, b.id)),
    (e) => startKey(e.title, e.startsAt),
  );

  return {
    old,
    newKinds: kinds.made(),
    events: [...eventOf.values()].filter(
      (t) => t.held === null || !isEmpty(t.patch),
    ),
    projectLinks: projectLinks.made,
    organisationLinks: organisationLinks.made,
    organisationLinkChanges: organisationLinks.changes,
    specialtyLinks: specialtyLinks.made,
    recordings,
    eventTraces: events.flatMap((record) => {
      if (state.carried.events.has(traceKey(record))) return [];
      const event = eventOf.get(repeatOf.get(record) ?? record);
      return event === undefined ? [] : [{ record, event }];
    }),
    linkTraces: organisationLinks.traces,
    touched: { events: touchedEvents, links: organisationLinks.touched },
    outcomes,
    eventOf,
    lengths,
    startsFromTable,
    hidden,
    kindsReplaced,
    projectUses: projectLinks.uses,
    partnerUses: organisationLinks.partnerUses,
    associationUses: organisationLinks.associationUses,
    specialtyUses: specialtyLinks.uses,
    recordingUses,
    kept,
    noLongerNamed,
    sameInDs: [...eventOf].flatMap(([event, t]) => {
      const same = inDs.get(startKey(t.values.title, t.values.startsAt));
      return same === undefined ? [] : [{ event, inDs: same }];
    }),
  };
}

/** Which old events become a DS row; register row `id` of `raw_directual.event`. */
function classify(old: OldEvents, events: readonly OldEvent[], state: DsState) {
  const key = (e: OldEvent) => `${e.titleKey} ${e.startsAt?.getTime()}`;
  const targetOf = (e: OldEvent) =>
    state.carried.events.get(traceKey(e))?.targetId;
  const refused = (e: OldEvent): EventRefused | null => {
    if (
      e.system === "directual" &&
      state.carried.events.has(
        traceKey({ system: "bubble", entity: "events", id: e.id }),
      )
    )
      return "gone-from-bubble";
    const title = titleRefused(e.title);
    if (title !== null) return title;
    if (e.system === "directual" && e.draft && !old.registered.has(e.id))
      return "unused-draft";
    if (e.startsAt === null) return "start-unreadable";
    return e.system === "directual" && from1970(e.startsAt)
      ? "start-1970"
      : null;
  };
  const bubble = events.filter((e) => e.system === "bubble");
  const byKey = groupBy(
    bubble.filter((e) => refused(e) === null),
    key,
  );
  const byTarget = new Map(bubble.map((e) => [targetOf(e), e]));
  const madeByBubble = new Set(
    [...state.carried.events].flatMap(([key, c]) =>
      key.startsWith("bubble:") ? c.targetId : [],
    ),
  );
  /** Directual rows that share the event of a Bubble row, one gone from the export too. */
  const repeats = new Set<OldEvent>();
  const outcomes = new Map<OldEvent, EventOutcome>();
  const repeatOf = new Map<OldEvent, OldEvent>();
  for (const e of events) {
    const target = targetOf(e);
    const reason = refused(e);
    if (e.system === "directual") {
      // Once carried, the crosswalk says what the row repeats: the title and
      // the start of either system may have changed since.
      const twins =
        target !== undefined
          ? [byTarget.get(target)].flatMap((twin) => twin ?? [])
          : reason === null
            ? (byKey.get(key(e)) ?? [])
            : [];
      if (twins.length === 1) repeatOf.set(e, twins[0]!);
      if (twins.length === 1 || madeByBubble.has(target ?? "")) repeats.add(e);
    }
    outcomes.set(
      e,
      target !== undefined
        ? "carried"
        : (reason ?? (repeatOf.has(e) ? "repeats" : "created")),
    );
  }
  return { outcomes, repeats, repeatOf };
}

/** The kinds of the book, and the ones it lacks. */
function kindPicker(rows: readonly KindRow[]) {
  const made = new Map<string, KindRow>();
  const key = (title: string) => comparisonKey(title).value;
  const find = (kind: OldKind): KindRow => {
    const row =
      rows.find((r) => r.slug === kind.slug) ??
      rows.find((r) => key(r.title) === key(kind.title));
    if (row !== undefined) {
      if (row.status !== "published")
        throw new ImportRefusal(
          `the event kind «${kind.slug}» is ${row.status}: an event cannot take it`,
        );
      return row;
    }
    const fresh = made.get(kind.slug) ?? {
      ...kind,
      id: kind.slug,
      allowedFormats: NEW_KIND_FORMATS,
      status: "published" as const,
    };
    made.set(kind.slug, fresh);
    return fresh;
  };
  return {
    made: () => [...made.values()].sort((a, b) => byCodeUnit(a.slug, b.slug)),
    pick: (e: OldEvent) => {
      const format = formatOf(e);
      const own = find(e.kind);
      if (own.allowedFormats.includes(format))
        return { kind: own, replaced: false };
      const usual = find(USUAL[format].kind);
      if (!usual.allowedFormats.includes(format))
        throw new ImportRefusal(
          `the event kind «${usual.slug}» does not allow the format ${format}`,
        );
      return { kind: usual, replaced: true };
    },
  };
}

/** `legacy-` and the old code; a taken one gets the next number. */
function slugMaker(events: readonly EventState[]) {
  const taken = new Set(events.map((e) => e.slug));
  return (e: OldEvent): string => {
    const base = slugifyTaxonomyTitle(`legacy-${e.slugText}`);
    for (let attempt = 1; ; attempt += 1) {
      const slug = taxonomySlugCandidate(base, attempt);
      if (taken.has(slug)) continue;
      taken.add(slug);
      return slug;
    }
  };
}

/** The entries «this event belongs to this project», and the series text of an event. */
function projectsOfEvents(old: OldEvents, state: DsState) {
  const rows = new Map(state.projects.map((p) => [p.id, p]));
  const oldProject = new Map(old.projects.projects.map((p) => [p.id, p]));
  const entries = [
    ...old.projectEntries.map((e) => ({ ...e, system: "bubble" as const })),
    ...old.events.flatMap((e) =>
      e.system === "directual" && e.namedProject !== ""
        ? [{ projectId: e.namedProject, eventId: e.id, system: e.system }]
        : [],
    ),
  ]
    .sort(
      (a, b) =>
        byCodeUnit(a.eventId, b.eventId) ||
        byCodeUnit(a.projectId, b.projectId),
    )
    .map((entry) => {
      const project = oldProject.get(entry.projectId);
      const row =
        project &&
        rows.get(state.carried.projects.get(traceKey(project))?.targetId ?? "");
      return { ...entry, project, row };
    });
  const ofEvent = groupBy(entries, (e) => e.eventId);
  const oldest = (a: OldProject, b: OldProject) =>
    time(a.createdAt) - time(b.createdAt) || byId(a, b);
  return {
    entries,
    /** Decision 6 of the lead, 2026-12-29. */
    schoolOf: (e: OldEvent): string => {
      const own = (ofEvent.get(e.id) ?? [])
        .flatMap(({ project, row }) =>
          project && row ? [{ project, row }] : [],
        )
        .sort((a, b) => oldest(a.project, b.project));
      const named = own.find(
        ({ project }) => project.titleKey === titleKey(e.namedProject),
      );
      return (named ?? own[0])?.row.title ?? NO_PROJECT_SCHOOL;
    },
  };
}

type ProjectEntry = ReturnType<typeof projectsOfEvents>["entries"][number];

/** Why no link of the event is written, whatever the link is. */
const eventRefused = (t: EventTarget | undefined) =>
  t === undefined
    ? ("event-not-carried" as const)
    : t.held?.retired
      ? ("event-retired" as const)
      : null;

function planProjectLinks(
  entries: readonly ProjectEntry[],
  eventOf: ReadonlyMap<OldEvent, EventTarget>,
  state: DsState,
  noLongerNamed: EventsPlan["noLongerNamed"][number][],
) {
  const targets = new Map([...eventOf].map(([e, t]) => [e.id, t]));
  const pair = (event: string, project: string) => `${event} ${project}`;
  const stored = new Set(
    state.projectLinks.map((l) => pair(l.eventId, l.projectId)),
  );
  const seen = new Set<string>();
  const named = new Set<string>();
  const made: NewProjectLink[] = [];
  const uses = entries.map(({ system, eventId, projectId, row }) => {
    const event = targets.get(eventId);
    const outcome = ((): EventsPlan["projectUses"][number]["outcome"] => {
      if (row !== undefined && event?.held)
        named.add(pair(event.held.id, row.id));
      const refused = eventRefused(event);
      if (refused !== null) return refused;
      if (row === undefined) return "project-not-carried";
      const key = pair(eventId, row.id);
      if (seen.has(key)) return "same-link";
      seen.add(key);
      if (event!.held !== null && stored.has(pair(event!.held.id, row.id)))
        return "carried";
      if (row.retired) return "project-retired";
      made.push({ event: event!, projectId: row.id });
      return "created";
    })();
    return { system, eventId, entry: projectId, outcome };
  });
  const inSource = new Set([...eventOf.values()].map((t) => t.held?.id));
  for (const l of state.projectLinks)
    if (
      inSource.has(l.eventId) &&
      l.active &&
      l.made &&
      !named.has(pair(l.eventId, l.projectId))
    )
      noLongerNamed.push({ target: "event_projects", link: l.id });
  return { made, uses };
}

function planOrganisationLinks(
  old: OldEvents,
  events: readonly OldEvent[],
  eventOf: ReadonlyMap<OldEvent, EventTarget>,
  state: DsState,
  kept: KeptRow[],
  noLongerNamed: EventsPlan["noLongerNamed"][number][],
) {
  const { carried } = state;
  const partnership = partnershipOf(state.levels);
  const rowOf = linkRowFinder(old.projects.links);
  const partnerOf = partnerFinder(old.projects.partners);
  const organisations = new Map(state.organisations.map((o) => [o.id, o]));
  const links = new Map(state.organisationLinks.map((l) => [l.id, l]));
  const linksOf = groupBy(state.organisationLinks, (l) => l.eventId);
  const read = (r: OldPartnerLink) => linkPartnership(partnership, r);

  const made: NewOrganisationLink[] = [];
  const changes: EventsPlan["organisationLinkChanges"][number][] = [];
  const partnerUses: EventsPlan["partnerUses"][number][] = [];
  const associationUses: EventsPlan["associationUses"][number][] = [];
  /** Where a partner row leads, one per event that lists it. */
  const leads = new Map<
    OldPartnerLink,
    { event: EventTarget; link: OrganisationLinkState | NewOrganisationLink }[]
  >();
  const listed = new Set<OldPartnerLink>();

  for (const record of events) {
    const event = eventOf.get(record);
    const held = event?.held ?? null;
    const storedLinks = held === null ? [] : (linksOf.get(held.id) ?? []);
    const byOrganisation = new Map(
      storedLinks.map((l) => [l.organisationId, l]),
    );
    const wanted = new Set<string>();
    const refusedOf = (id: string, role: Role) => {
      const row = organisations.get(id);
      if (row === undefined || row.retired) return "organisation-retired";
      return row.roles.has(role) ? null : "role-not-held";
    };

    /** The partner rows of one organisation, in the order of the list. */
    const groups = new Map<string, OldPartnerLink[]>();
    for (const entry of record.partnerLinks) {
      const link = rowOf(record, entry);
      if (link !== undefined) listed.add(link);
      const outcome = ((): EventsPlan["partnerUses"][number]["outcome"] => {
        if (link === undefined) return "link-missing";
        const refused = eventRefused(event);
        if (refused !== null) return refused;
        const partner = partnerOf(link);
        const organisationId =
          partner && carried.organisations.get(traceKey(partner))?.targetId;
        const { kind, values } = read(link);
        const before =
          organisationId === undefined
            ? undefined
            : byOrganisation.get(organisationId);
        if (before !== undefined && kind !== "not-confirmed") {
          wanted.add(before.id);
          groups.set(organisationId!, [
            ...(groups.get(organisationId!) ?? []),
            link,
          ]);
          return "carried";
        }
        // The row led to another link of this event: its partner changed.
        const led = links.get(
          carried.eventOrganisations.get(traceKey(link))?.targetId ?? "",
        );
        if (led !== undefined && led.eventId === held?.id) {
          wanted.add(led.id);
          if (led.active)
            kept.push({
              target: "event_organisations",
              id: led.id,
              fields: [kind === "not-confirmed" ? kind : "organisationId"],
            });
          return "carried";
        }
        if (kind === "not-confirmed") return kind;
        if (partner === undefined) return "partner-unknown";
        if (organisationId === undefined) return "partner-not-carried";
        const roleRefused = refusedOf(organisationId, "investor");
        if (roleRefused !== null) return roleRefused;
        if (!ProjectOrganisationNoteSchema.safeParse(values.note).success)
          return "label-too-long";
        const group = groups.get(organisationId);
        if (group !== undefined) {
          group.push(link);
          return "same-link";
        }
        groups.set(organisationId, [link]);
        return "created";
      })();
      partnerUses.push({
        system: record.system,
        eventId: record.id,
        entry,
        record: link,
        outcome,
        ...(link !== undefined &&
        (outcome === "created" || outcome === "same-link")
          ? { partnership: read(link).kind }
          : {}),
      });
    }

    let first = storedLinks.length === 0;
    for (const [organisationId, records] of groups) {
      const main = mainLink(
        staysFirst(records, (r) => partnerOf(r)?.titleKey),
        (r) => read(r).kind,
      );
      const { values } = read(main);
      const before = byOrganisation.get(organisationId);
      let link: OrganisationLinkState | NewOrganisationLink;
      if (before === undefined) {
        link = {
          event: event!,
          organisationId,
          role: "investor",
          ...values,
          isPrimary: first,
          createdAt: main.createdAt,
          updatedAt: main.updatedAt,
        };
        first = false;
        made.push(link);
      } else {
        link = before;
        if (touchedRecords(records, carried.eventOrganisations).length > 0) {
          const change = sourceChanges<LevelValues>(
            before,
            before.active,
            values,
          );
          if (!isEmpty(change.patch))
            changes.push({ held: before, patch: change.patch });
          if (change.kept.length > 0)
            kept.push({
              target: "event_organisations",
              id: before.id,
              fields: change.kept,
            });
        }
      }
      for (const r of records)
        leads.set(r, [...(leads.get(r) ?? []), { event: event!, link }]);
    }

    const associated = new Set<string>();
    record.associations.forEach((name, place) => {
      const outcome = ((): EventsPlan["associationUses"][number]["outcome"] => {
        const refused = eventRefused(event);
        if (refused !== null) return refused;
        const id =
          state.associations.get(name) ??
          state.associationKeys.get(domainKey("association", name).key) ??
          null;
        if (id === null) return "not-matched";
        const before = byOrganisation.get(id);
        if (before !== undefined) {
          wanted.add(before.id);
          return "carried";
        }
        // One organisation may be a partner and an association of the event.
        if (groups.has(id) || associated.has(id)) return "same-link";
        const roleRefused = refusedOf(id, "professional-association");
        if (roleRefused !== null) return roleRefused;
        associated.add(id);
        made.push({
          event: event!,
          organisationId: id,
          role: "professional-association",
          partnershipLevelId: null,
          note: null,
          isPrimary: false,
          createdAt: null,
          updatedAt: null,
        });
        return "created";
      })();
      associationUses.push({
        system: record.system,
        eventId: record.id,
        entry: String(place + 1),
        outcome,
      });
    });
    for (const l of storedLinks)
      if (!held?.retired && l.active && l.made && !wanted.has(l.id))
        noLongerNamed.push({ target: "event_organisations", link: l.id });
  }

  /** The link of the event the row itself names, else of the first one that lists it. */
  const ownLead = (record: OldPartnerLink) => {
    const all = leads.get(record)!;
    const named = old.linkEvent.get(record.id) ?? "";
    return (
      all.find(({ event: { record: e } }) => e.id === named) ??
      all.find(({ event: { record: e } }) => e.titleKey === titleKey(named)) ??
      all[0]!
    ).link;
  };
  const hasTrace = (r: OldPartnerLink) =>
    carried.eventOrganisations.has(traceKey(r)) ||
    carried.projectOrganisations.has(traceKey(r));
  return {
    made,
    changes,
    partnerUses,
    associationUses,
    traces: [...leads.keys()]
      .filter((r) => !hasTrace(r))
      .sort(byId)
      .map((record) => ({ record, link: ownLead(record) })),
    touched: touchedRecords([...listed].sort(byId), carried.eventOrganisations),
  };
}

function planSpecialties(
  events: readonly OldEvent[],
  eventOf: ReadonlyMap<OldEvent, EventTarget>,
  state: DsState,
  noLongerNamed: EventsPlan["noLongerNamed"][number][],
) {
  const linksOf = groupBy(state.specialtyLinks, (l) => l.eventId);
  const made: NewSpecialtyLink[] = [];
  const uses: EventsPlan["specialtyUses"][number][] = [];
  for (const record of events) {
    const event = eventOf.get(record);
    const held = event?.held ?? null;
    const stored = held === null ? [] : (linksOf.get(held.id) ?? []);
    const byBook = new Map(stored.map((l) => [l.specialtyId, l]));
    const active = stored.filter((l) => l.active);
    let primary = active.some((l) => l.isPrimary);
    let position = Math.max(-1, ...active.map((l) => l.position)) + 1;
    const seen = new Set<string>();
    record.specialties.forEach((title, place) => {
      const outcome = ((): EventsPlan["specialtyUses"][number]["outcome"] => {
        const refused = eventRefused(event);
        if (refused !== null) return refused;
        const id = state.specialties.get(title) ?? null;
        if (id === null) return "not-matched";
        if (seen.has(id)) return "same-link";
        seen.add(id);
        if (byBook.has(id)) return "carried";
        if (held !== null && held.audience !== "doctors")
          return "audience-changed";
        made.push({
          event: event!,
          specialtyId: id,
          isPrimary: !primary,
          position,
        });
        primary = true;
        position += 1;
        return "created";
      })();
      uses.push({
        system: record.system,
        eventId: record.id,
        entry: String(place + 1),
        outcome,
      });
    });
    for (const l of active)
      if (!held?.retired && l.made && !seen.has(l.specialtyId))
        noLongerNamed.push({ target: "event_specialties", link: l.id });
  }
  return { made, uses };
}

/** The recording of one old event: kind `edited`, one per event. */
function planRecording({
  record,
  held,
  playable,
  durationSec,
  stored,
  touched,
  kept,
}: {
  readonly record: OldEvent;
  readonly held: EventState | null;
  /** Undefined: the table does not hold the recording. */
  readonly playable: boolean | undefined;
  readonly durationSec: number | null;
  readonly stored: readonly RecordingState[];
  readonly touched: boolean;
  readonly kept: KeptRow[];
}): {
  /** Null: the event has none that DS can store. */
  readonly row: Omit<RecordingTarget, "event" | "publishedAt"> | null;
  readonly outcome: EventsPlan["recordingUses"][number]["outcome"] | null;
  /** The run makes it, publishes it or takes it back. */
  readonly moved: boolean;
  /** The event has a published recording after the run. */
  readonly published: boolean;
  /** The length of the stored video, when the run leaves that video as it is. */
  readonly keptSec: number | null;
  /** The stored video stays, and it is not that of the source. */
  readonly ownVideo: boolean;
} {
  const old = record.recording;
  const mine = stored.find((r) => r.made && r.kind === "edited");
  const others = stored.some((r) => r !== mine && r.status === "published");
  /** The recording of this kind the event shows now, an editor's too. */
  const shown = stored.find((r) => r.kind === "edited" && r.active);
  const isOther =
    shown !== undefined &&
    old?.embedRef !== undefined &&
    (shown.provider !== old.provider || shown.embedRef !== old.embedRef);
  const none = (
    outcome: EventsPlan["recordingUses"][number]["outcome"] | null,
  ) => ({
    row: null,
    outcome,
    moved: false,
    published: others || mine?.status === "published",
    keptSec: shown?.durationSec ?? null,
    ownVideo: isOther,
  });
  if (held?.retired) return none(old === null ? null : "event-retired");
  if (old === null || "refused" in old) {
    // The source lost the link: an editor decides about the recording.
    if (touched && mine?.active)
      kept.push({
        target: "event_recordings",
        id: mine.id,
        fields: ["embedRef"],
      });
    return none(old === null ? null : old.refused);
  }
  const values: RecordingValues = {
    provider: old.provider,
    embedRef: old.embedRef,
    durationSec,
    status: playable === true ? "published" : "draft",
  };
  if (mine === undefined) {
    if (stored.some((r) => r.kind === "edited" && r.active))
      return none("place-taken");
    return {
      row: { held: null, values, patch: {} },
      outcome: "created",
      moved: true,
      published: others || values.status === "published",
      keptSec: null,
      ownVideo: false,
    };
  }
  if (!mine.active) return none("carried");
  const { patch, kept: fields } = sourceChanges<RecordingValues>(
    mine as RecordingState & { status: "draft" | "published" },
    true,
    values,
  );
  // The link, its host and the length are one video. It stays whole when an
  // editor has a part of it, or keeps the recording public: the new video would
  // be seen unchecked.
  const video = ["provider", "embedRef", "durationSec"] as const;
  const replaced = patch.embedRef !== undefined || patch.provider !== undefined;
  if (
    fields.includes("provider") ||
    fields.includes("embedRef") ||
    (replaced && fields.includes("status"))
  ) {
    if (replaced && !fields.includes("embedRef")) fields.push("embedRef");
    for (const f of [...video, "status"] as const)
      delete (patch as Record<string, unknown>)[f];
  } else if (replaced && fields.includes("durationSec")) {
    // The length an editor gave belongs to the video that goes.
    Object.assign(patch, { durationSec });
    fields.splice(fields.indexOf("durationSec"), 1);
  }
  if (touched && fields.length > 0)
    kept.push({ target: "event_recordings", id: mine.id, fields });
  return {
    row: { held: mine, values, patch },
    outcome: "carried",
    moved: patch.status !== undefined,
    published: others || (patch.status ?? mine.status) === "published",
    keptSec: video.some((f) => patch[f] !== undefined)
      ? null
      : mine.durationSec,
    ownVideo:
      isOther && patch.embedRef === undefined && patch.provider === undefined,
  };
}
