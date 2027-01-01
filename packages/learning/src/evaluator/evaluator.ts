import { LEARNING_EVALUATOR_CONDITION } from "@ds/schemas";
import type {
  LearningDocumentKind,
  LearningLockReason,
  LearningNodeState,
  LearningRuleNode,
  LearningSettingKey,
  LearningSettings,
  LearningUnlock,
} from "@ds/schemas";
import { conditionType, moduleClubAttended, requiredEventMet } from "../catalog/condition-types.js";
import { isEntryTest } from "../catalog/element-types.js";
import { LEARNING_COPY_RU, joinRulesSummary } from "../copy/learning-copy-ru.js";
import type {
  LearningCourseModel,
  LearningFactModel,
  LearningLessonModel,
  LearningRequiredEventModel,
  LearningStepModel,
} from "../model.js";
import type { LearningLayers } from "../rules/resolver.js";
import {
  LearningCourseIndex,
  type LearningEvalContext,
  LearningFactIndex,
  type LearningItemKind,
  type LearningItemRef,
} from "./context.js";

// 024 EARS-6, EARS-7, EARS-11, EARS-17 — the ONE evaluator. Every step, lesson,
// module and course status of a doctor is computed here from the doctor's facts
// and the rules resolved now; nothing is stored as the truth (024-design §4).
// Order: facts → step done by its completion tree → lesson → module → course;
// then unlock per item in path order with `order` and `unlock`; `current` = the
// first open, not done step.

export interface LearningEvaluationInput {
  course: LearningCourseModel;
  layers: LearningLayers;
  facts: Iterable<LearningFactModel>;
  now: Date;
  /** Nobody is signed in: no lesson is reachable by a test-out (EARS-20), which a guest cannot take. */
  guest?: boolean;
}

export interface LearningEvaluation {
  /** Every item's state by id (step, lesson, module and course ids are distinct uuids). */
  states: Map<string, LearningNodeState>;
  /** The kind of every evaluated item, by id. */
  kinds: Map<string, LearningItemKind>;
  current: { stepId: string; lessonId: string } | null;
  /** The club node of each module WHILE `course.closingClub` is on. */
  clubs: Map<string, LearningNodeState>;
  document: LearningNodeState;
}

/**
 * EARS-20, EARS-24 — whether an item is not open to the doctor: `locked`, or a
 * lesson that is locked for its steps and reachable by its test-out test alone.
 */
export const isHeld = (status: LearningNodeState["status"] | undefined): boolean =>
  status === "locked" || status === "test-out-reachable";

/** EARS-62 — what the evaluator adds to the course's own rule. */
const REQUIRED_EVENTS: LearningRuleNode = { condition: LEARNING_EVALUATOR_CONDITION };

function isStep(at: LearningStepModel | LearningItemRef): at is LearningStepModel {
  return "type" in at;
}

export class LearningCourseEvaluator implements LearningEvalContext {
  readonly index: LearningCourseIndex;
  readonly facts: LearningFactIndex;
  readonly layers: LearningLayers;
  private readonly now: Date;
  private readonly guest: boolean;
  private readonly doneMemo = new Map<string, boolean>();
  private readonly inProgress = new Set<string>();
  private locksMemo: Map<string, LearningLockReason | null> | null = null;
  private neededMemo: Set<string> | null = null;
  private testOutMemo: Set<string> | null = null;

  constructor(input: LearningEvaluationInput) {
    this.index = new LearningCourseIndex(input.course);
    this.facts = new LearningFactIndex(input.facts);
    this.layers = input.layers;
    this.now = input.now;
    this.guest = input.guest ?? false;
  }

  setting<K extends LearningSettingKey>(key: K, at: LearningStepModel | LearningItemRef): LearningSettings[K] {
    const ref: LearningItemRef = isStep(at) ? { kind: "step", id: at.id } : at;
    return this.layers.value(key, this.index.pathOf(ref));
  }

  /** EARS-5 — the full resolution of a setting at an item. */
  resolve<K extends LearningSettingKey>(key: K, ref: LearningItemRef) {
    return this.layers.resolve(key, this.index.pathOf(ref));
  }

  /** EARS-6 — whether an item's completion tree is satisfied. */
  done(ref: LearningItemRef): boolean {
    const memo = this.doneMemo.get(ref.id);
    if (memo !== undefined) return memo;
    if (this.inProgress.has(ref.id)) return false;
    this.inProgress.add(ref.id);
    // EARS-62 — the course alone also needs its required events, whatever
    // layer its rule comes from and whatever was tested out.
    const result =
      this.facts.keptCredit(ref.id) ||
      ((this.facts.testOutPassed(ref.id) ||
        this.evalTree(this.setting(`completion.${ref.kind}`, ref), ref)) &&
        (ref.kind !== "course" || this.evalTree(REQUIRED_EVENTS, ref)));
    this.inProgress.delete(ref.id);
    this.doneMemo.set(ref.id, result);
    return result;
  }

  /** Evaluate a rule tree at a scope; a gated-off condition counts as met. */
  evalTree(node: LearningRuleNode, scope: LearningItemRef): boolean {
    if ("all" in node) return node.all.every((c) => this.evalTree(c, scope));
    if ("any" in node) return node.any.some((c) => this.evalTree(c, scope));
    if ("nOf" in node) {
      return node.nOf.of.filter((c) => this.evalTree(c, scope)).length >= node.nOf.n;
    }
    const def = conditionType(node.condition);
    if (!def) return false;
    const verdict = def.evaluate(node, scope, this);
    return verdict === "off" ? true : verdict;
  }

  /**
   * EARS-64 — the required events the doctor still has to take part in, WHILE
   * every module and lesson is done and only they keep the course from it; else 0.
   */
  requiredEventsLeft(): number {
    const { course } = this.index;
    if (
      course.modules.length === 0 ||
      this.done({ kind: "course", id: course.id }) ||
      !course.modules.every(
        (m) =>
          this.done({ kind: "module", id: m.id }) &&
          m.lessons.every((l) => this.done({ kind: "lesson", id: l.id })),
      )
    )
      return 0;
    return this.unmetRequiredEvents().length;
  }

  /** EARS-62 — the required events the doctor has not taken part in, whatever else is left. */
  unmetRequiredEvents(): LearningRequiredEventModel[] {
    return this.index.requiredEvents.filter((r) => !requiredEventMet(r, this));
  }

  /** EARS-17 — the completion sentence of an item from its resolved rule. */
  sentence(ref: LearningItemRef): string {
    const rule = this.setting(`completion.${ref.kind}`, ref);
    const clause = this.clause(
      ref.kind === "course" ? { all: [rule, REQUIRED_EVENTS] } : rule,
      ref,
    );
    return `${LEARNING_COPY_RU.sentencePrefix[ref.kind]} ${clause ?? LEARNING_COPY_RU.phrase.always}`;
  }

  /**
   * 023 EARS-11, EARS-13 — the course header's rules summary: what opens when
   * (one sentence per unlock rule, plus test-out WHILE some lesson has it), what
   * counts as done, and that the certificate needs the whole course — the last one only for a
   * course that leads to a document. Built from resolved values only, so a
   * preset's name never appears.
   */
  rulesSummary(ref: LearningItemRef, documentKind: LearningDocumentKind): string {
    const U = LEARNING_COPY_RU.unlockSentence;
    const unlock = this.summaryUnlock(ref);
    const opens =
      unlock === null
        ? null
        : unlock.kind === "immediate"
          ? U.immediate
          : unlock.kind === "after-previous"
            ? this.index.lessons.size === 1
              ? U.afterPreviousStep
              : U.afterPrevious
            : unlock.kind === "from-date"
              ? U.fromDate(formatSummaryDate(unlock.instant))
              : U.expression(this.clause(unlock.rule, this.unlockScope(ref)) ?? LEARNING_COPY_RU.phrase.always);
    return joinRulesSummary({
      opens,
      testOut: this.offersTestOut() ? U.testOut : null,
      // The done sentence carries the completion clause; the certificate
      // sentence does not repeat it.
      completion: this.sentence(ref),
      certificate: documentKind === "none" ? null : LEARNING_COPY_RU.certificateSentence,
    });
  }

  /**
   * The one opening rule that is true of every lesson (EARS-7): `immediate`
   * WHILE none is held, another WHILE it holds them all. Else null, and the
   * summary says nothing of the opening. A course without lessons has its own;
   * one with a single open lesson, the rule of its steps (023 EARS-11).
   */
  private summaryUnlock(ref: LearningItemRef): LearningUnlock | null {
    const FREE: LearningUnlock = { kind: "immediate" };
    const same = (a: LearningUnlock) => (b: LearningUnlock | null) => JSON.stringify(a) === JSON.stringify(b);
    // `after-previous` holds nothing where there is no previous item.
    const holdOf = (item: LearningItemRef, first: boolean): LearningUnlock => {
      const unlock = this.effectiveUnlock(item);
      return first && unlock.kind === "after-previous" ? FREE : unlock;
    };
    const rules = this.index.course.modules.flatMap((m, mi) => {
      const module = holdOf({ kind: "module", id: m.id }, mi === 0);
      return m.lessons.map((l, li): LearningUnlock | null => {
        const lesson = holdOf({ kind: "lesson", id: l.id }, li === 0);
        if (module.kind === "immediate" || same(module)(lesson)) return lesson;
        if (lesson.kind !== "immediate") return null;
        // Its module's order alone opens a lesson together with the one before it.
        return module.kind === "after-previous" && li > 0 ? null : module;
      });
    });
    if (rules.length === 0) return this.effectiveUnlock(ref);
    if (rules.length === 1 && same(FREE)(rules[0]!)) return this.stepsUnlock(this.index.course.modules.flatMap((m) => m.lessons)[0]!);
    if (rules.every(same(FREE))) return FREE;
    const last = rules.at(-1);
    // The first lesson of the course has none before it: an order leaves it open.
    const held = last?.kind === "after-previous" && same(FREE)(rules[0]!) ? rules.slice(1) : rules;
    return last && last.kind !== "immediate" && held.every(same(last)) ? last : null;
  }

  /**
   * 023 EARS-11 — the one opening rule true of every step of the course's only
   * lesson, itself open: `immediate` or `after-previous`; else null.
   */
  private stepsUnlock({ id, steps }: LearningLessonModel): LearningUnlock | null {
    const entry = steps.findIndex(isEntryTest);
    const waitsForEntry = entry >= 0 && this.setting("test.entryRequired", { kind: "lesson", id });
    // `after-previous` holds nothing on the first step.
    const kindOf = (step: LearningStepModel, n: number): LearningUnlock["kind"] => {
      const { kind } = this.effectiveUnlock({ kind: "step", id: step.id });
      return n === 0 && kind === "after-previous" ? "immediate" : kind;
    };
    const [first = "immediate", ...rest] = steps.map(kindOf);
    if (first !== "immediate" || new Set(rest).size > 1) return null;
    // EARS-18 — a required entry test holds the steps after it, which an order alone already says.
    if (waitsForEntry && entry < steps.length - 1 && rest[0] === "immediate") return null;
    const kind = rest[0] ?? "immediate";
    return kind === "immediate" || kind === "after-previous" ? { kind } : null;
  }

  /** EARS-7 — an item's unlock; `after-previous` holds nothing WHILE the order around the item is free. */
  private effectiveUnlock(ref: LearningItemRef): LearningUnlock {
    const unlock = this.setting("unlock", ref);
    return unlock.kind === "after-previous" && this.freeAround(ref) ? { kind: "immediate" } : unlock;
  }

  /** Whether the order an item stands in is free: a step's and a lesson's is their module's, a module's the course's. */
  private freeAround(ref: LearningItemRef): boolean {
    const inModule = ref.kind === "step" || ref.kind === "lesson";
    const moduleId = inModule ? this.index.pathOf(ref).module : undefined;
    if (inModule && !moduleId) return false;
    const at: LearningItemRef = moduleId
      ? { kind: "module", id: moduleId }
      : { kind: "course", id: this.index.course.id };
    return this.setting("order", at) === "free";
  }

  /**
   * The scope an unlock clause speaks at: the items it opens are the lessons,
   * so a course-scope summary phrases it at the course's first lesson (never
   * «пройдены все модули» for a lesson's unlock); the item itself otherwise.
   */
  private unlockScope(ref: LearningItemRef): LearningItemRef {
    if (ref.kind !== "course") return ref;
    const first = this.index.course.modules[0]?.lessons[0];
    return first ? { kind: "lesson", id: first.id } : ref;
  }

  private clause(node: LearningRuleNode, scope: LearningItemRef): string | null {
    if ("all" in node || "any" in node) {
      const children = ("all" in node ? node.all : node.any)
        .map((c) => this.clause(c, scope))
        .filter((c): c is string => c !== null);
      if (children.length === 0) return null;
      return joinClauses(children, "all" in node ? LEARNING_COPY_RU.and : LEARNING_COPY_RU.or);
    }
    if ("nOf" in node) {
      const children = node.nOf.of
        .map((c) => this.clause(c, scope))
        .filter((c): c is string => c !== null);
      if (children.length === 0) return null;
      return LEARNING_COPY_RU.phrase.nOf(node.nOf.n, children.join("; "));
    }
    return conditionType(node.condition)?.phrase(node, scope, this) ?? null;
  }

  /** EARS-7 — the unmet unlock of an item, or null when it is unlocked. */
  private lockOf(
    ref: LearningItemRef,
    previousDone: boolean | undefined,
    containerLock: LearningLockReason | null,
  ): LearningLockReason | null {
    if (containerLock) return containerLock;
    const unlock = this.effectiveUnlock(ref);
    switch (unlock.kind) {
      case "immediate":
        return null;
      case "after-previous":
        return previousDone === undefined || previousDone ? null : { kind: "previous" };
      case "from-date":
        return this.now.getTime() >= Date.parse(unlock.instant)
          ? null
          : { kind: "date", at: new Date(unlock.instant).toISOString() };
      case "expression":
        return this.evalTree(unlock.rule, { kind: "course", id: this.index.course.id })
          ? null
          : { kind: "expression" };
    }
  }

  /**
   * EARS-21 — whether the doctor may redo the step now. WHILE repeat is not
   * allowed, a done step of a done lesson takes no new progress, unless an
   * unfinished item of the course still reads the step's own facts: «done»
   * alone does not say that those are enough for it.
   */
  redoable(stepId: string): boolean {
    const entry = this.index.steps.get(stepId);
    if (!entry || this.setting("repeat.allowed", entry.step)) return true;
    return (
      !this.done({ kind: "step", id: stepId }) ||
      !this.done({ kind: "lesson", id: entry.lesson.id }) ||
      this.neededSteps().has(stepId)
    );
  }

  /**
   * EARS-21 — the steps whose own facts an unfinished item reads: by the
   * completion or the unlock rule of an item not done, by the unlock rule that
   * still holds the steps inside a done one, or by a submitted entry test that
   * the steps after it wait for (EARS-18). Whether the condition is met
   * already does not matter.
   */
  private neededSteps(): Set<string> {
    if (this.neededMemo) return this.neededMemo;
    const needed = new Set<string>();
    const read = (node: LearningRuleNode, scope: LearningItemRef): void => {
      if ("all" in node) return node.all.forEach((c) => read(c, scope));
      if ("any" in node) return node.any.forEach((c) => read(c, scope));
      if ("nOf" in node) return node.nOf.of.forEach((c) => read(c, scope));
      const id = conditionType(node.condition)?.readsStep(node, scope, this);
      if (id !== undefined) needed.add(id);
    };
    const { course, modules, lessons, steps } = this.index;
    const items: LearningItemRef[] = [
      { kind: "course", id: course.id },
      ...[...modules.keys()].map((id) => ({ kind: "module" as const, id })),
      ...[...lessons.keys()].map((id) => ({ kind: "lesson" as const, id })),
      ...[...steps.keys()].map((id) => ({ kind: "step" as const, id })),
    ];
    for (const ref of items) {
      const done = this.done(ref);
      const lock = this.locks().get(ref.id) ?? null;
      if (done && !lock) continue;
      if (!done) read(this.setting(`completion.${ref.kind}`, ref), ref);
      const unlock = this.setting("unlock", ref);
      if (unlock.kind === "expression") read(unlock.rule, { kind: "course", id: course.id });
      if (lock?.kind === "entry-test") needed.add(lock.stepId);
    }
    this.neededMemo = needed;
    return needed;
  }

  /** EARS-7 — every item's unmet unlock, in path order; the course itself has none. */
  private locks(): Map<string, LearningLockReason | null> {
    if (this.locksMemo) return this.locksMemo;
    const locks = new Map<string, LearningLockReason | null>();
    const course = this.index.course;

    let previousModuleDone: boolean | undefined;
    for (const module of course.modules) {
      const mRef: LearningItemRef = { kind: "module", id: module.id };
      const mLock = this.lockOf(mRef, previousModuleDone, null);
      locks.set(module.id, mLock);
      let previousLessonDone: boolean | undefined;
      for (const lesson of module.lessons) {
        const lRef: LearningItemRef = { kind: "lesson", id: lesson.id };
        const lLock = this.lockOf(lRef, previousLessonDone, mLock);
        locks.set(lesson.id, lLock);
        // EARS-18 — a required entry test holds only the steps after it: one
        // before it would wait for the test that the order makes wait for it.
        // The submitted entry test lets the order pass on, whatever its score.
        const entry = lesson.steps.find(isEntryTest);
        const entryHold: LearningLockReason | null =
          entry && this.setting("test.entryRequired", lRef) && !this.facts.attempted(entry.id)
            ? { kind: "entry-test", stepId: entry.id }
            : null;
        let hold: LearningLockReason | null = null;
        let previousStepDone: boolean | undefined;
        for (const step of lesson.steps) {
          const sRef: LearningItemRef = { kind: "step", id: step.id };
          locks.set(step.id, lLock ?? hold ?? this.lockOf(sRef, previousStepDone, null));
          previousStepDone = this.done(sRef) || (step === entry && this.facts.attempted(step.id));
          if (step === entry) hold = entryHold;
        }
        previousLessonDone = this.done(lRef);
      }
      previousModuleDone = this.done(mRef);
    }
    this.locksMemo = locks;
    return locks;
  }

  /** 023 EARS-11 — whether some lesson of the course has a test-out test the rules allow. */
  private offersTestOut(): boolean {
    return [...this.index.lessons.values()].some(({ lesson }) => this.testOutAllowed(lesson));
  }

  /** EARS-20 — a lesson the path omits WHILE it is locked (EARS-13) has nowhere to offer its test-out. */
  private testOutAllowed(lesson: LearningLessonModel): boolean {
    const ref: LearningItemRef = { kind: "lesson", id: lesson.id };
    return lesson.testOut !== undefined && this.setting("testOut.allowed", ref) && !this.hiddenWhileLocked(ref);
  }

  /** EARS-13 — whether the path omits this item WHILE it is locked. */
  private hiddenWhileLocked(ref: LearningItemRef): boolean {
    return this.setting("lockedVisibility", ref) === "hidden";
  }

  /**
   * EARS-20 — the lessons the doctor may pass by their test-out test now (a
   * guest, none): not done, locked but on the path (EARS-13), with a test the
   * rules allow, and held by the order alone. So no unlock of a not-done item up
   * to and including the lesson may hold with «previous» taken as met: test-out
   * never bypasses a date or an expression.
   */
  private testOutReachable(): Set<string> {
    if (this.testOutMemo) return this.testOutMemo;
    const reachable = new Set<string>();
    if (this.guest) return (this.testOutMemo = reachable);
    const locks = this.locks();
    const held = (ref: LearningItemRef): boolean =>
      !this.done(ref) && this.lockOf(ref, true, null) !== null;
    walk: for (const module of this.index.course.modules) {
      const mRef: LearningItemRef = { kind: "module", id: module.id };
      if (held(mRef)) break;
      const moduleOmitted = !this.done(mRef) && !!locks.get(module.id) && this.hiddenWhileLocked(mRef);
      for (const lesson of module.lessons) {
        const ref: LearningItemRef = { kind: "lesson", id: lesson.id };
        if (held(ref) || lesson.steps.some((s) => held({ kind: "step", id: s.id }))) break walk;
        if (!moduleOmitted && !this.done(ref) && locks.get(lesson.id) && this.testOutAllowed(lesson))
          reachable.add(lesson.id);
      }
    }
    this.testOutMemo = reachable;
    return reachable;
  }

  /**
   * EARS-20 — what a pass of the lesson's test-out test credits: every step and
   * lesson not done now, in path order, up to and including the lesson.
   */
  testOutCredit(lessonId: string): string[] {
    const credited: string[] = [];
    for (const { lesson } of this.index.lessons.values()) {
      for (const s of lesson.steps) if (!this.done({ kind: "step", id: s.id })) credited.push(s.id);
      if (!this.done({ kind: "lesson", id: lesson.id })) credited.push(lesson.id);
      if (lesson.id === lessonId) break;
    }
    return credited;
  }

  /** EARS-11 — every status of the course for this doctor. */
  evaluate(): LearningEvaluation {
    const states = new Map<string, LearningNodeState>();
    const kinds = new Map<string, LearningItemKind>();
    const clubs = new Map<string, LearningNodeState>();
    const locks = this.locks();
    const course = this.index.course;

    const stateOf = (ref: LearningItemRef): LearningNodeState => {
      kinds.set(ref.id, ref.kind);
      if (this.done(ref)) return { status: "done" };
      if (this.testOutReachable().has(ref.id)) return { status: "test-out-reachable" };
      const lock = locks.get(ref.id) ?? null;
      return lock ? { status: "locked", reason: lock } : { status: "open" };
    };

    let current: LearningEvaluation["current"] = null;
    let currentModule: string | null = null;
    for (const module of course.modules) {
      states.set(module.id, stateOf({ kind: "module", id: module.id }));
      for (const lesson of module.lessons) {
        states.set(lesson.id, stateOf({ kind: "lesson", id: lesson.id }));
        for (const step of lesson.steps) {
          const state = stateOf({ kind: "step", id: step.id });
          if (current === null && state.status === "open") {
            current = { stepId: step.id, lessonId: lesson.id };
            currentModule = module.id;
            states.set(step.id, { status: "current" });
          } else {
            states.set(step.id, state);
          }
        }
      }
      if (this.setting("course.closingClub", { kind: "module", id: module.id })) {
        const lessonsDone = module.lessons.every((l) => this.done({ kind: "lesson", id: l.id }));
        clubs.set(
          module.id,
          moduleClubAttended(module.id, this)
            ? { status: "done" }
            : lessonsDone
              ? { status: "open" }
              : { status: "locked", reason: { kind: "previous" } },
        );
      }
    }
    const courseState = stateOf({ kind: "course", id: course.id });
    states.set(course.id, courseState);

    if (current !== null) {
      const { lessonId } = current;
      for (const id of [lessonId, currentModule, course.id]) {
        if (id !== null && states.get(id)?.status === "open") states.set(id, { status: "current" });
      }
    }

    return {
      states,
      kinds,
      current,
      clubs,
      document: courseState.status === "done" ? { status: "done" } : { status: "locked", reason: { kind: "previous" } },
    };
  }
}

function joinClauses(parts: string[], last: string): string {
  if (parts.length === 1) return parts[0]!;
  return `${parts.slice(0, -1).join(", ")}${last}${parts[parts.length - 1]}`;
}

/** Evaluate a course for one doctor (EARS-11). */
export function evaluateCourse(input: LearningEvaluationInput): {
  evaluator: LearningCourseEvaluator;
  evaluation: LearningEvaluation;
} {
  const evaluator = new LearningCourseEvaluator(input);
  return { evaluator, evaluation: evaluator.evaluate() };
}

const SUMMARY_DATE = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "Europe/Moscow",
});

/** «1 декабря 2026» — Moscow calendar date, no «г.» abbreviation inside a sentence. */
function formatSummaryDate(instant: string): string {
  return SUMMARY_DATE.formatToParts(new Date(instant))
    .filter((p) => p.type === "day" || p.type === "month" || p.type === "year")
    .map((p) => p.value)
    .join(" ");
}
