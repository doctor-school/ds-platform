import { describe, expect, it } from "vitest";
import type { LearningSettingValues } from "@ds/schemas";
import {
  evaluateCourse,
  LEARNING_PLATFORM_SCOPE_ID,
  LEARNING_PLATFORM_SEED,
  LearningLayers,
  type LearningCourseModel,
  type LearningFactModel,
  type LearningLayer,
} from "../index.js";

// 024 EARS-21 — which done steps a doctor may still redo WHILE repeat is off.

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const COURSE = id(2);
const M1 = id(10);
const M2 = id(11);
const L1 = id(20);
const L2 = id(21);
const L3 = id(22);
const VIDEO = id(30);
const TEST = id(31);
const EXTRA = id(32);
const VIDEO2 = id(33);
const TEST2 = id(34);
const VIDEO3 = id(35);
const TEST3 = id(36);

const video = (sid: string) => ({ id: sid, type: "video" as const, title: "Видео", durationMin: 10, payload: { durationSec: 600 } });
const exitTest = (sid: string) => ({ id: sid, type: "test" as const, title: "Тест", durationMin: 5, payload: { kind: "exit" } });

const model: LearningCourseModel = {
  id: COURSE,
  schoolId: id(1),
  modules: [
    {
      id: M1,
      title: "Модуль 1",
      lessons: [
        { id: L1, title: "Урок 1", steps: [video(VIDEO), exitTest(TEST), video(EXTRA)] },
        { id: L2, title: "Урок 2", steps: [video(VIDEO2), exitTest(TEST2)] },
      ],
    },
    { id: M2, title: "Модуль 2", lessons: [{ id: L3, title: "Урок 3", steps: [video(VIDEO3), exitTest(TEST3)] }] },
  ],
};

const position = (stepId: string, positionSec = 600): LearningFactModel => ({ kind: "position", stepId, positionSec });
const score = (stepId: string, value = 90): LearningFactModel => ({ kind: "attempt-submitted", stepId, score: value });
const kept = (itemId: string): LearningFactModel => ({ kind: "completion-kept", itemId });
const layer = (scopeKind: LearningLayer["scopeKind"], scopeId: string, values: LearningSettingValues): LearningLayer => ({
  scopeKind,
  scopeId,
  values,
  preset: null,
});

const lesson1 = [position(VIDEO), score(TEST), position(EXTRA)];
const lesson2 = [position(VIDEO2), score(TEST2)];

function doctor(facts: LearningFactModel[], ...layers: LearningLayer[]) {
  const { evaluator, evaluation } = evaluateCourse({
    course: model,
    layers: new LearningLayers([
      layer("platform", LEARNING_PLATFORM_SCOPE_ID, { ...LEARNING_PLATFORM_SEED, "repeat.allowed": false }),
      ...layers,
    ]),
    facts,
    now: new Date("2026-12-23T10:00:00Z"),
  });
  return { redoable: (s: string) => evaluator.redoable(s), status: (i: string) => evaluation.states.get(i)?.status };
}

describe("024 EARS-21 — redoing a done step WHILE repeat is off", () => {
  it("024 EARS-21: default rules — a step of a done lesson is not redoable while the course is unfinished; a not-done step is", () => {
    const d = doctor(lesson1);
    expect([d.status(L1), d.status(COURSE)]).toEqual(["done", "current"]);
    expect([VIDEO, TEST, EXTRA].map(d.redoable)).toEqual([false, false, false]);
    expect([VIDEO2, TEST2, VIDEO3].map(d.redoable)).toEqual([true, true, true]);
  });

  it("024 EARS-21: WHILE repeat is allowed every done step is redoable, by the nearest layer", () => {
    const d = doctor([...lesson1, ...lesson2], layer("lesson", L1, { "repeat.allowed": true }));
    expect([VIDEO, TEST].map(d.redoable)).toEqual([true, true]);
    expect(d.redoable(VIDEO2)).toBe(false);
  });

  it("024 EARS-21: a done step of a lesson that is not done is redoable", () => {
    const d = doctor([position(VIDEO)]);
    expect([d.status(VIDEO), d.status(L1)]).toEqual(["done", "current"]);
    expect(d.redoable(VIDEO)).toBe(true);
  });

  it("024 EARS-21: a not-done step of a done lesson is redoable", () => {
    const d = doctor([position(VIDEO), score(TEST)], layer("lesson", L1, { "completion.lesson": { condition: "test-passed", test: "exit" } }));
    expect([d.status(L1), d.status(EXTRA)]).toEqual(["done", "current"]);
    expect([EXTRA, VIDEO].map(d.redoable)).toEqual([true, false]);
  });

  it("024 EARS-21: a step the unfinished module's rule asks a higher watched share of is redoable, until the module is done", () => {
    const rules = [
      layer("course", COURSE, { "viewed.video.percent": 50 }),
      layer("module", M1, {
        "completion.module": { all: [{ condition: "lessons-done" }, { condition: "watched-at-least", step: VIDEO, percent: 90 }] },
      }),
    ];
    const half = [position(VIDEO, 330), score(TEST), position(EXTRA), ...lesson2];
    const d = doctor(half, ...rules);
    expect([d.status(L1), d.status(L2), d.status(M1)]).toEqual(["done", "done", "open"]);
    expect([VIDEO, TEST].map(d.redoable)).toEqual([true, false]);
    const after = doctor([...half, position(VIDEO)], ...rules);
    expect(after.status(M1)).toBe("done");
    expect(after.redoable(VIDEO)).toBe(false);
  });

  it("024 EARS-21: a test the unfinished module's rule names is redoable after a raised pass mark kept the lesson done", () => {
    const rules = [
      layer("course", COURSE, { "test.threshold": 80 }),
      layer("module", M1, { "completion.module": { all: [{ condition: "lessons-done" }, { condition: "test-passed", test: TEST }] } }),
    ];
    const facts = [position(VIDEO), score(TEST, 70), position(EXTRA), kept(TEST), kept(L1), ...lesson2];
    const d = doctor(facts, ...rules);
    expect([d.status(L1), d.status(M1)]).toEqual(["done", "open"]);
    expect(d.redoable(TEST)).toBe(true);
    expect(doctor([...facts, score(TEST)], ...rules).redoable(TEST)).toBe(false);
  });

  it("024 EARS-21: a kept test whose lesson still needs its pass mark is redoable", () => {
    const d = doctor(
      [score(TEST, 70), kept(TEST), position(VIDEO), position(EXTRA)],
      layer("course", COURSE, { "test.threshold": 80, order: "free" }),
    );
    expect([d.status(TEST), d.status(L1)]).toEqual(["done", "open"]);
    expect(d.redoable(TEST)).toBe(true);
  });

  it("024 EARS-21: a step an unfinished item's unlock rule names is redoable, also when that condition is met", () => {
    const unlock = { kind: "expression", rule: { any: [{ condition: "viewed", step: VIDEO }, { condition: "manual-mark" }] } } as const;
    const d = doctor(lesson1, layer("module", M2, { unlock }));
    expect([VIDEO, TEST].map(d.redoable)).toEqual([true, false]);
  });

  it("024 EARS-21: a done module that its unlock rule still holds keeps the named step redoable for the steps inside it", () => {
    const unlock = { kind: "expression", rule: { condition: "watched-at-least", step: VIDEO, percent: 90 } } as const;
    const d = doctor(
      [position(VIDEO, 330), score(TEST), position(EXTRA), kept(M2)],
      layer("course", COURSE, { "viewed.video.percent": 50 }),
      layer("module", M2, { unlock }),
    );
    expect([d.status(M2), d.status(VIDEO3)]).toEqual(["done", "locked"]);
    expect(d.redoable(VIDEO)).toBe(true);
  });

  it("024 EARS-21: a course rule that names the step counts until the course is done", () => {
    const rules = layer("course", COURSE, {
      "completion.course": { all: [{ condition: "lessons-done" }, { nOf: { n: 1, of: [{ condition: "test-passed", test: TEST }] } }] },
    });
    expect(doctor(lesson1, rules).redoable(TEST)).toBe(true);
    expect(doctor([...lesson1, ...lesson2, position(VIDEO3), score(TEST3)], rules).redoable(TEST)).toBe(false);
  });
});
