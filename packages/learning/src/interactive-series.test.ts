import { describe, expect, it } from "vitest";
import {
  elementType,
  evaluateCourse,
  LEARNING_ELEMENT_CATALOG,
  LEARNING_PLATFORM_SCOPE_ID,
  LEARNING_PLATFORM_SEED,
  LearningLayers,
  publishRequirements,
  seriesPublishIssues,
  validateStepPayload,
  type LearningCourseModel,
  type LearningFactModel,
  type LearningLayer,
} from "./index.js";

// 024 EARS-35, EARS-36, EARS-38 (V-17) — the `interactive-series` element
// type: its write payload, its «viewed» definition over the per-part facts and
// its completion sentence; the publish items it adds to EARS-4.

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const SCHOOL = id(1);
const COURSE = id(2);
const M1 = id(10);
const L1 = id(20);
const S_SERIES = id(30);
const INTRO = id(40);
const B1 = id(41);
const B2 = id(42);
const EXPERT_1 = id(50);
const EXPERT_2 = id(51);

const part = (partId: string, durationSec = 300) => ({
  partId,
  provider: "youtube",
  embedRef: "dQw4w9WgXcQ",
  durationSec,
});
const seriesPayload = () => ({
  intro: part(INTRO, 60),
  choice: { heading: "Кто прав?", prompt: "Выберите мнение" },
  options: [
    { ...part(B1), expertId: EXPERT_1, approach: "Стандартный подход" },
    { ...part(B2), expertId: EXPERT_2, approach: "Регенеративный подход" },
  ],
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
          steps: [
            {
              id: S_SERIES,
              type: "interactive-series",
              title: "Частичный разрыв ПКС: две тактики",
              durationMin: 10,
              payload: seriesPayload(),
            },
          ],
        },
      ],
    },
  ],
};

function layers(...extra: LearningLayer[]): LearningLayers {
  return new LearningLayers([
    { scopeKind: "platform", scopeId: LEARNING_PLATFORM_SCOPE_ID, values: LEARNING_PLATFORM_SEED, preset: null },
    ...extra,
  ]);
}

const NOW = new Date("2026-12-03T10:00:00Z");
const run = (facts: LearningFactModel[], l = layers()) =>
  evaluateCourse({ course: COURSE_MODEL, layers: l, facts, now: NOW });
const status = (facts: LearningFactModel[], l = layers()) =>
  run(facts, l).evaluation.states.get(S_SERIES)?.status;
const chosen = (partId: string): LearningFactModel => ({ kind: "branch-chosen", stepId: S_SERIES, partId });
const at = (partId: string, positionSec: number): LearningFactModel => ({
  kind: "position",
  stepId: S_SERIES,
  partId,
  positionSec,
});

describe("024 learning — the interactive series", () => {
  it("024 EARS-35: system shall hold `interactive-series` in the catalog with its own facts and no step-level source", () => {
    const def = elementType("interactive-series");
    expect(def?.type).toBe("interactive-series");
    expect(def?.clientFacts).toEqual(["branch-chosen", "position"]);
    expect(def?.providerSource).toBe(false);
    expect(def?.media).toBeNull();
    expect(LEARNING_ELEMENT_CATALOG["interactive-series"]).toBe(def);
  });

  it("024 EARS-35: when a series step is written with fewer than two or more than four options or a text out of bounds, system shall refuse it with field errors", () => {
    const option = (n: number) => ({ expertId: id(60 + n), approach: `Подход ${n}` });
    const write = (options: unknown[], choice = { heading: "Кто прав?", prompt: "Выберите мнение" }) =>
      validateStepPayload("interactive-series", { intro: {}, choice, options });
    expect(write([option(1), option(2)]).ok).toBe(true);
    expect(write([option(1), option(2), option(3), option(4)]).ok).toBe(true);
    for (const options of [[option(1)], [1, 2, 3, 4, 5].map(option)]) {
      const refused = write(options);
      expect(refused.ok).toBe(false);
      if (!refused.ok) expect(refused.issues.map((i) => i.path)).toContain("payload.options");
    }
    const longHeading = write([option(1), option(2)], { heading: "К".repeat(81), prompt: "Выберите" });
    expect(longHeading.ok).toBe(false);
    if (!longHeading.ok) expect(longHeading.issues[0]?.path).toBe("payload.choice.heading");
    const emptyPrompt = write([option(1), option(2)], { heading: "Кто прав?", prompt: " " });
    expect(emptyPrompt.ok).toBe(false);
    const longApproach = write([option(1), { expertId: id(62), approach: "П".repeat(121) }]);
    expect(longApproach.ok).toBe(false);
    if (!longApproach.ok) expect(longApproach.issues[0]?.path).toBe("payload.options.1.approach");
    // The write carries no source, no length and no expert name or photo.
    const withSource = write([{ ...option(1), provider: "youtube", embedRef: "x" }, option(2)]);
    expect(withSource.ok).toBe(false);
    const withName = write([{ ...option(1), expertName: "Иванов Иван" }, option(2)]);
    expect(withName.ok).toBe(false);
  });

  it("024 EARS-35: when a series write repeats a part id, system shall refuse it with a field error", () => {
    const refused = validateStepPayload("interactive-series", {
      intro: { partId: B1 },
      choice: { heading: "Кто прав?", prompt: "Выберите мнение" },
      options: [
        { partId: B1, expertId: EXPERT_1, approach: "А" },
        { expertId: EXPERT_2, approach: "Б" },
      ],
    });
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.issues[0]?.path).toBe("payload.options");
  });

  it("024 EARS-38: system shall count a series viewed only once a chosen branch is watched to `viewed.video.percent`", () => {
    expect(LEARNING_PLATFORM_SEED["viewed.video.percent"]).toBe(100);
    // The intro alone does not count.
    expect(status([at(INTRO, 60)])).not.toBe("done");
    // A branch watched to its end but never chosen does not count.
    expect(status([at(B1, 300)])).not.toBe("done");
    // A chosen branch short of the percent does not count, nor does every branch short of it.
    expect(status([chosen(B1), at(B1, 200)])).not.toBe("done");
    expect(status([chosen(B1), chosen(B2), at(B1, 200), at(B2, 250)])).not.toBe("done");
    // A chosen branch watched to the end counts (within the end window).
    expect(status([chosen(B1), at(B1, 298)])).toBe("done");
    expect(status([chosen(B2), at(B2, 300)])).toBe("done");
    // A viewed step stays viewed whatever the doctor watches after it.
    expect(status([chosen(B1), at(B1, 300), chosen(B2), at(B2, 10), at(INTRO, 5)])).toBe("done");
    // Positions are per part: the intro's position never credits a branch.
    expect(status([chosen(B1), at(INTRO, 300)])).not.toBe("done");
  });

  it("024 EARS-38: system shall count a chosen branch at the resolved percent and keep a provider-reported length per part", () => {
    const at80 = layers({ scopeKind: "course", scopeId: COURSE, values: { "viewed.video.percent": 80 }, preset: null });
    expect(status([chosen(B1), at(B1, 239)], at80)).not.toBe("done");
    expect(status([chosen(B1), at(B1, 240)], at80)).toBe("done");
    // The provider's reported length lowers only that part's target.
    const shorter: LearningFactModel = { kind: "position", stepId: S_SERIES, partId: B1, positionSec: 200, mediaDurationSec: 200 };
    expect(status([chosen(B1), shorter])).toBe("done");
    const onOther: LearningFactModel = { kind: "position", stepId: S_SERIES, partId: B2, positionSec: 200, mediaDurationSec: 200 };
    expect(status([chosen(B1), onOther, at(B1, 200)])).not.toBe("done");
  });

  it("024 EARS-38: system shall build the series completion sentence from the percent", () => {
    const { evaluator } = run([]);
    expect(evaluator.sentence({ kind: "step", id: S_SERIES })).toBe(
      "Шаг засчитывается, когда одно из мнений досмотрено до конца",
    );
    const at80 = layers({ scopeKind: "course", scopeId: COURSE, values: { "viewed.video.percent": 80 }, preset: null });
    expect(run([], at80).evaluator.sentence({ kind: "step", id: S_SERIES })).toBe(
      "Шаг засчитывается, когда одно из мнений просмотрено на 80 %",
    );
  });

  it("024 EARS-38: system shall read the first chosen branch as the earliest `branch-chosen` fact", () => {
    const { evaluator } = run([chosen(B2), chosen(B1), chosen(B2)]);
    expect(evaluator.facts.firstChosen(S_SERIES)).toBe(B2);
    expect(evaluator.facts.chosen(S_SERIES, B1)).toBe(true);
    expect(evaluator.facts.chosen(S_SERIES, INTRO)).toBe(false);
    expect(run([]).evaluator.facts.firstChosen(S_SERIES)).toBeNull();
  });

  it("024 EARS-36: when a series lesson is published, system shall name each missing series item", () => {
    const stored = {
      intro: { partId: INTRO, provider: null, embedRef: null, durationSec: null },
      choice: { heading: "Кто прав?", prompt: "Выберите мнение" },
      options: [
        { ...part(B1), expertId: EXPERT_1, approach: "Стандартный подход" },
        { partId: B2, provider: null, embedRef: null, durationSec: null, expertId: EXPERT_2, approach: "Регенеративный подход" },
      ],
    };
    const experts = new Map([
      [EXPERT_1, { publishable: true, hasPhoto: true }],
      [EXPERT_2, { publishable: true, hasPhoto: false }],
    ]);
    expect(seriesPublishIssues(stored, (e) => experts.get(e)).map((i) => i.path).sort()).toEqual([
      "payload.intro.source",
      "payload.options.1.expertId",
      "payload.options.1.source",
    ]);
    expect(seriesPublishIssues(seriesPayload(), () => ({ publishable: true, hasPhoto: true }))).toEqual([]);
    // An expert no longer published (or retired) is a missing item.
    expect(
      seriesPublishIssues(seriesPayload(), (e) => (e === EXPERT_2 ? { publishable: false, hasPhoto: true } : { publishable: true, hasPhoto: true })).map((i) => i.path),
    ).toEqual(["payload.options.1.expertId"]);
    // One option only is a missing item too.
    const one = { ...seriesPayload(), options: [seriesPayload().options[0]!] };
    expect(seriesPublishIssues(one, () => ({ publishable: true, hasPhoto: true })).map((i) => i.path)).toEqual(["payload.options"]);
    // publishRequirements carries the series items under the step's path.
    const issues = publishRequirements(
      { id: L1, title: "Урок 1", steps: [{ ...COURSE_MODEL.modules[0]!.lessons[0]!.steps[0]!, payload: stored }] },
      layers({ scopeKind: "course", scopeId: COURSE, values: { "test.exitRequired": false }, preset: null }),
      { school: SCHOOL, course: COURSE, module: M1, lesson: L1 },
      () => stored,
      () => false,
      () => false,
      (e) => experts.get(e),
    );
    expect(issues.map((i) => i.path).sort()).toEqual([
      "steps.0.payload.intro.source",
      "steps.0.payload.options.1.expertId",
      "steps.0.payload.options.1.source",
    ]);
  });
});
