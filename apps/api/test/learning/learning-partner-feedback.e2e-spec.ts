import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  admin,
  answersFor,
  bootHarness,
  buildCourse,
  call,
  doctor,
  publish,
  setRules,
  staffSession,
  type BuiltCourse,
  type Harness,
  type Problem,
} from "./harness.js";

// 024 EARS-2, EARS-16, EARS-23, EARS-28 (#4013) — a partner on a download step
// (staff write, doctor read), the doctor's lesson rating and the feedback on a
// partner's step, and the staff list of that feedback, over HTTP.

interface StepAdmin extends Problem {
  id: string;
  version: number;
  partnerOrganisationId: string | null;
}
interface StepRead extends Problem {
  step: { state: { status: string } };
  partner: { name: string | null } | null;
  lessonRating: number | null;
  body: {
    lastResult?: { score: number; passed: boolean } | null;
    everPassed?: boolean;
  };
}
interface FeedbackPage extends Problem {
  data: { id: string; stepTitle: string; text: string; at: string }[];
  total: number;
  page: number;
  pageSize: number;
}

describe.skipIf(!process.env.DATABASE_URL || !process.env.IDP_ISSUER)(
  "024 learning — partner material, lesson rating and step feedback (e2e)",
  () => {
    let h: Harness;
    /** Published: lesson 1's download is «Партнёр А»'s, lesson 2 has no partner. */
    let c: BuiltCourse;
    /** A draft lesson for the staff writes. */
    let draft: BuiltCourse;
    let partnerId: string;
    let hiddenPartnerId: string;
    let retiredPartnerId: string;
    const partnerName = `Партнёр А ${randomUUID().slice(0, 8)}`;

    const organisation = async (
      title: string,
      opts: { visible?: boolean; retired?: boolean } = {},
    ) =>
      (
        await h.pool.query<{ id: string }>(
          `INSERT INTO organisations (slug, title, status, first_published_at, public_name_visible, deleted_at)
           VALUES ($1, $2, $3, now(), $4, $5) RETURNING id`,
          [
            `org-${randomUUID()}`,
            title,
            opts.retired ? "retired" : "published",
            opts.visible ?? true,
            opts.retired ? new Date() : null,
          ],
        )
      ).rows[0]!.id;

    const setPartner = async (stepId: string, id: string | null) => {
      const { rows } = await h.pool.query<{ version: number }>(
        "SELECT version FROM learning_steps WHERE id = $1",
        [stepId],
      );
      return admin<StepAdmin>(h, "PATCH", `/steps/${stepId}`, {
        payload: { partnerOrganisationId: id },
        ifMatch: `W/"${rows[0]!.version}"`,
      });
    };

    const storedStep = async (stepId: string) =>
      (
        await h.pool.query(
          "SELECT partner_organisation_id, version, title FROM learning_steps WHERE id = $1",
          [stepId],
        )
      ).rows[0];

    const rate = (
      headers: Record<string, string> | undefined,
      lessonId: string,
      body: unknown,
    ) =>
      call<{ lessonId: string; stars: number; at: string } & Problem>(
        h,
        "PUT",
        `/me/learning/lessons/${lessonId}/rating`,
        headers,
        body,
      );

    const send = (
      headers: Record<string, string> | undefined,
      stepId: string,
      body: unknown,
      key: string | null = randomUUID(),
    ) =>
      call<{ id: string; stepId: string; at: string } & Problem>(
        h,
        "POST",
        `/me/learning/steps/${stepId}/feedback`,
        key === null ? headers : { ...headers, "idempotency-key": key },
        body,
      );

    const ratingsOf = async (personId: string) =>
      (
        await h.pool.query<{ lesson_id: string; stars: number }>(
          "SELECT lesson_id, stars FROM learning_lesson_ratings WHERE person_id = $1",
          [personId],
        )
      ).rows;

    const feedbackOf = async (personId: string) =>
      (
        await h.pool.query<{ step_id: string; text: string; at: Date }>(
          "SELECT step_id, text, at FROM learning_feedback WHERE person_id = $1 ORDER BY at, id",
          [personId],
        )
      ).rows;

    const readStep = (headers: Record<string, string>, stepId: string) =>
      call<StepRead>(h, "GET", `/me/learning/steps/${stepId}`, headers);

    beforeAll(async () => {
      h = await bootHarness();
      partnerId = await organisation(partnerName);
      hiddenPartnerId = await organisation("Скрытый партнёр", {
        visible: false,
      });
      retiredPartnerId = await organisation("Бывший партнёр", {
        retired: true,
      });
      draft = await buildCourse(h, { publish: false });
      c = await buildCourse(h, { publish: false, lessons: 2 });
      // The two lessons open at once; lesson 2 is locked by the tests that need it.
      const free = await setRules(h, "course", c.courseId, {
        order: "free",
        unlock: { kind: "immediate" },
      });
      expect(free.status, JSON.stringify(free.body)).toBe(200);
      const set = await setPartner(c.downloadId, partnerId);
      expect(set.status, JSON.stringify(set.body)).toBe(200);
      await publish(h, c);
    });

    afterAll(async () => {
      await h?.close();
    });

    // ── The partner of a download step (EARS-2, EARS-28) ──────────────────

    it("024 EARS-28: a download step takes a partner of the 032 registry on create, keeps it through other edits and drops it on null", async () => {
      const created = await admin<StepAdmin>(h, "POST", "/steps", {
        payload: {
          lessonId: draft.lessonId,
          type: "download",
          title: "Протокол реабилитации",
          durationMin: 2,
          payload: { fileName: "protocol.pdf" },
          partnerOrganisationId: partnerId,
        },
      });
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      expect(created.body.partnerOrganisationId).toBe(partnerId);
      const renamed = await admin<StepAdmin>(
        h,
        "PATCH",
        `/steps/${created.body.id}`,
        { payload: { title: "Протокол" }, ifMatch: created.etag! },
      );
      expect(renamed.status, JSON.stringify(renamed.body)).toBe(200);
      expect(renamed.body.partnerOrganisationId).toBe(partnerId);
      const lesson = await admin<{ steps: StepAdmin[] }>(
        h,
        "GET",
        `/lessons/${draft.lessonId}`,
      );
      expect(
        lesson.body.steps.map((s) => [s.id, s.partnerOrganisationId]),
      ).toEqual([
        [draft.videoId, null],
        [draft.downloadId, null],
        [draft.testId, null],
        [created.body.id, partnerId],
      ]);
      const cleared = await setPartner(created.body.id, null);
      expect(cleared.status).toBe(200);
      expect(cleared.body.partnerOrganisationId).toBeNull();
      expect(
        (await storedStep(created.body.id)).partner_organisation_id,
      ).toBeNull();
    });

    it("024 EARS-2: a partner on any other step type is refused 400 naming `partnerOrganisationId` and nothing is written", async () => {
      const before = await h.pool.query(
        "SELECT count(*)::int AS n FROM learning_steps WHERE lesson_id = $1",
        [draft.lessonId],
      );
      const created = await admin<Problem>(h, "POST", "/steps", {
        payload: {
          lessonId: draft.lessonId,
          type: "video",
          title: "Видео партнёра",
          durationMin: 1,
          payload: { durationSec: 60 },
          partnerOrganisationId: partnerId,
        },
      });
      expect(created.status).toBe(400);
      expect(created.body.errorCode).toBe("VALIDATION_FAILED");
      expect(created.body.errors?.map((e) => e.path)).toEqual([
        "partnerOrganisationId",
      ]);
      const after = await h.pool.query(
        "SELECT count(*)::int AS n FROM learning_steps WHERE lesson_id = $1",
        [draft.lessonId],
      );
      expect(after.rows).toEqual(before.rows);
      for (const stepId of [draft.videoId, draft.testId]) {
        const stored = await storedStep(stepId);
        const patched = await setPartner(stepId, partnerId);
        expect(patched.status).toBe(400);
        expect(patched.body.errors?.map((e) => e.path)).toEqual([
          "partnerOrganisationId",
        ]);
        expect(await storedStep(stepId)).toEqual(stored);
      }
    });

    it("024 EARS-28: an unknown or retired organisation is refused 400 naming `partnerOrganisationId` and nothing is written", async () => {
      const stored = await storedStep(draft.downloadId);
      for (const id of [randomUUID(), retiredPartnerId]) {
        const patched = await setPartner(draft.downloadId, id);
        expect(patched.status).toBe(400);
        expect(patched.body.errors?.map((e) => e.path)).toEqual([
          "partnerOrganisationId",
        ]);
        const created = await admin<Problem>(h, "POST", "/steps", {
          payload: {
            lessonId: draft.lessonId,
            type: "download",
            title: "Материал",
            durationMin: 1,
            payload: { fileName: "a.pdf" },
            partnerOrganisationId: id,
          },
        });
        expect(created.status).toBe(400);
        expect(created.body.errors?.map((e) => e.path)).toEqual([
          "partnerOrganisationId",
        ]);
      }
      expect(await storedStep(draft.downloadId)).toEqual(stored);
    });

    it("032 EARS-7: when the partner of a course and of a step is retired later, a save that sends the same partner shall be accepted and keep the link, and another retired one still refused", async () => {
      const own = await buildCourse(h, { publish: false });
      const id = await organisation("Партнёр до снятия");
      expect((await setPartner(own.downloadId, id)).status).toBe(200);
      const saveCourse = async (payload: object) => {
        const { rows } = await h.pool.query<{ version: number }>(
          "SELECT version FROM learning_courses WHERE id = $1",
          [own.courseId],
        );
        return admin<
          { title: string; partnerOrganisationId: string | null } & Problem
        >(h, "PATCH", `/courses/${own.courseId}`, {
          payload,
          ifMatch: `W/"${rows[0]!.version}"`,
        });
      };
      expect((await saveCourse({ partnerOrganisationId: id })).status).toBe(
        200,
      );
      await h.pool.query(
        "UPDATE organisations SET status = 'retired', deleted_at = now() WHERE id = $1",
        [id],
      );

      const course = await saveCourse({
        title: "Исправленное название",
        partnerOrganisationId: id,
      });
      expect(course.status, JSON.stringify(course.body)).toBe(200);
      expect(course.body).toMatchObject({
        title: "Исправленное название",
        partnerOrganisationId: id,
      });
      const stored = await storedStep(own.downloadId);
      const step = await admin<StepAdmin>(
        h,
        "PATCH",
        `/steps/${own.downloadId}`,
        {
          payload: { title: "Исправленная памятка", partnerOrganisationId: id },
          ifMatch: `W/"${stored.version as number}"`,
        },
      );
      expect(step.status, JSON.stringify(step.body)).toBe(200);
      expect(await storedStep(own.downloadId)).toMatchObject({
        title: "Исправленная памятка",
        partner_organisation_id: id,
      });

      for (const refused of [
        await saveCourse({ partnerOrganisationId: retiredPartnerId }),
        await setPartner(own.downloadId, retiredPartnerId),
      ]) {
        expect(refused.status).toBe(400);
        expect(refused.body.errors?.map((e) => e.path)).toEqual([
          "partnerOrganisationId",
        ]);
      }
    });

    it("024 EARS-2: a step's type is not editable, so a partner never outlives its download", async () => {
      const stored = await storedStep(draft.downloadId);
      const res = await admin<Problem>(
        h,
        "PATCH",
        `/steps/${draft.downloadId}`,
        {
          payload: { type: "video" },
          ifMatch: `W/"${stored.version as number}"`,
        },
      );
      expect(res.status).toBe(400);
      expect(await storedStep(draft.downloadId)).toEqual(stored);
    });

    // ── The doctor's step read (EARS-16) ──────────────────────────────────

    it("024 EARS-16: the step read carries the partner's registry name on the partner's download and null on every other step", async () => {
      const d = await doctor(h);
      expect((await readStep(d.headers, c.downloadId)).body.partner).toEqual({
        name: partnerName,
      });
      for (const id of [c.videoId, c.testId, c.lessons[1]!.downloadId])
        expect((await readStep(d.headers, id)).body.partner).toBeNull();
    });

    it("024 EARS-16: a partner that does not show its name, or is retired later, still marks the step, unnamed, and takes feedback", async () => {
      const own = await buildCourse(h, { publish: false, lessons: 2 });
      await setPartner(own.downloadId, hiddenPartnerId);
      const unpublishedId = await organisation("Снятый партнёр");
      await setPartner(own.lessons[1]!.downloadId, unpublishedId);
      await h.pool.query(
        "UPDATE organisations SET status = 'retired', deleted_at = now() WHERE id = $1",
        [unpublishedId],
      );
      await setRules(h, "course", own.courseId, {
        order: "free",
        unlock: { kind: "immediate" },
      });
      await publish(h, own);
      const d = await doctor(h);
      for (const l of own.lessons) {
        const read = await readStep(d.headers, l.downloadId);
        expect(read.status, JSON.stringify(read.body)).toBe(200);
        expect(read.body.partner).toEqual({ name: null });
        expect(JSON.stringify(read.body)).not.toMatch(/(Скрытый|Снятый) партнёр/);
        const sent = await send(d.headers, l.downloadId, { text: "Отзыв" });
        expect(sent.status, JSON.stringify(sent.body)).toBe(201);
        expect(JSON.stringify(sent.body)).not.toMatch(/(Скрытый|Снятый) партнёр/);
      }
    });

    // ── The lesson rating (EARS-23) ───────────────────────────────────────

    it("024 EARS-23: a doctor's rating is one row per lesson, replaced by a later one, and the step read carries it", async () => {
      const d = await doctor(h);
      const other = await doctor(h);
      expect((await readStep(d.headers, c.videoId)).body.lessonRating).toBeNull();
      const first = await rate(d.headers, c.lessonId, { stars: 2 });
      expect(first.status, JSON.stringify(first.body)).toBe(200);
      expect(first.body).toMatchObject({ lessonId: c.lessonId, stars: 2 });
      const second = await rate(d.headers, c.lessonId, { stars: 5 });
      expect(second.body.stars).toBe(5);
      expect(await ratingsOf(d.personId)).toEqual([
        { lesson_id: c.lessonId, stars: 5 },
      ]);
      expect((await readStep(d.headers, c.videoId)).body.lessonRating).toBe(5);
      // Another lesson and another doctor hold their own rating.
      expect(
        (await readStep(d.headers, c.lessons[1]!.videoId)).body.lessonRating,
      ).toBeNull();
      expect(
        (await readStep(other.headers, c.videoId)).body.lessonRating,
      ).toBeNull();
    });

    it("024 EARS-23: the test step read says the doctor passed the test once — through a later failed attempt and a raised pass mark", async () => {
      const course = await buildCourse(h);
      const rules = (
        threshold: number,
        change?: { earnedProgress: "require-again" },
      ) =>
        setRules(
          h,
          "course",
          course.courseId,
          {
            order: "free",
            unlock: { kind: "immediate" },
            "test.threshold": threshold,
            "test.attempts": "unlimited",
            "test.pauseMin": 0,
          },
          change,
        );
      expect((await rules(50)).status).toBe(200);
      const d = await doctor(h);
      /** One attempt with the first `right` answers correct; the step read after it. */
      const attempt = async (right: number) => {
        const started = await call<
          Parameters<typeof answersFor>[1] & { attemptId: string } & Problem
        >(h, "POST", `/me/learning/tests/${course.testId}/attempts`, d.headers);
        expect(started.status, JSON.stringify(started.body)).toBe(201);
        const wrong = answersFor(course, started.body, false);
        const sent = await call<Problem>(
          h,
          "POST",
          `/me/learning/attempts/${started.body.attemptId}/submit`,
          d.headers,
          {
            answers: answersFor(course, started.body).map((a, i) =>
              i < right ? a : wrong[i]!,
            ),
          },
        );
        expect(sent.status, JSON.stringify(sent.body)).toBe(200);
        return (await readStep(d.headers, course.testId)).body.body;
      };
      expect(
        (await readStep(d.headers, course.testId)).body.body,
      ).toMatchObject({ lastResult: null, everPassed: false });
      expect(await attempt(0)).toMatchObject({
        lastResult: { score: 0, passed: false },
        everPassed: false,
      });
      expect(await attempt(1)).toMatchObject({
        lastResult: { score: 50, passed: true },
        everPassed: true,
      });
      expect(await attempt(0)).toMatchObject({
        lastResult: { score: 0, passed: false },
        everPassed: true,
      });
      // The pass mark rises over every score of the doctor and the step reopens.
      expect(
        (await rules(80, { earnedProgress: "require-again" })).status,
      ).toBe(200);
      const reopened = (await readStep(d.headers, course.testId)).body;
      expect(reopened.step.state.status).not.toBe("done");
      expect(reopened.body.everPassed).toBe(true);
      // Another doctor holds their own.
      const other = await doctor(h);
      expect(
        (await readStep(other.headers, course.testId)).body.body.everPassed,
      ).toBe(false);
    });

    it("024 EARS-23: a rating outside one to five whole stars is refused 400 and nothing is stored", async () => {
      const d = await doctor(h);
      for (const body of [
        { stars: 0 },
        { stars: 6 },
        { stars: 3.5 },
        { stars: "5" },
        {},
      ]) {
        const res = await rate(d.headers, c.lessonId, body);
        expect(res.status).toBe(400);
        expect(res.body.errors?.map((e) => e.path)).toEqual(["stars"]);
      }
      expect(await ratingsOf(d.personId)).toEqual([]);
    });

    it("024 EARS-23: a guest's rating is 401; an unknown or unpublished lesson is 404", async () => {
      expect((await rate(undefined, c.lessonId, { stars: 4 })).status).toBe(401);
      const d = await doctor(h);
      for (const id of [randomUUID(), "not-a-uuid", draft.lessonId])
        expect((await rate(d.headers, id, { stars: 4 })).status).toBe(404);
      expect(await ratingsOf(d.personId)).toEqual([]);
    });

    // ── The feedback on a partner's step (EARS-23) ────────────────────────

    it("024 EARS-23: each feedback on a partner's step is a new row with the person, the step and the instant, trimmed", async () => {
      const d = await doctor(h);
      const first = await send(d.headers, c.downloadId, {
        text: "  Полезная схема \n",
      });
      expect(first.status, JSON.stringify(first.body)).toBe(201);
      expect(Object.keys(first.body).sort()).toEqual(["at", "id", "stepId"]);
      expect(first.body.stepId).toBe(c.downloadId);
      const again = await send(d.headers, c.downloadId, {
        text: "Полезная схема",
      });
      expect(again.status).toBe(201);
      expect(again.body.id).not.toBe(first.body.id);
      const longest = await send(d.headers, c.downloadId, {
        text: "я".repeat(2000),
      });
      expect(longest.status).toBe(201);
      const rows = await feedbackOf(d.personId);
      expect(rows.map((r) => r.text)).toEqual([
        "Полезная схема",
        "Полезная схема",
        "я".repeat(2000),
      ]);
      expect(rows.every((r) => r.step_id === c.downloadId)).toBe(true);
      expect(rows[0]!.at.toISOString()).toBe(first.body.at);
    });

    it("024 EARS-23: a retry under the same Idempotency-Key answers the stored receipt and stores one row, also when the two arrive together", async () => {
      const d = await doctor(h);
      const key = randomUUID();
      const body = { text: "Ответ потерялся" };
      const first = await send(d.headers, c.downloadId, body, key);
      expect(first.status, JSON.stringify(first.body)).toBe(201);
      const retry = await send(d.headers, c.downloadId, body, key);
      expect(retry.status).toBe(201);
      expect(retry.body).toEqual(first.body);
      expect(await feedbackOf(d.personId)).toHaveLength(1);

      const raced = randomUUID();
      const both = await Promise.all(
        [1, 2].map(() => send(d.headers, c.downloadId, body, raced)),
      );
      expect(both.map((r) => r.status)).toEqual([201, 201]);
      expect(both[0]!.body.id).toBe(both[1]!.body.id);
      expect(await feedbackOf(d.personId)).toHaveLength(2);
    });

    it("024 EARS-23: a feedback without a valid Idempotency-Key, or under a key used for another text, step or doctor, is refused and nothing is stored", async () => {
      const d = await doctor(h);
      const body = { text: "Отзыв" };
      const keyless = await send(d.headers, c.downloadId, body, null);
      expect(keyless.status).toBe(428);
      expect(keyless.body.errorCode).toBe("IDEMPOTENCY_KEY_REQUIRED");
      const bad = await send(d.headers, c.downloadId, body, "not-a-key");
      expect(bad.status).toBe(400);
      expect(bad.body.errorCode).toBe("IDEMPOTENCY_KEY_INVALID");
      expect(await feedbackOf(d.personId)).toEqual([]);

      const key = randomUUID();
      expect((await send(d.headers, c.downloadId, body, key)).status).toBe(201);
      const other = await doctor(h);
      for (const reused of [
        await send(d.headers, c.downloadId, { text: "Другой" }, key),
        await send(d.headers, c.videoId, body, key),
        await send(other.headers, c.downloadId, body, key),
      ]) {
        expect(reused.status).toBe(409);
        expect(reused.body.errorCode).toBe("IDEMPOTENCY_KEY_REUSED");
      }
      expect(await feedbackOf(d.personId)).toHaveLength(1);
      expect(await feedbackOf(other.personId)).toEqual([]);
    });

    it("024 EARS-23: a refused send does not spend its key: the same send is stored once the refusal is gone", async () => {
      const own = await buildCourse(h, { publish: false });
      await setRules(h, "course", own.courseId, {
        order: "free",
        unlock: { kind: "immediate" },
      });
      await publish(h, own);
      const d = await doctor(h);
      const key = randomUUID();
      const body = { text: "Отзыв" };
      expect((await send(d.headers, own.downloadId, body, key)).status).toBe(
        422,
      );
      await h.pool.query(
        "UPDATE learning_steps SET partner_organisation_id = $1 WHERE id = $2",
        [partnerId, own.downloadId],
      );
      expect((await send(d.headers, own.downloadId, body, key)).status).toBe(
        201,
      );
      expect(await feedbackOf(d.personId)).toHaveLength(1);
    });

    it("024 EARS-23: the eleventh feedback of a doctor on a step within 24 hours is 429 LEARNING_FEEDBACK_LIMIT_REACHED and not stored; a replay of a stored send, another step, another doctor and a later day are free", async () => {
      const own = await buildCourse(h, { publish: false, lessons: 2 });
      await setRules(h, "course", own.courseId, {
        order: "free",
        unlock: { kind: "immediate" },
      });
      const second = own.lessons[1]!.downloadId;
      await setPartner(own.downloadId, partnerId);
      await setPartner(second, partnerId);
      await publish(h, own);
      const d = await doctor(h);
      for (let i = 1; i <= 8; i += 1)
        expect(
          (await send(d.headers, own.downloadId, { text: `Отзыв ${i}` }))
            .status,
        ).toBe(201);
      // Sends that arrive together do not slip past the limit.
      const keys = Array.from({ length: 4 }, () => randomUUID());
      const rush = await Promise.all(
        keys.map((k) => send(d.headers, own.downloadId, { text: "Разом" }, k)),
      );
      expect(rush.map((r) => r.status).sort()).toEqual([201, 201, 429, 429]);
      expect(await feedbackOf(d.personId)).toHaveLength(10);

      const over = await send(d.headers, own.downloadId, { text: "Лишний" });
      expect(over.status).toBe(429);
      expect(over.body.errorCode).toBe("LEARNING_FEEDBACK_LIMIT_REACHED");
      expect(JSON.stringify(over.body)).not.toContain("Лишний");

      // A stored send repeated at the limit still answers its own receipt.
      const stored = rush.findIndex((r) => r.status === 201);
      const replay = await send(
        d.headers,
        own.downloadId,
        { text: "Разом" },
        keys[stored],
      );
      expect(replay.status).toBe(201);
      expect(replay.body).toEqual(rush[stored]!.body);
      expect(await feedbackOf(d.personId)).toHaveLength(10);

      expect((await send(d.headers, second, { text: "Другой" })).status).toBe(
        201,
      );
      const other = await doctor(h);
      expect(
        (await send(other.headers, own.downloadId, { text: "Другой" })).status,
      ).toBe(201);
      await h.pool.query(
        "UPDATE learning_feedback SET at = now() - interval '25 hours' WHERE id = (SELECT id FROM learning_feedback WHERE person_id = $1 AND step_id = $2 ORDER BY at, id LIMIT 1)",
        [d.personId, own.downloadId],
      );
      expect(
        (await send(d.headers, own.downloadId, { text: "Назавтра" })).status,
      ).toBe(201);
    });

    it("024 EARS-23: an empty, blank or over-long feedback is refused 400 naming `text`, without echoing it, and nothing is stored", async () => {
      const d = await doctor(h);
      for (const body of [
        {},
        { text: "" },
        { text: " \n\t " },
        { text: "я".repeat(2001) },
        { text: "до\u0000после" },
      ]) {
        const res = await send(d.headers, c.downloadId, body);
        expect(res.status).toBe(400);
        expect(res.body.errors?.map((e) => e.path)).toEqual(["text"]);
        expect(JSON.stringify(res.body)).not.toContain("яяя");
      }
      expect(await feedbackOf(d.personId)).toEqual([]);
    });

    it("024 EARS-23: feedback on a step without a partner is refused 422 LEARNING_FEEDBACK_NOT_TAKEN and nothing is stored", async () => {
      const d = await doctor(h);
      for (const id of [c.videoId, c.testId, c.lessons[1]!.downloadId]) {
        const res = await send(d.headers, id, { text: "Отзыв" });
        expect(res.status).toBe(422);
        expect(res.body.errorCode).toBe("LEARNING_FEEDBACK_NOT_TAKEN");
        expect(res.body.errors?.map((e) => e.path)).toEqual(["stepId"]);
      }
      expect(await feedbackOf(d.personId)).toEqual([]);
    });

    it("024 EARS-23: a guest's feedback is 401; an unknown or unpublished step is 404", async () => {
      expect(
        (await send(undefined, c.downloadId, { text: "Отзыв" })).status,
      ).toBe(401);
      const d = await doctor(h);
      for (const id of [randomUUID(), "not-a-uuid", draft.downloadId])
        expect((await send(d.headers, id, { text: "Отзыв" })).status).toBe(404);
      expect(await feedbackOf(d.personId)).toEqual([]);
    });

    it("024 EARS-23: WHILE no step of the lesson is open for the doctor, the rating and the feedback are 403 LEARNING_STEP_LOCKED and nothing is stored", async () => {
      const own = await buildCourse(h, { publish: false, lessons: 2 });
      const second = own.lessons[1]!;
      await setPartner(second.downloadId, partnerId);
      await setRules(h, "course", own.courseId, {
        order: "strict",
        unlock: { kind: "after-previous" },
      });
      await publish(h, own);
      const d = await doctor(h);
      const rated = await rate(d.headers, second.lessonId, { stars: 5 });
      expect(rated.status).toBe(403);
      expect(rated.body.errorCode).toBe("LEARNING_STEP_LOCKED");
      const sent = await send(d.headers, second.downloadId, { text: "Отзыв" });
      expect(sent.status).toBe(403);
      expect(sent.body.errorCode).toBe("LEARNING_STEP_LOCKED");
      expect(await ratingsOf(d.personId)).toEqual([]);
      expect(await feedbackOf(d.personId)).toEqual([]);
      // Accept: the first lesson has its first step open.
      expect((await rate(d.headers, own.lessonId, { stars: 5 })).status).toBe(
        200,
      );
    });

    // ── The staff's list (EARS-28) ────────────────────────────────────────

    it("024 EARS-28: staff read the lesson's feedback newest first, a page at a time, with the step title, the text and the instant and never who wrote it", async () => {
      const own = await buildCourse(h, { publish: false, lessons: 2 });
      for (const l of own.lessons) await setPartner(l.downloadId, partnerId);
      await setRules(h, "course", own.courseId, {
        order: "free",
        unlock: { kind: "immediate" },
      });
      await publish(h, own);
      const path = `/lessons/${own.lessonId}/feedback`;
      const empty = await admin<FeedbackPage>(h, "GET", path);
      expect(empty.status, JSON.stringify(empty.body)).toBe(200);
      expect(empty.body).toEqual({ data: [], total: 0, page: 1, pageSize: 20 });

      const d = await doctor(h);
      for (const text of ["Первый", "Второй", "Третий"])
        expect((await send(d.headers, own.downloadId, { text })).status).toBe(
          201,
        );
      await send(d.headers, own.lessons[1]!.downloadId, { text: "Другой урок" });

      const first = await admin<FeedbackPage>(h, "GET", `${path}?pageSize=2`);
      expect(first.body.data.map((f) => f.text)).toEqual(["Третий", "Второй"]);
      expect(first.body).toMatchObject({ total: 3, page: 1, pageSize: 2 });
      const second = await admin<FeedbackPage>(
        h,
        "GET",
        `${path}?page=2&pageSize=2`,
      );
      expect(second.body.data.map((f) => f.text)).toEqual(["Первый"]);

      for (const f of first.body.data) {
        expect(Object.keys(f).sort()).toEqual(["at", "id", "stepTitle", "text"]);
        expect(f.stepTitle).toBe("Памятка");
      }
      const { rows } = await h.pool.query<{ email: string; zitadel_sub: string }>(
        "SELECT email, zitadel_sub FROM users WHERE id = $1",
        [d.personId],
      );
      const raw = JSON.stringify(first.body);
      for (const identity of [d.personId, rows[0]!.email, rows[0]!.zitadel_sub])
        expect(raw).not.toContain(identity);
    });

    it("024 EARS-28: the feedback list refuses a doctor and a staff member without the role, an unknown lesson is 404 and a page outside the bounds 400", async () => {
      const path = `/lessons/${c.lessonId}/feedback`;
      const d = await doctor(h);
      expect([401, 403]).toContain(
        (await call(h, "GET", `/admin/learning${path}`, d.headers)).status,
      );
      const sid = await staffSession(h, ["learning_rules_editor"]);
      expect([401, 403]).toContain((await admin(h, "GET", path, { sid })).status);
      expect(
        (await admin(h, "GET", `/lessons/${randomUUID()}/feedback`)).status,
      ).toBe(404);
      for (const query of ["page=0", "pageSize=101", "person=1"])
        expect((await admin(h, "GET", `${path}?${query}`)).status).toBe(400);
    });
  },
);
