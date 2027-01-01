import { createHash, randomUUID } from "node:crypto";
import { Test, type TestingModule } from "@nestjs/testing";
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { VersioningType } from "@nestjs/common";
import multipart from "@fastify/multipart";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import type { EventAdminDetail } from "@ds/schemas";
import { AppModule } from "../../src/app.module.js";
import { DRIZZLE_POOL } from "../../src/database/database.tokens.js";
import { IDP_CLIENT } from "../../src/auth/idp/idp.types.js";
import { FakeIdpClient } from "../../src/auth/idp/idp.fake.js";
import { OBJECT_STORAGE, type ObjectStorage } from "../../src/storage/index.js";
import { signIn, withSignInHost } from "../setup/storefront-harness.js";
import { authHeaders, establishAdminSession } from "../setup/admin-session.js";
import {
  RATE_LIMIT_THRESHOLDS,
  RELAXED_RATE_LIMIT,
} from "../setup/rate-limit.js";
import { futureMskStart } from "../setup/wall-clock.js";
import {
  deleteEventFixture,
  deleteUserFixture,
} from "../setup/fixture-cleanup.js";
import { bookSpecialty } from "../setup/specialty-fixtures.js";
import { eventClassification } from "../setup/event-classification.js";

/** The 032 investor role (seeded by 0054) and the «general» level (seeded by 0103). */
const INVESTOR_ROLE = "03200000-0000-4000-8000-000000000001";
const GENERAL_LEVEL = "46090000-0000-4000-8000-000000000002";

// 007 EARS-22 (#4432) — `CopyEvent` (`POST /v1/admin/events/:id/copy`,
// `Idempotency-Key`): a new `platform` `draft` from a source in any state of
// either machine, with the start the operator entered, the authored fields, the
// classification, the display flags, the ACTIVE expert / project / direction
// links, the multi-event role grants and the program PDF under a new key — and
// none of the per-occasion data (registrations, recordings, stream config,
// seats, readiness date, cancellation). Validated as `CreateEvent` validates: a
// retired kind refuses the copy with nothing written. One `event.copied` row
// naming the source lands on the copy. Runs against dev-stand Postgres + the
// fake IdP session + the configured object storage; skips when absent.
describe.skipIf(!process.env.DATABASE_URL || !process.env.IDP_ISSUER)(
  "007 EARS-22 CopyEvent (e2e)",
  () => {
    let app: NestFastifyApplication;
    let pool: pg.Pool;
    let storage: ObjectStorage;
    let therapyId: string;
    let surgeryId: string;
    const fake = new FakeIdpClient();
    const password = "Aa1!ufficiently-long-pw";
    const device = { "user-agent": "Test/1.0", "accept-language": "en-US" };
    const consent = [{ purpose: "tos", version: "2026-01" }];
    const createdEmails: string[] = [];
    const createdEventIds: string[] = [];
    const taxonomyRows: Array<{ table: string; id: string }> = [];

    const pdfBytes = Buffer.from(
      "%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n%%EOF",
    );

    function uniqueEmail(prefix: string): string {
      const email = `${prefix}-${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 8)}@ds.test`;
      createdEmails.push(email);
      return email;
    }

    async function userId(email: string): Promise<string> {
      const { rows } = await pool.query<{ id: string }>(
        "SELECT id FROM users WHERE email = $1",
        [email],
      );
      return rows[0]!.id;
    }

    async function session(
      email: string,
      role: "doctor_guest" | "platform_admin",
    ): Promise<string> {
      const reg = await app.inject({
        method: "POST",
        url: "/v1/auth/register",
        payload: { email, password, consent },
      });
      expect(reg.statusCode).toBe(200);
      if (role === "platform_admin") {
        const { rows } = await pool.query<{ zitadel_sub: string }>(
          "SELECT zitadel_sub FROM users WHERE email = $1",
          [email],
        );
        await fake.grantProjectRole(rows[0]!.zitadel_sub, "platform_admin");
        const admin = await establishAdminSession(app, {
          identifier: email,
          password,
          device,
        });
        return admin.sid;
      }
      return signIn(app, email, password, { device });
    }

    function multipartBody(
      fields: Record<string, string>,
      file?: { field: string; filename: string; body: Buffer },
    ): { body: Buffer; contentType: string } {
      const boundary = `----ds4432${Math.random().toString(16).slice(2)}`;
      const chunks: Buffer[] = [];
      for (const [k, v] of Object.entries(fields)) {
        chunks.push(
          Buffer.from(
            `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`,
          ),
        );
      }
      if (file) {
        chunks.push(
          Buffer.from(
            `--${boundary}\r\nContent-Disposition: form-data; name="${file.field}"; filename="${file.filename}"\r\nContent-Type: application/pdf\r\n\r\n`,
          ),
          file.body,
          Buffer.from("\r\n"),
        );
      }
      chunks.push(Buffer.from(`--${boundary}--\r\n`));
      return {
        body: Buffer.concat(chunks),
        contentType: `multipart/form-data; boundary=${boundary}`,
      };
    }

    /** Create a source event through the EARS-1 create endpoint, with a PDF. */
    async function createSource(
      cookie: string,
      overrides: Record<string, unknown> = {},
    ): Promise<EventAdminDetail> {
      const payload = {
        title: "ХСН: разбор рекомендаций",
        school: "Кардиология сегодня",
        startsAtMsk: futureMskStart(20, "19:00"),
        ...eventClassification("doctors"),
        participationFormat: "online",
        durationMin: 75,
        description: "Разбор клинических рекомендаций.",
        specialtyLinks: [
          { specialtyId: therapyId, isPrimary: false },
          { specialtyId: surgeryId, isPrimary: true },
        ],
        venue: "Москва, Конгресс-центр",
        hideSignUpCount: false,
        showPresenceCount: true,
        ...overrides,
      };
      const mp = multipartBody(
        { payload: JSON.stringify(payload) },
        { field: "programPdf", filename: "program.pdf", body: pdfBytes },
      );
      const res = await app.inject({
        method: "POST",
        url: "/v1/admin/events",
        headers: {
          ...device,
          ...authHeaders(cookie),
          "content-type": mp.contentType,
        },
        payload: mp.body,
      });
      expect(res.statusCode).toBe(201);
      const body = res.json() as EventAdminDetail;
      createdEventIds.push(body.id);
      return body;
    }

    async function copy(
      cookie: string | undefined,
      sourceId: string,
      body: unknown,
      key: string = randomUUID(),
    ) {
      const res = await app.inject({
        method: "POST",
        url: `/v1/admin/events/${sourceId}/copy`,
        headers: {
          ...device,
          ...(cookie ? authHeaders(cookie) : {}),
          "idempotency-key": key,
          "content-type": "application/json",
        },
        payload: JSON.stringify(body),
      });
      if (res.statusCode === 201) {
        createdEventIds.push((res.json() as EventAdminDetail).id);
      }
      return res;
    }

    async function eventCount(): Promise<number> {
      const { rows } = await pool.query<{ n: string }>(
        "SELECT count(*)::text AS n FROM events",
      );
      return Number(rows[0]!.n);
    }

    async function copiedRows(copyId: string) {
      const { rows } = await pool.query<{ metadata: Record<string, unknown> }>(
        `SELECT metadata FROM audit_ledger
           WHERE event_type = 'event.copied' AND metadata->>'aggregateId' = $1`,
        [copyId],
      );
      return rows;
    }

    async function seedTaxonomy(tag: string) {
      const expert = async (n: string) => {
        const { rows } = await pool.query<{ id: string }>(
          "INSERT INTO experts (slug, family_name, given_name, status, first_published_at) VALUES ($1, 'Копийная', $2, 'published', now()) RETURNING id",
          [`x-4432-${tag}-${n}`, `Анна ${n}`],
        );
        taxonomyRows.push({ table: "experts", id: rows[0]!.id });
        return rows[0]!.id;
      };
      const project = async (n: string) => {
        const { rows } = await pool.query<{ id: string }>(
          "INSERT INTO projects (slug, stage, title, description, default_audience, status, first_published_at) VALUES ($1, 'running', $2, 'Копия', 'doctors', 'published', now()) RETURNING id",
          [`p-4432-${tag}-${n}`, `Проект ${tag} ${n}`],
        );
        taxonomyRows.push({ table: "projects", id: rows[0]!.id });
        return rows[0]!.id;
      };
      const direction = async (n: string) => {
        const { rows } = await pool.query<{ id: string }>(
          "INSERT INTO directions (slug, title, status, first_published_at) VALUES ($1, $2, 'published', now()) RETURNING id",
          [`d-4432-${tag}-${n}`, `Тема ${tag} ${n}`],
        );
        taxonomyRows.push({ table: "directions", id: rows[0]!.id });
        return rows[0]!.id;
      };
      // #4609 — an event's partners are organisation links; the organisation
      // holds the investor role (seeded by 0054) the link plays.
      const partner = async (n: string) => {
        const { rows } = await pool.query<{ id: string }>(
          "INSERT INTO organisations (slug, title, status, first_published_at) VALUES ($1, $2, 'published', now()) RETURNING id",
          [`o-4609-${tag}-${n}`, `Партнёр ${tag} ${n}`],
        );
        await pool.query(
          "INSERT INTO organisation_role_assignments (organisation_id, role_id) VALUES ($1, $2)",
          [rows[0]!.id, INVESTOR_ROLE],
        );
        taxonomyRows.push({ table: "organisations", id: rows[0]!.id });
        return rows[0]!.id;
      };
      return {
        experts: [await expert("a"), await expert("b"), await expert("gone")],
        projects: [await project("a"), await project("gone")],
        directions: [await direction("a"), await direction("gone")],
        partners: [await partner("a"), await partner("gone")],
      };
    }

    /** Link the source: two active experts (positions 1, 0), one retired; same for projects / directions. */
    async function linkSource(
      eventId: string,
      t: Awaited<ReturnType<typeof seedTaxonomy>>,
    ) {
      await pool.query(
        `INSERT INTO event_experts (event_id, expert_id, program_role, role, position, status, deleted_at)
         VALUES ($1, $2, 'moderator', 'Модератор', 1, 'active', NULL),
                ($1, $3, 'speaker', 'Спикер', 0, 'active', NULL),
                ($1, $4, 'speaker', NULL, 2, 'retired', now())`,
        [eventId, t.experts[0], t.experts[1], t.experts[2]],
      );
      await pool.query(
        `INSERT INTO event_projects (event_id, project_id, status, deleted_at)
         VALUES ($1, $2, 'active', NULL), ($1, $3, 'retired', now())`,
        [eventId, t.projects[0], t.projects[1]],
      );
      await pool.query(
        `INSERT INTO event_directions (event_id, direction_id, status, deleted_at)
         VALUES ($1, $2, 'active', NULL), ($1, $3, 'retired', now())`,
        [eventId, t.directions[0], t.directions[1]],
      );
      await pool.query(
        `INSERT INTO event_organisations (event_id, organisation_id, role_id, partnership_level_id, note, is_primary, status, deleted_at)
         VALUES ($1, $2, $4, $5, 'Генеральный', true, 'active', NULL),
                ($1, $3, $4, NULL, NULL, false, 'retired', now())`,
        [eventId, t.partners[0], t.partners[1], INVESTOR_ROLE, GENERAL_LEVEL],
      );
    }

    beforeAll(async () => {
      const moduleRef: TestingModule = await withSignInHost(
        Test.createTestingModule({ imports: [AppModule] })
          .overrideProvider(IDP_CLIENT)
          .useValue(fake)
          .overrideProvider(RATE_LIMIT_THRESHOLDS)
          .useValue(RELAXED_RATE_LIMIT),
      ).compile();
      app = moduleRef.createNestApplication<NestFastifyApplication>(
        new FastifyAdapter(),
      );
      await app.register(multipart, { limits: { fileSize: 25 * 1024 * 1024 } });
      app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });
      await app.init();
      await app.getHttpAdapter().getInstance().ready();
      pool = app.get<pg.Pool>(DRIZZLE_POOL);
      storage = app.get<ObjectStorage>(OBJECT_STORAGE);
      therapyId = (await bookSpecialty(pool, "Терапия")).id;
      surgeryId = (await bookSpecialty(pool, "Хирургия")).id;
    });

    afterEach(async () => {
      for (const id of createdEventIds.splice(0))
        await deleteEventFixture(pool, id);
      for (const email of createdEmails.splice(0))
        await deleteUserFixture(pool, "email", email);
      for (const row of taxonomyRows.splice(0)) {
        if (row.table === "organisations") {
          await pool.query(
            "DELETE FROM organisation_role_assignments WHERE organisation_id = $1",
            [row.id],
          );
        }
        await pool.query(`DELETE FROM ${row.table} WHERE id = $1`, [row.id]);
      }
    });

    afterAll(async () => {
      await app?.close();
    });

    it("007 EARS-22: the copy is a platform draft with a new slug, the entered start and every copied field and link — and none of the per-occasion data", async () => {
      const adminEmail = uniqueEmail("admin");
      const cookie = await session(adminEmail, "platform_admin");
      const registrarEmail = uniqueEmail("registrar");
      await session(registrarEmail, "doctor_guest");
      const source = await createSource(cookie);
      const t = await seedTaxonomy(randomUUID().slice(0, 8));
      await linkSource(source.id, t);
      // Event-scoped grants: a programme-committee member binds one or more
      // events and is copied; a desk registrar binds exactly one (044 EARS-38)
      // and stays with the source.
      await pool.query(
        `INSERT INTO event_role_grants (user_id, role, event_id)
         VALUES ($1, 'congress-program-committee', $3), ($2, 'event-registrar', $3)`,
        [await userId(adminEmail), await userId(registrarEmail), source.id],
      );
      // Per-occasion values on the source that the copy must not carry.
      await pool.query(
        `UPDATE events SET state = 'ended', seats_left = 7,
           recording_expected_by = '2027-01-15', live_at = now() WHERE id = $1`,
        [source.id],
      );
      await pool.query(
        `INSERT INTO stream_config (event_id, provider, embed_ref)
         VALUES ($1, 'rutube', 'https://rutube.ru/play/embed/4432')`,
        [source.id],
      );
      // 007 EARS-33 (#5234) — the broadcast stays with its event.
      await pool.query(
        `INSERT INTO event_kinescope_broadcasts
           (event_id, state, kinescope_event_id, stream_version_seen)
         VALUES ($1, 'finished', $2, 0)`,
        [source.id, randomUUID()],
      );

      const startsAt = "2027-03-04T16:30:00.000Z"; // 19:30 МСК
      const res = await copy(cookie, source.id, { startsAt });
      expect(res.statusCode).toBe(201);
      const body = res.json() as EventAdminDetail;
      expect(res.headers.etag).toBe(`W/"${body.version}"`);

      expect(body.id).not.toBe(source.id);
      expect(body.slug).not.toBe(source.slug);
      expect(body.state).toBe("draft");
      expect(body.origin).toBe("platform");
      expect(body.startsAt).toBe(startsAt);
      expect(body).toMatchObject({
        title: source.title,
        school: source.school,
        durationMin: source.durationMin,
        description: source.description,
        specialtyLinks: source.specialtyLinks,
        venue: source.venue,
        kind: source.kind,
        participationFormat: source.participationFormat,
        audience: source.audience,
        hideSignUpCount: false,
        showPresenceCount: true,
        streamConfig: null,
        recordingExpectedBy: null,
      });

      const { rows: row } = await pool.query<{
        seats_left: number | null;
        live_at: Date | null;
      }>("SELECT seats_left, live_at FROM events WHERE id = $1", [body.id]);
      expect(row[0]).toEqual({ seats_left: null, live_at: null });

      // The PDF is a new object with the same bytes, under the copy's own key.
      expect(body.programPdfRef).toBeTruthy();
      expect(body.programPdfRef).not.toBe(source.programPdfRef);
      expect(await storage.getBytes(body.programPdfRef!)).toEqual(pdfBytes);
      expect(await storage.exists(source.programPdfRef!)).toBe(true);
      // 4610 — and a files row of its own: neither event can lose the other's file.
      const { rows: pdfs } = await pool.query(
        `SELECT l.event_id, f.storage_key, f.size_bytes, f.checksum
           FROM event_programme_files l JOIN files f ON f.id = l.file_id
          WHERE l.event_id = ANY($1) ORDER BY l.event_id = $2 DESC`,
        [[source.id, body.id], source.id],
      );
      const bytes = {
        size_bytes: String(pdfBytes.length),
        checksum: createHash("sha256").update(pdfBytes).digest("hex"),
      };
      expect(pdfs).toEqual([
        { event_id: source.id, storage_key: source.programPdfRef, ...bytes },
        { event_id: body.id, storage_key: body.programPdfRef, ...bytes },
      ]);

      // Only the active links, the experts in their order with their roles.
      const experts = await pool.query<{
        expert_id: string;
        program_role: string;
        role: string | null;
        position: number;
      }>(
        "SELECT expert_id, program_role, role, position FROM event_experts WHERE event_id = $1 AND status = 'active' ORDER BY position",
        [body.id],
      );
      expect(experts.rows).toEqual([
        {
          expert_id: t.experts[1],
          program_role: "speaker",
          role: "Спикер",
          position: 0,
        },
        {
          expert_id: t.experts[0],
          program_role: "moderator",
          role: "Модератор",
          position: 1,
        },
      ]);
      const allExperts = await pool.query(
        "SELECT 1 FROM event_experts WHERE event_id = $1",
        [body.id],
      );
      expect(allExperts.rowCount).toBe(2);
      const projects = await pool.query<{ project_id: string }>(
        "SELECT project_id FROM event_projects WHERE event_id = $1",
        [body.id],
      );
      expect(projects.rows).toEqual([{ project_id: t.projects[0] }]);
      const directions = await pool.query<{ direction_id: string }>(
        "SELECT direction_id FROM event_directions WHERE event_id = $1",
        [body.id],
      );
      expect(directions.rows).toEqual([{ direction_id: t.directions[0] }]);
      // #4609 — the partner is an organisation link now: the active one is
      // carried with its role, level, note and primary mark; the retired is not.
      const partners = await pool.query(
        `SELECT organisation_id, role_id, partnership_level_id, note, is_primary, status::text
           FROM event_organisations WHERE event_id = $1`,
        [body.id],
      );
      expect(partners.rows).toEqual([
        {
          organisation_id: t.partners[0],
          role_id: INVESTOR_ROLE,
          partnership_level_id: GENERAL_LEVEL,
          note: "Генеральный",
          is_primary: true,
          status: "active",
        },
      ]);
      const grants = await pool.query<{ role: string }>(
        "SELECT role FROM event_role_grants WHERE event_id = $1",
        [body.id],
      );
      expect(grants.rows).toEqual([{ role: "congress-program-committee" }]);

      // Nothing per-occasion: no stream config, registrations or recordings.
      for (const table of [
        "stream_config",
        "event_kinescope_broadcasts",
        "registrations",
        "event_recordings",
      ]) {
        const r = await pool.query(
          `SELECT 1 FROM ${table} WHERE event_id = $1`,
          [body.id],
        );
        expect(r.rowCount, table).toBe(0);
      }

      // Exactly one `event.copied` row on the copy, naming the source.
      const audit = await copiedRows(body.id);
      expect(audit).toHaveLength(1);
      expect(audit[0]!.metadata).toMatchObject({
        aggregateId: body.id,
        sourceEventId: source.id,
      });

      // The source is untouched.
      const { rows: src } = await pool.query<{ state: string }>(
        "SELECT state FROM events WHERE id = $1",
        [source.id],
      );
      expect(src[0]!.state).toBe("ended");
    });

    it("007 EARS-22: a legacy source copies into a platform draft", async () => {
      const cookie = await session(uniqueEmail("admin"), "platform_admin");
      const source = await createSource(cookie);
      await pool.query(
        "UPDATE events SET origin = 'legacy', state = 'hidden' WHERE id = $1",
        [source.id],
      );
      const res = await copy(cookie, source.id, {
        startsAt: "2027-05-01T09:00:00.000Z",
      });
      expect(res.statusCode).toBe(201);
      const body = res.json() as EventAdminDetail;
      expect(body.origin).toBe("platform");
      expect(body.state).toBe("draft");
      expect(body.title).toBe(source.title);
      expect(await copiedRows(body.id)).toHaveLength(1);
    });

    it("007 EARS-22: a retired kind refuses the copy with 400 and nothing is written", async () => {
      const cookie = await session(uniqueEmail("admin"), "platform_admin");
      const { rows: kind } = await pool.query<{ id: string }>(
        `INSERT INTO event_kinds (slug, title, allowed_formats, status, first_published_at)
         VALUES ($1, 'Вид для копии', '{online}', 'published', now()) RETURNING id`,
        [`k-4432-${randomUUID().slice(0, 8)}`],
      );
      const kindId = kind[0]!.id;
      const source = await createSource(cookie, { kindId });
      await pool.query(
        "UPDATE event_kinds SET status = 'retired', deleted_at = now() WHERE id = $1",
        [kindId],
      );
      const before = await eventCount();
      const key = randomUUID();
      const body = { startsAt: "2027-05-01T09:00:00.000Z" };
      const res = await copy(cookie, source.id, body, key);
      expect(res.statusCode).toBe(400);
      expect(JSON.stringify(res.json())).toContain("kindId");
      expect(await eventCount()).toBe(before);
      // The refusal is the key's terminal outcome (as on the legacy-broadcast
      // create): an exact retry replays the 400 instead of hitting a key left
      // `processing` (409 in progress).
      const { rows: record } = await pool.query<{ execution_state: string }>(
        "SELECT execution_state FROM idempotency_keys WHERE key = $1",
        [key],
      );
      expect(record[0]?.execution_state).toBe("completed");
      const retry = await copy(cookie, source.id, body, key);
      expect(retry.statusCode).toBe(400);
      expect(retry.json()).toEqual(res.json());
      expect(retry.headers.etag).toBeUndefined();
      expect(await eventCount()).toBe(before);
      // Cleanup order: the event first (FK restrict), then the kind.
      for (const id of createdEventIds.splice(0))
        await deleteEventFixture(pool, id);
      await pool.query("DELETE FROM event_kinds WHERE id = $1", [kindId]);
    });

    it("007 EARS-22: the start is required — a body without it, or with an unknown key, is 400 and nothing is written", async () => {
      const cookie = await session(uniqueEmail("admin"), "platform_admin");
      const source = await createSource(cookie);
      const before = await eventCount();
      expect((await copy(cookie, source.id, {})).statusCode).toBe(400);
      expect(
        (
          await copy(cookie, source.id, {
            startsAt: "2027-05-01T09:00:00.000Z",
            title: "другое",
          })
        ).statusCode,
      ).toBe(400);
      expect(await eventCount()).toBe(before);
    });

    it("007 EARS-22: a replayed Idempotency-Key returns the first copy and writes no second one; a missing key is 428", async () => {
      const cookie = await session(uniqueEmail("admin"), "platform_admin");
      const source = await createSource(cookie);
      const key = randomUUID();
      const body = { startsAt: "2027-05-01T09:00:00.000Z" };
      const first = await copy(cookie, source.id, body, key);
      expect(first.statusCode).toBe(201);
      const before = await eventCount();
      const replay = await copy(cookie, source.id, body, key);
      expect(replay.statusCode).toBe(201);
      expect((replay.json() as EventAdminDetail).id).toBe(
        (first.json() as EventAdminDetail).id,
      );
      expect(await eventCount()).toBe(before);

      const noKey = await app.inject({
        method: "POST",
        url: `/v1/admin/events/${source.id}/copy`,
        headers: {
          ...device,
          ...authHeaders(cookie),
          "content-type": "application/json",
        },
        payload: JSON.stringify(body),
      });
      expect(noKey.statusCode).toBe(428);
    });

    /** Cancel the source through `CancelEvent` (EARS-17) and return the cancelled detail. */
    async function cancelSource(
      cookie: string,
      source: EventAdminDetail,
    ): Promise<EventAdminDetail> {
      const res = await app.inject({
        method: "POST",
        url: `/v1/admin/events/${source.id}/cancel`,
        headers: {
          ...device,
          ...authHeaders(cookie),
          "idempotency-key": randomUUID(),
          "if-match": `W/"${source.version}"`,
          "content-type": "application/json",
        },
        payload: JSON.stringify({ reason: "moved" }),
      });
      expect(res.statusCode).toBe(200);
      return res.json() as EventAdminDetail;
    }

    async function copyAsReplacement(
      cookie: string,
      source: { id: string; version: number },
      startsAt: string,
      key: string = randomUUID(),
    ) {
      const res = await app.inject({
        method: "POST",
        url: `/v1/admin/events/${source.id}/copy`,
        headers: {
          ...device,
          ...authHeaders(cookie),
          "idempotency-key": key,
          "if-match": `W/"${source.version}"`,
          "content-type": "application/json",
        },
        payload: JSON.stringify({ startsAt, asReplacement: true }),
      });
      if (res.statusCode === 201) {
        createdEventIds.push((res.json() as EventAdminDetail).id);
      }
      return res;
    }

    async function replacementOf(eventId: string) {
      const { rows } = await pool.query<{
        replacement_event_id: string | null;
        version: number;
      }>("SELECT replacement_event_id, version FROM events WHERE id = $1", [
        eventId,
      ]);
      return rows[0]!;
    }

    async function replacementRows(eventId: string) {
      const { rows } = await pool.query<{
        subject_id: string | null;
        metadata: Record<string, unknown>;
      }>(
        `SELECT subject_id, metadata FROM audit_ledger
           WHERE event_type = 'event.replacement_marked' AND metadata->>'aggregateId' = $1
           ORDER BY created_at`,
        [eventId],
      );
      return rows;
    }

    async function auditRowCount(): Promise<number> {
      const { rows } = await pool.query<{ n: string }>(
        "SELECT count(*)::text AS n FROM audit_ledger WHERE event_type IN ('event.copied', 'event.replacement_marked')",
      );
      return Number(rows[0]!.n);
    }

    it("007 EARS-23: a replacement copy of a cancelled event sets the link and appends event.replacement_marked; a second replacement copy re-points it", async () => {
      const cookie = await session(uniqueEmail("admin"), "platform_admin");
      const cancelled = await cancelSource(cookie, await createSource(cookie));
      expect(cancelled.state).toBe("cancelled");

      const first = await copyAsReplacement(
        cookie,
        cancelled,
        "2027-05-01T09:00:00.000Z",
      );
      expect(first.statusCode).toBe(201);
      const copy1 = first.json() as EventAdminDetail;
      expect(copy1.state).toBe("draft");
      expect(copy1.origin).toBe("platform");
      expect(await copiedRows(copy1.id)).toHaveLength(1);
      const afterFirst = await replacementOf(cancelled.id);
      expect(afterFirst.replacement_event_id).toBe(copy1.id);
      // The source's revision moves with the link, so its old validator is stale.
      expect(afterFirst.version).toBe(cancelled.version + 1);
      const marked = await replacementRows(cancelled.id);
      expect(marked).toHaveLength(1);
      expect(marked[0]!.metadata).toMatchObject({
        aggregateId: cancelled.id,
        replacementEventId: copy1.id,
      });
      expect(marked[0]!.subject_id).not.toBeNull();

      // The admin read of the cancelled event names its replacement (EARS-18).
      const read = await app.inject({
        method: "GET",
        url: `/v1/admin/events/${cancelled.id}`,
        headers: { ...device, ...authHeaders(cookie) },
      });
      expect(read.statusCode).toBe(200);
      const detail = read.json() as EventAdminDetail;
      expect(detail.cancellation?.replacement?.id).toBe(copy1.id);

      const second = await copyAsReplacement(
        cookie,
        detail,
        "2027-06-01T09:00:00.000Z",
      );
      expect(second.statusCode).toBe(201);
      const copy2 = second.json() as EventAdminDetail;
      expect((await replacementOf(cancelled.id)).replacement_event_id).toBe(
        copy2.id,
      );
      const markedTwice = await replacementRows(cancelled.id);
      expect(markedTwice).toHaveLength(2);
      expect(markedTwice[1]!.metadata).toMatchObject({
        replacementEventId: copy2.id,
      });
    });

    it("007 EARS-23: the option on a non-cancelled source is 409 EVENT_NOT_CANCELLED with nothing written", async () => {
      const cookie = await session(uniqueEmail("admin"), "platform_admin");
      const source = await createSource(cookie);
      const before = await eventCount();
      const auditBefore = await auditRowCount();
      const res = await copyAsReplacement(
        cookie,
        source,
        "2027-05-01T09:00:00.000Z",
      );
      expect(res.statusCode).toBe(409);
      expect((res.json() as { code: string }).code).toBe("EVENT_NOT_CANCELLED");
      expect(await eventCount()).toBe(before);
      expect(await auditRowCount()).toBe(auditBefore);
      const row = await replacementOf(source.id);
      expect(row.replacement_event_id).toBeNull();
      expect(row.version).toBe(source.version);
    });

    it("007 EARS-23: a stale source If-Match is 412, a missing one is 428 — nothing written either way", async () => {
      const cookie = await session(uniqueEmail("admin"), "platform_admin");
      const cancelled = await cancelSource(cookie, await createSource(cookie));
      const before = await eventCount();
      const auditBefore = await auditRowCount();

      const stale = await copyAsReplacement(
        cookie,
        { id: cancelled.id, version: cancelled.version - 1 },
        "2027-05-01T09:00:00.000Z",
      );
      expect(stale.statusCode).toBe(412);

      const missing = await copy(cookie, cancelled.id, {
        startsAt: "2027-05-01T09:00:00.000Z",
        asReplacement: true,
      });
      expect(missing.statusCode).toBe(428);

      expect(await eventCount()).toBe(before);
      expect(await auditRowCount()).toBe(auditBefore);
      expect(
        (await replacementOf(cancelled.id)).replacement_event_id,
      ).toBeNull();
    });

    it("007 EARS-23: a plain copy of a cancelled event marks nothing", async () => {
      const cookie = await session(uniqueEmail("admin"), "platform_admin");
      const cancelled = await cancelSource(cookie, await createSource(cookie));
      const res = await copy(cookie, cancelled.id, {
        startsAt: "2027-05-01T09:00:00.000Z",
      });
      expect(res.statusCode).toBe(201);
      const row = await replacementOf(cancelled.id);
      expect(row.replacement_event_id).toBeNull();
      expect(row.version).toBe(cancelled.version);
      expect(await replacementRows(cancelled.id)).toHaveLength(0);
    });

    it("007 EARS-22: an unknown source is 404", async () => {
      const cookie = await session(uniqueEmail("admin"), "platform_admin");
      const res = await copy(cookie, randomUUID(), {
        startsAt: "2027-05-01T09:00:00.000Z",
      });
      expect(res.statusCode).toBe(404);
    });

    it("007 EARS-8: a doctor_guest and an unauthenticated caller are refused 401 on copy, nothing written", async () => {
      const admin = await session(uniqueEmail("admin"), "platform_admin");
      const source = await createSource(admin);
      const doc = await session(uniqueEmail("doc"), "doctor_guest");
      const before = await eventCount();
      const body = { startsAt: "2027-05-01T09:00:00.000Z" };
      expect((await copy(doc, source.id, body)).statusCode).toBe(401);
      expect((await copy(undefined, source.id, body)).statusCode).toBe(401);
      expect(await eventCount()).toBe(before);
    });
  },
);
