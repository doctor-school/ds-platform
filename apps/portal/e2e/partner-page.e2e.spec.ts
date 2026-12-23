import AxeBuilder from "@axe-core/playwright";
import { MAIN_LANDMARK_RULES } from "@ds/e2e";
import { expectStorefrontNotFound } from "@ds/e2e/not-found-page";
import {
  type APIRequestContext,
  type Page,
  expect,
  test,
} from "@playwright/test";
import type { OrganisationEvents, OrganisationExperts } from "@ds/schemas";

import { LIVE_STAND, provisionLoggedInDoctor } from "./support/doctor-session";

/**
 * 032 V-14, V-16, V-20 (#5006) — the Academy partner page `/partners/{slug}`.
 *
 * Two tiers run this file. On the backend-free CI tier
 * (`playwright.ci.config.ts`) the session double answers the reads of two
 * partners, fails each on request and refuses a session in both ways. On the
 * live tier (`playwright.config.ts`, `E2E_PORTAL_URL` set) the page reads the
 * real API and the golden seed (`packages/db/src/seed/golden/partner-page.ts`).
 */
const LIVE_PORTAL = Boolean(process.env.E2E_PORTAL_URL);
const SESSION_DOUBLE = `http://127.0.0.1:${process.env.STOREFRONT_SESSION_DOUBLE_PORT ?? 3218}`;
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];
const VIEWS = [
  { width: 1280, theme: "light" },
  { width: 1280, theme: "dark" },
  { width: 390, theme: "light" },
  { width: 390, theme: "dark" },
] as const;
const cookieOf = (session: string) => `__Host-ds_session=${session}`;

const region = (page: Page, name: string) =>
  page.getByRole("region", { name, exact: true });
const PROJECTS = "Проекты";
const EVENTS = "Мероприятия";
const GUEST_EXPERTS = "Эксперты проектов";
const ALL_EXPERTS = "Эксперты проектов и мероприятий";
/** Waits: a streamed section takes its place a moment after the page loads. */
const expectHeadings = (page: Page, headings: string[]) =>
  expect(page.locator("[data-expert-section] > h2")).toHaveText(headings);
const projectCards = (page: Page) =>
  region(page, PROJECTS).locator('[data-feed-card="project"]');
const projectTitle = (page: Page) =>
  projectCards(page).first().locator('[lang="ru"]');
const pastEvents = (page: Page) =>
  page.locator('[data-expert-broadcasts="past"] li h3');

/** The bytes a visitor gets for an address: the page and its RSC payload. */
async function answersOf(
  request: APIRequestContext,
  path: string,
  cookie?: string,
): Promise<string[]> {
  const own: Record<string, string> = cookie ? { cookie } : {};
  const texts: string[] = [];
  for (const headers of [own, { ...own, RSC: "1" }]) {
    const res = await request.get(path, { headers });
    expect(res.status(), path).toBe(200);
    texts.push(await res.text());
  }
  const [html, payload] = texts;
  expect(html).toContain("<title>");
  expect(payload).not.toContain("<!DOCTYPE");
  return texts;
}

/**
 * EARS-29 — nothing in the answer names an event of the partner, a person known
 * only from one, or the section that a guest does not have. `secrets` are read
 * from the signed-in reads, so they are the values that would leak.
 */
async function expectNoEventIn(
  request: APIRequestContext,
  path: string,
  secrets: readonly string[],
  cookie?: string,
) {
  expect(secrets.length).toBeGreaterThan(0);
  for (const text of await answersOf(request, path, cookie)) {
    for (const secret of secrets) expect(text).not.toContain(secret);
    expect(text).not.toMatch(
      /мероприят|партнёрский материал|organisation-events|data-expert-broadcasts/i,
    );
  }
}

async function expectFitsAndPassesAxe(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
    "no sideways scroll",
  ).toBe(true);
  const { violations } = await new AxeBuilder({ page })
    .options({ rules: MAIN_LANDMARK_RULES })
    .withTags(WCAG_TAGS)
    // #2189 / #2180 — the leaf exclusions every storefront axe scan carries.
    .exclude('[data-testid="shell-topbar"]')
    .exclude('[data-testid="footer-giant"]')
    .analyze();
  expect(
    violations.map(({ id, nodes }) => ({
      id,
      nodes: nodes.flatMap((node) => node.target),
    })),
  ).toEqual([]);
}

test.describe("032 the partner page over the real API", () => {
  test.skip(
    !LIVE_PORTAL,
    "requires a live Academy portal over the real API (E2E_PORTAL_URL)",
  );
  const FULL = "/partners/golden-partner-full";

  test("032 EARS-15, EARS-16, EARS-19: a guest reads who the partner is, opens a project of it and the way to become an investor", async ({
    page,
  }) => {
    await page.goto(FULL);
    const hero = page.locator("[data-organisation-hero]");
    await expect(hero.getByRole("heading", { level: 1 })).toHaveText(
      "Клиника «Северный мост»",
    );
    await expect(hero.locator('[data-organisation-mark="logo"]')).toBeVisible();
    await expect(hero.locator("[data-organisation-roles]")).toContainText(
      " · ",
    );
    await expectHeadings(page, [PROJECTS, GUEST_EXPERTS]);
    // No own site of the partner and no way to a catalogue that is not open.
    await expect(page.locator('a[href*="severny-most"]')).toHaveCount(0);
    await expect(page.locator('a[href="/partners"]')).toHaveCount(0);

    const title = (await projectTitle(page).textContent()) ?? "";
    await projectCards(page).first().click();
    await expect(page).toHaveURL(/\/projects\/[^/?]+$/);
    await expect(
      page.getByRole("heading", { level: 1, name: title }),
    ).toBeVisible();

    await page.goBack();
    await page.getByRole("link", { name: "Стать инвестором" }).click();
    await expect(page).toHaveURL(/\/investors$/);
  });

  test("032 EARS-17: 14 projects come 6 first, and the length survives a reload and «назад» beside that of the experts", async ({
    page,
  }) => {
    await page.goto(FULL);
    await expect(projectCards(page)).toHaveCount(6);
    const projects = region(page, PROJECTS);
    await expect(projects.getByText("Показаны 6 из 14")).toBeVisible();
    await projects.getByRole("link", { name: "Показать ещё" }).click();
    await expect(projectCards(page)).toHaveCount(14);
    await expect(projects.getByText(/^Показаны/)).toHaveCount(0);

    const experts = region(page, GUEST_EXPERTS);
    await expect(experts.locator("[data-expert-card]")).toHaveCount(8);
    await experts.getByRole("link", { name: "Показать ещё" }).click();
    await expect
      .poll(() => experts.locator("[data-expert-card]").count())
      .toBeGreaterThan(8);
    const people = await experts.locator("[data-expert-card]").count();
    await expect(page).toHaveURL(/\?experts=20&projects=18$/);

    await page.reload();
    await expect(projectCards(page)).toHaveCount(14);
    await expect(experts.locator("[data-expert-card]")).toHaveCount(people);
    await projectCards(page).last().click();
    await expect(page).toHaveURL(/\/projects\//);
    await page.goBack();
    await expect(projectCards(page)).toHaveCount(14);
    await expect(experts.locator("[data-expert-card]")).toHaveCount(people);
  });

  test("032 EARS-16, EARS-17: a partner known only by name and role has a finished page", async ({
    page,
  }) => {
    await page.goto("/partners/golden-partner-name-only");
    await expect(page.locator('[data-organisation-mark="letters"]')).toHaveText(
      "ОК",
    );
    await expect(page.locator("[data-expert-section]")).toHaveCount(0);
    expect(
      (await page.getByRole("main").innerText()).split(/\n+/).filter(Boolean),
    ).toEqual([
      "ОК",
      "ПАРТНЁР АКАДЕМИИ",
      "Общество клинической практики",
      "Профессиональная ассоциация",
      "Здесь может быть ваша организация",
      "Расскажем, как устроено участие в проектах Академии и с чего начать.",
      "Стать инвестором",
    ]);
  });

  test("032 EARS-16: a logo that may not be shown gives way to the letters without a word about it", async ({
    page,
    request,
  }) => {
    for (const slug of [
      "golden-partner-no-logo",
      "golden-partner-logo-hidden",
    ]) {
      await page.goto(`/partners/${slug}`);
      await expect(
        page.locator('[data-organisation-mark="letters"]'),
      ).toBeVisible();
      await expect(page.locator("[data-organisation-hero] img")).toHaveCount(0);
      for (const text of await answersOf(request, `/partners/${slug}`))
        expect(text).not.toMatch(/логотип/i);
    }
  });

  test("032 EARS-15, EARS-20, EARS-33: an organisation that may not be shown and an unknown address answer the same 404 with nothing about it", async ({
    page,
  }) => {
    for (const slug of [
      "golden-partner-name-hidden",
      "golden-partner-catalogue-hidden",
      "golden-partner-never-existed",
    ]) {
      await expectStorefrontNotFound(page, `/partners/${slug}`, "guest");
      expect(await page.content()).not.toMatch(
        /Партнёр со скрытым|Партнёр вне каталога/,
      );
      await expect(
        page.locator(
          'link[rel="canonical"], script[type="application/ld+json"]',
        ),
      ).toHaveCount(0);
    }
  });

  test("032 EARS-20: the metadata name the partner by its public fields, without the logo and its site", async ({
    page,
    baseURL,
  }) => {
    await page.goto(`${FULL}?projects=18`);
    const address = new URL(FULL, baseURL).href;
    await expect(page).toHaveTitle(/Клиника «Северный мост»/);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      address,
    );
    await expect(page.locator('meta[property="og:url"]')).toHaveAttribute(
      "content",
      address,
    );
    await expect(page.locator('meta[property="og:image"]')).toHaveCount(0);
    const data = JSON.parse(
      (await page
        .locator('script[type="application/ld+json"]')
        .textContent()) ?? "",
    ) as Record<string, unknown>;
    expect(data).toEqual({
      "@context": "https://schema.org",
      "@type": "Organization",
      name: "Клиника «Северный мост»",
      description: expect.stringContaining("Проводит совместные") as unknown,
    });
  });

  for (const { width, theme } of VIEWS) {
    test(`032 EARS-27: at ${width} px, ${theme}, the page and a name of 160 characters fit, pass axe and give each card one tab stop`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: theme });
      await page.goto("/partners/golden-partner-long-name");
      await expect(page.locator("html")).toHaveClass(
        theme === "dark" ? /(^|\s)dark(\s|$)/ : /^(?!.*\bdark\b)/,
      );
      const name = page.getByRole("heading", { level: 1 });
      await expect(name).toHaveText(/^Межобластная .* суставов$/);
      expect(
        await name.evaluate((node) => node.scrollWidth <= node.clientWidth),
        "the name wraps in full",
      ).toBe(true);
      await expectFitsAndPassesAxe(page);

      await page.goto(FULL);
      await expect(projectCards(page)).toHaveCount(6);
      await expectFitsAndPassesAxe(page);
      const people = await region(page, GUEST_EXPERTS)
        .locator("[data-expert-card]")
        .evaluateAll((cards) => cards.map((card) => card.getAttribute("href")));
      const works = await region(page, PROJECTS)
        .locator("a[href^='/projects/']")
        .evaluateAll((links) => links.map((link) => link.getAttribute("href")));
      expect(new Set(works).size).toBe(6);
      const stops: (string | null)[] = [];
      await region(page, PROJECTS)
        .locator("a[href^='/projects/']")
        .first()
        .focus();
      for (let stop = 0; stop < 30; stop += 1) {
        const href = await page.evaluate(
          () => document.activeElement?.getAttribute("href") ?? null,
        );
        stops.push(href);
        if (href === "/investors") break;
        await page.keyboard.press("Tab");
      }
      expect(stops).toEqual([
        ...new Set(works),
        `/partners/golden-partner-full?projects=18`,
        ...people,
        `/partners/golden-partner-full?experts=20`,
        "/investors",
      ]);
    });
  }

  test.describe("signed in", () => {
    test.skip(!LIVE_STAND, "requires the IdP and Mailpit of a live stand");

    test("032 EARS-29, EARS-30, EARS-31: a signed-in visitor sees the events and their experts, and no answer to a guest or to an ended session holds any of them", async ({
      page,
      request,
    }) => {
      test.setTimeout(120_000);
      await provisionLoggedInDoctor(page);
      // Read by the page: `page.request` keeps the `Secure` session cookie to itself
      // over the http of a local stand.
      const read = async <T>(path: string) =>
        (await page.evaluate(async (url) => {
          const res = await fetch(url);
          if (!res.ok) throw new Error(`${url}: ${res.status}`);
          return (await res.json()) as unknown;
        }, path)) as T;

      for (const { slug, seen, guest } of [
        {
          slug: "golden-partner-full",
          seen: [PROJECTS, EVENTS, ALL_EXPERTS],
          guest: [PROJECTS, GUEST_EXPERTS],
        },
        {
          slug: "golden-partner-events-only",
          seen: [EVENTS, ALL_EXPERTS],
          guest: [],
        },
      ]) {
        const path = `/partners/${slug}`;
        const { live, upcoming, past } = await read<OrganisationEvents>(
          `/v1/organisations/${slug}/events?limit=1000`,
        );
        const events = [...live, ...upcoming, ...past.data];
        const all = await read<OrganisationExperts>(
          `/v1/organisations/${slug}/experts?limit=1000`,
        );
        const known = await read<OrganisationExperts>(
          `/v1/public/organisations/${slug}/experts?limit=1000`,
        );
        const ofProjects = new Set(known.data.map((person) => person.slug));
        const ofEvents = all.data.filter((one) => !ofProjects.has(one.slug));
        expect(events.length).toBeGreaterThan(0);
        expect(ofEvents.length).toBeGreaterThan(0);

        await page.goto(path);
        await expectHeadings(page, seen);
        await expect(pastEvents(page).first()).toHaveText(past.data[0]!.title);

        const secrets = [
          ...events.flatMap(({ id, title, slug: at }) => [id, title, at]),
          ...ofEvents.flatMap(({ name, slug: at }) => [name, at]),
          "Показаны 5 из",
        ];
        for (const cookie of [undefined, cookieOf("ended-session")]) {
          await expectNoEventIn(request, path, secrets, cookie);
          await expectNoEventIn(request, `${path}?events=15`, secrets, cookie);
        }
        const context = await page.context().browser()!.newContext();
        const other = await context.newPage();
        await other.goto(new URL(path, page.url()).href);
        await expectHeadings(other, guest);
        await context.close();
      }
    });

    test("032 EARS-30: 12 past events come 5 first with their own length, each card leads to the site of its audience, and the page passes axe", async ({
      page,
    }) => {
      test.setTimeout(120_000);
      await provisionLoggedInDoctor(page);
      await page.goto(`${FULL}?projects=18`);
      const events = region(page, EVENTS);
      await expect(
        events.locator("[data-expert-broadcasts] > div:first-child h3"),
      ).toHaveText(["Сейчас", "Предстоящие", "Прошедшие"]);
      await expect(pastEvents(page)).toHaveCount(5);
      await expect(events.getByText("Показаны 5 из 12")).toBeVisible();
      await events.getByRole("link", { name: "Показать ещё" }).click();
      await expect(pastEvents(page)).toHaveCount(12);
      await expect(page).toHaveURL(/\?events=15&projects=18$/);
      await expect(projectCards(page)).toHaveCount(14);
      // A card for doctors is marked and leads to doctor.school, any other stays.
      const cards = await events.locator("li").evaluateAll((items) =>
        items.map((item) => ({
          forDoctors: item.textContent?.includes("Для врачей"),
          href: item.querySelector("a")!.getAttribute("href")!,
        })),
      );
      expect(cards.some((card) => card.forDoctors)).toBe(true);
      for (const { forDoctors, href } of cards)
        expect(href).toMatch(
          forDoctors ? /^https?:\/\/[^/]+\/events\// : /^\/webinars\//,
        );
      for (const { width, theme } of VIEWS) {
        await page.setViewportSize({ width, height: 900 });
        await page.emulateMedia({ colorScheme: theme });
        await page.goto(FULL);
        await expect(events).toBeVisible();
        await expectFitsAndPassesAxe(page);
      }
    });
  });
});

test.describe("032 the partner page against the session double", () => {
  test.describe.configure({ mode: "serial" });
  test.skip(LIVE_PORTAL, "the session double fails and refuses the reads");
  const PAGE = "/partners/double-partner";
  const SECRETS = [
    "Боль в спине: разбор случая",
    "events/double-partner-event",
    "00000000-0000-4000-8000-000000000501",
    "Тайная Анна",
    "double-expert-4",
  ];

  const fail = (read: string) =>
    `${SESSION_DOUBLE}/__public-partner/fail/${read}`;
  const signIn = (page: Page, session = "e2e-doctor") =>
    page.setExtraHTTPHeaders({ cookie: cookieOf(session) });
  test.afterEach(async ({ request }) => {
    for (const read of [
      "organisation",
      "projects",
      "experts",
      "events",
      "all-experts",
    ])
      await request.delete(fail(read));
  });

  test("032 EARS-30, EARS-31: a signed-in visitor sees the event of the partner and the experts of both", async ({
    page,
  }) => {
    await signIn(page);
    await page.goto(PAGE);
    await expectHeadings(page, [PROJECTS, EVENTS, ALL_EXPERTS]);
    await expect(pastEvents(page)).toHaveText(["Боль в спине: разбор случая"]);
    await expect(
      region(page, ALL_EXPERTS).locator("[data-expert-card]"),
    ).toHaveCount(2);
  });

  for (const slug of ["double-partner", "double-partner-events"]) {
    test(`032 EARS-29, EARS-31: no answer of ${slug} to a guest or a refused session holds an event, a person of one or a word about them`, async ({
      request,
    }) => {
      const path = `/partners/${slug}`;
      // The proof is worth something only while a signed-in visitor gets them.
      const [html] = await answersOf(request, path, cookieOf("e2e-doctor"));
      for (const secret of SECRETS) expect(html).toContain(secret);

      for (const session of [undefined, "ended", "no-role"]) {
        const cookie = session && cookieOf(session);
        await expectNoEventIn(request, path, SECRETS, cookie);
        await expectNoEventIn(request, `${path}?events=15`, SECRETS, cookie);
      }
      await request.put(fail("events"));
      for (const session of ["ended", "no-role"])
        await expectNoEventIn(request, path, SECRETS, cookieOf(session));
    });
  }

  test("032 EARS-29: a refused session gets the content of a guest's page, while the events read fails too", async ({
    page,
    request,
  }) => {
    const content = async (session?: string) => {
      await page.setExtraHTTPHeaders(
        session ? { cookie: cookieOf(session) } : {},
      );
      await page.goto(`${PAGE}?events=15`);
      await expect(region(page, GUEST_EXPERTS)).toBeVisible();
      await expect(region(page, PROJECTS)).toBeVisible();
      const html = await page.getByRole("main").innerHTML();
      return html.replace(/_R_[0-9a-zA-Z]+_|_r_[0-9a-z]+_/g, "");
    };
    const guest = await content();
    expect(guest).toContain("Школа кардиологии");
    for (const session of ["ended", "no-role", "unconfirmed"])
      expect(await content(session), session).toBe(guest);
    await request.put(fail("events"));
    for (const session of ["ended", "no-role", "unconfirmed"])
      expect(await content(session), session).toBe(guest);
  });

  for (const { read, heading, failure, back, kept } of [
    {
      read: "projects",
      heading: PROJECTS,
      failure: "Не удалось загрузить проекты",
      back: "Школа кардиологии",
      kept: "Боль в спине: разбор случая",
    },
    {
      read: "events",
      heading: EVENTS,
      failure: "Не удалось загрузить мероприятия",
      back: "Боль в спине: разбор случая",
      kept: "Школа кардиологии",
    },
    {
      read: "all-experts",
      heading: ALL_EXPERTS,
      failure: "Не удалось загрузить экспертов",
      back: "Тайная Анна",
      kept: "Школа кардиологии",
    },
  ]) {
    test(`032 EARS-18: when the read «${read}» fails, the rest of the page stands and «Повторить» brings that section back`, async ({
      page,
      request,
    }) => {
      await signIn(page);
      await page.setViewportSize({ width: 390, height: 844 });
      await request.put(fail(read));
      const answer = await page.goto(PAGE);
      expect(answer?.status()).toBe(200);
      await expect(
        page.getByRole("heading", { level: 1, name: "Фарма Плюс" }),
      ).toBeVisible();
      const section = region(page, heading);
      await expect(section).toContainText(failure);
      const others = page.getByRole("main");
      await expect(others.getByText(kept).first()).toBeVisible();
      await expectFitsAndPassesAxe(page);

      // A second failure keeps the section and its «Повторить».
      const retry = section.getByRole("button", { name: "Повторить" });
      await retry.click();
      await expect(retry).toBeEnabled();
      await expect(section).toContainText(failure);

      await request.delete(fail(read));
      await retry.click();
      await expect(section.getByText(back).first()).toBeVisible();
      await expect(page.getByText(failure)).toHaveCount(0);
      await expect(others.getByText(kept).first()).toBeVisible();
      // The pressed button is gone: focus stays with the section it was in.
      await expect(
        page.getByRole("group", { name: heading, exact: true }),
      ).toBeFocused();
    });
  }

  for (const { read, heading } of [
    { read: "events", heading: EVENTS },
    { read: "all-experts", heading: ALL_EXPERTS },
  ])
    for (const session of [undefined, "ended", "unconfirmed"])
      test(`032 EARS-29: «Повторить» of «${read}», still failing, with ${session ? `the session «${session}»` : "no session"} opens the page of a guest`, async ({
        page,
        request,
      }) => {
        await signIn(page);
        await request.put(fail(read));
        await page.goto(PAGE);
        const retry = region(page, heading).getByRole("button", {
          name: "Повторить",
        });
        await expect(retry).toBeVisible();
        if (session) await signIn(page, session);
        else await page.setExtraHTTPHeaders({});
        await retry.click();
        await expect(region(page, GUEST_EXPERTS)).toBeVisible();
        await expectHeadings(page, [PROJECTS, GUEST_EXPERTS]);
        await expect(page.getByRole("main")).not.toContainText(/мероприят/i);
      });

  test("032 EARS-15: a failed read of the organisation is the error page, not a 404, and «Повторить» opens the page", async ({
    page,
    request,
  }) => {
    await request.put(fail("organisation"));
    const answer = await page.goto(PAGE);
    expect(answer?.status()).not.toBe(404);
    await expect(
      page.getByText("Не удалось загрузить страницу партнёра"),
    ).toBeVisible();
    await request.delete(fail("organisation"));
    await page.getByRole("button", { name: "Повторить" }).click();
    await expect(
      page.getByRole("heading", { level: 1, name: "Фарма Плюс" }),
    ).toBeVisible();
  });
});
