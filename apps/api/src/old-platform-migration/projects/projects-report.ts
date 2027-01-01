import { countBy } from "../count-by.js";
import { assertSums, type Counts } from "../report-sums.js";
import {
  isTooLong,
  TITLE_REFUSED,
  type TitleRefused,
} from "../source-values.js";
import type { OldProject } from "./project-records.js";
import {
  LINK_REFUSED,
  type KeptRow,
  type LinkRefused,
  type OrganisationTarget,
  type ProjectsPlan,
  type ProjectTarget,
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

interface NoLongerListed {
  readonly source: string;
  /** The link in DS. */
  readonly link: string;
}

/**
 * The run's one JSON line: counts, reasons, and ids of the old and the DS rows.
 * Never a title, a text or an address of a partner or a project.
 */
export interface ProjectsReport {
  readonly dryRun: boolean;
  /** `created + sameTitle + reused + reusedRetired + carried + notCarried = read`. */
  readonly partners: {
    readonly read: number;
    readonly created: number;
    /** Rows whose organisation has another old partner with the same title or of the same company of the list. */
    readonly sameTitle: number;
    /** Rows whose organisation was in DS before the import. */
    readonly reused: number;
    /** Rows whose organisation in DS an editor had retired: it is not touched. */
    readonly reusedRetired: number;
    readonly carried: number;
    readonly notCarried: Readonly<Record<TitleRefused, readonly string[]>>;
    /** Of `reused`: the organisations. */
    readonly reusedOrganisations: readonly string[];
    /** Of `reusedRetired`: the organisations. */
    readonly retiredOrganisations: readonly string[];
    /**
     * Different organisations whose titles differ only in quotes, dashes,
     * spaces or ё/е: possible doubles for an editor, not merged.
     * `organisation` is null when a dry run did not make it; `sources` are its
     * old partners, none for one that is DS's own.
     */
    readonly similarTitles: readonly (readonly {
      readonly organisation: string | null;
      readonly sources: readonly string[];
    }[])[];
    /**
     * The list of `joined-partners.ts`, whose `key` names a company here. On
     * every run, whatever an earlier one carried.
     */
    readonly joined: {
      /** Old partners under another title than the one that stays, on the organisation of their company. */
      readonly partners: number;
      /** A company none of whose titles an old partner has; else `key/n`, its title number n. */
      readonly notMet: readonly string[];
      /** Companies whose old partners stand on several organisations since earlier runs: not merged. */
      readonly twoOrganisations: readonly {
        readonly entry: string;
        readonly organisations: readonly string[];
      }[];
    };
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
    /** Old projects whose title a project of DS's own has, compared as `similarTitles`. */
    readonly titlesInDs: readonly {
      readonly source: string;
      readonly project: string | null;
      readonly inDs: readonly string[];
    }[];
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
    /** `listedByProjects + noLongerListed + removedFromProjects + ofEvents = read`. */
    readonly bubble: {
      readonly read: number;
      readonly listedByProjects: number;
      /** Carried by an earlier run; the link stands in DS, and an editor decides. */
      readonly noLongerListed: readonly NoLongerListed[];
      /** Never carried; they name a project that does not list them. */
      readonly removedFromProjects: readonly string[];
      readonly ofEvents: number;
    };
    readonly directual: {
      readonly read: number;
      readonly listedByProjects: number;
      readonly noLongerListed: readonly NoLongerListed[];
    };
  };
  /** `traced + carried + notLevels = read`. */
  readonly partnerTypes: {
    readonly read: number;
    readonly traced: number;
    readonly carried: number;
    readonly notLevels: readonly string[];
  };
  /** Rows the source no longer agrees with: for an editor. */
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

/**
 * `idOf`: the DS id of a row; null while it has none. Refuses when a sum does
 * not close, so a writing run is rolled back.
 */
export function projectsReport(
  plan: ProjectsPlan,
  dryRun: boolean,
  idOf: (row: ProjectTarget | OrganisationTarget) => string | null,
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
      read: old.rows[system === "bubble" ? "projects" : "directualProjects"],
      ...countBy(["created", "carried"], [...own.values()]),
      notCarried: titles(own),
    };
  };
  const directual = projectCounts("directual");
  const created = plan.projects.filter((p) => p.held === null);
  const outcomes = plan.linkOutcomes.map((o) => o.outcome);
  const rows = countBy(["created", "same-link", "reused", "carried"], outcomes);
  const listed = new Set(plan.linkOutcomes.flatMap((o) => o.record ?? []));
  const noLonger = new Map(
    plan.noLongerListed.map((n) => [n.record, n.linkId]),
  );
  const noLongerListed = (system: "bubble" | "directual") =>
    plan.noLongerListed
      .filter((n) => n.record.system === system)
      .map((n) => ({ source: n.record.id, link: n.linkId }));
  const linkRows = (system: "bubble" | "directual") =>
    old.links.filter((l) => l.system === system);
  const unlisted = linkRows("bubble").filter(
    (l) => !listed.has(l) && !noLonger.has(l),
  );
  const removed = unlisted.filter((l) => l.namesProject);
  const types = countBy(["traced", "carried"], [...plan.typeOutcomes.values()]);
  const traces = [...plan.organisations, ...plan.projects, ...plan.links];
  const organisationsOf = (outcome: "reused" | "reused-retired") =>
    plan.organisations
      .flatMap((t) =>
        t.traces.some((p) => plan.partnerOutcomes.get(p) === outcome)
          ? t.held!.id
          : [],
      )
      .sort();

  const report: ProjectsReport = {
    dryRun,
    partners: {
      read: old.rows.partners,
      ...countBy(["created", "reused", "carried"], partners),
      reusedRetired: partners.filter((o) => o === "reused-retired").length,
      sameTitle: partners.filter((o) => o === "same-title").length,
      notCarried: titles(plan.partnerOutcomes),
      reusedOrganisations: organisationsOf("reused"),
      retiredOrganisations: organisationsOf("reused-retired"),
      similarTitles: plan.similarOrganisations.map((group) =>
        group.map(({ organisation, sources }) => ({
          organisation:
            "values" in organisation ? idOf(organisation) : organisation.id,
          sources: sources.map((p) => p.id),
        })),
      ),
      joined: {
        partners: plan.joined.partners.length,
        notMet: plan.joined.notMet.flatMap(({ company, titles }) =>
          titles.length === company.titles.length
            ? company.key
            : titles.map((n) => `${company.key}/${n}`),
        ),
        twoOrganisations: plan.joined.severalOrganisations.map(
          ({ company, organisations }) => ({
            entry: company.key,
            organisations,
          }),
        ),
      },
      websitesNotUrl: ids(
        old.partners.filter(
          (p) => p.website.value === null && p.website.reason === "not-url",
        ),
      ),
      descriptionsTooLong: ids(
        old.partners.filter((p) => isTooLong(p.description)),
      ),
    },
    projects: {
      bubble: projectCounts("bubble"),
      directual: {
        ...directual,
        mirrored: old.mirroredProjects,
      },
      stages: countBy(
        ["running", "completed"],
        created.map((p) => p.values.stage),
      ),
      descriptionsTooLong: ids(
        old.projects.filter((p) => isTooLong(p.description)),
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
      titlesInDs: plan.titlesInDs.map(({ project, inDs }) => ({
        source: project.id,
        project: idOf(plan.projectOf.get(project)!),
        inDs: inDs.map((p) => p.id),
      })),
    },
    links: {
      listed: old.projects.reduce((n, p) => n + p.partnerLinks.length, 0),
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
        read: old.rows.partnerLinks,
        listedByProjects: linkRows("bubble").filter((l) => listed.has(l))
          .length,
        noLongerListed: noLongerListed("bubble"),
        removedFromProjects: ids(removed),
        ofEvents: unlisted.filter((l) => !l.namesProject).length,
      },
      directual: {
        read: old.rows.directualPartnerLinks,
        listedByProjects: linkRows("directual").filter((l) => listed.has(l))
          .length,
        noLongerListed: noLongerListed("directual"),
      },
    },
    partnerTypes: {
      read: old.rows.partnerTypes,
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

  const { bubble, directual: only } = report.projects;
  const { partnerLinkRows, partnerTypes, links } = report;
  const p = report.partners;
  // Counted from the lists of the report and held against the raw rows.
  const sums: Record<string, readonly [read: number, counts: Counts]> = {
    partners: [
      p.read,
      {
        created: p.created,
        sameTitle: p.sameTitle,
        reused: p.reused,
        reusedRetired: p.reusedRetired,
        carried: p.carried,
        ...p.notCarried,
      },
    ],
    "projects.bubble": [
      bubble.read,
      {
        created: bubble.created,
        carried: bubble.carried,
        ...bubble.notCarried,
      },
    ],
    "projects.directual": [
      only.read,
      {
        created: only.created,
        carried: only.carried,
        mirrored: only.mirrored,
        ...only.notCarried,
      },
    ],
    links: [
      links.listed,
      {
        created: links.created,
        sameLink: links.sameLink,
        reused: links.reused,
        carried: links.carried,
        ...links.notCarried,
      },
    ],
    "links.partnership": [links.created + links.sameLink, links.partnership],
    "partnerLinkRows.bubble": [
      partnerLinkRows.bubble.read,
      {
        listed: partnerLinkRows.bubble.listedByProjects,
        noLonger: partnerLinkRows.bubble.noLongerListed,
        removed: partnerLinkRows.bubble.removedFromProjects,
        ofEvents: partnerLinkRows.bubble.ofEvents,
      },
    ],
    partnerTypes: [
      partnerTypes.read,
      {
        traced: partnerTypes.traced,
        carried: partnerTypes.carried,
        notLevels: partnerTypes.notLevels,
      },
    ],
    // Every record this run carries gets its crosswalk row.
    "writes.crosswalk": [
      report.writes.crosswalk,
      {
        partners: p.created + p.sameTitle + p.reused + p.reusedRetired,
        projects: bubble.created + only.created,
        links: links.created + links.sameLink + links.reused,
        types: partnerTypes.traced,
      },
    ],
  };
  assertSums(sums);
  return report;
}
