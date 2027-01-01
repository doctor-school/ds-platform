import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  admin,
  answersFor,
  bootHarness,
  buildCourse,
  call,
  doctor,
  eventId,
  type BuiltCourse,
  type Harness,
  type Problem,
  publish,
  setRules,
  VIDEO_SEC,
} from "./harness.js";

// 024 EARS-4, EARS-6, EARS-8, EARS-13, EARS-15, EARS-18 (#4014) — the entry
// test over HTTP (V-6 «entry test gating»): written and read back as
// `kind: "entry"`, refused at publish only where the rules require one and the
// lesson has none, the steps after it locked with the entry-test reason until it
// is submitted (any score) at any place of it in the lesson (#5307), and — WHILE «entry test counts» is on —
// the lesson done only once it is passed.

type Attempt = {
  attemptId: string;
  questions: { id: string; options?: { id: string }[] }[];
};
type AttemptResult = {
  blind: boolean;
  questions: Record<string, unknown>[];
  score: number;
  threshold: number;
  passed: boolean;
  attemptsLeft: number | null;
};
type TestQuestion = { id: string; options: { id: string; correct: boolean }[] };
type StepNode = {
  id: string;
  state: { status: string; reason?: Record<string, unknown> };
  test?: { kind: string; counts: boolean } | null;
};
type PathBody = {
  modules: {
    lessons: { id: string; state: { status: string }; steps: StepNode[] }[];
  }[];
};

const QUESTIONS = [
  {
    text: "Входной вопрос 1",
    options: [
      { text: "Верно", correct: true },
      { text: "Неверно", correct: false },
    ],
  },
  {
    text: "Входной вопрос 2",
    options: [
      { text: "Неверно", correct: false },
      { text: "Верно", correct: true },
    ],
  },
];

describe.skipIf(!process.env.DATABASE_URL || !process.env.IDP_ISSUER)(
  "024 learning — the entry test (e2e)",
  () => {
    let h: Harness;

    beforeAll(async () => {
      h = await bootHarness();
    });

    afterAll(async () => {
      await h?.close();
    });

    const addEntryTest = (lessonId: string) =>
      admin<
        {
          id: string;
          payload: Record<string, unknown>;
          questions: TestQuestion[];
        } & Problem
      >(h, "POST", "/steps", {
        payload: {
          lessonId,
          type: "test",
          title: "Входной тест",
          durationMin: 3,
          payload: { kind: "entry", questions: QUESTIONS },
        },
      });

    /**
     * A course whose lesson has an entry test after `before` of its steps (the
     * first one by default), the given rules on the course, published. Without
     * the entry test the publish is refused (EARS-4).
     */
    async function entryCourse(rules: Record<string, unknown>, before = 0) {
      const c = await buildCourse(h, { publish: false });
      expect((await setRules(h, "course", c.courseId, rules)).status).toBe(200);

      const lessonBefore = await admin(h, "GET", `/lessons/${c.lessonId}`);
      const refused = await admin<Problem>(
        h,
        "POST",
        `/lessons/${c.lessonId}/publish`,
        {
          ifMatch: lessonBefore.etag!,
        },
      );
      expect(refused.status).toBe(409);
      expect(refused.body.errorCode).toBe("PUBLISH_REQUIREMENTS_NOT_MET");
      expect(refused.body.errors?.map((e) => e.path)).toEqual(["entryTest"]);

      const entry = await addEntryTest(c.lessonId);
      expect(entry.status, JSON.stringify(entry.body)).toBe(201);
      expect(entry.body.payload).toEqual({ kind: "entry" });

      const lesson = await admin(h, "GET", `/lessons/${c.lessonId}`);
      const stepIds = [c.videoId, c.downloadId, c.testId];
      stepIds.splice(before, 0, entry.body.id);
      const order = await admin(h, "PUT", `/lessons/${c.lessonId}/step-order`, {
        payload: { stepIds },
        ifMatch: lesson.etag!,
      });
      expect(order.status, JSON.stringify(order.body)).toBe(200);
      await publish(h, c);
      return {
        c,
        entryId: entry.body.id,
        entryQuestions: entry.body.questions,
      };
    }

    const stepsOf = async (c: BuiltCourse, headers: Record<string, string>) => {
      const path = await call<PathBody>(
        h,
        "GET",
        `/learning/courses/${c.courseSlug}/path`,
        headers,
      );
      expect(path.status).toBe(200);
      const lesson = path.body.modules[0]!.lessons[0]!;
      return {
        lesson,
        byId: Object.fromEntries(lesson.steps.map((s) => [s.id, s.state])),
      };
    };

    const fact = (
      headers: Record<string, string>,
      body: Record<string, unknown>,
    ) =>
      call<Problem>(h, "POST", "/me/learning/facts", headers, {
        eventId: eventId(),
        source: "web",
        ...body,
      });

    /** Watch the video to the end (two honest reports). */
    async function watchVideo(c: BuiltCourse, headers: Record<string, string>) {
      const at = (positionSec: number) =>
        fact(headers, {
          stepId: c.videoId,
          kind: "position",
          data: { positionSec },
        });
      expect((await at(VIDEO_SEC / 2)).status).toBe(200);
      h.advanceClock(VIDEO_SEC / 2);
      expect((await at(VIDEO_SEC)).status).toBe(200);
    }

    const openDownload = (c: BuiltCourse, headers: Record<string, string>) =>
      fact(headers, { stepId: c.downloadId, kind: "opened", data: {} });

    async function doContentSteps(
      c: BuiltCourse,
      headers: Record<string, string>,
    ) {
      await watchVideo(c, headers);
      expect((await openDownload(c, headers)).status).toBe(200);
    }

    const takeTest = async (
      headers: Record<string, string>,
      testId: string,
      questions: TestQuestion[],
      right: boolean,
    ) => {
      const attempt = await call<Attempt & Problem>(
        h,
        "POST",
        `/me/learning/tests/${testId}/attempts`,
        headers,
      );
      expect(attempt.status, JSON.stringify(attempt.body)).toBe(201);
      const result = await call<AttemptResult & Problem>(
        h,
        "POST",
        `/me/learning/attempts/${attempt.body.attemptId}/submit`,
        headers,
        { answers: answersFor({ questions }, attempt.body, right) },
      );
      expect(result.status, JSON.stringify(result.body)).toBe(200);
      expect(result.body.passed).toBe(right);
      return result.body;
    };

    it("EARS-4/28: an entry test is written and read back as `kind: entry`; a second one in the lesson is refused and nothing is written", async () => {
      const c = await buildCourse(h, { publish: false });
      const first = await addEntryTest(c.lessonId);
      expect(first.status, JSON.stringify(first.body)).toBe(201);
      const read = await admin<{
        steps: { id: string; payload: Record<string, unknown> }[];
      }>(h, "GET", `/lessons/${c.lessonId}`);
      expect(
        read.body.steps.find((s) => s.id === first.body.id)?.payload,
      ).toEqual({ kind: "entry" });
      expect(read.body.steps.find((s) => s.id === c.testId)?.payload).toEqual({
        kind: "exit",
      });

      const second = await addEntryTest(c.lessonId);
      expect(second.status).toBe(400);
      expect(second.body.errors?.map((e) => e.path)).toEqual(["payload.kind"]);
      const tests = await h.pool.query(
        "SELECT 1 FROM learning_steps WHERE lesson_id = $1 AND type = 'test' AND removed_at IS NULL",
        [c.lessonId],
      );
      expect(tests.rows.length).toBe(2);
    });

    it("EARS-13/18: WHILE the entry test is required, the steps after it stay locked with the entry-test reason until it is submitted — a failed submission opens them", async () => {
      const { c, entryId, entryQuestions } = await entryCourse({
        "test.entryRequired": true,
      });
      const d = await doctor(h);

      const before = await stepsOf(c, d.headers);
      expect(before.byId[entryId]).toEqual({ status: "current" });
      // The path names which test is the entry test (the strip's «Входной тест»).
      const kinds = Object.fromEntries(
        before.lesson.steps.map((s) => [s.id, s.test?.kind ?? null]),
      );
      expect(kinds[entryId]).toBe("entry");
      expect(kinds[c.testId]).toBe("exit");
      // EARS-19 — the kicker facts say the entry test does not count (no pass mark named).
      const counts = Object.fromEntries(
        before.lesson.steps.map((s) => [s.id, s.test?.counts ?? null]),
      );
      expect(counts[entryId]).toBe(false);
      expect(counts[c.testId]).toBe(true);
      for (const id of [c.videoId, c.downloadId, c.testId])
        expect(before.byId[id]).toEqual({
          status: "locked",
          reason: { kind: "entry-test", stepId: entryId },
        });
      const lockedRead = await call<Problem>(
        h,
        "GET",
        `/me/learning/steps/${c.videoId}`,
        d.headers,
      );
      expect(lockedRead.status).toBe(403);
      expect(lockedRead.body.errorCode).toBe("LEARNING_STEP_LOCKED");

      const entryRead = await call<{ body: Record<string, unknown> }>(
        h,
        "GET",
        `/me/learning/steps/${entryId}`,
        d.headers,
      );
      expect(entryRead.status).toBe(200);
      // EARS-8 — the read says the entry test does not count (only required)
      // and carries the attempts and pause the intro names.
      expect(entryRead.body.body).toMatchObject({
        type: "test",
        kind: "entry",
        testId: entryId,
        counts: false,
        pauseMin: expect.any(Number),
      });
      expect(entryRead.body.body).toHaveProperty("attempts");

      await takeTest(d.headers, entryId, entryQuestions, false);
      const after = await stepsOf(c, d.headers);
      expect(after.byId[entryId]).toEqual({ status: "done" });
      expect(after.byId[c.videoId]).toEqual({ status: "current" });
      expect(
        (await call(h, "GET", `/me/learning/steps/${c.videoId}`, d.headers))
          .status,
      ).toBe(200);
    });

    it("EARS-18: a required entry test at the second step holds only the steps after it — a new doctor opens step 1, takes the entry test and finishes the lesson (#5307)", async () => {
      const { c, entryId, entryQuestions } = await entryCourse(
        { "test.entryRequired": true },
        1,
      );
      const { headers } = await doctor(h);
      const byEntry = {
        status: "locked",
        reason: { kind: "entry-test", stepId: entryId },
      };

      const before = await stepsOf(c, headers);
      expect(before.byId).toEqual({
        [c.videoId]: { status: "current" },
        [entryId]: { status: "locked", reason: { kind: "previous" } },
        [c.downloadId]: byEntry,
        [c.testId]: byEntry,
      });
      // Reject: a step after the test, and the test before its turn, take nothing.
      const refusals = [
        await call<Problem>(
          h,
          "GET",
          `/me/learning/steps/${c.downloadId}`,
          headers,
        ),
        await openDownload(c, headers),
        await call<Problem>(
          h,
          "POST",
          `/me/learning/tests/${entryId}/attempts`,
          headers,
        ),
      ];
      for (const refused of refusals) {
        expect(refused.status).toBe(403);
        expect(refused.body.errorCode).toBe("LEARNING_STEP_LOCKED");
      }

      await watchVideo(c, headers);
      const watched = await stepsOf(c, headers);
      expect(watched.byId).toEqual({
        [c.videoId]: { status: "done" },
        [entryId]: { status: "current" },
        [c.downloadId]: byEntry,
        [c.testId]: byEntry,
      });

      await takeTest(headers, entryId, entryQuestions, false);
      expect((await stepsOf(c, headers)).byId[c.downloadId]).toEqual({
        status: "current",
      });
      expect((await openDownload(c, headers)).status).toBe(200);
      await takeTest(headers, c.testId, c.questions, true);
      expect((await stepsOf(c, headers)).lesson.state.status).toBe("done");
    });

    it("EARS-18: WHILE the order is free, the steps before a required entry test and the test itself are open, and the steps after it wait for it (#5307)", async () => {
      const { c, entryId } = await entryCourse(
        { "test.entryRequired": true, order: "free" },
        1,
      );
      const { headers } = await doctor(h);
      const { byId } = await stepsOf(c, headers);
      const byEntry = {
        status: "locked",
        reason: { kind: "entry-test", stepId: entryId },
      };
      expect(byId).toEqual({
        [c.videoId]: { status: "current" },
        [entryId]: { status: "open" },
        [c.downloadId]: byEntry,
        [c.testId]: byEntry,
      });
    });

    it("EARS-6/8: WHILE the entry test counts toward completion, the lesson is done only once the entry test is passed", async () => {
      const { c, entryId, entryQuestions } = await entryCourse({
        "test.entryRequired": true,
        "test.entryCounts": true,
        unlock: { kind: "immediate" },
      });
      const d = await doctor(h);
      const entryRead = await call<{ body: Record<string, unknown> }>(
        h,
        "GET",
        `/me/learning/steps/${entryId}`,
        d.headers,
      );
      expect(entryRead.body.body).toMatchObject({
        kind: "entry",
        counts: true,
      });
      await takeTest(d.headers, entryId, entryQuestions, false);
      // The failed entry test opens the steps; the rest of the lesson is done.
      await doContentSteps(c, d.headers);
      const exitRead = await call<{ body: Record<string, unknown> }>(
        h,
        "GET",
        `/me/learning/steps/${c.testId}`,
        d.headers,
      );
      expect(exitRead.body.body).toMatchObject({ kind: "exit", counts: true });
      await takeTest(d.headers, c.testId, c.questions, true);
      const failed = await stepsOf(c, d.headers);
      expect(failed.byId[c.testId]).toEqual({ status: "done" });
      expect(failed.lesson.state.status).not.toBe("done");

      await takeTest(d.headers, entryId, entryQuestions, true);
      const passed = await stepsOf(c, d.headers);
      expect(passed.byId[entryId]).toEqual({ status: "done" });
      expect(passed.lesson.state.status).toBe("done");
    });

    it("EARS-6/8: an exit test the rules do not require carries `counts: false` in the path and in its step, one they require `true`", async () => {
      const c = await buildCourse(h);
      const d = await doctor(h);
      const read = async () => {
        const { lesson } = await stepsOf(c, d.headers);
        const step = await call<{ body: { counts: boolean } }>(
          h,
          "GET",
          `/me/learning/steps/${c.testId}`,
          d.headers,
        );
        expect(step.status, JSON.stringify(step.body)).toBe(200);
        return [
          lesson.steps.find((s) => s.id === c.testId)!.test,
          step.body.body,
        ];
      };
      const setExit = async (required: boolean) =>
        expect(
          (
            await setRules(
              h,
              "course",
              c.courseId,
              {
                unlock: { kind: "immediate" },
                "test.exitRequired": required,
              },
              { earnedProgress: "keep" },
            )
          ).status,
        ).toBe(200);
      for (const required of [false, true]) {
        await setExit(required);
        for (const test of await read())
          expect(test).toMatchObject({ kind: "exit", counts: required });
      }
    });

    it("024 EARS-19: a non-counting entry test's result is blind — questions empty, blind true, score present", async () => {
      const { entryId, entryQuestions } = await entryCourse({
        "test.entryRequired": true,
      });
      const d = await doctor(h);
      const result = await takeTest(d.headers, entryId, entryQuestions, false);
      expect(result.blind).toBe(true);
      expect(result.questions).toEqual([]);
      expect(result.score).toBe(0);
      expect(result.threshold).toEqual(expect.any(Number));
      expect(result).toHaveProperty("attemptsLeft");
      // No per-question verdict, answer, correct answer, explanation or
      // corrective step leaves the server for a blind result.
      const raw = JSON.stringify(result);
      for (const key of [
        "right",
        "correctAnswer",
        "explanation",
        "correctiveStepId",
      ])
        expect(raw).not.toContain(`"${key}"`);
    });

    it("024 EARS-19: a counting entry test's result still carries every question with its verdict, correct answer and explanation", async () => {
      const { entryId, entryQuestions } = await entryCourse({
        "test.entryRequired": true,
        "test.entryCounts": true,
      });
      const d = await doctor(h);
      const result = await takeTest(d.headers, entryId, entryQuestions, true);
      expect(result.blind).toBe(false);
      expect(result.score).toBe(100);
      expect(result.questions).toHaveLength(entryQuestions.length);
      for (const q of result.questions)
        expect(q).toMatchObject({
          right: true,
          correctAnswer: expect.any(Object),
          explanation: null,
          correctiveStepId: null,
        });
    });
  },
);
