import "reflect-metadata";

import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  OrganisationAdminDetailSchema,
  OrganisationAdminListSchema,
  ProjectAdminDetailSchema,
  ProjectAdminListSchema,
  ProjectPartnerAdminDetailSchema,
  PublicOrganisationSchema,
  PublicProjectPartnerItemPageSchema,
  PublicProjectSchema,
} from "@ds/schemas";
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

import { AppModule } from "../../src/app.module.js";
import { DRIZZLE_POOL } from "../../src/database/database.tokens.js";
import { RAW_FILE_TABLES } from "../../src/old-platform-migration/files/file-columns.js";
import { OldPlatformFilesModule } from "../../src/old-platform-migration/files/files.module.js";
import { OldPlatformFiles } from "../../src/old-platform-migration/files/files.service.js";
import { RAW_PROJECT_TABLES } from "../../src/old-platform-migration/projects/project-records.js";
import { OldPlatformProjectsModule } from "../../src/old-platform-migration/projects/projects.module.js";
import {
  OldPlatformProjects,
  PROJECTS_COMMAND,
} from "../../src/old-platform-migration/projects/projects.service.js";
import type { RawTable } from "../../src/old-platform-migration/raw-layer.js";
import {
  FakeObjectStorage,
  OBJECT_STORAGE,
  type ObjectStorage,
} from "../../src/storage/index.js";
import { OrganisationsService } from "../../src/taxonomy/organisations.service.js";
import { ProjectPartnersService } from "../../src/taxonomy/project-partners.service.js";
import { ProjectsService } from "../../src/taxonomy/projects.service.js";
import { PublicOrganisationsService } from "../../src/taxonomy/public-organisations.service.js";
import { PublicProjectsService } from "../../src/taxonomy/public-projects.service.js";
import {
  deleteProjectResults,
  seedProjectResult,
} from "../setup/project-results.js";
import { dropRawLayer, loadRawLayer } from "./people-fixtures.js";
import {
  CHANGED_AT,
  CREATED_AT,
  directualProject,
  id,
  LATER,
  LATER_AT,
  partner as partnerRow,
  partnerLink,
  project as projectRow,
  TYPES,
} from "./projects-fixtures.js";

/**
 * #4612 — the import of the old partners and projects writing to a real
 * Postgres. Synthetic raw tables under a per-process prefix; every title and
 * source id of a test holds its `tag`.
 */
const PREFIX = `jwrite_${process.pid}_`;

/** The raw tables of both imports, each once with the columns of both. */
const TABLES: Record<string, RawTable> = {};
for (const t of [
  ...Object.values(RAW_PROJECT_TABLES),
  ...Object.values(RAW_FILE_TABLES),
] as RawTable[]) {
  const key = `${t.schema}.${t.table}`;
  TABLES[key] = {
    ...t,
    columns: [...new Set([...(TABLES[key]?.columns ?? []), ...t.columns])],
  };
}

describe.skipIf(!process.env.DATABASE_URL)(
  "#4612 old-platform projects import — writes (e2e)",
  () => {
    let module: TestingModule;
    let pool: pg.Pool;
    let projects: OldPlatformProjects;
    let tag = "";

    const at = (name: string) => id(`${tag}-${name}`);
    const t = (title: string) => `${title} ${tag}`;
    type Cells = Record<string, string>;
    const partner = (name: string, title: string, over: Cells = {}) =>
      partnerRow(`${tag}-${name}`, t(title), over);
    const project = (name: string, title: string, over: Cells = {}) =>
      projectRow(`${tag}-${name}`, t(title), {
        Slug: `${tag}${name}`,
        ...over,
      });
    const link = (
      name: string,
      title: string,
      type?: string,
      over: Cells = {},
    ) => partnerLink(`${tag}-${name}`, t(title), type, over);

    const load = (raw: {
      partners?: Cells[];
      projects?: Cells[];
      links?: Cells[];
      directual?: Cells[];
    }) =>
      loadRawLayer(
        pool,
        PREFIX,
        {
          "bubble.partners": raw.partners ?? [],
          "bubble.projects": raw.projects ?? [],
          "bubble.partners_projects": raw.links ?? [],
          "bubble.partnertypes": TYPES.map((r) => ({
            ...r,
            "unique id": `${r["unique id"]}${tag}`,
          })),
          "directual.project": raw.directual ?? [],
        },
        false,
        TABLES,
      );
    const run = (dryRun = false) => projects.run({ rawPrefix: PREFIX, dryRun });
    const NOTHING = {
      organisations: 0,
      organisationsChanged: 0,
      investorRoles: 0,
      projects: 0,
      projectsChanged: 0,
      links: 0,
      linksChanged: 0,
      crosswalk: 0,
      crosswalkTouched: 0,
    };

    type Row = Record<string, unknown> & { id: string };
    const rowsOf = async (table: string, where: string) =>
      (
        await pool.query<{ row: Row }>(
          `SELECT to_jsonb(x) AS row FROM ${table} x WHERE ${where} ORDER BY x.created_at DESC, x.id`,
          [`%${tag}%`],
        )
      ).rows.map((r) => r.row);
    const organisationRows = () => rowsOf("organisations", "title ILIKE $1");
    const projectRows = () =>
      rowsOf("projects", "title ILIKE $1 OR slug LIKE $1");
    const linkRows = () =>
      rowsOf(
        "project_organisations",
        "organisation_id IN (SELECT id FROM organisations WHERE title ILIKE $1)",
      );
    const traceRows = async () =>
      (
        await pool.query<Record<string, unknown>>(
          `SELECT * FROM migration_crosswalk WHERE source_id LIKE $1
            ORDER BY source_system, source_entity, source_id`,
          [`%${tag}%`],
        )
      ).rows;
    /** Everything the import can write. */
    const contents = async () => ({
      organisations: await organisationRows(),
      projects: await projectRows(),
      links: await linkRows(),
      traces: await traceRows(),
    });
    const addOrganisation = async (title: string, over: Cells = {}) => {
      const row: Cells = {
        slug: `o-${randomUUID()}`,
        title: t(title),
        ...over,
      };
      const columns = Object.keys(row);
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO organisations (${columns.join(", ")})
         VALUES (${columns.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id`,
        Object.values(row),
      );
      return rows[0]!.id;
    };

    /** Partners of every kind, projects of both systems and their links. */
    const sample = () => ({
      partners: [
        partner("p1", "Ромашка", {
          description: "Описание",
          website: "http://example.test",
        }),
        partner("p2", "РОМАШКА"),
        partner("p3", "Лютик", { website: "нет сайта" }),
      ],
      projects: [
        project("a", "Школа", {
          archive: "да",
          desc: "Текст школы",
          partners: `${at("l1")} , ${at("l2")} , ${at("l3")}`,
        }),
        project("b", "ШКОЛА"),
      ],
      links: [
        link("l1", "Лютик", "Генеральный партнер"),
        link("l2", "ромашка", "Партнер проекта"),
        link("l3", "Лютик", "не подтвержен"),
        link("l4", "Лютик", "Партнер мероприятия"),
      ],
      directual: [
        directualProject(`${tag}-a`, "зеркало"),
        directualProject(`${tag}-d`, t("Лекторий")),
        directualProject(`${tag}-e`, ""),
      ],
    });

    beforeAll(async () => {
      module = await Test.createTestingModule({
        imports: [OldPlatformProjectsModule],
      }).compile();
      pool = module.get<pg.Pool>(DRIZZLE_POOL);
      projects = module.get(OldPlatformProjects);
    });
    beforeEach(() => {
      tag = randomUUID().slice(0, 8);
    });
    afterEach(async () => {
      const like = [`%${tag}%`];
      const organisations = `(SELECT id FROM organisations WHERE title ILIKE $1 OR slug LIKE $1)`;
      for (const p of await projectRows())
        await deleteProjectResults(pool, [p.id]);
      await pool.query(
        `DELETE FROM project_organisations WHERE organisation_id IN ${organisations}`,
        like,
      );
      await pool.query(
        `DELETE FROM organisation_role_assignments WHERE organisation_id IN ${organisations}`,
        like,
      );
      await pool.query(
        `DELETE FROM projects WHERE title ILIKE $1 OR slug LIKE $1`,
        like,
      );
      await pool.query(
        `DELETE FROM organisations WHERE title ILIKE $1 OR slug LIKE $1`,
        like,
      );
      await pool.query(`DELETE FROM files WHERE source_url LIKE $1`, like);
      await pool.query(
        `DELETE FROM migration_crosswalk WHERE source_id LIKE $1`,
        like,
      );
    });
    afterAll(async () => {
      await dropRawLayer(pool, PREFIX);
      await module.close();
    });

    it("#4612: a dry run writes nothing and says what the run then writes; a second run writes nothing", async () => {
      await load(sample());
      const dry = await run(true);
      expect(await contents()).toEqual({
        organisations: [],
        projects: [],
        links: [],
        traces: [],
      });

      const first = await run();
      const untold = (r: typeof first) => ({
        ...r,
        dryRun: true,
        partners: { ...r.partners, similarTitles: [] },
        projects: { ...r.projects, repeatedTitles: [] },
      });
      expect(untold(first)).toEqual(untold(dry));
      expect(first).toMatchObject({
        partners: { read: 3, created: 2, sameTitle: 1 },
        projects: {
          bubble: { read: 2, created: 2 },
          directual: {
            read: 3,
            mirrored: 1,
            created: 1,
            notCarried: { "title-missing": [at("e")] },
          },
          stages: { running: 2, completed: 1 },
        },
        links: { listed: 3, created: 2, partnership: { level: 1, label: 1 } },
        writes: {
          organisations: 2,
          investorRoles: 2,
          projects: 3,
          links: 2,
          crosswalk: 3 + 3 + 2 + 4,
          crosswalkTouched: 0,
        },
      });

      const after = await contents();
      const [school] = after.projects.filter((p) => p["stage"] === "completed");
      expect(school).toMatchObject({
        slug: `legacy-${tag}a`,
        title: t("Школа"),
        description: "Текст школы",
        stage_note: null,
        show_on_home: false,
        default_audience: "doctors",
        status: "draft",
        first_published_at: null,
        cover_file_id: null,
        version: 1,
      });
      expect(new Date(school!["created_at"] as string)).toEqual(CREATED_AT);
      expect(new Date(school!["updated_at"] as string)).toEqual(CHANGED_AT);
      expect(first.projects.repeatedTitles).toEqual([
        ["a", "b"].map((name) => ({
          source: at(name),
          project: after.projects.find(
            (p) => p["slug"] === `legacy-${tag}${name}`,
          )!.id,
        })),
      ]);
      const [daisy] = after.organisations.filter((o) => o["description"]);
      expect(daisy).toMatchObject({
        title: t("Ромашка"),
        description: "Описание",
        website_url: "https://example.test",
        status: "draft",
        version: 1,
      });
      expect(
        after.links.map((l) => [l["is_primary"], l["note"]]).sort(),
      ).toEqual([
        [false, "Партнер проекта"],
        [true, null],
      ]);
      for (const l of after.links)
        expect(l).toMatchObject({ project_id: school!.id, status: "active" });
      expect(
        after.traces.map((r) => [
          r["source_system"],
          r["source_entity"],
          r["target_table"],
        ]),
      ).toEqual([
        ...Array(3).fill(["bubble", "partners", "organisations"]),
        ...Array(2).fill([
          "bubble",
          "partners_projects",
          "project_organisations",
        ]),
        ...Array(4).fill(["bubble", "partnertypes", "partnership_levels"]),
        ...Array(2).fill(["bubble", "projects", "projects"]),
        ["directual", "project", "projects"],
      ]);
      // The ledger names the import.
      const { rows: ledger } = await pool.query<{ source: string }>(
        `SELECT DISTINCT metadata->>'source' AS source FROM audit_ledger
          WHERE event_type = 'data.projects.insert' AND metadata->'pk'->>'id' = $1`,
        [school!.id],
      );
      expect(ledger).toEqual([{ source: "migration" }]);

      const again = await run();
      expect(again.writes).toEqual(NOTHING);
      expect(again.partners).toMatchObject({ created: 0, carried: 3 });
      expect(again.links).toMatchObject({ listed: 3, created: 0, carried: 2 });
      expect(await contents()).toEqual(after);
    });

    it("#4612: a changed source reaches the drafts, an editor's change and a published row stay", async () => {
      const raw = sample();
      await load(raw);
      await run();
      const before = await contents();
      const school = before.projects.find((p) => p["stage"] === "completed")!;
      const lecture = before.projects.find(
        (p) => p["title"] === t("Лекторий"),
      )!;
      const daisy = before.organisations.find((o) => o["description"])!;
      const buttercup = before.organisations.find((o) => !o["description"])!;
      await pool.query(
        `UPDATE projects SET title = $2, version = version + 1 WHERE id = $1`,
        [school.id, t("Правка редактора")],
      );
      await pool.query(
        `UPDATE organisations SET status = 'published', first_published_at = now(),
                version = version + 1 WHERE id = $1`,
        [daisy.id],
      );
      const edited = await contents();
      expect((await run()).writes).toEqual(NOTHING);
      expect(await contents()).toEqual(edited);

      const changed = { "Modified Date": LATER };
      await load({
        ...raw,
        partners: [
          { ...raw.partners[0]!, description: "Новое", ...changed },
          raw.partners[1]!,
          { ...raw.partners[2]!, description: "Новый цветок", ...changed },
        ],
        projects: [
          {
            ...raw.projects[0]!,
            title: t("Из источника"),
            desc: "Новый текст",
            archive: "нет",
            ...changed,
          },
          raw.projects[1]!,
        ],
        links: [
          { ...raw.links[0]!, type: "Стратегический партнер", ...changed },
          ...raw.links.slice(1),
        ],
      });
      const r = await run();
      expect(r.writes).toEqual({
        ...NOTHING,
        organisationsChanged: 1,
        projectsChanged: 1,
        linksChanged: 1,
        crosswalkTouched: 4,
      });
      expect(r.kept).toEqual([
        { target: "organisations", id: daisy.id, fields: ["description"] },
        { target: "projects", id: school.id, fields: ["title"] },
      ]);
      const after = await contents();
      const now = (rows: Row[], key: string) => rows.find((x) => x.id === key)!;
      expect(now(after.projects, school.id)).toMatchObject({
        title: t("Правка редактора"),
        description: "Новый текст",
        stage: "running",
        version: 3,
      });
      expect(now(after.projects, lecture.id)).toEqual(lecture);
      expect(now(after.organisations, daisy.id)).toEqual(
        now(edited.organisations, daisy.id),
      );
      expect(now(after.organisations, buttercup.id)).toMatchObject({
        description: "Новый цветок",
        version: 2,
      });
      const { rows: levels } = await pool.query<{ slug: string }>(
        `SELECT v.slug FROM project_organisations l
           JOIN partnership_levels v ON v.id = l.partnership_level_id
          WHERE l.organisation_id = $1`,
        [buttercup.id],
      );
      expect(levels).toEqual([{ slug: "strategic" }]);
      expect(
        after.traces.filter(
          (x) =>
            (x["source_modified_at"] as Date | null)?.getTime() ===
            LATER_AT.getTime(),
        ),
      ).toHaveLength(4);
      expect((await run()).writes).toEqual(NOTHING);

      // The import's own change is no editor's change.
      await load({
        ...raw,
        partners: [
          ...raw.partners.slice(0, 2),
          {
            ...raw.partners[2]!,
            description: "Третий текст",
            "Modified Date": "Jun 1, 2024 12:30 pm",
          },
        ],
      });
      await run();
      expect(now(await organisationRows(), buttercup.id)).toMatchObject({
        description: "Третий текст",
        version: 3,
      });
    });

    it("#4612: an organisation already in DS is not doubled: a published one keeps its texts and gets the investor role beside its own", async () => {
      const raw = sample();
      await load(raw);
      const published = await addOrganisation("РоМашка", {
        status: "published",
        first_published_at: "2026-01-15T00:00:00Z",
      });
      await pool.query(
        `INSERT INTO organisation_role_assignments (organisation_id, role_id)
         SELECT $1, id FROM organisation_roles WHERE slug = 'clinical-base'`,
        [published],
      );
      const r = await run();
      expect(r.partners).toMatchObject({
        created: 1,
        reused: 1,
        sameTitle: 1,
        reusedOrganisations: [published],
      });
      expect(await organisationRows()).toHaveLength(2);
      const { rows } = await pool.query(
        `SELECT o.title, o.description, o.website_url, o.status, o.version,
                array_agg(r.slug ORDER BY r.slug) AS roles
           FROM organisations o
           JOIN organisation_role_assignments a ON a.organisation_id = o.id
           JOIN organisation_roles r ON r.id = a.role_id
          WHERE o.id = $1 GROUP BY o.id`,
        [published],
      );
      expect(rows).toEqual([
        {
          title: t("РоМашка"),
          description: null,
          website_url: null,
          status: "published",
          version: 2,
          roles: ["clinical-base", "investor"],
        },
      ]);
      const traces = (await traceRows()).filter(
        (x) => x["target_id"] === published,
      );
      expect(traces.map((x) => x["source_id"])).toEqual([at("p1"), at("p2")]);
      expect((await run()).writes).toEqual(NOTHING);
    });

    it("#4612: an organisation an editor merged into another and retired gets no new link and no double", async () => {
      const raw = sample();
      await load({ ...raw, projects: [raw.projects[1]!], links: [] });
      await run();
      const daisy = (await organisationRows()).find((o) => o["description"])!;
      await pool.query(
        `UPDATE organisations SET status = 'retired', deleted_at = now(),
                version = version + 1 WHERE id = $1`,
        [daisy.id],
      );
      await load(raw);
      const r = await run();
      expect(r.links).toMatchObject({
        created: 1,
        notCarried: {
          "organisation-retired": [{ project: at("a"), link: at("l2") }],
        },
      });
      expect(r.writes).toMatchObject({ organisations: 0, investorRoles: 0 });
      expect(await organisationRows()).toHaveLength(2);
    });

    it("#4612: a run that fails after its first writes leaves nothing", async () => {
      const raw = sample();
      await load(raw);
      // A crosswalk row of another table under the id of a listed link: the
      // link cannot get its own, and the run ends whole or not at all.
      await pool.query(
        `INSERT INTO migration_crosswalk
           (source_system, source_entity, source_id, target_table, target_id, first_run_at, last_run_at)
         VALUES ('bubble', 'partners_projects', $1, 'event_organisations', $2, now(), now())`,
        [at("l1"), randomUUID()],
      );
      await expect(run()).rejects.toThrow();
      expect(await projectRows()).toEqual([]);
      expect(await organisationRows()).toEqual([]);
    });

    it("#4612: a missing raw column, a lost row of an earlier run and a second run at the same time are refused, and nothing is written", async () => {
      await load(sample());
      const holder = await pool.connect();
      try {
        await holder.query("BEGIN");
        await holder.query(
          `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`,
          [PROJECTS_COMMAND],
        );
        await expect(run()).rejects.toThrow(/another run/);
      } finally {
        await holder.query("ROLLBACK");
        holder.release();
      }
      await pool.query(
        `INSERT INTO migration_crosswalk
           (source_system, source_entity, source_id, target_table, target_id, first_run_at, last_run_at)
         VALUES ('bubble', 'projects', $1, 'projects', $2, now(), now())`,
        [at("a"), randomUUID()],
      );
      await expect(run()).rejects.toThrow(
        /1 crosswalk row.*no row of projects/,
      );
      await pool.query(
        `ALTER TABLE "${PREFIX}bubble".projects DROP COLUMN archive`,
      );
      await expect(run()).rejects.toThrow(/raw_bubble\.projects\.archive/);
      expect(await projectRows()).toEqual([]);
      expect(await organisationRows()).toEqual([]);
    });

    it("#4612: the files import run after it sets the logo and the cover of the imported rows", async () => {
      const raw = sample();
      const url = (name: string) => `//cdn.example/${tag}/${name}.png`;
      await load({
        ...raw,
        partners: [
          { ...raw.partners[0]!, logo: url("logo") },
          ...raw.partners.slice(1),
        ],
        projects: [
          { ...raw.projects[0]!, cover: url("cover") },
          raw.projects[1]!,
        ],
      });
      await run();

      // The import refuses the fake itself: a run needs a configured store.
      const store = new FakeObjectStorage();
      const storage: Partial<ObjectStorage> = {
        put: (input) => store.put(input),
        exists: (key) => store.exists(key),
      };
      const dir = await mkdtemp(join(tmpdir(), "old-files-"));
      const files = await Test.createTestingModule({
        imports: [OldPlatformFilesModule],
      })
        .overrideProvider(OBJECT_STORAGE)
        .useValue(storage)
        .compile();
      try {
        await mkdir(join(dir, "blobs"));
        const lines = ["source_url,status,file,size_bytes,sha256"];
        for (const name of ["logo", "cover"]) {
          const sha = (b: Buffer | string) =>
            createHash("sha256").update(b).digest("hex");
          const body = await sharp({
            create: {
              width: 24,
              height: 16,
              channels: 3,
              background: `#${sha(tag + name).slice(0, 6)}`,
            },
          })
            .png()
            .toBuffer();
          await writeFile(join(dir, "blobs", `${name}.bin`), body);
          lines.push(
            `https:${url(name)},ok,blobs/${name}.bin,${body.length},${sha(body)}`,
          );
        }
        await writeFile(join(dir, "files-manifest.csv"), lines.join("\n"));
        const r = await files
          .get(OldPlatformFiles)
          .run({ files: dir, rawPrefix: PREFIX, dryRun: false });
        expect(r.links).toMatchObject({
          organisations: { expected: 1, set: 1 },
          projects: { expected: 1, set: 1 },
        });
      } finally {
        await files.close();
        await rm(dir, { recursive: true, force: true });
      }
      const { rows } = await pool.query(
        `SELECT 'organisations' AS owner, o.title, f.source_url AS address
           FROM organisations o JOIN files f ON f.id = o.logo_file_id WHERE o.title LIKE $1
         UNION ALL
         SELECT 'projects', p.title, f.source_url
           FROM projects p JOIN files f ON f.id = p.cover_file_id WHERE p.title LIKE $1
          ORDER BY 1`,
        [`%${tag}%`],
      );
      expect(rows).toEqual([
        {
          owner: "organisations",
          title: t("Ромашка"),
          address: `https:${url("logo")}`,
        },
        {
          owner: "projects",
          title: t("Школа"),
          address: `https:${url("cover")}`,
        },
      ]);
      // A picture of the files import is no editor's change.
      expect((await run()).writes).toEqual(NOTHING);
    });

    describe.skipIf(!process.env.IDP_ISSUER)("the read contracts", () => {
      let app: TestingModule;
      beforeAll(async () => {
        app = await Test.createTestingModule({
          imports: [AppModule],
        }).compile();
      });
      afterAll(() => app?.close());

      it("#4612: every written row passes the admin reads, and the public ones once it is published", async () => {
        await load(sample());
        await run();
        const get = <T>(service: new (...args: never[]) => T) =>
          app.get<T>(service, { strict: false });
        const query = {
          page: 1,
          pageSize: 100,
          q: tag,
          includeRetired: false,
        };
        const own = await contents();
        const organisations = OrganisationAdminListSchema.strict().parse(
          await get(OrganisationsService).list(query as never),
        );
        expect(organisations.total).toBe(2);
        const listed = ProjectAdminListSchema.strict().parse(
          await get(ProjectsService).list(query as never),
        );
        expect(listed.total).toBe(3);
        for (const o of own.organisations)
          expect(
            OrganisationAdminDetailSchema.strict()
              .parse((await get(OrganisationsService).detail(o.id)).detail)
              .roles.map((r) => r.title),
          ).toEqual(["Инвестор"]);
        for (const p of own.projects)
          ProjectAdminDetailSchema.strict().parse(
            (await get(ProjectsService).detail(p.id)).detail,
          );
        for (const l of own.links)
          ProjectPartnerAdminDetailSchema.strict().parse(
            (await get(ProjectPartnersService).detail(l.id)).detail,
          );

        for (const table of ["organisations", "projects"])
          await pool.query(
            `UPDATE ${table} SET status = 'published', first_published_at = now()
              WHERE title ILIKE $1`,
            [`%${tag}%`],
          );
        for (const p of own.projects) await seedProjectResult(pool, p.id);
        for (const o of own.organisations)
          PublicOrganisationSchema.parse(
            await get(PublicOrganisationsService).organisation(
              o["slug"] as string,
            ),
          );
        for (const p of own.projects) {
          const slug = p["slug"] as string;
          const page = PublicProjectSchema.parse(
            await get(PublicProjectsService).project({ slug }),
          );
          const partners = PublicProjectPartnerItemPageSchema.parse(
            await get(ProjectPartnersService).publicPartnersForProject(
              { slug },
              { limit: 50 },
            ),
          );
          const expected = p["stage"] === "completed" ? 2 : 0;
          expect(page.organisations).toHaveLength(expected);
          expect(partners.data).toHaveLength(expected);
        }
      });
    });
  },
);
