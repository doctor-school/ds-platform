import "reflect-metadata";

import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Test, type TestingModule } from "@nestjs/testing";
import type pg from "pg";
import sharp from "sharp";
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
import { RAW_FILE_TABLES } from "../../src/old-platform-migration/files/file-columns.js";
import { OldPlatformFilesModule } from "../../src/old-platform-migration/files/files.module.js";
import {
  FILES_COMMAND,
  OldPlatformFiles,
} from "../../src/old-platform-migration/files/files.service.js";
import { StillImageNormalizer } from "../../src/taxonomy/media/still-image-normalizer.js";
import {
  FakeObjectStorage,
  OBJECT_STORAGE,
  type ObjectStorage,
  type PutObjectInput,
} from "../../src/storage/index.js";
import { dropRawLayer, loadRawLayer } from "./people-fixtures.js";

/**
 * #4606 — the old files import writing to a real Postgres. Synthetic raw tables
 * under a per-process prefix, synthetic files in a temporary directory; every
 * address and source id of a test holds its `tag`.
 */
const PREFIX = `fwrite_${process.pid}_`;

describe.skipIf(!process.env.DATABASE_URL)(
  "#4606 old-platform files import — writes (e2e)",
  () => {
    let module: TestingModule;
    let pool: pg.Pool;
    let files: OldPlatformFiles;
    let store: FakeObjectStorage;
    let puts: string[];
    let dir: string;
    let tag = "";
    let lines: string[];

    const url = (name: string) => `//cdn.example/${tag}/${name}`;
    /** A picture of its own: the colour is made of the tag and the name. */
    const picture = (name: string) => {
      const hex = createHash("sha256").update(`${tag}${name}`).digest("hex");
      return sharp({
        create: {
          width: 24,
          height: 16,
          channels: 3,
          background: `#${hex.slice(0, 6)}`,
        },
      })
        .png()
        .toBuffer();
    };
    const listed = async (name: string, body?: Buffer) => {
      if (body === undefined) {
        lines.push(`https:${url(name)},http-404,,,,`);
        return;
      }
      const sha = createHash("sha256").update(body).digest("hex");
      await writeFile(join(dir, "blobs", `${sha}.bin`), body);
      lines.push(
        `https:${url(name)},ok,files/blobs/${sha}.bin,${body.length},${sha},application/octet-stream`,
      );
    };
    const run = async (dryRun = false) => {
      await writeFile(
        join(dir, "files-manifest.csv"),
        `source_url,status,file,size_bytes,sha256,mime_type\n${lines.join("\n")}\n`,
      );
      return files.run({ files: dir, rawPrefix: PREFIX, dryRun });
    };
    const load = (raw: Record<string, Record<string, string>[]>) =>
      loadRawLayer(pool, PREFIX, raw, false, RAW_FILE_TABLES);

    const addUser = async () =>
      (
        await pool.query<{ id: string }>(
          `INSERT INTO users (zitadel_sub, email) VALUES ($1, $2) RETURNING id`,
          [`sub-${randomUUID()}`, `${randomUUID()}.${tag}@x.example`],
        )
      ).rows[0]!.id;
    const addExpert = async (photoRef: string | null = null) =>
      (
        await pool.query<{ id: string }>(
          `INSERT INTO experts (slug, family_name, given_name, photo_ref)
           VALUES ($1, 'Файлова', 'Анна', $2) RETURNING id`,
          [`${tag}-${randomUUID().slice(0, 8)}`, photoRef],
        )
      ).rows[0]!.id;
    const became = (
      entity: string,
      source: string,
      table: string,
      id: string,
    ) =>
      pool.query(
        `INSERT INTO migration_crosswalk
           (source_system, source_entity, source_id, target_table, target_id, first_run_at, last_run_at)
         VALUES ('bubble', $1, $2, $3, $4, now(), now())`,
        [entity, `${tag}-${source}`, table, id],
      );
    const photoOf = async (table: "users" | "experts", id: string) =>
      (
        await pool.query<{ address: string | null; key: string | null }>(
          table === "users"
            ? `SELECT f.source_url AS address, f.storage_key AS key
                 FROM users o LEFT JOIN files f ON f.id = o.avatar_file_id WHERE o.id = $1`
            : `SELECT f.source_url AS address, o.photo_ref AS key
                 FROM experts o LEFT JOIN files f ON f.id = o.photo_file_id WHERE o.id = $1`,
          [id],
        )
      ).rows[0]!;
    /** The rows of the import, whatever wrote them. */
    const contents = async () =>
      (
        await pool.query<{ source: string; row: Record<string, unknown> }>(
          `SELECT c.source_id AS source, c.last_run_at, to_jsonb(f) AS row
             FROM migration_crosswalk c LEFT JOIN files f ON f.id = c.target_id
            WHERE c.source_entity = 'files' AND c.source_id LIKE $1 ORDER BY 1`,
          [`%/${tag}/%`],
        )
      ).rows;

    /** The key of the logo picture. */
    const storedKey = async () => {
      const { body } = await new StillImageNormalizer().normalize({
        fieldname: "file",
        filename: "",
        contentType: "image/png",
        body: await picture("logo"),
      });
      return `old-platform/${createHash("sha256").update(body).digest("hex")}.webp`;
    };

    beforeAll(async () => {
      const target: Partial<ObjectStorage> = {
        put: (input: PutObjectInput) => {
          puts.push(input.key);
          return store.put(input);
        },
      };
      module = await Test.createTestingModule({
        imports: [OldPlatformFilesModule],
      })
        .overrideProvider(OBJECT_STORAGE)
        .useValue(target)
        .compile();
      pool = module.get<pg.Pool>(DRIZZLE_POOL);
      files = module.get(OldPlatformFiles);
    });
    beforeEach(async () => {
      tag = randomUUID().slice(0, 8);
      store = new FakeObjectStorage();
      puts = [];
      lines = [];
      dir = await mkdtemp(join(tmpdir(), "old-files-"));
      await mkdir(join(dir, "blobs"));
    });
    afterEach(async () => {
      await rm(dir, { recursive: true, force: true });
      const like = [`%${tag}%`];
      await pool.query(`DELETE FROM users WHERE email::text LIKE $1`, like);
      await pool.query(`DELETE FROM experts WHERE slug LIKE $1`, like);
      await pool.query(
        `DELETE FROM files WHERE source_url LIKE $1 OR storage_key LIKE $1`,
        like,
      );
      await pool.query(
        `DELETE FROM migration_crosswalk WHERE source_id LIKE $1`,
        like,
      );
    });
    afterAll(async () => {
      await dropRawLayer(pool, PREFIX);
      await module.close();
    });

    it("#4606: a dry run writes nothing; the run stores each content once, traces every address and links the owners; a second run writes 0", async () => {
      const user = await addUser();
      const expert = await addExpert();
      await became("users", "u", "users", user);
      await became("speakers", "s", "experts", expert);
      const face = await picture("face");
      await listed("face.png", face);
      await listed("same-face.png", face);
      await listed("logo.png", await picture("logo"));
      await listed("plan.pdf", Buffer.from(`%PDF-1.7 ${tag}`));
      await listed("report.png", await picture("report"));
      await listed("broken.png", Buffer.from(`not a picture ${tag}`));
      await listed("lost.png");
      await load({
        "bubble.users": [
          { "unique id": `${tag}-u`, profilePhoto: url("face.png") },
        ],
        "bubble.speakers": [
          { "unique id": `${tag}-s`, photo: url("same-face.png") },
        ],
        "bubble.partners": [
          { "unique id": `${tag}-p`, logo: url("logo.png") },
          { "unique id": `${tag}-q`, logo: url("lost.png") },
        ],
        "directual.event": [
          { program_file: `${url("plan.pdf")}, ${url("broken.png")}` },
        ],
      });

      const dry = await run(true);
      expect(puts).toEqual([]);
      expect(await contents()).toEqual([]);

      const first = await run();
      expect(first).toEqual({
        ...dry,
        dryRun: false,
        objects: { uploaded: 3, present: 0 },
      });
      expect(first).toMatchObject({
        addresses: {
          expected: 7,
          stored: 4,
          carried: 0,
          removed: 0,
          missing: { "http-404": 1 },
          notInManifest: 0,
          withoutKind: 1,
          undecodable: 1,
        },
        contents: {
          expected: 5,
          stored: 3,
          withoutKind: 1,
          undecodable: { "unsupported-type": 1 },
        },
        kinds: {
          expert_photo: { stored: 1 },
          person_photo: { stored: 0 },
          logo: { stored: 1 },
          programme_file: { stored: 1, undecodable: 1 },
        },
        links: {
          users: { expected: 1, set: 1 },
          experts: { expected: 1, set: 1 },
          organisations: { expected: 2, ownerNotCarried: 2 },
        },
        writes: { files: 3, crosswalk: 4, links: 2 },
      });

      const rows = await contents();
      expect(rows.map((r) => r.source.split("/").pop())).toEqual([
        "face.png",
        "logo.png",
        "plan.pdf",
        "same-face.png",
      ]);
      for (const { row } of rows) {
        const body = (await store.getBytes(row.storage_key as string))!;
        expect(row).toMatchObject({
          size_bytes: body.length,
          checksum: createHash("sha256").update(body).digest("hex"),
        });
      }
      expect(rows[0]!.row).toMatchObject({
        kind: "expert_photo",
        mime_type: "image/webp",
        source_url: `https:${url("face.png")}`,
      });
      const key = rows[0]!.row.storage_key;
      expect(await photoOf("users", user)).toMatchObject({ key });
      expect(await photoOf("experts", expert)).toEqual({
        address: `https:${url("face.png")}`,
        key,
      });

      puts.length = 0;
      const second = await run();
      expect(second).toMatchObject({
        addresses: { expected: 7, stored: 0, carried: 4 },
        contents: { stored: 0, carried: 3 },
        links: { users: { alreadyLinked: 1 }, experts: { alreadyLinked: 1 } },
        objects: { uploaded: 0, present: 0 },
        writes: { files: 0, crosswalk: 0, links: 0 },
      });
      expect(puts).toEqual([]);
      expect(await contents()).toEqual(rows);
    });

    it("#4606: a run that died after the uploads leaves no row, and the next one finishes it with no second object", async () => {
      await listed("logo.png", await picture("logo"));
      await load({
        "bubble.partners": [{ "unique id": `${tag}-p`, logo: url("logo.png") }],
      });
      const other = await pool.connect();
      try {
        // The lock is asked for in the writing transaction, after the uploads.
        await other.query(`SELECT pg_advisory_lock(hashtextextended($1, 0))`, [
          FILES_COMMAND,
        ]);
        await expect(run()).rejects.toThrow("another run");
      } finally {
        await other.query(`SELECT pg_advisory_unlock_all()`);
        other.release();
      }
      expect(puts).toHaveLength(1);
      expect(await contents()).toEqual([]);

      expect(await run()).toMatchObject({
        objects: { uploaded: 0, present: 1 },
        writes: { files: 1, crosswalk: 1, links: 0 },
      });
      expect(new Set(puts).size).toBe(1);
    });

    it("#4606: a photo the person took away stays away, and its file does not come back under a new address", async () => {
      const user = await addUser();
      await became("users", "u", "users", user);
      const face = await picture("face");
      await listed("face.png", face);
      await load({
        "bubble.users": [
          { "unique id": `${tag}-u`, profilePhoto: url("face.png") },
        ],
      });
      await run();
      await pool.query(`UPDATE users SET avatar_file_id = NULL WHERE id = $1`, [
        user,
      ]);
      expect(await run()).toMatchObject({
        links: { users: { expected: 1, linkCleared: 1 } },
        writes: { files: 0, crosswalk: 0, links: 0 },
      });

      await pool.query(`DELETE FROM files WHERE source_url LIKE $1`, [
        `%/${tag}/%`,
      ]);
      await listed("face-again.png", face);
      puts.length = 0;
      expect(await run()).toMatchObject({
        addresses: { expected: 2, removed: 2 },
        contents: { expected: 1, removed: 1 },
        writes: { files: 0, crosswalk: 0, links: 0 },
      });
      expect(puts).toEqual([]);
      expect(await photoOf("users", user)).toEqual({
        address: null,
        key: null,
      });
    });

    it("#4606: a picture an editor set stays, one cleared under the old key too; a retired expert gets none", async () => {
      const own = `${tag}/own.webp`;
      const kept = await addExpert(own);
      const cleared = await addExpert(`${tag}/was.webp`);
      await pool.query(`UPDATE experts SET photo_ref = NULL WHERE id = $1`, [
        cleared,
      ]);
      const retired = await addExpert();
      await pool.query(
        `UPDATE experts SET status = 'retired', deleted_at = now() WHERE id = $1`,
        [retired],
      );
      const rows = [];
      for (const [name, id] of Object.entries({ kept, cleared, retired })) {
        await became("speakers", name, "experts", id);
        await listed(`${name}.png`, await picture(name));
        rows.push({ "unique id": `${tag}-${name}`, photo: url(`${name}.png`) });
      }
      await load({ "bubble.speakers": rows });
      expect((await run()).links.experts).toMatchObject({
        expected: 3,
        set: 0,
        alreadyLinked: 1,
        linkCleared: 1,
        ownerClosed: 1,
      });
      expect((await photoOf("experts", kept)).key).toBe(own);
      expect((await photoOf("experts", cleared)).key).toBeNull();
    });

    it("#4606: an owner that comes later is linked by a later run, through a merge too", async () => {
      await listed("face.png", await picture("face"));
      await load({
        "bubble.speakers": [
          { "unique id": `${tag}-s`, photo: url("face.png") },
        ],
      });
      expect((await run()).links.experts).toMatchObject({ ownerNotCarried: 1 });

      const merged = await addExpert();
      const survivor = await addExpert();
      await became("speakers", "s", "experts", merged);
      const { rows } = await pool.query<{ version: number }>(
        `SELECT version FROM experts WHERE id = $1`,
        [survivor],
      );
      await pool.query(
        `INSERT INTO merge_log (entity, survivor_id, merged_id, rule, confidence, merged_by_run)
         VALUES ('expert', $1, $2, 'test', 1, 'test')`,
        [survivor, merged],
      );
      try {
        expect(await run()).toMatchObject({
          links: { experts: { expected: 1, set: 1 } },
          writes: { files: 0, crosswalk: 0, links: 1 },
        });
      } finally {
        await pool.query(`DELETE FROM merge_log WHERE merged_id = $1`, [
          merged,
        ]);
      }
      expect((await photoOf("experts", survivor)).address).toBe(
        `https:${url("face.png")}`,
      );
      expect(
        (
          await pool.query(`SELECT version FROM experts WHERE id = $1`, [
            survivor,
          ])
        ).rows[0].version,
      ).toBe(rows[0]!.version + 1);
    });

    it("#4606: refuses before any write when a file is absent or differs, a raw column is missing, or the store is the in-memory one", async () => {
      const body = await picture("logo");
      await listed("logo.png", body);
      await load({
        "bubble.partners": [{ "unique id": `${tag}-p`, logo: url("logo.png") }],
      });
      const blob = join(
        dir,
        "blobs",
        `${createHash("sha256").update(body).digest("hex")}.bin`,
      );
      const other = Buffer.from(body);
      other[other.length - 1]! ^= 1;
      await writeFile(blob, other);
      await expect(run()).rejects.toThrow("0 missing, 1 with another");
      await rm(blob);
      await expect(run()).rejects.toThrow("1 missing, 0 with another");
      await writeFile(blob, body);

      await expect(
        new OldPlatformFiles(pool, store, new StillImageNormalizer()).run({
          files: dir,
          rawPrefix: PREFIX,
          dryRun: false,
        }),
      ).rejects.toThrow("object storage is not configured");

      await pool.query(
        `ALTER TABLE "${PREFIX}bubble"."news" DROP COLUMN "newsCover"`,
      );
      await expect(run()).rejects.toThrow(
        "missing raw column(s): raw_bubble.news.newsCover",
      );
      expect(puts).toEqual([]);
      expect(await contents()).toEqual([]);
    });

    it("#4606: refuses while the media cleanup still has to delete one of the objects", async () => {
      await listed("logo.png", await picture("logo"));
      await load({
        "bubble.partners": [{ "unique id": `${tag}-p`, logo: url("logo.png") }],
      });
      const key = await storedKey();
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO media_cleanup_jobs
           (cleanup_kind, entity_kind, entity_id, slot, object_key, cdn_key, status, execution_state)
         VALUES ('replace', 'partner', $1, 'logo', $2, $2, 'active', 'pending') RETURNING id`,
        [randomUUID(), key],
      );
      try {
        await expect(run()).rejects.toThrow("being deleted");
        expect(await contents()).toEqual([]);
      } finally {
        await pool.query(`DELETE FROM media_cleanup_jobs WHERE id = $1`, [
          rows[0]!.id,
        ]);
      }
    });
  },
);
