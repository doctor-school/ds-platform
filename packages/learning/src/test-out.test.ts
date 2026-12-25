import { describe, expect, it } from "vitest";
import {
  evaluateCourse,
  LEARNING_PLATFORM_SCOPE_ID,
  LEARNING_PLATFORM_SEED,
  LearningLayers,
  type LearningCourseModel,
  type LearningFactModel,
  type LearningLayer,
  type LearningLessonModel,
  type LearningSettingValues,
  type LearningStepModel,
} from "./index.js";

// 024 EARS-20 (#4014) — the test-out: which lessons a doctor may pass by their
// test-out test, and what a pass credits.

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const SCHOOL = id(1);
const COURSE = id(2);
const M1 = id(10);
const M2 = id(11);
/** Lessons 1 and 2 in module 1, lessons 3 and 4 in module 2; each a video and a test. */
const lessonId = (n: number) => id(20 + n);
const videoId = (n: number) => id(100 + n);
const testId = (n: number) => id(200 + n);
const EVENT = id(300);

const step = (
  sid: string,
  type: "video" | "test",
  kind: "entry" | "exit" = "exit",
): LearningStepModel => ({
  id: sid,
  type,
  title: type,
  durationMin: 5,
  payload: type === "video" ? { durationSec: 60 } : { kind },
});

const lesson = (n: number, testOut = true): LearningLessonModel => ({
  id: lessonId(n),
  title: `Урок ${n}`,
  steps: [step(videoId(n), "video"), step(testId(n), "test")],
  ...(testOut ? { testOut: { testId: lessonId(n), questionCount: 3 } } : {}),
});

const course = (
  lessons: LearningLessonModel[] = [1, 2, 3, 4].map((n) => lesson(n)),
): LearningCourseModel => ({
  id: COURSE,
  schoolId: SCHOOL,
  modules: [
    { id: M1, title: "Модуль 1", lessons: lessons.slice(0, 2) },
    { id: M2, title: "Модуль 2", lessons: lessons.slice(2) },
  ],
});

const at = (
  scopeKind: LearningLayer["scopeKind"],
  scopeId: string,
  values: Partial<LearningSettingValues>,
): LearningLayer => ({ scopeKind, scopeId, values, preset: null });

const ALLOWED = at("course", COURSE, { "testOut.allowed": true });
const NOW = new Date("2026-12-25T10:00:00Z");

function run(
  opts: {
    model?: LearningCourseModel;
    facts?: LearningFactModel[];
    layers?: LearningLayer[];
    guest?: boolean;
  } = {},
) {
  return evaluateCourse({
    course: opts.model ?? course(),
    layers: new LearningLayers([
      at("platform", LEARNING_PLATFORM_SCOPE_ID, LEARNING_PLATFORM_SEED),
      ...(opts.layers ?? [ALLOWED]),
    ]),
    facts: opts.facts ?? [],
    now: NOW,
    guest: opts.guest ?? false,
  });
}

const lessonDone = (n: number): LearningFactModel[] => [
  { kind: "position", stepId: videoId(n), positionSec: 60 },
  { kind: "attempt-submitted", stepId: testId(n), score: 100 },
];

/** The ordinals of the lessons the doctor may test out of. */
const reachable = (r: ReturnType<typeof run>): number[] =>
  [1, 2, 3, 4].filter(
    (n) =>
      r.evaluation.states.get(lessonId(n))?.status === "test-out-reachable",
  );

const passOf = (n: number, credited: string[]): LearningFactModel => ({
  kind: "test-out-passed",
  itemId: lessonId(n),
  credited,
  score: 100,
  threshold: 70,
});

describe("024 EARS-20 — which lessons are test-out-reachable", () => {
  it("EARS-20: every lesson that only the order holds is reachable, across modules; its steps stay locked", () => {
    const r = run();
    expect(reachable(r)).toEqual([2, 3, 4]);
    expect(r.evaluation.states.get(lessonId(1))).toEqual({ status: "current" });
    expect(r.evaluation.states.get(videoId(3))).toEqual({
      status: "locked",
      reason: { kind: "previous" },
    });
    expect(r.evaluation.states.get(M2)?.status).toBe("locked");
  });

  it("EARS-20: a done lesson and one that is open are not reachable", () => {
    expect(reachable(run({ facts: lessonDone(1) }))).toEqual([3, 4]);
  });

  it("EARS-20: a lesson without a test-out test, or with the setting off, stays locked", () => {
    const some = course([lesson(1), lesson(2, false), lesson(3), lesson(4)]);
    const r = run({ model: some });
    expect(reachable(r)).toEqual([3, 4]);
    expect(r.evaluation.states.get(lessonId(2))).toEqual({
      status: "locked",
      reason: { kind: "previous" },
    });
    expect(reachable(run({ layers: [] }))).toEqual([]);
    expect(
      reachable(
        run({
          layers: [
            ALLOWED,
            at("lesson", lessonId(3), { "testOut.allowed": false }),
          ],
        }),
      ),
    ).toEqual([2, 4]);
  });

  it("EARS-20: a free order locks nothing, so nothing is reachable", () => {
    expect(
      reachable(
        run({
          layers: [
            at("course", COURSE, { "testOut.allowed": true, order: "free" }),
          ],
        }),
      ),
    ).toEqual([]);
  });

  it.each([
    ["the module", at("module", M2, {}), [2]],
    ["a skipped lesson", at("lesson", lessonId(2), {}), []],
    ["the lesson itself", at("lesson", lessonId(3), {}), [2]],
    ["a skipped step", at("step", videoId(2), {}), []],
  ] as const)(
    "EARS-20: a date still ahead or an unmet expression on %s stops the test-out there",
    (_where, layer, left) => {
      for (const unlock of [
        { kind: "from-date", instant: "2027-01-10T09:00:00Z" },
        { kind: "expression", rule: { condition: "manual-mark" } },
      ] as const)
        expect(
          reachable(
            run({ layers: [ALLOWED, { ...layer, values: { unlock } }] }),
          ),
          unlock.kind,
        ).toEqual(left);
    },
  );

  it("EARS-20: a date on the module alone holds its lessons too, whatever their own unlock", () => {
    const own = { unlock: { kind: "after-previous" } } as const;
    expect(
      reachable(
        run({
          layers: [
            ALLOWED,
            at("module", M2, {
              unlock: { kind: "from-date", instant: "2027-01-10T09:00:00Z" },
            }),
            at("lesson", lessonId(3), own),
            at("lesson", lessonId(4), own),
          ],
        }),
      ),
    ).toEqual([2]);
  });

  it("EARS-20: a date that has come does not stop the test-out", () => {
    const unlock = {
      kind: "from-date",
      instant: "2026-12-01T09:00:00Z",
    } as const;
    expect(
      reachable(
        run({ layers: [ALLOWED, at("lesson", lessonId(2), { unlock })] }),
      ),
    ).toEqual([3, 4]);
  });

  it.each([
    [
      "the course",
      at("course", COURSE, {
        "testOut.allowed": true,
        lockedVisibility: "hidden",
      }),
      [],
    ],
    ["the module", at("module", M2, { lockedVisibility: "hidden" }), [2]],
    [
      "the lesson itself",
      at("lesson", lessonId(3), { lockedVisibility: "hidden" }),
      [2, 4],
    ],
  ] as const)(
    "EARS-13, EARS-20: a lesson hidden while locked by %s stays locked",
    (_where, layer, left) => {
      const r = run({
        layers: layer.scopeId === COURSE ? [layer] : [ALLOWED, layer],
      });
      expect(reachable(r)).toEqual(left);
      expect(r.evaluation.states.get(lessonId(3))).toEqual({
        status: "locked",
        reason: { kind: "previous" },
      });
    },
  );

  it("EARS-13, EARS-20: a lesson of a module hidden while locked stays locked, whatever its own visibility", () => {
    const layers = [
      ALLOWED,
      at("module", M2, { lockedVisibility: "hidden" }),
      at("lesson", lessonId(3), { lockedVisibility: "locked" }),
    ];
    expect(reachable(run({ layers }))).toEqual([2]);
    // The module is on the path once it is open.
    const facts = [...lessonDone(1), ...lessonDone(2), ...lessonDone(3)];
    expect(run({ layers, facts }).evaluation.states.get(M2)?.status).toBe(
      "current",
    );
  });

  it("EARS-20: a guest is offered no test-out: the lesson is locked with its reason", () => {
    const r = run({ guest: true });
    expect(reachable(r)).toEqual([]);
    expect(r.evaluation.states.get(lessonId(2))).toEqual({
      status: "locked",
      reason: { kind: "previous" },
    });
  });
});

describe("024 EARS-20 — what a pass credits", () => {
  it("EARS-20: the credit is every step and lesson not done, in path order, up to and including the lesson", () => {
    const watched: LearningFactModel = {
      kind: "position",
      stepId: videoId(1),
      positionSec: 60,
    };
    expect(
      run({ facts: [watched] }).evaluator.testOutCredit(lessonId(3)),
    ).toEqual([
      testId(1),
      lessonId(1),
      videoId(2),
      testId(2),
      lessonId(2),
      videoId(3),
      testId(3),
      lessonId(3),
    ]);
    expect(
      run({ facts: lessonDone(1) }).evaluator.testOutCredit(lessonId(2)),
    ).toEqual([videoId(2), testId(2), lessonId(2)]);
  });

  it("EARS-20: a pass makes the credited items done and opens the next lesson", () => {
    const credited = run().evaluator.testOutCredit(lessonId(3));
    const r = run({ facts: [passOf(3, credited)] });
    for (const item of [...credited, M1])
      expect(r.evaluation.states.get(item)?.status, item).toBe("done");
    expect(r.evaluation.states.get(M2)?.status).toBe("current");
    expect(r.evaluation.current).toEqual({
      stepId: videoId(4),
      lessonId: lessonId(4),
    });
    expect(reachable(r)).toEqual([]);
  });

  it("EARS-20: a step or a lesson added after the pass is not credited", () => {
    const credited = run().evaluator.testOutCredit(lessonId(2));
    const added = { ...lesson(1) };
    added.steps = [...added.steps, step(id(400), "video")];
    const extra: LearningLessonModel = {
      ...lesson(2),
      id: id(401),
      steps: [step(id(402), "video")],
    };
    const model = course();
    model.modules[0]!.lessons = [added, extra, model.modules[0]!.lessons[1]!];
    const r = run({ model, facts: [passOf(2, credited)] });
    expect(r.evaluation.states.get(lessonId(1))?.status).toBe("done");
    expect(r.evaluation.states.get(id(400))?.status).not.toBe("done");
    expect(r.evaluation.states.get(id(401))?.status).not.toBe("done");
    expect(r.evaluation.states.get(id(402))?.status).not.toBe("done");
    expect(r.evaluation.states.get(M1)?.status).not.toBe("done");
  });

  it("EARS-62: a required event is not met by a test-out of its lesson", () => {
    const model = course();
    model.requiredEvents = [
      { id: EVENT, metBy: [EVENT], markedOn: [EVENT], onlineShare: 50 },
    ];
    const all = run({ model }).evaluator.testOutCredit(lessonId(4));
    const r = run({ model, facts: [passOf(4, all)] });
    expect(r.evaluation.states.get(M2)?.status).toBe("done");
    expect(r.evaluation.states.get(COURSE)?.status).not.toBe("done");
    expect(
      run({ facts: [passOf(4, all)] }).evaluation.states.get(COURSE)?.status,
    ).toBe("done");
  });
});

describe("023 EARS-11 — the rules summary and the test-out", () => {
  const summary = (r: ReturnType<typeof run>) =>
    r.evaluator.rulesSummary({ kind: "course", id: COURSE }, "certificate");
  const SENTENCE = "Урок можно засчитать досрочно, сдав его тест.";
  const none = course([1, 2, 3, 4].map((n) => lesson(n, false)));

  it("023 EARS-11: the test-out is named only WHILE some lesson has a test-out test where the rules allow it", () => {
    expect(summary(run())).toContain(SENTENCE);
    expect(summary(run({ model: none }))).not.toContain(SENTENCE);
    expect(summary(run({ layers: [] }))).not.toContain(SENTENCE);
    const hidden = at("course", COURSE, {
      "testOut.allowed": true,
      lockedVisibility: "hidden",
    });
    expect(summary(run({ layers: [hidden] }))).not.toContain(SENTENCE);
    const one = course([
      lesson(1, false),
      lesson(2, false),
      lesson(3),
      lesson(4, false),
    ]);
    const allowedAt = (n: number) =>
      run({
        model: one,
        layers: [at("lesson", lessonId(n), { "testOut.allowed": true })],
      });
    expect(summary(allowedAt(3))).toContain(SENTENCE);
    expect(summary(allowedAt(2))).not.toContain(SENTENCE);
  });
});
