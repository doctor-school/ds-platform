import { randomUUID } from "node:crypto";
import { Test, type TestingModule } from "@nestjs/testing";
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { VersioningType } from "@nestjs/common";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import { AppModule } from "../../src/app.module.js";
import { DRIZZLE_POOL } from "../../src/database/database.tokens.js";
import { IDP_CLIENT } from "../../src/auth/idp/idp.types.js";
import { FakeIdpClient } from "../../src/auth/idp/idp.fake.js";
import { adminHeaders, establishAdminSession } from "../setup/admin-session.js";
import {
  RATE_LIMIT_THRESHOLDS,
  RELAXED_RATE_LIMIT,
} from "../setup/rate-limit.js";
import { deleteUserFixture } from "../setup/fixture-cleanup.js";
import {
  deleteProjectResults,
  seedProjectResult,
} from "../setup/project-results.js";

// 030 EARS-5 (#3504) — «Порядок показа»: the display order of every
// non-retired project, over the real stack (Fastify + the 011 admin session +
// Postgres).
//
// The order is shared by every project in the database, so each test reads the
// CURRENT whole order and moves only its own projects inside it: the projects
// another suite left behind keep their relative order, and every assertion is
// about the relative order of this test's projects.
describe.skipIf(!process.env.DATABASE_URL || !process.env.IDP_ISSUER)(
  "030 EARS-5 project display order (e2e)",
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
    const createdProjectIds: string[] = [];
    const usedKeys: string[] = [];
    let adminSid: string;

    function key(): string {
      const k = randomUUID();
      usedKeys.push(k);
      return k;
    }

    async function adminSession(): Promise<string> {
      const email = `po-admin-${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 8)}@ds.test`;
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

    // ── Fixtures ───────────────────────────────────────────────────────────

    /**
     * A project row, placed last as the API create places it (migration 0055
     * gave every absorbed row a position); a PUBLIC one is published with one
     * result (EARS-17).
     */
    async function insertProject(
      overrides: Record<string, unknown> = {},
    ): Promise<{ id: string; slug: string }> {
      const { rows: last } = await pool.query<{ next: number }>(
        `SELECT coalesce(max(display_position) + 1, 0) AS next
           FROM projects WHERE deleted_at IS NULL`,
      );
      const row = {
        display_position: last[0]!.next,
        slug: `p-3504-${randomUUID()}`,
        stage: "running",
        default_audience: "doctors",
        title: `Проект ${Math.random().toString(36).slice(2, 8)}`,
        description: "Описание проекта",
        ...overrides,
      } as Record<string, unknown>;
      const cols = Object.keys(row);
      const { rows } = await pool.query<{ id: string; slug: string }>(
        `INSERT INTO projects (${cols.map((c) => `"${c}"`).join(", ")})
         VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id, slug`,
        cols.map((c) => row[c]),
      );
      createdProjectIds.push(rows[0]!.id);
      return rows[0]!;
    }

    async function publicProject(): Promise<{ id: string; slug: string }> {
      const project = await insertProject({
        status: "published",
        first_published_at: new Date("2026-01-15T00:00:00Z"),
        show_on_home: true,
      });
      await seedProjectResult(pool, project.id);
      return project;
    }

    // ── Request helpers ────────────────────────────────────────────────────

    interface OrderItem {
      id: string;
      slug: string;
      title: string;
      status: string;
      stage: string;
    }

    async function readOrder(): Promise<{ ids: string[]; etag: string }> {
      const res = await app.inject({
        method: "GET",
        url: "/v1/admin/projects/order",
        headers: { ...device, ...adminHeaders(adminSid) },
      });
      expect(res.statusCode, res.payload).toBe(200);
      const body = JSON.parse(res.payload) as { data: OrderItem[] };
      return {
        ids: body.data.map((item) => item.id),
        etag: res.headers.etag as string,
      };
    }

    function saveOrder(ids: readonly string[], ifMatch: string | null) {
      return app.inject({
        method: "PUT",
        url: "/v1/admin/projects/order",
        headers: {
          ...device,
          ...adminHeaders(adminSid),
          "content-type": "application/json",
          "idempotency-key": key(),
          ...(ifMatch === null ? {} : { "if-match": ifMatch }),
        },
        payload: { ids },
      });
    }

    /** `ids` with `mine` placed, in that order, where `mine` used to sit. */
    function reorder(
      ids: readonly string[],
      mine: readonly string[],
    ): string[] {
      const slots = new Set(mine);
      const queue = [...mine];
      return ids.map((id) => (slots.has(id) ? queue.shift()! : id));
    }

    /** The relative order of `of` inside `ids`. */
    function relative(ids: readonly string[], of: readonly string[]): string[] {
      const wanted = new Set(of);
      return ids.filter((id) => wanted.has(id));
    }

    async function positions(ids: readonly string[]): Promise<number[]> {
      const { rows } = await pool.query<{ id: string; p: number | null }>(
        "SELECT id, display_position AS p FROM projects WHERE id = ANY($1)",
        [ids],
      );
      const byId = new Map(rows.map((row) => [row.id, row.p]));
      return ids.map((id) => byId.get(id) ?? -1);
    }

    async function catalogSlugs(query = ""): Promise<string[]> {
      const res = await app.inject({
        method: "GET",
        url: `/v1/public/projects?limit=1000${query}`,
        headers: { ...device },
      });
      expect(res.statusCode, res.payload).toBe(200);
      return (JSON.parse(res.payload) as { data: { slug: string }[] }).data.map(
        (item) => item.slug,
      );
    }

    function problem(res: { payload: string }): {
      errorCode: string;
      errors?: { path: string }[];
    } {
      return JSON.parse(res.payload) as {
        errorCode: string;
        errors?: { path: string }[];
      };
    }

    /** Preview, then confirm exactly what was previewed (012 EARS-13/14). */
    async function move(id: string, transition: "retire" | "restore") {
      const preview = await app.inject({
        method: "GET",
        url: `/v1/admin/projects/${id}/lifecycle-impact?transition=${transition}`,
        headers: { ...device, ...adminHeaders(adminSid) },
      });
      expect(preview.statusCode, preview.payload).toBe(200);
      const { version, impactToken } = JSON.parse(preview.payload) as {
        version: number;
        impactToken: string;
      };
      return app.inject({
        method: "POST",
        url: `/v1/admin/projects/${id}/${transition}`,
        headers: {
          ...device,
          ...adminHeaders(adminSid),
          "content-type": "application/json",
          "idempotency-key": key(),
          "if-match": `W/"${version}"`,
          "lifecycle-impact-token": impactToken,
        },
        payload: {},
      });
    }

    beforeAll(async () => {
      const moduleRef: TestingModule = await Test.createTestingModule({
        imports: [AppModule],
      })
        .overrideProvider(IDP_CLIENT)
        .useValue(fake)
        .overrideProvider(RATE_LIMIT_THRESHOLDS)
        .useValue(RELAXED_RATE_LIMIT)
        .compile();
      app = moduleRef.createNestApplication<NestFastifyApplication>(
        new FastifyAdapter(),
      );
      app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });
      await app.init();
      await app.getHttpAdapter().getInstance().ready();
      pool = app.get<pg.Pool>(DRIZZLE_POOL);
      adminSid = await adminSession();
    });

    afterEach(async () => {
      for (const id of createdProjectIds.splice(0)) {
        await deleteProjectResults(pool, [id]);
        await pool.query("DELETE FROM projects WHERE id = $1", [id]);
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

    it("030 EARS-5: when a platform administrator opens «Порядок показа», the system shall list every non-retired project, drafts included, with the order's ETag", async () => {
      const draft = await insertProject();
      const published = await publicProject();
      const retired = await insertProject({
        status: "retired",
        deleted_at: new Date(),
      });
      const res = await app.inject({
        method: "GET",
        url: "/v1/admin/projects/order",
        headers: { ...device, ...adminHeaders(adminSid) },
      });
      expect(res.statusCode, res.payload).toBe(200);
      expect(res.headers.etag).toMatch(/^W\/"order-[A-Za-z0-9_-]+"$/);
      const body = JSON.parse(res.payload) as { data: OrderItem[] };
      const ids = body.data.map((item) => item.id);
      expect(ids).toContain(draft.id);
      expect(ids).toContain(published.id);
      expect(ids).not.toContain(retired.id);
      expect(body.data.find((item) => item.id === published.id)).toEqual({
        id: published.id,
        slug: published.slug,
        title: expect.any(String) as string,
        status: "published",
        stage: "running",
      });
    });

    it("030 EARS-5: when the administrator saves a new order under the current version, the system shall store it as one write, answer the new order with a new ETag, and the catalog and the Academy home block shall follow the next read", async () => {
      const a = await publicProject();
      const b = await publicProject();
      const c = await publicProject();
      const before = await readOrder();
      const wanted = [c.id, a.id, b.id];
      const next = reorder(before.ids, wanted);

      const res = await saveOrder(next, before.etag);
      expect(res.statusCode, res.payload).toBe(200);
      const saved = JSON.parse(res.payload) as { data: OrderItem[] };
      expect(saved.data.map((item) => item.id)).toEqual(next);
      expect(res.headers.etag).not.toBe(before.etag);
      expect((await readOrder()).etag).toBe(res.headers.etag);

      // One write: every position follows the saved list, 0…n-1.
      expect(await positions(next)).toEqual(next.map((_, index) => index));

      const slugOf = new Map([a, b, c].map((p) => [p.id, p.slug]));
      const wantedSlugs = wanted.map((id) => slugOf.get(id)!);
      expect(relative(await catalogSlugs(), wantedSlugs)).toEqual(wantedSlugs);
      expect(relative(await catalogSlugs("&onHome=true"), wantedSlugs)).toEqual(
        wantedSlugs,
      );
    });

    it("030 EARS-5: when the order changed since it was read, the system shall refuse the save with 412 PRECONDITION_FAILED and change nothing; a save without If-Match is 428", async () => {
      const a = await publicProject();
      const b = await publicProject();
      const stale = await readOrder();

      // Another administrator saves first, swapping the two.
      const first = await saveOrder(
        reorder(stale.ids, relative(stale.ids, [a.id, b.id]).reverse()),
        stale.etag,
      );
      expect(first.statusCode, first.payload).toBe(200);
      const after = await readOrder();

      const res = await saveOrder(stale.ids, stale.etag);
      expect(res.statusCode).toBe(412);
      expect(problem(res).errorCode).toBe("PRECONDITION_FAILED");
      expect(await readOrder()).toEqual(after);

      // A project created since the read makes the read stale too.
      await insertProject();
      const added = await saveOrder(after.ids, after.etag);
      expect(added.statusCode).toBe(412);
      expect(problem(added).errorCode).toBe("PRECONDITION_FAILED");

      const unguarded = await saveOrder(after.ids, null);
      expect(unguarded.statusCode).toBe(428);
      expect(problem(unguarded).errorCode).toBe("PRECONDITION_REQUIRED");
    });

    it("030 EARS-5: when the saved list is not exactly the non-retired projects, the system shall refuse it with a field error on ids and change nothing", async () => {
      await publicProject();
      const current = await readOrder();
      const before = await positions(current.ids);
      for (const ids of [
        current.ids.slice(1),
        [...current.ids, randomUUID()],
        [...current.ids.slice(1), current.ids[0]!, current.ids[0]!],
      ]) {
        const res = await saveOrder(ids, current.etag);
        expect(res.statusCode, res.payload).toBe(400);
        expect(problem(res).errorCode).toBe("VALIDATION_FAILED");
        expect(problem(res).errors?.map((e) => e.path)).toEqual(["ids"]);
      }
      expect(await positions(current.ids)).toEqual(before);
      expect((await readOrder()).etag).toBe(current.etag);
    });

    it("030 EARS-5: when a project is created or restored, the system shall place it last in the order", async () => {
      await publicProject();
      const created = await app.inject({
        method: "POST",
        url: "/v1/admin/projects",
        headers: {
          ...device,
          ...adminHeaders(adminSid),
          "content-type": "application/json",
          "idempotency-key": key(),
        },
        payload: {
          title: `Новый проект ${randomUUID().slice(0, 6)}`,
          stage: "running",
          defaultAudience: "doctors",
        },
      });
      expect(created.statusCode, created.payload).toBe(201);
      const createdId = (JSON.parse(created.payload) as { id: string }).id;
      createdProjectIds.push(createdId);
      expect((await readOrder()).ids.at(-1)).toBe(createdId);

      // A project that was first in the order and is retired and restored
      // comes back last, not in its old place.
      const back = await insertProject();
      const order = await readOrder();
      const moved = await saveOrder(
        [back.id, ...order.ids.filter((id) => id !== back.id)],
        order.etag,
      );
      expect(moved.statusCode, moved.payload).toBe(200);
      expect((await readOrder()).ids[0]).toBe(back.id);
      expect((await move(back.id, "retire")).statusCode).toBe(200);
      expect((await readOrder()).ids).not.toContain(back.id);
      const restored = await move(back.id, "restore");
      expect(restored.statusCode, restored.payload).toBe(200);
      expect((await readOrder()).ids.at(-1)).toBe(back.id);
    });
  },
);
