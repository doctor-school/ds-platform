import { randomUUID } from "node:crypto";
import { Test, type TestingModule } from "@nestjs/testing";
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { VersioningType } from "@nestjs/common";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import { EventPartnersSchema } from "@ds/schemas";
import { AppModule } from "../../src/app.module.js";
import { DRIZZLE_POOL } from "../../src/database/database.tokens.js";
import { IDP_CLIENT } from "../../src/auth/idp/idp.types.js";
import { FakeIdpClient } from "../../src/auth/idp/idp.fake.js";
import { SESSION_COOKIE_NAME } from "../../src/auth/session/session.cookie.js";
import { adminHeaders, establishAdminSession } from "../setup/admin-session.js";
import {
  RATE_LIMIT_THRESHOLDS,
  RELAXED_RATE_LIMIT,
} from "../setup/rate-limit.js";
import { deleteUserFixture } from "../setup/fixture-cleanup.js";
import { mediaFile } from "../setup/media-files.js";
import { eventClassificationSql } from "../setup/event-classification.js";
import { signIn, withSignInHost } from "../setup/storefront-harness.js";

// ADR-0016 design §2.17 (#4609) — an event's partners are `event_organisations`
// links to «Организации» with a role, a partnership level and the primary
// mark, over the REAL stack: Fastify + the 011 admin session + Postgres.
//
// Two rules justify the suite:
//
//   1. the link writes keep the project partner editor's contract: an unknown
//      or retired organisation is 404, a second link of the same pair and a
//      second primary are 409 with zero mutation and zero ledger row, a role
//      the organisation does not hold and an unknown level are 400 on the
//      field, every edit carries the If-Match of the version it read;
//   2. the signed-in partners read (#4985) answers from the active links — one
//      label per organisation whose name is public, primary first — and the
//      public event read names no partner to anyone, with or without a session.

/** The 032 seed roles (migration 0054) — stable ids. */
const INVESTOR_ROLE_ID = "03200000-0000-4000-8000-000000000001";
const CLINICAL_BASE_ROLE_ID = "03200000-0000-4000-8000-000000000002";
/** Two of the §2.17 levels seeded by migration 0103 — stable ids. */
const STRATEGIC_LEVEL_ID = "46090000-0000-4000-8000-000000000001";
const GENERAL_LEVEL_ID = "46090000-0000-4000-8000-000000000002";

describe.skipIf(!process.env.DATABASE_URL || !process.env.IDP_ISSUER)(
  "#4609 event↔organisation partner links (e2e)",
  () => {
    let app: NestFastifyApplication;
    let pool: pg.Pool;
    const fake = new FakeIdpClient();
    const password = "Aa1!ufficiently-long-pw";
    const device = {
      "user-agent": "AdminTest/1.0",
      "accept-language": "en-US",
    };
    const consent = [{ purpose: "tos", version: "2026-01" }];
    const createdEmails: string[] = [];
    const createdEventIds: string[] = [];
    const createdPartnerIds: string[] = [];
    const usedKeys: string[] = [];
    let adminSid: string;
    /** A signed-in doctor with no registration for any event (#4985). */
    let doctorSid: string;

    function key(): string {
      const k = randomUUID();
      usedKeys.push(k);
      return k;
    }

    async function adminSession(): Promise<string> {
      const email = `ep-admin-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@ds.test`;
      createdEmails.push(email);
      const reg = await app.inject({
        method: "POST",
        url: "/v1/auth/register",
        payload: { email, password, consent },
      });
      expect(reg.statusCode).toBe(200);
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

    /** Register + log in a plain `doctor_guest`; return the portal session. */
    async function doctorSession(): Promise<string> {
      const email = `ep-doc-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@ds.test`;
      createdEmails.push(email);
      const reg = await app.inject({
        method: "POST",
        url: "/v1/auth/register",
        payload: { email, password, consent },
      });
      expect(reg.statusCode).toBe(200);
      return signIn(app, email, password, { device });
    }

    // ── Fixtures ───────────────────────────────────────────────────────────

    /** By default a PUBLISHED event, so its public page answers. */
    async function insertEvent(state: "published" | "draft" = "published") {
      const slug = `e-4609-${randomUUID()}`;
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO events (slug, title, school, starts_at, duration_min, state, kind_id, audience)
         VALUES ($1, 'Событие 4609', 'Кардиология', now() + interval '7 days', 90, $2, ${eventClassificationSql()})
         RETURNING id`,
        [slug, state],
      );
      createdEventIds.push(rows[0]!.id);
      return { id: rows[0]!.id, slug };
    }

    /** By default a PUBLISHED organisation holding the investor role. */
    async function insertPartner(
      overrides: Record<string, unknown> = {},
      roleIds: readonly string[] = [INVESTOR_ROLE_ID],
    ): Promise<string> {
      const row = {
        slug: `pt-4609-${randomUUID()}`,
        title: `Партнёр ${Math.random().toString(36).slice(2, 8)}`,
        status: "published",
        first_published_at: new Date(),
        ...overrides,
      } as Record<string, unknown>;
      const cols = Object.keys(row);
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO organisations (${cols.map((c) => `"${c}"`).join(", ")})
         VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id`,
        cols.map((c) => row[c]),
      );
      createdPartnerIds.push(rows[0]!.id);
      for (const roleId of roleIds) {
        await pool.query(
          `INSERT INTO organisation_role_assignments (organisation_id, role_id)
           VALUES ($1, $2)`,
          [rows[0]!.id, roleId],
        );
      }
      return rows[0]!.id;
    }

    async function linkCount(eventId: string): Promise<number> {
      const { rows } = await pool.query<{ n: string }>(
        "SELECT count(*)::text AS n FROM event_organisations WHERE event_id = $1",
        [eventId],
      );
      return Number(rows[0]!.n);
    }

    async function auditRows(relationId: string): Promise<number> {
      const { rows } = await pool.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM audit_ledger
          WHERE metadata -> 'pk' ->> 'id' = $1`,
        [relationId],
      );
      return Number(rows[0]!.n);
    }

    // ── Request helpers ────────────────────────────────────────────────────

    function mutationHeaders(ifMatch?: string) {
      return {
        ...device,
        ...adminHeaders(adminSid),
        "content-type": "application/json",
        "idempotency-key": key(),
        ...(ifMatch === undefined ? {} : { "if-match": ifMatch }),
      };
    }

    function createLink(payload: Record<string, unknown>) {
      return app.inject({
        method: "POST",
        url: "/v1/admin/event-partners",
        headers: mutationHeaders(),
        payload: { roleId: INVESTOR_ROLE_ID, ...payload },
      });
    }

    function patchLink(
      id: string,
      payload: Record<string, unknown>,
      ifMatch: string,
    ) {
      return app.inject({
        method: "PATCH",
        url: `/v1/admin/event-partners/${id}`,
        headers: mutationHeaders(ifMatch),
        payload,
      });
    }

    async function transitionLink(
      id: string,
      transition: "retire" | "restore",
      ifMatch: string,
    ) {
      const preview = await app.inject({
        method: "GET",
        url: `/v1/admin/event-partners/${id}/lifecycle-impact?transition=${transition}`,
        headers: { ...device, ...adminHeaders(adminSid) },
      });
      expect(preview.statusCode, preview.payload).toBe(200);
      const { impactToken } = JSON.parse(preview.payload) as {
        impactToken: string;
      };
      return app.inject({
        method: "POST",
        url: `/v1/admin/event-partners/${id}/${transition}`,
        headers: {
          ...mutationHeaders(ifMatch),
          "lifecycle-impact-token": impactToken,
        },
        payload: {},
      });
    }

    function adminGet(url: string) {
      return app.inject({
        method: "GET",
        url,
        headers: { ...device, ...adminHeaders(adminSid) },
      });
    }

    /** The #4985 read, on a doctor's session unless `sid` is `null`. */
    function readPartners(idOrSlug: string, sid: string | null = doctorSid) {
      return app.inject({
        method: "GET",
        url: `/v1/events/${idOrSlug}/partners`,
        headers: {
          ...device,
          ...(sid === null ? {} : { cookie: `${SESSION_COOKIE_NAME}=${sid}` }),
        },
      });
    }

    /** Both storefronts' public event reads, with and without a session. */
    async function publicBodies(slug: string): Promise<string[]> {
      const bodies: string[] = [];
      for (const path of [
        "/v1/public/events",
        "/v1/storefront/doctor/events",
      ]) {
        for (const headers of [
          device,
          { ...device, cookie: `${SESSION_COOKIE_NAME}=${doctorSid}` },
        ]) {
          const res = await app.inject({
            method: "GET",
            url: `${path}/${slug}`,
            headers,
          });
          expect(res.statusCode, res.payload).toBe(200);
          bodies.push(res.payload);
        }
      }
      return bodies;
    }

    function json(res: { payload: string }): Record<string, unknown> {
      return JSON.parse(res.payload) as Record<string, unknown>;
    }

    beforeAll(async () => {
      const moduleRef: TestingModule = await withSignInHost(
        Test.createTestingModule({
          imports: [AppModule],
        })
          .overrideProvider(IDP_CLIENT)
          .useValue(fake)
          .overrideProvider(RATE_LIMIT_THRESHOLDS)
          .useValue(RELAXED_RATE_LIMIT),
      ).compile();

      app = moduleRef.createNestApplication<NestFastifyApplication>(
        new FastifyAdapter(),
      );
      app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });
      await app.init();
      await app.getHttpAdapter().getInstance().ready();
      pool = app.get<pg.Pool>(DRIZZLE_POOL);
      adminSid = await adminSession();
      doctorSid = await doctorSession();
    });

    afterEach(async () => {
      // Children first — every FK is RESTRICT by design.
      for (const id of createdEventIds.splice(0)) {
        await pool.query(
          "DELETE FROM event_organisations WHERE event_id = $1",
          [id],
        );
        await pool.query("DELETE FROM events WHERE id = $1", [id]);
      }
      for (const id of createdPartnerIds.splice(0)) {
        await pool.query(
          "DELETE FROM event_organisations WHERE organisation_id = $1",
          [id],
        );
        await pool.query(
          "DELETE FROM organisation_role_assignments WHERE organisation_id = $1",
          [id],
        );
        await pool.query("DELETE FROM organisations WHERE id = $1", [id]);
      }
      for (const k of usedKeys.splice(0)) {
        await pool.query("DELETE FROM idempotency_keys WHERE key = $1", [k]);
      }
    });

    afterAll(async () => {
      for (const email of createdEmails.splice(0)) {
        await deleteUserFixture(pool, "email", email);
      }
      await app.close();
    });

    // ── Authoring ──────────────────────────────────────────────────────────

    it("#4609: when a platform_admin lists an organisation on an event with a role, a level, a note and the primary mark, the system shall persist one active link at version 1 with an ETag, a Location and the admin DTO", async () => {
      const event = await insertEvent();
      const partnerId = await insertPartner();
      const res = await createLink({
        eventId: event.id,
        partnerId,
        partnershipLevelId: STRATEGIC_LEVEL_ID,
        note: "  генеральный спонсор  ",
        isPrimary: true,
      });
      expect(res.statusCode, res.payload).toBe(201);
      const detail = json(res);
      expect(detail).toMatchObject({
        eventId: event.id,
        partnerId,
        roleId: INVESTOR_ROLE_ID,
        roleTitle: "Инвестор",
        partnershipLevelId: STRATEGIC_LEVEL_ID,
        partnershipLevelTitle: "Стратегический партнёр",
        note: "генеральный спонсор",
        isPrimary: true,
        status: "active",
        version: 1,
      });
      expect(res.headers.etag).toBeTruthy();
      expect(res.headers.location).toBe(
        `/v1/admin/event-partners/${String(detail.id)}`,
      );

      const list = await adminGet(
        `/v1/admin/event-partners?eventId=${event.id}`,
      );
      expect(list.statusCode, list.payload).toBe(200);
      expect(json(list)).toMatchObject({ total: 1 });
    });

    it("#4609: when the organisation is unknown or retired, the system shall refuse the link with 404 and write nothing", async () => {
      const event = await insertEvent();
      const unknown = await createLink({
        eventId: event.id,
        partnerId: randomUUID(),
      });
      expect(unknown.statusCode, unknown.payload).toBe(404);

      const retired = await insertPartner({
        status: "retired",
        deleted_at: new Date(),
      });
      const res = await createLink({ eventId: event.id, partnerId: retired });
      expect(res.statusCode, res.payload).toBe(404);
      expect(await linkCount(event.id)).toBe(0);
    });

    it("#4609: when the organisation is already listed on the event, the system shall refuse a second link with 409 RELATIONSHIP_CONFLICT", async () => {
      const event = await insertEvent();
      const partnerId = await insertPartner();
      expect(
        (await createLink({ eventId: event.id, partnerId })).statusCode,
      ).toBe(201);
      const again = await createLink({ eventId: event.id, partnerId });
      expect(again.statusCode, again.payload).toBe(409);
      expect(json(again).errorCode).toBe("RELATIONSHIP_CONFLICT");
      expect(await linkCount(event.id)).toBe(1);
    });

    it("#4609: when the event already has a primary partner, the system shall refuse a second primary — on create and on edit — with 409, zero mutation and zero ledger row", async () => {
      const event = await insertEvent();
      const first = await createLink({
        eventId: event.id,
        partnerId: await insertPartner(),
        isPrimary: true,
      });
      expect(first.statusCode, first.payload).toBe(201);
      const incumbent = json(first);
      const auditBefore = await auditRows(String(incumbent.id));

      const second = await createLink({
        eventId: event.id,
        partnerId: await insertPartner(),
        isPrimary: true,
      });
      expect(second.statusCode, second.payload).toBe(409);
      expect(json(second).errorCode).toBe("RELATIONSHIP_CONFLICT");
      expect(await linkCount(event.id)).toBe(1);

      const plain = await createLink({
        eventId: event.id,
        partnerId: await insertPartner(),
      });
      expect(plain.statusCode, plain.payload).toBe(201);
      const promote = await patchLink(
        String(json(plain).id),
        { isPrimary: true },
        plain.headers.etag as string,
      );
      expect(promote.statusCode, promote.payload).toBe(409);
      expect(await auditRows(String(incumbent.id))).toBe(auditBefore);
      const read = await adminGet(
        `/v1/admin/event-partners/${String(json(plain).id)}`,
      );
      expect(json(read)).toMatchObject({ isPrimary: false, version: 1 });
    });

    it("#4609: when the role is one the organisation does not hold, or the level is unknown, the system shall answer 400 on that field and write nothing", async () => {
      const event = await insertEvent();
      const partnerId = await insertPartner();
      const role = await createLink({
        eventId: event.id,
        partnerId,
        roleId: CLINICAL_BASE_ROLE_ID,
      });
      expect(role.statusCode, role.payload).toBe(400);
      expect(JSON.stringify(json(role))).toContain("roleId");

      const level = await createLink({
        eventId: event.id,
        partnerId,
        partnershipLevelId: randomUUID(),
      });
      expect(level.statusCode, level.payload).toBe(400);
      expect(JSON.stringify(json(level))).toContain("partnershipLevelId");
      expect(await linkCount(event.id)).toBe(0);
    });

    it("#4609: when a platform_admin edits a link's level, note and role with the If-Match it read, the system shall apply them; a stale If-Match is 412 and an absent one 428", async () => {
      const event = await insertEvent();
      const partnerId = await insertPartner({}, [
        INVESTOR_ROLE_ID,
        CLINICAL_BASE_ROLE_ID,
      ]);
      const created = await createLink({ eventId: event.id, partnerId });
      const etag = created.headers.etag as string;
      const id = String(json(created).id);

      const edited = await patchLink(
        id,
        {
          partnershipLevelId: GENERAL_LEVEL_ID,
          note: "информационная поддержка",
          roleId: CLINICAL_BASE_ROLE_ID,
        },
        etag,
      );
      expect(edited.statusCode, edited.payload).toBe(200);
      expect(json(edited)).toMatchObject({
        partnershipLevelId: GENERAL_LEVEL_ID,
        partnershipLevelTitle: "Генеральный партнёр",
        note: "информационная поддержка",
        roleId: CLINICAL_BASE_ROLE_ID,
        version: 2,
      });

      const stale = await patchLink(id, { partnershipLevelId: null }, etag);
      expect(stale.statusCode, stale.payload).toBe(412);

      const absent = await app.inject({
        method: "PATCH",
        url: `/v1/admin/event-partners/${id}`,
        headers: mutationHeaders(),
        payload: { note: null },
      });
      expect(absent.statusCode, absent.payload).toBe(428);

      const cleared = await patchLink(
        id,
        { partnershipLevelId: null, note: null },
        edited.headers.etag as string,
      );
      expect(cleared.statusCode, cleared.payload).toBe(200);
      expect(json(cleared)).toMatchObject({
        partnershipLevelId: null,
        partnershipLevelTitle: null,
        note: null,
        version: 3,
      });
    });

    it("#4609: when a platform_admin retires and restores a link through the impact preview, the system shall move only its status", async () => {
      const event = await insertEvent();
      const created = await createLink({
        eventId: event.id,
        partnerId: await insertPartner(),
        isPrimary: true,
      });
      const id = String(json(created).id);
      const retired = await transitionLink(
        id,
        "retire",
        created.headers.etag as string,
      );
      expect(retired.statusCode, retired.payload).toBe(200);
      expect(json(retired)).toMatchObject({ status: "retired", version: 2 });
      const restored = await transitionLink(
        id,
        "restore",
        retired.headers.etag as string,
      );
      expect(restored.statusCode, restored.payload).toBe(200);
      expect(json(restored)).toMatchObject({
        status: "active",
        isPrimary: true,
        version: 3,
      });
    });

    it("#4609: the partnership level book lists the eight §2.17 levels in order", async () => {
      const res = await adminGet("/v1/admin/partnership-levels");
      expect(res.statusCode, res.payload).toBe(200);
      const { data } = json(res) as { data: Array<{ slug: string }> };
      expect(data.map((l) => l.slug)).toEqual([
        "strategic",
        "general",
        "event",
        "single-broadcast",
        "scientific-programme",
        "exhibition",
        "organiser",
        "information",
      ]);
    });

    // ── Partners read: signed-in only (#4985) ──────────────────────────────

    it("020 EARS-17 (#4985): when a signed-in user reads an event's partners, the system shall name each publicly shown organisation behind an active link, primary first, while the public event read names none of them to anyone", async () => {
      const event = await insertEvent();
      const primary = await insertPartner({ title: "Яблоко 4609" });
      const second = await insertPartner({ title: "Альфа 4609" });
      const hidden = await insertPartner({
        title: "Скрытое 4609",
        public_name_visible: false,
      });
      const draft = await insertPartner({
        title: "Черновик 4609",
        status: "draft",
        first_published_at: null,
      });
      const gone = await insertPartner({ title: "Снятая связь 4609" });

      for (const [partnerId, isPrimary] of [
        [second, false],
        [primary, true],
        [hidden, false],
        [draft, false],
        [gone, false],
      ] as const) {
        const res = await createLink({
          eventId: event.id,
          partnerId,
          isPrimary,
        });
        expect(res.statusCode, res.payload).toBe(201);
        if (partnerId === gone) {
          const retired = await transitionLink(
            String(json(res).id),
            "retire",
            res.headers.etag as string,
          );
          expect(retired.statusCode, retired.payload).toBe(200);
        }
      }

      for (const key of [event.slug, event.id]) {
        const res = await readPartners(key);
        expect(res.statusCode, res.payload).toBe(200);
        expect(res.headers["cache-control"]).toBe("no-store");
        expect(json(res)).toEqual({
          partners: [
            {
              label: "Яблоко 4609",
              slug: expect.any(String) as unknown,
              logoUrl: null,
            },
            {
              label: "Альфа 4609",
              slug: expect.any(String) as unknown,
              logoUrl: null,
            },
          ],
        });
      }

      for (const body of await publicBodies(event.slug)) {
        expect(JSON.parse(body)).not.toHaveProperty("partners");
        for (const name of ["Яблоко", "Альфа", "Скрытое", "Черновик", "Снятая"])
          expect(body).not.toContain(`${name} `);
      }
    });

    it("032 EARS-34 (#5009): when a signed-in user reads an event's partners, the system shall give each named organisation the slug of its partner page, or null when it is hidden from the partners catalogue, in the unchanged order", async () => {
      const event = await insertEvent();
      const slugs = {
        primary: `pt-5009-primary-${randomUUID()}`,
        shown: `pt-5009-shown-${randomUUID()}`,
      };
      const primary = await insertPartner({
        title: "Яблоко 5009",
        slug: slugs.primary,
      });
      const shown = await insertPartner({
        title: "Берёза 5009",
        slug: slugs.shown,
      });
      const hidden = await insertPartner({
        title: "Альфа 5009",
        catalogue_hidden: true,
      });
      const unnamed = [
        await insertPartner({
          title: "Скрытое 5009",
          public_name_visible: false,
        }),
        await insertPartner({
          title: "Черновик 5009",
          status: "draft",
          first_published_at: null,
        }),
        await insertPartner({ title: "Снятая 5009" }),
      ];
      for (const partnerId of [shown, hidden, ...unnamed, primary]) {
        const res = await createLink({
          eventId: event.id,
          partnerId,
          isPrimary: partnerId === primary,
        });
        expect(res.statusCode, res.payload).toBe(201);
      }
      await pool.query(
        "UPDATE organisations SET status = 'retired', deleted_at = now() WHERE id = $1",
        [unnamed[2]],
      );

      const res = await readPartners(event.slug);
      expect(res.statusCode, res.payload).toBe(200);
      expect(json(res)).toEqual({
        partners: [
          { label: "Яблоко 5009", slug: slugs.primary, logoUrl: null },
          { label: "Альфа 5009", slug: null, logoUrl: null },
          { label: "Берёза 5009", slug: slugs.shown, logoUrl: null },
        ],
      });

      const refused = await readPartners(event.slug, null);
      expect(refused.statusCode).toBe(401);
      for (const body of [
        refused.payload,
        ...(await publicBodies(event.slug)),
      ]) {
        expect(body).not.toMatch(/ 5009|pt-5009/u);
        expect(JSON.parse(body)).not.toHaveProperty("partners");
      }
    });

    it("020 EARS-17 (#4310): when a signed-in user reads an event's partners, the system shall give each one the signed address of its logo, or null without a logo or with its logo rule off, and a guest gets a 401 with no address", async () => {
      const event = await insertEvent();
      const logo = (name: string) =>
        mediaFile(pool, "logo", `taxonomy/partners/logos/4310-${name}.webp`);
      const shown = await insertPartner({
        title: "Яблоко 4310",
        logo_file_id: await logo("shown"),
      });
      const ruleOff = await insertPartner({
        title: "Альфа 4310",
        logo_file_id: await logo("hidden"),
        public_logo_visible: false,
      });
      const bare = await insertPartner({ title: "Берёза 4310" });
      for (const partnerId of [bare, ruleOff, shown]) {
        const res = await createLink({
          eventId: event.id,
          partnerId,
          isPrimary: partnerId === shown,
        });
        expect(res.statusCode, res.payload).toBe(201);
      }

      const res = await readPartners(event.slug);
      expect(res.statusCode, res.payload).toBe(200);
      expect(res.headers["cache-control"]).toBe("no-store");
      const body = EventPartnersSchema.parse(json(res));
      expect(json(res)).toEqual(body);
      expect(body.partners.map(({ label }) => label)).toEqual([
        "Яблоко 4310",
        "Альфа 4310",
        "Берёза 4310",
      ]);
      const [first, ...rest] = body.partners.map(({ logoUrl }) => logoUrl);
      const address = new URL(first!);
      expect(address.pathname).toMatch(/4310-shown\.webp$/u);
      expect(address.search, "a signed address").not.toBe("");
      expect(rest).toEqual([null, null]);
      expect(res.payload).not.toContain("4310-hidden");

      const refused = await readPartners(event.slug, null);
      expect(refused.statusCode).toBe(401);
      for (const text of [refused.payload, ...(await publicBodies(event.slug))])
        expect(text).not.toMatch(/ 4310|4310-(?:shown|hidden)/u);
    });

    it("020 EARS-17 (#4985): when a guest asks for an event's partners, the system shall answer 401 and name nobody", async () => {
      const event = await insertEvent();
      const partnerId = await insertPartner({ title: "Яблоко 4985" });
      expect(
        (await createLink({ eventId: event.id, partnerId })).statusCode,
      ).toBe(201);

      const res = await readPartners(event.slug, null);
      expect(res.statusCode).toBe(401);
      expect(res.payload).not.toContain("Яблоко 4985");
    });

    it("020 EARS-17 (#4985): when a signed-in user asks for a draft or an unknown event's partners, the system shall answer one and the same 404", async () => {
      const draft = await insertEvent("draft");
      const partnerId = await insertPartner({ title: "Яблоко 4985" });
      expect(
        (await createLink({ eventId: draft.id, partnerId })).statusCode,
      ).toBe(201);

      const hidden = await readPartners(draft.slug);
      const unknown = await readPartners(randomUUID());
      expect(hidden.statusCode, hidden.payload).toBe(404);
      expect(unknown.statusCode, unknown.payload).toBe(404);
      expect(json(hidden).message).toEqual(json(unknown).message);
      expect(hidden.payload).not.toContain("Яблоко 4985");
    });

    it("020 EARS-17 (#4609): an event with no link shows no partner", async () => {
      const event = await insertEvent();
      const res = await readPartners(event.slug);
      expect(res.statusCode, res.payload).toBe(200);
      expect(json(res)).toEqual({ partners: [] });
    });
  },
);
