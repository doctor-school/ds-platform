import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Test, type TestingModule } from "@nestjs/testing";
import type { DrizzleHandle } from "@ds/db";
import { EventPresenceSchema } from "@ds/schemas";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type pg from "pg";
import { AppModule } from "../../src/app.module.js";
import {
  DRIZZLE_DB,
  DRIZZLE_POOL,
} from "../../src/database/database.tokens.js";
import { EventsService } from "../../src/events/events.service.js";
import { PointsEngine } from "../../src/points/engine/points-engine.service.js";
import { RegistrationRepository } from "../../src/registration/registration.repository.js";
import { AttendanceFactsProducer } from "../../src/room/attendance-facts.producer.js";
import { PresenceExportService } from "../../src/room/presence-export.service.js";
import { ROOM_HEARTBEAT_INTERVAL_SECONDS } from "../../src/room/room.tokens.js";
import {
  deleteEventFixture,
  deleteUserFixture,
} from "../setup/fixture-cleanup.js";
import { eventClassificationSql } from "../setup/event-classification.js";

// ADR-0016 design §2.19 (#4491) — the computed outcome of a registration: the end
// of an event writes one for each, a desk mark after the end corrects it, the
// 025 / 024 facts of the end and the 006 EARS-5 sponsor export read it, and the
// backfill migration states the same rule. Runs on the stand's Postgres; skips
// when DATABASE_URL or IDP_ISSUER is absent.
const DRIZZLE_DIR = resolve(__dirname, "../../drizzle");
const MIGRATION = readFileSync(
  resolve(
    DRIZZLE_DIR,
    readdirSync(DRIZZLE_DIR).find((f) =>
      f.endsWith("_4491_computed_outcomes.sql"),
    )!,
  ),
  "utf8",
);
const DAY_1 = "2026-12-01";
const DAY_2 = "2026-12-02";

/** The cadence of the migration, and the default of the server. */
const N = 60;

interface Outcome {
  attended: boolean;
  minutes: number | null;
  completed: boolean;
  basis: string;
  rule_version: number | null;
}
const computed = (
  attended: boolean,
  minutes: number | null,
  completed: boolean,
): Outcome => ({
  attended,
  minutes,
  completed,
  basis: "computed",
  rule_version: 1,
});

describe.skipIf(!process.env.DATABASE_URL || !process.env.IDP_ISSUER)(
  "4491 the computed outcome of a registration (e2e)",
  () => {
    let moduleRef: TestingModule;
    let pool: pg.Pool;
    let events: EventsService;
    let marks: RegistrationRepository;
    let exports: PresenceExportService;
    const eventIds: string[] = [];
    const subs: string[] = [];

    beforeAll(async () => {
      moduleRef = await Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(ROOM_HEARTBEAT_INTERVAL_SECONDS)
        .useValue(N)
        .compile();
      pool = moduleRef.get<pg.Pool>(DRIZZLE_POOL);
      events = moduleRef.get(EventsService);
      marks = moduleRef.get(RegistrationRepository);
      exports = moduleRef.get(PresenceExportService);
    });

    afterEach(async () => {
      for (const id of eventIds.splice(0)) await deleteEventFixture(pool, id);
      for (const sub of subs.splice(0))
        await deleteUserFixture(pool, "zitadel_sub", sub);
    });

    afterAll(async () => {
      await moduleRef?.close();
    });

    async function seedEvent(
      o: {
        state?: string;
        format?: string;
        origin?: string;
        durationMin?: number;
      } = {},
    ): Promise<string> {
      const id = randomUUID();
      await pool.query(
        `INSERT INTO events (id, slug, title, school, starts_at, duration_min, state, participation_format, origin, kind_id, audience)
         VALUES ($1, $2, 'Событие', 'Школа', now() - interval '3 hours', $3, $4, $5, $6, ${eventClassificationSql()})`,
        [
          id,
          `outcome-${id.slice(0, 8)}`,
          o.durationMin ?? 100,
          o.state ?? "live",
          o.format ?? "online",
          o.origin ?? "platform",
        ],
      );
      eventIds.push(id);
      return id;
    }

    async function seedUser(role = "doctor_guest"): Promise<string> {
      const sub = `outcome-${randomUUID()}`;
      subs.push(sub);
      const { rows } = await pool.query<{ id: string }>(
        "INSERT INTO users (zitadel_sub, email, role) VALUES ($1, $2, $3) RETURNING id",
        [sub, `${sub}@ds.test`, role],
      );
      return rows[0]!.id;
    }

    async function beat(userId: string, eventId: string, minutes: number) {
      await pool.query(
        `INSERT INTO presence_beats (user_id, event_id, beat_at)
         SELECT $1, $2, to_timestamp((floor(extract(epoch FROM now()) / ${N}) - i) * ${N} + s)
           FROM generate_series(1, $3::int) i, unnest(ARRAY[0, 7]) s`,
        [userId, eventId, minutes],
      );
    }

    /** A signed-up person with `minutes` of beats, each from two tabs. */
    async function signedUp(
      eventId: string,
      o: { minutes?: number; retired?: boolean; role?: string } = {},
    ): Promise<{ userId: string; reg: string }> {
      const userId = await seedUser(o.role);
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO registrations (user_id, event_id, record_status, deleted_at)
         VALUES ($1, $2, $3::text::record_status, CASE WHEN $3::text = 'retired' THEN now() END) RETURNING id`,
        [userId, eventId, o.retired ? "retired" : "active"],
      );
      if (o.minutes) await beat(userId, eventId, o.minutes);
      return { userId, reg: rows[0]!.id };
    }

    async function putOutcome(
      reg: string,
      basis: "migrated" | "corrected-manually" | "computed",
      o: { attended: boolean; minutes: number | null; completed: boolean },
    ) {
      await pool.query(
        `INSERT INTO participation_outcomes (registration_id, attended, minutes, completed, basis, rule_version)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          reg,
          o.attended,
          o.minutes,
          o.completed,
          basis,
          basis === "migrated" ? null : 1,
        ],
      );
    }

    const outcomeOf = async (reg: string): Promise<Outcome | undefined> =>
      (
        await pool.query<Outcome>(
          `SELECT attended, minutes, completed, basis, rule_version
             FROM participation_outcomes WHERE registration_id = $1`,
          [reg],
        )
      ).rows[0];

    const rowOf = async (reg: string) =>
      (
        await pool.query(
          "SELECT * FROM participation_outcomes WHERE registration_id = $1",
          [reg],
        )
      ).rows[0];

    const markDay = (
      eventId: string,
      reg: string,
      present = true,
      day = DAY_1,
    ) => marks.setAttendance(eventId, reg, day, present);
    const end = (eventId: string) => events.closeRoom(eventId, null);
    const setState = (eventId: string, state: string) =>
      pool.query("UPDATE events SET state = $2 WHERE id = $1", [
        eventId,
        state,
      ]);

    const pointsFacts = async (eventId: string) =>
      (
        await pool.query<{ person_id: string; attributes: unknown }>(
          `SELECT person_id, attributes FROM points_facts
            WHERE ref_id = $1 ORDER BY person_id`,
          [eventId],
        )
      ).rows;
    const learningFacts = async (eventId: string) =>
      (
        await pool.query<{ person_id: string; data: unknown }>(
          `SELECT person_id, data FROM learning_facts
            WHERE item_ref = $1 ORDER BY person_id`,
          [eventId],
        )
      ).rows;

    /** The presence share in force. */
    const shareNow = async () =>
      Number(
        (
          await pool.query<{ v: string }>(
            `SELECT parameters->>'value' AS v FROM points_rule_versions
              WHERE rule_id = 'setting.presence.share' AND effective_from <= now()
              ORDER BY version DESC LIMIT 1`,
          )
        ).rows[0]!.v,
      );

    it("#4491: the end of a broadcast gives every active registration a row — at the share, under it, one minute, no beat", async () => {
      const eventId = await seedEvent();
      const share = await shareNow();
      const at = await signedUp(eventId, { minutes: share });
      const under = await signedUp(eventId, { minutes: share - 1 });
      const brief = await signedUp(eventId, { minutes: 1 });
      const absent = await signedUp(eventId);
      const long = await signedUp(eventId, { minutes: 130 });

      await end(eventId);

      expect(await outcomeOf(at.reg)).toEqual(computed(true, share, true));
      expect(await outcomeOf(under.reg)).toEqual(
        computed(true, share - 1, false),
      );
      expect(await outcomeOf(brief.reg)).toEqual(computed(true, 1, false));
      expect(await outcomeOf(absent.reg)).toEqual(computed(false, 0, false));
      expect(await outcomeOf(long.reg)).toEqual(computed(true, 130, true));
    });

    it("#4491: an event held only in person gives NULL minutes; a mark on any day is attendance, never completion", async () => {
      const eventId = await seedEvent({ format: "offline" });
      const marked = await signedUp(eventId);
      const cleared = await signedUp(eventId);
      const unmarked = await signedUp(eventId);
      await markDay(eventId, marked.reg, true, DAY_2);
      await markDay(eventId, cleared.reg);
      await markDay(eventId, cleared.reg, false);
      // Before the end a mark makes no outcome.
      expect(await outcomeOf(marked.reg)).toBeUndefined();

      await end(eventId);

      expect(await outcomeOf(marked.reg)).toEqual(computed(true, null, false));
      expect(await outcomeOf(cleared.reg)).toEqual(
        computed(false, null, false),
      );
      expect(await outcomeOf(unmarked.reg)).toEqual(
        computed(false, null, false),
      );
      expect(await pointsFacts(eventId)).toEqual([]);
    });

    it("#4491: a hybrid event gives a marked person without a beat 0 minutes", async () => {
      const eventId = await seedEvent({ format: "hybrid" });
      const marked = await signedUp(eventId);
      await markDay(eventId, marked.reg);
      await end(eventId);
      expect(await outcomeOf(marked.reg)).toEqual(computed(true, 0, false));
      expect(await pointsFacts(eventId)).toEqual([]);
    });

    it("#4491: a mark set or cleared after the end changes `attended` alone, also on a hidden event", async () => {
      const eventId = await seedEvent({ format: "hybrid" });
      const absent = await signedUp(eventId);
      const watched = await signedUp(eventId, { minutes: 50 });
      await end(eventId);

      await markDay(eventId, absent.reg);
      expect(await outcomeOf(absent.reg)).toEqual(computed(true, 0, false));
      const once = await rowOf(absent.reg);
      await markDay(eventId, absent.reg, true, DAY_2);
      await markDay(eventId, absent.reg, false, DAY_1);
      expect(await rowOf(absent.reg)).toEqual(once);
      await setState(eventId, "hidden");
      await markDay(eventId, absent.reg, false, DAY_2);
      expect(await outcomeOf(absent.reg)).toEqual(computed(false, 0, false));

      // The beats of a doctor who watched outlive the mark.
      await markDay(eventId, watched.reg);
      await markDay(eventId, watched.reg, false);
      expect(await outcomeOf(watched.reg)).toEqual(computed(true, 50, true));
    });

    it("#4491: a mark after the end makes the row of a registration that has none", async () => {
      const eventId = await seedEvent({ format: "offline" });
      await end(eventId);
      const late = await signedUp(eventId);
      const lateClear = await signedUp(eventId);
      await markDay(eventId, late.reg);
      await markDay(eventId, lateClear.reg, false);
      expect(await outcomeOf(late.reg)).toEqual(computed(true, null, false));
      expect(await outcomeOf(lateClear.reg)).toEqual(
        computed(false, null, false),
      );
    });

    it("#4491: marks and clears of several days at once leave the outcome agreeing with the marks", async () => {
      const eventId = await seedEvent({ format: "offline" });
      const { reg } = await signedUp(eventId);
      await end(eventId);
      const days = [DAY_1, DAY_2, "2026-12-03", "2026-12-04"];
      await Promise.all(days.map((day) => markDay(eventId, reg, true, day)));
      expect((await outcomeOf(reg))?.attended).toBe(true);
      await Promise.all(days.map((day) => markDay(eventId, reg, false, day)));
      expect((await outcomeOf(reg))?.attended).toBe(false);
    });

    it("#4491: a mark that meets the end of the event is in the outcome, whichever commits first", async () => {
      const eventId = await seedEvent({ format: "offline" });
      const people = await Promise.all(
        Array.from({ length: 6 }, () => signedUp(eventId)),
      );
      await Promise.all([
        ...people.slice(0, 3).map((p) => markDay(eventId, p.reg)),
        end(eventId),
        ...people.slice(3).map((p) => markDay(eventId, p.reg)),
      ]);
      for (const p of people)
        expect(await outcomeOf(p.reg)).toEqual(computed(true, null, false));
    });

    it("#4491: a retired registration gets a row only when its doctor was in the room, and its fact names no registration; without any registration there is neither outcome nor fact", async () => {
      const eventId = await seedEvent();
      const left = await signedUp(eventId, { retired: true });
      const watched = await signedUp(eventId, { retired: true, minutes: 40 });
      const stranger = await seedUser();
      await beat(stranger, eventId, 40);

      await end(eventId);

      expect(await outcomeOf(left.reg)).toBeUndefined();
      expect(await outcomeOf(watched.reg)).toEqual(computed(true, 40, true));
      expect(await pointsFacts(eventId)).toEqual([
        {
          person_id: watched.userId,
          attributes: { presenceSharePercent: 40, registrationId: null },
        },
      ]);
      expect((await learningFacts(eventId)).map((f) => f.person_id)).toEqual([
        watched.userId,
      ]);
    });

    it("#4491: an outcome that was migrated or corrected by hand stays as it is, at the end and at a mark", async () => {
      const eventId = await seedEvent({ format: "hybrid" });
      const migrated = await signedUp(eventId, { minutes: 90 });
      const corrected = await signedUp(eventId);
      await putOutcome(migrated.reg, "migrated", {
        attended: false,
        minutes: 5,
        completed: false,
      });
      await putOutcome(corrected.reg, "corrected-manually", {
        attended: false,
        minutes: 0,
        completed: false,
      });
      const before = [await rowOf(migrated.reg), await rowOf(corrected.reg)];
      await end(eventId);
      await markDay(eventId, migrated.reg);
      await markDay(eventId, corrected.reg);
      expect([await rowOf(migrated.reg), await rowOf(corrected.reg)]).toEqual(
        before,
      );
      // The old platform's minutes make no points (§2.19).
      expect(await pointsFacts(eventId)).toEqual([]);
    });

    it("#4491: an event of the old platform gets no computed outcome, not by a mark either", async () => {
      const eventId = await seedEvent({
        origin: "legacy",
        state: "in_archive",
        format: "offline",
      });
      const bare = await signedUp(eventId);
      const carried = await signedUp(eventId);
      await putOutcome(carried.reg, "migrated", {
        attended: false,
        minutes: null,
        completed: false,
      });
      const before = await rowOf(carried.reg);
      await markDay(eventId, bare.reg);
      await markDay(eventId, carried.reg);
      expect(await outcomeOf(bare.reg)).toBeUndefined();
      expect(await rowOf(carried.reg)).toEqual(before);
    });

    it("025 EARS-9: the facts of the end carry the share and the registration of the beats, below the setting too, for participants alone; the same end again changes nothing", async () => {
      const eventId = await seedEvent({ durationMin: 90 });
      const people = [
        { ...(await signedUp(eventId, { minutes: 61 })), share: 67 },
        { ...(await signedUp(eventId, { minutes: 1 })), share: 1 },
        { ...(await signedUp(eventId, { minutes: 95 })), share: 100 },
      ].sort((a, b) => (a.userId < b.userId ? -1 : 1));
      await signedUp(eventId);
      const staff = await signedUp(eventId, {
        minutes: 50,
        role: "platform_admin",
      });

      await end(eventId);

      const points = people.map((p) => ({
        person_id: p.userId,
        attributes: { presenceSharePercent: p.share, registrationId: p.reg },
      }));
      const learning = people.map((p) => ({
        person_id: p.userId,
        data: { how: "online", share: p.share },
      }));
      expect(await pointsFacts(eventId)).toEqual(points);
      expect(await learningFacts(eventId)).toEqual(learning);
      // Staff are signed up like anybody, but are no participants (003 EARS-26).
      expect(await outcomeOf(staff.reg)).toEqual(computed(true, 50, true));

      const rows = () =>
        Promise.all([...people, staff].map((p) => rowOf(p.reg)));
      const before = await rows();
      const publish = await moduleRef
        .get<DrizzleHandle["db"]>(DRIZZLE_DB)
        .transaction((tx) =>
          moduleRef.get(AttendanceFactsProducer).recordEventEnd(tx, {
            id: eventId,
            durationMin: 90,
            endedAt: new Date(),
          }),
        );
      await publish();
      expect(await rows()).toEqual(before);
      expect(await pointsFacts(eventId)).toEqual(points);
      expect(await learningFacts(eventId)).toEqual(learning);
    });

    it("#4491: an end that is rolled back leaves no outcome", async () => {
      const eventId = await seedEvent();
      const { reg } = await signedUp(eventId, { minutes: 40 });
      const points = moduleRef.get(PointsEngine);
      const spy = vi
        .spyOn(points, "record")
        .mockRejectedValue(new Error("no points"));
      try {
        await expect(end(eventId)).rejects.toThrow("no points");
      } finally {
        spy.mockRestore();
      }
      expect(await outcomeOf(reg)).toBeUndefined();
    });

    it("006 EARS-5: the export lists those who attended, from the outcomes and not from the beats", async () => {
      const eventId = await seedEvent({ format: "hybrid" });
      const watched = await signedUp(eventId, { minutes: 40 });
      const marked = await signedUp(eventId);
      await signedUp(eventId);
      await signedUp(eventId, { minutes: 40, role: "platform_admin" });
      await markDay(eventId, marked.reg);
      await end(eventId);
      // Were the beats read again, the minutes would follow them.
      await pool.query("DELETE FROM presence_beats WHERE event_id = $1", [
        eventId,
      ]);

      const result = EventPresenceSchema.parse(
        await exports.exportEvent(eventId),
      );
      expect(result).toEqual({
        eventId,
        doctors: [
          {
            userId: watched.userId,
            eventId,
            minutes: 40,
            attended: true,
            completed: true,
            basis: "computed",
          },
          {
            userId: marked.userId,
            eventId,
            minutes: 0,
            attended: true,
            completed: false,
            basis: "computed",
          },
        ].sort((a, b) => (a.userId < b.userId ? -1 : 1)),
      });
    });

    it("006 EARS-5 / 043 EARS-16: a migrated outcome is exported, a person of the old platform only with the partner consent", async () => {
      const eventId = await seedEvent({
        origin: "legacy",
        state: "in_archive",
      });
      const native = await signedUp(eventId);
      const old = await signedUp(eventId);
      const oldAbsent = await signedUp(eventId);
      for (const p of [native, old])
        await putOutcome(p.reg, "migrated", {
          attended: true,
          minutes: 77,
          completed: false,
        });
      await putOutcome(oldAbsent.reg, "migrated", {
        attended: false,
        minutes: 3,
        completed: false,
      });
      for (const p of [old, oldAbsent])
        await pool.query(
          "INSERT INTO old_platform_people (user_id, consent_source) VALUES ($1, 'form-checkbox')",
          [p.userId],
        );
      const row = (userId: string) => ({
        userId,
        eventId,
        minutes: 77,
        attended: true,
        completed: false,
        basis: "migrated",
      });
      expect((await exports.exportEvent(eventId)).doctors).toEqual([
        row(native.userId),
      ]);
      for (const p of [old, oldAbsent])
        await pool.query(
          "INSERT INTO consent_records (user_id, purpose, version) VALUES ($1, 'partner-data-sharing', '2026-09')",
          [p.userId],
        );
      expect((await exports.exportEvent(eventId)).doctors).toEqual(
        [row(native.userId), row(old.userId)].sort((a, b) =>
          a.userId < b.userId ? -1 : 1,
        ),
      );
    });

    it("006 EARS-5: an event that has not ended is refused by name and state", async () => {
      for (const state of ["draft", "published", "live"]) {
        const eventId = await seedEvent({ state });
        await expect(exports.exportEvent(eventId)).rejects.toThrow(
          `event ${eventId} has not ended (state: ${state})`,
        );
      }
      await expect(exports.exportEvent("no-such-event")).rejects.toThrow(
        "event not found: no-such-event",
      );
    });

    it("#4491: the backfill migration gives the events that ended before the rows the rule gives, and a second run adds nothing", async () => {
      /** The same people on an event of every kind that can have ended. */
      const people = async (eventId: string) => {
        const share = await shareNow();
        const at = await signedUp(eventId, { minutes: share });
        const under = await signedUp(eventId, { minutes: share - 1 });
        const absent = await signedUp(eventId);
        const marked = await signedUp(eventId);
        const cleared = await signedUp(eventId);
        const left = await signedUp(eventId, { retired: true });
        const leftWatched = await signedUp(eventId, {
          retired: true,
          minutes: 7,
        });
        await markDay(eventId, marked.reg);
        await markDay(eventId, cleared.reg);
        await markDay(eventId, cleared.reg, false);
        return [at, under, absent, marked, cleared, left, leftWatched];
      };
      const cases = [
        { format: "online" },
        { format: "hybrid", durationMin: 90 },
        { format: "offline" },
        { format: "online", durationMin: 0 },
      ];
      const byRule: (Outcome | undefined)[][] = [];
      const backfilled: string[][] = [];
      for (const c of cases) {
        const ended = await seedEvent(c);
        const regs = (await people(ended)).map((p) => p.reg);
        await end(ended);
        byRule.push(await Promise.all(regs.map(outcomeOf)));
        const before = await seedEvent(c);
        backfilled.push((await people(before)).map((p) => p.reg));
        await setState(before, "ended");
      }
      const hidden = await seedEvent();
      const onHidden = await signedUp(hidden, { minutes: 40 });
      await setState(hidden, "hidden");
      const live = await seedEvent();
      const onLive = await signedUp(live, { minutes: 40 });
      const legacy = await seedEvent({ origin: "legacy", state: "hidden" });
      const onLegacy = await signedUp(legacy, { minutes: 40 });
      const migrated = await signedUp(hidden, { minutes: 40 });
      await putOutcome(migrated.reg, "migrated", {
        attended: false,
        minutes: null,
        completed: false,
      });
      const migratedBefore = await rowOf(migrated.reg);

      const client = await pool.connect();
      const seen = async (reg: string) =>
        (
          await client.query<Outcome>(
            `SELECT attended, minutes, completed, basis, rule_version
               FROM participation_outcomes WHERE registration_id = $1`,
            [reg],
          )
        ).rows[0];
      const count = async (table: string) =>
        (await client.query(`SELECT count(*) AS n FROM ${table}`)).rows[0];
      try {
        // Rolled back: the stand's other ended events keep what they have.
        await client.query("BEGIN");
        const others = ["points_facts", "learning_facts", "message_log"];
        const before = await Promise.all(others.map(count));
        await client.query(MIGRATION);
        for (const [i, regs] of backfilled.entries()) {
          const rows: (Outcome | undefined)[] = [];
          for (const reg of regs) rows.push(await seen(reg));
          expect(rows, JSON.stringify(cases[i])).toEqual(byRule[i]);
        }
        expect(await seen(onHidden.reg)).toEqual(computed(true, 40, true));
        expect(await seen(onLive.reg)).toBeUndefined();
        expect(await seen(onLegacy.reg)).toBeUndefined();
        expect(await seen(migrated.reg)).toMatchObject({
          basis: "migrated",
          attended: false,
          minutes: null,
        });
        expect(await rowOf(migrated.reg)).toEqual(migratedBefore);
        expect(await Promise.all(others.map(count))).toEqual(before);
        expect((await client.query(MIGRATION)).rowCount).toBe(0);
      } finally {
        await client.query("ROLLBACK");
        client.release();
      }
    });
  },
);
