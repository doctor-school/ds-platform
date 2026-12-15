import {
  BadRequestException,
  Controller,
  Get,
  Header,
  Inject,
  Query,
  UseFilters,
} from "@nestjs/common";
import type { MedOrganisationSearchResult } from "@ds/schemas";
import { MedOrganisationSearchQuerySchema } from "@ds/schemas";
import { RateLimited } from "../auth/rate-limit/index.js";
import { REFERENCE_BOOK_SEARCH_RATE_LIMIT_SCOPE } from "../auth/rate-limit/rate-limit.types.js";
import { Authz, Public } from "../authz/index.js";
import { SearchQueueFullFilter } from "../reference-book/search-slots.js";
import { MedOrganisationsRepository } from "./med-organisations.repository.js";

// ADR-0016 design §2.16 (#4605) — the public type-ahead read of the medical
// organisation reference book. Public like the settlement search: the book is
// the open FRMO register. ONLY a `@Get` is declared — the book is loaded, never
// authored, so a mutating request finds no route at all.

@Controller({ path: "public/med-organisations", version: "1" })
export class MedOrganisationsPublicController {
  constructor(
    @Inject(MedOrganisationsRepository)
    private readonly medOrganisations: MedOrganisationsRepository,
  ) {}

  /**
   * `GET /v1/public/med-organisations/search?q&limit&settlementId&regionId` —
   * organisations by word prefix of the short or the full name and by similar
   * spelling of the short one, each with its settlement.
   */
  @Get("search")
  @Public()
  @RateLimited(REFERENCE_BOOK_SEARCH_RATE_LIMIT_SCOPE)
  @UseFilters(SearchQueueFullFilter)
  @Header("Cache-Control", "public, max-age=300")
  @Authz({
    access: "public",
    check: "none",
    audit: "none",
    tests: ["ADR-0016 §2.16 medical organisation type-ahead"],
  })
  async search(
    @Query("q") q?: unknown,
    @Query("limit") limit?: unknown,
    @Query("settlementId") settlementId?: unknown,
    @Query("regionId") regionId?: unknown,
  ): Promise<MedOrganisationSearchResult> {
    const parsed = MedOrganisationSearchQuerySchema.safeParse({
      q: q ?? "",
      limit,
      settlementId,
      regionId,
    });
    if (!parsed.success) throw new BadRequestException("Invalid query");
    return { items: await this.medOrganisations.search(parsed.data) };
  }
}
