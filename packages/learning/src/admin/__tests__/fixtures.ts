import { vi } from "vitest";
import type {
  LearningCourseAdmin,
  LearningCourseComposition,
  LearningSchoolAdminDetail,
  LearningFeedbackAdmin,
  LearningFeedbackList,
  LearningLessonAdmin,
  LearningPreset,
  LearningScopeRules,
  LearningStepAdmin,
  LearningVideoUpload,
} from "@ds/schemas";

import type { LearningAdminTransport } from "../transport";

// Fixtures of the `./admin` component tests (024 EARS-28, EARS-29): admin read
// models shaped by `@ds/schemas` and a transport whose every method is a spy.

export const AID = {
  course: "10000000-0000-4000-8000-000000000001",
  project: "10000000-0000-4000-8000-000000000002",
  school: "10000000-0000-4000-8000-000000000003",
  module: "10000000-0000-4000-8000-000000000004",
  lesson: "10000000-0000-4000-8000-000000000005",
  lesson2: "10000000-0000-4000-8000-000000000006",
  s1: "20000000-0000-4000-8000-000000000001",
  s2: "20000000-0000-4000-8000-000000000002",
  s3: "20000000-0000-4000-8000-000000000003",
  s4: "20000000-0000-4000-8000-000000000004",
  path: "30000000-0000-4000-8000-000000000001",
  open: "30000000-0000-4000-8000-000000000002",
  q1: "40000000-0000-4000-8000-000000000001",
  o1: "40000000-0000-4000-8000-000000000002",
  o2: "40000000-0000-4000-8000-000000000003",
  q2: "40000000-0000-4000-8000-000000000004",
  q3: "40000000-0000-4000-8000-000000000005",
  o3: "40000000-0000-4000-8000-000000000006",
  course2: "10000000-0000-4000-8000-000000000007",
  module2: "10000000-0000-4000-8000-000000000008",
  direction: "10000000-0000-4000-8000-000000000009",
  expert: "10000000-0000-4000-8000-00000000000a",
  upload: "50000000-0000-4000-8000-000000000001",
} as const;

/** 023 EARS-26 — the school the editor opens. */
export function school(
  over: Partial<LearningSchoolAdminDetail> = {},
): LearningSchoolAdminDetail {
  return {
    id: AID.school,
    directionId: AID.direction,
    leadExpertId: AID.expert,
    projectId: AID.project,
    slug: "cardio",
    title: "Школа кардиологии",
    state: "draft",
    description: "Сердце и сосуды",
    facts: [{ label: "Формат", text: "Видео и тесты" }],
    soonNote: null,
    communityUrl: null,
    mentoringOffer: null,
    internshipOffer: null,
    version: 4,
    activeInterestCount: 7,
    ...over,
  };
}

/** A course row of the school list (no modules). */
export function courseRow(
  over: Partial<LearningCourseAdmin> = {},
): LearningCourseAdmin {
  const { modules: _m, ...row } = course();
  return { ...row, ...over };
}

export function step(over: Partial<LearningStepAdmin> = {}): LearningStepAdmin {
  return {
    id: AID.s1,
    lessonId: AID.lesson,
    position: 1,
    type: "video",
    title: "Разбор ЭКГ",
    durationMin: 12,
    payload: { durationSec: 600 },
    questions: null,
    media: null,
    source: null,
    partnerOrganisationId: null,
    playedPartIds: null,
    videoUpload: null,
    partVideoUploads: null,
    version: 1,
    ...over,
  };
}

export const videoStep = (over: Partial<LearningStepAdmin> = {}) => step(over);
export const downloadStep = (over: Partial<LearningStepAdmin> = {}) =>
  step({
    id: AID.s2,
    position: 2,
    type: "download",
    title: "Памятка",
    durationMin: 3,
    payload: { fileName: "pamyatka.pdf" },
    ...over,
  });
export const testStep = (over: Partial<LearningStepAdmin> = {}) =>
  step({
    id: AID.s3,
    position: 3,
    type: "test",
    title: "Итоговый тест",
    durationMin: 5,
    payload: { kind: "exit" },
    questions: [
      {
        id: AID.q1,
        text: "Нормальный интервал PQ?",
        format: "choice",
        context: null,
        correctiveText: null,
        correctiveStepId: null,
        options: [
          { id: AID.o1, text: "120–200 мс", correct: true },
          { id: AID.o2, text: "300 мс", correct: false },
        ],
      },
    ],
    ...over,
  });

/** EARS-28 — the course's live steps a question may name as its corrective step. */
export const COURSE_STEPS: LearningLessonAdmin["courseSteps"] = [
  { id: AID.s1, moduleTitle: "Ритм", lessonTitle: "Основы ЭКГ", type: "video", title: "Разбор ЭКГ" },
  { id: AID.s2, moduleTitle: "Ритм", lessonTitle: "Основы ЭКГ", type: "download", title: "Памятка" },
  { id: AID.s3, moduleTitle: "Ритм", lessonTitle: "Основы ЭКГ", type: "test", title: "Итоговый тест" },
  { id: AID.s4, moduleTitle: "Ритм", lessonTitle: "Блокады", type: "video", title: "Блокады ножек" },
];

export function lesson(
  over: Partial<LearningLessonAdmin> = {},
): LearningLessonAdmin {
  const steps = over.steps ?? [videoStep(), downloadStep()];
  return {
    id: AID.lesson,
    moduleId: AID.module,
    projectId: AID.project,
    requirementsAuthority: "course-editor",
    requirementsInForce: true,
    position: 1,
    title: "Основы ЭКГ",
    description: "Что видно на плёнке",
    teaser: "Начните с ритма",
    state: "draft",
    durationMin: steps.reduce((sum, s) => sum + s.durationMin, 0),
    steps,
    testOut: null,
    courseSteps: COURSE_STEPS,
    events: [],
    version: 4,
    ...over,
  };
}

export function course(
  over: Partial<LearningCourseComposition> = {},
): LearningCourseComposition {
  const { steps: _steps, testOut: _testOut, courseSteps: _courseSteps, events: _events, ...l1 } = lesson();
  return {
    id: AID.course,
    schoolId: AID.school,
    projectId: AID.project,
    slug: "ekg",
    title: "ЭКГ с нуля",
    state: "draft",
    description: "",
    academicHours: 0,
    documentKind: "certificate",
    documentPrerequisites: "",
    partnerOrganisationId: null,
    position: 1,
    version: 2,
    modules: [
      {
        id: AID.module,
        courseId: AID.course,
        position: 1,
        title: "Ритм",
        clubEventId: null,
        clubEvent: null,
        version: 1,
        lessons: [l1],
      },
    ],
    ...over,
  };
}

export const PRESETS: LearningPreset[] = [
  {
    id: AID.path,
    name: "Путь (Duolingo)",
    values: {
      order: "strict",
      unlock: { kind: "after-previous" },
      "test.exitRequired": true,
    },
    version: 1,
  },
  {
    id: AID.open,
    name: "Открытый курс",
    values: {
      order: "free",
      "completion.lesson": {
        all: [
          { condition: "all-steps-done" },
          { condition: "test-passed", test: "exit" },
        ],
      },
    },
    version: 1,
  },
];

export function rules(
  over: Partial<LearningScopeRules> = {},
): LearningScopeRules {
  return {
    scopeKind: "course",
    scopeId: AID.course,
    layerVersion: 0,
    authority: "course-editor",
    appliedPreset: null,
    values: {},
    effective: [
      { key: "test.threshold", value: 70, level: "platform", preset: null },
    ],
    ...over,
  };
}

/** A transport whose every call is a spy; reads answer the given fixtures. */
export function fakeTransport(
  over: Partial<LearningAdminTransport> = {},
): LearningAdminTransport &
  Record<keyof LearningAdminTransport, ReturnType<typeof vi.fn>> {
  const t = {
    school: vi.fn(async () => school()),
    schoolCourses: vi.fn(async () => [
      courseRow(),
      courseRow({ id: AID.course2, slug: "echo", title: "ЭхоКГ", position: 2 }),
    ]),
    updateSchool: vi.fn(async () => school({ version: 5 })),
    publishSchool: vi.fn(async () => school({ state: "published", version: 5 })),
    unpublishSchool: vi.fn(async () => school({ version: 5 })),
    reorderCourses: vi.fn(async () => school({ version: 5 })),
    createCourse: vi.fn(async () => courseRow({ id: AID.course2 })),
    updateCourse: vi.fn(async () => courseRow({ version: 3 })),
    publishCourse: vi.fn(async () => courseRow({ state: "published", version: 3 })),
    unpublishCourse: vi.fn(async () => courseRow({ version: 3 })),
    reorderModules: vi.fn(async () => courseRow({ version: 3 })),
    updateModule: vi.fn(async () => course().modules[0]),
    course: vi.fn(async () => course()),
    createModule: vi.fn(async () => course().modules[0]),
    createLesson: vi.fn(async () => lesson({ id: AID.lesson2, steps: [] })),
    lesson: vi.fn(async () => lesson()),
    lessonFeedback: vi.fn(async () => feedbackPage([])),
    reviews: vi.fn(async () => ({ data: [], total: 0, page: 1, pageSize: 20 })),
    mentoringRequests: vi.fn(async () => ({
      data: [],
      total: 0,
      page: 1,
      pageSize: 20,
    })),
    publishReview: vi.fn(),
    rejectReview: vi.fn(),
    publishLesson: vi.fn(async () => lesson({ state: "published" })),
    unpublishLesson: vi.fn(async () => lesson()),
    createStep: vi.fn(async () => videoStep()),
    setStepSource: vi.fn(async () => videoStep()),
    setStepMedia: vi.fn(async () => downloadStep()),
    updateStep: vi.fn(async () => testStep({ version: 2 })),
    setQuestionMedia: vi.fn(async () => testStep({ version: 2 })),
    setCardImage: vi.fn(async () => step({ version: 2 })),
    removeCardImage: vi.fn(async () => step({ version: 2 })),
    removeStep: vi.fn(async () => videoStep()),
    reorderSteps: vi.fn(async () => lesson()),
    setTestOut: vi.fn(async () => lesson({ version: 5 })),
    removeTestOut: vi.fn(async () => lesson({ version: 5 })),
    addLessonEvent: vi.fn(async () => lesson()),
    reorderLessonEvents: vi.fn(async () => lesson()),
    setLessonEvent: vi.fn(async () => lesson()),
    removeLessonEvent: vi.fn(async () => lesson()),
    previewLessonEvent: vi.fn(async () => ({
      affectedDoctors: 0,
      toDone: 0,
      toNotDone: 0,
    })),
    markLessonEvent: vi.fn(async (lessonEventId: string) => ({
      lessonEventId,
      recorded: true,
    })),
    presets: vi.fn(async () => PRESETS),
    rules: vi.fn(async () => rules()),
    applyPreset: vi.fn(async () =>
      rules({ appliedPreset: "Путь (Duolingo)", layerVersion: 1 }),
    ),
    setRules: vi.fn(async () => rules({ layerVersion: 3 })),
    previewRules: vi.fn(async () => ({
      affectedDoctors: 0,
      toDone: 0,
      toNotDone: 0,
    })),
    updatePreset: vi.fn(async () => PRESETS[0]),
    startVideoUpload: vi.fn(async () => ({
      uploadId: AID.upload,
      partSizeBytes: 4,
      parts: [
        { partNumber: 1, url: "https://storage.example/part-1" },
        { partNumber: 2, url: "https://storage.example/part-2" },
      ],
    })),
    completeVideoUpload: vi.fn(async () => videoUploadRead({ state: "sending" })),
    resendVideoUpload: vi.fn(async () => videoUploadRead({ state: "sending" })),
    ...over,
  };
  return t as never;
}

/** 024 EARS-46 — the latest upload of a video target as the admin step read carries it. */
export function videoUploadRead(
  over: Partial<LearningVideoUpload> = {},
): LearningVideoUpload {
  return {
    uploadId: AID.upload,
    state: "processing",
    fileName: "lekciya.mp4",
    sizeBytes: 734_003_200,
    errorReason: null,
    resendable: false,
    ...over,
  };
}

/** 024 EARS-28 — one page of a lesson's feedback as the staff read answers it. */
export function feedbackPage(
  data: LearningFeedbackAdmin[],
  over: Partial<LearningFeedbackList> = {},
): LearningFeedbackList {
  return { data, total: data.length, page: 1, pageSize: 20, ...over };
}

/** A refused admin write as the host transport throws it (012 problem body). */
export function refusal(
  errorCode: string,
  fieldErrors: { path: string; message: string }[] = [],
  statusCode = 409,
) {
  return Object.assign(new Error(errorCode), {
    statusCode,
    errorCode,
    fieldErrors,
  });
}
