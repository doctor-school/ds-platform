import {
  BadRequestException,
  Controller,
  Get,
  Header,
  Inject,
  Query,
  UseFilters,
} from "@nestjs/common";
import type { SettlementSearchResult } from "@ds/schemas";
import { SettlementSearchQuerySchema } from "@ds/schemas";
import { RateLimited } from "../auth/rate-limit/index.js";
import { REFERENCE_BOOK_SEARCH_RATE_LIMIT_SCOPE } from "../auth/rate-limit/rate-limit.types.js";
import { Authz, Public } from "../authz/index.js";
import { SearchQueueFullFilter } from "../reference-book/search-slots.js";
import { SettlementsRepository } from "./settlements.repository.js";

// ADR-0016 design §2.15 (#4603) — the public type-ahead read of the region and
// settlement reference book, which the later pickers (profile, congress
// sign-up, event venue) call.
//
// Public like the specialty book's read (`SpecialtiesPublicController`): the
// book is open GAR data, identical for a guest and a signed-in person, and a
// guest form (congress sign-up) needs it. ONLY a `@Get` is declared — the book
// is loaded, never authored, so a mutating request finds no route at all.

@Controller({ path: "public/settlements", version: "1" })
export class SettlementsPublicController {
  constructor(
    @Inject(SettlementsRepository)
    private readonly settlements: SettlementsRepository,
  ) {}

  /**
   * `GET /v1/public/settlements/search?q=…&limit=…` — settlements by word
   * prefix and by similar spelling, each with its region.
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
    tests: ["ADR-0016 §2.15 settlement type-ahead"],
  })
  async search(
    @Query("q") q?: unknown,
    @Query("limit") limit?: unknown,
  ): Promise<SettlementSearchResult> {
    const parsed = SettlementSearchQuerySchema.safeParse({
      q: q ?? "",
      ...(limit === undefined ? {} : { limit }),
    });
    if (!parsed.success) throw new BadRequestException("Invalid query");
    return { items: await this.settlements.search(parsed.data) };
  }
}
