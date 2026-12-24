import { Inject, Injectable } from "@nestjs/common";
import type {
  OrganisationExperts,
  PublicOrganisation,
  PublicOrganisationList,
  PublicOrganisationListQuery,
  PublicOrganisationProjects,
} from "@ds/schemas";
import { OBJECT_STORAGE, type ObjectStorage } from "../storage/index.js";
import { ExpertsService } from "./experts.service.js";
import {
  type PublicOrganisationPageRow,
  PublicOrganisationsRepository,
} from "./public-organisations.repository.js";
import { PublicProjectsService } from "./public-projects.service.js";
import { TaxonomyError } from "./taxonomy.errors.js";

/**
 * 032 slice 2 (#5006, #5007) — the reads of the Academy partner page and of the
 * partners catalogue. {@link resolve}
 * is the one check in front of every `{slug}` read, the signed-in ones and the
 * events read of the events module included (EARS-15).
 */
@Injectable()
export class PublicOrganisationsService {
  constructor(
    // Explicit @Inject tokens — the root-level authz gate boots this graph under
    // `tsx`, which emits no `design:paramtypes`.
    @Inject(PublicOrganisationsRepository)
    private readonly repo: PublicOrganisationsRepository,
    @Inject(PublicProjectsService)
    private readonly projectReads: PublicProjectsService,
    @Inject(ExpertsService) private readonly expertReads: ExpertsService,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
  ) {}

  async resolve(slug: string): Promise<PublicOrganisationPageRow> {
    const row = await this.repo.findWithPublicPage(slug);
    if (!row) throw new TaxonomyError("RESOURCE_NOT_FOUND");
    return row;
  }

  /** EARS-16. */
  async organisation(slug: string): Promise<PublicOrganisation> {
    const [card] = await this.cards([await this.resolve(slug)]);
    return card!;
  }

  /** EARS-21, EARS-22 — the queries are the same whatever the number of cards. */
  async list(
    query: PublicOrganisationListQuery,
  ): Promise<PublicOrganisationList> {
    const { rows, total, listTotal, roleOptions } =
      await this.repo.listWithPublicPage(query);
    const [cards, projectCounts] = await Promise.all([
      this.cards(rows),
      this.projectReads.countsOfOrganisations(rows.map((row) => row.id)),
    ]);
    return {
      data: cards.map((card, i) => ({
        ...card,
        projectCount: projectCounts.get(rows[i]!.id) ?? 0,
      })),
      total,
      listTotal,
      facets: { role: roleOptions },
    };
  }

  private async cards(
    rows: readonly PublicOrganisationPageRow[],
  ): Promise<PublicOrganisation[]> {
    const roles = await this.repo.activeRoleTitles(rows.map((row) => row.id));
    return Promise.all(
      rows.map(async (row) => ({
        slug: row.slug,
        title: row.title,
        logoUrl: row.logoKey ? await this.storage.urlFor(row.logoKey) : null,
        roles: roles.get(row.id) ?? [],
        description: row.description,
      })),
    );
  }

  /** EARS-17. */
  async projects(
    slug: string,
    limit: number,
  ): Promise<PublicOrganisationProjects> {
    const { id } = await this.resolve(slug);
    return this.projectReads.ofOrganisation(id, limit);
  }

  /** EARS-31 — `withEvents` only for a signed-in visitor (EARS-29). */
  async experts(
    slug: string,
    limit: number,
    { withEvents }: { withEvents: boolean },
  ): Promise<OrganisationExperts> {
    const { id } = await this.resolve(slug);
    return this.expertReads.ofOrganisation(id, limit, { withEvents });
  }
}
