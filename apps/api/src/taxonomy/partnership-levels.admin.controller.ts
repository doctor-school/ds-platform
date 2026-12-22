import { Controller, Get, Inject, Query, UseFilters } from "@nestjs/common";
import {
  type PartnershipLevelList,
  PartnershipLevelListQuerySchema,
} from "@ds/schemas";
import { Authz } from "../authz/index.js";
import { EventPartnersService } from "./event-partners.service.js";
import { TaxonomyError } from "./taxonomy.errors.js";
import { TaxonomyProblemFilter } from "./taxonomy.problem-filter.js";

// ADR-0016 design §2.17 (#4609) — the partnership level reference book the
// event (and project) partner editor picks a link's level from. A read only:
// the eight levels are seeded by migration 0103; editing the book is not part
// of this slice.
@Controller({ path: "admin/partnership-levels", version: "1" })
@UseFilters(TaxonomyProblemFilter)
export class PartnershipLevelsAdminController {
  constructor(
    @Inject(EventPartnersService)
    private readonly links: EventPartnersService,
  ) {}

  /** `GET /v1/admin/partnership-levels` — active levels in `position` order. */
  @Get()
  @Authz({
    access: "authenticated",
    roles: ["platform_admin"],
    check: "fast-path",
    audit: "none",
    tests: ["#4609"],
  })
  list(@Query() rawQuery: Record<string, string>): Promise<PartnershipLevelList> {
    const parsed = PartnershipLevelListQuerySchema.safeParse(rawQuery);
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
    return this.links.levels(parsed.data);
  }
}
