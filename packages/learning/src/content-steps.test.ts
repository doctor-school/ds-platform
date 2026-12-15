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

// 024 EARS-2, EARS-4, EARS-11, EARS-16 (#4013) — the `microlearning`,
// `podcast` and `clinical-case` element types: payloads, «viewed» definitions,
// the publish items and the companion's place outside the lesson's step order.

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const COURSE = id(2);
const LESSON = id(20);
const LESSON_2 = id(21);
const VIDEO = id(30);
const MICRO = id(31);
const PODCAST = id(32);
const CASE = id(33);
const ENTRY = id(34);
const NEXT = id(35);
const CARD = (n: number) => id(100 + n);
const STAGE = (n: number) => id(200 + n);
const OPTION = (n: number) => id(300 + n);

const step = (
  stepId: string,
  type: LearningStepModel["type"],
  payload: Record<string, unknown>,
  companion = false,
): LearningStepModel => ({ id: stepId, type, title: type, durationMin: 5, payload, companion });

const video = (stepId = VIDEO) => step(stepId, "video", { durationSec: 100 });
const micro = (cards = 2) =>
  step(MICRO, "microlearning", {
    cards: Array.from({ length: cards }, (_, i) => ({
      cardId: CARD(i),
      title: `Карточка ${i}`,
      text: "Тезис",
      image: null,
    })),
  });
const podcast = (companion = false) => step(PODCAST, "podcast", { durationSec: 100 }, companion);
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

const run = (
  steps: LearningStepModel[],
  facts: LearningFactModel[],
  values: LearningLayer["values"] = {},
) => {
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
  return evaluateCourse({ course, layers: layers(values), facts, now: new Date("2026-12-15T00:00:00Z") });
};
const strict: LearningLayer["values"] = {
  order: "strict",
  unlock: { kind: "after-previous" },
  "completion.lesson": { condition: "all-steps-done" },
  "test.entryRequired": false,
};
const status = (r: ReturnType<typeof run>, itemId: string) => r.evaluation.states.get(itemId)?.status;
const position = (stepId: string, positionSec: number): LearningFactModel => ({ kind: "position", stepId, positionSec });

describe("024 EARS-2 — the microlearning, podcast and clinical-case element types", () => {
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

  it("024 EARS-2, EARS-3: a podcast is viewed at viewed.podcast.percent, and listened-at-least evaluates", () => {
    expect(status(run([podcast()], [position(PODCAST, 89)]), PODCAST)).toBe("current");
    expect(status(run([podcast()], [position(PODCAST, 90)]), PODCAST)).toBe("done");
    const rule = { "completion.step": { condition: "listened-at-least", percent: 50 } };
    expect(status(run([podcast()], [position(PODCAST, 49)], rule), PODCAST)).toBe("current");
    expect(status(run([podcast()], [position(PODCAST, 50)], rule), PODCAST)).toBe("done");
    // It is the podcast's condition, as watched-at-least is the video's.
    expect(status(run([video()], [position(VIDEO, 100)], rule), VIDEO)).toBe("current");
  });

  it("024 EARS-2: a clinical case is viewed once its end is reached", () => {
    const answered: LearningFactModel = { kind: "case-answered", stepId: CASE, stageId: STAGE(1), optionId: OPTION(1) };
    expect(status(run([clinicalCase()], [answered]), CASE)).toBe("current");
    expect(status(run([clinicalCase()], [answered, { kind: "case-end", stepId: CASE }]), CASE)).toBe("done");
  });

  it("024 EARS-17: each type names its «viewed» clause in the completion sentence", () => {
    const r = run([micro(), podcast(), clinicalCase()], []);
    const sentence = (stepId: string) => r.evaluator.sentence({ kind: "step", id: stepId });
    expect(sentence(MICRO)).toContain("просмотрены все карточки");
    expect(sentence(PODCAST)).toContain("подкаст прослушан на 90\u00a0%");
    expect(sentence(CASE)).toContain("клинический случай пройден до конца");
  });
});

describe("024 EARS-16 — the lesson's companion podcast", () => {
  it("024 EARS-16: the companion is open with its lesson and never locks the step after it", () => {
    const r = run([video(), podcast(true), micro()], [], strict);
    expect(status(r, VIDEO)).toBe("current");
    expect(status(r, PODCAST)).toBe("open");
    expect(status(r, MICRO)).toBe("locked");
    const after = run([video(), podcast(true), micro()], [position(VIDEO, 100)], strict);
    expect(status(after, MICRO)).toBe("current");
    // Unmarked, the same podcast takes its place in the order.
    const plain = run([video(), podcast(), micro()], [position(VIDEO, 100)], strict);
    expect(status(plain, PODCAST)).toBe("current");
    expect(status(plain, MICRO)).toBe("locked");
  });

  it("024 EARS-16: the companion waits for a gating entry test and for its lesson", () => {
    const entry = step(ENTRY, "test", { kind: "entry" });
    const gated = { ...strict, "test.entryRequired": true };
    expect(status(run([entry, podcast(true), video()], [], gated), PODCAST)).toBe("locked");
    const submitted: LearningFactModel = { kind: "attempt-submitted", stepId: ENTRY, score: 0 };
    expect(status(run([entry, podcast(true), video()], [submitted], gated), PODCAST)).toBe("open");
  });

  it("024 EARS-11, EARS-16: «Вы здесь» reaches the companion only when it is all the lesson still needs", () => {
    const first = run([podcast(true), video()], [], strict);
    expect(first.evaluation.current?.stepId).toBe(VIDEO);
    const last = run([podcast(true), video()], [position(VIDEO, 100)], strict);
    expect(last.evaluation.current?.stepId).toBe(PODCAST);
    expect(status(last, LESSON)).toBe("current");
    // A rule that does not ask for it lets the doctor go on.
    const optional = { ...strict, "completion.lesson": { condition: "viewed", step: VIDEO } };
    const on = run([podcast(true), video()], [position(VIDEO, 100)], optional);
    expect(on.evaluation.current?.stepId).toBe(NEXT);
  });
});

describe("024 EARS-4 — what the new steps miss before a publish", () => {
  const issues = (s: LearningStepModel, media: boolean) =>
    publishRequirements(
      { id: LESSON, title: "Урок", steps: [s] },
      layers({ "test.exitRequired": false, "test.entryRequired": false }),
      { course: COURSE, lesson: LESSON },
      () => s.payload,
      () => media,
      () => false,
    ).map((i) => i.path);

  it("024 EARS-4: a podcast without audio, a step with no cards and a case with no stages are refused", () => {
    expect(issues(podcast(), false)).toEqual(["steps.0.media"]);
    expect(issues(podcast(), true)).toEqual([]);
    expect(issues(micro(), false)).toEqual([]);
    expect(issues(micro(0), false)).toEqual(["steps.0.payload.cards"]);
    expect(issues(clinicalCase(), false)).toEqual([]);
    expect(issues(step(CASE, "clinical-case", { stages: [] }), false)).toEqual(["steps.0.payload.stages"]);
  });

  it("024 EARS-2: only a podcast takes audio, up to 100 MB; a download stays at 25 MB", () => {
    expect(elementType("podcast")?.media).toEqual({
      contentTypes: ["audio/mpeg", "audio/mp4", "audio/x-m4a"],
      maxBytes: 100 * 1024 * 1024,
    });
    expect(elementType("download")?.media?.maxBytes).toBe(25 * 1024 * 1024);
    expect(elementType("microlearning")?.media).toBeNull();
  });
});
