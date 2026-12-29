import { ProjectOrganisationNoteSchema, type ProjectStage } from "@ds/schemas";

import { byCodeUnit } from "../people/source-records.js";
import {
  touchedRecords,
  traceKey,
  type Carried,
  type SourceRecordKey,
} from "../source-traces.js";
import {
  partnershipOf,
  type OldPartnership,
  type PartnershipLevelRow,
} from "./partnership-level.js";
import {
  similarTitleKey,
  titleKey,
  type OldPartner,
  type OldPartnerLink,
  type OldPartnerType,
  type OldProject,
  type OldProjects,
  type OldValue,
} from "./project-records.js";

type EntityStatus = "draft" | "published" | "retired";

/** Who wrote a stored row, read from the audit ledger. */
export interface Authorship {
  /** The migration inserted it. */
  readonly made: boolean;
  /** The columns, by their field names here, that somebody else has changed. */
  readonly edited: ReadonlySet<string>;
}
interface StoredRow extends Authorship {
  readonly id: string;
  readonly version: number;
}
export interface OrganisationValues {
  readonly title: string;
  readonly description: string | null;
  readonly websiteUrl: string | null;
}
export interface OrganisationState extends StoredRow, OrganisationValues {
  readonly status: EntityStatus;
  readonly createdAt: Date;
  /** It holds the investor role. */
  readonly investor: boolean;
}
export interface ProjectValues {
  readonly title: string;
  readonly description: string | null;
  readonly stage: ProjectStage;
}
export interface ProjectState extends StoredRow, ProjectValues {
  readonly status: EntityStatus;
}
export interface ProjectLinkValues {
  readonly partnershipLevelId: string | null;
  readonly note: string | null;
}
export interface ProjectLinkState extends StoredRow, ProjectLinkValues {
  readonly projectId: string;
  readonly organisationId: string;
  readonly status: "active" | "retired";
}

export interface DsState {
  readonly organisations: readonly OrganisationState[];
  readonly projects: readonly ProjectState[];
  readonly links: readonly ProjectLinkState[];
  /** The active ones. */
  readonly levels: readonly PartnershipLevelRow[];
  /** What earlier runs carried, by `traceKey`. */
  readonly carried: Readonly<
    Record<
      "organisations" | "projects" | "links" | "levels",
      ReadonlyMap<string, Carried>
    >
  >;
}

/** A DS row the run makes, changes or only gives a crosswalk row. */
interface Target<State, Values, Source> {
  /** Null: a new row, made of `values`. */
  readonly held: State | null;
  readonly values: Values;
  /** The changes of a stored row. */
  readonly patch: Partial<Values>;
  readonly createdAt: Date | null;
  readonly updatedAt: Date | null;
  /** The source records that get their crosswalk row in this run. */
  readonly traces: readonly Source[];
}
export interface OrganisationTarget extends Target<
  OrganisationState,
  OrganisationValues,
  OldPartner
> {
  readonly addInvestor: boolean;
}
export interface ProjectTarget extends Target<
  ProjectState,
  ProjectValues,
  OldProject
> {
  readonly slugText: string;
}
export interface LinkTarget extends Target<
  ProjectLinkState,
  ProjectLinkValues,
  OldPartnerLink
> {
  /** Of a new link. */
  readonly ends: {
    readonly project: ProjectTarget;
    readonly organisation: OrganisationTarget;
  } | null;
  readonly isPrimary: boolean;
}

export const TITLE_REFUSED = ["title-missing", "title-too-long"] as const;
export type TitleRefused = (typeof TITLE_REFUSED)[number];

export const LINK_REFUSED = [
  /** The list of the project names a row that raw does not hold. */
  "link-missing",
  /** Another project lists the row too and has it. */
  "listed-twice",
  "project-not-carried",
  "project-retired",
  "not-confirmed",
  "partner-unknown",
  "partner-not-carried",
  "organisation-retired",
  /** An editor took the investor role from the organisation. */
  "role-not-held",
  /** The label does not fit the note. */
  "label-too-long",
] as const;
export type LinkRefused = (typeof LINK_REFUSED)[number];

export type PartnerOutcome =
  | "created"
  /** Its organisation is made of, or found through, another old partner of the same title. */
  | "same-title"
  | "reused"
  /** Its organisation was in DS, but an editor had retired it. */
  | "reused-retired"
  | "carried"
  | TitleRefused;
export type ProjectOutcome = "created" | "carried" | TitleRefused;
export type LinkOutcome =
  "created" | "same-link" | "reused" | "carried" | LinkRefused;

/**
 * A stored row the source no longer agrees with, for an editor. A field: the
 * changed source has another value, and an editor has the row or the field.
 * `organisationId`, `projectId`: the link row names another partner, or
 * another project lists it. `not-confirmed`: the partnership no longer is.
 */
export interface KeptRow {
  readonly target: "organisations" | "projects" | "project_organisations";
  readonly id: string;
  readonly fields: readonly string[];
}

export interface ProjectsPlan {
  readonly old: OldProjects;
  readonly organisations: readonly OrganisationTarget[];
  readonly projects: readonly ProjectTarget[];
  readonly links: readonly LinkTarget[];
  readonly levels: readonly {
    readonly record: OldPartnerType;
    readonly levelId: string;
  }[];
  /** One per old partner, project and listed link. */
  readonly partnerOutcomes: ReadonlyMap<OldPartner, PartnerOutcome>;
  readonly projectOutcomes: ReadonlyMap<OldProject, ProjectOutcome>;
  readonly linkOutcomes: readonly {
    readonly project: OldProject;
    readonly linkId: string;
    /** Undefined: `link-missing`. */
    readonly record: OldPartnerLink | undefined;
    readonly outcome: LinkOutcome;
    /** Of a link that was or is made. */
    readonly partnership?: OldPartnership["kind"] | "type-unknown";
  }[];
  readonly typeOutcomes: ReadonlyMap<
    OldPartnerType,
    "traced" | "carried" | "not-level"
  >;
  /** The row of every carried old project, a new one included. */
  readonly projectOf: ReadonlyMap<OldProject, ProjectTarget>;
  readonly touched: Readonly<
    Record<"organisations" | "projects" | "links", readonly SourceRecordKey[]>
  >;
  readonly kept: readonly KeptRow[];
  /** Links in DS whose old project no longer lists their row. */
  readonly noLongerListed: readonly {
    readonly record: OldPartnerLink;
    readonly linkId: string;
  }[];
  /** Different organisations of nearly one title, an old partner's among them. */
  readonly similarOrganisations: readonly (readonly {
    /** A stored one, or a target of the plan. */
    readonly organisation: OrganisationState | OrganisationTarget;
    readonly sources: readonly OldPartner[];
  }[])[];
  /** Old projects whose title a project of DS's own already has. */
  readonly titlesInDs: readonly {
    readonly project: OldProject;
    readonly inDs: readonly ProjectState[];
  }[];
}

const time = (d: Date | null) => d?.getTime() ?? 0;
const byId = (a: SourceRecordKey, b: SourceRecordKey) =>
  byCodeUnit(traceKey(a), traceKey(b));
/** The newest first. */
const byChange = (a: SourceRecordKey, b: SourceRecordKey) =>
  time(b.modifiedAt) - time(a.modifiedAt) || byId(a, b);

/** Undefined: the source has a value that DS cannot hold. */
const valueOf = (v: OldValue) =>
  v.value ?? (v.reason === "empty" ? null : undefined);

const titleRefused = (title: OldValue): TitleRefused | null =>
  title.value !== null
    ? null
    : title.reason === "empty"
      ? "title-missing"
      : "title-too-long";

/** What a changed source changes in a stored row, and what it may not. */
function sourceChanges<V extends object>(
  held: V & Authorship,
  open: boolean,
  source: Partial<V>,
): { patch: Partial<V>; kept: string[] } {
  const patch: Partial<V> = {};
  const kept: string[] = [];
  for (const field of Object.keys(source) as (keyof V & string)[]) {
    if (source[field] === undefined || source[field] === held[field]) continue;
    if (open && held.made && !held.edited.has(field))
      patch[field] = source[field];
    else kept.push(field);
  }
  return { patch, kept };
}

/**
 * Old partners, projects and the partners of projects + the DS state → the
 * rows to make and to change. Pure; the result does not depend on the order of
 * the raw rows. `./README.md` holds the rules.
 */
export function planProjects(old: OldProjects, state: DsState): ProjectsPlan {
  const kept: KeptRow[] = [];
  const organisations = planOrganisations(old.partners, state, kept);
  const projects = planProjectRows(old.projects, state, kept);
  const links = planLinks(old, state, organisations.of, projects.of, kept);
  const partnership = partnershipOf(state.levels);
  const levels: { record: OldPartnerType; levelId: string }[] = [];
  const typeOutcomes = new Map(
    [...old.types].sort(byId).map((record) => {
      if (state.carried.levels.has(traceKey(record)))
        return [record, "carried" as const];
      const p = partnership(record.title);
      if (p.kind !== "level") return [record, "not-level" as const];
      levels.push({ record, levelId: p.level.id });
      return [record, "traced" as const];
    }),
  );
  const listed = new Set(links.outcomes.flatMap((o) => o.record ?? []));
  const noLongerListed = [...old.links].sort(byId).flatMap((record) => {
    const before = state.carried.links.get(traceKey(record));
    return before === undefined || listed.has(record)
      ? []
      : { record, linkId: before.targetId };
  });
  return {
    old,
    // A row that neither changes nor gets a trace is no target of the run.
    organisations: organisations.targets.filter(
      (t) => t.traces.length > 0 || Object.keys(t.patch).length > 0,
    ),
    projects: projects.targets.filter(
      (t) => t.traces.length > 0 || Object.keys(t.patch).length > 0,
    ),
    links: links.targets,
    levels,
    partnerOutcomes: organisations.outcomes,
    projectOutcomes: projects.outcomes,
    linkOutcomes: links.outcomes,
    typeOutcomes,
    projectOf: projects.of,
    touched: {
      organisations: touchedRecords(
        [...old.partners].sort(byId),
        state.carried.organisations,
      ),
      projects: touchedRecords(
        [...old.projects].sort(byId),
        state.carried.projects,
      ),
      links: touchedRecords([...listed], state.carried.links),
    },
    kept,
    noLongerListed,
    similarOrganisations: similarOrganisations(state, organisations.of),
    titlesInDs: titlesInDs(state, projects.of),
  };
}

/** A retired organisation is no double any more: an editor has decided. */
function similarOrganisations(
  state: DsState,
  of: ReadonlyMap<OldPartner, OrganisationTarget>,
): ProjectsPlan["similarOrganisations"] {
  type Entry = ProjectsPlan["similarOrganisations"][number][number];
  const sources = new Map<OrganisationTarget, OldPartner[]>();
  for (const [partner, target] of of)
    sources.set(target, [...(sources.get(target) ?? []), partner]);
  const targeted = new Set([...sources.keys()].map((t) => t.held?.id));
  const groups = new Map<string, Entry[]>();
  const add = (title: string, entry: Entry) => {
    const key = similarTitleKey(title);
    if (key !== "") groups.set(key, [...(groups.get(key) ?? []), entry]);
  };
  for (const [target, partners] of [...sources]
    .map(([t, p]) => [t, p.sort(byId)] as const)
    .sort(([, a], [, b]) => byId(a[0]!, b[0]!)))
    if (target.held?.status !== "retired")
      add(target.held?.title ?? target.values.title, {
        organisation: target,
        sources: partners,
      });
  for (const o of [...state.organisations].sort((a, b) =>
    byCodeUnit(a.id, b.id),
  ))
    if (o.status !== "retired" && !targeted.has(o.id))
      add(o.title, { organisation: o, sources: [] });
  return [...groups.values()].filter(
    (g) => g.length > 1 && g.some((e) => e.sources.length > 0),
  );
}

function titlesInDs(
  state: DsState,
  of: ReadonlyMap<OldProject, ProjectTarget>,
): ProjectsPlan["titlesInDs"] {
  const old = new Set([...of.values()].map((t) => t.held?.id));
  const own = new Map<string, ProjectState[]>();
  for (const p of [...state.projects].sort((a, b) => byCodeUnit(a.id, b.id)))
    if (p.status !== "retired" && !old.has(p.id)) {
      const key = similarTitleKey(p.title);
      own.set(key, [...(own.get(key) ?? []), p]);
    }
  return [...of]
    .sort(([a], [b]) => byId(a, b))
    .flatMap(([project, target]) => {
      const inDs = own.get(
        similarTitleKey(target.held?.title ?? target.values.title),
      );
      return inDs === undefined || target.held?.status === "retired"
        ? []
        : { project, inDs };
    });
}

/** The organisation that stands for a title: a published one, else a draft, else a retired one; the oldest. */
function organisationsByTitle(rows: readonly OrganisationState[]) {
  const rank = { published: 0, draft: 1, retired: 2 };
  const found = new Map<string, OrganisationState>();
  for (const o of [...rows].sort(
    (a, b) =>
      rank[a.status] - rank[b.status] ||
      time(a.createdAt) - time(b.createdAt) ||
      byCodeUnit(a.id, b.id),
  )) {
    const key = titleKey(o.title);
    if (!found.has(key)) found.set(key, o);
  }
  return found;
}

/** The newest filled value of the rows of one organisation. */
const newest = (
  records: readonly OldPartner[],
  field: "description" | "website",
) =>
  records.map((r) => valueOf(r[field])).find((v) => v != null) ??
  (records.some((r) => valueOf(r[field]) === undefined) ? undefined : null);

function planOrganisations(
  partners: readonly OldPartner[],
  state: DsState,
  kept: KeptRow[],
) {
  const { carried } = state;
  const stored = new Map(state.organisations.map((o) => [o.id, o]));
  const reached = new Set(
    [...carried.organisations.values()].map((c) => c.targetId),
  );
  const outcomes = new Map<OldPartner, PartnerOutcome>();
  const groups = new Map<
    string,
    {
      held: OrganisationState | null;
      records: OldPartner[];
      traces: OldPartner[];
    }
  >();
  const join = (key: string, held: OrganisationState | null, r: OldPartner) => {
    const group = groups.get(key) ?? { held, records: [], traces: [] };
    groups.set(key, group);
    group.records.push(r);
    return group;
  };

  const newestFirst = [...partners].sort(byChange);
  const carriedTitle = new Map<string, OrganisationState>();
  for (const r of newestFirst) {
    const before = carried.organisations.get(traceKey(r));
    if (before === undefined) continue;
    const held = stored.get(before.targetId)!;
    outcomes.set(r, "carried");
    join(held.id, held, r);
    if (r.titleKey !== "" && !carriedTitle.has(r.titleKey))
      carriedTitle.set(r.titleKey, held);
  }
  const byTitle = organisationsByTitle(state.organisations);
  for (const r of newestFirst) {
    if (outcomes.has(r)) continue;
    const refused = titleRefused(r.title);
    if (refused !== null) {
      outcomes.set(r, refused);
      continue;
    }
    const held =
      carriedTitle.get(r.titleKey) ?? byTitle.get(r.titleKey) ?? null;
    const group = join(held?.id ?? `new ${r.titleKey}`, held, r);
    outcomes.set(
      r,
      group.records.length > 1
        ? "same-title"
        : held === null
          ? "created"
          : held.status === "retired"
            ? "reused-retired"
            : "reused",
    );
    group.traces.push(r);
  }

  const of = new Map<OldPartner, OrganisationTarget>();
  const targets = [...groups.values()].map(({ held, records, traces }) => {
    const title = records.find((r) => r.title.value !== null)?.title.value;
    const description = newest(records, "description");
    const websiteUrl = newest(records, "website");
    let patch: Partial<OrganisationValues> = {};
    if (held !== null && !reached.has(held.id)) {
      // The first run that finds the organisation fills a draft; an editor may
      // empty the field later, so no other run does.
      if (held.status === "draft")
        patch = {
          ...(held.description === null && description ? { description } : {}),
          ...(held.websiteUrl === null && websiteUrl ? { websiteUrl } : {}),
        };
    } else if (
      held !== null &&
      touchedRecords(records, carried.organisations).length > 0
    ) {
      const changes = sourceChanges<OrganisationValues>(
        held,
        held.status === "draft",
        {
          ...(title == null ? {} : { title }),
          ...(description === undefined ? {} : { description }),
          ...(websiteUrl === undefined ? {} : { websiteUrl }),
        },
      );
      patch = changes.patch;
      if (changes.kept.length > 0)
        kept.push({
          target: "organisations",
          id: held.id,
          fields: changes.kept,
        });
    }
    const created = records.flatMap((r) => r.createdAt ?? []);
    const target: OrganisationTarget = {
      held,
      values: {
        title: title ?? held!.title,
        description: description ?? null,
        websiteUrl: websiteUrl ?? null,
      },
      patch,
      createdAt:
        created.length === 0
          ? null
          : new Date(Math.min(...created.map((d) => d.getTime()))),
      updatedAt: records[0]!.updatedAt,
      traces: [...traces].sort(byId),
      addInvestor:
        held === null ||
        (!reached.has(held.id) && held.status !== "retired" && !held.investor),
    };
    for (const r of records) of.set(r, target);
    return target;
  });
  // The order the page addresses are given out in.
  targets.sort(
    (a, b) =>
      time(a.createdAt) - time(b.createdAt) ||
      byCodeUnit(a.values.title, b.values.title),
  );
  return { targets, of, outcomes };
}

function planProjectRows(
  records: readonly OldProject[],
  state: DsState,
  kept: KeptRow[],
) {
  const { carried } = state;
  const stored = new Map(state.projects.map((p) => [p.id, p]));
  const outcomes = new Map<OldProject, ProjectOutcome>();
  const of = new Map<OldProject, ProjectTarget>();
  const targets: ProjectTarget[] = [];
  // The newest first: a new project goes last in the display order.
  for (const r of [...records].sort(
    (a, b) => time(b.createdAt) - time(a.createdAt) || byId(a, b),
  )) {
    const before = carried.projects.get(traceKey(r));
    const refused = titleRefused(r.title);
    if (before === undefined && refused !== null) {
      outcomes.set(r, refused);
      continue;
    }
    const held = before === undefined ? null : stored.get(before.targetId)!;
    const description = valueOf(r.description);
    let patch: Partial<ProjectValues> = {};
    if (held !== null && touchedRecords([r], carried.projects).length > 0) {
      const changes = sourceChanges<ProjectValues>(
        held,
        held.status === "draft",
        {
          ...(r.title.value === null ? {} : { title: r.title.value }),
          ...(description === undefined ? {} : { description }),
          stage: r.stage,
        },
      );
      patch = changes.patch;
      if (changes.kept.length > 0)
        kept.push({ target: "projects", id: held.id, fields: changes.kept });
    }
    const target: ProjectTarget = {
      held,
      values: {
        title: r.title.value ?? held!.title,
        description: description ?? null,
        stage: r.stage,
      },
      patch,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      traces: held === null ? [r] : [],
      slugText: r.slugText,
    };
    outcomes.set(r, held === null ? "created" : "carried");
    of.set(r, target);
    targets.push(target);
  }
  return { targets, of, outcomes };
}

function planLinks(
  old: OldProjects,
  state: DsState,
  organisationOf: ReadonlyMap<OldPartner, OrganisationTarget>,
  projectOf: ReadonlyMap<OldProject, ProjectTarget>,
  kept: KeptRow[],
) {
  const { carried } = state;
  const partnership = partnershipOf(state.levels);
  const rows = new Map(old.links.map((l) => [traceKey(l), l]));
  const partnerById = new Map(old.partners.map((p) => [p.id, p]));
  const partnerByTitle = new Map(
    [...old.partners]
      .sort(byId)
      .filter((p) => p.titleKey !== "")
      .map((p) => [p.titleKey, p]),
  );
  const stored = new Map(state.links.map((l) => [l.id, l]));
  const storedPair = new Map(
    state.links.map((l) => [`${l.projectId} ${l.organisationId}`, l]),
  );
  const linked = new Set(state.links.map((l) => l.projectId));

  /** Bubble's row wins; a project only Directual has may list a row only Directual has. */
  const rowOf = (project: OldProject, id: string) => {
    const at = (system: "bubble" | "directual") =>
      rows.get(traceKey({ system, entity: "partners_projects", id }));
    return (
      at("bubble") ??
      (project.system === "directual" ? at("directual") : undefined)
    );
  };
  const partnerOf = ({ partner }: OldPartnerLink) =>
    "id" in partner
      ? partnerById.get(partner.id)
      : partnerByTitle.get(partner.titleKey);
  const read = (record: OldPartnerLink) => {
    const p: OldPartnership | { kind: "type-unknown" } =
      record.type === undefined
        ? { kind: "type-unknown" }
        : partnership(record.type);
    return {
      kind: p.kind,
      values: {
        partnershipLevelId: p.kind === "level" ? p.level.id : null,
        note: p.kind === "label" ? p.label : null,
      } satisfies ProjectLinkValues,
    };
  };

  const outcomes: ProjectsPlan["linkOutcomes"][number][] = [];
  const targets: LinkTarget[] = [];
  const taken = new Set<OldPartnerLink>();
  for (const project of [...old.projects].sort(byId)) {
    const target = projectOf.get(project);
    /** The new links of the project, by their organisation, in the order of the list. */
    const made = new Map<OrganisationTarget, OldPartnerLink[]>();

    const outcomeOf = (record: OldPartnerLink | undefined): LinkOutcome => {
      if (record === undefined) return "link-missing";
      if (taken.has(record)) return "listed-twice";
      taken.add(record);
      const before = carried.links.get(traceKey(record));
      const { kind, values } = read(record);
      if (before !== undefined) {
        const held = stored.get(before.targetId)!;
        const differs: string[] = [];
        // The link stays; it is named until an editor retires it.
        if (held.status === "active" && kind === "not-confirmed")
          differs.push(kind);
        if (held.status === "active" && target?.held?.id !== held.projectId)
          differs.push("projectId");
        if (
          touchedRecords([record], carried.links).length > 0 &&
          kind !== "not-confirmed"
        ) {
          const changes = sourceChanges<ProjectLinkValues>(
            held,
            held.status === "active",
            values,
          );
          const partner = partnerOf(record);
          const now = partner && organisationOf.get(partner)?.held?.id;
          if (now !== undefined && now !== held.organisationId)
            differs.push("organisationId");
          differs.unshift(...changes.kept);
          if (Object.keys(changes.patch).length > 0)
            targets.push({
              held,
              values,
              patch: changes.patch,
              createdAt: null,
              updatedAt: null,
              traces: [],
              ends: null,
              isPrimary: false,
            });
        }
        if (differs.length > 0)
          kept.push({
            target: "project_organisations",
            id: held.id,
            fields: differs,
          });
        return "carried";
      }
      if (target === undefined) return "project-not-carried";
      if (target.held?.status === "retired") return "project-retired";
      if (kind === "not-confirmed") return kind;
      const partner = partnerOf(record);
      if (partner === undefined) return "partner-unknown";
      const organisation = organisationOf.get(partner);
      if (organisation === undefined) return "partner-not-carried";
      if (organisation.held?.status === "retired")
        return "organisation-retired";
      if (!organisation.addInvestor && !organisation.held!.investor)
        return "role-not-held";
      if (!ProjectOrganisationNoteSchema.safeParse(values.note).success)
        return "label-too-long";
      const pair =
        target.held && organisation.held
          ? storedPair.get(`${target.held.id} ${organisation.held.id}`)
          : undefined;
      if (pair !== undefined) {
        targets.push({
          held: pair,
          values,
          patch: {},
          createdAt: null,
          updatedAt: null,
          traces: [record],
          ends: null,
          isPrimary: false,
        });
        return "reused";
      }
      const same = made.get(organisation);
      if (same !== undefined) {
        same.push(record);
        return "same-link";
      }
      made.set(organisation, [record]);
      return "created";
    };

    for (const linkId of project.partnerLinks) {
      const record = rowOf(project, linkId);
      const outcome = outcomeOf(record);
      outcomes.push({
        project,
        linkId,
        record,
        outcome,
        ...(record !== undefined &&
        (outcome === "created" || outcome === "same-link")
          ? { partnership: read(record).kind }
          : {}),
      });
    }
    let first = target?.held === null || !linked.has(target?.held?.id ?? "");
    for (const [organisation, records] of made) {
      // Two rows of one partner: the one with a level says more than the other.
      const main =
        records.find((r) => read(r).kind === "level") ??
        records.find((r) => read(r).kind === "label") ??
        records[0]!;
      targets.push({
        held: null,
        values: read(main).values,
        patch: {},
        createdAt: main.createdAt,
        updatedAt: main.updatedAt,
        traces: records,
        ends: { project: target!, organisation },
        isPrimary: first,
      });
      first = false;
    }
  }
  return { targets, outcomes };
}
