import type {
  LearningCourseModel,
  LearningFactModel,
  LearningLessonModel,
  LearningModuleModel,
  LearningRequiredEventModel,
  LearningScopePath,
  LearningSettingKey,
  LearningSettings,
  LearningStepModel,
} from "../model.js";
import type { LearningLayers } from "../rules/resolver.js";

// 024 — what a condition or an element type reads while the evaluator runs:
// the doctor's facts (indexed), the course tree and the resolved settings.

type LearningTestOutPass = Extract<LearningFactModel, { kind: "test-out-passed" }>;

export type LearningItemKind = "step" | "lesson" | "module" | "course";

export interface LearningItemRef {
  kind: LearningItemKind;
  id: string;
}

/** A position key: the step, or a series step's part (EARS-37: the clamp and length per part). */
const positionKey = (stepId: string, partId?: string): string =>
  partId === undefined ? stepId : `${stepId}:${partId}`;

/** One subject's attendance: event and way → its share and how often it stands (recorded − withdrawn). */
class AttendanceTally {
  private readonly ways = new Map<string, { share: number | null; standing: number }>();

  add(f: { eventId: string; how: "offline" | "online"; share: number | null }, by: 1 | -1): void {
    const key = `${f.how}:${f.eventId}`;
    const way = this.ways.get(key) ?? { share: null, standing: 0 };
    way.standing += by;
    // Only the online way has a share to compare; it is recorded once.
    if (f.how === "online") way.share = f.share ?? 0;
    this.ways.set(key, way);
  }
  /** It stands offline, or online for at least `onlineShare` percent. */
  counts(onlineShare: number): boolean {
    return [...this.ways.values()].some(
      (w) => w.standing > 0 && (w.share === null || w.share >= onlineShare),
    );
  }
}

function tallyOf(tallies: Map<string, AttendanceTally>, id: string): AttendanceTally {
  const tally = tallies.get(id) ?? new AttendanceTally();
  tallies.set(id, tally);
  return tally;
}

/** The doctor's facts, indexed for the evaluator. */
export class LearningFactIndex {
  private readonly positions = new Map<string, number>();
  private readonly chosenParts = new Set<string>();
  private readonly firstChosenParts = new Map<string, string>();
  private readonly mediaLengths = new Map<string, number>();
  private readonly openedSteps = new Set<string>();
  private readonly cards = new Set<string>();
  /** Stage key → the answers given, the first one first. */
  private readonly answers = new Map<string, string[]>();
  private readonly endedCases = new Set<string>();
  private readonly scores = new Map<string, number>();
  private readonly marks = new Set<string>();
  /** Module → the attendance of its clubs. */
  private readonly clubs = new Map<string, AttendanceTally>();
  /** Event → its attendance. */
  private readonly events = new Map<string, AttendanceTally>();
  private readonly kept = new Set<string>();
  private readonly testedOut = new Set<string>();
  /** Lesson → the pass of its test-out test. */
  private readonly testOuts = new Map<string, LearningTestOutPass>();

  constructor(facts: Iterable<LearningFactModel>) {
    for (const f of facts) {
      switch (f.kind) {
        case "position": {
          const key = positionKey(f.stepId, f.partId);
          this.positions.set(key, Math.max(this.positions.get(key) ?? 0, f.positionSec));
          if (f.mediaDurationSec !== undefined && f.mediaDurationSec > 0)
            this.mediaLengths.set(
              key,
              Math.min(this.mediaLengths.get(key) ?? Infinity, f.mediaDurationSec),
            );
          break;
        }
        case "branch-chosen":
          // Facts arrive in recorded order (loadFactRecords), so the first seen is the first chosen.
          this.chosenParts.add(positionKey(f.stepId, f.partId));
          if (!this.firstChosenParts.has(f.stepId)) this.firstChosenParts.set(f.stepId, f.partId);
          break;
        case "card-viewed":
          this.cards.add(positionKey(f.stepId, f.cardId));
          break;
        case "case-answered": {
          const key = positionKey(f.stepId, f.stageId);
          this.answers.set(key, [...(this.answers.get(key) ?? []), f.optionId]);
          break;
        }
        case "case-end":
          this.endedCases.add(f.stepId);
          break;
        case "opened":
          this.openedSteps.add(f.stepId);
          break;
        case "attempt-submitted":
          this.scores.set(f.stepId, Math.max(this.scores.get(f.stepId) ?? -1, f.score));
          break;
        case "manual-mark":
          this.marks.add(f.itemId);
          break;
        case "club-attended":
        case "club-attended-withdrawn":
          tallyOf(this.clubs, f.moduleId).add(f, f.kind === "club-attended" ? 1 : -1);
          break;
        case "event-attended":
        case "event-attended-withdrawn":
          tallyOf(this.events, f.eventId).add(f, f.kind === "event-attended" ? 1 : -1);
          break;
        case "completion-kept":
          this.kept.add(f.itemId);
          break;
        case "test-out-passed":
          for (const id of [f.itemId, ...(f.credited ?? [])]) this.testedOut.add(id);
          this.testOuts.set(f.itemId, f);
          break;
      }
    }
  }

  /** The furthest accepted position on the step — or, with `partId`, on that series part. */
  maxPosition(stepId: string, partId?: string): number {
    return this.positions.get(positionKey(stepId, partId)) ?? 0;
  }
  /** The shortest media length the provider's player reported on the step (or series part, #4060), or null. */
  mediaLength(stepId: string, partId?: string): number | null {
    return this.mediaLengths.get(positionKey(stepId, partId)) ?? null;
  }
  /** EARS-37 — whether the doctor chose this series branch. */
  chosen(stepId: string, partId: string): boolean {
    return this.chosenParts.has(positionKey(stepId, partId));
  }
  /** EARS-37 — the branch the doctor chose first on a series step (the earliest `branch-chosen`), or null. */
  firstChosen(stepId: string): string | null {
    return this.firstChosenParts.get(stepId) ?? null;
  }
  /** EARS-10 — whether the doctor has seen this microlearning card. */
  cardViewed(stepId: string, cardId: string): boolean {
    return this.cards.has(positionKey(stepId, cardId));
  }
  /**
   * EARS-10 — the doctor's answer on a case stage: the first one given whose
   * option the stage still has (an edit may have removed it), or null.
   */
  caseAnswer(stepId: string, stageId: string, optionIds: readonly string[]): string | null {
    return this.answers.get(positionKey(stepId, stageId))?.find((o) => optionIds.includes(o)) ?? null;
  }
  caseEnded(stepId: string): boolean {
    return this.endedCases.has(stepId);
  }
  opened(stepId: string): boolean {
    return this.openedSteps.has(stepId);
  }
  /** The best submitted score, −1 when none. */
  bestScore(stepId: string): number {
    return this.scores.get(stepId) ?? -1;
  }
  attempted(stepId: string): boolean {
    return this.scores.has(stepId);
  }
  marked(itemId: string): boolean {
    return this.marks.has(itemId);
  }
  /** EARS-3 — a club of the module attended offline, or online for at least `onlineShare` percent. */
  clubAttended(moduleId: string, onlineShare: number): boolean {
    return this.clubs.get(moduleId)?.counts(onlineShare) ?? false;
  }
  /** EARS-63 — recorded participation in the event: offline, or online for at least `onlineShare` percent. */
  eventAttended(eventId: string, onlineShare: number): boolean {
    return this.events.get(eventId)?.counts(onlineShare) ?? false;
  }
  /** A counting `completion-kept` fact satisfies the item directly (024-design §4). */
  keptCredit(itemId: string): boolean {
    return this.kept.has(itemId);
  }
  /**
   * EARS-20 — a passed test-out test credited the item: its own lesson or a
   * step or lesson skipped before it. It stands for the item's completion rule
   * (024-design §4).
   */
  testOutPassed(itemId: string): boolean {
    return this.testedOut.has(itemId);
  }
  /** EARS-20 — the pass of this lesson's own test-out test, or null. */
  testOutOf(lessonId: string): LearningTestOutPass | null {
    return this.testOuts.get(lessonId) ?? null;
  }
}

/** Where every item of a course sits, for path building and lookups. */
export class LearningCourseIndex {
  /** EARS-62 — the required events of the course. */
  readonly requiredEvents: readonly LearningRequiredEventModel[];
  readonly steps = new Map<string, { step: LearningStepModel; lesson: LearningLessonModel; module: LearningModuleModel }>();
  readonly lessons = new Map<string, { lesson: LearningLessonModel; module: LearningModuleModel }>();
  readonly modules = new Map<string, LearningModuleModel>();

  constructor(readonly course: LearningCourseModel) {
    this.requiredEvents = course.requiredEvents ?? [];
    for (const module of course.modules) {
      this.modules.set(module.id, module);
      for (const lesson of module.lessons) {
        this.lessons.set(lesson.id, { lesson, module });
        for (const step of lesson.steps) this.steps.set(step.id, { step, lesson, module });
      }
    }
  }

  /** The resolution path of an item (EARS-5). */
  pathOf(ref: LearningItemRef): LearningScopePath {
    const base: LearningScopePath = { school: this.course.schoolId, course: this.course.id };
    switch (ref.kind) {
      case "course":
        return base;
      case "module":
        return { ...base, module: ref.id };
      case "lesson": {
        const at = this.lessons.get(ref.id);
        return { ...base, module: at?.module.id, lesson: ref.id } as LearningScopePath;
      }
      case "step": {
        const at = this.steps.get(ref.id);
        return {
          ...base,
          module: at?.module.id,
          lesson: at?.lesson.id,
          step: ref.id,
        } as LearningScopePath;
      }
    }
  }

  /** Every step id inside an item. */
  stepIdsOf(ref: LearningItemRef): string[] {
    switch (ref.kind) {
      case "step":
        return [ref.id];
      case "lesson":
        return this.lessons.get(ref.id)?.lesson.steps.map((s) => s.id) ?? [];
      case "module":
        return (this.modules.get(ref.id)?.lessons ?? []).flatMap((l) => l.steps.map((s) => s.id));
      case "course":
        return [...this.steps.keys()];
    }
  }
}

export interface LearningEvalContext {
  readonly index: LearningCourseIndex;
  readonly facts: LearningFactIndex;
  readonly layers: LearningLayers;
  /** A resolved setting value at a step (or any item). */
  setting<K extends LearningSettingKey>(
    key: K,
    at: LearningStepModel | LearningItemRef,
  ): LearningSettings[K];
  /** Whether an item is done (memoised by the evaluator). */
  done(ref: LearningItemRef): boolean;
}
