import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import { dropAgentRoViews } from "../setup/agent-ro-views.js";
import { mediaFile } from "../setup/media-files.js";

// #4606 (ADR-0016 design §2.21) — the three migrations that turn the media keys
// into `files` rows with links: 0110 makes them from the keys, 0111 keeps both
// equal, 0113 drops the keys. Same harness as `organisations-migration.e2e-spec.ts`:
// one transaction that is always rolled back rewinds the schema to its pre-0110
// shape, seeds rows and executes the committed files.
const statementsOf = (file: string) =>
  readFileSync(resolve(__dirname, "../../drizzle", file), "utf8")
    .split("--> statement-breakpoint")
    // Postgres cannot drop an enum value, so the rewound database still has the
    // two that 0110 adds.
    .filter(
      (statement) => statement.trim() && !statement.includes(" ADD VALUE "),
    );
const MAKE_FILES = statementsOf("0110_4606_files.sql");
const KEEP_EQUAL = statementsOf("0111_4606_forget_media_keys.sql");
const DROP_KEYS = statementsOf("0113_4606_drop_old_media_keys.sql");

describe.skipIf(!process.env.DATABASE_URL)(
  "4606 files migrations 0110–0113 (e2e)",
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
      await c.query(
        `DROP FUNCTION IF EXISTS "link_file_of_media_key"() CASCADE`,
      );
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
      for (const [table, column] of [
        ["experts", "photo_ref"],
        ["organisations", "logo_ref"],
        ["projects", "cover_ref"],
      ]) {
        await c.query(
          `ALTER TABLE "${table}" ADD COLUMN IF NOT EXISTS "${column}" text`,
        );
      }
      await c.query(
        `ALTER TABLE "experts" ADD CONSTRAINT "experts_content_removed_shape"
           CHECK ("content_removed_at" IS NULL OR ("status" = 'retired' AND "photo_ref" IS NULL))`,
      );
      // 0116 links the programme files and the photos to `files`.
      await c.query(`DROP TABLE "event_programme_files", "event_photos"`);
      await c.query(`DROP FUNCTION "link_programme_file_of_key"() CASCADE`);
      await c.query(`DROP FUNCTION "key_of_first_programme_file"() CASCADE`);
      await c.query(`DROP TABLE "files"`);
      await c.query(`DROP TYPE "file_kind"`);
    }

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
        await rewind(c);
        await body(c);
      } finally {
        await c.query("ROLLBACK");
        c.release();
      }
    }

    /** A database as the release before 0113 has it: keys, links and triggers. */
    const beforeTheDrop = (body: (c: pg.PoolClient) => Promise<void>) =>
      inRewoundTransaction(async (c) => {
        await run(c, MAKE_FILES);
        await run(c, KEEP_EQUAL);
        await body(c);
      });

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

    it("4606: 0110 shall make one file row per distinct key, the links, and nothing for a NULL key or a removed expert", async () => {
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

        await run(c, MAKE_FILES);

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
      await beforeTheDrop(async (c) => {
        await run(c, DROP_KEYS);
        await expect(
          insert(c, "experts", {
            status: "retired",
            deleted_at: new Date(),
            content_removed_at: new Date(),
            photo_file_id: await mediaFile(c, "expert_photo", randomUUID()),
          }),
        ).rejects.toThrow(/experts_content_removed_shape/);
      });
    });

    it("4606: a file shall have a positive size and a sha-256 hex checksum, or neither", async () => {
      await beforeTheDrop(async (c) => {
        await run(c, DROP_KEYS);
        const sha = "a".repeat(64);
        const insertFile = (size: number | null, checksum: string | null) =>
          c.query(
            `INSERT INTO "files" ("storage_key", "kind", "mime_type", "size_bytes", "checksum")
             VALUES ($1, 'logo', 'image/webp', $2, $3)`,
            [randomUUID(), size, checksum],
          );
        for (const [size, checksum, refusal] of [
          [10, null, /files_size_and_checksum_together/],
          [null, sha, /files_size_and_checksum_together/],
          [0, sha, /files_size_bytes_positive/],
          [10, "A".repeat(64), /files_checksum_sha256/],
        ] as const) {
          await c.query("SAVEPOINT attempt");
          await expect(insertFile(size, checksum)).rejects.toThrow(refusal);
          await c.query("ROLLBACK TO SAVEPOINT attempt");
        }
        await insertFile(null, null);
        await insertFile(10, sha);
      });
    });

    /** Each entity whose key 0113 drops, with a valid row of it. */
    const MEDIA = [
      ["experts", "photo_ref", "photo_file_id", "expert_photo", person],
      [
        "organisations",
        "logo_ref",
        "logo_file_id",
        "logo",
        { title: "Первая" },
      ],
      [
        "projects",
        "cover_ref",
        "cover_file_id",
        "cover",
        { title: "Проект", stage: "running", default_audience: "doctors" },
      ],
    ] as const;

    /** A `files` row that no trigger and no entity made. */
    async function file(
      c: pg.PoolClient,
      values: Record<string, unknown> = {},
    ): Promise<{ id: string; key: string }> {
      const key = `m-0113/${randomUUID()}.webp`;
      const row = {
        storage_key: key,
        kind: "logo",
        mime_type: "image/webp",
        size_bytes: key.length,
        checksum: createHash("sha256").update(key).digest("hex"),
        source_url: null,
        ...values,
      };
      const columns = Object.keys(row);
      const { rows } = await c.query<{ id: string }>(
        `INSERT INTO "files" (${columns.join(", ")})
         VALUES (${columns.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING "id"`,
        Object.values(row),
      );
      return { id: rows[0]!.id, key };
    }

    /** Put a row out of step the way no release can: past the triggers. */
    async function pastTheTriggers(
      c: pg.PoolClient,
      table: string,
      assignment: string,
      id: string,
    ): Promise<void> {
      await c.query(`ALTER TABLE "${table}" DISABLE TRIGGER USER`);
      await c.query(`UPDATE "${table}" SET ${assignment} WHERE "id" = $1`, [
        id,
      ]);
      await c.query(`ALTER TABLE "${table}" ENABLE TRIGGER USER`);
    }

    it.each(MEDIA)(
      "4606: 0113 shall refuse while a row of %s has a key without a link or with another file's",
      async (table, key, link, kind, row) => {
        await beforeTheDrop(async (c) => {
          const [own, other] = [
            await file(c, { kind }),
            await file(c, { kind }),
          ];
          const id = await insert(c, table, { ...row, [link]: own.id });
          const refusal = new RegExp(
            MEDIA.map(([t]) => `${t}: ${t === table ? 1 : 0}`).join(", "),
          );
          for (const assignment of [
            `"${link}" = NULL`,
            `"${link}" = '${other.id}'`,
          ]) {
            await c.query("SAVEPOINT attempt");
            await pastTheTriggers(c, table, assignment, id);
            await expect(run(c, DROP_KEYS)).rejects.toThrow(refusal);
            await c.query("ROLLBACK TO SAVEPOINT attempt");
          }
          await run(c, DROP_KEYS);
          const { rows } = await c.query(
            `SELECT 1 FROM information_schema.columns
              WHERE table_name = $1 AND column_name = $2`,
            [table, key],
          );
          expect(rows).toEqual([]);
        });
      },
    );

    it("4606: 0113 shall run with a linked file that has no size and checksum, and leave its row and link as they are", async () => {
      await beforeTheDrop(async (c) => {
        // Its object was already lost when 0110 made the row from the old key.
        const lost = await file(c, { size_bytes: null, checksum: null });
        const owner = await insert(c, "organisations", {
          title: "Первая",
          logo_file_id: lost.id,
        });
        const row = () =>
          c
            .query(`SELECT * FROM "files" WHERE "id" = $1`, [lost.id])
            .then(({ rows }) => rows);
        const before = await row();
        expect(before).toMatchObject([
          { storage_key: lost.key, size_bytes: null, checksum: null },
        ]);

        await run(c, DROP_KEYS);

        expect(await row()).toEqual(before);
        const { rows: owners } = await c.query(
          `SELECT "logo_file_id" FROM "organisations" WHERE "id" = $1`,
          [owner],
        );
        expect(owners).toEqual([{ logo_file_id: lost.id }]);
      });
    });

    it("4606: 0113 shall delete the file rows without a link and without a source address, and leave their objects to the cleanup worker", async () => {
      await beforeTheDrop(async (c) => {
        const linked = new Map<string, string>();
        for (const [table, , link, kind, row] of MEDIA) {
          const { id } = await file(c, { kind });
          linked.set(await insert(c, table, { ...row, [link]: id }), id);
        }
        const avatar = await file(c, { kind: "person_photo" });
        await c.query(
          `INSERT INTO "users" ("id", "zitadel_sub", "email", "avatar_file_id")
           VALUES ($1, $2, $3, $4)`,
          [
            randomUUID(),
            `m-0113-${randomUUID()}`,
            `m-0113-${randomUUID()}@ds.test`,
            avatar.id,
          ],
        );
        const imported = await file(c, {
          kind: "poster",
          source_url: "https://cdn.example/poster.png",
        });
        const gone: { key: string; owner: [string, string] }[] = [];
        for (const [kind, ...owner] of [
          ["expert_photo", "expert", "photo"],
          ["logo", "partner", "logo"],
          ["cover", "project", "cover"],
        ] as const) {
          const { key } = await file(c, {
            kind,
            size_bytes: null,
            checksum: null,
          });
          gone.push({ key, owner });
        }
        // A release has already scheduled the object of this one.
        const scheduled = await file(c);
        const job = await c.query<{ id: string }>(
          `INSERT INTO "media_cleanup_jobs" ("cleanup_kind", "entity_kind", "entity_id", "slot", "object_key", "cdn_key")
           VALUES ('replace', 'partner', $1, 'logo', $2, $2) RETURNING "id"`,
          [randomUUID(), scheduled.key],
        );
        const { rows: before } = await c.query(
          `SELECT * FROM "files" WHERE "id" = ANY($1) ORDER BY "id"`,
          [[...linked.values(), avatar.id, imported.id]],
        );

        await run(c, DROP_KEYS);

        const { rows: after } = await c.query(
          `SELECT * FROM "files" ORDER BY "id"`,
        );
        expect(after).toEqual(before);
        expect(after).toHaveLength(5);
        const { rows: owners } = await c.query<{ id: string; file: string }>(
          `SELECT "id", "photo_file_id" AS "file" FROM "experts" WHERE "id" = ANY($1)
           UNION ALL SELECT "id", "logo_file_id" FROM "organisations" WHERE "id" = ANY($1)
           UNION ALL SELECT "id", "cover_file_id" FROM "projects" WHERE "id" = ANY($1)`,
          [[...linked.keys()]],
        );
        expect(new Map(owners.map((o) => [o.id, o.file]))).toEqual(linked);

        const { rows: jobs } = await c.query<{
          id: string;
          object_key: string;
        }>(
          `SELECT "id", "entity_kind"::text, "slot"::text, "object_key", "cdn_key",
                  "status"::text, "execution_state"::text
             FROM "media_cleanup_jobs" WHERE "object_key" LIKE 'm-0113/%'`,
        );
        const pending = (
          key: string,
          [entity_kind, slot]: [string, string],
          id: unknown = expect.any(String),
        ) => ({
          id,
          entity_kind,
          slot,
          object_key: key,
          cdn_key: key,
          status: "active",
          execution_state: "pending",
        });
        const byKey = (a: { object_key: string }, b: { object_key: string }) =>
          a.object_key < b.object_key ? -1 : 1;
        expect(jobs.sort(byKey)).toEqual(
          [
            ...gone.map(({ key, owner }) => pending(key, owner)),
            pending(scheduled.key, ["partner", "logo"], job.rows[0]!.id),
          ].sort(byKey),
        );
      });
    });

    it("4606: 0113 shall leave no trigger and no function of the old keys", async () => {
      await beforeTheDrop(async (c) => {
        const left = () =>
          c
            .query<{ name: string }>(
              `SELECT tgname AS name FROM pg_trigger WHERE tgname LIKE '%_file_link'
               UNION ALL SELECT proname FROM pg_proc WHERE proname = 'link_file_of_media_key'`,
            )
            .then(({ rows }) => rows.map((row) => row.name).sort());
        expect(await left()).toEqual([
          "experts_photo_file_link",
          "link_file_of_media_key",
          "organisations_logo_file_link",
          "projects_cover_file_link",
        ]);
        await run(c, DROP_KEYS);
        expect(await left()).toEqual([]);
      });
    });
  },
);
