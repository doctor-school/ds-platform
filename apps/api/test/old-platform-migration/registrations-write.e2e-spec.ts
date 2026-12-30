import "reflect-metadata";

import { randomUUID } from "node:crypto";

import type { INestApplicationContext } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type pg from "pg";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";

import { DRIZZLE_POOL } from "../../src/database/database.tokens.js";
import { PeopleMerge } from "../../src/old-platform-migration/cleansing/people-merge.service.js";
import {
  RAW_BEATS,
  RAW_REGISTRATION_TABLES,
} from "../../src/old-platform-migration/registrations/registration-records.js";
import { OldPlatformRegistrationsModule } from "../../src/old-platform-migration/registrations/registrations.module.js";
import {
  OldPlatformRegistrations,
  REGISTRATIONS_COMMAND,
} from "../../src/old-platform-migration/registrations/registrations.service.js";
import { TEST_EVENT_KIND_ID } from "../setup/event-classification.js";
import {
  deleteEventFixture,
  deleteUserFixture,
} from "../setup/fixture-cleanup.js";
import { bubbleId, dropRawLayer, loadRawLayer } from "./people-fixtures.js";
import { CREATED_AT, id, LATER } from "./projects-fixtures.js";
import {
  directualRegistration,
  oldEvent,
  registration,
} from "./registrations-fixtures.js";

/**
 * #4491 — the import of the old registrations writing to a real Postgres.
 * Synthetic raw tables under a per-process prefix; every address and source id
 * of a test holds its `tag`.
 */
const PREFIX = `regwrite_${process.pid}_`;
const TABLES = { ...RAW_REGISTRATION_TABLES, beats: RAW_BEATS };

describe.skipIf(!process.env.DATABASE_URL)(
  "#4491 old-platform registrations import — writes (e2e)",
  () => {
    let app: INestApplicationContext;
    let pool: pg.Pool;
    let registrations: OldPlatformRegistrations;
    let tag = "";
    let accounts: Record<"one" | "two", string>;
    let events: Record<"a" | "b", string>;

    const named = (name: string) => `${tag}-${name}`;
    const at = (name: string) => `${name}.${tag}@x.example`;
    const addAccount = async (name: string) => {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO users (zitadel_sub, email) VALUES ($1, $2) RETURNING id`,
        [`sub-${randomUUID()}`, at(name)],
      );
      return rows[0]!.id;
    };
    const addEvent = async (name: string, state: string) => {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO events (slug, title, school, starts_at, duration_min, kind_id, audience, origin, state)
         VALUES ($1, 'Эфир', 'Школа', '2025-10-07T13:30:00Z', 90, $2, 'doctors', 'legacy', $3)
         RETURNING id`,
        [`legacy-${named(name)}`, TEST_EVENT_KIND_ID, state],
      );
      return rows[0]!.id;
    };
    const trace = (
      system: string,
      entity: string,
      sourceId: string,
      table: string,
      target: string,
    ) =>
      pool.query(
        `INSERT INTO migration_crosswalk
           (source_system, source_entity, source_id, target_table, target_id, first_run_at, last_run_at)
         VALUES ($1::migration_source_system, $2, $3, $4, $5, now(), now())`,
        [system, entity, sourceId, table, target],
      );

    type Cells = Record<string, string>;
    const row = (name: string, user: string, event: string, over: Cells = {}) =>
      registration(named(name), user, named(event), over);
    const sample = () => ({
      registrations: [
        row("r1", at("one"), "a", { time: "30" }),
        row("r2", at("one"), "a", {
          "unique id": bubbleId(named("r2"), "2024-05-01T05:30:00Z"),
          "Creation Date": LATER,
          статус: "Прошел",
          time: "10",
        }),
        row("r3", at("two"), "b", { offlinePresence: "да" }),
        row("r4", "", "a", { статус: "Присутствовал" }),
      ],
      directualRegistrations: [
        directualRegistration(named("d1"), named("w2"), named("a"), {
          status: "Присутствовал",
          time: "0",
        }),
      ],
      bubbleUsers: [
        { "unique id": named("u1"), email: at("one") },
        { "unique id": named("u2"), email: at("two") },
      ],
      events: [oldEvent(named("a")), oldEvent(named("b"))],
      beats: [
        {
          created_at: "2025-10-07T13:31:00Z",
          user_id: named("u1"),
          event_id: id(named("a")),
        },
        {
          created_at: "2025-10-07T13:31:40Z",
          user_id: named("u1"),
          event_id: id(named("a")),
        },
      ],
    });
    const load = (raw: Record<string, Cells[]>) =>
      loadRawLayer(pool, PREFIX, raw, false, TABLES);
    const run = (dryRun = false) =>
      registrations.run({ rawPrefix: PREFIX, dryRun });
    const NOTHING = {
      registrations: 0,
      registrationsChanged: 0,
      outcomes: 0,
      outcomesChanged: 0,
      crosswalk: 0,
      crosswalkTouched: 0,
    };

    type Row = Record<string, unknown> & { id: string };
    const rowsOf = async (sql: string) =>
      (await pool.query<{ row: Row }>(sql, [`%${tag}%`])).rows.map(
        (r) => r.row,
      );
    const OWN = `SELECT id FROM users WHERE email::text LIKE $1`;
    const contents = async () => ({
      registrations: await rowsOf(
        `SELECT to_jsonb(r) AS row FROM registrations r
          WHERE user_id IN (${OWN}) ORDER BY registered_at, id`,
      ),
      outcomes: await rowsOf(
        `SELECT to_jsonb(o) AS row FROM participation_outcomes o JOIN registrations r ON r.id = registration_id
          WHERE user_id IN (${OWN}) ORDER BY registered_at, r.id`,
      ),
      traces: await rowsOf(
        `SELECT to_jsonb(c) AS row FROM migration_crosswalk c
          WHERE target_table = 'registrations' AND source_id LIKE $1 ORDER BY source_id`,
      ),
    });
    const registrationOf = async (user: string, event: string) =>
      (await contents()).registrations.find(
        (r) => r["user_id"] === user && r["event_id"] === event,
      )!;

    beforeAll(async () => {
      app = await NestFactory.createApplicationContext(
        OldPlatformRegistrationsModule,
        { logger: false },
      );
      pool = app.get<pg.Pool>(DRIZZLE_POOL);
      registrations = app.get(OldPlatformRegistrations);
    });
    beforeEach(async () => {
      tag = randomUUID().slice(0, 8);
      accounts = { one: await addAccount("one"), two: await addAccount("two") };
      events = {
        a: await addEvent("a", "in_archive"),
        b: await addEvent("b", "hidden"),
      };
      await trace("bubble", "users", named("u1"), "users", accounts.one);
      await trace("bubble", "users", named("u2"), "users", accounts.two);
      await trace("directual", "webuser", named("w2"), "users", accounts.two);
      for (const name of ["a", "b"] as const)
        await trace(
          "bubble",
          "events",
          id(named(name)),
          "events",
          events[name],
        );
      await load(sample());
    });
    afterEach(async () => {
      for (const event of Object.values(events))
        await deleteEventFixture(pool, event);
      for (const user of Object.keys(accounts))
        await deleteUserFixture(pool, "email", at(user));
      await pool.query(
        `DELETE FROM migration_crosswalk WHERE source_id LIKE $1`,
        [`%${tag}%`],
      );
    });
    afterAll(async () => {
      await dropRawLayer(pool, PREFIX);
      await app.close();
    });

    it("#4491: a dry run writes nothing and says what the run then writes; a second run writes nothing", async () => {
      const dry = await run(true);
      expect(await contents()).toEqual({
        registrations: [],
        outcomes: [],
        traces: [],
      });
      const first = await run();
      expect(first).toEqual({ ...dry, dryRun: false });
      expect(first).toMatchObject({
        rows: {
          bubble: {
            read: 4,
            created: 2,
            repeats: 1,
            notCarried: { "person-empty": 1 },
          },
          directual: { read: 1, created: 1 },
        },
        registrations: { byEventState: { hidden: 1, in_archive: 2 } },
        beats: { read: 2, withBeats: { completed: { minutesMore: 1 } } },
        writes: { ...NOTHING, registrations: 3, outcomes: 3, crosswalk: 4 },
      });
      const after = await contents();
      expect(after.registrations).toHaveLength(3);
      for (const r of after.registrations)
        expect(r).toMatchObject({
          answers: null,
          intake_origin: "platform",
          record_status: "active",
          confirmation_mail_status: null,
          account_created_by_intake: null,
        });
      const one = await registrationOf(accounts.one, events.a);
      expect(new Date(one["registered_at"] as string)).toEqual(CREATED_AT);
      const outcomeOf = new Map(
        after.outcomes.map((o) => [o["registration_id"], o]),
      );
      const migrated = { basis: "migrated", rule_version: null };
      expect(outcomeOf.get(one.id)).toMatchObject({
        ...migrated,
        attended: true,
        completed: true,
        minutes: 30,
      });
      expect(
        outcomeOf.get((await registrationOf(accounts.two, events.b)).id),
      ).toMatchObject({
        ...migrated,
        attended: true,
        completed: false,
        minutes: null,
      });
      expect(
        outcomeOf.get((await registrationOf(accounts.two, events.a)).id),
      ).toMatchObject({ ...migrated, attended: true, minutes: 0 });
      expect(
        after.traces.filter((t) => t["target_id"] === one.id),
      ).toHaveLength(2);

      expect(await run()).toMatchObject({ writes: NOTHING, kept: [] });
      expect(await contents()).toEqual(after);
    });

    it("#4491: the ledger names the migration, and no point, learning fact, letter or presence beat is written", async () => {
      const others = [
        "points_facts",
        "points_postings",
        "points_accounts",
        "learning_facts",
        "message_log",
        "presence_beats",
        "registration_attendance",
      ];
      const sums = async () => {
        const found: Record<string, string> = {};
        for (const t of others)
          found[t] = (
            await pool.query<{ n: string }>(
              `SELECT count(*) || ' ' || coalesce(sum(hashtextextended(x::text, 0)), 0) AS n
                 FROM ${t} x WHERE x::text LIKE ANY ($1)`,
              [Object.values(accounts).map((a) => `%${a}%`)],
            )
          ).rows[0]!.n;
        return found;
      };
      const before = await sums();
      await run();
      expect(await sums()).toEqual(before);
      const { rows } = await pool.query<{ type: string; source: string }>(
        `SELECT DISTINCT event_type AS type, metadata->>'source' AS source FROM audit_ledger
          WHERE metadata->'pk'->>'id' = ANY($1)`,
        [
          Object.values(await contents()).flatMap((list) =>
            list.map((r) => r.id),
          ),
        ],
      );
      expect(rows.sort((a, b) => (a.type < b.type ? -1 : 1))).toEqual([
        { type: "data.participation_outcomes.insert", source: "migration" },
        { type: "data.registrations.insert", source: "migration" },
      ]);
    });

    it("#4491: a later run follows the source, and leaves what somebody changed, corrected or retired", async () => {
      await run();
      const one = await registrationOf(accounts.one, events.a);
      const two = await registrationOf(accounts.two, events.a);
      const hidden = await registrationOf(accounts.two, events.b);
      await pool.query(
        `UPDATE participation_outcomes SET attended = false, basis = 'corrected-manually'
          WHERE registration_id = $1`,
        [two.id],
      );
      await pool.query(
        `UPDATE registrations SET record_status = 'retired', deleted_at = now() WHERE id = $1`,
        [hidden.id],
      );
      const raw = sample();
      raw.registrations[0]!["time"] = "45";
      raw.registrations[0]!["Modified Date"] = LATER;
      raw.registrations.push(row("new", at("two"), "b", { статус: "Прошел" }));
      await load(raw);
      const later = await run();
      expect(later).toMatchObject({
        kept: [
          {
            table: "participation_outcomes",
            id: two.id,
            fields: ["attended"],
          },
        ],
        writes: {
          ...NOTHING,
          outcomesChanged: 1,
          crosswalk: 1,
          crosswalkTouched: 1,
        },
      });
      const after = await contents();
      const outcome = (registrationId: string) =>
        after.outcomes.find((o) => o["registration_id"] === registrationId);
      expect(outcome(one.id)).toMatchObject({ minutes: 45, completed: true });
      expect(outcome(two.id)).toMatchObject({
        attended: false,
        basis: "corrected-manually",
      });
      // It had an outcome before it was retired: that one stays too.
      expect(outcome(hidden.id)).toMatchObject({ completed: false });
      expect(after.registrations).toHaveLength(3);
      expect(await run()).toMatchObject({ writes: NOTHING });
    });

    it("#4491: a registration made in DS keeps its date and gets the outcome", async () => {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO registrations (user_id, event_id, registered_at) VALUES ($1, $2, '2026-01-05T10:00:00Z') RETURNING id`,
        [accounts.one, events.a],
      );
      expect(await run()).toMatchObject({
        rows: { bubble: { inDs: 1, repeats: 1, created: 1 } },
        writes: { registrations: 2, outcomes: 3, registrationsChanged: 0 },
      });
      const held = await registrationOf(accounts.one, events.a);
      expect(held).toMatchObject({ id: rows[0]!.id });
      expect(new Date(held["registered_at"] as string)).toEqual(
        new Date("2026-01-05T10:00:00Z"),
      );
      expect(await run()).toMatchObject({ writes: NOTHING, kept: [] });
    });

    it("#4491: a missing column refuses the run, and one run at a time writes", async () => {
      await pool.query(
        `ALTER TABLE "${PREFIX}supabase".views_logs DROP COLUMN user_id`,
      );
      await expect(run()).rejects.toThrow(
        "missing raw column(s): raw_supabase.views_logs.user_id",
      );
      await load(sample());
      const other = await pool.connect();
      try {
        await other.query("BEGIN");
        await other.query(
          `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`,
          [REGISTRATIONS_COMMAND],
        );
        await expect(run()).rejects.toThrow(
          "another run of this import is active",
        );
      } finally {
        await other.query("ROLLBACK");
        other.release();
      }
      expect((await contents()).registrations).toEqual([]);
    });

    it("#4491: after the import a merge of two people refuses the account that has a registration", async () => {
      await run();
      await expect(
        new PeopleMerge(pool).merge({
          survivorId: accounts.one,
          mergedId: accounts.two,
          rule: "same-email",
          confidence: 1,
          actor: { run: "test" },
        }),
      ).rejects.toThrow("has-dependents: registrations.user_id");
    });
    it.each([
      ["passed and not attended", "false, 5, true, 'migrated', NULL"],
      ["minutes below zero", "true, -1, false, 'migrated', NULL"],
      ["computed by no rule", "true, 5, false, 'computed', NULL"],
      ["migrated by a rule", "true, 5, false, 'migrated', 1"],
    ])("#4491: an outcome that is %s is refused", async (_, values) => {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO registrations (user_id, event_id) VALUES ($1, $2) RETURNING id`,
        [accounts.one, events.a],
      );
      await expect(
        pool.query(
          `INSERT INTO participation_outcomes (registration_id, attended, minutes, completed, basis, rule_version)
           VALUES ($1, ${values})`,
          [rows[0]!.id],
        ),
      ).rejects.toMatchObject({ code: "23514" });
    });
  },
);
