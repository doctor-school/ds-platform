import { Inject, Injectable } from "@nestjs/common";
import { and, asc, eq } from "drizzle-orm";
import type { DrizzleHandle } from "@ds/db";
import {
  organisationRoleAssignments,
  organisationRoles,
  organisations,
} from "@ds/db";
import { DRIZZLE_DB } from "../database/database.tokens.js";
import {
  organisationHasPublicPage,
  publicOrganisationColumns,
  type PublicOrganisationRow,
} from "./organisation-public-display.js";

export interface PublicOrganisationPageRow extends PublicOrganisationRow {
  description: string | null;
}

/** 032 slice 2 (#5006) — the organisation half of the partner page reads. */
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

  /** EARS-16 — the titles of the active roles it holds, by title. */
  async activeRoleTitles(organisationId: string): Promise<string[]> {
    const rows = await this.db
      .select({ title: organisationRoles.title })
      .from(organisationRoleAssignments)
      .innerJoin(
        organisationRoles,
        eq(organisationRoles.id, organisationRoleAssignments.roleId),
      )
      .where(
        and(
          eq(organisationRoleAssignments.organisationId, organisationId),
          eq(organisationRoles.status, "active"),
        ),
      )
      .orderBy(asc(organisationRoles.title), asc(organisationRoles.id));
    return rows.map((row) => row.title);
  }
}
