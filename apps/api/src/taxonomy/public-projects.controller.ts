import {
  Controller,
  Get,
  Header,
  Inject,
  Param,
  Query,
  UseFilters,
} from "@nestjs/common";
import { ApiQuery } from "@nestjs/swagger";
import {
  CANONICAL_UUID_REGEX,
  type PublicProject,
  type PublicProjectCatalog,
  type PublicProjectResultList,
  type PublicProjectScale,
  PublicProjectSelectionSchema,
  PUBLIC_PROJECT_LIST,
  type RawQueryRecord,
} from "@ds/schemas";
import { Authz, Public } from "../authz/index.js";
import {
  PublicProjectsService,
  type PublicProjectKey,
} from "./public-projects.service.js";
import { TaxonomyError } from "./taxonomy.errors.js";
import { TaxonomyProblemFilter } from "./taxonomy.problem-filter.js";

// 030 EARS-8 / EARS-9 / EARS-13 (#3505) — the Academy's public project reads,
// on the public taxonomy surface pattern: `@Public()` so the 003
// authentication layer skips the subject requirement, `@Authz({ access:
// "public" })` as the SSOT the global guard and the matrix read, and the same
// short `Cache-Control` as the sibling `/v1/public/projects/:key/…` reads.
//
// `scale` is a literal segment declared before `:idOrSlug`, and the project
// slugifier reserves `scale` and `order` (`taxonomy-slug.ts`), so no project
// can own either address.

/** The 012 public key: a canonical UUID addresses by id, anything else by slug. */
function publicKey(token: string): PublicProjectKey {
  return CANONICAL_UUID_REGEX.test(token) ? { id: token } : { slug: token };
}

@Controller({ path: "public/projects", version: "1" })
@UseFilters(TaxonomyProblemFilter)
export class PublicProjectsController {
  constructor(
    @Inject(PublicProjectsService)
    private readonly projects: PublicProjectsService,
  ) {}

  /**
   * EARS-8, 050 EARS-19 / EARS-20 — `GET /v1/public/projects`: the catalog on
   * its list contract; EARS-22 — `onHome=true` is the home selection, any
   * other `onHome` value `400`.
   */
  @Get()
  @Public()
  @Header("Cache-Control", "public, max-age=30")
  @ApiQuery({ name: "onHome", required: false, enum: ["true"] })
  @Authz({
    access: "public",
    check: "none",
    audit: "none",
    tests: ["EARS-8", "EARS-22"],
  })
  catalog(@Query() rawQuery: RawQueryRecord): Promise<PublicProjectCatalog> {
    const { onHome, ...listQuery } = rawQuery;
    const selection = PublicProjectSelectionSchema.safeParse({ onHome });
    const list = PUBLIC_PROJECT_LIST.parseQuery(listQuery);
    if (!selection.success || !list.success) {
      throw new TaxonomyError(
        "VALIDATION_FAILED",
        "invalid catalog query",
        [selection, list].flatMap(({ error }) =>
          (error?.issues ?? []).map((i) => ({
            path: i.path.join("."),
            message: i.message,
          })),
        ),
      );
    }
    return this.projects.catalog(list.data, selection.data);
  }

  /** EARS-9 — `GET /v1/public/projects/scale`: the scale line. */
  @Get("scale")
  @Public()
  @Header("Cache-Control", "public, max-age=30")
  @Authz({ access: "public", check: "none", audit: "none", tests: ["EARS-9"] })
  scale(): Promise<PublicProjectScale> {
    return this.projects.scale();
  }

  /** EARS-13 — `GET /v1/public/projects/:idOrSlug`: the project page. */
  @Get(":idOrSlug")
  @Public()
  @Header("Cache-Control", "public, max-age=30")
  @Authz({ access: "public", check: "none", audit: "none", tests: ["EARS-13"] })
  project(@Param("idOrSlug") idOrSlug: string): Promise<PublicProject> {
    return this.projects.project(publicKey(idOrSlug));
  }

  /** EARS-13 — `GET /v1/public/projects/:idOrSlug/results`: the results block. */
  @Get(":idOrSlug/results")
  @Public()
  @Header("Cache-Control", "public, max-age=30")
  @Authz({ access: "public", check: "none", audit: "none", tests: ["EARS-13"] })
  results(
    @Param("idOrSlug") idOrSlug: string,
  ): Promise<PublicProjectResultList> {
    return this.projects.results(publicKey(idOrSlug));
  }
}
