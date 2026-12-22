import type { LearningSettingValues } from "@ds/schemas";
import { describe, expect, it } from "vitest";
import {
  EMPTY_RULE_SCOPE,
  evaluateCourse,
  LEARNING_PLATFORM_SCOPE_ID,
  LEARNING_PLATFORM_SEED,
  LearningLayers,
  type LearningCourseModel,
  type LearningFactModel,
  validateRuleTree,
} from "./index.js";

// 024 V-34 (#4880) — a required event counts toward the course and nothing else.

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [SCHOOL, COURSE, MODULE, LESSON_1, LESSON_2, STEP_1, STEP_2] = [
  1, 2, 10, 20, 21, 30, 31,
].map(id) as [string, string, string, string, string, string, string];
const [ROW, ROW_2, ROW_SUBSTITUTE] = [50, 51, 52].map(id) as [
  string,
  string,
  string,
];
const [EVENT, REPLACEMENT, REPLACED_AGAIN, SUBSTITUTE, OTHER] = [
  60, 61, 62, 63, 64,
].map(id) as [string, string, string, string, string];

type Required = NonNullable<LearningCourseModel["requiredEvents"]>;
const required = (onlineShare = 70): Required => [
  {
    id: ROW,
    metBy: [EVENT, REPLACEMENT, REPLACED_AGAIN, SUBSTITUTE],
    markedOn: [ROW, ROW_SUBSTITUTE],
    onlineShare,
  },
];
const lesson = (lessonId: string, stepId: string) => ({
  id: lessonId,
  title: "Урок",
  steps: [
    {
      id: stepId,
      type: "video" as const,
      title: "Видео",
      durationMin: 10,
      payload: { durationSec: 600 },
    },
  ],
});
const course = (events?: Required): LearningCourseModel => ({
  id: COURSE,
  schoolId: SCHOOL,
  modules: [
    {
      id: MODULE,
      title: "Модуль",
      lessons: [lesson(LESSON_1, STEP_1), lesson(LESSON_2, STEP_2)],
    },
  ],
  ...(events ? { requiredEvents: events } : {}),
});
const layers = (values: LearningSettingValues = {}) =>
  new LearningLayers([
    {
      scopeKind: "platform",
      scopeId: LEARNING_PLATFORM_SCOPE_ID,
      values: { ...LEARNING_PLATFORM_SEED, "test.exitRequired": false },
      preset: null,
    },
    { scopeKind: "course", scopeId: COURSE, values, preset: null },
  ]);
const watched = (stepId: string): LearningFactModel => ({
  kind: "position",
  stepId,
  positionSec: 600,
});
const ALL_DONE = [watched(STEP_1), watched(STEP_2)];
const offline = (
  eventId: string,
  kind: "event-attended" | "event-attended-withdrawn" = "event-attended",
): LearningFactModel => ({ kind, eventId, how: "offline", share: null });
const online = (eventId: string, share: number): LearningFactModel => ({
  kind: "event-attended",
  eventId,
  how: "online",
  share,
});
const run = (
  facts: LearningFactModel[],
  events: Required | undefined = required(),
  values?: LearningSettingValues,
) =>
  evaluateCourse({
    course: course(events),
    layers: layers(values),
    facts,
    now: new Date("2026-12-21T10:00:00Z"),
  });
const courseStatus = (...args: Parameters<typeof run>) =>
  run(...args).evaluation.states.get(COURSE)!.status;

describe("024 required events of a course", () => {
  it("024 EARS-62: holds only the course and its document — every step, lesson and module stays as without it", () => {
    for (const facts of [[], [watched(STEP_1)], ALL_DONE]) {
      const plain = run(facts, []).evaluation;
      const held = run(facts).evaluation;
      const parts = (e: typeof plain) =>
        [...e.states].filter(([itemId]) => itemId !== COURSE);
      expect(parts(held)).toEqual(parts(plain));
      expect(held.current).toEqual(plain.current);
    }
    const { evaluation, evaluator } = run(ALL_DONE);
    expect(evaluation.states.get(COURSE)).toEqual({ status: "open" });
    expect(evaluation.current).toBeNull();
    expect(evaluation.document.status).toBe("locked");
    expect(evaluator.requiredEventsLeft()).toBe(1);
    expect(courseStatus(ALL_DONE, [])).toBe("done");
    // Nothing is said about it before the last lesson, nor once it is met.
    expect(run([watched(STEP_1)]).evaluator.requiredEventsLeft()).toBe(0);
    expect(run([...ALL_DONE, offline(EVENT)]).evaluator.requiredEventsLeft()).toBe(0);
  });

  it("024 EARS-62: holds the course under an overridden course rule and with a test-out", () => {
    const values: LearningSettingValues = {
      "completion.course": {
        any: [{ condition: "all-steps-done" }, { condition: "manual-mark" }],
      },
    };
    expect(courseStatus(ALL_DONE, [], values)).toBe("done");
    expect(courseStatus(ALL_DONE, required(), values)).toBe("open");
    expect(courseStatus([...ALL_DONE, offline(EVENT)], required(), values)).toBe("done");
    const testedOut = [LESSON_1, LESSON_2, MODULE, COURSE].map(
      (itemId): LearningFactModel => ({ kind: "test-out-passed", itemId }),
    );
    expect(courseStatus(testedOut, [])).toBe("done");
    expect(run(testedOut).evaluation.states.get(MODULE)!.status).toBe("done");
    expect(courseStatus(testedOut)).not.toBe("done");
  });

  it("024 EARS-63: is met by a standing offline fact and by an online one at or above the share, compared at evaluation", () => {
    expect(courseStatus([...ALL_DONE, offline(EVENT)])).toBe("done");
    expect(
      courseStatus([...ALL_DONE, offline(EVENT), offline(EVENT, "event-attended-withdrawn")]),
    ).toBe("open");
    expect(
      courseStatus([
        ...ALL_DONE,
        offline(EVENT, "event-attended-withdrawn"),
        offline(EVENT),
        offline(EVENT),
      ]),
    ).toBe("done");
    expect(courseStatus([...ALL_DONE, online(EVENT, 70)])).toBe("done");
    expect(courseStatus([...ALL_DONE, online(EVENT, 69)])).toBe("open");
    // The share alone changes: no new fact.
    expect(courseStatus([...ALL_DONE, online(EVENT, 69)], required(60))).toBe("done");
  });

  it("024 EARS-63: is met through any event that meets it or a mark by hand, never by another event or another row's mark", () => {
    for (const eventId of [EVENT, REPLACEMENT, REPLACED_AGAIN, SUBSTITUTE])
      expect(courseStatus([...ALL_DONE, offline(eventId)])).toBe("done");
    expect(courseStatus([...ALL_DONE, offline(OTHER)])).toBe("open");
    for (const itemId of [ROW, ROW_SUBSTITUTE])
      expect(courseStatus([...ALL_DONE, { kind: "manual-mark", itemId }])).toBe("done");
    expect(courseStatus([...ALL_DONE, { kind: "manual-mark", itemId: ROW_2 }])).toBe("open");
  });

  it("024 EARS-62: every required event of the course is needed, and the count names those left", () => {
    const two: Required = [
      ...required(),
      { id: ROW_2, metBy: [OTHER], markedOn: [ROW_2], onlineShare: 70 },
    ];
    expect(run(ALL_DONE, two).evaluator.requiredEventsLeft()).toBe(2);
    const one = run([...ALL_DONE, offline(OTHER)], two);
    expect(one.evaluation.states.get(COURSE)!.status).toBe("open");
    expect(one.evaluator.requiredEventsLeft()).toBe(1);
    expect(courseStatus([...ALL_DONE, offline(OTHER), offline(EVENT)], two)).toBe("done");
  });

  it("024 EARS-62: counts WHILE its lesson is unpublished and so not in the tree; a course left without lessons waits for none", () => {
    const edited = course(required());
    const [open] = edited.modules;
    const status = (modules: LearningCourseModel["modules"], facts: LearningFactModel[]) =>
      evaluateCourse({
        course: { ...edited, modules },
        layers: layers(),
        facts,
        now: new Date("2026-12-21T10:00:00Z"),
      });
    const without = [{ ...open!, lessons: open!.lessons.slice(1) }];
    const held = status(without, [watched(STEP_2)]);
    expect(held.evaluation.states.get(COURSE)!.status).toBe("open");
    expect(held.evaluator.requiredEventsLeft()).toBe(1);
    expect(
      status(without, [watched(STEP_2), offline(EVENT)]).evaluation.states.get(COURSE)!.status,
    ).toBe("done");
    expect(status([], ALL_DONE).evaluator.requiredEventsLeft()).toBe(0);
  });

  it("024 EARS-31: a kept credit of the course stands without the event", () => {
    expect(courseStatus([...ALL_DONE, { kind: "completion-kept", itemId: COURSE }])).toBe("done");
  });

  it("024 EARS-17: the course sentences name the participation only WHILE a required event stands", () => {
    const sentence = (events: Required) =>
      run([], events).evaluator.sentence({ kind: "course", id: COURSE });
    expect(sentence([])).toBe("Курс засчитывается, когда пройдены все уроки");
    expect(sentence(required())).toBe(
      "Курс засчитывается, когда пройдены все уроки и вы участвовали в обязательном событии",
    );
    const summary = (events: Required) =>
      run([], events).evaluator.rulesSummary({ kind: "course", id: COURSE }, "certificate");
    expect(summary(required())).toContain("обязательном событии");
    expect(summary([])).not.toContain("обязательн");
    expect(
      run([]).evaluator.sentence({ kind: "lesson", id: LESSON_1 }),
    ).toBe(run([], []).evaluator.sentence({ kind: "lesson", id: LESSON_1 }));
  });

  it("024 EARS-6: a rule that names the condition is refused, at any depth", () => {
    const node = { condition: "required-events-attended" };
    expect(validateRuleTree(node, "course", EMPTY_RULE_SCOPE)).toEqual([
      { path: "condition", message: expect.stringContaining("never by a rule") },
    ]);
    expect(
      validateRuleTree({ any: [{ condition: "lessons-done" }, node] }, "course", EMPTY_RULE_SCOPE),
    ).toHaveLength(1);
  });
});
