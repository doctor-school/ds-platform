import {
  Controller,
  Delete,
  Get,
  Header,
  Headers,
  HttpCode,
  Inject,
  Param,
  Post,
  Put,
  Req,
  UseFilters,
} from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import { type DrizzleHandle } from "@ds/db";
import { LearningDoctorService, LearningServerError } from "@ds/learning/server";
import {
  CANONICAL_UUID_REGEX,
  IDEMPOTENCY_KEY_HEADER,
  type LearningAttempt,
  type LearningAttemptResult,
  type LearningFeedbackReceipt,
  type LearningLessonRating,
  type LearningMentoringRequest,
  type LearningOwnReview,
  type LearningOwnReviews,
  type LearningSchoolInterest,
  type LearningStepRead,
  type LearningTestOutRead,
  type LearningTestOutResult,
  RateLearningLessonRequestSchema,
  RecordLearningFactRequestSchema,
  type RecordLearningFactResponse,
  SendLearningFeedbackRequestSchema,
  SendLearningReviewRequestSchema,
  SubmitLearningAttemptRequestSchema,
} from "@ds/schemas";
import type { z } from "zod";
import { Authz } from "../authz/index.js";
import type { Role } from "../authz/authz.types.js";
import { DRIZZLE_DB } from "../database/database.tokens.js";
import { ApiCreatedResponse, ApiOkResponse } from "@nestjs/swagger";
import {
  LearningAttemptDto,
  LearningAttemptResultDto,
  LearningFeedbackReceiptDto,
  LearningLessonRatingDto,
  LearningMentoringRequestDto,
  LearningOwnReviewDto,
  LearningOwnReviewsDto,
  LearningSchoolInterestDto,
  LearningStepReadDto,
  LearningTestOutReadDto,
  LearningTestOutResultDto,
  RecordLearningFactResponseDto,
} from "./learning.dto.js";
import { LearningProblemFilter } from "./learning.errors.js";
import { callerPersonId } from "./learning.person.js";
import { IdempotencyService } from "../taxonomy/idempotency.service.js";

// 024 EARS-10, EARS-15, EARS-16, EARS-18, EARS-22 (#4011) — the doctor's own
// step reads and progress writes, the same for the website and the mobile app
// (EARS-25). A guest is refused with 401 before anything is read or stored.

/** Same audience as the sibling `/v1/me/*` routes (003, #2456). */
const DOCTOR: Role[] = ["doctor_guest", "platform_admin"];
const ME = {
  access: "authenticated" as const,
  roles: DOCTOR,
  check: "fast-path" as const,
};

@Controller({ path: "me/learning", version: "1" })
@UseFilters(LearningProblemFilter)
export class LearningMeController {
  constructor(
    @Inject(LearningDoctorService)
    private readonly learning: LearningDoctorService,
    @Inject(DRIZZLE_DB) private readonly db: DrizzleHandle["db"],
    @Inject(IdempotencyService)
    private readonly idempotency: IdempotencyService,
  ) {}

  @Get("steps/:stepId")
  @Header("Cache-Control", "no-store")
  @Authz({ ...ME, audit: "none", tests: ["EARS-15", "EARS-16", "EARS-22", "EARS-43"] })
  @ApiOkResponse({ type: LearningStepReadDto })
  async step(
    @Param("stepId") stepId: string,
    @Req() req: FastifyRequest,
  ): Promise<LearningStepRead> {
    const personId = await callerPersonId(this.db, req);
    requireUuid(stepId, "step");
    return this.learning.step(stepId, personId);
  }

  /** EARS-23 — the doctor's rating of a lesson; a repeat replaces it. */
  @Put("lessons/:lessonId/rating")
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  @Authz({ ...ME, audit: "low-stakes", tests: ["EARS-23"] })
  @ApiOkResponse({ type: LearningLessonRatingDto })
  async rate(
    @Param("lessonId") lessonId: string,
    @Req() req: FastifyRequest,
  ): Promise<LearningLessonRating> {
    const personId = await callerPersonId(this.db, req);
    requireUuid(lessonId, "lesson");
    const body = parse(RateLearningLessonRequestSchema, req.body);
    return this.learning.rateLesson(personId, lessonId, body);
  }

  /**
   * EARS-23 — feedback on a partner's step; the answer never repeats its text.
   * A retry under the same `Idempotency-Key` (012 §6) answers the stored receipt.
   */
  @Post("steps/:stepId/feedback")
  @HttpCode(201)
  @Header("Cache-Control", "no-store")
  @Authz({ ...ME, audit: "low-stakes", tests: ["EARS-23"] })
  @ApiCreatedResponse({ type: LearningFeedbackReceiptDto })
  async feedback(
    @Param("stepId") stepId: string,
    @Req() req: FastifyRequest,
    @Headers(IDEMPOTENCY_KEY_HEADER) rawKey: string | undefined,
  ): Promise<LearningFeedbackReceipt> {
    const personId = await callerPersonId(this.db, req);
    requireUuid(stepId, "step");
    const key = this.idempotency.requireKey(rawKey);
    const body = parse(SendLearningFeedbackRequestSchema, req.body);
    return this.learning.sendFeedback(
      personId,
      stepId,
      body,
      async (tx, store) => {
        const outcome = await this.idempotency.begin(
          {
            key,
            scope: "learning.me",
            actorId: personId,
            method: "POST",
            route: "/v1/me/learning/steps/:stepId/feedback",
            fingerprint: this.idempotency.fingerprint({
              method: "POST",
              path: `/v1/me/learning/steps/${stepId}/feedback`,
              payload: body,
            }),
          },
          tx,
        );
        // The record of this route holds nothing but the receipt it stored.
        if (outcome.kind === "replay")
          return outcome.replay.body as LearningFeedbackReceipt;
        const receipt = await store();
        await this.idempotency.complete(tx, outcome.lease, {
          status: 201,
          body: receipt,
        });
        return receipt;
      },
    );
  }

  @Post("facts")
  @HttpCode(200)
  @Authz({ ...ME, audit: "low-stakes", tests: ["EARS-10", "EARS-22", "EARS-37"] })
  @ApiOkResponse({ type: RecordLearningFactResponseDto })
  async fact(@Req() req: FastifyRequest): Promise<RecordLearningFactResponse> {
    const personId = await callerPersonId(this.db, req);
    const body = parse(RecordLearningFactRequestSchema, req.body);
    return this.learning.recordFact(personId, body);
  }

  @Post("tests/:testId/attempts")
  @HttpCode(201)
  @Authz({ ...ME, audit: "low-stakes", tests: ["EARS-18", "EARS-22"] })
  @ApiCreatedResponse({ type: LearningAttemptDto })
  async start(
    @Param("testId") testId: string,
    @Req() req: FastifyRequest,
  ): Promise<LearningAttempt> {
    const personId = await callerPersonId(this.db, req);
    requireUuid(testId, "test");
    return this.learning.startAttempt(personId, testId);
  }

  /**
   * 023 EARS-7 — the doctor's interest in a «скоро» school: an idempotent
   * register (a repeat answers the existing interest) and a withdraw. It never
   * touches the doctor's specialties or feed.
   */
  @Put("schools/:schoolId/interest")
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  @Authz({ ...ME, audit: "low-stakes", tests: ["EARS-7"] })
  @ApiOkResponse({ type: LearningSchoolInterestDto })
  async registerInterest(
    @Param("schoolId") schoolId: string,
    @Req() req: FastifyRequest,
  ): Promise<LearningSchoolInterest> {
    const personId = await callerPersonId(this.db, req);
    requireUuid(schoolId, "school");
    return this.learning.registerSchoolInterest(personId, schoolId);
  }

  @Delete("schools/:schoolId/interest")
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  @Authz({ ...ME, audit: "low-stakes", tests: ["EARS-7"] })
  @ApiOkResponse({ type: LearningSchoolInterestDto })
  async withdrawInterest(
    @Param("schoolId") schoolId: string,
    @Req() req: FastifyRequest,
  ): Promise<LearningSchoolInterest> {
    const personId = await callerPersonId(this.db, req);
    requireUuid(schoolId, "school");
    return this.learning.withdrawSchoolInterest(personId, schoolId);
  }

  /** 023 EARS-16 — ask for a mentor of the school; a repeat answers the open request. */
  @Post("schools/:schoolId/mentoring-requests")
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  @Authz({ ...ME, audit: "low-stakes", tests: ["EARS-16"] })
  @ApiOkResponse({ type: LearningMentoringRequestDto })
  async requestMentoring(
    @Param("schoolId") schoolId: string,
    @Req() req: FastifyRequest,
  ): Promise<LearningMentoringRequest> {
    const personId = await callerPersonId(this.db, req);
    requireUuid(schoolId, "school");
    return this.learning.sendMentoringRequest(personId, schoolId);
  }

  /** 023 EARS-18 — the done courses of the school with the doctor's own reviews. */
  @Get("schools/:schoolId/reviews")
  @Header("Cache-Control", "no-store")
  @Authz({ ...ME, audit: "none", tests: ["EARS-18"] })
  @ApiOkResponse({ type: LearningOwnReviewsDto })
  async ownReviews(
    @Param("schoolId") schoolId: string,
    @Req() req: FastifyRequest,
  ): Promise<LearningOwnReviews> {
    const personId = await callerPersonId(this.db, req);
    requireUuid(schoolId, "school");
    return this.learning.ownReviews(personId, schoolId);
  }

  /** 023 EARS-18 — a graduate's review of a course; a later one replaces it. */
  @Put("courses/:courseId/review")
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  @Authz({ ...ME, audit: "low-stakes", tests: ["EARS-18"] })
  @ApiOkResponse({ type: LearningOwnReviewDto })
  async sendReview(
    @Param("courseId") courseId: string,
    @Req() req: FastifyRequest,
  ): Promise<LearningOwnReview> {
    const personId = await callerPersonId(this.db, req);
    requireUuid(courseId, "course");
    const body = parse(SendLearningReviewRequestSchema, req.body);
    return this.learning.sendReview(personId, courseId, body);
  }

  @Post("attempts/:attemptId/submit")
  @HttpCode(200)
  @Authz({ ...ME, audit: "low-stakes", tests: ["EARS-18", "EARS-22"] })
  @ApiOkResponse({ type: LearningAttemptResultDto })
  async submit(
    @Param("attemptId") attemptId: string,
    @Req() req: FastifyRequest,
  ): Promise<LearningAttemptResult> {
    const personId = await callerPersonId(this.db, req);
    requireUuid(attemptId, "attempt");
    const body = parse(SubmitLearningAttemptRequestSchema, req.body);
    return this.learning.submitAttempt(personId, attemptId, body);
  }

  /** EARS-20 — a lesson's test-out test before an attempt; it serves no question. */
  @Get("test-outs/:lessonId")
  @Header("Cache-Control", "no-store")
  @Authz({ ...ME, audit: "none", tests: ["EARS-20"] })
  @ApiOkResponse({ type: LearningTestOutReadDto })
  async testOut(
    @Param("lessonId") lessonId: string,
    @Req() req: FastifyRequest,
  ): Promise<LearningTestOutRead> {
    const personId = await callerPersonId(this.db, req);
    requireUuid(lessonId, "lesson");
    return this.learning.testOut(personId, lessonId);
  }

  @Post("test-outs/:lessonId/attempts")
  @HttpCode(201)
  @Authz({ ...ME, audit: "low-stakes", tests: ["EARS-20"] })
  @ApiCreatedResponse({ type: LearningAttemptDto })
  async startTestOut(
    @Param("lessonId") lessonId: string,
    @Req() req: FastifyRequest,
  ): Promise<LearningAttempt> {
    const personId = await callerPersonId(this.db, req);
    requireUuid(lessonId, "lesson");
    return this.learning.startTestOut(personId, lessonId);
  }

  @Post("test-outs/:lessonId/attempts/:attemptId/submit")
  @HttpCode(200)
  @Authz({ ...ME, audit: "low-stakes", tests: ["EARS-20"] })
  @ApiOkResponse({ type: LearningTestOutResultDto })
  async submitTestOut(
    @Param("lessonId") lessonId: string,
    @Param("attemptId") attemptId: string,
    @Req() req: FastifyRequest,
  ): Promise<LearningTestOutResult> {
    const personId = await callerPersonId(this.db, req);
    requireUuid(lessonId, "lesson");
    requireUuid(attemptId, "attempt");
    const body = parse(SubmitLearningAttemptRequestSchema, req.body);
    return this.learning.submitTestOut(personId, lessonId, attemptId, body);
  }
}

function requireUuid(id: string, what: string): void {
  if (!CANONICAL_UUID_REGEX.test(id))
    throw new LearningServerError("NOT_FOUND", `${what} not found`);
}

function parse<S extends z.ZodType>(schema: S, raw: unknown): z.infer<S> {
  const parsed = schema.safeParse(raw);
  if (!parsed.success)
    throw new LearningServerError(
      "VALIDATION_FAILED",
      "the request is refused",
      parsed.error.issues.map((i) => ({
        path: i.path.join("."),
        message: i.message,
      })),
    );
  return parsed.data;
}
