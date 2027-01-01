import { describe, expect, it } from "vitest";
import { LearningTestPayloadSchema } from "@ds/schemas";
import {
  conditionType,
  evaluateCourse,
  LEARNING_COPY_RU,
  LEARNING_PLATFORM_SCOPE_ID,
  LEARNING_PLATFORM_SEED,
  LearningLayers,
  publishRequirements,
  testCounts,
  type LearningCourseModel,
  type LearningFactModel,
  type LearningSettingValues,
  type LearningStepModel,
} from "./index.js";
import { lockReasonText } from "./ui/learning-ui-copy.js";

// 024 EARS-4, EARS-6, EARS-8, EARS-18 — the entry test (#4014).

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const SCHOOL = id(1);
const COURSE = id(2);
const M1 = id(10);
const L1 = id(20);
const L2 = id(21);
const S_ENTRY = id(30);
const S_VIDEO = id(31);
const S_EXIT = id(32);
const S2_VIDEO = id(33);
const S2_EXIT = id(34);

const test = (sid: string, kind: "entry" | "exit") => ({
  id: sid,
  type: "test" as const,
  title: kind === "entry" ? "Входной тест" : "Тест",
  durationMin: 5,
  payload: { kind },
});
const video = (sid: string) => ({
  id: sid,
  type: "video" as const,
  title: "Видео",
  durationMin: 10,
  payload: { durationSec: 600 },
});

const COURSE_MODEL: LearningCourseModel = {
  id: COURSE,
  schoolId: SCHOOL,
  modules: [
    {
      id: M1,
      title: "Модуль 1",
      lessons: [
        {
          id: L1,
          title: "Урок 1",
          steps: [test(S_ENTRY, "entry"), video(S_VIDEO), test(S_EXIT, "exit")],
        },
        {
          id: L2,
          title: "Урок 2",
          steps: [video(S2_VIDEO), test(S2_EXIT, "exit")],
        },
      ],
    },
  ],
};

function layers(values: Partial<LearningSettingValues> = {}): LearningLayers {
  return new LearningLayers([
    {
      scopeKind: "platform",
      scopeId: LEARNING_PLATFORM_SCOPE_ID,
      values: LEARNING_PLATFORM_SEED,
      preset: null,
    },
    { scopeKind: "course", scopeId: COURSE, values, preset: null },
  ]);
}

const NOW = new Date("2026-12-02T10:00:00Z");
const run = (
  facts: LearningFactModel[],
  values: Partial<LearningSettingValues> = {},
) =>
  evaluateCourse({
    course: COURSE_MODEL,
    layers: layers(values),
    facts,
    now: NOW,
  });

const entrySubmitted = (score: number): LearningFactModel => ({
  kind: "attempt-submitted",
  stepId: S_ENTRY,
  score,
});
const restOfLessonOne: LearningFactModel[] = [
  { kind: "position", stepId: S_VIDEO, positionSec: 600 },
  { kind: "attempt-submitted", stepId: S_EXIT, score: 90 },
];
const ENTRY_LOCK = {
  status: "locked",
  reason: { kind: "entry-test", stepId: S_ENTRY },
} as const;

describe("024 entry test", () => {
  it("EARS-18: WHILE the rules require an entry test and none is submitted, the steps after it stay locked with the entry-test reason", () => {
    const { evaluation } = run([], {
      "test.entryRequired": true,
      unlock: { kind: "immediate" },
    });
    expect(evaluation.states.get(S_ENTRY)?.status).toBe("current");
    expect(evaluation.states.get(S_VIDEO)).toEqual(ENTRY_LOCK);
    expect(evaluation.states.get(S_EXIT)).toEqual(ENTRY_LOCK);
    // Another lesson without an entry test is not held by it.
    expect(evaluation.states.get(S2_VIDEO)?.status).toBe("open");
  });

  it("EARS-18: a submitted entry test opens the steps after it whatever its score", () => {
    const { evaluation } = run([entrySubmitted(20)], {
      "test.entryRequired": true,
    });
    expect(evaluation.states.get(S_ENTRY)?.status).toBe("done");
    expect(evaluation.states.get(S_VIDEO)?.status).toBe("current");
    expect(evaluation.states.get(S_EXIT)).toEqual({
      status: "locked",
      reason: { kind: "previous" },
    });
    // With «entry test counts» off the failed entry score never holds the lesson back.
    const done = run([entrySubmitted(20), ...restOfLessonOne], {
      "test.entryRequired": true,
    }).evaluation;
    expect(done.states.get(L1)?.status).toBe("done");
  });

  /** One lesson of four steps with the entry test at `position` (from 1): videos around it, the exit test the last of the others. */
  const lessonWithEntryAt = (position: number): LearningCourseModel => {
    const steps: LearningStepModel[] = [video(S_VIDEO), video(S2_VIDEO), test(S_EXIT, "exit")];
    steps.splice(position - 1, 0, test(S_ENTRY, "entry"));
    return { ...COURSE_MODEL, modules: [{ id: M1, title: "Модуль 1", lessons: [{ id: L1, title: "Урок 1", steps }] }] };
  };
  const pass = (step: LearningStepModel): LearningFactModel =>
    step.id === S_ENTRY
      ? entrySubmitted(0)
      : step.type === "test"
        ? { kind: "attempt-submitted", stepId: step.id, score: 100 }
        : { kind: "position", stepId: step.id, positionSec: 600 };
  const ORDERS = { strict: {}, free: { order: "free" } } as const;
  const OPEN = "open";
  const ENTRY = "entry-test";
  const PREVIOUS = "previous";

  it.each([
    ["strict", 1, [OPEN, ENTRY, ENTRY, ENTRY]],
    ["strict", 2, [OPEN, PREVIOUS, ENTRY, ENTRY]],
    ["strict", 4, [OPEN, PREVIOUS, PREVIOUS, PREVIOUS]],
    ["free", 1, [OPEN, ENTRY, ENTRY, ENTRY]],
    ["free", 2, [OPEN, OPEN, ENTRY, ENTRY]],
    ["free", 4, [OPEN, OPEN, OPEN, OPEN]],
  ] as const)(
    "EARS-18: in a %s order a required entry test at step %i holds only the steps after it, and the lesson can be finished",
    (order, position, expected) => {
      const course = lessonWithEntryAt(position);
      const steps = course.modules[0]!.lessons[0]!.steps;
      const facts: LearningFactModel[] = [];
      const statesNow = () => {
        const { evaluation } = evaluateCourse({
          course,
          layers: layers({ "test.entryRequired": true, ...ORDERS[order] }),
          facts,
          now: NOW,
        });
        return { lesson: evaluation.states.get(L1)!, steps: steps.map((s) => evaluation.states.get(s.id)!) };
      };
      expect(
        statesNow().steps.map((s) => (s.status === "locked" ? s.reason.kind : s.status === "current" ? OPEN : s.status)),
      ).toEqual(expected);

      // Pass the open steps one by one, from the last open one: no step may wait for a step that waits for it.
      for (let passed = 0; passed < steps.length; passed++) {
        const states = statesNow().steps;
        states.forEach((state, at) => {
          const seen = new Set<number>();
          for (let n = at, s = state; s.status === "locked"; s = states[n]!) {
            expect(seen.has(n), `step ${at + 1} waits for itself`).toBe(false);
            seen.add(n);
            n = s.reason.kind === "entry-test" ? position - 1 : n - 1;
            expect(states[n]?.status, `step ${at + 1} waits for a step that is passed or missing`).toMatch(
              /^(locked|open|current)$/,
            );
          }
        });
        const open = states.findLastIndex((s) => s.status === "open" || s.status === "current");
        expect(open, `a step to open after ${passed} passed`).toBeGreaterThanOrEqual(0);
        facts.push(pass(steps[open]!));
      }
      expect(statesNow().lesson.status).toBe("done");
    },
  );

  it("EARS-18: WHILE the entry test is not required, no step is locked by it", () => {
    const { evaluation } = run([], { unlock: { kind: "immediate" } });
    expect(evaluation.states.get(S_VIDEO)?.status).toBe("open");
    expect(evaluation.states.get(S_EXIT)?.status).toBe("open");
  });

  it("EARS-6, EARS-8: a test counts toward the lesson by the rules resolved now — the exit test WHILE it is required, the entry test WHILE it is required and counts", () => {
    const counts = (values: Partial<LearningSettingValues>) => {
      const { evaluator } = run([], values);
      return [S_ENTRY, S_EXIT].map((s) => testCounts(evaluator.index.steps.get(s)!.step, evaluator));
    };
    expect(counts({})).toEqual([false, true]);
    expect(counts({ "test.exitRequired": false })).toEqual([false, false]);
    expect(counts({ "test.entryRequired": true })).toEqual([false, true]);
    expect(counts({ "test.exitRequired": false, "test.entryRequired": true, "test.entryCounts": true })).toEqual([true, false]);
  });

  it("EARS-6: `test-passed { test: entry }` counts only WHILE the entry test is required and counts toward completion", () => {
    const counts = {
      "test.entryRequired": true,
      "test.entryCounts": true,
    } as const;
    const failed = run(
      [entrySubmitted(20), ...restOfLessonOne],
      counts,
    ).evaluation;
    // The failed entry test still opens the steps, but the lesson is not done until it is passed.
    expect(failed.states.get(S_VIDEO)?.status).toBe("done");
    expect(failed.states.get(L1)?.status).not.toBe("done");
    const passed = run(
      [entrySubmitted(20), entrySubmitted(85), ...restOfLessonOne],
      counts,
    ).evaluation;
    expect(passed.states.get(L1)?.status).toBe("done");

    const cond = conditionType("test-passed")!;
    const node = { condition: "test-passed", test: "entry" } as const;
    const lesson = { kind: "lesson", id: L1 } as const;
    expect(
      cond.evaluate(node, lesson, run([entrySubmitted(20)], counts).evaluator),
    ).toBe(false);
    expect(
      cond.evaluate(node, lesson, run([entrySubmitted(85)], counts).evaluator),
    ).toBe(true);
    expect(
      cond.evaluate(
        node,
        lesson,
        run([entrySubmitted(20)], { "test.entryRequired": true }).evaluator,
      ),
    ).toBe("off");
    expect(
      cond.evaluate(
        node,
        lesson,
        run([entrySubmitted(20)], { "test.entryCounts": true }).evaluator,
      ),
    ).toBe("off");
    expect(
      cond.phrase(
        node,
        lesson,
        run([], { "test.entryRequired": true }).evaluator,
      ),
    ).toBeNull();
    expect(cond.phrase(node, lesson, run([], counts).evaluator)).toBe(
      LEARNING_COPY_RU.phrase.testPassed(80),
    );
  });

  it("EARS-4: a lesson whose rules require an entry test is refused at publish only when it has none", () => {
    const path = { school: SCHOOL, course: COURSE, module: M1, lesson: L1 };
    const yes = () => true;
    const required = layers({ "test.entryRequired": true });
    const lessonOne = COURSE_MODEL.modules[0]!.lessons[0]!;
    const lessonTwo = COURSE_MODEL.modules[0]!.lessons[1]!;
    const stored = (sid: string) => {
      const step = [...lessonOne.steps, ...lessonTwo.steps].find(
        (s) => s.id === sid,
      )!;
      return step.type === "test"
        ? {
            ...step.payload,
            questions: [
              {
                text: "?",
                options: [
                  { text: "a", correct: true },
                  { text: "b", correct: false },
                ],
              },
            ],
          }
        : step.payload;
    };
    expect(
      publishRequirements(lessonOne, required, path, stored, yes, yes),
    ).toEqual([]);
    expect(
      publishRequirements(lessonTwo, required, path, stored, yes, yes).map(
        (i) => i.path,
      ),
    ).toEqual(["entryTest"]);
    expect(
      publishRequirements(lessonTwo, layers(), path, stored, yes, yes),
    ).toEqual([]);
  });

  it("EARS-8: a test step's kind is `entry` or `exit` — test-out is not written as a step kind here", () => {
    const questions = [
      {
        text: "?",
        options: [
          { text: "a", correct: true },
          { text: "b", correct: false },
        ],
      },
    ];
    expect(
      LearningTestPayloadSchema.safeParse({ kind: "entry", questions }).success,
    ).toBe(true);
    expect(
      LearningTestPayloadSchema.safeParse({ kind: "exit", questions }).success,
    ).toBe(true);
    expect(
      LearningTestPayloadSchema.safeParse({ kind: "test-out", questions })
        .success,
    ).toBe(false);
  });

  it("EARS-15: an entry-locked step reads «Шаг откроется после входного теста»", () => {
    expect(LEARNING_COPY_RU.lockReason.entryTest).toBe(
      "Шаг откроется после входного теста",
    );
    expect(lockReasonText({ kind: "entry-test", stepId: S_ENTRY })).toBe(
      "Шаг откроется после входного теста",
    );
  });
});
