import "reflect-metadata";

import { randomUUID } from "node:crypto";

import {
  EventAdminDetailSchema,
  EventExpertAdminDetailSchema,
  EventProgrammeSchema,
  ProjectExpertAdminDetailSchema,
  ProjectAdminDetailSchema,
  RecordingAdminListSchema,
  UpdateEventExpertRequestSchema,
  UpdateEventRequestSchema,
} from "@ds/schemas";
import { Test, type TestingModule } from "@nestjs/testing";
import type pg from "pg";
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
import { EventProgrammeService } from "../../src/events/event-programme.service.js";
import { EventsService } from "../../src/events/events.service.js";
import {
  RAW_EVENT_TABLES,
  RAW_REGISTRATIONS,
} from "../../src/old-platform-migration/events/event-records.js";
import {
  EVENT_TABLES,
  PLACE_OFFSETS,
  videoFingerprint,
  type EventTables,
} from "../../src/old-platform-migration/events/event-tables.js";
import { OldPlatformEventsModule } from "../../src/old-platform-migration/events/events.module.js";
import { OldPlatformEvents } from "../../src/old-platform-migration/events/events.service.js";
import { RAW_PROGRAMME_TABLES } from "../../src/old-platform-migration/programmes/programme-records.js";
import { OldPlatformProgrammesModule } from "../../src/old-platform-migration/programmes/programmes.module.js";
import {
  OldPlatformProgrammes,
  PROGRAMMES_COMMAND,
} from "../../src/old-platform-migration/programmes/programmes.service.js";
import { RAW_PROJECT_TABLES } from "../../src/old-platform-migration/projects/project-records.js";
import { OldPlatformProjectsModule } from "../../src/old-platform-migration/projects/projects.module.js";
import { OldPlatformProjects } from "../../src/old-platform-migration/projects/projects.service.js";
import type { RawTable } from "../../src/old-platform-migration/raw-layer.js";
import { RAW_SPEAKER_TABLES } from "../../src/old-platform-migration/speakers/speaker-records.js";
import { RecordingsService } from "../../src/recordings/recordings.service.js";
import { EventExpertsService } from "../../src/taxonomy/event-experts.service.js";
import { ProjectExpertsService } from "../../src/taxonomy/project-experts.service.js";
import { ProjectsService } from "../../src/taxonomy/projects.service.js";
import { event as eventRow, YOUTUBE } from "./events-fixtures.js";
import { dropRawLayer, loadRawLayer } from "./people-fixtures.js";
import {
  bubbleUser,
  directualPerson,
  oldPerson,
  programmeFile,
  section,
  speaker,
  talk,
} from "./programmes-fixtures.js";
import {
  CHANGED,
  CREATED,
  CREATED_AT,
  id,
  LATER,
  partner as partnerRow,
  project as projectRow,
  TYPES,
} from "./projects-fixtures.js";

/**
 * #4612 — the import of the old programmes writing to a real Postgres, after the
 * imports of the projects and the events. The accounts, experts and files are
 * inserted as their own imports leave them. Every source id holds the `tag`.
 */
const PREFIX = `pwrite_${process.pid}_`;
const TABLES: Record<string, RawTable> = {};
for (const t of [
  ...Object.values(RAW_PROJECT_TABLES),
  ...Object.values(RAW_EVENT_TABLES),
  ...Object.values(RAW_PROGRAMME_TABLES),
  ...Object.values(RAW_SPEAKER_TABLES),
  RAW_REGISTRATIONS,
] as RawTable[]) {
  const key = `${t.schema}.${t.table}`;
  TABLES[key] = {
    ...t,
    columns: [...new Set([...(TABLES[key]?.columns ?? []), ...t.columns])],
  };
}
const LEAD = "Научный руководитель проекта";
const PLACE = 7 * 60;

describe.skipIf(!process.env.DATABASE_URL)(
  "#4612 old-platform programmes import — writes (e2e)",
  () => {
    const modules: TestingModule[] = [];
    let pool: pg.Pool;
    let projects: OldPlatformProjects;
    let events: OldPlatformEvents;
    let programmes: OldPlatformProgrammes;
    const starts = new Map<string, Date>();
    const recordings: Map<
      string,
      { durationSec: number; playable: boolean; video: string }
    > = new Map();
    const offsets = new Map<string, number>();
    let tag = "";

    type Cells = Record<string, string>;
    const at = (name: string) => id(`${tag}-${name}`);
    const named = (name: string) => `${tag}-${name}`;
    const t = (title: string) => `${title} ${tag}`;
    const list = (...names: string[]) => names.map(at).join(" , ");
    const mail = (name: string) => `${named(name)}@example.test`;
    const url = (name: string) => `https://cdn.test/${tag}/${name}`;

    const event = (name: string, over: Cells = {}) =>
      eventRow(named(name), t(`Эфир ${name}`), {
        Slug: `${tag}${name}`,
        main_specialties: t("Первая"),
        report_videos: YOUTUBE,
        ...over,
      });
    const day = (name: string, date: string, ...sections: string[]) => ({
      "unique id": at(name),
      date,
      blocks: list(...sections),
      "Creation Date": CREATED,
      "Modified Date": CHANGED,
    });
    /** «a»: a broadcast with everything; «b»: a congress at +07 with an old programme. */
    const sample = () => ({
      "bubble.partnertypes": TYPES.map((r) => ({
        ...r,
        "unique id": `${r["unique id"]}${tag}`,
      })),
      "bubble.partners": [partnerRow(named("o1"), t("Ромашка"))],
      "bubble.projects": [
        projectRow(named("j"), t("Школа"), {
          Slug: `${tag}j`,
          events: at("a"),
          speakers: at("p4"),
        }),
      ],
      "bubble.events": [
        event("a", {
          speakers: list("p2", "p1"),
          eventProgramFiless: at("f1"),
          program_file: url("older.pdf"),
          report_photos: `${url("p1.webp")} , ${url("p2.heic")}`,
          place_image: url("p1.webp"),
        }),
        event("b", {
          format: "Офлайн",
          offline_format_types: "Клуб",
          report_videos: "",
          time_blocks: list("d1", "d2"),
        }),
      ],
      "bubble.event_people": [
        oldPerson(named("p1"), {
          event: at("a"),
          role: LEAD,
          "speaker (suppler)": at("s1"),
        }),
        oldPerson(named("p2"), {
          event: at("a"),
          role: "Модератор",
          "speaker (suppler)": at("s2"),
        }),
        oldPerson(named("p3"), {
          event: at("a"),
          "speaker (suppler)": at("s1"),
        }),
        oldPerson(named("p4"), {
          project: t("Школа"),
          "speaker (suppler)": at("s2"),
        }),
      ],
      "directual.event_people": [
        directualPerson(named("p5"), { event: at("b"), user: mail("u1") }),
      ],
      "bubble.time_blocks": [
        day("d1", "Sep 1, 2024 4:00 am", "s1"),
        day("d2", "Sep 2, 2024 4:00 am"),
      ],
      "bubble.blocks": [
        section(named("s1"), {
          date: "Jan 1, 0001 12:30 pm",
          programs: list("t1", "t2"),
          moderators: `${mail("u3")} , ${mail("U1")}`,
        }),
      ],
      "bubble.programms": [
        talk(named("t1"), {
          start: "Jan 1, 2024 12:30 pm",
          end: "Jan 1, 2024 1:00 pm",
          partners: t("Ромашка"),
          speakers: mail("u3"),
        }),
        talk(named("t2"), { userSpeakers: at("p2") }),
      ],
      "bubble.eventprogramfiles": [
        programmeFile(named("f1"), { event: at("a"), file: url("new.pdf") }),
      ],
      "bubble.speakers": [
        speaker(named("s1"), mail("u1")),
        speaker(named("s2"), mail("u2")),
      ],
      "bubble.users": ["u1", "u2", "u3"].map((u) => bubbleUser(named(u))),
    });
    type Sample = ReturnType<typeof sample>;
    const load = (raw: Partial<Sample>) =>
      loadRawLayer(pool, PREFIX, raw, false, TABLES);
    const run = (dryRun = false) =>
      programmes.run({ rawPrefix: PREFIX, dryRun });

    const trace = (
      entity: string,
      source: string,
      table: string,
      target: string,
    ) =>
      pool.query(
        `INSERT INTO migration_crosswalk (source_system, source_entity, source_id, target_table,
                                          target_id, first_run_at, last_run_at)
         VALUES ('bubble', $1, $2, $3, $4, now(), now())`,
        [entity, source, table, target],
      );
    const insert = async (text: string, values: unknown[]) =>
      (await pool.query<{ id: string }>(`${text} RETURNING id`, values))
        .rows[0]!.id;
    let users: Record<string, string> = {};
    let experts: Record<string, string> = {};
    let files: Record<string, string> = {};
    /** What the earlier imports leave. */
    const prepare = async (raw: Partial<Sample> = sample()) => {
      users = {};
      experts = {};
      files = {};
      for (const u of ["u1", "u2", "u3"]) {
        users[u] = await insert(
          `INSERT INTO users (zitadel_sub, email, surname, first_name) VALUES ('sub-' || $1::text, $1::text, $2, 'Анна')`,
          [mail(u), `Фамилия-${named(u)}`],
        );
        await trace("users", at(u), "users", users[u]);
      }
      for (const [name, status] of [
        ["s1", "published"],
        ["s2", "draft"],
      ] as const) {
        experts[name] = await insert(
          `INSERT INTO experts (slug, family_name, given_name, credentials, status, first_published_at, user_id)
           VALUES ($1, $2, 'Иван', 'к. м. н.', $3::taxonomy_status, now(), $4)`,
          [
            `x-${tag}-${name}`,
            t("Эксперт"),
            status,
            name === "s1" ? users["u1"] : null,
          ],
        );
        await trace("speakers", at(name), "experts", experts[name]);
      }
      for (const [name, kind, mime] of [
        ["new.pdf", "programme_file", "application/pdf"],
        ["older.pdf", "programme_file", "application/pdf"],
        ["p1.webp", "poster", "image/webp"],
        ["p2.heic", "event_photo", "image/heic"],
      ] as const) {
        files[name] = await insert(
          `INSERT INTO files (storage_key, kind, mime_type) VALUES ($1, $2::file_kind, $3)`,
          [`old-platform/${tag}-${name}`, kind, mime],
        );
        await trace("files", url(name), "files", files[name]);
      }
      await load(raw);
      await projects.run({ rawPrefix: PREFIX, dryRun: false });
      await events.run({ rawPrefix: PREFIX, dryRun: false });
    };

    type Row = Record<string, unknown> & { id: string };
    const rowsOf = async (table: string, where: string, order = "id") =>
      (
        await pool.query<{ row: Row }>(
          `SELECT to_jsonb(x) AS row FROM ${table} x WHERE ${where} ORDER BY ${order}`,
          [`%${tag}%`],
        )
      ).rows.map((r) => r.row);
    const EVENTS = `SELECT id FROM events WHERE slug LIKE $1`;
    const DAYS = `SELECT id FROM programme_days WHERE event_id IN (${EVENTS})`;
    const SECTIONS = `SELECT id FROM programme_sections WHERE day_id IN (${DAYS})`;
    const TALKS = `SELECT id FROM programme_talks WHERE section_id IN (${SECTIONS})`;
    const contents = async () => ({
      events: await rowsOf("events", `id IN (${EVENTS})`, "slug"),
      people: await rowsOf(
        "event_experts",
        `event_id IN (${EVENTS})`,
        "position",
      ),
      projectPeople: await rowsOf(
        "project_experts",
        `project_id IN (SELECT id FROM projects WHERE title LIKE $1)`,
      ),
      days: await rowsOf(
        "programme_days",
        `event_id IN (${EVENTS})`,
        "position",
      ),
      sections: await rowsOf("programme_sections", `day_id IN (${DAYS})`),
      talks: await rowsOf(
        "programme_talks",
        `section_id IN (${SECTIONS})`,
        "position",
      ),
      moderators: await rowsOf(
        "programme_section_moderators",
        `section_id IN (${SECTIONS})`,
        "position",
      ),
      speakers: await rowsOf(
        "programme_talk_speakers",
        `talk_id IN (${TALKS})`,
      ),
      files: await rowsOf(
        "event_programme_files",
        `event_id IN (${EVENTS})`,
        "position",
      ),
      photos: await rowsOf(
        "event_photos",
        `event_id IN (${EVENTS})`,
        "position",
      ),
      recordings: await rowsOf("event_recordings", `event_id IN (${EVENTS})`),
      experts: await rowsOf("experts", `family_name LIKE $1`, "slug"),
      traces: await rowsOf(
        "migration_crosswalk",
        "source_id LIKE $1",
        "source_id",
      ),
    });
    const zero = (writes: object) =>
      expect(new Set(Object.values(writes))).toEqual(new Set([0]));

    beforeAll(async () => {
      const open = async <T>(
        root: new () => object,
        service: new (...args: never[]) => T,
        token?: symbol,
        value?: unknown,
      ) => {
        const builder = Test.createTestingModule({ imports: [root] });
        if (token) builder.overrideProvider(token).useValue(value);
        const module = await builder.compile();
        modules.push(module);
        return module.get<T>(service);
      };
      projects = await open(OldPlatformProjectsModule, OldPlatformProjects);
      const tables: EventTables = { starts, recordings };
      events = await open(
        OldPlatformEventsModule,
        OldPlatformEvents,
        EVENT_TABLES,
        tables,
      );
      programmes = await open(
        OldPlatformProgrammesModule,
        OldPlatformProgrammes,
        PLACE_OFFSETS,
        offsets,
      );
      pool = modules[0]!.get<pg.Pool>(DRIZZLE_POOL);
    });
    beforeEach(async () => {
      tag = randomUUID().slice(0, 8);
      recordings.clear();
      recordings.set(at("a"), {
        durationSec: 5400,
        playable: true,
        video: videoFingerprint("youtube", YOUTUBE),
      });
      starts.clear();
      starts.set(at("b"), new Date("2025-10-07T08:30:00+07:00"));
      offsets.clear();
      offsets.set(at("b"), PLACE);
      await pool.query(
        `INSERT INTO value_crosswalk (domain, source_value, normalised_key, target_id, review_status)
         SELECT 'specialty', $1, lower($1), id, 'auto-applied'
           FROM specialties_minzdrav WHERE NOT is_other ORDER BY code LIMIT 1`,
        [t("Первая")],
      );
    });
    afterEach(async () => {
      const like = [`%${tag}%`];
      for (const [table, where] of [
        ["programme_talk_speakers", `talk_id IN (${TALKS})`],
        ["programme_section_moderators", `section_id IN (${SECTIONS})`],
        ["programme_talks", `section_id IN (${SECTIONS})`],
        ["programme_sections", `day_id IN (${DAYS})`],
        ["programme_days", `event_id IN (${EVENTS})`],
        ...[
          "event_programme_files",
          "event_photos",
          "event_experts",
          "event_recordings",
          "event_projects",
          "event_specialties",
        ].map((x) => [x, `event_id IN (${EVENTS})`]),
        ["events", "slug LIKE $1"],
        [
          "project_experts",
          "project_id IN (SELECT id FROM projects WHERE title LIKE $1)",
        ],
        ["projects", "title LIKE $1"],
        ["files", "storage_key LIKE $1"],
        ["experts", "family_name LIKE $1"],
        ["users", "email LIKE $1"],
        [
          "organisation_role_assignments",
          "organisation_id IN (SELECT id FROM organisations WHERE title LIKE $1)",
        ],
        ["organisations", "title LIKE $1"],
        ["value_crosswalk", "source_value LIKE $1"],
        ["migration_crosswalk", "source_id LIKE $1"],
      ])
        await pool.query(`DELETE FROM ${table} WHERE ${where}`, like);
    });
    afterAll(async () => {
      await dropRawLayer(pool, PREFIX);
      for (const m of modules) await m.close();
    });

    it("#4612: a dry run writes nothing and says what the run then writes; a second run writes nothing", async () => {
      await prepare();
      const before = await contents();
      const dry = await run(true);
      expect(await contents()).toEqual(before);
      const first = await run();
      expect(first).toEqual({ ...dry, dryRun: false });
      expect(first).toMatchObject({
        people: {
          bubble: {
            read: 4,
            ofEvents: { created: 2, sameLink: 1 },
            ofProjects: { created: 1 },
          },
          directual: { read: 1, ofEvents: { created: 1 } },
          curators: { listed: 1, created: 1 },
        },
        draftExperts: [{ account: users["u3"], namesakes: [] }],
        programme: {
          moved: [{ event: at("b"), from: "2024-09-01", to: "2025-10-07" }],
        },
        writes: {
          draftExperts: 1,
          eventExperts: 3,
          projectExperts: 2,
          days: 2,
          sections: 1,
          talks: 2,
          moderators: 2,
          speakers: 2,
          programmeFiles: 2,
          photos: 2,
          posters: 1,
          crosswalk: 5 + 2 + 1 + 2 + 1,
        },
      });

      const after = await contents();
      const [a, b] = after.events as [Row, Row];
      const draft = after.experts.find((e) => e["user_id"] === users["u3"])!;
      expect(draft).toMatchObject({
        status: "draft",
        family_name: `Фамилия-${named("u3")}`,
        given_name: "Анна",
        first_published_at: null,
      });
      expect(after.people.filter((p) => p["event_id"] === a.id)).toMatchObject([
        {
          expert_id: experts["s2"],
          program_role: "moderator",
          role: null,
          position: 0,
        },
        {
          expert_id: experts["s1"],
          program_role: "speaker",
          role: LEAD,
          position: 1,
        },
      ]);
      expect(
        new Date(
          after.people.find((p) => p["event_id"] === a.id)![
            "created_at"
          ] as string,
        ),
      ).toEqual(CREATED_AT);
      expect(
        Object.fromEntries(
          after.projectPeople.map((l) => [l["expert_id"], l["role"]]),
        ),
      ).toEqual({ [experts["s1"]!]: "curator", [experts["s2"]!]: "member" });

      expect(after.days).toMatchObject([
        { event_id: b.id, date: "2025-10-07", position: 0 },
        { event_id: b.id, date: "2025-10-08", position: 1 },
      ]);
      // 08:30 at the place of the event, seven hours before UTC: its start.
      expect(new Date(after.sections[0]!["starts_at"] as string)).toEqual(
        starts.get(at("b")),
      );
      expect(new Date(after.talks[0]!["ends_at"] as string)).toEqual(
        new Date("2025-10-07T09:00:00+07:00"),
      );
      expect(after.talks[0]!["organisation_id"]).not.toBeNull();
      expect(after.moderators.map((m) => m["expert_id"])).toEqual([
        draft.id,
        experts["s1"],
      ]);

      expect(after.files.map((f) => [f["file_id"], f["position"]])).toEqual([
        [files["new.pdf"], 1],
        [files["older.pdf"], 2],
      ]);
      // The trigger of the old column agrees with the first file.
      expect(a["program_pdf_ref"]).toBe(`old-platform/${tag}-new.pdf`);
      expect(a["version"]).toBe(2);
      expect(b["version"]).toBe(1);
      expect(after.photos.map((f) => [f["file_id"], f["position"]])).toEqual([
        [files["p1.webp"], 1],
        [files["p2.heic"], 2],
      ]);
      expect(after.recordings[0]).toMatchObject({
        poster_file_id: files["p1.webp"],
        poster_ref: null,
        version: 2,
      });

      const { rows: sources } = await pool.query<{
        type: string;
        source: string;
      }>(
        `SELECT DISTINCT event_type AS type, metadata->>'source' AS source FROM audit_ledger
          WHERE metadata->'pk'->>'id' = ANY($1::text[])`,
        [
          [
            draft.id,
            ...after.people.map((p) => p.id),
            ...after.talks.map((x) => x.id),
          ],
        ],
      );
      expect(sources).toHaveLength(3);
      expect(new Set(sources.map((s) => s.source))).toEqual(
        new Set(["migration"]),
      );

      const second = await run();
      zero(second.writes);
      expect(second).toMatchObject({ kept: [], noLongerNamed: [] });
      expect(await contents()).toEqual(after);
      // The events import does not touch what this one wrote.
      zero((await events.run({ rawPrefix: PREFIX, dryRun: false })).writes);
      expect(await contents()).toEqual(after);
    });

    it("#4612: the run refuses while the events are not carried, and one run is active at a time", async () => {
      await prepare();
      await pool.query(
        `DELETE FROM migration_crosswalk WHERE source_entity = 'events' AND source_id = $1`,
        [at("a")],
      );
      await expect(run()).rejects.toThrow(
        "1 old event(s) are not carried yet: run old-platform:events first",
      );
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(
          `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`,
          [PROGRAMMES_COMMAND],
        );
        await expect(run()).rejects.toThrow("another run of this import");
      } finally {
        await client.query("ROLLBACK");
        client.release();
      }
    });

    it("#4612: a changed source changes what nobody edited; an editor's change and a retired or removed link stay", async () => {
      await prepare();
      await run();
      const before = await contents();
      const [a] = before.events as [Row];
      const own = before.people.filter((p) => p["event_id"] === a.id);
      // By an editor: a caption, a retired link, a removed file, a removed poster and photo.
      await pool.query(
        `UPDATE event_experts SET role = 'Гость' WHERE id = $1`,
        [own[1]!.id],
      );
      await pool.query(
        `UPDATE event_experts SET status = 'retired', deleted_at = now() WHERE id = $1`,
        [own[0]!.id],
      );
      await pool.query(`DELETE FROM event_programme_files WHERE id = $1`, [
        before.files[1]!.id,
      ]);
      await pool.query(`DELETE FROM event_photos WHERE id = $1`, [
        before.photos[0]!.id,
      ]);
      await pool.query(
        `UPDATE event_recordings SET poster_file_id = NULL WHERE event_id = $1`,
        [a.id],
      );
      await pool.query(`UPDATE experts SET user_id = NULL WHERE user_id = $1`, [
        users["u3"],
      ]);
      const edited = await contents();
      const third = await run();
      zero(third.writes);
      expect(await contents()).toEqual(edited);
      expect(third).toMatchObject({
        files: { olderCell: { notCarried: { "taken-away": [{}] } } },
        photos: { carried: 1, notCarried: { "taken-away": [{}] } },
        posters: { notCarried: { "taken-away": [{}] } },
      });

      const raw = sample();
      const changed = { "Modified Date": LATER };
      Object.assign(
        raw["bubble.event_people"][0]!,
        { role: "Модератор" },
        changed,
      );
      Object.assign(
        raw["bubble.programms"][1]!,
        { theme: "Новая тема" },
        changed,
      );
      await load(raw);
      const fourth = await run();
      expect(fourth.kept).toEqual([
        { target: "event_experts", id: own[1]!.id, fields: ["role"] },
      ]);
      expect(fourth.writes).toMatchObject({
        eventExpertsChanged: 1,
        talksChanged: 1,
        crosswalkTouched: 2,
      });
      const after = await contents();
      expect(after.people.find((p) => p.id === own[1]!.id)).toMatchObject({
        program_role: "moderator",
        role: "Гость",
        version: (own[1]!["version"] as number) + 1,
      });
      expect(after.talks[1]).toMatchObject({ topic: "Новая тема" });
      zero((await run()).writes);
    });

    describe.skipIf(!process.env.IDP_ISSUER)("the read contracts", () => {
      let app: TestingModule;
      beforeAll(async () => {
        app = await Test.createTestingModule({
          imports: [AppModule],
        }).compile();
      });
      afterAll(() => app?.close());
      const get = <T>(service: new (...args: never[]) => T) =>
        app.get<T>(service, { strict: false });

      it("#4612: every written row passes the admin and the public reads, and an editor can save the event, its people and its project unchanged", async () => {
        await prepare();
        await run();
        const own = await contents();
        const [a, b] = own.events as [Row, Row];
        const service = get(EventsService);
        for (const { id: eventId } of own.events) {
          const d = EventAdminDetailSchema.strict().parse(
            await service.detail(eventId),
          );
          RecordingAdminListSchema.parse(
            await get(RecordingsService).list(eventId, {
              page: 1,
              pageSize: 100,
              includeRetired: false,
            } as never),
          );
          const msk = (minutes: number) =>
            new Date(Date.parse(d.startsAt) + 3 * 3_600_000 + minutes * 60_000)
              .toISOString()
              .slice(0, 16);
          const saved = await service.update(
            eventId,
            UpdateEventRequestSchema.parse({
              title: d.title,
              school: d.school,
              // An архивный эфир is typed in МСК and minutes in every format; so
              // is any event with no city yet, but in person by its end (EARS-27).
              ...(d.participationFormat === "offline" && d.origin !== "legacy"
                ? {
                    startsAtLocal: msk(0),
                    endsAtLocal: msk(d.durationMin),
                  }
                : { startsAtMsk: msk(0), durationMin: d.durationMin }),
              description: d.description,
              specialties: d.specialties,
              specialtyLinks: d.specialtyLinks.map((l) => ({
                specialtyId: l.specialtyId,
                isPrimary: l.isPrimary,
              })),
              venue: d.venue,
              kindId: d.kind.id,
              participationFormat: d.participationFormat,
              audience: d.audience,
              hideSignUpCount: d.hideSignUpCount,
              showPresenceCount: d.showPresenceCount,
            }),
            d.version,
          );
          expect(saved).toMatchObject({
            title: d.title,
            programPdfRef: d.programPdfRef,
            version: d.version + 1,
          });
        }
        const people = get(EventExpertsService);
        for (const l of own.people) {
          const { detail } = await people.detail(l.id);
          const d = EventExpertAdminDetailSchema.strict().parse(detail);
          UpdateEventExpertRequestSchema.parse({
            programRole: d.programRole,
            role: d.role,
            position: d.position,
          });
        }
        const projectPeople = get(ProjectExpertsService);
        for (const l of own.projectPeople)
          ProjectExpertAdminDetailSchema.strict().parse(
            (await projectPeople.detail(l.id)).detail,
          );
        ProjectAdminDetailSchema.parse(
          (
            await get(ProjectsService).detail(
              own.projectPeople[0]!["project_id"] as string,
            )
          ).detail,
        );

        const view = EventProgrammeSchema.parse(
          await get(EventProgrammeService).programmeOf(b.id),
        );
        expect(view.days.map((d) => [d.date, d.sections.length])).toEqual([
          ["2025-10-07", 1],
          ["2025-10-08", 0],
        ]);
        // The drafts are left out until an editor publishes them.
        expect(
          view.days[0]!.sections[0]!.moderators.map((m) => m.expertId),
        ).toEqual([experts["s1"]]);
        const page = await service.publicEventPage(a["slug"] as string);
        expect(page).toMatchObject({
          state: "in_archive",
          programPdfUrl: expect.stringContaining(`${tag}-new.pdf`),
          speakers: [expect.objectContaining({ role: LEAD })],
        });
        // A save without a change is no editor's change.
        zero((await run()).writes);
      });
    });
  },
);
