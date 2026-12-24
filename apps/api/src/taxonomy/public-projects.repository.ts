import { Inject, Injectable } from "@nestjs/common";
import {
  and,
  asc,
  count,
  eq,
  inArray,
  isNull,
  type SQL,
  sql,
} from "drizzle-orm";
import type { DrizzleHandle, Project } from "@ds/db";
import {
  eventProjects,
  events,
  experts,
  organisationRoles,
  organisations,
  projectExperts,
  projectOrganisations,
  projectOutputKinds,
  projectResults,
  projects,
} from "@ds/db";
import {
  type ProjectStage,
  ProjectStageSchema,
  PUBLIC_LIST_FACET_OPTIONS_MAX,
  type PublicProjectListQuery,
  type PublicProjectSelection,
} from "@ds/schemas";
import { textSearchCondition } from "../common/text-search.js";
import { DRIZZLE_DB } from "../database/database.tokens.js";
import { ACTIVE_EVENT } from "../events/events.repository.js";
import {
  organisationPageSlug,
  organisationPubliclyDisplayed,
  publicOrganisationColumns,
  type PublicOrganisationRow,
} from "./organisation-public-display.js";
import {
  activeProjectOrganisationLink,
  projectIdsOfOrganisation,
} from "./organisation-links.js";
import { projectPubliclyVisible } from "./project-public-visibility.js";

// 030 EARS-8 / EARS-9 / EARS-13 (#3505) — the reads behind the Academy's
// catalog, scale line and project page (030-design §«Public projection»).
//
// Every read is scoped by the ONE `projectPubliclyVisible` predicate
// (published, non-retired, ≥1 result) and projects organisations only through
// the 032 display predicate and column set — no copy of either rule here.

/**
 * The event states a broadcast counts in on the scale line and the since-year
 * (030 EARS-9): the 012 public states plus `in_archive`, an event whose
 * recording sits in the archive — it was held, so it is a broadcast.
 */
export const BROADCAST_EVENT_STATES = [
  "published",
  "live",
  "ended",
  "in_archive",
] as const;

/** 050 EARS-19 — one answer of the catalog, before its cards are built. */
export interface PublicProjectListRows {
  rows: Project[];
  total: number;
  listTotal: number;
  /** In the declared order of the stages. */
  stageOptions: { value: ProjectStage; count: number }[];
  /** By title. */
  outputOptions: { value: string; label: string; count: number }[];
}

export interface PublicCatalogInvestorRow {
  projectId: string;
  /** The partner page, `null` when the organisation has none (032 EARS-24). */
  pageSlug: string | null;
  title: string;
  logoKey: string | null;
}

export interface PublicProjectOrganisationRow extends PublicOrganisationRow {
  /** The partner page, `null` when the organisation has none (032 EARS-24). */
  pageSlug: string | null;
  roleTitle: string;
  note: string | null;
  isPrimary: boolean;
}

export interface PublicProjectResultRow {
  kindTitle: string;
  title: string;
  description: string | null;
  storefrontUrl: string | null;
}

export interface BroadcastFigures {
  broadcasts: number;
  firstYear: number | null;
}

/**
 * 030 EARS-8 — a project's outputs: the titles of the distinct kinds of its
 * results, in result order. Shared by the catalog card and by the projects of
 * an expert (031 EARS-7).
 */
export function outputsByProject(
  results: readonly { projectId: string; kindTitle: string }[],
): Map<string, string[]> {
  const outputs = new Map<string, string[]>();
  for (const { projectId, kindTitle } of results) {
    const list = outputs.get(projectId) ?? [];
    if (!list.includes(kindTitle)) list.push(kindTitle);
    outputs.set(projectId, list);
  }
  return outputs;
}

interface OutputKindRow {
  value: string;
  label: string;
  stage: ProjectStage;
  count: number;
}

const sum = (values: readonly number[]) => values.reduce((a, b) => a + b, 0);

/**
 * 050 EARS-19 — the options of «Результат»: `count` is the projects of the
 * picked stages, one project having one stage. The picked kinds come before
 * the cap.
 */
function outputOptions(
  kinds: readonly OutputKindRow[],
  stages: readonly ProjectStage[],
  picked: readonly string[],
): PublicProjectListRows["outputOptions"] {
  const options = new Map<
    string,
    PublicProjectListRows["outputOptions"][number]
  >();
  for (const { value, label, stage, count } of kinds) {
    const option = options.get(value) ?? { value, label, count: 0 };
    if (stages.length === 0 || stages.includes(stage)) option.count += count;
    options.set(value, option);
  }
  const answered = new Set(
    [...picked, ...options.keys()].slice(0, PUBLIC_LIST_FACET_OPTIONS_MAX),
  );
  return [...options.values()].filter(({ value }) => answered.has(value));
}

/** The projects with a result of any of the named kinds; no kind is no condition. */
function withOutputOf(
  db: DrizzleHandle["db"],
  slugs: readonly string[],
): SQL | undefined {
  if (slugs.length === 0) return undefined;
  return inArray(
    projects.id,
    db
      .select({ id: projectResults.projectId })
      .from(projectResults)
      .innerJoin(
        projectOutputKinds,
        eq(projectOutputKinds.id, projectResults.outputKindId),
      )
      .where(inArray(projectOutputKinds.slug, [...slugs])),
  );
}

@Injectable()
export class PublicProjectsRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleHandle["db"]) {}

  /**
   * EARS-8, 050 EARS-20 — the catalog: the first `limit` matches, active stages
   * first, then the operator's order; both totals; the options of «Стадия» and
   * «Результат». `onHome` (EARS-22) narrows the whole list, so the totals and
   * the options are counted under it too.
   */
  async listCatalog(
    query: PublicProjectListQuery,
    { onHome }: PublicProjectSelection,
  ): Promise<PublicProjectListRows> {
    const list = and(
      projectPubliclyVisible,
      onHome ? eq(projects.showOnHome, true) : undefined,
    )!;
    const search = textSearchCondition(
      [projects.title, projects.description],
      query.q,
    );
    const kinds = await this.outputKindsByStage(list, search);
    // A picked value that is no option of the list is ignored (050 EARS-10).
    // A public project has a result, so `kinds` names every stage of the list.
    const stages = query.stage.filter((stage) =>
      kinds.some((kind) => kind.stage === stage),
    );
    const outputs = query.output.filter((slug) =>
      kinds.some((kind) => kind.value === slug),
    );
    const matchesButStage = and(search, withOutputOf(this.db, outputs));
    const [rows, byStage] = await Promise.all([
      this.inCatalogOrder(
        and(
          list,
          matchesButStage,
          stages.length > 0 ? inArray(projects.stage, stages) : undefined,
        ),
      ).limit(query.limit),
      this.db
        .select({
          value: projects.stage,
          listed: count(),
          count: matchesButStage
            ? sql<number>`(count(*) FILTER (WHERE ${matchesButStage}))::int`
            : count(),
        })
        .from(projects)
        .where(list)
        .groupBy(projects.stage),
    ]);
    const picked = byStage.filter(
      ({ value }) => stages.length === 0 || stages.includes(value),
    );
    return {
      rows,
      total: sum(picked.map((stage) => stage.count)),
      listTotal: sum(byStage.map((stage) => stage.listed)),
      stageOptions: ProjectStageSchema.options.flatMap((value) =>
        byStage
          .filter((stage) => stage.value === value)
          .map((stage) => ({ value, count: stage.count })),
      ),
      outputOptions: outputOptions(kinds, stages, outputs),
    };
  }

  /**
   * 050 EARS-4 — the kinds of result the projects of the list declare, by
   * title, each split by stage with its projects under the search. A retired
   * kind stays while a project declares it: the card names it too.
   */
  private outputKindsByStage(
    list: SQL,
    search: SQL | undefined,
  ): Promise<OutputKindRow[]> {
    return this.db
      .select({
        value: projectOutputKinds.slug,
        label: projectOutputKinds.title,
        stage: projects.stage,
        count: search
          ? sql<number>`(count(DISTINCT ${projects.id}) FILTER (WHERE ${search}))::int`
          : sql<number>`count(DISTINCT ${projects.id})::int`,
      })
      .from(projectResults)
      .innerJoin(
        projectOutputKinds,
        eq(projectOutputKinds.id, projectResults.outputKindId),
      )
      .innerJoin(projects, eq(projects.id, projectResults.projectId))
      .where(list)
      .groupBy(projectOutputKinds.id, projects.stage)
      .orderBy(asc(projectOutputKinds.title), asc(projectOutputKinds.slug));
  }

  /** 032 EARS-17 — the first `limit` public projects of an organisation, and how many it has. */
  async listOfOrganisation(
    organisationId: string,
    limit: number,
  ): Promise<{ rows: Project[]; total: number }> {
    const own = inArray(
      projects.id,
      projectIdsOfOrganisation(this.db, organisationId),
    );
    const [rows, totals] = await Promise.all([
      this.inCatalogOrder(own).limit(limit),
      this.db
        .select({ value: sql<number>`count(*)::int` })
        .from(projects)
        .where(and(projectPubliclyVisible, own)),
    ]);
    return { rows, total: totals[0]?.value ?? 0 };
  }

  /**
   * 032 EARS-21 — the `total` of {@link listOfOrganisation} for each named
   * organisation, in one query; one without a public project is absent.
   */
  async countsOfOrganisations(
    organisationIds: readonly string[],
  ): Promise<Map<string, number>> {
    if (organisationIds.length === 0) return new Map();
    const rows = await this.db
      .select({
        organisationId: projectOrganisations.organisationId,
        value: sql<number>`count(DISTINCT ${projects.id})::int`,
      })
      .from(projectOrganisations)
      .innerJoin(projects, eq(projects.id, projectOrganisations.projectId))
      .where(
        and(
          inArray(projectOrganisations.organisationId, [...organisationIds]),
          activeProjectOrganisationLink,
          projectPubliclyVisible,
        ),
      )
      .groupBy(projectOrganisations.organisationId);
    return new Map(rows.map((row) => [row.organisationId, row.value]));
  }

  private inCatalogOrder(narrow: SQL | undefined) {
    return this.db
      .select()
      .from(projects)
      .where(and(projectPubliclyVisible, narrow))
      .orderBy(
        sql`(${projects.stage} = 'completed')`,
        sql`${projects.displayPosition} ASC NULLS LAST`,
        asc(projects.id),
      );
  }

  /** EARS-13 — a public project by canonical UUID or slug; `null` for every other case alike. */
  async findPublic(key: {
    id?: string;
    slug?: string;
  }): Promise<Project | null> {
    const where = key.id
      ? eq(projects.id, key.id)
      : eq(projects.slug, key.slug!);
    const [row] = await this.db
      .select()
      .from(projects)
      .where(and(where, projectPubliclyVisible));
    return row ?? null;
  }

  /** The results of the named projects, each project's in `position` order. */
  resultsOf(
    projectIds: readonly string[],
  ): Promise<(PublicProjectResultRow & { projectId: string })[]> {
    if (projectIds.length === 0) return Promise.resolve([]);
    return this.db
      .select({
        projectId: projectResults.projectId,
        kindTitle: projectOutputKinds.title,
        title: projectResults.title,
        description: projectResults.description,
        storefrontUrl: projectResults.storefrontUrl,
      })
      .from(projectResults)
      .innerJoin(
        projectOutputKinds,
        eq(projectOutputKinds.id, projectResults.outputKindId),
      )
      .where(inArray(projectResults.projectId, [...projectIds]))
      .orderBy(asc(projectResults.projectId), asc(projectResults.position));
  }

  /** The displayable «Инвестор проекта» organisation of each named project (≤1 by the partial unique index). */
  investorsOf(
    projectIds: readonly string[],
  ): Promise<PublicCatalogInvestorRow[]> {
    if (projectIds.length === 0) return Promise.resolve([]);
    return this.db
      .select({
        projectId: projectOrganisations.projectId,
        pageSlug: organisationPageSlug,
        title: publicOrganisationColumns.title,
        logoKey: publicOrganisationColumns.logoKey,
      })
      .from(projectOrganisations)
      .innerJoin(
        organisations,
        eq(organisations.id, projectOrganisations.organisationId),
      )
      .where(
        and(
          inArray(projectOrganisations.projectId, [...projectIds]),
          eq(projectOrganisations.status, "active"),
          isNull(projectOrganisations.deletedAt),
          eq(projectOrganisations.isPrimary, true),
          organisationPubliclyDisplayed,
        ),
      );
  }

  /** EARS-9 — the number of public projects. */
  async countPublic(): Promise<number> {
    const [row] = await this.db
      .select({ value: sql<number>`count(*)::int` })
      .from(projects)
      .where(projectPubliclyVisible);
    return row?.value ?? 0;
  }

  /**
   * EARS-9 / EARS-13 — distinct non-removed broadcast events linked by an
   * active `event_projects` row to a public project (optionally one project),
   * and the UTC year of the earliest start among them (the same zone as the
   * first-publish fallback).
   */
  async broadcastFigures(projectId?: string): Promise<BroadcastFigures> {
    const [row] = await this.db
      .select({
        broadcasts: sql<number>`count(DISTINCT ${events.id})::int`,
        firstYear: sql<
          number | null
        >`min(extract(year from ${events.startsAt} AT TIME ZONE 'UTC'))::int`,
      })
      .from(eventProjects)
      .innerJoin(events, eq(events.id, eventProjects.eventId))
      .innerJoin(projects, eq(projects.id, eventProjects.projectId))
      .where(
        and(
          eq(eventProjects.status, "active"),
          ACTIVE_EVENT,
          inArray(events.state, [...BROADCAST_EVENT_STATES]),
          projectPubliclyVisible,
          projectId ? eq(projects.id, projectId) : undefined,
        ),
      );
    return {
      broadcasts: row?.broadcasts ?? 0,
      firstYear: row?.firstYear ?? null,
    };
  }

  /** EARS-13 — the active curator link's published expert, name parts only. */
  async curatorOf(projectId: string): Promise<{
    familyName: string | null;
    givenName: string | null;
    patronymic: string | null;
  } | null> {
    const [row] = await this.db
      .select({
        familyName: experts.familyName,
        givenName: experts.givenName,
        patronymic: experts.patronymic,
      })
      .from(projectExperts)
      .innerJoin(experts, eq(experts.id, projectExperts.expertId))
      .where(
        and(
          eq(projectExperts.projectId, projectId),
          eq(projectExperts.role, "curator"),
          ...publishedExpertLink(),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  /** EARS-13 — active links to published experts. */
  async countExperts(projectId: string): Promise<number> {
    const [row] = await this.db
      .select({ value: sql<number>`count(*)::int` })
      .from(projectExperts)
      .innerJoin(experts, eq(experts.id, projectExperts.expertId))
      .where(
        and(eq(projectExperts.projectId, projectId), ...publishedExpertLink()),
      );
    return row?.value ?? 0;
  }

  /** EARS-13 — whether the project has any active «Инвестор проекта» link, displayable or not. */
  async hasActiveInvestorLink(projectId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ id: projectOrganisations.id })
      .from(projectOrganisations)
      .where(
        and(
          eq(projectOrganisations.projectId, projectId),
          eq(projectOrganisations.status, "active"),
          isNull(projectOrganisations.deletedAt),
          eq(projectOrganisations.isPrimary, true),
        ),
      )
      .limit(1);
    return row !== undefined;
  }

  /** EARS-13 — the displayable organisations of a project: the investor first, then by title. */
  organisationsOf(projectId: string): Promise<PublicProjectOrganisationRow[]> {
    return this.db
      .select({
        ...publicOrganisationColumns,
        pageSlug: organisationPageSlug,
        roleTitle: organisationRoles.title,
        note: projectOrganisations.note,
        isPrimary: projectOrganisations.isPrimary,
      })
      .from(projectOrganisations)
      .innerJoin(
        organisations,
        eq(organisations.id, projectOrganisations.organisationId),
      )
      .innerJoin(
        organisationRoles,
        eq(organisationRoles.id, projectOrganisations.roleId),
      )
      .where(
        and(
          eq(projectOrganisations.projectId, projectId),
          eq(projectOrganisations.status, "active"),
          isNull(projectOrganisations.deletedAt),
          organisationPubliclyDisplayed,
        ),
      )
      .orderBy(
        sql`${projectOrganisations.isPrimary} DESC`,
        asc(organisations.title),
        asc(organisations.id),
      );
  }
}

/** An active project↔expert link whose expert is published — the 012 public expert rule. */
function publishedExpertLink() {
  return [
    eq(projectExperts.status, "active"),
    isNull(projectExperts.deletedAt),
    eq(experts.status, "published"),
    isNull(experts.deletedAt),
    isNull(experts.contentRemovedAt),
  ];
}
