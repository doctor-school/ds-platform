import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import { dropAgentRoViews } from "../setup/agent-ro-views.js";
import { TEST_EVENT_KIND_ID } from "../setup/event-classification.js";

// #4610 (ADR-0016 design §2.18, §2.21) — migration 0116: the programme tables, a
// files row and a link for every `events.program_pdf_ref`, and the triggers that
// keep the key and the event's first programme file equal. Same harness as
// `files-migration.e2e-spec.ts`: one transaction, always rolled back.
const STATEMENTS = readFileSync(
  resolve(__dirname, "../../drizzle/0116_4610_event_programme.sql"),
  "utf8",
)
  .split("--> statement-breakpoint")
  // Postgres cannot drop an enum value, so the rewound database still has it.
  .filter(
    (statement) => statement.trim() && !statement.includes(" ADD VALUE "),
  );
const BACKFILL = STATEMENTS.filter((statement) =>
  /^INSERT INTO/m.test(statement.replace(/^\s*--.*$/gm, "").trimStart()),
);

const TABLES = [
  "programme_talk_speakers",
  "programme_section_moderators",
  "programme_talks",
  "programme_sections",
  "programme_days",
  "event_programme_files",
  "event_photos",
];

describe.skipIf(!process.env.DATABASE_URL)(
  "4610 event programme migration 0116 (e2e)",
  () => {
    let pool: pg.Pool;

    beforeAll(() => {
      pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    });

    afterAll(async () => {
      await pool.end();
    });

    async function run(
      c: pg.PoolClient,
      statements: readonly string[],
    ): Promise<void> {
      for (const statement of statements) await c.query(statement);
    }

    async function inRewoundTransaction(
      body: (c: pg.PoolClient) => Promise<void>,
    ): Promise<void> {
      const c = await pool.connect();
      try {
        await c.query("BEGIN");
        await dropAgentRoViews(c);
        await c.query(`DROP FUNCTION "link_programme_file_of_key"() CASCADE`);
        await c.query(`DROP FUNCTION "key_of_first_programme_file"() CASCADE`);
        for (const table of TABLES) await c.query(`DROP TABLE "${table}"`);
        await body(c);
      } finally {
        await c.query("ROLLBACK");
        c.release();
      }
    }

    const migrated = (body: (c: pg.PoolClient) => Promise<void>) =>
      inRewoundTransaction(async (c) => {
        await run(c, STATEMENTS);
        await body(c);
      });

    /** An event as the release before 0116 inserts it: it names the key. */
    async function insertEvent(
      c: pg.PoolClient,
      key: string | null,
      columns: Record<string, unknown> = {},
    ): Promise<string> {
      const row = {
        slug: `m-0116-${randomUUID()}`,
        title: "Событие",
        school: "Школа",
        starts_at: new Date(),
        duration_min: 60,
        kind_id: TEST_EVENT_KIND_ID,
        audience: "doctors",
        program_pdf_ref: key,
        ...columns,
      };
      const names = Object.keys(row);
      const { rows } = await c.query<{ id: string }>(
        `INSERT INTO "events" (${names.join(", ")})
         VALUES (${names.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING "id"`,
        Object.values(row),
      );
      return rows[0]!.id;
    }

    const newKey = (name = "programme") => `m-0116/${randomUUID()}/${name}.pdf`;

    /** A programme file as this release stores one. */
    async function storeFile(
      c: pg.PoolClient,
      kind = "programme_file",
    ): Promise<{ id: string; key: string }> {
      const key = newKey();
      const { rows } = await c.query<{ id: string }>(
        `INSERT INTO "files" ("storage_key", "kind", "mime_type", "size_bytes", "checksum")
         VALUES ($1, $2, 'application/pdf', 10, $3) RETURNING "id"`,
        [key, kind, "a".repeat(64)],
      );
      return { id: rows[0]!.id, key };
    }

    const link = (
      c: pg.PoolClient,
      event: string,
      file: string,
      position: number,
      title: string | null = null,
    ) =>
      c.query(
        `INSERT INTO "event_programme_files" ("event_id", "file_id", "position", "title")
         VALUES ($1, $2, $3, $4)`,
        [event, file, position, title],
      );

    /** What each release reads: the older one the key, this one the files in order. */
    async function sides(
      c: pg.PoolClient,
      event: string,
    ): Promise<{ key: string | null; files: string[] }> {
      const { rows: events } = await c.query<{ key: string | null }>(
        `SELECT "program_pdf_ref" AS "key" FROM "events" WHERE "id" = $1`,
        [event],
      );
      const { rows: files } = await c.query<{ key: string }>(
        `SELECT f."storage_key" AS "key"
           FROM "event_programme_files" l JOIN "files" f ON f."id" = l."file_id"
          WHERE l."event_id" = $1 ORDER BY l."position"`,
        [event],
      );
      return { key: events[0]!.key, files: files.map((row) => row.key) };
    }

    async function isStored(c: pg.PoolClient, key: string): Promise<boolean> {
      const { rowCount } = await c.query(
        `SELECT 1 FROM "files" WHERE "storage_key" = $1`,
        [key],
      );
      return rowCount === 1;
    }

    const setKey = (c: pg.PoolClient, event: string, key: string | null) =>
      c.query(`UPDATE "events" SET "program_pdf_ref" = $2 WHERE "id" = $1`, [
        event,
        key,
      ]);

    it("4610: every old key shall have one files row and one link at the first position, and a second backfill shall add nothing", async () => {
      await inRewoundTransaction(async (c) => {
        const [own, shared] = [newKey(), newKey("shared")];
        const withKey = await insertEvent(c, own);
        const without = await insertEvent(c, null);
        const retired = await insertEvent(c, newKey("retired"), {
          record_status: "retired",
          deleted_at: new Date(),
        });
        const twins = [
          await insertEvent(c, shared),
          await insertEvent(c, shared),
        ];
        const count = async () => {
          const { rows } = await c.query<Record<string, string>>(
            `SELECT (SELECT count(*) FROM "events" WHERE "program_pdf_ref" IS NOT NULL) AS "keys",
                    (SELECT count(*) FROM "event_programme_files") AS "links",
                    (SELECT count(*) FROM "events" e
                       JOIN "event_programme_files" l ON l."event_id" = e."id" AND l."position" = 1
                       JOIN "files" f ON f."id" = l."file_id" AND f."storage_key" = e."program_pdf_ref") AS "equal",
                    (SELECT count(*) FROM "files") AS "files"`,
          );
          return rows[0]!;
        };

        await run(c, STATEMENTS);

        const first = await count();
        expect(Number(first.keys)).toBeGreaterThanOrEqual(4);
        expect(first.links).toBe(first.keys);
        expect(first.equal).toBe(first.keys);
        expect((await sides(c, withKey)).files).toEqual([own]);
        expect((await sides(c, without)).files).toEqual([]);
        expect((await sides(c, retired)).files).toHaveLength(1);
        for (const twin of twins)
          expect((await sides(c, twin)).files).toEqual([shared]);
        const { rows } = await c.query(
          `SELECT "kind"::text, "mime_type", "size_bytes", "checksum", "source_url"
             FROM "files" WHERE "storage_key" = ANY($1)`,
          [[own, shared]],
        );
        expect(rows).toEqual(
          Array(2).fill({
            kind: "programme_file",
            mime_type: "application/pdf",
            size_bytes: null,
            checksum: null,
            source_url: null,
          }),
        );

        expect(BACKFILL).toHaveLength(2);
        await run(c, BACKFILL);
        expect(await count()).toEqual(first);
      });
    });

    it("4610: a key the previous release inserts, replaces or clears shall move the link and take the replaced files row", async () => {
      await migrated(async (c) => {
        const [one, two] = [newKey("one"), newKey("two")];
        const event = await insertEvent(c, one);
        expect(await sides(c, event)).toEqual({ key: one, files: [one] });

        await setKey(c, event, two);
        expect(await sides(c, event)).toEqual({ key: two, files: [two] });
        expect(await isStored(c, one)).toBe(false);

        await setKey(c, event, null);
        expect(await sides(c, event)).toEqual({ key: null, files: [] });
        expect(await isStored(c, two)).toBe(false);

        await setKey(c, event, one);
        expect(await sides(c, event)).toEqual({ key: one, files: [one] });
      });
    });

    it("4610: a link this release inserts, replaces or removes shall move the key", async () => {
      await migrated(async (c) => {
        const event = await insertEvent(c, null);
        const [one, two] = [await storeFile(c), await storeFile(c)];
        await link(c, event, one.id, 1);
        expect(await sides(c, event)).toEqual({
          key: one.key,
          files: [one.key],
        });

        await c.query(
          `UPDATE "event_programme_files" SET "file_id" = $2 WHERE "event_id" = $1`,
          [event, two.id],
        );
        expect(await sides(c, event)).toEqual({
          key: two.key,
          files: [two.key],
        });
        // Its row is this release's own to delete (`FilesService.release`).
        expect(await isStored(c, one.key)).toBe(true);

        await c.query(
          `DELETE FROM "event_programme_files" WHERE "event_id" = $1`,
          [event],
        );
        expect(await sides(c, event)).toEqual({ key: null, files: [] });
      });
    });

    it("4610: with several files the key shall be the first one's, whichever side changes it", async () => {
      await migrated(async (c) => {
        const event = await insertEvent(c, null);
        const [one, two, zero] = [
          await storeFile(c),
          await storeFile(c),
          await storeFile(c),
        ];
        await link(c, event, two.id, 2);
        await link(c, event, one.id, 1, "Первый файл");
        expect(await sides(c, event)).toEqual({
          key: one.key,
          files: [one.key, two.key],
        });

        // The previous release replaces the first file only; the title goes with it.
        const replaced = newKey("replaced");
        await setKey(c, event, replaced);
        expect(await sides(c, event)).toEqual({
          key: replaced,
          files: [replaced, two.key],
        });
        const { rows } = await c.query(
          `SELECT "title" FROM "event_programme_files" WHERE "event_id" = $1 AND "position" = 1`,
          [event],
        );
        expect(rows).toEqual([{ title: null }]);

        // A new first file, then a reorder.
        await link(c, event, zero.id, 0);
        expect((await sides(c, event)).key).toBe(zero.key);
        await c.query(
          `UPDATE "event_programme_files" SET "position" = 9 WHERE "event_id" = $1 AND "file_id" = $2`,
          [event, zero.id],
        );
        expect(await sides(c, event)).toEqual({
          key: replaced,
          files: [replaced, two.key, zero.key],
        });

        // The previous release clears its only file: the next one takes the place.
        await setKey(c, event, null);
        expect(await sides(c, event)).toEqual({
          key: two.key,
          files: [two.key, zero.key],
        });
      });
    });

    it("4610: a link that moves to another event shall move both keys", async () => {
      await migrated(async (c) => {
        const [from, to] = [
          await insertEvent(c, newKey()),
          await insertEvent(c, null),
        ];
        const { files } = await sides(c, from);
        await c.query(
          `UPDATE "event_programme_files" SET "event_id" = $2 WHERE "event_id" = $1`,
          [from, to],
        );
        expect(await sides(c, from)).toEqual({ key: null, files: [] });
        expect(await sides(c, to)).toEqual({ key: files[0], files });
      });
    });

    it("4610: a replaced file something else links to shall keep its row", async () => {
      await migrated(async (c) => {
        const shared = newKey("shared");
        const [first, second] = [
          await insertEvent(c, shared),
          await insertEvent(c, shared),
        ];
        const photo = await storeFile(c, "event_photo");
        await c.query(
          `INSERT INTO "event_photos" ("event_id", "file_id", "position") VALUES ($1, $2, 1)`,
          [first, photo.id],
        );
        await setKey(c, first, photo.key);
        expect(await sides(c, second)).toEqual({
          key: shared,
          files: [shared],
        });
        await setKey(c, first, newKey());
        expect(await isStored(c, photo.key)).toBe(true);
        await setKey(c, second, newKey());
        expect(await isStored(c, shared)).toBe(false);
      });
    });

    it("4610: a write that leaves the key as it is shall change no link", async () => {
      await migrated(async (c) => {
        const key = newKey();
        const event = await insertEvent(c, key);
        const rows = async () =>
          (
            await c.query(
              `SELECT l.* FROM "event_programme_files" l WHERE "event_id" = $1`,
              [event],
            )
          ).rows;
        const before = await rows();
        await c.query(
          `UPDATE "events" SET "title" = 'Другое' WHERE "id" = $1`,
          [event],
        );
        await setKey(c, event, key);
        expect(await rows()).toEqual(before);
        expect(await sides(c, event)).toEqual({ key, files: [key] });
      });
    });

    describe("the shape of the old programme rows", () => {
      async function insert(
        c: pg.PoolClient,
        table: string,
        row: Record<string, unknown>,
      ): Promise<string> {
        const names = Object.keys(row);
        const { rows } = await c.query<{ id: string }>(
          `INSERT INTO "${table}" (${names.join(", ")})
           VALUES (${names.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING "id"`,
          Object.values(row),
        );
        return rows[0]!.id;
      }

      async function refused(
        c: pg.PoolClient,
        table: string,
        row: Record<string, unknown>,
        constraint: string,
      ): Promise<void> {
        await c.query("SAVEPOINT attempt");
        await expect(insert(c, table, row)).rejects.toMatchObject({
          constraint,
        });
        await c.query("ROLLBACK TO SAVEPOINT attempt");
      }

      const source = {
        source_system: "bubble",
        source_entity: "users",
        source_id: "1700x1",
        source_name: "Иванова Анна",
      };

      it("4610: a day without a title, a section without an end, a talk of 530 characters without an end or a partner and an unmatched speaker shall be accepted", async () => {
        await migrated(async (c) => {
          const event_id = await insertEvent(c, null);
          const day_id = await insert(c, "programme_days", {
            event_id,
            date: "2024-05-17",
            position: 0,
          });
          const starts_at = "2024-05-17T07:00:00Z";
          const section_id = await insert(c, "programme_sections", {
            day_id,
            starts_at,
            title: "Секция",
            position: 0,
          });
          const talk = {
            section_id,
            starts_at,
            topic: "Т".repeat(530),
            position: 0,
          };
          const talk_id = await insert(c, "programme_talks", talk);
          await insert(c, "programme_section_moderators", {
            section_id,
            position: 0,
            ...source,
          });
          const speaker = { talk_id, position: 0, ...source };
          const id = await insert(c, "programme_talk_speakers", speaker);

          await refused(
            c,
            "programme_talks",
            talk,
            "programme_talks_section_position_active_uniq",
          );
          await refused(
            c,
            "programme_talks",
            { ...talk, position: 1, ends_at: starts_at },
            "programme_talks_ends_after_start",
          );
          await refused(
            c,
            "programme_talk_speakers",
            { talk_id, position: 1 },
            "programme_talk_speakers_expert_or_source",
          );
          await refused(
            c,
            "programme_talk_speakers",
            { ...speaker, position: 1, source_name: null },
            "programme_talk_speakers_source_whole",
          );
          // A retired row frees its place.
          await c.query(
            `UPDATE "programme_talk_speakers" SET "record_status" = 'retired', "deleted_at" = now() WHERE "id" = $1`,
            [id],
          );
          await insert(c, "programme_talk_speakers", speaker);
        });
      });
    });
  },
);
