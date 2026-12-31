import type { OrganisationEventCounts, OrganisationEvents } from "@ds/schemas";
import { type Page, expect, test } from "@playwright/test";

import { LIVE_STAND, provisionLoggedInDoctor } from "./support/doctor-session";
import {
  VIEWS,
  answersOf,
  cookieOf,
  expectFitsAndPassesAxe,
  openIn,
} from "./support/public-page";

/**
 * 032 V-15, V-16, V-20 (#5007) — the Academy partners catalogue `/partners` and
 * every link that leads to it.
 *
 * Two tiers run this file. On the live tier (`playwright.config.ts`,
 * `E2E_PORTAL_URL` set) the page reads the real API and the golden seed: 62
 * partners. On the backend-free CI tier (`playwright.ci.config.ts`) the session
 * double answers the states a seeded platform does not have: the failed read,
 * nobody published, a refused session. What the list module does with any list is
 * proved in `@ds/listing`.
 */
const LIVE_PORTAL = Boolean(process.env.E2E_PORTAL_URL);
const SESSION_DOUBLE = `http://127.0.0.1:${process.env.STOREFRONT_SESSION_DOUBLE_PORT ?? 3218}`;

const CATALOGUE = "/partners";
const TITLE = "С кем мы работаем";
const LEAD =
  "Компании, клиники и образовательные организации, с которыми работает Doctor.School.";
const NOBODY = "Фармкомм";
const CLINIC = "Клиника «Северный мост»";

const cards = (page: Page) => page.locator("a[data-organisation-card]");
const names = (page: Page) =>
  cards(page).locator("> span:last-child > span:first-child");
const counts = (page: Page) => page.locator("[data-organisation-counts]");
const count = (page: Page) => page.getByTestId("list-count");
const bar = (page: Page) => page.getByTestId("list-bar");
const search = (page: Page) =>
  bar(page).getByRole("searchbox", { name: "Название" });
const more = (page: Page) => page.getByRole("link", { name: "Показать ещё" });
const plate = (page: Page) => page.locator("[data-action-plate]");
const invest = (page: Page) =>
  page.getByRole("link", { name: "Стать инвестором" });
const atCatalogue = (url: URL) => url.pathname === CATALOGUE;

async function pickRole(page: Page, title: string) {
  await bar(page).getByRole("combobox", { name: "Роль" }).click();
  await page.getByRole("option", { name: title }).click();
  // The list stays open for the next pick.
  await page.keyboard.press("Escape");
}

test.describe("032 the partners catalogue over the real API", () => {
  test.skip(
    !LIVE_PORTAL,
    "requires a live Academy portal over the real API (E2E_PORTAL_URL)",
  );

  test("032 EARS-25, EARS-21, EARS-22, EARS-19 @journey: a visitor finds a partner by role and name, opens the page and returns to the same list", async ({
    page,
  }) => {
    await page.goto("/");
    const header = page.getByTestId("storefront-header");
    await header.getByRole("link", { name: "Партнёры", exact: true }).click();
    await expect(page).toHaveURL(atCatalogue);
    await expect(
      page.getByRole("heading", { level: 1, name: TITLE }),
    ).toBeVisible();
    await expect(page.getByText(LEAD, { exact: true })).toBeVisible();
    await expect(cards(page)).toHaveCount(24);
    await expect(count(page)).toHaveText(
      /^Всего: \d+ партнёр(а|ов)? · показаны первые 24$/,
    );
    for (const chrome of [header, page.getByRole("contentinfo")])
      await expect(
        chrome.getByRole("link", { name: "Партнёры", exact: true }),
      ).toHaveAttribute("aria-current", "page");

    await pickRole(page, "Клиническая площадка");
    await expect(count(page)).toHaveText(/^Найдено: \d+ партнёр(а|ов)?/);
    const roles = cards(page).locator("[data-organisation-roles]");
    for (const text of await roles.allTextContents())
      expect(text).toContain("Клиническая площадка");
    await search(page).pressSequentially("северный");
    await expect(names(page)).toHaveText([CLINIC]);
    const list = page.url();
    await cards(page).click();
    await expect(
      page.getByRole("heading", { level: 1, name: CLINIC }),
    ).toBeVisible();
    await expect(
      header.getByRole("link", { name: "Партнёры", exact: true }),
    ).toHaveAttribute("aria-current", "true");
    await expect(
      page
        .getByRole("navigation", { name: "Навигация" })
        .getByRole("link", { name: "Партнёры" }),
    ).toHaveAttribute("href", CATALOGUE);

    await page.goBack();
    await expect(page).toHaveURL(list);
    await expect(names(page)).toHaveText([CLINIC]);
    await expect(search(page)).toHaveValue("северный");
    await expect(bar(page).locator("[data-facet-chip]")).toHaveCount(2);

    await page.goForward();
    await page.getByRole("link", { name: "Все партнёры" }).click();
    await expect(page).toHaveURL(atCatalogue);
    await expect(cards(page)).toHaveCount(24);
  });

  test("032 EARS-23 @journey: a visitor whom no partner matched is told so, can clear the search and still reaches «Стать инвестором»", async ({
    page,
  }) => {
    await page.goto(`${CATALOGUE}?q=${encodeURIComponent(NOBODY)}`);
    await expect(
      page.getByText(`Партнёра «${NOBODY}» в каталоге нет`),
    ).toBeVisible();
    await expect(plate(page)).toContainText(
      "Здесь может быть ваша организация",
    );
    await page.getByRole("link", { name: "Сбросить всё" }).first().click();
    await expect(cards(page)).toHaveCount(24);
    await page.goBack();
    await invest(page).click();
    await expect(page).toHaveURL(/\/investors$/);
  });

  test("032 EARS-22: the next 24 are added until nobody is left, and the length and the place survive a reload and «назад»", async ({
    page,
  }) => {
    await page.goto(CATALOGUE);
    const first = await names(page).allTextContents();
    await more(page).click();
    await expect(page).toHaveURL(/\?count=48$/);
    await expect(cards(page)).toHaveCount(48);
    expect((await names(page).allTextContents()).slice(0, 24)).toEqual(first);
    await more(page).click();
    await expect(page).toHaveURL(/\?count=72$/);
    await expect(cards(page).nth(48)).toBeVisible();
    const all = await cards(page).count();

    await page.reload();
    await expect(cards(page)).toHaveCount(all);
    const late = cards(page).nth(all - 3);
    await late.scrollIntoViewIfNeeded();
    await late.click();
    await expect(page.getByText("Партнёр Академии")).toBeVisible();
    await page.goBack();
    await expect(cards(page)).toHaveCount(all);
    await expect(late).toBeInViewport();
  });

  test("032 EARS-15, EARS-20, EARS-21, EARS-22: the list, its count line and its search hold exactly the organisations whose page opens", async ({
    page,
    request,
  }) => {
    test.setTimeout(120_000);
    await page.goto(`${CATALOGUE}?count=1000`);
    await expect(more(page)).toHaveCount(0);
    const paths = await cards(page).evaluateAll((links) =>
      links.map((link) => link.getAttribute("href")!),
    );
    expect(new Set(paths).size).toBe(paths.length);
    await expect(count(page)).toHaveText(
      new RegExp(`^Всего: ${paths.length} партнёр(а|ов)?$`),
    );
    for (const path of paths)
      expect((await request.get(path)).status(), path).toBe(200);

    for (const [slug, title] of [
      ["golden-partner-name-hidden", "Партнёр со скрытым названием"],
      ["golden-partner-catalogue-hidden", "Партнёр вне каталога"],
    ] as const) {
      expect(paths).not.toContain(`${CATALOGUE}/${slug}`);
      expect((await request.get(`${CATALOGUE}/${slug}`)).status()).toBe(404);
      await page.goto(`${CATALOGUE}?q=${encodeURIComponent(title)}`);
      await expect(
        page.getByText(`Партнёра «${title}» в каталоге нет`),
      ).toBeVisible();
      await expect(cards(page)).toHaveCount(0);
      expect(await page.content()).not.toContain(slug);
    }
  });

  test("032 EARS-20: the catalogue's metadata carry the lead of the page and its address without a search, a role or a length", async ({
    page,
    baseURL,
  }) => {
    await page.goto(
      `${CATALOGUE}?q=${encodeURIComponent("клиника")}&role=investor&count=48`,
    );
    const address = new URL(CATALOGUE, baseURL).href;
    await expect(page).toHaveTitle(/^Партнёры/);
    for (const [selector, name, value] of [
      ['link[rel="canonical"]', "href", address],
      ['meta[property="og:url"]', "content", address],
      ['meta[property="og:type"]', "content", "website"],
      ['meta[name="description"]', "content", LEAD],
      ['meta[property="og:description"]', "content", LEAD],
    ] as const)
      await expect(page.locator(selector)).toHaveAttribute(name, value);
  });

  for (const view of VIEWS) {
    test(`032 EARS-27: at ${view.width} px, ${view.theme}, the catalogue and a name of 160 characters fit, pass axe and give each card one tab stop named by its organisation`, async ({
      page,
    }) => {
      await openIn(page, view, CATALOGUE);
      await expect(cards(page)).toHaveCount(24);
      await expectFitsAndPassesAxe(page);
      const long = names(page).filter({ hasText: /^Межобластная / });
      expect(
        await long.evaluate(
          (node) =>
            node.scrollWidth <= node.clientWidth &&
            node.scrollHeight <= node.clientHeight + 1,
        ),
        "the name wraps in full",
      ).toBe(true);

      await search(page).focus();
      await page.keyboard.press("Tab");
      await expect(page.locator(":focus")).toHaveAccessibleName("Роль");
      for (const card of await cards(page).all()) {
        await page.keyboard.press("Tab");
        await expect(card).toBeFocused();
        const lines = await card
          .locator("> span:last-child > span")
          .allTextContents();
        await expect(card).toHaveAccessibleName(lines.join(" "));
      }
      await page.keyboard.press("Tab");
      await expect(page.locator(":focus")).toHaveAccessibleName("Показать ещё");
      await page.keyboard.press("Tab");
      await expect(page.locator(":focus")).toHaveAccessibleName(
        "Стать инвестором",
      );

      await page.goto(
        `${CATALOGUE}?q=${encodeURIComponent(NOBODY)}&role=investor`,
      );
      await expect(page.getByText("Никого не нашли")).toBeVisible();
      await expectFitsAndPassesAxe(page);
    });
  }

  test.describe("signed in", () => {
    test.skip(!LIVE_STAND, "requires the IdP and Mailpit of a live stand");

    test("032 EARS-32, EARS-30, EARS-31, EARS-29: a signed-in visitor sees on each card the number of events of its page, through paging, search and role, and a guest sees none", async ({
      page,
      request,
    }) => {
      test.setTimeout(180_000);
      await provisionLoggedInDoctor(page);
      // Read by the page: `page.request` keeps the `Secure` session cookie to
      // itself over the http of a local stand.
      const read = async <T>(path: string) =>
        (await page.evaluate(async (url) => {
          const res = await fetch(url);
          if (!res.ok) throw new Error(`${url}: ${res.status}`);
          return (await res.json()) as unknown;
        }, path)) as T;
      const { counts: known } = await read<OrganisationEventCounts>(
        "/v1/organisations/event-counts",
      );
      const numbers = new Map(known.map((one) => [one.slug, one.eventCount]));
      expect(numbers.get("golden-partner-full")).toBeGreaterThan(0);
      for (const slug of [
        "golden-partner-full",
        "golden-partner-events-only",
      ]) {
        const { live, upcoming, past } = await read<OrganisationEvents>(
          `/v1/organisations/${slug}/events?limit=1000`,
        );
        expect(numbers.get(slug), slug).toBe(
          live.length + upcoming.length + past.total,
        );
      }

      /** Every card on the screen names its number of events, or nothing. */
      const expectNumbers = async () => {
        const shown = await cards(page).evaluateAll((links) =>
          links.map((link) => ({
            slug: link.getAttribute("href")!.split("/").at(-1)!,
            events: Number(
              /(\d+) мероприяти/.exec(link.textContent ?? "")?.[1] ?? 0,
            ),
          })),
        );
        expect(shown).toEqual(
          shown.map(({ slug }) => ({ slug, events: numbers.get(slug) ?? 0 })),
        );
      };
      await page.goto(CATALOGUE);
      await expect(page.getByText(LEAD, { exact: true })).toBeVisible();
      await expect(cards(page)).toHaveCount(24);
      await expectNumbers();
      await more(page).click();
      await expect(cards(page)).toHaveCount(48);
      await expectNumbers();
      await pickRole(page, "Клиническая площадка");
      await expect(count(page)).toHaveText(/^Найдено/);
      await expectNumbers();
      await search(page).pressSequentially("северный");
      await expect(names(page)).toHaveText([CLINIC]);
      await expectNumbers();
      await expect(counts(page)).toHaveText(
        new RegExp(
          `^\\d+ проект(а|ов)? · ${numbers.get("golden-partner-full")} мероприяти[еяй]$`,
        ),
      );

      for (const cookie of [undefined, cookieOf("ended-session")])
        for (const path of [CATALOGUE, `${CATALOGUE}?count=1000`])
          for (const text of await answersOf(request, path, cookie))
            expect(text).not.toMatch(/мероприят|eventCount|event-counts/i);

      await page.goto(CATALOGUE);
      await expectFitsAndPassesAxe(page);
    });
  });
});

test.describe("032 the partners catalogue against the session double", () => {
  test.describe.configure({ mode: "serial" });
  test.skip(LIVE_PORTAL, "the session double answers these states");

  const state = (name: "empty" | "list") =>
    `${SESSION_DOUBLE}/__partners-catalogue/${name}`;
  const FAIL_COUNTS = `${SESSION_DOUBLE}/__public-partner/fail/event-counts`;
  test.afterEach(async ({ request }) => {
    await request.delete(state("list"));
    await request.delete(FAIL_COUNTS);
  });

  for (const view of VIEWS) {
    test(`032 EARS-23, EARS-27: at ${view.width} px, ${view.theme}, a failed read says so beside the closing block, and «Повторить» brings the list`, async ({
      page,
      request,
    }) => {
      await openIn(page, view, CATALOGUE);
      const failure = page.getByText("Не удалось загрузить партнёров");
      await expect(failure).toBeVisible();
      await expect(plate(page)).toContainText(
        "Здесь может быть ваша организация",
      );
      await expectFitsAndPassesAxe(page);

      await request.put(state("list"));
      await page.getByRole("button", { name: "Повторить" }).click();
      await expect(names(page)).toHaveText(["Фарма Плюс", "Верба Мед"]);
      await expect(failure).toHaveCount(0);
      await expect(page.locator("body")).not.toBeFocused();
    });

    test(`032 EARS-23, EARS-27: at ${view.width} px, ${view.theme}, a catalogue with nobody in it is one invitation without a search`, async ({
      page,
      request,
    }) => {
      await request.put(state("empty"));
      await openIn(page, view, CATALOGUE);
      await expect(plate(page)).toHaveCount(1);
      await expect(plate(page)).toContainText(
        "Здесь появятся партнёры Академии",
      );
      await expect(bar(page)).toHaveCount(0);
      await expect(invest(page)).toHaveAttribute("href", "/investors");
      await expectFitsAndPassesAxe(page);
    });
  }

  test("032 EARS-23: a search with no match says so, keeps the way to «Стать инвестором» and is cleared by «Сбросить всё»", async ({
    page,
    request,
  }) => {
    await request.put(state("list"));
    await page.goto(CATALOGUE);
    await search(page).pressSequentially(NOBODY);
    await expect(
      page.getByText(`Партнёра «${NOBODY}» в каталоге нет`),
    ).toBeVisible();
    await expect(cards(page)).toHaveCount(0);
    await expect(plate(page)).toContainText(
      "Здесь может быть ваша организация",
    );
    await expect(invest(page)).toHaveAttribute("href", "/investors");
    await page.getByRole("link", { name: "Сбросить всё" }).first().click();
    await expect(names(page)).toHaveText(["Фарма Плюс", "Верба Мед"]);
  });

  test("032 EARS-32, EARS-29: the event numbers are for a signed-in visitor, and no answer to a guest or a refused session holds one or a word about them", async ({
    page,
    request,
  }) => {
    await request.put(state("list"));
    const signedIn = { cookie: cookieOf("e2e-doctor") };
    await page.setExtraHTTPHeaders(signedIn);
    await page.goto(CATALOGUE);
    await expect(counts(page)).toHaveText([
      "1 проект · 1 мероприятие",
      "1 мероприятие",
    ]);
    // The page it opens is proved on the double by `partner-page.e2e.spec.ts`,
    // the file that switches the reads of that page.
    await expect(cards(page).first()).toHaveAttribute(
      "href",
      `${CATALOGUE}/double-partner`,
    );

    const query = `${CATALOGUE}?role=investor&count=48`;
    for (const session of [undefined, "ended", "no-role", "unconfirmed"])
      for (const path of [CATALOGUE, query])
        for (const text of await answersOf(
          request,
          path,
          session && cookieOf(session),
        )) {
          expect(text).toContain("Верба Мед");
          expect(text).not.toMatch(/мероприят|eventCount|event-counts/i);
        }
  });

  test("032 EARS-32: when the event numbers cannot be read, the cards stay without them and the search works", async ({
    page,
    request,
  }) => {
    await request.put(state("list"));
    await request.put(FAIL_COUNTS);
    await page.setExtraHTTPHeaders({ cookie: cookieOf("e2e-doctor") });
    await page.goto(CATALOGUE);
    await expect(counts(page)).toHaveText(["1 проект"]);
    await expect(page.getByText(/Не удалось/)).toHaveCount(0);
    await search(page).pressSequentially("фарма");
    await expect(names(page)).toHaveText(["Фарма Плюс"]);
  });
});
