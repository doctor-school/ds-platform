import type { LearningSettingValues } from "@ds/schemas";
import { describe, expect, it } from "vitest";
import {
  evaluateCourse,
  LEARNING_PLATFORM_SCOPE_ID,
  LEARNING_PLATFORM_SEED,
  LearningLayers,
  type LearningCourseModel,
  type LearningFactModel,
  type LearningLayer,
  splitRulesSummary,
} from "./index.js";

// 023 EARS-11 (#5257) — the rules summary of a course with exactly one lesson:
// what it says of the steps against what the evaluator opens.

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [COURSE, MODULE, LESSON] = [id(1), id(100), id(200)];
const step = (n: number) => id(300 + n);
const STEPS = [0, 1, 2];
const DATE = { kind: "from-date", instant: "2027-02-01T09:00:00Z" } as const;
const NOW = new Date("2027-01-01T00:00:00Z");

const ORDER = "Следующий шаг открывается, когда пройден предыдущий.";
const AT_ONCE = "Все уроки открыты сразу.";
const ALL_STEPS = "Курс засчитывается, когда пройдены все шаги.";
const ALL_LESSONS = "Курс засчитывается, когда пройдены все уроки.";

/** `kinds` — the test kind of each step, in path order. */
const course = (kinds: readonly ("entry" | "exit")[]): LearningCourseModel => ({
  id: COURSE,
  schoolId: id(2),
  modules: [
    {
      id: MODULE,
      title: "Модуль",
      lessons: [
        {
          id: LESSON,
          title: "Урок",
          steps: kinds.map((kind, n) => ({
            id: step(n),
            type: "test" as const,
            title: "Тест",
            durationMin: 5,
            payload: { kind },
          })),
        },
      ],
    },
  ],
});
const EXITS = ["exit", "exit", "exit"] as const;

const at = (
  scopeKind: LearningLayer["scopeKind"],
  scopeId: string,
  values: LearningSettingValues,
): LearningLayer => ({
  scopeKind,
  scopeId,
  values,
  preset: null,
});

function run(
  own: LearningLayer[],
  passed = 0,
  kinds: readonly ("entry" | "exit")[] = EXITS,
) {
  const facts: LearningFactModel[] = STEPS.slice(0, passed).map((n) => ({
    kind: "attempt-submitted",
    stepId: step(n),
    score: 100,
  }));
  return evaluateCourse({
    course: course(kinds),
    layers: new LearningLayers([
      at("platform", LEARNING_PLATFORM_SCOPE_ID, LEARNING_PLATFORM_SEED),
      ...own,
    ]),
    facts,
    now: NOW,
  });
}
const summary = (own: LearningLayer[], kinds?: readonly ("entry" | "exit")[]) =>
  run(own, 0, kinds).evaluator.rulesSummary(
    { kind: "course", id: COURSE },
    "none",
  );
const opens = (own: LearningLayer[], kinds?: readonly ("entry" | "exit")[]) =>
  splitRulesSummary(summary(own, kinds)).opens;

describe("023 EARS-11 — the rules summary of a course with one lesson speaks of its steps", () => {
  it("023 EARS-11: with the platform's rules the steps open one after another and all of them complete the course", () => {
    expect(summary([])).toBe(`${ORDER} ${ALL_STEPS}`);
  });

  it.each<[string, LearningLayer[]]>([
    ["the platform's rules", []],
    [
      "every step open",
      [at("course", COURSE, { unlock: { kind: "immediate" } })],
    ],
    ["a free order", [at("module", MODULE, { order: "free" })]],
    [
      "the last step open",
      [at("step", step(2), { unlock: { kind: "immediate" } })],
    ],
    ["the second step on a date", [at("step", step(1), { unlock: DATE })]],
    [
      "an order of the last step alone",
      [
        at("course", COURSE, { unlock: { kind: "immediate" } }),
        at("step", step(2), { unlock: { kind: "after-previous" } }),
      ],
    ],
  ])(
    "023 EARS-11: the opening is said only WHILE it is true of every step — %s",
    (_name, own) => {
      const open = (passed: number) =>
        STEPS.map(
          (n) =>
            run(own, passed).evaluation.states.get(step(n))!.status !==
            "locked",
        );
      const oneByOne = STEPS.every((passed) =>
        open(passed).every((o, n) => o === n <= passed),
      );
      expect(opens(own)).toBe(
        oneByOne ? ORDER : open(0).every(Boolean) ? AT_ONCE : "",
      );
    },
  );

  it("024 EARS-18: a required entry test keeps the steps in their order at any place; WHILE the order is free it holds the steps after it", () => {
    const required = at("course", COURSE, { "test.entryRequired": true });
    const free = [required, at("module", MODULE, { order: "free" })];
    const PLACES = [
      ["entry", "exit", "exit"],
      ["exit", "entry", "exit"],
      ["exit", "exit", "entry"],
    ] as const;
    expect(PLACES.map((kinds) => opens([required], kinds))).toEqual([
      ORDER,
      ORDER,
      ORDER,
    ]);
    expect(PLACES.map((kinds) => opens(free, kinds))).toEqual([
      "",
      "",
      opens([at("module", MODULE, { order: "free" })]),
    ]);
  });

  it("023 EARS-11: a date of the whole course is told as before", () => {
    expect(opens([at("course", COURSE, { unlock: DATE })])).toBe(
      "Уроки открываются с 1 февраля 2027.",
    );
  });

  it("023 EARS-11: a lesson that does not need all its steps is not told as «все шаги»", () => {
    expect(
      splitRulesSummary(
        summary([
          at("lesson", LESSON, {
            "completion.lesson": { condition: "manual-mark" },
          }),
        ]),
      ).needs,
    ).toBe(ALL_LESSONS);
    expect(
      splitRulesSummary(
        summary([
          at("lesson", LESSON, {
            "completion.lesson": { condition: "all-steps-done" },
          }),
        ]),
      ).needs,
    ).toBe(ALL_STEPS);
  });
});
