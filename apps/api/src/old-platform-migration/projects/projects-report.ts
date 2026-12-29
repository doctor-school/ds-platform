import { countBy } from "../count-by.js";
import type { OldProject, OldValue } from "./project-records.js";
import {
  LINK_REFUSED,
  TITLE_REFUSED,
  type KeptRow,
  type LinkRefused,
  type ProjectsPlan,
  type ProjectTarget,
  type TitleRefused,
} from "./projects-plan.js";

/** `created + carried + notCarried (+ mirrored) = read`. A list holds source ids. */
interface ProjectCounts {
  readonly read: number;
  /** Rows this run added. */
  readonly created: number;
  /** Carried by an earlier run. */
  readonly carried: number;
  readonly notCarried: Readonly<Record<TitleRefused, readonly string[]>>;
}

/**
 * The run's one JSON line: counts, reasons, and ids of the old and the DS rows.
 * Never a title, a text or an address of a partner or a project.
 */
export interface ProjectsReport {
  readonly dryRun: boolean;
  /** `created + sameTitle + reused + carried + notCarried = read`. */
  readonly partners: {
    readonly read: number;
    readonly created: number;
    /** Rows whose organisation has another old partner with the same title. */
    readonly sameTitle: number;
    /** Rows whose organisation was in DS before the import. */
    readonly reused: number;
    readonly carried: number;
    readonly notCarried: Readonly<Record<TitleRefused, readonly string[]>>;
    /** Of `reused`: the organisations. */
    readonly reusedOrganisations: readonly string[];
    readonly websitesNotUrl: readonly string[];
    readonly descriptionsTooLong: readonly string[];
  };
  readonly projects: {
    readonly bubble: ProjectCounts;
    readonly directual: ProjectCounts & {
      /** Rows of projects Bubble has. */
      readonly mirrored: number;
    };
    /** The stage of the created ones. */
    readonly stages: { readonly running: number; readonly completed: number };
    readonly descriptionsTooLong: readonly string[];
    /** Different projects under one title; `project` is null when a dry run did not make it. */
    readonly repeatedTitles: readonly (readonly {
      readonly source: string;
      readonly project: string | null;
    }[])[];
  };
  /** `created + sameLink + reused + carried + notCarried = listed`. */
  readonly links: {
    /** The entries of the partner lists of the projects. */
    readonly listed: number;
    readonly created: number;
    /** Rows of a partner the project lists twice: one link. */
    readonly sameLink: number;
    /** The pair was linked in DS already; its link stays as it is. */
    readonly reused: number;
    readonly carried: number;
    readonly notCarried: Readonly<
      Record<
        LinkRefused,
        readonly { readonly project: string; readonly link: string }[]
      >
    >;
    /** The rows of `created` and `sameLink`. */
    readonly partnership: {
      readonly level: number;
      /** Outside the level list: kept in the note. */
      readonly label: number;
      readonly empty: number;
      /** The row names a type that does not exist. */
      readonly "type-unknown": number;
    };
  };
  /** The rows of `partners_projects`; the ones of events are not of this import. */
  readonly partnerLinkRows: {
    /** `listedByProjects + removedFromProjects + ofEvents = read`. */
    readonly bubble: {
      readonly read: number;
      readonly listedByProjects: number;
      /** They name a project that does not list them. */
      readonly removedFromProjects: readonly string[];
      readonly ofEvents: number;
    };
    readonly directual: {
      readonly read: number;
      readonly listedByProjects: number;
    };
  };
  /** `traced + carried + notLevels = read`. */
  readonly partnerTypes: {
    readonly read: number;
    readonly traced: number;
    readonly carried: number;
    readonly notLevels: readonly string[];
  };
  /** A source that changed after it was carried and whose new value was not taken over: for an editor. */
  readonly kept: readonly KeptRow[];
  /** What the run wrote; all 0 on a second run. A dry run: what a run would write. */
  readonly writes: {
    readonly organisations: number;
    readonly organisationsChanged: number;
    readonly investorRoles: number;
    readonly projects: number;
    readonly projectsChanged: number;
    readonly links: number;
    readonly linksChanged: number;
    readonly crosswalk: number;
    /** Crosswalk rows whose source date moved. */
    readonly crosswalkTouched: number;
  };
}

const tooLong = (v: OldValue) => v.value === null && v.reason === "too-long";
const isChange = (t: { held: unknown; patch: object }) =>
  t.held !== null && Object.keys(t.patch).length > 0;

/** Lists of one project's title, two and more. */
function repeatedTitles(plan: ProjectsPlan) {
  const groups = new Map<string, OldProject[]>();
  for (const p of plan.projectOf.keys()) {
    if (p.titleKey === "") continue;
    groups.set(p.titleKey, [...(groups.get(p.titleKey) ?? []), p]);
  }
  return [...groups.values()].filter((g) => g.length > 1);
}

/** `idOf`: the DS id of a project; null while it has none. */
export function projectsReport(
  plan: ProjectsPlan,
  dryRun: boolean,
  idOf: (project: ProjectTarget) => string | null,
): ProjectsReport {
  const { old } = plan;
  const ids = <R extends { id: string }>(rows: Iterable<R>) =>
    [...rows].map((r) => r.id).sort();
  const having = <R extends { id: string }, O>(
    outcomes: ReadonlyMap<R, O>,
    outcome: O,
  ) => ids([...outcomes].filter(([, o]) => o === outcome).map(([r]) => r));
  const titles = <R extends { id: string }>(
    outcomes: ReadonlyMap<R, string>,
  ): Record<TitleRefused, string[]> =>
    Object.fromEntries(
      TITLE_REFUSED.map((reason) => [reason, having(outcomes, reason)]),
    ) as Record<TitleRefused, string[]>;

  const partners = [...plan.partnerOutcomes.values()];
  const projectCounts = (system: OldProject["system"]): ProjectCounts => {
    const own = new Map(
      [...plan.projectOutcomes].filter(([p]) => p.system === system),
    );
    return {
      read: own.size,
      ...countBy(["created", "carried"], [...own.values()]),
      notCarried: titles(own),
    };
  };
  const directual = projectCounts("directual");
  const created = plan.projects.filter((p) => p.held === null);
  const outcomes = plan.linkOutcomes.map((o) => o.outcome);
  const rows = countBy(["created", "same-link", "reused", "carried"], outcomes);
  const listed = new Set(plan.linkOutcomes.flatMap((o) => o.record ?? []));
  const linkRows = (system: "bubble" | "directual") =>
    old.links.filter((l) => l.system === system);
  const unlisted = linkRows("bubble").filter((l) => !listed.has(l));
  const removed = unlisted.filter((l) => l.namesProject);
  const types = countBy(["traced", "carried"], [...plan.typeOutcomes.values()]);
  const traces = [...plan.organisations, ...plan.projects, ...plan.links];

  return {
    dryRun,
    partners: {
      read: old.partners.length,
      ...countBy(["created", "reused", "carried"], partners),
      sameTitle: partners.filter((o) => o === "same-title").length,
      notCarried: titles(plan.partnerOutcomes),
      reusedOrganisations: plan.organisations
        .flatMap((t) =>
          t.traces.some((p) => plan.partnerOutcomes.get(p) === "reused")
            ? t.held!.id
            : [],
        )
        .sort(),
      websitesNotUrl: ids(
        old.partners.filter(
          (p) => p.website.value === null && p.website.reason === "not-url",
        ),
      ),
      descriptionsTooLong: ids(
        old.partners.filter((p) => tooLong(p.description)),
      ),
    },
    projects: {
      bubble: projectCounts("bubble"),
      directual: {
        ...directual,
        read: directual.read + old.mirroredProjects,
        mirrored: old.mirroredProjects,
      },
      stages: countBy(
        ["running", "completed"],
        created.map((p) => p.values.stage),
      ),
      descriptionsTooLong: ids(
        old.projects.filter((p) => tooLong(p.description)),
      ),
      repeatedTitles: repeatedTitles(plan)
        .map((group) =>
          group
            .map((p) => ({
              source: p.id,
              project: idOf(plan.projectOf.get(p)!),
            }))
            .sort((a, b) => (a.source < b.source ? -1 : 1)),
        )
        .sort((a, b) => (a[0]!.source < b[0]!.source ? -1 : 1)),
    },
    links: {
      listed: outcomes.length,
      created: rows.created,
      sameLink: rows["same-link"],
      reused: rows.reused,
      carried: rows.carried,
      notCarried: Object.fromEntries(
        LINK_REFUSED.map((reason) => [
          reason,
          plan.linkOutcomes
            .filter((o) => o.outcome === reason)
            .map((o) => ({ project: o.project.id, link: o.linkId })),
        ]),
      ) as Record<LinkRefused, { project: string; link: string }[]>,
      partnership: countBy(
        ["level", "label", "empty", "type-unknown"],
        plan.linkOutcomes.flatMap((o) => o.partnership ?? []),
      ),
    },
    partnerLinkRows: {
      bubble: {
        read: linkRows("bubble").length,
        listedByProjects: linkRows("bubble").length - unlisted.length,
        removedFromProjects: ids(removed),
        ofEvents: unlisted.length - removed.length,
      },
      directual: {
        read: linkRows("directual").length,
        listedByProjects: linkRows("directual").filter((l) => listed.has(l))
          .length,
      },
    },
    partnerTypes: {
      read: old.types.length,
      ...types,
      notLevels: having(plan.typeOutcomes, "not-level"),
    },
    kept: plan.kept,
    writes: {
      organisations: plan.organisations.filter((t) => t.held === null).length,
      organisationsChanged: plan.organisations.filter(isChange).length,
      investorRoles: plan.organisations.filter((t) => t.addInvestor).length,
      projects: created.length,
      projectsChanged: plan.projects.filter(isChange).length,
      links: plan.links.filter((t) => t.held === null).length,
      linksChanged: plan.links.filter(isChange).length,
      crosswalk:
        traces.reduce((sum, t) => sum + t.traces.length, 0) +
        plan.levels.length,
      crosswalkTouched: Object.values(plan.touched).flat().length,
    },
  };
}
