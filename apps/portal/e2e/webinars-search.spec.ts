import { type Page, expect, test } from "@playwright/test";

import { VIEWS, expectFitsAndPassesAxe, openIn } from "./support/public-page";

/**
 * 050 V-7, V-9 (#4822) — the Academy events page `/webinars` on the list module:
 * the search by title in the feed, the month, «Идёт сейчас» and the sheet, and a
 * link with one wrong value. The doctor page has its half in
 * `apps/doctor/e2e/events-url-state.spec.ts`.
 *
 * A live-tier spec (`playwright.config.ts`, `E2E_PORTAL_URL`): the page reads the
 * real API over the golden seed, whose «(эталон)» events carry fixed titles. The
 * numbers come from the read the page is drawn from.
 */
const LIVE = "Идущий сейчас эфир Академии (эталон)";
const LATER = "Предстоящий эфир (эталон)";
/** The words of both titles, in another order and case, with extra spaces. */
const TYPED = "ЭТАЛОН   эфир";
const NOTHING = "гомеопатия";

interface Option {
  value: string;
  label: string;
  count: number;
}
interface FeedRead {
  data: { slug: string; title: string; startsAt: string }[];
  total: number;
  facets: { project: Option[]; expert: Option[]; topic: Option[] };
}
async function feedRead(
  page: Page,
  query: Record<string, string> = {},
): Promise<FeedRead> {
  const response = await page.request.get(
    `/v1/public/events?${new URLSearchParams({ timeframe: "upcoming", ...query })}`,
  );
  expect(response.ok()).toBe(true);
  return (await response.json()) as FeedRead;
}

const cards = (page: Page) =>
  page.getByTestId("events-feed").locator("[data-webinar-card]");
const strips = (page: Page) => page.getByTestId("events-live-block");
const panel = (page: Page) =>
  page.getByTestId("events-column").getByRole("region", { name: "Фильтры" });
const search = (page: Page) =>
  panel(page).getByRole("searchbox", { name: "Поиск по названию" });
const at = (query: Record<string, string>) =>
  `/webinars?${new URLSearchParams(query)}`;

test.skip(
  !process.env.E2E_PORTAL_URL,
  "requires a live Academy portal over the real API (E2E_PORTAL_URL)",
);

test.describe("the Academy events search", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test("050 EARS-5, EARS-23 @journey: a visitor finds an event by the words of its title, and the feed, «Идёт сейчас» and the month show the same set", async ({
    page,
    browser,
    baseURL,
  }) => {
    await page.goto("/webinars");
    await expect(search(page)).toHaveAttribute(
      "placeholder",
      "Например, программа",
    );
    // From the first letter on a freshly opened page the field keeps the focus.
    await search(page).click();
    for (const letter of TYPED) {
      await page.keyboard.type(letter, { delay: 60 });
      await expect(search(page)).toBeFocused();
    }
    await expect(panel(page).getByText("Применено: 1")).toBeVisible();
    await expect(cards(page)).toHaveCount(2);
    await expect(search(page)).toBeFocused();
    await expect(search(page)).toHaveValue(TYPED);
    await expect(cards(page).nth(0)).toContainText(LIVE);
    await expect(cards(page).nth(1)).toContainText(LATER);
    await expect(strips(page).getByRole("link", { name: LIVE })).toBeVisible();
    await expect(strips(page)).not.toContainText("Прямой эфир");
    const found = page.url();

    await page.reload();
    await expect(cards(page)).toHaveCount(2);
    await expect(search(page)).toHaveValue(TYPED);

    const later = (await feedRead(page, { q: TYPED })).data.at(-1)!;
    await page.getByTestId("events-view-switch").click();
    await expect(page.getByTestId("events-month-view")).toBeVisible();
    await expect(search(page)).toHaveValue(TYPED);
    await page.goto(
      at({ view: "month", month: later.startsAt.slice(0, 7), q: TYPED }),
    );
    const grid = page.getByTestId("month-grid-desktop");
    await expect(grid.getByRole("link", { name: LATER })).toBeVisible();
    for (const pill of await grid.locator('a[href^="/webinars/"]').all())
      expect(await pill.textContent()).toMatch(/эталон/);

    // The same link for somebody else.
    const guest = await browser.newContext({
      ...(baseURL ? { baseURL } : {}),
      viewport: { width: 1280, height: 900 },
    });
    const other = await guest.newPage();
    await other.goto(found);
    await expect(cards(other)).toHaveCount(2);
    await expect(search(other)).toHaveValue(TYPED);
    await guest.close();
  });

  test("050 EARS-9: typing leaves one history step, a facet adds its own, and «ё» is «е»", async ({
    page,
  }) => {
    await page.goto("/webinars");
    await search(page).pressSequentially("на приеме", { delay: 40 });
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/q=/);
    await expect(cards(page).first()).toContainText("на приёме");
    const [topic] = (
      await feedRead(page, { q: "на приеме" })
    ).facets.topic.filter((option) => option.count > 0);
    const group = panel(page).getByRole("group", { name: "Тема" });
    await group.getByRole("combobox").click();
    await page.getByRole("option", { name: topic!.label, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`topic=${topic!.value}`));
    await page.keyboard.press("Escape");
    await expect(panel(page).getByText("Применено: 2")).toBeVisible();

    await page.goBack();
    await expect(page).not.toHaveURL(/topic=/);
    await expect(page).toHaveURL(/q=/);
    await expect(search(page)).toHaveValue("на приеме");
    await panel(page).getByRole("link", { name: "Сбросить" }).click();
    await expect(page).toHaveURL(
      (url) => url.pathname === "/webinars" && url.search === "",
    );
    await expect(search(page)).toHaveValue("");
    await expect(panel(page)).toBeFocused();
  });

  test("050 EARS-14: a short result is in view beside a panel scrolled to the top of the screen", async ({
    page,
  }) => {
    await page.goto("/webinars");
    const main = page.getByTestId("events-main-column");
    const rest = (await main.boundingBox())!.y;
    const toPanel = () =>
      panel(page).evaluate((el) =>
        window.scrollBy(0, el.getBoundingClientRect().top - 16),
      );
    await toPanel();
    await search(page).fill(NOTHING);
    const empty = page.getByTestId("events-feed-empty");
    await expect(empty).toContainText(NOTHING);
    await expect(empty).toBeInViewport({ ratio: 1 });

    const [one] = (await feedRead(page, { q: LATER })).data;
    await search(page).fill(one!.title);
    await expect(cards(page)).toHaveCount(1);
    await toPanel();
    await expect(cards(page)).toBeInViewport({ ratio: 1 });

    // At rest the column stands where it always does.
    await page.evaluate(() => window.scrollTo(0, 0));
    expect((await main.boundingBox())!.y).toBeCloseTo(rest, 0);
  });

  test("050 EARS-14: a search nothing matches names itself and is taken away in one press", async ({
    page,
  }) => {
    await page.goto(at({ q: NOTHING }));
    const empty = page.getByTestId("events-feed-empty");
    await expect(empty).toContainText(NOTHING);
    await expect(strips(page)).toHaveCount(0);
    await expect(search(page)).toHaveValue(NOTHING);
    await empty.getByRole("link", { name: "Сбросить фильтры" }).click();
    await expect(cards(page).first()).toBeVisible();
    await expect(search(page)).toHaveValue("");
  });

  test("050 EARS-10: one wrong value in a link costs nothing else: no chip, no count, and the rest applies", async ({
    page,
  }) => {
    const { facets } = await feedRead(page, { q: "выпуск" });
    const topic = facets.topic.find((option) => option.count > 0)!;
    const right = { topic: topic.value, q: "выпуск" };
    const { total } = await feedRead(page, right);
    for (const wrong of [
      { project: "takogo-proekta-net" },
      { project: "Не слаг!" },
      { expert: "takogo-eksperta-net", month: "2026-99" },
    ] as Record<string, string>[]) {
      await page.goto(at({ ...wrong, ...right }));
      await expect(panel(page).getByText("Применено: 2")).toBeVisible();
      await expect(
        panel(page).getByRole("button", { name: /^Убрать: / }),
      ).toHaveText([new RegExp(topic.label)]);
      await expect(cards(page)).toHaveCount(
        total <= 11 ? total : Math.min(total, 10),
      );
    }
  });

  test("050 EARS-11: a filtered page names the plain one as canonical", async ({
    page,
  }) => {
    await page.goto(at({ tense: "past", q: "выпуск" }));
    await expect(page.locator('head link[rel="canonical"]')).toHaveAttribute(
      "href",
      "/webinars?tense=past",
    );
  });

  test("050 EARS-12, EARS-18: «Показать ещё» adds its step without scrolling, and passes the focus to the first added event when the last ones are in", async ({
    page,
  }) => {
    // A picked value one step beyond the first screen: 12–21 events.
    const { facets } = await feedRead(page);
    const [key, value] = Object.entries(facets)
      .flatMap(([name, options]) =>
        options.map((option) => [name, option] as const),
      )
      .find(([, { count }]) => count > 11 && count <= 21)!;
    await page.goto(at({ [key]: value.value }));
    await expect(cards(page)).toHaveCount(10);
    const more = page.getByTestId("events-feed-show-more");
    await more.focus();
    const before = await page.evaluate(() => window.scrollY);
    await page.keyboard.press("Enter");
    await expect(cards(page)).toHaveCount(value.count);
    await expect(more).toHaveCount(0);
    await expect(cards(page).nth(10).getByRole("link").first()).toBeFocused();
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThanOrEqual(
      before,
    );
  });
});

for (const view of VIEWS) {
  test(`050 EARS-17, EARS-18, EARS-23: at ${view.width} px, ${view.theme}, the searched page fits and passes axe${view.width === 390 ? ", and the sheet starts with the search" : ""}`, async ({
    page,
  }) => {
    await openIn(page, view, "/webinars");
    if (view.width === 390) {
      const open = page.getByTestId("events-filter-open");
      await open.click();
      const sheet = page.getByTestId("events-filter-sheet");
      const field = sheet.getByRole("searchbox", { name: "Поиск по названию" });
      const project = sheet.getByRole("group", { name: "Проект" });
      expect((await field.boundingBox())!.y).toBeLessThan(
        (await project.boundingBox())!.y,
      );
      await field.pressSequentially(TYPED, { delay: 60 });
      await expect(page.getByTestId("events-filter-show")).toHaveText(
        "Показать 2 эфира",
      );
      await expect(field).toBeFocused();
      await expectFitsAndPassesAxe(page);
      await page.getByTestId("events-filter-show").click();
      await expect(open).toHaveText("Фильтры (1)");
    } else {
      await search(page).fill(TYPED);
    }
    await expect(cards(page)).toHaveCount(2);
    await expectFitsAndPassesAxe(page);
    await page.goto(at({ q: NOTHING }));
    await expect(page.getByTestId("events-feed-empty")).toBeVisible();
    await expectFitsAndPassesAxe(page);
  });
}
