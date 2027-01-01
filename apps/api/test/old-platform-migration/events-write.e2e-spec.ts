import "reflect-metadata";

import { randomUUID } from "node:crypto";

import {
  DoctorEventsFeedQuerySchema,
  DoctorEventsFeedSchema,
  EventAdminDetailSchema,
  EventAdminListSchema,
  EventPartnerAdminDetailSchema,
  EventProjectAdminDetailSchema,
  PublicEventListingQuerySchema,
  RecordingAdminListSchema,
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
  onTestFinished,
} from "vitest";

import { AppModule } from "../../src/app.module.js";
import { DRIZZLE_POOL } from "../../src/database/database.tokens.js";
import { EventsService } from "../../src/events/events.service.js";
import {
  RAW_EVENT_TABLES,
  RAW_REGISTRATIONS,
} from "../../src/old-platform-migration/events/event-records.js";
import {
  EVENT_TABLES,
  videoFingerprint,
  type EventTables,
} from "../../src/old-platform-migration/events/event-tables.js";
import { OldPlatformEventsModule } from "../../src/old-platform-migration/events/events.module.js";
import {
  EVENTS_COMMAND,
  OldPlatformEvents,
} from "../../src/old-platform-migration/events/events.service.js";
import { RAW_PROJECT_TABLES } from "../../src/old-platform-migration/projects/project-records.js";
import { OldPlatformProjectsModule } from "../../src/old-platform-migration/projects/projects.module.js";
import { OldPlatformProjects } from "../../src/old-platform-migration/projects/projects.service.js";
import type { RawTable } from "../../src/old-platform-migration/raw-layer.js";
import { RecordingsService } from "../../src/recordings/recordings.service.js";
import { DoctorEventsService } from "../../src/storefront/doctor-events.service.js";
import { EventPartnersService } from "../../src/taxonomy/event-partners.service.js";
import { EventProjectsService } from "../../src/taxonomy/event-projects.service.js";
import {
  directualEvent,
  event as eventRow,
  RUTUBE,
  RUTUBE_VIDEO,
  YOUTUBE,
} from "./events-fixtures.js";
import { dropRawLayer, loadRawLayer } from "./people-fixtures.js";
import {
  CHANGED_AT,
  CREATED_AT,
  id,
  LATER,
  partner as partnerRow,
  partnerLink,
  project as projectRow,
  TYPES,
} from "./projects-fixtures.js";

/**
 * #4612 — the import of the old events writing to a real Postgres, after the
 * import of the projects. Synthetic raw tables under a per-process prefix;
 * every title and source id of a test holds its `tag`.
 */
const PREFIX = `ewrite_${process.pid}_`;

/** The raw tables of both imports, each once with the columns of both. */
const TABLES: Record<string, RawTable> = {};
for (const t of [
  ...Object.values(RAW_PROJECT_TABLES),
  ...Object.values(RAW_EVENT_TABLES),
  RAW_REGISTRATIONS,
] as RawTable[]) {
  const key = `${t.schema}.${t.table}`;
  TABLES[key] = {
    ...t,
    columns: [...new Set([...(TABLES[key]?.columns ?? []), ...t.columns])],
  };
}

describe.skipIf(!process.env.DATABASE_URL)(
  "#4612 old-platform events import — writes (e2e)",
  () => {
    let module: TestingModule;
    let projectsModule: TestingModule;
    let pool: pg.Pool;
    let events: OldPlatformEvents;
    let projects: OldPlatformProjects;
    let tag = "";
    let specialties: { id: string; name: string }[] = [];
    const recordings = new Map<
      string,
      EventTables["recordings"] extends ReadonlyMap<string, infer R> ? R : never
    >();
    const tables: EventTables = { starts: new Map(), recordings };

    type Cells = Record<string, string>;
    const at = (name: string) => id(`${tag}-${name}`);
    const t = (title: string) => `${title} ${tag}`;
    const named = (name: string) => `${tag}-${name}`;
    const event = (name: string, title: string, over: Cells = {}) =>
      eventRow(named(name), t(title), {
        Slug: `${tag}${name}`,
        main_specialties: t("Первая"),
        ...over,
      });

    /** Events of every kind and what they lead to. */
    const sample = () => ({
      "bubble.partnertypes": TYPES.map((r) => ({
        ...r,
        "unique id": `${r["unique id"]}${tag}`,
      })),
      "bubble.partners": [
        partnerRow(named("o1"), t("Ромашка")),
        partnerRow(named("o2"), t("Лютик")),
      ],
      "bubble.partners_projects": [
        partnerLink(named("l1"), t("Лютик"), "Генеральный партнер", {
          event: at("b"),
        }),
        partnerLink(named("l2"), t("Ромашка"), "Партнер проекта"),
      ],
      "bubble.projects": [
        projectRow(named("p"), t("Школа"), {
          Slug: `${tag}p`,
          events: `${at("a")} , ${at("b")}`,
        }),
      ],
      "bubble.events": [
        event("a", "Эфир", {
          desc: "Описание",
          report_videos: YOUTUBE,
          partners: `${at("l1")} , ${at("l2")}`,
          main_specialties: `${t("Первая")} , ${t("Вторая")}`,
          associations: t("Общество"),
        }),
        event("b", "Не играет", {
          report_videos: RUTUBE,
          partners: at("l1"),
          format: "Офлайн",
          offline_format_types: "Клуб",
          city: "Пермь",
          address: "ул. Лесная, 1",
        }),
        event("c", "Старый", { start_date: "Jan 1, 1970 7:00 am" }),
      ],
      "directual.event": [
        directualEvent(named("a"), "зеркало"),
        directualEvent(named("r"), t("Эфир")),
        directualEvent(named("d"), t("Лекция")),
        directualEvent(named("e"), ""),
      ],
    });
    type Sample = ReturnType<typeof sample>;
    const load = (raw: Partial<Sample>) =>
      loadRawLayer(pool, PREFIX, raw, false, TABLES);
    const run = (dryRun = false) => events.run({ rawPrefix: PREFIX, dryRun });
    const NOTHING = {
      kinds: 0,
      events: 0,
      eventsChanged: 0,
      projectLinks: 0,
      organisationLinks: 0,
      organisationLinksChanged: 0,
      specialtyLinks: 0,
      recordings: 0,
      recordingsChanged: 0,
      crosswalk: 0,
      crosswalkTouched: 0,
    };

    type Row = Record<string, unknown> & { id: string };
    const rowsOf = async (table: string, where: string) =>
      (
        await pool.query<{ row: Row }>(
          `SELECT to_jsonb(x) AS row FROM ${table} x WHERE ${where} ORDER BY x.id`,
          [`%${tag}%`],
        )
      ).rows.map((r) => r.row);
    const OWN = `SELECT id FROM events WHERE slug LIKE $1`;
    /** Everything the import can write. */
    const contents = async () => ({
      events: await rowsOf("events", `id IN (${OWN})`),
      projects: await rowsOf("event_projects", `event_id IN (${OWN})`),
      organisations: await rowsOf(
        "event_organisations",
        `event_id IN (${OWN})`,
      ),
      specialties: await rowsOf("event_specialties", `event_id IN (${OWN})`),
      recordings: await rowsOf("event_recordings", `event_id IN (${OWN})`),
      traces: await rowsOf("migration_crosswalk", "source_id LIKE $1"),
    });
    const eventNamed = async (name: string) =>
      (await contents()).events.find(
        (e) => e["slug"] === `legacy-${tag}${name}`,
      )!;
    const association = async () => {
      const { rows } = await pool.query<{ id: string }>(
        `WITH o AS (INSERT INTO organisations (slug, title) VALUES ($1, $2) RETURNING id),
              a AS (INSERT INTO organisation_role_assignments (organisation_id, role_id)
                    SELECT o.id, r.id FROM o, organisation_roles r
                     WHERE r.slug = 'professional-association')
         SELECT id FROM o`,
        [`o-${tag}`, t("Общество")],
      );
      await decide("association", t("Общество"), rows[0]!.id);
      return rows[0]!.id;
    };
    const decide = (domain: string, title: string, target: string | null) =>
      pool.query(
        `INSERT INTO value_crosswalk (domain, source_value, normalised_key, target_id, review_status)
         VALUES ($1::value_crosswalk_domain, $2, lower($2), $3,
                 CASE WHEN $3::uuid IS NULL THEN 'queued' ELSE 'auto-applied' END::value_crosswalk_review_status)
         ON CONFLICT (domain, source_value) DO UPDATE
           SET target_id = excluded.target_id, review_status = excluded.review_status`,
        [domain, title, target],
      );
    /** Raw rows, the projects import, and the decisions of the cleansing. */
    const prepare = async (raw: Partial<Sample> = sample()) => {
      await load(raw);
      await projects.run({ rawPrefix: PREFIX, dryRun: false });
    };

    beforeAll(async () => {
      projectsModule = await Test.createTestingModule({
        imports: [OldPlatformProjectsModule],
      }).compile();
      projects = projectsModule.get(OldPlatformProjects);
      module = await Test.createTestingModule({
        imports: [OldPlatformEventsModule],
      })
        .overrideProvider(EVENT_TABLES)
        .useValue(tables)
        .compile();
      pool = module.get<pg.Pool>(DRIZZLE_POOL);
      events = module.get(OldPlatformEvents);
      specialties = (
        await pool.query<{ id: string; name: string }>(
          `SELECT id, name FROM specialties_minzdrav WHERE NOT is_other ORDER BY code LIMIT 2`,
        )
      ).rows;
      expect(specialties).toHaveLength(2);
    });
    beforeEach(async () => {
      tag = randomUUID().slice(0, 8);
      recordings.clear();
      recordings.set(at("a"), {
        durationSec: 5400,
        playable: true,
        video: videoFingerprint("youtube", YOUTUBE),
      });
      recordings.set(at("b"), {
        durationSec: 5400,
        playable: false,
        video: RUTUBE_VIDEO,
      });
      await decide("specialty", t("Первая"), specialties[0]!.id);
      await decide("specialty", t("Вторая"), null);
    });
    afterEach(async () => {
      const like = [`%${tag}%`];
      for (const table of [
        "event_projects",
        "event_organisations",
        "event_specialties",
        "event_recordings",
      ])
        await pool.query(
          `DELETE FROM ${table} WHERE event_id IN (${OWN})`,
          like,
        );
      await pool.query(`DELETE FROM events WHERE slug LIKE $1`, like);
      const owned = `(SELECT id FROM organisations WHERE title ILIKE $1)`;
      await pool.query(
        `DELETE FROM organisation_role_assignments WHERE organisation_id IN ${owned}`,
        like,
      );
      await pool.query(`DELETE FROM organisations WHERE title ILIKE $1`, like);
      await pool.query(`DELETE FROM projects WHERE title ILIKE $1`, like);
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
      await module.close();
      await projectsModule.close();
    });

    it("#4612: a dry run writes nothing and says what the run then writes; a second run writes nothing", async () => {
      await prepare();
      const society = await association();
      const before = await contents();
      const dry = await run(true);
      expect(await contents()).toEqual(before);
      const first = await run();
      expect(first).toEqual({ ...dry, dryRun: false });
      expect(first).toMatchObject({
        events: {
          bubble: { read: 3, created: 3 },
          directual: {
            read: 4,
            mirrored: 1,
            created: 1,
            repeats: [at("r")],
            notCarried: { "title-missing": [at("e")] },
          },
        },
        bySource: {
          inArchive: 1,
          hidden: {
            "recording-does-not-play": [at("b")],
            "start-1970": [at("c")],
            "only-in-directual": 1,
          },
        },
        partners: { bubble: { listed: 3, created: 3 } },
        associations: { bubble: { created: 1 } },
        writes: {
          events: 4,
          projectLinks: 2,
          organisationLinks: 4,
          specialtyLinks: 3,
          recordings: 2,
          crosswalk: 5 + 2,
        },
      });

      const after = await contents();
      const a = after.events.find((e) => e["slug"] === `legacy-${tag}a`)!;
      expect(a).toMatchObject({
        title: t("Эфир"),
        school: t("Школа"),
        duration_min: 120,
        description: "Описание",
        venue: null,
        state: "in_archive",
        origin: "legacy",
        audience: "doctors",
        participation_format: "online",
        hide_sign_up_count: true,
        record_status: "active",
        version: 1,
      });
      expect(new Date(a["created_at"] as string)).toEqual(CREATED_AT);
      expect(new Date(a["updated_at"] as string)).toEqual(CHANGED_AT);
      const b = after.events.find((e) => e["slug"] === `legacy-${tag}b`)!;
      expect(b).toMatchObject({
        state: "hidden",
        venue: "Пермь, ул. Лесная, 1",
        participation_format: "offline",
      });
      const ofA = (rows: Row[]) => rows.filter((r) => r["event_id"] === a.id);
      expect(ofA(after.recordings)).toMatchObject([
        {
          kind: "edited",
          provider: "youtube",
          embed_ref: YOUTUBE,
          duration_sec: 5400,
          status: "published",
        },
      ]);
      // The end of the event: 13:30 and two hours.
      expect(
        new Date(ofA(after.recordings)[0]!["first_published_at"] as string),
      ).toEqual(new Date("2025-10-07T15:30:00Z"));
      expect(
        after.recordings.find((r) => r["event_id"] === b.id),
      ).toMatchObject({ status: "draft", first_published_at: null });
      expect(ofA(after.specialties)).toMatchObject([
        { specialty_id: specialties[0]!.id, is_primary: true, position: 0 },
      ]);
      const links = ofA(after.organisations);
      expect(links).toHaveLength(3);
      expect(links.filter((l) => l["is_primary"])).toHaveLength(1);
      const { rows: role } = await pool.query(
        `SELECT r.slug, l.partnership_level_id, l.is_primary
           FROM event_organisations l JOIN organisation_roles r ON r.id = l.role_id
          WHERE l.event_id = $1 AND l.organisation_id = $2`,
        [a.id, society],
      );
      expect(role).toEqual([
        {
          slug: "professional-association",
          partnership_level_id: null,
          is_primary: false,
        },
      ]);
      // The row two events list leads to the event it names itself.
      const shared = after.traces.find((x) => x["source_id"] === at("l1"))!;
      expect(shared["target_table"]).toBe("event_organisations");
      expect(
        after.organisations.find((l) => l.id === shared["target_id"]),
      ).toMatchObject({ event_id: b.id });
      const repeat = after.traces.find((x) => x["source_id"] === at("r"))!;
      expect(repeat["target_id"]).toBe(a.id);
      const { rows: ledger } = await pool.query(
        `SELECT DISTINCT metadata->>'source' AS source FROM audit_ledger
          WHERE event_type = 'data.events.insert' AND metadata->'pk'->>'id' = $1`,
        [a.id],
      );
      expect(ledger).toEqual([{ source: "migration" }]);

      const again = await run();
      expect(again.writes).toEqual(NOTHING);
      expect(again).toMatchObject({ kept: [], noLongerNamed: [] });
      expect(again.partners.bubble).toMatchObject({ listed: 3, carried: 3 });
      expect(await contents()).toEqual(after);
    });

    it("#4612: a changed source reaches the event, an editor's change survives", async () => {
      const raw = sample();
      await prepare(raw);
      await association();
      await run();
      const a = await eventNamed("a");
      const b = await eventNamed("b");
      await pool.query(
        `UPDATE events SET title = $2, state = 'hidden', version = version + 1 WHERE id = $1`,
        [a.id, t("Правка редактора")],
      );
      await pool.query(
        `UPDATE event_specialties SET status = 'retired', deleted_at = now(),
                is_primary = false, version = version + 1 WHERE event_id = $1`,
        [b.id],
      );
      const edited = await contents();
      expect((await run()).writes).toEqual(NOTHING);
      expect(await contents()).toEqual(edited);

      const [first, second, third] = raw["bubble.events"];
      const [l1, l2] = raw["bubble.partners_projects"];
      await load({
        ...raw,
        "bubble.events": [
          {
            ...first!,
            title: t("Из источника"),
            desc: "Новый текст",
            "Modified Date": LATER,
          },
          second!,
          third!,
        ],
        "bubble.partners_projects": [
          { ...l1!, type: "Стратегический партнер", "Modified Date": LATER },
          l2!,
        ],
      });
      // A reviewer matched the title, and the video plays now.
      await decide("specialty", t("Вторая"), specialties[1]!.id);
      recordings.set(at("b"), {
        durationSec: 5400,
        playable: true,
        video: RUTUBE_VIDEO,
      });
      const r = await run();
      expect(r.writes).toEqual({
        ...NOTHING,
        eventsChanged: 2,
        organisationLinksChanged: 2,
        specialtyLinks: 1,
        recordingsChanged: 1,
        crosswalkTouched: 2,
      });
      expect(r.kept).toEqual([
        { target: "events", id: a.id, fields: ["title", "state"] },
      ]);
      expect(await eventNamed("a")).toMatchObject({
        title: t("Правка редактора"),
        description: "Новый текст",
        state: "hidden",
        version: 3,
      });
      expect(await eventNamed("b")).toMatchObject({
        state: "in_archive",
        version: 2,
      });
      const now = await contents();
      expect(now.recordings.find((x) => x["event_id"] === b.id)).toMatchObject({
        status: "published",
        version: 2,
      });
      expect(now.specialties.find((x) => x["event_id"] === b.id)).toMatchObject(
        { status: "retired" },
      );
      expect((await run()).writes).toEqual(NOTHING);
    });

    it("#4612: the run refuses without the projects import and beside another run, and a failed run leaves nothing", async () => {
      const raw = sample();
      await load(raw);
      await expect(run()).rejects.toThrow(/run old-platform:projects first/);
      await prepare(raw);
      const holder = await pool.connect();
      try {
        await holder.query("BEGIN");
        await holder.query(
          `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`,
          [EVENTS_COMMAND],
        );
        await expect(run()).rejects.toThrow(/another run/);
      } finally {
        await holder.query("ROLLBACK");
        holder.release();
      }
      // The crosswalk row of a listed link is taken by another table.
      await pool.query(
        `INSERT INTO migration_crosswalk
           (source_system, source_entity, source_id, target_table, target_id, first_run_at, last_run_at)
         VALUES ('bubble', 'partners_projects', $1, 'elsewhere', $2, now(), now())`,
        [at("l1"), randomUUID()],
      );
      await expect(run()).rejects.toThrow();
      expect((await contents()).events).toEqual([]);
      await pool.query(
        `ALTER TABLE "${PREFIX}bubble".events DROP COLUMN duration`,
      );
      await expect(run()).rejects.toThrow(/raw_bubble\.events\.duration/);
    });

    it("#4612: a kind the book lacks is made, published, and its event has it", async () => {
      const slug = "slet";
      // The database may hold the kind from an earlier import.
      await pool.query(
        `UPDATE event_kinds SET slug = slug || $2, title = title || $2 WHERE slug = $1`,
        [slug, `-${tag}`],
      );
      // Runs after the rows of the test are gone.
      onTestFinished(async () => {
        await pool.query(`DELETE FROM event_kinds WHERE slug = $1`, [slug]);
        await pool.query(
          `UPDATE event_kinds SET slug = $1, title = replace(title, $2, '')
            WHERE slug = $1 || $2`,
          [slug, `-${tag}`],
        );
      });
      const raw = sample();
      await prepare({
        ...raw,
        "bubble.events": [
          event("k", "Сбор", {
            format: "Офлайн",
            offline_format_types: "Слёт",
          }),
        ],
        "directual.event": [],
      });
      const r = await run();
      expect(r).toMatchObject({ newKinds: [slug], writes: { kinds: 1 } });
      const { rows } = await pool.query(
        `SELECT id, title, status, allowed_formats::text[] AS formats
           FROM event_kinds WHERE slug = $1`,
        [slug],
      );
      expect(rows).toEqual([
        {
          id: expect.any(String),
          title: "Слёт",
          status: "published",
          formats: ["online", "offline", "hybrid"],
        },
      ]);
      expect((await eventNamed("k"))["kind_id"]).toBe(rows[0].id);
      expect((await run()).writes).toEqual(NOTHING);
    });

    it("#4612: a later run waits for the event row before it writes a child of it", async () => {
      const raw = sample();
      await prepare(raw);
      await run();
      const a = await eventNamed("a");
      await decide("specialty", t("Вторая"), specialties[1]!.id);
      const editor = await pool.connect();
      try {
        await editor.query("BEGIN");
        await editor.query(`SELECT 1 FROM events WHERE id = $1 FOR UPDATE`, [
          a.id,
        ]);
        const waiting = run();
        for (let blocked = 0; blocked === 0;) {
          await new Promise((r) => setTimeout(r, 50));
          blocked = Number(
            (
              await pool.query<{ n: string }>(
                `SELECT count(*) AS n FROM pg_stat_activity
                  WHERE wait_event_type = 'Lock' AND query ILIKE '%for no key update%'`,
              )
            ).rows[0]!.n,
          );
        }
        // The run holds no child yet, so the editor can take one.
        await editor.query(
          `SELECT 1 FROM event_specialties WHERE event_id = $1 FOR UPDATE`,
          [a.id],
        );
        await editor.query("COMMIT");
        expect((await waiting).writes.specialtyLinks).toBe(1);
      } finally {
        await editor.query("ROLLBACK");
        editor.release();
      }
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

      it("#4612: every written row passes the admin reads, and an editor saves an event unchanged", async () => {
        await prepare();
        await association();
        await run();
        const own = await contents();
        const service = get(EventsService);
        const listed = EventAdminListSchema.parse(
          await service.list({
            page: 1,
            pageSize: 100,
            q: tag,
            sort: "startsAt",
            dir: "desc",
          } as never),
        );
        expect(listed.total).toBe(4);
        const page = { page: 1, pageSize: 100, includeRetired: false };
        for (const { id: eventId } of own.events) {
          const d = EventAdminDetailSchema.strict().parse(
            await service.detail(eventId),
          );
          RecordingAdminListSchema.parse(
            await get(RecordingsService).list(eventId, page as never),
          );
          // What the form sends back when nothing was typed (МСК has been +03
          // since 2014; 1970 too).
          const msk = new Date(Date.parse(d.startsAt) + 3 * 3_600_000)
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
                    startsAtLocal: msk,
                    endsAtLocal: new Date(
                      Date.parse(`${msk}Z`) + d.durationMin * 60_000,
                    )
                      .toISOString()
                      .slice(0, 16),
                  }
                : { startsAtMsk: msk, durationMin: d.durationMin }),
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
          expect(saved).toEqual({
            ...d,
            version: d.version + 1,
            updatedAt: expect.any(String),
          });
        }
        for (const l of own.organisations)
          EventPartnerAdminDetailSchema.strict().parse(
            (await get(EventPartnersService).detail(l.id)).detail,
          );
        for (const l of own.projects)
          EventProjectAdminDetailSchema.strict().parse(
            (await get(EventProjectsService).detail(l.id)).detail,
          );
        // A save without a change is no editor's change.
        expect((await run()).writes).toEqual(NOTHING);
      });

      it("#4612: the archived event stands among the past events of the doctor storefront alone; the hidden ones are in no list", async () => {
        await prepare();
        await run();
        const a = await eventNamed("a");
        // `to` is the day after the last one.
        const day = { from: "2025-10-07", to: "2025-10-08" };
        const feed = DoctorEventsFeedSchema.parse(
          await get(DoctorEventsService).feed({
            query: DoctorEventsFeedQuerySchema.parse({
              tense: "past",
              specialty: "all",
              ...day,
            }),
            specialtyReference: null,
          }),
        );
        const own = JSON.stringify(feed);
        expect(own).toContain(`legacy-${tag}a`);
        for (const name of ["b", "c"])
          expect(own).not.toContain(`legacy-${tag}${name}`);
        const academy = await get(EventsService).listPublicEvents(
          PublicEventListingQuerySchema.parse({ timeframe: "past", ...day }),
        );
        expect(JSON.stringify(academy)).not.toContain(tag);

        const shown = await get(EventsService).publicEventPage(
          a["slug"] as string,
        );
        expect(shown).toMatchObject({ state: "in_archive" });
        const notice = await get(EventsService).publicEventPage(
          `legacy-${tag}b`,
        );
        expect(notice).toMatchObject({ state: "hidden" });
      });
    });
  },
);
