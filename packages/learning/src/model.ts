import type {
  LearningElementType,
  LearningScopeKind,
  LearningSettingKey,
  LearningSettings,
  LearningSettingValues,
} from "@ds/schemas";

// 024 — the pure structure and fact model the evaluator reads (024-design §2,
// §4). No I/O: the server half loads rows into these shapes.

export interface LearningStepModel {
  id: string;
  type: LearningElementType;
  title: string;
  durationMin: number;
  /** The stored payload (for `test`: `{ kind }`). */
  payload: Record<string, unknown>;
}

/**
 * EARS-62, EARS-63 — a requirement of the course: an event set to `required`
 * that is no substitute, of a lesson published now or before (024-design §13.4).
 */
export interface LearningRequiredEventModel {
  /** The relation's id — a `manual-mark` names it. */
  id: string;
  /**
   * The events any one of which meets it: the event, every event ever marked
   * as its replacement and theirs in turn, its substitutes and theirs.
   */
  metBy: readonly string[];
  /** The relation rows a mark by hand on which counts: its own and its substitutes'. */
  markedOn: readonly string[];
  /** `club.onlinePresenceShare` resolved for the lesson's module. */
  onlineShare: number;
}

export interface LearningLessonModel {
  id: string;
  title: string;
  steps: LearningStepModel[];
  /** EARS-20 — the lesson's test-out test, which is no step of it; absent = it has none. */
  testOut?: LearningTestOutModel;
}

/** EARS-20 — what the evaluator and the path need of a test-out test. */
export interface LearningTestOutModel {
  testId: string;
  /** Its live questions, one at least. */
  questionCount: number;
}

export interface LearningModuleModel {
  id: string;
  title: string;
  lessons: LearningLessonModel[];
}

export interface LearningCourseModel {
  id: string;
  schoolId: string;
  modules: LearningModuleModel[];
  /**
   * EARS-62 — absent = the course requires no event. They are the course's, not
   * its lessons': a lesson unpublished for an edit is not in the tree and its
   * requirement still counts.
   */
  requiredEvents?: readonly LearningRequiredEventModel[];
}

/** The progress facts the evaluator reads (024-design §2 «Facts»). */
export type LearningFactModel =
  | {
      kind: "position";
      stepId: string;
      positionSec: number;
      mediaDurationSec?: number;
      /** EARS-37 — the series part the position is on (an `interactive-series` step only). */
      partId?: string;
    }
  | { kind: "opened"; stepId: string }
  /** EARS-37 — the doctor picked a series option: its branch part. */
  | { kind: "branch-chosen"; stepId: string; partId: string }
  /** EARS-10 — a microlearning card was on screen. */
  | { kind: "card-viewed"; stepId: string; cardId: string }
  /** EARS-10 — an answer to a case stage's question. */
  | { kind: "case-answered"; stepId: string; stageId: string; optionId: string }
  /** EARS-10 — the case's end was reached. */
  | { kind: "case-end"; stepId: string }
  | { kind: "attempt-submitted"; stepId: string; score: number }
  | { kind: "manual-mark"; itemId: string }
  /**
   * EARS-3 — the doctor attended an event that was the module's club; `share`
   * (percent of its duration) is online only. It counts while it was recorded
   * more often than withdrawn.
   */
  | {
      kind: "club-attended" | "club-attended-withdrawn";
      moduleId: string;
      eventId: string;
      how: "offline" | "online";
      share: number | null;
    }
  /**
   * EARS-63 — the doctor attended an event (any event, whether a lesson refers
   * to it or not); it stands and compares its share as `club-attended` does.
   */
  | {
      kind: "event-attended" | "event-attended-withdrawn";
      eventId: string;
      how: "offline" | "online";
      share: number | null;
    }
  | { kind: "completion-kept"; itemId: string }
  /**
   * EARS-20 — the doctor passed the test-out test of the lesson `itemId`.
   * `credited`: the steps and lessons not done at that moment, in path order,
   * up to and including that lesson; an item added later is not among them.
   */
  | {
      kind: "test-out-passed";
      itemId: string;
      credited?: readonly string[];
      /** The result and the pass mark of that moment. */
      score?: number;
      threshold?: number;
    };

/** One rule layer row (EARS-5). */
export interface LearningLayer {
  scopeKind: LearningScopeKind;
  scopeId: string;
  values: LearningSettingValues;
  /** The preset's name when this layer was written by «Применить пресет». */
  preset: string | null;
  /** The applied preset's values; a key counts as the preset's only while it still holds them. */
  presetValues?: LearningSettingValues;
}

/** The ids above an item, nearest-first resolution walks step → … → school → platform. */
export type LearningScopePath = Partial<
  Record<Exclude<LearningScopeKind, "platform">, string>
>;

export type { LearningSettingKey, LearningSettings };

/** The id the platform layer row carries. */
export const LEARNING_PLATFORM_SCOPE_ID = "platform";
