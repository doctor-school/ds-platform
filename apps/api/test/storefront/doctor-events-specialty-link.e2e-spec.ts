import { randomUUID } from "node:crypto";
import { VersioningType } from "@nestjs/common";
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import {
  type DoctorEventsFeed,
  DoctorEventsFeedSchema,
  type DoctorEventsMonthGrid,
  doctorEventsFeedDayOf,
  type EventPageView,
  type EventsLiveRead,
  type FeedEvents,
  type MonthlyEventCount,
} from "@ds/schemas";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AppModule } from "../../src/app.module.js";
import { DRIZZLE_POOL } from "../../src/database/database.tokens.js";
import { SPECIALTY_CHOICE_COOKIE_NAME } from "../../src/storefront/specialty-choice.cookie.js";
import { eventClassificationSql } from "../setup/event-classification.js";
import {
  deleteEventFixture,
  deleteUserFixture,
} from "../setup/fixture-cleanup.js";
import {
  bookSpecialty,
  linkEventSpecialties,
} from "../setup/specialty-fixtures.js";

/**
 * 019 EARS-3 (#2612) — a scope reads the event's specialty link together with
 * its directions, and every read of the doctor storefront means the same by it:
 * the feed, the month grid and its counts, the live strip, the 018 block, the
 * «is the default scope empty» check and the 020 split of the sign-ups.
 *
 *   own, shared ── ownDir ──(adjacency)──▶ adjDir ── adjacent, shared
 *   sibling     ── ownDir                  otherDir ── unrelated
 *   lonely, silent: no direction at all
 */
describe.skipIf(!process.env.DATABASE_URL)(
  "#2612 the doctor feed reads the specialty link (e2e)",
  () => {
    let app: NestFastifyApplication;
    let pool: pg.Pool;
    type Entry = { id: string; code: string; name: string };
    const book = {} as Record<
      | "own"
      | "adjacent"
      | "unrelated"
      | "sibling"
      | "shared"
      | "lonely"
      | "silent",
      Entry
    >;
    const events: Record<string, string> = {};
    const directions: string[] = [];
    const links: string[] = [];
    const edges: string[] = [];
    const subs: string[] = [];

    // The whole set sits in the next month, so one grid holds it.
    const nextMonth = (() => {
      const [y, m] = doctorEventsFeedDayOf(new Date()).split("-").map(Number);
      return m === 12
        ? `${y! + 1}-01`
        : `${y}-${String(m! + 1).padStart(2, "0")}`;
    })();
    const on = (day: number) => `${nextMonth}-${day}T12:00:00+03:00`;

    async function direction(name: string, ...specialties: Entry[]) {
      const id = randomUUID();
      await pool.query(
        "INSERT INTO directions (id, slug, title, status, first_published_at) VALUES ($1, $2, $3, 'published', now())",
        [id, `link-${id}`, `${name} ${id.slice(0, 8)}`],
      );
      directions.push(id);
      for (const specialty of specialties) {
        const { rows } = await pool.query<{ id: string }>(
          "INSERT INTO direction_specialties (direction_id, specialty_minzdrav_id) VALUES ($1, $2) RETURNING id",
          [id, specialty.id],
        );
        links.push(rows[0]!.id);
      }
      return id;
    }

    async function event(
      name: string,
      startsAt: string,
      classified: { specialties?: Entry[]; directionIds?: string[] },
      state = "published",
    ) {
      const id = randomUUID();
      await pool.query(
        `INSERT INTO events (id, slug, title, school, starts_at, duration_min, state, hide_sign_up_count, kind_id, audience)
         VALUES ($1, $2, $3, 'Школа', $4, 60, $5, false, ${eventClassificationSql("doctors")})`,
        [id, `link-${id}`, name, startsAt, state],
      );
      events[name] = id;
      await linkEventSpecialties(
        pool,
        id,
        (classified.specialties ?? []).map((s) => s.id),
      );
      for (const directionId of classified.directionIds ?? []) {
        await pool.query(
          "INSERT INTO event_directions (event_id, direction_id) VALUES ($1, $2)",
          [id, directionId],
        );
      }
    }

    async function read<T>(url: string, remembered?: Entry): Promise<T> {
      const res = await app.inject({
        method: "GET",
        url,
        headers: remembered
          ? { cookie: `${SPECIALTY_CHOICE_COOKIE_NAME}=${remembered.code}` }
          : {},
      });
      expect(res.statusCode, res.body).toBe(200);
      return res.json<T>();
    }

    const names = (ids: string[]) =>
      ids
        .map((id) => Object.keys(events).find((name) => events[name] === id))
        .filter((name) => name !== undefined)
        .sort();

    const feed = async (query: string, remembered?: Entry) =>
      DoctorEventsFeedSchema.parse(
        await read(
          `/v1/storefront/doctor/events?count=100${query}`,
          remembered,
        ),
      );
    const feedIds = (f: DoctorEventsFeed) =>
      f.days.flatMap((day) => day.items.map((item) => item.id));

    beforeAll(async () => {
      const moduleRef = await Test.createTestingModule({
        imports: [AppModule],
      }).compile();
      app = moduleRef.createNestApplication<NestFastifyApplication>(
        new FastifyAdapter(),
      );
      app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });
      await app.init();
      await app.getHttpAdapter().getInstance().ready();
      pool = app.get<pg.Pool>(DRIZZLE_POOL);

      // Entries nothing on the stand reaches yet, so every read is this suite's.
      const { rows } = await pool.query<Entry>(
        `SELECT s.id, s.code, s.name FROM specialties_minzdrav s
          WHERE NOT s.is_other
            AND NOT EXISTS (SELECT 1 FROM direction_specialties d WHERE d.specialty_minzdrav_id = s.id)
            AND NOT EXISTS (SELECT 1 FROM event_specialties e WHERE e.specialty_id = s.id)
          ORDER BY s.code DESC LIMIT 7`,
      );
      [
        book.own,
        book.adjacent,
        book.unrelated,
        book.sibling,
        book.shared,
        book.lonely,
        book.silent,
      ] = rows as [Entry, Entry, Entry, Entry, Entry, Entry, Entry];

      const ownDir = await direction("Своё", book.own, book.sibling, book.shared);
      const adjDir = await direction("Смежное", book.adjacent, book.shared);
      const otherDir = await direction("Чужое", book.unrelated);
      const edge = await pool.query<{ id: string }>(
        "INSERT INTO direction_adjacency (direction_id, adjacent_direction_id, kind, weight) VALUES ($1, $2, 'related', 10) RETURNING id",
        [ownDir, adjDir],
      );
      edges.push(edge.rows[0]!.id);

      await event("link own", on(10), { specialties: [book.own] });
      await event("second link own", on(10), {
        specialties: [book.unrelated, book.own],
      });
      await event("direction own", on(11), { directionIds: [ownDir] });
      await event("both own", on(12), {
        specialties: [book.own],
        directionIds: [ownDir],
      });
      await event("link adjacent", on(13), { specialties: [book.adjacent] });
      await event("direction adjacent", on(14), { directionIds: [adjDir] });
      await event("link sibling", on(15), { specialties: [book.sibling] });
      await event("link unrelated", on(16), {
        specialties: [book.unrelated],
      });
      await event("direction unrelated", on(17), { directionIds: [otherDir] });
      await event("retired link own", on(18), { specialties: [book.own] });
      await pool.query(
        "UPDATE event_specialties SET status = 'retired', deleted_at = now() WHERE event_id = $1",
        [events["retired link own"]],
      );
      await event("link lonely", on(19), { specialties: [book.lonely] });
      await event(
        "live link own",
        new Date().toISOString(),
        { specialties: [book.own] },
        "live",
      );
    }, 60_000);

    afterAll(async () => {
      for (const sub of subs) {
        await pool.query(
          "DELETE FROM registrations WHERE user_id IN (SELECT id FROM users WHERE zitadel_sub = $1)",
          [sub],
        );
        await pool.query(
          "DELETE FROM doctor_specialties WHERE doctor_id IN (SELECT id FROM users WHERE zitadel_sub = $1)",
          [sub],
        );
        await deleteUserFixture(pool, "zitadel_sub", sub);
      }
      for (const id of Object.values(events)) await deleteEventFixture(pool, id);
      await pool.query("DELETE FROM direction_adjacency WHERE id = ANY($1)", [
        edges,
      ]);
      await pool.query("DELETE FROM direction_specialties WHERE id = ANY($1)", [
        links,
      ]);
      await pool.query("DELETE FROM directions WHERE id = ANY($1)", [
        directions,
      ]);
      await app?.close();
    });

    const OWN = ["both own", "direction own", "link own", "second link own"];
    const ADJACENT = ["direction adjacent", "link adjacent"];

    it("019 EARS-3: «Моя и смежные» holds an event by its specialty link or by its direction, own and adjacent, each once", async () => {
      const f = await feed("", book.own);
      expect(f.targeting).toMatchObject({
        mode: "targeted",
        defaultScopeEmpty: false,
      });
      expect(names(feedIds(f))).toEqual(
        [...OWN, ...ADJACENT, "live link own"].sort(),
      );
      expect(new Set(feedIds(f)).size).toBe(feedIds(f).length);
    });

    it("019 EARS-3: an explicit specialty takes no adjacency, by link or by direction", async () => {
      const f = await feed(`&specialty=${book.own.code}`);
      expect(names(feedIds(f))).toEqual([...OWN, "live link own"].sort());
      const two = await feed(
        `&specialty=${book.adjacent.code},${book.lonely.code}`,
      );
      expect(names(feedIds(two))).toEqual([
        "direction adjacent",
        "link adjacent",
        "link lonely",
      ]);
    });

    it("019 EARS-3: a specialty with no direction still finds the event that names it; an event that names another one stays out", async () => {
      const f = await feed("", book.lonely);
      expect(f.targeting).toMatchObject({
        mode: "targeted",
        directionIds: [],
        defaultScopeEmpty: false,
      });
      expect(names(feedIds(f))).toEqual(["link lonely"]);
      expect(f.totalCount).toBe(1);
      expect(f.facets.kind.map((k) => k.count)).toEqual([1]);
    });

    it("019 LD-9: the default scope is empty only when neither a link nor a direction has an upcoming event", async () => {
      const f = await feed("", book.silent);
      expect(f.targeting).toMatchObject({
        mode: "all",
        defaultScopeEmpty: true,
      });
      const explicit = await feed(`&specialty=${book.silent.code}`);
      expect(feedIds(explicit)).toEqual([]);
    });

    it("019 EARS-4: the month grid and the month counts hold exactly the feed's events", async () => {
      for (const [query, remembered, expected] of [
        ["", book.own, [...OWN, ...ADJACENT]],
        [`&specialty=${book.own.code}`, undefined, OWN],
        ["", book.lonely, ["link lonely"]],
      ] as const) {
        const grid = await read<DoctorEventsMonthGrid>(
          `/v1/storefront/doctor/events/month?month=${nextMonth}${query}`,
          remembered,
        );
        expect(names(grid.entries.map((e) => e.id))).toEqual(
          [...expected].sort(),
        );
        const [year, month] = nextMonth.split("-").map(Number);
        const counts = await read<MonthlyEventCount[]>(
          `/v1/storefront/doctor/events/month-counts?year=${year}${query}`,
          remembered,
        );
        expect(counts.find((row) => row.month === month)?.count).toBe(
          grid.entries.length,
        );
      }
    });

    it("019 EARS-6: «Идёт сейчас» shows a live event of the scope by its link and no other", async () => {
      const live = (query: string, remembered?: Entry) =>
        read<EventsLiveRead>(
          `/v1/storefront/doctor/events/live${query}`,
          remembered,
        );
      expect(names((await live("", book.own)).map((s) => s.eventId))).toEqual([
        "live link own",
      ]);
      expect(
        names((await live("", book.lonely)).map((s) => s.eventId)),
      ).toEqual([]);
    });

    it("018 EARS-4: the events block of a specialty holds its events by link and by direction, never an adjacent one", async () => {
      const block = await read<FeedEvents>(
        `/v1/storefront/feed/${book.lonely.code}/events`,
      );
      expect(names(block.items.map((i) => i.id))).toEqual(["link lonely"]);
      const own = await read<FeedEvents>(
        `/v1/storefront/feed/${book.adjacent.code}/events`,
      );
      expect(names(own.items.map((i) => i.id))).toEqual(ADJACENT);
    });

    it("017 EARS-8: «Другое» stays the general mode", async () => {
      const f = await feed("&specialty=mine-and-adjacent", {
        id: "",
        code: "drugoe",
        name: "",
      });
      expect(f.targeting.mode).toBe("general");
      expect(feedIds(f)).toEqual([]);
    });

    it("004 EARS-1: the page of a linked event names the specialties of the link, the primary first", async () => {
      const page = await read<EventPageView>(
        `/v1/storefront/doctor/events/${events["second link own"]}`,
      );
      expect(page.specialties).toEqual([book.unrelated.name, book.own.name]);
      const none = await read<EventPageView>(
        `/v1/storefront/doctor/events/${events["direction own"]}`,
      );
      expect(none.specialties).toEqual([]);
      expect((await bookSpecialty(pool, book.own.name)).id).toBe(book.own.id);
    });

    it("020 EARS-3: a colleague is «same» or «adjacent» to an event exactly when the feed of their specialty says so", async () => {
      const colleagues = [
        "own",
        "adjacent",
        "sibling",
        "shared",
        "unrelated",
        "silent",
      ] as const;
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO users (zitadel_sub, email, role)
         SELECT 'link-' || gen_random_uuid(), 'link-' || gen_random_uuid() || '@ds.test', 'doctor_guest'
           FROM generate_series(1, $1) RETURNING id`,
        [colleagues.length],
      );
      const { rows: created } = await pool.query<{ zitadel_sub: string }>(
        "SELECT zitadel_sub FROM users WHERE id = ANY($1)",
        [rows.map((r) => r.id)],
      );
      subs.push(...created.map((r) => r.zitadel_sub));
      for (const [index, key] of colleagues.entries()) {
        await pool.query(
          "INSERT INTO doctor_specialties (doctor_id, specialty_id) VALUES ($1, $2)",
          [rows[index]!.id, book[key].id],
        );
      }

      for (const name of [
        "link own",
        "link adjacent",
        "direction adjacent",
        "both own",
        "link unrelated",
      ]) {
        const eventId = events[name]!;
        await pool.query(
          "INSERT INTO registrations (user_id, event_id) SELECT unnest($1::uuid[]), $2",
          [rows.map((r) => r.id), eventId],
        );
        let same = 0;
        let adjacent = 0;
        for (const key of colleagues) {
          const mine = await feed(`&specialty=${book[key].code}`);
          const wide = await feed("&specialty=mine-and-adjacent", book[key]);
          if (feedIds(mine).includes(eventId)) same += 1;
          else if (feedIds(wide).includes(eventId)) adjacent += 1;
        }
        const page = await read<EventPageView>(
          `/v1/storefront/doctor/events/${eventId}`,
        );
        expect(page.signUps, name).toEqual({
          total: colleagues.length,
          sameSpecialty: same,
          adjacentSpecialties: adjacent,
        });
      }
      // The fixture is not vacuous: one direct match, two adjacent ones (own
      // and sibling); «shared» owns the adjacent direction, so it is neither.
      const page = await read<EventPageView>(
        `/v1/storefront/doctor/events/${events["link adjacent"]}`,
      );
      expect(page.signUps).toMatchObject({
        sameSpecialty: 1,
        adjacentSpecialties: 2,
      });
    });
  },
);
