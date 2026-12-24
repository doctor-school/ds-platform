import { randomUUID } from "node:crypto";
import { VersioningType } from "@nestjs/common";
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { Test, type TestingModule } from "@nestjs/testing";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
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
import { mediaFile } from "../setup/media-files.js";

/**
 * 029 EARS-16 (#4512) — `GET /v1/public/experts` (V-9): the `published` experts
 * of the 012 registry, earliest `first_published_at` first with the slug
 * tie-break, each item exactly the 012 public summary + `initials` +
 * `firstProject`, no auth — and 050 V-3 (#4821): the search, the facet
 * «Проект», the totals and the options of the list contract on real Postgres.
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
        photoKey?: string;
        role?: string;
        credentials?: string;
        family?: string;
        patronymic?: string;
      } = {},
    ): Promise<string> {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO experts
           (slug, given_name, status, first_published_at, deleted_at,
            photo_file_id, professional_role, credentials, bio, family_name, patronymic)
         VALUES ($1, $2, $3::taxonomy_status,
                 CASE WHEN $3::taxonomy_status <> 'draft' THEN $4::timestamptz END,
                 CASE WHEN $3::taxonomy_status = 'retired' THEN now() END,
                 $5, $6, $7, 'Скрытая биография', $8, $9)
         RETURNING id`,
        [
          slug(name),
          name,
          status,
          fields.publishedAt ?? "1901-01-01T00:00:00Z",
          fields.photoKey
            ? await mediaFile(pool, "expert_photo", fields.photoKey)
            : null,
          fields.role ?? null,
          fields.credentials ?? null,
          fields.family ?? "Спискова",
          fields.patronymic ?? null,
        ],
      );
      expertIds.push(rows[0]!.id);
      return rows[0]!.id;
    }

    async function insertPublicProject(
      title: string,
      status: "published" | "draft" = "published",
    ): Promise<{
      id: string;
      slug: string;
    }> {
      const projectSlug = `elp-${title.toLowerCase()}-${tag}`;
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO projects
           (slug, stage, title, description, default_audience, status,
            first_published_at, display_position)
         VALUES ($1, 'running', $2, 'О проекте', 'experts', $3::taxonomy_status,
                 CASE WHEN $3 = 'published' THEN now() END, 0)
         RETURNING id`,
        [projectSlug, `${title} ${tag}`, status],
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

    /** The suite's own items. */
    async function ownItems(): Promise<PublicExpertListItem[]> {
      const { body } = await readPage("?limit=1000");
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
        photoKey: `taxonomy/experts/photos/el-${tag}.webp`,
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
            url: "/v1/public/experts?limit=1000",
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

    it("EARS-16: limit shall default to 24, take 1 to 1000 from the start of the order, and refuse the rest, a cursor included", async () => {
      // One microsecond timestamp for all, so the slug tie-break orders them.
      const names = Array.from(
        { length: 25 },
        (_, i) => `p${String(i).padStart(2, "0")}`,
      );
      for (const name of names) {
        await insertExpert(name, "published", {
          publishedAt: "1899-01-01T00:00:00.123456Z",
        });
      }

      const first = await readPage();
      expect(first.body.data.map((i) => i.slug)).toEqual(
        names.slice(0, 24).map(slug),
      );
      const wider = await readPage("?limit=25");
      expect(wider.body.data.map((i) => i.slug)).toEqual(names.map(slug));
      expect(wider.body.total).toBe(first.body.total);

      for (const query of [
        "limit=0",
        "limit=1001",
        "cursor=abc",
        "project=Not%20A%20Slug",
        "q=%00",
        `q=${"a".repeat(161)}`,
      ]) {
        const res = await app.inject({
          method: "GET",
          url: `/v1/public/experts?${query}`,
        });
        expect(res.statusCode, query).toBe(400);
      }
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

    describe("the list contract", () => {
      // A family name of its own, so a search meets this block's experts only.
      const family = `Щёголева${tag}`;
      const search = (q: string) => `q=${encodeURIComponent(q)}`;
      const names = (body: PublicExpertList) =>
        body.data.map((i) => i.slug.slice("el-".length, -`-${tag}`.length));
      let alpha: { id: string; slug: string };
      let beta: { id: string; slug: string };
      let gamma: { id: string; slug: string };
      let hidden: { id: string; slug: string };

      beforeAll(async () => {
        const at = (day: number) => ({
          publishedAt: `1897-01-0${day}T00:00:00Z`,
        });
        const one = await insertExpert("one", "published", {
          ...at(1),
          family,
          patronymic: "Петровна",
          // First of the list, so the one-record read signs a photo as well.
          photoKey: `taxonomy/experts/photos/one-${tag}.webp`,
        });
        const two = await insertExpert("two", "published", {
          ...at(2),
          family,
          patronymic: "100%_\\",
        });
        const three = await insertExpert("three", "published", {
          ...at(3),
          family,
        });
        await insertExpert("four", "published", { ...at(4), family });
        const draft = await insertExpert("hid", "draft", { family });
        const retired = await insertExpert("ret", "retired", { family });

        alpha = await insertPublicProject("Facetalpha");
        beta = await insertPublicProject("Facetbeta");
        gamma = await insertPublicProject("Facetgamma");
        hidden = await insertPublicProject("Facethidden", "draft");
        await link(alpha.id, one);
        await link(beta.id, one);
        await link(beta.id, two);
        await link(hidden.id, three);
        // Only experts who are not public: no option comes from them.
        await link(gamma.id, draft);
        await link(gamma.id, retired);
      });

      it("050 EARS-5: the search finds every typed word anywhere in the name, in any order, whatever the case, the spaces and ё", async () => {
        const all = ["one", "two", "three", "four"];
        for (const q of [
          family,
          family.toUpperCase(),
          family.replace("ё", "е"),
          family.replace("ё", "е\u0308"),
          family.slice(2),
        ]) {
          expect(names((await readPage(`?${search(q)}`)).body), q).toEqual(all);
        }
        const one = `  петров   ONE\u00a0${family.slice(0, 6)}${family.slice(6)} `;
        expect(names((await readPage(`?${search(one)}`)).body)).toEqual([
          "one",
        ]);
        expect(
          (await readPage(`?${search(`${family} сидоров`)}`)).body.data,
        ).toEqual([]);
        // Only the name is searched, and a column border is no match.
        expect(
          (await readPage(`?${search(`${family}one`)}`)).body.data,
        ).toEqual([]);
      });

      it("050 EARS-5: %, _ and \\ are ordinary characters, and only the first 20 words take part", async () => {
        for (const q of ["100%", "%_", "_\\"]) {
          expect(
            names((await readPage(`?${search(`${family} ${q}`)}`)).body),
            q,
          ).toEqual(["two"]);
        }
        // Alone, each finds only the names that contain it.
        for (const q of ["%", "_", "\\"]) {
          const { data } = (await readPage(`?limit=1000&${search(q)}`)).body;
          expect(
            data.filter((i) => !i.name.includes(q)).map((i) => i.name),
            q,
          ).toEqual([]);
          expect(
            data.map((i) => i.slug),
            q,
          ).toContain(slug("two"));
        }
        expect(
          (await readPage(`?${search(`${family} o_e`)}`)).body.data,
        ).toEqual([]);
        const long = [family, ...Array.from({ length: 19 }, () => "о"), "нет"];
        expect(
          (await readPage(`?${search([family, "нет"].join(" "))}`)).body.total,
        ).toBe(0);
        expect((await readPage(`?${search(long.join(" "))}`)).body.total).toBe(
          4,
        );
      });

      it("050 EARS-6: picked projects widen each other, narrow the search, and the order stays; firstProject is a picked one", async () => {
        const a = (await readPage(`?project=${alpha.slug}`)).body;
        expect(names(a)).toEqual(["one"]);
        const both = (
          await readPage(`?project=${alpha.slug}&project=${beta.slug}`)
        ).body;
        expect(names(both)).toEqual(["one", "two"]);
        expect(both.total).toBe(2);
        expect(both.data[0]!.firstProject?.slug).toBe(alpha.slug);
        const b = (await readPage(`?project=${beta.slug}`)).body;
        expect(names(b)).toEqual(["one", "two"]);
        expect(b.data[0]!.firstProject?.slug).toBe(beta.slug);
        expect(
          names(
            (
              await readPage(
                `?project=${beta.slug}&${search(`${family} петровна`)}`,
              )
            ).body,
          ),
        ).toEqual(["one"]);
      });

      it("050 EARS-10: a value that is no option of the list — unknown, hidden or of hidden records only — is ignored alone", async () => {
        // A photo URL is signed anew by each read; the rest is compared whole.
        const answer = async (query: string) => {
          const { body } = await readPage(query);
          return {
            ...body,
            data: body.data.map((item) => ({ ...item, photoUrl: null })),
          };
        };
        const catalogue = await answer("?limit=1000");
        const searched = await answer(`?${search(family)}`);
        expect(catalogue.data).toHaveLength(catalogue.listTotal);
        for (const value of [`no-such-${tag}`, hidden.slug, gamma.slug]) {
          expect(await answer(`?limit=1000&project=${value}`), value).toEqual(
            catalogue,
          );
          expect(
            await answer(`?${search(family)}&project=${value}`),
            value,
          ).toEqual(searched);
          expect(
            names(
              (
                await readPage(
                  `?${search(family)}&project=${value}&project=${alpha.slug}`,
                )
              ).body,
            ),
            value,
          ).toEqual(["one"]);
        }
      });

      it("050 EARS-19: an option counts under the search and the other facets, stays at 0, and carries no hidden record", async () => {
        const own = (body: PublicExpertList) =>
          body.facets.project.filter((o) => o.label.endsWith(tag));
        const counts = (body: PublicExpertList) =>
          Object.fromEntries(own(body).map((o) => [o.value, o.count]));

        const plain = (await readPage(`?limit=1`)).body;
        expect(counts(plain)).toMatchObject({
          [alpha.slug]: 1,
          [beta.slug]: 2,
        });
        expect(counts(plain)).not.toHaveProperty(hidden.slug);
        expect(counts(plain)).not.toHaveProperty(gamma.slug);
        expect(own(plain).find((o) => o.value === alpha.slug)!.label).toBe(
          `Facetalpha ${tag}`,
        );
        const labels = own(plain).map((o) => o.label);
        expect(labels).toEqual([...labels].sort());

        // Its own facet does not narrow an option; the search does.
        expect(
          counts((await readPage(`?project=${alpha.slug}`)).body),
        ).toMatchObject({ [alpha.slug]: 1, [beta.slug]: 2 });
        const searched = (
          await readPage(`?project=${alpha.slug}&${search(`${family} two`)}`)
        ).body;
        expect(counts(searched)).toMatchObject({
          [alpha.slug]: 0,
          [beta.slug]: 1,
        });
        expect(searched.total).toBe(0);
        expect(searched.data).toEqual([]);
      });

      it("050 EARS-13: listTotal counts every public expert whatever the search and the facets, total only the matches", async () => {
        const count = JSON.parse(
          (
            await app.inject({
              method: "GET",
              url: "/v1/public/experts/count",
            })
          ).payload,
        ) as { count: number };
        for (const [query, total] of [
          ["?limit=1", count.count],
          [`?limit=1&${search(family)}`, 4],
          [`?project=${alpha.slug}`, 1],
          [`?${search(`${family} никого`)}`, 0],
        ] as const) {
          const { body } = await readPage(query);
          expect(body.listTotal, query).toBe(count.count);
          expect(body.total, query).toBe(total);
        }
      });

      it("050 EARS-19: the number of queries does not grow with the records", async () => {
        const spy = vi.spyOn(pool, "query");
        try {
          const read = async (query: string) => {
            spy.mockClear();
            const { body } = await readPage(query);
            return { queries: spy.mock.calls.length, read: body.data.length };
          };
          const one = await read("?limit=1");
          const many = await read("?limit=1000");
          expect(many.read).toBeGreaterThan(20);
          expect(one.queries).toBeGreaterThan(0);
          expect(many.queries).toBe(one.queries);
        } finally {
          spy.mockRestore();
        }
      });
    });
  },
);
