import { countBy } from "../count-by.js";
import { assertSums, type Counts } from "../report-sums.js";
import { isTooLong } from "../source-values.js";
import type { OldEvent } from "./event-records.js";
import {
  ASSOCIATION_REFUSED,
  EVENT_REFUSED,
  PARTNER_LINK_REFUSED,
  PROJECT_LINK_REFUSED,
  RECORDING_NOT_STORED,
  SPECIALTY_REFUSED,
  type EventRefused,
  type EventsPlan,
  type EventTarget,
  type HiddenBecause,
  type KeptRow,
  type LengthSource,
} from "./events-plan.js";

/** `created + carried + notCarried (+ mirrored + repeats) = read`. A list holds source ids. */
interface EventCounts {
  readonly read: number;
  /** Rows this run added. */
  readonly created: number;
  /** Carried by an earlier run. */
  readonly carried: number;
  readonly notCarried: Readonly<
    Partial<Record<EventRefused, readonly string[]>>
  >;
}
/** An entry of a list of an event: its id, or its place in the list. */
interface Entry {
  readonly event: string;
  readonly entry: string;
}
/** `created + sameLink + carried + notCarried = listed`. */
interface UseCounts<Refused extends string> {
  readonly listed: number;
  readonly created: number;
  /** Entries that lead to a link another entry of the event made. */
  readonly sameLink: number;
  /** The event has the link already. */
  readonly carried: number;
  readonly notCarried: Readonly<Partial<Record<Refused, readonly Entry[]>>>;
}
/** By the system whose list names it. */
interface BySystem<Refused extends string> {
  readonly bubble: UseCounts<Refused>;
  readonly directual: UseCounts<Refused>;
}

/**
 * The run's one JSON line: counts, reasons, and ids of the old and the DS rows.
 * Never a title or a text. A reason nobody has is left out.
 */
export interface EventsReport {
  readonly dryRun: boolean;
  readonly events: {
    readonly bubble: EventCounts;
    readonly directual: EventCounts & {
      /** Rows of events Bubble has. */
      readonly mirrored: number;
      /** Rows that repeat an event of Bubble: only a crosswalk row to it. */
      readonly repeats: readonly string[];
    };
    /** The raw list value is kept in raw only. */
    readonly descriptionsTooLong: readonly string[];
    readonly venuesTooLong: readonly string[];
    /** No format in the source: stored as online. */
    readonly formatsEmpty: readonly string[];
    /** The kind does not allow the format: the usual kind of the format instead. */
    readonly kindsReplaced: readonly string[];
    /** Events whose page address is not `legacy-` and the old code. */
    readonly slugsNumbered: readonly string[];
    /** Name a city: the text is in `venue`, the settlement link waits for #4952. */
    readonly citiesNotLinked: number;
    /** The city is an id nobody can resolve; it is left out of the venue. */
    readonly citiesUnknown: readonly string[];
    /** `duration` or `end_date` holds a value that cannot be a length: the next rule gave it. */
    readonly lengthsUnread: readonly string[];
    /** Old events with the title and the start of an event of DS's own. */
    readonly sameInDs: readonly {
      readonly source: string;
      readonly inDs: readonly string[];
    }[];
  };
  /** Kinds the import adds to the book, by address. */
  readonly newKinds: readonly string[];
  /** Of the events that have a DS row, new and carried; each sum is their number. */
  readonly bySource: {
    readonly events: number;
    readonly kinds: Readonly<Record<string, number>>;
    readonly starts: {
      readonly asExported: number;
      readonly fromTable: number;
    };
    /** Where the length comes from; `usual`: nothing in the source says it. */
    readonly lengths: Readonly<
      Record<Exclude<LengthSource, "usual">, number>
    > & { readonly usual: readonly string[] };
    readonly projects: {
      readonly none: number;
      readonly one: number;
      readonly several: number;
    };
    /** What the source and the tables say; a state an editor set stays. */
    readonly inArchive: number;
    readonly hidden: Readonly<
      Record<Exclude<HiddenBecause, NamedReason>, number> &
        Record<NamedReason, readonly string[]>
    >;
  };
  readonly projects: BySystem<(typeof PROJECT_LINK_REFUSED)[number]>;
  readonly partners: BySystem<(typeof PARTNER_LINK_REFUSED)[number]> & {
    /** The rows of `created` and `sameLink`. */
    readonly partnership: {
      readonly level: number;
      /** Outside the level list: kept in the note. */
      readonly label: number;
      readonly empty: number;
      readonly "type-unknown": number;
    };
  };
  /** `listedByEvents + listedByProjects + removedFromEvents + removedFromProjects + namingNothing = read`. */
  readonly partnerLinkRows: {
    readonly read: number;
    /** Of them listed by more than one event. */
    readonly sharedByEvents: number;
    readonly listedByEvents: number;
    /** By projects alone. */
    readonly listedByProjects: number;
    /** They name an event that does not list them. */
    readonly removedFromEvents: readonly string[];
    /** They name a project that does not list them. */
    readonly removedFromProjects: readonly string[];
    /** They name neither an event nor a project. */
    readonly namingNothing: readonly string[];
  };
  readonly associations: BySystem<(typeof ASSOCIATION_REFUSED)[number]>;
  readonly specialties: BySystem<(typeof SPECIALTY_REFUSED)[number]> & {
    /** Carried events that no entry gives a specialty. */
    readonly eventsWithout: readonly string[];
  };
  readonly recordings: BySystem<(typeof RECORDING_NOT_STORED)[number]> & {
    /** Of Bubble: its own cell is empty, Directual has the link. */
    readonly fromDirectual: number;
  };
  /** Rows the source no longer agrees with: for an editor. */
  readonly kept: readonly KeptRow[];
  /** Active links the import made and the source no longer names: for an editor. */
  readonly noLongerNamed: EventsPlan["noLongerNamed"];
  /** What the run wrote; all 0 on a second run. A dry run: what a run would write. */
  readonly writes: {
    readonly kinds: number;
    readonly events: number;
    readonly eventsChanged: number;
    readonly projectLinks: number;
    readonly organisationLinks: number;
    readonly organisationLinksChanged: number;
    readonly specialtyLinks: number;
    readonly recordings: number;
    readonly recordingsChanged: number;
    readonly crosswalk: number;
    /** Crosswalk rows whose source date moved. */
    readonly crosswalkTouched: number;
  };
}

/** Reasons an editor or the lead acts on, so the events are named. */
type NamedReason =
  "recording-does-not-play" | "recording-not-checked" | "start-1970";

/** Refuses when a sum does not close, so a writing run is rolled back. */
export function eventsReport(plan: EventsPlan, dryRun: boolean): EventsReport {
  const { old } = plan;
  const ids = (rows: Iterable<OldEvent>) => [...rows].map((r) => r.id).sort();
  const targets = [...plan.eventOf];
  const eventsWith = (test: (e: OldEvent, t: EventTarget) => boolean) =>
    ids(targets.filter(([e, t]) => test(e, t)).map(([e]) => e));
  const present = <K extends string, V>(
    keys: readonly K[],
    of: (key: K) => readonly V[],
  ) =>
    Object.fromEntries(
      keys.map((k) => [k, of(k)] as const).filter(([, v]) => v.length > 0),
    ) as Partial<Record<K, readonly V[]>>;

  const eventCounts = (system: OldEvent["system"]): EventCounts => {
    const own = [...plan.outcomes].filter(([e]) => e.system === system);
    return {
      read: old.rows[system],
      ...countBy(
        ["created", "carried"],
        own.map(([, o]) => o),
      ),
      notCarried: present(EVENT_REFUSED, (reason) =>
        ids(own.filter(([, o]) => o === reason).map(([e]) => e)),
      ),
    };
  };

  interface AnyUse {
    readonly system: OldEvent["system"];
    readonly eventId: string;
    readonly entry: string;
    readonly outcome: string;
  }
  const useCounts = <R extends string>(
    uses: readonly AnyUse[],
    refused: readonly R[],
  ): BySystem<R> => {
    const of = (system: OldEvent["system"]): UseCounts<R> => {
      const own = uses.filter((u) => u.system === system);
      const n = countBy(
        ["created", "same-link", "carried"],
        own.map((u) => u.outcome),
      );
      return {
        listed: own.length,
        created: n.created,
        sameLink: n["same-link"],
        carried: n.carried,
        notCarried: present(refused, (reason) =>
          own
            .filter((u) => u.outcome === reason)
            .map((u) => ({ event: u.eventId, entry: u.entry })),
        ),
      };
    };
    return { bubble: of("bubble"), directual: of("directual") };
  };

  const lengths = [...plan.lengths];
  const hidden = [...plan.hidden];
  const because = (reason: HiddenBecause) =>
    ids(hidden.filter(([, r]) => r === reason).map(([e]) => e));
  const projectsOf = new Map<string, number>();
  for (const u of plan.projectUses)
    if (u.outcome === "created" || u.outcome === "carried")
      projectsOf.set(u.eventId, (projectsOf.get(u.eventId) ?? 0) + 1);
  const withSpecialty = new Set(
    plan.specialtyUses.flatMap((u) =>
      u.outcome === "created" || u.outcome === "carried" ? u.eventId : [],
    ),
  );
  const kindSlugs = [...new Set(targets.map(([, t]) => t.kind.slug))].sort();

  const listing = new Map<string, Set<string>>();
  for (const { record, eventId } of plan.partnerUses)
    if (record?.system === "bubble")
      listing.set(
        record.id,
        (listing.get(record.id) ?? new Set()).add(eventId),
      );
  const inProjects = new Set(
    old.projects.projects.flatMap((p) => p.partnerLinks),
  );
  const unlisted = old.projects.links.filter(
    (l) => l.system === "bubble" && !listing.has(l.id) && !inProjects.has(l.id),
  );
  const removed = unlisted
    .filter((l) => (old.linkEvent.get(l.id) ?? "") !== "")
    .map((l) => l.id)
    .sort();

  const removedSet = new Set(removed);
  const nameless = unlisted.filter((l) => !removedSet.has(l.id));

  const isNew = (row: { readonly held: unknown }) => row.held === null;
  const count = <T>(rows: readonly T[], test: (row: T) => boolean) =>
    rows.filter(test).length;
  const directual = eventCounts("directual");
  const report: EventsReport = {
    dryRun,
    events: {
      bubble: eventCounts("bubble"),
      directual: {
        ...directual,
        mirrored: old.mirrored,
        repeats: ids(
          [...plan.outcomes].filter(([, o]) => o === "repeats").map(([e]) => e),
        ),
      },
      descriptionsTooLong: eventsWith((e) => isTooLong(e.description)),
      venuesTooLong: eventsWith((e) => isTooLong(e.venue)),
      formatsEmpty: eventsWith((e) => e.format === null),
      kindsReplaced: ids(plan.kindsReplaced),
      slugsNumbered: eventsWith(
        (e, t) => isNew(t) && t.slug !== `legacy-${e.slugText}`.toLowerCase(),
      ),
      citiesNotLinked: eventsWith((e) => e.namesCity).length,
      citiesUnknown: eventsWith((e) => e.cityUnknown),
      lengthsUnread: eventsWith((e) => e.lengthUnread),
      sameInDs: plan.sameInDs.map(({ event, inDs }) => ({
        source: event.id,
        inDs: inDs.map((e) => e.id),
      })),
    },
    newKinds: plan.newKinds.map((k) => k.slug),
    bySource: {
      events: targets.length,
      kinds: countBy(
        kindSlugs,
        targets.map(([, t]) => t.kind.slug),
      ),
      starts: {
        asExported: targets.length - plan.startsFromTable.size,
        fromTable: plan.startsFromTable.size,
      },
      lengths: {
        ...countBy(
          ["duration", "same-day", "several-days", "recording"],
          lengths.map(([, s]) => s),
        ),
        usual: ids(lengths.filter(([, s]) => s === "usual").map(([e]) => e)),
      },
      projects: {
        none: eventsWith((e) => !projectsOf.has(e.id)).length,
        one: eventsWith((e) => projectsOf.get(e.id) === 1).length,
        several: eventsWith((e) => (projectsOf.get(e.id) ?? 0) > 1).length,
      },
      inArchive: targets.length - hidden.length,
      hidden: {
        "no-recording": because("no-recording").length,
        "not-archived": because("not-archived").length,
        "only-in-directual": because("only-in-directual").length,
        "recording-does-not-play": because("recording-does-not-play"),
        "recording-not-checked": because("recording-not-checked"),
        "start-1970": because("start-1970"),
      },
    },
    projects: useCounts(plan.projectUses, PROJECT_LINK_REFUSED),
    partners: {
      ...useCounts(plan.partnerUses, PARTNER_LINK_REFUSED),
      partnership: countBy(
        ["level", "label", "empty", "type-unknown"],
        plan.partnerUses.flatMap((u) => u.partnership ?? []),
      ),
    },
    partnerLinkRows: {
      read: old.projects.rows.partnerLinks,
      sharedByEvents: count([...listing.values()], (s) => s.size > 1),
      listedByEvents: listing.size,
      listedByProjects: count(
        old.projects.links,
        (l) =>
          l.system === "bubble" && inProjects.has(l.id) && !listing.has(l.id),
      ),
      removedFromEvents: removed,
      removedFromProjects: nameless
        .filter((l) => l.namesProject)
        .map((l) => l.id)
        .sort(),
      namingNothing: nameless
        .filter((l) => !l.namesProject)
        .map((l) => l.id)
        .sort(),
    },
    associations: useCounts(plan.associationUses, ASSOCIATION_REFUSED),
    specialties: {
      ...useCounts(plan.specialtyUses, SPECIALTY_REFUSED),
      eventsWithout: eventsWith((e) => !withSpecialty.has(e.id)),
    },
    recordings: {
      ...useCounts(plan.recordingUses, RECORDING_NOT_STORED),
      fromDirectual: eventsWith((e) => e.recordingFromDirectual).length,
    },
    kept: plan.kept,
    noLongerNamed: plan.noLongerNamed,
    writes: {
      kinds: plan.newKinds.length,
      events: count(plan.events, isNew),
      eventsChanged: count(plan.events, (t) => !isNew(t)),
      projectLinks: plan.projectLinks.length,
      organisationLinks: plan.organisationLinks.length,
      organisationLinksChanged: plan.organisationLinkChanges.length,
      specialtyLinks: plan.specialtyLinks.length,
      recordings: count(plan.recordings, isNew),
      recordingsChanged: count(plan.recordings, (t) => !isNew(t)),
      crosswalk: plan.eventTraces.length + plan.linkTraces.length,
      crosswalkTouched: plan.touched.events.length + plan.touched.links.length,
    },
  };
  assertSums(sumsOf(report, plan));
  return report;
}

/** Counted from the lists of the report and held against the raw rows. */
function sumsOf(report: EventsReport, plan: EventsPlan) {
  const { events, bySource, partnerLinkRows, writes } = report;
  const sums: Record<string, readonly [number, Counts]> = {
    "events.bubble": [
      events.bubble.read,
      {
        created: events.bubble.created,
        carried: events.bubble.carried,
        ...events.bubble.notCarried,
      },
    ],
    "events.directual": [
      events.directual.read,
      {
        created: events.directual.created,
        carried: events.directual.carried,
        mirrored: events.directual.mirrored,
        repeats: events.directual.repeats,
        ...events.directual.notCarried,
      },
    ],
    "bySource.kinds": [bySource.events, bySource.kinds],
    "bySource.starts": [bySource.events, bySource.starts],
    "bySource.lengths": [bySource.events, bySource.lengths],
    "bySource.projects": [bySource.events, bySource.projects],
    "bySource.state": [
      bySource.events,
      { inArchive: bySource.inArchive, ...bySource.hidden },
    ],
    "partners.partnership": [
      (["bubble", "directual"] as const).reduce(
        (n, s) => n + report.partners[s].created + report.partners[s].sameLink,
        0,
      ),
      report.partners.partnership,
    ],
    partnerLinkRows: [
      partnerLinkRows.read,
      {
        listedByEvents: partnerLinkRows.listedByEvents,
        listedByProjects: partnerLinkRows.listedByProjects,
        removed: partnerLinkRows.removedFromEvents,
        removedFromProjects: partnerLinkRows.removedFromProjects,
        namingNothing: partnerLinkRows.namingNothing,
      },
    ],
    // Every record this run carries gets its crosswalk row.
    "writes.crosswalk": [
      writes.crosswalk,
      {
        events: events.bubble.created + events.directual.created,
        repeats: events.directual.repeats,
        links: plan.linkTraces,
      },
    ],
    "writes.events": [
      writes.events,
      { bubble: events.bubble.created, directual: events.directual.created },
    ],
    "writes.organisationLinks": [
      writes.organisationLinks,
      madeOf(report.partners, report.associations),
    ],
    "writes.projectLinks": [writes.projectLinks, madeOf(report.projects)],
    "writes.specialtyLinks": [
      writes.specialtyLinks,
      madeOf(report.specialties),
    ],
    "writes.recordings": [writes.recordings, madeOf(report.recordings)],
  };
  const listed = {
    projects: [
      plan.old.projectEntries.length,
      plan.old.events.filter(
        (e) => e.system === "directual" && e.namedProject !== "",
      ).length,
    ],
    partners: listedBy(plan, (e) => e.partnerLinks.length),
    associations: listedBy(plan, (e) => e.associations.length),
    specialties: listedBy(plan, (e) => e.specialties.length),
    recordings: listedBy(plan, (e) => (e.recording === null ? 0 : 1)),
  };
  for (const [name, [bubble, directual]] of Object.entries(listed))
    for (const [system, read] of [
      ["bubble", bubble],
      ["directual", directual],
    ] as const) {
      const uses = report[name as keyof typeof listed][system];
      sums[`${name}.${system}`] = [
        read!,
        {
          created: uses.created,
          sameLink: uses.sameLink,
          carried: uses.carried,
          ...(uses.notCarried as Counts),
        },
      ];
    }
  return sums;
}

const madeOf = (...lists: readonly BySystem<string>[]): Counts =>
  Object.fromEntries(
    lists.map((l, i) => [i, l.bubble.created + l.directual.created]),
  );
const listedBy = (plan: EventsPlan, size: (e: OldEvent) => number) =>
  (["bubble", "directual"] as const).map((system) =>
    plan.old.events.reduce(
      (n, e) => n + (e.system === system ? size(e) : 0),
      0,
    ),
  );
