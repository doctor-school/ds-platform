import { describe, expect, it } from "vitest";
import {
  elementType,
  evaluateCourse,
  LEARNING_PLATFORM_SCOPE_ID,
  LEARNING_PLATFORM_SEED,
  LearningLayers,
  publishRequirements,
  validateStepPayload,
  type LearningCourseModel,
  type LearningFactModel,
  type LearningLayer,
  type LearningStepModel,
} from "./index.js";

// 024 EARS-2, EARS-4 (#4013) — the `microlearning` and `clinical-case` element
// types: payloads, «viewed» definitions and the publish items.

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const COURSE = id(2);
const LESSON = id(20);
const LESSON_2 = id(21);
const MICRO = id(31);
const CASE = id(33);
const NEXT = id(35);
const CARD = (n: number) => id(100 + n);
const STAGE = (n: number) => id(200 + n);
const OPTION = (n: number) => id(300 + n);

const step = (
  stepId: string,
  type: LearningStepModel["type"],
  payload: Record<string, unknown>,
): LearningStepModel => ({ id: stepId, type, title: type, durationMin: 5, payload });

const video = (stepId: string) => step(stepId, "video", { durationSec: 100 });
const micro = (cards = 2) =>
  step(MICRO, "microlearning", {
    cards: Array.from({ length: cards }, (_, i) => ({
      cardId: CARD(i),
      title: `Карточка ${i}`,
      text: "Тезис",
      image: null,
    })),
  });
const clinicalCase = () =>
  step(CASE, "clinical-case", {
    stages: [
      {
        stageId: STAGE(1),
        text: "Пациентка 29 лет",
        question: {
          prompt: "С чего начать?",
          options: [
            { optionId: OPTION(1), label: "Тест Лахмана" },
            { optionId: OPTION(2), label: "МРТ" },
          ],
        },
      },
      { stageId: STAGE(2), text: "Разбор", question: null },
    ],
  });

const layers = (values: LearningLayer["values"] = {}) =>
  new LearningLayers([
    {
      scopeKind: "platform",
      scopeId: LEARNING_PLATFORM_SCOPE_ID,
      values: { ...LEARNING_PLATFORM_SEED, ...values },
      preset: null,
    },
  ]);

const run = (steps: LearningStepModel[], facts: LearningFactModel[]) => {
  const course: LearningCourseModel = {
    id: COURSE,
    schoolId: id(1),
    modules: [
      {
        id: id(10),
        title: "Модуль",
        lessons: [
          { id: LESSON, title: "Урок 1", steps },
          { id: LESSON_2, title: "Урок 2", steps: [video(NEXT)] },
        ],
      },
    ],
  };
  return evaluateCourse({ course, layers: layers(), facts, now: new Date("2026-12-15T00:00:00Z") });
};
const status = (r: ReturnType<typeof run>, itemId: string) => r.evaluation.states.get(itemId)?.status;

describe("024 EARS-2 — the microlearning and clinical-case element types", () => {
  it("024 EARS-2: a microlearning step takes 1 to 30 cards, each with a title and a text", () => {
    const card = { title: "Признак", text: "Тезис" };
    const check = (cards: unknown) => validateStepPayload("microlearning", { cards }).ok;
    expect(check([card])).toBe(true);
    expect(check(Array(30).fill(card))).toBe(true);
    expect(check(Array(31).fill(card))).toBe(false);
    expect(check([])).toBe(false);
    expect(check([{ ...card, text: " " }])).toBe(false);
    // The illustration has its own endpoint; its key is never client input.
    expect(check([{ ...card, image: { ref: "learning/cards/x.png", alt: "x" } }])).toBe(false);
  });

  it("024 EARS-2: a clinical case takes 1 to 20 stages, a question 2 to 6 options and no correct flag", () => {
    const options = (n: number) => Array.from({ length: n }, (_, i) => ({ label: `Вариант ${i}` }));
    const check = (stages: unknown) => validateStepPayload("clinical-case", { stages }).ok;
    expect(check([{ text: "Пациент" }])).toBe(true);
    expect(check(Array(20).fill({ text: "Пациент" }))).toBe(true);
    expect(check(Array(21).fill({ text: "Пациент" }))).toBe(false);
    expect(check([])).toBe(false);
    for (const [n, ok] of [[1, false], [2, true], [6, true], [7, false]] as const)
      expect(check([{ text: "П", question: { prompt: "Что дальше?", options: options(n) } }]), `${n}`).toBe(ok);
    expect(
      check([{ text: "П", question: { prompt: "?", options: [{ label: "a", correct: true }, { label: "b" }] } }]),
    ).toBe(false);
  });

  it("024 EARS-2: a microlearning step is viewed once every current card has a fact", () => {
    const viewed = (n: number): LearningFactModel => ({ kind: "card-viewed", stepId: MICRO, cardId: CARD(n) });
    expect(status(run([micro()], [viewed(0)]), MICRO)).toBe("current");
    // A fact on a card no longer in the step counts for nothing.
    expect(status(run([micro()], [viewed(0), viewed(9)]), MICRO)).toBe("current");
    expect(status(run([micro()], [viewed(1), viewed(0)]), MICRO)).toBe("done");
  });

  it("024 EARS-2: a clinical case is viewed once its end is reached", () => {
    const answered: LearningFactModel = { kind: "case-answered", stepId: CASE, stageId: STAGE(1), optionId: OPTION(1) };
    expect(status(run([clinicalCase()], [answered]), CASE)).toBe("current");
    expect(status(run([clinicalCase()], [answered, { kind: "case-end", stepId: CASE }]), CASE)).toBe("done");
  });

  it("024 EARS-17: each type names its «viewed» clause in the completion sentence", () => {
    const r = run([micro(), clinicalCase()], []);
    const sentence = (stepId: string) => r.evaluator.sentence({ kind: "step", id: stepId });
    expect(sentence(MICRO)).toContain("просмотрены все карточки");
    expect(sentence(CASE)).toContain("случай пройден до конца");
  });
});

describe("024 EARS-4 — what the new steps miss before a publish", () => {
  const issues = (s: LearningStepModel) =>
    publishRequirements(
      { id: LESSON, title: "Урок", steps: [s] },
      layers({ "test.exitRequired": false, "test.entryRequired": false }),
      { course: COURSE, lesson: LESSON },
      () => s.payload,
      () => false,
      () => false,
    ).map((i) => i.path);

  it("024 EARS-4: a step with no cards and a case with no stages are refused", () => {
    expect(issues(micro())).toEqual([]);
    expect(issues(micro(0))).toEqual(["steps.0.payload.cards"]);
    expect(issues(clinicalCase())).toEqual([]);
    expect(issues(step(CASE, "clinical-case", { stages: [] }))).toEqual(["steps.0.payload.stages"]);
  });

  it("024 EARS-2: neither type takes a step file", () => {
    expect(elementType("microlearning")?.media).toBeNull();
    expect(elementType("clinical-case")?.media).toBeNull();
  });
});
