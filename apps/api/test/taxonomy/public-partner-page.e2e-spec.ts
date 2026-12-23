import { randomUUID } from "node:crypto";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import type pg from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  type OrganisationEvents,
  OrganisationEventsSchema,
  type OrganisationExperts,
  OrganisationExpertsSchema,
  type PublicOrganisationProjects,
  PublicOrganisationProjectsSchema,
  PublicOrganisationSchema,
  PublicProjectCatalogSchema,
} from "@ds/schemas";
import { SESSION_COOKIE_NAME } from "../../src/auth/session/session.cookie.js";
import { DRIZZLE_POOL } from "../../src/database/database.tokens.js";
import {
  eventClassificationSql,
  type TestEventAudience,
} from "../setup/event-classification.js";
import { deleteEventFixture } from "../setup/fixture-cleanup.js";
import {
  deleteProjectResults,
  seedProjectResult,
} from "../setup/project-results.js";
import {
  DEVICE,
  signIn,
  storefrontHarness,
  type StorefrontHarness,
} from "../setup/storefront-harness.js";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const INVESTOR = "03200000-0000-4000-8000-000000000001";
const CLINICAL_BASE = "03200000-0000-4000-8000-000000000002";

// 032 V-11, V-18 and the page half of V-19 (#5006): the reads behind the
// Academy partner page on real Postgres. The saving half of V-19 is in
// `organisations.e2e-spec.ts`, which owns the admin session.
describe.skipIf(!process.env.DATABASE_URL || !process.env.IDP_ISSUER)(
  "032 reads of the partner page (e2e)",
  () => {
    let harness: StorefrontHarness;
    let app: NestFastifyApplication;
    let pool: pg.Pool;
    let sid: string;
    const ids = {
      organisations: [] as string[],
      projects: [] as string[],
      experts: [] as string[],
      events: [] as string[],
      roles: [] as string[],
    };

    beforeAll(async () => {
      harness = await storefrontHarness();
      app = harness.app;
      pool = app.get<pg.Pool>(DRIZZLE_POOL);
      sid = await signIn(app, await harness.account("partner-page"));
    });

    afterEach(async () => {
      const own = {
        organisations: ids.organisations.splice(0),
        projects: ids.projects.splice(0),
        experts: ids.experts.splice(0),
      };
      const drop = (table: string, column: string, list: string[]) =>
        pool.query(`DELETE FROM ${table} WHERE ${column} = ANY($1)`, [list]);
      await drop("event_organisations", "organisation_id", own.organisations);
      await drop("project_organisations", "organisation_id", own.organisations);
      await drop(
        "organisation_role_assignments",
        "organisation_id",
        own.organisations,
      );
      await drop("event_experts", "expert_id", own.experts);
      await drop("project_experts", "expert_id", own.experts);
      for (const id of ids.events.splice(0)) await deleteEventFixture(pool, id);
      await deleteProjectResults(pool, own.projects);
      await drop("projects", "id", own.projects);
      await drop("experts", "id", own.experts);
      await drop("organisations", "id", own.organisations);
      await drop("organisation_roles", "id", ids.roles.splice(0));
    });

    afterAll(async () => {
      await harness?.cleanup();
      await harness?.close();
    });

    // ── Rows ──────────────────────────────────────────────────────────────

    async function insert(
      table: string,
      row: Record<string, unknown>,
    ): Promise<string> {
      const cols = Object.keys(row);
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO ${table} (${cols.join(", ")})
         VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id`,
        Object.values(row),
      );
      return rows[0]!.id;
    }

    interface Row {
      id: string;
      slug: string;
    }
    const PUBLISHED = {
      status: "published",
      first_published_at: new Date("2026-01-15T00:00:00Z"),
    };
    const RETIRED = { status: "retired", deleted_at: new Date() };

    async function organisation(
      row: Record<string, unknown> = {},
    ): Promise<Row> {
      const slug = `o-5006-${randomUUID()}`;
      const id = await insert("organisations", {
        slug,
        title: "Партнёр 5006",
        ...PUBLISHED,
        ...row,
      });
      ids.organisations.push(id);
      return { id, slug };
    }

    /** A project with a result, linked to the organisation unless told otherwise. */
    async function project(
      organisationId: string,
      row: Record<string, unknown> = {},
      opts: { link?: Record<string, unknown>; result?: boolean } = {},
    ): Promise<Row> {
      const slug = `p-5006-${randomUUID()}`;
      const id = await insert("projects", {
        slug,
        stage: "running",
        default_audience: "doctors",
        title: "Проект 5006",
        ...PUBLISHED,
        ...row,
      });
      ids.projects.push(id);
      if (opts.result !== false) await seedProjectResult(pool, id);
      await insert("project_organisations", {
        project_id: id,
        organisation_id: organisationId,
        role_id: INVESTOR,
        ...opts.link,
      });
      return { id, slug };
    }

    async function event(
      organisationId: string | null,
      state: string,
      offset: number,
      opts: {
        audience?: TestEventAudience;
        title?: string;
        row?: Record<string, unknown>;
        link?: Record<string, unknown>;
      } = {},
    ): Promise<string> {
      const row: Record<string, unknown> = {
        slug: `e-5006-${randomUUID()}`,
        title: opts.title ?? "Эфир 5006",
        school: "Кардиология",
        starts_at: new Date(Date.now() + offset),
        duration_min: 90,
        state,
        ...opts.row,
      };
      const cols = Object.keys(row);
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO events (${cols.join(", ")}, kind_id, audience)
         VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")}, ${eventClassificationSql(opts.audience)})
         RETURNING id`,
        Object.values(row),
      );
      const id = rows[0]!.id;
      ids.events.push(id);
      if (organisationId) {
        await insert("event_organisations", {
          event_id: id,
          organisation_id: organisationId,
          role_id: INVESTOR,
          ...opts.link,
        });
      }
      return id;
    }

    /** Experts are ordered by first publish: `order` is that day of 2020. */
    async function expert(
      familyName: string,
      order: number,
      on: { projects?: string[]; events?: string[] },
      row: Record<string, unknown> = {},
      link: Record<string, unknown> = {},
    ): Promise<Row> {
      const slug = `x-5006-${randomUUID()}`;
      const id = await insert("experts", {
        slug,
        family_name: familyName,
        given_name: "Вера",
        status: "published",
        first_published_at: new Date(Date.UTC(2020, 0, order)),
        ...row,
      });
      ids.experts.push(id);
      for (const projectId of on.projects ?? []) {
        await insert("project_experts", {
          project_id: projectId,
          expert_id: id,
          role: "member",
          ...link,
        });
      }
      for (const eventId of on.events ?? []) {
        await insert("event_experts", {
          event_id: eventId,
          expert_id: id,
          position: order,
          ...link,
        });
      }
      return { id, slug };
    }

    // ── Reads ─────────────────────────────────────────────────────────────

    const get = (url: string, session: string | null = null) =>
      app.inject({
        method: "GET",
        url,
        headers: {
          ...DEVICE,
          ...(session ? { cookie: `${SESSION_COOKIE_NAME}=${session}` } : {}),
        },
      });

    async function read(url: string, session: string | null = null) {
      const res = await get(url, session);
      expect(res.statusCode, `${url} ${res.payload}`).toBe(200);
      expect(res.headers["cache-control"], url).toBe(
        session ? "no-store" : "public, max-age=30",
      );
      return JSON.parse(res.payload) as unknown;
    }
    const projectsOf = async (
      slug: string,
      query = "",
    ): Promise<PublicOrganisationProjects> =>
      PublicOrganisationProjectsSchema.parse(
        await read(`/v1/public/organisations/${slug}/projects${query}`),
      );
    const publicExpertsOf = async (
      slug: string,
      query = "",
    ): Promise<OrganisationExperts> =>
      OrganisationExpertsSchema.parse(
        await read(`/v1/public/organisations/${slug}/experts${query}`),
      );
    const expertsOf = async (
      slug: string,
      query = "",
    ): Promise<OrganisationExperts> =>
      OrganisationExpertsSchema.parse(
        await read(`/v1/organisations/${slug}/experts${query}`, sid),
      );
    const eventsOf = async (
      slug: string,
      query = "",
    ): Promise<OrganisationEvents> =>
      OrganisationEventsSchema.parse(
        await read(`/v1/organisations/${slug}/events${query}`, sid),
      );

    const PUBLIC_READS = ["", "/projects", "/experts"].map(
      (part) => (slug: string) => `/v1/public/organisations/${slug}${part}`,
    );
    const SIGNED_IN_READS = ["events", "experts"].map(
      (part) => (slug: string) => `/v1/organisations/${slug}/${part}`,
    );
    const slugsOf = (list: { data: readonly { slug: string }[] }) =>
      list.data.map((item) => item.slug);
    const idsOf = (cards: readonly { id: string }[]) =>
      cards.map((card) => card.id);

    // ── The organisation ──────────────────────────────────────────────────

    it("032 EARS-16: when a public organisation is read by address, the system shall answer its name, logo, active roles and description, and neither its site nor its id nor its display rules", async () => {
      const full = await organisation({
        title: "Фарма 5006",
        description: "Описание",
        logo_ref: "taxonomy/partners/logos/5006.webp",
        website_url: "https://partner.example",
      });
      const retiredRole = await insert("organisation_roles", {
        slug: `r-5006-${randomUUID()}`,
        title: `Снятая роль ${randomUUID()}`,
        status: "retired",
        deleted_at: new Date(),
      });
      ids.roles.push(retiredRole);
      for (const roleId of [CLINICAL_BASE, INVESTOR, retiredRole]) {
        await pool.query(
          "INSERT INTO organisation_role_assignments (organisation_id, role_id) VALUES ($1, $2)",
          [full.id, roleId],
        );
      }
      const body = await read(`/v1/public/organisations/${full.slug}`);
      expect(body).toEqual({
        slug: full.slug,
        title: "Фарма 5006",
        logoUrl: expect.stringContaining("5006.webp") as string,
        roles: ["Инвестор", "Клиническая площадка"],
        description: "Описание",
      });
      expect(PublicOrganisationSchema.parse(body)).toEqual(body);

      // The logo rule off reads as no logo; absent fields are empty.
      const bare = await organisation({
        logo_ref: "taxonomy/partners/logos/hidden.webp",
        public_logo_visible: false,
      });
      expect(await read(`/v1/public/organisations/${bare.slug}`)).toEqual({
        slug: bare.slug,
        title: "Партнёр 5006",
        logoUrl: null,
        roles: [],
        description: null,
      });
    });

    it("032 EARS-15: when the organisation is unknown, draft, retired, name-hidden or catalogue-hidden, the system shall answer one and the same 404 on every read, to a guest and to a signed-in visitor", async () => {
      const refused = [
        { slug: `no-such-partner-${randomUUID()}` },
        await organisation({ status: "draft", first_published_at: null }),
        await organisation(RETIRED),
        await organisation({ public_name_visible: false }),
        await organisation({ catalogue_hidden: true }),
        // An organisation is read by its address only.
        { slug: (await organisation()).id },
      ];
      for (const [reads, sessions] of [
        [PUBLIC_READS, [null, sid]],
        [SIGNED_IN_READS, [sid]],
      ] as const) {
        const answers: unknown[] = [];
        for (const url of reads) {
          for (const session of sessions) {
            for (const { slug } of refused) {
              const res = await get(url(slug), session);
              // The requested address and the request's own trace id differ.
              const { traceId, instance, ...body } = JSON.parse(
                res.payload,
              ) as { traceId: string; instance?: string };
              expect(traceId).toBeTruthy();
              expect(instance ?? slug).toContain(slug);
              expect(res.payload).not.toContain("Партнёр 5006");
              answers.push([res.statusCode, body]);
            }
          }
        }
        expect(answers[0]).toMatchObject([
          404,
          { errorCode: "RESOURCE_NOT_FOUND" },
        ]);
        for (const answer of answers) expect(answer).toEqual(answers[0]);
      }
    });

    it("032 EARS-15: the number of organisations shall keep its own address", async () => {
      const res = await get("/v1/public/organisations/count");
      expect(res.statusCode).toBe(200);
      expect(Object.keys(JSON.parse(res.payload) as object)).toEqual(["count"]);
    });

    it("032 EARS-17: the length of a section shall be 1 to 1000, and anything else shall be refused", async () => {
      const { slug } = await organisation();
      for (const [url, session] of [
        [`/v1/public/organisations/${slug}/projects`, null],
        [`/v1/public/organisations/${slug}/experts`, null],
        [`/v1/organisations/${slug}/experts`, sid],
        [`/v1/organisations/${slug}/events`, sid],
      ] as const) {
        for (const query of ["limit=0", "limit=1001", "limit=x", "cursor=a"]) {
          expect(
            (await get(`${url}?${query}`, session)).statusCode,
            `${url} ${query}`,
          ).toBe(400);
        }
        expect((await get(`${url}?limit=1000`, session)).statusCode).toBe(200);
      }
    });

    // ── Projects ──────────────────────────────────────────────────────────

    it("032 EARS-17: when the organisation takes part in public projects in any role, the system shall list each once, as the card and in the order of the projects catalogue, with the number of all of them", async () => {
      const partner = await organisation();
      const other = await organisation();
      const completed = await project(partner.id, {
        stage: "completed",
        display_position: 1,
      });
      const later = await project(partner.id, { display_position: 9 });
      const first = await project(
        partner.id,
        { display_position: 2 },
        { link: { role_id: CLINICAL_BASE } },
      );
      // Not in the list: no result, a draft, a retired link, another partner's.
      await project(partner.id, {}, { result: false });
      await project(partner.id, { status: "draft", first_published_at: null });
      await project(partner.id, {}, { link: RETIRED });
      await project(other.id);

      const page = await projectsOf(partner.slug);
      expect(slugsOf(page)).toEqual([first.slug, later.slug, completed.slug]);
      expect(page.total).toBe(3);

      const catalogue = JSON.parse(
        (await get("/v1/public/projects")).payload,
      ) as { data: { slug: string }[] };
      const own = new Set(slugsOf(page));
      expect(page.data).toEqual(
        catalogue.data.filter((card) => own.has(card.slug)),
      );
      expect(await projectsOf((await organisation()).slug)).toEqual({
        data: [],
        total: 0,
      });
    });

    it("032 EARS-17: the system shall give 6 projects first and as many as the length asks for, the total staying the same", async () => {
      const partner = await organisation();
      for (let i = 1; i <= 14; i += 1) {
        await project(partner.id, { display_position: i });
      }
      const first = await projectsOf(partner.slug);
      expect([first.data.length, first.total]).toEqual([6, 14]);
      const wider = await projectsOf(partner.slug, "?limit=18");
      expect([wider.data.length, wider.total]).toEqual([14, 14]);
      expect(slugsOf(wider).slice(0, 6)).toEqual(slugsOf(first));
    });

    // ── Events and experts ────────────────────────────────────────────────

    it("032 EARS-29: when a guest asks for the events or for the signed-in experts, the system shall answer 401, whether the organisation exists or not", async () => {
      const partner = await organisation();
      await event(partner.id, "ended", -DAY, { title: "Тайный эфир 5006" });
      for (const url of SIGNED_IN_READS) {
        for (const slug of [partner.slug, `no-such-${randomUUID()}`]) {
          for (const session of [null, randomUUID()]) {
            const res = await get(url(slug), session);
            expect(res.statusCode, url(slug)).toBe(401);
            expect(res.payload).not.toContain("Тайный");
          }
        }
      }
    });

    it("032 EARS-29: when a session without the role of a signed-in visitor asks for the events or for the signed-in experts, the system shall answer 403 with nothing about the organisation", async () => {
      const partner = await organisation();
      await event(partner.id, "ended", -DAY, { title: "Тайный эфир 5006" });
      const email = await harness.account("partner-page-staff");
      const { rows } = await pool.query<{ zitadel_sub: string }>(
        "SELECT zitadel_sub FROM users WHERE email = $1",
        [email],
      );
      const sub = rows[0]!.zitadel_sub;
      await harness.idp.revokeProjectRole(sub, "doctor_guest");
      await harness.idp.grantProjectRole(sub, "platform_admin");
      const staff = await signIn(app, email);
      expect(await harness.sessionLive(staff)).toBe(true);
      for (const url of SIGNED_IN_READS) {
        for (const slug of [partner.slug, `no-such-${randomUUID()}`]) {
          const res = await get(url(slug), staff);
          expect(res.statusCode, url(slug)).toBe(403);
          expect(res.payload).not.toMatch(/Партнёр|Тайный/);
        }
      }
      // The page such a visitor gets is the guest's: the public reads answer.
      for (const url of PUBLIC_READS) {
        expect((await get(url(partner.slug), staff)).statusCode).toBe(200);
      }
    });

    it("032 EARS-30: when a signed-in visitor reads the events, the system shall group every public one of both audiences, each once, in the order of its group", async () => {
      const partner = await organisation();
      const live = await event(partner.id, "live", -HOUR, {
        audience: "doctors",
      });
      const later = await event(partner.id, "published", 5 * DAY);
      const soon = await event(partner.id, "published", DAY, {
        audience: "doctors",
        link: { role_id: CLINICAL_BASE },
      });
      const archived = await event(partner.id, "in_archive", -400 * DAY);
      const yesterday = await event(partner.id, "ended", -DAY, {
        audience: "doctors",
      });
      // In no group, or not this partner's.
      await event(partner.id, "draft", DAY);
      await event(partner.id, "hidden", -DAY);
      await event(partner.id, "ended", -DAY, {
        row: { record_status: "retired", deleted_at: new Date() },
      });
      await event(partner.id, "ended", -DAY, { link: RETIRED });
      await event((await organisation()).id, "ended", -DAY);

      const page = await eventsOf(partner.slug);
      expect(idsOf(page.live)).toEqual([live]);
      expect(idsOf(page.upcoming)).toEqual([soon, later]);
      expect(idsOf(page.past.data)).toEqual([yesterday, archived]);
      expect(page.past.total).toBe(2);
      expect(page.upcoming.map((card) => card.audience)).toEqual([
        "doctors",
        "experts",
      ]);
      expect(await eventsOf((await organisation()).slug)).toEqual({
        live: [],
        upcoming: [],
        past: { data: [], total: 0 },
      });
    });

    it("032 EARS-30: the length shall cover the past events only, 5 without one, and the number shall count them all", async () => {
      const partner = await organisation();
      for (let i = 1; i <= 12; i += 1) {
        await event(partner.id, "ended", -i * DAY);
      }
      for (let i = 1; i <= 6; i += 1) {
        await event(partner.id, "published", i * DAY);
      }
      const first = await eventsOf(partner.slug);
      expect([
        first.upcoming.length,
        first.past.data.length,
        first.past.total,
      ]).toEqual([6, 5, 12]);
      expect(
        (await eventsOf(partner.slug, "?limit=15")).past.data,
      ).toHaveLength(12);
    });

    it("032 EARS-31: a guest shall get the published experts of the public projects, a signed-in visitor those of the projects and the events together, each person once, in the order of the experts catalogue", async () => {
      const partner = await organisation();
      const [one, two] = [await project(partner.id), await project(partner.id)];
      const hiddenProject = await project(partner.id, {}, { result: false });
      const past = await event(partner.id, "ended", -DAY);
      const coming = await event(partner.id, "published", DAY, {
        audience: "doctors",
      });
      const draftEvent = await event(partner.id, "draft", DAY);
      const foreign = await event(null, "ended", -DAY);

      const both = await expert("Общий", 4, {
        projects: [one.id, two.id],
        events: [past, coming],
      });
      const ofProject = await expert("Проектный", 2, { projects: [two.id] });
      const ofEvent = await expert("Эфирный", 1, { events: [past] });
      const ofComing = await expert("Будущий", 3, { events: [coming] });
      // In neither list.
      await expert("Непубличный", 5, {
        projects: [hiddenProject.id],
        events: [draftEvent, foreign],
      });
      await expert(
        "Снятый",
        6,
        { projects: [one.id], events: [past] },
        RETIRED,
      );
      await expert(
        "Отвязанный",
        7,
        { projects: [one.id], events: [past] },
        {},
        RETIRED,
      );

      const guest = await publicExpertsOf(partner.slug);
      expect(slugsOf(guest)).toEqual([ofProject.slug, both.slug]);
      expect(guest.total).toBe(2);
      const signedIn = await expertsOf(partner.slug);
      expect(slugsOf(signedIn)).toEqual([
        ofEvent.slug,
        ofProject.slug,
        ofComing.slug,
        both.slug,
      ]);
      expect(signedIn.total).toBe(4);
      const narrow = await expertsOf(partner.slug, "?limit=1");
      expect([slugsOf(narrow), narrow.total]).toEqual([[ofEvent.slug], 4]);
      expect(slugsOf(await publicExpertsOf(partner.slug, "?limit=1"))).toEqual([
        ofProject.slug,
      ]);
    });

    it("032 EARS-31: with events and no project, a signed-in visitor shall get the experts of the events and a guest none; 8 come first", async () => {
      const partner = await organisation();
      const past = await event(partner.id, "ended", -DAY);
      for (let i = 1; i <= 9; i += 1) {
        await expert(`Эфирный ${i}`, i, { events: [past] });
      }
      expect(await publicExpertsOf(partner.slug)).toEqual({
        data: [],
        total: 0,
      });
      const signedIn = await expertsOf(partner.slug);
      expect([signedIn.data.length, signedIn.total]).toEqual([8, 9]);
    });

    it("032 EARS-29: no public read of an organisation shall carry its events, their number or an expert known only from them, with a session too", async () => {
      const partner = await organisation({ title: "Открытый партнёр" });
      const own = await project(partner.id);
      const marker = `Закрытый эфир ${randomUUID()}`;
      const eventIds = [
        await event(partner.id, "live", -HOUR, { title: marker }),
        await event(partner.id, "published", DAY, { title: marker }),
        await event(partner.id, "ended", -DAY, { title: marker }),
      ];
      await expert("Проектный", 1, { projects: [own.id] });
      const eventOnly = await expert("Толькоэфирный", 2, { events: eventIds });

      // The signed-in reads do hold them, so the absence below means something.
      expect(JSON.stringify(await eventsOf(partner.slug))).toContain(marker);
      expect(JSON.stringify(await expertsOf(partner.slug))).toContain(
        eventOnly.slug,
      );
      for (const url of PUBLIC_READS) {
        for (const session of [null, sid]) {
          const res = await get(url(partner.slug), session);
          expect(res.statusCode).toBe(200);
          for (const secret of [
            marker,
            "Толькоэфирный",
            eventOnly.slug,
            eventOnly.id,
            ...eventIds,
          ])
            expect(res.payload, url(partner.slug)).not.toContain(secret);
          expect(res.payload.toLowerCase()).not.toMatch(/event|broadcast/);
        }
      }
    });

    // ── The hide setting ──────────────────────────────────────────────────

    it("032 EARS-33: while an organisation is hidden from the catalogue, projects and events shall still name it and the number of partners count it; shown again, it shall open at the same address", async () => {
      const partner = await organisation({ title: `Скрытый ${randomUUID()}` });
      const own = await project(partner.id, {}, { link: { is_primary: true } });
      const eventId = await event(partner.id, "ended", -DAY);
      const title = PublicOrganisationSchema.parse(
        await read(`/v1/public/organisations/${partner.slug}`),
      ).title;
      const count = async () =>
        (await get("/v1/public/organisations/count")).payload;
      const before = await count();
      const named = async () => {
        const reads = [
          `/v1/public/projects/${own.slug}`,
          `/v1/public/projects/${own.slug}/partners`,
          "/v1/public/projects",
        ];
        for (const url of reads) {
          expect((await get(url)).payload, url).toContain(title);
        }
        const { rows } = await pool.query<{ slug: string }>(
          "SELECT slug FROM events WHERE id = $1",
          [eventId],
        );
        const slug = rows[0]!.slug;
        // An event names its partners to a signed-in visitor only (#4985).
        expect((await get(`/v1/public/events/${slug}`)).payload).not.toContain(
          title,
        );
        return (await get(`/v1/events/${slug}/partners`, sid)).payload;
      };
      const shown = await named();

      const setHidden = (value: boolean) =>
        pool.query(
          "UPDATE organisations SET catalogue_hidden = $2 WHERE id = $1",
          [partner.id, value],
        );
      await setHidden(true);
      for (const url of PUBLIC_READS) {
        for (const session of [null, sid]) {
          expect((await get(url(partner.slug), session)).statusCode).toBe(404);
        }
      }
      for (const url of SIGNED_IN_READS) {
        expect((await get(url(partner.slug), sid)).statusCode).toBe(404);
      }
      expect(await named()).toBe(shown);
      expect(shown).toContain(title);
      expect(await count()).toBe(before);

      await setHidden(false);
      expect(
        await read(`/v1/public/organisations/${partner.slug}`),
      ).toMatchObject({ slug: partner.slug, title });
      expect(slugsOf(await projectsOf(partner.slug))).toEqual([own.slug]);
      expect(idsOf((await eventsOf(partner.slug)).past.data)).toEqual([
        eventId,
      ]);
    });

    it("032 EARS-26: a changed link, name rule or publication shall show on the next read, at the same address", async () => {
      const partner = await organisation();
      const own = await project(partner.id, {}, { link: { is_primary: true } });
      const eventId = await event(partner.id, "ended", -DAY);
      await expert("Проектный", 1, { projects: [own.id] });
      const set = (table: string, column: string, id: string, sql: string) =>
        pool.query(`UPDATE ${table} SET ${sql} WHERE ${column} = $1`, [id]);
      const sizes = async () => [
        (await projectsOf(partner.slug)).total,
        (await publicExpertsOf(partner.slug)).total,
        (await eventsOf(partner.slug)).past.total,
      ];
      expect(await sizes()).toEqual([1, 1, 1]);

      const off = "status = 'retired', deleted_at = now()";
      const on = "status = 'active', deleted_at = NULL";
      await set("project_organisations", "project_id", own.id, off);
      expect(await sizes()).toEqual([0, 0, 1]);
      await set("event_organisations", "event_id", eventId, off);
      expect(await sizes()).toEqual([0, 0, 0]);
      await set("project_organisations", "project_id", own.id, on);
      await set("event_organisations", "event_id", eventId, on);
      expect(await sizes()).toEqual([1, 1, 1]);
      await set("events", "id", eventId, "state = 'hidden'");
      expect(await sizes()).toEqual([1, 1, 0]);

      const page = `/v1/public/organisations/${partner.slug}`;
      const partnerOnCard = async () => {
        const { data } = PublicProjectCatalogSchema.parse(
          await read("/v1/public/projects"),
        );
        return data.find((item) => item.slug === own.slug)!.investor;
      };
      expect(await partnerOnCard()).toMatchObject({ title: "Партнёр 5006" });
      await set(
        "organisations",
        "id",
        partner.id,
        "public_name_visible = false",
      );
      expect((await get(page)).statusCode).toBe(404);
      expect(await partnerOnCard()).toBeNull();
      await set(
        "organisations",
        "id",
        partner.id,
        "public_name_visible = true",
      );
      expect((await get(page)).statusCode).toBe(200);
      expect(await partnerOnCard()).toMatchObject({ title: "Партнёр 5006" });
    });
  },
);
