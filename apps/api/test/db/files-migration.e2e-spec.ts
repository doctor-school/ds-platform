import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import pg from "pg";

import { dropAgentRoViews } from "../setup/agent-ro-views.js";
import { mediaFile } from "../setup/media-files.js";

// #4606 (ADR-0016 design §2.21) — migration 0110 on a database that already
// holds media keys. Same harness as `organisations-migration.e2e-spec.ts`: one
// transaction that is always rolled back rewinds the schema to its pre-0110
// shape, seeds rows and executes the committed file.
const STATEMENTS = readFileSync(
  resolve(__dirname, "../../drizzle/0110_4606_files.sql"),
  "utf8",
)
  .split("--> statement-breakpoint")
  // Postgres cannot drop an enum value, so the rewound database still has the two
  // that this file adds.
  .filter(
    (statement) => statement.trim() && !statement.includes(" ADD VALUE "),
  );

describe.skipIf(!process.env.DATABASE_URL)(
  "4606 files migration 0110 (e2e)",
  () => {
    let pool: pg.Pool;

    beforeAll(() => {
      pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    });

    afterAll(async () => {
      await pool.end();
    });

    async function rewind(c: pg.PoolClient): Promise<void> {
      await dropAgentRoViews(c);
      await c.query(`DROP FUNCTION "link_file_of_media_key"() CASCADE`);
      // Also drops the CHECK that names the column; it comes back without it.
      for (const [table, column] of [
        ["users", "avatar_file_id"],
        ["experts", "photo_file_id"],
        ["organisations", "logo_file_id"],
        ["projects", "cover_file_id"],
        ["event_recordings", "poster_file_id"],
      ]) {
        await c.query(`ALTER TABLE "${table}" DROP COLUMN "${column}"`);
      }
      await c.query(
        `ALTER TABLE "experts" ADD CONSTRAINT "experts_content_removed_shape"
           CHECK ("content_removed_at" IS NULL OR ("status" = 'retired' AND "photo_ref" IS NULL))`,
      );
      await c.query(`DROP TABLE "files"`);
      await c.query(`DROP TYPE "file_kind"`);
    }

    async function inRewoundTransaction(
      body: (c: pg.PoolClient) => Promise<void>,
    ): Promise<void> {
      const c = await pool.connect();
      try {
        await c.query("BEGIN");
        await rewind(c);
        await body(c);
      } finally {
        await c.query("ROLLBACK");
        c.release();
      }
    }

    async function insert(
      c: pg.PoolClient,
      table: string,
      values: Record<string, unknown>,
    ): Promise<string> {
      const row = { id: randomUUID(), slug: `m-${randomUUID()}x`, ...values };
      const columns = Object.keys(row);
      await c.query(
        `INSERT INTO "${table}" (${columns.map((name) => `"${name}"`).join(", ")})
         VALUES (${columns.map((_, i) => `$${i + 1}`).join(", ")})`,
        Object.values(row),
      );
      return row.id;
    }

    const person = { family_name: "Иванова", given_name: "Анна" };

    it("4606: one file row per distinct key, the links, and nothing for a NULL key or a removed expert", async () => {
      await inRewoundTransaction(async (c) => {
        const mark = randomUUID();
        const photo = `${mark}/photo.webp`;
        const shared = `${mark}/shared.webp`;
        const cover = `${mark}/cover.webp`;
        const withPhoto = await insert(c, "experts", {
          ...person,
          photo_ref: photo,
        });
        const withoutPhoto = await insert(c, "experts", person);
        const removed = await insert(c, "experts", {
          status: "retired",
          deleted_at: new Date(),
          content_removed_at: new Date(),
        });
        const first = await insert(c, "organisations", {
          title: "Первая",
          logo_ref: shared,
        });
        const second = await insert(c, "organisations", {
          title: "Вторая",
          logo_ref: shared,
        });
        const project = await insert(c, "projects", {
          title: "Проект",
          stage: "running",
          default_audience: "doctors",
          cover_ref: cover,
        });

        for (const statement of STATEMENTS) await c.query(statement);

        const { rows: files } = await c.query(
          `SELECT "storage_key", "kind"::text, "mime_type", "size_bytes", "checksum", "source_url"
             FROM "files" WHERE "storage_key" LIKE $1 ORDER BY "storage_key"`,
          [`${mark}/%`],
        );
        const unread = {
          mime_type: "image/webp",
          size_bytes: null,
          checksum: null,
          source_url: null,
        };
        expect(files).toEqual([
          { storage_key: cover, kind: "cover", ...unread },
          { storage_key: photo, kind: "expert_photo", ...unread },
          { storage_key: shared, kind: "logo", ...unread },
        ]);

        const { rows: links } = await c.query(
          `SELECT e."id", f."storage_key"
             FROM (SELECT "id", "photo_file_id" AS "file_id" FROM "experts"
                   UNION ALL SELECT "id", "logo_file_id" FROM "organisations"
                   UNION ALL SELECT "id", "cover_file_id" FROM "projects") e
             LEFT JOIN "files" f ON f."id" = e."file_id"
            WHERE e."id" = ANY($1)`,
          [[withPhoto, withoutPhoto, removed, first, second, project]],
        );
        expect(
          Object.fromEntries(links.map((row) => [row.id, row.storage_key])),
        ).toEqual({
          [withPhoto]: photo,
          [withoutPhoto]: null,
          [removed]: null,
          [first]: shared,
          [second]: shared,
          [project]: cover,
        });
      });
    });

    it("4606: a content-removed expert shall not keep a photo link", async () => {
      await inRewoundTransaction(async (c) => {
        for (const statement of STATEMENTS) await c.query(statement);
        const { rows } = await c.query<{ id: string }>(
          `INSERT INTO "files" ("storage_key", "kind", "mime_type")
           VALUES ($1, 'expert_photo', 'image/webp') RETURNING "id"`,
          [randomUUID()],
        );
        await expect(
          insert(c, "experts", {
            status: "retired",
            deleted_at: new Date(),
            content_removed_at: new Date(),
            photo_file_id: rows[0]!.id,
          }),
        ).rejects.toThrow(/experts_content_removed_shape/);
      });
    });

    it("4606: size and checksum shall be set together, positive and a sha-256 hex", async () => {
      await inRewoundTransaction(async (c) => {
        for (const statement of STATEMENTS) await c.query(statement);
        const sha = "a".repeat(64);
        for (const [size, checksum, constraint] of [
          [10, null, "files_size_and_checksum_together"],
          [null, sha, "files_size_and_checksum_together"],
          [0, sha, "files_size_bytes_positive"],
          [10, "A".repeat(64), "files_checksum_sha256"],
        ] as const) {
          await c.query("SAVEPOINT attempt");
          await expect(
            c.query(
              `INSERT INTO "files" ("storage_key", "kind", "mime_type", "size_bytes", "checksum")
               VALUES ($1, 'logo', 'image/webp', $2, $3)`,
              [randomUUID(), size, checksum],
            ),
          ).rejects.toThrow(constraint);
          await c.query("ROLLBACK TO SAVEPOINT attempt");
        }
      });
    });
  },
);

// Migration 0111 — the key columns stay and the triggers keep them equal to the
// links. This is the only suite that still writes the keys by name, with 0110's.
const MEDIA = [
  {
    table: "experts",
    key: "photo_ref",
    link: "photo_file_id",
    kind: "expert_photo",
    row: { family_name: "Иванова", given_name: "Анна" },
  },
  {
    table: "organisations",
    key: "logo_ref",
    link: "logo_file_id",
    kind: "logo",
    row: { title: "Первая" },
  },
  {
    table: "projects",
    key: "cover_ref",
    link: "cover_file_id",
    kind: "cover",
    row: { title: "Проект", stage: "running", default_audience: "doctors" },
  },
] as const;

describe.skipIf(!process.env.DATABASE_URL)(
  "4606 the old media keys follow the links, migration 0111 (e2e)",
  () => {
    let pool: pg.Pool;
    let c: pg.PoolClient;

    beforeAll(() => {
      pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    });
    afterAll(async () => {
      await pool.end();
    });
    beforeEach(async () => {
      c = await pool.connect();
      await c.query("BEGIN");
    });
    afterEach(async () => {
      await c.query("ROLLBACK");
      c.release();
    });

    describe.each(MEDIA)("$table", ({ table, key, link, kind, row }) => {
      const newKey = () => `m-0111/${randomUUID()}.webp`;
      const stored = async () => {
        const storageKey = newKey();
        return { key: storageKey, id: await mediaFile(c, kind, storageKey) };
      };
      const insert = async (media: Record<string, string | null>) => {
        const values = { slug: `m-${randomUUID()}x`, ...row, ...media };
        const columns = Object.keys(values);
        const { rows } = await c.query<{ id: string }>(
          `INSERT INTO ${table} (${columns.join(", ")})
           VALUES (${columns.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id`,
          Object.values(values),
        );
        return rows[0]!.id;
      };
      const update = (id: string, media: Record<string, string | null>) =>
        c.query(
          `UPDATE ${table} SET ${Object.keys(media)
            .map((name, i) => `${name} = $${i + 2}`)
            .join(", ")} WHERE id = $1`,
          [id, ...Object.values(media)],
        );
      /** The key and the link of the row, and the key of the linked file. */
      const read = async (id: string) =>
        (
          await c.query<{
            key: string | null;
            link: string | null;
            file: string | null;
          }>(
            `SELECT o.${key} AS key, o.${link} AS link, f.storage_key AS file
               FROM ${table} o LEFT JOIN files f ON f.id = o.${link} WHERE o.id = $1`,
            [id],
          )
        ).rows[0]!;
      const holds = (file: { key: string; id: string }) => ({
        key: file.key,
        link: file.id,
        file: file.key,
      });
      const EMPTY = { key: null, link: null, file: null };

      it("4606: a write of the link alone — this release — shall set, replace and clear the key", async () => {
        const [first, second] = [await stored(), await stored()];
        const id = await insert({ [link]: first.id });
        expect(await read(id)).toEqual(holds(first));
        await update(id, { [link]: second.id });
        expect(await read(id)).toEqual(holds(second));
        await update(id, { [link]: null });
        expect(await read(id)).toEqual(EMPTY);
        await update(id, { [link]: first.id });
        expect(await read(id)).toEqual(holds(first));
      });

      it("4606: a write of the key alone — a release before 0110 — shall set, replace and clear the link", async () => {
        const [first, second] = [newKey(), newKey()];
        const id = await insert({ [key]: first });
        const inserted = await read(id);
        expect(inserted).toMatchObject({ key: first, file: first });
        await update(id, { [key]: second });
        const replaced = await read(id);
        expect(replaced).toMatchObject({ key: second, file: second });
        expect(replaced.link).not.toBe(inserted.link);
        await update(id, { [key]: null });
        expect(await read(id)).toEqual(EMPTY);
      });

      it("4606: a write of both — the previous release — shall pass unchanged", async () => {
        const [first, second] = [await stored(), await stored()];
        const both = (file: { key: string; id: string }) => ({
          [key]: file.key,
          [link]: file.id,
        });
        const id = await insert(both(first));
        expect(await read(id)).toEqual(holds(first));
        await update(id, both(second));
        expect(await read(id)).toEqual(holds(second));
        await update(id, { [key]: null, [link]: null });
        expect(await read(id)).toEqual(EMPTY);
      });

      it("4606: a write that names the key and the link and changes neither, or another column, shall keep both", async () => {
        const file = await stored();
        const id = await insert({ [link]: file.id });
        await update(id, { [key]: file.key, [link]: file.id });
        await c.query(
          `UPDATE ${table} SET version = version + 1 WHERE id = $1`,
          [id],
        );
        expect(await read(id)).toEqual(holds(file));
        expect(await read(await insert({}))).toEqual(EMPTY);
      });
    });
  },
);
