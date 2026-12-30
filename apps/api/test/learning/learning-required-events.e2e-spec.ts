import { randomUUID } from "node:crypto";
import {
  LearningAdminService,
  LearningAttendanceProducer,
  resumeRuleChanges,
  type LearningServerDeps,
} from "@ds/learning/server";
import {
  LEARNING_LESSON_EVENT_REFUSALS as REFUSED,
  type EventLifecycleState,
  type LearningCoursePath,
  type LearningLessonAdmin,
  type LearningLessonEvent,
  type LearningRuleChangePreview,
} from "@ds/schemas";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { EventsService } from "../../src/events/events.service.js";
import { LEARNING_DEPS } from "../../src/learning/learning.module.js";
import { PointsEngine } from "../../src/points/engine/points-engine.service.js";
import { RegistrationRepository } from "../../src/registration/registration.repository.js";
import { ROOM_HEARTBEAT_INTERVAL_SECONDS } from "../../src/room/room.tokens.js";
import { adminHeaders } from "../setup/admin-session.js";
import { eventClassificationSql } from "../setup/event-classification.js";
import { deleteEventFixture } from "../setup/fixture-cleanup.js";
import {
  admin,
  beatFor,
  bootHarness,
  buildCourse,
  call,
  DEVICE,
  doctor,
  eventId,
  finishLesson,
  publish,
  ruleChangesSettled,
  setRules,
  staffSession,
  type BuiltCourse,
  type Harness,
  type Problem,
} from "./harness.js";

// 024 EARS-62, EARS-63, EARS-65 (V-35, #4880) — required events of a course over
// real attendance: what meets a requirement, who may change one and how, and the
// change against attendance recorded meanwhile.

const DAY = "2026-12-01";
const EVENT_MIN = 100;
const CANCELLED =
  "state = 'cancelled', cancelled_from = 'published', cancellation_reason = 'other'";

type Doctor = Awaited<ReturnType<typeof doctor>>;
type Lesson = LearningLessonAdmin & Problem;
interface Setting {
  participation?: "optional" | "required";
  substituteForId?: string | null;
  earnedProgress?: "keep" | "require-again";
}

describe.skipIf(!process.env.DATABASE_URL || !process.env.IDP_ISSUER)(
  "024 learning — required events (e2e)",
  () => {
    let h: Harness;
    let events: EventsService;
    let marks: RegistrationRepository;
    let deps: LearningServerDeps;
    /** Holds `platform_admin` alone, and `learning_rules_editor` alone. */
    let courseEditor: string;
    let rulesEditor: string;

    beforeAll(async () => {
      h = await bootHarness();
      events = h.app.get(EventsService, { strict: false });
      marks = h.app.get(RegistrationRepository, { strict: false });
      deps = h.app.get<LearningServerDeps>(LEARNING_DEPS, { strict: false });
      courseEditor = await staffSession(h, ["platform_admin"]);
      rulesEditor = await staffSession(h, ["learning_rules_editor"]);
    }, 120_000);

    const made: string[] = [];

    afterAll(async () => {
      if (h) {
        await h.pool.query(
          "UPDATE learning_lesson_events SET substitute_for_id = NULL WHERE event_id = ANY($1)",
          [made],
        );
        await h.pool.query(
          "DELETE FROM learning_lesson_events WHERE event_id = ANY($1)",
          [made],
        );
        await h.pool.query(
          "UPDATE events SET replacement_event_id = NULL WHERE id = ANY($1)",
          [made],
        );
        for (const id of made) await deleteEventFixture(h.pool, id);
      }
      await h?.close();
    });

    // ── events and attendance ───────────────────────────────────────────────

    async function seedEvent(
      state: EventLifecycleState = "published",
      startsInH = 24,
      id: string = randomUUID(),
    ): Promise<string> {
      made.push(id);
      await h.pool.query(
        `INSERT INTO events (id, slug, title, school, starts_at, duration_min, state, participation_format, kind_id, audience)
         VALUES ($1, $2, 'Обязательное событие', 'Школа', now() + make_interval(hours => $3), $4, $5, 'hybrid', ${eventClassificationSql("doctors")})`,
        [id, `required-${id}`, startsInH, EVENT_MIN, state],
      );
      return id;
    }
    const setEvent = (id: string, set: string) =>
      h.pool.query(`UPDATE events SET ${set} WHERE id = $1`, [id]);

    /** The staff cancel an event and copy it as its replacement, which goes public. */
    async function replaced(id: string): Promise<string> {
      await setEvent(id, CANCELLED);
      const { rows } = await h.pool.query<{ version: number }>(
        "SELECT version FROM events WHERE id = $1",
        [id],
      );
      const copy = await events.copy(
        id,
        {
          startsAt: new Date(Date.now() + 48 * 3_600_000).toISOString(),
          asReplacement: true,
        },
        null,
        undefined,
        rows[0]!.version,
      );
      made.push(copy!.id);
      await setEvent(copy!.id, "state = 'published'");
      return copy!.id;
    }

    async function register(d: Doctor, event: string): Promise<string> {
      const { rows } = await h.pool.query<{ id: string }>(
        "INSERT INTO registrations (user_id, event_id) VALUES ($1, $2) RETURNING id",
        [d.personId, event],
      );
      return rows[0]!.id;
    }
    async function attend(d: Doctor, event: string): Promise<string> {
      const reg = await register(d, event);
      await marks.setAttendance(event, reg, DAY, true);
      return reg;
    }
    /** Presence in the room, of a doctor signed up for the event. */
    const beat = async (d: Doctor, event: string, percent: number) => {
      await register(d, event);
      await beatFor(h, {
        personId: d.personId,
        event,
        percent,
        minutes: EVENT_MIN,
        seconds: h.app.get<number>(ROOM_HEARTBEAT_INTERVAL_SECONDS, {
          strict: false,
        }),
      });
    };

    // ── the staff's writes ──────────────────────────────────────────────────

    const lessonOf = (lessonId: string) =>
      admin<LearningLessonAdmin>(h, "GET", `/lessons/${lessonId}`);

    async function add(
      lessonId: string,
      eventId: string,
      setting: Setting = {},
      sid?: string,
    ) {
      return admin<Lesson>(h, "POST", `/lessons/${lessonId}/events`, {
        payload: { eventId, participation: "required", ...setting },
        ifMatch: (await lessonOf(lessonId)).etag!,
        sid,
      });
    }
    async function added(
      lessonId: string,
      eventId: string,
      setting: Setting = {},
    ): Promise<string> {
      const res = await add(lessonId, eventId, setting);
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      return res.body.events.find((e) => e.event.id === eventId)!.id;
    }
    const set = async (
      lessonId: string,
      id: string,
      setting: Setting,
      sid?: string,
    ) =>
      admin<Lesson>(h, "PATCH", `/lesson-events/${id}`, {
        payload: setting,
        ifMatch: (await lessonOf(lessonId)).etag!,
        sid,
      });
    const remove = async (
      lessonId: string,
      id: string,
      sid?: string,
      query = "",
    ) =>
      admin<Lesson>(h, "DELETE", `/lesson-events/${id}${query}`, {
        ifMatch: (await lessonOf(lessonId)).etag!,
        sid,
      });
    async function previewed(
      lessonId: string,
      change: Record<string, unknown>,
    ): Promise<LearningRuleChangePreview> {
      const r = await admin<LearningRuleChangePreview>(
        h,
        "POST",
        `/lessons/${lessonId}/events/preview`,
        { payload: change },
      );
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      return r.body;
    }
    async function setLessonState(
      lessonId: string,
      verb: "publish" | "unpublish",
      sid?: string,
    ): Promise<void> {
      const r = await admin(h, "POST", `/lessons/${lessonId}/${verb}`, {
        ifMatch: (await lessonOf(lessonId)).etag!,
        sid,
      });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
    }
    /** What an edit of a published lesson is for: a step added to it WHILE it is unpublished. */
    async function addStep(lessonId: string): Promise<string> {
      const step = await admin<{ id: string }>(h, "POST", "/steps", {
        payload: {
          lessonId,
          type: "video",
          title: "Дополнение",
          durationMin: 1,
          payload: { durationSec: 60 },
        },
      });
      expect(step.status, JSON.stringify(step.body)).toBe(201);
      const source = await admin(h, "PUT", `/steps/${step.body.id}/source`, {
        payload: { provider: "youtube", embedRef: "dQw4w9WgXcQ" },
        ifMatch: step.etag!,
      });
      expect(source.status, JSON.stringify(source.body)).toBe(200);
      return step.body.id;
    }
    async function removeStep(stepId: string): Promise<void> {
      const { rows } = await h.pool.query<{ version: number }>(
        "SELECT version FROM learning_steps WHERE id = $1",
        [stepId],
      );
      const r = await admin(h, "DELETE", `/steps/${stepId}`, {
        ifMatch: `"${rows[0]!.version}"`,
      });
      expect(r.status, JSON.stringify(r.body)).toBeLessThan(300);
    }
    async function setClub(c: BuiltCourse, clubEventId: string): Promise<void> {
      const course = await admin<{
        modules: { id: string; version: number }[];
      }>(h, "GET", `/courses/${c.courseId}`);
      const r = await admin(h, "PATCH", `/modules/${c.moduleId}`, {
        payload: { clubEventId },
        ifMatch: `W/"${course.body.modules[0]!.version}"`,
      });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
    }
    const settled = (c: BuiltCourse) => ruleChangesSettled(h, c.courseId);

    // ── what the doctor and the database hold ───────────────────────────────

    const status = async (d: Doctor, itemId: string) =>
      (
        await h.pool.query<{ status: string }>(
          "SELECT status FROM learning_node_status WHERE person_id = $1 AND item_id = $2",
          [d.personId, itemId],
        )
      ).rows[0]?.status;
    const factsOf = async (d: Doctor, kind: string) =>
      (
        await h.pool.query<{ item_ref: string; id: string }>(
          "SELECT id, item_ref FROM learning_facts WHERE person_id = $1 AND kind = $2 ORDER BY recorded_at",
          [d.personId, kind],
        )
      ).rows;
    const kept = async (d: Doctor) =>
      (await factsOf(d, "completion-kept")).map((f) => f.item_ref).sort();
    const ruleChanges = async (c: BuiltCourse) =>
      (
        await h.pool.query<{
          subject: string;
          scope_kind: string;
          earned_progress: string;
          recomputed_at: Date | null;
          before: { requiredEvents: { eventId: string }[] };
          after: { requiredEvents: { eventId: string }[] };
        }>(
          "SELECT * FROM learning_rule_changes WHERE scope_id = $1 ORDER BY at",
          [c.courseId],
        )
      ).rows;
    async function pathOf(
      c: BuiltCourse,
      d?: Doctor,
    ): Promise<LearningCoursePath> {
      const r = await call<LearningCoursePath>(
        h,
        "GET",
        `/learning/courses/${c.courseSlug}/path`,
        d?.headers,
      );
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      return r.body;
    }
    async function marksOf(
      c: BuiltCourse,
      d?: Doctor,
    ): Promise<Record<string, Partial<LearningLessonEvent>>> {
      const { events: list } = (await pathOf(c, d)).modules[0]!.lessons[0]!;
      return Object.fromEntries(
        list.map(({ id, card: _card, ...rest }) => [id, rest]),
      );
    }

    async function finisher(c: BuiltCourse): Promise<Doctor> {
      const d = await doctor(h);
      for (const l of c.lessons) await finishLesson(h, l, d.headers);
      return d;
    }

    /** Waits until `task` settled or a backend waits for an advisory lock; says which. */
    async function settledOrBlocked(
      task: Promise<unknown>,
    ): Promise<"settled" | "blocked"> {
      let done = false;
      void task.then(
        () => (done = true),
        () => (done = true),
      );
      const deadline = Date.now() + 10_000;
      while (Date.now() < deadline) {
        if (done) return "settled";
        const { rows } = await h.pool.query(
          `SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND NOT granted
             AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`,
        );
        if (rows.length > 0) return "blocked";
        await new Promise((r) => setTimeout(r, 50));
      }
      throw new Error("neither settled nor blocked");
    }

    /** Runs a write WHILE an attendance writer holds the event: it waits for it. */
    async function waitsFor<T>(
      event: string,
      run: () => Promise<T>,
      whileWaiting: () => void = () => {},
    ): Promise<T> {
      const client = await h.pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(
          "SELECT pg_advisory_xact_lock_shared(hashtext($1))",
          [`learning:event:${event}`],
        );
        const task = run();
        expect(await settledOrBlocked(task)).toBe("blocked");
        whileWaiting();
        await client.query("COMMIT");
        return await task;
      } finally {
        await client.query("ROLLBACK");
        client.release();
      }
    }

    // ── EARS-62, EARS-63 — what meets a requirement ─────────────────────────

    it("024 EARS-62: a required event holds the course alone; attendance recorded later completes it, a withdrawn mark turns it back, and none of it reaches 025", async () => {
      const c = await buildCourse(h);
      const event = await seedEvent();
      await added(c.lessonId, event);
      await settled(c);
      const d = await finisher(c);
      expect(await status(d, c.lessonId)).toBe("done");
      expect(await status(d, c.moduleId)).toBe("done");
      expect(await status(d, c.courseId)).not.toBe("done");

      const reg = await register(d, event);
      expect(await status(d, c.courseId)).not.toBe("done");
      const points = async () =>
        (
          await h.pool.query(
            "SELECT 1 FROM points_facts WHERE person_id = $1",
            [d.personId],
          )
        ).rows.length;
      const before = await points();
      await marks.setAttendance(event, reg, DAY, true);
      expect(await status(d, c.courseId)).toBe("done");
      const [fact] = await factsOf(d, "event-attended");
      const { rows } = await h.pool.query(
        "SELECT cause_kind, cause_id FROM learning_node_status WHERE person_id = $1 AND item_id = $2",
        [d.personId, c.courseId],
      );
      expect(rows).toEqual([{ cause_kind: "fact", cause_id: fact!.id }]);

      await marks.setAttendance(event, reg, DAY, false);
      expect(await status(d, c.courseId)).not.toBe("done");
      expect(await status(d, c.moduleId)).toBe("done");
      expect(await points()).toBe(before);
    });

    it("024 EARS-63: participation older than the requirement meets it; attending starts nobody on the course", async () => {
      const c = await buildCourse(h);
      const event = await seedEvent();
      const [d, stranger] = [await finisher(c), await doctor(h)];
      await attend(d, event);
      expect(
        await previewed(c.lessonId, {
          change: "add",
          eventId: event,
          participation: "required",
        }),
      ).toEqual({ affectedDoctors: 0, toDone: 0, toNotDone: 0 });
      await added(c.lessonId, event, { earnedProgress: "require-again" });
      await settled(c);
      expect(await status(d, c.courseId)).toBe("done");
      expect(await kept(d)).toEqual([]);

      await attend(stranger, event);
      expect(await status(stranger, c.courseId)).toBeUndefined();
      // The participation is there once they learn.
      await finishLesson(h, c, stranger.headers);
      expect(await status(stranger, c.courseId)).toBe("done");
    });

    it("024 EARS-63: an online share below the module's `club.onlinePresenceShare` does not count; lowering it completes the course with no new fact", async () => {
      const c = await buildCourse(h);
      const event = await seedEvent("live", -2);
      await added(c.lessonId, event);
      await settled(c);
      const [less, enough] = [await finisher(c), await finisher(c)];
      await beat(less, event, 60);
      await beat(enough, event, 75);
      await events.closeRoom(event, null);
      expect(await status(less, c.courseId)).not.toBe("done");
      expect(await status(enough, c.courseId)).toBe("done");
      const facts = await factsOf(less, "event-attended");
      expect(facts).toHaveLength(1);

      const saved = await setRules(h, "module", c.moduleId, {
        "club.onlinePresenceShare": 50,
      });
      expect(saved.status, JSON.stringify(saved.body)).toBe(200);
      await ruleChangesSettled(h, c.moduleId);
      expect(await status(less, c.courseId)).toBe("done");
      expect(await factsOf(less, "event-attended")).toEqual(facts);
    });

    it("024 EARS-63: every event ever marked as a replacement counts, the first after a second one took its place and the replacement of a replacement", async () => {
      const c = await buildCourse(h);
      const event = await seedEvent();
      const row = await added(c.lessonId, event);
      await settled(c);
      const first = await replaced(event);
      const second = await replaced(event);
      const third = await replaced(second);
      for (const id of [first, second, third]) {
        const d = await finisher(c);
        expect(await status(d, c.courseId)).not.toBe("done");
        await attend(d, id);
        expect(await status(d, c.courseId)).toBe("done");
        // By its own replacement: the event's entry reads as attended.
        expect((await marksOf(c, d))[row]!.attendance).toBe("recorded");
      }
      const other = await finisher(c);
      await attend(other, await seedEvent());
      expect(await status(other, c.courseId)).not.toBe("done");
    });

    // ── EARS-65 — a change of what the course requires ──────────────────────

    it("024 EARS-65: on a once-published course only a rules editor changes what is required, a course editor its optional events; before the first publish both are the course editor's", async () => {
      const c = await buildCourse(h, { publish: false });
      const event = await seedEvent();
      const refused = (
        res: { status: number; body: Problem },
        code: string,
      ) => {
        expect(res.status, JSON.stringify(res.body)).toBe(403);
        expect(res.body.errorCode).toBe(code);
      };
      const RULES = "LEARNING_RULES_EDITOR_REQUIRED";
      const COURSE = "PLATFORM_ADMIN_REQUIRED";
      const authority = async () =>
        (await lessonOf(c.lessonId)).body.requirementsAuthority;

      expect(await authority()).toBe("course-editor");
      refused(await add(c.lessonId, event, {}, rulesEditor), COURSE);
      const ok = await add(c.lessonId, event, {}, courseEditor);
      expect(ok.status, JSON.stringify(ok.body)).toBe(201);
      expect(await ruleChanges(c)).toEqual([]);
      const required = ok.body.events[0]!.id;

      // Published and withdrawn again: still the rules editor's.
      await publish(h, c);
      await setLessonState(c.lessonId, "unpublish");
      expect(await authority()).toBe("rules-editor");
      const other = await seedEvent();
      const optional: Setting = { participation: "optional" };
      refused(await add(c.lessonId, other, {}, courseEditor), RULES);
      refused(await set(c.lessonId, required, optional, courseEditor), RULES);
      refused(await remove(c.lessonId, required, courseEditor), RULES);
      refused(
        await admin<Problem>(
          h,
          "POST",
          `/lessons/${c.lessonId}/events/preview`,
          {
            payload: { change: "remove", lessonEventId: required },
            sid: courseEditor,
          },
        ),
        RULES,
      );
      refused(await add(c.lessonId, other, optional, rulesEditor), COURSE);
      const plain = await add(c.lessonId, other, optional, courseEditor);
      expect(plain.status, JSON.stringify(plain.body)).toBe(201);
      const plainId = plain.body.events[1]!.id;
      refused(await remove(c.lessonId, plainId, rulesEditor), COURSE);
      await setLessonState(c.lessonId, "publish");
      // Neither a publish nor an unpublish of the lesson changes a requirement.
      expect(await ruleChanges(c)).toEqual([]);

      const now = await set(
        c.lessonId,
        plainId,
        { participation: "required" },
        rulesEditor,
      );
      expect(now.status, JSON.stringify(now.body)).toBe(200);
      expect(await ruleChanges(c)).toHaveLength(1);
      expect((await remove(c.lessonId, plainId, rulesEditor)).status).toBe(200);
      expect(await ruleChanges(c)).toHaveLength(2);
      // The same setting again changes no requirement.
      const same = await set(
        c.lessonId,
        required,
        { participation: "required" },
        courseEditor,
      );
      expect(same.status, JSON.stringify(same.body)).toBe(200);
      expect(await ruleChanges(c)).toHaveLength(2);
    });

    it("024 EARS-65: the dialog counts what the save does; «keep» keeps the credit of the course alone", async () => {
      const c = await buildCourse(h);
      const [d, attended, learning] = [
        await finisher(c),
        await finisher(c),
        await doctor(h),
      ];
      const started = await call(
        h,
        "POST",
        "/me/learning/facts",
        learning.headers,
        {
          eventId: `e2e-${randomUUID()}`,
          stepId: c.videoId,
          source: "web",
          kind: "position",
          data: { positionSec: 5 },
        },
      );
      expect(started.status, JSON.stringify(started.body)).toBe(200);
      const event = await seedEvent();
      await attend(attended, event);
      expect(
        await previewed(c.lessonId, {
          change: "add",
          eventId: event,
          participation: "required",
        }),
      ).toEqual({ affectedDoctors: 1, toDone: 0, toNotDone: 1 });
      // The question writes nothing.
      expect((await lessonOf(c.lessonId)).body.events).toEqual([]);
      expect(await ruleChanges(c)).toEqual([]);

      await added(c.lessonId, event);
      await settled(c);
      expect(await status(d, c.courseId)).toBe("done");
      expect(await kept(d)).toEqual([c.courseId]);
      expect(await kept(attended)).toEqual([]);
      expect(await ruleChanges(c)).toMatchObject([
        {
          subject: "required-events",
          scope_kind: "course",
          earned_progress: "keep",
          before: { requiredEvents: [] },
          after: { requiredEvents: [{ eventId: event }] },
        },
      ]);
    });

    it("024 EARS-65: «require again» re-judges the course's own credit alone, an earlier kept one included; kept lessons stay done", async () => {
      const c = await buildCourse(h);
      const d = await finisher(c);
      // Every credit of an earlier change: the lesson's, module's and course's.
      for (const [kind, id] of [
        ["lesson", c.lessonId],
        ["module", c.moduleId],
        ["course", c.courseId],
      ] as const) {
        const harder = await setRules(h, kind, id, {
          [`completion.${kind}`]: { condition: "manual-mark" },
        });
        expect(harder.status, JSON.stringify(harder.body)).toBe(200);
        await ruleChangesSettled(h, id);
      }
      const credits = await kept(d);
      expect(credits).toEqual([c.lessonId, c.moduleId, c.courseId].sort());

      const event = await seedEvent();
      expect(
        await previewed(c.lessonId, {
          change: "add",
          eventId: event,
          participation: "required",
        }),
      ).toEqual({ affectedDoctors: 1, toDone: 0, toNotDone: 1 });
      await added(c.lessonId, event, { earnedProgress: "require-again" });
      await settled(c);
      expect(await status(d, c.courseId)).not.toBe("done");
      expect(await status(d, c.lessonId)).toBe("done");
      expect(await status(d, c.moduleId)).toBe("done");
      expect(await kept(d)).toEqual(credits);
    });

    it("024 EARS-65: a required event taken out completes the course of the doctors it held", async () => {
      const c = await buildCourse(h);
      const row = await added(c.lessonId, await seedEvent());
      await settled(c);
      const d = await finisher(c);
      expect(await status(d, c.courseId)).not.toBe("done");
      expect(
        await previewed(c.lessonId, { change: "remove", lessonEventId: row }),
      ).toEqual({ affectedDoctors: 1, toDone: 1, toNotDone: 0 });
      const out = await remove(
        c.lessonId,
        row,
        undefined,
        "?earnedProgress=require-again",
      );
      expect(out.status, JSON.stringify(out.body)).toBe(200);
      await settled(c);
      expect(await status(d, c.courseId)).toBe("done");
      expect((await ruleChanges(c)).at(-1)!.earned_progress).toBe(
        "require-again",
      );
    });

    it("024 EARS-65: on a lesson never published the change is recorded as «keep» and moves nobody; the lesson's first publish puts it in effect and keeps the earned course", async () => {
      const c = await buildCourse(h, { lessons: 2, firstDraft: true });
      const d = await doctor(h);
      await finishLesson(h, c.lessons[1]!, d.headers);
      expect(await status(d, c.courseId)).toBe("done");
      expect((await lessonOf(c.lessonId)).body.requirementsInForce).toBe(false);
      const event = await seedEvent();
      expect(
        await previewed(c.lessonId, {
          change: "add",
          eventId: event,
          participation: "required",
        }),
      ).toEqual({ affectedDoctors: 0, toDone: 0, toNotDone: 0 });
      await added(c.lessonId, event, { earnedProgress: "require-again" });
      await settled(c);
      expect(await ruleChanges(c)).toMatchObject([
        {
          subject: "required-events",
          earned_progress: "keep",
          after: { requiredEvents: [{ eventId: event }] },
        },
      ]);
      expect(await kept(d)).toEqual([]);

      await setLessonState(c.lessonId, "publish");
      expect((await lessonOf(c.lessonId)).body.requirementsInForce).toBe(true);
      expect(await kept(d)).toEqual([c.moduleId, c.courseId].sort());
      const late = await finisher(c);
      expect(await status(late, c.moduleId)).toBe("done");
      expect(await status(late, c.courseId)).not.toBe("done");
    });

    it("024 EARS-31: a change of the required events whose recompute was cut short is finished by the resume", async () => {
      const c = await buildCourse(h);
      const d = await finisher(c);
      await added(c.lessonId, await seedEvent(), {
        earnedProgress: "require-again",
      });
      await settled(c);
      await h.pool.query(
        "UPDATE learning_node_status SET status = 'done' WHERE person_id = $1 AND item_id = $2",
        [d.personId, c.courseId],
      );
      await h.pool.query(
        "UPDATE learning_rule_changes SET recomputed_at = NULL WHERE scope_id = $1",
        [c.courseId],
      );
      expect(await resumeRuleChanges(deps)).toBeGreaterThanOrEqual(1);
      expect(await status(d, c.courseId)).not.toBe("done");
      await settled(c);
      expect((await pathOf(c, d)).requiredEventsLeft).toBe(1);
    });

    // ── EARS-63 — substitutes ───────────────────────────────────────────────

    it("024 EARS-63: a substitute is refused WHILE the required event or a substitute it has can still be attended, and on each wrong target, nothing changed", async () => {
      const c = await buildCourse(h, { publish: false, lessons: 2 });
      const ahead = await seedEvent();
      const required = await added(c.lessonId, ahead);
      const optional = await added(c.lessonId, await seedEvent(), {
        participation: "optional",
      });
      const elsewhere = await added(
        c.lessons[1]!.lessonId,
        await seedEvent("ended", -48),
      );
      const stands = await seedEvent();
      const refusal = async (substituteForId: string, message: string) => {
        const before = await lessonOf(c.lessonId);
        const res = await add(c.lessonId, stands, { substituteForId });
        expect(res.status, message).toBe(400);
        expect(res.body.errors).toEqual([{ path: "substituteForId", message }]);
        expect((await lessonOf(c.lessonId)).body).toEqual(before.body);
      };
      await refusal(required, REFUSED.requiredStillAttendable);
      for (const to of [
        "state = 'draft'",
        "state = 'live'",
        // Long past its end: the staff close it first.
        "starts_at = now() - interval '48 hours'",
      ]) {
        await setEvent(ahead, to);
        await refusal(required, REFUSED.requiredStillAttendable);
      }
      await refusal(optional, REFUSED.substituteTargetOptional);
      await refusal(elsewhere, REFUSED.substituteTargetUnknown);
      await refusal(randomUUID(), REFUSED.substituteTargetUnknown);

      await setEvent(ahead, "state = 'ended'");
      const next = await seedEvent();
      const substitute = await added(c.lessonId, next, {
        substituteForId: required,
      });
      await refusal(required, REFUSED.substituteStillAttendable);
      await refusal(substitute, REFUSED.substituteTargetIsSubstitute);

      for (const over of [
        CANCELLED,
        "state = 'hidden', cancelled_from = NULL, cancellation_reason = NULL",
        "state = 'published', starts_at = now() - interval '48 hours'",
      ]) {
        await setEvent(next, over);
        const again = await add(c.lessonId, stands, {
          substituteForId: required,
        });
        expect(again.status, JSON.stringify(again.body)).toBe(201);
        const out = await remove(c.lessonId, again.body.events.at(-1)!.id);
        expect(out.status, JSON.stringify(out.body)).toBe(200);
      }
    });

    it("024 EARS-65: a required event with substitutes is neither made optional, removed nor attached to another; once they are detached it is", async () => {
      const c = await buildCourse(h, { publish: false });
      const required = await added(c.lessonId, await seedEvent("ended", -48));
      const other = await added(c.lessonId, await seedEvent("ended", -48));
      const substitute = await added(c.lessonId, await seedEvent(), {
        substituteForId: required,
      });
      const attached = [
        { path: "participation", message: REFUSED.substitutesAttached },
      ];
      const optional: Setting = { participation: "optional" };
      const made = await set(c.lessonId, required, optional);
      expect(made.status).toBe(400);
      expect(made.body.errors).toEqual(attached);
      const removed = await remove(c.lessonId, required);
      expect(removed.status).toBe(400);
      expect(removed.body.errors).toEqual(attached);
      const nested = await set(c.lessonId, required, {
        participation: "required",
        substituteForId: other,
      });
      expect(nested.body.errors).toEqual([
        { path: "substituteForId", message: REFUSED.substituteHasSubstitutes },
      ]);
      const own = await set(c.lessonId, other, {
        participation: "required",
        substituteForId: other,
      });
      expect(own.body.errors).toEqual([
        { path: "substituteForId", message: REFUSED.substituteOfItself },
      ]);

      const detached = await set(c.lessonId, substitute, optional);
      expect(detached.status, JSON.stringify(detached.body)).toBe(200);
      expect(
        detached.body.events.find((e) => e.id === substitute),
      ).toMatchObject({ participation: "optional", substituteForId: null });
      expect((await remove(c.lessonId, required)).status).toBe(200);
    });

    it("024 EARS-63: participation in a substitute, or in its replacement, meets the requirement, and the reads say by which event", async () => {
      const c = await buildCourse(h);
      const event = await seedEvent("ended", -48);
      const required = await added(c.lessonId, event);
      const stand = await seedEvent();
      const substitute = await added(c.lessonId, stand, {
        substituteForId: required,
      });
      await settled(c);
      const [d, later, itself] = [
        await finisher(c),
        await finisher(c),
        await finisher(c),
      ];
      const waiting = await marksOf(c, d);
      expect(waiting[required]).toEqual({
        participation: "required",
        attendance: "not-recorded",
        awaitingReplacement: false,
        hasSubstitute: true,
      });
      expect(waiting[substitute]).toEqual({
        participation: "required",
        attendance: "not-recorded",
        awaitingReplacement: false,
        hasSubstitute: false,
      });
      // A guest reads the same.
      expect(await marksOf(c)).toEqual(waiting);
      expect((await pathOf(c, d)).requiredEventsLeft).toBe(1);
      expect((await pathOf(c)).requiredEventsLeft).toBeUndefined();

      await attend(d, stand);
      await attend(itself, event);
      await attend(later, await replaced(stand));
      for (const [who, met, other] of [
        [d, substitute, required],
        [later, substitute, required],
        [itself, required, substitute],
      ] as const) {
        expect(await status(who, c.courseId)).toBe("done");
        const read = await marksOf(c, who);
        expect(read[met]!.attendance).toBe("recorded");
        expect(read[other]!.attendance).toBe("met-by-other");
        expect((await pathOf(c, who)).requiredEventsLeft).toBeUndefined();
      }
    });

    it("024 EARS-64: a cancelled required event awaits its replacement until doctors see one", async () => {
      const c = await buildCourse(h);
      const event = await seedEvent();
      const row = await added(c.lessonId, event);
      const awaiting = async () => (await marksOf(c))[row]!.awaitingReplacement;
      expect(await awaiting()).toBe(false);
      await setEvent(event, CANCELLED);
      expect(await awaiting()).toBe(true);
      const replacement = await replaced(event);
      expect(await awaiting()).toBe(false);
      await setEvent(replacement, "state = 'draft'");
      expect(await awaiting()).toBe(true);
    });

    // ── EARS-65 — needs action, the mark by hand ────────────────────────────

    it("024 EARS-65: a required event needs action, with the reason and whether a substitute is allowed, WHILE nothing that meets it can be attended", async () => {
      const c = await buildCourse(h, { publish: false });
      const event = await seedEvent();
      const id = await added(c.lessonId, event);
      const optional = await added(c.lessonId, await seedEvent("ended", -48), {
        participation: "optional",
      });
      const action = async (row = id) =>
        (await lessonOf(c.lessonId)).body.events.find((e) => e.id === row)!
          .needsAction;
      expect(await action()).toBeNull();
      expect(await action(optional)).toBeNull();
      const cases: [string, string, boolean][] = [
        ["state = 'draft'", "draft", false],
        [
          "state = 'live', starts_at = now() - interval '48 hours'",
          "still-on-air",
          false,
        ],
        ["state = 'published'", "passed", true],
        ["state = 'ended'", "passed", true],
        ["state = 'hidden'", "hidden", true],
        [CANCELLED, "cancelled", true],
        ["audience = 'experts'", "experts-only", true],
        ["record_status = 'retired', deleted_at = now()", "removed", true],
      ];
      for (const [to, reason, substituteAllowed] of cases) {
        await setEvent(event, to);
        expect(await action(), to).toEqual({ reason, substituteAllowed });
      }
      const stand = await seedEvent();
      const substitute = await added(c.lessonId, stand, {
        substituteForId: id,
      });
      expect(await action()).toBeNull();
      await setEvent(stand, "state = 'ended'");
      expect(await action()).toEqual({
        reason: "passed",
        substituteAllowed: true,
      });
      expect(await action(substitute)).toBeNull();
    });

    it("024 EARS-65: a rules editor records one doctor's participation by hand with one audit row; a repeat changes nothing; each refusal names its field", async () => {
      const c = await buildCourse(h);
      const event = await seedEvent("ended", -48);
      const row = await added(c.lessonId, event);
      await settled(c);
      const d = await finisher(c);
      expect(await status(d, c.courseId)).not.toBe("done");
      const { rows: accounts } = await h.pool.query<{ email: string }>(
        "SELECT email FROM users WHERE id = $1",
        [d.personId],
      );
      const { email } = accounts[0]!;
      const mark = (id: string, to: string, sid = rulesEditor) =>
        admin<Problem & { recorded?: boolean }>(
          h,
          "POST",
          `/lesson-events/${id}/marks`,
          { payload: { email: to }, sid },
        );
      expect((await mark(row, email, courseEditor)).status).toBe(403);
      const unknown = await mark(row, `nobody-${randomUUID()}@ds.test`);
      expect(unknown.status).toBe(400);
      expect(unknown.body.errors).toEqual([
        { path: "email", message: REFUSED.accountUnknown },
      ]);
      const optional = await added(c.lessonId, await seedEvent(), {
        participation: "optional",
      });
      const wrong = await mark(optional, email);
      expect(wrong.status).toBe(400);
      expect(wrong.body.errors).toEqual([
        { path: "lessonEventId", message: REFUSED.markOfNotRequired },
      ]);
      expect((await mark(randomUUID(), email)).status).toBe(404);
      expect(await factsOf(d, "manual-mark")).toEqual([]);

      const first = await mark(row, email);
      expect(first.status, JSON.stringify(first.body)).toBe(201);
      expect(first.body).toEqual({ lessonEventId: row, recorded: true });
      expect(await status(d, c.courseId)).toBe("done");
      expect((await marksOf(c, d))[row]!.attendance).toBe("recorded");
      const again = await mark(row, email);
      expect(again.status).toBe(200);
      expect(again.body).toEqual({ lessonEventId: row, recorded: false });
      expect(await factsOf(d, "manual-mark")).toHaveLength(1);
      const audit = await h.pool.query<{
        subject_id: string | null;
        metadata: Record<string, unknown>;
      }>(
        `SELECT subject_id, metadata FROM audit_ledger
          WHERE event_type = 'learning.event_participation_marked' AND metadata->>'aggregateId' = $1`,
        [row],
      );
      expect(audit.rows).toEqual([
        {
          subject_id: expect.any(String),
          metadata: expect.objectContaining({
            personId: d.personId,
            attendedEventId: event,
          }),
        },
      ]);
      expect(JSON.stringify(audit.rows)).not.toContain(email);
    });

    // ── a change against attendance recorded meanwhile ──────────────────────

    it("024 EARS-65: an event ending through another requirement never completes the course by the requirements of before a change saved meanwhile", async () => {
      const c = await buildCourse(h);
      const ending = await seedEvent("live", -2);
      await added(c.lessonId, ending);
      await settled(c);
      const doctors = [await finisher(c), await finisher(c)];
      for (const d of doctors) await beat(d, ending, 90);
      const next = await seedEvent();

      // The end goes doctor by doctor; the first one's own 025 fact comes after
      // their evaluation read the course, before the second doctor's.
      const [first] = doctors.map((d) => d.personId).sort();
      const points = h.app.get(PointsEngine, { strict: false });
      const record = points.record.bind(points);
      let change: ReturnType<typeof add> | undefined;
      let met: string | undefined;
      const spy = vi
        .spyOn(points, "record")
        .mockImplementation(async (tx, fact) => {
          if (fact.type === "attendance.confirmed" && fact.personId === first) {
            change = add(c.lessonId, next, { earnedProgress: "require-again" });
            met = await settledOrBlocked(change);
          }
          return record(tx, fact);
        });
      try {
        await events.closeRoom(ending, null);
      } finally {
        spy.mockRestore();
      }
      expect((await change!).status).toBe(201);
      await settled(c);
      for (const d of doctors) {
        expect((await pathOf(c, d)).requiredEventsLeft).toBe(1);
        expect(await status(d, c.courseId)).not.toBe("done");
      }
      expect(met).toBe("blocked");
    });

    it("024 EARS-65: a change of the requirements, and the publish of a lesson with one, wait for the club events of the course too, a replaced one that credits a doctor included", async () => {
      const c = await buildCourse(h, { lessons: 2 });
      const [replacedClub, club] = [await seedEvent(), await seedEvent()];
      await setClub(c, replacedClub);
      await attend(await doctor(h), replacedClub);
      await setClub(c, club);

      for (const event of [club, replacedClub]) {
        const required = await seedEvent();
        const res = await waitsFor(event, () => add(c.lessonId, required));
        expect(res.status, JSON.stringify(res.body)).toBe(201);
      }
      await settled(c);
      await setLessonState(c.lessonId, "unpublish");
      await waitsFor(club, () => setLessonState(c.lessonId, "publish"));
    });

    it("024 EARS-65: a mark still being saved while its event becomes required keeps the doctor's completion", async () => {
      const c = await buildCourse(h);
      const event = await seedEvent();
      const d = await finisher(c);
      const reg = await register(d, event);
      const producer = h.app.get(LearningAttendanceProducer, { strict: false });
      const sync = producer.syncOffline.bind(producer);
      let change: ReturnType<typeof add> | undefined;
      let met: string | undefined;
      const spy = vi
        .spyOn(producer, "syncOffline")
        .mockImplementation(async (tx, input) => {
          const afterCommit = await sync(tx, input);
          change = add(c.lessonId, event, { earnedProgress: "require-again" });
          met = await settledOrBlocked(change);
          return afterCommit;
        });
      try {
        await marks.setAttendance(event, reg, DAY, true);
      } finally {
        spy.mockRestore();
      }
      expect((await change!).status).toBe(201);
      await settled(c);
      expect(await status(d, c.courseId)).toBe("done");
      expect(met).toBe("blocked");
    });

    it("024 EARS-65: a mark arriving while its event becomes required waits for the change and completes the course by it", async () => {
      const c = await buildCourse(h);
      // The change takes its events in ascending id: held at the last one, it
      // already has the first.
      const [event, last] = [randomUUID(), randomUUID()].sort() as [
        string,
        string,
      ];
      await seedEvent("published", 24, event);
      await seedEvent("published", 24, last);
      await added(c.lessonId, last);
      await settled(c);
      const d = await finisher(c);
      await attend(d, last);
      const reg = await register(d, event);
      const client = await h.pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(
          "SELECT pg_advisory_xact_lock_shared(hashtext($1))",
          [`learning:event:${last}`],
        );
        const change = add(c.lessonId, event, {
          earnedProgress: "require-again",
        });
        expect(await settledOrBlocked(change)).toBe("blocked");
        const mark = marks.setAttendance(event, reg, DAY, true);
        const early = await Promise.race([
          mark.then(() => "saved"),
          new Promise((r) => setTimeout(() => r("waits"), 500)),
        ]);
        expect(early).toBe("waits");
        await client.query("COMMIT");
        expect((await change).status).toBe(201);
        await mark;
      } finally {
        await client.query("ROLLBACK");
        client.release();
      }
      await settled(c);
      expect(await status(d, c.courseId)).toBe("done");
    });

    // ── a change against a doctor's own progress meanwhile ──────────────────

    /** Runs `act` inside the change `run` makes, after it judged the doctors and before its COMMIT. */
    async function meanwhile<T>(
      act: () => Promise<unknown>,
      run: () => Promise<T>,
      last: "finishLesson" | "finishRules" = "finishLesson",
    ): Promise<T> {
      const service = h.app.get(LearningAdminService, {
        strict: false,
      }) as unknown as Record<
        typeof last,
        (...args: unknown[]) => Promise<unknown>
      >;
      const original = service[last].bind(service);
      const spy = vi
        .spyOn(service, last)
        .mockImplementationOnce(async (...args) => {
          await act();
          return original(...args);
        });
      try {
        return await run();
      } finally {
        spy.mockRestore();
      }
    }
    const HARDER = { "completion.course": { condition: "manual-mark" } };
    /** How often `CourseCompleted` was published for the doctor. */
    function completions(c: BuiltCourse, d: Doctor): () => number {
      let n = 0;
      deps.events.subscribe((e) => {
        if (
          e.type === "CourseCompleted" &&
          e.courseId === c.courseId &&
          e.personId === d.personId
        )
          n += 1;
      });
      return () => n;
    }

    it("024 EARS-31: «keep» keeps the course a doctor finishes while a settings change is being saved", async () => {
      const c = await buildCourse(h);
      const d = await doctor(h);
      const completed = completions(c, d);
      const res = await meanwhile(
        () => finishLesson(h, c, d.headers),
        () => setRules(h, "course", c.courseId, HARDER),
        "finishRules",
      );
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      await settled(c);
      expect(await kept(d)).toEqual([c.courseId]);
      expect(await status(d, c.courseId)).toBe("done");
      expect((await pathOf(c, d)).requiredEventsLeft).toBeUndefined();
      expect(completed()).toBe(1);
    });

    it("024 EARS-65: «keep» keeps the course a doctor finishes while an event is being made required; «require again» does not", async () => {
      for (const earnedProgress of ["keep", "require-again"] as const) {
        const c = await buildCourse(h);
        const d = await doctor(h);
        const event = await seedEvent();
        const res = await meanwhile(
          () => finishLesson(h, c, d.headers),
          () => add(c.lessonId, event, { earnedProgress }),
        );
        expect(res.status, JSON.stringify(res.body)).toBe(201);
        await settled(c);
        const keeps = earnedProgress === "keep";
        expect(await kept(d)).toEqual(keeps ? [c.courseId] : []);
        expect((await status(d, c.courseId)) === "done").toBe(keeps);
      }
    });

    it("024 EARS-65: a doctor's next fact between the change and its recompute keeps the raced completion; under «require again» it falls", async () => {
      const changes = {
        settings: (c: BuiltCourse) => setRules(h, "course", c.courseId, HARDER),
        "required-events": async (c: BuiltCourse) =>
          add(c.lessonId, await seedEvent()),
        again: async (c: BuiltCourse) =>
          add(c.lessonId, await seedEvent(), {
            earnedProgress: "require-again",
          }),
      };
      for (const [name, change] of Object.entries(changes)) {
        const c = await buildCourse(h);
        const d = await doctor(h);
        // The recompute opens the first transaction after the save's.
        const transaction = deps.transaction.bind(deps);
        let between: string | undefined;
        const spy = vi.spyOn(deps, "transaction");
        const res = await meanwhile(
          async () => {
            await finishLesson(h, c, d.headers);
            expect(await status(d, c.courseId)).toBe("done");
            spy.mockImplementationOnce(async (run) => {
              const fact = await call(
                h,
                "POST",
                "/me/learning/facts",
                d.headers,
                {
                  eventId: eventId(),
                  source: "web",
                  stepId: c.videoId,
                  kind: "position",
                  data: { positionSec: 1 },
                },
              );
              expect(fact.body).toMatchObject({ outcome: "recorded" });
              between = await status(d, c.courseId);
              return transaction(run);
            });
          },
          () => change(c),
          name === "settings" ? "finishRules" : "finishLesson",
        );
        expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
        await settled(c);
        spy.mockRestore();
        const keeps = name !== "again";
        expect(between === "done", name).toBe(keeps);
        expect((await status(d, c.courseId)) === "done", name).toBe(keeps);
        expect(await kept(d), name).toEqual(keeps ? [c.courseId] : []);
      }
    });

    it("024 EARS-31: a mark withdrawn between a «keep» change and its recompute still takes the completion back", async () => {
      const c = await buildCourse(h);
      const event = await seedEvent();
      await added(c.lessonId, event);
      await settled(c);
      const d = await finisher(c);
      const reg = await attend(d, event);
      expect(await status(d, c.courseId)).toBe("done");
      const transaction = deps.transaction.bind(deps);
      const spy = vi.spyOn(deps, "transaction");
      await meanwhile(
        async () => {
          spy.mockImplementationOnce(async (run) => {
            await marks.setAttendance(event, reg, DAY, false);
            return transaction(run);
          });
        },
        () =>
          setRules(h, "course", c.courseId, {
            "club.onlinePresenceShare": 60,
          }),
        "finishRules",
      );
      await settled(c);
      spy.mockRestore();
      expect(await factsOf(d, "event-attended-withdrawn")).toHaveLength(1);
      expect(await status(d, c.courseId)).not.toBe("done");
      expect(await kept(d)).toEqual([]);
    });

    it("024 EARS-65: a last step still being saved when the change commits is waited for and kept", async () => {
      const c = await buildCourse(h);
      const d = await doctor(h);
      const event = await seedEvent();
      const points = h.app.get(PointsEngine, { strict: false });
      const record = points.record.bind(points);
      let met: string | undefined;
      const spy = vi
        .spyOn(points, "record")
        .mockImplementation(async (tx, fact) => {
          if (
            fact.type === "lesson.completed" &&
            fact.personId === d.personId
          ) {
            expect((await add(c.lessonId, event)).status).toBe(201);
            met = await settledOrBlocked(settled(c));
          }
          return record(tx, fact);
        });
      try {
        await finishLesson(h, c, d.headers);
      } finally {
        spy.mockRestore();
      }
      await settled(c);
      expect(met).toBe("blocked");
      expect(await kept(d)).toEqual([c.courseId]);
      expect(await status(d, c.courseId)).toBe("done");
    });

    it("024 EARS-31: «keep» returns no completion lost for another reason — a mark withdrawn meanwhile, an earlier «require again» not finished yet", async () => {
      const c = await buildCourse(h);
      const event = await seedEvent();
      await added(c.lessonId, event);
      await settled(c);
      const d = await finisher(c);
      const reg = await attend(d, event);
      expect(await status(d, c.courseId)).toBe("done");
      const share = (value: number) =>
        setRules(h, "course", c.courseId, {
          "club.onlinePresenceShare": value,
        });
      await meanwhile(
        () => marks.setAttendance(event, reg, DAY, false),
        () => share(60),
        "finishRules",
      );
      await settled(c);
      expect(await status(d, c.courseId)).not.toBe("done");
      expect(await kept(d)).toEqual([]);

      const other = await buildCourse(h);
      const held = await finisher(other);
      await added(other.lessonId, await seedEvent(), {
        earnedProgress: "require-again",
      });
      await settled(other);
      // As its recompute cut short leaves them.
      await h.pool.query(
        "UPDATE learning_node_status SET status = 'done' WHERE person_id = $1 AND item_id = $2",
        [held.personId, other.courseId],
      );
      await h.pool.query(
        "UPDATE learning_rule_changes SET recomputed_at = NULL WHERE scope_id = $1",
        [other.courseId],
      );
      await setRules(h, "course", other.courseId, {
        "club.onlinePresenceShare": 60,
      });
      // The later change finishes; the earlier one stays for the resume at the
      // next start, and the later «keep» does not keep what it took back.
      const pending = async () =>
        (await ruleChanges(other))
          .filter((c) => c.recomputed_at === null)
          .map((c) => c.earned_progress);
      await vi.waitFor(
        async () => expect(await pending()).toEqual(["require-again"]),
        { timeout: 15_000, interval: 100 },
      );
      expect(await status(held, other.courseId)).not.toBe("done");
      expect(await kept(held)).toEqual([]);
      await resumeRuleChanges(deps);
      await settled(other);
      expect(await status(held, other.courseId)).not.toBe("done");
      expect(await kept(held)).toEqual([]);
    });

    it("024 EARS-62: the first publish of a lesson with a required event keeps the course a doctor finishes meanwhile", async () => {
      const c = await buildCourse(h, { lessons: 2, firstDraft: true });
      await added(c.lessonId, await seedEvent());
      await settled(c);
      const d = await doctor(h);
      await meanwhile(
        () => finishLesson(h, c.lessons[1]!, d.headers),
        () => setLessonState(c.lessonId, "publish"),
      );
      await settled(c);
      expect((await ruleChanges(c)).at(-1)).toMatchObject({
        subject: "required-events",
        earned_progress: "keep",
        actor_sub: h.adminSub,
        before: { requiredEvents: [] },
        after: { requiredEvents: [{}] },
      });
      expect(await kept(d)).toEqual([c.courseId]);
      expect(await status(d, c.courseId)).toBe("done");
    });

    it("024 EARS-62: unpublishing, editing and republishing a lesson changes no requirement: a doctor without participation is done neither meanwhile nor after", async () => {
      const c = await buildCourse(h, { lessons: 2 });
      const event = await seedEvent();
      await added(c.lessonId, event);
      await settled(c);
      const before = (await ruleChanges(c)).length;
      const finished = await finisher(c);
      const during = await doctor(h);
      await finishLesson(h, c, during.headers);

      await setLessonState(c.lessonId, "unpublish", courseEditor);
      await settled(c);
      await addStep(c.lessonId);
      await finishLesson(h, c.lessons[1]!, during.headers);
      for (const d of [finished, during]) {
        expect(await status(d, c.courseId)).not.toBe("done");
        const path = await pathOf(c, d);
        // Counted, though its lesson and so the event itself are not shown.
        expect(path.requiredEventsLeft).toBe(1);
        expect(path.modules.flatMap((m) => m.lessons)).toMatchObject([
          { id: c.lessons[1]!.lessonId, events: [] },
        ]);
      }

      await setLessonState(c.lessonId, "publish", courseEditor);
      await settled(c);
      for (const d of [finished, during]) {
        expect(await kept(d)).not.toContain(c.courseId);
        expect(await status(d, c.courseId)).not.toBe("done");
        expect((await pathOf(c, d)).document?.state).not.toBe("done");
      }
      // The republish keeps the lesson itself, as before (D16).
      expect(await kept(finished)).toContain(c.lessonId);
      expect(await ruleChanges(c)).toHaveLength(before);

      // The event is held by an attendance writer: an unpublish waits for none.
      const client = await h.pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(
          "SELECT pg_advisory_xact_lock_shared(hashtext($1))",
          [`learning:event:${event}`],
        );
        await setLessonState(c.lessonId, "unpublish", courseEditor);
      } finally {
        await client.query("ROLLBACK");
        client.release();
      }
    });

    it("024 EARS-62: a republish keeps no course projected done without the participation it requires", async () => {
      const c = await buildCourse(h, { lessons: 2 });
      await added(c.lessonId, await seedEvent());
      await settled(c);
      const d = await finisher(c);
      await setLessonState(c.lessonId, "unpublish");
      // As a «require again» whose recompute was cut short leaves the row.
      await h.pool.query(
        "UPDATE learning_node_status SET status = 'done' WHERE person_id = $1 AND item_id = $2",
        [d.personId, c.courseId],
      );
      await setLessonState(c.lessonId, "publish");
      expect(await kept(d)).toEqual([]);
      expect((await pathOf(c, d)).requiredEventsLeft).toBe(1);
    });

    it("024 EARS-62: a doctor with participation completes the course WHILE a lesson is edited, once, and its republish keeps it", async () => {
      const c = await buildCourse(h, { lessons: 2 });
      const event = await seedEvent();
      await added(c.lessonId, event);
      await settled(c);
      // One attends during the edit, the other took part before it.
      const [ahead, behind] = [await doctor(h), await doctor(h)];
      for (const l of c.lessons) await finishLesson(h, l, ahead.headers);
      await finishLesson(h, c, behind.headers);
      await attend(behind, event);
      const counts = [completions(c, ahead), completions(c, behind)];
      await setLessonState(c.lessonId, "unpublish");
      expect(await status(ahead, c.courseId)).not.toBe("done");
      await attend(ahead, event);
      await finishLesson(h, c.lessons[1]!, behind.headers);
      for (const d of [ahead, behind])
        expect(await status(d, c.courseId)).toBe("done");
      await addStep(c.lessonId);
      await setLessonState(c.lessonId, "publish");
      await settled(c);
      for (const d of [ahead, behind]) {
        expect(await kept(d)).toContain(c.courseId);
        expect(await status(d, c.courseId)).toBe("done");
      }
      expect(counts.map((n) => n())).toEqual([1, 1]);
    });

    // ── a change WHILE a lesson published before is hidden (#4951) ──────────

    const points = async (d: Doctor, itemId: string) =>
      (
        await h.pool.query("SELECT 1 FROM points_facts WHERE event_id = $1", [
          `learning:module.completed:${d.personId}:${itemId}`,
        ])
      ).rows.length;
    /** The rules of a course changed for good, its recompute over. */
    async function changeRules(
      c: BuiltCourse,
      values: Record<string, unknown>,
      earnedProgress: "keep" | "require-again" = "keep",
      at: [kind: string, id: string] = ["course", c.courseId],
    ): Promise<void> {
      const r = await setRules(h, ...at, values, { earnedProgress });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      await ruleChangesSettled(h, at[1]);
    }
    /** A course of two lessons, a doctor who passed the first alone, the second hidden. */
    async function secondHidden() {
      const c = await buildCourse(h, { lessons: 2 });
      const hidden = c.lessons[1]!;
      const partial = await doctor(h);
      await finishLesson(h, c, partial.headers);
      return { c, hidden, partial };
    }
    /** Nothing of the course is the doctor's, before the lesson is back and after. */
    async function expectNoCredit(
      c: BuiltCourse,
      d: Doctor,
      completed: () => number,
    ): Promise<void> {
      expect(await status(d, c.moduleId)).not.toBe("done");
      expect(await status(d, c.courseId)).not.toBe("done");
      const credited = await kept(d);
      expect(credited).not.toContain(c.moduleId);
      expect(credited).not.toContain(c.courseId);
      expect(completed()).toBe(0);
      expect(await points(d, c.moduleId)).toBe(0);
    }

    it.each([
      ["«keep», harder rules", HARDER, "keep"],
      [
        "«keep», a harder rule of the module",
        { "completion.module": { condition: "manual-mark" } },
        "keep",
      ],
      ["«require again», harder rules", HARDER, "require-again"],
      [
        "«require again», easier rules",
        { "test.threshold": 50 },
        "require-again",
      ],
      ["«keep», easier rules", { "test.threshold": 50 }, "keep"],
    ] as const)(
      "024 EARS-31: a change saved WHILE a lesson is hidden credits no doctor who passed only the other lessons (%s)",
      async (_name, values, earnedProgress) => {
        const { c, hidden, partial } = await secondHidden();
        const completed = completions(c, partial);
        await setLessonState(hidden.lessonId, "unpublish");
        await changeRules(c, values, earnedProgress);
        await expectNoCredit(c, partial, completed);
        expect(await status(partial, c.lessonId)).toBe("done");

        await setLessonState(hidden.lessonId, "publish");
        await settled(c);
        await expectNoCredit(c, partial, completed);
        expect((await pathOf(c, partial)).document?.state).not.toMatchObject({
          status: "done",
        });
      },
    );

    it("024 EARS-31: a change of a required event of another lesson credits no doctor who has not passed the hidden one", async () => {
      const { c, hidden, partial } = await secondHidden();
      const completed = completions(c, partial);
      await setLessonState(hidden.lessonId, "unpublish");
      const row = await added(c.lessonId, await seedEvent(), {
        earnedProgress: "keep",
      });
      await settled(c);
      await expectNoCredit(c, partial, completed);
      // The way back eases the course: the visible part alone would do.
      expect((await remove(c.lessonId, row)).status).toBe(200);
      await settled(c);
      await expectNoCredit(c, partial, completed);
      await setLessonState(hidden.lessonId, "publish");
      await expectNoCredit(c, partial, completed);
    });

    it("024 EARS-31: a doctor who had done the course, the hidden lesson included, keeps it under «keep» and after the republish", async () => {
      const { c, hidden } = await secondHidden();
      const d = await finisher(c);
      const completed = completions(c, d);
      await setLessonState(hidden.lessonId, "unpublish");
      await changeRules(c, HARDER);
      expect(await kept(d)).toEqual([c.courseId]);
      expect(await status(d, c.courseId)).toBe("done");
      await setLessonState(hidden.lessonId, "publish");
      expect(await status(d, c.courseId)).toBe("done");
      expect((await pathOf(c, d)).document?.state).toMatchObject({
        status: "done",
      });
      expect(completed()).toBe(0);
    });

    it("024 EARS-31: a doctor who finishes the visible part WHILE a lesson is hidden completes the course; a later «keep» and the republish leave it done", async () => {
      const c = await buildCourse(h, { lessons: 2 });
      const hidden = c.lessons[1]!;
      const d = await doctor(h);
      const completed = completions(c, d);
      await setLessonState(hidden.lessonId, "unpublish");
      await finishLesson(h, c, d.headers);
      expect(await status(d, c.courseId)).toBe("done");
      expect(await points(d, c.moduleId)).toBe(1);
      await changeRules(c, HARDER);
      expect(await status(d, c.courseId)).toBe("done");
      await setLessonState(hidden.lessonId, "publish");
      expect((await pathOf(c, d)).document?.state).toMatchObject({
        status: "done",
      });
      expect(await status(d, c.courseId)).toBe("done");
      expect(completed()).toBe(1);
    });

    it("024 EARS-31: a course finished WHILE a lesson is hidden stays done after a change that takes nothing from its visible part", async () => {
      const easier = await buildCourse(h, { lessons: 2 });
      const d = await doctor(h);
      await setLessonState(easier.lessons[1]!.lessonId, "unpublish");
      await finishLesson(h, easier, d.headers);
      await changeRules(easier, { "test.threshold": 50 });
      expect(await status(d, easier.courseId)).toBe("done");
      await setLessonState(easier.lessons[1]!.lessonId, "publish");
      expect((await pathOf(easier, d)).document?.state).toMatchObject({
        status: "done",
      });
    });

    it("024 EARS-31: the dialog counts WHILE a lesson is hidden what the save would take", async () => {
      const { c, hidden } = await secondHidden();
      const counted = async (
        [kind, id]: [string, string],
        values: Record<string, unknown>,
      ) => {
        const r = await admin<LearningRuleChangePreview>(
          h,
          "POST",
          `/rules/${kind}/${id}/preview`,
          { payload: { values } },
        );
        expect(r.status, JSON.stringify(r.body)).toBe(200);
        return r.body;
      };
      await setLessonState(hidden.lessonId, "unpublish");
      const course: [string, string] = ["course", c.courseId];
      expect(await counted(course, HARDER)).toEqual({
        affectedDoctors: 0,
        toDone: 0,
        toNotDone: 0,
      });
      await setLessonState(hidden.lessonId, "publish");
      const full = await finisher(c);
      await setLessonState(hidden.lessonId, "unpublish");
      const during = await doctor(h);
      await finishLesson(h, c, during.headers);
      expect(await counted(course, HARDER)).toEqual({
        affectedDoctors: 2,
        toDone: 0,
        toNotDone: 2,
      });

      // A rule of the hidden lesson itself bears on the one who passed it.
      const own: [string, string] = ["lesson", hidden.lessonId];
      const byHand = { "completion.lesson": { condition: "manual-mark" } };
      expect(await counted(own, byHand)).toEqual({
        affectedDoctors: 1,
        toDone: 0,
        toNotDone: 1,
      });
      await changeRules(c, byHand, "keep", own);
      expect(await kept(full)).toEqual(
        [c.courseId, c.moduleId, hidden.lessonId].sort(),
      );
      expect(await kept(during)).toEqual([]);
      for (const d of [full, during])
        expect(await status(d, c.courseId)).toBe("done");
    });

    // ── the republish after such a change (#4960) ──────────────────────────

    /** A rule only the doctors' own steps no longer meet. */
    const BY_HAND = { "completion.lesson": { condition: "manual-mark" } };
    const statuses = async (d: Doctor, ...ids: string[]) =>
      Promise.all(ids.map((id) => status(d, id)));
    /** A course of two lessons and a doctor who has done both; the second is hidden. */
    async function doneThenHidden() {
      const c = await buildCourse(h, { lessons: 2 });
      const hidden = c.lessons[1]!;
      const d = await finisher(c);
      await setLessonState(hidden.lessonId, "unpublish");
      const items = [hidden.lessonId, c.moduleId, c.courseId];
      const own: [string, string] = ["lesson", hidden.lessonId];
      return { c, hidden, d, items, own };
    }

    /** The doctor finished before the edit (the harness clock runs ahead). */
    const finishedBefore = (d: Doctor) =>
      h.pool.query(
        "UPDATE learning_node_status SET since = now() - interval '1 hour' WHERE person_id = $1",
        [d.personId],
      );

    it.each([
      ["the lesson as it was", false],
      ["a step added to it", true],
    ])(
      "024 EARS-31: what «require again» takes WHILE a lesson is hidden, its republish does not give back (%s)",
      async (_name, edited) => {
        const { c, hidden, d, items, own } = await doneThenHidden();
        const preview = await admin<LearningRuleChangePreview>(
          h,
          "POST",
          `/rules/lesson/${hidden.lessonId}/preview`,
          { payload: { values: BY_HAND } },
        );
        expect(preview.body).toEqual({
          affectedDoctors: 1,
          toDone: 0,
          toNotDone: 1,
        });
        await changeRules(c, BY_HAND, "require-again", own);
        // The part the doctors see is done, and reads so until the republish.
        expect(await status(d, c.courseId)).toBe("done");
        expect((await pathOf(c, d)).document?.state).toMatchObject({
          status: "done",
        });

        if (edited) await addStep(hidden.lessonId);
        await setLessonState(hidden.lessonId, "publish");
        for (const s of await statuses(d, ...items)) expect(s).not.toBe("done");
        expect(await kept(d)).toEqual([]);
        const path = await pathOf(c, d);
        expect(path.document?.state).not.toMatchObject({ status: "done" });
        expect(
          path.modules[0]!.lessons.map((l) => l.state.status === "done"),
        ).toEqual([true, false]);

        // The next edit of the lesson does not give it back either.
        await setLessonState(hidden.lessonId, "unpublish");
        await setLessonState(hidden.lessonId, "publish");
        expect(await kept(d)).toEqual([]);
      },
    );

    it("024 EARS-31: the same doctor under «keep» has the lesson, the module and the course after the republish, until a later «require again»", async () => {
      const { c, hidden, d, items, own } = await doneThenHidden();
      await changeRules(c, BY_HAND, "keep", own);
      await addStep(hidden.lessonId);
      await setLessonState(hidden.lessonId, "publish");
      expect(await statuses(d, ...items)).toEqual(["done", "done", "done"]);
      expect(await kept(d)).toEqual([...items].sort());
      expect((await pathOf(c, d)).document?.state).toMatchObject({
        status: "done",
      });

      const later = await doneThenHidden();
      await changeRules(later.c, BY_HAND, "keep", later.own);
      await changeRules(
        later.c,
        { "completion.lesson": { all: [{ condition: "manual-mark" }] } },
        "require-again",
        later.own,
      );
      await setLessonState(later.hidden.lessonId, "publish");
      for (const s of await statuses(later.d, ...later.items))
        expect(s).not.toBe("done");
    });

    it.each([
      ["no change", null],
      ["«require again» saved before the unpublish", "before"],
      ["«require again» saved WHILE the lesson is hidden", "during"],
    ] as const)(
      "024 EARS-31: a republish with a step added keeps the completion of a doctor who meets the rules (%s)",
      async (_name, when) => {
        const c = await buildCourse(h, { lessons: 2 });
        const edited = c.lessons[1]!.lessonId;
        const d = await finisher(c);
        const met = () =>
          changeRules(c, { "test.threshold": 95 }, "require-again");
        if (when === "before") await met();
        await setLessonState(edited, "unpublish");
        if (when === "during") await met();
        await addStep(edited);
        await setLessonState(edited, "publish");
        expect(await statuses(d, edited, c.moduleId, c.courseId)).toEqual([
          "done",
          "done",
          "done",
        ]);
        expect(await kept(d)).toContain(edited);
        const path = await pathOf(c, d);
        expect(path.document?.state).toMatchObject({ status: "done" });
        expect(path.modules[0]!.lessons[1]!.state.status).toBe("done");
      },
    );

    it("024 EARS-31: a step added to the hidden lesson BEFORE the change hides from nobody what the change takes", async () => {
      const saveAfterEdit = async (values: Record<string, unknown>) => {
        const made = await doneThenHidden();
        await finishedBefore(made.d);
        await addStep(made.hidden.lessonId);
        const preview = await admin<LearningRuleChangePreview>(
          h,
          "POST",
          `/rules/lesson/${made.hidden.lessonId}/preview`,
          { payload: { values } },
        );
        await changeRules(made.c, values, "require-again", made.own);
        await setLessonState(made.hidden.lessonId, "publish");
        return { ...made, count: preview.body.toNotDone };
      };
      const fails = await saveAfterEdit(BY_HAND);
      expect(fails.count).toBe(1);
      for (const s of await statuses(fails.d, ...fails.items))
        expect(s).not.toBe("done");
      expect(await kept(fails.d)).toEqual([]);

      const meets = await saveAfterEdit({ "test.threshold": 95 });
      expect(meets.count).toBe(0);
      expect(await statuses(meets.d, ...meets.items)).toEqual([
        "done",
        "done",
        "done",
      ]);
    });

    it("024 EARS-31: a «require again» taken back WHILE the lesson is hidden takes nothing", async () => {
      const { c, hidden, d, items, own } = await doneThenHidden();
      await changeRules(c, BY_HAND, "require-again", own);
      await changeRules(
        c,
        { "completion.lesson": { condition: "all-steps-done" } },
        "keep",
        own,
      );
      await addStep(hidden.lessonId);
      await setLessonState(hidden.lessonId, "publish");
      expect(await statuses(d, ...items)).toEqual(["done", "done", "done"]);
      expect(await kept(d)).toEqual([...items].sort());
    });

    it("024 EARS-31: «require again» leaves the course of its only lesson, hidden, to a doctor who meets the new rules", async () => {
      const c = await buildCourse(h);
      await changeRules(c, {
        "completion.course": { condition: "all-steps-done" },
      });
      const d = await finisher(c);
      const completed = completions(c, d);
      await setLessonState(c.lessonId, "unpublish");
      const preview = await admin<LearningRuleChangePreview>(
        h,
        "POST",
        `/rules/course/${c.courseId}/preview`,
        { payload: { values: { "test.threshold": 95 } } },
      );
      expect(preview.body).toMatchObject({ affectedDoctors: 0, toNotDone: 0 });
      await changeRules(c, { "test.threshold": 95 }, "require-again");
      expect(await statuses(d, c.moduleId, c.courseId)).toEqual([
        "done",
        "done",
      ]);
      await addStep(c.lessonId);
      await setLessonState(c.lessonId, "publish");
      expect(await statuses(d, c.lessonId, c.moduleId, c.courseId)).toEqual([
        "done",
        "done",
        "done",
      ]);
      expect((await pathOf(c, d)).document?.state).toMatchObject({
        status: "done",
      });
      expect(completed()).toBe(0);
    });

    /** Holds the recompute of every change of the course back until `act` is over. */
    async function recomputeHeld(
      c: BuiltCourse,
      act: () => Promise<void>,
    ): Promise<void> {
      const client = await h.pool.connect();
      const lock = [`learning:course:${c.courseId}`];
      try {
        await client.query(
          "SELECT pg_advisory_lock_shared(hashtext($1))",
          lock,
        );
        await act();
        const pending = (await ruleChanges(c)).some((r) => !r.recomputed_at);
        const own = await h.pool.query(
          "SELECT 1 FROM learning_rule_changes WHERE scope_id = ANY($1) AND recomputed_at IS NULL",
          [c.lessons.map((l) => l.lessonId)],
        );
        expect(pending || own.rows.length > 0).toBe(true);
      } finally {
        await client.query(
          "SELECT pg_advisory_unlock_shared(hashtext($1))",
          lock,
        );
        client.release();
      }
      await settled(c);
      for (const l of c.lessons) await ruleChangesSettled(h, l.lessonId);
    }
    const seenSteps = async (lessonId: string) =>
      (
        await h.pool.query<{
          seen_steps: { id: string; type: string }[] | null;
        }>("SELECT seen_steps FROM learning_lessons WHERE id = $1", [lessonId])
      ).rows[0]!.seen_steps;

    it("024 EARS-31: the unpublish stores the steps the doctors saw, an edit leaves them, the publish clears them", async () => {
      const draft = await buildCourse(h, { publish: false });
      expect(await seenSteps(draft.lessonId)).toBeNull();
      const c = await buildCourse(h);
      expect(await seenSteps(c.lessonId)).toBeNull();
      await setLessonState(c.lessonId, "unpublish");
      const seen = [
        { id: c.videoId, type: "video", payload: { durationSec: 60 } },
        { id: c.downloadId, type: "download" },
        { id: c.testId, type: "test", payload: { kind: "exit" } },
      ];
      expect(await seenSteps(c.lessonId)).toMatchObject(seen);
      await addStep(c.lessonId);
      await removeStep(c.downloadId);
      expect(await seenSteps(c.lessonId)).toMatchObject(seen);
      await setLessonState(c.lessonId, "publish");
      expect(await seenSteps(c.lessonId)).toBeNull();
    });

    it("024 EARS-31: «require again» judges a step an earlier edit added, as with the lesson visible", async () => {
      const { c, hidden, d, items, own } = await doneThenHidden();
      await finishedBefore(d);
      await addStep(hidden.lessonId);
      await setLessonState(hidden.lessonId, "publish");
      expect(await statuses(d, ...items)).toEqual(["done", "done", "done"]);
      const credited = await kept(d);
      await setLessonState(hidden.lessonId, "unpublish");
      const met = { "test.threshold": 95 };
      const preview = await admin<LearningRuleChangePreview>(
        h,
        "POST",
        `/rules/lesson/${hidden.lessonId}/preview`,
        { payload: { values: met } },
      );
      expect(preview.body.toNotDone).toBe(1);
      await changeRules(c, met, "require-again", own);
      await setLessonState(hidden.lessonId, "publish");
      for (const s of await statuses(d, ...items)) expect(s).not.toBe("done");
      expect(await kept(d)).toEqual(credited);

      // The same, but this edit removes that step: the doctor meets the rules
      // again and has the lesson as any other, through the next edit too.
      const again = await doneThenHidden();
      const extra = await addStep(again.hidden.lessonId);
      await setLessonState(again.hidden.lessonId, "publish");
      await setLessonState(again.hidden.lessonId, "unpublish");
      await changeRules(again.c, met, "require-again", again.own);
      await removeStep(extra);
      for (const edit of [false, true]) {
        if (edit) {
          await setLessonState(again.hidden.lessonId, "unpublish");
          await addStep(again.hidden.lessonId);
        }
        await setLessonState(again.hidden.lessonId, "publish");
        expect(await statuses(again.d, ...again.items)).toEqual([
          "done",
          "done",
          "done",
        ]);
      }
    });

    it("024 EARS-31: an unrelated «keep» after «require again» gives back nothing it took", async () => {
      const { c, hidden, d, items, own } = await doneThenHidden();
      await changeRules(c, BY_HAND, "require-again", own);
      await changeRules(c, BY_HAND, "keep", ["lesson", c.lessonId]);
      expect(await kept(d)).toEqual([c.lessonId]);
      // A rule of the module itself, which the visible part does not meet either.
      await changeRules(
        c,
        { "completion.module": { condition: "manual-mark" } },
        "keep",
        ["module", c.moduleId],
      );
      expect(await kept(d)).toEqual([c.lessonId]);
      await setLessonState(hidden.lessonId, "publish");
      for (const s of await statuses(d, ...items)) expect(s).not.toBe("done");
      expect(await kept(d)).toEqual([c.lessonId]);
    });

    it("024 EARS-31: another hidden lesson republished first gives back nothing «require again» took", async () => {
      const c = await buildCourse(h, { lessons: 3 });
      const [, taken, other] = c.lessons;
      const d = await finisher(c);
      const completed = completions(c, d);
      await setLessonState(taken!.lessonId, "unpublish");
      await setLessonState(other!.lessonId, "unpublish");
      await changeRules(c, BY_HAND, "require-again", [
        "lesson",
        taken!.lessonId,
      ]);
      await addStep(other!.lessonId);
      await setLessonState(other!.lessonId, "publish");
      expect(await status(d, other!.lessonId)).toBe("done");
      const credited = await kept(d);
      expect(credited).toContain(other!.lessonId);
      expect(credited).not.toContain(c.courseId);
      await finishLesson(h, c, d.headers);
      await setLessonState(taken!.lessonId, "publish");
      for (const s of await statuses(
        d,
        taken!.lessonId,
        c.moduleId,
        c.courseId,
      ))
        expect(s).not.toBe("done");
      expect(await kept(d)).toEqual(credited);
      expect(completed()).toBe(0);
    });

    /** Three lessons; the doctor finishes the course WHILE the last is withdrawn. */
    async function finishedWithoutTheLast() {
      const c = await buildCourse(h, { lessons: 3 });
      const [first, edited, withdrawn] = c.lessons;
      await setLessonState(withdrawn!.lessonId, "unpublish");
      const d = await doctor(h);
      await finishLesson(h, first!, d.headers);
      await finishLesson(h, edited!, d.headers);
      expect(await status(d, c.courseId)).toBe("done");
      await setLessonState(edited!.lessonId, "unpublish");
      return { c, edited: edited!, withdrawn: withdrawn!, d };
    }

    it("024 EARS-31: «require again» of a hidden lesson takes the course also from a doctor who finished it without another withdrawn lesson", async () => {
      const { c, edited, d } = await finishedWithoutTheLast();
      const items = [edited.lessonId, c.moduleId, c.courseId];
      const own: [string, string] = ["lesson", edited.lessonId];
      const preview = await admin<LearningRuleChangePreview>(
        h,
        "POST",
        `/rules/lesson/${edited.lessonId}/preview`,
        { payload: { values: BY_HAND } },
      );
      expect(preview.body.toNotDone).toBe(1);
      await changeRules(c, BY_HAND, "require-again", own);
      await setLessonState(edited.lessonId, "publish");
      for (const s of await statuses(d, ...items)) expect(s).not.toBe("done");
      expect(await kept(d)).toEqual([]);

      // Taken back before the republish, the same change costs nothing, though
      // the withdrawn lesson is still not passed.
      const back = await finishedWithoutTheLast();
      const at: [string, string] = ["lesson", back.edited.lessonId];
      await changeRules(back.c, BY_HAND, "require-again", at);
      await changeRules(
        back.c,
        { "completion.lesson": { condition: "all-steps-done" } },
        "keep",
        at,
      );
      await setLessonState(back.edited.lessonId, "publish");
      expect(
        await statuses(
          back.d,
          back.edited.lessonId,
          back.c.moduleId,
          back.c.courseId,
        ),
      ).toEqual(["done", "done", "done"]);
    });

    it("024 EARS-31: a «require again» the doctor meets takes no course finished without a withdrawn lesson, with the rest of it hidden", async () => {
      const c = await buildCourse(h, { lessons: 2 });
      await changeRules(c, {
        "completion.course": { condition: "all-steps-done" },
      });
      await setLessonState(c.lessons[1]!.lessonId, "unpublish");
      const d = await doctor(h);
      await finishLesson(h, c, d.headers);
      const completed = completions(c, d);
      await setLessonState(c.lessonId, "unpublish");
      const met = { "test.threshold": 95 };
      const preview = await admin<LearningRuleChangePreview>(
        h,
        "POST",
        `/rules/course/${c.courseId}/preview`,
        { payload: { values: met } },
      );
      expect(preview.body.toNotDone).toBe(0);
      await changeRules(c, met, "require-again");
      expect(await status(d, c.courseId)).toBe("done");
      await addStep(c.lessonId);
      await setLessonState(c.lessonId, "publish");
      expect(await statuses(d, c.lessonId, c.moduleId, c.courseId)).toEqual([
        "done",
        "done",
        "done",
      ]);
      expect(completed()).toBe(0);
    });

    it("024 EARS-31: a fact that finishes nothing gives back nothing «require again» took", async () => {
      const { c, hidden, d, items } = await doneThenHidden();
      const completed = completions(c, d);
      await changeRules(c, BY_HAND, "require-again");
      expect(await status(d, c.courseId)).not.toBe("done");
      // Eases the visible lesson alone.
      await changeRules(
        c,
        { "completion.lesson": { condition: "all-steps-done" } },
        "keep",
        ["lesson", c.lessonId],
      );
      const repeat = await call(h, "POST", "/me/learning/facts", d.headers, {
        eventId: randomUUID(),
        source: "web",
        stepId: c.downloadId,
        kind: "opened",
        data: {},
      });
      expect(repeat.status, JSON.stringify(repeat.body)).toBe(200);
      expect(completed()).toBe(0);
      await setLessonState(hidden.lessonId, "publish");
      for (const s of await statuses(d, ...items)) expect(s).not.toBe("done");
      expect(await kept(d)).toEqual([]);
      expect(completed()).toBe(0);
    });

    /**
     * A doctor who has done one lesson, the other withdrawn, and loses it and the
     * module, before or after it is hidden too; the course stands by its steps.
     */
    async function standsByItsSteps(taken: "before" | "after") {
      const c = await buildCourse(h, { lessons: 2 });
      await setLessonState(c.lessons[1]!.lessonId, "unpublish");
      const d = await doctor(h);
      await finishLesson(h, c, d.headers);
      const take = () =>
        changeRules(
          c,
          { "completion.course": { condition: "all-steps-done" }, ...BY_HAND },
          "require-again",
        );
      if (taken === "before") await take();
      await setLessonState(c.lessonId, "unpublish");
      if (taken === "after") await take();
      expect(await status(d, c.courseId)).toBe("done");
      return { c, d };
    }

    it("024 EARS-31: the dialog counts a doctor whose course stands by the steps of a hidden lesson alone", async () => {
      const { c, d } = await standsByItsSteps("before");
      const byLessons = {
        "completion.course": { condition: "lessons-done" },
        ...BY_HAND,
      };
      const preview = await admin<LearningRuleChangePreview>(
        h,
        "POST",
        `/rules/course/${c.courseId}/preview`,
        { payload: { values: byLessons } },
      );
      expect(preview.body.toNotDone).toBe(1);
      await changeRules(c, byLessons, "require-again");
      expect(await status(d, c.courseId)).not.toBe("done");
    });

    it("024 EARS-31: a course that stands by the steps of a hidden lesson alone stays after its republish, the lesson and the module do not", async () => {
      const { c, d } = await standsByItsSteps("after");
      await addStep(c.lessonId);
      await setLessonState(c.lessonId, "publish");
      expect(await status(d, c.courseId)).toBe("done");
      expect(await kept(d)).toEqual([c.courseId]);
      for (const s of await statuses(d, c.lessonId, c.moduleId))
        expect(s).not.toBe("done");

      // A change of the lesson, hidden again, re-judges that credit of the course.
      await setLessonState(c.lessonId, "unpublish");
      const own: [string, string] = ["lesson", c.lessonId];
      const values = { "test.threshold": 95 };
      const preview = await admin<LearningRuleChangePreview>(
        h,
        "POST",
        `/rules/lesson/${c.lessonId}/preview`,
        { payload: { values } },
      );
      expect(preview.body.toNotDone).toBe(1);
      await changeRules(c, values, "require-again", own);
      await setLessonState(c.lessonId, "publish");
      expect(await status(d, c.courseId)).not.toBe("done");
    });

    it("024 EARS-31: a course that stands by the steps of a lesson not done itself stays when that lesson is hidden and the doctor meets the change", async () => {
      const c = await buildCourse(h, { lessons: 2 });
      await changeRules(c, {
        "completion.course": { condition: "all-steps-done" },
        ...BY_HAND,
      });
      await setLessonState(c.lessons[1]!.lessonId, "unpublish");
      const d = await doctor(h);
      await finishLesson(h, c, d.headers);
      expect(await status(d, c.lessonId)).not.toBe("done");
      expect(await status(d, c.courseId)).toBe("done");
      await setLessonState(c.lessonId, "unpublish");
      await changeRules(c, { "test.threshold": 95 }, "require-again");
      expect(await status(d, c.courseId)).toBe("done");
      await addStep(c.lessonId);
      await setLessonState(c.lessonId, "publish");
      expect(await status(d, c.courseId)).toBe("done");
    });

    it("024 EARS-31: what «require again» took from a visible lesson, a fact that finishes nothing does not give back once the lesson is withdrawn", async () => {
      const c = await buildCourse(h, { lessons: 2 });
      const taken = c.lessons[1]!.lessonId;
      const d = await finisher(c);
      const items = [taken, c.moduleId, c.courseId];
      const completed = completions(c, d);
      await changeRules(c, BY_HAND, "require-again", ["lesson", taken]);
      for (const s of await statuses(d, ...items)) expect(s).not.toBe("done");

      await setLessonState(taken, "unpublish");
      const repeat = await call(h, "POST", "/me/learning/facts", d.headers, {
        eventId: randomUUID(),
        source: "web",
        stepId: c.downloadId,
        kind: "opened",
        data: {},
      });
      expect(repeat.status, JSON.stringify(repeat.body)).toBe(200);
      // The doctor reads the course done by its visible part; nothing is issued for it.
      expect((await pathOf(c, d)).document?.state).toMatchObject({
        status: "done",
      });
      expect(await status(d, c.courseId)).not.toBe("done");
      expect(completed()).toBe(0);

      await setLessonState(taken, "publish");
      for (const s of await statuses(d, ...items)) expect(s).not.toBe("done");
      expect(await kept(d)).toEqual([]);
      expect(completed()).toBe(0);
    });

    /** The module's club, which the rules do not count, attended by the doctor; clears the mark. */
    async function uncountedMark(c: BuiltCourse, d: Doctor) {
      const club = await seedEvent();
      await setClub(c, club);
      const reg = await attend(d, club);
      return async () => {
        await marks.setAttendance(club, reg, DAY, false);
        expect(await factsOf(d, "club-attended-withdrawn")).toHaveLength(1);
      };
    }

    it.each([
      ["before the lesson was withdrawn", false],
      ["WHILE it is hidden, a visible one too", true],
    ])(
      "024 EARS-31: a cleared mark the rules do not count gives back nothing «require again» took (%s)",
      async (_name, whileHidden) => {
        const c = await buildCourse(h, { lessons: 2 });
        const taken = c.lessons[1]!.lessonId;
        const d = await finisher(c);
        const items = [taken, c.moduleId, c.courseId];
        const clearMark = await uncountedMark(c, d);
        const completed = completions(c, d);
        if (whileHidden) {
          await setLessonState(taken, "unpublish");
          await changeRules(c, BY_HAND, "require-again");
          // Eases the visible lesson alone.
          await changeRules(
            c,
            { "completion.lesson": { condition: "all-steps-done" } },
            "keep",
            ["lesson", c.lessonId],
          );
        } else {
          await changeRules(c, BY_HAND, "require-again", ["lesson", taken]);
          await setLessonState(taken, "unpublish");
        }
        await clearMark();
        for (const s of await statuses(d, c.moduleId, c.courseId))
          expect(s).not.toBe("done");
        expect(completed()).toBe(0);
        await setLessonState(taken, "publish");
        for (const s of await statuses(d, ...items)) expect(s).not.toBe("done");
        expect(await kept(d)).toEqual([]);
        expect(completed()).toBe(0);
      },
    );

    it("024 EARS-31: a cleared mark the rules do not count takes no course whose only lesson is hidden", async () => {
      const c = await buildCourse(h);
      await changeRules(c, {
        "completion.course": { condition: "all-steps-done" },
      });
      const d = await finisher(c);
      const clearMark = await uncountedMark(c, d);
      const completed = completions(c, d);
      await setLessonState(c.lessonId, "unpublish");
      await clearMark();
      expect(await status(d, c.courseId)).toBe("done");
      expect(await kept(d)).toEqual([]);
      await addStep(c.lessonId);
      await setLessonState(c.lessonId, "publish");
      expect(await statuses(d, c.lessonId, c.moduleId, c.courseId)).toEqual([
        "done",
        "done",
        "done",
      ]);
      expect(completed()).toBe(0);
    });

    it("024 EARS-31: a cleared mark takes the course that needed it, also WHILE another lesson is hidden", async () => {
      const c = await buildCourse(h, { lessons: 2 });
      const event = await seedEvent();
      await added(c.lessonId, event);
      await settled(c);
      const d = await finisher(c);
      const reg = await attend(d, event);
      expect(await status(d, c.courseId)).toBe("done");
      const other = c.lessons[1]!.lessonId;
      await setLessonState(other, "unpublish");
      await marks.setAttendance(event, reg, DAY, false);
      expect(await statuses(d, c.moduleId)).toEqual(["done"]);
      expect(await status(d, c.courseId)).not.toBe("done");
      await setLessonState(other, "publish");
      expect(await status(d, c.courseId)).not.toBe("done");
      expect(await kept(d)).toEqual([]);
    });

    it("024 EARS-31: a republish waits for the doctor's own write and leaves what it finished anew", async () => {
      const { c, hidden, d, own } = await doneThenHidden();
      await changeRules(c, BY_HAND, "require-again", own);
      const client = await h.pool.connect();
      try {
        // A write of the doctor that finishes the course anew, not committed yet.
        await client.query("BEGIN");
        await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
          `learning:${d.personId}:${c.courseId}`,
        ]);
        await client.query(
          "UPDATE learning_node_status SET since = now() + interval '1 day' WHERE person_id = $1 AND item_id = $2",
          [d.personId, c.courseId],
        );
        const publish = setLessonState(hidden.lessonId, "publish");
        expect(await settledOrBlocked(publish)).toBe("blocked");
        await client.query("COMMIT");
        await publish;
      } finally {
        await client.query("ROLLBACK");
        client.release();
      }
      expect(await status(d, c.courseId)).toBe("done");
      expect(await kept(d)).toEqual([c.courseId]);
      for (const s of await statuses(d, hidden.lessonId, c.moduleId))
        expect(s).not.toBe("done");
    });

    it("024 EARS-31: the doctor's own fact takes no course that stands with the hidden lesson counted", async () => {
      const c = await buildCourse(h, { lessons: 2 });
      const hidden = c.lessons[1]!;
      await changeRules(c, {
        "completion.course": {
          all: [
            { condition: "lessons-done" },
            { condition: "opened", step: hidden.downloadId },
          ],
        },
      });
      const d = await finisher(c);
      const completed = completions(c, d);
      expect(await status(d, c.courseId)).toBe("done");
      await setLessonState(hidden.lessonId, "unpublish");
      await finishLesson(h, c, d.headers);
      expect(await status(d, c.courseId)).toBe("done");
      await setLessonState(hidden.lessonId, "publish");
      expect(await status(d, c.courseId)).toBe("done");
      expect(completed()).toBe(0);
    });

    it("024 EARS-31: an exit test replaced BEFORE the change is judged as the doctors passed it", async () => {
      const EXIT = { condition: "test-passed", test: "exit" };
      const replaceTestThenChange = async (values: Record<string, unknown>) => {
        const made = await doneThenHidden();
        const { lessonId, testId } = made.hidden;
        await removeStep(testId);
        const test = await admin(h, "POST", "/steps", {
          payload: {
            lessonId,
            type: "test",
            title: "Новый тест",
            durationMin: 3,
            payload: {
              kind: "exit",
              questions: [
                {
                  text: "Вопрос",
                  options: [
                    { text: "Верно", correct: true },
                    { text: "Неверно", correct: false },
                  ],
                },
              ],
            },
          },
        });
        expect(test.status, JSON.stringify(test.body)).toBe(201);
        const preview = await admin<LearningRuleChangePreview>(
          h,
          "POST",
          `/rules/lesson/${lessonId}/preview`,
          { payload: { values } },
        );
        await changeRules(made.c, values, "require-again", made.own);
        await setLessonState(lessonId, "publish");
        return { ...made, count: preview.body.toNotDone };
      };
      const fails = await replaceTestThenChange({
        "completion.lesson": { all: [EXIT, { condition: "manual-mark" }] },
      });
      expect(fails.count).toBe(1);
      for (const s of await statuses(fails.d, ...fails.items))
        expect(s).not.toBe("done");
      expect(await kept(fails.d)).toEqual([]);

      const meets = await replaceTestThenChange({ "test.threshold": 95 });
      expect(meets.count).toBe(0);
      expect(await statuses(meets.d, ...meets.items)).toEqual([
        "done",
        "done",
        "done",
      ]);
    });

    it("024 EARS-24: a reason left on a completed item costs the doctor nothing at a republish", async () => {
      const c = await buildCourse(h, { lessons: 2 });
      const edited = c.lessons[1]!.lessonId;
      const d = await finisher(c);
      await changeRules(c, { "test.threshold": 95 }, "require-again");
      const items = [edited, c.moduleId, c.courseId];
      await h.pool.query(
        `UPDATE learning_node_status SET reason_rule_change_id =
           (SELECT id FROM learning_rule_changes WHERE scope_id = $1 ORDER BY at DESC LIMIT 1)
         WHERE person_id = $2 AND item_id = ANY($3)`,
        [c.courseId, d.personId, items],
      );
      await setLessonState(edited, "unpublish");
      await addStep(edited);
      await setLessonState(edited, "publish");
      expect(await statuses(d, ...items)).toEqual(["done", "done", "done"]);
      expect(await kept(d)).toEqual([...items].sort());
    });

    it("024 EARS-31: a course the doctor's participation brings back before the recompute is theirs at the republish", async () => {
      const { c, hidden, d } = await doneThenHidden();
      const event = await seedEvent();
      // The recompute opens the first transaction after the save's. It waits
      // here, before it asks for the course: attendance would queue behind it.
      const transaction = deps.transaction.bind(deps);
      const spy = vi.spyOn(deps, "transaction");
      let between: string | undefined;
      const res = await meanwhile(
        async () => {
          spy.mockImplementationOnce(async (run) => {
            await attend(d, event);
            between = await status(d, c.courseId);
            await addStep(hidden.lessonId);
            await setLessonState(hidden.lessonId, "publish");
            return transaction(run);
          });
        },
        () => add(c.lessonId, event, { earnedProgress: "require-again" }),
        "finishLesson",
      );
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      await settled(c);
      spy.mockRestore();
      expect(between).toBe("done");
      expect(await status(d, c.courseId)).toBe("done");
      expect(await kept(d)).toContain(c.courseId);
    });

    it("024 EARS-31: a «require again» taken back takes nothing, also where no recompute has run by the republish", async () => {
      const { c, hidden, d, items, own } = await doneThenHidden();
      const save = async (
        values: Record<string, unknown>,
        earnedProgress: "keep" | "require-again",
      ) => {
        const r = await setRules(h, ...own, values, { earnedProgress });
        expect(r.status, JSON.stringify(r.body)).toBe(200);
      };
      await recomputeHeld(c, async () => {
        await save(BY_HAND, "require-again");
        await save(
          { "completion.lesson": { condition: "all-steps-done" } },
          "keep",
        );
        const { rows } = await h.pool.query<{ item: string; done: boolean }>(
          `SELECT item_ref AS item, (data ->> 'done')::boolean AS done
           FROM learning_facts WHERE person_id = $1 AND kind = 'completion-rejudged'
           ORDER BY occurred_at, item_ref`,
          [d.personId],
        );
        expect(rows).toEqual(
          [false, true].flatMap((done) =>
            [...items].sort().map((item) => ({ item, done })),
          ),
        );
        await addStep(hidden.lessonId);
        await setLessonState(hidden.lessonId, "publish");
      });
      expect(await statuses(d, ...items)).toEqual(["done", "done", "done"]);
      expect(await kept(d)).toEqual([...items].sort());
    });

    /** Everything a change of the requirements could write for these doctors. */
    const written = async (c: BuiltCourse, ...doctors: Doctor[]) => {
      const people = [doctors.map((d) => d.personId)];
      const rows = async (query: string, params: unknown[]) =>
        (await h.pool.query(query, params)).rows;
      return {
        facts: await rows(
          "SELECT * FROM learning_facts WHERE person_id = ANY($1) ORDER BY id",
          people,
        ),
        projections: await rows(
          "SELECT * FROM learning_node_status WHERE person_id = ANY($1) ORDER BY person_id, item_id",
          people,
        ),
        ruleChanges: await ruleChanges(c),
        lessons: await Promise.all(
          c.lessons.map(async (l) => (await lessonOf(l.lessonId)).body),
        ),
      };
    };
    const lessonHidden = [
      { path: "participation", message: REFUSED.lessonUnpublished },
    ];

    it("024 EARS-65: an event is not made required on a lesson hidden after its publish, so «keep» credits no doctor who passed only the other lessons", async () => {
      const c = await buildCourse(h, { lessons: 2 });
      const hidden = c.lessons[1]!.lessonId;
      const row = await added(hidden, await seedEvent(), {
        participation: "optional",
      });
      const d = await doctor(h);
      await finishLesson(h, c.lessons[0]!, d.headers);
      await setLessonState(hidden, "unpublish");
      const before = await written(c, d);
      const res = await set(hidden, row, {
        participation: "required",
        substituteForId: null,
        earnedProgress: "keep",
      });
      expect(res.status, JSON.stringify(res.body)).toBe(400);
      expect(res.body.errors).toEqual(lessonHidden);
      await settled(c);
      expect(await written(c, d)).toEqual(before);
      await setLessonState(hidden, "publish");
      expect(await kept(d)).toEqual([]);
      expect(await status(d, c.courseId)).not.toBe("done");
    });

    it("024 EARS-65: a doctor who has done the course keeps it when its only lesson is hidden, a required event is refused there, and the lesson is published again", async () => {
      const c = await buildCourse(h);
      const d = await finisher(c);
      expect(await status(d, c.courseId)).toBe("done");
      await setLessonState(c.lessonId, "unpublish");
      const before = await written(c, d);
      const res = await add(c.lessonId, await seedEvent(), {
        earnedProgress: "keep",
      });
      expect(res.status, JSON.stringify(res.body)).toBe(400);
      expect(res.body.errors).toEqual(lessonHidden);
      await settled(c);
      expect(await written(c, d)).toEqual(before);
      await setLessonState(c.lessonId, "publish");
      expect(await status(d, c.courseId)).toBe("done");
      expect((await pathOf(c, d)).document?.state).toMatchObject({
        status: "done",
      });
    });

    it("024 EARS-65: WHILE a lesson published before is hidden, every change of its requirements is refused, by the preview too; its optional events and the mark by hand are not, and its publish lifts the refusal", async () => {
      const c = await buildCourse(h, { lessons: 2 });
      const required = await added(c.lessonId, await seedEvent("ended", -48));
      const met = await added(c.lessonId, await seedEvent("ended", -48));
      const substitute = await added(c.lessonId, await seedEvent(), {
        substituteForId: met,
      });
      const optional = await added(c.lessonId, await seedEvent(), {
        participation: "optional",
      });
      await settled(c);
      const d = await finisher(c);
      await setLessonState(c.lessonId, "unpublish");
      const before = await written(c, d);
      const eventId = await seedEvent();
      const toRequired = { participation: "required", substituteForId: null };
      const toOptional = { participation: "optional", substituteForId: null };
      const attach = { participation: "required", substituteForId: required };
      for (const change of [
        { change: "set", lessonEventId: optional, ...toRequired },
        { change: "set", lessonEventId: required, ...toOptional },
        { change: "add", eventId, ...toRequired },
        { change: "remove", lessonEventId: required },
        { change: "set", lessonEventId: optional, ...attach },
        { change: "add", eventId, ...attach },
        { change: "set", lessonEventId: substitute, ...toOptional },
        { change: "remove", lessonEventId: substitute },
      ] as const) {
        const { change: kind, ...rest } = change;
        const what = JSON.stringify(change);
        const asked = await admin<Problem>(
          h,
          "POST",
          `/lessons/${c.lessonId}/events/preview`,
          { payload: change },
        );
        expect(asked.status, what).toBe(400);
        expect(asked.body.errors, what).toEqual(lessonHidden);
        let saved;
        if ("eventId" in rest)
          saved = await add(c.lessonId, rest.eventId, {
            participation: rest.participation,
            substituteForId: rest.substituteForId,
          });
        else if ("participation" in rest)
          saved = await set(c.lessonId, rest.lessonEventId, {
            participation: rest.participation,
            substituteForId: rest.substituteForId,
          });
        else saved = await remove(c.lessonId, rest.lessonEventId);
        expect(saved.status, `${kind} ${what}`).toBe(400);
        expect(saved.body.errors, what).toEqual(lessonHidden);
      }
      await settled(c);
      expect(await written(c, d)).toEqual(before);

      const another = await added(c.lessonId, await seedEvent(), {
        participation: "optional",
      });
      const moved = await admin<Lesson>(
        h,
        "PUT",
        `/lessons/${c.lessonId}/event-order`,
        {
          payload: {
            lessonEventIds: [another, optional, substitute, met, required],
          },
          ifMatch: (await lessonOf(c.lessonId)).etag!,
        },
      );
      expect(moved.status, JSON.stringify(moved.body)).toBe(200);
      expect((await remove(c.lessonId, another)).status).toBe(200);
      const { rows: accounts } = await h.pool.query<{ email: string }>(
        "SELECT email FROM users WHERE id = $1",
        [d.personId],
      );
      const mark = await admin<Problem>(
        h,
        "POST",
        `/lesson-events/${required}/marks`,
        { payload: { email: accounts[0]!.email }, sid: rulesEditor },
      );
      expect(mark.status, JSON.stringify(mark.body)).toBe(201);
      expect(await ruleChanges(c)).toEqual(before.ruleChanges);

      await setLessonState(c.lessonId, "publish");
      const now = await set(c.lessonId, optional, {
        participation: "required",
      });
      expect(now.status, JSON.stringify(now.body)).toBe(200);
      await settled(c);
    });

    it("024 EARS-62: a lesson unpublished before the course's first publish was open to nobody: its required event counts from the next publish", async () => {
      const c = await buildCourse(h, { lessons: 2, publish: false });
      await added(c.lessonId, await seedEvent());
      await setLessonState(c.lessonId, "publish");
      await setLessonState(c.lessonId, "unpublish");
      expect((await lessonOf(c.lessonId)).body.requirementsInForce).toBe(false);
      await publish(h, { ...c, lessons: c.lessons.slice(1) });
      const d = await doctor(h);
      await finishLesson(h, c.lessons[1]!, d.headers);
      expect(await status(d, c.courseId)).toBe("done");
    });

    it("024 EARS-62: the first publish of a lesson completes the course of a doctor whose event took place while it was a draft, once", async () => {
      const c = await buildCourse(h, { lessons: 2, firstDraft: true });
      const [held, own] = [await seedEvent(), await seedEvent()];
      await added(c.lessons[1]!.lessonId, held);
      await added(c.lessonId, own);
      await settled(c);
      const d = await doctor(h);
      await finishLesson(h, c.lessons[1]!, d.headers);
      const completed = completions(c, d);
      await attend(d, own);
      expect(await status(d, c.courseId)).not.toBe("done");
      await attend(d, held);
      expect(await status(d, c.courseId)).toBe("done");
      await setLessonState(c.lessonId, "publish");
      await settled(c);
      expect(await status(d, c.courseId)).toBe("done");
      // Neither a repeated recompute nor another round of publishing repeats it.
      await h.pool.query(
        "UPDATE learning_rule_changes SET recomputed_at = NULL WHERE scope_id = $1",
        [c.courseId],
      );
      await resumeRuleChanges(deps);
      await setLessonState(c.lessonId, "unpublish");
      await setLessonState(c.lessonId, "publish");
      await settled(c);
      expect(completed()).toBe(1);
    });

    it("024 EARS-31: a pending «require again» that does not cover an item takes no raced completion of it", async () => {
      for (const by of ["the recompute", "the doctor's next fact"] as const) {
        const c = await buildCourse(h);
        // It covers the course's own credit alone, and its recompute was cut short.
        await added(c.lessonId, await seedEvent(), {
          earnedProgress: "require-again",
        });
        await settled(c);
        const d = await doctor(h);
        const transaction = deps.transaction.bind(deps);
        const spy = vi.spyOn(deps, "transaction");
        let between: string | undefined;
        const res = await meanwhile(
          async () => {
            await finishLesson(h, c, d.headers);
            expect(await status(d, c.lessonId)).toBe("done");
            await h.pool.query(
              "UPDATE learning_rule_changes SET recomputed_at = NULL WHERE scope_id = $1",
              [c.courseId],
            );
            if (by === "the recompute") return;
            spy.mockImplementationOnce(async (run) => {
              await call(h, "POST", "/me/learning/facts", d.headers, {
                eventId: eventId(),
                source: "web",
                stepId: c.videoId,
                kind: "position",
                data: { positionSec: 1 },
              });
              between = await status(d, c.lessonId);
              return transaction(run);
            });
          },
          () =>
            setRules(h, "lesson", c.lessonId, {
              "completion.lesson": { condition: "manual-mark" },
            }),
          "finishRules",
        );
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        await ruleChangesSettled(h, c.lessonId);
        spy.mockRestore();
        if (by !== "the recompute") expect(between).toBe("done");
        expect(await kept(d), by).toEqual([c.lessonId, c.moduleId].sort());
        expect(await status(d, c.lessonId), by).toBe("done");
        expect(await status(d, c.courseId), by).not.toBe("done");
      }
    });

    it("024 EARS-65: a change is dated after its locks are taken, so «require again» covers every credit written before it", async () => {
      const c = await buildCourse(h);
      const event = await seedEvent();
      let waited = 0;
      await waitsFor(
        event,
        () => add(c.lessonId, event, { earnedProgress: "require-again" }),
        () => {
          h.advanceClock(60);
          waited = deps.now!().getTime();
        },
      );
      const { rows } = await h.pool.query<{ at: Date }>(
        "SELECT at FROM learning_rule_changes WHERE scope_id = $1",
        [c.courseId],
      );
      expect(rows[0]!.at.getTime()).toBeGreaterThanOrEqual(waited);
      await settled(c);
    });

    // ── several requirements ────────────────────────────────────────────────

    it("024 EARS-62: the required events of two lessons are all needed, and a change of one waits for the event of the other", async () => {
      const c = await buildCourse(h, { lessons: 2 });
      const [one, two] = [await seedEvent(), await seedEvent()];
      await added(c.lessonId, one);
      await waitsFor(one, () => added(c.lessons[1]!.lessonId, two));
      await settled(c);
      expect((await ruleChanges(c)).at(-1)).toMatchObject({
        before: { requiredEvents: [{ eventId: one }] },
      });
      expect(
        (await ruleChanges(c))
          .at(-1)!
          .after.requiredEvents.map((e) => e.eventId)
          .sort(),
      ).toEqual([one, two].sort());
      const d = await finisher(c);
      expect((await pathOf(c, d)).requiredEventsLeft).toBe(2);
      await attend(d, two);
      expect(await status(d, c.courseId)).not.toBe("done");
      expect((await pathOf(c, d)).requiredEventsLeft).toBe(1);
      await attend(d, one);
      expect(await status(d, c.courseId)).toBe("done");
    });

    it("024 EARS-63: one event required by two courses completes both; its end locks and evaluates only the attendees who learn there", async () => {
      const courses = [await buildCourse(h), await buildCourse(h)];
      const event = await seedEvent("live", -2);
      for (const c of courses) {
        await added(c.lessonId, event);
        await settled(c);
      }
      const both = await finisher(courses[0]!);
      await finishLesson(h, courses[1]!, both.headers);
      const single = await finisher(courses[1]!);
      const stranger = await doctor(h);
      const doctors = [both, single, stranger];
      for (const d of doctors) await beat(d, event, 90);
      const completed = courses.map((c) => completions(c, both));

      const lockedPairs = async () => {
        const held: string[] = [];
        for (const [i, d] of doctors.entries())
          for (const [j, c] of courses.entries()) {
            const { rowCount } = await h.pool.query(
              `SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND granted
                 AND database = (SELECT oid FROM pg_database WHERE datname = current_database())
                 AND objid::bigint = (hashtext($1)::bigint & 4294967295)`,
              [`learning:${d.personId}:${c.courseId}`],
            );
            if (rowCount) held.push(`${i}:${j}`);
          }
        return held;
      };
      const points = h.app.get(PointsEngine, { strict: false });
      const record = points.record.bind(points);
      const last = doctors
        .map((d) => d.personId)
        .sort()
        .at(-1);
      let held: string[] = [];
      const spy = vi
        .spyOn(points, "record")
        .mockImplementation(async (tx, fact) => {
          if (fact.type === "attendance.confirmed" && fact.personId === last)
            held = await lockedPairs();
          return record(tx, fact);
        });
      try {
        await events.closeRoom(event, null);
      } finally {
        spy.mockRestore();
      }
      expect(held).toEqual(["0:0", "0:1", "1:1"]);
      for (const c of courses)
        expect(await status(both, c.courseId)).toBe("done");
      expect(await status(single, courses[1]!.courseId)).toBe("done");
      expect(await status(single, courses[0]!.courseId)).toBeUndefined();
      expect(await status(stranger, courses[0]!.courseId)).toBeUndefined();
      expect(completed.map((n) => n())).toEqual([1, 1]);
    });

    it("024 EARS-63: a mark by hand on an event that became a substitute counts for the requirement it now serves", async () => {
      const c = await buildCourse(h);
      const first = await seedEvent("ended", -72);
      const second = await seedEvent("ended", -48);
      const required = await added(c.lessonId, first);
      const later = await added(c.lessonId, second);
      await settled(c);
      const d = await finisher(c);
      const { rows } = await h.pool.query<{ email: string }>(
        "SELECT email FROM users WHERE id = $1",
        [d.personId],
      );
      const mark = await admin(h, "POST", `/lesson-events/${later}/marks`, {
        payload: { email: rows[0]!.email },
      });
      expect(mark.status, JSON.stringify(mark.body)).toBe(201);
      expect((await pathOf(c, d)).requiredEventsLeft).toBe(1);
      const res = await set(c.lessonId, later, {
        participation: "required",
        substituteForId: required,
      });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      await settled(c);
      expect(await status(d, c.courseId)).toBe("done");
      const read = await marksOf(c, d);
      expect(read[later]!.attendance).toBe("recorded");
      expect(read[required]!.attendance).toBe("met-by-other");
    });

    it("024 EARS-64: a cancelled event awaits no replacement WHENEVER its requirement has another substitute, a past one included", async () => {
      const c = await buildCourse(h);
      const required = await added(c.lessonId, await seedEvent("ended", -96));
      const past = await seedEvent();
      await added(c.lessonId, past, { substituteForId: required });
      await setEvent(past, "state = 'ended'");
      const event = await seedEvent();
      const cancelled = await added(c.lessonId, event, {
        substituteForId: required,
      });
      await setEvent(event, CANCELLED);
      expect((await marksOf(c))[cancelled]!.awaitingReplacement).toBe(false);
    });

    // ── a wait that ends in a refusal ───────────────────────────────────────

    it("024 EARS-65: a requirement change, a publish, a mark and the end of a room that wait too long answer 503 RESOURCE_BUSY, nothing changed", async () => {
      const [changed, published] = [
        await buildCourse(h),
        await buildCourse(h, { lessons: 2, firstDraft: true }),
      ];
      const event = await seedEvent("live", -1);
      await added(published.lessonId, event);
      await settled(published);
      const d = await doctor(h);
      const reg = await register(d, event);
      const { rows } = await h.pool.query<{ version: number; day: string }>(
        `SELECT version, to_char(starts_at AT TIME ZONE 'Europe/Moscow', 'YYYY-MM-DD') AS day
           FROM events WHERE id = $1`,
        [event],
      );
      const { version, day } = rows[0]!;
      const etags = await Promise.all(
        [changed, published].map((c) => lessonOf(c.lessonId)),
      );
      const onEvent = (
        method: "POST" | "PUT",
        path: string,
        payload?: object,
      ) =>
        h.app.inject({
          method,
          url: `/v1/admin/events/${event}/${path}`,
          headers: {
            ...DEVICE,
            ...adminHeaders(h.adminSid),
            "if-match": `W/"${version}"`,
          },
          ...(payload ? { payload } : {}),
        });
      const client = await h.pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
          `learning:event:${event}`,
        ]);
        const [change, publishing, mark] = await Promise.all([
          admin<Problem>(h, "POST", `/lessons/${changed.lessonId}/events`, {
            payload: { eventId: event, participation: "required" },
            ifMatch: etags[0]!.etag!,
          }),
          admin<Problem>(h, "POST", `/lessons/${published.lessonId}/publish`, {
            ifMatch: etags[1]!.etag!,
          }),
          onEvent("PUT", `registrations/${reg}/attendance/${day}`, {
            present: true,
          }),
        ]);
        // After the change: both hold the event's row.
        const close = await onEvent("POST", "close");
        for (const r of [change, publishing])
          expect(r).toMatchObject({
            status: 503,
            body: { errorCode: "RESOURCE_BUSY" },
          });
        for (const r of [mark, close]) {
          expect(r.statusCode, r.payload).toBe(503);
          expect(JSON.parse(r.payload)).toMatchObject({
            code: "RESOURCE_BUSY",
          });
        }
      } finally {
        await client.query("ROLLBACK");
        client.release();
      }
      expect((await lessonOf(changed.lessonId)).body.events).toEqual([]);
      expect((await lessonOf(published.lessonId)).body.state).toBe("draft");
      expect(await factsOf(d, "event-attended")).toEqual([]);
      const { rows: after } = await h.pool.query(
        "SELECT state FROM events WHERE id = $1",
        [event],
      );
      expect(after).toEqual([{ state: "live" }]);
      // The waits themselves take most of the default 5 s.
    }, 30_000);
  },
);
