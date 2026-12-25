import { Inject, Injectable } from "@nestjs/common";
import type { Project } from "@ds/db";
import {
  expertDisplayName,
  type ProjectStage,
  type PublicOrganisationProjects,
  type PublicProject,
  type PublicProjectCatalog,
  type PublicProjectCatalogItem,
  type PublicProjectListQuery,
  type PublicProjectResultList,
  type PublicProjectScale,
  type PublicProjectSelection,
} from "@ds/schemas";
import { FilesService } from "../files/index.js";
import { OBJECT_STORAGE, type ObjectStorage } from "../storage/index.js";
import { ProjectPartnersService } from "./project-partners.service.js";
import {
  outputsByProject,
  PublicProjectsRepository,
} from "./public-projects.repository.js";
import { TaxonomyError } from "./taxonomy.errors.js";

// 030 EARS-8 / EARS-9 / EARS-13 (#3505) — the Academy's public project reads.
//
// The scale line's `partners` is the 032 EARS-12 count, read through the same
// service method behind `GET /v1/public/organisations/count`, so the two
// figures cannot drift apart. Storage keys are signed at read time (the bucket
// is private, #842) and never leave this service.

/** 050 EARS-20 — the options of the facet «Стадия». */
const STAGE_LABELS: Record<ProjectStage, string> = {
  running: "Проект идёт",
  soon: "Скоро",
  completed: "Завершён",
};

export type PublicProjectKey = { id: string } | { slug: string };

@Injectable()
export class PublicProjectsService {
  constructor(
    // Explicit @Inject tokens — the root-level `endpoint-authz` gate boots this
    // module graph under `tsx`, which emits no `design:paramtypes`.
    @Inject(PublicProjectsRepository)
    private readonly repo: PublicProjectsRepository,
    @Inject(ProjectPartnersService)
    private readonly organisations: ProjectPartnersService,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    @Inject(FilesService) private readonly files: FilesService,
  ) {}

  /**
   * EARS-8, 050 EARS-20 — the catalog in stage-then-operator order; with
   * `onHome` (EARS-12 / EARS-22) the list of the projects marked «Показывать на
   * главной». The queries are the same whatever the number of cards.
   */
  async catalog(
    query: PublicProjectListQuery,
    selection: PublicProjectSelection,
  ): Promise<PublicProjectCatalog> {
    const { rows, total, listTotal, stageOptions, outputOptions } =
      await this.repo.listCatalog(query, selection);
    return {
      data: await this.cards(rows),
      total,
      listTotal,
      facets: {
        stage: stageOptions.map((option) => ({
          ...option,
          label: STAGE_LABELS[option.value],
        })),
        output: outputOptions,
      },
    };
  }

  /** 032 EARS-17 — the public projects of one organisation, as the catalog's cards. */
  async ofOrganisation(
    organisationId: string,
    limit: number,
  ): Promise<PublicOrganisationProjects> {
    const { rows, total } = await this.repo.listOfOrganisation(
      organisationId,
      limit,
    );
    return { data: await this.cards(rows), total };
  }

  /** 032 EARS-21 — how many projects {@link ofOrganisation} has for each organisation. */
  countsOfOrganisations(
    organisationIds: readonly string[],
  ): Promise<Map<string, number>> {
    return this.repo.countsOfOrganisations(organisationIds);
  }

  private async cards(
    rows: readonly Project[],
  ): Promise<PublicProjectCatalogItem[]> {
    const ids = rows.map((row) => row.id);
    const [results, investors, covers] = await Promise.all([
      this.repo.resultsOf(ids),
      this.repo.investorsOf(ids),
      this.files.urlsOf(rows.map((row) => row.coverFileId)),
    ]);

    const outputs = outputsByProject(results);
    const investorOf = new Map(investors.map((row) => [row.projectId, row]));

    return Promise.all(
      rows.map(async (row): Promise<PublicProjectCatalogItem> => {
        const investor = investorOf.get(row.id);
        return {
          ...hero(row, covers.get(row.coverFileId) ?? null),
          outputs: outputs.get(row.id) ?? [],
          investor: investor
            ? {
                slug: investor.pageSlug,
                title: investor.title,
                logoUrl: await this.url(investor.logoKey),
              }
            : null,
        };
      }),
    );
  }

  /** EARS-9 — the scale line, computed at the moment of the request. */
  async scale(): Promise<PublicProjectScale> {
    const [projects, partners, broadcast] = await Promise.all([
      this.repo.countPublic(),
      this.organisations.publicOrganisationCount(),
      this.repo.broadcastFigures(),
    ]);
    return {
      projects,
      partners: partners.count,
      broadcasts: broadcast.broadcasts,
      firstBroadcastYear: broadcast.firstYear,
    };
  }

  /** EARS-13 — the project page; 404 for draft, retired, non-public and unknown alike. */
  async project(key: PublicProjectKey): Promise<PublicProject> {
    const row = await this.resolve(key);
    const [
      curator,
      results,
      expertCount,
      broadcast,
      organisations,
      hasInvestor,
      coverUrl,
    ] = await Promise.all([
      this.repo.curatorOf(row.id),
      this.repo.resultsOf([row.id]),
      this.repo.countExperts(row.id),
      this.repo.broadcastFigures(row.id),
      this.repo.organisationsOf(row.id),
      this.repo.hasActiveInvestorLink(row.id),
      this.files.urlOf(row.coverFileId),
    ]);
    return {
      ...hero(row, coverUrl),
      curatorName: curator ? expertDisplayName(curator) : null,
      resultCount: results.length,
      expertCount,
      sinceYear: broadcast.firstYear ?? sinceYearOfPublish(row),
      organisations: await Promise.all(
        organisations.map(async (org) => ({
          slug: org.pageSlug,
          title: org.title,
          logoUrl: await this.url(org.logoKey),
          roleTitle: org.roleTitle,
          note: org.note,
          isInvestor: org.isPrimary,
        })),
      ),
      investorPlaceOpen: !hasInvestor,
      soughtExpert: row.soughtExpert,
    };
  }

  /** EARS-13 — the project's results in order; the same 404 as the project read. */
  async results(key: PublicProjectKey): Promise<PublicProjectResultList> {
    const row = await this.resolve(key);
    const results = await this.repo.resultsOf([row.id]);
    return {
      data: results.map(({ kindTitle, title, description, storefrontUrl }) => ({
        kindTitle,
        title,
        description,
        storefrontUrl,
      })),
    };
  }

  private async resolve(key: PublicProjectKey): Promise<Project> {
    const row = await this.repo.findPublic(key);
    if (!row) throw new TaxonomyError("RESOURCE_NOT_FOUND");
    return row;
  }

  private url(ref: string | null): Promise<string | null> {
    return ref ? this.storage.urlFor(ref) : Promise.resolve(null);
  }
}

function hero(row: Project, coverUrl: string | null) {
  return {
    slug: row.slug,
    title: row.title,
    description: row.description,
    coverUrl,
    stage: row.stage,
    stageNote: row.stageNote,
  };
}

/**
 * The since-year fallback: the year of the first publish. A public project is
 * published, and the publish transaction sets `first_published_at` once, so
 * it is present on every row this service resolves.
 */
function sinceYearOfPublish(row: Project): number {
  if (!row.firstPublishedAt) {
    throw new Error(`public project ${row.id} has no first_published_at`);
  }
  return row.firstPublishedAt.getUTCFullYear();
}
