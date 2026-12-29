import { createHash } from "node:crypto";
import {
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Inject,
  Logger,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseFilters,
} from "@nestjs/common";
import type { FastifyMultipartBaseOptions } from "@fastify/multipart";
import type { FastifyReply, FastifyRequest } from "fastify";
import {
  AddLearningLessonEventRequestSchema,
  ApplyLearningPresetRequestSchema,
  CANONICAL_UUID_REGEX,
  CreateLearningCourseRequestSchema,
  CreateLearningLessonRequestSchema,
  CreateLearningModuleRequestSchema,
  CreateLearningSchoolRequestSchema,
  CreateLearningStepRequestSchema,
  IDEMPOTENCY_KEY_HEADER,
  IF_MATCH_HEADER,
  LEARNING_STEP_MEDIA_PART,
  LearningFeedbackListQuerySchema,
  LearningReviewListQuerySchema,
  MarkLearningLessonEventRequestSchema,
  PreviewLearningLessonEventRequestSchema,
  RemoveLearningLessonEventQuerySchema,
  SetLearningLessonEventRequestSchema,
  LearningQuestionImageAltSchema,
  LearningTestOutInputSchema,
  LearningScopeKindSchema,
  PreviewLearningRuleChangeRequestSchema,
  SetLearningScopeRulesRequestSchema,
  UpdateLearningPresetRequestSchema,
  parseIfMatchVersion,
  ReorderLearningCoursesRequestSchema,
  ReorderLearningLessonEventsRequestSchema,
  ReorderLearningModulesRequestSchema,
  ReorderLearningStepsRequestSchema,
  SetLearningSeriesPartSourceRequestSchema,
  SetLearningStepSourceRequestSchema,
  UpdateLearningCourseRequestSchema,
  UpdateLearningLessonRequestSchema,
  UpdateLearningModuleRequestSchema,
  UpdateLearningSchoolRequestSchema,
  UpdateLearningStepRequestSchema,
  type LearningEarnedProgress,
  type LearningFeedbackList,
  type LearningMentoringRequestList,
  type LearningReviewList,
  type LearningScopeKind,
} from "@ds/schemas";
import {
  LearningAdminService,
  type LearningCommandResult,
  type LearningComplete,
  type LearningMediaReleased,
  type LearningRulesAuthority,
} from "@ds/learning/server";
import type { z } from "zod";
import { Authz } from "../authz/index.js";
import type { Role } from "../authz/authz.types.js";
import { ObjectAlreadyExistsError } from "../storage/storage.types.js";
import {
  OBJECT_STORAGE,
  type ObjectStorage,
} from "../storage/storage.types.js";
import { MediaCleanupService } from "../taxonomy/index.js";
import {
  type IdempotencyLease,
  type IdempotencyOutcome,
  IdempotencyService,
} from "../taxonomy/idempotency.service.js";
import { TaxonomyError } from "../taxonomy/taxonomy.errors.js";
import {
  ApiAcceptedResponse,
  ApiCreatedResponse,
  ApiExtraModels,
  ApiOkResponse,
  getSchemaPath,
} from "@nestjs/swagger";
import {
  CompleteLearningVideoUploadRequestSchema,
  StartLearningVideoUploadRequestSchema,
} from "@ds/schemas";
import { VideoUploadService } from "./video/video-upload.service.js";
import {
  LearningCourseAdminDto,
  LearningCourseCompositionDto,
  LearningCourseListDto,
  LearningFeedbackListDto,
  LearningLessonAdminDto,
  LearningLessonEventMarkDto,
  LearningMentoringRequestListDto,
  LearningModuleAdminDto,
  LearningPresetDto,
  LearningPresetListDto,
  LearningReviewAdminDto,
  LearningReviewListDto,
  LearningRuleChangePreviewDto,
  LearningSchoolAdminDetailDto,
  LearningSchoolAdminDto,
  LearningSchoolListDto,
  LearningScopeRulesDto,
  LearningStepAdminDto,
  LearningVideoUploadDto,
  StartLearningVideoUploadResponseDto,
} from "./learning.dto.js";
import { adminCommand, LearningProblemFilter } from "./learning.errors.js";
import { AdminAuthorityException } from "../auth/admin-session/admin-authority.problem.js";

// 024 EARS-1, EARS-4, EARS-9, EARS-28, EARS-29 (#4011) — the learning admin
// surface (024-design §7). The 012 admin contract, reused: feature 011's MFA
// admin session + CSRF, `platform_admin` before validation, idempotency on every
// write, `If-Match` on every write after a create, RFC 7807 problems. The
// rules of a published course, the platform layer and the presets take the
// `learning_rules_editor` staff role (EARS-30, 047 «Доступы»).

const SCOPE = "learning.admin";
const BASE = "/v1/admin/learning";

const ADMIN = {
  access: "authenticated" as const,
  roles: ["platform_admin"] as Role[],
  check: "fast-path" as const,
};
const READ = { ...ADMIN, audit: "none" as const };
const WRITE = {
  ...ADMIN,
  revalidate: "live" as const,
  audit: "low-stakes" as const,
};

/**
 * EARS-30 — the rules rows admit both the course editors and the rules
 * editor; which one a scope takes is decided per scope in the handler
 * ({@link LearningAdminController.requireRulesAuthority}).
 */
const RULES = {
  ...ADMIN,
  roles: ["platform_admin", "learning_rules_editor"] as Role[],
};
const RULES_READ = { ...RULES, audit: "none" as const };
const RULES_WRITE = {
  ...RULES,
  revalidate: "live" as const,
  audit: "low-stakes" as const,
};
/** EARS-30 — the presets: `learning_rules_editor` only (`platform_admin` does not imply it). */
const PRESETS = {
  ...ADMIN,
  roles: ["learning_rules_editor"] as Role[],
};

interface Command {
  method: "POST" | "PATCH" | "PUT" | "DELETE";
  /** The route template (the idempotency record's route). */
  route: string;
  /** The concrete path (the fingerprint's path). */
  path: string;
  payload: unknown;
  /** Required for every write after a create (412/428 otherwise). */
  versioned: boolean;
  /** The rules layer starts at version 0 (no row yet). */
  allowZero?: boolean;
}

@Controller({ path: "admin/learning", version: "1" })
@UseFilters(LearningProblemFilter)
export class LearningAdminController {
  private readonly logger = new Logger(LearningAdminController.name);

  constructor(
    @Inject(LearningAdminService) private readonly admin: LearningAdminService,
    @Inject(IdempotencyService)
    private readonly idempotency: IdempotencyService,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    @Inject(MediaCleanupService) private readonly cleanup: MediaCleanupService,
    @Inject(VideoUploadService) private readonly videos: VideoUploadService,
  ) {}

  // ── Lesson video on Kinescope (EARS-45, EARS-46; 024-design §10.2) ──────

  /** EARS-45 — start a video step's (or a series part's) master upload: presigned multipart URLs. */
  @Post("steps/:id/video-uploads")
  @HttpCode(201)
  @Authz({ ...WRITE, tests: ["EARS-45"] })
  @ApiCreatedResponse({ type: StartLearningVideoUploadResponseDto })
  startVideoUpload(
    @Param("id") id: string,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    requireUuid(id);
    const payload = parse(StartLearningVideoUploadRequestSchema, readJson(req));
    return this.run(
      req,
      reply,
      {
        method: "POST",
        route: `${BASE}/steps/:id/video-uploads`,
        path: `${BASE}/steps/${id}/video-uploads`,
        payload,
        versioned: false,
      },
      (_v, complete) => this.videos.start(id, payload, actorSub(req), complete),
    );
  }

  /** EARS-45 — the browser's parts are in: complete, record size + ETag, hand off (202). */
  @Post("video-uploads/:id/complete")
  @HttpCode(202)
  @Authz({ ...WRITE, tests: ["EARS-45", "EARS-47"] })
  @ApiAcceptedResponse({ type: LearningVideoUploadDto })
  completeVideoUpload(
    @Param("id") id: string,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    requireUuid(id);
    const payload = parse(
      CompleteLearningVideoUploadRequestSchema,
      readJson(req),
    );
    return this.run(
      req,
      reply,
      {
        method: "POST",
        route: `${BASE}/video-uploads/:id/complete`,
        path: `${BASE}/video-uploads/${id}/complete`,
        payload,
        versioned: false,
      },
      (_v, complete) => this.videos.complete(id, payload, complete),
    );
  }

  /** EARS-46 — «Отправить заново»: a new handoff of the stored master, only from `error`. */
  @Post("video-uploads/:id/resend")
  @HttpCode(202)
  @Authz({ ...WRITE, tests: ["EARS-46"] })
  @ApiAcceptedResponse({ type: LearningVideoUploadDto })
  resendVideoUpload(
    @Param("id") id: string,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    requireUuid(id);
    return this.run(
      req,
      reply,
      {
        method: "POST",
        route: `${BASE}/video-uploads/:id/resend`,
        path: `${BASE}/video-uploads/${id}/resend`,
        payload: {},
        versioned: false,
      },
      (_v, complete) => this.videos.resend(id, complete),
    );
  }

  // ── Schools and courses (EARS-1) ──────────────────────────────────────────

  @Get("schools")
  @Authz({ ...READ, tests: ["EARS-1"] })
  @ApiOkResponse({ type: LearningSchoolListDto })
  async schools(): Promise<unknown> {
    return { data: await adminCommand(() => this.admin.listSchools()) };
  }

  /** 023 EARS-7, EARS-26 — the school with its active-interest count (never names). */
  @Get("schools/:id")
  @Authz({ ...READ, tests: ["EARS-7", "EARS-26"] })
  @ApiOkResponse({ type: LearningSchoolAdminDetailDto })
  async school(
    @Param("id") id: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    requireUuid(id);
    const { body, etag } = await adminCommand(() =>
      this.admin.schoolWithVersion(id),
    );
    void reply.header("etag", etag);
    return body;
  }

  /** 023 EARS-16, EARS-26 — who asked the school for a mentor, newest first. */
  @Get("schools/:id/mentoring-requests")
  @Header("Cache-Control", "no-store")
  @Authz({ ...READ, tests: ["EARS-16", "EARS-26"] })
  @ApiOkResponse({ type: LearningMentoringRequestListDto })
  mentoringRequests(
    @Param("id") id: string,
    @Query() query: Record<string, unknown>,
  ): Promise<LearningMentoringRequestList> {
    requireUuid(id);
    const page = parse(LearningFeedbackListQuerySchema, query);
    return adminCommand(() => this.admin.mentoringRequests(id, page));
  }

  /** 023 EARS-26, EARS-28 — the school's EARS-1 data, under the school's `If-Match`. */
  @Patch("schools/:id")
  @HttpCode(200)
  @Authz({ ...WRITE, tests: ["EARS-26", "EARS-28"] })
  @ApiOkResponse({ type: LearningSchoolAdminDto })
  updateSchool(
    @Param("id") id: string,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    requireUuid(id);
    const payload = parse(UpdateLearningSchoolRequestSchema, readJson(req));
    return this.run(
      req,
      reply,
      {
        method: "PATCH",
        route: `${BASE}/schools/:id`,
        path: `${BASE}/schools/${id}`,
        payload,
        versioned: true,
      },
      (v, complete) => this.admin.updateSchool(id, payload, v, complete),
    );
  }

  /** 023 EARS-26 — a published school reaches doctors (EARS-3). */
  @Post("schools/:id/publish")
  @HttpCode(200)
  @Authz({ ...WRITE, tests: ["EARS-26", "EARS-28"] })
  @ApiOkResponse({ type: LearningSchoolAdminDto })
  publishSchool(
    @Param("id") id: string,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    return this.schoolState(id, "published", req, reply);
  }

  @Post("schools/:id/unpublish")
  @HttpCode(200)
  @Authz({ ...WRITE, tests: ["EARS-26", "EARS-28"] })
  @ApiOkResponse({ type: LearningSchoolAdminDto })
  unpublishSchool(
    @Param("id") id: string,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    return this.schoolState(id, "draft", req, reply);
  }

  private schoolState(
    id: string,
    state: "draft" | "published",
    req: FastifyRequest,
    reply: FastifyReply,
  ): Promise<unknown> {
    requireUuid(id);
    const verb = state === "published" ? "publish" : "unpublish";
    return this.run(
      req,
      reply,
      {
        method: "POST",
        route: `${BASE}/schools/:id/${verb}`,
        path: `${BASE}/schools/${id}/${verb}`,
        payload: {},
        versioned: true,
      },
      (v, complete) => this.admin.setSchoolState(id, state, v, complete),
    );
  }

  /** 023 EARS-27 — the school's courses in a new order, under the school's `If-Match`. */
  @Put("schools/:id/course-order")
  @HttpCode(200)
  @Authz({ ...WRITE, tests: ["EARS-27", "EARS-28"] })
  @ApiOkResponse({ type: LearningSchoolAdminDto })
  reorderCourses(
    @Param("id") id: string,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    requireUuid(id);
    const payload = parse(ReorderLearningCoursesRequestSchema, readJson(req));
    return this.run(
      req,
      reply,
      {
        method: "PUT",
        route: `${BASE}/schools/:id/course-order`,
        path: `${BASE}/schools/${id}/course-order`,
        payload,
        versioned: true,
      },
      (v, complete) =>
        this.admin.reorderCourses(id, payload.courseIds, v, complete),
    );
  }

  @Post("schools")
  @HttpCode(201)
  @Authz({ ...WRITE, tests: ["EARS-1"] })
  @ApiCreatedResponse({ type: LearningSchoolAdminDto })
  createSchool(
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    const payload = parse(CreateLearningSchoolRequestSchema, readJson(req));
    return this.run(
      req,
      reply,
      {
        method: "POST",
        route: `${BASE}/schools`,
        path: `${BASE}/schools`,
        payload,
        versioned: false,
      },
      (_v, complete) => this.admin.createSchool(payload, complete),
    );
  }

  @Get("courses")
  @Authz({ ...READ, tests: ["EARS-1"] })
  @ApiOkResponse({ type: LearningCourseListDto })
  async courses(@Query("schoolId") schoolId?: string): Promise<unknown> {
    if (schoolId !== undefined) requireUuid(schoolId);
    return { data: await adminCommand(() => this.admin.listCourses(schoolId)) };
  }

  @Post("courses")
  @HttpCode(201)
  @Authz({ ...WRITE, tests: ["EARS-1"] })
  @ApiCreatedResponse({ type: LearningCourseAdminDto })
  createCourse(
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    const payload = parse(CreateLearningCourseRequestSchema, readJson(req));
    return this.run(
      req,
      reply,
      {
        method: "POST",
        route: `${BASE}/courses`,
        path: `${BASE}/courses`,
        payload,
        versioned: false,
      },
      (_v, complete) => this.admin.createCourse(payload, complete),
    );
  }

  @Get("courses/:id")
  @Authz({ ...READ, tests: ["EARS-1", "EARS-28"] })
  @ApiOkResponse({ type: LearningCourseCompositionDto })
  async course(
    @Param("id") id: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    requireUuid(id);
    const { body, etag } = await adminCommand(() =>
      this.admin.courseComposition(id),
    );
    void reply.header("etag", etag);
    return body;
  }

  /** 023 EARS-27, EARS-28 — the course's EARS-1 data, under the course's `If-Match`. */
  @Patch("courses/:id")
  @HttpCode(200)
  @Authz({ ...WRITE, tests: ["EARS-27", "EARS-28"] })
  @ApiOkResponse({ type: LearningCourseAdminDto })
  updateCourse(
    @Param("id") id: string,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    requireUuid(id);
    const payload = parse(UpdateLearningCourseRequestSchema, readJson(req));
    return this.run(
      req,
      reply,
      {
        method: "PATCH",
        route: `${BASE}/courses/:id`,
        path: `${BASE}/courses/${id}`,
        payload,
        versioned: true,
      },
      (v, complete) => this.admin.updateCourse(id, payload, v, complete),
    );
  }

  /** 023 EARS-27 — the course's modules in a new order, under the course's `If-Match`. */
  @Put("courses/:id/module-order")
  @HttpCode(200)
  @Authz({ ...WRITE, tests: ["EARS-27", "EARS-28"] })
  @ApiOkResponse({ type: LearningCourseAdminDto })
  reorderModules(
    @Param("id") id: string,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    requireUuid(id);
    const payload = parse(ReorderLearningModulesRequestSchema, readJson(req));
    return this.run(
      req,
      reply,
      {
        method: "PUT",
        route: `${BASE}/courses/:id/module-order`,
        path: `${BASE}/courses/${id}/module-order`,
        payload,
        versioned: true,
      },
      (v, complete) =>
        this.admin.reorderModules(id, payload.moduleIds, v, complete),
    );
  }

  @Post("courses/:id/publish")
  @HttpCode(200)
  @Authz({ ...WRITE, tests: ["EARS-4"] })
  @ApiOkResponse({ type: LearningCourseAdminDto })
  publishCourse(
    @Param("id") id: string,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    return this.courseState(id, "published", req, reply);
  }

  @Post("courses/:id/unpublish")
  @HttpCode(200)
  @Authz({ ...WRITE, tests: ["EARS-4"] })
  @ApiOkResponse({ type: LearningCourseAdminDto })
  unpublishCourse(
    @Param("id") id: string,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    return this.courseState(id, "draft", req, reply);
  }

  private courseState(
    id: string,
    state: "draft" | "published",
    req: FastifyRequest,
    reply: FastifyReply,
  ): Promise<unknown> {
    requireUuid(id);
    const verb = state === "published" ? "publish" : "unpublish";
    return this.run(
      req,
      reply,
      {
        method: "POST",
        route: `${BASE}/courses/:id/${verb}`,
        path: `${BASE}/courses/${id}/${verb}`,
        payload: {},
        versioned: true,
      },
      (v, complete) => this.admin.setCourseState(id, state, v, complete),
    );
  }

  // ── Modules and lessons (EARS-1, EARS-4, EARS-28) ─────────────────────────

  @Post("modules")
  @HttpCode(201)
  @Authz({ ...WRITE, tests: ["EARS-1", "EARS-28"] })
  @ApiCreatedResponse({ type: LearningModuleAdminDto })
  createModule(
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    const payload = parse(CreateLearningModuleRequestSchema, readJson(req));
    return this.run(
      req,
      reply,
      {
        method: "POST",
        route: `${BASE}/modules`,
        path: `${BASE}/modules`,
        payload,
        versioned: false,
      },
      (_v, complete) => this.admin.createModule(payload, complete),
    );
  }

  /** 023 EARS-27 — rename a module, under the module's `If-Match`. */
  @Patch("modules/:id")
  @HttpCode(200)
  @Authz({ ...WRITE, tests: ["EARS-27", "EARS-28"] })
  @ApiOkResponse({ type: LearningModuleAdminDto })
  updateModule(
    @Param("id") id: string,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    requireUuid(id);
    const payload = parse(UpdateLearningModuleRequestSchema, readJson(req));
    return this.run(
      req,
      reply,
      {
        method: "PATCH",
        route: `${BASE}/modules/:id`,
        path: `${BASE}/modules/${id}`,
        payload,
        versioned: true,
      },
      (v, complete) => this.admin.updateModule(id, payload, v, complete),
    );
  }

  @Post("lessons")
  @HttpCode(201)
  @Authz({ ...WRITE, tests: ["EARS-1", "EARS-28"] })
  @ApiCreatedResponse({ type: LearningLessonAdminDto })
  createLesson(
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    const payload = parse(CreateLearningLessonRequestSchema, readJson(req));
    return this.run(
      req,
      reply,
      {
        method: "POST",
        route: `${BASE}/lessons`,
        path: `${BASE}/lessons`,
        payload,
        versioned: false,
      },
      (_v, complete) => this.admin.createLesson(payload, complete),
    );
  }

  @Get("lessons/:id")
  @Authz({ ...READ, tests: ["EARS-28"] })
  @ApiOkResponse({ type: LearningLessonAdminDto })
  async lesson(
    @Param("id") id: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    requireUuid(id);
    const { body, etag } = await adminCommand(() => this.admin.lesson(id));
    void reply.header("etag", etag);
    return body;
  }

  /** EARS-23, EARS-28 — the doctors' feedback on the lesson, newest first, without who wrote it. */
  @Get("lessons/:id/feedback")
  @Header("Cache-Control", "no-store")
  @Authz({ ...READ, tests: ["EARS-28"] })
  @ApiOkResponse({ type: LearningFeedbackListDto })
  lessonFeedback(
    @Param("id") id: string,
    @Query() query: Record<string, unknown>,
  ): Promise<LearningFeedbackList> {
    requireUuid(id);
    const page = parse(LearningFeedbackListQuerySchema, query);
    return adminCommand(() => this.admin.lessonFeedback(id, page));
  }

  // ── Graduate reviews (023 EARS-19) ────────────────────────────────────────

  /** 023 EARS-19 — the reviews in a state, the pending ones by default; never who wrote a review. */
  @Get("reviews")
  @Header("Cache-Control", "no-store")
  @Authz({ ...READ, tests: ["EARS-19"] })
  @ApiOkResponse({ type: LearningReviewListDto })
  reviews(@Query() query: Record<string, unknown>): Promise<LearningReviewList> {
    const page = parse(LearningReviewListQuerySchema, query);
    return adminCommand(() => this.admin.reviews(page));
  }

  @Post("reviews/:id/publish")
  @HttpCode(200)
  @Authz({ ...WRITE, tests: ["EARS-19"] })
  @ApiOkResponse({ type: LearningReviewAdminDto })
  publishReview(
    @Param("id") id: string,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    return this.moderateReview(id, "publish", req, reply);
  }

  @Post("reviews/:id/reject")
  @HttpCode(200)
  @Authz({ ...WRITE, tests: ["EARS-19"] })
  @ApiOkResponse({ type: LearningReviewAdminDto })
  rejectReview(
    @Param("id") id: string,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    return this.moderateReview(id, "reject", req, reply);
  }

  private moderateReview(
    id: string,
    verb: "publish" | "reject",
    req: FastifyRequest,
    reply: FastifyReply,
  ): Promise<unknown> {
    requireUuid(id);
    return this.run(
      req,
      reply,
      {
        method: "POST",
        route: `${BASE}/reviews/:id/${verb}`,
        path: `${BASE}/reviews/${id}/${verb}`,
        payload: {},
        versioned: true,
      },
      (v, complete) =>
        this.admin.moderateReview(
          id,
          verb === "publish" ? "published" : "rejected",
          v,
          actorSub(req),
          complete,
        ),
    );
  }

  @Patch("lessons/:id")
  @HttpCode(200)
  @Authz({ ...WRITE, tests: ["EARS-28"] })
  @ApiOkResponse({ type: LearningLessonAdminDto })
  updateLesson(
    @Param("id") id: string,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    requireUuid(id);
    const payload = parse(UpdateLearningLessonRequestSchema, readJson(req));
    return this.run(
      req,
      reply,
      {
        method: "PATCH",
        route: `${BASE}/lessons/:id`,
        path: `${BASE}/lessons/${id}`,
        payload,
        versioned: true,
      },
      (v, complete) => this.admin.updateLesson(id, payload, v, complete),
    );
  }

  @Post("lessons/:id/publish")
  @HttpCode(200)
  @Authz({ ...WRITE, tests: ["EARS-4"] })
  @ApiOkResponse({ type: LearningLessonAdminDto })
  publishLesson(
    @Param("id") id: string,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    return this.lessonState(id, "published", req, reply);
  }

  @Post("lessons/:id/unpublish")
  @HttpCode(200)
  @Authz({ ...WRITE, tests: ["EARS-4"] })
  @ApiOkResponse({ type: LearningLessonAdminDto })
  unpublishLesson(
    @Param("id") id: string,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    return this.lessonState(id, "draft", req, reply);
  }

  private lessonState(
    id: string,
    state: "draft" | "published",
    req: FastifyRequest,
    reply: FastifyReply,
  ): Promise<unknown> {
    requireUuid(id);
    const verb = state === "published" ? "publish" : "unpublish";
    return this.run(
      req,
      reply,
      {
        method: "POST",
        route: `${BASE}/lessons/:id/${verb}`,
        path: `${BASE}/lessons/${id}/${verb}`,
        payload: {},
        versioned: true,
      },
      (v, complete) =>
        this.admin.setLessonState(id, state, v, actorSub(req), complete),
    );
  }

  /** EARS-28 — the lesson's steps in a new order, under the lesson's `If-Match`. */
  @Put("lessons/:id/step-order")
  @HttpCode(200)
  @Authz({ ...WRITE, tests: ["EARS-28"] })
  @ApiOkResponse({ type: LearningLessonAdminDto })
  reorderSteps(
    @Param("id") id: string,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    requireUuid(id);
    const payload = parse(ReorderLearningStepsRequestSchema, readJson(req));
    return this.run(
      req,
      reply,
      {
        method: "PUT",
        route: `${BASE}/lessons/:id/step-order`,
        path: `${BASE}/lessons/${id}/step-order`,
        payload,
        versioned: true,
      },
      (v, complete) =>
        this.admin.reorderSteps(id, payload.stepIds, v, complete),
    );
  }

  // ── Events of a lesson (EARS-57, EARS-61) — under the lesson's `If-Match` ──

  // Adding, changing and removing admit both staff roles: which one a change
  // takes is decided by the course and by what the change requires (EARS-65),
  // inside the saving transaction ({@link assertRulesAuthority}).

  /** EARS-57 — an existing event added to the lesson, placed last. */
  @Post("lessons/:id/events")
  @HttpCode(201)
  @Authz({ ...RULES_WRITE, tests: ["EARS-57", "EARS-61", "EARS-65"] })
  @ApiCreatedResponse({ type: LearningLessonAdminDto })
  addLessonEvent(
    @Param("id") id: string,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    requireUuid(id);
    const payload = parse(AddLearningLessonEventRequestSchema, readJson(req));
    return this.run(
      req,
      reply,
      {
        method: "POST",
        route: `${BASE}/lessons/:id/events`,
        path: `${BASE}/lessons/${id}/events`,
        payload,
        versioned: true,
      },
      (v, complete) =>
        this.admin.addLessonEvent(
          id,
          payload,
          v,
          complete,
          ruleChangeOf(req, payload.earnedProgress),
        ),
    );
  }

  /** EARS-61 — the lesson's events in a new order. */
  @Put("lessons/:id/event-order")
  @HttpCode(200)
  @Authz({ ...WRITE, tests: ["EARS-61"] })
  @ApiOkResponse({ type: LearningLessonAdminDto })
  reorderLessonEvents(
    @Param("id") id: string,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    requireUuid(id);
    const payload = parse(
      ReorderLearningLessonEventsRequestSchema,
      readJson(req),
    );
    return this.run(
      req,
      reply,
      {
        method: "PUT",
        route: `${BASE}/lessons/:id/event-order`,
        path: `${BASE}/lessons/${id}/event-order`,
        payload,
        versioned: true,
      },
      (v, complete) =>
        this.admin.reorderLessonEvents(id, payload.lessonEventIds, v, complete),
    );
  }

  /** EARS-65 — the change dialog's count for a change of the lesson's events; nothing is written. */
  @Post("lessons/:id/events/preview")
  @HttpCode(200)
  @Authz({ ...RULES_READ, revalidate: "live", tests: ["EARS-65"] })
  @ApiOkResponse({ type: LearningRuleChangePreviewDto })
  previewLessonEvent(
    @Param("id") id: string,
    @Req() req: FastifyRequest,
  ): Promise<unknown> {
    requireUuid(id);
    const payload = parse(
      PreviewLearningLessonEventRequestSchema,
      readJson(req),
    );
    return adminCommand(() =>
      this.admin.previewLessonEvent(id, payload, (needed) =>
        assertRulesAuthority(req, needed),
      ),
    );
  }

  /** EARS-65 — required, optional or a substitute; `id` is the relation's. */
  @Patch("lesson-events/:id")
  @HttpCode(200)
  @Authz({ ...RULES_WRITE, tests: ["EARS-63", "EARS-65"] })
  @ApiOkResponse({ type: LearningLessonAdminDto })
  setLessonEvent(
    @Param("id") id: string,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    requireUuid(id);
    const payload = parse(SetLearningLessonEventRequestSchema, readJson(req));
    return this.run(
      req,
      reply,
      {
        method: "PATCH",
        route: `${BASE}/lesson-events/:id`,
        path: `${BASE}/lesson-events/${id}`,
        payload,
        versioned: true,
      },
      (v, complete) =>
        this.admin.setLessonEvent(
          id,
          payload,
          v,
          complete,
          ruleChangeOf(req, payload.earnedProgress),
        ),
    );
  }

  /** EARS-65 — one doctor's participation in a required event recorded by hand. */
  @Post("lesson-events/:id/marks")
  @HttpCode(201)
  @Authz({
    ...RULES_WRITE,
    roles: ["learning_rules_editor"] as Role[],
    tests: ["EARS-63", "EARS-65"],
  })
  @ApiCreatedResponse({ type: LearningLessonEventMarkDto })
  markLessonEvent(
    @Param("id") id: string,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    requireUuid(id);
    const payload = parse(MarkLearningLessonEventRequestSchema, readJson(req));
    return this.run(
      req,
      reply,
      {
        method: "POST",
        route: `${BASE}/lesson-events/:id/marks`,
        path: `${BASE}/lesson-events/${id}/marks`,
        payload,
        versioned: false,
      },
      (_v, complete) =>
        this.admin.markLessonEvent(id, payload.email, actorSub(req), complete),
    );
  }

  /** EARS-61, EARS-65 — the event leaves the lesson; `id` is the relation's. */
  @Delete("lesson-events/:id")
  @HttpCode(200)
  @Authz({ ...RULES_WRITE, tests: ["EARS-61", "EARS-65"] })
  @ApiOkResponse({ type: LearningLessonAdminDto })
  removeLessonEvent(
    @Param("id") id: string,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    requireUuid(id);
    const query = parse(RemoveLearningLessonEventQuerySchema, req.query ?? {});
    return this.run(
      req,
      reply,
      {
        method: "DELETE",
        route: `${BASE}/lesson-events/:id`,
        path: `${BASE}/lesson-events/${id}`,
        payload: query,
        versioned: true,
      },
      (v, complete) =>
        this.admin.removeLessonEvent(
          id,
          v,
          complete,
          ruleChangeOf(req, query.earnedProgress),
        ),
    );
  }

  // ── The test-out test (EARS-20) ───────────────────────────────────────────

  /** EARS-20 — the lesson's test-out test as a whole, under the lesson's version. */
  @Put("lessons/:id/test-out")
  @HttpCode(200)
  @Authz({ ...WRITE, tests: ["EARS-20"] })
  @ApiOkResponse({ type: LearningLessonAdminDto })
  setTestOut(
    @Param("id") id: string,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    requireUuid(id);
    const payload = parse(LearningTestOutInputSchema, req.body);
    return this.run(
      req,
      reply,
      {
        method: "PUT",
        route: `${BASE}/lessons/:id/test-out`,
        path: `${BASE}/lessons/${id}/test-out`,
        payload,
        versioned: true,
      },
      (v, complete) => this.admin.setTestOut(id, payload, v, complete),
    );
  }

  /** EARS-20 — the lesson keeps no test-out test; what it credited stays. */
  @Delete("lessons/:id/test-out")
  @HttpCode(200)
  @Authz({ ...WRITE, tests: ["EARS-20"] })
  @ApiOkResponse({ type: LearningLessonAdminDto })
  removeTestOut(
    @Param("id") id: string,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    requireUuid(id);
    return this.run(
      req,
      reply,
      {
        method: "DELETE",
        route: `${BASE}/lessons/:id/test-out`,
        path: `${BASE}/lessons/${id}/test-out`,
        payload: {},
        versioned: true,
      },
      (v, complete) => this.admin.removeTestOut(id, v, complete),
    );
  }

  // ── Steps (EARS-2, EARS-28) ───────────────────────────────────────────────

  @Post("steps")
  @HttpCode(201)
  @Authz({ ...WRITE, tests: ["EARS-2", "EARS-28"] })
  @ApiCreatedResponse({ type: LearningStepAdminDto })
  createStep(
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    const payload = parse(CreateLearningStepRequestSchema, readJson(req));
    return this.run(
      req,
      reply,
      {
        method: "POST",
        route: `${BASE}/steps`,
        path: `${BASE}/steps`,
        payload,
        versioned: false,
      },
      (_v, complete) => this.admin.createStep(payload, complete),
    );
  }

  @Patch("steps/:id")
  @HttpCode(200)
  @Authz({ ...WRITE, tests: ["EARS-2", "EARS-28"] })
  @ApiOkResponse({ type: LearningStepAdminDto })
  updateStep(
    @Param("id") id: string,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    requireUuid(id);
    const payload = parse(UpdateLearningStepRequestSchema, readJson(req));
    return this.run(
      req,
      reply,
      {
        method: "PATCH",
        route: `${BASE}/steps/:id`,
        path: `${BASE}/steps/${id}`,
        payload,
        versioned: true,
      },
      (v, complete) =>
        this.admin.updateStep(
          id,
          payload,
          v,
          complete,
          this.cardImageReleased(id, "clear"),
        ),
    );
  }

  @Delete("steps/:id")
  @HttpCode(200)
  @Authz({ ...WRITE, tests: ["EARS-28"] })
  @ApiOkResponse({ type: LearningStepAdminDto })
  removeStep(
    @Param("id") id: string,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    requireUuid(id);
    return this.run(
      req,
      reply,
      {
        method: "DELETE",
        route: `${BASE}/steps/:id`,
        path: `${BASE}/steps/${id}`,
        payload: {},
        versioned: true,
      },
      (v, complete) => this.admin.removeStep(id, v, complete),
    );
  }

  /** EARS-28 — a `video` step's source: the 006 provider abstraction, as a 014 recording. */
  @Put("steps/:id/source")
  @HttpCode(200)
  @Authz({ ...WRITE, tests: ["EARS-4", "EARS-28"] })
  @ApiOkResponse({ type: LearningStepAdminDto })
  setStepSource(
    @Param("id") id: string,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    requireUuid(id);
    const payload = parse(SetLearningStepSourceRequestSchema, readJson(req));
    return this.run(
      req,
      reply,
      {
        method: "PUT",
        route: `${BASE}/steps/:id/source`,
        path: `${BASE}/steps/${id}/source`,
        payload,
        versioned: true,
      },
      (v, complete) => this.admin.setStepSource(id, payload, v, complete),
    );
  }

  /**
   * EARS-35 — an `interactive-series` part's source: the 006 provider
   * abstraction with the part's media length; also on a published lesson.
   */
  @Put("steps/:id/parts/:partId/source")
  @HttpCode(200)
  @Authz({ ...WRITE, tests: ["EARS-35", "EARS-36"] })
  @ApiOkResponse({ type: LearningStepAdminDto })
  setSeriesPartSource(
    @Param("id") id: string,
    @Param("partId") partId: string,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    requireUuid(id);
    requireUuid(partId);
    const payload = parse(
      SetLearningSeriesPartSourceRequestSchema,
      readJson(req),
    );
    return this.run(
      req,
      reply,
      {
        method: "PUT",
        route: `${BASE}/steps/:id/parts/:partId/source`,
        path: `${BASE}/steps/${id}/parts/${partId}/source`,
        payload,
        versioned: true,
      },
      (v, complete) =>
        this.admin.setSeriesPartSource(id, partId, payload, v, complete),
    );
  }

  /**
   * EARS-28 — a `download` step's file through the 012 upload pipeline:
   * multipart, one `file` part; the type's catalog rule bounds its content
   * type and size; stored write-once under a server-generated key; the
   * replaced object is queued for cleanup in the same transaction.
   */
  @Put("steps/:id/media")
  @HttpCode(200)
  @Authz({ ...WRITE, tests: ["EARS-4", "EARS-28"] })
  @ApiOkResponse({ type: LearningStepAdminDto })
  async setStepMedia(
    @Param("id") id: string,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    requireUuid(id);
    const file = await readMediaPart(req);
    const { media } = await adminCommand(() => this.admin.mediaRuleOf(id));
    if (!media.contentTypes.includes(file.contentType)) {
      throw new TaxonomyError(
        "MEDIA_INVALID",
        `this step accepts ${media.contentTypes.join(", ")}`,
      );
    }
    if (file.body.length > media.maxBytes) {
      throw new TaxonomyError(
        "MEDIA_INVALID",
        `the file exceeds the ${media.maxBytes}-byte limit`,
      );
    }
    const sha256 = createHash("sha256").update(file.body).digest("hex");
    return this.run(
      req,
      reply,
      {
        method: "PUT",
        route: `${BASE}/steps/:id/media`,
        path: `${BASE}/steps/${id}/media`,
        payload: { sha256, contentType: file.contentType },
        versioned: true,
      },
      async (v, complete, lease) => {
        const key = await this.upload(lease, file, sha256);
        return this.admin.setStepMedia(
          id,
          {
            ref: key,
            contentType: file.contentType,
            sizeBytes: file.body.length,
          },
          v,
          (tx, objectKey) =>
            this.cleanup
              .enqueue(tx, {
                cleanupKind: "replace",
                entityKind: "learning_step",
                entityId: id,
                slot: "file",
                objectKey,
              })
              .then(() => undefined),
          complete,
        );
      },
    );
  }

  /**
   * EARS-32 — an `image-choice` question's image through the 012 upload
   * pipeline, after the question's save: multipart, one `file` part and an
   * `alt` text part; the format's image rule bounds its content type and size;
   * stored write-once under a server-generated key. `If-Match` carries the
   * test step's version; the answer is the test step. For a question of a
   * lesson's test-out test (EARS-20) both are the lesson's. Required at publish
   * (EARS-4).
   */
  @Put("questions/:id/media")
  @HttpCode(200)
  @Authz({ ...WRITE, tests: ["EARS-4", "EARS-20", "EARS-32"] })
  @ApiExtraModels(LearningStepAdminDto, LearningLessonAdminDto)
  @ApiOkResponse({
    schema: {
      oneOf: [
        { $ref: getSchemaPath(LearningStepAdminDto) },
        { $ref: getSchemaPath(LearningLessonAdminDto) },
      ],
    },
  })
  async setQuestionMedia(
    @Param("id") id: string,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    requireUuid(id);
    const file = await readMediaPart(req);
    const alt = imageAlt(file);
    const { media } = await adminCommand(() =>
      this.admin.questionMediaRuleOf(id),
    );
    if (!media.contentTypes.includes(file.contentType)) {
      throw new TaxonomyError(
        "MEDIA_INVALID",
        `this question accepts ${media.contentTypes.join(", ")}`,
      );
    }
    if (file.body.length > media.maxBytes) {
      throw new TaxonomyError(
        "MEDIA_INVALID",
        `the file exceeds the ${media.maxBytes}-byte limit`,
      );
    }
    const sha256 = createHash("sha256").update(file.body).digest("hex");
    return this.run(
      req,
      reply,
      {
        method: "PUT",
        route: `${BASE}/questions/:id/media`,
        path: `${BASE}/questions/${id}/media`,
        payload: { sha256, contentType: file.contentType, alt },
        versioned: true,
      },
      async (v, complete, lease) => {
        const key = await this.upload(
          lease,
          file,
          sha256,
          "learning/questions",
        );
        return this.admin.setQuestionMedia(
          id,
          { ref: key, alt },
          v,
          (tx, objectKey) =>
            this.cleanup
              .enqueue(tx, {
                cleanupKind: "replace",
                entityKind: "learning_question",
                entityId: id,
                slot: "image",
                objectKey,
              })
              .then(() => undefined),
          complete,
        );
      },
    );
  }

  /**
   * EARS-2 — a microlearning card's optional illustration, uploaded as a
   * question's image: multipart, one `file` part and an `alt` text part;
   * `If-Match` carries the step's version, the answer is the step.
   */
  @Put("steps/:id/cards/:cardId/image")
  @HttpCode(200)
  @Authz({ ...WRITE, tests: ["EARS-2", "EARS-28"] })
  @ApiOkResponse({ type: LearningStepAdminDto })
  async setCardImage(
    @Param("id") id: string,
    @Param("cardId") cardId: string,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    requireUuid(id);
    requireUuid(cardId);
    const { media } = await adminCommand(() =>
      this.admin.cardImageRuleOf(id, cardId),
    );
    const file = await readMediaPart(req);
    const alt = imageAlt(file);
    if (!media.contentTypes.includes(file.contentType))
      throw fileRefused(`this card accepts ${media.contentTypes.join(", ")}`);
    if (file.body.length > media.maxBytes)
      throw fileRefused(`the file exceeds the ${media.maxBytes}-byte limit`);
    const sha256 = createHash("sha256").update(file.body).digest("hex");
    return this.run(
      req,
      reply,
      {
        method: "PUT",
        route: `${BASE}/steps/:id/cards/:cardId/image`,
        path: `${BASE}/steps/${id}/cards/${cardId}/image`,
        payload: { sha256, contentType: file.contentType, alt },
        versioned: true,
      },
      async (v, complete, lease) => {
        const key = await this.upload(lease, file, sha256, "learning/cards");
        return this.admin.setCardImage(
          id,
          cardId,
          { ref: key, alt },
          v,
          this.cardImageReleased(id, "replace"),
          complete,
        );
      },
    );
  }

  /** EARS-2 — takes a card's illustration off. */
  @Delete("steps/:id/cards/:cardId/image")
  @HttpCode(200)
  @Authz({ ...WRITE, tests: ["EARS-2", "EARS-28"] })
  @ApiOkResponse({ type: LearningStepAdminDto })
  removeCardImage(
    @Param("id") id: string,
    @Param("cardId") cardId: string,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    requireUuid(id);
    requireUuid(cardId);
    return this.run(
      req,
      reply,
      {
        method: "DELETE",
        route: `${BASE}/steps/:id/cards/:cardId/image`,
        path: `${BASE}/steps/${id}/cards/${cardId}/image`,
        payload: {},
        versioned: true,
      },
      (v, complete) =>
        this.admin.setCardImage(
          id,
          cardId,
          null,
          v,
          this.cardImageReleased(id, "clear"),
          complete,
        ),
    );
  }

  /** Queues a released card illustration's cleanup inside the step write. */
  private cardImageReleased(
    stepId: string,
    cleanupKind: "replace" | "clear",
  ): LearningMediaReleased {
    return async (tx, objectKey) => {
      await this.cleanup.enqueue(tx, {
        cleanupKind,
        entityKind: "learning_step",
        entityId: stepId,
        slot: "image",
        objectKey,
      });
    };
  }

  private async upload(
    lease: IdempotencyLease,
    file: StepFile,
    sha256: string,
    prefix = "learning/steps",
  ): Promise<string> {
    const key = this.idempotency.objectKeyFor({
      lease,
      prefix,
      canonicalSha256: sha256,
      extension: extensionOf(file),
    });
    // Record the locator BEFORE the PUT: an orphan we know about is reclaimable.
    await this.idempotency.noteUploadLocator(lease, key);
    try {
      await this.storage.put({
        key,
        body: file.body,
        contentType: file.contentType,
        onlyIfAbsent: true,
      });
    } catch (err) {
      if (err instanceof ObjectAlreadyExistsError) return key;
      this.logger.error(
        `object storage refused the step file PUT: ${err instanceof Error ? err.message : String(err)}`,
      );
      throw new TaxonomyError(
        "MEDIA_STORAGE_UNAVAILABLE",
        "the file could not be stored; no step data changed",
      );
    }
    return key;
  }

  // ── Rules and presets (EARS-5, EARS-9, EARS-29, EARS-30, EARS-31) ─────────

  @Get("presets")
  @Authz({ ...RULES_READ, tests: ["EARS-9", "EARS-29"] })
  @ApiOkResponse({ type: LearningPresetListDto })
  async presets(): Promise<unknown> {
    return { data: await adminCommand(() => this.admin.presets()) };
  }

  @Get("presets/:id")
  @Authz({ ...PRESETS, audit: "none", tests: ["EARS-9", "EARS-30"] })
  @ApiOkResponse({ type: LearningPresetDto })
  async preset(
    @Param("id") id: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    requireUuid(id);
    const body = await adminCommand(() => this.admin.preset(id));
    void reply.header("etag", `W/"${body.version}"`);
    return body;
  }

  @Put("presets/:id")
  @HttpCode(200)
  @Authz({
    ...PRESETS,
    revalidate: "live",
    audit: "low-stakes",
    tests: ["EARS-9", "EARS-30"],
  })
  @ApiOkResponse({ type: LearningPresetDto })
  updatePreset(
    @Param("id") id: string,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    requireUuid(id);
    const payload = parse(UpdateLearningPresetRequestSchema, readJson(req));
    return this.run(
      req,
      reply,
      {
        method: "PUT",
        route: `${BASE}/presets/:id`,
        path: `${BASE}/presets/${id}`,
        payload,
        versioned: true,
      },
      (v, complete) => this.admin.updatePreset(id, payload.values, v, complete),
    );
  }

  @Get("rules/:scopeKind/:scopeId")
  @Authz({ ...RULES_READ, tests: ["EARS-5", "EARS-29"] })
  @ApiOkResponse({ type: LearningScopeRulesDto })
  async rules(
    @Param("scopeKind") rawKind: string,
    @Param("scopeId") scopeId: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    const kind = scopeKind(rawKind);
    const body = await adminCommand(() => this.admin.scopeRules(kind, scopeId));
    void reply.header("etag", `W/"${body.layerVersion}"`);
    return body;
  }

  @Put("rules/:scopeKind/:scopeId")
  @HttpCode(200)
  @Authz({ ...RULES_WRITE, tests: ["EARS-5", "EARS-29", "EARS-30", "EARS-31"] })
  @ApiOkResponse({ type: LearningScopeRulesDto })
  async setRules(
    @Param("scopeKind") rawKind: string,
    @Param("scopeId") scopeId: string,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    const kind = scopeKind(rawKind);
    await this.requireRulesAuthority(req, kind, scopeId);
    const payload = parse(SetLearningScopeRulesRequestSchema, readJson(req));
    return this.run(
      req,
      reply,
      {
        method: "PUT",
        route: `${BASE}/rules/:scopeKind/:scopeId`,
        path: `${BASE}/rules/${kind}/${scopeId}`,
        payload,
        versioned: true,
        allowZero: true,
      },
      (v, complete) =>
        this.admin.setScopeValues(kind, scopeId, payload.values, v, complete, {
          earnedProgress: payload.earnedProgress,
          actorSub: actorSub(req),
          authorize: (needed) => assertRulesAuthority(req, needed),
        }),
    );
  }

  /**
   * EARS-31 — the change dialog's count: the doctors whose statuses would change;
   * nothing is written. It is still a POST on the admin tier taking the rules
   * authority, so it revalidates that authority live (#1304) like the write it
   * precedes: a revoked rules editor does not keep reading the impact count.
   */
  @Post("rules/:scopeKind/:scopeId/preview")
  @HttpCode(200)
  @Authz({ ...RULES_READ, revalidate: "live", tests: ["EARS-31"] })
  @ApiOkResponse({ type: LearningRuleChangePreviewDto })
  async previewRules(
    @Param("scopeKind") rawKind: string,
    @Param("scopeId") scopeId: string,
    @Req() req: FastifyRequest,
  ): Promise<unknown> {
    const kind = scopeKind(rawKind);
    await this.requireRulesAuthority(req, kind, scopeId);
    const payload = parse(
      PreviewLearningRuleChangeRequestSchema,
      readJson(req),
    );
    return adminCommand(() =>
      this.admin.previewScopeValues(kind, scopeId, payload.values),
    );
  }

  @Post("rules/:scopeKind/:scopeId/apply-preset")
  @HttpCode(200)
  @Authz({ ...RULES_WRITE, tests: ["EARS-9", "EARS-29", "EARS-30"] })
  @ApiOkResponse({ type: LearningScopeRulesDto })
  async applyPreset(
    @Param("scopeKind") rawKind: string,
    @Param("scopeId") scopeId: string,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    const kind = scopeKind(rawKind);
    if (kind !== "school" && kind !== "course") {
      throw new TaxonomyError(
        "VALIDATION_FAILED",
        "a preset applies to a school or a course",
        [{ path: "scopeKind", message: "school or course" }],
      );
    }
    await this.requireRulesAuthority(req, kind, scopeId);
    const payload = parse(ApplyLearningPresetRequestSchema, readJson(req));
    return this.run(
      req,
      reply,
      {
        method: "POST",
        route: `${BASE}/rules/:scopeKind/:scopeId/apply-preset`,
        path: `${BASE}/rules/${kind}/${scopeId}/apply-preset`,
        payload,
        versioned: true,
        allowZero: true,
      },
      (v, complete) =>
        this.admin.applyPreset(kind, scopeId, payload.presetId, v, complete, {
          earnedProgress: payload.earnedProgress,
          actorSub: actorSub(req),
          authorize: (needed) => assertRulesAuthority(req, needed),
        }),
    );
  }

  /**
   * EARS-30 — a never-published course's scopes take the staff who edit the
   * course (`platform_admin`); a scope a once-published course resolves
   * through (`first_published_at`, kept after an unpublish), and the platform
   * layer, take `learning_rules_editor`. Checked before validation, so a
   * refused caller learns nothing about the values; a save checks it again
   * inside its transaction under the course row lock.
   */
  private async requireRulesAuthority(
    req: FastifyRequest,
    kind: LearningScopeKind,
    scopeId: string,
  ): Promise<void> {
    assertRulesAuthority(
      req,
      await adminCommand(() => this.admin.rulesAuthority(kind, scopeId)),
    );
  }

  // ── The shared command envelope (012) ─────────────────────────────────────

  private async run<T>(
    req: FastifyRequest,
    reply: FastifyReply,
    cmd: Command,
    exec: (
      expectedVersion: number,
      complete: LearningComplete,
      lease: IdempotencyLease,
    ) => Promise<LearningCommandResult<T>>,
  ): Promise<unknown> {
    const key = this.idempotency.requireKey(
      req.headers[IDEMPOTENCY_KEY_HEADER],
    );
    const ifMatch = cmd.versioned
      ? requireVersion(req, cmd.allowZero === true)
      : null;
    const outcome = await this.idempotency.begin({
      key,
      scope: SCOPE,
      actorId: actorSub(req),
      method: cmd.method,
      route: cmd.route,
      fingerprint: this.idempotency.fingerprint({
        method: cmd.method,
        path: cmd.path,
        payload: cmd.payload,
        ...(ifMatch ? { ifMatch: ifMatch.raw } : {}),
      }),
    });
    if (replayed(outcome, reply)) return outcome.replay.body;
    const lease = outcome.lease;
    const complete: LearningComplete = (tx, r) =>
      this.idempotency.complete(tx, lease, {
        status: r.status,
        body: r.body,
        etag: r.etag,
        location: r.location ?? null,
      });
    const result = await adminCommand(
      () => exec(ifMatch?.version ?? 0, complete, lease),
      lease,
    );
    void reply.status(result.status);
    void reply.header("etag", result.etag);
    if (result.location) void reply.header("location", result.location);
    return result.body;
  }
}

/** EARS-30, EARS-31 — who saves a rule change, by what authority and with which choice. */
const ruleChangeOf = (
  req: FastifyRequest,
  earnedProgress: LearningEarnedProgress,
) => ({
  earnedProgress,
  actorSub: actorSub(req),
  authorize: (needed: LearningRulesAuthority) =>
    assertRulesAuthority(req, needed),
});

function assertRulesAuthority(
  req: FastifyRequest,
  needed: LearningRulesAuthority,
): void {
  const roles = principalRoles(req);
  if (needed === "rules-editor" && !roles.includes("learning_rules_editor"))
    throw new AdminAuthorityException("LEARNING_RULES_EDITOR_REQUIRED");
  if (needed === "course-editor" && !roles.includes("platform_admin"))
    throw new AdminAuthorityException("PLATFORM_ADMIN_REQUIRED");
}

interface StepFile {
  filename: string;
  contentType: string;
  body: Buffer;
  /** The text parts beside the file (the question image's `alt`). */
  fields: Record<string, string>;
}

/** A refused file: the 012 media problem with the file named as its field. */
function fileRefused(message: string): TaxonomyError {
  return new TaxonomyError("MEDIA_INVALID", message, [
    { path: LEARNING_STEP_MEDIA_PART, message },
  ]);
}

/** The alt text beside an uploaded image. */
function imageAlt(file: StepFile): string {
  const alt = LearningQuestionImageAltSchema.safeParse(file.fields["alt"]);
  if (!alt.success)
    throw new TaxonomyError("VALIDATION_FAILED", "the request is refused", [
      { path: "alt", message: "the image's alt text is 1…500 characters" },
    ]);
  return alt.data;
}

/**
 * A file over the shared multipart cap is cut there and refused below as a
 * field error; the plugin's own error would answer 500.
 */
const CUT_AT_CAP: FastifyMultipartBaseOptions = { throwFileSizeLimit: false };

/** Exactly one `file` part; every part is drained even when refused. */
async function readMediaPart(req: FastifyRequest): Promise<StepFile> {
  const isMultipart =
    typeof req.isMultipart === "function" && req.isMultipart();
  if (!isMultipart) {
    throw new TaxonomyError(
      "UNSUPPORTED_MEDIA_TYPE",
      `use multipart/form-data with one "${LEARNING_STEP_MEDIA_PART}" part`,
    );
  }
  let file: Omit<StepFile, "fields"> | undefined;
  let conflict: string | undefined;
  let oversize = false;
  const fields: Record<string, string> = {};
  for await (const part of req.parts(CUT_AT_CAP)) {
    if (part.type !== "file") {
      if (typeof part.value === "string") fields[part.fieldname] = part.value;
      continue;
    }
    const body = await part.toBuffer();
    if (part.fieldname !== LEARNING_STEP_MEDIA_PART) {
      conflict ??= `unexpected file part "${part.fieldname}"; a step accepts only "${LEARNING_STEP_MEDIA_PART}"`;
      continue;
    }
    if (file) {
      conflict ??= "more than one file part";
      continue;
    }
    file = { filename: part.filename, contentType: part.mimetype, body };
    oversize = part.file.truncated;
  }
  if (conflict) throw new TaxonomyError("MEDIA_INPUT_CONFLICT", conflict);
  if (oversize) throw fileRefused("the file exceeds the upload size limit");
  if (!file) {
    throw new TaxonomyError(
      "UNSUPPORTED_MEDIA_TYPE",
      `the request carries no "${LEARNING_STEP_MEDIA_PART}" part`,
    );
  }
  return { ...file, fields };
}

const EXTENSIONS: Record<string, string> = {
  "application/pdf": "pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
    "docx",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation":
    "pptx",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
};

function extensionOf(file: StepFile): string {
  return EXTENSIONS[file.contentType] ?? "bin";
}

function parse<S extends z.ZodType>(schema: S, raw: unknown): z.infer<S> {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new TaxonomyError(
      "VALIDATION_FAILED",
      "the request is refused",
      parsed.error.issues.map((i) => ({
        path: i.path.join("."),
        message: i.message,
      })),
    );
  }
  return parsed.data;
}

function scopeKind(raw: string): LearningScopeKind {
  const parsed = LearningScopeKindSchema.safeParse(raw);
  if (!parsed.success) throw new TaxonomyError("RESOURCE_NOT_FOUND");
  return parsed.data;
}

function requireUuid(id: string): void {
  if (!CANONICAL_UUID_REGEX.test(id)) {
    throw new TaxonomyError("RESOURCE_NOT_FOUND");
  }
}

function requireVersion(
  req: FastifyRequest,
  allowZero: boolean,
): { raw: string; version: number } {
  const raw = req.headers[IF_MATCH_HEADER] as string | undefined;
  if (!raw || raw.trim().length === 0) {
    throw new TaxonomyError(
      "PRECONDITION_REQUIRED",
      "a change must carry the If-Match of the version it was read at",
    );
  }
  // A rules layer with no row yet reads as version 0.
  if (allowZero && /^(?:W\/)?"?0"?$/.test(raw.trim()))
    return { raw, version: 0 };
  const version = parseIfMatchVersion(raw);
  if (version === null) {
    throw new TaxonomyError(
      "PRECONDITION_FAILED",
      "the If-Match validator is not one this API issued",
    );
  }
  return { raw, version };
}

function readJson(req: FastifyRequest): unknown {
  const contentType = String(req.headers["content-type"] ?? "");
  if (contentType && !contentType.includes("application/json")) {
    throw new TaxonomyError("UNSUPPORTED_MEDIA_TYPE", "use application/json");
  }
  return req.body;
}

function replayed(
  outcome: IdempotencyOutcome,
  reply: FastifyReply,
): outcome is Extract<IdempotencyOutcome, { kind: "replay" }> {
  if (outcome.kind !== "replay") return false;
  void reply.status(outcome.replay.status);
  if (outcome.replay.etag) void reply.header("etag", outcome.replay.etag);
  if (outcome.replay.location) {
    void reply.header("location", outcome.replay.location);
  }
  return true;
}

function actorSub(req: FastifyRequest): string | null {
  return (req as { user?: { sub?: string } }).user?.sub ?? null;
}

/** The admin session principal's project roles (the guard admitted it). */
function principalRoles(req: FastifyRequest): readonly string[] {
  return (req as { user?: { roles?: string[] } }).user?.roles ?? [];
}
