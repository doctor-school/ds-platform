"use client";

import type { LearningAdminTransport } from "@ds/learning/admin";
import type {
  ExpertAdminDetail,
  ExpertAdminList,
  LearningCourseAdmin,
  LearningCourseComposition,
  LearningCourseList,
  LearningFeedbackList,
  LearningLessonAdmin,
  LearningLessonEventMark,
  LearningMentoringRequestList,
  LearningModuleAdmin,
  LearningPreset,
  LearningPresetList,
  LearningReviewAdmin,
  LearningReviewList,
  LearningRuleChangePreview,
  LearningSchoolAdmin,
  LearningSchoolAdminDetail,
  LearningScopeRules,
  LearningStepAdmin,
  LearningVideoUpload,
  StartLearningVideoUploadResponse,
} from "@ds/schemas";
import {
  dataProvider,
  expertsUrl,
  learningUrl,
  putLearningImage,
  putLearningStepMedia,
} from "@/providers/data-provider";

/**
 * 024 (#4011) — the admin host's implementation of the `@ds/learning/admin`
 * port over this app's one BFF transport: every command rides
 * `dataProvider.custom` (CSRF double-submit, a fresh `Idempotency-Key` per call,
 * `If-Match` from the `version` the screen passes), the step file rides the
 * multipart helper next to it, and a refusal is the provider's 012 problem
 * body, which the package's screens read.
 */

type Method = "get" | "post" | "put" | "patch" | "delete";

async function call<T>(
  url: string,
  method: Method,
  payload?: unknown,
  version?: number,
): Promise<T> {
  const { data } = await dataProvider.custom!({
    url,
    method,
    ...(payload === undefined ? {} : { payload: payload as object }),
    ...(version === undefined ? {} : { meta: { version } }),
  });
  return data as T;
}

/** The course list of the learning section (`GET …/courses`). */
export async function listLearningCourses() {
  return (await call<LearningCourseList>(learningUrl.courses(), "get")).data;
}

/** 023 EARS-26 — a new (draft) school through the 024 admin create. */
export function createLearningSchool(body: {
  directionId: string;
  leadExpertId: string;
  projectId: string;
  title: string;
  slug: string;
}) {
  return call<LearningSchoolAdmin>(learningUrl.schools(), "post", body);
}

export const learningAdminTransport: LearningAdminTransport = {
  // 023 EARS-26, EARS-27 (#4018)
  school: (id) => call<LearningSchoolAdminDetail>(learningUrl.school(id), "get"),
  schoolCourses: async (id) =>
    (await call<LearningCourseList>(learningUrl.schoolCourses(id), "get")).data,
  updateSchool: (id, body, version) =>
    call<LearningSchoolAdmin>(learningUrl.school(id), "patch", body, version),
  publishSchool: (id, version) =>
    call<LearningSchoolAdmin>(
      learningUrl.schoolState(id, "publish"),
      "post",
      undefined,
      version,
    ),
  unpublishSchool: (id, version) =>
    call<LearningSchoolAdmin>(
      learningUrl.schoolState(id, "unpublish"),
      "post",
      undefined,
      version,
    ),
  reorderCourses: (id, courseIds, version) =>
    call<LearningSchoolAdmin>(
      learningUrl.courseOrder(id),
      "put",
      { courseIds },
      version,
    ),
  createCourse: (body) =>
    call<LearningCourseAdmin>(learningUrl.courses(), "post", body),
  updateCourse: (id, body, version) =>
    call<LearningCourseAdmin>(learningUrl.course(id), "patch", body, version),
  publishCourse: (id, version) =>
    call<LearningCourseAdmin>(
      learningUrl.courseState(id, "publish"),
      "post",
      undefined,
      version,
    ),
  unpublishCourse: (id, version) =>
    call<LearningCourseAdmin>(
      learningUrl.courseState(id, "unpublish"),
      "post",
      undefined,
      version,
    ),
  reorderModules: (id, moduleIds, version) =>
    call<LearningCourseAdmin>(
      learningUrl.moduleOrder(id),
      "put",
      { moduleIds },
      version,
    ),
  updateModule: (id, body, version) =>
    call<LearningModuleAdmin>(learningUrl.module(id), "patch", body, version),
  // 023 EARS-16, EARS-26 (#4022)
  mentoringRequests: (id, page) =>
    call<LearningMentoringRequestList>(
      learningUrl.mentoringRequests(id, page),
      "get",
    ),
  // 023 EARS-19 (#4021)
  reviews: (state, page) =>
    call<LearningReviewList>(learningUrl.reviews(state, page), "get"),
  publishReview: (id, version) =>
    call<LearningReviewAdmin>(
      learningUrl.reviewDecision(id, "publish"),
      "post",
      undefined,
      version,
    ),
  rejectReview: (id, version) =>
    call<LearningReviewAdmin>(
      learningUrl.reviewDecision(id, "reject"),
      "post",
      undefined,
      version,
    ),
  // 024
  course: (id) => call<LearningCourseComposition>(learningUrl.course(id), "get"),
  createModule: (body) =>
    call<LearningModuleAdmin>(learningUrl.modules(), "post", body),
  createLesson: (body) =>
    call<LearningLessonAdmin>(learningUrl.lessons(), "post", body),
  lesson: (id) => call<LearningLessonAdmin>(learningUrl.lesson(id), "get"),
  lessonFeedback: (id, page) =>
    call<LearningFeedbackList>(learningUrl.lessonFeedback(id, page), "get"),
  publishLesson: (id, version) =>
    call<LearningLessonAdmin>(
      learningUrl.lessonState(id, "publish"),
      "post",
      undefined,
      version,
    ),
  unpublishLesson: (id, version) =>
    call<LearningLessonAdmin>(
      learningUrl.lessonState(id, "unpublish"),
      "post",
      undefined,
      version,
    ),
  reorderSteps: (lessonId, stepIds, version) =>
    call<LearningLessonAdmin>(
      learningUrl.stepOrder(lessonId),
      "put",
      { stepIds },
      version,
    ),
  setTestOut: (lessonId, body, version) =>
    call<LearningLessonAdmin>(learningUrl.testOut(lessonId), "put", body, version),
  removeTestOut: (lessonId, version) =>
    call<LearningLessonAdmin>(
      learningUrl.testOut(lessonId),
      "delete",
      undefined,
      version,
    ),
  addLessonEvent: (lessonId, body, version) =>
    call<LearningLessonAdmin>(
      learningUrl.lessonEvents(lessonId),
      "post",
      body,
      version,
    ),
  reorderLessonEvents: (lessonId, lessonEventIds, version) =>
    call<LearningLessonAdmin>(
      learningUrl.lessonEventOrder(lessonId),
      "put",
      { lessonEventIds },
      version,
    ),
  setLessonEvent: (id, body, version) =>
    call<LearningLessonAdmin>(learningUrl.lessonEvent(id), "patch", body, version),
  previewLessonEvent: (lessonId, body) =>
    call<LearningRuleChangePreview>(learningUrl.lessonEventsPreview(lessonId), "post", body),
  markLessonEvent: (id, email) =>
    call<LearningLessonEventMark>(learningUrl.lessonEventMarks(id), "post", { email }),
  removeLessonEvent: (id, earnedProgress, version) =>
    call<LearningLessonAdmin>(
      learningUrl.lessonEventRemoval(id, earnedProgress),
      "delete",
      undefined,
      version,
    ),
  createStep: (body) => call<LearningStepAdmin>(learningUrl.steps(), "post", body),
  setStepSource: (id, body, version) =>
    call<LearningStepAdmin>(learningUrl.stepSource(id), "put", body, version),
  setSeriesPartSource: (id, partId, body, version) =>
    call<LearningStepAdmin>(
      learningUrl.seriesPartSource(id, partId),
      "put",
      body,
      version,
    ),
  // 024 EARS-45 / EARS-46 — the master upload (201) and its handoff (202).
  startVideoUpload: (stepId, body) =>
    call<StartLearningVideoUploadResponse>(learningUrl.videoUploads(stepId), "post", body),
  completeVideoUpload: (uploadId, body) =>
    call<LearningVideoUpload>(learningUrl.videoUpload(uploadId, "complete"), "post", body),
  resendVideoUpload: (uploadId) =>
    call<LearningVideoUpload>(learningUrl.videoUpload(uploadId, "resend"), "post", {}),
  // 024 EARS-42 — the 012 registry: the step stores the id, the editor shows the record.
  experts: async (q) =>
    (await call<ExpertAdminList>(expertsUrl.published(q), "get")).data.map(
      ({ id, name }) => ({ id, name }),
    ),
  expert: async (id) => {
    const e = await call<ExpertAdminDetail>(expertsUrl.one(id), "get");
    return { id: e.id, name: e.name, photoUrl: e.photoUrl, initials: e.initials };
  },
  setStepMedia: (id, file, version) =>
    putLearningStepMedia<LearningStepAdmin>(id, file, version),
  setCardImage: (id, cardId, file, alt, version) =>
    putLearningImage<LearningStepAdmin>(
      learningUrl.cardImage(id, cardId),
      file,
      alt,
      version,
    ),
  removeCardImage: (id, cardId, version) =>
    call<LearningStepAdmin>(
      learningUrl.cardImage(id, cardId),
      "delete",
      undefined,
      version,
    ),
  updateStep: (id, body, version) =>
    call<LearningStepAdmin>(learningUrl.step(id), "patch", body, version),
  setQuestionMedia: (id, file, alt, version) =>
    putLearningImage<LearningStepAdmin | LearningLessonAdmin>(
      learningUrl.questionMedia(id),
      file,
      alt,
      version,
    ),
  removeStep: (id, version) =>
    call<LearningStepAdmin>(learningUrl.step(id), "delete", undefined, version),
  presets: async () =>
    (await call<LearningPresetList>(learningUrl.presets(), "get")).data,
  rules: (kind, id) =>
    call<LearningScopeRules>(learningUrl.rules(kind, id), "get"),
  applyPreset: (kind, id, presetId, layerVersion, earnedProgress) =>
    call<LearningScopeRules>(
      learningUrl.applyPreset(kind, id),
      "post",
      earnedProgress ? { presetId, earnedProgress } : { presetId },
      layerVersion,
    ),
  setRules: (kind, id, body, layerVersion) =>
    call<LearningScopeRules>(learningUrl.rules(kind, id), "put", body, layerVersion),
  previewRules: (kind, id, values) =>
    call<LearningRuleChangePreview>(learningUrl.rulesPreview(kind, id), "post", {
      values,
    }),
  updatePreset: (id, values, version) =>
    call<LearningPreset>(learningUrl.preset(id), "put", { values }, version),
};
