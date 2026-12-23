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
  type ExpertBroadcasts,
  ExpertBroadcastsQuerySchema,
  type RawQueryRecord,
} from "@ds/schemas";
import { Authz, Public } from "../authz/index.js";
import { PublicExpertResolver } from "../taxonomy/public-expert.resolver.js";
import { TaxonomyError } from "../taxonomy/taxonomy.errors.js";
import { TaxonomyProblemFilter } from "../taxonomy/taxonomy.problem-filter.js";
import { EventsService } from "./events.service.js";

/**
 * 031 EARS-3 (#4827) — the broadcasts of one public expert. It is declared here
 * and not beside the other `/v1/public/experts` reads because its items are the
 * listing cards of `EventsService`, and the dependency points events → taxonomy
 * only (`events.module.ts`).
 */
@Controller({ path: "public/experts", version: "1" })
@UseFilters(TaxonomyProblemFilter)
export class ExpertBroadcastsPublicController {
  constructor(
    @Inject(PublicExpertResolver)
    private readonly experts: PublicExpertResolver,
    @Inject(EventsService) private readonly events: EventsService,
  ) {}

  /** `GET /v1/public/experts/:idOrSlug/broadcasts?limit=` — 031-design «Public reads». */
  @Get(":idOrSlug/broadcasts")
  @Public()
  @Header("Cache-Control", "public, max-age=30")
  @Authz({
    access: "public",
    check: "none",
    audit: "none",
    tests: ["EARS-1", "EARS-3"],
  })
  async broadcasts(
    @Param("idOrSlug") idOrSlug: string,
    @Query() rawQuery: RawQueryRecord,
  ): Promise<ExpertBroadcasts> {
    const parsed = ExpertBroadcastsQuerySchema.safeParse(rawQuery);
    if (!parsed.success) {
      throw new TaxonomyError(
        "VALIDATION_FAILED",
        "invalid broadcasts query",
        parsed.error.issues.map((i) => ({
          path: i.path.join("."),
          message: i.message,
        })),
      );
    }
    const expert = await this.experts.resolve(idOrSlug);
    return this.events.listBroadcastsOf(
      { kind: "expert", id: expert.id },
      parsed.data.limit,
    );
  }
}
