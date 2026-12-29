import {
  expertPubliclyVisible,
  experts,
  learningAttempts,
  learningFacts,
  learningFeedback,
  learningLessonEvents,
  learningLessonRatings,
  learningTests,
  storageKeyOf,
  type LearningCourseRow,
  type LearningSchoolRow,
  type LearningStepRow,
} from "@ds/db";
import { randomInt, randomUUID } from "node:crypto";
import type {
  LearningAnswerValue,
  LearningAttempt,
  LearningAttemptQuestion,
  LearningAttemptResult,
  LearningAttemptResultQuestion,
  LearningCoursePath,
  LearningFeedbackReceipt,
  DoctorEventCard,
  LearningLessonEvent,
  LearningLessonRating,
  LearningLessonRead,
  LearningLessonRef,
  LearningStatusReason,
  LearningNodeState,
  LearningPathAuthor,
  LearningPathPosition,
  LearningPathStep,
  LearningPathTestOut,
  LearningPathTestedOut,
  LearningSchoolCourse,
  LearningOwnReview,
  LearningOwnReviews,
  LearningMentoringRequest,
  LearningSchoolInterest,
  LearningSchoolMentoring,
  LearningSchoolReviews,
  LearningSchoolRead,
  LearningStepBody,
  LearningStepPartner,
  LearningStepRead,
  LearningTestOutRead,
  LearningTestOutResult,
  LearningTestOutScore,
  RateLearningLessonRequest,
  RecordLearningFactRequest,
  RecordLearningFactResponse,
  SendLearningFeedbackRequest,
  SendLearningReviewRequest,
  SubmitLearningAttemptRequest,
} from "@ds/schemas";
import {
  LEARNING_FEEDBACK_DAILY_MAX,
  MOSCOW_TIME_ZONE,
  MSK_UTC_OFFSET,
  LearningSeriesPayloadStoredSchema,
  RecordLearningFactRequestSchema,
  expertDisplayName,
  formatEventTime,
  type LearningSeriesPartStored,
} from "@ds/schemas";
import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  sql,
} from "drizzle-orm";
import type { LearningFactModel, LearningStepModel } from "../model.js";
import type {
  LearningFactIndex,
  LearningItemRef,
} from "../evaluator/context.js";
import type { LearningLayers } from "../rules/resolver.js";
import {
  caseStages,
  clampReportedPosition,
  elementType,
  entryTestCounts,
  isEntryTest,
  mediaLengthAtEnd,
  microlearningCards,
  seriesPartOf,
  seriesPartTargetSec,
  seriesPartWatchedPercent,
  videoDurationSec,
  videoStepTargetSec,
  watchedPercent,
} from "../catalog/element-types.js";
import {
  checkAnswer,
  correctAnswer,
  gradeQuestion,
  legacyPresented,
  presentQuestion,
  serveQuestion,
  type LearningPresentedQuestion,
  type LearningRandom,
  type StoredQuestion,
} from "../catalog/question-formats.js";
import type {
  LearningCourseEvaluator,
  LearningEvaluation,
} from "../evaluator/evaluator.js";
import {
  courseProgress,
  nextLessonNumber,
} from "../evaluator/course-progress.js";
import {
  LearningServerError,
  SERVER_EVENT_PREFIX,
  type LearningServerDeps,
  type LearningTx,
} from "./deps.js";
import {
  lockPersonCourse,
  project,
  type LearningProjection,
  type LearningStatusChange,
} from "./projector.js";
import { metBy, type LearningRequirement } from "./required-events.js";
import { fileFormatLabel } from "./file-format.js";
import {
  hasActiveInterest,
  registerSchoolInterest,
  withdrawSchoolInterest,
} from "./school-interest.js";
import { ownReviews, schoolReviews, storeReview } from "./reviews.js";
import { openMentoringRequest, storeMentoringRequest } from "./mentoring.js";
import {
  clubEventIdsOfSchool,
  courseById,
  courseBySlug,
  coursePlaces,
  courseOfLesson,
  courseOfStep,
  evaluateLoaded,
  loadCourseTree,
  loadCourseTrees,
  loadFacts,
  loadFactsOfCourses,
  loadLayersFor,
  loadQuestions,
  publicPartnerNames,
  publishedCoursesOfSchool,
  publishedCoursesOfSchools,
  publishedSchoolsOfDirections,
  questionCounts,
  schoolById,
  schoolBySlug,
  scopesOf,
  type LoadedCourse,
} from "./repository.js";
import { keepWhilePending, lessonStatusReasons } from "./rule-change.js";

// 024 EARS-10, EARS-11, EARS-13, EARS-15, EARS-17, EARS-18 — the doctor-side
// reads and writes, served alike to the website and the mobile app (EARS-25).
// Every status is the evaluator's result over the doctor's facts and the rules
// resolved now; the projection only detects transitions (EARS-11, EARS-12).

type Handle = LearningServerDeps["db"] | LearningTx;

/** The leading expert as `coursePlaces` reads it (null unless public). */
type PlacesExpert = NonNullable<
  Awaited<ReturnType<typeof coursePlaces>>
>["expert"];

interface Evaluated {
  loaded: LoadedCourse;
  evaluator: LearningCourseEvaluator;
  evaluation: LearningEvaluation;
}

/**
 * EARS-64 — what the doctor reads on each event of one requirement, by the
 * row's id: the required event and its substitutes.
 */
function requirementMarks(
  evaluator: LearningCourseEvaluator,
  requirement: LearningRequirement,
  cards: ReadonlyMap<string, DoctorEventCard>,
): Array<
  [
    string,
    Required<
      Pick<
        LearningLessonEvent,
        "attendance" | "awaitingReplacement" | "hasSubstitute"
      >
    >,
  ]
> {
  const { onlineShare } = evaluator.index.requiredEvents.find(
    (r) => r.id === requirement.id,
  )!;
  const sources = [requirement, ...requirement.substitutes];
  const attended = new Set(
    sources
      .filter(
        (s) =>
          evaluator.facts.marked(s.id) ||
          s.events.some((id) => evaluator.facts.eventAttended(id, onlineShare)),
      )
      .map((s) => s.id),
  );
  const cancelled = (eventId: string) =>
    cards.get(eventId)?.state === "cancelled";
  const ahead = (eventId: string) => {
    const state = cards.get(eventId)?.state;
    return state !== undefined && state !== "cancelled" && state !== "recorded";
  };
  return sources.map((s) => {
    // A substitute is stood in for by one attached after it: that takes the
    // first to be over, so of two only the later can still be ahead.
    const hasSubstitute = requirement.substitutes.some(
      (o) => o !== s && (s === requirement || ahead(o.eventId)),
    );
    const replacementShown = s.events
      .slice(1)
      .some((id) => cards.has(id) && !cancelled(id));
    return [
      s.id,
      {
        attendance: attended.has(s.id)
          ? "recorded"
          : attended.size > 0
            ? "met-by-other"
            : "not-recorded",
        awaitingReplacement:
          cancelled(s.eventId) &&
          !requirement.substitutes.some((o) => o !== s) &&
          !replacementShown,
        hasSubstitute,
      },
    ];
  });
}

/**
 * 023 EARS-3 / LD-4 — a published school's status and counts from its
 * published courses: `open` with at least one, else `soon`; the lesson count
 * is the sum of its courses' (023 D13).
 */
const isDone = (c: Pick<LearningSchoolCourse, "state">): boolean =>
  c.state === "done";

const hasMentoringOffer = (s: LearningSchoolRow): boolean =>
  s.mentoringOffer !== null || s.internshipOffer !== null;

function schoolStatus(
  courses: readonly LearningSchoolCourse[],
): Pick<
  LearningSchoolRead["school"],
  "status" | "courseCount" | "lessonCount"
> {
  return {
    status: courses.length > 0 ? "open" : "soon",
    courseCount: courses.length,
    lessonCount: courses.reduce((sum, c) => sum + c.lessonCount, 0),
  };
}

/**
 * 018 EARS-5 — one school of a specialty feed: the parts of the 023 school
 * read the feed shows (no expert, direction or interest is read for it).
 */
export interface LearningFeedSchool {
  school: Pick<
    LearningSchoolRead["school"],
    | "id"
    | "slug"
    | "title"
    | "description"
    | "soonNote"
    | "status"
    | "courseCount"
    | "lessonCount"
  >;
  courses: LearningSchoolCourse[];
}

/**
 * 018 EARS-6 — the lesson of the day of a specialty feed: the lesson's public
 * metadata and, for a signed-in doctor, their state in it (null for a guest
 * and for a doctor with no progress in the lesson).
 */
export interface LearningLessonOfTheDay {
  /** The Moscow calendar day (`YYYY-MM-DD`) it is chosen for. */
  date: string;
  lesson: {
    id: string;
    title: string;
    durationMin: number;
    /** 023 EARS-21 — the step a lesson link opens. */
    firstStepId: string;
  };
  course: { slug: string; title: string };
  school: { slug: string; title: string };
  state: "started" | "done" | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Whether a fact is the doctor's progress on one of these steps. */
const factOnSteps = (
  fact: LearningFactModel,
  stepIds: ReadonlySet<string>,
): boolean =>
  ("stepId" in fact && stepIds.has(fact.stepId)) ||
  ("itemId" in fact && stepIds.has(fact.itemId));

/** A step node's kicker facts (EARS-13): a test's questions and pass mark, a download's file, a card count. */
type KickerFacts = Pick<LearningPathStep, "test" | "file" | "cardCount">;

const stepPayloadRefused = (path: string, message: string) =>
  new LearningServerError(
    "VALIDATION_FAILED",
    "the progress is not of this step",
    [{ path, message }],
  );

/**
 * EARS-10 — a card, answer or case-end fact names only what the step holds
 * now, and a case ends once every question has an answer.
 */
function assertStepFact(
  fact: ReturnType<typeof RecordLearningFactRequestSchema.parse>,
  step: LearningStepModel,
  facts: LearningFactIndex,
): void {
  if (fact.kind === "card-viewed") {
    const { cardId } = fact.data;
    if (!microlearningCards(step).some((c) => c.cardId === cardId))
      throw stepPayloadRefused("data.cardId", "not a card of this step");
    return;
  }
  if (fact.kind === "case-answered") {
    const { stageId, optionId } = fact.data;
    const stage = caseStages(step).find((s) => s.stageId === stageId);
    if (!stage?.question)
      throw stepPayloadRefused(
        "data.stageId",
        "not a question stage of this step",
      );
    if (!stage.question.options.some((o) => o.optionId === optionId))
      throw stepPayloadRefused("data.optionId", "not an option of this stage");
    return;
  }
  if (
    fact.kind === "case-end" &&
    caseStages(step).some((s) => s.question && !caseAnswerOf(step, s, facts))
  )
    throw new LearningServerError(
      "VALIDATION_FAILED",
      "the case has a question without an answer",
      [{ path: "kind", message: "answer every question of the case first" }],
    );
}

const caseAnswerOf = (
  step: LearningStepModel,
  stage: ReturnType<typeof caseStages>[number],
  facts: LearningFactIndex,
): string | null =>
  facts.caseAnswer(
    step.id,
    stage.stageId,
    stage.question?.options.map((o) => o.optionId) ?? [],
  );

/**
 * EARS-21 — whether the doctor already holds what a fact other than a position
 * says: the branch, the card, the question's standing answer, the case end or
 * the opened file.
 */
function holdsFact(
  fact: Exclude<
    ReturnType<typeof RecordLearningFactRequestSchema.parse>,
    { kind: "position" }
  >,
  step: LearningStepModel,
  facts: LearningFactIndex,
): boolean {
  switch (fact.kind) {
    case "branch-chosen":
      return facts.chosen(step.id, fact.data.partId);
    case "card-viewed":
      return facts.cardViewed(step.id, fact.data.cardId);
    case "case-answered":
      return caseStages(step).some(
        (s) =>
          s.stageId === fact.data.stageId &&
          caseAnswerOf(step, s, facts) !== null,
      );
    case "case-end":
      return facts.caseEnded(step.id);
    case "opened":
      return facts.opened(step.id);
  }
}

/** The questions one attempt draws: `test.questions`, or every live question. */
const drawnPerAttempt = (perAttempt: number | "all", live: number): number =>
  perAttempt === "all" ? live : Math.min(perAttempt, live);

const notFound = (what: string) =>
  new LearningServerError("NOT_FOUND", `${what} not found`);

/** EARS-37 — a series fact naming a part it may not name; nothing is stored. */
const partInvalid = (message: string) =>
  new LearningServerError("LEARNING_SERIES_PART_INVALID", message, [
    { path: "data.partId", message },
  ]);

/** EARS-21 — a client's `repeatAllowed`: the doctor's own; a guest has no progress, so the setting. */
const repeatAllowed = (
  evaluator: LearningCourseEvaluator,
  stepId: string,
  personId: string | null,
): boolean =>
  personId === null
    ? evaluator.setting("repeat.allowed", { kind: "step", id: stepId })
    : evaluator.redoable(stepId);

/** EARS-21 — the test may not be taken again: no attempt is started or graded. */
const assertRedoable = (
  evaluator: LearningCourseEvaluator,
  testId: string,
): void => {
  if (!evaluator.redoable(testId))
    throw new LearningServerError(
      "LEARNING_ATTEMPT_UNAVAILABLE",
      "this lesson is done and its test is not taken again",
    );
};

/** An attempt's test and the item its settings resolve at: a step, or the lesson a test-out is of. */
interface AttemptTest {
  id: string;
  at: LearningItemRef & { kind: "step" | "lesson" };
}

type LearningAttemptRow = typeof learningAttempts.$inferSelect;

interface GradedAttempt extends LearningTestOutScore {
  /** Every asked question, in the order served. */
  questions: LearningAttemptResultQuestion[];
  /** When it was submitted. */
  at: Date;
  factId: string;
}

/**
 * EARS-18, EARS-20 — whether staff replaced a question the attempt drew: a test
 * write removes the stored questions and inserts new ones.
 */
const questionsReplaced = (
  attempt: LearningAttemptRow,
  live: ReadonlyMap<string, StoredQuestion>,
): boolean => (attempt.questionIds as string[]).some((id) => !live.has(id));

const paused = (nextAt: Date) =>
  new LearningServerError(
    "LEARNING_ATTEMPT_UNAVAILABLE",
    "the next attempt opens after the pause",
    [],
    nextAt,
  );

const locked = () =>
  new LearningServerError(
    "LEARNING_STEP_LOCKED",
    "this step is not open for you yet",
  );

const FEEDBACK_WINDOW_MS = 24 * 60 * 60 * 1000;

/** The host hook around one feedback send, inside its transaction (012 idempotency). */
export type LearningFeedbackOnce = (
  tx: LearningTx,
  store: () => Promise<LearningFeedbackReceipt>,
) => Promise<LearningFeedbackReceipt>;

export class LearningDoctorService {
  constructor(private readonly deps: LearningServerDeps) {}

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  /** The published course, evaluated for a doctor (or a guest, with no facts). */
  private async evaluate(
    db: Handle,
    course: LearningCourseRow,
    personId: string | null,
  ): Promise<Evaluated> {
    const loaded = await loadCourseTree(db, course, true);
    const layers = await loadLayersFor(db, scopesOf(loaded));
    const facts = personId ? await loadFacts(db, personId, loaded) : [];
    const { evaluator, evaluation } = evaluateLoaded({
      loaded,
      layers,
      facts,
      now: this.now(),
      guest: personId === null,
    });
    return { loaded, evaluator, evaluation };
  }

  /** EARS-24 — the status reasons of a doctor's lessons (none for a guest). */
  private async reasons(
    db: Handle,
    e: Evaluated,
    personId: string | null,
    lessonIds: readonly string[],
  ): Promise<Map<string, LearningStatusReason>> {
    if (!personId) return new Map();
    return lessonStatusReasons(
      db,
      personId,
      lessonIds,
      e.evaluator,
      e.evaluation,
    );
  }

  /** The published course a published step belongs to, or 404. */
  private async publishedStep(db: Handle, stepId: string) {
    const owner = await courseOfStep(db, stepId);
    if (
      !owner ||
      owner.step.removedAt ||
      owner.lesson.state !== "published" ||
      owner.course.state !== "published"
    )
      throw notFound("step");
    return owner;
  }

  private stateOf(e: Evaluated, id: string): LearningNodeState {
    return e.evaluation.states.get(id) ?? { status: "open" };
  }

  /** WHILE the resolved visibility is `hidden`, a locked item is omitted (EARS-13). */
  private hidden(
    e: Evaluated,
    kind: "step" | "lesson" | "module",
    id: string,
  ): boolean {
    return (
      this.stateOf(e, id).status === "locked" &&
      e.evaluator.setting("lockedVisibility", { kind, id }) === "hidden"
    );
  }

  /** The lesson's ordinal in the whole course, from 1 («Урок N»). */
  private lessonNumbers(e: Evaluated): Map<string, number> {
    const numbers = new Map<string, number>();
    for (const m of e.loaded.model.modules)
      for (const l of m.lessons) numbers.set(l.id, numbers.size + 1);
    return numbers;
  }

  /**
   * EARS-13 — the kicker facts of the course's steps, read once per request:
   * a test's questions per attempt and resolved pass mark (EARS-8), a
   * download's uploaded file format and size. Public facts (EARS-22): no
   * question text, no file URL.
   */
  private async kickerFacts(
    db: Handle,
    e: Evaluated,
  ): Promise<(stepId: string) => KickerFacts> {
    const rows = new Map(e.loaded.steps.map((r) => [r.id, r]));
    const tests = [...e.evaluator.index.steps.values()]
      .map((entry) => entry.step)
      .filter((st) => st.type === "test");
    const counts = await questionCounts(
      db,
      tests.map((t) => t.id),
    );
    return (stepId) => {
      const step = e.evaluator.index.steps.get(stepId)?.step;
      const row = rows.get(stepId);
      if (!step || !row) return { test: null, file: null };
      if (step.type === "test")
        return {
          test: {
            kind: isEntryTest(step) ? "entry" : "exit",
            questionCount: drawnPerAttempt(
              e.evaluator.setting("test.questions", step),
              counts.get(stepId) ?? 0,
            ),
            threshold: e.evaluator.setting("test.threshold", step),
            counts: !isEntryTest(step) || entryTestCounts(step, e.evaluator),
          },
          file: null,
        };
      if (step.type === "download") {
        // A published download always carries its file (EARS-4); without one there is no fact to show.
        const format = row.mediaRef
          ? fileFormatLabel(
              row.mediaContentType,
              String(step.payload["fileName"] ?? ""),
            )
          : null;
        return {
          test: null,
          file:
            format !== null && row.mediaSizeBytes !== null
              ? { format, sizeBytes: row.mediaSizeBytes }
              : null,
        };
      }
      if (step.type === "microlearning")
        return {
          test: null,
          file: null,
          cardCount: microlearningCards(step).length,
        };
      return { test: null, file: null };
    };
  }

  /** EARS-14 — the school's leading expert as the public author; null unless public and named. */
  private async author(x: PlacesExpert): Promise<LearningPathAuthor | null> {
    const name = x ? expertDisplayName(x) : null;
    if (!x || !name) return null;
    return {
      slug: x.slug,
      name,
      role: x.professionalRole,
      credentials: x.credentials,
      affiliation: x.affiliation,
      photoUrl: x.photoKey ? await this.deps.media.signedUrl(x.photoKey) : null,
    };
  }

  /** 023 EARS-1, EARS-22 — a course's data on the school card and the course header. */
  private courseData(
    course: LearningCourseRow,
    lessonCount: number,
    partners: Map<string, string>,
  ) {
    const partner = course.partnerOrganisationId
      ? partners.get(course.partnerOrganisationId)
      : undefined;
    return {
      description: course.description,
      academicHours: course.academicHours,
      lessonCount,
      document: {
        kind: course.documentKind,
        prerequisites: course.documentPrerequisites,
      },
      partner: partner !== undefined ? { name: partner } : null,
    };
  }

  // ── Reads ─────────────────────────────────────────────────────────────────

  /**
   * 023 EARS-3 — `GET /v1/learning/schools/{schoolSlug}`: the published
   * school, its published courses in school order with their data and, for a
   * signed-in doctor, each course's state from the 024 evaluator.
   */
  async school(
    schoolSlug: string,
    personId: string | null,
  ): Promise<LearningSchoolRead> {
    const school = await schoolBySlug(this.deps.db, schoolSlug);
    if (!school || school.state !== "published") throw notFound("school");
    return this.schoolRead(school, personId);
  }

  /**
   * 018 EARS-5 (#1500) — the published schools of the given directions (the
   * specialty feed's own directions) in school-title order, each with the
   * same published courses, counts, `open`/`soon` status and per-doctor course
   * states as the 023 school read (`GET /v1/learning/schools/{slug}`) — the
   * same {@link courseReads} and {@link schoolStatus}, so 023 stays the single
   * source of those rules. Read in a fixed number of queries whatever the
   * number of schools: the schools, all their courses and every course's tree,
   * layers and facts are loaded at once (023-design §4 «One batched read»);
   * the parts the feed does not show (the leading expert, the direction, the
   * doctor's interest in a school) are not read.
   */
  async schoolsOfDirections(
    directionIds: readonly string[],
    personId: string | null,
  ): Promise<LearningFeedSchool[]> {
    const db = this.deps.db;
    const schools = await publishedSchoolsOfDirections(db, directionIds);
    const rows = await publishedCoursesOfSchools(
      db,
      schools.map((s) => s.id),
    );
    const courses = await this.courseReads(db, rows, personId);
    return schools.map((school) => {
      const own = courses.filter((_, i) => rows[i]!.schoolId === school.id);
      return {
        school: {
          id: school.id,
          slug: school.slug,
          title: school.title,
          description: school.description,
          soonNote: school.soonNote,
          ...schoolStatus(own),
        },
        courses: own,
      };
    });
  }

  /**
   * 018 EARS-6 (#1501) — the lesson of the day of the given directions (the
   * specialty feed's own): one lesson per Moscow calendar day, the same for
   * every reader. No viewer input reaches the choice; `personId` sets `state`
   * alone.
   *
   * A candidate is a published lesson that a doctor with no progress can start:
   * neither it, its module nor its first step is locked for an empty fact set
   * (024 EARS-7), so a lesson the path hides (024 EARS-13) is never one. The
   * candidates stand in read order (school, course, lesson) and the day's
   * number picks one. The rules are judged at the day's Moscow midnight, so a
   * lesson opening by date in the middle of a day does not change that day's
   * choice. A fixed number of queries whatever the number of courses.
   */
  async lessonOfTheDay(
    directionIds: readonly string[],
    personId: string | null,
  ): Promise<LearningLessonOfTheDay | null> {
    const db = this.deps.db;
    const now = this.now();
    const date = formatEventTime({
      startsAt: now,
      viewerZone: MOSCOW_TIME_ZONE,
    }).groupDay;
    const dayStart = new Date(`${date}T00:00:00${MSK_UTC_OFFSET}`);

    const schools = await publishedSchoolsOfDirections(db, directionIds);
    const rows = await publishedCoursesOfSchools(
      db,
      schools.map((s) => s.id),
    );
    const { trees, layers } = await this.treesAndLayers(
      db,
      schools.flatMap((s) => rows.filter((r) => r.schoolId === s.id)),
    );
    const candidates = trees.flatMap((loaded) => {
      const { states } = evaluateLoaded({
        loaded,
        layers,
        facts: [],
        now: dayStart,
        guest: true,
      }).evaluation;
      return loaded.model.modules.flatMap((m) =>
        m.lessons.flatMap((lesson) => {
          const first = lesson.steps[0];
          const startable =
            first !== undefined &&
            [m.id, lesson.id, first.id].every(
              (id) => states.get(id)?.status !== "locked",
            );
          return startable ? [{ loaded, lesson, firstStepId: first.id }] : [];
        }),
      );
    });
    if (candidates.length === 0) return null;

    const dayNumber = Date.parse(`${date}T00:00:00Z`) / DAY_MS;
    const { loaded, lesson, firstStepId } =
      candidates[dayNumber % candidates.length]!;
    const school = schools.find((s) => s.id === loaded.row.schoolId)!;
    return {
      date,
      lesson: {
        id: lesson.id,
        title: lesson.title,
        durationMin: lesson.steps.reduce((sum, s) => sum + s.durationMin, 0),
        firstStepId,
      },
      course: { slug: loaded.row.slug, title: loaded.row.title },
      school: { slug: school.slug, title: school.title },
      state: personId
        ? await this.lessonProgress(db, loaded, layers, lesson.id, personId)
        : null,
    };
  }

  /**
   * 018 EARS-6 — a doctor's state of one lesson: `done` is the evaluator's
   * lesson status; `started`, any counting fact on a step of the lesson.
   */
  private async lessonProgress(
    db: Handle,
    loaded: LoadedCourse,
    layers: LearningLayers,
    lessonId: string,
    personId: string,
  ): Promise<LearningLessonOfTheDay["state"]> {
    const facts = await loadFacts(db, personId, loaded);
    const { evaluator, evaluation } = evaluateLoaded({
      loaded,
      layers,
      facts,
      now: this.now(),
    });
    if (evaluation.states.get(lessonId)?.status === "done") return "done";
    const stepIds = new Set(
      evaluator.index.lessons.get(lessonId)!.lesson.steps.map((s) => s.id),
    );
    return facts.some((f) => factOnSteps(f, stepIds)) ? "started" : null;
  }

  /** 023 EARS-3 — one published school's read (its row already loaded). */
  private async schoolRead(
    school: LearningSchoolRow,
    personId: string | null,
  ): Promise<LearningSchoolRead> {
    const db = this.deps.db;
    const places = await coursePlaces(db, school.id);
    if (!places) throw notFound("school");
    const courses = await this.courseReads(
      db,
      await publishedCoursesOfSchool(db, school.id),
      personId,
    );
    return {
      school: {
        id: school.id,
        slug: school.slug,
        title: school.title,
        description: school.description,
        facts: school.facts,
        soonNote: school.soonNote,
        communityUrl: school.communityUrl,
        mentoringOffer: school.mentoringOffer,
        internshipOffer: school.internshipOffer,
        ...schoolStatus(courses),
      },
      direction: places.direction,
      expert: await this.author(places.expert),
      signedIn: personId !== null,
      interested: personId
        ? await hasActiveInterest(db, personId, school.id)
        : null,
      mentoring: await this.schoolMentoring(db, school, courses, personId),
      clubEventIds: await clubEventIdsOfSchool(db, school.id),
      courses,
    };
  }

  // ── Mentoring (023 EARS-16) ───────────────────────────────────────────────

  /** Who may ask the school for a mentor: its resolved `school.mentoringEligibility`. */
  private async mentoringEligibility(db: Handle, schoolId: string) {
    const layers = await loadLayersFor(db, [{ kind: "school", id: schoolId }]);
    return layers.value("school.mentoringEligibility", { school: schoolId });
  }

  /** EARS-16 — the mentoring section of the school read; none without an offer. */
  private async schoolMentoring(
    db: Handle,
    school: LearningSchoolRow,
    courses: readonly LearningSchoolCourse[],
    personId: string | null,
  ): Promise<LearningSchoolMentoring | null> {
    if (!hasMentoringOffer(school)) return null;
    const eligibility = await this.mentoringEligibility(db, school.id);
    return {
      eligibility,
      eligible: personId
        ? eligibility === "any-doctor" || courses.some(isDone)
        : null,
      request: personId
        ? await openMentoringRequest(db, personId, school.id)
        : null,
    };
  }

  /**
   * EARS-16 — `POST /v1/me/learning/schools/{schoolId}/mentoring-requests`: the
   * doctor's one open request, the existing one on a repeat.
   */
  async sendMentoringRequest(
    personId: string,
    schoolId: string,
  ): Promise<LearningMentoringRequest> {
    return this.deps.transaction(async (tx) => {
      const school = await schoolById(tx, schoolId);
      if (!school || school.state !== "published") throw notFound("school");
      const open = await openMentoringRequest(tx, personId, schoolId);
      if (open) return open;
      if (!hasMentoringOffer(school))
        throw new LearningServerError(
          "INVALID_TRANSITION",
          "the school offers neither mentoring nor an internship",
        );
      if (
        (await this.mentoringEligibility(tx, schoolId)) !== "any-doctor" &&
        (await this.doneCourses(tx, personId, schoolId)).length === 0
      )
        throw new LearningServerError(
          "MENTORING_NOT_ELIGIBLE",
          "mentoring opens after a done course of the school",
        );
      return storeMentoringRequest(tx, personId, schoolId, this.now());
    });
  }

  /** 023 EARS-16, EARS-18 — the published courses of the school the doctor has done: a graduate has one. */
  private async doneCourses(
    db: Handle,
    personId: string,
    schoolId: string,
  ): Promise<LearningSchoolCourse[]> {
    const courses = await this.courseReads(
      db,
      await publishedCoursesOfSchool(db, schoolId),
      personId,
    );
    return courses.filter(isDone);
  }

  /**
   * 023-design §4 «One batched read» — the doctor-view trees of the given
   * courses, in the order given, and the rule layers of all their items.
   */
  private async treesAndLayers(
    db: Handle,
    rows: readonly LearningCourseRow[],
  ): Promise<{ trees: LoadedCourse[]; layers: LearningLayers }> {
    const trees = await loadCourseTrees(db, rows, true);
    const scopes = new Map(
      trees.flatMap(scopesOf).map((sc) => [`${sc.kind}:${sc.id}`, sc] as const),
    );
    return { trees, layers: await loadLayersFor(db, [...scopes.values()]) };
  }

  /**
   * 023 EARS-3, EARS-22 — the doctor read of the given published courses, in
   * the order given: each course's data and, for a signed-in doctor, its
   * state from the 024 evaluator. 023-design §4 «One batched read»: every
   * course's tree, the rule layers of all their items and the doctor's facts
   * are loaded once, whatever the number of courses (or of their schools);
   * each course is then evaluated in memory.
   */
  private async courseReads(
    db: Handle,
    rows: readonly LearningCourseRow[],
    personId: string | null,
  ): Promise<LearningSchoolCourse[]> {
    if (rows.length === 0) return [];
    const partners = await publicPartnerNames(
      db,
      rows.flatMap((r) =>
        r.partnerOrganisationId ? [r.partnerOrganisationId] : [],
      ),
    );
    const { trees, layers } = await this.treesAndLayers(db, rows);
    const facts = personId
      ? await loadFactsOfCourses(db, personId, trees)
      : trees.map(() => []);
    const now = this.now();
    return trees.map((loaded, i) => {
      const { row } = loaded;
      const { evaluation } = evaluateLoaded({
        loaded,
        layers,
        facts: facts[i]!,
        now,
        guest: personId === null,
      });
      return {
        id: row.id,
        slug: row.slug,
        title: row.title,
        ...this.courseData(row, loaded.lessons.length, partners),
        state: personId ? courseProgress(loaded.model, evaluation) : null,
        nextLessonNumber: personId
          ? nextLessonNumber(loaded.model, evaluation)
          : null,
      };
    });
  }

  /** 023 EARS-7 — `PUT /v1/me/learning/schools/{schoolId}/interest` (idempotent). */
  registerSchoolInterest(
    personId: string,
    schoolId: string,
  ): Promise<LearningSchoolInterest> {
    return registerSchoolInterest(this.deps, personId, schoolId);
  }

  /** 023 EARS-7 — `DELETE /v1/me/learning/schools/{schoolId}/interest`. */
  withdrawSchoolInterest(
    personId: string,
    schoolId: string,
  ): Promise<LearningSchoolInterest> {
    return withdrawSchoolInterest(this.deps, personId, schoolId);
  }

  // ── Graduate reviews (023 EARS-18, EARS-20) ───────────────────────────────

  /** 023 EARS-20 — `GET /v1/learning/schools/{schoolSlug}/reviews`. */
  async schoolReviews(
    schoolSlug: string,
    cursor: string | null,
  ): Promise<LearningSchoolReviews> {
    const school = await schoolBySlug(this.deps.db, schoolSlug);
    if (!school || school.state !== "published") throw notFound("school");
    return schoolReviews(this.deps.db, school.id, cursor);
  }

  /**
   * 023 EARS-18 — `GET /v1/me/learning/schools/{schoolId}/reviews`: the
   * school's courses the doctor has done, each with the doctor's own review.
   */
  async ownReviews(
    personId: string,
    schoolId: string,
  ): Promise<LearningOwnReviews> {
    const db = this.deps.db;
    const school = await schoolById(db, schoolId);
    if (!school || school.state !== "published") throw notFound("school");
    const done = await this.doneCourses(db, personId, schoolId);
    const reviews = await ownReviews(
      db,
      personId,
      done.map((c) => c.id),
    );
    return {
      courses: done.map((c) => ({
        courseId: c.id,
        title: c.title,
        review: reviews.find((r) => r.courseId === c.id) ?? null,
      })),
    };
  }

  /** 023 EARS-18 — `PUT /v1/me/learning/courses/{courseId}/review`. */
  async sendReview(
    personId: string,
    courseId: string,
    review: SendLearningReviewRequest,
  ): Promise<LearningOwnReview> {
    return this.deps.transaction(async (tx) => {
      const course = await courseById(tx, courseId);
      const school = course && (await schoolById(tx, course.schoolId));
      if (course?.state !== "published" || school?.state !== "published")
        throw notFound("course");
      const e = await this.evaluate(tx, course, personId);
      if (courseProgress(e.loaded.model, e.evaluation) !== "done")
        throw new LearningServerError(
          "REVIEW_NOT_GRADUATE",
          "only a doctor who has done the course reviews it",
        );
      return storeReview(tx, personId, courseId, review, this.now());
    });
  }

  /** EARS-13 — `GET /v1/learning/courses/{courseSlug}/path`. */
  async path(
    courseSlug: string,
    personId: string | null,
  ): Promise<LearningCoursePath> {
    const course = await courseBySlug(this.deps.db, courseSlug);
    if (!course || course.state !== "published") throw notFound("course");
    const e = await this.evaluate(this.deps.db, course, personId);
    const facts = await this.kickerFacts(this.deps.db, e);
    const numbers = this.lessonNumbers(e);
    const reasons = await this.reasons(
      this.deps.db,
      e,
      personId,
      e.loaded.lessons.map((l) => l.id),
    );
    const testOuts = await this.pathTestOuts(this.deps.db, e, personId);
    const shown = e.loaded.model.modules.filter(
      (m) => !this.hidden(e, "module", m.id),
    );
    const lessonEvents = await this.lessonEvents(
      e,
      shown.flatMap((m) =>
        m.lessons
          .filter((l) => !this.hidden(e, "lesson", l.id))
          .map((l) => l.id),
      ),
    );
    const modules = shown.map((m) => {
      const row = e.loaded.modules.find((r) => r.id === m.id)!;
      const club = e.evaluation.clubs.get(m.id);
      return {
        id: m.id,
        title: m.title,
        position: row.position,
        state: this.stateOf(e, m.id),
        lessons: m.lessons
          .filter((l) => !this.hidden(e, "lesson", l.id))
          .map((l) => ({
            id: l.id,
            number: numbers.get(l.id)!,
            title: l.title,
            durationMin: l.steps.reduce((sum, s) => sum + s.durationMin, 0),
            stepCount: l.steps.length,
            state: this.stateOf(e, l.id),
            ...withReason(reasons.get(l.id)),
            ...testOuts(l.id),
            steps: l.steps
              .filter((s) => !this.hidden(e, "step", s.id))
              .map((s) => ({
                id: s.id,
                type: s.type,
                title: s.title,
                durationMin: s.durationMin,
                ...facts(s.id),
                state: this.stateOf(e, s.id),
                repeatAllowed: repeatAllowed(e.evaluator, s.id, personId),
              })),
            events: lessonEvents.get(l.id) ?? [],
          })),
        club: club ? { state: club } : null,
      };
    });
    const requiredEventsLeft = e.evaluator.requiredEventsLeft();
    const places = await coursePlaces(this.deps.db, course.schoolId);
    if (!places) throw notFound("course");
    const partners = await publicPartnerNames(
      this.deps.db,
      course.partnerOrganisationId ? [course.partnerOrganisationId] : [],
    );
    return {
      course: {
        id: course.id,
        slug: course.slug,
        title: course.title,
        state: this.stateOf(e, course.id),
        ...this.courseData(course, e.loaded.lessons.length, partners),
        // 023 EARS-11, EARS-13 — the 024 builder over resolved values; no preset name.
        rulesSummary: e.evaluator.rulesSummary(
          { kind: "course", id: course.id },
          course.documentKind,
        ),
      },
      direction: places.direction,
      school: places.school,
      author: await this.author(places.expert),
      signedIn: personId !== null,
      modules,
      document:
        course.documentKind === "none"
          ? null
          : { state: e.evaluation.document },
      ...(requiredEventsLeft > 0 ? { requiredEventsLeft } : {}),
      current: e.evaluation.current,
    };
  }

  /** EARS-15, EARS-17 — `GET /v1/learning/lessons/{lessonId}`; no step payload. */
  async lesson(
    lessonId: string,
    personId: string | null,
  ): Promise<LearningLessonRead> {
    const owner = await courseOfLesson(this.deps.db, lessonId);
    if (
      !owner ||
      owner.lesson.state !== "published" ||
      owner.course.state !== "published"
    )
      throw notFound("lesson");
    const e = await this.evaluate(this.deps.db, owner.course, personId);
    const model = e.evaluator.index.lessons.get(lessonId)?.lesson;
    if (!model) throw notFound("lesson");
    const facts = await this.kickerFacts(this.deps.db, e);
    // EARS-13 — what the path omits as hidden and locked is not served here either.
    if (
      this.hidden(e, "module", owner.module.id) ||
      this.hidden(e, "lesson", lessonId)
    )
      throw notFound("lesson");
    const steps = model.steps.filter((s) => !this.hidden(e, "step", s.id));
    return {
      course: {
        id: owner.course.id,
        slug: owner.course.slug,
        title: owner.course.title,
      },
      lesson: {
        id: lessonId,
        number: this.lessonNumbers(e).get(lessonId)!,
        title: owner.lesson.title,
        description: owner.lesson.description,
        teaser: owner.lesson.teaser,
        durationMin: model.steps.reduce((sum, s) => sum + s.durationMin, 0),
        stepCount: model.steps.length,
        state: this.stateOf(e, lessonId),
        ...withReason(
          (await this.reasons(this.deps.db, e, personId, [lessonId])).get(
            lessonId,
          ),
        ),
        completionSentence: e.evaluator.sentence({
          kind: "lesson",
          id: lessonId,
        }),
        // 023 EARS-21 — the first step the path shows, so a lesson link opens the step route.
        firstStepId: steps[0]?.id ?? null,
      },
      signedIn: personId !== null,
      steps: steps.map((s) => ({
        id: s.id,
        type: s.type,
        title: s.title,
        durationMin: s.durationMin,
        ...facts(s.id),
        state: this.stateOf(e, s.id),
        repeatAllowed: repeatAllowed(e.evaluator, s.id, personId),
        completionSentence: e.evaluator.sentence({ kind: "step", id: s.id }),
      })),
      events: (await this.lessonEvents(e, [lessonId])).get(lessonId) ?? [],
    };
  }

  /**
   * EARS-58 — the events of the lessons a read serves, in the staff's order.
   * One card read for all of them; an event without a card is not shown. A
   * required one also says how the doctor stands with it (EARS-64).
   */
  private async lessonEvents(
    e: Evaluated,
    lessonIds: string[],
  ): Promise<Map<string, LearningLessonEvent[]>> {
    const byLesson = new Map<string, LearningLessonEvent[]>();
    if (lessonIds.length === 0) return byLesson;
    const rows = await this.deps.db
      .select()
      .from(learningLessonEvents)
      .where(inArray(learningLessonEvents.lessonId, lessonIds))
      .orderBy(asc(learningLessonEvents.position));
    if (rows.length === 0) return byLesson;
    const requirements = e.loaded.requirements.filter((r) =>
      lessonIds.includes(r.lessonId),
    );
    const cards = await this.deps.eventCards.cardsByIds(
      [
        ...new Set([
          ...rows.map((r) => r.eventId),
          ...requirements.flatMap(metBy),
        ]),
      ],
      this.now(),
    );
    const marks = new Map(
      requirements.flatMap((r) => requirementMarks(e.evaluator, r, cards)),
    );
    for (const row of rows) {
      const card = cards.get(row.eventId);
      if (!card) continue;
      const list = byLesson.get(row.lessonId) ?? [];
      list.push({
        id: row.id,
        participation: row.participation,
        ...marks.get(row.id),
        card,
      });
      byLesson.set(row.lessonId, list);
    }
    return byLesson;
  }

  /**
   * EARS-15, EARS-16, EARS-18 — `GET /v1/me/learning/steps/{stepId}`: an
   * openable step's body for a signed-in doctor; a locked step is refused
   * with no content (the host refuses a guest with 401 before this).
   */
  async step(stepId: string, personId: string): Promise<LearningStepRead> {
    const owner = await this.publishedStep(this.deps.db, stepId);
    const e = await this.evaluate(this.deps.db, owner.course, personId);
    const state = this.stateOf(e, stepId);
    if (state.status === "locked") throw locked();
    const entry = e.evaluator.index.steps.get(stepId)!;
    const order = [...e.evaluator.index.steps.keys()];
    const nextId = order[order.indexOf(stepId) + 1] ?? null;
    const nextOpen =
      nextId !== null && this.stateOf(e, nextId).status !== "locked"
        ? nextId
        : null;
    return {
      courseSlug: owner.course.slug,
      lessonId: owner.lesson.id,
      reader: this.deps.readerOf(personId),
      step: {
        id: stepId,
        type: entry.step.type,
        title: entry.step.title,
        durationMin: entry.step.durationMin,
        ...(await this.kickerFacts(this.deps.db, e))(stepId),
        state,
        repeatAllowed: repeatAllowed(e.evaluator, stepId, personId),
        completionSentence: e.evaluator.sentence({ kind: "step", id: stepId }),
      },
      lessonCompletionSentence: e.evaluator.sentence({
        kind: "lesson",
        id: owner.lesson.id,
      }),
      body: await this.body(owner.step, e, personId),
      partner: await this.stepPartner(owner.step),
      lessonRating: await this.lessonRating(personId, owner.lesson.id),
      nextStepId: nextOpen,
    };
  }

  /** EARS-16 — a partner's step stays marked WHILE the organisation's name is not public, unnamed. */
  private async stepPartner(
    row: LearningStepRow,
  ): Promise<LearningStepPartner | null> {
    const id = row.partnerOrganisationId;
    if (!id) return null;
    const names = await publicPartnerNames(this.deps.db, [id]);
    return { name: names.get(id) ?? null };
  }

  private async lessonRating(
    personId: string,
    lessonId: string,
  ): Promise<number | null> {
    const [row] = await this.deps.db
      .select({ stars: learningLessonRatings.stars })
      .from(learningLessonRatings)
      .where(
        and(
          eq(learningLessonRatings.personId, personId),
          eq(learningLessonRatings.lessonId, lessonId),
        ),
      );
    return row?.stars ?? null;
  }

  // ── The lesson rating and the step feedback (EARS-23) ─────────────────────

  /** EARS-23 — one rating per doctor and lesson; a later one replaces it. */
  async rateLesson(
    personId: string,
    lessonId: string,
    { stars }: RateLearningLessonRequest,
  ): Promise<LearningLessonRating> {
    return this.deps.transaction(async (tx) => {
      const owner = await courseOfLesson(tx, lessonId);
      if (
        !owner ||
        owner.lesson.state !== "published" ||
        owner.course.state !== "published"
      )
        throw notFound("lesson");
      const e = await this.evaluate(tx, owner.course, personId);
      const steps = e.evaluator.index.lessons.get(lessonId)?.lesson.steps ?? [];
      if (steps.every((s) => this.stateOf(e, s.id).status === "locked"))
        throw locked();
      const at = this.now();
      await tx
        .insert(learningLessonRatings)
        .values({ personId, lessonId, stars, at })
        .onConflictDoUpdate({
          target: [
            learningLessonRatings.personId,
            learningLessonRatings.lessonId,
          ],
          set: { stars, at },
        });
      return { lessonId, stars, at: at.toISOString() };
    });
  }

  /**
   * EARS-23 — feedback on a partner's step; each send is a new row, at most
   * {@link LEARNING_FEEDBACK_DAILY_MAX} per doctor and step within 24 hours.
   * `once` lets the host answer a repeated send with its stored receipt.
   */
  async sendFeedback(
    personId: string,
    stepId: string,
    { text }: SendLearningFeedbackRequest,
    once: LearningFeedbackOnce = (_tx, store) => store(),
  ): Promise<LearningFeedbackReceipt> {
    return this.deps.transaction((tx) =>
      once(tx, () => this.storeFeedback(tx, personId, stepId, text)),
    );
  }

  private async storeFeedback(
    tx: LearningTx,
    personId: string,
    stepId: string,
    text: string,
  ): Promise<LearningFeedbackReceipt> {
    const owner = await this.publishedStep(tx, stepId);
    const e = await this.evaluate(tx, owner.course, personId);
    if (this.stateOf(e, stepId).status === "locked") throw locked();
    if (!owner.step.partnerOrganisationId)
      throw new LearningServerError(
        "LEARNING_FEEDBACK_NOT_TAKEN",
        "the step takes no feedback",
        [{ path: "stepId", message: "not a partner's material" }],
      );
    // Sends that arrive together are counted one after another.
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext(${`learning-feedback:${personId}:${stepId}`}))`,
    );
    const at = this.now();
    const sent = await tx.$count(
      learningFeedback,
      and(
        eq(learningFeedback.personId, personId),
        eq(learningFeedback.stepId, stepId),
        gt(learningFeedback.at, new Date(at.getTime() - FEEDBACK_WINDOW_MS)),
      ),
    );
    if (sent >= LEARNING_FEEDBACK_DAILY_MAX)
      throw new LearningServerError(
        "LEARNING_FEEDBACK_LIMIT_REACHED",
        "too much feedback on this step within 24 hours",
      );
    const [row] = await tx
      .insert(learningFeedback)
      .values({ personId, stepId, text, at })
      .returning({ id: learningFeedback.id });
    return { id: row!.id, stepId, at: at.toISOString() };
  }

  /** EARS-50 — a fresh viewer token per read for a Kinescope source only. */
  private drmToken(provider: string, embedRef: string): string | null {
    return provider === "kinescope"
      ? this.deps.video.drmAuthToken(embedRef)
      : null;
  }

  private async body(
    row: LearningStepRow,
    e: Evaluated,
    personId: string,
  ): Promise<LearningStepBody> {
    const step = e.evaluator.index.steps.get(row.id)!.step;
    if (step.type === "video") {
      // A published video always carries its provider source (EARS-4).
      if (!row.provider || !row.embedRef) throw notFound("step source");
      const duration = videoStepTargetSec(step, e.evaluator);
      return {
        type: "video",
        provider: row.provider,
        embedRef: row.embedRef,
        durationSec: duration,
        watchedPercent: Math.min(100, watchedPercent(step, e.evaluator)),
        positionSec: Math.min(e.evaluator.facts.maxPosition(step.id), duration),
        drmAuthToken: this.drmToken(row.provider, row.embedRef),
      };
    }
    if (step.type === "interactive-series") return this.seriesBody(step, e);
    if (step.type === "microlearning")
      return {
        type: "microlearning",
        cards: await Promise.all(
          microlearningCards(step).map(async (c) => ({
            cardId: c.cardId,
            title: c.title,
            text: c.text,
            image: c.image
              ? {
                  url: await this.deps.media.signedUrl(c.image.ref),
                  alt: c.image.alt,
                }
              : null,
            viewed: e.evaluator.facts.cardViewed(step.id, c.cardId),
          })),
        ),
      };
    if (step.type === "clinical-case")
      return {
        type: "clinical-case",
        stages: caseStages(step).map((s) => ({
          stageId: s.stageId,
          text: s.text,
          question: s.question
            ? {
                ...s.question,
                answerOptionId: caseAnswerOf(step, s, e.evaluator.facts),
              }
            : null,
        })),
        ended: e.evaluator.facts.caseEnded(step.id),
      };
    if (step.type === "download") {
      // A published download always carries its file (EARS-4); sign it per read.
      if (!row.mediaRef) throw notFound("step media");
      const mediaUrl = await this.deps.media.signedUrl(row.mediaRef);
      return {
        type: "download",
        mediaUrl,
        fileName: String(step.payload["fileName"] ?? ""),
        fileSizeBytes: row.mediaSizeBytes ?? 0,
        opened: e.evaluator.facts.opened(step.id),
      };
    }
    const questions = await loadQuestions(this.deps.db, row.id);
    const perAttempt = e.evaluator.setting("test.questions", step);
    const usage = await this.attemptUsage(this.deps.db, personId, row.id, e);
    const submitted = await this.deps.db
      .select({ data: learningFacts.data })
      .from(learningFacts)
      .where(
        and(
          eq(learningFacts.personId, personId),
          eq(learningFacts.stepId, row.id),
          eq(learningFacts.kind, "attempt-submitted"),
        ),
      )
      .orderBy(desc(learningFacts.recordedAt));
    const threshold = e.evaluator.setting("test.threshold", step);
    const attemptsLimit = e.evaluator.setting("test.attempts", step);
    const results = submitted.map(({ data }) => {
      const { score, passed } = data as { score?: number; passed?: boolean };
      return { score: Number(score ?? 0), passedThen: passed === true };
    });
    const lastScore = results[0]?.score ?? null;
    return {
      type: "test",
      testId: row.id,
      kind: isEntryTest(step) ? "entry" : "exit",
      questionCount: drawnPerAttempt(perAttempt, questions.length),
      threshold,
      counts: !isEntryTest(step) || entryTestCounts(step, e.evaluator),
      attempts: attemptsLimit === "unlimited" ? null : attemptsLimit,
      pauseMin: e.evaluator.setting("test.pauseMin", step),
      attemptsLeft: usage.attemptsLeft,
      lastResult:
        lastScore === null
          ? null
          : { score: lastScore, passed: lastScore >= threshold },
      everPassed: results.some((r) => r.passedThen || r.score >= threshold),
    };
  }

  /**
   * EARS-43 — a series step for the website and the app alike: every part
   * with its source, length and the doctor's progress, the choice, and each
   * option's expert read from the 012 registry now (the photo signed per read).
   */
  private async seriesBody(
    step: LearningStepModel,
    e: Evaluated,
  ): Promise<LearningStepBody> {
    const stored = LearningSeriesPayloadStoredSchema.safeParse(step.payload);
    if (!stored.success) throw notFound("step source");
    const payload = stored.data;
    const facts = e.evaluator.facts;
    const partRead = (raw: LearningSeriesPartStored) => {
      // A published series always carries every part's source (EARS-36).
      if (!raw.provider || !raw.embedRef || !raw.durationSec)
        throw notFound("step source");
      const part = { partId: raw.partId, durationSec: raw.durationSec };
      const target = seriesPartTargetSec(step, part, e.evaluator);
      return {
        partId: raw.partId,
        provider: raw.provider,
        embedRef: raw.embedRef,
        durationSec: target,
        positionSec: Math.min(facts.maxPosition(step.id, raw.partId), target),
        watchedPercent: Math.min(
          100,
          seriesPartWatchedPercent(step, part, e.evaluator),
        ),
        drmAuthToken: this.drmToken(raw.provider, raw.embedRef),
      };
    };
    const ids = [...new Set(payload.options.map((o) => o.expertId))];
    const rows =
      ids.length === 0
        ? []
        : await this.deps.db
            .select({
              id: experts.id,
              familyName: experts.familyName,
              givenName: experts.givenName,
              patronymic: experts.patronymic,
              photoKey: storageKeyOf(experts.photoFileId),
            })
            .from(experts)
            .where(and(inArray(experts.id, ids), expertPubliclyVisible));
    const byId = new Map(rows.map((r) => [r.id, r]));
    const expertOf = async (id: string) => {
      const r = byId.get(id);
      // An expert who is not public now — retired, restored but not yet
      // published again, or editorially removed — reads with neither name nor
      // photo: taking a person off the site covers the lessons too (012 EARS-13).
      const name = r ? expertDisplayName(r) : null;
      return {
        id,
        name,
        photo:
          name && r?.photoKey
            ? { url: await this.deps.media.signedUrl(r.photoKey), alt: name }
            : null,
      };
    };
    const options = [];
    for (const o of payload.options)
      options.push({
        ...partRead(o),
        approach: o.approach,
        chosen: facts.chosen(step.id, o.partId),
        expert: await expertOf(o.expertId),
      });
    return {
      type: "interactive-series",
      intro: partRead(payload.intro),
      choice: {
        heading: payload.choice.heading,
        prompt: payload.choice.prompt,
      },
      options,
      firstChosenPartId: facts.firstChosen(step.id),
      done: this.stateOf(e, step.id).status === "done",
    };
  }

  // ── Facts intake (EARS-10) ────────────────────────────────────────────────

  /** EARS-10 — validate, store append-only (a replay is a duplicate), re-evaluate, project. */
  async recordFact(
    personId: string,
    raw: RecordLearningFactRequest,
  ): Promise<RecordLearningFactResponse> {
    const fact = RecordLearningFactRequestSchema.parse(raw);
    if (fact.eventId.startsWith(SERVER_EVENT_PREFIX))
      throw new LearningServerError(
        "EVENT_ID_RESERVED",
        `event ids starting with «${SERVER_EVENT_PREFIX}» are the server's`,
        [{ path: "eventId", message: "reserved prefix" }],
      );
    let afterCommit: (() => Promise<void>) | null = null;
    const response = await this.deps.transaction(async (tx) => {
      const owner = await this.publishedStep(tx, fact.stepId);
      const def = elementType(owner.step.type);
      if (!def || !def.clientFacts.includes(fact.kind)) {
        throw new LearningServerError(
          "VALIDATION_FAILED",
          "this step does not take that progress",
          [
            {
              path: "kind",
              message: `a ${owner.step.type} step does not record «${fact.kind}»`,
            },
          ],
        );
      }
      // EARS-37 — a series fact names its part; no other type's fact does.
      const series = owner.step.type === "interactive-series";
      const partId =
        "partId" in fact.data
          ? (fact.data.partId as string | undefined)
          : undefined;
      if (!series && partId !== undefined)
        throw new LearningServerError(
          "VALIDATION_FAILED",
          "this step has no parts",
          [
            {
              path: "data.partId",
              message: "only a series step's progress names a part",
            },
          ],
        );
      if (series && partId === undefined)
        throw new LearningServerError(
          "VALIDATION_FAILED",
          "name the series part",
          [
            {
              path: "data.partId",
              message: "a series position names its part",
            },
          ],
        );
      await lockPersonCourse(tx, personId, owner.course.id);
      // EARS-10 — the screen was read for another doctor: its progress is not this one's.
      if (
        fact.reader !== undefined &&
        fact.reader !== this.deps.readerOf(personId)
      )
        throw new LearningServerError(
          "LEARNING_READER_CHANGED",
          "another person has signed in since this step was read",
        );
      const before = await this.evaluate(tx, owner.course, personId);
      if (this.stateOf(before, fact.stepId).status === "locked") throw locked();
      const stepModel = before.evaluator.index.steps.get(fact.stepId)!.step;
      // EARS-10 — a stored fact sent again is a duplicate even when staff have
      // since taken its card or stage out; the insert below answers it so.
      const [stored] = await tx
        .select({ id: learningFacts.id })
        .from(learningFacts)
        .where(
          and(
            eq(learningFacts.personId, personId),
            eq(learningFacts.eventId, fact.eventId),
          ),
        )
        .limit(1);
      if (!stored) assertStepFact(fact, stepModel, before.evaluator.facts);
      const seriesAt = series ? seriesPartOf(stepModel, partId!) : null;
      if (series) {
        if (!seriesAt) throw partInvalid("the part is not of this step");
        if (fact.kind === "branch-chosen" && seriesAt.intro)
          throw partInvalid("the intro is not an option to choose");
        if (
          fact.kind === "position" &&
          !seriesAt.intro &&
          !before.evaluator.facts.chosen(fact.stepId, partId!)
        )
          throw partInvalid(
            "choose the branch before reporting a position on it",
          );
      }
      const progressOf = (evaluator: typeof before.evaluator) => {
        if (seriesAt) {
          // EARS-37 — a series position answers with its part's progress; a choice with none.
          if (fact.kind !== "position") return null;
          const step = evaluator.index.steps.get(fact.stepId)!.step;
          const target = seriesPartTargetSec(step, seriesAt.part, evaluator);
          return {
            partId: seriesAt.part.partId,
            positionSec: Math.min(
              evaluator.facts.maxPosition(fact.stepId, seriesAt.part.partId),
              target,
            ),
            watchedPercent: Math.min(
              100,
              seriesPartWatchedPercent(step, seriesAt.part, evaluator),
            ),
          };
        }
        if (owner.step.type !== "video") return null;
        const step = evaluator.index.steps.get(fact.stepId)!.step;
        return {
          positionSec: Math.min(
            evaluator.facts.maxPosition(fact.stepId),
            videoStepTargetSec(step, evaluator),
          ),
          watchedPercent: Math.min(100, watchedPercent(step, evaluator)),
        };
      };
      // The server's clock is the fact's time; the client's is informational.
      const occurredAt = this.now();
      const data: Record<string, unknown> = fact.clientOccurredAt
        ? { clientOccurredAt: fact.clientOccurredAt }
        : {};
      if (partId !== undefined) data["partId"] = partId;
      if (fact.kind === "card-viewed" || fact.kind === "case-answered")
        Object.assign(data, fact.data);
      let held: boolean;
      if (fact.kind !== "position") {
        held = holdsFact(fact, stepModel, before.evaluator.facts);
      } else {
        const step = stepModel;
        // The allowance is anchored on the step's (a series: the part's) first accepted report.
        const [first] = await tx
          .select({ at: learningFacts.occurredAt })
          .from(learningFacts)
          .where(
            and(
              eq(learningFacts.personId, personId),
              eq(learningFacts.stepId, fact.stepId),
              eq(learningFacts.kind, "position"),
              partId !== undefined
                ? sql`${learningFacts.data}->>'partId' = ${partId}`
                : undefined,
            ),
          )
          .orderBy(asc(learningFacts.occurredAt))
          .limit(1);
        data["reportedSec"] = fact.data.positionSec;
        // The provider-reported media length is kept only when reported with
        // the end (mediaLengthAtEnd): a partial length never lowers the target.
        // It only shortens the target (videoTargetSec), never under half the
        // typed length; the clamp below still uses the typed length, and the
        // read caps the counted position at the target.
        const mediaSec = mediaLengthAtEnd(
          fact.data.positionSec,
          fact.data.mediaDurationSec,
        );
        if (mediaSec !== undefined) data["mediaDurationSec"] = mediaSec;
        const previousMaxSec = before.evaluator.facts.maxPosition(
          fact.stepId,
          partId,
        );
        const positionSec = clampReportedPosition({
          reportedSec: fact.data.positionSec,
          durationSec: seriesAt
            ? seriesAt.part.durationSec
            : videoDurationSec(step),
          previousMaxSec,
          sinceFirstSec: first
            ? (occurredAt.getTime() - first.at.getTime()) / 1000
            : null,
          maxPlaybackRate: before.evaluator.setting(
            "progress.maxPlaybackRate",
            step,
          ),
          slackSec: before.evaluator.setting("progress.slackSec", step),
        });
        data["positionSec"] = positionSec;
        // The first report is always new: it starts the time allowance.
        held = first !== undefined && positionSec <= previousMaxSec;
      }
      // EARS-21 — a step that may not be redone still takes the rest of a first
      // pass; only what the doctor already holds is not stored again. Not an
      // error: a done step is watched and read as before.
      if (!stored && held && !before.evaluator.redoable(fact.stepId))
        return {
          outcome: "not-recorded" as const,
          changed: [],
          progress: progressOf(before.evaluator),
        };
      const inserted = await tx
        .insert(learningFacts)
        .values({
          eventId: fact.eventId,
          personId,
          kind: fact.kind,
          stepId: fact.stepId,
          data,
          source: fact.source,
          occurredAt,
        })
        .onConflictDoNothing({
          target: [learningFacts.personId, learningFacts.eventId],
        })
        .returning({ id: learningFacts.id });
      if (inserted.length === 0)
        return {
          outcome: "duplicate" as const,
          changed: [],
          progress: progressOf(before.evaluator),
        };
      const after = await this.evaluate(tx, owner.course, personId);
      const projection = await project(this.deps, tx, {
        personId,
        evaluator: after.evaluator,
        evaluation: after.evaluation,
        cause: { kind: "fact", id: inserted[0]!.id },
        was: before.evaluation,
        at: this.now(),
        keep: keepWhilePending(tx, { loaded: after.loaded, personId }, () =>
          this.evaluate(tx, owner.course, personId),
        ),
      });
      afterCommit = projection.afterCommit;
      return {
        outcome: "recorded" as const,
        changed: projection.changed,
        progress: progressOf(after.evaluator),
      };
    });
    if (afterCommit) await (afterCommit as () => Promise<void>)();
    return response;
  }

  // ── Attempts (EARS-18) ────────────────────────────────────────────────────

  /**
   * How many attempts are left and when the next one opens, from the
   * SUBMITTED attempts. At most one attempt is open at a time and a start
   * returns it again, so an unsubmitted attempt never buys an extra try.
   */
  private async attemptUsage(
    db: Handle,
    personId: string,
    testId: string,
    e: Evaluated,
  ): Promise<{ attemptsLeft: number | null; nextAt: Date | null }> {
    const ref = { kind: "step" as const, id: testId };
    const limit = e.evaluator.setting("test.attempts", ref);
    const submitted = await db
      .select({ submittedAt: learningAttempts.submittedAt })
      .from(learningAttempts)
      .where(
        and(
          eq(learningAttempts.personId, personId),
          eq(learningAttempts.testId, testId),
          isNotNull(learningAttempts.submittedAt),
        ),
      );
    const lastAt =
      submitted
        .map((a) => a.submittedAt)
        .filter((at): at is Date => at !== null)
        .sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
    return {
      attemptsLeft:
        limit === "unlimited" ? null : Math.max(0, limit - submitted.length),
      nextAt: this.pauseEnd(lastAt, e.evaluator.setting("test.pauseMin", ref)),
    };
  }

  /** When a pause counted from `lastAt` ends; null = none runs now. */
  private pauseEnd(lastAt: Date | null, pauseMin: number): Date | null {
    if (!lastAt) return null;
    const opensAt = new Date(lastAt.getTime() + pauseMin * 60_000);
    return opensAt > this.now() ? opensAt : null;
  }

  /** EARS-18 — refused WHILE no attempt is left or the pause runs. */
  private async assertAttemptLeft(
    db: Handle,
    personId: string,
    testId: string,
    e: Evaluated,
  ): Promise<void> {
    const usage = await this.attemptUsage(db, personId, testId, e);
    if (usage.attemptsLeft === 0)
      throw new LearningServerError(
        "LEARNING_ATTEMPT_UNAVAILABLE",
        "no attempts are left",
      );
    if (usage.nextAt) throw paused(usage.nextAt);
  }

  /** EARS-18 — start an attempt: the resolved number of questions, no correct answers. */
  async startAttempt(
    personId: string,
    testId: string,
  ): Promise<LearningAttempt> {
    return this.deps.transaction(async (tx) => {
      const owner = await this.publishedStep(tx, testId);
      const [test] = await tx
        .select()
        .from(learningTests)
        .where(eq(learningTests.id, testId));
      if (!test) throw notFound("test");
      await lockPersonCourse(tx, personId, owner.course.id);
      const e = await this.evaluate(tx, owner.course, personId);
      if (this.stateOf(e, testId).status === "locked") throw locked();
      assertRedoable(e.evaluator, testId);
      return this.drawAttempt(
        tx,
        personId,
        { id: testId, at: { kind: "step", id: testId } },
        e,
        () => this.assertAttemptLeft(tx, personId, testId, e),
      );
    });
  }

  /**
   * EARS-18, EARS-20 — the doctor's open attempt on the test, or a new one:
   * the questions drawn and the served record stored. An open attempt whose
   * questions staff have replaced can be neither shown nor graded: it is deleted
   * and a new one drawn. The caller has checked that the test may be taken;
   * `assertNew` refuses a new attempt alone.
   */
  private async drawAttempt(
    tx: LearningTx,
    personId: string,
    test: AttemptTest,
    e: Evaluated,
    assertNew: () => Promise<void>,
  ): Promise<LearningAttempt> {
    const all = await loadQuestions(tx, test.id);
    // An open (unsubmitted) attempt is the doctor's current one: return it
    // with the questions it drew, never a fresh draw.
    const [open] = await tx
      .select()
      .from(learningAttempts)
      .where(
        and(
          eq(learningAttempts.personId, personId),
          eq(learningAttempts.testId, test.id),
          isNull(learningAttempts.submittedAt),
        ),
      )
      .limit(1);
    const byId = new Map(all.map((q) => [q.id, q]));
    if (open && !questionsReplaced(open, byId)) {
      const drawnIds = open.questionIds as string[];
      const presented = servedRecord(open.presented, drawnIds, byId);
      return this.toAttempt(open.id, test.id, presented, byId);
    }
    if (open)
      await tx.delete(learningAttempts).where(eq(learningAttempts.id, open.id));
    await assertNew();
    const perAttempt = e.evaluator.setting("test.questions", test.at);
    const drawn =
      perAttempt === "all" || perAttempt >= all.length
        ? all
        : shuffle(all).slice(0, perAttempt);
    // EARS-33 — fresh opaque ids for everything served, kept server-side.
    const random = this.random();
    const presented = drawn.map((q) => presentQuestion(q, random));
    const [attempt] = await tx
      .insert(learningAttempts)
      .values({
        personId,
        testId: test.id,
        questionIds: drawn.map((q) => q.id),
        presented,
        startedAt: this.now(),
      })
      .returning({ id: learningAttempts.id });
    return this.toAttempt(attempt!.id, test.id, presented, byId);
  }

  private random(): LearningRandom {
    return this.deps.random ?? CRYPTO_RANDOM;
  }

  /** EARS-33 — an attempt as the doctor sees it: the served record, no correct answers. */
  private async toAttempt(
    attemptId: string,
    testId: string,
    presented: LearningPresentedQuestion[],
    byId: Map<string, StoredQuestion>,
  ): Promise<LearningAttempt> {
    const questions: LearningAttemptQuestion[] = [];
    for (const p of presented) {
      const q = byId.get(p.questionId)!;
      let imageUrl: string | null = null;
      if (p.format === "image-choice") {
        if (!q.mediaRef) throw notFound("question image");
        imageUrl = await this.deps.media.signedUrl(q.mediaRef);
      }
      questions.push(serveQuestion(q, p, imageUrl));
    }
    return { attemptId, testId, questions };
  }

  /** The doctor's own attempt, locked and not submitted yet; under the person+course lock. */
  private async lockOpenAttempt(
    tx: LearningTx,
    attemptId: string,
  ): Promise<LearningAttemptRow> {
    const [attempt] = await tx
      .select()
      .from(learningAttempts)
      .where(eq(learningAttempts.id, attemptId))
      .for("update");
    if (!attempt) throw notFound("attempt");
    if (attempt.submittedAt)
      throw new LearningServerError(
        "INVALID_TRANSITION",
        "this attempt is already submitted",
      );
    return attempt;
  }

  /** The test of the doctor's own attempt, or 404. */
  private async testOfAttempt(
    db: Handle,
    personId: string,
    attemptId: string,
  ): Promise<string> {
    const [found] = await db
      .select({
        personId: learningAttempts.personId,
        testId: learningAttempts.testId,
      })
      .from(learningAttempts)
      .where(eq(learningAttempts.id, attemptId));
    if (!found || found.personId !== personId) throw notFound("attempt");
    return found.testId;
  }

  /** EARS-18 — grade on the server, store the attempt as a fact, re-evaluate and project. */
  async submitAttempt(
    personId: string,
    attemptId: string,
    input: SubmitLearningAttemptRequest,
  ): Promise<LearningAttemptResult> {
    let afterCommit: (() => Promise<void>) | null = null;
    const result = await this.deps.transaction(async (tx) => {
      const testId = await this.testOfAttempt(tx, personId, attemptId);
      const owner = await this.publishedStep(tx, testId);
      // The same lock order as start and facts: person+course, then the row.
      await lockPersonCourse(tx, personId, owner.course.id);
      const attempt = await this.lockOpenAttempt(tx, attemptId);
      // Re-check under the lock: the rules may have changed since the start.
      const current = await this.evaluate(tx, owner.course, personId);
      if (this.stateOf(current, testId).status === "locked") throw locked();
      assertRedoable(current.evaluator, testId);
      await this.assertAttemptLeft(tx, personId, testId, current);
      const graded = await this.gradeAttempt(
        tx,
        attempt,
        { id: testId, at: { kind: "step", id: testId } },
        input,
        current,
      );
      const { e, projection } = await this.projectFact(tx, {
        personId,
        course: owner.course,
        factId: graded.factId,
        was: current.evaluation,
        at: graded.at,
      });
      afterCommit = projection.afterCommit;
      const usage = await this.attemptUsage(tx, personId, testId, e);
      // EARS-19 — an entry test that does not count toward the lesson is
      // blind: the doctor sees the score only, so no per-question verdict,
      // answer, correct answer, explanation or corrective step is returned.
      // The stored fact keeps the answers and the score either way.
      const step = e.evaluator.index.steps.get(testId)!.step;
      const blind = isEntryTest(step) && !entryTestCounts(step, e.evaluator);
      return {
        blind,
        questions: blind ? [] : graded.questions,
        score: graded.score,
        threshold: graded.threshold,
        passed: graded.passed,
        attemptsLeft: usage.attemptsLeft,
        nextAt: usage.nextAt?.toISOString() ?? null,
        repeatAllowed: e.evaluator.redoable(testId),
        changed: projection.changed as LearningStatusChange[],
      };
    });
    if (afterCommit) await (afterCommit as () => Promise<void>)();
    return result;
  }

  /** Re-evaluate the course after a stored fact and project what it changed. */
  private async projectFact(
    tx: LearningTx,
    input: {
      personId: string;
      course: LearningCourseRow;
      factId: string;
      was: LearningEvaluation;
      at: Date;
    },
  ): Promise<{ e: Evaluated; projection: LearningProjection }> {
    const { personId, course, factId, was, at } = input;
    const e = await this.evaluate(tx, course, personId);
    const projection = await project(this.deps, tx, {
      personId,
      evaluator: e.evaluator,
      evaluation: e.evaluation,
      cause: { kind: "fact", id: factId },
      was,
      at,
      keep: keepWhilePending(tx, { loaded: e.loaded, personId }, () =>
        this.evaluate(tx, course, personId),
      ),
    });
    return { e, projection };
  }

  /**
   * EARS-18, EARS-19, EARS-20 — grade a locked open attempt against its served
   * record, close it and store its `attempt-submitted` fact. The caller has
   * checked under the lock that the test may be taken. An attempt whose
   * questions staff have replaced is refused ungraded; the next start draws a
   * new one. The fact of a step's test names the step; one of a test-out test,
   * its lesson and the test.
   */
  private async gradeAttempt(
    tx: LearningTx,
    attempt: LearningAttemptRow,
    test: AttemptTest,
    input: SubmitLearningAttemptRequest,
    current: Evaluated,
  ): Promise<GradedAttempt> {
    const questionIds = attempt.questionIds as string[];
    const byId = new Map(
      (await loadQuestions(tx, test.id))
        .filter((q) => questionIds.includes(q.id))
        .map((q) => [q.id, q]),
    );
    if (questionsReplaced(attempt, byId))
      throw new LearningServerError(
        "LEARNING_ATTEMPT_UNAVAILABLE",
        "the questions of this test have changed since the attempt started",
      );
    // EARS-33 — every id resolves through the served record (an attempt
    // started before the formats names stored option row ids directly).
    const presented = servedRecord(attempt.presented, questionIds, byId);
    const servedOf = new Map(presented.map((p) => [p.questionId, p]));
    const chosen = new Map<string, LearningAnswerValue>();
    const issues: { path: string; message: string }[] = [];
    input.answers.forEach((a, i) => {
      const { questionId, ...answer } = a;
      const p = servedOf.get(questionId);
      if (!p) {
        issues.push({
          path: `answers.${i}.questionId`,
          message: "this question is not in the attempt",
        });
        return;
      }
      if (chosen.has(questionId)) {
        issues.push({
          path: `answers.${i}.questionId`,
          message: "the question is answered twice",
        });
        return;
      }
      const bad = checkAnswer(p, answer);
      if (bad) {
        issues.push({
          path: `answers.${i}.${bad}`,
          message: `not an answer of this ${p.format} question`,
        });
        return;
      }
      chosen.set(questionId, answer);
    });
    if (issues.length > 0)
      throw new LearningServerError(
        "LEARNING_ANSWER_INVALID",
        "an answer does not fit its question",
        issues,
      );
    // EARS-19 — a corrective step is offered only while a doctor can open
    // it: a live step of a published lesson of this course (the doctor-view
    // tree). A step removed or left in a draft lesson after the test was
    // saved is not "a corrective step of the same course" any more.
    const readable = new Set(current.loaded.steps.map((s) => s.id));
    const questions: LearningAttemptResultQuestion[] = [];
    for (const p of presented) {
      const q = byId.get(p.questionId)!;
      const answer = chosen.get(p.questionId) ?? null;
      const right = gradeQuestion(q, p, answer);
      // EARS-34 — the result row shows an image-choice question's image.
      const image =
        p.format === "image-choice" && q.mediaRef
          ? {
              url: await this.deps.media.signedUrl(q.mediaRef),
              alt: q.mediaAlt ?? "",
            }
          : null;
      questions.push({
        questionId: p.questionId,
        format: p.format,
        right,
        answer,
        correctAnswer: correctAnswer(q, p),
        explanation: q.correctiveText ?? null,
        correctiveStepId:
          !right && q.correctiveStepId && readable.has(q.correctiveStepId)
            ? q.correctiveStepId
            : null,
        image,
      });
    }
    const correct = questions.filter((g) => g.right).length;
    const score =
      questionIds.length === 0
        ? 0
        : Math.round((correct / questionIds.length) * 100);
    const threshold = current.evaluator.setting("test.threshold", test.at);
    const passed = score >= threshold;
    const at = this.now();
    await tx
      .update(learningAttempts)
      .set({ submittedAt: at })
      .where(eq(learningAttempts.id, attempt.id));
    const [fact] = await tx
      .insert(learningFacts)
      .values({
        eventId: `${SERVER_EVENT_PREFIX}attempt:${attempt.id}`,
        personId: attempt.personId,
        kind: "attempt-submitted",
        ...(test.at.kind === "step"
          ? { stepId: test.at.id }
          : { itemRef: test.at.id }),
        data: {
          attemptId: attempt.id,
          ...(test.at.kind === "step" ? {} : { testId: test.id, threshold }),
          score,
          // EARS-23 — under the pass mark of this moment, which a rule change may move.
          passed,
          answers: input.answers.filter((a) =>
            questionIds.includes(a.questionId),
          ),
        },
        source: "system",
        occurredAt: at,
      })
      .returning({ id: learningFacts.id });
    return { questions, score, threshold, passed, at, factId: fact!.id };
  }

  // ── The test-out (EARS-20) ────────────────────────────────────────────────

  /** The published lesson with its test-out test, or 404. */
  private async testOutLesson(
    db: Handle,
    personId: string,
    lessonId: string,
    lock?: LearningTx,
  ) {
    const owner = await courseOfLesson(db, lessonId);
    if (
      !owner ||
      owner.lesson.state !== "published" ||
      owner.course.state !== "published"
    )
      throw notFound("lesson");
    if (lock) await lockPersonCourse(lock, personId, owner.course.id);
    const e = await this.evaluate(db, owner.course, personId);
    const at = e.evaluator.index.lessons.get(lessonId);
    if (!at) throw notFound("lesson");
    if (!at.lesson.testOut) throw notFound("test");
    const test: AttemptTest = {
      id: at.lesson.testOut.testId,
      at: { kind: "lesson", id: lessonId },
    };
    return { owner, e, lesson: at.lesson, test };
  }

  /** EARS-20 — the doctor's last submitted attempt on each lesson's test-out test. */
  private async lastTestOuts(
    db: Handle,
    personId: string,
    lessonIds: readonly string[],
  ): Promise<Map<string, LearningTestOutScore & { at: Date }>> {
    if (lessonIds.length === 0) return new Map();
    const rows = await db
      .selectDistinctOn([learningFacts.itemRef], {
        lessonId: learningFacts.itemRef,
        data: learningFacts.data,
        at: learningFacts.occurredAt,
      })
      .from(learningFacts)
      .where(
        and(
          eq(learningFacts.personId, personId),
          eq(learningFacts.kind, "attempt-submitted"),
          inArray(learningFacts.itemRef, [...lessonIds]),
        ),
      )
      .orderBy(learningFacts.itemRef, desc(learningFacts.occurredAt));
    return new Map(
      rows.map((r) => {
        const { score, threshold, passed } = r.data as LearningTestOutScore;
        return [r.lessonId!, { score, threshold, passed, at: r.at }];
      }),
    );
  }

  /** EARS-20 — when the pause after a failed attempt ends; `test.pause*` does not apply. */
  private testOutPauseEnd(
    e: Evaluated,
    lessonId: string,
    last: (LearningTestOutScore & { at: Date }) | undefined,
  ): Date | null {
    return last && !last.passed
      ? this.pauseEnd(
          last.at,
          e.evaluator.setting("testOut.pauseMin", {
            kind: "lesson",
            id: lessonId,
          }),
        )
      : null;
  }

  /** What one attempt on the lesson's test-out test takes, and how the last one went. */
  private testOutFacts(
    e: Evaluated,
    lessonId: string,
    last: (LearningTestOutScore & { at: Date }) | undefined,
  ): LearningPathTestOut {
    const ref = { kind: "lesson" as const, id: lessonId };
    const { testOut } = e.evaluator.index.lessons.get(lessonId)!.lesson;
    return {
      questionCount: drawnPerAttempt(
        e.evaluator.setting("test.questions", ref),
        testOut?.questionCount ?? 0,
      ),
      threshold: e.evaluator.setting("test.threshold", ref),
      nextAt: this.testOutPauseEnd(e, lessonId, last)?.toISOString() ?? null,
      lastResult: last
        ? { score: last.score, threshold: last.threshold, passed: last.passed }
        : null,
    };
  }

  /** The lessons before `lessonId` with a step among the credited items, in path order. */
  private creditedLessons(
    e: Evaluated,
    lessonId: string,
    credited: readonly string[],
  ): LearningLessonRef[] {
    const ids = new Set(credited);
    return [...e.evaluator.index.lessons.values()]
      .filter(
        ({ lesson }) =>
          lesson.id !== lessonId && lesson.steps.some((s) => ids.has(s.id)),
      )
      .map(({ lesson }) => this.lessonRef(e, lesson.id));
  }

  private lessonRef(e: Evaluated, lessonId: string): LearningLessonRef {
    return {
      id: lessonId,
      number: this.lessonNumbers(e).get(lessonId)!,
      title: e.evaluator.index.lessons.get(lessonId)!.lesson.title,
    };
  }

  /** The doctor's place on the path, or null when no step is open. */
  private position(e: Evaluated): LearningPathPosition | null {
    const { current } = e.evaluation;
    if (!current) return null;
    const { step, lesson } = e.evaluator.index.steps.get(current.stepId)!;
    return {
      lesson: this.lessonRef(e, lesson.id),
      step: {
        id: step.id,
        number: lesson.steps.indexOf(step) + 1,
        title: step.title,
      },
    };
  }

  /**
   * EARS-20 — what the path shows of the test-out on each lesson: the test on a
   * reachable one, the result on one passed by it.
   */
  private async pathTestOuts(
    db: Handle,
    e: Evaluated,
    personId: string | null,
  ): Promise<
    (lessonId: string) => {
      testOut?: LearningPathTestOut;
      testedOut?: LearningPathTestedOut;
    }
  > {
    const reachable = [...e.evaluator.index.lessons.keys()].filter(
      (id) => this.stateOf(e, id).status === "test-out-reachable",
    );
    const last = personId
      ? await this.lastTestOuts(db, personId, reachable)
      : new Map<string, never>();
    return (lessonId) => {
      if (reachable.includes(lessonId))
        return {
          testOut: this.testOutFacts(e, lessonId, last.get(lessonId)),
        };
      const pass = e.evaluator.facts.testOutOf(lessonId);
      if (!pass) return {};
      return {
        testedOut: {
          score: pass.score ?? 0,
          threshold: pass.threshold ?? 0,
          creditedLessons: this.creditedLessons(
            e,
            lessonId,
            pass.credited ?? [],
          ),
        },
      };
    };
  }

  /** EARS-20 — `GET /v1/me/learning/test-outs/{lessonId}`: the test before an attempt. */
  async testOut(
    personId: string,
    lessonId: string,
  ): Promise<LearningTestOutRead> {
    const { db } = this.deps;
    const { owner, e } = await this.testOutLesson(db, personId, lessonId);
    // EARS-13 — what the path omits as hidden and locked is not served here either.
    if (
      this.hidden(e, "module", owner.module.id) ||
      this.hidden(e, "lesson", lessonId)
    )
      throw notFound("lesson");
    const last = (await this.lastTestOuts(db, personId, [lessonId])).get(
      lessonId,
    );
    return {
      course: {
        id: owner.course.id,
        slug: owner.course.slug,
        title: owner.course.title,
      },
      module: {
        id: owner.module.id,
        position: owner.module.position,
        title: owner.module.title,
      },
      lesson: {
        ...this.lessonRef(e, lessonId),
        state: this.stateOf(e, lessonId),
      },
      ...this.testOutFacts(e, lessonId, last),
      pauseMin: e.evaluator.setting("testOut.pauseMin", {
        kind: "lesson",
        id: lessonId,
      }),
      current: this.position(e),
    };
  }

  /** EARS-20 — refused WHILE the pause after a failed attempt runs. */
  private async assertNotPaused(
    tx: LearningTx,
    personId: string,
    lessonId: string,
    e: Evaluated,
  ): Promise<void> {
    const last = (await this.lastTestOuts(tx, personId, [lessonId])).get(
      lessonId,
    );
    const nextAt = this.testOutPauseEnd(e, lessonId, last);
    if (nextAt) throw paused(nextAt);
  }

  /** EARS-20 — start an attempt on a reachable lesson's test-out test. */
  async startTestOut(
    personId: string,
    lessonId: string,
  ): Promise<LearningAttempt> {
    return this.deps.transaction(async (tx) => {
      const { e, test } = await this.testOutLesson(tx, personId, lessonId, tx);
      if (this.stateOf(e, lessonId).status !== "test-out-reachable")
        throw locked();
      return this.drawAttempt(tx, personId, test, e, () =>
        this.assertNotPaused(tx, personId, lessonId, e),
      );
    });
  }

  /**
   * EARS-20 — grade the attempt. A pass stores, in the same transaction, the
   * `test-out-passed` fact with the snapshot of what it credits; a fail changes
   * nothing on the path and starts the pause.
   */
  async submitTestOut(
    personId: string,
    lessonId: string,
    attemptId: string,
    input: SubmitLearningAttemptRequest,
  ): Promise<LearningTestOutResult> {
    let afterCommit: (() => Promise<void>) | null = null;
    const result = await this.deps.transaction(async (tx) => {
      const testId = await this.testOfAttempt(tx, personId, attemptId);
      const {
        owner,
        e: before,
        test,
      } = await this.testOutLesson(tx, personId, lessonId, tx);
      if (testId !== test.id) throw notFound("attempt");
      const attempt = await this.lockOpenAttempt(tx, attemptId);
      if (this.stateOf(before, lessonId).status !== "test-out-reachable")
        throw locked();
      await this.assertNotPaused(tx, personId, lessonId, before);
      const graded = await this.gradeAttempt(tx, attempt, test, input, before);
      const { score, threshold, passed, at } = graded;
      const credited = passed ? before.evaluator.testOutCredit(lessonId) : [];
      let { factId } = graded;
      if (passed) {
        const [fact] = await tx
          .insert(learningFacts)
          .values({
            eventId: `${SERVER_EVENT_PREFIX}test-out:${attemptId}`,
            personId,
            kind: "test-out-passed",
            itemRef: lessonId,
            data: { testId, attemptId, score, threshold, credited },
            source: "system",
            occurredAt: at,
          })
          .returning({ id: learningFacts.id });
        factId = fact!.id;
      }
      const { e, projection } = await this.projectFact(tx, {
        personId,
        course: owner.course,
        factId,
        was: before.evaluation,
        at,
      });
      afterCommit = projection.afterCommit;
      return {
        questions: graded.questions,
        score,
        threshold,
        passed,
        lesson: this.lessonRef(e, lessonId),
        creditedLessons: this.creditedLessons(e, lessonId, credited),
        nextAt:
          this.testOutPauseEnd(e, lessonId, {
            score,
            threshold,
            passed,
            at,
          })?.toISOString() ?? null,
        current: this.position(e),
        changed: projection.changed as LearningStatusChange[],
      };
    });
    if (afterCommit) await (afterCommit as () => Promise<void>)();
    return result;
  }
}

/** The server's crypto source for served ids and shuffles (EARS-33). */
const CRYPTO_RANDOM: LearningRandom = {
  id: () => randomUUID(),
  int: (maxExclusive) => randomInt(maxExclusive),
};

/**
 * EARS-33 — an attempt's served record, in served order. An attempt started
 * before the formats (`presented` NULL) drew only `choice` questions whose
 * answers name the stored option row ids: each option stands for itself.
 */
function servedRecord(
  stored: unknown,
  questionIds: readonly string[],
  byId: Map<string, StoredQuestion>,
): LearningPresentedQuestion[] {
  if (stored != null) return stored as LearningPresentedQuestion[];
  return questionIds.flatMap((id) => {
    const q = byId.get(id);
    return q ? [legacyPresented(q)] : [];
  });
}

function shuffle<T>(items: readonly T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/** EARS-24 — the optional `statusReason` field, absent when there is none. */
function withReason(reason: LearningStatusReason | undefined): {
  statusReason?: LearningStatusReason;
} {
  return reason ? { statusReason: reason } : {};
}
