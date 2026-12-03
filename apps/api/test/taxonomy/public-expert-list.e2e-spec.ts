import { randomUUID } from "node:crypto";
import { VersioningType } from "@nestjs/common";
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { Test, type TestingModule } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import {
  PublicExpertListSchema,
  type PublicExpertList,
  type PublicExpertListItem,
} from "@ds/schemas";
import { AppModule } from "../../src/app.module.js";
import { DRIZZLE_POOL } from "../../src/database/database.tokens.js";
import { IDP_CLIENT } from "../../src/auth/idp/idp.types.js";
import { FakeIdpClient } from "../../src/auth/idp/idp.fake.js";
import {
  deleteProjectResults,
  TEST_OUTPUT_KIND_ID,
} from "../setup/project-results.js";

/**
 * 029 EARS-16 (#4512) — `GET /v1/public/experts` (V-9): a cursor page of the
 * `published` experts of the 012 registry, earliest `first_published_at` first
 * with the slug tie-break, each item exactly the 012 public summary +
 * `initials` + `firstProject`, no auth.
 *
 * The suite's experts are published in 1901 so they sort before every other
 * published expert the shared test DB may hold; assertions read only the
 * suite's own rows (filtered by `tag`), so other suites' rows never interfere.
 * Lifecycle states are written as the 012 lifecycle defines them (publish:
 * `published` + `first_published_at`; retire: `retired` + `deleted_at`;
 * content removal: the exact §2.4 removed shape).
 */
describe.skipIf(!process.env.DATABASE_URL)(
  "029 EARS-16 public experts list read (e2e)",
  () => {
    let app: NestFastifyApplication;
    let pool: pg.Pool;
    const tag = randomUUID().slice(0, 8);
    const expertIds: string[] = [];
    const projectIds: string[] = [];

    beforeAll(async () => {
      const moduleRef: TestingModule = await Test.createTestingModule({
        imports: [AppModule],
      })
        .overrideProvider(IDP_CLIENT)
        .useValue(new FakeIdpClient())
        .compile();
      app = moduleRef.createNestApplication<NestFastifyApplication>(
        new FastifyAdapter(),
      );
      app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });
      await app.init();
      await app.getHttpAdapter().getInstance().ready();
      pool = app.get<pg.Pool>(DRIZZLE_POOL);
    });

    afterAll(async () => {
      if (pool) {
        await pool.query(
          "DELETE FROM project_experts WHERE expert_id = ANY($1) OR project_id = ANY($2)",
          [expertIds, projectIds],
        );
        await deleteProjectResults(pool, projectIds);
        await pool.query("DELETE FROM projects WHERE id = ANY($1)", [
          projectIds,
        ]);
        await pool.query("DELETE FROM experts WHERE id = ANY($1)", [expertIds]);
      }
      await app?.close();
    });

    const slug = (name: string) => `el-${name}-${tag}`;

    async function insertExpert(
      name: string,
      status: "draft" | "published" | "retired",
      fields: {
        publishedAt?: string;
        photoRef?: string;
        role?: string;
        credentials?: string;
      } = {},
    ): Promise<string> {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO experts
           (slug, family_name, given_name, status, first_published_at, deleted_at,
            photo_ref, professional_role, credentials, bio)
         VALUES ($1, 'Спискова', $2, $3::taxonomy_status,
                 CASE WHEN $3::taxonomy_status <> 'draft' THEN $4::timestamptz END,
                 CASE WHEN $3::taxonomy_status = 'retired' THEN now() END,
                 $5, $6, $7, 'Скрытая биография')
         RETURNING id`,
        [
          slug(name),
          name,
          status,
          fields.publishedAt ?? "1901-01-01T00:00:00Z",
          fields.photoRef ?? null,
          fields.role ?? null,
          fields.credentials ?? null,
        ],
      );
      expertIds.push(rows[0]!.id);
      return rows[0]!.id;
    }

    async function insertPublicProject(title: string): Promise<{
      id: string;
      slug: string;
    }> {
      const projectSlug = `elp-${title.toLowerCase()}-${tag}`;
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO projects
           (slug, stage, title, description, default_audience, status,
            first_published_at, display_position)
         VALUES ($1, 'running', $2, 'О проекте', 'experts', 'published', now(), 0)
         RETURNING id`,
        [projectSlug, `${title} ${tag}`],
      );
      const id = rows[0]!.id;
      projectIds.push(id);
      // A public project needs ≥1 result (`projectPubliclyVisible`).
      await pool.query(
        `INSERT INTO project_results (project_id, output_kind_id, position, title, description)
         VALUES ($1, $2, 0, 'Итог', 'Описание итога')`,
        [id, TEST_OUTPUT_KIND_ID],
      );
      return { id, slug: projectSlug };
    }

    async function link(projectId: string, expertId: string): Promise<string> {
      const { rows } = await pool.query<{ id: string }>(
        "INSERT INTO project_experts (project_id, expert_id, role, status) VALUES ($1, $2, 'member', 'active') RETURNING id",
        [projectId, expertId],
      );
      return rows[0]!.id;
    }

    async function readPage(query = ""): Promise<{
      body: PublicExpertList;
      headers: Record<string, unknown>;
    }> {
      // No cookie, no header: the read is public.
      const res = await app.inject({
        method: "GET",
        url: `/v1/public/experts${query}`,
      });
      expect(res.statusCode, res.payload).toBe(200);
      return {
        body: PublicExpertListSchema.parse(JSON.parse(res.payload)),
        headers: res.headers,
      };
    }

    /** The suite's own items of the first page (they sort first). */
    async function ownItems(): Promise<PublicExpertListItem[]> {
      const { body } = await readPage("?limit=48");
      return body.data.filter((item) => item.slug.endsWith(`-${tag}`));
    }

    async function reverseReadFirst(
      expertSlug: string,
    ): Promise<{ slug: string; title: string } | null> {
      const res = await app.inject({
        method: "GET",
        url: `/v1/public/experts/${expertSlug}/projects?limit=1`,
      });
      expect(res.statusCode, res.payload).toBe(200);
      const first = (
        JSON.parse(res.payload) as {
          data: { slug: string; title: string }[];
        }
      ).data[0];
      return first ? { slug: first.slug, title: first.title } : null;
    }

    it("EARS-16: the list shall return only published experts, earliest first_published_at first with the slug tie-break, exactly the public summary + initials + firstProject, with no auth", async () => {
      await insertExpert("b", "published", {
        publishedAt: "1901-01-01T00:00:00Z",
        role: "Ведёт школу эндокринолога.",
        credentials: "д.м.н.",
      });
      await insertExpert("a", "published", {
        publishedAt: "1901-01-01T00:00:00Z",
      });
      await insertExpert("c", "published", {
        publishedAt: "1900-06-01T00:00:00Z",
        photoRef: `taxonomy/experts/photos/el-${tag}.webp`,
      });
      await insertExpert("draft", "draft");
      await insertExpert("retired", "retired");
      // §2.4 removed shape: retired, deleted, every descriptive value NULL.
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO experts (slug, status, first_published_at, deleted_at, content_removed_at)
         VALUES ($1, 'retired', '1900-01-01T00:00:00Z', now(), now()) RETURNING id`,
        [slug("removed")],
      );
      expertIds.push(rows[0]!.id);

      const { headers } = await readPage();
      expect(headers["cache-control"]).toBe("public, max-age=30");

      const items = await ownItems();
      expect(items.map((i) => i.slug)).toEqual([
        slug("c"),
        slug("a"),
        slug("b"),
      ]);

      const raw = JSON.parse(
        (
          await app.inject({
            method: "GET",
            url: "/v1/public/experts?limit=48",
          })
        ).payload,
      ) as { data: Record<string, unknown>[] };
      const own = raw.data.filter((i) => String(i.slug).endsWith(`-${tag}`));
      for (const item of own) {
        expect(Object.keys(item).sort()).toEqual(
          [
            "id",
            "slug",
            "name",
            "professionalRole",
            "credentials",
            "affiliation",
            "photoUrl",
            "initials",
            "firstProject",
          ].sort(),
        );
      }
      expect(JSON.stringify(raw)).not.toContain("photoRef");
      expect(JSON.stringify(raw)).not.toContain("Скрытая биография");
      expect(JSON.stringify(raw)).not.toContain(`photos/el-${tag}.webp"`);

      const [c, a, b] = items;
      expect(c!.photoUrl).toEqual(expect.any(String));
      expect(a!.photoUrl).toBeNull();
      expect(a!.name).toBe("Спискова a");
      expect(a!.initials).toBe("СA");
      expect(a!.professionalRole).toBe("");
      expect(a!.credentials).toBe("");
      expect(b!.professionalRole).toBe("Ведёт школу эндокринолога.");
      expect(b!.credentials).toBe("д.м.н.");
      expect(items.every((i) => i.firstProject === null)).toBe(true);
    });

    it("EARS-16: limit shall default to 12 and refuse above 48, and the cursor shall page without gaps or repeats", async () => {
      // 13 published experts on the same microsecond-precision timestamp, so
      // the slug tie-break and the cursor's full precision are both exercised.
      const names = Array.from(
        { length: 13 },
        (_, i) => `p${String(i).padStart(2, "0")}`,
      );
      for (const name of names) {
        await insertExpert(name, "published", {
          publishedAt: "1899-01-01T00:00:00.123456Z",
        });
      }

      const first = await readPage();
      expect(first.body.data).toHaveLength(12);
      expect(first.body.pagination.hasMore).toBe(true);
      expect(first.body.data.map((i) => i.slug)).toEqual(
        names.slice(0, 12).map(slug),
      );

      const tooMany = await app.inject({
        method: "GET",
        url: "/v1/public/experts?limit=49",
      });
      expect(tooMany.statusCode).toBe(400);

      const badCursor = await app.inject({
        method: "GET",
        url: `/v1/public/experts?cursor=${Buffer.from(
          JSON.stringify({ firstPublishedAt: "not-a-time", slug: "x" }),
        ).toString("base64url")}`,
      });
      expect(badCursor.statusCode).toBe(400);

      const walked: string[] = [];
      let cursor: string | null = null;
      do {
        const { body } = await readPage(
          `?limit=5${cursor ? `&cursor=${cursor}` : ""}`,
        );
        walked.push(...body.data.map((i) => i.slug));
        cursor = body.pagination.nextCursor;
        expect(body.pagination.hasMore).toBe(cursor !== null);
      } while (
        cursor &&
        walked.filter((s) => s.endsWith(`-${tag}`)).length < 16
      );
      const ownWalk = walked.filter((s) => s.endsWith(`-${tag}`));
      expect(ownWalk.slice(0, 13)).toEqual(names.map(slug));
      expect(new Set(walked).size).toBe(walked.length);
    });

    it("EARS-16: firstProject shall equal the first item of the reverse read or be null, and a publish, a retire and a link change shall show on the next read", async () => {
      const expert = await insertExpert("linked", "published", {
        publishedAt: "1898-01-01T00:00:00Z",
      });
      const later = await insertExpert("later", "draft", {
        publishedAt: "1898-01-02T00:00:00Z",
      });
      const zeta = await insertPublicProject("Zeta");
      const alpha = await insertPublicProject("Alpha");

      const find = async (name: string) =>
        (await ownItems()).find((i) => i.slug === slug(name));

      expect((await find("linked"))!.firstProject).toBeNull();
      expect(await reverseReadFirst(slug("linked"))).toBeNull();

      // A link change shows on the next read; the first project is the
      // reverse read's first item (alphabetical by title).
      await link(zeta.id, expert);
      expect((await find("linked"))!.firstProject).toEqual({
        slug: zeta.slug,
        title: `Zeta ${tag}`,
      });
      const alphaLink = await link(alpha.id, expert);
      const listed = (await find("linked"))!.firstProject;
      expect(listed).toEqual({ slug: alpha.slug, title: `Alpha ${tag}` });
      expect(listed).toEqual(await reverseReadFirst(slug("linked")));

      // An ended link drops out of both reads alike.
      await pool.query(
        "UPDATE project_experts SET status = 'retired', deleted_at = now() WHERE id = $1",
        [alphaLink],
      );
      expect((await find("linked"))!.firstProject).toEqual(
        await reverseReadFirst(slug("linked")),
      );
      expect((await find("linked"))!.firstProject?.slug).toBe(zeta.slug);

      // A publish shows on the next read.
      expect(await find("later")).toBeUndefined();
      await pool.query(
        "UPDATE experts SET status = 'published', first_published_at = '1898-01-02T00:00:00Z' WHERE id = $1",
        [later],
      );
      expect(await find("later")).toBeDefined();

      // A retire shows on the next read.
      await pool.query(
        "UPDATE experts SET status = 'retired', deleted_at = now() WHERE id = $1",
        [later],
      );
      expect(await find("later")).toBeUndefined();
    });
  },
);
