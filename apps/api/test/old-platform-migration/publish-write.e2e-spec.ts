import "reflect-metadata";

import { randomUUID } from "node:crypto";

import { Test, type TestingModule } from "@nestjs/testing";
import type pg from "pg";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { AppModule } from "../../src/app.module.js";
import { DRIZZLE_POOL } from "../../src/database/database.tokens.js";
import { EventsService } from "../../src/events/events.service.js";
import { OldPlatformPublishModule } from "../../src/old-platform-migration/publish/publish.module.js";
import type { PublishReport } from "../../src/old-platform-migration/publish/publish-report.js";
import {
  OldPlatformPublish,
  PUBLISH_COMMAND,
} from "../../src/old-platform-migration/publish/publish.service.js";
import { ExpertsService } from "../../src/taxonomy/experts.service.js";
import { OrganisationsRepository } from "../../src/taxonomy/organisations.repository.js";
import { SpeakerProjectionService } from "../../src/taxonomy/speaker-projection.service.js";
import { eventClassificationSql } from "../setup/event-classification.js";
import { deleteEventFixture } from "../setup/fixture-cleanup.js";
import { INVESTOR } from "../setup/partner-rows.js";

/**
 * #4498 — the publication of the drafts the old-platform import made, writing
 * to a real Postgres. The rows are inserted as the imports leave them; every
 * name and title of a test ends in its `tag`. The command reads the whole
 * database, so its counts are compared with a dry run before the rows.
 */
describe.skipIf(!process.env.DATABASE_URL)(
  "#4498 old-platform publish — writes (e2e)",
  () => {
    let app: TestingModule;
    let module: TestingModule;
    let pool: pg.Pool;
    let publish: OldPlatformPublish;
    let base: PublishReport;
    let tag = "";
    let events: string[] = [];

    /** A write of `source`, as the audit ledger names it. */
    const as = async <T extends pg.QueryResultRow>(
      source: "migration" | "admin-ui",
      text: string,
      values: unknown[],
    ): Promise<T[]> => {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(`SELECT set_config('app.source', $1, true)`, [
          source,
        ]);
        const { rows } = await client.query<T>(text, values);
        await client.query("COMMIT");
        return rows;
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    };
    const insert = async (
      source: "migration" | "admin-ui",
      table: string,
      row: Record<string, unknown>,
    ): Promise<string> => {
      const columns = Object.keys(row);
      const rows = await as<{ id: string }>(
        source,
        `INSERT INTO ${table} (${columns.join(", ")})
         VALUES (${columns.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id`,
        Object.values(row),
      );
      return rows[0]!.id;
    };
    const trace = (entity: string, table: string, target: string) =>
      pool.query(
        `INSERT INTO migration_crosswalk (source_system, source_entity, source_id, target_table,
                                          target_id, first_run_at, last_run_at)
         VALUES ('bubble', $1, $2, $3, $4, now(), now())`,
        [entity, `${tag}-${randomUUID()}`, table, target],
      );
    const expertRow = (name: string, over: Record<string, unknown> = {}) => ({
      slug: `x-${tag}-${randomUUID().slice(0, 8)}-x`,
      family_name: `${name}${tag}`,
      given_name: "Иван",
      credentials: "к. м. н.",
      ...over,
    });
    /** An old speaker as `old-platform:speakers` leaves it. */
    const speaker = async (
      name: string,
      over: Record<string, unknown> = {},
    ): Promise<string> => {
      const id = await insert("migration", "experts", expertRow(name, over));
      await trace("speakers", "experts", id);
      return id;
    };
    /** An old partner as `old-platform:projects` leaves it. */
    const partner = async (name: string, role = true): Promise<string> => {
      const id = await insert("migration", "organisations", {
        slug: `o-${tag}-${randomUUID().slice(0, 8)}-x`,
        title: `${name} ${tag}`,
      });
      await trace("partners", "organisations", id);
      if (role)
        await pool.query(
          `INSERT INTO organisation_role_assignments (organisation_id, role_id) VALUES ($1, $2)`,
          [id, INVESTOR],
        );
      return id;
    };
    const archivedEvent = async (): Promise<string> => {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO events (slug, title, school, starts_at, duration_min, state, origin, kind_id, audience)
         VALUES ($1, 'Архивный эфир', 'Кардиология', now() - interval '900 days', 90,
                 'in_archive', 'legacy', ${eventClassificationSql("doctors")}) RETURNING id`,
        [`e-${tag}-${randomUUID().slice(0, 8)}-x`],
      );
      events.push(rows[0]!.id);
      return rows[0]!.id;
    };
    const queuePair = (a: string, b: string, status = "queued") => {
      const [left, right] = [a, b].sort();
      return pool.query(
        `INSERT INTO merge_candidates (entity, left_id, right_id, rule, confidence, hold_reason,
                                       first_seen_run, status, decided_at, decided_by_run)
         VALUES ('expert', $1, $2, 'test', 0.5, 'test', 'test', $3::merge_candidate_status,
                 CASE WHEN $3 = 'queued' THEN NULL ELSE now() END,
                 CASE WHEN $3 = 'queued' THEN NULL ELSE 'test' END)`,
        [left, right, status],
      );
    };

    type Stored = {
      status: string;
      version: number;
      first_published_at: Date | null;
    };
    const stored = async (table: "experts" | "organisations", id: string) =>
      (await pool.query<Stored>(`SELECT * FROM ${table} WHERE id = $1`, [id]))
        .rows[0]!;
    const statusOf = async (id: string) => (await stored("experts", id)).status;
    const contents = async () =>
      (
        await pool.query(
          `SELECT to_jsonb(e) AS row FROM experts e WHERE slug LIKE $1
           UNION ALL SELECT to_jsonb(o) FROM organisations o WHERE slug LIKE $1
           ORDER BY 1`,
          [`%-${tag}-%`],
        )
      ).rows;
    const run = (dryRun = false) => publish.run({ dryRun });
    /** The counts of the rows of the test alone. */
    const own = (r: PublishReport) => {
      const minus = (a: object, b: object): Record<string, unknown> =>
        Object.fromEntries(
          Object.entries(a).flatMap(([k, v]) => {
            const was = (b as Record<string, unknown>)[k];
            if (typeof v === "object") return [[k, minus(v, was as object)]];
            const n = (v as number) - (was as number);
            return n === 0 ? [] : [[k, n]];
          }),
        );
      return {
        experts: minus(r.experts, base.experts),
        organisations: minus(r.organisations, base.organisations),
        writes: minus(r.writes, base.writes),
      };
    };
    /** A dry run says what the run then writes; a second run writes nothing. */
    const settled = async () => {
      const before = await contents();
      const dry = await run(true);
      expect(await contents()).toEqual(before);
      const real = await run();
      expect({ ...dry, dryRun: false }).toEqual(real);
      const after = await contents();
      expect((await run()).writes).toEqual({ experts: 0, organisations: 0 });
      expect(await contents()).toEqual(after);
      return own(real);
    };

    beforeAll(async () => {
      app = await Test.createTestingModule({ imports: [AppModule] }).compile();
      module = await Test.createTestingModule({
        imports: [OldPlatformPublishModule],
      }).compile();
      pool = module.get<pg.Pool>(DRIZZLE_POOL);
      publish = module.get(OldPlatformPublish);
      // Nothing of another suite waits to be published.
      await run();
    });
    beforeEach(async () => {
      tag = randomUUID().replaceAll("-", "").slice(0, 10);
      events = [];
      base = await run(true);
      expect(base.writes).toEqual({ experts: 0, organisations: 0 });
    });
    afterEach(async () => {
      vi.restoreAllMocks();
      for (const id of events) await deleteEventFixture(pool, id);
      const mine = `SELECT id FROM experts WHERE slug LIKE $1`;
      const slugs = `%-${tag}-%`;
      await pool.query(
        `DELETE FROM merge_candidates WHERE left_id IN (${mine}) OR right_id IN (${mine})`,
        [slugs],
      );
      await pool.query(
        `DELETE FROM migration_crosswalk WHERE source_id LIKE $1`,
        [`${tag}-%`],
      );
      await pool.query(`DELETE FROM experts WHERE slug LIKE $1`, [slugs]);
      await pool.query(
        `DELETE FROM organisation_role_assignments WHERE organisation_id IN
           (SELECT id FROM organisations WHERE slug LIKE $1)`,
        [slugs],
      );
      await pool.query(`DELETE FROM organisations WHERE slug LIKE $1`, [slugs]);
    });
    afterAll(async () => {
      await module?.close();
      await app?.close();
    });

    it("#4498: the archived event of an old speaker and an old partner names them after the run, and an expert without role and regalia stays out", async () => {
      const event = await archivedEvent();
      const fit = await speaker("Пробников");
      const unfit = await speaker("Макетов", { credentials: null });
      for (const [position, id] of [unfit, fit].entries())
        await pool.query(
          `INSERT INTO event_experts (event_id, expert_id, role, position, status)
           VALUES ($1, $2, 'Спикер', $3, 'active')`,
          [event, id, position],
        );
      const old = await partner("Ромашка");
      await pool.query(
        `INSERT INTO event_organisations (event_id, organisation_id, role_id, status)
         VALUES ($1, $2, $3, 'active')`,
        [event, old, INVESTOR],
      );
      const named = async () => ({
        speakers: (await app.get(SpeakerProjectionService).resolve(event)).map(
          (s) => s.name,
        ),
        partners: (await app
          .get(EventsService)
          .eventPartners(event))!.partners.map((p) => p.label),
      });
      expect(await named()).toEqual({ speakers: [], partners: [] });

      expect(await settled()).toEqual({
        experts: {
          read: 2,
          published: 1,
          leftDraft: { "no-role-or-regalia": 1 },
        },
        organisations: { read: 1, published: 1, leftDraft: {} },
        writes: { experts: 1, organisations: 1 },
      });
      expect(await named()).toEqual({
        speakers: [`Пробников${tag} Иван`],
        partners: [`Ромашка ${tag}`],
      });
    });

    it("012 EARS-5, 029 EARS-16: the date of the first publication is the moment of the run, so the experts published before stay in front; the ledger names the migration", async () => {
      const before = await insert(
        "admin-ui",
        "experts",
        expertRow("Раньше", {
          status: "published",
          first_published_at: new Date(Date.now() - 1000),
        }),
      );
      const a = await speaker("Пробников");
      const b = await speaker("Макетов");
      const started = Date.now();
      await run();

      const [one, two] = [
        await stored("experts", a),
        await stored("experts", b),
      ];
      expect(one).toMatchObject({ status: "published", version: 2 });
      expect(one.first_published_at!.getTime()).toBeGreaterThanOrEqual(started);
      expect(two.first_published_at).toEqual(one.first_published_at);
      const { data } = await app
        .get(ExpertsService)
        .publicList({ limit: 1000, project: [] });
      const places = [before, a, b].map((id) =>
        data.findIndex((e) => e.id === id),
      );
      expect(places[0]).toBeGreaterThanOrEqual(0);
      expect(places[1]).toBeGreaterThan(places[0]!);
      expect(places[2]).toBeGreaterThan(places[0]!);

      const { rows } = await pool.query<{ source: string; to: string }>(
        `SELECT metadata->>'source' AS source, metadata->'diff'->'status'->>'new' AS "to"
           FROM audit_ledger
          WHERE event_type = 'data.experts.update' AND metadata->'pk'->>'id' = $1`,
        [a],
      );
      expect(rows).toEqual([{ source: "migration", to: "published" }]);
    });

    it("#4498: a draft made for a person of a programme, which has no crosswalk row, is published once an editor gave it a role", async () => {
      const id = await insert(
        "migration",
        "experts",
        expertRow("Пробников", { credentials: null }),
      );
      expect(own(await run()).experts).toEqual({
        read: 1,
        leftDraft: { "no-role-or-regalia": 1 },
      });
      await as(
        "admin-ui",
        `UPDATE experts SET professional_role = 'Врач', version = version + 1 WHERE id = $1`,
        [id],
      );
      expect((await settled()).writes).toEqual({ experts: 1 });
      expect(await statusOf(id)).toBe("published");
    });

    it("#4498: an undecided pair stays, a pair decided as two people does not hold them", async () => {
      const [a, b, c, d] = [
        await speaker("Пробников"),
        await speaker("Пробников", { patronymic: "Тестович" }),
        await speaker("Макетов"),
        await speaker("Макетов", { patronymic: "Тестович" }),
      ];
      await queuePair(a, b);
      await queuePair(c, d, "rejected");
      expect((await settled()).experts).toEqual({
        read: 4,
        published: 2,
        leftDraft: { "undecided-double": 2 },
      });
      expect(await Promise.all([a, b, c, d].map(statusOf))).toEqual([
        "draft",
        "draft",
        "published",
        "published",
      ]);
    });

    it("#4498: the full name of a published expert keeps the draft", async () => {
      await insert(
        "admin-ui",
        "experts",
        expertRow("ПРОБНИКОВ", {
          given_name: "иван",
          status: "published",
          first_published_at: new Date(),
        }),
      );
      const id = await speaker("Пробников");
      expect((await settled()).experts).toEqual({
        read: 1,
        leftDraft: { "same-name-published": 1 },
      });
      expect(await statusOf(id)).toBe("draft");
    });

    it("#4498: a run never undoes an editor: a record published, retired or returned to draft stays as it is", async () => {
      const move = (table: string, id: string, status: string) =>
        as(
          "admin-ui",
          `UPDATE ${table} SET status = $2::taxonomy_status, version = version + 1,
                  deleted_at = CASE WHEN $2 = 'retired' THEN now() END
            WHERE id = $1`,
          [id, status],
        );
      const published = await speaker("Пробников");
      const partnerBack = await partner("Ромашка");
      await run();
      // Published by the run, then taken back by an editor.
      for (const [table, id] of [
        ["experts", published],
        ["organisations", partnerBack],
      ] as const) {
        await move(table, id, "retired");
        await move(table, id, "draft");
      }
      const restored = await speaker("Макетов");
      await move("experts", restored, "retired");
      await move("experts", restored, "draft");
      const retired = await speaker("Образцов");
      await move("experts", retired, "retired");

      expect(await settled()).toEqual({
        experts: {
          read: 3,
          retired: 1,
          leftDraft: { "published-or-retired-before": 2 },
        },
        organisations: {
          read: 1,
          leftDraft: { "published-or-retired-before": 1 },
        },
        writes: {},
      });
      expect(
        await Promise.all([published, restored, retired].map(statusOf)),
      ).toEqual(["draft", "draft", "retired"]);
    });

    it("#4498: a draft of an editor is not the import's, whether it was reused or not; a partner without an active role stays", async () => {
      const reused = await insert(
        "admin-ui",
        "experts",
        expertRow("Пробников"),
      );
      await trace("speakers", "experts", reused);
      const foreign = await insert("admin-ui", "experts", expertRow("Макетов"));
      await partner("Ромашка", false);
      expect(await settled()).toEqual({
        experts: { read: 1, inDsBefore: 1, leftDraft: {} },
        organisations: { read: 1, leftDraft: { "no-active-role": 1 } },
        writes: {},
      });
      expect(await Promise.all([reused, foreign].map(statusOf))).toEqual([
        "draft",
        "draft",
      ]);
    });

    it("#4498: a failure in the middle leaves nothing, and a second run at the same time is refused", async () => {
      await speaker("Пробников");
      await partner("Ромашка");
      const before = await contents();
      const repo = module.get(OrganisationsRepository);
      vi.spyOn(repo, "transitionVersioned").mockResolvedValueOnce(null);
      await expect(run()).rejects.toMatchObject({
        errorCode: "PRECONDITION_FAILED",
      });
      expect(await contents()).toEqual(before);

      const other = await pool.connect();
      try {
        await other.query("BEGIN");
        await other.query(
          `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`,
          [PUBLISH_COMMAND],
        );
        await expect(run()).rejects.toThrow("another run");
      } finally {
        await other.query("ROLLBACK");
        other.release();
      }
      expect((await run()).writes).toEqual({ experts: 1, organisations: 1 });
    });
  },
);
