import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { EventsService } from "../../src/events/events.service.js";
import { PointsEngine } from "../../src/points/engine/points-engine.service.js";
import { RegistrationRepository } from "../../src/registration/registration.repository.js";
import { ROOM_HEARTBEAT_INTERVAL_SECONDS } from "../../src/room/room.tokens.js";
import { adminHeaders } from "../setup/admin-session.js";
import { eventClassificationSql } from "../setup/event-classification.js";
import { deleteEventFixture } from "../setup/fixture-cleanup.js";
import {
  DEVICE,
  admin,
  answersFor,
  bootHarness,
  buildCourse,
  call,
  doctor,
  eventId as clientEventId,
  ruleChangesSettled,
  setRules,
  VIDEO_SEC,
  type BuiltCourse,
  type Harness,
  type Problem,
} from "./harness.js";

// 024 EARS-3, EARS-63 (V-37, #4198) — attendance of an event as learning facts:
// `event-attended` for any event and `club-attended` for the modules whose club
// it is, written by the system from a `present` mark (044) and from the room's
// presence when the event ends (006); a withdrawn mark takes the credit back.

const MIGRATION = readFileSync(
  resolve(__dirname, "../../drizzle/0101_4198_event_attendance_facts.sql"),
  "utf8",
);
const DAY_1 = "2026-12-01";
const DAY_2 = "2026-12-02";
const EVENT_MIN = 100;

interface FactRow {
  id: string;
  event_id: string;
  kind: string;
  item_ref: string;
  data: Record<string, unknown>;
  source: string;
}

describe.skipIf(!process.env.DATABASE_URL || !process.env.IDP_ISSUER)(
  "024 learning — event attendance facts (e2e)",
  () => {
    let h: Harness;
    let events: EventsService;
    let marks: RegistrationRepository;
    let intervalSeconds: number;

    beforeAll(async () => {
      h = await bootHarness();
      events = h.app.get(EventsService, { strict: false });
      marks = h.app.get(RegistrationRepository, { strict: false });
      intervalSeconds = h.app.get<number>(ROOM_HEARTBEAT_INTERVAL_SECONDS, {
        strict: false,
      });
    });

    // Every suite of this database reads the events and the attendance marks, so
    // they go with their registrations and beats; a module's club unlinks by its
    // FK. The facts are append-only: they stay, and so do their doctors.
    const made: string[] = [];

    afterAll(async () => {
      if (h) for (const id of made) await deleteEventFixture(h.pool, id);
      await h?.close();
    });

    async function seedEvent(state = "live"): Promise<string> {
      const id = randomUUID();
      made.push(id);
      await h.pool.query(
        `INSERT INTO events (id, slug, title, school, starts_at, duration_min, state, participation_format, kind_id, audience)
         VALUES ($1, $2, 'Событие', 'Школа', now() - interval '2 hours', $3, $4, 'hybrid', ${eventClassificationSql("doctors")})`,
        [id, `attend-${id.slice(0, 8)}`, EVENT_MIN, state],
      );
      return id;
    }

    async function register(personId: string, event: string): Promise<string> {
      const { rows } = await h.pool.query<{ id: string }>(
        "INSERT INTO registrations (user_id, event_id) VALUES ($1, $2) RETURNING id",
        [personId, event],
      );
      return rows[0]!.id;
    }

    /** Presence worth `percent` % of the event, on distinct heartbeat buckets. */
    async function beat(
      personId: string,
      event: string,
      percent: number,
      seconds = intervalSeconds,
    ): Promise<void> {
      const n = Math.ceil((percent * EVENT_MIN * 60) / 100 / seconds);
      const start = Math.floor(Date.now() / 1000 / seconds) - n - 1;
      await h.pool.query(
        `INSERT INTO presence_beats (user_id, event_id, beat_at)
         SELECT $1, $2, to_timestamp(($3::bigint + i) * $4) FROM generate_series(1, $5::int) i`,
        [personId, event, start, seconds, n],
      );
    }

    const mark = (event: string, reg: string, present = true, day = DAY_1) =>
      marks.setAttendance(event, reg, day, present);
    const end = (event: string) => events.closeRoom(event, null);

    /** The person's attendance facts on an event, in recorded order. */
    async function factsOf(
      personId: string,
      event: string,
    ): Promise<FactRow[]> {
      const { rows } = await h.pool.query<FactRow>(
        `SELECT id, event_id, kind, item_ref, data, source FROM learning_facts
          WHERE person_id = $1 AND (item_ref = $2 OR data->>'event' = $2::text)
          ORDER BY recorded_at, kind DESC, event_id`,
        [personId, event],
      );
      return rows;
    }
    const kinds = async (personId: string, event: string) =>
      (await factsOf(personId, event)).map((f) => f.kind).sort();

    async function setClub(
      c: BuiltCourse,
      clubEventId: string | null,
    ): Promise<void> {
      const course = await admin<{
        modules: { id: string; version: number }[];
      }>(h, "GET", `/courses/${c.courseId}`);
      const module = course.body.modules.find((m) => m.id === c.moduleId)!;
      const r = await admin(h, "PATCH", `/modules/${c.moduleId}`, {
        payload: { clubEventId },
        ifMatch: `W/"${module.version}"`,
      });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
    }

    const status = async (personId: string, itemId: string) =>
      (
        await h.pool.query<{ status: string }>(
          "SELECT status FROM learning_node_status WHERE person_id = $1 AND item_id = $2",
          [personId, itemId],
        )
      ).rows[0]?.status;

    const pointsFacts = async (ref: string) =>
      Number(
        (
          await h.pool.query<{ n: string }>(
            "SELECT count(*) AS n FROM points_facts WHERE ref_id = $1",
            [ref],
          )
        ).rows[0]!.n,
      );

    async function finishLesson(
      c: BuiltCourse,
      headers: Record<string, string>,
    ): Promise<void> {
      const fact = async (body: Record<string, unknown>) => {
        const r = await call(h, "POST", "/me/learning/facts", headers, {
          eventId: clientEventId(),
          source: "web",
          ...body,
        });
        expect(r.status, JSON.stringify(r.body)).toBe(200);
      };
      for (const positionSec of [VIDEO_SEC / 2, VIDEO_SEC]) {
        await fact({
          stepId: c.videoId,
          kind: "position",
          data: { positionSec },
        });
        h.advanceClock(VIDEO_SEC / 2);
      }
      await fact({ stepId: c.downloadId, kind: "opened", data: {} });
      const attempt = await call<{
        attemptId: string;
        questions: { id: string }[];
      }>(h, "POST", `/me/learning/tests/${c.testId}/attempts`, headers);
      expect(attempt.status, JSON.stringify(attempt.body)).toBe(201);
      const submitted = await call(
        h,
        "POST",
        `/me/learning/attempts/${attempt.body.attemptId}/submit`,
        headers,
        { answers: answersFor(c, attempt.body) },
      );
      expect(submitted.status, JSON.stringify(submitted.body)).toBe(200);
    }

    it("024 EARS-63: a `present` mark on an event no lesson refers to writes one offline fact; the same mark again adds nothing; a registration alone writes none", async () => {
      const [d, other, event] = [
        await doctor(h),
        await doctor(h),
        await seedEvent("published"),
      ];
      const reg = await register(d.personId, event);
      await register(other.personId, event);
      expect(await mark(event, reg)).toBe(true);
      await mark(event, reg);
      expect(await factsOf(d.personId, event)).toEqual([
        expect.objectContaining({
          event_id: `learning:event-attended:offline:${d.personId}:${event}`,
          kind: "event-attended",
          item_ref: event,
          data: { how: "offline" },
          source: "system",
        }),
      ]);
      expect(await factsOf(other.personId, event)).toEqual([]);
    });

    it("024 EARS-63: the event's end writes one online fact per doctor with the share of presence, however small; a registered absentee gets none", async () => {
      const event = await seedEvent();
      const [long, brief, absent] = [
        await doctor(h),
        await doctor(h),
        await doctor(h),
      ];
      for (const d of [long, brief, absent]) await register(d.personId, event);
      await beat(long.personId, event, 85);
      await beat(brief.personId, event, 1);
      await end(event);
      expect(await factsOf(long.personId, event)).toEqual([
        expect.objectContaining({
          event_id: `learning:event-attended:online:${long.personId}:${event}`,
          kind: "event-attended",
          item_ref: event,
          data: { how: "online", share: 85 },
          source: "system",
        }),
      ]);
      expect((await factsOf(brief.personId, event)).map((f) => f.data)).toEqual(
        [{ how: "online", share: 1 }],
      );
      expect(await factsOf(absent.personId, event)).toEqual([]);
    });

    it("024 EARS-63: a hybrid event attended both ways gives both facts, and nothing reaches 025 from them", async () => {
      const event = await seedEvent();
      const d = await doctor(h);
      const reg = await register(d.personId, event);
      await mark(event, reg);
      expect(await pointsFacts(event)).toBe(0);
      await beat(d.personId, event, 80);
      await end(event);
      expect(
        (await factsOf(d.personId, event)).map((f) => f.data["how"]).sort(),
      ).toEqual(["offline", "online"]);
      // Only the room's own 025 `attendance.confirmed` (025 EARS-9).
      expect(await pointsFacts(event)).toBe(1);
      // Withdrawing the mark leaves the online fact standing.
      await mark(event, reg, false);
      expect(await kinds(d.personId, event)).toEqual([
        "event-attended",
        "event-attended",
        "event-attended-withdrawn",
      ]);
    });

    it("024 EARS-63: of two marked days one cleared keeps the fact, the last one cleared withdraws it, a clear again adds nothing and a later mark records it anew", async () => {
      const event = await seedEvent("published");
      const d = await doctor(h);
      const reg = await register(d.personId, event);
      await mark(event, reg, true, DAY_1);
      await mark(event, reg, true, DAY_2);
      await mark(event, reg, false, DAY_1);
      expect(await kinds(d.personId, event)).toEqual(["event-attended"]);
      await mark(event, reg, false, DAY_2);
      await mark(event, reg, false, DAY_2);
      expect(await kinds(d.personId, event)).toEqual([
        "event-attended",
        "event-attended-withdrawn",
      ]);
      await mark(event, reg, true, DAY_2);
      await mark(event, reg, true, DAY_1);
      const ids = (await factsOf(d.personId, event)).map((f) => f.event_id);
      const base = `offline:${d.personId}:${event}`;
      expect(ids.sort()).toEqual(
        [
          `learning:event-attended:${base}`,
          `learning:event-attended:${base}:2`,
          `learning:event-attended-withdrawn:${base}`,
        ].sort(),
      );
      await mark(event, reg, false, DAY_1);
      await mark(event, reg, false, DAY_2);
      expect(
        (await factsOf(d.personId, event)).map((f) => f.event_id),
      ).toContain(`learning:event-attended-withdrawn:${base}:2`);
    });

    it("024 EARS-63: concurrent marks and clears of one doctor leave the facts agreeing with the marks", async () => {
      const event = await seedEvent("published");
      const d = await doctor(h);
      const reg = await register(d.personId, event);
      const days = ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"];
      const standing = async () => {
        const all = await kinds(d.personId, event);
        const withdrawn = all.filter((k) => k.endsWith("-withdrawn")).length;
        return all.length - 2 * withdrawn;
      };
      await Promise.all(days.map((day) => mark(event, reg, true, day)));
      expect(await standing()).toBe(1);
      expect(await kinds(d.personId, event)).toHaveLength(1);
      await Promise.all(days.map((day) => mark(event, reg, false, day)));
      expect(await standing()).toBe(0);
      expect(await kinds(d.personId, event)).toHaveLength(2);
    });

    it("024 EARS-3: with the club in completion a `present` mark completes the module, and its withdrawal turns the module back without touching the points", async () => {
      const c = await buildCourse(h);
      const event = await seedEvent("published");
      await setClub(c, event);
      const rules = await setRules(h, "course", c.courseId, {
        "course.clubInCompletion": true,
      });
      expect(rules.status, JSON.stringify(rules.body)).toBe(200);
      const d = await doctor(h);
      const reg = await register(d.personId, event);
      await finishLesson(c, d.headers);
      expect(await status(d.personId, c.lessonId)).toBe("done");
      expect(await status(d.personId, c.moduleId)).not.toBe("done");

      await mark(event, reg);
      const club = (await factsOf(d.personId, event)).find(
        (f) => f.kind === "club-attended",
      );
      expect(club).toMatchObject({
        event_id: `learning:club-attended:offline:${d.personId}:${c.moduleId}:${event}`,
        item_ref: c.moduleId,
        data: { event, how: "offline" },
        source: "system",
      });
      expect(await status(d.personId, c.moduleId)).toBe("done");
      expect(await status(d.personId, c.courseId)).toBe("done");
      expect(await pointsFacts(c.moduleId)).toBe(1);
      const cause = await h.pool.query<{ cause_id: string }>(
        "SELECT cause_id FROM learning_node_status WHERE person_id = $1 AND item_id = $2",
        [d.personId, c.moduleId],
      );
      expect(cause.rows[0]!.cause_id).toBe(club!.id);

      await mark(event, reg, false);
      expect(await status(d.personId, c.moduleId)).not.toBe("done");
      expect(await status(d.personId, c.courseId)).not.toBe("done");
      expect(await pointsFacts(c.moduleId)).toBe(1);
      const path = await call<{
        modules: { club: { state: { status: string } } }[];
      }>(h, "GET", `/learning/courses/${c.courseSlug}/path`, d.headers);
      expect(path.body.modules[0]!.club.state.status).toBe("open");

      await mark(event, reg);
      expect(await status(d.personId, c.moduleId)).toBe("done");
    });

    it("044 EARS-34.20: clearing the last standing mark through a former day of a module's club withdraws `club-attended` with `event-attended`", async () => {
      const c = await buildCourse(h);
      const event = await seedEvent("published");
      await setClub(c, event);
      const d = await doctor(h);
      const reg = await register(d.personId, event);
      const move = (startsAt: string) =>
        h.pool.query(
          "UPDATE events SET starts_at = $2, duration_min = 60 WHERE id = $1",
          [event, startsAt],
        );
      const put = (day: string, present: boolean) =>
        call(
          h,
          "PUT",
          `/admin/events/${event}/registrations/${reg}/attendance/${day}`,
          { ...DEVICE, ...adminHeaders(h.adminSid) },
          { present },
        );

      for (const day of [DAY_1, DAY_2]) {
        await move(`${day}T09:00:00.000Z`);
        const set = await put(day, true);
        expect(set.status, JSON.stringify(set.body)).toBe(200);
      }
      await move("2026-12-09T09:00:00.000Z");

      const first = await put(DAY_1, false);
      expect(first.status, JSON.stringify(first.body)).toBe(200);
      expect(await kinds(d.personId, event)).toEqual([
        "club-attended",
        "event-attended",
      ]);
      const last = await put(DAY_2, false);
      expect(last.status, JSON.stringify(last.body)).toBe(200);
      expect(await kinds(d.personId, event)).toEqual([
        "club-attended",
        "club-attended-withdrawn",
        "event-attended",
        "event-attended-withdrawn",
      ]);
    });

    it("024 EARS-63: an event that is the club of two courses takes both course locks of the doctor before the first module's 025 fact", async () => {
      const courses = [await buildCourse(h), await buildCourse(h)];
      const event = await seedEvent();
      const d = await doctor(h);
      for (const c of courses) {
        await setClub(c, event);
        const rules = await setRules(h, "course", c.courseId, {
          "course.clubInCompletion": true,
        });
        expect(rules.status, JSON.stringify(rules.body)).toBe(200);
        await finishLesson(c, d.headers);
      }
      await beat(d.personId, event, 80);

      // At every 025 fact of a completed module: the doctor's course locks the
      // recording transaction itself holds. No second transaction, no timing.
      const points = h.app.get(PointsEngine, { strict: false });
      const record = points.record.bind(points);
      const held: number[] = [];
      const spy = vi
        .spyOn(points, "record")
        .mockImplementation(async (tx, fact) => {
          if (
            fact.type === "module.completed" &&
            fact.personId === d.personId
          ) {
            const keys = courses.map(
              (c) => sql`hashtext(${`learning:${d.personId}:${c.courseId}`})`,
            );
            const { rows } = await tx.execute<{ n: number }>(
              sql`SELECT count(*)::int AS n FROM pg_locks
                 WHERE locktype = 'advisory' AND granted AND pid = pg_backend_pid()
                   AND ((classid::bigint << 32) | objid::bigint) IN (${sql.join(
                     keys.map((k) => sql`${k}::bigint`),
                     sql`, `,
                   )})`,
            );
            held.push(rows[0]!.n);
          }
          return record(tx, fact);
        });
      try {
        await end(event);
      } finally {
        spy.mockRestore();
      }
      expect(held).toEqual([2, 2]);
      for (const c of courses)
        expect(await status(d.personId, c.moduleId)).toBe("done");
    });

    it("024 EARS-63: a rule saved while an event ends is read for the doctors that follow", async () => {
      const c = await buildCourse(h);
      const event = await seedEvent();
      await setClub(c, event);
      await setRules(h, "course", c.courseId, {
        "course.clubInCompletion": true,
      });
      const doctors = [await doctor(h), await doctor(h)];
      for (const d of doctors) {
        await finishLesson(c, d.headers);
        await beat(d.personId, event, 60);
      }
      // The end goes doctor by doctor in ascending id; the first one's own 025
      // fact comes after their evaluation and before the second doctor's.
      const [first, second] = doctors.map((d) => d.personId).sort();
      const points = h.app.get(PointsEngine, { strict: false });
      const record = points.record.bind(points);
      const spy = vi
        .spyOn(points, "record")
        .mockImplementation(async (tx, fact) => {
          if (fact.type === "attendance.confirmed" && fact.personId === first) {
            const saved = await setRules(h, "module", c.moduleId, {
              "club.onlinePresenceShare": 50,
            });
            expect(saved.status, JSON.stringify(saved.body)).toBe(200);
          }
          return record(tx, fact);
        });
      try {
        await end(event);
      } finally {
        spy.mockRestore();
      }
      await ruleChangesSettled(h, c.moduleId);
      const { rows } = await h.pool.query(
        "SELECT status, cause_kind FROM learning_node_status WHERE person_id = $1 AND item_id = $2",
        [second, c.moduleId],
      );
      // `fact`: the end itself completed it, not the save's recompute.
      expect(rows).toEqual([{ status: "done", cause_kind: "fact" }]);
    });

    it("024 EARS-3: an online share below `club.onlinePresenceShare` records the club fact and does not meet the condition; 70 → 50 meets it with no new fact", async () => {
      const c = await buildCourse(h);
      const event = await seedEvent();
      await setClub(c, event);
      await setRules(h, "course", c.courseId, {
        "course.clubInCompletion": true,
      });
      const [d, enough] = [await doctor(h), await doctor(h)];
      await finishLesson(c, d.headers);
      await finishLesson(c, enough.headers);
      await beat(d.personId, event, 60);
      await beat(enough.personId, event, 70);
      await end(event);
      expect(
        (await factsOf(d.personId, event)).find(
          (f) => f.kind === "club-attended",
        ),
      ).toMatchObject({ data: { event, how: "online", share: 60 } });
      expect(await status(d.personId, c.moduleId)).not.toBe("done");
      expect(await status(enough.personId, c.moduleId)).toBe("done");
      const before = await factsOf(d.personId, event);

      const saved = await setRules(h, "module", c.moduleId, {
        "club.onlinePresenceShare": 50,
      });
      expect(saved.status, JSON.stringify(saved.body)).toBe(200);
      await ruleChangesSettled(h, c.moduleId);
      expect(await status(d.personId, c.moduleId)).toBe("done");
      expect(await factsOf(d.personId, event)).toEqual(before);
    });

    it("024 EARS-3: setting a module's club to an event already attended writes the missing facts; a replaced club keeps the credit; a withdrawn mark takes it back after the relink", async () => {
      const c = await buildCourse(h);
      const [first, second] = [
        await seedEvent("published"),
        await seedEvent("published"),
      ];
      await setRules(h, "course", c.courseId, {
        "course.clubInCompletion": true,
      });
      const [d, cleared] = [await doctor(h), await doctor(h)];
      const reg = await register(d.personId, first);
      const clearedReg = await register(cleared.personId, first);
      await finishLesson(c, d.headers);
      await mark(first, reg);
      await mark(first, clearedReg);
      await mark(first, clearedReg, false);

      await setClub(c, first);
      expect(await kinds(d.personId, first)).toEqual([
        "club-attended",
        "event-attended",
      ]);
      expect(await kinds(cleared.personId, first)).not.toContain(
        "club-attended",
      );
      expect(await status(d.personId, c.moduleId)).toBe("done");

      await setClub(c, second);
      expect(await kinds(d.personId, first)).toEqual([
        "club-attended",
        "event-attended",
      ]);
      expect(await factsOf(d.personId, second)).toEqual([]);
      // A repeat of the first link adds nothing.
      await setClub(c, first);
      await setClub(c, second);
      expect(await kinds(d.personId, first)).toHaveLength(2);

      await mark(first, reg, false);
      expect(await kinds(d.personId, first)).toEqual([
        "club-attended",
        "club-attended-withdrawn",
        "event-attended",
        "event-attended-withdrawn",
      ]);
      expect(await status(d.personId, c.moduleId)).not.toBe("done");
      // The mark set again gives back what its withdrawal took.
      await mark(first, reg);
      expect(await status(d.personId, c.moduleId)).toBe("done");
    });

    it("024 EARS-3: a club fact on a course never published is stored and projects nothing", async () => {
      const c = await buildCourse(h, { publish: false });
      const event = await seedEvent("published");
      await setClub(c, event);
      const d = await doctor(h);
      await mark(event, await register(d.personId, event));
      expect(await kinds(d.personId, event)).toEqual([
        "club-attended",
        "event-attended",
      ]);
      expect(await status(d.personId, c.moduleId)).toBeUndefined();
    });

    it("024 EARS-63: the fact intake refuses both kinds, their withdrawals and the server's event ids from a client", async () => {
      const c = await buildCourse(h);
      const d = await doctor(h);
      for (const kind of [
        "event-attended",
        "club-attended",
        "event-attended-withdrawn",
        "club-attended-withdrawn",
      ]) {
        const r = await call<Problem>(
          h,
          "POST",
          "/me/learning/facts",
          d.headers,
          {
            eventId: clientEventId(),
            stepId: c.videoId,
            source: "web",
            kind,
            data: {},
          },
        );
        expect(r.status, kind).toBe(400);
      }
      const { rows } = await h.pool.query(
        "SELECT 1 FROM learning_facts WHERE person_id = $1",
        [d.personId],
      );
      expect(rows).toEqual([]);
    });

    it("024 EARS-63: the backfill writes the runtime's facts from beats and marks recorded earlier, and a second run adds nothing", async () => {
      const c = await buildCourse(h);
      const [ended, hidden, archived, live, marked] = [
        await seedEvent("ended"),
        await seedEvent("hidden"),
        await seedEvent("in_archive"),
        await seedEvent("live"),
        await seedEvent("published"),
      ];
      await setClub(c, ended);
      const [d, other, staff] = [
        await doctor(h),
        await doctor(h),
        await doctor(h),
      ];
      await h.pool.query(
        "UPDATE users SET role = 'platform_admin' WHERE id = $1",
        [staff.personId],
      );
      // Production's cadence: the migration's buckets are 60 seconds.
      await beat(d.personId, ended, 45, 60);
      await beat(d.personId, ended, 45, 60);
      await beat(staff.personId, ended, 45, 60);
      for (const event of [hidden, archived, live])
        await beat(d.personId, event, 45, 60);
      const reg = await register(d.personId, marked);
      const otherReg = await register(other.personId, marked);
      await h.pool.query(
        `INSERT INTO registration_attendance (registration_id, day, present)
         VALUES ($1, $3, true), ($1, $4, true), ($2, $3, false)`,
        [reg, otherReg, DAY_1, DAY_2],
      );

      const run = async () => {
        for (const statement of MIGRATION.split("--> statement-breakpoint"))
          await h.pool.query(statement);
      };
      await run();
      expect(await factsOf(d.personId, ended)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            event_id: `learning:event-attended:online:${d.personId}:${ended}`,
            item_ref: ended,
            data: { how: "online", share: 45 },
            source: "system",
          }),
          expect.objectContaining({
            event_id: `learning:club-attended:online:${d.personId}:${c.moduleId}:${ended}`,
            item_ref: c.moduleId,
            data: { event: ended, how: "online", share: 45 },
            source: "system",
          }),
        ]),
      );
      expect(await factsOf(d.personId, marked)).toEqual([
        expect.objectContaining({
          event_id: `learning:event-attended:offline:${d.personId}:${marked}`,
          data: { how: "offline" },
        }),
      ]);
      // An ended event hidden or archived since keeps its participation.
      for (const event of [hidden, archived])
        expect((await factsOf(d.personId, event)).map((f) => f.data)).toEqual([
          { how: "online", share: 45 },
        ]);
      expect(await factsOf(d.personId, live)).toEqual([]);
      expect(await factsOf(staff.personId, ended)).toEqual([]);
      expect(await factsOf(other.personId, marked)).toEqual([]);

      const total = async () =>
        (
          await h.pool.query(
            "SELECT count(*) AS n FROM learning_facts WHERE person_id = ANY($1::uuid[])",
            [[d.personId, other.personId, staff.personId]],
          )
        ).rows[0];
      const before = await total();
      await run();
      expect(await total()).toEqual(before);
      // The runtime continues from the backfilled facts.
      await mark(marked, reg, false, DAY_1);
      await mark(marked, reg, false, DAY_2);
      expect(await kinds(d.personId, marked)).toEqual([
        "event-attended",
        "event-attended-withdrawn",
      ]);
      await run();
      expect(await kinds(d.personId, marked)).toHaveLength(2);
    });

    it("024 EARS-3: `club.onlinePresenceShare` resolves 70 from the platform, is set at the course and the module, and is refused at the school and outside 1…100", async () => {
      const c = await buildCourse(h, { publish: false });
      const effective = async () =>
        (
          await admin<{
            effective: { key: string; value: unknown; level: string }[];
          }>(h, "GET", `/rules/module/${c.moduleId}`)
        ).body.effective.find((e) => e.key === "club.onlinePresenceShare");
      expect(await effective()).toMatchObject({ value: 70, level: "platform" });
      const set = (kind: string, id: string, value: unknown) =>
        setRules(h, kind, id, { "club.onlinePresenceShare": value });
      expect((await set("course", c.courseId, 60)).status).toBe(200);
      expect(await effective()).toMatchObject({ value: 60, level: "course" });
      expect((await set("module", c.moduleId, 50)).status).toBe(200);
      expect(await effective()).toMatchObject({ value: 50, level: "module" });
      expect((await set("school", c.schoolId, 60)).status).toBe(400);
      expect((await set("module", c.moduleId, 0)).status).toBe(400);
      expect((await set("module", c.moduleId, 101)).status).toBe(400);
    });
  },
);
