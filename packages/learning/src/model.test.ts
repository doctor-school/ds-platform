import { describe, expect, it } from "vitest";
import {
  applyPresetValues,
  conditionType,
  elementType,
  evaluateCourse,
  LEARNING_ELEMENT_CATALOG,
  LEARNING_PLATFORM_SCOPE_ID,
  LEARNING_PLATFORM_SEED,
  LEARNING_PRESET_NAMES,
  LEARNING_PRESET_SEEDS,
  LearningLayers,
  type LearningCourseModel,
  type LearningFactModel,
  type LearningLayer,
  joinRulesSummary,
  publishRequirements,
  splitRulesSummary,
  validateRuleTree,
  validateSettingValues,
  validateStepPayload,
  EMPTY_RULE_SCOPE,
} from "./index.js";
import { LearningPlatformValuesSchema, type LearningSettingValues } from "@ds/schemas";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const SCHOOL = id(1);
const COURSE = id(2);
const M1 = id(10);
const M2 = id(11);
const L1 = id(20);
const L2 = id(21);
const L3 = id(22);
const S_VIDEO = id(30);
const S_DOWNLOAD = id(31);
const S_TEST = id(32);
const S2_VIDEO = id(33);
const S2_TEST = id(34);
const S3_VIDEO = id(35);
const S3_TEST = id(36);

const video = (sid: string) => ({
  id: sid,
  type: "video" as const,
  title: "Видео",
  durationMin: 10,
  payload: { durationSec: 600 },
});
const exitTest = (sid: string) => ({ id: sid, type: "test" as const, title: "Тест", durationMin: 5, payload: { kind: "exit" } });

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
            video(S_VIDEO),
            { id: S_DOWNLOAD, type: "download", title: "Материал", durationMin: 3, payload: { fileName: "f.pdf" } },
            exitTest(S_TEST),
          ],
        },
        { id: L2, title: "Урок 2", steps: [video(S2_VIDEO), exitTest(S2_TEST)] },
      ],
    },
    { id: M2, title: "Модуль 2", lessons: [{ id: L3, title: "Урок 3", steps: [video(S3_VIDEO), exitTest(S3_TEST)] }] },
  ],
};

function layers(...extra: LearningLayer[]): LearningLayers {
  return new LearningLayers([
    { scopeKind: "platform", scopeId: LEARNING_PLATFORM_SCOPE_ID, values: LEARNING_PLATFORM_SEED, preset: null },
    ...extra,
  ]);
}

const NOW = new Date("2026-11-13T10:00:00Z");

function lessonOneDone(): LearningFactModel[] {
  return [
    { kind: "position", stepId: S_VIDEO, positionSec: 600 },
    { kind: "opened", stepId: S_DOWNLOAD },
    { kind: "attempt-submitted", stepId: S_TEST, score: 90 },
  ];
}

function run(facts: LearningFactModel[], l = layers()) {
  return evaluateCourse({ course: COURSE_MODEL, layers: l, facts, now: NOW });
}

describe("024 learning model", () => {
  it("EARS-2: when a step names a type the element catalog does not declare, system shall refuse it with a field error", () => {
    expect(Object.keys(LEARNING_ELEMENT_CATALOG).sort()).toEqual(["clinical-case", "download", "interactive-series", "microlearning", "test", "video"]);
    expect(elementType("podcast-x")).toBeUndefined();
    const refused = validateStepPayload("hologram", {});
    expect(refused).toEqual({ ok: false, issues: [{ path: "type", message: expect.stringContaining("hologram") }] });
    expect(validateStepPayload("video", { durationSec: 60 }).ok).toBe(true);
    // A video plays from the 006 provider abstraction and a file rides the 012 media contract — never a payload URL.
    const urlPayload = validateStepPayload("video", { videoUrl: "https://cdn.example/v.mp4", durationSec: 60 });
    expect(urlPayload.ok).toBe(false);
    expect(LEARNING_ELEMENT_CATALOG.video.providerSource).toBe(true);
    expect(LEARNING_ELEMENT_CATALOG.video.media).toBeNull();
    expect(LEARNING_ELEMENT_CATALOG.download.media?.contentTypes).toContain("application/pdf");
    expect(LEARNING_ELEMENT_CATALOG.test.media).toBeNull();
    // «viewed» defaults: video to the setting's 100 %, download opened once, test at its threshold.
    expect(LEARNING_PLATFORM_SEED["viewed.video.percent"]).toBe(100);
    // 100 % within the VIDEO_END_WINDOW_SEC (2 s) clock granularity of the end.
    const watched = run([{ kind: "position", stepId: S_VIDEO, positionSec: 597 }]);
    expect(watched.evaluation.states.get(S_VIDEO)?.status).not.toBe("done");
    expect(run([{ kind: "position", stepId: S_VIDEO, positionSec: 598 }]).evaluation.states.get(S_VIDEO)?.status).toBe("done");
    expect(run([{ kind: "position", stepId: S_VIDEO, positionSec: 600 }]).evaluation.states.get(S_VIDEO)?.status).toBe("done");
  });

  it("EARS-3: when a rule names a condition the catalog does not declare, system shall refuse the rule", () => {
    for (const name of ["viewed", "watched-at-least", "opened", "listened-at-least", "test-passed", "club-attended", "manual-mark", "all-steps-done", "lessons-done"]) {
      expect(conditionType(name)?.type).toBe(name);
    }
    expect(conditionType("paid")).toBeUndefined();
    const issues = validateRuleTree({ all: [{ condition: "paid" }] }, "lesson", EMPTY_RULE_SCOPE);
    expect(issues).toEqual([{ path: "all.0.condition", message: expect.stringContaining("paid") }]);
  });

  it("024 EARS-3: club-attended compares the online share with the module's resolved setting, takes any offline attendance and stops counting once withdrawn", () => {
    const club = (over: Partial<Extract<LearningFactModel, { eventId: string }>>): LearningFactModel => ({
      kind: "club-attended",
      moduleId: M1,
      eventId: id(90),
      how: "offline",
      share: null,
      ...over,
    });
    const met = (facts: LearningFactModel[], share?: number) =>
      run(
        facts,
        share === undefined
          ? layers()
          : layers({ scopeKind: "module", scopeId: M1, values: { "club.onlinePresenceShare": share }, preset: null }),
      ).evaluation.clubs.get(M1)?.status === "done";
    const online = (share: number) => club({ how: "online", share });
    const withdrawn = club({ kind: "club-attended-withdrawn" });
    expect(met([])).toBe(false);
    expect(met([online(69)])).toBe(false);
    expect(met([online(70)])).toBe(true);
    expect(met([online(69)], 50)).toBe(true);
    expect(met([online(70)], 71)).toBe(false);
    expect(met([club({})])).toBe(true);
    expect(met([club({}), withdrawn])).toBe(false);
    // The order the facts are read in does not matter.
    expect(met([withdrawn, club({}), club({})])).toBe(true);
    // Withdrawing one club's mark leaves another club and the online way.
    expect(met([club({}), withdrawn, club({ eventId: id(91) })])).toBe(true);
    expect(met([club({}), withdrawn, online(90)])).toBe(true);
    expect(met([club({ moduleId: M2 })])).toBe(false);
  });

  it("EARS-5: system shall resolve each setting from the nearest layer holding it, skipping layers with no row, with its level and preset", () => {
    const l = layers(
      { scopeKind: "school", scopeId: SCHOOL, values: { "test.threshold": 70 }, preset: null },
      { scopeKind: "course", scopeId: COURSE, values: { order: "free" }, preset: LEARNING_PRESET_NAMES.open },
      { scopeKind: "lesson", scopeId: L1, values: { "test.threshold": 90 }, preset: null },
    );
    const path = { school: SCHOOL, course: COURSE, module: M1, lesson: L1, step: S_TEST };
    expect(l.resolve("test.threshold", path)).toEqual({ key: "test.threshold", value: 90, level: "lesson", preset: null });
    expect(l.resolve("test.threshold", { ...path, lesson: L2, step: S2_TEST })).toMatchObject({ value: 70, level: "school" });
    expect(l.resolve("order", path)).toEqual({ key: "order", value: "free", level: "course", preset: LEARNING_PRESET_NAMES.open });
    expect(l.resolve("repeat.allowed", path)).toMatchObject({ value: true, level: "platform", preset: null });
    // The platform seed holds every key, so resolution always ends in a value.
    expect(LearningPlatformValuesSchema.safeParse(LEARNING_PLATFORM_SEED).success).toBe(true);
  });

  it("EARS-6: when a completion rule fails validation, system shall refuse it with field errors; the defaults complete steps, lessons, modules and the course", () => {
    const scope = { stepIds: new Set([S_VIDEO]), moduleIds: new Set<string>(), testStepIds: new Set<string>() };
    expect(validateRuleTree({ nOf: { n: 3, of: [{ condition: "opened" }, { condition: "viewed" }] } }, "step", scope)).toEqual([
      { path: "nOf.n", message: "n is between 1 and 2" },
    ]);
    expect(validateRuleTree({ condition: "viewed", step: S_TEST }, "step", scope)[0]?.path).toBe("step");
    const deep = { all: [{ all: [{ all: [{ all: [{ condition: "viewed" }] }] }] }] };
    expect(validateRuleTree(deep, "step", scope)[0]?.message).toContain("at most 4");
    expect(validateRuleTree({ condition: "lessons-done" }, "step", scope)[0]?.path).toBe("condition");
    expect(validateSettingValues({ "completion.lesson": { any: [{ condition: "all-steps-done" }] } }, "course", scope)).toMatchObject({ ok: true });

    const { evaluation } = run(lessonOneDone());
    expect(evaluation.states.get(L1)?.status).toBe("done");
    expect(evaluation.states.get(M1)?.status).not.toBe("done");
    // Without the exit test passed (exitRequired on) the lesson is not done.
    const noTest = run(lessonOneDone().slice(0, 2)).evaluation;
    expect(noTest.states.get(L1)?.status).not.toBe("done");
    // Exit test switched off on the course and removed from the lesson → steps only.
    const off = layers({ scopeKind: "course", scopeId: COURSE, values: { "test.exitRequired": false }, preset: null });
    const all = [
      ...lessonOneDone(),
      { kind: "position", stepId: S2_VIDEO, positionSec: 600 },
      { kind: "attempt-submitted", stepId: S2_TEST, score: 100 },
      { kind: "position", stepId: S3_VIDEO, positionSec: 600 },
      { kind: "attempt-submitted", stepId: S3_TEST, score: 80 },
    ] satisfies LearningFactModel[];
    const done = run(all, off).evaluation;
    expect(done.states.get(M1)?.status).toBe("done");
    expect(done.states.get(COURSE)?.status).toBe("done");
    expect(done.document.status).toBe("done");
  });

  it("EARS-7: system shall apply unlock after-previous, from-date and expression, and free order inside a module", () => {
    const strict = run([]).evaluation;
    expect(strict.states.get(S_VIDEO)?.status).toBe("current");
    expect(strict.states.get(S_DOWNLOAD)).toEqual({ status: "locked", reason: { kind: "previous" } });
    expect(strict.states.get(L2)).toEqual({ status: "locked", reason: { kind: "previous" } });
    expect(strict.states.get(M2)).toEqual({ status: "locked", reason: { kind: "previous" } });

    const free = run([], layers({ scopeKind: "module", scopeId: M1, values: { order: "free" }, preset: null })).evaluation;
    expect(free.states.get(S_DOWNLOAD)?.status).toBe("open");
    expect(free.states.get(L2)?.status).toBe("open");
    expect(free.states.get(M2)?.status).toBe("locked");

    const dated = layers({ scopeKind: "lesson", scopeId: L1, values: { unlock: { kind: "from-date", instant: "2026-12-01T00:00:00Z" } }, preset: null });
    expect(run([], dated).evaluation.states.get(S_VIDEO)).toEqual({
      status: "locked",
      reason: { kind: "date", at: "2026-12-01T00:00:00.000Z" },
    });

    const expr = layers({
      scopeKind: "module",
      scopeId: M2,
      values: { unlock: { kind: "expression", rule: { condition: "opened", step: S_DOWNLOAD } } },
      preset: null,
    });
    expect(run([], expr).evaluation.states.get(M2)).toEqual({ status: "locked", reason: { kind: "expression" } });
    expect(run([{ kind: "opened", stepId: S_DOWNLOAD }], expr).evaluation.states.get(M2)?.status).toBe("open");
  });

  it("EARS-8: system shall offer the test, test-out, repeat and course settings with their platform seed", () => {
    expect(LEARNING_PLATFORM_SEED).toMatchObject({
      "test.threshold": 80,
      "test.attempts": "unlimited",
      "test.pauseMin": 0,
      "test.exitRequired": true,
      "test.entryRequired": false,
      "test.entryCounts": false,
      "testOut.allowed": false,
      "repeat.allowed": true,
      "course.deliveryMode": "online",
      "course.moduleSize": 6,
      "course.closingClub": true,
      "course.clubInCompletion": false,
      "club.onlinePresenceShare": 70,
    });
    expect(validateSettingValues({ "club.onlinePresenceShare": 50 }, "module", EMPTY_RULE_SCOPE)).toMatchObject({ ok: true });
    expect(validateSettingValues({ "club.onlinePresenceShare": 50 }, "school", EMPTY_RULE_SCOPE)).toMatchObject({ ok: false });
    expect(validateSettingValues({ "course.deliveryMode": "online" }, "module", EMPTY_RULE_SCOPE)).toMatchObject({ ok: false });
    expect(validateSettingValues({ "test.threshold": 101 }, "lesson", EMPTY_RULE_SCOPE)).toMatchObject({ ok: false });
    expect(validateSettingValues({ "test.attempts": 3, "test.pauseMin": 30 }, "lesson", EMPTY_RULE_SCOPE)).toMatchObject({ ok: true });
  });

  it("EARS-9: system shall seed three presets with the exit test required, and applying one shall merge only the keys it names", () => {
    expect(LEARNING_PRESET_SEEDS.map((p) => p.name)).toEqual(["Путь (Duolingo)", "Открытый курс", "ДПО / аккредитация"]);
    for (const p of LEARNING_PRESET_SEEDS) {
      expect(p.values["test.exitRequired"]).toBe(true);
      expect(validateSettingValues(p.values, "course", EMPTY_RULE_SCOPE).ok).toBe(true);
    }
    expect(LEARNING_PRESET_SEEDS[0]!.values).toMatchObject({ "testOut.allowed": true, order: "strict" });
    expect(LEARNING_PRESET_SEEDS[2]!.values).toMatchObject({ "testOut.allowed": false, "test.entryRequired": true, "test.threshold": 80 });
    const current: LearningSettingValues = { "course.deliveryMode": "offline", order: "free" };
    const applied = applyPresetValues(current, LEARNING_PRESET_SEEDS[0]!.values);
    expect(applied).toMatchObject({ "course.deliveryMode": "offline", order: "strict", "testOut.allowed": true });
  });

  it("EARS-11: system shall compute done, current, open and locked with one evaluator from facts and resolved rules", () => {
    const { evaluation } = run(lessonOneDone());
    expect(evaluation.states.get(S_VIDEO)?.status).toBe("done");
    expect(evaluation.states.get(L1)?.status).toBe("done");
    expect(evaluation.current).toEqual({ stepId: S2_VIDEO, lessonId: L2 });
    expect(evaluation.states.get(S2_VIDEO)?.status).toBe("current");
    expect(evaluation.states.get(L2)?.status).toBe("current");
    expect(evaluation.states.get(M1)?.status).toBe("current");
    expect(evaluation.states.get(COURSE)?.status).toBe("current");
    expect(evaluation.states.get(S2_TEST)).toEqual({ status: "locked", reason: { kind: "previous" } });
    expect(evaluation.clubs.get(M1)).toEqual({ status: "locked", reason: { kind: "previous" } });
    // A failed attempt does not complete the test step.
    const failed = run([...lessonOneDone().slice(0, 2), { kind: "attempt-submitted", stepId: S_TEST, score: 60 }]).evaluation;
    expect(failed.states.get(S_TEST)?.status).toBe("current");
    // A completion-kept fact satisfies its item directly.
    expect(run([{ kind: "completion-kept", itemId: L1 }]).evaluation.states.get(L1)?.status).toBe("done");
  });

  it("EARS-17: system shall build each step's and lesson's completion sentence from its resolved rule", () => {
    const { evaluator } = run([]);
    expect(evaluator.sentence({ kind: "step", id: S_VIDEO })).toBe("Шаг засчитывается, когда видео просмотрено на 100\u00a0%");
    expect(evaluator.sentence({ kind: "step", id: S_DOWNLOAD })).toBe("Шаг засчитывается, когда материал открыт");
    expect(evaluator.sentence({ kind: "lesson", id: L1 })).toBe(
      "Урок засчитывается, когда пройдены все шаги и тест сдан не ниже 80\u00a0%",
    );
    const changed = run([], layers({ scopeKind: "course", scopeId: COURSE, values: { "test.threshold": 70, "viewed.video.percent": 90 }, preset: null })).evaluator;
    expect(changed.sentence({ kind: "lesson", id: L1 })).toBe("Урок засчитывается, когда пройдены все шаги и тест сдан не ниже 70\u00a0%");
    expect(changed.sentence({ kind: "step", id: S_VIDEO })).toBe("Шаг засчитывается, когда видео просмотрено на 90\u00a0%");
    const off = run([], layers({ scopeKind: "course", scopeId: COURSE, values: { "test.exitRequired": false }, preset: null })).evaluator;
    expect(off.sentence({ kind: "lesson", id: L1 })).toBe("Урок засчитывается, когда пройдены все шаги");
    for (const preset of LEARNING_PRESET_SEEDS) {
      const s = run([], layers({ scopeKind: "course", scopeId: COURSE, values: preset.values, preset: preset.name })).evaluator;
      expect(s.sentence({ kind: "lesson", id: L1 })).toBe("Урок засчитывается, когда пройдены все шаги и тест сдан не ниже 80\u00a0%");
    }
  });

  it("EARS-4: when a lesson misses a step, a payload or a required test, system shall name each missing item", () => {
    const l = layers();
    const path = { school: SCHOOL, course: COURSE, module: M1, lesson: L1 };
    const withMedia = () => true;
    expect(publishRequirements({ id: L1, title: "", steps: [] }, l, path, () => ({}), withMedia, withMedia).map((i) => i.path)).toEqual(["steps", "exitTest"]);
    const lesson = COURSE_MODEL.modules[0]!.lessons[0]!;
    const stored = (sid: string) =>
      sid === S_TEST
        ? { kind: "exit", questions: [{ text: "?", options: [{ text: "a", correct: true }, { text: "b", correct: false }] }] }
        : lesson.steps.find((s) => s.id === sid)!.payload;
    expect(publishRequirements(lesson, l, path, stored, withMedia, withMedia)).toEqual([]);
    // A download step with no uploaded file, or a video step with no provider source, is not whole.
    expect(publishRequirements(lesson, l, path, stored, (sid) => sid !== S_DOWNLOAD, withMedia).map((i) => i.path)).toEqual(["steps.1.media"]);
    expect(publishRequirements(lesson, l, path, stored, withMedia, (sid) => sid !== S_VIDEO).map((i) => i.path)).toEqual(["steps.0.source"]);
    const entry = layers({ scopeKind: "course", scopeId: COURSE, values: { "test.entryRequired": true }, preset: null });
    expect(publishRequirements(lesson, entry, path, stored, withMedia, withMedia).map((i) => i.path)).toEqual(["entryTest"]);
  });

  it("EARS-4: a test mixing every question format publishes — no format is refused at publish", () => {
    const l = layers();
    const path = { school: SCHOOL, course: COURSE, module: M1, lesson: L1 };
    const withMedia = () => true;
    const lesson = COURSE_MODEL.modules[0]!.lessons[0]!;
    const choice = { text: "?", options: [{ text: "a", correct: true }, { text: "b", correct: false }] };
    const stored = (questions: unknown[]) => (sid: string) =>
      sid === S_TEST ? { kind: "exit", questions } : lesson.steps.find((s) => s.id === sid)!.payload;
    expect(
      publishRequirements(
        lesson, l, path,
        stored([
          choice,
          { format: "multi", text: "?", options: [{ text: "a", correct: true }, { text: "b", correct: true }, { text: "c", correct: false }] },
          { format: "statement", text: "Верно?", statementTrue: true },
          { format: "order", text: "?", items: ["a", "b", "c"] },
          { format: "match", text: "?", pairs: [{ left: "a", right: "1" }, { left: "b", right: "2" }, { left: "c", right: "3" }] },
        ]),
        withMedia, withMedia,
      ),
    ).toEqual([]);
  });

  it("EARS-10: a reported position is clamped to the media length and to what the server clock allows since the step's first accepted report", async () => {
    const { clampReportedPosition } = await import("./catalog/element-types.js");
    expect(LEARNING_PLATFORM_SEED["progress.maxPlaybackRate"]).toBeGreaterThan(1);
    expect(LEARNING_PLATFORM_SEED["progress.slackSec"]).toBeGreaterThanOrEqual(0);
    const rule = { maxPlaybackRate: 2, slackSec: 10 };
    // A forged jump to the end 30 s after the first report is clamped, not refused.
    expect(clampReportedPosition({ reportedSec: 600, durationSec: 600, previousMaxSec: 0, sinceFirstSec: 30, ...rule })).toBe(70);
    // Honest playback inside the allowance passes unchanged.
    expect(clampReportedPosition({ reportedSec: 50, durationSec: 600, previousMaxSec: 0, sinceFirstSec: 30, ...rule })).toBe(50);
    // Never past the real media length, never below zero.
    expect(clampReportedPosition({ reportedSec: 9999, durationSec: 600, previousMaxSec: 590, sinceFirstSec: 3600, ...rule })).toBe(600);
    expect(clampReportedPosition({ reportedSec: -5, durationSec: 600, previousMaxSec: 0, sinceFirstSec: 30, ...rule })).toBe(0);
    // A first report has no earlier fact: only the slack is allowed.
    expect(clampReportedPosition({ reportedSec: 600, durationSec: 600, previousMaxSec: 0, sinceFirstSec: null, ...rule })).toBe(10);
    // A rewind is accepted as reported (the maximum is kept by the facts).
    expect(clampReportedPosition({ reportedSec: 5, durationSec: 600, previousMaxSec: 70, sinceFirstSec: 30, ...rule })).toBe(5);
    // The allowance never takes back an already accepted maximum.
    expect(clampReportedPosition({ reportedSec: 600, durationSec: 600, previousMaxSec: 80, sinceFirstSec: 30, ...rule })).toBe(80);
  });

  it("EARS-10: back-to-back reports cannot add the slack each time — the whole gain stays within elapsed × rate + slack", async () => {
    const { clampReportedPosition } = await import("./catalog/element-types.js");
    const rule = { maxPlaybackRate: 2, slackSec: 30 };
    const durationSec = 456;
    // A seek to 440 s, then a report every half second for 15 s of server time.
    let max = 0;
    for (let i = 0; i <= 30; i++) {
      const sinceFirstSec = i === 0 ? null : i * 0.5;
      const accepted = clampReportedPosition({ reportedSec: 440, durationSec, previousMaxSec: max, sinceFirstSec, ...rule });
      max = Math.max(max, accepted);
    }
    expect(max).toBe(15 * 2 + 30);
  });

  it("EARS-10: the completion target is the provider-reported media length, shortened from the typed length no further than half of it (#4060)", async () => {
    const { videoTargetSec, VIDEO_PROVIDER_LENGTH_MIN_SHARE } = await import("./catalog/element-types.js");
    expect(VIDEO_PROVIDER_LENGTH_MIN_SHARE).toBe(0.5);
    // No provider report: the typed length.
    expect(videoTargetSec(300, null)).toBe(300);
    // A media shorter than typed: its real length.
    expect(videoTargetSec(300, 240)).toBe(240);
    expect(videoTargetSec(300, 212.9)).toBe(212);
    // Never longer than typed; never under half the typed length.
    expect(videoTargetSec(300, 900)).toBe(300);
    expect(videoTargetSec(300, 5)).toBe(150);
    expect(videoTargetSec(301, 5)).toBe(151);
    // A step with no typed length stays at 0 (not watchable to the end).
    expect(videoTargetSec(0, 240)).toBe(0);
  });

  it("EARS-10: a reported media length counts only when the reported position has reached it — a partial or streaming length does not (#4060)", async () => {
    const { mediaLengthAtEnd, VIDEO_END_WINDOW_SEC } = await import("./catalog/element-types.js");
    expect(mediaLengthAtEnd(0, 30)).toBeUndefined();
    expect(mediaLengthAtEnd(85, 90)).toBeUndefined();
    expect(mediaLengthAtEnd(90 - VIDEO_END_WINDOW_SEC, 90)).toBe(90);
    expect(mediaLengthAtEnd(90, 90)).toBe(90);
    expect(mediaLengthAtEnd(120, 90)).toBe(90);
    expect(mediaLengthAtEnd(90, undefined)).toBeUndefined();
  });

  it("EARS-26: the rule sentences and lock reasons carry no money or «бесплатно» wording", async () => {
    const { LEARNING_COPY_RU } = await import("./copy/learning-copy-ru.js");
    const text = JSON.stringify(LEARNING_COPY_RU, (_k, v) => (typeof v === "function" ? String(v) : v)).toLowerCase();
    for (const banned of ["бесплат", "оплат", "деньг", "рубл", "проект", "₽"]) expect(text).not.toContain(banned);
  });
});

describe("023 course rules summary", () => {
  const course = { kind: "course", id: COURSE } as const;
  const atCourse = (values: Partial<LearningSettingValues>, preset: string | null = null) =>
    run([], layers({ scopeKind: "course", scopeId: COURSE, values, preset })).evaluator;

  it("023 EARS-11, 024 EARS-7: the summary says all lessons open at once WHILE nothing holds them, whichever setting frees them — and never then speaks of an order", () => {
    const course = { kind: "course", id: COURSE } as const;
    const opens = (...own: LearningLayer[]) =>
      splitRulesSummary(run([], layers(...own)).evaluator.rulesSummary(course, "certificate")).opens;
    const at = (scopeKind: LearningLayer["scopeKind"], scopeId: string, values: LearningLayer["values"]): LearningLayer => ({
      scopeKind,
      scopeId,
      values,
      preset: null,
    });
    const ALL = "Все уроки открыты сразу.";
    const ORDER = "Следующий урок открывается, когда пройден предыдущий.";
    expect(opens()).toBe(ORDER);
    expect(opens(at("course", COURSE, { unlock: { kind: "immediate" } }))).toBe(ALL);
    // `after-previous` under a free order holds nothing (EARS-7).
    expect(opens(at("course", COURSE, { order: "free" }))).toBe(ALL);
    // Nothing on the course, every module free of its own.
    const free = COURSE_MODEL.modules.map((m) => at("module", m.id, { unlock: { kind: "immediate" }, order: "free" }));
    expect(opens(...free)).toBe(ALL);
    // One module, its own order free: the first item has no previous, so nothing is held.
    const single = { ...COURSE_MODEL, modules: [COURSE_MODEL.modules[0]!] };
    const singleRun = evaluateCourse({ course: single, layers: layers(at("module", M1, { order: "free" })), facts: [], now: new Date("2026-12-01T00:00:00Z") });
    expect(singleRun.evaluation.states.get(L2)?.status).toBe("open");
    expect(splitRulesSummary(singleRun.evaluator.rulesSummary(course, "certificate")).opens).toBe(ALL);
    // Only the first lesson, or the first module, is `after-previous`: it holds nothing either.
    const atOnce = at("course", COURSE, { unlock: { kind: "immediate" } });
    expect(opens(atOnce, at("lesson", L1, { unlock: { kind: "after-previous" } }))).toBe(ALL);
    // Every module and lesson is after the previous of its own.
    const ordered = [M1, M2].map((m) => at("module", m, { unlock: { kind: "after-previous" } }));
    expect(opens(atOnce, ...ordered)).toBe(ORDER);
  });

  it("023 EARS-11: the rule of one lesson is never told as the course's — a date, a condition or an order on a part of an open course leaves the opening unsaid", () => {
    const course = { kind: "course", id: COURSE } as const;
    const DATE = { kind: "from-date", instant: "2027-02-01T09:00:00Z" } as const;
    const layer = (scopeKind: LearningLayer["scopeKind"], scopeId: string, values: LearningLayer["values"]): LearningLayer => ({ scopeKind, scopeId, values, preset: null });
    const summary = (...own: LearningLayer[]) => run([], layers(...own)).evaluator.rulesSummary(course, "certificate");
    for (const free of [{ unlock: { kind: "immediate" } }, { order: "free" }] as LearningLayer["values"][])
      for (const unlock of [DATE, { kind: "expression", rule: { condition: "manual-mark" } }] as const) {
        const said = summary(layer("course", COURSE, free), layer("lesson", L2, { unlock }));
        expect(said).toMatch(/^Курс засчитывается, когда /);
        expect(splitRulesSummary(said).opens).toBe("");
      }
    expect(summary(layer("course", COURSE, { unlock: { kind: "immediate" } }), layer("lesson", L2, { unlock: { kind: "after-previous" } }))).toMatch(/^Курс /);
    // The course's order still stands beside one dated lesson; a date of the course is the course's.
    expect(summary(layer("lesson", L2, { unlock: DATE }))).toMatch(/^Следующий урок открывается/);
    expect(summary(layer("course", COURSE, { unlock: DATE }))).toMatch(/^Уроки открываются с 1 февраля 2027\./);
  });

  it("023 EARS-11: the summary reads back into what opens when and what the course and its document need", () => {
    const parts = { opens: "Уроки открываются с 1 декабря 2026", testOut: "Урок можно засчитать досрочно, сдав его тест", completion: "Курс засчитывается, когда пройдены все уроки", certificate: "Сертификат выдаётся за весь курс" };
    const needs = "Курс засчитывается, когда пройдены все уроки. Сертификат выдаётся за весь курс.";
    expect(splitRulesSummary(joinRulesSummary(parts))).toEqual({ opens: "Уроки открываются с 1 декабря 2026.", needs });
    expect(splitRulesSummary(joinRulesSummary({ ...parts, testOut: null, certificate: null }))).toEqual({
      opens: "Уроки открываются с 1 декабря 2026.",
      needs: "Курс засчитывается, когда пройдены все уроки.",
    });
    expect(splitRulesSummary(joinRulesSummary({ ...parts, opens: null }))).toEqual({ opens: "", needs });
  });

  it("024 EARS-5: the order is a setting of a course and a module, never of a lesson or a step (024-design §3)", () => {
    for (const level of ["platform", "school", "course", "module"] as const)
      expect(validateSettingValues({ order: "free" }, level, EMPTY_RULE_SCOPE), level).toMatchObject({ ok: true });
    for (const level of ["lesson", "step"] as const)
      expect(validateSettingValues({ order: "free" }, level, EMPTY_RULE_SCOPE), level).toMatchObject({
        ok: false,
        issues: [{ path: "values.order" }],
      });
  });

  it("023 EARS-11: the course rules summary says what opens when — one sentence per unlock rule — and what counts as done", () => {
    expect(run([]).evaluator.rulesSummary(course, "certificate")).toBe(
      "Следующий урок открывается, когда пройден предыдущий. Курс засчитывается, когда пройдены все модули. Сертификат выдаётся за весь курс.",
    );
    expect(atCourse({ unlock: { kind: "immediate" } }).rulesSummary(course, "certificate")).toMatch(/^Все уроки открыты сразу\. Курс засчитывается/);
    expect(atCourse({ unlock: { kind: "from-date", instant: "2026-12-01T09:00:00Z" } }).rulesSummary(course, "certificate")).toMatch(
      /^Уроки открываются с 1 декабря 2026\. Курс засчитывается/,
    );
    // The unlock clause speaks at the lesson scope — the item it opens — never «все модули».
    const byExpression = atCourse({ unlock: { kind: "expression", rule: { condition: "lessons-done" } } }).rulesSummary(
      course,
      "certificate",
    );
    expect(byExpression).toMatch(/^Уроки открываются, когда пройдены все уроки\. /);
    expect(byExpression).not.toContain("Уроки открываются, когда пройдены все модули");
    expect(
      atCourse({ unlock: { kind: "expression", rule: { condition: "manual-mark" } } }).rulesSummary(course, "certificate"),
    ).toMatch(/^Уроки открываются, когда куратор отметил прохождение\. /);
  });

  it("023 EARS-11: the summary never names a rules preset", () => {
    for (const preset of LEARNING_PRESET_SEEDS) {
      const summary = atCourse(preset.values, preset.name).rulesSummary(course, "certificate");
      for (const name of Object.values(LEARNING_PRESET_NAMES)) expect(summary).not.toContain(name);
    }
  });

  it("023 EARS-12: a one-module course's sentences speak of its lessons, never of «все модули»", () => {
    const single = { ...COURSE_MODEL, modules: [COURSE_MODEL.modules[0]!] };
    const { evaluator } = evaluateCourse({ course: single, layers: layers(), facts: [], now: NOW });
    const summary = evaluator.rulesSummary(course, "certificate");
    expect(summary).toContain("Курс засчитывается, когда пройдены все уроки.");
    expect(summary).not.toMatch(/модул/);
  });

  it("023 EARS-13: the certificate sentence is built from the course's resolved completion rule", () => {
    const marked = atCourse({ "completion.course": { condition: "manual-mark" } });
    // The completion clause is said once — in the done sentence — never repeated in the certificate one.
    expect(marked.rulesSummary(course, "certificate")).toMatch(
      /Курс засчитывается, когда куратор отметил прохождение\. Сертификат выдаётся за весь курс\.$/,
    );
    expect(marked.rulesSummary(course, "certificate").match(/куратор отметил прохождение/g)).toHaveLength(1);
  });

  it("023 EARS-13: a course without a document keeps its rules sentences and says nothing of a certificate", () => {
    expect(run([]).evaluator.rulesSummary(course, "none")).toBe(
      "Следующий урок открывается, когда пройден предыдущий. Курс засчитывается, когда пройдены все модули.",
    );
    expect(run([]).evaluator.rulesSummary(course, "certificate-nmo")).toBe(
      run([]).evaluator.rulesSummary(course, "certificate"),
    );
  });

  it("023 EARS-13: WHILE the rules open every lesson immediately, a doctor opens any lesson directly and the earlier lessons stay not done", () => {
    const open = LEARNING_PRESET_SEEDS.find((p) => p.name === LEARNING_PRESET_NAMES.open)!;
    const l = layers({ scopeKind: "course", scopeId: COURSE, values: open.values, preset: open.name });
    // No fact at all: the last lesson is reachable straight away.
    const fresh = run([], l).evaluation;
    for (const lesson of [L1, L2, L3]) expect(fresh.states.get(lesson)?.status).not.toBe("locked");
    for (const s of [S_VIDEO, S2_VIDEO, S3_VIDEO]) expect(fresh.states.get(s)?.status).not.toBe("locked");
    // The doctor works in lesson 3 only: lessons 1 and 2 stay not done on the path.
    const jumped = run([{ kind: "position", stepId: S3_VIDEO, positionSec: 600 }], l).evaluation;
    expect(jumped.states.get(S3_VIDEO)?.status).toBe("done");
    for (const earlier of [L1, L2, S_VIDEO, S2_VIDEO]) expect(jumped.states.get(earlier)?.status).not.toBe("done");
  });
});
