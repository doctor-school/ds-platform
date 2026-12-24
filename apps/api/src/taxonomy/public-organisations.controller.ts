import {
  Controller,
  Get,
  Header,
  Inject,
  Param,
  Query,
  UseFilters,
} from "@nestjs/common";
import {
  type OrganisationExperts,
  OrganisationExpertsQuerySchema,
  OrganisationProjectsQuerySchema,
  PUBLIC_ORGANISATION_LIST,
  type PublicOrganisation,
  type PublicOrganisationList,
  type PublicOrganisationProjects,
  type RawQueryRecord,
} from "@ds/schemas";
import { Authz, Public } from "../authz/index.js";
import { PublicOrganisationsService } from "./public-organisations.service.js";
import { parseExtent } from "./section-extent.js";
import { TaxonomyError } from "./taxonomy.errors.js";
import { TaxonomyProblemFilter } from "./taxonomy.problem-filter.js";

/**
 * 032 EARS-15…EARS-17, EARS-21, EARS-22, EARS-31 (#5006, #5007) — the reads of
 * the partner page and of the partners catalogue open to anyone. Their answers are the same for a guest and a signed-in visitor and
 * hold nothing of the organisation's events (EARS-29). The literal segment
 * `count` (`OrganisationCountPublicController`) keeps winning over `:slug`.
 */
@Controller({ path: "public/organisations", version: "1" })
@UseFilters(TaxonomyProblemFilter)
export class PublicOrganisationsController {
  // Explicit @Inject token — the root-level authz gate boots this graph under
  // `tsx`, which emits no `design:paramtypes` (see `directions.service.ts`).
  constructor(
    @Inject(PublicOrganisationsService)
    private readonly organisations: PublicOrganisationsService,
  ) {}

  /** The catalogue on the list contract of 050 (`PUBLIC_ORGANISATION_LIST`). */
  @Get()
  @Public()
  @Header("Cache-Control", "public, max-age=30")
  @Authz({
    access: "public",
    check: "none",
    audit: "none",
    tests: ["EARS-21", "EARS-22", "EARS-26"],
  })
  list(@Query() rawQuery: RawQueryRecord): Promise<PublicOrganisationList> {
    const parsed = PUBLIC_ORGANISATION_LIST.parseQuery(rawQuery);
    if (!parsed.success) {
      throw new TaxonomyError(
        "VALIDATION_FAILED",
        "invalid list query",
        parsed.error.issues.map((i) => ({
          path: i.path.join("."),
          message: i.message,
        })),
      );
    }
    return this.organisations.list(parsed.data);
  }

  @Get(":slug")
  @Public()
  @Header("Cache-Control", "public, max-age=30")
  @Authz({
    access: "public",
    check: "none",
    audit: "none",
    tests: ["EARS-15", "EARS-16"],
  })
  organisation(@Param("slug") slug: string): Promise<PublicOrganisation> {
    return this.organisations.organisation(slug);
  }

  @Get(":slug/projects")
  @Public()
  @Header("Cache-Control", "public, max-age=30")
  @Authz({
    access: "public",
    check: "none",
    audit: "none",
    tests: ["EARS-15", "EARS-17"],
  })
  async projects(
    @Param("slug") slug: string,
    @Query() rawQuery: RawQueryRecord,
  ): Promise<PublicOrganisationProjects> {
    return this.organisations.projects(
      slug,
      parseExtent(OrganisationProjectsQuerySchema, rawQuery),
    );
  }

  /** The experts of the public projects only. */
  @Get(":slug/experts")
  @Public()
  @Header("Cache-Control", "public, max-age=30")
  @Authz({
    access: "public",
    check: "none",
    audit: "none",
    tests: ["EARS-15", "EARS-29", "EARS-31"],
  })
  async experts(
    @Param("slug") slug: string,
    @Query() rawQuery: RawQueryRecord,
  ): Promise<OrganisationExperts> {
    return this.organisations.experts(
      slug,
      parseExtent(OrganisationExpertsQuerySchema, rawQuery),
      { withEvents: false },
    );
  }
}

/**
 * 032 EARS-29, EARS-31 (#5006) — the signed-in experts read: those of the
 * projects and the events together. The global guard answers a guest 401 before
 * the handler runs, so the answer does not tell whether the organisation exists.
 */
@Controller({ path: "organisations", version: "1" })
@UseFilters(TaxonomyProblemFilter)
export class OrganisationExpertsController {
  constructor(
    @Inject(PublicOrganisationsService)
    private readonly organisations: PublicOrganisationsService,
  ) {}

  @Get(":slug/experts")
  @Header("Cache-Control", "no-store")
  @Authz({
    access: "authenticated",
    // The v1 authenticated baseline (authz.types §ROLES).
    roles: ["doctor_guest"],
    check: "fast-path",
    audit: "none",
    tests: ["EARS-15", "EARS-29", "EARS-31"],
  })
  async experts(
    @Param("slug") slug: string,
    @Query() rawQuery: RawQueryRecord,
  ): Promise<OrganisationExperts> {
    return this.organisations.experts(
      slug,
      parseExtent(OrganisationExpertsQuerySchema, rawQuery),
      { withEvents: true },
    );
  }
}
