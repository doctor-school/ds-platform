import { Inject, Injectable } from "@nestjs/common";
import { and, asc, count, desc, eq, inArray, type SQL, sql } from "drizzle-orm";
import type { DrizzleHandle } from "@ds/db";
import {
  organisationRoleAssignments,
  organisationRoles,
  organisations,
} from "@ds/db";
import {
  PUBLIC_LIST_FACET_OPTIONS_MAX,
  type PublicOrganisationListQuery,
} from "@ds/schemas";
import { textSearchCondition } from "../common/text-search.js";
import { DRIZZLE_DB } from "../database/database.tokens.js";
import {
  organisationHasPublicPage,
  publicOrganisationColumns,
  type PublicOrganisationRow,
} from "./organisation-public-display.js";

export interface PublicOrganisationPageRow extends PublicOrganisationRow {
  description: string | null;
}

/** 050 EARS-19 — one answer of the partners catalogue, before its logos are signed. */
export interface PublicOrganisationListRows {
  rows: PublicOrganisationPageRow[];
  total: number;
  listTotal: number;
  roleOptions: { value: string; label: string; count: number }[];
}

const activeRole = eq(organisationRoles.status, "active");

/** 032 slice 2 (#5006, #5007) — the organisation half of the partner page and catalogue reads. */
@Injectable()
export class PublicOrganisationsRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleHandle["db"]) {}

  /** EARS-15 — an organisation with a public page by its address, `null` otherwise. */
  async findWithPublicPage(
    slug: string,
  ): Promise<PublicOrganisationPageRow | null> {
    const [row] = await this.db
      .select({
        ...publicOrganisationColumns,
        description: organisations.description,
      })
      .from(organisations)
      .where(and(eq(organisations.slug, slug), organisationHasPublicPage));
    return row ?? null;
  }

  /**
   * EARS-21, EARS-22 — the catalogue: the first `limit` matches by first
   * publication, then title, then id; both totals; the options of «Роль».
   */
  async listWithPublicPage(
    query: PublicOrganisationListQuery,
  ): Promise<PublicOrganisationListRows> {
    const search = textSearchCondition([organisations.title], query.q);
    const roleOptions = await this.roleOptions(query.role, search);
    // A picked value that is no option of the list is ignored (050 EARS-10).
    const known = new Set(roleOptions.map((option) => option.value));
    const pickedRoles = query.role.filter((slug) => known.has(slug));
    const matches = and(
      search,
      pickedRoles.length === 0
        ? undefined
        : inArray(
            organisations.id,
            this.db
              .select({ id: organisationRoleAssignments.organisationId })
              .from(organisationRoleAssignments)
              .innerJoin(
                organisationRoles,
                eq(organisationRoles.id, organisationRoleAssignments.roleId),
              )
              .where(
                and(activeRole, inArray(organisationRoles.slug, pickedRoles)),
              ),
          ),
    );
    const [rows, totals] = await Promise.all([
      this.db
        .select({
          ...publicOrganisationColumns,
          description: organisations.description,
        })
        .from(organisations)
        .where(and(organisationHasPublicPage, matches))
        .orderBy(
          asc(organisations.firstPublishedAt),
          asc(organisations.title),
          asc(organisations.id),
        )
        .limit(query.limit),
      this.db
        .select({
          listTotal: count(),
          total: matches
            ? sql<number>`(count(*) FILTER (WHERE ${matches}))::int`
            : count(),
        })
        .from(organisations)
        .where(organisationHasPublicPage),
    ]);
    return {
      rows,
      total: totals[0]!.total,
      listTotal: totals[0]!.listTotal,
      roleOptions,
    };
  }

  /**
   * EARS-22 / 050 EARS-4 — the active roles the organisations of the catalogue
   * hold, by title, each with its matches under the search (the list has no
   * other facet). A role without a match stays at `0`; the picked ones come
   * before the cap.
   */
  private roleOptions(
    picked: readonly string[],
    search: SQL | undefined,
  ): Promise<PublicOrganisationListRows["roleOptions"]> {
    const options = this.db
      .select({
        value: organisationRoles.slug,
        label: organisationRoles.title,
        count: (search
          ? sql<number>`(count(*) FILTER (WHERE ${search}))::int`
          : sql<number>`count(*)::int`
        ).as("matches"),
      })
      .from(organisationRoleAssignments)
      .innerJoin(
        organisationRoles,
        eq(organisationRoles.id, organisationRoleAssignments.roleId),
      )
      .innerJoin(
        organisations,
        eq(organisations.id, organisationRoleAssignments.organisationId),
      )
      .where(and(organisationHasPublicPage, activeRole))
      .groupBy(organisationRoles.id)
      .orderBy(
        ...(picked.length > 0
          ? [desc(inArray(organisationRoles.slug, [...picked]))]
          : []),
        asc(organisationRoles.title),
        asc(organisationRoles.slug),
      )
      .limit(PUBLIC_LIST_FACET_OPTIONS_MAX)
      .as("options");
    return this.db
      .select()
      .from(options)
      .orderBy(asc(options.label), asc(options.value));
  }

  /**
   * EARS-16, EARS-21 — the titles of the active roles each organisation holds,
   * by title, in one query; one without an active role is absent.
   */
  async activeRoleTitles(
    organisationIds: readonly string[],
  ): Promise<Map<string, string[]>> {
    const titles = new Map<string, string[]>();
    if (organisationIds.length === 0) return titles;
    const rows = await this.db
      .select({
        organisationId: organisationRoleAssignments.organisationId,
        title: organisationRoles.title,
      })
      .from(organisationRoleAssignments)
      .innerJoin(
        organisationRoles,
        eq(organisationRoles.id, organisationRoleAssignments.roleId),
      )
      .where(
        and(
          inArray(organisationRoleAssignments.organisationId, [
            ...organisationIds,
          ]),
          activeRole,
        ),
      )
      .orderBy(asc(organisationRoles.title), asc(organisationRoles.id));
    for (const { organisationId, title } of rows)
      titles.set(organisationId, [
        ...(titles.get(organisationId) ?? []),
        title,
      ]);
    return titles;
  }
}
