import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  answersFor,
  bootHarness,
  buildCourse,
  call,
  doctor,
  eventId,
  finishLesson,
  setRules,
  VIDEO_SEC,
  type BuiltCourse,
  type BuiltLesson,
  type Harness,
  type Problem,
} from "./harness.js";

// 024 EARS-21 (#4015) — `repeat.allowed` switched off: a done step of a done
// lesson takes no new facts and no new attempt, unless an unfinished item of
// the course still reads it; everything else is taken as before.

type Headers = Record<string, string>;
type Attempt = {
  attemptId: string;
  questions: { id: string; options?: { id: string }[] }[];
};
type Fact = {
  outcome: string;
  changed: unknown[];
  progress: { positionSec: number; watchedPercent: number } | null;
};
type Path = {
  modules: {
    state: { status: string };
    lessons: {
      id: string;
      state: { status: string };
      steps: { id: string; repeatAllowed: boolean }[];
    }[];
  }[];
};

const OFF = { "repeat.allowed": false };

describe.skipIf(!process.env.DATABASE_URL || !process.env.IDP_ISSUER)(
  "024 learning — repeat of a done lesson (e2e)",
  () => {
    let h: Harness;

    beforeAll(async () => {
      h = await bootHarness();
    });

    afterAll(async () => {
      await h?.close();
    });

    const rules = async (
      ...args: Parameters<typeof setRules> extends [Harness, ...infer R]
        ? R
        : never
    ) => {
      const r = await setRules(h, ...args);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
    };
    const position = (
      headers: Headers,
      stepId: string,
      positionSec: number,
      id = eventId(),
    ) =>
      call<Fact & Problem>(h, "POST", "/me/learning/facts", headers, {
        eventId: id,
        stepId,
        source: "web",
        kind: "position",
        data: { positionSec },
      });
    const open = (headers: Headers, stepId: string) =>
      call<Fact & Problem>(h, "POST", "/me/learning/facts", headers, {
        eventId: eventId(),
        stepId,
        source: "web",
        kind: "opened",
        data: {},
      });
    const start = (headers: Headers, testId: string) =>
      call<Attempt & Problem>(
        h,
        "POST",
        `/me/learning/tests/${testId}/attempts`,
        headers,
      );
    const submit = (
      headers: Headers,
      lesson: BuiltLesson,
      attempt: Attempt,
      right = true,
    ) =>
      call<{ passed: boolean; repeatAllowed: boolean } & Problem>(
        h,
        "POST",
        `/me/learning/attempts/${attempt.attemptId}/submit`,
        headers,
        { answers: answersFor(lesson, attempt, right) },
      );
    const path = async (c: BuiltCourse, headers?: Headers) =>
      (
        await call<Path>(
          h,
          "GET",
          `/learning/courses/${c.courseSlug}/path`,
          headers,
        )
      ).body;
    const flags = (p: Path) =>
      p.modules.flatMap((m) =>
        m.lessons.map((l) => l.steps.map((s) => s.repeatAllowed)),
      );
    const count = async (sql: string, params: unknown[]) =>
      (await h.pool.query(sql, params)).rows.length;
    const facts = (personId: string, stepId: string) =>
      count(
        "SELECT 1 FROM learning_facts WHERE person_id = $1 AND step_id = $2",
        [personId, stepId],
      );
    const attempts = (personId: string, testId: string) =>
      count(
        "SELECT 1 FROM learning_attempts WHERE person_id = $1 AND test_id = $2",
        [personId, testId],
      );

    it("024 EARS-21: WHILE repeat is off a done lesson's step answers a report that adds nothing «not-recorded» and stores nothing; a stored one is a duplicate; the refusals before it stay", async () => {
      const c = await buildCourse(h, { lessons: 2 });
      await rules("course", c.courseId, OFF);
      const d = await doctor(h);
      const first = eventId();
      expect(
        (await position(d.headers, c.videoId, 5, first)).body.outcome,
      ).toBe("recorded");
      await finishLesson(h, c, d.headers);
      const before = await facts(d.personId, c.videoId);

      const again = await position(d.headers, c.videoId, 10);
      expect(again.status).toBe(200);
      expect(again.body).toEqual({
        outcome: "not-recorded",
        changed: [],
        progress: { positionSec: VIDEO_SEC, watchedPercent: 100 },
      });
      expect(
        (await position(d.headers, c.videoId, 5, first)).body.outcome,
      ).toBe("duplicate");
      expect((await open(d.headers, c.downloadId)).body).toEqual({
        outcome: "not-recorded",
        changed: [],
        progress: null,
      });
      expect(await facts(d.personId, c.videoId)).toBe(before);
      expect(await facts(d.personId, c.downloadId)).toBe(1);

      // A kind the step does not take, another reader and a guest are refused as before.
      expect((await open(d.headers, c.videoId)).status).toBe(400);
      const stranger = await call<Problem>(
        h,
        "POST",
        "/me/learning/facts",
        d.headers,
        {
          eventId: eventId(),
          reader: "someone-else",
          stepId: c.videoId,
          source: "web",
          kind: "position",
          data: { positionSec: 10 },
        },
      );
      expect(stranger.body.errorCode).toBe("LEARNING_READER_CHANGED");

      // The next lesson is a first pass.
      expect(
        (await position(d.headers, c.lessons[1]!.videoId, 5)).body.outcome,
      ).toBe("recorded");
    });

    it("024 EARS-21: WHILE repeat is off the rest of a video that finished its lesson at a lower pass mark is recorded; watched again it is not", async () => {
      const c = await buildCourse(h, { lessons: 2 });
      await rules("lesson", c.lessonId, {
        ...OFF,
        "viewed.video.percent": 50,
        "completion.lesson": { condition: "viewed", step: c.videoId },
      });
      const d = await doctor(h);
      await position(d.headers, c.videoId, 1);
      h.advanceClock(VIDEO_SEC);
      const half = Math.ceil(VIDEO_SEC / 2);
      await position(d.headers, c.videoId, half);
      expect(
        (await path(c, d.headers)).modules[0]!.lessons[0]!.state.status,
      ).toBe("done");
      const full = { positionSec: VIDEO_SEC, watchedPercent: 100 };
      expect((await position(d.headers, c.videoId, half)).body.outcome).toBe(
        "not-recorded",
      );
      expect(
        (await position(d.headers, c.videoId, VIDEO_SEC)).body,
      ).toMatchObject({ outcome: "recorded", progress: full });
      const stored = await facts(d.personId, c.videoId);
      expect((await position(d.headers, c.videoId, VIDEO_SEC)).body).toEqual({
        outcome: "not-recorded",
        changed: [],
        progress: full,
      });
      expect(await facts(d.personId, c.videoId)).toBe(stored);
    });

    it("024 EARS-21: WHILE repeat is off the test of a done lesson starts and grades no attempt", async () => {
      const c = await buildCourse(h, { lessons: 2 });
      const d = await doctor(h);
      await finishLesson(h, c, d.headers);
      // An attempt started while repeat was allowed, then switched off.
      const retake = await start(d.headers, c.testId);
      expect(retake.status).toBe(201);
      await rules("course", c.courseId, OFF);
      const rows = await attempts(d.personId, c.testId);
      const stored = await facts(d.personId, c.testId);

      for (const refused of [
        await start(d.headers, c.testId),
        await submit(d.headers, c, retake.body),
      ]) {
        expect(refused.status).toBe(409);
        expect(refused.body.errorCode).toBe("LEARNING_ATTEMPT_UNAVAILABLE");
      }
      expect(await attempts(d.personId, c.testId)).toBe(rows);
      expect(await facts(d.personId, c.testId)).toBe(stored);
    });

    it("024 EARS-21: the reads and the attempt result say whether the step may be redone — a guest gets the setting", async () => {
      const c = await buildCourse(h, { lessons: 2 });
      const d = await doctor(h);
      const all = (v: boolean) => [
        [v, v, v],
        [v, v, v],
      ];
      expect(flags(await path(c))).toEqual(all(true));
      await rules("course", c.courseId, OFF);
      expect(flags(await path(c))).toEqual(all(false));
      expect(flags(await path(c, d.headers))).toEqual(all(true));

      for (const at of [VIDEO_SEC / 2, VIDEO_SEC]) {
        await position(d.headers, c.videoId, at);
        h.advanceClock(VIDEO_SEC / 2);
      }
      await open(d.headers, c.downloadId);
      const failed = await submit(
        d.headers,
        c,
        (await start(d.headers, c.testId)).body,
        false,
      );
      expect(failed.body).toMatchObject({ passed: false, repeatAllowed: true });
      const passed = await submit(
        d.headers,
        c,
        (await start(d.headers, c.testId)).body,
      );
      expect(passed.body).toMatchObject({ passed: true, repeatAllowed: false });
      expect(flags(await path(c, d.headers))).toEqual([
        [false, false, false],
        [true, true, true],
      ]);
      const lesson = await call<{ steps: { repeatAllowed: boolean }[] }>(
        h,
        "GET",
        `/learning/lessons/${c.lessonId}`,
        d.headers,
      );
      expect(lesson.body.steps.map((s) => s.repeatAllowed)).toEqual([
        false,
        false,
        false,
      ]);
      const step = await call<{ step: { repeatAllowed: boolean } }>(
        h,
        "GET",
        `/me/learning/steps/${c.testId}`,
        d.headers,
      );
      expect(step.status).toBe(200);
      expect(step.body.step.repeatAllowed).toBe(false);
    });

    it("024 EARS-21: a not-done step of a done lesson is taken WHILE repeat is off", async () => {
      const c = await buildCourse(h, { lessons: 2 });
      await rules("lesson", c.lessonId, {
        ...OFF,
        "completion.lesson": { condition: "opened", step: c.downloadId },
      });
      await rules("module", c.moduleId, { order: "free" });
      const d = await doctor(h);
      expect((await open(d.headers, c.downloadId)).body.outcome).toBe(
        "recorded",
      );
      expect(
        (await path(c, d.headers)).modules[0]!.lessons[0]!.state.status,
      ).toBe("done");
      expect((await open(d.headers, c.downloadId)).body.outcome).toBe(
        "not-recorded",
      );
      expect((await position(d.headers, c.videoId, 5)).body.outcome).toBe(
        "recorded",
      );
      expect((await start(d.headers, c.testId)).status).toBe(201);
    });

    it("024 EARS-21: a test that the unfinished module still needs at a raised pass mark is retaken WHILE repeat is off, and finishes the module", async () => {
      const c = await buildCourse(h, { lessons: 2 });
      const second = c.lessons[1]!;
      await rules("course", c.courseId, { ...OFF, "test.threshold": 50 });
      await rules("module", c.moduleId, {
        "completion.module": {
          all: [
            { condition: "lessons-done" },
            { condition: "test-passed", test: c.testId },
          ],
        },
      });
      const d = await doctor(h);
      for (const at of [VIDEO_SEC / 2, VIDEO_SEC]) {
        await position(d.headers, c.videoId, at);
        h.advanceClock(VIDEO_SEC / 2);
      }
      await open(d.headers, c.downloadId);
      const half = (await start(d.headers, c.testId)).body;
      const right = answersFor(c, half);
      const wrong = answersFor(c, half, false);
      const graded = await call<{ passed: boolean }>(
        h,
        "POST",
        `/me/learning/attempts/${half.attemptId}/submit`,
        d.headers,
        { answers: [right[0], wrong[1]] },
      );
      expect(graded.body.passed).toBe(true);
      await rules(
        "course",
        c.courseId,
        { "test.threshold": 80 },
        { earnedProgress: "keep" },
      );
      await finishLesson(h, second, d.headers);
      const held = await path(c, d.headers);
      expect(held.modules[0]!.lessons.map((l) => l.state.status)).toEqual([
        "done",
        "done",
      ]);
      expect(held.modules[0]!.state.status).not.toBe("done");
      expect(flags(held)).toEqual([
        [false, false, true],
        [false, false, false],
      ]);

      const retake = await start(d.headers, c.testId);
      expect(retake.status).toBe(201);
      expect((await submit(d.headers, c, retake.body)).body).toMatchObject({
        passed: true,
        repeatAllowed: false,
      });
      expect((await path(c, d.headers)).modules[0]!.state.status).toBe("done");
      expect((await start(d.headers, c.testId)).status).toBe(409);
    });
  },
);
