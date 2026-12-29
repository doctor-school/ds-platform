import {
  directions,
  events,
  experts,
  learningCourses,
  learningFacts,
  learningLessons,
  learningModules,
  learningOptions,
  learningPresets,
  learningQuestionItems,
  learningQuestionPairs,
  learningQuestions,
  learningRuleChanges,
  learningRuleLayers,
  learningSchools,
  learningSteps,
  learningTests,
  expertPubliclyVisible,
  organisations,
  storageKeyOf,
  type LearningCourseRow,
  type LearningSchoolRow,
  type LearningLessonRow,
  type LearningModuleRow,
  type LearningStepRow,
} from "@ds/db";
import {
  DOCTOR_EVENTS_FEED_CLUBS_MAX,
  type LearningElementType,
  type LearningScopeKind,
  type LearningSettingValues,
} from "@ds/schemas";
import {
  and,
  asc,
  count,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  ne,
  notInArray,
  or,
  type SQL,
} from "drizzle-orm";
import {
  LEARNING_PLATFORM_SCOPE_ID,
  type LearningCourseModel,
  type LearningFactModel,
  type LearningLayer,
  type LearningStepModel,
  type LearningTestOutModel,
} from "../model.js";
import {
  evaluateCourse,
  type LearningCourseEvaluator,
  type LearningEvaluation,
} from "../evaluator/evaluator.js";
import { LearningLayers } from "../rules/resolver.js";
import type { LearningDb, LearningTx } from "./deps.js";
import {
  lessonEventRows,
  markedOn,
  metBy,
  requirementsOf,
  type LearningRequirement,
} from "./required-events.js";

// 024 — the reads the services share: a course as the evaluator's tree, the
// rule layers that bear on it and a doctor's facts in it.

type Handle = LearningDb | LearningTx;

export interface LoadedCourse {
  row: LearningCourseRow;
  model: LearningCourseModel;
  modules: LearningModuleRow[];
  lessons: LearningLessonRow[];
  steps: LearningStepRow[];
  /** EARS-62 — what the events of its lessons in force require (a doctor's view only). */
  requirements: LearningRequirement[];
  /** The module of every lesson whose requirements count, one hidden for an edit included. */
  requiringLessons: ReadonlyMap<string, string>;
}

/**
 * EARS-62 — whether what a lesson's events require counts: from its first
 * publish on, also WHILE it is unpublished. `state` speaks for a lesson that
 * code before migration 0102 published.
 */
export const requirementsInForce = (
  lesson: Pick<LearningLessonRow, "state" | "firstPublishedAt">,
): boolean => lesson.state === "published" || lesson.firstPublishedAt !== null;

/**
 * The ONE server evaluation of a loaded course: its tree with the required
 * events, each with the online share the layers resolve for its module (EARS-63).
 */
export function evaluateLoaded(input: {
  loaded: LoadedCourse;
  layers: LearningLayers;
  facts: Iterable<LearningFactModel>;
  now: Date;
  guest?: boolean;
}): { evaluator: LearningCourseEvaluator; evaluation: LearningEvaluation } {
  const { loaded, layers, facts, now, guest = false } = input;
  const { model, requirements } = loaded;
  const course: LearningCourseModel =
    requirements.length === 0
      ? model
      : {
          ...model,
          requiredEvents: requirements.map((r) => ({
            id: r.id,
            metBy: metBy(r),
            markedOn: markedOn(r),
            onlineShare: layers.value("club.onlinePresenceShare", {
              school: model.schoolId,
              course: model.id,
              module: loaded.requiringLessons.get(r.lessonId)!,
            }),
          })),
        };
  return evaluateCourse({ course, layers, facts, now, guest });
}

/**
 * The course tree. `doctorView` keeps only published lessons and the modules
 * that hold one (EARS-4: an unpublished lesson is on no doctor read), but the
 * requirements of one published before stay with the course (EARS-62); removed
 * steps never appear.
 */
export async function loadCourseTree(
  db: Handle,
  course: LearningCourseRow,
  doctorView: boolean,
): Promise<LoadedCourse> {
  const [loaded] = await loadCourseTrees(db, [course], doctorView);
  return loaded!;
}

/** A course as a rule change judges it (EARS-31). */
export interface CourseInForce {
  /** What the doctors see: {@link loadCourseTree} with `doctorView`. */
  visible: LoadedCourse;
  /**
   * The same with its once-published hidden lessons, each with the steps the
   * doctors last saw (`seen_steps`); `visible` itself where it has none.
   */
  whole: LoadedCourse;
}

/**
 * The steps of a lesson hidden for an edit as the doctors last saw them, a step
 * the edit removed included (its row stays); null where it is not hidden.
 */
function seenStepsOf(
  lesson: LearningLessonRow,
  rows: readonly LearningStepRow[],
): LearningStepRow[] | null {
  if (lesson.state === "published" || !lesson.seenSteps) return null;
  return lesson.seenSteps.flatMap((seen) => {
    const row = rows.find((s) => s.id === seen.id);
    return row ? [{ ...row, ...seen, removedAt: null }] : [];
  });
}

/** EARS-31 — the course for a rule change, in one read. */
export async function loadCourseInForce(
  db: Handle,
  course: LearningCourseRow,
): Promise<CourseInForce> {
  const [loaded] = await loadCourseTrees(db, [course], true, true);
  const whole = loaded!;
  return { visible: withHiddenOf(whole, () => false), whole };
}

/** {@link CourseInForce.whole} with only those of its hidden lessons that count. */
export function withHiddenOf(
  whole: LoadedCourse,
  counts: (lessonId: string) => boolean,
): LoadedCourse {
  const lessons = whole.lessons.filter(
    (l) => l.state === "published" || counts(l.id),
  );
  if (lessons.length === whole.lessons.length) return whole;
  const shown = new Set(lessons.map((l) => l.id));
  return {
    ...whole,
    lessons,
    steps: whole.steps.filter((s) => shown.has(s.lessonId)),
    model: {
      ...whole.model,
      modules: whole.model.modules
        .map((m) => ({
          ...m,
          lessons: m.lessons.filter((l) => shown.has(l.id)),
        }))
        .filter((m) => m.lessons.length > 0),
    },
  };
}

/**
 * The trees of several courses in three reads (modules, lessons, steps), in
 * the order given — the 023 school read loads all its courses at once
 * (023-design §4 «One batched read»).
 */
export async function loadCourseTrees(
  db: Handle,
  courses: readonly LearningCourseRow[],
  doctorView: boolean,
  /** With `doctorView`: keep the once-published hidden lessons too ({@link loadCourseInForce}). */
  withHidden = false,
): Promise<LoadedCourse[]> {
  if (courses.length === 0) return [];
  const modules = await db
    .select()
    .from(learningModules)
    .where(
      inArray(
        learningModules.courseId,
        courses.map((c) => c.id),
      ),
    )
    .orderBy(asc(learningModules.position), asc(learningModules.createdAt));
  const moduleIds = modules.map((m) => m.id);
  const inForce =
    moduleIds.length === 0
      ? []
      : await db
          .select()
          .from(learningLessons)
          .where(
            and(
              inArray(learningLessons.moduleId, moduleIds),
              doctorView
                ? or(
                    eq(learningLessons.state, "published"),
                    isNotNull(learningLessons.firstPublishedAt),
                  )
                : undefined,
            ),
          )
          .orderBy(
            asc(learningLessons.position),
            asc(learningLessons.createdAt),
          );
  const lessons =
    doctorView && !withHidden
      ? inForce.filter((l) => l.state === "published")
      : inForce;
  const lessonIds = lessons.map((l) => l.id);
  const stepRows =
    lessonIds.length === 0
      ? []
      : await db
          .select()
          .from(learningSteps)
          .where(
            and(
              inArray(learningSteps.lessonId, lessonIds),
              withHidden ? undefined : isNull(learningSteps.removedAt),
            ),
          )
          .orderBy(asc(learningSteps.position), asc(learningSteps.createdAt));
  const steps = withHidden
    ? lessons.flatMap((l) => {
        const own = stepRows.filter((s) => s.lessonId === l.id);
        return seenStepsOf(l, own) ?? own.filter((s) => s.removedAt === null);
      })
    : stepRows;

  const testOuts = await testOutsOf(db, lessonIds);

  const requirements = doctorView
    ? await requirementsOf(
        db,
        await lessonEventRows(
          db,
          inForce.map((l) => l.id),
        ),
      )
    : [];

  return courses.map((course) => {
    const ownModules = modules.filter((m) => m.courseId === course.id);
    const ownModuleIds = new Set(ownModules.map((m) => m.id));
    const ownLessons = lessons.filter((l) => ownModuleIds.has(l.moduleId));
    const ownLessonIds = new Set(ownLessons.map((l) => l.id));
    const requiringLessons = new Map(
      inForce
        .filter((l) => ownModuleIds.has(l.moduleId))
        .map((l) => [l.id, l.moduleId]),
    );
    const ownSteps = steps.filter((s) => ownLessonIds.has(s.lessonId));
    const model: LearningCourseModel = {
      id: course.id,
      schoolId: course.schoolId,
      modules: ownModules
        .map((m) => ({
          id: m.id,
          title: m.title,
          lessons: ownLessons
            .filter((l) => l.moduleId === m.id)
            .map((l) => ({
              id: l.id,
              title: l.title,
              steps: ownSteps
                .filter((s) => s.lessonId === l.id)
                .map(toStepModel),
              ...(testOuts.has(l.id) ? { testOut: testOuts.get(l.id)! } : {}),
            })),
        }))
        .filter((m) => !doctorView || m.lessons.length > 0),
    };
    return {
      row: course,
      model,
      modules: ownModules,
      lessons: ownLessons,
      steps: ownSteps,
      requirements: requirements.filter((r) =>
        requiringLessons.has(r.lessonId),
      ),
      requiringLessons,
    };
  });
}

/** EARS-20 — the lessons that have a test-out test: one with live questions. */
async function testOutsOf(
  db: Handle,
  lessonIds: readonly string[],
): Promise<Map<string, LearningTestOutModel>> {
  if (lessonIds.length === 0) return new Map();
  const rows = await db
    .select({
      lessonId: learningTests.scopeItem,
      testId: learningTests.id,
      n: count(),
    })
    .from(learningTests)
    .innerJoin(
      learningQuestions,
      and(
        eq(learningQuestions.testId, learningTests.id),
        isNull(learningQuestions.removedAt),
      ),
    )
    .where(inArray(learningTests.scopeItem, [...lessonIds]))
    .groupBy(learningTests.id, learningTests.scopeItem);
  return new Map(
    rows.map((r) => [
      r.lessonId!,
      { testId: r.testId, questionCount: Number(r.n) },
    ]),
  );
}

export function toStepModel(s: LearningStepRow): LearningStepModel {
  return {
    id: s.id,
    type: s.type as LearningElementType,
    title: s.title,
    durationMin: s.durationMin,
    payload: (s.payload ?? {}) as Record<string, unknown>,
  };
}

/** Every rule layer on the path of a course's items, the platform row included (EARS-5). */
export async function loadLayersFor(
  db: Handle,
  scopes: Array<{ kind: LearningScopeKind; id: string }>,
): Promise<LearningLayers> {
  const conditions = [
    and(
      eq(learningRuleLayers.scopeKind, "platform"),
      eq(learningRuleLayers.scopeId, LEARNING_PLATFORM_SCOPE_ID),
    ),
    ...scopes.map((s) =>
      and(
        eq(learningRuleLayers.scopeKind, s.kind),
        eq(learningRuleLayers.scopeId, s.id),
      ),
    ),
  ];
  const rows = await db
    .select({
      layer: learningRuleLayers,
      presetName: learningPresets.name,
      presetValues: learningPresets.values,
    })
    .from(learningRuleLayers)
    .leftJoin(
      learningPresets,
      eq(learningPresets.id, learningRuleLayers.appliedPresetId),
    )
    .where(or(...conditions));
  return new LearningLayers(
    rows.map((r) => toLayer(r.layer, r.presetName, r.presetValues)),
  );
}

export function toLayer(
  layer: typeof learningRuleLayers.$inferSelect,
  presetName: string | null,
  presetValues: unknown,
): LearningLayer {
  return {
    scopeKind: layer.scopeKind as LearningScopeKind,
    scopeId: layer.scopeId,
    values: layer.values as LearningSettingValues,
    preset: presetName,
    ...(presetValues
      ? { presetValues: presetValues as LearningSettingValues }
      : {}),
  };
}

/** The scopes of every item of a loaded course, for {@link loadLayersFor}. */
export function scopesOf(
  loaded: Pick<LoadedCourse, "row" | "modules" | "lessons" | "steps">,
) {
  return [
    { kind: "school" as const, id: loaded.row.schoolId },
    { kind: "course" as const, id: loaded.row.id },
    ...loaded.modules.map((m) => ({ kind: "module" as const, id: m.id })),
    ...loaded.lessons.map((l) => ({ kind: "lesson" as const, id: l.id })),
    ...loaded.steps.map((s) => ({ kind: "step" as const, id: s.id })),
  ];
}

/** A doctor's facts on a course's steps and items (024-design §2 «Facts»). */
export async function loadFacts(
  db: Handle,
  personId: string,
  loaded: LoadedCourse,
): Promise<LearningFactModel[]> {
  const [facts] = await loadFactsOfCourses(db, personId, [loaded]);
  return facts!;
}

/**
 * A doctor's facts on several courses in one read, split per course in the
 * order given (023-design §4 «One batched read»).
 */
export async function loadFactsOfCourses(
  db: Handle,
  personId: string,
  courses: readonly LoadedCourse[],
): Promise<LearningFactModel[][]> {
  if (courses.length === 0) return [];
  const records = await loadFactRecords(db, [personId], courses);
  const changes = await requireAgainChanges(db, courses);
  return courses.map((loaded, i) =>
    countingFacts(records.get(personId)?.[i] ?? [], loaded, changes),
  );
}

/** A stored fact with the instant it happened (EARS-31 compares it with later rule changes). */
export interface LearningFactRecord {
  id: string;
  fact: LearningFactModel;
  occurredAt: Date;
}

/** The changes whose scope governs an item of these courses. */
export function changesGoverning(courses: readonly LoadedCourse[]): SQL {
  return or(
    eq(learningRuleChanges.scopeKind, "platform"),
    inArray(
      learningRuleChanges.scopeId,
      courses.flatMap((c) => [
        c.row.schoolId,
        c.row.id,
        ...c.modules.map((m) => m.id),
        ...c.lessons.map((l) => l.id),
        ...c.steps.map((s) => s.id),
      ]),
    ),
  )!;
}

/** What a rule change is of: a scope's setting values, or a course's required events (EARS-65). */
export type LearningRuleChangeSubject = "settings" | "required-events";

/** EARS-31 — a «require again» rule change: it re-judges every earlier kept credit it covers. */
export interface LearningRequireAgainChange {
  /** EARS-65 — a change of the required events re-judges the course's own credit alone. */
  subject: LearningRuleChangeSubject;
  kind: LearningScopeKind;
  scopeId: string;
  at: Date;
}

/**
 * Several doctors' fact records on several courses in one read: per person,
 * one array per course in the order given.
 */
export async function loadFactRecords(
  db: Handle,
  personIds: readonly string[],
  courses: readonly LoadedCourse[],
): Promise<Map<string, LearningFactRecord[][]>> {
  const out = new Map<string, LearningFactRecord[][]>();
  if (personIds.length === 0 || courses.length === 0) return out;
  const owner = new Map<string, number>();
  courses.forEach((loaded, i) => {
    for (const id of [
      loaded.row.id,
      ...loaded.modules.map((m) => m.id),
      ...loaded.lessons.map((l) => l.id),
      ...loaded.steps.map((s) => s.id),
    ])
      owner.set(id, i);
  });
  // EARS-63 — attendance of an event and a mark by hand on such a row belong to
  // every course they may meet a requirement of.
  const requiring = new Map<string, Set<number>>();
  courses.forEach((loaded, i) => {
    for (const r of loaded.requirements)
      for (const id of [...markedOn(r), ...metBy(r)])
        requiring.set(id, (requiring.get(id) ?? new Set()).add(i));
  });
  // EARS-20 — a test-out credits the steps and lessons before its own lesson:
  // they stay credited WHILE that lesson is hidden for an edit.
  const testedOut = new Map<string, number>();
  courses.forEach((loaded, i) => {
    for (const id of loaded.requiringLessons.keys()) testedOut.set(id, i);
  });
  const stepIds = courses.flatMap((c) => c.steps.map((s) => s.id));
  const itemIds = [
    ...new Set([...owner.keys(), ...requiring.keys(), ...testedOut.keys()]),
  ];
  const rows = await db
    .select({
      id: learningFacts.id,
      personId: learningFacts.personId,
      kind: learningFacts.kind,
      stepId: learningFacts.stepId,
      itemRef: learningFacts.itemRef,
      data: learningFacts.data,
      occurredAt: learningFacts.occurredAt,
    })
    .from(learningFacts)
    .where(
      and(
        inArray(learningFacts.personId, [...personIds]),
        or(
          stepIds.length > 0
            ? inArray(learningFacts.stepId, stepIds)
            : undefined,
          inArray(learningFacts.itemRef, itemIds),
        ),
      ),
    )
    // EARS-37 — in recorded order, so the first `branch-chosen` read is the first chosen.
    .orderBy(asc(learningFacts.recordedAt), asc(learningFacts.id));
  for (const id of personIds)
    out.set(
      id,
      courses.map(() => []),
    );
  for (const r of rows) {
    const i =
      (r.stepId !== null ? owner.get(r.stepId) : undefined) ??
      (r.itemRef !== null ? owner.get(r.itemRef) : undefined) ??
      (r.kind === "test-out-passed" ? testedOut.get(r.itemRef!) : undefined);
    const fact = toFact(r);
    if (!fact) continue;
    const of = i !== undefined ? [i] : (requiring.get(r.itemRef ?? "") ?? []);
    for (const at of of)
      out.get(r.personId)![at]!.push({
        id: r.id,
        fact,
        occurredAt: r.occurredAt,
      });
  }
  return out;
}

/** EARS-31 — the «require again» rule changes on any scope these courses resolve through. */
export async function requireAgainChanges(
  db: Handle,
  courses: readonly LoadedCourse[],
): Promise<LearningRequireAgainChange[]> {
  if (courses.length === 0) return [];
  const rows = await db
    .select({
      subject: learningRuleChanges.subject,
      kind: learningRuleChanges.scopeKind,
      scopeId: learningRuleChanges.scopeId,
      at: learningRuleChanges.at,
    })
    .from(learningRuleChanges)
    .where(
      and(
        eq(learningRuleChanges.earnedProgress, "require-again"),
        changesGoverning(courses),
      ),
    );
  return rows.map((r) => ({
    subject: r.subject as LearningRuleChangeSubject,
    kind: r.kind as LearningScopeKind,
    scopeId: r.scopeId,
    at: r.at,
  }));
}

/**
 * EARS-31 — whether a rule change on a scope bears on an item's completion:
 * the scope holds the item (an ancestor or the item itself) or sits inside it
 * (a step or lesson of a kept module or course).
 */
export function scopeCovers(
  loaded: LoadedCourse,
  scope: { kind: LearningScopeKind; scopeId: string },
  itemId: string,
): boolean {
  if (scope.kind === "platform") return true;
  if (scope.kind === "school") return loaded.row.schoolId === scope.scopeId;
  const parent = new Map<string, string>();
  for (const m of loaded.modules) parent.set(m.id, loaded.row.id);
  for (const l of loaded.lessons) parent.set(l.id, l.moduleId);
  for (const st of loaded.steps) parent.set(st.id, st.lessonId);
  const chain = (id: string): Set<string> => {
    const out = new Set<string>();
    for (let at: string | undefined = id; at; at = parent.get(at)) out.add(at);
    return out;
  };
  return chain(itemId).has(scope.scopeId) || chain(scope.scopeId).has(itemId);
}

/**
 * EARS-31, EARS-65 — whether a change bears on an item's completion: one of the
 * required events on the course's own alone, one of settings where its scope does.
 */
export const changeCovers = (
  loaded: LoadedCourse,
  change: {
    subject: LearningRuleChangeSubject;
    kind: LearningScopeKind;
    scopeId: string;
  },
  itemId: string,
): boolean =>
  change.subject === "required-events"
    ? itemId === loaded.row.id && change.scopeId === loaded.row.id
    : scopeCovers(loaded, change, itemId);

/**
 * EARS-31 — the facts that count: a `completion-kept` credit counts only while
 * no LATER «require again» rule change covers its item. No fact is changed or
 * removed; a re-judged credit is simply not handed to the evaluator.
 */
export function countingFacts(
  records: readonly LearningFactRecord[],
  loaded: LoadedCourse,
  changes: readonly LearningRequireAgainChange[],
): LearningFactModel[] {
  const out: LearningFactModel[] = [];
  for (const { fact, occurredAt } of records) {
    if (
      fact.kind === "completion-kept" &&
      changes.some(
        (c) =>
          c.at.getTime() > occurredAt.getTime() &&
          changeCovers(loaded, c, fact.itemId),
      )
    )
      continue;
    out.push(fact);
  }
  return out;
}

function toFact(r: {
  kind: string;
  stepId: string | null;
  itemRef: string | null;
  data: unknown;
}): LearningFactModel | null {
  const data = (r.data ?? {}) as Record<string, unknown>;
  switch (r.kind) {
    case "position":
      return r.stepId
        ? {
            kind: "position",
            stepId: r.stepId,
            positionSec: Number(data["positionSec"] ?? 0),
            ...(typeof data["mediaDurationSec"] === "number"
              ? { mediaDurationSec: data["mediaDurationSec"] }
              : {}),
            ...(typeof data["partId"] === "string"
              ? { partId: data["partId"] }
              : {}),
          }
        : null;
    case "branch-chosen":
      return r.stepId && typeof data["partId"] === "string"
        ? { kind: "branch-chosen", stepId: r.stepId, partId: data["partId"] }
        : null;
    case "card-viewed":
      return r.stepId && typeof data["cardId"] === "string"
        ? { kind: "card-viewed", stepId: r.stepId, cardId: data["cardId"] }
        : null;
    case "case-answered":
      return r.stepId &&
        typeof data["stageId"] === "string" &&
        typeof data["optionId"] === "string"
        ? {
            kind: "case-answered",
            stepId: r.stepId,
            stageId: data["stageId"],
            optionId: data["optionId"],
          }
        : null;
    case "case-end":
      return r.stepId ? { kind: "case-end", stepId: r.stepId } : null;
    case "opened":
      return r.stepId ? { kind: "opened", stepId: r.stepId } : null;
    // EARS-20 — a test-out attempt has no step: its score completes nothing.
    case "attempt-submitted":
      return r.stepId
        ? {
            kind: "attempt-submitted",
            stepId: r.stepId,
            score: Number(data["score"] ?? 0),
          }
        : null;
    // EARS-20 — `score` and `credited` of the test-out's lesson.
    case "test-out-passed":
      return r.itemRef
        ? {
            kind: "test-out-passed",
            itemId: r.itemRef,
            credited: (data["credited"] ?? []) as string[],
            score: Number(data["score"] ?? 0),
            threshold: Number(data["threshold"] ?? 0),
          }
        : null;
    case "manual-mark":
    case "completion-kept":
      return r.itemRef ? { kind: r.kind, itemId: r.itemRef } : null;
    case "club-attended":
    case "club-attended-withdrawn": {
      const how = data["how"];
      return r.itemRef &&
        typeof data["event"] === "string" &&
        (how === "offline" || how === "online")
        ? {
            kind: r.kind,
            moduleId: r.itemRef,
            eventId: data["event"],
            how,
            share: typeof data["share"] === "number" ? data["share"] : null,
          }
        : null;
    }
    case "event-attended":
    case "event-attended-withdrawn": {
      const how = data["how"];
      return r.itemRef && (how === "offline" || how === "online")
        ? {
            kind: r.kind,
            eventId: r.itemRef,
            how,
            share: typeof data["share"] === "number" ? data["share"] : null,
          }
        : null;
    }
    default:
      return null;
  }
}

/** EARS-13 — each test's live question count, in one read (tests with none are absent). */
export async function questionCounts(
  db: Handle,
  testIds: readonly string[],
): Promise<Map<string, number>> {
  if (testIds.length === 0) return new Map();
  const rows = await db
    .select({ testId: learningQuestions.testId, n: count() })
    .from(learningQuestions)
    .where(
      and(
        inArray(learningQuestions.testId, [...testIds]),
        isNull(learningQuestions.removedAt),
      ),
    )
    .groupBy(learningQuestions.testId);
  return new Map(rows.map((r) => [r.testId, Number(r.n)]));
}

/** A test's live questions with their options, in order. */
export async function loadQuestions(db: Handle, testId: string) {
  const questions = await db
    .select()
    .from(learningQuestions)
    .where(
      and(
        eq(learningQuestions.testId, testId),
        isNull(learningQuestions.removedAt),
      ),
    )
    .orderBy(asc(learningQuestions.position));
  const options =
    questions.length === 0
      ? []
      : await db
          .select()
          .from(learningOptions)
          .where(
            inArray(
              learningOptions.questionId,
              questions.map((q) => q.id),
            ),
          )
          .orderBy(asc(learningOptions.position));
  const ids = questions.map((q) => q.id);
  const items =
    ids.length === 0
      ? []
      : await db
          .select()
          .from(learningQuestionItems)
          .where(inArray(learningQuestionItems.questionId, ids))
          .orderBy(asc(learningQuestionItems.position));
  const pairs =
    ids.length === 0
      ? []
      : await db
          .select()
          .from(learningQuestionPairs)
          .where(inArray(learningQuestionPairs.questionId, ids))
          .orderBy(asc(learningQuestionPairs.position));
  // EARS-32 — every format's rows, as the catalog's `StoredQuestion`.
  return questions.map((q) => ({
    ...q,
    options: options.filter((o) => o.questionId === q.id),
    items: items.filter((i) => i.questionId === q.id),
    pairs: pairs.filter((p) => p.questionId === q.id),
  }));
}

export async function courseById(
  db: Handle,
  id: string,
): Promise<LearningCourseRow | undefined> {
  const [row] = await db
    .select()
    .from(learningCourses)
    .where(eq(learningCourses.id, id));
  return row;
}

export async function courseBySlug(
  db: Handle,
  slug: string,
): Promise<LearningCourseRow | undefined> {
  const [row] = await db
    .select()
    .from(learningCourses)
    .where(eq(learningCourses.slug, slug));
  return row;
}

/**
 * EARS-14 — the course's direction, school and the school's leading expert, on
 * the public read: the expert only when publicly visible (012 — published, not
 * retired, not editorially removed) and the direction only when published and
 * not retired; otherwise that part is null and the course still reads.
 */
export async function coursePlaces(db: Handle, schoolId: string) {
  const [row] = await db
    .select({
      direction: { slug: directions.slug, title: directions.title },
      school: { slug: learningSchools.slug, title: learningSchools.title },
      expert: {
        slug: experts.slug,
        familyName: experts.familyName,
        givenName: experts.givenName,
        patronymic: experts.patronymic,
        professionalRole: experts.professionalRole,
        credentials: experts.credentials,
        affiliation: experts.affiliation,
        photoKey: storageKeyOf(experts.photoFileId),
      },
    })
    .from(learningSchools)
    .leftJoin(
      directions,
      and(
        eq(directions.id, learningSchools.directionId),
        eq(directions.status, "published"),
        isNull(directions.deletedAt),
      ),
    )
    .leftJoin(
      experts,
      and(eq(experts.id, learningSchools.leadExpertId), expertPubliclyVisible),
    )
    .where(eq(learningSchools.id, schoolId));
  return row;
}

/**
 * 023 EARS-15 — the club events of the school's published modules, each once: a
 * module reaches doctors with a published lesson in a published course, an event
 * the feed can show them is neither removed, for experts, draft nor hidden, nor
 * cancelled before its publication. The
 * filter they become is bounded ({@link DOCTOR_EVENTS_FEED_CLUBS_MAX}): past it
 * the oldest events stay out, so the upcoming and the latest ended ones are kept.
 */
export async function clubEventIdsOfSchool(
  db: Handle,
  schoolId: string,
): Promise<string[]> {
  const clubs = db
    .select({ id: learningModules.clubEventId })
    .from(learningModules)
    .innerJoin(
      learningCourses,
      eq(learningCourses.id, learningModules.courseId),
    )
    .innerJoin(
      learningLessons,
      eq(learningLessons.moduleId, learningModules.id),
    )
    .where(
      and(
        eq(learningCourses.schoolId, schoolId),
        eq(learningCourses.state, "published"),
        eq(learningLessons.state, "published"),
      ),
    );
  const rows = await db
    .select({ id: events.id })
    .from(events)
    .where(
      and(
        inArray(events.id, clubs),
        eq(events.recordStatus, "active"),
        eq(events.audience, "doctors"),
        notInArray(events.state, ["draft", "hidden"]),
        or(
          ne(events.state, "cancelled"),
          eq(events.cancelledFrom, "published"),
        ),
      ),
    )
    .orderBy(desc(events.startsAt), desc(events.id))
    .limit(DOCTOR_EVENTS_FEED_CLUBS_MAX);
  return rows.map((r) => r.id);
}

/** A school by its id, whatever its state. */
export async function schoolById(
  db: Handle,
  id: string,
): Promise<LearningSchoolRow | undefined> {
  const [row] = await db
    .select()
    .from(learningSchools)
    .where(eq(learningSchools.id, id));
  return row;
}

/** 023 EARS-3 — a school by its slug, whatever its state. */
export async function schoolBySlug(
  db: Handle,
  slug: string,
): Promise<LearningSchoolRow | undefined> {
  const [row] = await db
    .select()
    .from(learningSchools)
    .where(eq(learningSchools.slug, slug));
  return row;
}

/**
 * 018 EARS-5 — the published schools of the given directions, in title order
 * (a school reaches a specialty feed only through its direction).
 */
export async function publishedSchoolsOfDirections(
  db: Handle,
  directionIds: readonly string[],
): Promise<LearningSchoolRow[]> {
  if (directionIds.length === 0) return [];
  return db
    .select()
    .from(learningSchools)
    .where(
      and(
        inArray(learningSchools.directionId, [...directionIds]),
        eq(learningSchools.state, "published"),
      ),
    )
    .orderBy(asc(learningSchools.title), asc(learningSchools.id));
}

/** 023 EARS-3 — the school's published courses in school order. */
export function publishedCoursesOfSchool(
  db: Handle,
  schoolId: string,
): Promise<LearningCourseRow[]> {
  return publishedCoursesOfSchools(db, [schoolId]);
}

/**
 * 023 EARS-3 — the published courses of several schools in one read, each
 * school's in school order (018 EARS-5 reads every school of a feed at once).
 */
export async function publishedCoursesOfSchools(
  db: Handle,
  schoolIds: readonly string[],
): Promise<LearningCourseRow[]> {
  if (schoolIds.length === 0) return [];
  return db
    .select()
    .from(learningCourses)
    .where(
      and(
        inArray(learningCourses.schoolId, [...schoolIds]),
        eq(learningCourses.state, "published"),
      ),
    )
    .orderBy(
      asc(learningCourses.position),
      asc(learningCourses.createdAt),
      asc(learningCourses.id),
    );
}

/**
 * 023 EARS-22 — the 032 names of the given partner organisations, only for
 * an organisation that is published, not retired and shows its name publicly.
 */
export async function publicPartnerNames(
  db: Handle,
  ids: readonly string[],
): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({ id: organisations.id, title: organisations.title })
    .from(organisations)
    .where(
      and(
        inArray(organisations.id, [...new Set(ids)]),
        eq(organisations.status, "published"),
        isNull(organisations.deletedAt),
        eq(organisations.publicNameVisible, true),
      ),
    );
  return new Map(rows.map((r) => [r.id, r.title]));
}

/** The course a lesson / step / module belongs to. */
export async function courseOfModule(db: Handle, moduleId: string) {
  const [row] = await db
    .select({ course: learningCourses, module: learningModules })
    .from(learningModules)
    .innerJoin(
      learningCourses,
      eq(learningCourses.id, learningModules.courseId),
    )
    .where(eq(learningModules.id, moduleId));
  return row;
}

export async function courseOfLesson(db: Handle, lessonId: string) {
  const [row] = await db
    .select({
      course: learningCourses,
      module: learningModules,
      lesson: learningLessons,
    })
    .from(learningLessons)
    .innerJoin(
      learningModules,
      eq(learningModules.id, learningLessons.moduleId),
    )
    .innerJoin(
      learningCourses,
      eq(learningCourses.id, learningModules.courseId),
    )
    .where(eq(learningLessons.id, lessonId));
  return row;
}

export async function courseOfStep(db: Handle, stepId: string) {
  const [row] = await db
    .select({
      course: learningCourses,
      module: learningModules,
      lesson: learningLessons,
      step: learningSteps,
    })
    .from(learningSteps)
    .innerJoin(learningLessons, eq(learningLessons.id, learningSteps.lessonId))
    .innerJoin(
      learningModules,
      eq(learningModules.id, learningLessons.moduleId),
    )
    .innerJoin(
      learningCourses,
      eq(learningCourses.id, learningModules.courseId),
    )
    .where(eq(learningSteps.id, stepId));
  return row;
}
