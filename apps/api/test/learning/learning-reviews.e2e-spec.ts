import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  LEARNING_FEEDBACK_TEXT_MAX,
  type LearningOwnReview,
  type LearningOwnReviews,
  type LearningReviewAdmin,
  type LearningReviewList,
  type LearningSchoolReviews,
} from "@ds/schemas";
import {
  admin,
  bootHarness,
  buildCourse,
  call,
  doctor,
  finishLesson,
  staffSession,
  type BuiltCourse,
  type Harness,
  type Problem,
} from "./harness.js";

// 023 EARS-18, EARS-19, EARS-20 (#4021) — a graduate's review of a course over
// HTTP: who may leave one, one per doctor and course, the moderation queue with
// its audit row and stale refusal, and what the public read carries.

type Doctor = Awaited<ReturnType<typeof doctor>>;

describe.skipIf(!process.env.DATABASE_URL || !process.env.IDP_ISSUER)(
  "023 learning — graduate reviews (e2e)",
  () => {
    let h: Harness;
    /** A course of its own per suite part, each in its own published school. */
    let c: BuiltCourse;

    const open = async (built: BuiltCourse) => {
      await h.pool.query(
        "UPDATE learning_schools SET state = 'published' WHERE id = $1",
        [built.schoolId],
      );
      return built;
    };
    const slugOf = (built: BuiltCourse) => `school-${built.f.suffix}`;

    const graduate = async (built: BuiltCourse): Promise<Doctor> => {
      const d = await doctor(h);
      for (const lesson of built.lessons)
        await finishLesson(h, lesson, d.headers);
      return d;
    };
    const send = (
      built: BuiltCourse,
      headers: Record<string, string> | undefined,
      body: unknown,
    ) =>
      call<LearningOwnReview & Problem>(
        h,
        "PUT",
        `/me/learning/courses/${built.courseId}/review`,
        headers,
        body,
      );
    const own = (built: BuiltCourse, headers?: Record<string, string>) =>
      call<LearningOwnReviews & Problem>(
        h,
        "GET",
        `/me/learning/schools/${built.schoolId}/reviews`,
        headers,
      );
    const list = (built: BuiltCourse, cursor?: string) =>
      call<LearningSchoolReviews & Problem>(
        h,
        "GET",
        `/learning/schools/${slugOf(built)}/reviews${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`,
      );
    const stored = async (built: BuiltCourse, personId: string) =>
      (
        await h.pool.query<{
          id: string;
          stars: number;
          text: string;
          state: string;
          version: number;
          moderated_by_sub: string | null;
        }>(
          "SELECT id, stars, text, state, version, moderated_by_sub FROM learning_reviews WHERE course_id = $1 AND person_id = $2",
          [built.courseId, personId],
        )
      ).rows;
    const queued = async (reviewId: string, sid?: string) => {
      for (let page = 1; ; page++) {
        const r = await admin<LearningReviewList & Problem>(
          h,
          "GET",
          `/reviews?page=${page}&pageSize=100`,
          { sid },
        );
        expect(r.status, JSON.stringify(r.body)).toBe(200);
        const found = r.body.data.find((row) => row.id === reviewId);
        if (found || page * 100 >= r.body.total) return found;
      }
    };
    const moderate = (
      reviewId: string,
      verb: "publish" | "reject",
      version: number,
      opts: { sid?: string; key?: string } = {},
    ) =>
      admin<LearningReviewAdmin & Problem>(
        h,
        "POST",
        `/reviews/${reviewId}/${verb}`,
        { ifMatch: `W/"${version}"`, ...opts },
      );
    /** The audit rows a staff member left on the review. */
    const auditRows = async (reviewId: string, actorSub: string) =>
      (
        await h.pool.query<{ metadata: { diff: Record<string, unknown> } }>(
          `SELECT metadata FROM audit_ledger
           WHERE event_type = 'data.learning_reviews.update'
             AND metadata -> 'pk' ->> 'id' = $1 AND subject_id = $2`,
          [reviewId, actorSub],
        )
      ).rows;

    beforeAll(async () => {
      h = await bootHarness();
      c = await open(await buildCourse(h));
    });

    afterAll(async () => {
      await h?.close();
    });

    it("023 EARS-18: a guest is refused with 401, a doctor without the done course with 403 REVIEW_NOT_GRADUATE, and nothing is stored", async () => {
      const body = { stars: 5, text: "Разбор случаев" };
      expect((await send(c, undefined, body)).status).toBe(401);
      expect((await own(c)).status).toBe(401);
      const d = await doctor(h);
      const refused = await send(c, d.headers, body);
      expect(refused.status).toBe(403);
      expect(refused.body.errorCode).toBe("REVIEW_NOT_GRADUATE");
      expect(await stored(c, d.personId)).toEqual([]);
      expect((await own(c, d.headers)).body.courses).toEqual([]);
    });

    it("023 EARS-18: stars outside 1…5, an empty or a too long text and an unknown course are refused and store nothing", async () => {
      const d = await graduate(c);
      for (const body of [
        { stars: 0, text: "Текст" },
        { stars: 6, text: "Текст" },
        { text: "Текст" },
        { stars: 4, text: "   " },
        { stars: 4, text: "я".repeat(LEARNING_FEEDBACK_TEXT_MAX + 1) },
      ])
        expect((await send(c, d.headers, body)).status).toBe(400);
      expect(await stored(c, d.personId)).toEqual([]);
      const unknown = await call(
        h,
        "PUT",
        `/me/learning/courses/${randomUUID()}/review`,
        d.headers,
        { stars: 4, text: "Текст" },
      );
      expect(unknown.status).toBe(404);
    });

    it("023 EARS-18: a graduate's review is stored pending, one per doctor and course, and a changed one replaces it", async () => {
      const d = await graduate(c);
      expect((await own(c, d.headers)).body.courses).toMatchObject([
        { courseId: c.courseId, review: null },
      ]);
      const first = await send(c, d.headers, { stars: 4, text: "  Полезно  " });
      expect(first.status, JSON.stringify(first.body)).toBe(200);
      expect(first.body).toMatchObject({
        courseId: c.courseId,
        stars: 4,
        text: "Полезно",
        state: "pending",
      });
      const again = await send(c, d.headers, { stars: 5, text: "Полезнее" });
      expect(again.body).toMatchObject({ stars: 5, text: "Полезнее" });
      const rows = await stored(c, d.personId);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        stars: 5,
        text: "Полезнее",
        state: "pending",
        version: 2,
      });
      expect((await own(c, d.headers)).body.courses[0]!.review).toEqual(
        again.body,
      );
    });

    it("023 EARS-18: the same pending review sent twice is one send — staff keep the version they read", async () => {
      const d = await graduate(c);
      const body = { stars: 3, text: "Повтор после обрыва связи" };
      const [one, two] = await Promise.all([
        send(c, d.headers, body),
        send(c, d.headers, body),
      ]);
      expect([one.status, two.status]).toEqual([200, 200]);
      expect(await stored(c, d.personId)).toMatchObject([{ version: 1 }]);
    });

    it("023 EARS-19: a doctor and a staff member without the admin role reach neither the queue nor its commands", async () => {
      const d = await graduate(c);
      await send(c, d.headers, { stars: 5, text: "Чужая очередь" });
      const [row] = await stored(c, d.personId);
      const sid = await staffSession(h, ["learning_rules_editor"]);
      expect((await admin(h, "GET", "/reviews", { sid })).status).toBe(403);
      expect((await moderate(row!.id, "publish", 1, { sid })).status).toBe(403);
      expect(
        (await call(h, "GET", "/admin/learning/reviews", d.headers)).status,
      ).toBe(401);
      expect(await stored(c, d.personId)).toMatchObject([{ state: "pending" }]);
    });

    it("023 EARS-19: the queue shows the text and the author line without the person; a publish and a reject leave one audit row each", async () => {
      const [yes, no] = [await graduate(c), await graduate(c)];
      const secret = `Личный текст ${randomUUID()}`;
      await send(c, yes.headers, { stars: 5, text: secret });
      await send(c, no.headers, { stars: 1, text: "Не по теме" });
      for (const [d, verb, state] of [
        [yes, "publish", "published"],
        [no, "reject", "rejected"],
      ] as const) {
        const [row] = await stored(c, d.personId);
        const seen = await queued(row!.id);
        expect(seen).toMatchObject({ text: row!.text, state: "pending" });
        expect(JSON.stringify(seen)).not.toContain(d.personId);
        const done = await moderate(row!.id, verb, seen!.version);
        expect(done.status, JSON.stringify(done.body)).toBe(200);
        expect(done.body.state).toBe(state);
        expect(await queued(row!.id)).toBeUndefined();
        expect(await stored(c, d.personId)).toMatchObject([
          { state, moderated_by_sub: h.adminSub },
        ]);
        const audit = await auditRows(row!.id, h.adminSub);
        expect(audit).toHaveLength(1);
        expect(audit[0]!.metadata.diff).toHaveProperty("state");
        expect(JSON.stringify(audit)).not.toContain(row!.text);
        expect((await own(c, d.headers)).body.courses[0]!.review!.state).toBe(
          state,
        );
        // A decided review takes no second decision.
        const twice = await moderate(row!.id, "publish", done.body.version);
        expect(twice.status).toBe(409);
        expect(twice.body.errorCode).toBe("INVALID_TRANSITION");
        // Nor from a window opened before the first one: «already decided», not «changed».
        // For a published one too: its take-down names the version it was published at.
        const late = await moderate(row!.id, "reject", seen!.version);
        expect(late.body.errorCode).toBe("INVALID_TRANSITION");
      }
    });

    it("023 EARS-19: a review changed after staff read it is refused, never published unseen", async () => {
      const d = await graduate(c);
      await send(c, d.headers, { stars: 5, text: "Прочитанный текст" });
      const [row] = await stored(c, d.personId);
      const read = (await queued(row!.id))!;
      await send(c, d.headers, { stars: 1, text: "Новый текст" });
      for (const verb of ["publish", "reject"] as const) {
        const refused = await moderate(row!.id, verb, read.version);
        expect(refused.status).toBe(412);
        expect(refused.body.errorCode).toBe("PRECONDITION_FAILED");
      }
      expect(await stored(c, d.personId)).toMatchObject([
        { state: "pending", text: "Новый текст" },
      ]);
      expect(await auditRows(row!.id, h.adminSub)).toEqual([]);
      const bare = await admin(h, "POST", `/reviews/${row!.id}/publish`);
      expect(bare.status).toBe(428);
      expect((await moderate(randomUUID(), "publish", 1)).status).toBe(404);
    });

    it("023 EARS-19: staff take a published review down: it leaves the list, the count and the average; the decision is audited and final", async () => {
      const s = await open(await buildCourse(h));
      const [stays, goes] = [await graduate(s), await graduate(s)];
      await send(s, stays.headers, { stars: 5, text: "Остаётся" });
      await send(s, goes.headers, { stars: 1, text: "Данные пациента" });
      for (const d of [stays, goes]) {
        const [row] = await stored(s, d.personId);
        expect((await moderate(row!.id, "publish", 1)).status).toBe(200);
        h.advanceClock(1);
      }
      expect((await list(s)).body).toMatchObject({ average: 3, count: 2 });
      const [row] = await stored(s, goes.personId);
      // The published ones are read by state, the latest published first.
      const published = await admin<LearningReviewList>(
        h,
        "GET",
        "/reviews?state=published&pageSize=100",
      );
      const [kept] = await stored(s, stays.personId);
      expect(
        published.body.data
          .filter((r) => [row!.id, kept!.id].includes(r.id))
          .map((r) => [r.id, r.state, r.version]),
      ).toEqual([
        [row!.id, "published", 2],
        [kept!.id, "published", 2],
      ]);
      const down = await moderate(row!.id, "reject", 2);
      expect(down.status, JSON.stringify(down.body)).toBe(200);
      expect(down.body.state).toBe("rejected");
      expect((await list(s)).body).toMatchObject({
        average: 5,
        count: 1,
        data: [{ text: "Остаётся" }],
      });
      expect((await own(s, goes.headers)).body.courses[0]!.review!.state).toBe(
        "rejected",
      );
      expect(await auditRows(row!.id, h.adminSub)).toHaveLength(2);
      const again = await moderate(row!.id, "reject", 3);
      expect(again.status).toBe(409);
      expect(again.body.errorCode).toBe("INVALID_TRANSITION");
    });

    it("023 EARS-19: a published review its author changed meanwhile is not taken down unseen", async () => {
      const d = await graduate(c);
      await send(c, d.headers, { stars: 5, text: "Опубликованный" });
      const [row] = await stored(c, d.personId);
      expect((await moderate(row!.id, "publish", 1)).status).toBe(200);
      await send(c, d.headers, { stars: 4, text: "Исправленный" });
      const refused = await moderate(row!.id, "reject", 2);
      expect(refused.status).toBe(412);
      expect(refused.body.errorCode).toBe("PRECONDITION_FAILED");
      expect(await stored(c, d.personId)).toMatchObject([
        { state: "pending", text: "Исправленный" },
      ]);
    });

    it("023 EARS-19: a repeated publish under the same key answers the stored result", async () => {
      const d = await graduate(c);
      await send(c, d.headers, { stars: 4, text: "Повтор команды" });
      const [row] = await stored(c, d.personId);
      const key = randomUUID();
      const one = await moderate(row!.id, "publish", 1, { key });
      const two = await moderate(row!.id, "publish", 1, { key });
      expect([one.status, two.status]).toEqual([200, 200]);
      expect(two.body).toEqual(one.body);
    });

    it("023 EARS-20: only published reviews are read, with the specialty and the city and never the person; a changed one leaves until it is published again", async () => {
      const s = await open(await buildCourse(h));
      expect((await list(s)).body).toEqual({
        average: null,
        count: 0,
        data: [],
        nextCursor: null,
      });
      const [full, bare] = [await graduate(s), await graduate(s)];
      const { rows: specialty } = await h.pool.query<{ id: string; name: string }>(
        "SELECT id, name FROM specialties_minzdrav WHERE NOT is_other ORDER BY name LIMIT 1",
      );
      await h.pool.query(
        `INSERT INTO doctor_specialties (doctor_id, specialty_id) VALUES ($1, $2)`,
        [full.personId, specialty[0]!.id],
      );
      const region = randomUUID();
      const city = `Казань ${s.f.suffix}`;
      await h.pool.query(
        "INSERT INTO regions (id, fias_id, title) VALUES ($1, $1, $2)",
        [region, `Регион ${s.f.suffix}`],
      );
      await h.pool.query(
        `WITH city AS (
           INSERT INTO settlements (fias_id, title, kind, region_id)
           VALUES (gen_random_uuid(), $2, 'г', $3) RETURNING id)
         UPDATE users SET settlement_id = (SELECT id FROM city), display_name = 'Иванов Иван'
         WHERE id = $1`,
        [full.personId, city, region],
      );
      await send(s, full.headers, { stars: 5, text: "Первый" });
      await send(s, bare.headers, { stars: 4, text: "Второй" });
      expect((await list(s)).body.count).toBe(0);
      const ids: string[] = [];
      for (const d of [full, bare]) {
        const [row] = await stored(s, d.personId);
        ids.push(row!.id);
        expect((await moderate(row!.id, "publish", 1)).status).toBe(200);
        h.advanceClock(1);
      }
      const shown = await list(s);
      expect(shown.status).toBe(200);
      expect(shown.body).toEqual({
        average: 4.5,
        count: 2,
        data: [
          { id: ids[1], text: "Второй", specialty: null, city: null },
          {
            id: ids[0],
            text: "Первый",
            specialty: specialty[0]!.name,
            city,
          },
        ],
        nextCursor: null,
      });
      const raw = JSON.stringify(shown.body);
      for (const hidden of ["Иванов", full.personId, bare.personId, "published"])
        expect(raw).not.toContain(hidden);

      const changed = await send(s, full.headers, { stars: 1, text: "Правка" });
      expect(changed.body.state).toBe("pending");
      expect((await list(s)).body).toMatchObject({ average: 4, count: 1 });
      expect((await stored(s, full.personId))[0]!.moderated_by_sub).toBeNull();
    });

    it("023 EARS-20: the list is read by ten through its cursor, each review once; a foreign cursor and an unknown school are refused", async () => {
      const s = await open(await buildCourse(h));
      await h.pool.query(
        `WITH people AS (
           INSERT INTO users (zitadel_sub, email, role)
           SELECT gen_random_uuid()::text, gen_random_uuid()::text || '@ds.test', 'doctor_guest'
           FROM generate_series(1, 23) RETURNING id)
         INSERT INTO learning_reviews (person_id, course_id, stars, text, state, moderated_at)
         SELECT id, $1, 5, 'Отзыв', 'published', now() FROM people`,
        [s.courseId],
      );
      const seen: string[] = [];
      const sizes: number[] = [];
      let cursor: string | undefined;
      do {
        const page = await list(s, cursor);
        expect(page.status, JSON.stringify(page.body)).toBe(200);
        expect(page.body.count).toBe(23);
        sizes.push(page.body.data.length);
        seen.push(...page.body.data.map((r) => r.id));
        cursor = page.body.nextCursor ?? undefined;
      } while (cursor);
      expect(sizes).toEqual([10, 10, 3]);
      expect(new Set(seen).size).toBe(23);
      expect((await list(s, "not-a-cursor")).status).toBe(400);
      expect(
        (await call(h, "GET", "/learning/schools/no-such-school/reviews")).status,
      ).toBe(404);
    });
  },
);
