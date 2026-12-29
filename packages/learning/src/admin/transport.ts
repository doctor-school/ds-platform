import type {
  AddLearningLessonEventRequest,
  LearningLessonEventMark,
  PreviewLearningLessonEventRequest,
  SetLearningLessonEventRequest,
  CreateLearningCourseRequest,
  CreateLearningLessonRequest,
  CreateLearningModuleRequest,
  CreateLearningStepRequest,
  LearningCourseAdmin,
  LearningCourseComposition,
  LearningFeedbackList,
  LearningLessonAdmin,
  LearningMentoringRequestList,
  LearningModuleAdmin,
  LearningEarnedProgress,
  LearningPreset,
  LearningReviewAdmin,
  LearningReviewList,
  LearningReviewState,
  LearningRuleChangePreview,
  LearningSchoolAdmin,
  LearningSchoolAdminDetail,
  LearningScopeKind,
  LearningScopeRules,
  LearningStepAdmin,
  LearningTestOutInput,
  LearningSettingValues,
  SetLearningScopeRulesRequest,
  SetLearningSeriesPartSourceRequest,
  SetLearningStepSourceRequest,
  UpdateLearningCourseRequest,
  UpdateLearningModuleRequest,
  UpdateLearningSchoolRequest,
  UpdateLearningStepRequest,
  CompleteLearningVideoUploadRequest,
  LearningVideoUpload,
  StartLearningVideoUploadRequest,
  StartLearningVideoUploadResponse,
} from "@ds/schemas";

// 024 design §1 `./admin` — the port the staff screens call. The admin host
// implements it over its own BFF transport (CSRF double-submit, a fresh
// `Idempotency-Key` per write, `If-Match` from the `version` passed here), so
// the package never owns an admin session and the screens stay testable with a
// fake. Every write after a create names the version the screen rendered from.

export interface LearningAdminTransport {
  // ── 023 EARS-26, EARS-27 — the school and course structure editor ────────
  /** `GET /v1/admin/learning/schools/{id}` — the school with its interest count. */
  school(schoolId: string): Promise<LearningSchoolAdminDetail>;
  /** `GET /v1/admin/learning/courses?schoolId=` — the school's courses in school order. */
  schoolCourses(schoolId: string): Promise<LearningCourseAdmin[]>;
  updateSchool(
    schoolId: string,
    body: UpdateLearningSchoolRequest,
    version: number,
  ): Promise<LearningSchoolAdmin>;
  publishSchool(
    schoolId: string,
    version: number,
  ): Promise<LearningSchoolAdmin>;
  unpublishSchool(
    schoolId: string,
    version: number,
  ): Promise<LearningSchoolAdmin>;
  /** `PUT …/schools/{id}/course-order` — under the school's version. */
  reorderCourses(
    schoolId: string,
    courseIds: string[],
    version: number,
  ): Promise<LearningSchoolAdmin>;
  /** A new course, placed last in its school; the server defaults its other EARS-1 data. */
  createCourse(
    body: Pick<
      CreateLearningCourseRequest,
      "schoolId" | "projectId" | "slug" | "title"
    >,
  ): Promise<LearningCourseAdmin>;
  updateCourse(
    courseId: string,
    body: UpdateLearningCourseRequest,
    version: number,
  ): Promise<LearningCourseAdmin>;
  publishCourse(
    courseId: string,
    version: number,
  ): Promise<LearningCourseAdmin>;
  unpublishCourse(
    courseId: string,
    version: number,
  ): Promise<LearningCourseAdmin>;
  /** `PUT …/courses/{id}/module-order` — under the course's version. */
  reorderModules(
    courseId: string,
    moduleIds: string[],
    version: number,
  ): Promise<LearningCourseAdmin>;
  updateModule(
    moduleId: string,
    body: UpdateLearningModuleRequest,
    version: number,
  ): Promise<LearningModuleAdmin>;
  /** 023 EARS-16, EARS-26 — `GET …/schools/{id}/mentoring-requests`: one page, newest first. */
  mentoringRequests(
    schoolId: string,
    page: number,
  ): Promise<LearningMentoringRequestList>;
  /** 023 EARS-19 — `GET …/reviews`: one page of the reviews in a state, without the doctors. */
  reviews(state: LearningReviewState, page: number): Promise<LearningReviewList>;
  /** 023 EARS-19 — `POST …/reviews/{id}/publish` · `…/reject` (of a published one too), under the review's version. */
  publishReview(reviewId: string, version: number): Promise<LearningReviewAdmin>;
  rejectReview(reviewId: string, version: number): Promise<LearningReviewAdmin>;
  // ── 024 ──────────────────────────────────────────────────────────────────
  /** `GET /v1/admin/learning/courses/{id}` — modules → lessons (no steps). */
  course(courseId: string): Promise<LearningCourseComposition>;
  createModule(body: CreateLearningModuleRequest): Promise<LearningModuleAdmin>;
  createLesson(body: CreateLearningLessonRequest): Promise<LearningLessonAdmin>;
  lesson(lessonId: string): Promise<LearningLessonAdmin>;
  /** EARS-28 — `GET …/lessons/{id}/feedback`: one page, newest first, without the doctors. */
  lessonFeedback(lessonId: string, page: number): Promise<LearningFeedbackList>;
  publishLesson(
    lessonId: string,
    version: number,
  ): Promise<LearningLessonAdmin>;
  unpublishLesson(
    lessonId: string,
    version: number,
  ): Promise<LearningLessonAdmin>;
  reorderSteps(
    lessonId: string,
    stepIds: string[],
    version: number,
  ): Promise<LearningLessonAdmin>;
  /** EARS-20 — `PUT …/lessons/{id}/test-out`: the test-out test as a whole. */
  setTestOut(
    lessonId: string,
    body: LearningTestOutInput,
    version: number,
  ): Promise<LearningLessonAdmin>;
  /** EARS-20 — `DELETE …/lessons/{id}/test-out`. */
  removeTestOut(
    lessonId: string,
    version: number,
  ): Promise<LearningLessonAdmin>;
  /** EARS-61, EARS-65 — `POST …/lessons/{id}/events`: an existing event, placed last. */
  addLessonEvent(
    lessonId: string,
    body: AddLearningLessonEventRequest,
    version: number,
  ): Promise<LearningLessonAdmin>;
  /** EARS-61 — `PUT …/lessons/{id}/event-order`, by the relations' ids. */
  reorderLessonEvents(
    lessonId: string,
    lessonEventIds: string[],
    version: number,
  ): Promise<LearningLessonAdmin>;
  /** EARS-65 — `PATCH …/lesson-events/{id}`: optional, required or a substitute. */
  setLessonEvent(
    lessonEventId: string,
    body: SetLearningLessonEventRequest,
    version: number,
  ): Promise<LearningLessonAdmin>;
  /** EARS-61 — `DELETE …/lesson-events/{id}`, under the lesson's version. */
  removeLessonEvent(
    lessonEventId: string,
    earnedProgress: LearningEarnedProgress,
    version: number,
  ): Promise<LearningLessonAdmin>;
  /** EARS-65 — `POST …/lessons/{id}/events/preview`: the change dialog's count; writes nothing. */
  previewLessonEvent(
    lessonId: string,
    body: PreviewLearningLessonEventRequest,
  ): Promise<LearningRuleChangePreview>;
  /** EARS-65 — `POST …/lesson-events/{id}/marks`: one doctor, by the account's exact email. */
  markLessonEvent(
    lessonEventId: string,
    email: string,
  ): Promise<LearningLessonEventMark>;
  createStep(body: CreateLearningStepRequest): Promise<LearningStepAdmin>;
  setStepSource(
    stepId: string,
    body: SetLearningStepSourceRequest,
    version: number,
  ): Promise<LearningStepAdmin>;
  /** `PUT …/steps/{id}/media` — multipart, one `file` part. */
  setStepMedia(
    stepId: string,
    file: File,
    version: number,
  ): Promise<LearningStepAdmin>;
  /** `PUT …/steps/{id}/cards/{cardId}/image` — a card's illustration and its alt text (EARS-2). */
  setCardImage(
    stepId: string,
    cardId: string,
    file: File,
    alt: string,
    version: number,
  ): Promise<LearningStepAdmin>;
  /** `DELETE …/steps/{id}/cards/{cardId}/image`. */
  removeCardImage(
    stepId: string,
    cardId: string,
    version: number,
  ): Promise<LearningStepAdmin>;
  /** `PATCH …/steps/{id}` — a step's title, duration or payload (a test's questions). */
  updateStep(
    stepId: string,
    body: UpdateLearningStepRequest,
    version: number,
  ): Promise<LearningStepAdmin>;
  /**
   * `PUT …/questions/{id}/media` — an image-choice question's image: multipart,
   * a `file` and an `alt` part, under the version of what holds the test and
   * answered by it: the test step, or the lesson of a test-out test (EARS-20, EARS-32).
   */
  setQuestionMedia(
    questionId: string,
    file: File,
    alt: string,
    version: number,
  ): Promise<LearningStepAdmin | LearningLessonAdmin>;
  /**
   * `PUT …/steps/{id}/parts/{partId}/source` — an `interactive-series` part's
   * 006 source and media length, under the step's version (EARS-35).
   */
  setSeriesPartSource(
    stepId: string,
    partId: string,
    body: SetLearningSeriesPartSourceRequest,
    version: number,
  ): Promise<LearningStepAdmin>;
  // ── 024 EARS-45, EARS-46 — the lesson video upload (design §10.2) ─────────
  /** `POST …/steps/{id}/video-uploads` (201) — the master record and its presigned part URLs. */
  startVideoUpload(
    stepId: string,
    body: StartLearningVideoUploadRequest,
  ): Promise<StartLearningVideoUploadResponse>;
  /** `POST …/video-uploads/{id}/complete` (202) — the parts' ETags; the handoff starts. */
  completeVideoUpload(
    uploadId: string,
    body: CompleteLearningVideoUploadRequest,
  ): Promise<LearningVideoUpload>;
  /** `POST …/video-uploads/{id}/resend` (202) — «Отправить заново» from `error`. */
  resendVideoUpload(uploadId: string): Promise<LearningVideoUpload>;
  /** EARS-42 — the 012 registry search (`GET /v1/admin/experts?q=`): published experts. */
  experts(query: string): Promise<LearningExpertChoice[]>;
  /** EARS-42 — one 012 registry record (`GET /v1/admin/experts/{id}`): its name and photo. */
  expert(expertId: string): Promise<LearningExpertCard>;
  removeStep(stepId: string, version: number): Promise<LearningStepAdmin>;
  presets(): Promise<LearningPreset[]>;
  rules(
    scopeKind: LearningScopeKind,
    scopeId: string,
  ): Promise<LearningScopeRules>;
  applyPreset(
    scopeKind: "school" | "course",
    scopeId: string,
    presetId: string,
    layerVersion: number,
    /** EARS-31 — on a once-published course; the server defaults to «keep». */
    earnedProgress?: LearningEarnedProgress,
  ): Promise<LearningScopeRules>;
  /**
   * `PUT …/rules/{scopeKind}/{scopeId}` — the scope's own values (EARS-29);
   * `earnedProgress` on a once-published course (EARS-31). `layerVersion` 0 =
   * no row yet.
   */
  setRules(
    scopeKind: LearningScopeKind,
    scopeId: string,
    body: SetLearningScopeRulesRequest,
    layerVersion: number,
  ): Promise<LearningScopeRules>;
  /** `POST …/rules/{scopeKind}/{scopeId}/preview` — the impact count; writes nothing (EARS-31). */
  previewRules(
    scopeKind: LearningScopeKind,
    scopeId: string,
    values: LearningSettingValues,
  ): Promise<LearningRuleChangePreview>;
  /** `PUT …/presets/{id}` — a preset's contents (EARS-29, `learning_rules_editor`). */
  updatePreset(
    presetId: string,
    values: LearningSettingValues,
    version: number,
  ): Promise<LearningPreset>;
}

/** EARS-42 — an expert the series option picker offers. */
export interface LearningExpertChoice {
  id: string;
  /** Null only on an editorially removed record. */
  name: string | null;
}

/** EARS-42 — the picked expert as the registry holds it: the step stores only the id. */
export interface LearningExpertCard extends LearningExpertChoice {
  /** The registry photo's signed URL; null = no photo (publish needs one, EARS-36). */
  photoUrl: string | null;
  initials: string;
}

/** The 012 problem body the host transport throws (its `TaxonomyHttpError`). */
export interface LearningAdminRefusal {
  statusCode?: number;
  errorCode?: string;
  message?: string;
  fieldErrors?: { path: string; message: string }[];
}

export function asRefusal(error: unknown): LearningAdminRefusal {
  return typeof error === "object" && error !== null
    ? (error as LearningAdminRefusal)
    : {};
}
