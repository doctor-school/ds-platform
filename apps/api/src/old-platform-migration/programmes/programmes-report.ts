import { countBy } from "../count-by.js";
import { assertSums, type Counts } from "../report-sums.js";
import type { SourceRecordKey } from "../source-traces.js";
import {
  CURATOR_REFUSED,
  FILE_REFUSED,
  PERSON_REFUSED,
  POSTER_REFUSED,
  PROGRAMME_REFUSED,
  REFERENCE_REFUSED,
  type KeptRow,
  type ProgrammeOutcome,
  type ProgrammeRefused,
  type ProgrammesPlan,
  type Use,
} from "./programmes-plan.js";

type By<K extends string, V> = Readonly<Partial<Record<K, readonly V[]>>>;
interface Written {
  /** Rows this run adds. */
  readonly created: number;
  /** Rows that lead to a link another row made. */
  readonly sameLink: number;
  /** In DS already. */
  readonly carried: number;
}
/** `ofEvents + ofProjects + notCarried (+ mirrored) = read`. A list holds source ids. */
interface PeopleCounts {
  readonly read: number;
  readonly ofEvents: Written;
  readonly ofProjects: Written;
  readonly notCarried: By<(typeof PERSON_REFUSED)[number], string>;
}
/** `created + carried + notCarried (+ mirrored) = read`. */
interface RowCounts {
  readonly read: number;
  readonly created: number;
  readonly carried: number;
  readonly notCarried: By<ProgrammeRefused, string>;
}
/** `created + sameLink + carried + notCarried = listed`. */
interface UseCounts<Refused extends string> extends Written {
  readonly listed: number;
  readonly notCarried: By<
    Refused,
    { readonly owner: string; readonly entry: string }
  >;
}
interface Mirrored {
  /** Rows Bubble has too: Bubble's is carried. */
  readonly mirrored: number;
}

/**
 * The run's one JSON line: counts, reasons, and ids of the old and the DS rows.
 * Never a name, a text or an address. A reason nobody has is left out.
 */
export interface ProgrammesReport {
  readonly dryRun: boolean;
  /** The rows of `event_people`. */
  readonly people: {
    readonly bubble: PeopleCounts;
    readonly directual: PeopleCounts & Mirrored;
    /** Labels no rule knows: speakers with the label for a caption. */
    readonly labelsUnknown: readonly string[];
    readonly captionsTooLong: readonly string[];
    /** A curator's label on a person of an event, once per project of the event. */
    readonly curators: UseCounts<(typeof CURATOR_REFUSED)[number]>;
  };
  /** Drafts for accounts without a speaker card, by account; `namesakes`: experts of the same name. */
  readonly draftExperts: readonly {
    readonly account: string;
    readonly namesakes: readonly string[];
  }[];
  readonly programme: {
    readonly days: {
      readonly bubble: RowCounts;
      readonly directual: RowCounts & Mirrored;
    };
    readonly sections: {
      readonly bubble: RowCounts;
      /** Directual gives no section of its own; `mirrored + onlyThere = read`. */
      readonly directual: {
        readonly read: number;
        readonly mirrored: number;
        readonly onlyThere: number;
      };
    };
    readonly talks: {
      readonly bubble: RowCounts;
      readonly directual: RowCounts & Mirrored;
    };
    readonly moderators: UseCounts<(typeof REFERENCE_REFUSED)[number]>;
    readonly speakers: UseCounts<(typeof REFERENCE_REFUSED)[number]>;
    readonly moved: ProgrammesPlan["moved"];
    readonly startsTaken: ProgrammesPlan["startsTaken"];
    readonly endsLeftOut: readonly string[];
    readonly partnersUnknown: readonly string[];
  };
  readonly files: {
    /** The rows of `eventprogramfiles`. */
    readonly rows: UseCounts<(typeof FILE_REFUSED)[number]>;
    /** The addresses of the older cell; `sameLink`: a row of the event has the address. */
    readonly olderCell: UseCounts<(typeof FILE_REFUSED)[number]>;
    /** Events with a picture among their programme files. */
    readonly pictures: readonly string[];
  };
  readonly photos: UseCounts<(typeof FILE_REFUSED)[number]>;
  readonly posters: UseCounts<(typeof POSTER_REFUSED)[number]>;
  /** Entries of a list that name no row of raw. */
  readonly listedMissing: ProgrammesPlan["listedMissing"];
  /** Cells only the mirror of Directual fills: Bubble wins, so they stay raw. */
  readonly onlyInMirror: readonly {
    readonly event: string;
    readonly cells: readonly string[];
  }[];
  /** Rows the source no longer agrees with: for an editor. */
  readonly kept: readonly KeptRow[];
  /** Active rows the import made and the source no longer names: for an editor. */
  readonly noLongerNamed: ProgrammesPlan["noLongerNamed"];
  /** What the run wrote; all 0 on a second run. A dry run: what a run would write. */
  readonly writes: Readonly<
    Record<
      | "draftExperts"
      | "eventExperts"
      | "eventExpertsChanged"
      | "projectExperts"
      | "projectExpertsChanged"
      | "days"
      | "daysChanged"
      | "sections"
      | "sectionsChanged"
      | "talks"
      | "talksChanged"
      | "moderators"
      | "speakers"
      | "programmeFiles"
      | "photos"
      | "posters"
      | "crosswalk"
      | "crosswalkTouched",
      number
    >
  >;
}

const present = <K extends string, V>(
  keys: readonly K[],
  of: (key: K) => readonly V[],
) =>
  Object.fromEntries(
    keys.map((k) => [k, of(k)] as const).filter(([, v]) => v.length > 0),
  ) as Partial<Record<K, readonly V[]>>;
const written = (outcomes: readonly string[]): Written => {
  const n = countBy(["created", "same-link", "carried"], outcomes);
  return {
    created: n.created,
    sameLink: n["same-link"],
    carried: n.carried,
  };
};
const ids = (rows: readonly SourceRecordKey[]) => rows.map((r) => r.id).sort();

/** Refuses when a sum does not close, so a writing run is rolled back. */
export function programmesReport(
  plan: ProgrammesPlan,
  dryRun: boolean,
): ProgrammesReport {
  const { old } = plan;
  type System = SourceRecordKey["system"];

  const people = (system: System): PeopleCounts => {
    const own = [...plan.personOutcomes].filter(([p]) => p.system === system);
    const of = (scope: "event" | "project") =>
      written(
        own.filter(([, o]) => o.scope === scope).map(([, o]) => o.outcome),
      );
    return {
      read: old.rows[system === "bubble" ? "people" : "directualPeople"],
      ofEvents: of("event"),
      ofProjects: of("project"),
      notCarried: present(PERSON_REFUSED, (reason) =>
        ids(own.filter(([, o]) => o.outcome === reason).map(([p]) => p)),
      ),
    };
  };
  const rows = (
    read: number,
    system: System,
    outcomes: ReadonlyMap<SourceRecordKey, ProgrammeOutcome>,
  ): RowCounts => {
    const own = [...outcomes].filter(([r]) => r.system === system);
    return {
      read,
      ...countBy(
        ["created", "carried"],
        own.map(([, o]) => o),
      ),
      notCarried: present(PROGRAMME_REFUSED, (reason) =>
        ids(own.filter(([, o]) => o === reason).map(([r]) => r)),
      ),
    };
  };
  const uses = <R extends string>(
    all: readonly Use<R>[],
    refused: readonly R[],
  ): UseCounts<R> => ({
    listed: all.length,
    ...written(all.map((u) => u.outcome)),
    notCarried: present(refused, (reason) =>
      all
        .filter((u) => u.outcome === reason)
        .map(({ owner, entry }) => ({ owner, entry })),
    ),
  });
  const mirrored = (
    rows: readonly SourceRecordKey[],
    table: keyof typeof old.rows,
  ) => old.rows[table] - rows.filter((r) => r.system === "directual").length;

  const n = old.rows;
  const report: ProgrammesReport = {
    dryRun,
    people: {
      bubble: people("bubble"),
      directual: {
        ...people("directual"),
        mirrored: mirrored(old.people, "directualPeople"),
      },
      labelsUnknown: ids(old.people.filter((p) => p.roles.unknown)),
      captionsTooLong: ids(old.people.filter((p) => p.roles.captionTooLong)),
      curators: uses(plan.curatorUses, CURATOR_REFUSED),
    },
    draftExperts: plan.drafts.map((d) => ({
      account: d.accountId,
      namesakes: d.namesakes,
    })),
    programme: {
      days: {
        bubble: rows(n.days, "bubble", plan.dayOutcomes),
        directual: {
          ...rows(n.directualDays, "directual", plan.dayOutcomes),
          mirrored: mirrored(old.days, "directualDays"),
        },
      },
      sections: {
        bubble: rows(n.sections, "bubble", plan.sectionOutcomes),
        directual: {
          read: n.directualSections,
          mirrored: n.directualSections - old.sectionsOnlyInDirectual,
          onlyThere: old.sectionsOnlyInDirectual,
        },
      },
      talks: {
        bubble: rows(n.talks, "bubble", plan.talkOutcomes),
        directual: {
          ...rows(n.directualTalks, "directual", plan.talkOutcomes),
          mirrored: mirrored(old.talks, "directualTalks"),
        },
      },
      moderators: uses(plan.moderatorUses, REFERENCE_REFUSED),
      speakers: uses(plan.speakerUses, REFERENCE_REFUSED),
      moved: plan.moved,
      startsTaken: plan.startsTaken,
      endsLeftOut: plan.endsLeftOut,
      partnersUnknown: plan.partnersUnknown,
    },
    files: {
      rows: uses(plan.fileUses, FILE_REFUSED),
      olderCell: uses(plan.fileCellUses, FILE_REFUSED),
      pictures: plan.pictures,
    },
    photos: uses(plan.photoUses, FILE_REFUSED),
    posters: uses(plan.posterUses, POSTER_REFUSED),
    listedMissing: plan.listedMissing,
    onlyInMirror: old.events
      .filter((e) => e.onlyInMirror.length > 0)
      .map((e) => ({ event: e.id, cells: e.onlyInMirror })),
    kept: plan.kept,
    noLongerNamed: plan.noLongerNamed,
    writes: {
      draftExperts: plan.drafts.length,
      eventExperts: plan.people.length,
      eventExpertsChanged: plan.peopleChanges.length,
      projectExperts: plan.projectPeople.length,
      projectExpertsChanged: plan.projectPeopleChanges.length,
      days: plan.days.length,
      daysChanged: plan.dayChanges.length,
      sections: plan.sections.length,
      sectionsChanged: plan.sectionChanges.length,
      talks: plan.talks.length,
      talksChanged: plan.talkChanges.length,
      moderators: plan.moderators.length,
      speakers: plan.speakers.length,
      programmeFiles: plan.programmeFiles.length,
      photos: plan.photos.length,
      posters: plan.posters.length,
      crosswalk: Object.values(plan.traces).flat().length,
      crosswalkTouched: new Set(Object.values(plan.touched).flat()).size,
    },
  };
  assertSums(sumsOf(plan, report));
  return report;
}

/** Every sum the report states. */
function sumsOf(plan: ProgrammesPlan, r: ProgrammesReport) {
  const { old } = plan;
  const sums: Record<string, readonly [read: number, counts: Counts]> = {};
  const add = (name: string, read: number, ...counts: object[]) => {
    sums[name] = [
      read,
      Object.fromEntries(
        counts.flatMap((c, i) =>
          Object.entries(c).map(([k, v]) => [
            `${i}.${k}`,
            v as number | readonly unknown[],
          ]),
        ),
      ),
    ];
  };
  for (const [system, p] of [
    ["bubble", { ...r.people.bubble, mirrored: 0 }],
    ["directual", r.people.directual],
  ] as const)
    add(`people.${system}`, p.read, p.ofEvents, p.ofProjects, p.notCarried, {
      mirrored: p.mirrored,
    });
  for (const [name, c] of Object.entries({
    "days.bubble": { ...r.programme.days.bubble, mirrored: 0 },
    "days.directual": r.programme.days.directual,
    "sections.bubble": { ...r.programme.sections.bubble, mirrored: 0 },
    "talks.bubble": { ...r.programme.talks.bubble, mirrored: 0 },
    "talks.directual": r.programme.talks.directual,
  }))
    add(name, c.read, c.notCarried, {
      created: c.created,
      carried: c.carried,
      mirrored: c.mirrored,
    });
  const total = (sizes: readonly (readonly unknown[])[]) =>
    sizes.reduce((n, list) => n + list.length, 0);
  const lists = {
    curators: [r.people.curators, r.people.curators.listed],
    moderators: [
      r.programme.moderators,
      total(old.sections.map((s) => s.moderators)),
    ],
    speakers: [r.programme.speakers, total(old.talks.map((t) => t.speakers))],
    "files.rows": [r.files.rows, old.rows.files],
    "files.olderCell": [
      r.files.olderCell,
      total(old.events.map((e) => e.programmeFile)),
    ],
    photos: [r.photos, total(old.events.map((e) => e.photos))],
    posters: [r.posters, old.events.filter((e) => e.poster.length > 0).length],
  } as const;
  for (const [name, [c, read]] of Object.entries(lists))
    add(name, read, c.notCarried, {
      created: c.created,
      sameLink: c.sameLink,
      carried: c.carried,
    });
  // What is created is what is written.
  add("writes.people", r.writes.eventExperts, {
    n: r.people.bubble.ofEvents.created + r.people.directual.ofEvents.created,
  });
  add("writes.projectPeople", r.writes.projectExperts, {
    n:
      r.people.bubble.ofProjects.created +
      r.people.directual.ofProjects.created +
      r.people.curators.created,
  });
  add("writes.files", r.writes.programmeFiles, {
    n: r.files.rows.created + r.files.olderCell.created,
  });
  add("writes.talks", r.writes.talks, {
    n: r.programme.talks.bubble.created + r.programme.talks.directual.created,
  });
  return sums;
}
