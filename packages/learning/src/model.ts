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

export interface LearningLessonModel {
  id: string;
  title: string;
  steps: LearningStepModel[];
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
  | { kind: "completion-kept"; itemId: string }
  | { kind: "test-out-passed"; itemId: string };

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
