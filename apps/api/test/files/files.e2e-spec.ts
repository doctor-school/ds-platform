import { createHash, randomUUID } from "node:crypto";
import multipart from "@fastify/multipart";
import { Logger, VersioningType } from "@nestjs/common";
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import type pg from "pg";
import sharp from "sharp";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { AppModule } from "../../src/app.module.js";
import { FakeIdpClient } from "../../src/auth/idp/idp.fake.js";
import { IDP_CLIENT } from "../../src/auth/idp/idp.types.js";
import {
  DRIZZLE_DB,
  DRIZZLE_POOL,
} from "../../src/database/database.tokens.js";
import { FILE_LINKS, FilesService } from "../../src/files/index.js";
import { RecordingsPlaybackService } from "../../src/recordings/recordings.playback.service.js";
import { RecordingsProjectionService } from "../../src/recordings/recordings.projection.js";
import { FakeObjectStorage, OBJECT_STORAGE } from "../../src/storage/index.js";
import {
  type CleanupJobInput,
  MediaCleanupService,
} from "../../src/taxonomy/media/media-cleanup.service.js";
import { mediaSlotName } from "../../src/taxonomy/media/media-slot.registry.js";
import { UploadReconcileService } from "../../src/taxonomy/media/upload-reconcile.service.js";
import { SpeakerProjectionService } from "../../src/taxonomy/speaker-projection.service.js";
import { adminHeaders, establishAdminSession } from "../setup/admin-session.js";
import { eventClassificationSql } from "../setup/event-classification.js";
import { schemaFileLinks } from "../setup/file-links.js";
import { deleteUserFixture } from "../setup/fixture-cleanup.js";
import {
  RATE_LIMIT_THRESHOLDS,
  RELAXED_RATE_LIMIT,
} from "../setup/rate-limit.js";

// #4606 (ADR-0016 design §2.21) — `files` and the links to it, against a real
// database: what an upload, a replace and a clear leave behind for each entity,
// when an object may be deleted, and that every read signs the link's file.

interface Entity {
  name: string;
  path: string;
  table: string;
  /** The entity kind of its cleanup jobs. */
  jobKind: CleanupJobInput["entityKind"];
  /** The multipart field, also the slot of its cleanup jobs. */
  field: CleanupJobInput["slot"];
  /** The old key column: the previous release still reads and writes it. */
  ref: string;
  link: string;
  kind: string;
  urlKey: string;
  payload: () => Record<string, unknown>;
}

const ENTITIES: readonly Entity[] = [
  {
    name: "expert",
    path: "/v1/admin/experts",
    table: "experts",
    jobKind: "expert",
    field: "photo",
    ref: "photo_ref",
    link: "photo_file_id",
    kind: "expert_photo",
    urlKey: "photoUrl",
    payload: () => ({ familyName: `Файлова ${tag()}`, givenName: "Анна" }),
  },
  {
    name: "organisation",
    path: "/v1/admin/organisations",
    table: "organisations",
    jobKind: "partner",
    field: "logo",
    ref: "logo_ref",
    link: "logo_file_id",
    kind: "logo",
    urlKey: "logoUrl",
    payload: () => ({ title: `Организация файлов ${tag()}` }),
  },
  {
    name: "project",
    path: "/v1/admin/projects",
    table: "projects",
    jobKind: "project",
    field: "cover",
    ref: "cover_ref",
    link: "cover_file_id",
    kind: "cover",
    urlKey: "coverUrl",
    payload: () => ({
      title: `Проект файлов ${tag()}`,
      stage: "running",
      defaultAudience: "doctors",
    }),
  },
];

function tag(): string {
  return randomUUID().slice(0, 8);
}

describe.skipIf(!process.env.DATABASE_URL || !process.env.IDP_ISSUER)(
  "4606 files and file links (e2e)",
  () => {
    let app: NestFastifyApplication;
    let pool: pg.Pool;
    let cleanup: MediaCleanupService;
    let adminSid: string;
    const storage = new FakeObjectStorage();
    const fake = new FakeIdpClient();
    const device = {
      "user-agent": "AdminTest/1.0",
      "accept-language": "en-US",
    };
    const email = `files-${Date.now()}@ds.test`;
    const usedKeys: string[] = [];
    const jobIds: string[] = [];
    /** Rows to delete, newest first. */
    const rowsToDrop: { table: string; id: string }[] = [];
    const storageKeys: string[] = [];

    beforeAll(async () => {
      const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(IDP_CLIENT)
        .useValue(fake)
        .overrideProvider(RATE_LIMIT_THRESHOLDS)
        .useValue(RELAXED_RATE_LIMIT)
        .overrideProvider(OBJECT_STORAGE)
        .useValue(storage)
        .compile();
      app = moduleRef.createNestApplication<NestFastifyApplication>(
        new FastifyAdapter(),
      );
      await app.register(multipart, { limits: { fileSize: 25 * 1024 * 1024 } });
      app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });
      await app.init();
      await app.getHttpAdapter().getInstance().ready();
      pool = app.get<pg.Pool>(DRIZZLE_POOL);
      cleanup = app.get(MediaCleanupService);

      const password = "Aa1!ufficiently-long-pw";
      await app.inject({
        method: "POST",
        url: "/v1/auth/register",
        payload: {
          email,
          password,
          consent: [{ purpose: "tos", version: "2026-01" }],
        },
      });
      const { rows } = await pool.query<{ zitadel_sub: string }>(
        "SELECT zitadel_sub FROM users WHERE email = $1",
        [email],
      );
      await fake.grantProjectRole(rows[0]!.zitadel_sub, "platform_admin");
      adminSid = (
        await establishAdminSession(app, {
          identifier: email,
          password,
          device,
        })
      ).sid;
    });

    afterEach(async () => {
      for (const id of jobIds.splice(0)) {
        await pool.query("DELETE FROM media_cleanup_jobs WHERE id = $1", [id]);
      }
      for (const { table, id } of rowsToDrop.splice(0).reverse()) {
        await pool.query(
          "DELETE FROM media_cleanup_jobs WHERE entity_id = $1",
          [id],
        );
        await pool.query(`DELETE FROM ${table} WHERE id = $1`, [id]);
      }
      for (const key of storageKeys.splice(0)) {
        await pool.query("DELETE FROM files WHERE storage_key = $1", [key]);
      }
      for (const key of usedKeys.splice(0)) {
        await pool.query("DELETE FROM idempotency_keys WHERE key = $1", [key]);
      }
    });

    afterAll(async () => {
      await deleteUserFixture(pool, "email", email);
      await app.close();
    });

    async function png(width: number): Promise<Buffer> {
      return sharp({
        create: {
          width,
          height: 30,
          channels: 3,
          background: { r: 10, g: 40, b: 90 },
        },
      })
        .png()
        .toBuffer();
    }

    async function send(
      method: "POST" | "PATCH",
      url: string,
      payload: Record<string, unknown>,
      options: { field?: string; file?: Buffer; version?: number } = {},
    ) {
      const boundary = `----ds4606${tag()}`;
      // Without a file the request is JSON: a multipart body has to carry one.
      const contentType = options.file
        ? `multipart/form-data; boundary=${boundary}`
        : "application/json";
      const parts: Buffer[] = [
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="payload"\r\n\r\n${JSON.stringify(payload)}\r\n`,
        ),
      ];
      if (options.file) {
        parts.push(
          Buffer.from(
            `--${boundary}\r\nContent-Disposition: form-data; name="${options.field}"; filename="f.png"\r\nContent-Type: image/png\r\n\r\n`,
          ),
          options.file,
          Buffer.from("\r\n"),
        );
      }
      parts.push(Buffer.from(`--${boundary}--\r\n`));
      const idempotencyKey = randomUUID();
      usedKeys.push(idempotencyKey);
      const res = await app.inject({
        method,
        url,
        headers: {
          ...device,
          ...adminHeaders(adminSid),
          "content-type": contentType,
          "idempotency-key": idempotencyKey,
          ...(options.version ? { "if-match": `W/"${options.version}"` } : {}),
        },
        payload: options.file ? Buffer.concat(parts) : payload,
      });
      expect(res.statusCode, res.payload).toBeLessThan(300);
      return { body: res.json<Record<string, string>>(), idempotencyKey };
    }

    interface Media {
      ref: string | null;
      fileId: string | null;
      storageKey: string | null;
      kind: string | null;
      mimeType: string | null;
      sizeBytes: number | null;
      checksum: string | null;
      sourceUrl: string | null;
    }

    async function mediaOf(entity: Entity, id: string): Promise<Media> {
      const { rows } = await pool.query<Media>(
        `SELECT e."${entity.ref}" AS "ref", e."${entity.link}" AS "fileId",
                f."storage_key" AS "storageKey", f."kind"::text AS "kind",
                f."mime_type" AS "mimeType", f."size_bytes"::int AS "sizeBytes",
                f."checksum", f."source_url" AS "sourceUrl"
           FROM "${entity.table}" e LEFT JOIN "files" f ON f."id" = e."${entity.link}"
          WHERE e."id" = $1`,
        [id],
      );
      if (rows[0]!.storageKey) storageKeys.push(rows[0]!.storageKey);
      return rows[0]!;
    }

    async function createWithFile(entity: Entity) {
      const { body, idempotencyKey } = await send(
        "POST",
        entity.path,
        entity.payload(),
        { field: entity.field, file: await png(40) },
      );
      rowsToDrop.push({ table: entity.table, id: body.id! });
      return { id: body.id!, body, idempotencyKey };
    }

    async function fileExists(fileId: string): Promise<boolean> {
      const { rowCount } = await pool.query(
        "SELECT 1 FROM files WHERE id = $1",
        [fileId],
      );
      return rowCount === 1;
    }

    async function jobsFor(key: string) {
      const { rows } = await pool.query<{ id: string; cleanup_kind: string }>(
        "SELECT id, cleanup_kind::text FROM media_cleanup_jobs WHERE object_key = $1",
        [key],
      );
      return rows;
    }

    /**
     * Replace (`key`) or clear (`null`) the file as a release without the links
     * does: the old key alone, and a cleanup job for the key it held.
     */
    async function writeOldKeyAlone(
      entity: Entity,
      id: string,
      key: string | null,
    ): Promise<{ jobId: string; released: Media }> {
      const released = await mediaOf(entity, id);
      await pool.query(
        `UPDATE ${entity.table} SET ${entity.ref} = $2 WHERE id = $1`,
        [id, key],
      );
      const jobId = await cleanup.enqueue(app.get(DRIZZLE_DB), {
        cleanupKind: key ? "replace" : "clear",
        entityKind: entity.jobKind,
        entityId: id,
        slot: entity.field,
        objectKey: released.storageKey!,
      });
      jobIds.push(jobId);
      return { jobId, released };
    }

    async function jobState(jobId: string) {
      const { rows } = await pool.query<{
        status: string;
        last_error: string | null;
      }>(
        "SELECT status::text, last_error::text FROM media_cleanup_jobs WHERE id = $1",
        [jobId],
      );
      return rows[0]!;
    }

    /** Whether the object and its `files` row are there. */
    async function stored(media: Media) {
      return {
        object: await storage.exists(media.storageKey!),
        row: await fileExists(media.fileId!),
      };
    }

    /** Let the upload reconcile see the locator of a finished request as due. */
    async function reconcileUpload(idempotencyKey: string): Promise<void> {
      await pool.query(
        `UPDATE idempotency_keys
            SET created_at = now() - interval '2 days',
                lease_expires_at = CASE WHEN lease_expires_at IS NULL THEN NULL
                                        ELSE now() - interval '2 days' END
          WHERE key = $1`,
        [idempotencyKey],
      );
      await app.get(UploadReconcileService).reconcileDueLocators();
    }

    /** An object with its `files` row, made outside the upload commands. */
    async function storedFile(
      kind: string,
    ): Promise<{ id: string; key: string }> {
      const key = `test/4606/${randomUUID()}.webp`;
      const body = Buffer.from(key);
      await storage.put({ key, body, contentType: "image/webp" });
      storageKeys.push(key);
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO files (storage_key, kind, mime_type, size_bytes, checksum)
         VALUES ($1, $2, 'image/webp', $3, $4) RETURNING id`,
        [
          key,
          kind,
          body.length,
          createHash("sha256").update(body).digest("hex"),
        ],
      );
      return { id: rows[0]!.id, key };
    }

    it("4606: FILE_LINKS shall name every column of the schema that links to files", () => {
      const linking = schemaFileLinks();
      expect(linking.length).toBeGreaterThan(0);
      expect(FILE_LINKS.map(mediaSlotName).sort()).toEqual(linking);
    });

    describe.each(ENTITIES)("$name", (entity) => {
      it(`4606: an upload shall store a file row with the size and checksum of the stored bytes, the link and, through the trigger, the old key`, async () => {
        const { id, body } = await createWithFile(entity);
        const media = await mediaOf(entity, id);
        const bytes = (await storage.getBytes(media.storageKey!))!;
        expect(media).toMatchObject({
          ref: media.storageKey,
          kind: entity.kind,
          mimeType: "image/webp",
          sizeBytes: bytes.length,
          checksum: createHash("sha256").update(bytes).digest("hex"),
          sourceUrl: null,
        });
        expect(body[entity.urlKey]).toBe(
          await storage.urlFor(media.storageKey!),
        );
      });

      it("4606: a replace shall drop the old file row and enqueue the cleanup of its object", async () => {
        const { id } = await createWithFile(entity);
        const before = await mediaOf(entity, id);
        const { body } = await send(
          "PATCH",
          `${entity.path}/${id}`,
          {},
          { field: entity.field, file: await png(48), version: 1 },
        );
        const after = await mediaOf(entity, id);
        expect(after.storageKey).not.toBe(before.storageKey);
        expect(after.ref).toBe(after.storageKey);
        expect(body[entity.urlKey]).toBe(
          await storage.urlFor(after.storageKey!),
        );
        expect(await fileExists(before.fileId!)).toBe(false);
        expect(await jobsFor(before.storageKey!)).toMatchObject([
          { cleanup_kind: "replace" },
        ]);
      });

      it("4606: a clear shall unlink the file, drop its row and let the worker delete the object", async () => {
        const { id } = await createWithFile(entity);
        const before = await mediaOf(entity, id);
        const { body } = await send(
          "PATCH",
          `${entity.path}/${id}`,
          { mediaAction: "clear" },
          { version: 1 },
        );
        expect(await mediaOf(entity, id)).toMatchObject({
          ref: null,
          fileId: null,
        });
        expect(body[entity.urlKey]).toBeNull();
        expect(await fileExists(before.fileId!)).toBe(false);
        expect(await jobsFor(before.storageKey!)).toMatchObject([
          { cleanup_kind: "clear" },
        ]);
        await cleanup.runDueJobs(100);
        expect(await storage.exists(before.storageKey!)).toBe(false);
      });

      it("4606: a replace of a file another entity still links to shall keep the row and the object", async () => {
        const { id } = await createWithFile(entity);
        const shared = await mediaOf(entity, id);
        const { rows } = await pool.query<{ id: string }>(
          `INSERT INTO organisations (slug, title, logo_file_id) VALUES ($1, 'Общий файл', $2) RETURNING id`,
          [`shared-${tag()}`, shared.fileId],
        );
        rowsToDrop.push({ table: "organisations", id: rows[0]!.id });

        await send(
          "PATCH",
          `${entity.path}/${id}`,
          {},
          { field: entity.field, file: await png(48), version: 1 },
        );
        await mediaOf(entity, id);
        expect(await fileExists(shared.fileId!)).toBe(true);
        expect(await jobsFor(shared.storageKey!)).toEqual([]);
      });

      it("4606: a write of the old key alone — a release without the links — shall move the link with it", async () => {
        const { id } = await createWithFile(entity);
        await mediaOf(entity, id);
        const key = `test/4606/${randomUUID()}.webp`;
        await pool.query(
          `UPDATE ${entity.table} SET ${entity.ref} = $2 WHERE id = $1`,
          [id, key],
        );
        expect(await mediaOf(entity, id)).toMatchObject({
          storageKey: key,
          kind: entity.kind,
          sizeBytes: null,
          checksum: null,
        });
        await pool.query(
          `UPDATE ${entity.table} SET ${entity.ref} = NULL WHERE id = $1`,
          [id],
        );
        expect((await mediaOf(entity, id)).fileId).toBeNull();
      });

      it.each(["clear", "replace"] as const)(
        "4606: after a %s by a release without the links the worker shall delete the object and its file row",
        async (change) => {
          const { id } = await createWithFile(entity);
          const { jobId, released } = await writeOldKeyAlone(
            entity,
            id,
            change === "clear" ? null : `test/4606/${randomUUID()}.webp`,
          );
          const current = await mediaOf(entity, id);
          await cleanup.runDueJobs(100);
          expect(await stored(released)).toEqual({ object: false, row: false });
          expect((await jobState(jobId)).status).toBe("expired");
          expect(await mediaOf(entity, id)).toEqual(current);
        },
      );
    });

    describe("a release without the links cleared an expert's photo", () => {
      const expert = ENTITIES[0]!;

      it("4606: a file another entity still links to shall keep the object and the row", async () => {
        const { id } = await createWithFile(expert);
        const { fileId } = await mediaOf(expert, id);
        const { rows } = await pool.query<{ id: string }>(
          `INSERT INTO organisations (slug, title, logo_file_id) VALUES ($1, 'Общий файл', $2) RETURNING id`,
          [`shared-${tag()}`, fileId],
        );
        rowsToDrop.push({ table: "organisations", id: rows[0]!.id });
        const { jobId, released } = await writeOldKeyAlone(expert, id, null);
        await cleanup.runDueJobs(100);
        expect(await stored(released)).toEqual({ object: true, row: true });
        expect((await jobState(jobId)).last_error).toBe("still_referenced");
      });

      it("4606: a link another transaction is setting shall keep the object and the row", async () => {
        const { id } = await createWithFile(expert);
        const { jobId, released } = await writeOldKeyAlone(expert, id, null);
        const client = await pool.connect();
        try {
          await client.query("BEGIN");
          const { rows: linking } = await client.query<{
            id: string;
            pid: number;
          }>(
            `INSERT INTO organisations (slug, title, logo_file_id) VALUES ($1, 'Новая связь', $2)
             RETURNING id, pg_backend_pid() AS pid`,
            [`linking-${tag()}`, released.fileId],
          );
          rowsToDrop.push({ table: "organisations", id: linking[0]!.id });
          const run = cleanup.runDueJobs(100);
          // The worker must be waiting for this transaction before it commits.
          await vi.waitFor(
            async () => {
              const { rowCount } = await pool.query(
                "SELECT 1 FROM pg_stat_activity WHERE $1 = ANY (pg_blocking_pids(pid))",
                [linking[0]!.pid],
              );
              expect(rowCount).toBe(1);
            },
            { timeout: 5_000, interval: 50 },
          );
          await client.query("COMMIT");
          await run;
        } finally {
          await client.query("ROLLBACK");
          client.release();
        }
        expect(await stored(released)).toEqual({ object: true, row: true });
        expect((await jobState(jobId)).last_error).toBe("still_referenced");
      });

      it("4606: when the store refuses the delete, the retry shall finish it", async () => {
        const { id } = await createWithFile(expert);
        const { jobId, released } = await writeOldKeyAlone(expert, id, null);
        const refusal = vi
          .spyOn(storage, "delete")
          .mockRejectedValue(new Error("the store is down"));
        try {
          await cleanup.runDueJobs(100);
        } finally {
          refusal.mockRestore();
        }
        // No row describes an object that a delete may already have reached.
        expect(await stored(released)).toEqual({ object: true, row: false });
        expect(await jobState(jobId)).toEqual({
          status: "active",
          last_error: "object_storage_unavailable",
        });
        await cleanup.runDueJobs(100);
        expect(await stored(released)).toEqual({ object: false, row: false });
        expect((await jobState(jobId)).status).toBe("expired");
      });

      it("4606: the upload reconcile shall delete the object and its file row", async () => {
        const { id, idempotencyKey } = await createWithFile(expert);
        const { released } = await writeOldKeyAlone(expert, id, null);
        await reconcileUpload(idempotencyKey);
        expect(await stored(released)).toEqual({ object: false, row: false });
      });
    });

    it("4606: an expert's content removal that names only the link shall leave no old key and let the object go", async () => {
      const expert = ENTITIES[0]!;
      const { id } = await createWithFile(expert);
      const media = await mediaOf(expert, id);
      expect(media.ref).toBe(media.storageKey);
      await pool.query(
        `UPDATE experts
            SET content_removed_at = now(), status = 'retired', deleted_at = now(),
                family_name = NULL, given_name = NULL, patronymic = NULL,
                photo_file_id = NULL, professional_role = NULL,
                credentials = NULL, affiliation = NULL, bio = NULL
          WHERE id = $1`,
        [id],
      );
      expect(await mediaOf(expert, id)).toMatchObject({
        ref: null,
        fileId: null,
      });
      await cleanup.enqueue(app.get(DRIZZLE_DB), {
        cleanupKind: "content_removal",
        entityKind: "expert",
        entityId: id,
        slot: "photo",
        objectKey: media.storageKey!,
      });
      await cleanup.runDueJobs(100);
      expect(await stored(media)).toEqual({ object: false, row: false });
    });

    describe("size and checksum of the rows made from an old key", () => {
      /** A row without size and checksum; its object is stored when `body` is given. */
      async function undescribed(id: string, body?: Buffer): Promise<string> {
        const key = `test/4606/${randomUUID()}.webp`;
        if (body) await storage.put({ key, body, contentType: "image/webp" });
        storageKeys.push(key);
        await pool.query(
          "INSERT INTO files (id, storage_key, kind, mime_type) VALUES ($1, $2, 'logo', 'image/webp')",
          [id, key],
        );
        return key;
      }
      async function described(id: string) {
        const { rows } = await pool.query<{
          size: number | null;
          checksum: string | null;
        }>(
          'SELECT size_bytes::int AS "size", checksum FROM files WHERE id = $1',
          [id],
        );
        return rows[0]!;
      }
      const sha256 = (body: Buffer) =>
        createHash("sha256").update(body).digest("hex");
      /** An id before or after every random one. */
      const edgeId = (edge: "0" | "f", n: number) =>
        `${edge.repeat(8)}-0000-4000-8000-${tag()}${edge.repeat(3)}${n}`;

      it("4606: the pass shall reach every row behind unreadable, missing and empty objects and invent nothing for those", async () => {
        const missing = edgeId("0", 1);
        const refused = edgeId("0", 2);
        const empty = edgeId("0", 3);
        const last = edgeId("f", 1);
        const body = Buffer.from(`the bytes of ${last}`);
        await undescribed(missing);
        const refusedKey = await undescribed(refused, body);
        await undescribed(empty, Buffer.alloc(0));
        await undescribed(last, body);
        const read = storage.getBytes.bind(storage);
        const reads = vi
          .spyOn(storage, "getBytes")
          .mockImplementation((key) =>
            key === refusedKey
              ? Promise.reject(new Error(`refused ${key}`))
              : read(key),
          );
        const warn = vi.spyOn(Logger.prototype, "warn");
        try {
          await app.get(FilesService).describeFiles(1);
          const log = JSON.stringify(warn.mock.calls);
          for (const id of [missing, refused, empty]) {
            expect(await described(id)).toEqual({ size: null, checksum: null });
            expect(log).toContain(id);
          }
          expect(log).not.toContain("test/4606/");
          // One attempt per row and run.
          expect(
            reads.mock.calls.filter(([key]) => key === refusedKey),
          ).toHaveLength(1);
        } finally {
          reads.mockRestore();
          warn.mockRestore();
        }
        expect(await described(last)).toEqual({
          size: body.length,
          checksum: sha256(body),
        });

        // The refusal was a passing one: the next run fills the row.
        await app.get(FilesService).describeFiles();
        expect(await described(refused)).toEqual({
          size: body.length,
          checksum: sha256(body),
        });
      });

      it("4606: the pass shall leave a row somebody described meanwhile as it is", async () => {
        const id = edgeId("f", 2);
        const theirs = Buffer.from("described by an upload");
        const key = await undescribed(id, Buffer.from("read by the pass"));
        const read = storage.getBytes.bind(storage);
        const reads = vi
          .spyOn(storage, "getBytes")
          .mockImplementation(async (asked) => {
            if (asked === key)
              await pool.query(
                "UPDATE files SET size_bytes = $2, checksum = $3 WHERE id = $1",
                [id, theirs.length, sha256(theirs)],
              );
            return read(asked);
          });
        try {
          await app.get(FilesService).describeFiles();
        } finally {
          reads.mockRestore();
        }
        expect(await described(id)).toEqual({
          size: theirs.length,
          checksum: sha256(theirs),
        });
      });
    });

    it("4606: neither sweep shall delete an object a file link still holds", async () => {
      const organisation = ENTITIES[1]!;
      const { id, idempotencyKey } = await createWithFile(organisation);
      const media = await mediaOf(organisation, id);
      const jobId = await cleanup.enqueue(app.get(DRIZZLE_DB), {
        cleanupKind: "replace",
        entityKind: "partner",
        entityId: id,
        slot: "logo",
        objectKey: media.storageKey!,
      });
      jobIds.push(jobId);
      await cleanup.runDueJobs(100);
      expect(await jobState(jobId)).toEqual({
        status: "active",
        last_error: "still_referenced",
      });

      await reconcileUpload(idempotencyKey);
      expect(await storage.exists(media.storageKey!)).toBe(true);
    });

    it("4606: every public read shall sign the file of the link, and a hidden logo shall stay hidden", async () => {
      const mark = tag();
      const insert = async (
        table: string,
        values: Record<string, unknown>,
      ): Promise<string> => {
        const columns = Object.keys(values);
        const { rows } = await pool.query<{ id: string }>(
          `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id`,
          Object.values(values),
        );
        rowsToDrop.push({ table, id: rows[0]!.id });
        return rows[0]!.id;
      };
      const published = { status: "published", first_published_at: new Date() };
      const photo = await storedFile("expert_photo");
      const cover = await storedFile("cover");
      const logo = await storedFile("logo");
      const expertId = await insert("experts", {
        slug: `expert-${mark}`,
        family_name: `Файлова${mark}`,
        given_name: "Анна",
        professional_role: "Кардиолог",
        bio: "О враче",
        photo_file_id: photo.id,
        ...published,
      });
      const projectId = await insert("projects", {
        slug: `project-${mark}`,
        title: `Проект ${mark}`,
        description: "О проекте",
        stage: "running",
        default_audience: "experts",
        cover_file_id: cover.id,
        ...published,
      });
      const { rows: kinds } = await pool.query<{ id: string }>(
        "SELECT id FROM project_output_kinds LIMIT 1",
      );
      // A project is public from its first result (030 EARS-17).
      await insert("project_results", {
        project_id: projectId,
        output_kind_id: kinds[0]!.id,
        position: 1,
        title: "Результат",
      });
      const organisationId = await insert("organisations", {
        slug: `organisation-${mark}`,
        title: `Организация ${mark}`,
        logo_file_id: logo.id,
        ...published,
      });
      await insert("project_experts", {
        project_id: projectId,
        expert_id: expertId,
        role: "curator",
        status: "active",
      });
      await insert("project_organisations", {
        project_id: projectId,
        organisation_id: organisationId,
        is_primary: true,
        role_id: "03200000-0000-4000-8000-000000000001",
      });
      const { rows: events } = await pool.query<{ id: string }>(
        `INSERT INTO events (slug, title, school, starts_at, duration_min, state, kind_id, audience)
         VALUES ($1, 'Эфир', 'Школа', now(), 60, 'published', ${eventClassificationSql()}) RETURNING id`,
        [`event-${mark}`],
      );
      const eventId = events[0]!.id;
      rowsToDrop.push({ table: "events", id: eventId });
      await insert("event_experts", {
        event_id: eventId,
        expert_id: expertId,
        program_role: "speaker",
        role: "Спикер",
        position: 1,
        status: "active",
      });

      const read = async (url: string): Promise<string> => {
        const res = await app.inject({ method: "GET", url });
        expect(res.statusCode, `${url}: ${res.payload}`).toBe(200);
        return res.payload;
      };
      const photoUrl = await storage.urlFor(photo.key);
      const coverUrl = await storage.urlFor(cover.key);
      const logoUrl = await storage.urlFor(logo.key);

      const withPhoto = [
        `/v1/public/experts/expert-${mark}`,
        `/v1/public/experts?q=${encodeURIComponent(`Файлова${mark}`)}`,
        `/v1/public/projects/project-${mark}/experts`,
      ];
      const withCover = [
        "/v1/public/projects?limit=1000",
        `/v1/public/projects/project-${mark}`,
        `/v1/public/experts/expert-${mark}/projects`,
        `/v1/public/partners/organisation-${mark}/projects`,
      ];
      const withLogo = [
        "/v1/public/projects?limit=1000",
        `/v1/public/projects/project-${mark}`,
        `/v1/public/projects/project-${mark}/partners`,
        `/v1/public/experts/expert-${mark}/projects`,
      ];
      for (const url of withPhoto)
        expect(await read(url), url).toContain(photoUrl);
      for (const url of withCover)
        expect(await read(url), url).toContain(coverUrl);
      for (const url of withLogo)
        expect(await read(url), url).toContain(logoUrl);
      const speakers = await app
        .get(SpeakerProjectionService)
        .resolveMany([eventId]);
      expect(speakers.get(eventId)).toMatchObject([{ photoUrl }]);

      await pool.query(
        "UPDATE organisations SET public_logo_visible = false WHERE id = $1",
        [organisationId],
      );
      for (const url of withLogo)
        expect(await read(url), url).not.toContain(logo.key);
    });

    /** A published recording with a typed poster and, when given, a linked one. */
    async function recordingWithPoster(fileId: string | null = null) {
      const { rows: events } = await pool.query<{ id: string }>(
        `INSERT INTO events (slug, title, school, starts_at, duration_min, state, kind_id, audience)
         VALUES ($1, 'Эфир', 'Школа', now(), 60, 'ended', ${eventClassificationSql()}) RETURNING id`,
        [`poster-${tag()}`],
      );
      const eventId = events[0]!.id;
      rowsToDrop.push({ table: "events", id: eventId });
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO event_recordings (event_id, kind, provider, embed_ref, poster_ref, status, first_published_at, poster_file_id)
         VALUES ($1, 'edited', 'rutube', 'embed', 'https://example.test/typed.jpg', 'published', now(), $2) RETURNING id`,
        [eventId, fileId],
      );
      rowsToDrop.push({ table: "event_recordings", id: rows[0]!.id });
      return { eventId, id: rows[0]!.id };
    }

    it("4606: the poster link shall win over the typed poster_ref, and poster_ref alone shall still be answered as typed", async () => {
      const poster = await storedFile("poster");
      const { eventId, id } = await recordingWithPoster();

      const answered = async () => ({
        page: (
          await app
            .get(RecordingsProjectionService)
            .resolveRecordingProjection(eventId)
        ).posterUrl,
        player: (await app.get(RecordingsPlaybackService).playback(eventId))
          .primary?.posterRef,
      });
      expect(await answered()).toEqual({
        page: "https://example.test/typed.jpg",
        player: "https://example.test/typed.jpg",
      });
      await pool.query(
        "UPDATE event_recordings SET poster_file_id = $2 WHERE id = $1",
        [id, poster.id],
      );
      const url = await storage.urlFor(poster.key);
      expect(await answered()).toEqual({ page: url, player: url });
    });

    describe("an editor writes the typed poster of a recording with a linked file", () => {
      async function edit(posterRef?: string | null) {
        const poster = await storedFile("poster");
        const { eventId, id } = await recordingWithPoster(poster.id);
        await send(
          "PATCH",
          `/v1/admin/events/${eventId}/recordings/${id}`,
          {
            durationSec: 60,
            ...(posterRef === undefined ? {} : { posterRef }),
          },
          { version: 1 },
        );
        const { rows } = await pool.query<{
          poster_ref: string | null;
          poster_file_id: string | null;
        }>(
          "SELECT poster_ref, poster_file_id FROM event_recordings WHERE id = $1",
          [id],
        );
        return { poster, row: rows[0]! };
      }

      it.each([
        ["another value", "https://example.test/new.jpg", "replace"],
        ["an empty field", null, "clear"],
      ])(
        "4606: %s shall unlink the file, drop its row and enqueue the cleanup",
        async (_case, posterRef, cleanupKind) => {
          const { poster, row } = await edit(posterRef);
          expect(row).toEqual({ poster_ref: posterRef, poster_file_id: null });
          expect(await fileExists(poster.id)).toBe(false);
          expect(await jobsFor(poster.key)).toMatchObject([
            { cleanup_kind: cleanupKind },
          ]);
        },
      );

      it.each([
        ["the stored value", "https://example.test/typed.jpg"],
        ["no poster field", undefined],
      ])("4606: %s shall keep the link", async (_case, posterRef) => {
        const { poster, row } = await edit(posterRef);
        expect(row).toEqual({
          poster_ref: "https://example.test/typed.jpg",
          poster_file_id: poster.id,
        });
        expect(await jobsFor(poster.key)).toEqual([]);
      });
    });
  },
);
