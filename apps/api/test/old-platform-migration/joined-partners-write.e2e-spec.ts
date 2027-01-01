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
import {
  RAW_EVENT_TABLES,
  RAW_REGISTRATIONS,
} from "../../src/old-platform-migration/events/event-records.js";
import {
  EVENT_TABLES,
  type EventTables,
} from "../../src/old-platform-migration/events/event-tables.js";
import { OldPlatformEventsModule } from "../../src/old-platform-migration/events/events.module.js";
import { OldPlatformEvents } from "../../src/old-platform-migration/events/events.service.js";
import { RAW_FILE_TABLES } from "../../src/old-platform-migration/files/file-columns.js";
import { OldPlatformFilesModule } from "../../src/old-platform-migration/files/files.module.js";
import { OldPlatformFiles } from "../../src/old-platform-migration/files/files.service.js";
import { RAW_PROJECT_TABLES } from "../../src/old-platform-migration/projects/project-records.js";
import { OldPlatformProjectsModule } from "../../src/old-platform-migration/projects/projects.module.js";
import { OldPlatformProjects } from "../../src/old-platform-migration/projects/projects.service.js";
import type { RawTable } from "../../src/old-platform-migration/raw-layer.js";
import {
  FakeObjectStorage,
  OBJECT_STORAGE,
  type ObjectStorage,
} from "../../src/storage/index.js";
import { event as eventRow } from "./events-fixtures.js";
import { dropRawLayer, loadRawLayer } from "./people-fixtures.js";
import {
  id,
  LATER,
  partner as partnerRow,
  partnerLink,
  project as projectRow,
  TYPES,
} from "./projects-fixtures.js";

/**
 * #5331 — one company under two old titles, through the imports of projects,
 * events and files on a real Postgres. The titles are the ones of the list, so
 * a test owns its rows by the `tag` in every source id and address, and the
 * organisations by not having been there before it.
 */
const PREFIX = `cwrite_${process.pid}_`;
/** The partners production publishes, 2027-01-01. */
const PUBLISHED = [
  "BIOTEHNOS",
  "Нижфарм",
  "Dr.Reddy's",
  "BBM.Academy",
  "EGIS",
  "Evexcon",
  "Промомед",
];

const TABLES: Record<string, RawTable> = {};
for (const t of [
  ...Object.values(RAW_PROJECT_TABLES),
  ...Object.values(RAW_EVENT_TABLES),
  ...Object.values(RAW_FILE_TABLES),
  RAW_REGISTRATIONS,
] as RawTable[]) {
  const key = `${t.schema}.${t.table}`;
  TABLES[key] = {
    ...t,
    columns: [...new Set([...(TABLES[key]?.columns ?? []), ...t.columns])],
  };
}

describe.skipIf(!process.env.DATABASE_URL)(
  "#5331 the old partners of one company — writes (e2e)",
  () => {
    const modules: TestingModule[] = [];
    let pool: pg.Pool;
    let projects: OldPlatformProjects;
    let events: OldPlatformEvents;
    let files: OldPlatformFiles;
    let store: FakeObjectStorage;
    let specialty = "";
    let tag = "";
    let before: string[] = [];

    type Cells = Record<string, string>;
    const at = (name: string) => id(`${tag}-${name}`);
    const url = (name: string) => `//cdn.example/${tag}/${name}.png`;
    const partner = (name: string, title: string, over: Cells = {}) =>
      partnerRow(`${tag}-${name}`, title, over);
    const link = (name: string, title: string, type?: string) =>
      partnerLink(`${tag}-${name}`, title, type);
    const list = (...names: string[]) => names.map(at).join(" , ");
    const event = (name: string, ...links: string[]) =>
      eventRow(`${tag}-${name}`, `Эфир ${name} ${tag}`, {
        Slug: `${tag}${name}`,
        main_specialties: `Специальность ${tag}`,
        partners: list(...links),
      });

    /** All titles of the list, four partners production has too, and their links. */
    const sample = () => ({
      "bubble.partnertypes": TYPES.map((r) => ({
        ...r,
        "unique id": `${r["unique id"]}${tag}`,
      })),
      "bubble.partners": [
        partner("v1", "Верваг", { logo: url("v1") }),
        partner("v2", "Верваг Фарма"),
        partner("u1", "Sun Pharma", { description: "Описание" }),
        partner("u2", "Сан фарма", { "Modified Date": LATER }),
        partner("s1", "Stryker", {
          website: "https://own.example.test",
          logo: url("s1"),
        }),
        partner("s2", "Stryker_материалы", {
          website: "https://viewer.example.test",
          logo: url("s2"),
          "Modified Date": LATER,
        }),
        partner("n", "NIZHPHARM", { description: "Старое описание" }),
        partner("b", "BIOTEHNOS"),
        partner("d", "Dr.Reddy's"),
        partner("e", "EGIS"),
        partner("p", "Промомед"),
      ],
      "bubble.partners_projects": [
        link("pl1", "Stryker_материалы", "Материалы Stryker"),
        link("pl2", "Stryker", "Партнер проекта"),
        link("pl3", "Сан фарма"),
        link("l1", "Stryker_материалы", "Материалы Stryker"),
        link("l2", "Stryker", "Партнер проекта"),
        link("l3", "Верваг", "Генеральный партнер"),
        link("l4", "Верваг Фарма"),
        link("l5", "NIZHPHARM"),
        link("l6", "Сан фарма"),
        link("l7", "Sun Pharma"),
      ],
      "bubble.projects": [
        projectRow(`${tag}-j`, `Школа ${tag}`, {
          Slug: `${tag}j`,
          partners: list("pl1", "pl2", "pl3"),
          events: list("a"),
        }),
      ],
      "bubble.events": [
        event("a", "l1", "l2", "l3"),
        event("b", "l4", "l5", "l6"),
        event("c", "l7"),
      ],
    });
    type Row = Record<string, unknown> & { id: string };
    const rowsOf = async (sql: string, values: unknown[]) =>
      (
        await pool.query<{ row: Row }>(
          `SELECT to_jsonb(x) AS row FROM (${sql}) x ORDER BY x.id`,
          values,
        )
      ).rows.map((r) => r.row);
    /** The organisations of the test: title and the rest. */
    const organisations = () =>
      rowsOf(`SELECT * FROM organisations WHERE id <> ALL($1::uuid[])`, [
        before,
      ]);
    const traces = () =>
      rowsOf(`SELECT * FROM migration_crosswalk WHERE source_id LIKE $1`, [
        `%${tag}%`,
      ]);
    const links = (table: string) =>
      rowsOf(
        `SELECT * FROM ${table} WHERE organisation_id <> ALL($1::uuid[])`,
        [before],
      );
    const contents = async () => ({
      organisations: await organisations(),
      traces: await traces(),
      projectLinks: await links("project_organisations"),
      eventLinks: await links("event_organisations"),
    });
    const targetOf = async (name: string) =>
      (await traces()).find((r) => r["source_id"] === at(name))!["target_id"];
    const publish = async (title: string) =>
      (
        await pool.query<{ id: string }>(
          `INSERT INTO organisations (slug, title, description, status, first_published_at)
           VALUES ($1, $2, 'Текст редактора', 'published', now()) RETURNING id`,
          [`o-${randomUUID()}`, title],
        )
      ).rows[0]!.id;
    const options = (dryRun = false) => ({ rawPrefix: PREFIX, dryRun });
    const zero = (writes: object) =>
      expect(Object.values(writes).every((n) => n === 0)).toBe(true);

    beforeAll(async () => {
      const started = async (
        imported: new () => unknown,
        token?: unknown,
        value?: unknown,
      ) => {
        const builder = Test.createTestingModule({ imports: [imported] });
        if (token !== undefined)
          builder.overrideProvider(token).useValue(value);
        const module = await builder.compile();
        modules.push(module);
        return module;
      };
      projects = (await started(OldPlatformProjectsModule)).get(
        OldPlatformProjects,
      );
      const tables: EventTables = { starts: new Map(), recordings: new Map() };
      events = (
        await started(OldPlatformEventsModule, EVENT_TABLES, tables)
      ).get(OldPlatformEvents);
      // The import refuses the fake itself: a run needs a configured store.
      const storage: Partial<ObjectStorage> = {
        put: (input) => store.put(input),
        exists: (key) => store.exists(key),
      };
      files = (
        await started(OldPlatformFilesModule, OBJECT_STORAGE, storage)
      ).get(OldPlatformFiles);
      pool = modules[0]!.get<pg.Pool>(DRIZZLE_POOL);
      specialty = (
        await pool.query<{ id: string }>(
          `SELECT id FROM specialties_minzdrav WHERE NOT is_other ORDER BY code LIMIT 1`,
        )
      ).rows[0]!.id;
    });
    beforeEach(async () => {
      tag = randomUUID().slice(0, 8);
      store = new FakeObjectStorage();
      before = (
        await pool.query<{ id: string }>(`SELECT id FROM organisations`)
      ).rows.map((r) => r.id);
      await pool.query(
        `INSERT INTO value_crosswalk (domain, source_value, normalised_key, target_id, review_status)
         VALUES ('specialty', $1, lower($1), $2, 'auto-applied')`,
        [`Специальность ${tag}`, specialty],
      );
    });
    afterEach(async () => {
      const like = [`%${tag}%`];
      const ownEvents = `(SELECT id FROM events WHERE slug LIKE $1)`;
      for (const table of [
        "event_projects",
        "event_organisations",
        "event_specialties",
      ])
        await pool.query(
          `DELETE FROM ${table} WHERE event_id IN ${ownEvents}`,
          like,
        );
      await pool.query(`DELETE FROM events WHERE slug LIKE $1`, like);
      for (const table of [
        "project_organisations",
        "organisation_role_assignments",
      ])
        await pool.query(
          `DELETE FROM ${table} WHERE organisation_id <> ALL($1::uuid[])`,
          [before],
        );
      await pool.query(`DELETE FROM projects WHERE slug LIKE $1`, [
        `legacy-${tag}%`,
      ]);
      await pool.query(
        `DELETE FROM organisations WHERE id <> ALL($1::uuid[])`,
        [before],
      );
      await pool.query(`DELETE FROM files WHERE source_url LIKE $1`, like);
      await pool.query(
        `DELETE FROM value_crosswalk WHERE source_value LIKE $1`,
        like,
      );
      await pool.query(
        `DELETE FROM migration_crosswalk WHERE source_id LIKE $1`,
        like,
      );
    });
    afterAll(async () => {
      await dropRawLayer(pool, PREFIX);
      for (const module of modules) await module.close();
    });

    it("#5331: beside the partners production publishes each company is one organisation with the links of both titles; a repeat run writes 0", async () => {
      const published = new Map<string, string>();
      for (const title of PUBLISHED) published.set(title, await publish(title));
      const editorial = await organisations();
      await loadRawLayer(pool, PREFIX, sample(), false, TABLES);

      const dry = await projects.run(options(true));
      expect(await organisations()).toEqual(editorial);
      const first = await projects.run(options());
      expect(first).toMatchObject({
        partners: {
          read: 11,
          created: 3,
          sameTitle: 3,
          reused: 5,
          similarTitles: [],
          joined: { partners: 4, notMet: [], twoOrganisations: [] },
        },
        links: { listed: 3, created: 2, sameLink: 1 },
        writes: { organisations: 3, organisationsChanged: 0, links: 2 },
      });
      expect({ ...first, dryRun: true }).toEqual(dry);

      const made = await organisations();
      expect(made.map((o) => o["title"]).sort()).toEqual(
        [...PUBLISHED, "Верваг Фарма", "Sun Pharma", "Stryker"].sort(),
      );
      for (const o of editorial) {
        const now = made.find((x) => x.id === o.id)!;
        for (const field of ["title", "slug", "description", "website_url"])
          expect(now[field]).toEqual(o[field]);
      }
      expect(await targetOf("n")).toBe(published.get("Нижфарм"));
      for (const [one, other] of [
        ["v1", "v2"],
        ["u1", "u2"],
        ["s1", "s2"],
      ])
        expect(await targetOf(one!)).toBe(await targetOf(other!));
      expect(made.find((o) => o["title"] === "Stryker")).toMatchObject({
        website_url: "https://own.example.test",
      });
      const stryker = await targetOf("s1");
      expect(
        (await links("project_organisations")).filter(
          (l) => l["organisation_id"] === stryker,
        ),
      ).toMatchObject([{ note: "Партнер проекта" }]);
      expect(await targetOf("pl1")).toBe(await targetOf("pl2"));

      const dryEvents = await events.run(options(true));
      const firstEvents = await events.run(options());
      expect(firstEvents).toEqual({ ...dryEvents, dryRun: false });
      expect(firstEvents).toMatchObject({
        partners: { bubble: { listed: 7, created: 6, sameLink: 1 } },
        writes: { organisationLinks: 6 },
      });
      const { rows: named } = await pool.query(
        `SELECT right(e.slug, 1) AS event, o.title, l.note, l.is_primary AS primary
           FROM event_organisations l JOIN events e ON e.id = l.event_id
           JOIN organisations o ON o.id = l.organisation_id
          WHERE e.slug LIKE $1 ORDER BY 1, 2`,
        [`legacy-${tag}%`],
      );
      expect(named).toHaveLength(6);
      expect(named).toEqual(
        expect.arrayContaining([
          {
            event: "a",
            title: "Stryker",
            note: "Партнер проекта",
            primary: true,
          },
          { event: "a", title: "Верваг Фарма", note: null, primary: false },
          { event: "b", title: "Верваг Фарма", note: null, primary: true },
          { event: "b", title: "Нижфарм", note: null, primary: false },
          { event: "b", title: "Sun Pharma", note: null, primary: false },
          { event: "c", title: "Sun Pharma", note: null, primary: true },
        ]),
      );
      expect(await targetOf("l1")).toBe(await targetOf("l2"));

      const after = await contents();
      zero((await projects.run(options())).writes);
      zero((await events.run(options())).writes);
      expect(await contents()).toEqual(after);
    });

    it("#5331: the files import takes the logo of the title that stays, and the other's only where there is none", async () => {
      await loadRawLayer(pool, PREFIX, sample(), false, TABLES);
      await projects.run(options());
      const dir = await mkdtemp(join(tmpdir(), "old-files-"));
      try {
        await mkdir(join(dir, "blobs"));
        const lines = ["source_url,status,file,size_bytes,sha256"];
        for (const name of ["v1", "s1", "s2"]) {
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
        const run = () => files.run({ files: dir, ...options() });
        expect((await run()).links.organisations).toMatchObject({
          expected: 2,
          set: 2,
        });
        const { rows } = await pool.query(
          `SELECT o.title, f.source_url AS address
             FROM organisations o JOIN files f ON f.id = o.logo_file_id
            WHERE f.source_url LIKE $1 ORDER BY 1`,
          [`%${tag}%`],
        );
        expect(rows).toEqual([
          { title: "Stryker", address: `https:${url("s1")}` },
          { title: "Верваг Фарма", address: `https:${url("v1")}` },
        ]);
        zero((await run()).writes);
        zero((await projects.run(options())).writes);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    });

    it("#5331: partners an earlier run carried to two organisations stay there, and the report names the entry", async () => {
      const raw = sample();
      const [one, two] = [
        await publish("Stryker"),
        await publish("Stryker_материалы"),
      ];
      for (const [name, target] of [
        ["s1", one],
        ["s2", two],
      ] as const)
        await pool.query(
          `INSERT INTO migration_crosswalk
             (source_system, source_entity, source_id, target_table, target_id,
              source_modified_at, first_run_at, last_run_at)
           VALUES ('bubble', 'partners', $1, 'organisations', $2, NULL, now(), now())`,
          [at(name), target],
        );
      const stored = await organisations();
      await loadRawLayer(
        pool,
        PREFIX,
        { "bubble.partners": raw["bubble.partners"].slice(4, 6) },
        false,
        TABLES,
      );
      const r = await projects.run(options());
      expect(r.partners).toMatchObject({
        carried: 2,
        joined: {
          partners: 0,
          notMet: ["company-1", "company-2", "company-4"],
          twoOrganisations: [
            { entry: "company-3", organisations: [one, two].sort() },
          ],
        },
      });
      expect(r.writes).toMatchObject({ organisations: 0, crosswalk: 0 });
      expect(await organisations()).toEqual(stored);
      expect([await targetOf("s1"), await targetOf("s2")]).toEqual([one, two]);
    });
  },
);
