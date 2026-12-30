import { z } from "zod";
import { UtcInstantInputSchema } from "../instant-input.js";
import { DoctorEventCardSchema } from "../events/doctor-event-card.schema.js";
import { DOCTOR_EVENTS_FEED_CLUBS_MAX } from "../events/doctor-events-feed.schema.js";
import { StreamProviderSchema } from "../events/events.schema.js";
import {
  LEARNING_SETTING_KEYS,
  LEARNING_SETTING_SCHEMAS,
  LearningElementTypeSchema,
  LearningScopeKindSchema,
  type LearningSettingKey,
} from "./settings.js";
import {
  LearningDocumentKindSchema,
  LearningEventParticipationSchema,
  LearningQuestionFormatSchema,
  LearningLessonTestKindSchema,
  LearningSchoolFactSchema,
} from "./structure.js";

// 024 EARS-10, EARS-11, EARS-13, EARS-15, EARS-17, EARS-18 — the doctor-side
// reads and writes, served alike to the website and the mobile app (EARS-25).

/** EARS-11 — why a node is locked. */
export const LearningLockReasonSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("previous") }),
  z.strictObject({ kind: z.literal("date"), at: z.iso.datetime() }),
  z.strictObject({ kind: z.literal("expression") }),
  z.strictObject({ kind: z.literal("registration") }),
  /** EARS-18 — held until the lesson's entry test (this step) is submitted. */
  z.strictObject({ kind: z.literal("entry-test"), stepId: z.uuid() }),
]);
export type LearningLockReason = z.infer<typeof LearningLockReasonSchema>;

/** EARS-11 — a computed node state. */
export const LearningNodeStateSchema = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("done") }),
  z.strictObject({ status: z.literal("current") }),
  z.strictObject({ status: z.literal("open") }),
  z.strictObject({
    status: z.literal("locked"),
    reason: LearningLockReasonSchema,
  }),
  z.strictObject({ status: z.literal("test-out-reachable") }),
]);
export type LearningNodeState = z.infer<typeof LearningNodeStateSchema>;
export type LearningNodeStatus = LearningNodeState["status"];

/**
 * EARS-24 — why a lesson's status changed under the doctor: the rule change
 * (EARS-31) that changed it, structured for the UI's sentence builder — what
 * changed (each setting of the changed scope, before → after; `null` = not set
 * there, inherited) and what is needed now (the new status and the lesson's
 * completion sentence under the new rules). Present only WHILE the lesson's
 * status was last changed by a rule change: the doctor's next completion
 * clears it, and no fact of the doctor changes.
 */
export const LearningStatusReasonSchema = z.strictObject({
  ruleChangeId: z.uuid(),
  at: z.iso.datetime(),
  scope: z.strictObject({
    kind: LearningScopeKindSchema,
    id: z.string(),
  }),
  changed: z.array(
    z.strictObject({
      key: z.enum(
        LEARNING_SETTING_KEYS as [LearningSettingKey, ...LearningSettingKey[]],
      ),
      before: z.unknown(),
      after: z.unknown(),
    }),
  ),
  needed: z.strictObject({
    status: z.enum(["done", "current", "open", "locked", "test-out-reachable"]),
    completionSentence: z.string(),
  }),
});
export type LearningStatusReason = z.infer<typeof LearningStatusReasonSchema>;

// ── The course path (EARS-13) ───────────────────────────────────────────────

/**
 * EARS-13 — a test step's kicker facts: the questions one attempt draws
 * (`test.questions`, or every live question) and the resolved pass mark
 * (`test.threshold`, whole percent, EARS-8). No question text (EARS-22).
 */
export const LearningPathTestFactsSchema = z.strictObject({
  /** EARS-18 — the lesson's entry test or its exit test (the strip and kicker name the entry test). */
  kind: LearningLessonTestKindSchema,
  questionCount: z.number().int().min(0),
  threshold: z.number().int().min(0).max(100),
  /**
   * EARS-8 / EARS-19 — whether the test counts toward the lesson: an exit test
   * WHILE `test.exitRequired` is on; an entry test WHILE `test.entryRequired`
   * and `test.entryCounts` are both on. An entry test that does not names no
   * pass mark in its kicker; an exit test always names it, its step being done
   * at that mark either way.
   */
  counts: z.boolean(),
});

/**
 * EARS-13 — a download step's kicker facts: the uploaded file's format label
 * («PDF», from its content type or extension) and size. No file URL (EARS-22).
 */
export const LearningPathFileFactsSchema = z.strictObject({
  format: z.string().min(1),
  sizeBytes: z.number().int().min(0),
});

export const LearningPathStepSchema = z.strictObject({
  id: z.uuid(),
  type: LearningElementTypeSchema,
  title: z.string(),
  durationMin: z.number().int(),
  /** A test step's facts; null for any other type. */
  test: LearningPathTestFactsSchema.nullable(),
  /** A download step's file facts; null for any other type (or with no file uploaded). */
  file: LearningPathFileFactsSchema.nullable(),
  /** EARS-13 — a microlearning step's kicker fact («6 карточек»); absent on any other type. */
  cardCount: z.number().int().min(1).optional(),
  state: LearningNodeStateSchema,
  /**
   * EARS-21 — whether this doctor may redo the step now. True for a step not
   * done yet; for a guest the resolved `repeat.allowed`.
   */
  repeatAllowed: z.boolean(),
});
export type LearningPathStep = z.infer<typeof LearningPathStepSchema>;

/** EARS-64 — how the doctor stands with a required event. */
export const LEARNING_EVENT_ATTENDANCE = [
  "recorded",
  "not-recorded",
  "met-by-other",
] as const;

/**
 * EARS-58 — an event of a lesson that doctors see: the relation's id, how it
 * counts and the doctor feed's own card of the event.
 */
export const LearningLessonEventSchema = z.strictObject({
  id: z.uuid(),
  participation: LearningEventParticipationSchema,
  /**
   * EARS-63, EARS-64 — a required event only (as the two below): `recorded`
   * by the event itself, its replacement or a mark by hand; `met-by-other`
   * by another event of the same requirement. A guest gets `not-recorded`.
   */
  attendance: z.enum(LEARNING_EVENT_ATTENDANCE).optional(),
  /** Cancelled, with neither a replacement doctors see nor a substitute. */
  awaitingReplacement: z.boolean().optional(),
  /** Another event stands in for it, so it no longer reads as mandatory. */
  hasSubstitute: z.boolean().optional(),
  card: DoctorEventCardSchema,
});
export type LearningLessonEvent = z.infer<typeof LearningLessonEventSchema>;

/** A lesson as another place names it: «Урок N» and its title. */
export const LearningLessonRefSchema = z.strictObject({
  id: z.uuid(),
  /** The lesson's ordinal in the whole course, from 1. */
  number: z.number().int().min(1),
  title: z.string(),
});
export type LearningLessonRef = z.infer<typeof LearningLessonRefSchema>;

/** EARS-20 — the doctor's last submitted attempt on a test-out test; `threshold` is the pass mark it was judged by. */
export const LearningTestOutScoreSchema = z.strictObject({
  score: z.number().int().min(0).max(100),
  threshold: z.number().int().min(0).max(100),
  passed: z.boolean(),
});
export type LearningTestOutScore = z.infer<typeof LearningTestOutScoreSchema>;

/** EARS-20 — what one attempt on a lesson's test-out test takes now; no question text. */
const testOutFacts = {
  /** The questions one attempt draws (`test.questions` at the lesson). */
  questionCount: z.number().int().min(0),
  /** The pass mark (`test.threshold` at the lesson), whole percent. */
  threshold: z.number().int().min(0).max(100),
  /** WHILE the pause after a failed attempt lasts: when the next one opens; else null. */
  nextAt: z.iso.datetime().nullable(),
  /** null = no attempt submitted yet. */
  lastResult: LearningTestOutScoreSchema.nullable(),
};
export const LearningPathTestOutSchema = z.strictObject(testOutFacts);
export type LearningPathTestOut = z.infer<typeof LearningPathTestOutSchema>;

/** EARS-20 — a lesson passed by its test-out test: the result, and the earlier lessons whose skipped steps it credited. */
export const LearningPathTestedOutSchema = z.strictObject({
  score: z.number().int().min(0).max(100),
  threshold: z.number().int().min(0).max(100),
  creditedLessons: z.array(LearningLessonRefSchema),
});
export type LearningPathTestedOut = z.infer<typeof LearningPathTestedOutSchema>;

export const LearningPathLessonSchema = z.strictObject({
  id: z.uuid(),
  /** «Урок N» — the lesson's ordinal in the whole course, from 1. */
  number: z.number().int().min(1),
  title: z.string(),
  durationMin: z.number().int(),
  stepCount: z.number().int(),
  state: LearningNodeStateSchema,
  /** EARS-24 — present WHILE the status was last changed by a rule change. */
  statusReason: LearningStatusReasonSchema.optional(),
  /** EARS-20 — present WHILE the state is `test-out-reachable`. */
  testOut: LearningPathTestOutSchema.optional(),
  /** EARS-20 — present on a lesson passed by its own test-out test. */
  testedOut: LearningPathTestedOutSchema.optional(),
  steps: z.array(LearningPathStepSchema),
  /** EARS-58 — the lesson's events in the staff's order; never counted as steps. */
  events: z.array(LearningLessonEventSchema),
});
export type LearningPathLesson = z.infer<typeof LearningPathLessonSchema>;

export const LearningPathModuleSchema = z.strictObject({
  id: z.uuid(),
  title: z.string(),
  position: z.number().int(),
  state: LearningNodeStateSchema,
  lessons: z.array(LearningPathLessonSchema),
  /** The module's club node WHILE `course.closingClub` is on, else null. */
  club: z.strictObject({ state: LearningNodeStateSchema }).nullable(),
});
export type LearningPathModule = z.infer<typeof LearningPathModuleSchema>;

/** `GET /v1/learning/courses/{courseSlug}/path`. */
/** A named place the course sits under — its direction and its school (EARS-14). */
export const LearningPathPlaceSchema = z.strictObject({
  slug: z.string(),
  title: z.string(),
});

/** The course author — the school's leading expert (EARS-14); null unless the expert is public and named. */
export const LearningPathAuthorSchema = z.strictObject({
  slug: z.string(),
  name: z.string(),
  role: z.string().nullable(),
  credentials: z.string().nullable(),
  affiliation: z.string().nullable(),
  /** Issued at read time from the stored photo; null without one. */
  photoUrl: z.string().nullable(),
});
export type LearningPathAuthor = z.infer<typeof LearningPathAuthorSchema>;

/** 023 EARS-22 — a course's partner: the 032 organisation's name, only WHILE it is shown publicly. */
export const LearningCoursePartnerSchema = z.strictObject({ name: z.string() });

/**
 * 024 EARS-16 — the partner whose material a step is. `name` is the 032
 * organisation's name WHILE it is shown publicly, else null: the step is still
 * marked as a partner's («Партнёрский материал»), without the name.
 */
export const LearningStepPartnerSchema = z.strictObject({
  name: z.string().nullable(),
});
export type LearningStepPartner = z.infer<typeof LearningStepPartnerSchema>;

/** 023 EARS-1 — the document a course leads to and what it needs. */
export const LearningCourseDocumentSchema = z.strictObject({
  kind: LearningDocumentKindSchema,
  prerequisites: z.string(),
});

export const LearningCoursePathSchema = z.strictObject({
  course: z.strictObject({
    id: z.uuid(),
    slug: z.string(),
    title: z.string(),
    state: LearningNodeStateSchema,
    /** 023 EARS-11 — the course header's data (023 EARS-1). */
    description: z.string(),
    academicHours: z.number().int(),
    /** Published lessons of the course. */
    lessonCount: z.number().int(),
    document: LearningCourseDocumentSchema,
    partner: LearningCoursePartnerSchema.nullable(),
    /**
     * 023 EARS-11, EARS-13 — the 024 sentence builder's summary for the course
     * scope from its resolved rules: what opens when, what counts as done and
     * that the certificate needs the whole course (unless the course leads to
     * no document); never a preset's name.
     */
    rulesSummary: z.string(),
  }),
  /** The breadcrumb above the course: its direction (null unless public) and its school (EARS-14). */
  direction: LearningPathPlaceSchema.nullable(),
  school: LearningPathPlaceSchema,
  author: LearningPathAuthorSchema.nullable(),
  /** false = a guest; states computed with no facts (EARS-13). */
  signedIn: z.boolean(),
  modules: z.array(LearningPathModuleSchema),
  /** The course document node, last on the path; null for a course of the document kind `none`. */
  document: z.strictObject({ state: LearningNodeStateSchema }).nullable(),
  /**
   * EARS-64 — how many required events the doctor still has to take part in;
   * present only WHILE every module and lesson is done and the course is not
   * for that reason alone.
   */
  requiredEventsLeft: z.number().int().min(1).optional(),
  /** «Вы здесь» — the first open, not done step; null when none. */
  current: z.strictObject({ stepId: z.uuid(), lessonId: z.uuid() }).nullable(),
});
export type LearningCoursePath = z.infer<typeof LearningCoursePathSchema>;

// ── The school (023 EARS-3) ─────────────────────────────────────────────────

/** 023 EARS-3 — a doctor's state of one course (023-design §4); no percent. */
export const LearningCourseProgressSchema = z.enum([
  "not-started",
  "started",
  "done",
]);
export type LearningCourseProgress = z.infer<
  typeof LearningCourseProgressSchema
>;

/** 023 EARS-3 — one published course of the school, in school order. */
export const LearningSchoolCourseSchema = z.strictObject({
  id: z.uuid(),
  slug: z.string(),
  title: z.string(),
  description: z.string(),
  lessonCount: z.number().int(),
  academicHours: z.number().int(),
  document: LearningCourseDocumentSchema,
  partner: LearningCoursePartnerSchema.nullable(),
  /** The signed-in doctor's state of the course; null for a guest. */
  state: LearningCourseProgressSchema.nullable(),
  /**
   * WHILE `state` is `started`, the course-wide ordinal (from 1) of the lesson
   * holding the doctor's current step — the card's «Продолжить — урок N →»;
   * null otherwise (023-design §4). No percent is sent.
   */
  nextLessonNumber: z.number().int().positive().nullable(),
});
export type LearningSchoolCourse = z.infer<typeof LearningSchoolCourseSchema>;

/** 023 EARS-16 — the doctor's open mentoring request to a school. */
export const LearningMentoringRequestSchema = z.strictObject({
  id: z.uuid(),
  schoolId: z.uuid(),
  requestedAt: z.iso.datetime(),
});
export type LearningMentoringRequest = z.infer<
  typeof LearningMentoringRequestSchema
>;

/** 023 EARS-16 — who may ask the school for a mentor, and where the reader stands. */
export const LearningSchoolMentoringSchema = z.strictObject({
  /** The school's resolved `school.mentoringEligibility`. */
  eligibility: LEARNING_SETTING_SCHEMAS["school.mentoringEligibility"],
  /** Whether the signed-in doctor meets it; null for a guest. */
  eligible: z.boolean().nullable(),
  /** The doctor's open request; null without one and for a guest. */
  request: LearningMentoringRequestSchema.nullable(),
});
export type LearningSchoolMentoring = z.infer<
  typeof LearningSchoolMentoringSchema
>;

/** `GET /v1/learning/schools/{schoolSlug}` (023 EARS-3). */
export const LearningSchoolReadSchema = z.strictObject({
  school: z.strictObject({
    id: z.uuid(),
    slug: z.string(),
    title: z.string(),
    description: z.string(),
    facts: z.array(LearningSchoolFactSchema),
    soonNote: z.string().nullable(),
    communityUrl: z.string().nullable(),
    mentoringOffer: z.string().nullable(),
    internshipOffer: z.string().nullable(),
    /** `soon` WHILE the school has no published course. */
    status: z.enum(["open", "soon"]),
    /** Published courses and the published lessons of those courses. */
    courseCount: z.number().int(),
    lessonCount: z.number().int(),
  }),
  /** The school's direction; null unless published. */
  direction: LearningPathPlaceSchema.nullable(),
  /** The school's leading expert; null unless public and named. */
  expert: LearningPathAuthorSchema.nullable(),
  /** false = a guest; every course `state` is then null. */
  signedIn: z.boolean(),
  /**
   * 023 EARS-3, EARS-7 — whether the signed-in doctor has an active interest
   * in the school («Вы в списке»); null for a guest.
   */
  interested: z.boolean().nullable(),
  /** EARS-16 — null WHILE the school has neither a mentoring nor an internship offer. */
  mentoring: LearningSchoolMentoringSchema.nullable(),
  /**
   * EARS-15 — the 020 events that are the clubs of the school's published
   * modules, the filter of its events section. Ids only: whether a doctor sees
   * an event is the feed's answer.
   */
  clubEventIds: z.array(z.uuid()).max(DOCTOR_EVENTS_FEED_CLUBS_MAX),
  courses: z.array(LearningSchoolCourseSchema),
});
export type LearningSchoolRead = z.infer<typeof LearningSchoolReadSchema>;

/**
 * 023 EARS-7 — `PUT` / `DELETE /v1/me/learning/schools/{schoolId}/interest`:
 * the doctor's interest in the school after the write. A repeat register
 * answers the existing active interest (idempotent).
 */
export const LearningSchoolInterestSchema = z.strictObject({
  schoolId: z.uuid(),
  state: z.enum(["active", "withdrawn"]),
  registeredAt: z.iso.datetime(),
  withdrawnAt: z.iso.datetime().nullable(),
});
export type LearningSchoolInterest = z.infer<
  typeof LearningSchoolInterestSchema
>;

// ── The lesson (EARS-15, EARS-17) ───────────────────────────────────────────

export const LearningLessonStepSchema = LearningPathStepSchema.extend({
  /** EARS-17 — the step's completion sentence, built from its resolved rule. */
  completionSentence: z.string(),
});
export type LearningLessonStep = z.infer<typeof LearningLessonStepSchema>;

/** `GET /v1/learning/lessons/{lessonId}` — no step payload (EARS-15, EARS-22). */
export const LearningLessonReadSchema = z.strictObject({
  course: z.strictObject({ id: z.uuid(), slug: z.string(), title: z.string() }),
  lesson: z.strictObject({
    id: z.uuid(),
    number: z.number().int().min(1),
    title: z.string(),
    description: z.string(),
    teaser: z.string(),
    durationMin: z.number().int(),
    stepCount: z.number().int(),
    state: LearningNodeStateSchema,
    /** EARS-24 — present WHILE the status was last changed by a rule change. */
    statusReason: LearningStatusReasonSchema.optional(),
    completionSentence: z.string(),
    /** 023 EARS-21 — the lesson's first step on the path, so any lesson link opens the 024 step route; null without one. */
    firstStepId: z.uuid().nullable(),
  }),
  signedIn: z.boolean(),
  steps: z.array(LearningLessonStepSchema),
  /** EARS-58 — the lesson's events in the staff's order; never counted as steps. */
  events: z.array(LearningLessonEventSchema),
});
export type LearningLessonRead = z.infer<typeof LearningLessonReadSchema>;

// ── The step payload (EARS-15, EARS-16, EARS-18) ────────────────────────────

/** EARS-43 — one series part with the doctor's progress on it. */
export const LearningSeriesPartReadSchema = z.strictObject({
  partId: z.uuid(),
  /** The 006 provider abstraction, as a `video` step (EARS-22: signed-in reads only). */
  provider: StreamProviderSchema,
  embedRef: z.string(),
  /** The length the part is watched to (EARS-10, per part). */
  durationSec: z.number().int(),
  /** The clamped position, capped at `durationSec`. */
  positionSec: z.number().int().min(0),
  watchedPercent: z.number().int().min(0).max(100),
  /** EARS-50 — the viewer token of a `kinescope` part; null for any other provider. */
  drmAuthToken: z.string().nullable(),
});
export type LearningSeriesPartRead = z.infer<
  typeof LearningSeriesPartReadSchema
>;

/**
 * EARS-43 — a series option: its branch part, the approach and its expert as
 * the 012 registry holds it at read time. `name` is null for an editorially
 * removed expert; `photo` is a short-lived signed URL of the registry's photo
 * slot with the name as its alt text, or null (the client renders initials).
 */
export const LearningSeriesOptionReadSchema =
  LearningSeriesPartReadSchema.extend({
    approach: z.string(),
    /** Whether the doctor holds a `branch-chosen` fact on this branch. */
    chosen: z.boolean(),
    expert: z.strictObject({
      id: z.uuid(),
      name: z.string().nullable(),
      photo: z.strictObject({ url: z.string(), alt: z.string() }).nullable(),
    }),
  });
export type LearningSeriesOptionRead = z.infer<
  typeof LearningSeriesOptionReadSchema
>;

/** EARS-23 — a lesson's rating: one to five whole stars. */
export const LearningStarsSchema = z.number().int().min(1).max(5);

export const LearningStepBodySchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("video"),
    /** The 006 provider abstraction: the player is built from `{ provider, embedRef }` (EARS-22: signed-in reads only). */
    provider: StreamProviderSchema,
    embedRef: z.string(),
    durationSec: z.number().int(),
    /** «Просмотрено 35 %» — the watched share, whole percent, capped at 100. */
    watchedPercent: z.number().int().min(0).max(100),
    positionSec: z.number().int().min(0),
    /** EARS-50 — the viewer token of a `kinescope` source; null for any other provider. */
    drmAuthToken: z.string().nullable(),
  }),
  z.strictObject({
    type: z.literal("download"),
    /** A short-lived signed URL of the 012 media object (EARS-22: signed-in reads only). */
    mediaUrl: z.string(),
    fileName: z.string(),
    fileSizeBytes: z.number().int(),
    opened: z.boolean(),
  }),
  z.strictObject({
    type: z.literal("test"),
    testId: z.uuid(),
    kind: LearningLessonTestKindSchema,
    questionCount: z.number().int(),
    threshold: z.number().int(),
    /**
     * EARS-8 / EARS-18 — whether the test counts toward the lesson: the exit
     * test WHILE `test.exitRequired` is on; the entry test only WHILE
     * `test.entryRequired` and `test.entryCounts` are both on (then it must be
     * passed).
     */
    counts: z.boolean(),
    /** The resolved `test.attempts` (null = unlimited) and `test.pauseMin` between them. */
    attempts: z.number().int().nullable(),
    pauseMin: z.number().int().min(0),
    /** null = unlimited. */
    attemptsLeft: z.number().int().nullable(),
    lastResult: z
      .strictObject({ score: z.number().int(), passed: z.boolean() })
      .nullable(),
    /**
     * EARS-23 — whether the doctor has passed this test at any time, whatever
     * `lastResult` says: an attempt reached the pass mark of its day or reaches
     * the current one. Not the step's `done`, which a rule, a kept credit or a
     * test-out can also give, and which a raised pass mark takes away.
     */
    everPassed: z.boolean(),
  }),
  z.strictObject({
    type: z.literal("interactive-series"),
    intro: LearningSeriesPartReadSchema,
    choice: z.strictObject({ heading: z.string(), prompt: z.string() }),
    options: z.array(LearningSeriesOptionReadSchema),
    /** EARS-37 — the branch the doctor chose first (the earliest `branch-chosen`); null = none yet. */
    firstChosenPartId: z.uuid().nullable(),
    /** EARS-38 — whether a chosen branch is watched to `viewed.video.percent`. */
    done: z.boolean(),
  }),
  z.strictObject({
    type: z.literal("microlearning"),
    /** In the author's order; the step is viewed once every card is (EARS-2). */
    cards: z.array(
      z.strictObject({
        cardId: z.uuid(),
        title: z.string(),
        text: z.string(),
        /** A short-lived signed URL of the illustration with its alt text; null without one. */
        image: z.strictObject({ url: z.string(), alt: z.string() }).nullable(),
        viewed: z.boolean(),
      }),
    ),
  }),
  z.strictObject({
    type: z.literal("clinical-case"),
    stages: z.array(
      z.strictObject({
        stageId: z.uuid(),
        text: z.string(),
        question: z
          .strictObject({
            prompt: z.string(),
            options: z.array(
              z.strictObject({ optionId: z.uuid(), label: z.string() }),
            ),
            /** The doctor's stored answer, the first one given; null = none yet. */
            answerOptionId: z.uuid().nullable(),
          })
          .nullable(),
      }),
    ),
    /** Whether the doctor has reached the end of the case. */
    ended: z.boolean(),
  }),
]);
export type LearningStepBody = z.infer<typeof LearningStepBodySchema>;

/** `GET /v1/me/learning/steps/{stepId}` — an openable step only. */
export const LearningStepReadSchema = z.strictObject({
  courseSlug: z.string(),
  lessonId: z.uuid(),
  /** EARS-10 — an opaque value of the doctor this read was made for; the client sends it back with every fact. */
  reader: z.string(),
  step: LearningLessonStepSchema,
  lessonCompletionSentence: z.string(),
  body: LearningStepBodySchema,
  /** EARS-16 — the partner whose material the step is; null on a step without one. */
  partner: LearningStepPartnerSchema.nullable(),
  /** EARS-23 — the doctor's current rating of the lesson, one to five; null = not rated. */
  lessonRating: LearningStarsSchema.nullable(),
  /** The next step WHEN the order allows it (it is not locked), else null. */
  nextStepId: z.uuid().nullable(),
});
export type LearningStepRead = z.infer<typeof LearningStepReadSchema>;

// ── The lesson rating and the step feedback (EARS-23) ───────────────────────

/** `PUT /v1/me/learning/lessons/{lessonId}/rating` — replaces the doctor's earlier rating. */
export const RateLearningLessonRequestSchema = z.strictObject({
  stars: LearningStarsSchema,
});
export type RateLearningLessonRequest = z.infer<
  typeof RateLearningLessonRequestSchema
>;

export const LearningLessonRatingSchema = z.strictObject({
  lessonId: z.uuid(),
  stars: LearningStarsSchema,
  at: z.iso.datetime(),
});
export type LearningLessonRating = z.infer<typeof LearningLessonRatingSchema>;

/** The longest feedback a doctor may send on a partner's step. */
export const LEARNING_FEEDBACK_TEXT_MAX = 2000;

/** A doctor's free text: a feedback on a step or a review of a course. */
export const LearningDoctorTextSchema = z
  .string()
  .trim()
  .min(1)
  .max(LEARNING_FEEDBACK_TEXT_MAX)
  // Postgres text holds no NUL: a field error here, not a failed insert.
  .refine((v) => !v.includes("\u0000"), { message: "unsupported character" });

/** The most feedback one doctor may send on one step within 24 hours. */
export const LEARNING_FEEDBACK_DAILY_MAX = 10;

/** `POST /v1/me/learning/steps/{stepId}/feedback` — a partner's step only; each send under its own `Idempotency-Key` is a new one. */
export const SendLearningFeedbackRequestSchema = z.strictObject({
  text: LearningDoctorTextSchema,
});
export type SendLearningFeedbackRequest = z.infer<
  typeof SendLearningFeedbackRequestSchema
>;

/** The stored feedback without its text: the receipt the doctor's client needs. */
export const LearningFeedbackReceiptSchema = z.strictObject({
  id: z.uuid(),
  stepId: z.uuid(),
  at: z.iso.datetime(),
});
export type LearningFeedbackReceipt = z.infer<
  typeof LearningFeedbackReceiptSchema
>;

// ── Facts intake (EARS-10) ──────────────────────────────────────────────────

const factBase = {
  /** The client's event id; a replay answers as a duplicate. */
  eventId: z
    .string()
    .min(8)
    .max(200)
    .regex(/^[A-Za-z0-9:._-]+$/),
  stepId: z.uuid(),
  source: z.enum(["web", "app"]),
  /** The client's clock, kept for information only; the server sets the fact's time (EARS-10). */
  clientOccurredAt: UtcInstantInputSchema.optional(),
  /**
   * EARS-10 — the step read's `reader`. Another doctor's is refused with
   * `409 LEARNING_READER_CHANGED`. A client that does not send it (the mobile
   * app, a page opened before this field) reports for the session's doctor.
   */
  reader: z.string().max(200).optional(),
};

/** `POST /v1/me/learning/facts` — the client-reportable progress kinds of this slice. */
export const RecordLearningFactRequestSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    ...factBase,
    kind: z.literal("position"),
    data: z.strictObject({
      positionSec: z.number().int().min(0).max(86_400),
      /**
       * The media length the provider's own player reports (#4060). It may only
       * shorten the step's completion target below the typed length, never
       * under half of it, and never moves a position past the time clamp.
       */
      mediaDurationSec: z.number().int().min(1).max(86_400).optional(),
      /**
       * EARS-37 — the part of an `interactive-series` step the position is on
       * (the intro or a chosen branch); required there, refused on any other type.
       */
      partId: z.uuid().optional(),
    }),
  }),
  z.strictObject({
    ...factBase,
    kind: z.literal("opened"),
    data: z.strictObject({}).default({}),
  }),
  /** EARS-37 — the doctor picked a series option: its branch part. */
  z.strictObject({
    ...factBase,
    kind: z.literal("branch-chosen"),
    data: z.strictObject({ partId: z.uuid() }),
  }),
  /** EARS-10 — a microlearning card was on screen. */
  z.strictObject({
    ...factBase,
    kind: z.literal("card-viewed"),
    data: z.strictObject({ cardId: z.uuid() }),
  }),
  /** EARS-10 — the doctor answered a case stage's question; the first answer stands. */
  z.strictObject({
    ...factBase,
    kind: z.literal("case-answered"),
    data: z.strictObject({ stageId: z.uuid(), optionId: z.uuid() }),
  }),
  /** EARS-10 — the doctor reached the case's end; refused WHILE a question has no answer. */
  z.strictObject({
    ...factBase,
    kind: z.literal("case-end"),
    data: z.strictObject({}).default({}),
  }),
]);
export type RecordLearningFactRequest = z.input<
  typeof RecordLearningFactRequestSchema
>;

export const LearningStatusChangeSchema = z.strictObject({
  itemKind: z.enum(["step", "lesson", "module", "course"]),
  itemId: z.uuid(),
  status: z.enum(["done", "current", "open", "locked", "test-out-reachable"]),
});

export const RecordLearningFactResponseSchema = z.strictObject({
  /**
   * `not-recorded` — EARS-21: the step may not be redone and the doctor already
   * has what the fact says, so nothing was stored; not an error.
   */
  outcome: z.enum(["recorded", "duplicate", "not-recorded"]),
  changed: z.array(LearningStatusChangeSchema),
  /**
   * A video step's progress as the server holds it after this fact — the
   * clamped position and the watched share the condition reads (EARS-10);
   * null for a step that records no position.
   */
  progress: z
    .strictObject({
      /** EARS-37 — the series part the position is on; present only for a series step. */
      partId: z.uuid().optional(),
      positionSec: z.number().int().min(0),
      watchedPercent: z.number().int().min(0).max(100),
    })
    .nullable(),
});
export type RecordLearningFactResponse = z.infer<
  typeof RecordLearningFactResponseSchema
>;

// ── Attempts (EARS-18) ──────────────────────────────────────────────────────

/** A served option, item, left or right: an id opaque to the attempt (EARS-33) and its text. */
const ServedEntrySchema = z.strictObject({ id: z.uuid(), text: z.string() });
const attemptQuestionBase = {
  /** The question's id; every id below it is opaque, minted at the attempt's start. */
  id: z.uuid(),
  context: z.string().nullable(),
  text: z.string(),
};

/**
 * EARS-33 — one drawn question with only what answering needs: no correct
 * flag, no truth value, no correct order or pairing, no explanation.
 */
export const LearningAttemptQuestionSchema = z.discriminatedUnion("format", [
  z.strictObject({
    format: z.enum(["choice", "multi"]),
    ...attemptQuestionBase,
    /** In the author's order. */
    options: z.array(ServedEntrySchema),
  }),
  z.strictObject({
    format: z.literal("image-choice"),
    ...attemptQuestionBase,
    /** A short-lived signed URL with the image's alt text. */
    image: z.strictObject({ url: z.string(), alt: z.string() }),
    options: z.array(ServedEntrySchema),
  }),
  z.strictObject({ format: z.literal("statement"), ...attemptQuestionBase }),
  z.strictObject({
    format: z.literal("order"),
    ...attemptQuestionBase,
    /** Server-shuffled, never in the correct order. */
    items: z.array(ServedEntrySchema),
  }),
  z.strictObject({
    format: z.literal("match"),
    ...attemptQuestionBase,
    /** In the author's order. */
    lefts: z.array(ServedEntrySchema),
    /** Server-shuffled. */
    rights: z.array(ServedEntrySchema),
  }),
]);
export type LearningAttemptQuestion = z.infer<
  typeof LearningAttemptQuestionSchema
>;

/** An attempt's questions — never the correct answers. */
export const LearningAttemptSchema = z.strictObject({
  attemptId: z.uuid(),
  testId: z.uuid(),
  questions: z.array(LearningAttemptQuestionSchema),
});
export type LearningAttempt = z.infer<typeof LearningAttemptSchema>;

/**
 * EARS-33 — an answer in its question's shape, in served ids: one option
 * (`choice`, `image-choice`), a set of options (`multi`, empty = unanswered),
 * a boolean (`statement`), every item in sequence (`order`) or left → right
 * (`match`). Exactly one key, the one of the question's format.
 */
export const LearningAnswerValueSchema = z.strictObject({
  optionId: z.uuid().optional(),
  optionIds: z.array(z.uuid()).max(10).optional(),
  value: z.boolean().optional(),
  itemIds: z.array(z.uuid()).max(10).optional(),
  pairs: z.record(z.uuid(), z.uuid()).optional(),
});
export type LearningAnswerValue = z.infer<typeof LearningAnswerValueSchema>;

export const SubmitLearningAttemptRequestSchema = z.strictObject({
  answers: z
    .array(LearningAnswerValueSchema.extend({ questionId: z.uuid() }))
    .max(200),
});
export type SubmitLearningAttemptRequest = z.infer<
  typeof SubmitLearningAttemptRequestSchema
>;

/** EARS-19 — one asked question in the result, right or wrong, with the answers in served ids. */
export const LearningAttemptResultQuestionSchema = z.strictObject({
  questionId: z.uuid(),
  format: LearningQuestionFormatSchema,
  right: z.boolean(),
  /** The doctor's answer as submitted; null = unanswered. */
  answer: LearningAnswerValueSchema.nullable(),
  correctAnswer: LearningAnswerValueSchema,
  /** The question's explanation where the composition sets one. */
  explanation: z.string().nullable(),
  /** The corrective step offered after a wrong answer; null when right or none is set. */
  correctiveStepId: z.uuid().nullable(),
  /**
   * EARS-34 — an `image-choice` question's image (a short-lived signed URL with
   * its alt text), so the result row shows it as the question did; else null.
   */
  image: z.strictObject({ url: z.string(), alt: z.string() }).nullable(),
});
export type LearningAttemptResultQuestion = z.infer<
  typeof LearningAttemptResultQuestionSchema
>;

export const LearningAttemptResultSchema = z.strictObject({
  /**
   * EARS-19 — true for an entry test that does not count toward the lesson:
   * its result is the score only, so `questions` is empty and no verdict,
   * correct answer, explanation or corrective step leaves the server.
   */
  blind: z.boolean(),
  /** EARS-19 — every asked question, in the order served; empty WHILE `blind`. */
  questions: z.array(LearningAttemptResultQuestionSchema),
  score: z.number().int().min(0).max(100),
  threshold: z.number().int(),
  passed: z.boolean(),
  /** null = unlimited. */
  attemptsLeft: z.number().int().nullable(),
  /** When the next attempt opens, if a pause applies; else null. */
  nextAt: z.iso.datetime().nullable(),
  /** EARS-21 — whether the doctor may take the test again after this attempt (attempts and pause aside). */
  repeatAllowed: z.boolean(),
  changed: z.array(LearningStatusChangeSchema),
});
export type LearningAttemptResult = z.infer<typeof LearningAttemptResultSchema>;

// ── The test-out (EARS-20) ──────────────────────────────────────────────────

/** Where the doctor is on the path: the current step and its lesson. */
export const LearningPathPositionSchema = z.strictObject({
  lesson: LearningLessonRefSchema,
  step: z.strictObject({
    id: z.uuid(),
    /** The step's ordinal in its lesson, from 1. */
    number: z.number().int().min(1),
    title: z.string(),
  }),
});
export type LearningPathPosition = z.infer<typeof LearningPathPositionSchema>;

/** `GET /v1/me/learning/test-outs/{lessonId}` — a lesson's test-out test before an attempt starts. */
export const LearningTestOutReadSchema = z.strictObject({
  course: z.strictObject({
    id: z.uuid(),
    slug: z.string(),
    title: z.string(),
  }),
  module: z.strictObject({
    id: z.uuid(),
    position: z.number().int(),
    title: z.string(),
  }),
  /** An attempt starts only WHILE `state` is `test-out-reachable`. */
  lesson: LearningLessonRefSchema.extend({ state: LearningNodeStateSchema }),
  ...testOutFacts,
  /** The pause after a failed attempt (`testOut.pauseMin` at the lesson); 0 = none. */
  pauseMin: z.number().int().min(0),
  /** The doctor's place, kept whatever the result; null = no step is open. */
  current: LearningPathPositionSchema.nullable(),
});
export type LearningTestOutRead = z.infer<typeof LearningTestOutReadSchema>;

/** `POST …/test-outs/{lessonId}/attempts/{attemptId}/submit` — every asked question, never blind. */
export const LearningTestOutResultSchema = LearningTestOutScoreSchema.extend({
  /** In the order served. */
  questions: z.array(LearningAttemptResultQuestionSchema),
  /** The lesson the test is of; done WHEN `passed`. */
  lesson: LearningLessonRefSchema,
  /** The earlier lessons whose skipped steps the pass credited, in path order; empty on a fail. */
  creditedLessons: z.array(LearningLessonRefSchema),
  /** After a fail with a pause: when the next attempt opens; else null. */
  nextAt: z.iso.datetime().nullable(),
  /** The step to continue from; null = no step is open. */
  current: LearningPathPositionSchema.nullable(),
  changed: z.array(LearningStatusChangeSchema),
});
export type LearningTestOutResult = z.infer<typeof LearningTestOutResultSchema>;
