import { randomUUID } from "node:crypto";
import type { LearningServerDeps } from "@ds/learning/server";
import {
  LEARNING_LESSON_EVENT_REFUSALS,
  type DoctorEventCard,
  type DoctorEventsFeed,
  type EventLifecycleState,
  type EventParticipationFormat,
  type LearningCoursePath,
  type LearningLessonAdmin,
  type LearningLessonRead,
} from "@ds/schemas";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { LEARNING_DEPS } from "../../src/learning/learning.module.js";
import {
  SEED_EVENT_KINDS,
  eventClassificationSql,
  type TestEventAudience,
} from "../setup/event-classification.js";
import {
  admin,
  bootHarness,
  buildCourse,
  call,
  doctor,
  eventId as factId,
  setRules,
  type BuiltCourse,
  type Harness,
  type Problem,
} from "./harness.js";

// 024 V-30, V-31 (#4839) — events of a lesson: the staff's writes and the
// doctor's path and lesson reads, over the real AppModule and Postgres.

const HOUR = 60 * 60 * 1000;

interface EventInput {
  state?: EventLifecycleState;
  audience?: TestEventAudience;
  format?: EventParticipationFormat;
  kindId?: string;
  /** Hours from now; negative = started already. */
  startsInH?: number;
  durationMin?: number;
  cancelledFrom?: "draft" | "published";
  removed?: boolean;
  title?: string;
}

describe.skipIf(!process.env.DATABASE_URL)(
  "024 — events of a lesson (e2e)",
  () => {
    let h: Harness;

    beforeAll(async () => {
      h = await bootHarness();
    }, 120_000);

    // The events are on the doctor feed every suite of this database reads.
    const made: string[] = [];

    afterAll(async () => {
      if (h) {
        await h.pool.query(
          "DELETE FROM learning_lesson_events WHERE event_id = ANY($1)",
          [made],
        );
        await h.pool.query("DELETE FROM events WHERE id = ANY($1)", [made]);
      }
      await h?.close();
    });

    async function makeEvent(e: EventInput = {}): Promise<string> {
      const id = randomUUID();
      made.push(id);
      const state = e.state ?? "published";
      const cancelledFrom =
        state === "cancelled" ? (e.cancelledFrom ?? "published") : null;
      await h.pool.query(
        `INSERT INTO events
           (id, slug, title, school, starts_at, duration_min, state,
            participation_format, cancelled_from, cancellation_reason,
            record_status, deleted_at, kind_id, audience)
         VALUES ($1,$2,$3,'Школа',$4,$5,$6,$7,$8,$9,$10,$11,
                 ${eventClassificationSql(e.audience ?? "doctors", e.kindId)})`,
        [
          id,
          `lesson-event-${id}`,
          e.title ?? `Событие ${id.slice(0, 8)}`,
          new Date(Date.now() + (e.startsInH ?? 24) * HOUR),
          e.durationMin ?? 60,
          state,
          e.format ?? "online",
          cancelledFrom,
          cancelledFrom ? "other" : null,
          e.removed ? "retired" : "active",
          e.removed ? new Date() : null,
        ],
      );
      return id;
    }

    const lessonOf = (lessonId: string) =>
      admin<LearningLessonAdmin>(h, "GET", `/lessons/${lessonId}`);

    async function add(
      lessonId: string,
      eventId: string,
      extra: Record<string, unknown> = {},
    ) {
      const { etag } = await lessonOf(lessonId);
      return admin<LearningLessonAdmin & Problem>(
        h,
        "POST",
        `/lessons/${lessonId}/events`,
        { payload: { eventId, ...extra }, ifMatch: etag! },
      );
    }

    async function added(lessonId: string, eventId: string): Promise<string> {
      const res = await add(lessonId, eventId);
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      return res.body.events.find((e) => e.event.id === eventId)!.id;
    }

    async function auditCount(
      lessonEventIds: string[],
    ): Promise<Record<string, number>> {
      const { rows } = await h.pool.query<{ event_type: string; n: number }>(
        `SELECT event_type, count(*)::int AS n FROM audit_ledger
         WHERE event_type LIKE 'data.learning_lesson_events.%'
           AND metadata -> 'pk' ->> 'id' = ANY($1) GROUP BY 1`,
        [lessonEventIds],
      );
      return Object.fromEntries(
        rows.map((r) => [r.event_type.split(".").at(-1)!, r.n]),
      );
    }

    describe("V-30 — the staff's writes", () => {
      it("EARS-57: an event of every accepted state, kind and format is added last, and the admin read says whether doctors see it", async () => {
        const c = await buildCourse(h, { publish: false });
        const inputs: EventInput[] = [
          { state: "draft" },
          { state: "published", kindId: SEED_EVENT_KINDS.efir.id },
          { state: "live", format: "hybrid" },
          { state: "ended", format: "offline" },
          { state: "in_archive", kindId: SEED_EVENT_KINDS.kongress.id },
        ];
        const ids: string[] = [];
        for (const input of inputs) {
          const id = await makeEvent(input);
          ids.push(id);
          await added(c.lessonId, id);
        }
        const { body } = await lessonOf(c.lessonId);
        expect(body.events.map((e) => e.event.id)).toEqual(ids);
        expect(body.events.map((e) => e.position)).toEqual([1, 2, 3, 4, 5]);
        expect(body.events.map((e) => e.hiddenReason)).toEqual([
          "draft",
          null,
          null,
          null,
          null,
        ]);
        expect(body.events[3]).toMatchObject({
          participation: "optional",
          event: { state: "ended", format: "offline", durationMin: 60 },
        });
        expect(body.events[4]!.event.kind.slug).toBe("kongress");
        // EARS-56 — an event is no step: the lesson's own figures stay.
        expect(body.steps).toHaveLength(3);
        expect(body.durationMin).toBe(6);
      });

      it("EARS-57: an event for experts, hidden, cancelled, removed, unknown or already in the lesson is refused on the field with its reason, nothing changed", async () => {
        const c = await buildCourse(h, { publish: false });
        const standing = await makeEvent();
        await added(c.lessonId, standing);
        const before = await lessonOf(c.lessonId);
        const R = LEARNING_LESSON_EVENT_REFUSALS;
        const cases: [string, string][] = [
          [await makeEvent({ audience: "experts" }), R.expertsOnly],
          [await makeEvent({ state: "hidden" }), R.hidden],
          [await makeEvent({ state: "cancelled" }), R.cancelled],
          [await makeEvent({ removed: true }), R.removed],
          // The weightier reason wins: a removed one is gone for everybody.
          [await makeEvent({ removed: true, audience: "experts" }), R.removed],
          [randomUUID(), R.unknown],
          [standing, R.alreadyInLesson],
        ];
        for (const [eventId, message] of cases) {
          const res = await add(c.lessonId, eventId);
          expect(res.status, message).toBe(400);
          expect(res.body.errors).toEqual([{ path: "eventId", message }]);
        }
        const after = await lessonOf(c.lessonId);
        expect(after.etag).toBe(before.etag);
        expect(after.body).toEqual(before.body);
      });

      it("EARS-62: an event is added as required, last; without the setting it is optional; an optional substitute is refused", async () => {
        const c = await buildCourse(h, { publish: false });
        const optional = await added(c.lessonId, await makeEvent());
        const event = await makeEvent();
        const res = await add(c.lessonId, event, { participation: "required" });
        expect(res.status, JSON.stringify(res.body)).toBe(201);
        expect(
          res.body.events.map((e) => [
            e.position,
            e.participation,
            e.substituteForId,
            e.needsAction,
          ]),
        ).toEqual([
          [1, "optional", null, null],
          [2, "required", null, null],
        ]);
        const refused = await add(c.lessonId, await makeEvent(), {
          participation: "optional",
          substituteForId: res.body.events[1]!.id,
        });
        expect(refused.status).toBe(400);
        expect(refused.body.errors?.[0]?.path).toBe("participation");
        // EARS-65 — one row changes, and leaves its own 010 row.
        const { etag } = await lessonOf(c.lessonId);
        const made = await admin<LearningLessonAdmin>(
          h,
          "PATCH",
          `/lesson-events/${optional}`,
          { payload: { participation: "required" }, ifMatch: etag! },
        );
        expect(made.status, JSON.stringify(made.body)).toBe(200);
        expect(made.body.events.map((e) => e.participation)).toEqual([
          "required",
          "required",
        ]);
        expect(await auditCount([optional])).toEqual({ insert: 1, update: 1 });
      });

      it("EARS-61: on a published lesson events are added, reordered and removed at once, with audit rows for the rows they change, no rule change and no status moved, while a step write is refused", async () => {
        const c = await buildCourse(h);
        const doc = await doctor(h);
        const fact = await call(h, "POST", "/me/learning/facts", doc.headers, {
          eventId: factId(),
          stepId: c.videoId,
          source: "web",
          kind: "position",
          data: { positionSec: 30 },
        });
        expect(fact.status, JSON.stringify(fact.body)).toBeLessThan(300);
        const statuses = async () =>
          (
            await h.pool.query(
              "SELECT * FROM learning_node_status WHERE person_id = $1 ORDER BY 1, 2, 3",
              [doc.personId],
            )
          ).rows;
        const pathOf = async () =>
          (
            await call<LearningCoursePath>(
              h,
              "GET",
              `/learning/courses/${c.courseSlug}/path`,
              doc.headers,
            )
          ).body.modules[0]!.lessons[0]!;
        const before = { statuses: await statuses(), lesson: await pathOf() };

        const [a, b, d] = [
          await added(c.lessonId, await makeEvent()),
          await added(c.lessonId, await makeEvent()),
          await added(c.lessonId, await makeEvent()),
        ];
        expect((await pathOf()).events.map((e) => e.id)).toEqual([a, b, d]);
        expect(await auditCount([a, b, d])).toEqual({ insert: 3 });

        // Two rows change places; the third keeps its own and leaves no row.
        const lesson = await lessonOf(c.lessonId);
        const reordered = await admin<LearningLessonAdmin>(
          h,
          "PUT",
          `/lessons/${c.lessonId}/event-order`,
          {
            payload: { lessonEventIds: [b, a, d] },
            ifMatch: lesson.etag!,
          },
        );
        expect(reordered.status, JSON.stringify(reordered.body)).toBe(200);
        expect(reordered.body.events.map((e) => e.id)).toEqual([b, a, d]);
        expect((await pathOf()).events.map((e) => e.id)).toEqual([b, a, d]);
        expect(await auditCount([a, b, d])).toEqual({ insert: 3, update: 2 });

        const removed = await admin<LearningLessonAdmin>(
          h,
          "DELETE",
          `/lesson-events/${a}`,
          { ifMatch: reordered.etag! },
        );
        expect(removed.status, JSON.stringify(removed.body)).toBe(200);
        expect(removed.body.events.map((e) => e.id)).toEqual([b, d]);
        expect(await auditCount([a, b, d])).toEqual({
          insert: 3,
          update: 2,
          delete: 1,
        });
        // The next one still goes last over the gap the removal left.
        const last = await added(c.lessonId, await makeEvent());
        expect((await pathOf()).events.map((e) => e.id)).toEqual([b, d, last]);

        const after = await pathOf();
        expect({ ...after, events: [] }).toEqual({
          ...before.lesson,
          events: [],
        });
        expect(await statuses()).toEqual(before.statuses);
        const changes = await h.pool.query(
          "SELECT 1 FROM learning_rule_changes WHERE scope_id = ANY($1)",
          [[c.schoolId, c.courseId, c.moduleId, c.lessonId]],
        );
        expect(changes.rows).toEqual([]);

        const now = await lessonOf(c.lessonId);
        const step = await admin<Problem>(
          h,
          "PUT",
          `/lessons/${c.lessonId}/step-order`,
          {
            payload: { stepIds: [c.testId, c.downloadId, c.videoId] },
            ifMatch: now.etag!,
          },
        );
        expect(step.status).toBe(409);
        expect(step.body.errorCode).toBe("INVALID_TRANSITION");
      });

      it("EARS-61: every write needs the lesson's current version and an idempotency key, and a repeat with the same key adds nothing", async () => {
        const c = await buildCourse(h, { publish: false });
        const first = await lessonOf(c.lessonId);
        const eventId = await makeEvent();
        const url = `/lessons/${c.lessonId}/events`;
        const key = randomUUID();
        const send = (opts: Parameters<typeof admin>[3]) =>
          admin<LearningLessonAdmin & Problem>(h, "POST", url, {
            payload: { eventId },
            ...opts,
          });
        expect((await send({})).status).toBe(428);
        expect(
          (await send({ ifMatch: first.etag!, key: null })).status,
        ).toBeGreaterThanOrEqual(400);
        const one = await send({ ifMatch: first.etag!, key });
        expect(one.status, JSON.stringify(one.body)).toBe(201);
        const again = await send({ ifMatch: first.etag!, key });
        expect(again.status).toBe(201);
        expect(again.body).toEqual(one.body);

        const id = one.body.events[0]!.id;
        for (const stale of [
          await admin<Problem>(h, "POST", url, {
            payload: { eventId: await makeEvent() },
            ifMatch: first.etag!,
          }),
          await admin<Problem>(h, "PUT", `/lessons/${c.lessonId}/event-order`, {
            payload: { lessonEventIds: [id] },
            ifMatch: first.etag!,
          }),
          await admin<Problem>(h, "DELETE", `/lesson-events/${id}`, {
            ifMatch: first.etag!,
          }),
        ]) {
          expect(stale.status).toBe(412);
          expect(stale.body.errorCode).toBe("PRECONDITION_FAILED");
        }
        const after = await lessonOf(c.lessonId);
        expect(after.body.events.map((e) => e.id)).toEqual([id]);
        expect(after.etag).toBe(one.etag);
      });

      it("EARS-61: a reorder names every event of the lesson exactly once; an unknown relation is not found", async () => {
        const c = await buildCourse(h, { publish: false, lessons: 2 });
        const a = await added(c.lessonId, await makeEvent());
        const b = await added(c.lessonId, await makeEvent());
        const other = await added(c.lessons[1]!.lessonId, await makeEvent());
        const { etag } = await lessonOf(c.lessonId);
        for (const lessonEventIds of [[a], [a, a], [a, other], [a, b, other]]) {
          const res = await admin<Problem>(
            h,
            "PUT",
            `/lessons/${c.lessonId}/event-order`,
            { payload: { lessonEventIds }, ifMatch: etag! },
          );
          expect(res.status).toBe(400);
          expect(res.body.errors?.[0]?.path).toBe("lessonEventIds");
        }
        const missing = await admin(
          h,
          "DELETE",
          `/lesson-events/${randomUUID()}`,
          { ifMatch: etag! },
        );
        expect(missing.status).toBe(404);
      });

      it("EARS-4: a lesson with events and no step is refused at publish", async () => {
        const c = await buildCourse(h, { publish: false });
        const lesson = await admin<{ id: string }>(h, "POST", "/lessons", {
          payload: {
            moduleId: c.moduleId,
            projectId: c.f.projectId,
            title: "Только событие",
          },
        });
        await added(lesson.body.id, await makeEvent());
        const { etag } = await lessonOf(lesson.body.id);
        const res = await admin<Problem>(
          h,
          "POST",
          `/lessons/${lesson.body.id}/publish`,
          { ifMatch: etag! },
        );
        expect(res.status).toBe(409);
        expect(res.body.errorCode).toBe("PUBLISH_REQUIREMENTS_NOT_MET");
      });

      it("EARS-56: one event stands in several lessons; a later change of it keeps its place and shows the staff the reason", async () => {
        const c = await buildCourse(h, { publish: false, lessons: 2 });
        const eventId = await makeEvent();
        for (const l of c.lessons) await added(l.lessonId, eventId);
        const reason = async () =>
          (await lessonOf(c.lessonId)).body.events[0]!.hiddenReason;
        const set = (sql: string) =>
          h.pool.query(`UPDATE events SET ${sql} WHERE id = $1`, [eventId]);
        await set("state = 'hidden'");
        expect(await reason()).toBe("hidden");
        await set(
          "state = 'cancelled', cancelled_from = 'published', cancellation_reason = 'other'",
        );
        expect(await reason()).toBeNull();
        await set("cancelled_from = 'draft'");
        expect(await reason()).toBe("cancelled-before-publication");
        await set("audience = 'experts'");
        expect(await reason()).toBe("experts-only");
        await set("record_status = 'retired', deleted_at = now()");
        expect(await reason()).toBe("removed");
      });
    });

    describe("V-31 — the path and lesson reads", () => {
      const path = async (c: BuiltCourse, headers?: Record<string, string>) => {
        const res = await call<LearningCoursePath>(
          h,
          "GET",
          `/learning/courses/${c.courseSlug}/path`,
          headers,
        );
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        return res.body;
      };
      const lesson = async (
        lessonId: string,
        headers?: Record<string, string>,
      ) =>
        call<LearningLessonRead>(
          h,
          "GET",
          `/learning/lessons/${lessonId}`,
          headers,
        );
      const feedCard = async (
        q: string,
        tense: "upcoming" | "past",
      ): Promise<DoctorEventCard> => {
        const res = await call<DoctorEventsFeed>(
          h,
          "GET",
          `/storefront/doctor/events?specialty=all&tense=${tense}&q=${encodeURIComponent(q)}`,
        );
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        return res.body.days[0]!.items[0]!;
      };

      it("EARS-58: the path and the lesson carry the events in the staff's order beside unchanged steps, with the feed's own card", async () => {
        const c = await buildCourse(h);
        const doc = await doctor(h);
        const before = {
          path: await path(c, doc.headers),
          lesson: (await lesson(c.lessonId, doc.headers)).body,
        };
        expect(before.path.modules[0]!.lessons[0]!.events).toEqual([]);
        expect(before.lesson.events).toEqual([]);

        const tag = randomUUID();
        const past = await makeEvent({
          state: "ended",
          startsInH: -48,
          format: "offline",
          title: `Прошло ${tag}`,
        });
        const soon = await makeEvent({ title: `Скоро ${tag}` });
        const rel = [
          await added(c.lessonId, soon),
          await added(c.lessonId, past),
        ];
        const cards = [
          await feedCard(`Скоро ${tag}`, "upcoming"),
          await feedCard(`Прошло ${tag}`, "past"),
        ];
        const expected = cards.map((card, i) => ({
          id: rel[i],
          participation: "optional",
          card,
        }));

        const after = {
          path: await path(c, doc.headers),
          lesson: (await lesson(c.lessonId, doc.headers)).body,
        };
        expect(after.path.modules[0]!.lessons[0]!.events).toEqual(expected);
        expect(after.lesson.events).toEqual(expected);
        after.path.modules[0]!.lessons[0]!.events = [];
        expect(after.path).toEqual(before.path);
        expect({ ...after.lesson, events: [] }).toEqual(before.lesson);

        // A guest gets the same list.
        expect((await path(c)).modules[0]!.lessons[0]!.events).toEqual(
          expected,
        );
        expect((await lesson(c.lessonId)).body.events).toEqual(expected);
      });

      it("EARS-58: a passed event has the past card, a published one past both bounds included; the event row stays", async () => {
        const c = await buildCourse(h);
        const cases: [EventInput, DoctorEventCard["state"]][] = [
          [{ state: "ended", startsInH: -2 }, "recorded"],
          [{ state: "in_archive", startsInH: -900 }, "recorded"],
          [{ state: "published", startsInH: -7 }, "recorded"],
          [{ state: "published", startsInH: -5 }, "normal"],
          [{ state: "published", startsInH: -7, durationMin: 480 }, "normal"],
          [{ state: "cancelled", startsInH: -48 }, "cancelled"],
        ];
        const ids: string[] = [];
        for (const [input] of cases) {
          // A cancelled event cannot be picked: it is cancelled after.
          const id = await makeEvent(
            input.state === "cancelled"
              ? { ...input, state: "published" }
              : input,
          );
          ids.push(id);
          await added(c.lessonId, id);
          if (input.state === "cancelled")
            await h.pool.query(
              "UPDATE events SET state = 'cancelled', cancelled_from = 'published', cancellation_reason = 'other' WHERE id = $1",
              [id],
            );
        }
        const live = await makeEvent({ state: "live", startsInH: -48 });
        await added(c.lessonId, live);
        const rows = async () =>
          (
            await h.pool.query(
              "SELECT id, state, updated_at FROM events WHERE id = ANY($1) ORDER BY id",
              [[...ids, live]],
            )
          ).rows;
        const stored = await rows();
        const { events } = (await lesson(c.lessonId)).body;
        expect(events.map((e) => e.card.state)).toEqual([
          ...cases.map(([, state]) => state),
          "live",
        ]);
        // «Прошло · без записи» — a past card with the projection's own answer.
        expect(events[2]!.card.recording).toEqual(events[0]!.card.recording);
        expect(events[2]!.card.recording).toBeDefined();
        expect(events[3]!.card.recording).toBeUndefined();
        expect(await rows()).toEqual(stored);
      });

      it("EARS-58: a draft, cancelled as a draft, hidden, removed or experts' event is absent from both reads", async () => {
        const c = await buildCourse(h);
        const shown = await makeEvent();
        const changes = [
          null,
          "state = 'cancelled', cancelled_from = 'draft', cancellation_reason = 'other'",
          "state = 'hidden'",
          "record_status = 'retired', deleted_at = now()",
          "audience = 'experts'",
        ];
        for (const set of changes) {
          const id = await makeEvent({ state: set ? "published" : "draft" });
          await added(c.lessonId, id);
          if (set)
            await h.pool.query(`UPDATE events SET ${set} WHERE id = $1`, [id]);
        }
        const rel = await added(c.lessonId, shown);
        const read = (await lesson(c.lessonId)).body;
        expect(read.events.map((e) => e.id)).toEqual([rel]);
        expect(
          (await path(c)).modules[0]!.lessons[0]!.events.map((e) => e.id),
        ).toEqual([rel]);
      });

      it("EARS-58: a locked lesson keeps its events; a hidden locked and an unpublished lesson take theirs away; one card read serves the course", async () => {
        const c = await buildCourse(h, { lessons: 2 });
        const second = c.lessons[1]!.lessonId;
        const ids: string[] = [];
        for (const l of c.lessons)
          for (let i = 0; i < 3; i += 1) {
            const id = await makeEvent();
            ids.push(id);
            await added(l.lessonId, id);
          }
        const port = h.app.get<LearningServerDeps>(LEARNING_DEPS).eventCards;
        const spy = vi.spyOn(port, "cardsByIds");
        try {
          const lessons = (await path(c)).modules[0]!.lessons;
          expect(lessons[1]!.state.status).toBe("locked");
          expect(lessons.map((l) => l.events.length)).toEqual([3, 3]);
          expect(spy).toHaveBeenCalledTimes(1);
          expect([...spy.mock.calls[0]![0]].sort()).toEqual([...ids].sort());

          const hide = await setRules(h, "course", c.courseId, {
            lockedVisibility: "hidden",
          });
          expect(hide.status, JSON.stringify(hide.body)).toBe(200);
          spy.mockClear();
          const left = (await path(c)).modules[0]!.lessons;
          expect(left.map((l) => l.id)).toEqual([c.lessonId]);
          expect(spy.mock.calls[0]![0]).toHaveLength(3);
          expect((await lesson(second)).status).toBe(404);
        } finally {
          spy.mockRestore();
        }
        const { etag } = await lessonOf(second);
        await admin(h, "POST", `/lessons/${second}/unpublish`, {
          ifMatch: etag!,
        });
        expect(
          (await path(c)).modules[0]!.lessons.flatMap((l) => l.events),
        ).toHaveLength(3);
      });
    });
  },
);
