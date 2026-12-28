import {
  Controller,
  Get,
  Header,
  Inject,
  Param,
  Query,
  Req,
  UseFilters,
} from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import { type DrizzleHandle } from "@ds/db";
import { LearningDoctorService, LearningServerError } from "@ds/learning/server";
import {
  CANONICAL_UUID_REGEX,
  type LearningCoursePath,
  type LearningLessonRead,
  type LearningSchoolRead,
  type LearningSchoolReviews,
} from "@ds/schemas";
import { Authz, Public } from "../authz/index.js";
import { DRIZZLE_DB } from "../database/database.tokens.js";
import { ApiOkResponse, ApiQuery } from "@nestjs/swagger";
import {
  LearningCoursePathDto,
  LearningLessonReadDto,
  LearningSchoolReadDto,
  LearningSchoolReviewsDto,
} from "./learning.dto.js";
import { LearningProblemFilter } from "./learning.errors.js";
import { optionalPersonId } from "./learning.person.js";

// 024 EARS-13, EARS-15, EARS-17, EARS-22 (#4011) — the public reads: the course
// path and a lesson, for a guest (every state from no facts) and a signed-in
// doctor (states from their facts) alike. No step payload is ever served here.
// 023 EARS-3 (#4017) — the school read, its course states per session.

@Controller({ path: "learning", version: "1" })
@UseFilters(LearningProblemFilter)
export class LearningPublicController {
  constructor(
    @Inject(LearningDoctorService)
    private readonly learning: LearningDoctorService,
    @Inject(DRIZZLE_DB) private readonly db: DrizzleHandle["db"],
  ) {}

  @Get("schools/:schoolSlug")
  @Public()
  @Header("Cache-Control", "private, no-store")
  @Header("Vary", "Cookie")
  @Authz({
    access: "public",
    check: "none",
    audit: "none",
    tests: ["EARS-3"],
  })
  @ApiOkResponse({ type: LearningSchoolReadDto })
  async school(
    @Param("schoolSlug") schoolSlug: string,
    @Req() req: FastifyRequest,
  ): Promise<LearningSchoolRead> {
    return this.learning.school(
      schoolSlug,
      await optionalPersonId(this.db, req),
    );
  }

  /** 023 EARS-20 — the school's published reviews, the same for every reader. */
  @Get("schools/:schoolSlug/reviews")
  @Public()
  @Header("Cache-Control", "no-store")
  @Authz({
    access: "public",
    check: "none",
    audit: "none",
    tests: ["EARS-20"],
  })
  @ApiQuery({ name: "cursor", required: false, type: String })
  @ApiOkResponse({ type: LearningSchoolReviewsDto })
  async reviews(
    @Param("schoolSlug") schoolSlug: string,
    @Query("cursor") cursor?: string | string[],
  ): Promise<LearningSchoolReviews> {
    // A repeated parameter arrives as an array: no cursor of this list either.
    return this.learning.schoolReviews(
      schoolSlug,
      cursor === undefined ? null : String(cursor),
    );
  }

  @Get("courses/:courseSlug/path")
  @Public()
  @Header("Cache-Control", "private, no-store")
  @Header("Vary", "Cookie")
  @Authz({
    access: "public",
    check: "none",
    audit: "none",
    tests: ["EARS-13"],
  })
  @ApiOkResponse({ type: LearningCoursePathDto })
  async path(
    @Param("courseSlug") courseSlug: string,
    @Req() req: FastifyRequest,
  ): Promise<LearningCoursePath> {
    return this.learning.path(
      courseSlug,
      await optionalPersonId(this.db, req),
    );
  }

  @Get("lessons/:lessonId")
  @Public()
  @Header("Cache-Control", "private, no-store")
  @Header("Vary", "Cookie")
  @Authz({
    access: "public",
    check: "none",
    audit: "none",
    tests: ["EARS-15", "EARS-17", "EARS-22"],
  })
  @ApiOkResponse({ type: LearningLessonReadDto })
  async lesson(
    @Param("lessonId") lessonId: string,
    @Req() req: FastifyRequest,
  ): Promise<LearningLessonRead> {
    if (!CANONICAL_UUID_REGEX.test(lessonId))
      throw new LearningServerError("NOT_FOUND", "lesson not found");
    return this.learning.lesson(lessonId, await optionalPersonId(this.db, req));
  }
}
