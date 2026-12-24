import { randomUUID } from "node:crypto";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import type pg from "pg";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  OrganisationEventCountsSchema,
  OrganisationEventsSchema,
  PublicOrganisationListSchema,
  PublicOrganisationProjectsSchema,
} from "@ds/schemas";
import { SESSION_COOKIE_NAME } from "../../src/auth/session/session.cookie.js";
import { DRIZZLE_POOL } from "../../src/database/database.tokens.js";
import {
  CLINICAL_BASE,
  INVESTOR,
  partnerRows,
  RETIRED,
} from "../setup/partner-rows.js";
import {
  DEVICE,
  signIn,
  storefrontHarness,
  type StorefrontHarness,
} from "../setup/storefront-harness.js";
import { mediaFile } from "../setup/media-files.js";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const LIST = "/v1/public/organisations";
const COUNTS = "/v1/organisations/event-counts";

// 032 V-12, the event numbers of V-18 and the list part of V-19 (#5007): the
// reads behind the partners catalogue on real Postgres.
describe.skipIf(!process.env.DATABASE_URL || !process.env.IDP_ISSUER)(
  "032 reads of the partners catalogue (e2e)",
  () => {
    let harness: StorefrontHarness;
    let app: NestFastifyApplication;
    let pool: pg.Pool;
    let sid: string;
    let rows: ReturnType<typeof partnerRows>;
    /** A word in the name of a test's own organisations: its search finds them alone. */
    let tag: string;

    beforeAll(async () => {
      harness = await storefrontHarness();
      app = harness.app;
      pool = app.get<pg.Pool>(DRIZZLE_POOL);
      rows = partnerRows(pool);
      sid = await signIn(app, await harness.account("partner-list"));
    });
    beforeEach(() => {
      tag = `t${randomUUID().replaceAll("-", "")}`;
    });
    afterEach(async () => {
      await rows.cleanup();
    });
    afterAll(async () => {
      await harness?.cleanup();
      await harness?.close();
    });

    const partner = (name: string, row: Record<string, unknown> = {}) =>
      rows.organisation({ title: `${name} ${tag}`, ...row });
    const publishedOn = (day: number) => ({
      first_published_at: new Date(Date.UTC(2020, 0, day)),
    });
    const update = (id: string, set: string) =>
      pool.query(`UPDATE organisations SET ${set} WHERE id = $1`, [id]);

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
    const list = async (query = "") =>
      PublicOrganisationListSchema.parse(await read(`${LIST}${query}`));
    /** The test's own organisations, narrowed further by `query`. */
    const own = (query = "") => list(`?q=${tag}${query}`);
    const slugsOf = (body: { data: readonly { slug: string }[] }) =>
      body.data.map((item) => item.slug);
    const optionsOf = (body: Awaited<ReturnType<typeof list>>) =>
      new Map(body.facets.role.map((o) => [o.value, o.count]));
    const eventCounts = async () =>
      new Map(
        OrganisationEventCountsSchema.parse(await read(COUNTS, sid)).counts.map(
          ({ slug, eventCount }) => [slug, eventCount],
        ),
      );

    it("032 EARS-21: the list shall hold every public organisation and no other, those first published earliest first, then by name, whatever fields are empty", async () => {
      const late = await partner("Альфа", publishedOn(3));
      const second = await partner("Бета", publishedOn(2));
      const first = await partner("Альфа", publishedOn(2));
      const early = await partner("Яуза", {
        ...publishedOn(1),
        description: "Описание",
        logo_file_id: await mediaFile(
          pool,
          "logo",
          "taxonomy/partners/logos/5007.webp",
        ),
        website_url: "https://partner.example",
      });
      await partner("Черновик", { status: "draft", first_published_at: null });
      await partner("Снятый", RETIRED);
      await partner("Безымянный", { public_name_visible: false });
      await partner("Скрытый", { catalogue_hidden: true });

      const body = await own();
      expect(slugsOf(body)).toEqual([
        early.slug,
        first.slug,
        second.slug,
        late.slug,
      ]);
      expect(body.total).toBe(4);
      expect(body.data[0]).toEqual({
        slug: early.slug,
        title: `Яуза ${tag}`,
        logoUrl: expect.stringContaining("5007.webp") as string,
        roles: [],
        description: "Описание",
        projectCount: 0,
      });
      expect(body.data[1]).toEqual({
        slug: first.slug,
        title: `Альфа ${tag}`,
        logoUrl: null,
        roles: [],
        description: null,
        projectCount: 0,
      });
    });

    it("032 EARS-21: a hidden logo shall read as none, and the roles of a card shall be the active ones by title", async () => {
      const { id } = await partner("Роли", {
        logo_file_id: await mediaFile(
          pool,
          "logo",
          "taxonomy/partners/logos/hidden.webp",
        ),
        public_logo_visible: false,
      });
      await rows.assign(id, CLINICAL_BASE);
      await rows.assign(id, INVESTOR);
      const retired = await rows.role(`Снятая ${tag}`, [id], RETIRED);
      const body = await own();
      expect(body.data[0]).toMatchObject({
        logoUrl: null,
        roles: ["Инвестор", "Клиническая площадка"],
      });
      expect([...optionsOf(body).keys()]).not.toContain(retired.slug);
    });

    it("032 EARS-22: the search shall look at the name alone, whatever the case and the order of the words", async () => {
      const { slug } = await partner("Клиника Щёголева", {
        description: `Кардиология ${tag}`,
      });
      for (const q of ["щеголева клиника", "ЩЁГОЛЕВА", ""])
        expect(slugsOf(await own(encodeURIComponent(` ${q}`))), q).toEqual([
          slug,
        ]);
      const byDescription = await own(encodeURIComponent(" кардиология"));
      expect([byDescription.data, byDescription.total]).toEqual([[], 0]);
      expect(byDescription.listTotal).toBeGreaterThan(0);
    });

    it("032 EARS-22: the facet shall offer the active roles of public organisations with the matches of the search, and match any of the picked ones", async () => {
      const [one, two, both, none, hidden] = [
        await partner("Один", publishedOn(1)),
        await partner("Два", publishedOn(2)),
        await partner("Оба", publishedOn(3)),
        await partner("Никто", publishedOn(4)),
        await partner("Скрытый", { catalogue_hidden: true }),
      ];
      const a = await rows.role(`А ${tag}`, [one.id, both.id, hidden.id]);
      const b = await rows.role(`Б ${tag}`, [two.id, both.id]);
      const onlyHidden = await rows.role(`В ${tag}`, [hidden.id]);
      const unheld = await rows.role(`Г ${tag}`, []);
      const retired = await rows.role(`Д ${tag}`, [one.id], RETIRED);

      const all = await own();
      expect(slugsOf(all)).toEqual([one, two, both, none].map((o) => o.slug));
      const options = optionsOf(all);
      expect([options.get(a.slug), options.get(b.slug)]).toEqual([2, 2]);
      expect(all.facets.role.find((o) => o.value === a.slug)!.label).toBe(
        `А ${tag}`,
      );
      for (const absent of [onlyHidden, unheld, retired])
        expect(options.has(absent.slug)).toBe(false);

      const picked = await own(`&role=${a.slug}`);
      expect(slugsOf(picked)).toEqual([one.slug, both.slug]);
      expect([picked.total, picked.listTotal]).toEqual([2, all.listTotal]);
      // The options keep their own numbers: a pick does not narrow its facet.
      expect(optionsOf(picked)).toEqual(options);
      const either = await own(`&role=${a.slug}&role=${b.slug}`);
      expect(slugsOf(either)).toEqual([one.slug, two.slug, both.slug]);
      // A role that is no option of the list is ignored (050 EARS-10).
      expect(slugsOf(await own(`&role=${retired.slug}`))).toEqual(slugsOf(all));
      // An option without a match under the search stays at 0.
      const other = await list(`?q=no-such-${tag}`);
      expect(optionsOf(other).get(a.slug)).toBe(0);
    });

    it("032 EARS-21: the number of projects shall be the total of the page's projects read, with the same number of queries for any number of cards", async () => {
      const [many, one, zero] = [
        await partner("Много", publishedOn(1)),
        await partner("Один", publishedOn(2)),
        await partner("Ноль", publishedOn(3)),
      ];
      for (let i = 0; i < 7; i += 1) await rows.project(many.id);
      await rows.project(one.id, {}, { link: { role_id: CLINICAL_BASE } });
      await rows.project(zero.id, {}, { result: false });
      await rows.project(zero.id, {
        status: "draft",
        first_published_at: null,
      });
      await rows.project(zero.id, {}, { link: RETIRED });

      const body = await own();
      expect(body.data.map((card) => card.projectCount)).toEqual([7, 1, 0]);
      for (const card of body.data)
        expect(
          PublicOrganisationProjectsSchema.parse(
            await read(`${LIST}/${card.slug}/projects`),
          ).total,
        ).toBe(card.projectCount);

      const queries = vi.spyOn(pool, "query");
      try {
        await own("&limit=1");
        const forOne = queries.mock.calls.length;
        queries.mockClear();
        await own();
        expect(forOne).toBeGreaterThan(0);
        expect(queries.mock.calls).toHaveLength(forOne);
      } finally {
        queries.mockRestore();
      }
    });

    it("032 EARS-22: the read shall give 24 organisations first and 1 to 1000 on request, and refuse anything else", async () => {
      for (let i = 1; i <= 25; i += 1) await partner("Ряд", publishedOn(i));
      const first = await own();
      expect([first.data.length, first.total]).toEqual([24, 25]);
      const wider = await own("&limit=48");
      expect([wider.data.length, wider.total]).toEqual([25, 25]);
      expect(slugsOf(wider).slice(0, 24)).toEqual(slugsOf(first));
      for (const query of [
        "limit=0",
        "limit=1001",
        "cursor=a",
        "role=Not%20A%20Slug",
        `q=${"a".repeat(161)}`,
      ])
        expect((await get(`${LIST}?${query}`)).statusCode, query).toBe(400);
    });

    it("032 EARS-26, EARS-33: while an organisation is a draft, name-hidden or hidden from the catalogue, it shall be in no card, facet, total or event number; shown again, it shall stand under the same address", async () => {
      const { id, slug } = await partner("Меняется", {
        status: "draft",
        first_published_at: null,
      });
      const { slug: role } = await rows.role(`Роль ${tag}`, [id]);
      await rows.event(id, "ended", -DAY);
      const total = (await list("?limit=1")).listTotal;
      const absent = async () => {
        const body = await own();
        expect([body.data, body.total, body.listTotal]).toEqual([[], 0, total]);
        expect(optionsOf(body).has(role)).toBe(false);
        expect((await eventCounts()).has(slug)).toBe(false);
      };
      const present = async () => {
        const body = await own();
        expect(slugsOf(body)).toEqual([slug]);
        expect([body.total, body.listTotal]).toEqual([1, total + 1]);
        expect(optionsOf(body).get(role)).toBe(1);
        expect((await eventCounts()).get(slug)).toBe(1);
      };
      await absent();
      await update(id, "status = 'published', first_published_at = now()");
      await present();
      await update(id, "public_name_visible = false");
      await absent();
      await update(id, "public_name_visible = true");
      await present();
      await update(id, "catalogue_hidden = true");
      await absent();
      await update(id, "catalogue_hidden = false");
      await present();
    });

    it("032 EARS-29: the event numbers shall refuse a guest with 401, and the list shall say nothing of events, with a session too", async () => {
      const { id, slug: partnerSlug } = await partner("Открытый");
      const marker = `Закрытый эфир ${tag}`;
      const event = await rows.event(id, "ended", -DAY, { title: marker });
      const { slug } = await rows.expert("Толькоэфирный", 1, {
        events: [event],
      });
      for (const session of [null, randomUUID()]) {
        const res = await get(COUNTS, session);
        expect(res.statusCode).toBe(401);
        expect(res.payload).not.toContain(partnerSlug);
      }
      for (const session of [null, sid]) {
        const res = await get(`${LIST}?q=${tag}`, session);
        expect(res.statusCode).toBe(200);
        expect(PublicOrganisationListSchema.parse(res.json()).total).toBe(1);
        for (const secret of [marker, "Толькоэфирный", slug, event])
          expect(res.payload).not.toContain(secret);
        expect(res.payload.toLowerCase()).not.toMatch(/event|broadcast/);
      }
    });

    it("032 EARS-32: the event number of an organisation shall be the events its page shows, of both audiences and in any role; one without events shall have no entry", async () => {
      const [busy, quiet, none, nameHidden, hidden] = [
        await partner("Много"),
        await partner("Один"),
        await partner("Ноль"),
        await partner("Безымянный", { public_name_visible: false }),
        await partner("Скрытый", { catalogue_hidden: true }),
      ];
      await rows.event(busy.id, "live", -HOUR, { audience: "doctors" });
      await rows.event(busy.id, "published", DAY, {
        link: { role_id: CLINICAL_BASE },
      });
      for (let i = 1; i <= 6; i += 1)
        await rows.event(busy.id, "ended", -i * DAY, { audience: "doctors" });
      await rows.event(busy.id, "in_archive", -400 * DAY);
      await rows.event(quiet.id, "ended", -DAY);
      // On no page.
      await rows.event(none.id, "draft", DAY);
      await rows.event(none.id, "hidden", -DAY);
      await rows.event(none.id, "ended", -DAY, { link: RETIRED });
      await rows.event(none.id, "ended", -DAY, {
        row: { record_status: "retired", deleted_at: new Date() },
      });
      await rows.event(nameHidden.id, "ended", -DAY);
      await rows.event(hidden.id, "ended", -DAY);

      const counts = await eventCounts();
      expect([counts.get(busy.slug), counts.get(quiet.slug)]).toEqual([9, 1]);
      for (const { slug } of [none, nameHidden, hidden])
        expect(counts.has(slug)).toBe(false);
      for (const { slug } of [busy, quiet]) {
        const page = OrganisationEventsSchema.parse(
          await read(`/v1/organisations/${slug}/events`, sid),
        );
        expect(page.live.length + page.upcoming.length + page.past.total).toBe(
          counts.get(slug),
        );
      }
    });
  },
);
