import type {
  LearningAttempt,
  LearningCoursePath,
  LearningPathLesson,
  LearningTestOutRead,
  LearningTestOutResult,
} from "@ds/schemas";

import { ID, coursePath } from "./fixtures";

// 024 EARS-20 — the path of `coursePath()` with a test-out test on lesson 3:
// lesson 1 done, lesson 2 current at step 1, lesson 3 locked by the order alone.

export const TEST_OUT_FACTS = { questionCount: 10, threshold: 80, nextAt: null, lastResult: null } as const;

/** Lesson 3 changed by `over`; the rest of the path as given. */
export function testOutPath(
  over: Partial<LearningPathLesson> = { state: { status: "test-out-reachable" }, testOut: TEST_OUT_FACTS },
  path: Partial<LearningCoursePath> = {},
): LearningCoursePath {
  const base = coursePath(path);
  return {
    ...base,
    modules: base.modules.map((m) => ({
      ...m,
      lessons: m.lessons.map((l) => (l.id === ID.l3 ? { ...l, ...over } : l)),
    })),
  };
}

export const inMinutes = (min: number): string => new Date(Date.now() + min * 60_000).toISOString();
export const FAILED = { score: 60, threshold: 80, passed: false } as const;

export const CURRENT = {
  lesson: { id: ID.l2, number: 2, title: "ЭКГ" },
  step: { id: ID.s2, number: 1, title: "Чтение ЭКГ" },
} as const;

export function testOutRead(over: Partial<LearningTestOutRead> = {}): LearningTestOutRead {
  return {
    course: { id: ID.course, slug: "kardio", title: "Кардиология для практика" },
    module: { id: ID.module, position: 1, title: "Основы" },
    lesson: { id: ID.l3, number: 3, title: "Итог модуля", state: { status: "test-out-reachable" } },
    ...TEST_OUT_FACTS,
    questionCount: 1,
    pauseMin: 60,
    current: CURRENT,
    ...over,
  };
}

export const ATTEMPT = {
  attemptId: ID.attempt,
  testId: ID.test,
  questions: [
    {
      id: "q-1",
      format: "choice",
      context: null,
      text: "Какой признак указывает на ишемию?",
      options: [
        { id: "o-1", text: "Депрессия ST" },
        { id: "o-2", text: "Зубец U" },
      ],
    },
  ],
} as unknown as LearningAttempt;

export function testOutResult(over: Partial<LearningTestOutResult> = {}): LearningTestOutResult {
  return {
    score: 90,
    threshold: 80,
    passed: true,
    questions: [
      {
        questionId: "q-1",
        right: true,
        answer: { optionId: "o-1" },
        correctAnswer: { optionId: "o-1" },
        explanation: "Депрессия ST — признак субэндокардиальной ишемии.",
        correctiveStepId: null,
      },
    ],
    lesson: { id: ID.l3, number: 3, title: "Итог модуля" },
    creditedLessons: [CURRENT.lesson],
    nextAt: null,
    current: null,
    changed: [],
    ...over,
  } as LearningTestOutResult;
}
