import {
  Controller,
  Get,
  Header,
  Inject,
  Param,
  Req,
  UseFilters,
} from "@nestjs/common";
import { ApiOkResponse } from "@nestjs/swagger";
import type { FastifyRequest } from "fastify";
import type {
  AdjacentAreas,
  FeedEvents,
  FeedLessons,
  FeedSchools,
  SpecialtyFeed,
} from "@ds/schemas";
import { type DrizzleHandle } from "@ds/db";
import { Authz, Public } from "../authz/index.js";
import { DRIZZLE_DB } from "../database/database.tokens.js";
import { optionalPersonId } from "../learning/learning.person.js";
import {
  AdjacentAreasDto,
  FeedEventsDto,
  FeedLessonsDto,
  FeedSchoolsDto,
  SpecialtyFeedDto,
} from "./specialty-feed.dto.js";
import { SpecialtyFeedService } from "./specialty-feed.service.js";
import { SpecialtyProblemFilter } from "./specialties.problem-filter.js";

/**
 * 018 EARS-1 (#1496) / EARS-4 (#1499) / EARS-5 (#1500) / EARS-6 (#1501) — the specialty feed reads
 * (018-design §7): the envelope and one read per connected block.
 *
 * Public (ADR-0001): a guest reads the release-1 feed in full (EARS-11). The
 * specialty is the PATH, never the remembered cookie — a feed is a page about
 * a specialty, so the body varies with the URL alone and both reads are
 * cacheable. The envelope's `viewer.loggedIn` is the one per-viewer field, so
 * the envelope is `private`; the events and adjacent blocks carry no per-viewer field.
 * The schools and lessons blocks carry the signed-in doctor's course and lesson
 * state, so both are `private, no-store` and vary by the session cookie, as
 * 023's reads do.
 * Errors leave as RFC 7807 through the family's `SpecialtyProblemFilter`.
 */
@Controller({ path: "storefront/feed", version: "1" })
@UseFilters(SpecialtyProblemFilter)
export class SpecialtyFeedPublicController {
  constructor(
    @Inject(SpecialtyFeedService)
    private readonly feed: SpecialtyFeedService,
    @Inject(DRIZZLE_DB) private readonly db: DrizzleHandle["db"],
  ) {}

  /** `GET /v1/storefront/feed/{specialty}` — the `SpecialtyFeed` envelope. */
  @Get(":specialty")
  @ApiOkResponse({ type: SpecialtyFeedDto })
  @Public()
  @Header("Cache-Control", "private, max-age=30")
  @Authz({
    access: "public",
    check: "none",
    audit: "none",
    tests: ["EARS-1"],
  })
  envelope(
    @Param("specialty") specialty: string,
    @Req() req: FastifyRequest,
  ): Promise<SpecialtyFeed> {
    const sub = (req as { user?: { sub?: string } }).user?.sub;
    return this.feed.envelope({ specialty, loggedIn: Boolean(sub) });
  }

  /** `GET /v1/storefront/feed/{specialty}/events` — the nearest-events block. */
  @Get(":specialty/events")
  @ApiOkResponse({ type: FeedEventsDto })
  @Public()
  @Header("Cache-Control", "public, max-age=30")
  @Authz({
    access: "public",
    check: "none",
    audit: "none",
    tests: ["EARS-4"],
  })
  events(@Param("specialty") specialty: string): Promise<FeedEvents> {
    return this.feed.events({ specialty });
  }

  /**
   * `GET /v1/storefront/feed/{specialty}/schools` — the schools-and-courses
   * block (EARS-5): every open school, only the first followed by
   * `FEED_SCHOOL_COURSES_LIMIT` of its courses, and every school in
   * preparation as «Готовится».
   */
  @Get(":specialty/schools")
  @ApiOkResponse({ type: FeedSchoolsDto })
  @Public()
  @Header("Cache-Control", "private, no-store")
  @Header("Vary", "Cookie")
  @Authz({
    access: "public",
    check: "none",
    audit: "none",
    tests: ["EARS-5"],
  })
  async schools(
    @Param("specialty") specialty: string,
    @Req() req: FastifyRequest,
  ): Promise<FeedSchools> {
    return this.feed.schools({
      specialty,
      personId: await optionalPersonId(this.db, req),
    });
  }

  /**
   * `GET /v1/storefront/feed/{specialty}/lessons` — the lessons block
   * (EARS-6): the lesson of the day, the same for every reader; the session
   * sets its `state` alone (a guest's is `gate`).
   */
  @Get(":specialty/lessons")
  @ApiOkResponse({ type: FeedLessonsDto })
  @Public()
  @Header("Cache-Control", "private, no-store")
  @Header("Vary", "Cookie")
  @Authz({
    access: "public",
    check: "none",
    audit: "none",
    tests: ["EARS-6"],
  })
  async lessons(
    @Param("specialty") specialty: string,
    @Req() req: FastifyRequest,
  ): Promise<FeedLessons> {
    return this.feed.lessons({
      specialty,
      personId: await optionalPersonId(this.db, req),
    });
  }

  /**
   * `GET /v1/storefront/feed/{specialty}/adjacent` — the adjacent-areas block
   * (EARS-8): adjacent specialties reached over the managed link and
   * adjacency rows, each linking into that specialty's own feed.
   */
  @Get(":specialty/adjacent")
  @ApiOkResponse({ type: AdjacentAreasDto })
  @Public()
  @Header("Cache-Control", "public, max-age=30")
  @Authz({
    access: "public",
    check: "none",
    audit: "none",
    tests: ["EARS-8"],
  })
  adjacent(@Param("specialty") specialty: string): Promise<AdjacentAreas> {
    return this.feed.adjacent({ specialty });
  }
}
