import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { LearningEvent, LearningServerDeps } from "@ds/learning/server";
import type {
  LearningAttempt,
  LearningCoursePath,
  LearningLessonAdmin,
  LearningTestOutRead,
  LearningTestOutResult,
} from "@ds/schemas";
import { LEARNING_PRESET_NAMES } from "@ds/learning";
import { LEARNING_DEPS } from "../../src/learning/learning.module.js";
import {
  admin,
  answersFor,
  bootHarness,
  buildCourse,
  call,
  doctor,
  eventId,
  finishLesson,
  multipartFile,
  publish,
  ruleChangesSettled,
  setRules,
  VIDEO_SEC,
  type BuiltCourse,
  type Harness,
  type Problem,
  type Reply,
} from "./harness.js";

// 024 EARS-20 (#4014) — the test-out over HTTP: a lesson that only the order
// holds is reachable by its test-out test, a pass credits it and every skipped
// step before it, a fail changes nothing and starts the pause; the test's
// admin writes; and what the change of the test's identity leaves as it was.

const question = (text: string, right: string, wrong: string) => ({
  text,
  correctiveText: `Пояснение: ${right}`,
  options: [
    { text: wrong, correct: false },
    { text: right, correct: true },
  ],
});
const QUESTIONS = [
  question("Досрочный вопрос 1", "Синус", "Предсердия"),
  question("Досрочный вопрос 2", "Узел", "Пучок"),
];
/** What staff replace {@link QUESTIONS} with: a test write gives every question a new id. */
const EDITED = [
  question("Новый вопрос 1", "Да", "Нет"),
  question("Новый вопрос 2", "Левый", "Правый"),
];
const PNG = Buffer.from(
  "89504e470d0a1a0a0000000d4948445200000001000000010806000000",
  "hex",
);
const PAUSE_MIN = 30;

type Doctor = Awaited<ReturnType<typeof doctor>>;
type TestQuestions = { questions: BuiltCourse["questions"] };

describe.skipIf(!process.env.DATABASE_URL || !process.env.IDP_ISSUER)(
  "024 learning — the test-out (e2e)",
  () => {
    let h: Harness;
    const events: LearningEvent[] = [];

    beforeAll(async () => {
      h = await bootHarness();
      h.app
        .get<LearningServerDeps>(LEARNING_DEPS, { strict: false })
        .events.subscribe((e) => void events.push(e));
    });
    afterAll(async () => {
      await h?.close();
    });

    const lessonOf = (lessonId: string) =>
      admin<LearningLessonAdmin>(h, "GET", `/lessons/${lessonId}`);

    const putTestOut = async (
      lessonId: string,
      questions: unknown[],
      ifMatch?: string,
    ) =>
      admin<LearningLessonAdmin & Problem>(
        h,
        "PUT",
        `/lessons/${lessonId}/test-out`,
        {
          payload: { questions },
          ifMatch: ifMatch ?? (await lessonOf(lessonId)).etag!,
        },
      );

    const setPublished = async (
      lessonId: string,
      to: "publish" | "unpublish",
    ): Promise<Reply<Problem>> =>
      admin<Problem>(h, "POST", `/lessons/${lessonId}/${to}`, {
        ifMatch: (await lessonOf(lessonId)).etag!,
      });

    /** Staff hide a published lesson, write its test anew and publish it again. */
    const rewritten = async (
      lessonId: string,
      write: () => Promise<TestQuestions>,
    ): Promise<TestQuestions> => {
      expect((await setPublished(lessonId, "unpublish")).status).toBe(200);
      const key = await write();
      const again = await setPublished(lessonId, "publish");
      expect(again.status, JSON.stringify(again.body)).toBe(200);
      return key;
    };
    const attemptFacts = async (d: Doctor) =>
      (
        await h.pool.query<{ kind: string }>(
          `SELECT kind FROM learning_facts
            WHERE person_id = $1 AND kind IN ('attempt-submitted', 'test-out-passed')
            ORDER BY kind`,
          [d.personId],
        )
      ).rows.map((r) => r.kind);

    /** Three lessons, the last two with a test-out test the rules allow. */
    async function testOutCourse(rules: Record<string, unknown> = {}) {
      const c = await buildCourse(h, { publish: false, lessons: 3 });
      const keys: TestQuestions[] = [];
      for (const l of c.lessons.slice(1)) {
        const put = await putTestOut(l.lessonId, QUESTIONS);
        expect(put.status, JSON.stringify(put.body)).toBe(200);
        keys.push(put.body.testOut as TestQuestions);
      }
      const set = await setRules(h, "course", c.courseId, {
        "testOut.allowed": true,
        "testOut.pauseMin": PAUSE_MIN,
        ...rules,
      });
      expect(set.status, JSON.stringify(set.body)).toBe(200);
      await publish(h, c);
      const [first, second, third] = c.lessons.map((l) => l.lessonId);
      return {
        c,
        first: first!,
        second: second!,
        third: third!,
        keyOf: { second: keys[0]!, third: keys[1]! },
      };
    }

    const pathOf = async (c: BuiltCourse, d?: Doctor) => {
      const r = await call<LearningCoursePath>(
        h,
        "GET",
        `/learning/courses/${c.courseSlug}/path`,
        d?.headers,
      );
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      return r.body.modules.flatMap((m) => m.lessons);
    };
    const start = (lessonId: string, d?: Doctor) =>
      call<LearningAttempt & Problem>(
        h,
        "POST",
        `/me/learning/test-outs/${lessonId}/attempts`,
        d?.headers,
      );
    const submit = (
      lessonId: string,
      attempt: LearningAttempt,
      key: TestQuestions,
      d: Doctor,
      right = true,
    ) =>
      call<LearningTestOutResult & Problem>(
        h,
        "POST",
        `/me/learning/test-outs/${lessonId}/attempts/${attempt.attemptId}/submit`,
        d.headers,
        { answers: answersFor(key, attempt, right) },
      );
    const read = (lessonId: string, d?: Doctor) =>
      call<LearningTestOutRead & Problem>(
        h,
        "GET",
        `/me/learning/test-outs/${lessonId}`,
        d?.headers,
      );
    const pass = async (lessonId: string, key: TestQuestions, d: Doctor) => {
      const attempt = await start(lessonId, d);
      expect(attempt.status, JSON.stringify(attempt.body)).toBe(201);
      const result = await submit(lessonId, attempt.body, key, d);
      expect(result.status, JSON.stringify(result.body)).toBe(200);
      return result.body;
    };

    it("024 EARS-20: a pass credits the lesson and every skipped step before it; no test step counts as passed", async () => {
      const { c, first, second, third, keyOf } = await testOutCourse();
      const d = await doctor(h);

      const before = await pathOf(c, d);
      expect(before.map((l) => l.state.status)).toEqual([
        "current",
        "test-out-reachable",
        "test-out-reachable",
      ]);
      expect(before[2]!.testOut).toEqual({
        questionCount: 2,
        threshold: expect.any(Number),
        nextAt: null,
        lastResult: null,
      });
      expect(before[0]).not.toHaveProperty("testOut");
      // The steps stay locked, and the test is none of them.
      expect(before[2]!.stepCount).toBe(3);
      expect(before[2]!.steps.map((s) => s.state.status)).toEqual([
        "locked",
        "locked",
        "locked",
      ]);
      const content = await call(
        h,
        "GET",
        `/me/learning/steps/${c.lessons[2]!.videoId}`,
        d.headers,
      );
      expect(content.status).toBe(403);

      const intro = await read(third, d);
      expect(intro.status, JSON.stringify(intro.body)).toBe(200);
      expect(intro.body).toMatchObject({
        course: { id: c.courseId, slug: c.courseSlug },
        module: { id: c.moduleId, position: 1 },
        lesson: {
          id: third,
          number: 3,
          state: { status: "test-out-reachable" },
        },
        questionCount: 2,
        pauseMin: PAUSE_MIN,
        nextAt: null,
        lastResult: null,
        current: {
          lesson: { id: first, number: 1 },
          step: { id: c.lessons[0]!.videoId, number: 1 },
        },
      });

      const attempt = await start(third, d);
      expect(attempt.status, JSON.stringify(attempt.body)).toBe(201);
      expect(attempt.body.questions).toHaveLength(2);
      expect(JSON.stringify(attempt.body)).not.toMatch(/correct|Пояснение/);
      // An open attempt is returned as it was drawn.
      expect((await start(third, d)).body).toEqual(attempt.body);

      events.length = 0;
      const result = await submit(third, attempt.body, keyOf.third, d);
      expect(result.status, JSON.stringify(result.body)).toBe(200);
      expect(result.body).toMatchObject({
        score: 100,
        passed: true,
        lesson: { id: third, number: 3 },
        creditedLessons: [
          { id: first, number: 1 },
          { id: second, number: 2 },
        ],
        nextAt: null,
        current: null,
      });
      expect(result.body.questions.map((q) => q.right)).toEqual([true, true]);

      const after = await pathOf(c, d);
      expect(
        after.flatMap((l) => [
          l.state.status,
          ...l.steps.map((s) => s.state.status),
        ]),
      ).toEqual(Array.from({ length: 12 }, () => "done"));
      expect(after[2]!.testedOut).toMatchObject({
        score: 100,
        creditedLessons: [{ id: first }, { id: second }],
      });
      expect(after[1]).not.toHaveProperty("testedOut");

      const { rows: facts } = await h.pool.query(
        `SELECT kind, step_id, item_ref, data->'credited' AS credited
           FROM learning_facts WHERE person_id = $1 ORDER BY kind`,
        [d.personId],
      );
      expect(facts).toEqual([
        {
          kind: "attempt-submitted",
          step_id: null,
          item_ref: third,
          credited: null,
        },
        {
          kind: "test-out-passed",
          step_id: null,
          item_ref: third,
          credited: c.lessons.flatMap((l) => [
            l.videoId,
            l.downloadId,
            l.testId,
            l.lessonId,
          ]),
        },
      ]);
      // EARS-12 — each lesson is recorded once, as any first done.
      const { rows: points } = await h.pool.query<{ ref_id: string }>(
        "SELECT ref_id FROM points_facts WHERE person_id = $1 AND type = 'lesson.completed'",
        [d.personId],
      );
      expect(points.map((p) => p.ref_id).sort()).toEqual(
        [first, second, third].sort(),
      );
      const own = events.filter((e) => e.personId === d.personId);
      expect(own.filter((e) => e.type === "StepCompleted")).toHaveLength(9);
      expect(own.filter((e) => e.type === "TestPassed")).toEqual([]);

      // The attempt closes once, and a done lesson has nothing to test out of.
      expect(
        (await submit(third, attempt.body, keyOf.third, d)).body.errorCode,
      ).toBe("INVALID_TRANSITION");
      expect((await start(third, d)).body.errorCode).toBe(
        "LEARNING_STEP_LOCKED",
      );
    });

    it("024 EARS-20: a fail changes nothing on the path and pauses the next attempt until testOut.pauseMin has passed", async () => {
      // The attempts and the pause of a step's test do not apply.
      const { c, first, third, keyOf } = await testOutCourse({
        "test.attempts": 1,
        "test.pauseMin": 0,
      });
      const d = await doctor(h);
      const before = await pathOf(c, d);
      const failed = await submit(
        third,
        (await start(third, d)).body,
        keyOf.third,
        d,
        false,
      );
      expect(failed.status, JSON.stringify(failed.body)).toBe(200);
      expect(failed.body).toMatchObject({
        score: 0,
        passed: false,
        creditedLessons: [],
        current: { lesson: { id: first } },
      });
      expect(failed.body.changed.filter((x) => x.status === "done")).toEqual(
        [],
      );
      // In full, never blind.
      for (const q of failed.body.questions)
        expect(q).toMatchObject({
          right: false,
          answer: { optionId: expect.any(String) },
          correctAnswer: { optionId: expect.any(String) },
          explanation: expect.stringContaining("Пояснение"),
        });
      const nextAt = failed.body.nextAt!;
      expect(Date.parse(nextAt)).toBeGreaterThan(Date.now());

      const lastResult = {
        score: 0,
        threshold: failed.body.threshold,
        passed: false,
      };
      const after = await pathOf(c, d);
      expect(after[2]!.testOut).toMatchObject({ nextAt, lastResult });
      expect(after.map((l) => l.state)).toEqual(before.map((l) => l.state));
      expect((await read(third, d)).body).toMatchObject({ nextAt, lastResult });

      const refused = await start(third, d);
      expect(refused.status).toBe(409);
      expect(refused.body).toMatchObject({
        errorCode: "LEARNING_ATTEMPT_UNAVAILABLE",
        nextAt,
      });
      h.advanceClock(PAUSE_MIN * 60 - 30);
      expect((await start(third, d)).status).toBe(409);
      h.advanceClock(60);
      expect((await pass(third, keyOf.third, d)).passed).toBe(true);
      expect((await pathOf(c, d)).map((l) => l.state.status)).toEqual([
        "done",
        "done",
        "done",
      ]);
    });

    it("024 EARS-20: a guest gets 401 and a path without any test-out", async () => {
      const { c, third } = await testOutCourse();
      const attemptId = "00000000-0000-4000-8000-000000000001";
      expect((await read(third)).status).toBe(401);
      expect((await start(third)).status).toBe(401);
      expect(
        (
          await call(
            h,
            "POST",
            `/me/learning/test-outs/${third}/attempts/${attemptId}/submit`,
            undefined,
            { answers: [] },
          )
        ).status,
      ).toBe(401);
      const guest = await pathOf(c);
      expect(guest.slice(1).map((l) => l.state)).toEqual([
        { status: "locked", reason: { kind: "previous" } },
        { status: "locked", reason: { kind: "previous" } },
      ]);
      for (const l of guest) {
        expect(l).not.toHaveProperty("testOut");
        expect(l).not.toHaveProperty("testedOut");
      }
    });

    it("024 EARS-9, EARS-20: «ДПО / аккредитация» offers no test-out until the course overrides it", async () => {
      const { c, second } = await testOutCourse();
      const d = await doctor(h);
      const offered = async () =>
        (await pathOf(c, d)).filter((l) => l.testOut).map((l) => l.id);
      expect(await offered()).toContain(second);

      const presets = await admin<{ data: { id: string; name: string }[] }>(
        h,
        "GET",
        "/presets",
      );
      const applied = await admin<Problem>(
        h,
        "POST",
        `/rules/course/${c.courseId}/apply-preset`,
        {
          payload: {
            presetId: presets.body.data.find(
              (p) => p.name === LEARNING_PRESET_NAMES.accredited,
            )!.id,
          },
          ifMatch: (await admin(h, "GET", `/rules/course/${c.courseId}`)).etag!,
        },
      );
      expect(applied.status, JSON.stringify(applied.body)).toBe(200);
      await ruleChangesSettled(h, c.courseId);
      expect(await offered()).toEqual([]);
      expect((await start(second, d)).status).toBe(403);

      const allowed = await setRules(h, "course", c.courseId, {
        "testOut.allowed": true,
      });
      expect(allowed.status, JSON.stringify(allowed.body)).toBe(200);
      await ruleChangesSettled(h, c.courseId);
      expect(await offered()).toContain(second);
      expect((await start(second, d)).status).toBe(201);
    });

    it("024 EARS-20: a lesson that is not reachable refuses the start, and the submit once the rules changed since", async () => {
      const { c, first, second, third, keyOf } = await testOutCourse();
      const d = await doctor(h);
      // Lesson 1 has no test-out test; a lesson that is open is not reachable.
      expect((await start(first, d)).status).toBe(404);
      await finishLesson(h, c.lessons[0]!, d.headers);
      const open = await start(second, d);
      expect(open.status).toBe(403);
      expect(open.body.errorCode).toBe("LEARNING_STEP_LOCKED");

      const attempt = await start(third, d);
      expect(attempt.status, JSON.stringify(attempt.body)).toBe(201);
      // A date on a skipped lesson is never bypassed.
      const dated = await setRules(h, "lesson", second, {
        unlock: { kind: "from-date", instant: "2099-01-01T00:00:00Z" },
      });
      expect(dated.status, JSON.stringify(dated.body)).toBe(200);
      await ruleChangesSettled(h, second);
      expect((await pathOf(c, d))[2]!.state.status).toBe("locked");
      const late = await submit(third, attempt.body, keyOf.third, d);
      expect(late.status).toBe(403);
      expect(late.body.errorCode).toBe("LEARNING_STEP_LOCKED");
      const { rows } = await h.pool.query(
        "SELECT 1 FROM learning_facts WHERE person_id = $1 AND item_ref = $2",
        [d.personId, third],
      );
      expect(rows).toEqual([]);

      expect((await setPublished(third, "unpublish")).status).toBe(200);
      expect((await read(third, d)).status).toBe(404);
      expect((await start(third, d)).status).toBe(404);
    });

    it("024 EARS-20: an attempt is submitted only where it was started, by its own doctor", async () => {
      const { c, second, third, keyOf } = await testOutCourse();
      const d = await doctor(h);
      const out = (await start(third, d)).body;
      const asStep = await call(
        h,
        "POST",
        `/me/learning/attempts/${out.attemptId}/submit`,
        d.headers,
        { answers: answersFor(keyOf.third, out) },
      );
      expect(asStep.status).toBe(404);
      // Nor the attempt of a step's test here, nor one of another lesson's.
      await finishLesson(h, c.lessons[0]!, d.headers);
      const { rows } = await h.pool.query<{ id: string }>(
        "SELECT id FROM learning_attempts WHERE person_id = $1 AND test_id = $2",
        [d.personId, c.testId],
      );
      expect(
        (
          await submit(
            third,
            { ...out, attemptId: rows[0]!.id },
            keyOf.third,
            d,
          )
        ).status,
      ).toBe(404);
      expect((await submit(second, out, keyOf.third, d)).status).toBe(404);
      const other = await doctor(h);
      expect((await submit(third, out, keyOf.third, other)).status).toBe(404);
      expect((await submit(third, out, keyOf.third, d)).status).toBe(200);
    });

    it("024 EARS-20: an attempt whose questions staff replaced is refused with no fact and no pause, and the next start draws the new questions", async () => {
      const { c, third, keyOf } = await testOutCourse();
      const d = await doctor(h);
      const old = (await start(third, d)).body;
      const key = await rewritten(third, async () => {
        const put = await putTestOut(third, EDITED);
        expect(put.status, JSON.stringify(put.body)).toBe(200);
        return put.body.testOut as TestQuestions;
      });

      const refused = await submit(third, old, keyOf.third, d);
      expect(refused.status, JSON.stringify(refused.body)).toBe(409);
      expect(refused.body).toMatchObject({
        errorCode: "LEARNING_ATTEMPT_UNAVAILABLE",
        nextAt: null,
      });
      expect(await attemptFacts(d)).toEqual([]);
      expect((await pathOf(c, d))[2]!.testOut).toMatchObject({
        nextAt: null,
        lastResult: null,
      });

      const fresh = await start(third, d);
      expect(fresh.status, JSON.stringify(fresh.body)).toBe(201);
      expect(fresh.body.attemptId).not.toBe(old.attemptId);
      expect(fresh.body.questions.map((q) => q.text).sort()).toEqual(
        EDITED.map((q) => q.text).sort(),
      );
      expect((await start(third, d)).body).toEqual(fresh.body);
      // The replaced attempt is gone: a tab still on it submits nothing.
      expect((await submit(third, old, keyOf.third, d)).status).toBe(404);
      const passed = await submit(third, fresh.body, key, d);
      expect(passed.status, JSON.stringify(passed.body)).toBe(200);
      expect(passed.body.passed).toBe(true);
    });

    it("024 EARS-18: a step test's attempt whose questions staff replaced is refused and uses no attempt, and the next start draws the new questions", async () => {
      const c = await buildCourse(h);
      const limited = await setRules(h, "course", c.courseId, {
        "test.attempts": 1,
        "test.pauseMin": PAUSE_MIN,
      });
      expect(limited.status, JSON.stringify(limited.body)).toBe(200);
      await ruleChangesSettled(h, c.courseId);
      const d = await doctor(h);
      const startStep = () =>
        call<LearningAttempt & Problem>(
          h,
          "POST",
          `/me/learning/tests/${c.testId}/attempts`,
          d.headers,
        );
      const submitStep = (attempt: LearningAttempt, key: TestQuestions) =>
        call<{ score: number } & Problem>(
          h,
          "POST",
          `/me/learning/attempts/${attempt.attemptId}/submit`,
          d.headers,
          { answers: answersFor(key, attempt) },
        );
      for (const positionSec of [VIDEO_SEC / 2, VIDEO_SEC]) {
        await call(h, "POST", "/me/learning/facts", d.headers, {
          eventId: eventId(),
          source: "web",
          stepId: c.videoId,
          kind: "position",
          data: { positionSec },
        });
        h.advanceClock(VIDEO_SEC / 2);
      }
      await call(h, "POST", "/me/learning/facts", d.headers, {
        eventId: eventId(),
        source: "web",
        stepId: c.downloadId,
        kind: "opened",
        data: {},
      });
      const old = await startStep();
      expect(old.status, JSON.stringify(old.body)).toBe(201);
      const key = await rewritten(c.lessonId, async () => {
        const { rows } = await h.pool.query<{ version: number }>(
          "SELECT version FROM learning_steps WHERE id = $1",
          [c.testId],
        );
        const put = await admin<TestQuestions & Problem>(
          h,
          "PATCH",
          `/steps/${c.testId}`,
          {
            payload: { payload: { kind: "exit", questions: EDITED } },
            ifMatch: `W/"${rows[0]!.version}"`,
          },
        );
        expect(put.status, JSON.stringify(put.body)).toBe(200);
        return put.body;
      });

      const refused = await submitStep(old.body, c);
      expect(refused.status, JSON.stringify(refused.body)).toBe(409);
      expect(refused.body).toMatchObject({
        errorCode: "LEARNING_ATTEMPT_UNAVAILABLE",
        nextAt: null,
      });
      expect(await attemptFacts(d)).toEqual([]);

      const fresh = await startStep();
      expect(fresh.status, JSON.stringify(fresh.body)).toBe(201);
      expect(fresh.body.questions.map((q) => q.text).sort()).toEqual(
        EDITED.map((q) => q.text).sort(),
      );
      const graded = await submitStep(fresh.body, key);
      expect(graded.status, JSON.stringify(graded.body)).toBe(200);
      expect(graded.body.score).toBe(100);
    });

    it("024 EARS-20: of two submits of one attempt at once, one is accepted and one refused; the pass is stored once", async () => {
      const { third, keyOf } = await testOutCourse();
      const d = await doctor(h);
      const attempt = (await start(third, d)).body;
      const both = await Promise.all([
        submit(third, attempt, keyOf.third, d),
        submit(third, attempt, keyOf.third, d),
      ]);
      const accepted = both.filter((r) => r.status === 200);
      const refused = both.filter((r) => r.status !== 200);
      expect(accepted.map((r) => r.body.passed)).toEqual([true]);
      expect(refused.map((r) => [r.status, r.body.errorCode])).toEqual([
        [409, "INVALID_TRANSITION"],
      ]);
      expect(await attemptFacts(d)).toEqual([
        "attempt-submitted",
        "test-out-passed",
      ]);
    });

    it("024 EARS-13, EARS-20: a lesson hidden while locked is not offered for test-out, and a direct start is refused as for a locked one", async () => {
      const { c, first, second, third } = await testOutCourse();
      const hidden = await setRules(h, "lesson", third, {
        lockedVisibility: "hidden",
      });
      expect(hidden.status, JSON.stringify(hidden.body)).toBe(200);
      await ruleChangesSettled(h, third);
      const d = await doctor(h);
      expect((await pathOf(c, d)).map((l) => [l.id, l.state.status])).toEqual([
        [first, "current"],
        [second, "test-out-reachable"],
      ]);
      expect((await read(third, d)).status).toBe(404);
      const refused = await start(third, d);
      expect(refused.status, JSON.stringify(refused.body)).toBe(403);
      expect(refused.body.errorCode).toBe("LEARNING_STEP_LOCKED");
    });

    it("024 EARS-20: a credit outlives an edit of the lesson, and a step added later is not credited", async () => {
      const { c, first, second, third, keyOf } = await testOutCourse();
      const d = await doctor(h);
      await pass(second, keyOf.second, d);
      expect((await pathOf(c, d)).map((l) => l.state.status)).toEqual([
        "done",
        "done",
        "current",
      ]);
      // The lesson the pass belongs to is hidden: what it credited stays.
      expect((await setPublished(second, "unpublish")).status).toBe(200);
      const hidden = await pathOf(c, d);
      expect(hidden.map((l) => [l.id, l.state.status])).toEqual([
        [first, "done"],
        [third, "current"],
      ]);
      const added = await admin<{ id: string }>(h, "POST", "/steps", {
        payload: {
          lessonId: second,
          type: "test",
          title: "Новый тест",
          durationMin: 1,
          payload: { kind: "exit", questions: QUESTIONS },
        },
      });
      expect(added.status, JSON.stringify(added.body)).toBe(201);
      const again = await setPublished(second, "publish");
      expect(again.status, JSON.stringify(again.body)).toBe(200);
      const lesson = (await pathOf(c, d))[1]!;
      expect(lesson.state.status).toBe("done");
      expect(
        lesson.steps.filter((s) => s.state.status !== "done").map((s) => s.id),
      ).toEqual([added.body.id]);
    });

    it("024 EARS-20: staff write, read and delete a lesson's test-out test under the lesson's version", async () => {
      const c = await buildCourse(h, { publish: false, lessons: 2 });
      const { lessonId } = c.lessons[1]!;
      const empty = await lessonOf(lessonId);
      expect(empty.body.testOut).toBeNull();

      const bad = await putTestOut(lessonId, [
        { ...QUESTIONS[0], options: [{ text: "Один", correct: true }] },
      ]);
      expect(bad.status).toBe(400);
      expect(bad.body.errors?.[0]?.path).toMatch(/^questions\.0\.options/);
      const foreign = await buildCourse(h, { publish: false });
      const corrective = await putTestOut(lessonId, [
        QUESTIONS[0],
        { ...QUESTIONS[1], correctiveStepId: foreign.videoId },
      ]);
      expect(corrective.status).toBe(400);
      expect(corrective.body.errors?.map((e) => e.path)).toEqual([
        "questions.1.correctiveStepId",
      ]);

      const put = await putTestOut(lessonId, [
        { ...QUESTIONS[0], correctiveStepId: c.lessons[0]!.videoId },
      ]);
      expect(put.status, JSON.stringify(put.body)).toBe(200);
      expect(put.body.version).toBeGreaterThan(empty.body.version);
      expect(put.body.steps).toHaveLength(3);
      expect(put.body.durationMin).toBe(empty.body.durationMin);
      expect(put.body.testOut!.questions).toHaveLength(1);
      expect((await lessonOf(lessonId)).body.testOut).toEqual(put.body.testOut);
      const stale = await putTestOut(lessonId, QUESTIONS, empty.etag!);
      expect(stale.status).toBe(412);

      const remove = async () =>
        admin<LearningLessonAdmin & Problem>(
          h,
          "DELETE",
          `/lessons/${lessonId}/test-out`,
          { ifMatch: (await lessonOf(lessonId)).etag! },
        );
      const gone = await remove();
      expect(gone.status, JSON.stringify(gone.body)).toBe(200);
      expect(gone.body.testOut).toBeNull();
      expect((await remove()).status).toBe(404);
      // Written again after a delete.
      const back = await putTestOut(lessonId, QUESTIONS);
      expect(back.body.testOut!.questions).toHaveLength(2);

      expect((await setPublished(lessonId, "publish")).status).toBe(200);
      for (const r of [await putTestOut(lessonId, QUESTIONS), await remove()]) {
        expect(r.status).toBe(409);
        expect(r.body.errorCode).toBe("INVALID_TRANSITION");
      }
    });

    it("024 EARS-4, EARS-20: a lesson is not published until its test-out test has every image", async () => {
      const c = await buildCourse(h, { publish: false });
      const put = await putTestOut(c.lessonId, [
        QUESTIONS[0],
        { ...QUESTIONS[1], format: "image-choice" },
      ]);
      expect(put.status, JSON.stringify(put.body)).toBe(200);
      const refused = await setPublished(c.lessonId, "publish");
      expect(refused.status).toBe(409);
      expect(refused.body.errorCode).toBe("PUBLISH_REQUIREMENTS_NOT_MET");
      expect(refused.body.errors?.map((e) => e.path)).toEqual([
        "testOut.questions.1.image",
      ]);
      const image = (ifMatch: string) =>
        admin<LearningLessonAdmin>(
          h,
          "PUT",
          `/questions/${put.body.testOut!.questions[1]!.id}/media`,
          {
            raw: multipartFile({
              field: "file",
              filename: "ekg.png",
              contentType: "image/png",
              body: PNG,
              fields: { alt: "Плёнка ЭКГ" },
            }),
            ifMatch,
          },
        );
      const { etag } = await lessonOf(c.lessonId);
      const up = await image(etag!);
      expect(up.status, JSON.stringify(up.body)).toBe(200);
      // The lesson holds the test: its version is checked and answered.
      expect(up.body.id).toBe(c.lessonId);
      expect(up.body.testOut!.questions[1]).toMatchObject({
        image: { alt: "Плёнка ЭКГ" },
      });
      expect((await image(etag!)).status).toBe(412);
      expect((await setPublished(c.lessonId, "publish")).status).toBe(200);
    });

    it("024 EARS-18, EARS-20: a test row upserted by its step_id alone keeps the step's id, and still starts and grades", async () => {
      // The golden seed writes a test this way; the previous release's admin
      // writes the same two columns by a plain INSERT, then an UPDATE by step_id.
      const c = await buildCourse(h);
      const { rows } = await h.pool.query(
        `INSERT INTO learning_tests (step_id, kind) VALUES ($1, 'exit')
         ON CONFLICT (step_id) DO UPDATE SET kind = excluded.kind
         RETURNING id, scope_item`,
        [c.testId],
      );
      expect(rows).toEqual([{ id: c.testId, scope_item: null }]);
      const d = await doctor(h);
      await finishLesson(h, c, d.headers);
      expect((await pathOf(c, d))[0]!.state.status).toBe("done");
    });
  },
);
