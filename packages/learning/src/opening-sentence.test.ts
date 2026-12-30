import { describe, expect, it } from "vitest";
import {
  evaluateCourse,
  LEARNING_PLATFORM_SCOPE_ID,
  LEARNING_PLATFORM_SEED,
  LearningLayers,
  splitRulesSummary,
  type LearningCourseModel,
  type LearningFactModel,
  type LearningLayer,
} from "./index.js";

// 023 EARS-11, 024 EARS-7, EARS-14 (#4479) — what the page says of the opening
// against what the evaluator opens, over the settings that decide it.

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const COURSE = id(1);
const DATE = "2027-02-01T09:00:00Z";
const BEFORE = new Date("2027-01-01T00:00:00Z");
const AFTER = new Date("2027-03-01T00:00:00Z");
const ALL = "Все уроки открыты сразу.";
const ORDER = "Следующий урок открывается, когда пройден предыдущий.";
const FROM = "Уроки открываются с 1 февраля 2027.";

const moduleId = (m: number) => id(100 + m);
const lessonId = (n: number) => id(200 + n);
const testId = (n: number) => id(300 + n);

/** A course by its lessons per module; each lesson is one exit test. */
function course(shape: readonly number[]): LearningCourseModel {
  let n = 0;
  return {
    id: COURSE,
    schoolId: id(2),
    modules: shape.map((lessons, m) => ({
      id: moduleId(m),
      title: `Модуль ${m}`,
      lessons: Array.from({ length: lessons }, () => {
        const i = n++;
        return {
          id: lessonId(i),
          title: `Урок ${i}`,
          steps: [{ id: testId(i), type: "test" as const, title: "Тест", durationMin: 5, payload: { kind: "exit" } }],
        };
      }),
    })),
  };
}

const UNLOCKS = {
  previous: { kind: "after-previous" },
  immediate: { kind: "immediate" },
  date: { kind: "from-date", instant: DATE },
} as const;
type Values = LearningLayer["values"];
const SETTINGS: [string, Values][] = Object.entries(UNLOCKS).flatMap(([name, unlock]) =>
  (["strict", "free"] as const).map((order): [string, Values] => [`${name}/${order}`, { unlock, order }]),
);

const SHAPES = [[3], [2, 2], [1, 2], [1, 1, 1]] as const;

const CASES = SHAPES.flatMap((shape) => {
  const lessons = shape.reduce((a, b) => a + b, 0);
  const levels: [string, LearningLayer["scopeKind"], string][] = [
    ...shape.map((_, m): [string, LearningLayer["scopeKind"], string] => [`module ${m + 1}`, "module", moduleId(m)]),
    ...Array.from({ length: lessons }, (_, n): [string, LearningLayer["scopeKind"], string] => [`lesson ${n + 1}`, "lesson", lessonId(n)]),
  ];
  return SETTINGS.flatMap(([base, values]) => [
    { name: `[${shape}] course ${base}`, shape, layers: [layer("course", COURSE, values)] },
    ...levels.flatMap(([at, kind, scopeId]) =>
      SETTINGS
        // A lesson holds no order (024-design §3).
        .filter(([, v]) => kind !== "lesson" || v.order === "strict")
        .map(([own, v]) => ({
          name: `[${shape}] course ${base}, ${at} ${kind === "lesson" ? own.split("/")[0] : own}`,
          shape,
          layers: [layer("course", COURSE, values), layer(kind, scopeId, kind === "lesson" ? { unlock: v.unlock } : v)],
        })),
    ),
  ]);
});

function layer(scopeKind: LearningLayer["scopeKind"], scopeId: string, values: Values): LearningLayer {
  return { scopeKind, scopeId, values, preset: null };
}

function evaluate(c: (typeof CASES)[number], passed: number, now: Date) {
  const facts: LearningFactModel[] = Array.from({ length: passed }, (_, n) => ({
    kind: "attempt-submitted",
    stepId: testId(n),
    score: 100,
  }));
  return evaluateCourse({
    course: course(c.shape),
    layers: new LearningLayers([layer("platform", LEARNING_PLATFORM_SCOPE_ID, LEARNING_PLATFORM_SEED), ...c.layers]),
    facts,
    now,
  });
}

/** Per lesson: open to a doctor who passed the first `passed` lessons. */
function open(c: (typeof CASES)[number], passed: number, now: Date): boolean[] {
  const { evaluation } = evaluate(c, passed, now);
  const lessons = c.shape.reduce<number>((a, b) => a + b, 0);
  return Array.from({ length: lessons }, (_, n) => evaluation.states.get(lessonId(n))!.status !== "locked");
}

/** The sentence that is true of every lesson, read off what the evaluator opens; "" when none is. */
function truth(c: (typeof CASES)[number]): string {
  const now = open(c, 0, BEFORE);
  if (now.every(Boolean)) return ALL;
  if (now.every((o) => !o) && open(c, 0, AFTER).every(Boolean)) return FROM;
  const inOrder = now.every((_, passed) => open(c, passed, BEFORE).every((o, n) => o === n <= passed));
  return inOrder ? ORDER : "";
}

describe("023 EARS-11, 024 EARS-7 — the opening sentence is true of every lesson, or there is none", () => {
  it("covers every sentence and the mixes with none", () => {
    expect(new Set(CASES.map(truth))).toEqual(new Set([ALL, FROM, ORDER, ""]));
  });

  it.each(CASES)("EARS-7: $name", (c) => {
    const said = splitRulesSummary(evaluate(c, 0, BEFORE).evaluator.rulesSummary({ kind: "course", id: COURSE }, "certificate"));
    expect(said.opens).toBe(truth(c));
    expect(said.needs).toMatch(/^Курс засчитывается, когда /);
  });
});
