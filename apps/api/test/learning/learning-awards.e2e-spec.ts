import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PointsCreditedEvent } from "@ds/schemas";
import type { LearningServerDeps } from "@ds/learning/server";
import { LEARNING_DEPS } from "../../src/learning/learning.module.js";
import { PointsEventsPublisher } from "../../src/points/points-events.js";
import {
  answersFor,
  bootHarness,
  buildCourse,
  call,
  doctor,
  finishLesson,
  setRules,
  type BuiltCourse,
  type Harness,
} from "./harness.js";

// 025 EARS-7, EARS-8 (#3844) — the lesson and module awards from the producer's
// side: a doctor finishes lessons over HTTP and the seeded rules post the
// amounts. The rules themselves are covered in test/points.

describe.skipIf(!process.env.DATABASE_URL || !process.env.IDP_ISSUER)(
  "025 points — lesson and module awards of a real course (e2e)",
  () => {
    let h: Harness;

    beforeAll(async () => {
      h = await bootHarness();
    });

    afterAll(async () => {
      await h?.close();
    });

    /** What the doctor's account was credited, per unit. */
    const credited = async (personId: string) => {
      const { rows } = await h.pool.query<{ denomination: string; n: string }>(
        `SELECT p.denomination, sum(p.amount) AS n FROM points_postings p
           JOIN points_accounts a ON a.id = p.credit_account_id
          WHERE a.subject_kind = 'person' AND a.subject_id = $1
          GROUP BY p.denomination`,
        [personId],
      );
      return Object.fromEntries(
        rows.map((r) => [r.denomination, Number(r.n)]),
      ) as Record<string, number>;
    };

    /** The credits since `before`, zero units left out. */
    const gained = async (
      personId: string,
      before: Record<string, number>,
    ): Promise<Record<string, number>> =>
      Object.fromEntries(
        Object.entries(await credited(personId))
          .map(([unit, n]) => [unit, n - (before[unit] ?? 0)] as const)
          .filter(([, n]) => n !== 0),
      );

    const completionFacts = async (personId: string) =>
      (
        await h.pool.query<{ type: string; ref_id: string; mode: string }>(
          `SELECT type, ref_id, attributes ->> 'mode' AS mode FROM points_facts
            WHERE person_id = $1 AND type IN ('lesson.completed', 'module.completed')
            ORDER BY type, ref_id`,
          [personId],
        )
      ).rows;

    const lessonStatus = async (
      course: BuiltCourse,
      headers: Record<string, string>,
    ) =>
      (
        await call<{ lesson: { state: { status: string } } }>(
          h,
          "GET",
          `/learning/lessons/${course.lessonId}`,
          headers,
        )
      ).body.lesson.state.status;

    it("025 EARS-7: each finished lesson of an online course credits 10 Pul and 1 Bre once — a repeated lesson credits nothing", async () => {
      const course = await buildCourse(h, { lessons: 2 });
      const d = await doctor(h);
      const start = await credited(d.personId);

      await finishLesson(h, course.lessons[0]!, d.headers);
      expect(await gained(d.personId, start)).toEqual({ pul: 10, bre: 1 });

      await finishLesson(h, course.lessons[0]!, d.headers);
      expect(await gained(d.personId, start)).toEqual({ pul: 10, bre: 1 });
      expect(await completionFacts(d.personId)).toEqual([
        { type: "lesson.completed", ref_id: course.lessonId, mode: "online" },
      ]);
    });

    it("025 EARS-8: the last lesson of a module adds the module award of 20 Pul, 3 Bre and 1 Con once", async () => {
      const course = await buildCourse(h, { lessons: 2 });
      const d = await doctor(h);
      await finishLesson(h, course.lessons[0]!, d.headers);
      const start = await credited(d.personId);

      await finishLesson(h, course.lessons[1]!, d.headers);
      const award = { pul: 10 + 20, bre: 1 + 3, con: 1 };
      expect(await gained(d.personId, start)).toEqual(award);

      await finishLesson(h, course.lessons[1]!, d.headers);
      expect(await gained(d.personId, start)).toEqual(award);
      expect(
        (await completionFacts(d.personId)).filter(
          (f) => f.type === "module.completed",
        ),
      ).toEqual([
        { type: "module.completed", ref_id: course.moduleId, mode: "online" },
      ]);
    });

    it.each(["offline", "open"] as const)(
      "025 EARS-7/8: a course of the %s format credits Bre and Con and no Pul",
      async (mode) => {
        const course = await buildCourse(h);
        expect(
          (
            await setRules(h, "course", course.courseId, {
              "course.deliveryMode": mode,
            })
          ).status,
        ).toBe(200);
        const d = await doctor(h);
        const start = await credited(d.personId);
        await finishLesson(h, course, d.headers);
        expect(await gained(d.personId, start)).toEqual({ bre: 1 + 3, con: 1 });
        expect((await completionFacts(d.personId)).map((f) => f.mode)).toEqual([
          mode,
          mode,
        ]);
      },
    );

    it("025 EARS-7/8: the credit is published after the commit, and a completion that rolls back credits and publishes nothing", async () => {
      const course = await buildCourse(h);
      const d = await doctor(h);
      const start = await credited(d.personId);
      const published: { event: PointsCreditedEvent; committed: boolean }[] =
        [];
      const off = h.app
        .get(PointsEventsPublisher, { strict: false })
        .onCredited(async (event) => {
          if (event.personId !== d.personId) return;
          // Another connection sees the fact only once it is committed.
          const { rowCount } = await h.pool.query(
            "SELECT 1 FROM points_facts WHERE event_id = $1",
            [event.eventId],
          );
          published.push({ event, committed: rowCount === 1 });
        });
      const deps = h.app.get<LearningServerDeps>(LEARNING_DEPS, {
        strict: false,
      });
      const transaction = deps.transaction;
      try {
        // Everything but the passing submit.
        for (const positionSec of [30, 60]) {
          await call(h, "POST", "/me/learning/facts", d.headers, {
            eventId: `e2e-${course.videoId}-${d.personId}-${positionSec}`,
            stepId: course.videoId,
            source: "web",
            kind: "position",
            data: { positionSec },
          });
          h.advanceClock(30);
        }
        await call(h, "POST", "/me/learning/facts", d.headers, {
          eventId: `e2e-${course.downloadId}-${d.personId}`,
          stepId: course.downloadId,
          source: "web",
          kind: "opened",
          data: {},
        });
        const attempt = await call<{
          attemptId: string;
          questions: { id: string }[];
        }>(
          h,
          "POST",
          `/me/learning/tests/${course.testId}/attempts`,
          d.headers,
        );
        expect(attempt.status, JSON.stringify(attempt.body)).toBe(201);
        const submit = () =>
          call(
            h,
            "POST",
            `/me/learning/attempts/${attempt.body.attemptId}/submit`,
            d.headers,
            { answers: answersFor(course, attempt.body) },
          );

        deps.transaction = (fn) =>
          transaction(async (tx) => {
            await fn(tx);
            throw new Error("e2e: the commit fails");
          });
        expect((await submit()).status).toBe(500);
        expect(await lessonStatus(course, d.headers)).not.toBe("done");
        expect(await gained(d.personId, start)).toEqual({});
        expect(await completionFacts(d.personId)).toEqual([]);
        expect(published).toEqual([]);

        deps.transaction = transaction;
        expect((await submit()).status).toBe(200);
        expect(await lessonStatus(course, d.headers)).toBe("done");
        expect(published.map((p) => p.committed)).toEqual([true, true]);
        expect(published.map((p) => p.event.eventId).sort()).toEqual([
          `learning:lesson.completed:${d.personId}:${course.lessonId}`,
          `learning:module.completed:${d.personId}:${course.moduleId}`,
        ]);
      } finally {
        deps.transaction = transaction;
        off();
      }
    });
  },
);
