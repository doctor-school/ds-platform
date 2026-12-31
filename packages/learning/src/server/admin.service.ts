import { randomUUID } from "node:crypto";
import {
  auditLedger,
  claimDirections,
  claimExperts,
  claimOrganisations,
  eventKinds,
  events,
  learningCourses,
  learningFacts,
  learningLessonEvents,
  learningLessons,
  learningModules,
  learningOptions,
  learningPresets,
  learningQuestionItems,
  learningQuestionPairs,
  learningQuestions,
  learningRuleLayers,
  learningSchools,
  learningFeedback,
  learningSteps,
  learningTests,
  projects,
  users,
  type LearningCourseRow,
  type LearningLessonRow,
  type LearningModuleRow,
  type LearningSchoolRow,
  type LearningStepRow,
} from "@ds/db";
import { latestVideoUploads, type VideoTargetKey } from "./video.js";
import {
  isPublicCancelled,
  LEARNING_LESSON_EVENT_REFUSALS,
  taxonomyETag,
  type CreateLearningCourseRequest,
  type CreateLearningLessonRequest,
  type CreateLearningModuleRequest,
  type CreateLearningSchoolRequest,
  type CreateLearningStepRequest,
  type LearningCourseAdmin,
  type LearningCourseComposition,
  type LearningCourseStepChoice,
  type LearningEarnedProgress,
  type LearningElementType,
  type LearningFeedbackList,
  type LearningFeedbackListQuery,
  type LearningMentoringRequestList,
  type LearningReviewAdmin,
  type LearningReviewList,
  type LearningReviewListQuery,
  type LearningLessonAdmin,
  type LearningLessonEventAdmin,
  type LearningEventParticipation,
  type LearningLessonEventHiddenReason,
  type LearningLessonEventMark,
  type LearningModuleAdmin,
  type LearningModuleClubEvent,
  type LearningPreset,
  type LearningRuleChangePreview,
  type LearningSchoolAdmin,
  type LearningScopeKind,
  type LearningScopeRules,
  type LearningSettingValues,
  type LearningStepAdmin,
  type LearningVideoUpload,
  type LearningLessonTestKind,
  type LearningTestOutInput,
  type LearningTestQuestionAdmin,
  type LearningTestQuestionInput,
  type UpdateLearningCourseRequest,
  type UpdateLearningLessonRequest,
  type UpdateLearningModuleRequest,
  type UpdateLearningSchoolRequest,
  type UpdateLearningStepRequest,
  LEARNING_SCHOOL_DIRECTION_RETIRED,
  LEARNING_SCHOOL_EXPERT_TAKEN,
  LEARNING_SETTING_KEYS,
  LearningTestOutInputSchema,
  LearningTestPayloadSchema,
  LearningSeriesPayloadStoredSchema,
  type LearningCasePayloadInput,
  type LearningCasePayloadStored,
  type LearningMicrolearningCardAdmin,
  type LearningMicrolearningPayloadInput,
  type LearningMicrolearningPayloadStored,
  SetLearningSeriesPartSourceRequestSchema,
  SetLearningStepSourceRequestSchema,
  type LearningSeriesPayloadInput,
  type LearningSeriesPayloadStored,
  type SetLearningSeriesPartSourceRequest,
  STREAM_PROVIDER_HAS_PARENT_API,
  type SetLearningStepSourceRequest,
  type LearningRulesAuthority,
} from "@ds/schemas";
import type { LearningSchoolAdminDetail } from "@ds/schemas";
import {
  and,
  asc,
  count,
  desc,
  eq,
  inArray,
  isNull,
  max,
  ne,
  sql,
} from "drizzle-orm";
import {
  caseStages,
  elementType,
  microlearningCards,
  type LearningMediaDef,
} from "../catalog/element-types.js";
import {
  formatOf,
  QUESTION_IMAGE,
  questionFormat,
} from "../catalog/question-formats.js";
import {
  LEARNING_PLATFORM_SCOPE_ID,
  type LearningScopePath,
} from "../model.js";
import { changedSettings, decidesCompletion } from "../rules/changed.js";
import { applyPresetValues } from "../rules/resolver.js";
import {
  activeInterestCount,
  claimSchoolOpenedNotices,
  claimSchoolRepublishedNotices,
} from "./school-interest.js";
import { moderateReview, reviewsInState } from "./reviews.js";
import { mentoringRequestsOfSchool } from "./mentoring.js";
import {
  EMPTY_RULE_SCOPE,
  publishRequirements,
  type LearningSeriesExpertFacts,
  validateSettingValues,
  validateStepPayload,
  type LearningRuleScope,
} from "../rules/validate.js";
import {
  fieldError,
  LearningServerError,
  type LearningDb,
  type LearningServerDeps,
  type LearningTx,
} from "./deps.js";
import type { LearningSchoolOpenedNotice } from "./deps.js";
import {
  type LearningAfterCommit,
  LearningAttendanceProducer,
  lockCourseAttendance,
  lockEventsExclusive,
} from "./attendance.js";
import {
  courseById,
  courseOfLesson,
  courseOfModule,
  courseOfStep,
  loadCourseTree,
  loadLayersFor,
  loadQuestions,
  requirementsInForce,
  schoolById,
  scopesOf,
  toStepModel,
} from "./repository.js";
import {
  changesRequirement,
  planLessonEventChange,
  requirementActions,
  type LessonEventChange,
} from "./lesson-event-change.js";
import {
  lessonEventRows,
  requirementsOf,
  requirementsRecord,
  type LessonEventRow,
} from "./required-events.js";
import {
  keepRepublishedCompletion,
  previewRuleChange,
  governedCoursesUnder,
  finishRuleChange,
  recordFirstPublish,
  recordRuleChange,
  type LearningRuleChangeOf,
} from "./rule-change.js";

/**
 * EARS-31 — how a save on a published course treats earned completion
 * (owner D16: «keep» unless the author chose otherwise) and who made it.
 */
/** EARS-30 — who may change a scope's rules. */
export type { LearningRulesAuthority };

export interface LearningRuleChangeInput {
  earnedProgress: LearningEarnedProgress;
  actorSub: string | null;
  /**
   * EARS-30 — refuses (throws) a caller without the authority the scope
   * needs. Called inside the saving transaction once the scope's courses are
   * locked, so a publish and a rules save cannot race past it.
   */
  authorize?: (needed: LearningRulesAuthority) => void;
}

/** EARS-56, EARS-63 — how an event of a lesson counts and what it stands in for. */
export interface LessonEventParticipationInput {
  participation: LearningEventParticipation;
  substituteForId: string | null;
}

/** EARS-65 — the `audit_ledger` type of a participation recorded by hand. */
export const LESSON_EVENT_MARKED_AUDIT_TYPE =
  "learning.event_participation_marked";

const DEFAULT_RULE_CHANGE: LearningRuleChangeInput = {
  earnedProgress: "keep",
  actorSub: null,
};

const toPreset = (r: typeof learningPresets.$inferSelect): LearningPreset => ({
  id: r.id,
  name: r.name,
  values: r.values as LearningSettingValues,
  version: r.version,
});

// 024 EARS-1, EARS-2, EARS-4, EARS-9, EARS-28, EARS-29 — the admin commands
// over the structure and the rule layers. Framework-free: the host
// (`apps/api/src/learning`) owns the admin session, CSRF, the idempotency
// record and `If-Match` parsing; every command takes the version the caller
// read and, through `complete`, lets the host store the exact response inside
// the command's own transaction (the 012 idempotency convention).

/** What a command answers; the host stores it for an idempotent replay. */
export interface LearningCommandResult<T> {
  status: 200 | 201 | 202;
  body: T;
  etag: string;
  location?: string;
}

/** The host hook that fences the idempotency record inside the command's transaction. */
export type LearningComplete = (
  tx: LearningTx,
  result: LearningCommandResult<unknown>,
) => Promise<void>;

const STALE = "the item changed since it was read; reload and retry";

const noComplete: LearningComplete = async () => {};

function stale(): LearningServerError {
  return new LearningServerError("PRECONDITION_FAILED", STALE);
}

function notFound(what: string): LearningServerError {
  return new LearningServerError("NOT_FOUND", `${what} not found`);
}

/**
 * EARS-4 — a published lesson is whole and on doctors' paths: its steps take
 * no write (add, change, re-source, re-file, remove, reorder) until it is
 * unpublished, so the publish gate cannot be bypassed and no doctor's earned
 * completion turns un-done under them.
 */
const PUBLISHED_READ_ONLY =
  "the lesson is published; unpublish it to change its steps";

const SERIES = "interactive-series";

type LearningMicrolearningCardStored =
  LearningMicrolearningPayloadStored["cards"][number];

/** EARS-35 — a new series part: a server-generated id, no source yet. */
const newSeriesPart = () => ({
  partId: randomUUID(),
  provider: null,
  embedRef: null,
  durationSec: null,
});

/**
 * EARS-35 — a series write merged over the stored parts: a named part id must
 * be the stored one of the same role (else a field error, nothing written), a
 * part without one is new, and each kept part keeps its source. Returns the
 * stored payload, the removed options' part ids and how many options are new.
 */
function mergeSeriesPayload(
  input: LearningSeriesPayloadInput,
  current: LearningSeriesPayloadStored | null,
): { payload: LearningSeriesPayloadStored; removed: string[]; added: number } {
  const issues: { path: string; message: string }[] = [];
  const foreign = "not a part of this step";
  if (
    input.intro.partId !== undefined &&
    input.intro.partId !== current?.intro.partId
  )
    issues.push({ path: "payload.intro.partId", message: foreign });
  const stored = new Map(current?.options.map((o) => [o.partId, o]) ?? []);
  let added = 0;
  const options = input.options.map((o, i) => {
    if (o.partId === undefined) {
      added += 1;
      return { ...newSeriesPart(), expertId: o.expertId, approach: o.approach };
    }
    const kept = stored.get(o.partId);
    if (!kept)
      issues.push({ path: `payload.options.${i}.partId`, message: foreign });
    return {
      ...(kept ?? newSeriesPart()),
      expertId: o.expertId,
      approach: o.approach,
    };
  });
  if (issues.length > 0)
    throw new LearningServerError(
      "VALIDATION_FAILED",
      "the step is refused",
      issues,
    );
  const named = new Set(input.options.map((o) => o.partId));
  return {
    payload: {
      intro: current?.intro ?? newSeriesPart(),
      choice: input.choice,
      options,
    },
    removed: [...stored.keys()].filter((id) => !named.has(id)),
    added,
  };
}

function refuseForeignIds(issues: { path: string; message: string }[]): void {
  if (issues.length > 0)
    throw new LearningServerError(
      "VALIDATION_FAILED",
      "the step is refused",
      issues,
    );
}

const storedCards = (payload: unknown): LearningMicrolearningCardStored[] =>
  microlearningCards({ payload: (payload ?? {}) as Record<string, unknown> });

/**
 * EARS-2 — a cards write merged over the stored ones: a named card keeps its
 * id and illustration (a foreign id is a field error, nothing written), one
 * without an id is new. Returns the removed cards' illustrations too.
 */
function mergeCards(
  input: LearningMicrolearningPayloadInput,
  current: readonly LearningMicrolearningCardStored[],
): { payload: LearningMicrolearningPayloadStored; released: string[] } {
  const stored = new Map(current.map((c) => [c.cardId, c]));
  refuseForeignIds(
    input.cards.flatMap((c, i) =>
      c.cardId !== undefined && !stored.has(c.cardId)
        ? [
            {
              path: `payload.cards.${i}.cardId`,
              message: "not a card of this step",
            },
          ]
        : [],
    ),
  );
  const named = new Set(input.cards.map((c) => c.cardId));
  return {
    payload: {
      cards: input.cards.map((c) => ({
        cardId: c.cardId ?? randomUUID(),
        title: c.title,
        text: c.text,
        image: (c.cardId && stored.get(c.cardId)?.image) || null,
      })),
    },
    released: current.flatMap((c) =>
      c.image && !named.has(c.cardId) ? [c.image.ref] : [],
    ),
  };
}

/**
 * EARS-2 — a case write merged over the stored one: stage and option ids are
 * the server's, so a doctor's answer stays on the option it was given to; a
 * named id must be a stored one (an option's: of that same stage).
 */
function mergeCase(
  input: LearningCasePayloadInput,
  current: unknown,
): LearningCasePayloadStored {
  const stored = new Map(
    caseStages({ payload: (current ?? {}) as Record<string, unknown> }).map(
      (s) => [
        s.stageId,
        new Set(s.question?.options.map((o) => o.optionId) ?? []),
      ],
    ),
  );
  refuseForeignIds(
    input.stages.flatMap((s, i) => {
      if (s.stageId !== undefined && !stored.has(s.stageId))
        return [
          {
            path: `payload.stages.${i}.stageId`,
            message: "not a stage of this step",
          },
        ];
      const options = s.stageId ? stored.get(s.stageId) : undefined;
      return (s.question?.options ?? []).flatMap((o, oi) =>
        o.optionId !== undefined && !options?.has(o.optionId)
          ? [
              {
                path: `payload.stages.${i}.question.options.${oi}.optionId`,
                message: "not an option of this stage",
              },
            ]
          : [],
      );
    }),
  );
  return {
    stages: input.stages.map((s) => ({
      stageId: s.stageId ?? randomUUID(),
      text: s.text,
      question: s.question
        ? {
            prompt: s.question.prompt,
            options: s.question.options.map((o) => ({
              optionId: o.optionId ?? randomUUID(),
              label: o.label,
            })),
          }
        : null,
    })),
  };
}

/** The host hook that queues a released object's cleanup inside the command's transaction. */
export type LearningMediaReleased = (
  tx: LearningTx,
  objectKey: string,
) => Promise<void>;

/**
 * EARS-35 — a series option's expert must be a published, non-retired,
 * non-removed registry row. On a published lesson (`live`) an option switched
 * to another expert also needs that expert's photo: the live lesson always
 * meets EARS-36, and the refusal names the expert.
 */
async function assertSeriesExperts(
  tx: LearningTx,
  options: readonly { expertId: string }[],
  live: { before: readonly { expertId: string }[] } | null = null,
): Promise<void> {
  // Claimed, not read: a retire of one of them being confirmed at the same time
  // either sees this option or is seen here (012-design §3.1).
  const rows = await claimExperts(
    tx,
    options.map((o) => o.expertId),
  );
  const byId = new Map(rows.map((r) => [r.id, r]));
  const usable = (r: (typeof rows)[number] | undefined) =>
    r !== undefined &&
    r.status === "published" &&
    !r.deletedAt &&
    !r.contentRemovedAt;
  const kept = new Set(live?.before.map((o) => o.expertId) ?? []);
  const issues = options.flatMap((o, i) => {
    const r = byId.get(o.expertId);
    const path = `payload.options.${i}.expertId`;
    if (
      live &&
      !kept.has(o.expertId) &&
      r &&
      !(usable(r) && r.photoFileId !== null)
    ) {
      const name =
        [r.familyName, r.givenName, r.patronymic].filter(Boolean).join(" ") ||
        r.id;
      return [
        {
          path,
          message: `the lesson is published; ${name} is not publishable (published, not retired, with a photo)`,
        },
      ];
    }
    return usable(r)
      ? []
      : [{ path, message: "name a published expert of the registry" }];
  });
  if (issues.length > 0)
    throw new LearningServerError(
      "VALIDATION_FAILED",
      "the step is refused",
      issues,
    );
}

/** EARS-36 — the registry facts of the experts a lesson's series options name. */
async function seriesExpertFacts(
  tx: LearningTx,
  steps: readonly LearningStepRow[],
): Promise<Map<string, LearningSeriesExpertFacts>> {
  const ids = new Set<string>();
  for (const s of steps) {
    if (s.type !== SERIES) continue;
    const options = (s.payload as { options?: { expertId?: unknown }[] })
      .options;
    for (const o of options ?? [])
      if (typeof o.expertId === "string") ids.add(o.expertId);
  }
  // Claimed for the same reason as in `assertSeriesExperts`.
  const rows = await claimExperts(tx, [...ids]);
  return new Map(
    rows.map((r) => [
      r.id,
      {
        publishable:
          r.status === "published" && !r.deletedAt && !r.contentRemovedAt,
        hasPhoto: r.photoFileId !== null,
      },
    ]),
  );
}

/** A uniqueness violation (Postgres 23505) by constraint name, if any. */
function uniqueViolation(err: unknown): string | null {
  let e: unknown = err;
  for (let i = 0; i < 4 && e && typeof e === "object"; i++) {
    const o = e as { code?: string; constraint?: string; cause?: unknown };
    if (o.code === "23505") return o.constraint ?? "";
    e = o.cause;
  }
  return null;
}

const toSchool = (r: LearningSchoolRow): LearningSchoolAdmin => ({
  id: r.id,
  directionId: r.directionId,
  leadExpertId: r.leadExpertId,
  projectId: r.projectId,
  slug: r.slug,
  title: r.title,
  state: r.state,
  description: r.description,
  facts: r.facts,
  soonNote: r.soonNote,
  communityUrl: r.communityUrl,
  mentoringOffer: r.mentoringOffer,
  internshipOffer: r.internshipOffer,
  version: r.version,
});

const toCourse = (r: LearningCourseRow): LearningCourseAdmin => ({
  id: r.id,
  schoolId: r.schoolId,
  projectId: r.projectId,
  slug: r.slug,
  title: r.title,
  state: r.state,
  description: r.description,
  academicHours: r.academicHours,
  documentKind: r.documentKind,
  documentPrerequisites: r.documentPrerequisites,
  partnerOrganisationId: r.partnerOrganisationId,
  position: r.position,
  version: r.version,
});

const toModule = (
  r: LearningModuleRow,
  clubs: ReadonlyMap<string, LearningModuleClubEvent>,
): LearningModuleAdmin => ({
  id: r.id,
  courseId: r.courseId,
  position: r.position,
  title: r.title,
  clubEventId: r.clubEventId,
  clubEvent: r.clubEventId ? (clubs.get(r.clubEventId) ?? null) : null,
  version: r.version,
});

/** 023 EARS-1 — the modules' club events (title, start, removed) for the admin read. */
async function clubEventsOf(
  tx: LearningTx | LearningDb,
  modules: readonly LearningModuleRow[],
): Promise<Map<string, LearningModuleClubEvent>> {
  const ids = [
    ...new Set(modules.flatMap((m) => (m.clubEventId ? [m.clubEventId] : []))),
  ];
  if (ids.length === 0) return new Map();
  const rows = await tx
    .select({
      id: events.id,
      title: events.title,
      startsAt: events.startsAt,
      format: events.participationFormat,
      venueTimeZone: events.venueTimeZone,
      deletedAt: events.deletedAt,
    })
    .from(events)
    .where(inArray(events.id, ids));
  return new Map(
    rows.map((e) => [
      e.id,
      {
        id: e.id,
        title: e.title,
        startsAt: e.startsAt.toISOString(),
        format: e.format,
        venueTimeZone: e.venueTimeZone,
        removed: e.deletedAt !== null,
      },
    ]),
  );
}

type EventVisibilityFacts = Pick<
  typeof events.$inferSelect,
  "recordStatus" | "audience" | "state" | "cancelledFrom"
>;

/** EARS-58, EARS-61 — why doctors do not see the event (024-design §13.1); null = they do. */
function eventHiddenReason(
  e: EventVisibilityFacts,
): LearningLessonEventHiddenReason | null {
  if (e.recordStatus === "retired") return "removed";
  if (e.audience === "experts") return "experts-only";
  if (e.state === "draft" || e.state === "hidden") return e.state;
  if (e.state === "cancelled" && !isPublicCancelled(e))
    return "cancelled-before-publication";
  return null;
}

/** EARS-61 — the lesson's events in the staff's order, read from the events as they are now. */
async function lessonEventsOf(
  db: LearningTx | LearningDb,
  lessonId: string,
  clock: LearningServerDeps["eventClock"],
  now: Date,
): Promise<LearningLessonEventAdmin[]> {
  const rows = await db
    .select({
      relation: learningLessonEvents,
      event: events,
      kind: {
        id: eventKinds.id,
        slug: eventKinds.slug,
        title: eventKinds.title,
      },
    })
    .from(learningLessonEvents)
    .innerJoin(events, eq(events.id, learningLessonEvents.eventId))
    .innerJoin(eventKinds, eq(eventKinds.id, events.kindId))
    .where(eq(learningLessonEvents.lessonId, lessonId))
    .orderBy(asc(learningLessonEvents.position));
  const actions = await requirementActions(
    db,
    await requirementsOf(
      db,
      rows.map((r) => r.relation),
    ),
    clock,
    now,
  );
  return rows.map(({ relation, event, kind }) => ({
    id: relation.id,
    position: relation.position,
    participation: relation.participation,
    hiddenReason: eventHiddenReason(event),
    substituteForId: relation.substituteForId,
    needsAction: actions.get(relation.id) ?? null,
    event: {
      id: event.id,
      slug: event.slug,
      title: event.title,
      startsAt: event.startsAt.toISOString(),
      durationMin: event.durationMin,
      format: event.participationFormat,
      venueTimeZone: event.venueTimeZone,
      kind,
      state: event.state,
    },
  }));
}

/** 023 EARS-1 — a module's club is a live 020 event (a field error otherwise). */
async function assertClubEvent(
  tx: LearningTx,
  clubEventId: string | null | undefined,
): Promise<void> {
  if (clubEventId === null || clubEventId === undefined) return;
  const [event] = await tx
    .select({ id: events.id })
    .from(events)
    .where(and(eq(events.id, clubEventId), isNull(events.deletedAt)));
  if (!event) throw fieldError("clubEventId", "unknown event");
}

/** A partial row write; an `undefined` field is left as it is (drizzle skips it). */
type Loose<R> = { [K in keyof R]?: R[K] | undefined };

/**
 * 023 EARS-22 — a partner is a live row of the 032 registry (a field error
 * otherwise), claimed so that a retire of it being confirmed sees the write.
 */
async function assertPartner(
  tx: LearningTx,
  partnerOrganisationId: string | null,
  issues: { path: string; message: string }[],
): Promise<void> {
  if (partnerOrganisationId === null) return;
  const [partner] = await claimOrganisations(tx, [partnerOrganisationId]);
  if (!partner || partner.deletedAt)
    issues.push({
      path: "partnerOrganisationId",
      message: "unknown organisation",
    });
}

/**
 * EARS-2, EARS-28 — a step's partner: only a type that takes one (a `download`)
 * may name it, and it is a live row of the 032 registry.
 */
async function assertStepPartner(
  tx: LearningTx,
  type: string,
  partnerOrganisationId: string | null,
): Promise<void> {
  if (partnerOrganisationId === null) return;
  if (!elementType(type)?.partner)
    throw fieldError(
      "partnerOrganisationId",
      `a ${type} step takes no partner`,
    );
  const issues: { path: string; message: string }[] = [];
  await assertPartner(tx, partnerOrganisationId, issues);
  if (issues.length > 0)
    throw new LearningServerError(
      "VALIDATION_FAILED",
      "the step is refused",
      issues,
    );
}

/** EARS-28 — the course's live steps in path order, by module and lesson. */
async function courseStepsOf(
  db: LearningServerDeps["db"] | LearningTx,
  lessonId: string,
): Promise<LearningCourseStepChoice[]> {
  const owner = await courseOfLesson(db, lessonId);
  if (!owner) return [];
  const { model } = await loadCourseTree(db, owner.course, false);
  return model.modules.flatMap((m) =>
    m.lessons.flatMap((l) =>
      l.steps.map((step) => ({
        id: step.id,
        moduleTitle: m.title,
        lessonTitle: l.title,
        type: step.type,
        title: step.title,
      })),
    ),
  );
}

/**
 * EARS-19 / EARS-28 — a question's corrective step is a live step of the
 * test's own course other than the test itself; every other id is a field
 * error on `payload.questions.<i>.correctiveStepId`, and nothing is written.
 */
async function assertCorrectiveSteps(
  tx: LearningTx,
  course: LearningCourseRow,
  testStepId: string | null,
  questions: readonly LearningTestQuestionInput[],
  /** Where the questions sit in the request. */
  path: string,
): Promise<void> {
  const named = questions.flatMap((q, qi) =>
    q.correctiveStepId ? [{ qi, id: q.correctiveStepId }] : [],
  );
  if (named.length === 0) return;
  const { steps } = await loadCourseTree(tx, course, false);
  const live = new Set(steps.map((s) => s.id));
  const issues = named
    .filter(({ id }) => id === testStepId || !live.has(id))
    .map(({ qi }) => ({
      path: `${path}.${qi}.correctiveStepId`,
      message: "not a step of this course other than the test",
    }));
  if (issues.length > 0)
    throw new LearningServerError(
      "VALIDATION_FAILED",
      "the test is refused",
      issues,
    );
}

/**
 * EARS-18 — a lesson has at most one entry test: a second one is a field
 * error on `payload.kind`, and nothing is written.
 */
async function assertOneEntryTest(
  tx: LearningTx,
  lessonId: string,
  testStepId: string | null,
  payload: Record<string, unknown>,
): Promise<void> {
  if (payload["kind"] !== "entry") return;
  const others = await tx
    .select({ id: learningSteps.id })
    .from(learningSteps)
    .where(
      and(
        eq(learningSteps.lessonId, lessonId),
        eq(learningSteps.type, "test"),
        isNull(learningSteps.removedAt),
        sql`${learningSteps.payload}->>'kind' = 'entry'`,
      ),
    );
  if (others.some((o) => o.id !== testStepId))
    throw fieldError("payload.kind", "the lesson already has an entry test");
}

/** A reorder names every child of its parent exactly once (a field error otherwise). */
function assertExactOrder(
  path: string,
  message: string,
  ordered: string[],
  children: string[],
): void {
  const known = new Set(children);
  if (
    ordered.length !== known.size ||
    new Set(ordered).size !== ordered.length ||
    !ordered.every((id) => known.has(id))
  )
    throw fieldError(path, message);
}

/** Lock the school row, check its version, write `set` and bump the version. */
async function bumpSchool(
  tx: LearningTx,
  schoolId: string,
  expectedVersion: number,
  set: Loose<LearningSchoolRow>,
  check?: (current: LearningSchoolRow) => void,
): Promise<LearningSchoolRow> {
  const [current] = await tx
    .select()
    .from(learningSchools)
    .where(eq(learningSchools.id, schoolId))
    .for("update");
  if (!current) throw notFound("school");
  if (current.version !== expectedVersion) throw stale();
  check?.(current);
  const [row] = await tx
    .update(learningSchools)
    .set({ ...set, version: current.version + 1, updatedAt: new Date() })
    .where(eq(learningSchools.id, schoolId))
    .returning();
  return row!;
}

/** Lock the course row and check its version. */
async function lockCourse(
  tx: LearningTx,
  courseId: string,
  expectedVersion: number,
): Promise<LearningCourseRow> {
  const [current] = await tx
    .select()
    .from(learningCourses)
    .where(eq(learningCourses.id, courseId))
    .for("update");
  if (!current) throw notFound("course");
  if (current.version !== expectedVersion) throw stale();
  return current;
}

async function bumpCourse(
  tx: LearningTx,
  current: LearningCourseRow,
  set: Loose<LearningCourseRow>,
): Promise<LearningCourseRow> {
  const [row] = await tx
    .update(learningCourses)
    .set({ ...set, version: current.version + 1, updatedAt: new Date() })
    .where(eq(learningCourses.id, current.id))
    .returning();
  return row!;
}

/** The 200 answer of a versioned write, fenced with its idempotency record. */
async function finish<T>(
  tx: LearningTx,
  body: T,
  version: number,
  complete: LearningComplete,
): Promise<LearningCommandResult<T>> {
  const result = { status: 200 as const, body, etag: taxonomyETag(version) };
  await complete(tx, result);
  return result;
}

export class LearningAdminService {
  private readonly attendance: LearningAttendanceProducer;

  constructor(private readonly deps: LearningServerDeps) {
    this.attendance = new LearningAttendanceProducer(deps);
  }

  // ── Schools and courses (EARS-1) ──────────────────────────────────────────

  /**
   * 023 EARS-7, EARS-26 — `GET /v1/admin/learning/schools/{id}`: the school
   * with the number of doctors holding an active interest (never who).
   */
  async school(schoolId: string): Promise<LearningSchoolAdminDetail> {
    const [row] = await this.deps.db
      .select()
      .from(learningSchools)
      .where(eq(learningSchools.id, schoolId));
    if (!row) throw notFound("school");
    return {
      ...toSchool(row),
      activeInterestCount: await activeInterestCount(this.deps.db, schoolId),
    };
  }

  async listSchools(): Promise<LearningSchoolAdmin[]> {
    const rows = await this.deps.db
      .select()
      .from(learningSchools)
      .orderBy(asc(learningSchools.title));
    return rows.map(toSchool);
  }

  async createSchool(
    input: CreateLearningSchoolRequest,
    complete: LearningComplete = noComplete,
  ): Promise<LearningCommandResult<LearningSchoolAdmin>> {
    try {
      return await this.deps.transaction(async (tx) => {
        const issues = [];
        // Lock order (012-design §3.1): the expert, then the direction. Both are
        // claimed, not read: a retire of either being confirmed at the same time
        // either sees this school or is seen here.
        const [expert] = await claimExperts(tx, [input.leadExpertId]);
        const [direction] = await claimDirections(tx, [input.directionId]);
        if (!direction)
          issues.push({ path: "directionId", message: "unknown direction" });
        else if (direction.status === "retired")
          issues.push({
            path: "directionId",
            message: LEARNING_SCHOOL_DIRECTION_RETIRED,
          });
        if (!expert)
          issues.push({ path: "leadExpertId", message: "unknown expert" });
        await this.assertProject(tx, input.projectId, issues);
        if (issues.length > 0)
          throw new LearningServerError(
            "VALIDATION_FAILED",
            "the school references unknown rows",
            issues,
          );
        const [row] = await tx
          .insert(learningSchools)
          .values(input)
          .returning();
        const result = {
          status: 201 as const,
          body: toSchool(row!),
          etag: taxonomyETag(row!.version),
          location: `/v1/admin/learning/schools/${row!.id}`,
        };
        await complete(tx, result);
        return result;
      });
    } catch (err) {
      const constraint = uniqueViolation(err);
      if (constraint === "learning_schools_direction_expert_key")
        throw fieldError("leadExpertId", LEARNING_SCHOOL_EXPERT_TAKEN);
      if (constraint !== null)
        throw new LearningServerError("SLUG_CONFLICT", "the slug is taken");
      throw err;
    }
  }

  async listCourses(schoolId?: string): Promise<LearningCourseAdmin[]> {
    const rows = await this.deps.db
      .select()
      .from(learningCourses)
      .where(schoolId ? eq(learningCourses.schoolId, schoolId) : undefined)
      .orderBy(
        ...(schoolId
          ? [asc(learningCourses.position), asc(learningCourses.createdAt)]
          : [asc(learningCourses.title)]),
      );
    return rows.map(toCourse);
  }

  /** EARS-1 — a course takes its school; a missing or unknown one is a field error. */
  async createCourse(
    input: CreateLearningCourseRequest,
    complete: LearningComplete = noComplete,
  ): Promise<LearningCommandResult<LearningCourseAdmin>> {
    try {
      return await this.deps.transaction(async (tx) => {
        const issues = [];
        const [school] = await tx
          .select({ id: learningSchools.id })
          .from(learningSchools)
          .where(eq(learningSchools.id, input.schoolId));
        if (!school)
          issues.push({ path: "schoolId", message: "unknown school" });
        await this.assertProject(tx, input.projectId, issues);
        await assertPartner(tx, input.partnerOrganisationId, issues);
        if (issues.length > 0)
          throw new LearningServerError(
            "VALIDATION_FAILED",
            "the course references unknown rows",
            issues,
          );
        // 023 EARS-1 — a new course is placed last in its school.
        const [{ last } = { last: null }] = await tx
          .select({ last: max(learningCourses.position) })
          .from(learningCourses)
          .where(eq(learningCourses.schoolId, input.schoolId));
        const [row] = await tx
          .insert(learningCourses)
          .values({ ...input, position: (last ?? 0) + 1 })
          .returning();
        const result = {
          status: 201 as const,
          body: toCourse(row!),
          etag: taxonomyETag(row!.version),
          location: `/v1/admin/learning/courses/${row!.id}`,
        };
        await complete(tx, result);
        return result;
      });
    } catch (err) {
      if (uniqueViolation(err) !== null)
        throw new LearningServerError("SLUG_CONFLICT", "the slug is taken");
      throw err;
    }
  }

  /** The course outline: modules → lessons, with each lesson's duration. */
  async courseComposition(
    courseId: string,
  ): Promise<{ body: LearningCourseComposition; etag: string }> {
    const course = await courseById(this.deps.db, courseId);
    if (!course) throw notFound("course");
    const loaded = await loadCourseTree(this.deps.db, course, false);
    const clubs = await clubEventsOf(this.deps.db, loaded.modules);
    const body: LearningCourseComposition = {
      ...toCourse(course),
      modules: loaded.modules.map((m) => ({
        ...toModule(m, clubs),
        lessons: loaded.lessons
          .filter((l) => l.moduleId === m.id)
          .map((l) => {
            const {
              steps: _steps,
              testOut: _testOut,
              courseSteps: _courseSteps,
              events: _events,
              requirementsAuthority: _authority,
              requirementsInForce: _inForce,
              ...rest
            } = this.toLessonAdmin(
              l,
              loaded.steps.filter((s) => s.lessonId === l.id),
              new Map(),
              null,
              [],
              [],
              "course-editor",
            );
            return rest;
          }),
      })),
    };
    return { body, etag: taxonomyETag(course.version) };
  }

  /** A course goes live only with at least one published lesson. */
  async setCourseState(
    courseId: string,
    state: "draft" | "published",
    expectedVersion: number,
    complete: LearningComplete = noComplete,
  ): Promise<LearningCommandResult<LearningCourseAdmin>> {
    // 023 EARS-7 — the school-opened notices this publication claimed; sent
    // only once the publication has committed.
    let notices: LearningSchoolOpenedNotice[] = [];
    const result = await this.deps.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(learningCourses)
        .where(eq(learningCourses.id, courseId))
        .for("update");
      if (!current) throw notFound("course");
      if (current.version !== expectedVersion) throw stale();
      if (current.state === state)
        throw new LearningServerError(
          "INVALID_TRANSITION",
          `the course is already ${state}`,
        );
      if (state === "published") {
        const [published] = await tx
          .select({ id: learningLessons.id })
          .from(learningLessons)
          .innerJoin(
            learningModules,
            eq(learningModules.id, learningLessons.moduleId),
          )
          .where(
            and(
              eq(learningModules.courseId, courseId),
              eq(learningLessons.state, "published"),
            ),
          )
          .limit(1);
        if (!published)
          throw new LearningServerError(
            "PUBLISH_REQUIREMENTS_NOT_MET",
            "the course has no published lesson",
            [{ path: "lessons", message: "publish at least one lesson" }],
          );
      }
      const [row] = await tx
        .update(learningCourses)
        .set({
          state,
          version: current.version + 1,
          updatedAt: new Date(),
          // EARS-30 — the first publish is stamped once and never cleared.
          ...(state === "published" && !current.firstPublishedAt
            ? { firstPublishedAt: this.now() }
            : {}),
        })
        .where(eq(learningCourses.id, courseId))
        .returning();
      if (state === "published")
        notices = await claimSchoolOpenedNotices(tx, courseId, this.now());
      const result = {
        status: 200 as const,
        body: toCourse(row!),
        etag: taxonomyETag(row!.version),
      };
      await complete(tx, result);
      return result;
    });
    // Off the response path: the port dispatches and returns at once.
    if (notices.length > 0) this.deps.notices.schoolOpened(notices);
    return result;
  }

  /**
   * 023 EARS-26 — `GET /v1/admin/learning/schools/{id}` with its ETag, so the
   * editor's writes carry the version it rendered from.
   */
  async schoolWithVersion(
    schoolId: string,
  ): Promise<{ body: LearningSchoolAdminDetail; etag: string }> {
    const body = await this.school(schoolId);
    return { body, etag: taxonomyETag(body.version) };
  }

  /** 023 EARS-26 — the school's EARS-1 data; the identity columns stay as created. */
  async updateSchool(
    schoolId: string,
    input: UpdateLearningSchoolRequest,
    expectedVersion: number,
    complete: LearningComplete = noComplete,
  ): Promise<LearningCommandResult<LearningSchoolAdmin>> {
    return this.deps.transaction(async (tx) => {
      const row = await bumpSchool(tx, schoolId, expectedVersion, input);
      return finish(tx, toSchool(row), row.version, complete);
    });
  }

  /**
   * 023 EARS-26 — publish or unpublish a school. A published school is read by
   * doctors (EARS-3: `soon` while it has no published course); a draft one is
   * `404` to them. Its courses keep their own states. A republish that opens
   * the school (EARS-7: it has a published course) claims the unsent
   * school-opened notices, sent once the publication has committed.
   */
  async setSchoolState(
    schoolId: string,
    state: "draft" | "published",
    expectedVersion: number,
    complete: LearningComplete = noComplete,
  ): Promise<LearningCommandResult<LearningSchoolAdmin>> {
    let notices: LearningSchoolOpenedNotice[] = [];
    const result = await this.deps.transaction(async (tx) => {
      const row = await bumpSchool(
        tx,
        schoolId,
        expectedVersion,
        { state },
        (current) => {
          if (current.state === state)
            throw new LearningServerError(
              "INVALID_TRANSITION",
              `the school is already ${state}`,
            );
        },
      );
      if (state === "published")
        notices = await claimSchoolRepublishedNotices(tx, row, this.now());
      return finish(tx, toSchool(row), row.version, complete);
    });
    // Off the response path: the port dispatches and returns at once.
    if (notices.length > 0) this.deps.notices.schoolOpened(notices);
    return result;
  }

  /** 023 EARS-27 — the school's courses in a new order, under the school's `If-Match`. */
  async reorderCourses(
    schoolId: string,
    courseIds: string[],
    expectedVersion: number,
    complete: LearningComplete = noComplete,
  ): Promise<LearningCommandResult<LearningSchoolAdmin>> {
    return this.deps.transaction(async (tx) => {
      const row = await bumpSchool(tx, schoolId, expectedVersion, {});
      const courses = await tx
        .select({ id: learningCourses.id })
        .from(learningCourses)
        .where(eq(learningCourses.schoolId, schoolId));
      assertExactOrder(
        "courseIds",
        "name every course of the school exactly once",
        courseIds,
        courses.map((c) => c.id),
      );
      for (const [i, id] of courseIds.entries()) {
        await tx
          .update(learningCourses)
          .set({ position: i + 1, updatedAt: new Date() })
          .where(eq(learningCourses.id, id));
      }
      return finish(tx, toSchool(row), row.version, complete);
    });
  }

  /**
   * 023 EARS-27 — the course's EARS-1 data. A CHANGED partner is a live 032
   * organisation; the one the course already names is kept as it is, so a course
   * stays editable, and keeps its link, after that partner is retired
   * (032 EARS-7).
   */
  async updateCourse(
    courseId: string,
    input: UpdateLearningCourseRequest,
    expectedVersion: number,
    complete: LearningComplete = noComplete,
  ): Promise<LearningCommandResult<LearningCourseAdmin>> {
    return this.deps.transaction(async (tx) => {
      const current = await lockCourse(tx, courseId, expectedVersion);
      if (
        input.partnerOrganisationId !== undefined &&
        input.partnerOrganisationId !== current.partnerOrganisationId
      ) {
        const issues: { path: string; message: string }[] = [];
        await assertPartner(tx, input.partnerOrganisationId, issues);
        if (issues.length > 0)
          throw new LearningServerError(
            "VALIDATION_FAILED",
            "the course references unknown rows",
            issues,
          );
      }
      const row = await bumpCourse(tx, current, input);
      return finish(tx, toCourse(row), row.version, complete);
    });
  }

  /** 023 EARS-27 — the course's modules in a new order, under the course's `If-Match`. */
  async reorderModules(
    courseId: string,
    moduleIds: string[],
    expectedVersion: number,
    complete: LearningComplete = noComplete,
  ): Promise<LearningCommandResult<LearningCourseAdmin>> {
    return this.deps.transaction(async (tx) => {
      const current = await lockCourse(tx, courseId, expectedVersion);
      const modules = await tx
        .select({ id: learningModules.id })
        .from(learningModules)
        .where(eq(learningModules.courseId, courseId));
      assertExactOrder(
        "moduleIds",
        "name every module of the course exactly once",
        moduleIds,
        modules.map((m) => m.id),
      );
      const row = await bumpCourse(tx, current, {});
      for (const [i, id] of moduleIds.entries()) {
        await tx
          .update(learningModules)
          .set({ position: i + 1, updatedAt: new Date() })
          .where(eq(learningModules.id, id));
      }
      return finish(tx, toCourse(row), row.version, complete);
    });
  }

  /** 023 EARS-1, EARS-27 — rename a module and set its club, under the module's `If-Match`. */
  async updateModule(
    moduleId: string,
    input: UpdateLearningModuleRequest,
    expectedVersion: number,
    complete: LearningComplete = noComplete,
  ): Promise<LearningCommandResult<LearningModuleAdmin>> {
    let afterCommit: LearningAfterCommit | null = null;
    const result = await this.deps.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(learningModules)
        .where(eq(learningModules.id, moduleId))
        .for("update");
      if (!current) throw notFound("module");
      if (current.version !== expectedVersion) throw stale();
      await assertClubEvent(tx, input.clubEventId);
      const [row] = await tx
        .update(learningModules)
        .set({
          title: input.title,
          clubEventId: input.clubEventId,
          version: current.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(learningModules.id, moduleId))
        .returning();
      // The replaced club too: an end of it that credits this module is over
      // before a change of the course's requirements looks for its events.
      if (current.clubEventId && row!.clubEventId !== current.clubEventId)
        await lockEventsExclusive(
          tx,
          [current.clubEventId, row!.clubEventId].flatMap((id) => id ?? []),
        );
      // 024 EARS-3 — doctors who already attended the new club are credited.
      if (row!.clubEventId && row!.clubEventId !== current.clubEventId)
        afterCommit = await this.attendance.linkClub(tx, {
          moduleId,
          courseId: row!.courseId,
          eventId: row!.clubEventId,
          at: this.now(),
        });
      const clubs = await clubEventsOf(tx, [row!]);
      return finish(tx, toModule(row!, clubs), row!.version, complete);
    });
    await (afterCommit as LearningAfterCommit | null)?.();
    return result;
  }

  // ── Modules and lessons (EARS-1, EARS-28) ─────────────────────────────────

  async createModule(
    input: CreateLearningModuleRequest,
    complete: LearningComplete = noComplete,
  ): Promise<LearningCommandResult<LearningModuleAdmin>> {
    return this.deps.transaction(async (tx) => {
      const course = await courseById(tx, input.courseId);
      if (!course) throw fieldError("courseId", "unknown course");
      const [{ last } = { last: null }] = await tx
        .select({ last: max(learningModules.position) })
        .from(learningModules)
        .where(eq(learningModules.courseId, input.courseId));
      const [row] = await tx
        .insert(learningModules)
        .values({ ...input, position: (last ?? 0) + 1 })
        .returning();
      const result = {
        status: 201 as const,
        body: toModule(row!, new Map()),
        etag: taxonomyETag(row!.version),
        location: `/v1/admin/learning/modules/${row!.id}`,
      };
      await complete(tx, result);
      return result;
    });
  }

  async createLesson(
    input: CreateLearningLessonRequest,
    complete: LearningComplete = noComplete,
  ): Promise<LearningCommandResult<LearningLessonAdmin>> {
    return this.deps.transaction(async (tx) => {
      const issues = [];
      const owner = await courseOfModule(tx, input.moduleId);
      if (!owner) issues.push({ path: "moduleId", message: "unknown module" });
      await this.assertProject(tx, input.projectId, issues);
      if (issues.length > 0)
        throw new LearningServerError(
          "VALIDATION_FAILED",
          "the lesson references unknown rows",
          issues,
        );
      const [{ last } = { last: null }] = await tx
        .select({ last: max(learningLessons.position) })
        .from(learningLessons)
        .where(eq(learningLessons.moduleId, input.moduleId));
      const [row] = await tx
        .insert(learningLessons)
        .values({
          moduleId: input.moduleId,
          projectId: input.projectId,
          title: input.title,
          description: input.description ?? "",
          teaser: input.teaser ?? "",
          position: (last ?? 0) + 1,
        })
        .returning();
      const result = {
        status: 201 as const,
        body: this.toLessonAdmin(
          row!,
          [],
          new Map(),
          null,
          await courseStepsOf(tx, row!.id),
          [],
          await this.authorityIn(tx, "lesson", row!.id, false),
        ),
        etag: taxonomyETag(row!.version),
        location: `/v1/admin/learning/lessons/${row!.id}`,
      };
      await complete(tx, result);
      return result;
    });
  }

  /** EARS-28 — the lesson composition: steps in order, a test's questions with the correct option. */
  async lesson(
    lessonId: string,
  ): Promise<{ body: LearningLessonAdmin; etag: string }> {
    const owner = await courseOfLesson(this.deps.db, lessonId);
    if (!owner) throw notFound("lesson");
    const body = await this.lessonBody(this.deps.db, owner.lesson);
    return { body, etag: taxonomyETag(owner.lesson.version) };
  }

  /**
   * EARS-23, EARS-28 — the doctors' feedback on the lesson's partner steps,
   * newest first; a removed step's feedback stays. It never selects the person.
   */
  async lessonFeedback(
    lessonId: string,
    { page, pageSize }: LearningFeedbackListQuery,
  ): Promise<LearningFeedbackList> {
    const owner = await courseOfLesson(this.deps.db, lessonId);
    if (!owner) throw notFound("lesson");
    const ofLesson = eq(learningSteps.lessonId, lessonId);
    const [rows, [counted]] = await Promise.all([
      this.deps.db
        .select({
          id: learningFeedback.id,
          stepTitle: learningSteps.title,
          text: learningFeedback.text,
          at: learningFeedback.at,
        })
        .from(learningFeedback)
        .innerJoin(learningSteps, eq(learningSteps.id, learningFeedback.stepId))
        .where(ofLesson)
        .orderBy(desc(learningFeedback.at), desc(learningFeedback.id))
        .limit(pageSize)
        .offset((page - 1) * pageSize),
      this.deps.db
        .select({ total: count() })
        .from(learningFeedback)
        .innerJoin(learningSteps, eq(learningSteps.id, learningFeedback.stepId))
        .where(ofLesson),
    ]);
    return {
      data: rows.map((r) => ({ ...r, at: r.at.toISOString() })),
      total: counted?.total ?? 0,
      page,
      pageSize,
    };
  }

  /** 023 EARS-16, EARS-26 — the school's open mentoring requests, newest first. */
  async mentoringRequests(
    schoolId: string,
    query: LearningFeedbackListQuery,
  ): Promise<LearningMentoringRequestList> {
    if (!(await schoolById(this.deps.db, schoolId))) throw notFound("school");
    return mentoringRequestsOfSchool(this.deps.db, schoolId, query);
  }

  /** 023 EARS-19 — the reviews in a state; the moderation queue is `pending`. */
  reviews(query: LearningReviewListQuery): Promise<LearningReviewList> {
    return reviewsInState(this.deps.db, query);
  }

  /** 023 EARS-19 — publish or reject a pending review, or take a published one down, under its `If-Match`. */
  moderateReview(
    reviewId: string,
    state: "published" | "rejected",
    expectedVersion: number,
    actorSub: string | null,
    complete: LearningComplete = noComplete,
  ): Promise<LearningCommandResult<LearningReviewAdmin>> {
    return moderateReview(
      this.deps,
      reviewId,
      state,
      expectedVersion,
      actorSub,
      complete,
    );
  }

  async updateLesson(
    lessonId: string,
    patch: UpdateLearningLessonRequest,
    expectedVersion: number,
    complete: LearningComplete = noComplete,
  ): Promise<LearningCommandResult<LearningLessonAdmin>> {
    return this.deps.transaction(async (tx) => {
      const set: Partial<LearningLessonRow> = {};
      if (patch.title !== undefined) set.title = patch.title;
      if (patch.description !== undefined) set.description = patch.description;
      if (patch.teaser !== undefined) set.teaser = patch.teaser;
      const row = await this.bumpLesson(tx, lessonId, expectedVersion, set);
      return this.finishLesson(tx, row, complete);
    });
  }

  /** EARS-4 — publish the whole lesson or refuse naming every missing item. */
  async setLessonState(
    lessonId: string,
    state: "draft" | "published",
    expectedVersion: number,
    actorSub: string | null,
    complete: LearningComplete = noComplete,
  ): Promise<LearningCommandResult<LearningLessonAdmin>> {
    const { result, ruleChange } = await this.deps.transaction(async (tx) => {
      // Lesson row first (the lock order of every step write), so no step
      // changes between the requirements check and the state change.
      await this.lockLesson(tx, lessonId);
      const owner = await courseOfLesson(tx, lessonId);
      if (!owner) throw notFound("lesson");
      if (owner.lesson.state === state)
        throw new LearningServerError(
          "INVALID_TRANSITION",
          `the lesson is already ${state}`,
        );
      if (state === "published") {
        const steps = await this.liveSteps(tx, lessonId);
        const stored = new Map<string, unknown>();
        for (const s of steps) {
          stored.set(
            s.id,
            s.type === "test"
              ? await this.storedTestPayload(tx, s)
              : (s.payload ?? {}),
          );
        }
        const layers = await loadLayersFor(tx, [
          { kind: "school", id: owner.course.schoolId },
          { kind: "course", id: owner.course.id },
          { kind: "module", id: owner.module.id },
          { kind: "lesson", id: lessonId },
        ]);
        const seriesExperts = await seriesExpertFacts(tx, steps);
        const issues = publishRequirements(
          {
            id: lessonId,
            title: owner.lesson.title,
            steps: steps.map(toStepModel),
          },
          layers,
          {
            school: owner.course.schoolId,
            course: owner.course.id,
            module: owner.module.id,
            lesson: lessonId,
          },
          (id) => stored.get(id),
          (id) => steps.find((s) => s.id === id)?.mediaRef != null,
          (id) => steps.find((s) => s.id === id)?.embedRef != null,
          (id) => seriesExperts.get(id),
        );
        // EARS-4 / EARS-32 — every `image-choice` question's image with its alt text.
        for (const [i, s] of steps.entries()) {
          if (s.type !== "test") continue;
          for (const qi of await this.imagelessQuestions(tx, s.id))
            issues.push({
              path: `steps.${i}.payload.questions.${qi}.image`,
              message: "upload the question's image with its alt text",
            });
        }
        // EARS-4 / EARS-20 — a test-out test is judged as a step's test is.
        const testOutId = await this.testOutIdOf(tx, lessonId);
        const questions = testOutId
          ? await this.storedQuestions(tx, testOutId)
          : [];
        if (testOutId && questions.length > 0) {
          const whole = LearningTestOutInputSchema.safeParse({ questions });
          for (const i of whole.error?.issues ?? [])
            issues.push({
              path: ["testOut", ...i.path.map(String)].join("."),
              message: i.message,
            });
          for (const qi of await this.imagelessQuestions(tx, testOutId))
            issues.push({
              path: `testOut.questions.${qi}.image`,
              message: "upload the question's image with its alt text",
            });
        }
        // EARS-4 / EARS-36 / EARS-46 — every video target whose latest
        // upload is not `done` (uploading, sending, processing, error and an
        // abandoned upload alike).
        const uploads = await latestVideoUploads(
          tx,
          steps.map((s) => s.id),
        );
        for (const [i, s] of steps.entries()) {
          for (const [part, upload] of currentUploads(s, uploads.get(s.id))) {
            if (upload.state === "done") continue;
            issues.push({
              path:
                part === null
                  ? `steps.${i}.videoUpload`
                  : `steps.${i}.partVideoUploads.${part}`,
              message: `the video upload is ${upload.state}, not done`,
            });
          }
        }
        if (issues.length > 0)
          throw new LearningServerError(
            "PUBLISH_REQUIREMENTS_NOT_MET",
            "the lesson is not whole yet",
            issues,
          );
      }
      // EARS-62 — an unpublish before the course's first publish: nobody saw it.
      const everOpen =
        state === "published" || owner.course.firstPublishedAt !== null;
      const row = await this.bumpLesson(tx, lessonId, expectedVersion, {
        state,
        firstPublishedAt: everOpen
          ? (owner.lesson.firstPublishedAt ?? this.now())
          : null,
        // EARS-31 — what the doctors saw, for a rule change WHILE it is hidden.
        seenSteps:
          state === "draft" && everOpen
            ? (await this.liveSteps(tx, lessonId)).map(toStepModel)
            : null,
      });
      // EARS-62 — the lesson's required events count from its first publish on:
      // on a course ever published it changes what the course requires, a later
      // unpublish or publish does not. Every publish holds the attendance that
      // evaluates the course: it read the course without this lesson.
      const first = state === "published" && !requirementsInForce(owner.lesson);
      let ruleChange: string | null = null;
      const lessonEvents =
        state === "published" ? await lessonEventRows(tx, [lessonId]) : [];
      if (lessonEvents.some((e) => e.participation === "required")) {
        const authority = await this.authorityIn(tx, "lesson", lessonId, true);
        const others = await this.otherEventRows(tx, owner.course.id, lessonId);
        await lockCourseAttendance(tx, owner.course.id, [
          ...others,
          ...lessonEvents,
        ]);
        if (first && authority === "rules-editor")
          ruleChange = await recordFirstPublish(tx, owner.course.id, {
            before: requirementsRecord(others),
            after: requirementsRecord([...others, ...lessonEvents]),
            actorSub,
            now: this.now(),
          });
      }
      // Owner D16 — a lesson republished changed on a once-published course keeps
      // its doctors' earned completion: what was done and would no longer be
      // gets a `completion-kept` fact (EARS-31; no fact changed or removed).
      if (state === "published" && owner.course.firstPublishedAt) {
        await keepRepublishedCompletion(tx, {
          course: owner.course,
          moduleId: owner.module.id,
          lessonId,
          lessonVersion: row.version,
          first,
          now: this.now(),
        });
      }
      return {
        result: await this.finishLesson(tx, row, complete),
        ruleChange,
      };
    });
    if (ruleChange) void finishRuleChange(this.deps, ruleChange);
    return result;
  }

  // ── The test-out test (EARS-20) ───────────────────────────────────────────

  /**
   * EARS-20 — the lesson's test-out test, written as a whole under the lesson's
   * version. It is no step: it has no place in the order and no duration.
   */
  async setTestOut(
    lessonId: string,
    input: LearningTestOutInput,
    expectedVersion: number,
    complete: LearningComplete = noComplete,
  ): Promise<LearningCommandResult<LearningLessonAdmin>> {
    return this.deps.transaction(async (tx) => {
      const owner = await courseOfLesson(tx, lessonId);
      if (!owner) throw notFound("lesson");
      await this.lockDraftLesson(tx, lessonId);
      const row = await this.bumpLesson(tx, lessonId, expectedVersion, {});
      await assertCorrectiveSteps(
        tx,
        owner.course,
        null,
        input.questions,
        "questions",
      );
      await this.writeTest(tx, { lessonId, kind: "test-out" }, input.questions);
      return this.finishLesson(tx, row, complete);
    });
  }

  /** EARS-20 — the lesson has no test-out test any more; its attempts and what they credited stay. */
  async removeTestOut(
    lessonId: string,
    expectedVersion: number,
    complete: LearningComplete = noComplete,
  ): Promise<LearningCommandResult<LearningLessonAdmin>> {
    return this.deps.transaction(async (tx) => {
      await this.lockDraftLesson(tx, lessonId);
      const row = await this.bumpLesson(tx, lessonId, expectedVersion, {});
      const testId = await this.testOutIdOf(tx, lessonId);
      if (!testId || !(await this.retireQuestions(tx, testId)))
        throw notFound("test");
      return this.finishLesson(tx, row, complete);
    });
  }

  private async testOutIdOf(
    db: LearningServerDeps["db"] | LearningTx,
    lessonId: string,
  ): Promise<string | null> {
    const [row] = await db
      .select({ id: learningTests.id })
      .from(learningTests)
      .where(eq(learningTests.scopeItem, lessonId));
    return row?.id ?? null;
  }

  // ── Steps (EARS-2, EARS-28) ───────────────────────────────────────────────

  async createStep(
    input: CreateLearningStepRequest,
    complete: LearningComplete = noComplete,
  ): Promise<LearningCommandResult<LearningStepAdmin>> {
    const check = validateStepPayload(input.type, input.payload);
    if (!check.ok)
      throw new LearningServerError(
        "VALIDATION_FAILED",
        "the step is refused",
        check.issues,
      );
    return this.deps.transaction(async (tx) => {
      const owner = await courseOfLesson(tx, input.lessonId);
      if (!owner) throw fieldError("lessonId", "unknown lesson");
      await this.lockDraftLesson(tx, input.lessonId);
      const partnerOrganisationId = input.partnerOrganisationId ?? null;
      await assertStepPartner(tx, input.type, partnerOrganisationId);
      if (input.type === "test") {
        await assertCorrectiveSteps(
          tx,
          owner.course,
          null,
          LearningTestPayloadSchema.parse(check.payload).questions,
          "payload.questions",
        );
        await assertOneEntryTest(tx, input.lessonId, null, check.payload);
      }
      let payload = check.payload;
      if (input.type === SERIES) {
        // EARS-35 — every part id is the server's; the experts are registry rows.
        const series = check.payload as LearningSeriesPayloadInput;
        payload = mergeSeriesPayload(series, null).payload;
        await assertSeriesExperts(tx, series.options);
      } else if (input.type === "microlearning") {
        payload = mergeCards(
          check.payload as LearningMicrolearningPayloadInput,
          [],
        ).payload;
      } else if (input.type === "clinical-case") {
        payload = mergeCase(check.payload as LearningCasePayloadInput, null);
      }
      const [{ last } = { last: null }] = await tx
        .select({ last: max(learningSteps.position) })
        .from(learningSteps)
        .where(
          and(
            eq(learningSteps.lessonId, input.lessonId),
            isNull(learningSteps.removedAt),
          ),
        );
      const isTest = input.type === "test";
      const [row] = await tx
        .insert(learningSteps)
        .values({
          lessonId: input.lessonId,
          type: input.type,
          title: input.title,
          durationMin: input.durationMin,
          position: (last ?? 0) + 1,
          payload: isTest ? { kind: check.payload["kind"] } : payload,
          partnerOrganisationId,
        })
        .returning();
      if (isTest) {
        const test = LearningTestPayloadSchema.parse(check.payload);
        await this.writeTest(
          tx,
          { stepId: row!.id, kind: test.kind },
          test.questions,
        );
      }
      const body = await this.stepBody(tx, row!);
      const result = {
        status: 201 as const,
        body,
        etag: taxonomyETag(row!.version),
        location: `/v1/admin/learning/steps/${row!.id}`,
      };
      await complete(tx, result);
      return result;
    });
  }

  /** `onReleased` takes the illustration of every card the write removes (EARS-28). */
  async updateStep(
    stepId: string,
    patch: UpdateLearningStepRequest,
    expectedVersion: number,
    complete: LearningComplete = noComplete,
    onReleased: LearningMediaReleased = async () => {},
  ): Promise<LearningCommandResult<LearningStepAdmin>> {
    return this.deps.transaction(async (tx) => {
      const current = await this.lockStep(tx, stepId, expectedVersion, {
        seriesOnPublished: true,
      });
      // EARS-35 — a series on a published lesson takes its payload edits: an
      // option's approach, expert and order, the choice heading and prompt line
      // (none touches completion); options are neither added nor removed, and
      // the step's own title and length stay read-only (EARS-4).
      const published =
        current.type === SERIES &&
        (await this.lessonStateOf(tx, current.lessonId)) === "published";
      if (
        published &&
        (patch.title !== undefined || patch.durationMin !== undefined)
      )
        throw new LearningServerError(
          "INVALID_TRANSITION",
          PUBLISHED_READ_ONLY,
        );
      const set: Partial<LearningStepRow> = {};
      if (patch.title !== undefined) set.title = patch.title;
      if (patch.durationMin !== undefined) set.durationMin = patch.durationMin;
      // As on a course: only a CHANGED partner is checked (032 EARS-7).
      if (
        patch.partnerOrganisationId !== undefined &&
        patch.partnerOrganisationId !== current.partnerOrganisationId
      ) {
        await assertStepPartner(tx, current.type, patch.partnerOrganisationId);
        set.partnerOrganisationId = patch.partnerOrganisationId;
      }
      const released: string[] = [];
      if (patch.payload !== undefined) {
        const check = validateStepPayload(current.type, patch.payload);
        if (!check.ok)
          throw new LearningServerError(
            "VALIDATION_FAILED",
            "the step is refused",
            check.issues,
          );
        if (current.type === "test") {
          const owner = await courseOfStep(tx, stepId);
          if (!owner) throw notFound("step");
          const test = LearningTestPayloadSchema.parse(check.payload);
          await assertCorrectiveSteps(
            tx,
            owner.course,
            stepId,
            test.questions,
            "payload.questions",
          );
          await assertOneEntryTest(tx, current.lessonId, stepId, check.payload);
          set.payload = { kind: check.payload["kind"] };
          await this.writeTest(tx, { stepId, kind: test.kind }, test.questions);
        } else if (current.type === SERIES) {
          const series = check.payload as LearningSeriesPayloadInput;
          const merged = mergeSeriesPayload(
            series,
            LearningSeriesPayloadStoredSchema.parse(current.payload),
          );
          const refused = published
            ? merged.removed
            : await this.playedParts(tx, stepId, merged.removed);
          if (refused.length > 0)
            throw new LearningServerError(
              "LEARNING_SERIES_OPTION_REMOVAL_REFUSED",
              published
                ? "the lesson is published; its series options stay"
                : "a doctor holds progress on the option; it stays",
              refused.map((partId) => ({
                path: "payload.options",
                message: `option ${partId} cannot be removed`,
              })),
            );
          if (published && merged.added > 0)
            throw new LearningServerError(
              "INVALID_TRANSITION",
              "the lesson is published; unpublish it to add an option",
            );
          await assertSeriesExperts(
            tx,
            series.options,
            published
              ? {
                  before: LearningSeriesPayloadStoredSchema.parse(
                    current.payload,
                  ).options,
                }
              : null,
          );
          set.payload = merged.payload;
        } else if (current.type === "microlearning") {
          const merged = mergeCards(
            check.payload as LearningMicrolearningPayloadInput,
            storedCards(current.payload),
          );
          set.payload = merged.payload;
          released.push(...merged.released);
        } else if (current.type === "clinical-case") {
          set.payload = mergeCase(
            check.payload as LearningCasePayloadInput,
            current.payload,
          );
        } else {
          set.payload = check.payload;
        }
      }
      const row = await this.bumpStep(tx, current, set);
      for (const objectKey of released) await onReleased(tx, objectKey);
      return this.finishStep(tx, row, complete);
    });
  }

  /** EARS-28 — a removed step leaves the composition; its row and facts stay. */
  async removeStep(
    stepId: string,
    expectedVersion: number,
    complete: LearningComplete = noComplete,
  ): Promise<LearningCommandResult<LearningStepAdmin>> {
    return this.deps.transaction(async (tx) => {
      const current = await this.lockStep(tx, stepId, expectedVersion);
      const row = await this.bumpStep(tx, current, { removedAt: new Date() });
      return this.finishStep(tx, row, complete);
    });
  }

  /** EARS-28 — the lesson's live steps in a new order, under the lesson's version. */
  async reorderSteps(
    lessonId: string,
    stepIds: string[],
    expectedVersion: number,
    complete: LearningComplete = noComplete,
  ): Promise<LearningCommandResult<LearningLessonAdmin>> {
    return this.deps.transaction(async (tx) => {
      await this.lockDraftLesson(tx, lessonId);
      const live = await this.liveSteps(tx, lessonId);
      const liveIds = new Set(live.map((s) => s.id));
      if (
        stepIds.length !== liveIds.size ||
        new Set(stepIds).size !== stepIds.length ||
        !stepIds.every((id) => liveIds.has(id))
      ) {
        throw fieldError(
          "stepIds",
          "name every live step of the lesson exactly once",
        );
      }
      const row = await this.bumpLesson(tx, lessonId, expectedVersion, {});
      for (const [i, id] of stepIds.entries()) {
        await tx
          .update(learningSteps)
          .set({ position: i + 1, updatedAt: new Date() })
          .where(eq(learningSteps.id, id));
      }
      return this.finishLesson(tx, row, complete);
    });
  }

  /**
   * EARS-57 — an existing event added to a lesson, placed last. Taken on a
   * draft and on a published lesson alike (an event is no step, EARS-56).
   */
  addLessonEvent(
    lessonId: string,
    input: { eventId: string } & LessonEventParticipationInput,
    expectedVersion: number,
    complete: LearningComplete = noComplete,
    rule: LearningRuleChangeInput = DEFAULT_RULE_CHANGE,
  ): Promise<LearningCommandResult<LearningLessonAdmin>> {
    const { eventId, participation, substituteForId } = input;
    return this.changeLessonEvents(
      lessonId,
      { change: "add", eventId, participation, substituteForId },
      expectedVersion,
      complete,
      rule,
      201,
    );
  }

  /** EARS-65 — an event of a lesson made required, optional or a substitute. */
  async setLessonEvent(
    lessonEventId: string,
    input: LessonEventParticipationInput,
    expectedVersion: number,
    complete: LearningComplete = noComplete,
    rule: LearningRuleChangeInput = DEFAULT_RULE_CHANGE,
  ): Promise<LearningCommandResult<LearningLessonAdmin>> {
    const { participation, substituteForId } = input;
    return this.changeLessonEvents(
      (await this.lessonEventOwner(this.deps.db, lessonEventId)).lessonId,
      { change: "set", lessonEventId, participation, substituteForId },
      expectedVersion,
      complete,
      rule,
    );
  }

  /**
   * EARS-61, EARS-65 — the ONE write of what a lesson's events are. A change of
   * what a course ever published requires is a rule change: the rules editor's,
   * recorded with the choice about earned completions, applied with the save
   * and recomputed after it. On a lesson never published, whose events require
   * nothing yet, the choice is always «keep»: its publish keeps them anyway. A
   * lesson hidden after its publish takes no such change.
   */
  private async changeLessonEvents(
    lessonId: string,
    change: LessonEventChange,
    expectedVersion: number,
    complete: LearningComplete,
    rule: LearningRuleChangeInput,
    status: 200 | 201 = 200,
  ): Promise<LearningCommandResult<LearningLessonAdmin>> {
    const { result, ruleChange } = await this.deps.transaction(async (tx) => {
      const lesson = await this.lockLesson(tx, lessonId);
      const before = await lessonEventRows(tx, [lessonId]);
      const requires = changesRequirement(before, change);
      const authority = requires
        ? await this.authorityIn(tx, "lesson", lessonId, true)
        : "course-editor";
      rule.authorize?.(authority);
      const row = await this.bumpLesson(tx, lessonId, expectedVersion, {});
      // The event's row before its learning lock, as every writer of
      // attendance takes them: its state move and the marks.
      if (change.change === "add")
        await tx
          .select({ id: events.id })
          .from(events)
          .where(eq(events.id, change.eventId))
          .for("key share");
      const after = await planLessonEventChange(
        tx,
        lesson,
        before,
        change,
        this.deps.eventClock,
        this.now(),
      );
      let ruleChange: string | null = null;
      if (requires) {
        const { course } = (await courseOfLesson(tx, lessonId))!;
        const others = await this.otherEventRows(tx, course.id, lessonId);
        // Attendance recorded meanwhile is either read here or reads this change.
        await lockCourseAttendance(tx, course.id, [
          ...others,
          ...before,
          ...after,
        ]);
        if (authority === "rules-editor") {
          ruleChange = await recordRuleChange(tx, {
            change: await this.requirementChange(tx, lessonId, after),
            before: requirementsRecord([...others, ...before]),
            after: requirementsRecord([...others, ...after]),
            earnedProgress:
              lesson.state === "published" ? rule.earnedProgress : "keep",
            actorSub: rule.actorSub,
            // After the locks: a credit written while they were waited for is
            // earlier than the change.
            now: this.now(),
          });
        }
      }
      await this.writeLessonEvents(tx, before, after, this.now());
      return {
        result: await this.finishLesson(tx, row, complete, status),
        ruleChange,
      };
    });
    if (ruleChange) void finishRuleChange(this.deps, ruleChange);
    return result;
  }

  /** EARS-65 — the change dialog's count for a change of a lesson's events; nothing is written. */
  async previewLessonEvent(
    lessonId: string,
    change: LessonEventChange,
    authorize: (needed: LearningRulesAuthority) => void,
  ): Promise<LearningRuleChangePreview> {
    const { db, eventClock } = this.deps;
    const authority = await this.authorityIn(db, "lesson", lessonId, false);
    authorize(authority);
    const now = this.now();
    const { lesson } = (await courseOfLesson(db, lessonId))!;
    const rows = await lessonEventRows(db, [lessonId]);
    const after = await planLessonEventChange(
      db,
      lesson,
      rows,
      change,
      eventClock,
      now,
    );
    return previewRuleChange(
      db,
      await this.requirementChange(db, lessonId, after),
      now,
    );
  }

  /**
   * EARS-63, EARS-65 — one doctor's participation in a required event recorded
   * by hand, with one 010 row naming the staff member, the doctor and the
   * event. A repeat changes nothing.
   */
  async markLessonEvent(
    lessonEventId: string,
    email: string,
    actorSub: string | null,
    complete: LearningComplete = noComplete,
  ): Promise<LearningCommandResult<LearningLessonEventMark>> {
    let afterCommit: LearningAfterCommit | null = null;
    const result = await this.deps.transaction(async (tx) => {
      const { lessonId } = await this.lessonEventOwner(tx, lessonEventId);
      // Held until COMMIT, so the row stays the requirement it is judged as.
      const lesson = await this.lockLesson(tx, lessonId);
      const row = (await lessonEventRows(tx, [lessonId])).find(
        (r) => r.id === lessonEventId,
      );
      if (!row) throw notFound("lesson event");
      const R = LEARNING_LESSON_EVENT_REFUSALS;
      if (row.participation !== "required" || row.substituteForId !== null)
        throw fieldError("lessonEventId", R.markOfNotRequired);
      const [person] = await tx
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.email, email), isNull(users.deletedAt)));
      if (!person) throw fieldError("email", R.accountUnknown);
      const mark = await this.attendance.markByHand(tx, {
        lessonEventId,
        eventId: row.eventId,
        courseId: (await courseOfLesson(tx, lessonId))!.course.id,
        personId: person.id,
        at: this.now(),
      });
      if (mark) {
        afterCommit = mark.afterCommit;
        await tx.insert(auditLedger).values({
          eventId: randomUUID(),
          eventType: LESSON_EVENT_MARKED_AUDIT_TYPE,
          subjectId: actorSub,
          metadata: {
            aggregateId: lessonEventId,
            personId: person.id,
            attendedEventId: row.eventId,
            factId: mark.factId,
          },
        });
      }
      const result = {
        status: mark ? (201 as const) : (200 as const),
        body: { lessonEventId, recorded: mark !== null },
        etag: taxonomyETag(lesson.version),
      };
      await complete(tx, result);
      return result;
    });
    await (afterCommit as LearningAfterCommit | null)?.();
    return result;
  }

  /** The lesson an event row belongs to, or 404. */
  private async lessonEventOwner(
    db: LearningServerDeps["db"] | LearningTx,
    lessonEventId: string,
  ): Promise<{ lessonId: string }> {
    const [row] = await db
      .select({ lessonId: learningLessonEvents.lessonId })
      .from(learningLessonEvents)
      .where(eq(learningLessonEvents.id, lessonEventId));
    if (!row) throw notFound("lesson event");
    return row;
  }

  /** The course's requirements once this lesson has these rows; those of a lesson never published do not count. */
  private async requirementChange(
    db: LearningServerDeps["db"] | LearningTx,
    lessonId: string,
    after: readonly LessonEventRow[],
  ): Promise<LearningRuleChangeOf> {
    const owner = await courseOfLesson(db, lessonId);
    if (!owner) throw notFound("lesson");
    const { requirements } = await loadCourseTree(db, owner.course, true);
    return {
      subject: "required-events",
      courseId: owner.course.id,
      requirements: [
        ...requirements.filter((r) => r.lessonId !== lessonId),
        ...(owner.lesson.state === "published"
          ? await requirementsOf(db, after)
          : []),
      ],
    };
  }

  /** The event rows of the course's other lessons, whatever their state. */
  private async otherEventRows(
    tx: LearningTx,
    courseId: string,
    lessonId: string,
  ): Promise<LessonEventRow[]> {
    const lessons = await tx
      .select({ id: learningLessons.id })
      .from(learningLessons)
      .innerJoin(
        learningModules,
        eq(learningModules.id, learningLessons.moduleId),
      )
      .where(
        and(
          eq(learningModules.courseId, courseId),
          ne(learningLessons.id, lessonId),
        ),
      );
    return lessonEventRows(
      tx,
      lessons.map((l) => l.id),
    );
  }

  /** Write only the rows that differ, each leaving its own 010 row. */
  private async writeLessonEvents(
    tx: LearningTx,
    before: readonly LessonEventRow[],
    after: readonly LessonEventRow[],
    now: Date,
  ): Promise<void> {
    for (const row of before)
      if (!after.some((r) => r.id === row.id))
        await tx
          .delete(learningLessonEvents)
          .where(eq(learningLessonEvents.id, row.id));
    for (const row of after) {
      const current = before.find((r) => r.id === row.id);
      if (current === row) continue;
      if (!current) await tx.insert(learningLessonEvents).values(row);
      else
        await tx
          .update(learningLessonEvents)
          .set({
            participation: row.participation,
            substituteForId: row.substituteForId,
            updatedAt: now,
          })
          .where(eq(learningLessonEvents.id, row.id));
    }
  }

  /** EARS-61 — the lesson's events in a new order; only the rows that move are written. */
  async reorderLessonEvents(
    lessonId: string,
    lessonEventIds: string[],
    expectedVersion: number,
    complete: LearningComplete = noComplete,
  ): Promise<LearningCommandResult<LearningLessonAdmin>> {
    return this.deps.transaction(async (tx) => {
      const row = await this.bumpLesson(tx, lessonId, expectedVersion, {});
      const standing = await lessonEventRows(tx, [lessonId]);
      assertExactOrder(
        "lessonEventIds",
        "name every event of the lesson exactly once",
        lessonEventIds,
        standing.map((e) => e.id),
      );
      const positions = new Map(standing.map((e) => [e.id, e.position]));
      for (const [i, id] of lessonEventIds.entries()) {
        if (positions.get(id) === i + 1) continue;
        await tx
          .update(learningLessonEvents)
          .set({ position: i + 1, updatedAt: new Date() })
          .where(eq(learningLessonEvents.id, id));
      }
      return this.finishLesson(tx, row, complete);
    });
  }

  /** EARS-61, EARS-65 — an event taken out of its lesson; the event itself stays. */
  async removeLessonEvent(
    lessonEventId: string,
    expectedVersion: number,
    complete: LearningComplete = noComplete,
    rule: LearningRuleChangeInput = DEFAULT_RULE_CHANGE,
  ): Promise<LearningCommandResult<LearningLessonAdmin>> {
    return this.changeLessonEvents(
      (await this.lessonEventOwner(this.deps.db, lessonEventId)).lessonId,
      { change: "remove", lessonEventId },
      expectedVersion,
      complete,
      rule,
    );
  }

  /** The media rule of a step's type — what the host validates an upload against. */
  async mediaRuleOf(
    stepId: string,
  ): Promise<{ step: LearningStepRow; media: LearningMediaDef }> {
    const owner = await courseOfStep(this.deps.db, stepId);
    if (!owner || owner.step.removedAt) throw notFound("step");
    // Refused before the host stores the upload; `setStepMedia` re-checks under lock.
    if (owner.lesson.state === "published")
      throw new LearningServerError("INVALID_TRANSITION", PUBLISHED_READ_ONLY);
    const media = elementType(owner.step.type)?.media;
    if (!media) throw fieldError("file", "this step type carries no file");
    return { step: owner.step, media };
  }

  /**
   * EARS-32 — the image slot of a live `image-choice` question of a draft
   * lesson, read before the host stores the upload; `setQuestionMedia`
   * re-checks under lock. The test step's version guards the write.
   */
  async questionMediaRuleOf(
    questionId: string,
  ): Promise<{ testId: string; media: LearningMediaDef }> {
    const [question] = await this.deps.db
      .select()
      .from(learningQuestions)
      .where(eq(learningQuestions.id, questionId));
    if (!question || question.removedAt) throw notFound("question");
    const lessonId = await this.testOutLessonOf(this.deps.db, question.testId);
    const step = lessonId
      ? null
      : await courseOfStep(this.deps.db, question.testId);
    const owner = lessonId
      ? await courseOfLesson(this.deps.db, lessonId)
      : step;
    if (!owner || step?.step.removedAt) throw notFound("question");
    if (owner.lesson.state === "published")
      throw new LearningServerError("INVALID_TRANSITION", PUBLISHED_READ_ONLY);
    const media = questionFormat(question.format).image;
    if (!media)
      throw fieldError("file", "this question format carries no image");
    return { testId: question.testId, media };
  }

  /**
   * EARS-32 — attach the uploaded 012 image and its alt text to an
   * `image-choice` question (after the question's save; required at publish,
   * EARS-4). The write bumps the version of what holds the test and answers
   * with it: the test step, or the lesson of a test-out test (EARS-20);
   * `onReleased` enqueues the replaced object's cleanup in this same transaction.
   */
  async setQuestionMedia(
    questionId: string,
    media: { ref: string; alt: string },
    expectedVersion: number,
    onReleased: (tx: LearningTx, objectKey: string) => Promise<void>,
    complete: LearningComplete = noComplete,
  ): Promise<LearningCommandResult<LearningStepAdmin | LearningLessonAdmin>> {
    return this.deps.transaction(async (tx) => {
      const [question] = await tx
        .select()
        .from(learningQuestions)
        .where(eq(learningQuestions.id, questionId));
      if (!question || question.removedAt) throw notFound("question");
      const lessonId = await this.testOutLessonOf(tx, question.testId);
      const step = lessonId
        ? null
        : await this.lockStep(tx, question.testId, expectedVersion);
      if (lessonId) await this.lockDraftLesson(tx, lessonId);
      const [locked] = await tx
        .select()
        .from(learningQuestions)
        .where(eq(learningQuestions.id, questionId))
        .for("update");
      if (!locked || locked.removedAt) throw notFound("question");
      if (!questionFormat(locked.format).image)
        throw fieldError("file", "this question format carries no image");
      await tx
        .update(learningQuestions)
        .set({ mediaRef: media.ref, mediaAlt: media.alt })
        .where(eq(learningQuestions.id, questionId));
      // The cleanup worker re-checks every registered reference before deleting.
      if (locked.mediaRef && locked.mediaRef !== media.ref)
        await onReleased(tx, locked.mediaRef);
      if (step)
        return this.finishStep(tx, await this.bumpStep(tx, step, {}), complete);
      return this.finishLesson(
        tx,
        await this.bumpLesson(tx, lessonId!, expectedVersion, {}),
        complete,
      );
    });
  }

  /** The lesson whose test-out test this is; null for a step's test. */
  private async testOutLessonOf(
    db: LearningServerDeps["db"] | LearningTx,
    testId: string,
  ): Promise<string | null> {
    const [row] = await db
      .select({ lessonId: learningTests.scopeItem })
      .from(learningTests)
      .where(eq(learningTests.id, testId));
    return row?.lessonId ?? null;
  }

  /**
   * EARS-2 — the illustration slot of a card of a draft lesson, read before the
   * host stores the upload; `setCardImage` re-checks under lock.
   */
  async cardImageRuleOf(
    stepId: string,
    cardId: string,
  ): Promise<{ media: LearningMediaDef }> {
    const owner = await courseOfStep(this.deps.db, stepId);
    if (!owner || owner.step.removedAt) throw notFound("step");
    if (owner.step.type !== "microlearning")
      throw fieldError("file", "this step type has no cards");
    if (!storedCards(owner.step.payload).some((c) => c.cardId === cardId))
      throw notFound("card");
    if (owner.lesson.state === "published")
      throw new LearningServerError("INVALID_TRANSITION", PUBLISHED_READ_ONLY);
    return { media: QUESTION_IMAGE };
  }

  /**
   * EARS-2 — attach an uploaded 012 image with its alt text to a card, or take
   * the illustration off (`null`; it is optional). Bumps the step's version;
   * `onReleased` queues the replaced object's cleanup in this transaction.
   */
  async setCardImage(
    stepId: string,
    cardId: string,
    image: { ref: string; alt: string } | null,
    expectedVersion: number,
    onReleased: LearningMediaReleased,
    complete: LearningComplete = noComplete,
  ): Promise<LearningCommandResult<LearningStepAdmin>> {
    return this.deps.transaction(async (tx) => {
      const current = await this.lockStep(tx, stepId, expectedVersion);
      const cards = storedCards(current.payload);
      const card = cards.find((c) => c.cardId === cardId);
      if (current.type !== "microlearning" || !card) throw notFound("card");
      const row = await this.bumpStep(tx, current, {
        payload: {
          cards: cards.map((c) => (c === card ? { ...c, image } : c)),
        },
      });
      if (card.image && card.image.ref !== image?.ref)
        await onReleased(tx, card.image.ref);
      return this.finishStep(tx, row, complete);
    });
  }

  /**
   * EARS-28 — attach the uploaded 012 media object to a step. The host has
   * already stored the object under a server-generated key; `onReleased`
   * enqueues the replaced object's cleanup in this same transaction.
   */
  async setStepMedia(
    stepId: string,
    media: { ref: string; contentType: string; sizeBytes: number },
    expectedVersion: number,
    onReleased: (tx: LearningTx, objectKey: string) => Promise<void>,
    complete: LearningComplete = noComplete,
  ): Promise<LearningCommandResult<LearningStepAdmin>> {
    return this.deps.transaction(async (tx) => {
      const current = await this.lockStep(tx, stepId, expectedVersion);
      const row = await this.bumpStep(tx, current, {
        mediaRef: media.ref,
        mediaContentType: media.contentType,
        mediaSizeBytes: media.sizeBytes,
      });
      if (current.mediaRef && current.mediaRef !== media.ref)
        await onReleased(tx, current.mediaRef);
      return this.finishStep(tx, row, complete);
    });
  }

  /**
   * EARS-28 — set a `video` step's source: the 006 provider abstraction, as a
   * 014 recording (`{ provider, embedRef }`, validated per provider). The API
   * never fetches what it points at.
   */
  async setStepSource(
    stepId: string,
    raw: SetLearningStepSourceRequest,
    expectedVersion: number,
    complete: LearningComplete = noComplete,
  ): Promise<LearningCommandResult<LearningStepAdmin>> {
    const parsed = SetLearningStepSourceRequestSchema.safeParse(raw);
    if (!parsed.success) {
      const issue = parsed.error.issues[0]!;
      throw fieldError(issue.path.join(".") || "source", issue.message);
    }
    // EARS-10 — a video step is credited from the provider player's own clock;
    // a provider whose embed reports none (cdnvideo, #4055) could never reach
    // the «viewed» condition, so it is refused for a step.
    if (!STREAM_PROVIDER_HAS_PARENT_API[parsed.data.provider])
      throw fieldError(
        "provider",
        "this provider reports no playback position; a step video needs one",
      );
    return this.deps.transaction(async (tx) => {
      const current = await this.lockStep(tx, stepId, expectedVersion);
      if (!elementType(current.type)?.providerSource)
        throw fieldError("provider", "this step type plays no provider video");
      const row = await this.bumpStep(tx, current, {
        provider: parsed.data.provider,
        embedRef: parsed.data.embedRef,
      });
      return this.finishStep(tx, row, complete);
    });
  }

  /**
   * EARS-35 — set a series part's source: the 006 provider abstraction with
   * its media length, as a `video` step's. Allowed on a published lesson too
   * (a branch's source stays editable); the part keeps its id.
   */
  async setSeriesPartSource(
    stepId: string,
    partId: string,
    raw: SetLearningSeriesPartSourceRequest,
    expectedVersion: number,
    complete: LearningComplete = noComplete,
  ): Promise<LearningCommandResult<LearningStepAdmin>> {
    const parsed = SetLearningSeriesPartSourceRequestSchema.safeParse(raw);
    if (!parsed.success) {
      const issue = parsed.error.issues[0]!;
      throw fieldError(issue.path.join(".") || "source", issue.message);
    }
    // EARS-10 — credited from the provider player's own clock, as a video step.
    if (!STREAM_PROVIDER_HAS_PARENT_API[parsed.data.provider])
      throw fieldError(
        "provider",
        "this provider reports no playback position; a step video needs one",
      );
    return this.deps.transaction(async (tx) => {
      const current = await this.lockStep(tx, stepId, expectedVersion, {
        seriesOnPublished: true,
      });
      if (current.type !== SERIES)
        throw fieldError("partId", "this step type has no series parts");
      // EARS-35/42 — on a published lesson too: a replaced intro or branch
      // video is a legitimate edit of a live lesson and touches no completion.
      const stored = LearningSeriesPayloadStoredSchema.parse(current.payload);
      const source = {
        provider: parsed.data.provider,
        embedRef: parsed.data.embedRef,
        durationSec: parsed.data.durationSec,
      };
      if (
        stored.intro.partId !== partId &&
        !stored.options.some((o) => o.partId === partId)
      )
        throw notFound("part");
      const intro =
        stored.intro.partId === partId
          ? { ...stored.intro, ...source }
          : stored.intro;
      const options = stored.options.map((o) =>
        o.partId === partId ? { ...o, ...source } : o,
      );
      const row = await this.bumpStep(tx, current, {
        payload: { ...stored, intro, options },
      });
      return this.finishStep(tx, row, complete);
    });
  }

  /**
   * EARS-47 — a handoff Kinescope reported `done` sets its target's source to
   * `kinescope` + the video id (a series part also its media length), inside
   * the host's transaction with the handoff transition. Never an admin write:
   * no `If-Match`, the step's version is bumped so an open editor reloads.
   * Lock order as every step write (lesson, then step). A removed step, or a
   * part no longer in the series, is left alone (`false`).
   */
  async applyKinescopeSource(
    tx: LearningTx,
    target: {
      stepId: string;
      partId: string | null;
      videoId: string;
      durationSec: number | null;
    },
  ): Promise<boolean> {
    const [owner] = await tx
      .select({ lessonId: learningSteps.lessonId })
      .from(learningSteps)
      .where(eq(learningSteps.id, target.stepId));
    if (!owner) return false;
    await this.lockLesson(tx, owner.lessonId);
    const [current] = await tx
      .select()
      .from(learningSteps)
      .where(eq(learningSteps.id, target.stepId))
      .for("update");
    if (!current || current.removedAt) return false;
    if (target.partId === null) {
      if (current.type !== "video") return false;
      await this.bumpStep(tx, current, {
        provider: "kinescope",
        embedRef: target.videoId,
      });
      return true;
    }
    // A part's media length must be Kinescope's own (EARS-37): never guessed.
    if (current.type !== SERIES || target.durationSec === null) return false;
    const stored = LearningSeriesPayloadStoredSchema.parse(current.payload);
    const source = {
      provider: "kinescope" as const,
      embedRef: target.videoId,
      durationSec: Math.min(
        86_400,
        Math.max(1, Math.round(target.durationSec)),
      ),
    };
    const known =
      stored.intro.partId === target.partId ||
      stored.options.some((o) => o.partId === target.partId);
    if (!known) return false;
    const intro =
      stored.intro.partId === target.partId
        ? { ...stored.intro, ...source }
        : stored.intro;
    const options = stored.options.map((o) =>
      o.partId === target.partId ? { ...o, ...source } : o,
    );
    await this.bumpStep(tx, current, {
      payload: { ...stored, intro, options },
    });
    return true;
  }

  /**
   * EARS-45 — the step a video upload may start on, by the rule of its
   * source write: a `video` step of a draft lesson (EARS-28), a series part
   * also on a published lesson (EARS-35). Refusals are the source endpoints'.
   */
  async assertVideoTarget(
    tx: LearningTx,
    stepId: string,
    partId: string | null,
  ): Promise<void> {
    const [owner] = await tx
      .select({ lessonId: learningSteps.lessonId, type: learningSteps.type })
      .from(learningSteps)
      .where(eq(learningSteps.id, stepId));
    if (!owner) throw notFound("step");
    if (owner.type === SERIES) await this.lockLesson(tx, owner.lessonId);
    else await this.lockDraftLesson(tx, owner.lessonId);
    const [row] = await tx
      .select()
      .from(learningSteps)
      .where(eq(learningSteps.id, stepId));
    if (!row || row.removedAt) throw notFound("step");
    if (partId === null) {
      if (row.type !== "video")
        throw fieldError("partId", "this step type plays no single video");
      return;
    }
    if (row.type !== SERIES)
      throw fieldError("partId", "this step type has no series parts");
    const stored = LearningSeriesPayloadStoredSchema.parse(row.payload);
    if (
      stored.intro.partId !== partId &&
      !stored.options.some((o) => o.partId === partId)
    )
      throw notFound("part");
  }

  /** EARS-35 — which of these series parts any doctor holds a fact on. */
  private async playedParts(
    tx: LearningServerDeps["db"] | LearningTx,
    stepId: string,
    partIds: readonly string[],
  ): Promise<string[]> {
    if (partIds.length === 0) return [];
    const part = sql<string>`${learningFacts.data}->>'partId'`;
    const rows = await tx
      .selectDistinct({ partId: part })
      .from(learningFacts)
      .where(
        and(eq(learningFacts.stepId, stepId), inArray(part, [...partIds])),
      );
    const played = new Set(rows.map((r) => r.partId));
    return partIds.filter((id) => played.has(id));
  }

  private async lessonStateOf(
    tx: LearningTx,
    lessonId: string,
  ): Promise<string | undefined> {
    const [row] = await tx
      .select({ state: learningLessons.state })
      .from(learningLessons)
      .where(eq(learningLessons.id, lessonId));
    return row?.state;
  }

  // ── Rules (EARS-5, EARS-9, EARS-29) ───────────────────────────────────────

  async presets(): Promise<LearningPreset[]> {
    const rows = await this.deps.db
      .select()
      .from(learningPresets)
      .orderBy(asc(learningPresets.name));
    return rows.map(toPreset);
  }

  /** EARS-29 — a scope's own values and every setting's effective value with its origin. */
  async scopeRules(
    kind: LearningScopeKind,
    scopeId: string,
  ): Promise<LearningScopeRules> {
    const { path, chain } = await this.scopeChain(this.deps.db, kind, scopeId);
    const layers = await loadLayersFor(this.deps.db, chain);
    const own = layers.layer(kind, scopeId);
    const [row] = await this.deps.db
      .select({ version: learningRuleLayers.version })
      .from(learningRuleLayers)
      .where(
        and(
          eq(learningRuleLayers.scopeKind, kind),
          eq(learningRuleLayers.scopeId, scopeId),
        ),
      );
    return {
      scopeKind: kind,
      scopeId,
      layerVersion: row?.version ?? 0,
      authority: await this.authorityIn(this.deps.db, kind, scopeId, false),
      appliedPreset: own?.preset ?? null,
      values: own?.values ?? {},
      effective: LEARNING_SETTING_KEYS.map((key) => {
        const r = layers.resolve(key, path);
        return { key, value: r.value, level: r.level, preset: r.preset };
      }) as LearningScopeRules["effective"],
    };
  }

  /**
   * EARS-29 — replace a scope's own values (an override, or «Вернуть
   * унаследованное» by leaving a key out). `expectedVersion` 0 = no row yet.
   */
  async setScopeValues(
    kind: LearningScopeKind,
    scopeId: string,
    rawValues: unknown,
    expectedVersion: number,
    complete: LearningComplete = noComplete,
    change: LearningRuleChangeInput = DEFAULT_RULE_CHANGE,
  ): Promise<LearningCommandResult<LearningScopeRules>> {
    const { result, ruleChange } = await this.deps.transaction(async (tx) => {
      change.authorize?.(await this.authorityIn(tx, kind, scopeId, true));
      const values = await this.checkedValues(tx, kind, scopeId, rawValues);
      const ruleChange = await this.recordChange(
        tx,
        kind,
        scopeId,
        values,
        change,
      );
      await this.writeLayer(tx, kind, scopeId, expectedVersion, {
        values,
        keepPreset: true,
      });
      return {
        result: await this.finishRules(tx, kind, scopeId, complete),
        ruleChange,
      };
    });
    // EARS-31 — the save is the truth once committed: the recompute runs
    // after it, in the background, and never holds the editor.
    if (ruleChange) void finishRuleChange(this.deps, ruleChange);
    return result;
  }

  /**
   * EARS-30 — who may change a scope's rules: a scope a published course
   * resolves through (and the platform layer) takes the rules editor; a draft
   * course's scopes stay with the staff who edit that course.
   */
  async rulesAuthority(
    kind: LearningScopeKind,
    scopeId: string,
  ): Promise<LearningRulesAuthority> {
    return this.authorityIn(this.deps.db, kind, scopeId, false);
  }

  /**
   * EARS-30 — the authority from `first_published_at`: a course once
   * published stays with the rules editor after an unpublish. With `lock`,
   * the scope's courses are held `FOR UPDATE` until the saving transaction
   * ends, so a concurrent first publish waits for the save (or the save sees
   * the publish).
   */
  private async authorityIn(
    db: LearningServerDeps["db"] | LearningTx,
    kind: LearningScopeKind,
    scopeId: string,
    lock: boolean,
  ): Promise<LearningRulesAuthority> {
    if (kind === "platform") return "rules-editor";
    await this.scopeChain(db, kind, scopeId);
    if (lock) {
      // Lock every course under the scope, governed or not: a draft one may
      // be published concurrently.
      const ids = await this.coursesOfScope(db, kind, scopeId);
      if (ids.length > 0)
        await db
          .select({ id: learningCourses.id })
          .from(learningCourses)
          .where(inArray(learningCourses.id, ids))
          .for("update");
    }
    const governed = await governedCoursesUnder(db, kind, scopeId);
    return governed.length > 0 ? "rules-editor" : "course-editor";
  }

  /** The ids of the courses whose items resolve through a non-platform scope. */
  private async coursesOfScope(
    db: LearningServerDeps["db"] | LearningTx,
    kind: Exclude<LearningScopeKind, "platform">,
    scopeId: string,
  ): Promise<string[]> {
    if (kind === "school")
      return (
        await db
          .select({ id: learningCourses.id })
          .from(learningCourses)
          .where(eq(learningCourses.schoolId, scopeId))
      ).map((r) => r.id);
    const course =
      kind === "course"
        ? await courseById(db, scopeId)
        : kind === "module"
          ? (await courseOfModule(db, scopeId))?.course
          : kind === "lesson"
            ? (await courseOfLesson(db, scopeId))?.course
            : (await courseOfStep(db, scopeId))?.course;
    return course ? [course.id] : [];
  }

  /** EARS-31 — the change dialog's count under the new values; nothing is written. */
  async previewScopeValues(
    kind: LearningScopeKind,
    scopeId: string,
    rawValues: unknown,
  ): Promise<LearningRuleChangePreview> {
    const values = await this.checkedValues(
      this.deps.db,
      kind,
      scopeId,
      rawValues,
    );
    const before = await this.ownValues(this.deps.db, kind, scopeId);
    if (!decidesCompletion(before, values))
      return { affectedDoctors: 0, toDone: 0, toNotDone: 0 };
    return previewRuleChange(
      this.deps.db,
      { subject: "settings", kind, scopeId, values },
      this.now(),
    );
  }

  /** The values a scope's own layer holds; none without a layer. */
  private async ownValues(
    db: LearningServerDeps["db"] | LearningTx,
    kind: LearningScopeKind,
    scopeId: string,
  ): Promise<LearningSettingValues> {
    const [row] = await db
      .select({ values: learningRuleLayers.values })
      .from(learningRuleLayers)
      .where(
        and(
          eq(learningRuleLayers.scopeKind, kind),
          eq(learningRuleLayers.scopeId, scopeId),
        ),
      );
    return (row?.values ?? {}) as LearningSettingValues;
  }

  /** EARS-9, EARS-29 — one preset. */
  async preset(presetId: string): Promise<LearningPreset> {
    const [row] = await this.deps.db
      .select()
      .from(learningPresets)
      .where(eq(learningPresets.id, presetId));
    if (!row) throw notFound("preset");
    return toPreset(row);
  }

  /**
   * EARS-9, EARS-29 — replace a preset's values. A preset is copied into a
   * layer when applied, so a change reaches only later «Применить пресет».
   */
  async updatePreset(
    presetId: string,
    rawValues: unknown,
    expectedVersion: number,
    complete: LearningComplete = noComplete,
  ): Promise<LearningCommandResult<LearningPreset>> {
    return this.deps.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(learningPresets)
        .where(eq(learningPresets.id, presetId))
        .for("update");
      if (!current) throw notFound("preset");
      if (current.version !== expectedVersion) throw stale();
      // A preset applies on a school or a course; it names no item.
      const check = validateSettingValues(
        rawValues,
        "course",
        EMPTY_RULE_SCOPE,
      );
      if (!check.ok)
        throw new LearningServerError(
          "VALIDATION_FAILED",
          "the preset is refused",
          check.issues,
        );
      const [row] = await tx
        .update(learningPresets)
        .set({
          values: check.values,
          version: current.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(learningPresets.id, presetId))
        .returning();
      const result = {
        status: 200 as const,
        body: toPreset(row!),
        etag: taxonomyETag(row!.version),
      };
      await complete(tx, result);
      return result;
    });
  }

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  /** EARS-6 — a scope's new own values, validated (the platform layer holds every key). */
  private async checkedValues(
    db: LearningServerDeps["db"] | LearningTx,
    kind: LearningScopeKind,
    scopeId: string,
    rawValues: unknown,
  ): Promise<LearningSettingValues> {
    const { ruleScope } = await this.scopeChain(db, kind, scopeId);
    const check = validateSettingValues(rawValues, kind, ruleScope);
    if (!check.ok)
      throw new LearningServerError(
        "VALIDATION_FAILED",
        "the rules are refused",
        check.issues,
      );
    if (kind === "platform") {
      const missing = LEARNING_SETTING_KEYS.filter(
        (k) => !Object.hasOwn(check.values, k),
      );
      if (missing.length > 0)
        throw new LearningServerError(
          "VALIDATION_FAILED",
          "the platform layer holds every setting",
          missing.map((k) => ({
            path: `values.${k}`,
            message: "required on the platform layer",
          })),
        );
    }
    return check.values;
  }

  /**
   * EARS-31 — on a scope a published course resolves through, a save that
   * changes the values is a rule change: its record and, under «keep», the
   * `completion-kept` facts, in the saving transaction before the layer is
   * written. Null on a draft scope or an unchanged save. A change that decides
   * no completion is always «keep», whatever the request says (023 EARS-16).
   */
  private async recordChange(
    tx: LearningTx,
    kind: LearningScopeKind,
    scopeId: string,
    values: LearningSettingValues,
    change: LearningRuleChangeInput,
  ): Promise<string | null> {
    const governed = await governedCoursesUnder(tx, kind, scopeId);
    if (governed.length === 0) return null;
    const before = await this.ownValues(tx, kind, scopeId);
    if (changedSettings(before, values).length === 0) return null;
    return recordRuleChange(tx, {
      change: { subject: "settings", kind, scopeId, values },
      before,
      after: values,
      earnedProgress: decidesCompletion(before, values)
        ? change.earnedProgress
        : "keep",
      actorSub: change.actorSub,
      now: this.now(),
    });
  }

  /** EARS-9 — apply a preset on a school or a course: one layer written, every other kept. */
  async applyPreset(
    kind: "school" | "course",
    scopeId: string,
    presetId: string,
    expectedVersion: number,
    complete: LearningComplete = noComplete,
    change: LearningRuleChangeInput = DEFAULT_RULE_CHANGE,
  ): Promise<LearningCommandResult<LearningScopeRules>> {
    const { result, ruleChange } = await this.deps.transaction(async (tx) => {
      change.authorize?.(await this.authorityIn(tx, kind, scopeId, true));
      const [preset] = await tx
        .select()
        .from(learningPresets)
        .where(eq(learningPresets.id, presetId));
      if (!preset) throw fieldError("presetId", "unknown preset");
      const [current] = await tx
        .select()
        .from(learningRuleLayers)
        .where(
          and(
            eq(learningRuleLayers.scopeKind, kind),
            eq(learningRuleLayers.scopeId, scopeId),
          ),
        );
      const values = applyPresetValues(
        (current?.values ?? {}) as LearningSettingValues,
        preset.values as LearningSettingValues,
      );
      const ruleChange = await this.recordChange(
        tx,
        kind,
        scopeId,
        values,
        change,
      );
      await this.writeLayer(tx, kind, scopeId, expectedVersion, {
        values,
        presetId: preset.id,
      });
      return {
        result: await this.finishRules(tx, kind, scopeId, complete),
        ruleChange,
      };
    });
    // EARS-31 — the save is the truth once committed: the recompute runs
    // after it, in the background, and never holds the editor.
    if (ruleChange) void finishRuleChange(this.deps, ruleChange);
    return result;
  }

  // ── internals ─────────────────────────────────────────────────────────────

  private async assertProject(
    tx: LearningTx,
    projectId: string,
    issues: Array<{ path: string; message: string }>,
  ): Promise<void> {
    const [project] = await tx
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.id, projectId));
    if (!project)
      issues.push({ path: "projectId", message: "unknown project" });
  }

  private liveSteps(
    db: LearningServerDeps["db"] | LearningTx,
    lessonId: string,
  ): Promise<LearningStepRow[]> {
    return db
      .select()
      .from(learningSteps)
      .where(
        and(
          eq(learningSteps.lessonId, lessonId),
          isNull(learningSteps.removedAt),
        ),
      )
      .orderBy(asc(learningSteps.position), asc(learningSteps.createdAt));
  }

  /** The lesson row, locked for the transaction (the first lock of every lesson write). */
  private async lockLesson(
    tx: LearningTx,
    lessonId: string,
  ): Promise<LearningLessonRow> {
    const [row] = await tx
      .select()
      .from(learningLessons)
      .where(eq(learningLessons.id, lessonId))
      .for("update");
    if (!row) throw notFound("lesson");
    return row;
  }

  /** {@link lockLesson}, refusing a published lesson ({@link PUBLISHED_READ_ONLY}). */
  private async lockDraftLesson(
    tx: LearningTx,
    lessonId: string,
  ): Promise<LearningLessonRow> {
    const row = await this.lockLesson(tx, lessonId);
    if (row.state === "published")
      throw new LearningServerError("INVALID_TRANSITION", PUBLISHED_READ_ONLY);
    return row;
  }

  /**
   * The step for a write: its lesson locked and draft first, then the step.
   * `seriesOnPublished` admits a series step of a published lesson (EARS-35:
   * its option edits and part sources); the caller bounds what it writes.
   */
  private async lockStep(
    tx: LearningTx,
    stepId: string,
    expectedVersion: number,
    opts: { seriesOnPublished?: boolean } = {},
  ): Promise<LearningStepRow> {
    const [owner] = await tx
      .select({ lessonId: learningSteps.lessonId, type: learningSteps.type })
      .from(learningSteps)
      .where(eq(learningSteps.id, stepId));
    if (!owner) throw notFound("step");
    if (opts.seriesOnPublished && owner.type === SERIES)
      await this.lockLesson(tx, owner.lessonId);
    else await this.lockDraftLesson(tx, owner.lessonId);
    const [row] = await tx
      .select()
      .from(learningSteps)
      .where(eq(learningSteps.id, stepId))
      .for("update");
    if (!row || row.removedAt) throw notFound("step");
    if (row.version !== expectedVersion) throw stale();
    return row;
  }

  private async bumpStep(
    tx: LearningTx,
    current: LearningStepRow,
    set: Partial<LearningStepRow>,
  ): Promise<LearningStepRow> {
    const [row] = await tx
      .update(learningSteps)
      .set({ ...set, version: current.version + 1, updatedAt: new Date() })
      .where(eq(learningSteps.id, current.id))
      .returning();
    return row!;
  }

  private async bumpLesson(
    tx: LearningTx,
    lessonId: string,
    expectedVersion: number,
    set: Partial<LearningLessonRow>,
  ): Promise<LearningLessonRow> {
    const [current] = await tx
      .select()
      .from(learningLessons)
      .where(eq(learningLessons.id, lessonId))
      .for("update");
    if (!current) throw notFound("lesson");
    if (current.version !== expectedVersion) throw stale();
    const [row] = await tx
      .update(learningLessons)
      .set({ ...set, version: current.version + 1, updatedAt: new Date() })
      .where(eq(learningLessons.id, lessonId))
      .returning();
    return row!;
  }

  private async finishLesson(
    tx: LearningTx,
    row: LearningLessonRow,
    complete: LearningComplete,
    status: 200 | 201 = 200,
  ): Promise<LearningCommandResult<LearningLessonAdmin>> {
    const result = {
      status,
      body: await this.lessonBody(tx, row),
      etag: taxonomyETag(row.version),
    };
    await complete(tx, result);
    return result;
  }

  private async finishStep(
    tx: LearningTx,
    row: LearningStepRow,
    complete: LearningComplete,
  ): Promise<LearningCommandResult<LearningStepAdmin>> {
    const result = {
      status: 200 as const,
      body: await this.stepBody(tx, row),
      etag: taxonomyETag(row.version),
    };
    await complete(tx, result);
    return result;
  }

  private async finishRules(
    tx: LearningTx,
    kind: LearningScopeKind,
    scopeId: string,
    complete: LearningComplete,
  ): Promise<LearningCommandResult<LearningScopeRules>> {
    const body = await this.scopeRulesIn(tx, kind, scopeId);
    const result = {
      status: 200 as const,
      body,
      etag: taxonomyETag(body.layerVersion),
    };
    await complete(tx, result);
    return result;
  }

  private async scopeRulesIn(
    tx: LearningTx,
    kind: LearningScopeKind,
    scopeId: string,
  ): Promise<LearningScopeRules> {
    // Same read as `scopeRules`, inside the command's transaction.
    const self = new LearningAdminService({ ...this.deps, db: tx as never });
    return self.scopeRules(kind, scopeId);
  }

  private async writeLayer(
    tx: LearningTx,
    kind: LearningScopeKind,
    scopeId: string,
    expectedVersion: number,
    change: {
      values: LearningSettingValues;
      presetId?: string;
      keepPreset?: boolean;
    },
  ): Promise<void> {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext(${`learning-layer:${kind}:${scopeId}`}))`,
    );
    const [current] = await tx
      .select()
      .from(learningRuleLayers)
      .where(
        and(
          eq(learningRuleLayers.scopeKind, kind),
          eq(learningRuleLayers.scopeId, scopeId),
        ),
      )
      .for("update");
    if ((current?.version ?? 0) !== expectedVersion) throw stale();
    const appliedPresetId =
      change.presetId ?? (change.keepPreset ? current?.appliedPresetId : null);
    if (!current) {
      await tx.insert(learningRuleLayers).values({
        scopeKind: kind,
        scopeId,
        values: change.values,
        appliedPresetId: appliedPresetId ?? null,
      });
      return;
    }
    await tx
      .update(learningRuleLayers)
      .set({
        values: change.values,
        appliedPresetId: appliedPresetId ?? null,
        version: current.version + 1,
        updatedAt: new Date(),
      })
      .where(eq(learningRuleLayers.id, current.id));
  }

  /**
   * The scope path a setting resolves along, the layers to load, and the items
   * a rule written on this scope may reference (EARS-6 «inside the rule's scope»).
   */
  private async scopeChain(
    db: LearningServerDeps["db"] | LearningTx,
    kind: LearningScopeKind,
    scopeId: string,
  ): Promise<{
    path: LearningScopePath;
    chain: Array<{ kind: LearningScopeKind; id: string }>;
    ruleScope: LearningRuleScope;
  }> {
    if (kind === "platform") {
      if (scopeId !== LEARNING_PLATFORM_SCOPE_ID) throw notFound("scope");
      return { path: {}, chain: [], ruleScope: EMPTY_RULE_SCOPE };
    }
    if (kind === "school") {
      const [school] = await db
        .select({ id: learningSchools.id })
        .from(learningSchools)
        .where(eq(learningSchools.id, scopeId));
      if (!school) throw notFound("school");
      return {
        path: { school: scopeId },
        chain: [{ kind: "school", id: scopeId }],
        ruleScope: EMPTY_RULE_SCOPE,
      };
    }
    let courseRow: LearningCourseRow | undefined;
    let path: LearningScopePath = {};
    if (kind === "course") {
      courseRow = await courseById(db, scopeId);
      if (courseRow)
        path = { school: courseRow.schoolId, course: courseRow.id };
    } else if (kind === "module") {
      const o = await courseOfModule(db, scopeId);
      courseRow = o?.course;
      if (o)
        path = {
          school: o.course.schoolId,
          course: o.course.id,
          module: o.module.id,
        };
    } else if (kind === "lesson") {
      const o = await courseOfLesson(db, scopeId);
      courseRow = o?.course;
      if (o)
        path = {
          school: o.course.schoolId,
          course: o.course.id,
          module: o.module.id,
          lesson: o.lesson.id,
        };
    } else {
      const o = await courseOfStep(db, scopeId);
      courseRow = o?.course;
      if (o)
        path = {
          school: o.course.schoolId,
          course: o.course.id,
          module: o.module.id,
          lesson: o.lesson.id,
          step: o.step.id,
        };
    }
    if (!courseRow) throw notFound(kind);
    const loaded = await loadCourseTree(db, courseRow, false);
    // The items under this scope — what its completion rules may name.
    const inScope = loaded.steps.filter((s) => {
      if (kind === "course") return true;
      if (kind === "step") return s.id === scopeId;
      const lesson = loaded.lessons.find((l) => l.id === s.lessonId);
      if (kind === "lesson") return s.lessonId === scopeId;
      return lesson?.moduleId === scopeId;
    });
    const moduleIds =
      kind === "course"
        ? loaded.modules.map((m) => m.id)
        : kind === "module"
          ? [scopeId]
          : [];
    return {
      path,
      chain: scopesOf(loaded),
      ruleScope: {
        stepIds: new Set(inScope.map((s) => s.id)),
        moduleIds: new Set(moduleIds),
        testStepIds: new Set(
          inScope.filter((s) => s.type === "test").map((s) => s.id),
        ),
      },
    };
  }

  /** Take a test's live questions out of it (their rows stay); whether it had any. */
  private async retireQuestions(
    tx: LearningTx,
    testId: string,
  ): Promise<boolean> {
    const retired = await tx
      .update(learningQuestions)
      .set({ removedAt: new Date() })
      .where(
        and(
          eq(learningQuestions.testId, testId),
          isNull(learningQuestions.removedAt),
        ),
      )
      .returning({ id: learningQuestions.id });
    return retired.length > 0;
  }

  /**
   * A step's test or a lesson's test-out test with its questions and options,
   * replaced as a whole (old rows soft-removed).
   */
  private async writeTest(
    tx: LearningTx,
    test:
      | { stepId: string; kind: LearningLessonTestKind }
      | { lessonId: string; kind: "test-out" },
    questions: readonly LearningTestQuestionInput[],
  ): Promise<void> {
    const [stored] = await tx
      .insert(learningTests)
      .values(
        "stepId" in test
          ? { stepId: test.stepId, kind: test.kind }
          : { scopeItem: test.lessonId, kind: test.kind },
      )
      .onConflictDoUpdate({
        target: learningTests.id,
        set: { kind: test.kind, updatedAt: new Date() },
      })
      .returning({ id: learningTests.id });
    const testId = stored!.id;
    // An `image-choice` question rewritten with its `id` keeps that live
    // question's uploaded image (EARS-32: the image is uploaded after the save).
    const keptImages = new Map<string, { ref: string; alt: string | null }>();
    for (const q of await loadQuestions(tx, testId))
      if (q.format === "image-choice" && q.mediaRef)
        keptImages.set(q.id, { ref: q.mediaRef, alt: q.mediaAlt });
    await this.retireQuestions(tx, testId);
    for (const [qi, q] of questions.entries()) {
      const kept =
        q.format === "image-choice" && q.id ? keptImages.get(q.id) : undefined;
      const [question] = await tx
        .insert(learningQuestions)
        .values({
          testId,
          position: qi + 1,
          format: q.format ?? "choice",
          context: q.context ?? null,
          text: q.text,
          statementTrue: q.format === "statement" ? q.statementTrue : null,
          mediaRef: kept?.ref ?? null,
          mediaAlt: kept?.alt ?? null,
          correctiveText: q.correctiveText ?? null,
          correctiveStepId: q.correctiveStepId ?? null,
        })
        .returning({ id: learningQuestions.id });
      const questionId = question!.id;
      if ("options" in q)
        await tx.insert(learningOptions).values(
          q.options.map((o, oi) => ({
            questionId,
            position: oi + 1,
            text: o.text,
            correct: o.correct,
          })),
        );
      if (q.format === "order")
        await tx
          .insert(learningQuestionItems)
          .values(
            q.items.map((text, ii) => ({ questionId, position: ii + 1, text })),
          );
      if (q.format === "match")
        await tx.insert(learningQuestionPairs).values(
          q.pairs.map((p, pi) => ({
            questionId,
            position: pi + 1,
            leftText: p.left,
            rightText: p.right,
          })),
        );
    }
  }

  /** The admin-written test payload, rebuilt from its rows (what EARS-4 validates). */
  private async storedTestPayload(
    tx: LearningTx,
    step: LearningStepRow,
  ): Promise<unknown> {
    return {
      kind: (step.payload as Record<string, unknown>)["kind"],
      questions: await this.storedQuestions(tx, step.id),
    };
  }

  private async storedQuestions(
    tx: LearningTx,
    testId: string,
  ): Promise<unknown[]> {
    return (await loadQuestions(tx, testId)).map((q) => {
      const format = formatOf(q);
      const options = q.options.map((o) => ({
        text: o.text,
        correct: o.correct,
      }));
      return {
        format,
        ...(q.context ? { context: q.context } : {}),
        text: q.text,
        ...(q.correctiveText ? { correctiveText: q.correctiveText } : {}),
        ...(q.correctiveStepId ? { correctiveStepId: q.correctiveStepId } : {}),
        ...(format === "statement"
          ? { statementTrue: q.statementTrue }
          : format === "order"
            ? { items: q.items.map((i) => i.text) }
            : format === "match"
              ? {
                  pairs: q.pairs.map((p) => ({
                    left: p.leftText,
                    right: p.rightText,
                  })),
                }
              : { options }),
      };
    });
  }

  /** EARS-4 — the positions of a test's `image-choice` questions still missing their image or alt text. */
  private async imagelessQuestions(
    tx: LearningTx,
    testId: string,
  ): Promise<number[]> {
    return (await loadQuestions(tx, testId)).flatMap((q, qi) =>
      questionFormat(q.format).image && !(q.mediaRef && q.mediaAlt) ? [qi] : [],
    );
  }

  private async lessonBody(
    db: LearningServerDeps["db"] | LearningTx,
    row: LearningLessonRow,
  ): Promise<LearningLessonAdmin> {
    const steps = await this.liveSteps(db, row.id);
    const tests = steps.filter((s) => s.type === "test").map((s) => s.id);
    const questions = new Map<string, LearningStepAdmin["questions"]>();
    for (const id of tests) questions.set(id, await this.questionsOf(db, id));
    const testOutId = await this.testOutIdOf(db, row.id);
    const testOutQuestions = testOutId
      ? await this.questionsOf(db, testOutId)
      : [];
    const played = new Map<string, string[] | null>();
    for (const s of steps) played.set(s.id, await this.seriesPlayedOf(db, s));
    return this.toLessonAdmin(
      row,
      steps,
      questions,
      testOutQuestions.length > 0 ? { questions: testOutQuestions } : null,
      await courseStepsOf(db, row.id),
      await lessonEventsOf(db, row.id, this.deps.eventClock, this.now()),
      await this.authorityIn(db, "lesson", row.id, false),
      played,
      await latestVideoUploads(
        db,
        steps.map((s) => s.id),
      ),
    );
  }

  private async stepBody(
    db: LearningServerDeps["db"] | LearningTx,
    row: LearningStepRow,
  ): Promise<LearningStepAdmin> {
    return this.toStepAdmin(
      row,
      row.type === "test" ? await this.questionsOf(db, row.id) : null,
      await this.seriesPlayedOf(db, row),
      (await latestVideoUploads(db, [row.id])).get(row.id),
    );
  }

  /** EARS-42 — the parts of a series step any doctor holds a fact on; null for any other type. */
  private async seriesPlayedOf(
    db: LearningServerDeps["db"] | LearningTx,
    row: LearningStepRow,
  ): Promise<string[] | null> {
    if (row.type !== SERIES) return null;
    const stored = LearningSeriesPayloadStoredSchema.parse(row.payload);
    return this.playedParts(db, row.id, [
      stored.intro.partId,
      ...stored.options.map((o) => o.partId),
    ]);
  }

  private async questionsOf(
    db: LearningServerDeps["db"] | LearningTx,
    testId: string,
  ): Promise<LearningTestQuestionAdmin[]> {
    const rows = await loadQuestions(db, testId);
    return rows.map((q): LearningTestQuestionAdmin => {
      const base = {
        id: q.id,
        context: q.context,
        text: q.text,
        correctiveText: q.correctiveText,
        correctiveStepId: q.correctiveStepId,
      };
      const options = q.options.map((o) => ({
        id: o.id,
        text: o.text,
        correct: o.correct,
      }));
      const format = formatOf(q);
      switch (format) {
        case "choice":
        case "multi":
          return { format, ...base, options };
        case "image-choice":
          return {
            format,
            ...base,
            options,
            image:
              q.mediaRef && q.mediaAlt !== null ? { alt: q.mediaAlt } : null,
          };
        case "statement":
          return { format, ...base, statementTrue: q.statementTrue ?? false };
        case "order":
          return {
            format,
            ...base,
            items: q.items.map((i) => ({ id: i.id, text: i.text })),
          };
        case "match":
          return {
            format,
            ...base,
            pairs: q.pairs.map((p) => ({
              id: p.id,
              left: p.leftText,
              right: p.rightText,
            })),
          };
      }
    });
  }

  private toStepAdmin(
    row: LearningStepRow,
    questions: LearningStepAdmin["questions"],
    playedPartIds: string[] | null,
    uploads?: Map<VideoTargetKey, LearningVideoUpload>,
  ): LearningStepAdmin {
    const current = currentUploads(row, uploads);
    const partUploads =
      row.type === SERIES
        ? Object.fromEntries(
            current.filter(
              (e): e is [string, LearningVideoUpload] => e[0] !== null,
            ),
          )
        : null;
    return {
      id: row.id,
      lessonId: row.lessonId,
      position: row.position,
      type: row.type as LearningElementType,
      title: row.title,
      durationMin: row.durationMin,
      payload:
        row.type === "microlearning"
          ? {
              // The illustration's object key never leaves the server.
              cards: storedCards(row.payload).map(
                (c): LearningMicrolearningCardAdmin => ({
                  ...c,
                  image: c.image ? { alt: c.image.alt } : null,
                }),
              ),
            }
          : ((row.payload ?? {}) as Record<string, unknown>),
      questions,
      media:
        row.mediaRef && row.mediaContentType && row.mediaSizeBytes !== null
          ? { contentType: row.mediaContentType, sizeBytes: row.mediaSizeBytes }
          : null,
      source:
        row.provider && row.embedRef
          ? { provider: row.provider, embedRef: row.embedRef }
          : null,
      partnerOrganisationId: row.partnerOrganisationId,
      playedPartIds,
      videoUpload:
        row.type === "video"
          ? (current.find((e) => e[0] === null)?.[1] ?? null)
          : null,
      partVideoUploads: partUploads,
      version: row.version,
    };
  }

  private toLessonAdmin(
    row: LearningLessonRow,
    steps: LearningStepRow[],
    questions: Map<string, LearningStepAdmin["questions"]>,
    testOut: LearningLessonAdmin["testOut"],
    courseSteps: LearningCourseStepChoice[],
    lessonEvents: LearningLessonEventAdmin[],
    requirementsAuthority: LearningRulesAuthority,
    played: Map<string, string[] | null> = new Map(),
    uploads: Map<string, Map<VideoTargetKey, LearningVideoUpload>> = new Map(),
  ): LearningLessonAdmin {
    return {
      id: row.id,
      moduleId: row.moduleId,
      projectId: row.projectId,
      position: row.position,
      title: row.title,
      description: row.description,
      teaser: row.teaser,
      state: row.state,
      durationMin: steps.reduce((sum, s) => sum + s.durationMin, 0),
      steps: steps.map((s) =>
        this.toStepAdmin(
          s,
          questions.get(s.id) ?? null,
          played.get(s.id) ?? null,
          uploads.get(s.id),
        ),
      ),
      testOut,
      courseSteps,
      events: lessonEvents,
      requirementsAuthority,
      requirementsInForce: requirementsInForce(row),
      version: row.version,
    };
  }
}

/**
 * EARS-36 / EARS-46 — the uploads of the step's CURRENT video targets only: a
 * `video` step's own, a series step's intro and current options' parts. An
 * upload left on a removed option (or on a type that no longer takes video)
 * neither blocks publish nor shows on the admin step.
 */
function currentUploads(
  row: LearningStepRow,
  uploads: Map<VideoTargetKey, LearningVideoUpload> | undefined,
): [VideoTargetKey, LearningVideoUpload][] {
  if (!uploads) return [];
  let targets: VideoTargetKey[];
  if (row.type === "video") targets = [null];
  else if (row.type === SERIES) {
    const stored = LearningSeriesPayloadStoredSchema.parse(row.payload);
    targets = [stored.intro.partId, ...stored.options.map((o) => o.partId)];
  } else targets = [];
  return targets.flatMap((t): [VideoTargetKey, LearningVideoUpload][] => {
    const upload = uploads.get(t);
    return upload ? [[t, upload]] : [];
  });
}
