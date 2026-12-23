import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { LearningServerDeps } from "@ds/learning/server";
import {
  doctorStepPath,
  FeedLessonsSchema,
  type FeedLessonOfTheDay,
  type FeedLessons,
} from "@ds/schemas";
import {
  bootHarness,
  buildCourse,
  call,
  DEVICE,
  doctor,
  eventId,
  finishLesson,
  setRules,
  type BuiltCourse,
  type BuiltLesson,
  type Harness,
} from "../learning/harness.js";
import { LEARNING_DEPS } from "../../src/learning/learning.module.js";
import { SpecialtyFeedService } from "../../src/storefront/specialty-feed.service.js";

/**
 * 018 EARS-6 (#1501) — `GET /v1/storefront/feed/{specialty}/lessons`, the
 * lesson of the day of the specialty feed (018-design §7).
 *
 * Built as the EARS-5 suite is: courses through the 023/024 admin API, schools
 * reaching a specialty over the managed `direction_specialties` link, on book
 * members no link reaches yet. The day is the learning clock's (`deps.now`),
 * set per read; sessions keep the real clock.
 */
describe.skipIf(!process.env.DATABASE_URL || !process.env.IDP_ISSUER)(
  "018 EARS-6 feed lesson of the day (e2e)",
  () => {
    let h: Harness;
    let deps: LearningServerDeps;
    type Spec = { id: string; code: string };
    let primary: Spec;
    let single: Spec;
    let partial: Spec;
    let empty: Spec;
    let dated: Spec;
    let other: Spec;
    let sequential: BuiltCourse;
    let free: BuiltCourse;
    let firstDraft: BuiltCourse;
    let hidden: BuiltCourse;
    let datedCourse: BuiltCourse;
    /** Every lesson a read of `primary` may choose, in read order. */
    let candidates: { course: BuiltCourse; lesson: BuiltLesson }[];
    const linkIds: string[] = [];
    const adjacencyIds: string[] = [];

    const DAY_MS = 24 * 60 * 60 * 1000;
    /** 12:00 in Moscow on a fixed day; the other days are counted from it. */
    const NOON = Date.parse("2031-03-10T12:00:00+03:00");
    const noon = (day: number) => new Date(NOON + day * DAY_MS);

    const link = async (directionId: string, specialtyId: string) => {
      const id = randomUUID();
      await h.pool.query(
        "INSERT INTO direction_specialties (id, direction_id, specialty_minzdrav_id, status) VALUES ($1, $2, $3, 'active')",
        [id, directionId, specialtyId],
      );
      linkIds.push(id);
    };
    const publishSchool = (schoolId: string) =>
      h.pool.query(
        "UPDATE learning_schools SET state = 'published' WHERE id = $1",
        [schoolId],
      );
    const at = async <T>(instant: Date, run: () => Promise<T>): Promise<T> => {
      const clock = deps.now;
      deps.now = () => instant;
      try {
        return await run();
      } finally {
        deps.now = clock;
      }
    };
    const raw = (
      specialty: string,
      headers: Record<string, string> = DEVICE,
      instant = noon(0),
    ) =>
      at(instant, () =>
        call<FeedLessons>(
          h,
          "GET",
          `/storefront/feed/${encodeURIComponent(specialty)}/lessons`,
          headers,
        ),
      );
    const read = async (
      specialty: string,
      headers?: Record<string, string>,
      instant?: Date,
    ): Promise<FeedLessonOfTheDay | null> => {
      const response = await raw(specialty, headers, instant);
      expect(response.status, JSON.stringify(response.body)).toBe(200);
      return FeedLessonsSchema.parse(response.body).lessonOfTheDay;
    };
    /** The noon of the first day `lessonId` is chosen for `primary`. */
    const dayOf = async (lessonId: string): Promise<Date> => {
      for (let day = 0; day < candidates.length; day += 1)
        if ((await read(primary.code, DEVICE, noon(day)))?.id === lessonId)
          return noon(day);
      throw new Error(`lesson ${lessonId} is never chosen`);
    };

    beforeAll(async () => {
      h = await bootHarness();
      deps = h.app.get<LearningServerDeps>(LEARNING_DEPS);
      const unlinked = await h.pool.query<Spec>(
        `SELECT s.id, s.code FROM specialties_minzdrav s
          WHERE s.is_other = false
            AND NOT EXISTS (SELECT 1 FROM direction_specialties ds WHERE ds.specialty_minzdrav_id = s.id)
          ORDER BY random() LIMIT 5`,
      );
      expect(unlinked.rows.length).toBe(5);
      [primary, single, partial, empty, dated] = unlinked.rows as [
        Spec,
        Spec,
        Spec,
        Spec,
        Spec,
      ];
      other = (
        await h.pool.query<Spec>(
          "SELECT id, code FROM specialties_minzdrav WHERE is_other = true",
        )
      ).rows[0]!;

      // School A: a course by the default rules (a lesson opens after the
      // previous one), a course whose lessons are all open at once, a course
      // whose first lesson is a draft, and a draft course.
      sequential = await buildCourse(h, {
        school: { title: `Школа А ${randomUUID().slice(0, 8)}` },
        lessons: 3,
      });
      const into = { f: sequential.f, schoolId: sequential.schoolId };
      free = await buildCourse(h, { into, lessons: 2 });
      expect(
        (
          await setRules(h, "course", free.courseId, {
            unlock: { kind: "immediate" },
          })
        ).status,
      ).toBe(200);
      firstDraft = await buildCourse(h, { into, lessons: 2, firstDraft: true });
      await buildCourse(h, { into, publish: false });
      await publishSchool(sequential.schoolId);
      await link(sequential.f.directionId, primary.id);

      // School B: its later lesson is not only locked but hidden (024 EARS-13).
      hidden = await buildCourse(h, {
        school: { title: `Школа Б ${randomUUID().slice(0, 8)}` },
        lessons: 2,
      });
      expect(
        (
          await setRules(h, "course", hidden.courseId, {
            lockedVisibility: "hidden",
          })
        ).status,
      ).toBe(200);
      await publishSchool(hidden.schoolId);
      await link(hidden.f.directionId, primary.id);
      await link(hidden.f.directionId, single.id);

      // Never candidates of `primary`: a school in preparation («скоро»), a
      // draft school with a published course, an adjacent direction's school.
      const soon = await buildCourse(h, { publish: false });
      await publishSchool(soon.schoolId);
      await link(soon.f.directionId, primary.id);
      await link(soon.f.directionId, partial.id);
      const draftSchool = await buildCourse(h);
      await link(draftSchool.f.directionId, primary.id);
      const adjacent = await buildCourse(h);
      await publishSchool(adjacent.schoolId);
      const edge = randomUUID();
      await h.pool.query(
        "INSERT INTO direction_adjacency (id, direction_id, adjacent_direction_id, kind, weight, status) VALUES ($1, $2, $3, 'related', 5, 'active')",
        [edge, sequential.f.directionId, adjacent.f.directionId],
      );
      adjacencyIds.push(edge);

      // A course that opens at 12:00 Moscow time of day 2.
      datedCourse = await buildCourse(h);
      expect(
        (
          await setRules(h, "course", datedCourse.courseId, {
            unlock: { kind: "from-date", instant: noon(2).toISOString() },
          })
        ).status,
      ).toBe(200);
      await publishSchool(datedCourse.schoolId);
      await link(datedCourse.f.directionId, dated.id);

      candidates = [
        { course: sequential, lesson: sequential.lessons[0]! },
        { course: free, lesson: free.lessons[0]! },
        { course: free, lesson: free.lessons[1]! },
        { course: firstDraft, lesson: firstDraft.lessons[1]! },
        { course: hidden, lesson: hidden.lessons[0]! },
      ];
    });

    afterAll(async () => {
      if (h && linkIds.length > 0)
        await h.pool.query(
          "DELETE FROM direction_specialties WHERE id = ANY($1::uuid[])",
          [linkIds],
        );
      if (h && adjacencyIds.length > 0)
        await h.pool.query(
          "DELETE FROM direction_adjacency WHERE id = ANY($1::uuid[])",
          [adjacencyIds],
        );
      await h?.close();
    });

    it("EARS-6: the days walk every startable lesson in read order and start again — a locked, hidden, draft, adjacent-direction or «скоро» lesson is never chosen", async () => {
      const n = candidates.length;
      const seen: (string | undefined)[] = [];
      for (let day = 0; day < 2 * n; day += 1)
        seen.push((await read(primary.code, DEVICE, noon(day)))?.id);
      const order = candidates.map((c) => c.lesson.lessonId);
      const start = order.indexOf(seen[0]!);
      expect(start).toBeGreaterThanOrEqual(0);
      expect(seen).toEqual(
        Array.from({ length: 2 * n }, (_, day) => order[(start + day) % n]),
      );
    });

    it("EARS-6: the card carries the lesson, its course and school, its length, the day and a link to its first step", async () => {
      const { lesson, course } = candidates[2]!;
      const day = await dayOf(lesson.lessonId);
      const { headers } = await doctor(h);
      expect(await read(primary.code, headers, day)).toEqual({
        date: new Date(day.getTime() + 3 * 60 * 60 * 1000)
          .toISOString()
          .slice(0, 10),
        id: lesson.lessonId,
        title: "Урок 2",
        durationMin: 6,
        course: {
          slug: course.courseSlug,
          title: expect.stringContaining("Курс"),
        },
        school: {
          slug: `school-${course.f.suffix}`,
          title: expect.stringContaining("Школа А"),
        },
        state: null,
        href: doctorStepPath(course.courseSlug, lesson.videoId),
      });
    });

    it("EARS-6: the lesson changes exactly at Moscow midnight and holds for the whole Moscow day", async () => {
      const midnight = Date.parse("2031-03-12T00:00:00+03:00");
      const before = await read(primary.code, DEVICE, new Date(midnight - 1));
      const first = await read(primary.code, DEVICE, new Date(midnight));
      const last = await read(
        primary.code,
        DEVICE,
        new Date(midnight + DAY_MS - 1),
      );
      expect(before?.date).toBe("2031-03-11");
      expect(first?.date).toBe("2031-03-12");
      expect(first?.id).not.toBe(before?.id);
      expect(last).toEqual(first);
    });

    it("EARS-6: a lesson that opens in the middle of a day joins the next day, so the choice holds within a day", async () => {
      expect(
        await read(
          dated.code,
          DEVICE,
          new Date(noon(2).getTime() + 60 * 60 * 1000),
        ),
      ).toBeNull();
      expect((await read(dated.code, DEVICE, noon(3)))?.id).toBe(
        datedCourse.lessonId,
      );
    });

    it("EARS-6: two doctors — one with progress — and a guest get the same lesson; only the state is the reader's", async () => {
      const fresh = await doctor(h);
      const advanced = await doctor(h);
      // This doctor has the second lesson open; it is still not a candidate.
      await finishLesson(h, sequential.lessons[0]!, advanced.headers);
      for (let day = 0; day < candidates.length; day += 1) {
        const guest = await read(primary.code, DEVICE, noon(day));
        const a = await read(primary.code, fresh.headers, noon(day));
        const b = await read(primary.code, advanced.headers, noon(day));
        const chosen = { ...guest, state: "of the reader" };
        expect({ ...a, state: "of the reader" }).toEqual(chosen);
        expect({ ...b, state: "of the reader" }).toEqual(chosen);
        expect(guest?.state).toBe("gate");
        expect(a?.state).toBeNull();
        expect(b?.state).toBe(
          guest?.id === sequential.lessonId ? "done" : null,
        );
      }
    });

    it("EARS-6: a doctor with progress in the lesson sees it started, and done once the lesson is done", async () => {
      const { headers } = await doctor(h);
      const day = await dayOf(sequential.lessonId);
      const position = await call(h, "POST", "/me/learning/facts", headers, {
        eventId: eventId(),
        source: "web",
        stepId: sequential.videoId,
        kind: "position",
        data: { positionSec: 5 },
      });
      expect(position.status, JSON.stringify(position.body)).toBe(200);
      expect((await read(primary.code, headers, day))?.state).toBe("started");
      await finishLesson(h, sequential.lessons[0]!, headers);
      expect((await read(primary.code, headers, day))?.state).toBe("done");
    });

    it("EARS-6/EARS-11: a guest gets the public metadata with the gate marker and no gated payload", async () => {
      const { lesson } = candidates[0]!;
      const response = await raw(
        primary.code,
        DEVICE,
        await dayOf(lesson.lessonId),
      );
      expect(response.body.lessonOfTheDay).toMatchObject({
        id: lesson.lessonId,
        title: "Урок 1",
        state: "gate",
      });
      const text = JSON.stringify(response.body);
      expect(text).not.toMatch(
        /embedRef|dQw4w9WgXcQ|Памятка|Итоговый тест|Вопрос|memo\.pdf/,
      );
      for (const id of [lesson.downloadId, lesson.testId])
        expect(text).not.toContain(id);
      expect(text).not.toContain(sequential.f.projectId);
    });

    it("EARS-6: no lesson of the day when nothing qualifies — no school, only a school in preparation, a course not open yet, «Другое»", async () => {
      for (const specialty of [empty, partial, dated, other])
        expect(await read(specialty.code)).toBeNull();
    });

    it("EARS-6: an unknown specialty is the feed's 404, as the sibling block reads answer", async () => {
      const response = await raw(`nope-${randomUUID()}`);
      expect(response.status).toBe(404);
      expect(response.body).toMatchObject({
        status: 404,
        errorCode: "SPECIALTY_FEED_NOT_FOUND",
      });
    });

    it("EARS-6: the read is per reader — private, no-store, varying by Cookie", async () => {
      const { headers } = await doctor(h);
      for (const reader of [DEVICE, headers]) {
        const res = await h.app.inject({
          method: "GET",
          url: `/v1/storefront/feed/${encodeURIComponent(primary.code)}/lessons`,
          headers: reader,
        });
        expect(res.statusCode).toBe(200);
        expect(res.headers["cache-control"]).toBe("private, no-store");
        expect(String(res.headers["vary"])).toMatch(/\bCookie\b/i);
      }
    });

    it("EARS-6: the query count does not grow with the courses", async () => {
      const feed = h.app.get(SpecialtyFeedService);
      const { personId } = await doctor(h);
      // Off the pool, as in the EARS-5 suite: drizzle's non-transactional
      // session dispatches through `pool.query`, the method patched here.
      const statementsOf = async (specialty: string) => {
        const original = h.pool.query;
        let statements = 0;
        const patched = h.pool as unknown as { query: unknown };
        patched.query = (...args: unknown[]) => {
          statements += 1;
          return (original as (...a: unknown[]) => unknown).apply(h.pool, args);
        };
        try {
          const { lessonOfTheDay } = await feed.lessons({
            specialty,
            personId,
          });
          expect(lessonOfTheDay).not.toBeNull();
          return statements;
        } finally {
          patched.query = original;
        }
      };
      // Warm any per-process lookups so both counts measure the read alone.
      await statementsOf(single.code);
      await statementsOf(primary.code);
      const one = await statementsOf(single.code);
      expect(one).toBeGreaterThan(0);
      expect(await statementsOf(primary.code)).toBe(one);
    });
  },
);
