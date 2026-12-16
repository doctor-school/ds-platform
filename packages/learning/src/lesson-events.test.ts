import { describe, expect, it } from "vitest";
import {
  evaluateCourse,
  LEARNING_PLATFORM_SCOPE_ID,
  LEARNING_PLATFORM_SEED,
  LearningLayers,
  type LearningCourseModel,
  type LearningFactModel,
} from "./index.js";

// 024 V-34, the optional part (#4839) — an event of a lesson is no step: the
// evaluator gives the same answer whether the lessons have optional events.

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const COURSE = id(2);
const S1 = id(30);
const S2 = id(31);

const lesson = (n: number, stepId: string) => ({
  id: id(20 + n),
  title: `Урок ${n}`,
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
const course = (
  lessons: LearningCourseModel["modules"][number]["lessons"],
): LearningCourseModel => ({
  id: COURSE,
  schoolId: id(1),
  modules: [{ id: id(10), title: "Модуль", lessons }],
});
const PLAIN = [lesson(1, S1), lesson(2, S2)];
const WITH_EVENTS = PLAIN.map((l, i) => ({
  ...l,
  events: [{ id: id(40 + i), eventId: id(50 + i), participation: "optional" }],
}));

const evaluated = (lessons: typeof PLAIN, facts: LearningFactModel[]) => {
  const { evaluation } = evaluateCourse({
    course: course(lessons),
    layers: new LearningLayers([
      {
        scopeKind: "platform",
        scopeId: LEARNING_PLATFORM_SCOPE_ID,
        values: { ...LEARNING_PLATFORM_SEED, "test.exitRequired": false },
        preset: null,
      },
    ]),
    facts,
    now: new Date("2026-12-16T10:00:00Z"),
  });
  return evaluation;
};

describe("024 — optional events of a lesson in the evaluator", () => {
  it("EARS-56: an optional event changes no status, no current step and no document, before, within and after the course", () => {
    const watched = (stepId: string): LearningFactModel => ({
      kind: "position",
      stepId,
      positionSec: 600,
    });
    for (const facts of [[], [watched(S1)], [watched(S1), watched(S2)]])
      expect(evaluated(WITH_EVENTS, facts)).toEqual(evaluated(PLAIN, facts));
    const done = evaluated(WITH_EVENTS, [watched(S1), watched(S2)]);
    expect(done.states.get(COURSE)?.status).toBe("done");
  });
});
