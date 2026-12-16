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
import { RAW_SPEAKER_TABLES } from "../../src/old-platform-migration/speakers/speaker-records.js";
import { OldPlatformSpeakersModule } from "../../src/old-platform-migration/speakers/speakers.module.js";
import type { SpeakersReport } from "../../src/old-platform-migration/speakers/speakers-report.js";
import {
  OldPlatformSpeakers,
  SPEAKERS_LOCK,
} from "../../src/old-platform-migration/speakers/speakers.service.js";
import { bubbleId, dropRawLayer, loadRawLayer } from "./people-fixtures.js";

/**
 * #4611 — the speakers import writing to a real Postgres. Synthetic raw tables
 * under a per-process prefix; every surname of a test ends in its `tag`.
 */
const PREFIX = `swrite_${process.pid}_`;
const CREATED = "Mar 28, 2023 3:47 pm";
const MODIFIED = "Mar 28, 2024 3:47 pm";

describe.skipIf(!process.env.DATABASE_URL)(
  "#4611 old-platform speakers import — writes (e2e)",
  () => {
    let app: INestApplicationContext;
    let pool: pg.Pool;
    let speakers: OldPlatformSpeakers;
    /** Cyrillic letters, so the name rules leave it alone. */
    let tag = "";

    /** A speaker whose `user` is the Bubble user of the same id. */
    const speaker = (id: string, over: Record<string, string> = {}) => ({
      "unique id": bubbleId(`${tag}-${id}`),
      title: `Пробников${tag} Иван Тестович`,
      user: `${id}.${tag}@x.example`,
      "Creation Date": CREATED,
      "Modified Date": MODIFIED,
      ...over,
    });
    const load = (
      rows: Record<string, string>[],
      users = rows.map((r) => r["unique id"]!.split(`${tag}-`)[1]!),
    ) =>
      loadRawLayer(
        pool,
        PREFIX,
        {
          speakers: rows,
          bubbleUsers: users.map((id) => ({
            "unique id": `${tag}-u-${id}`,
            email: `${id}.${tag}@x.example`,
          })),
        },
        false,
        RAW_SPEAKER_TABLES,
      );
    const run = (dryRun = false) => speakers.run({ rawPrefix: PREFIX, dryRun });

    /** The account of a Bubble user, with its crosswalk row. */
    const addAccount = async (
      user: string | null,
      over: Record<string, unknown> = {},
    ): Promise<string> => {
      const row: Record<string, unknown> = {
        id: randomUUID(),
        zitadel_sub: `sub-${randomUUID()}`,
        email: `${randomUUID()}.${tag}@x.example`,
        surname: `Пробников${tag}`,
        first_name: "Иван",
        ...over,
      };
      const columns = Object.keys(row);
      await pool.query(
        `INSERT INTO users (${columns.join(", ")})
         VALUES (${columns.map((_, i) => `$${i + 1}`).join(", ")})`,
        Object.values(row),
      );
      if (user !== null)
        await pool.query(
          `INSERT INTO migration_crosswalk
             (source_system, source_entity, source_id, target_table, target_id, first_run_at, last_run_at)
           VALUES ('bubble', 'users', $1, 'users', $2, now(), now())`,
          [`${tag}-u-${user}`, row["id"]],
        );
      return row["id"] as string;
    };
    const addExpert = async (
      over: Record<string, unknown> = {},
    ): Promise<string> => {
      const row: Record<string, unknown> = {
        id: randomUUID(),
        slug: `e-${randomUUID().slice(0, 18)}-x`,
        family_name: `Пробников${tag}`,
        given_name: "Иван",
        patronymic: "Тестович",
        ...over,
      };
      const columns = Object.keys(row);
      await pool.query(
        `INSERT INTO experts (${columns.join(", ")})
         VALUES (${columns.map((_, i) => `$${i + 1}`).join(", ")})`,
        Object.values(row),
      );
      return row["id"] as string;
    };
    const expertOf = async (id: string) =>
      (
        await pool.query<Record<string, unknown> & { id: string }>(
          `SELECT e.* FROM experts e JOIN migration_crosswalk c ON c.target_id = e.id
            WHERE c.target_table = 'experts' AND c.source_entity = 'speakers'
              AND c.source_system = 'bubble' AND c.source_id = $1`,
          [bubbleId(`${tag}-${id}`)],
        )
      ).rows[0]!;
    const setLink = (expertId: string, userId: string | null) =>
      pool.query(
        `UPDATE experts SET user_id = $2, version = version + 1 WHERE id = $1`,
        [expertId, userId],
      );
    const ledger = async (expertId: string) =>
      (
        await pool.query<{
          event: string;
          source: string;
          user: string | null;
        }>(
          `SELECT event_type AS event, metadata->>'source' AS source,
                  metadata->'diff'->'user_id'->>'new' AS "user"
             FROM audit_ledger
            WHERE event_type LIKE 'data.experts.%'
              AND metadata->'pk'->>'id' = $1
            ORDER BY created_at`,
          [expertId],
        )
      ).rows;
    /** Every row the import may touch: all experts, speakers' crosswalk rows, expert pairs. */
    const contents = async () =>
      (
        await pool.query(
          `SELECT to_jsonb(e) AS row FROM experts e WHERE family_name LIKE $1
           UNION ALL SELECT to_jsonb(c) FROM migration_crosswalk c WHERE source_id LIKE $2
           UNION ALL SELECT to_jsonb(m) FROM merge_candidates m
                      WHERE left_id IN (SELECT id FROM experts WHERE family_name LIKE $1)
           ORDER BY 1`,
          [`%${tag}`, `%${tag}-%`],
        )
      ).rows;
    const nothing = (r: SpeakersReport) =>
      expect(Object.values(r.writes).every((n) => n === 0)).toBe(true);
    /** A dry run says what the run then writes; a second run writes nothing. */
    const settled = async () => {
      const before = await contents();
      const dry = await run(true);
      expect(await contents()).toEqual(before);
      const real = await run();
      for (const part of ["speakers", "links", "writes", "pairs"] as const)
        expect(dry[part]).toEqual(real[part]);
      const after = await contents();
      nothing(await run());
      expect(await contents()).toEqual(after);
      return real;
    };

    beforeAll(async () => {
      app = await NestFactory.createApplicationContext(
        OldPlatformSpeakersModule,
        { logger: false },
      );
      pool = app.get<pg.Pool>(DRIZZLE_POOL);
      speakers = app.get(OldPlatformSpeakers);
    });
    beforeEach(() => {
      tag = [...randomUUID().replaceAll("-", "").slice(0, 10)]
        .map((c) => "абвгдежзиклмнопр"[parseInt(c, 16)])
        .join("");
    });
    afterEach(async () => {
      const mine = `SELECT id FROM experts WHERE family_name LIKE $1`;
      await pool.query(
        `DELETE FROM merge_candidates WHERE left_id IN (${mine}) OR right_id IN (${mine})`,
        [`%${tag}`],
      );
      await pool.query(
        `DELETE FROM merge_log WHERE merged_id IN
           (SELECT id FROM users WHERE email::text LIKE $1)`,
        [`%${tag}%`],
      );
      await pool.query(
        `DELETE FROM migration_crosswalk WHERE source_id LIKE $1`,
        [`%${tag}-%`],
      );
      await pool.query(`DELETE FROM experts WHERE family_name LIKE $1`, [
        `%${tag}`,
      ]);
      await pool.query(`DELETE FROM users WHERE email::text LIKE $1`, [
        `%${tag}%`,
      ]);
    });
    afterAll(async () => {
      await dropRawLayer(pool, PREFIX);
      await app.close();
    });

    it("#4611: a new speaker becomes a draft with its regalia, its source dates, the link and its crosswalk row, in the ledger as migration", async () => {
      const account = await addAccount("s1");
      await load([
        speaker("s1", { description: "д.т.н., «Тест»" }),
        speaker("s2", { title: `Макетов${tag} Пётр Тестович`, user: "" }),
      ]);
      const r = await settled();
      expect(r).toMatchObject({
        speakers: { read: 2, created: 2, reused: 0, carried: 0 },
        links: { confirmed: 1, withoutAccount: { "no-user": 1 } },
        writes: { experts: 2, links: 1, crosswalk: 2, pairs: 0 },
        conflicts: [],
      });
      const e = await expertOf("s1");
      expect(e).toMatchObject({
        family_name: `Пробников${tag}`,
        given_name: "Иван",
        patronymic: "Тестович",
        credentials: "д.т.н., «Тест»",
        status: "draft",
        user_id: account,
        created_at: new Date("2023-03-28T08:47:00Z"),
        updated_at: new Date("2024-03-28T08:47:00Z"),
      });
      expect(await ledger(e.id)).toEqual([
        { event: "data.experts.insert", source: "migration", user: account },
      ]);
    });

    it("#4611: a published card of the same full name is linked and keeps its text; two drafts of one name get two addresses", async () => {
      const account = await addAccount("s1");
      const published = await addExpert({
        status: "published",
        first_published_at: new Date(),
        patronymic: "Тестович",
        bio: "Текст",
      });
      await addAccount("s2", { surname: `Макетов${tag}` });
      await addAccount("s3", { surname: `Макетов${tag}` });
      const same = `Макетов${tag} Иван Тестович`;
      await load([
        speaker("s1", { description: "д.т.н." }),
        speaker("s2", { title: same }),
        speaker("s3", { title: same }),
      ]);
      expect(await settled()).toMatchObject({
        speakers: { created: 2, reused: 1 },
        writes: { links: 3, filled: 0, pairs: 1 },
      });
      expect(await expertOf("s1")).toMatchObject({
        id: published,
        user_id: account,
        credentials: null,
        bio: "Текст",
        version: 2,
      });
      expect((await ledger(published)).at(-1)).toEqual({
        event: "data.experts.update",
        source: "migration",
        user: account,
      });
      const [a, b] = [await expertOf("s2"), await expertOf("s3")];
      expect([a["slug"], b["slug"]].sort()[1]).toBe(
        `${String([a["slug"], b["slug"]].sort()[0])}-2`,
      );
    });

    it("#4611: a published card is found when the account holds the name exchanged; an exchanged title no account confirms is a draft and a pair", async () => {
      const account = await addAccount("s1", {
        surname: "Иван",
        first_name: `Пробников${tag}`,
      });
      const card = await addExpert({
        status: "published",
        first_published_at: new Date(),
      });
      const other = await addExpert({
        family_name: `Макетов${tag}`,
        given_name: `Иван${tag}`,
      });
      await load([
        speaker("s1"),
        speaker("s2", {
          title: `Иван${tag} Макетов${tag} Тестович`,
          user: "",
        }),
      ]);
      expect(await settled()).toMatchObject({
        speakers: { created: 1, reused: 1 },
        writes: { experts: 1, links: 1, pairs: 1 },
      });
      expect(await expertOf("s1")).toMatchObject({
        id: card,
        user_id: account,
        family_name: `Пробников${tag}`,
      });
      const draft = await expertOf("s2");
      const { rows } = await pool.query(
        `SELECT rule, hold_reason FROM merge_candidates
          WHERE entity = 'expert' AND left_id = $1 AND right_id = $2`,
        [draft.id, other].sort(),
      );
      expect(rows).toEqual([
        { rule: "same-name", hold_reason: "name-exchanged" },
      ]);
    });

    it("#4611: a field an editor emptied stays empty when a later export adds a speaker of that expert", async () => {
      await addAccount("s1");
      const first = speaker("s1", { description: "д.т.н." });
      await load([first]);
      await run();
      const { id } = await expertOf("s1");
      await pool.query(
        `UPDATE experts SET credentials = NULL, patronymic = NULL, version = version + 1 WHERE id = $1`,
        [id],
      );
      await load(
        [
          first,
          speaker("s2", { ...first, "unique id": bubbleId(`${tag}-s2`) }),
        ],
        ["s1"],
      );
      expect(await settled()).toMatchObject({
        speakers: { carried: 1, reused: 1 },
        writes: { experts: 0, filled: 0, crosswalk: 1 },
      });
      expect(await expertOf("s2")).toMatchObject({
        id,
        credentials: null,
        patronymic: null,
      });
    });

    it("#4611: a retired expert is left as it is", async () => {
      await addAccount("s1");
      const retired = await addExpert({
        status: "retired",
        deleted_at: new Date(),
      });
      await load([speaker("s1")]);
      expect((await settled()).links.conflicts["expert-retired"]).toBe(1);
      expect(await expertOf("s1")).toMatchObject({
        id: retired,
        user_id: null,
        version: 1,
      });
    });

    it("#4611: a link an editor cleared or changed stays as the editor left it", async () => {
      await addAccount("s1");
      await load([speaker("s1")]);
      await run();
      const { id } = await expertOf("s1");
      await setLink(id, null);
      const cleared = await run();
      nothing(cleared);
      expect(cleared.links.conflicts["link-cleared"]).toBe(1);
      const other = await addAccount(null);
      await setLink(id, other);
      const changed = await run();
      nothing(changed);
      expect(changed.links.conflicts["expert-linked-elsewhere"]).toBe(1);
      expect((await expertOf("s1"))["user_id"]).toBe(other);
    });

    it("#4611: a closed or missing account gives no link; the link comes when there is an open one", async () => {
      const closed = await addAccount("s1", { deactivated_at: new Date() });
      await load([
        speaker("s1"),
        speaker("s2", { title: `Макетов${tag} Пётр Тестович` }),
      ]);
      expect((await settled()).links).toMatchObject({
        confirmed: 0,
        withoutAccount: { "account-closed": 1, "no-account": 1 },
      });
      await pool.query(`UPDATE users SET deactivated_at = NULL WHERE id = $1`, [
        closed,
      ]);
      const later = await addAccount("s2", { surname: "" });
      expect(await settled()).toMatchObject({
        speakers: { carried: 2 },
        links: { confirmed: 2 },
        writes: { experts: 0, links: 2, crosswalk: 0 },
      });
      expect((await expertOf("s1"))["user_id"]).toBe(closed);
      expect((await expertOf("s2"))["user_id"]).toBe(later);
    });

    it("#4611: a merged account leads to the survivor", async () => {
      const merged = await addAccount("s1", {
        record_status: "retired",
        deleted_at: new Date(),
      });
      const survivor = await addAccount(null);
      await pool.query(
        `INSERT INTO merge_log (entity, survivor_id, merged_id, rule, confidence, merged_by_run)
         VALUES ('person', $1, $2, 'test', 1, 'test')`,
        [survivor, merged],
      );
      await load([speaker("s1")]);
      await settled();
      expect((await expertOf("s1"))["user_id"]).toBe(survivor);
    });

    it("#4611: conflicts are listed by reason and DS ids; a rejected pair stays rejected", async () => {
      const account = await addAccount("s1");
      const strange = await addAccount("s2", { surname: "Другов" });
      const holder = await addExpert({
        family_name: `Образцов${tag}`,
        user_id: account,
      });
      await load([
        speaker("s1"),
        speaker("s2", { title: `Макетов${tag} Пётр Тестович` }),
      ]);
      const r = await settled();
      const [one, two] = [await expertOf("s1"), await expertOf("s2")];
      expect(r.conflicts).toEqual([
        {
          reason: "account-linked-elsewhere",
          expertId: one.id,
          accountId: account,
        },
        { reason: "surname-differs", expertId: two.id, accountId: strange },
      ]);
      expect(JSON.stringify(r)).not.toContain(tag);
      const pair = [one.id, holder].sort();
      const { rowCount } = await pool.query(
        `UPDATE merge_candidates
            SET status = 'rejected', decided_at = now(), decided_by_run = 'test'
          WHERE entity = 'expert' AND left_id = $1 AND right_id = $2
            AND status = 'queued' AND first_seen_run = 'old-platform:speakers'`,
        pair,
      );
      expect(rowCount).toBe(1);
      const before = await contents();
      const again = await run();
      nothing(again);
      expect(again.pairs).toBe(1);
      expect(await contents()).toEqual(before);
    });

    it("#4611: a missing raw column, or another run at work, refuses the run and writes nothing", async () => {
      await load([speaker("s1")]);
      const lock = await pool.connect();
      try {
        await lock.query("BEGIN");
        await lock.query(
          `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`,
          [SPEAKERS_LOCK],
        );
        await expect(run()).rejects.toThrow("another speakers import");
      } finally {
        await lock.query("ROLLBACK");
        lock.release();
      }
      await pool.query(
        `ALTER TABLE "${PREFIX}bubble"."speakers" DROP COLUMN "title"`,
      );
      await expect(run()).rejects.toThrow("raw_bubble.speakers.title");
      expect(await contents()).toEqual([]);
    });

    it("#4611: a failure in the middle leaves nothing", async () => {
      await load([
        speaker("s1", { title: `Макетов${tag} Пётр Тестович`, user: "" }),
        speaker("s2"),
      ]);
      // The crosswalk refuses the id after the drafts are made: it is taken.
      await pool.query(
        `INSERT INTO migration_crosswalk
           (source_system, source_entity, source_id, target_table, target_id, first_run_at, last_run_at)
         VALUES ('bubble', 'speakers', $1, 'elsewhere', $2, now(), now())`,
        [bubbleId(`${tag}-s2`), randomUUID()],
      );
      const before = await contents();
      await expect(run()).rejects.toThrow();
      expect(await contents()).toEqual(before);
    });
  },
);
