import type { LearningConditionNode, LearningConditionType, LearningRuleNode } from "@ds/schemas";
import { LEARNING_CONDITION_TYPES, LEARNING_EVALUATOR_CONDITION } from "@ds/schemas";
import { LEARNING_COPY_RU } from "../copy/learning-copy-ru.js";
import type { LearningRequiredEventModel } from "../model.js";
import type {
  LearningEvalContext,
  LearningItemKind,
  LearningItemRef,
} from "../evaluator/context.js";
import { elementType, entryTestCounts, isEntryTest, isExitTest, watchedPercent } from "./element-types.js";

// 024 EARS-3 — the condition-type catalog as code. Adding a condition type is a
// code change here; a combination or a number is data (a rule tree, a setting).
//
// Three conditions are GATED by settings (EARS-6): `test-passed { test: exit }`
// counts only WHILE `test.exitRequired` resolves on, `test-passed { test: entry }`
// only WHILE `test.entryRequired` and `test.entryCounts` both resolve on
// (EARS-8), `club-attended` only WHILE
// `course.closingClub` and `course.clubInCompletion` both resolve on. A gated
// condition is satisfied and says nothing in the sentence (EARS-17).

/** The verdict of one condition: `off` = gated off by its setting. */
export type LearningConditionVerdict = boolean | "off";

export interface LearningConditionDef {
  type: LearningConditionType;
  /** The item kinds a rule of this condition may complete without explicit references. */
  targets: readonly LearningItemKind[];
  /** The reference parameter it reads, if any, and whether it is required at every target. */
  ref?: "step" | "module";
  /** `percent` is required. */
  needsPercent?: boolean;
  evaluate(node: LearningConditionNode, scope: LearningItemRef, ctx: LearningEvalContext): LearningConditionVerdict;
  /**
   * EARS-21 — the step whose own facts (a watched share, an opening, a score)
   * it reads; undefined for one that reads only marks, attendance or whether
   * items are done, and WHILE it is gated off.
   */
  readsStep(node: LearningConditionNode, scope: LearningItemRef, ctx: LearningEvalContext): string | undefined;
  /** The clause, or null when gated off (EARS-17). */
  phrase(node: LearningConditionNode, scope: LearningItemRef, ctx: LearningEvalContext): string | null;
}

function stepOf(node: LearningConditionNode, scope: LearningItemRef, ctx: LearningEvalContext) {
  const id = node.step ?? (scope.kind === "step" ? scope.id : undefined);
  return id === undefined ? undefined : ctx.index.steps.get(id)?.step;
}

const readsNamedStep: LearningConditionDef["readsStep"] = (node, scope, ctx) => stepOf(node, scope, ctx)?.id;
const readsNoStep = (): undefined => undefined;

function withStepTitle(node: LearningConditionNode, scope: LearningItemRef, title: string, clause: string): string {
  return node.step !== undefined && !(scope.kind === "step" && scope.id === node.step)
    ? LEARNING_COPY_RU.phrase.stepViewed(title, clause)
    : clause;
}

/** The lesson a `test-passed { test: exit | entry }` reads: the scope lesson or the scope step's lesson. */
function lessonOf(scope: LearningItemRef, ctx: LearningEvalContext) {
  if (scope.kind === "lesson") return ctx.index.lessons.get(scope.id)?.lesson;
  if (scope.kind === "step") return ctx.index.steps.get(scope.id)?.lesson;
  return undefined;
}

function testStepOf(node: LearningConditionNode, scope: LearningItemRef, ctx: LearningEvalContext) {
  if (node.test === undefined || node.test === "exit") {
    return lessonOf(scope, ctx)?.steps.find(isExitTest);
  }
  if (node.test === "entry") return lessonOf(scope, ctx)?.steps.find(isEntryTest);
  return ctx.index.steps.get(node.test)?.step;
}

/** EARS-6 — whether a `test-passed` node is switched off by its setting. */
function testGatedOff(node: LearningConditionNode, scope: LearningItemRef, ctx: LearningEvalContext): boolean {
  if (node.test === "entry") return !entryTestCounts(scope, ctx);
  return (node.test === undefined || node.test === "exit") && !ctx.setting("test.exitRequired", scope);
}

/** EARS-3 — attendance of the module's club, the online share compared with the value resolved now. */
export function moduleClubAttended(moduleId: string, ctx: LearningEvalContext): boolean {
  return ctx.facts.clubAttended(moduleId, ctx.setting("club.onlinePresenceShare", { kind: "module", id: moduleId }));
}

/** EARS-63 — whether one required event is met: a mark by hand, or participation in any event that meets it. */
export function requiredEventMet(required: LearningRequiredEventModel, ctx: LearningEvalContext): boolean {
  return (
    required.markedOn.some((rowId) => ctx.facts.marked(rowId)) ||
    required.metBy.some((eventId) => ctx.facts.eventAttended(eventId, required.onlineShare))
  );
}

/** Whether a lesson's rule is met only with every step done. */
function needsAllSteps(rule: LearningRuleNode): boolean {
  if ("all" in rule) return rule.all.some(needsAllSteps);
  return "condition" in rule && rule.condition === "all-steps-done";
}

function clubGatedOff(scope: LearningItemRef, ctx: LearningEvalContext): boolean {
  return !(ctx.setting("course.closingClub", scope) && ctx.setting("course.clubInCompletion", scope));
}

export const LEARNING_CONDITION_CATALOG: Readonly<Record<LearningConditionType, LearningConditionDef>> = {
  viewed: {
    type: "viewed",
    targets: ["step"],
    ref: "step",
    readsStep: readsNamedStep,
    evaluate: (node, scope, ctx) => {
      const step = stepOf(node, scope, ctx);
      return step ? (elementType(step.type)?.viewed(step, ctx) ?? false) : false;
    },
    phrase: (node, scope, ctx) => {
      const step = stepOf(node, scope, ctx);
      if (!step) return null;
      const clause = elementType(step.type)!.viewedPhrase(step, ctx);
      return withStepTitle(node, scope, step.title, clause);
    },
  },
  "watched-at-least": {
    type: "watched-at-least",
    targets: ["step"],
    ref: "step",
    readsStep: readsNamedStep,
    needsPercent: true,
    evaluate: (node, scope, ctx) => {
      const step = stepOf(node, scope, ctx);
      return step?.type === "video" ? watchedPercent(step, ctx) >= (node.percent ?? 100) : false;
    },
    phrase: (node, scope, ctx) => {
      const step = stepOf(node, scope, ctx);
      const clause = LEARNING_COPY_RU.phrase.videoWatchedAtLeast(node.percent ?? 100);
      return step ? withStepTitle(node, scope, step.title, clause) : clause;
    },
  },
  opened: {
    type: "opened",
    targets: ["step"],
    ref: "step",
    readsStep: readsNamedStep,
    evaluate: (node, scope, ctx) => {
      const step = stepOf(node, scope, ctx);
      return step ? ctx.facts.opened(step.id) : false;
    },
    phrase: (node, scope, ctx) => {
      const step = stepOf(node, scope, ctx);
      const clause = LEARNING_COPY_RU.phrase.downloadOpened;
      return step ? withStepTitle(node, scope, step.title, clause) : clause;
    },
  },
  "listened-at-least": {
    type: "listened-at-least",
    targets: ["step"],
    ref: "step",
    readsStep: readsNamedStep,
    needsPercent: true,
    // No podcast step type exists, so the condition is never met.
    evaluate: () => false,
    phrase: (node) => LEARNING_COPY_RU.phrase.podcastListenedAtLeast(node.percent ?? 100),
  },
  "test-passed": {
    type: "test-passed",
    targets: ["step", "lesson"],
    readsStep: (node, scope, ctx) => (testGatedOff(node, scope, ctx) ? undefined : testStepOf(node, scope, ctx)?.id),
    evaluate: (node, scope, ctx) => {
      if (testGatedOff(node, scope, ctx)) return "off";
      const step = testStepOf(node, scope, ctx);
      return step ? ctx.facts.bestScore(step.id) >= ctx.setting("test.threshold", step) : false;
    },
    phrase: (node, scope, ctx) => {
      if (testGatedOff(node, scope, ctx)) return null;
      const step = testStepOf(node, scope, ctx);
      const threshold = ctx.setting("test.threshold", step ?? scope);
      return LEARNING_COPY_RU.phrase.testPassed(threshold);
    },
  },
  "club-attended": {
    type: "club-attended",
    targets: ["module"],
    ref: "module",
    readsStep: readsNoStep,
    evaluate: (node, scope, ctx) => {
      if (clubGatedOff(scope, ctx)) return "off";
      const moduleId = node.module ?? (scope.kind === "module" ? scope.id : undefined);
      return moduleId !== undefined && moduleClubAttended(moduleId, ctx);
    },
    phrase: (_node, scope, ctx) => (clubGatedOff(scope, ctx) ? null : LEARNING_COPY_RU.phrase.clubAttended),
  },
  // EARS-62 — the evaluator adds it to the course itself (`off` without a
  // required event); the rule validator refuses it in any rule.
  [LEARNING_EVALUATOR_CONDITION]: {
    type: LEARNING_EVALUATOR_CONDITION,
    targets: ["course"],
    readsStep: readsNoStep,
    evaluate: (_node, _scope, ctx) =>
      ctx.index.requiredEvents.length === 0
        ? "off"
        : ctx.index.requiredEvents.every((required) => requiredEventMet(required, ctx)),
    phrase: (_node, _scope, ctx) =>
      ctx.index.requiredEvents.length === 0
        ? null
        : LEARNING_COPY_RU.phrase.requiredEventsAttended(ctx.index.requiredEvents.length),
  },
  "manual-mark": {
    type: "manual-mark",
    targets: ["step", "lesson", "module", "course"],
    readsStep: readsNoStep,
    evaluate: (_node, scope, ctx) => ctx.facts.marked(scope.id),
    phrase: () => LEARNING_COPY_RU.phrase.manualMark,
  },
  "all-steps-done": {
    type: "all-steps-done",
    targets: ["lesson", "module", "course"],
    readsStep: readsNoStep,
    evaluate: (_node, scope, ctx) => {
      const ids = ctx.index.stepIdsOf(scope);
      return ids.length > 0 && ids.every((id) => ctx.done({ kind: "step", id }));
    },
    phrase: () => LEARNING_COPY_RU.phrase.allStepsDone,
  },
  // At a module: every lesson done. At the course: every module done — a
  // module's own completion carries its lessons (EARS-6 «a course's every
  // module done»).
  "lessons-done": {
    type: "lessons-done",
    targets: ["module", "course"],
    readsStep: readsNoStep,
    evaluate: (_node, scope, ctx) => {
      if (scope.kind === "course") {
        const modules = ctx.index.course.modules;
        return modules.length > 0 && modules.every((m) => ctx.done({ kind: "module", id: m.id }));
      }
      if (scope.kind !== "module") return false;
      const lessons = ctx.index.modules.get(scope.id)?.lessons ?? [];
      return lessons.length > 0 && lessons.every((l) => ctx.done({ kind: "lesson", id: l.id }));
    },
    // 023 EARS-12 — a one-module course has no module level on any doctor screen;
    // 023 EARS-11 — a course with one lesson that needs all its steps speaks of them.
    phrase: (_node, scope, ctx) => {
      if (scope.kind !== "course") return LEARNING_COPY_RU.phrase.lessonsDone;
      if (ctx.index.course.modules.length > 1) return LEARNING_COPY_RU.phrase.modulesDone;
      const lessons = [...ctx.index.lessons.keys()];
      return lessons.length === 1 && needsAllSteps(ctx.setting("completion.lesson", { kind: "lesson", id: lessons[0]! }))
        ? LEARNING_COPY_RU.phrase.allStepsDone
        : LEARNING_COPY_RU.phrase.lessonsDone;
    },
  },
};

/** EARS-3 — the catalog entry, or undefined for a condition it does not declare. */
export function conditionType(name: string): LearningConditionDef | undefined {
  return (LEARNING_CONDITION_TYPES as readonly string[]).includes(name)
    ? LEARNING_CONDITION_CATALOG[name as LearningConditionType]
    : undefined;
}
