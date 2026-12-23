import { Inject, Injectable } from "@nestjs/common";
import type {
  OrganisationExperts,
  PublicOrganisation,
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
 * 032 slice 2 (#5006) — the reads of the Academy partner page. {@link resolve}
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
    const row = await this.resolve(slug);
    const [roles, logoUrl] = await Promise.all([
      this.repo.activeRoleTitles(row.id),
      row.logoRef ? this.storage.urlFor(row.logoRef) : null,
    ]);
    return {
      slug: row.slug,
      title: row.title,
      logoUrl,
      roles,
      description: row.description,
    };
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
