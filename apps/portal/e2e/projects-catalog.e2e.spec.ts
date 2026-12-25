import { type Page, expect, test } from "@playwright/test";

import { VIEWS, expectFitsAndPassesAxe, openIn } from "./support/public-page";

/**
 * 030 V-9, 050 V-5, V-9 (#4824) — the Academy projects catalogue `/projects` on
 * the list module.
 *
 * Two tiers run this file. On the live tier (`playwright.config.ts`,
 * `E2E_PORTAL_URL` set) the page reads the real API and the golden seed: 21
 * public projects of all three stages. On the backend-free CI tier
 * (`playwright.ci.config.ts`) the session double answers the states a seeded
 * platform does not have: the failed read and no public project. What the list
 * module does with any list is proved in `@ds/listing`.
 */
const LIVE_PORTAL = Boolean(process.env.E2E_PORTAL_URL);
const SESSION_DOUBLE = `http://127.0.0.1:${process.env.STOREFRONT_SESSION_DOUBLE_PORT ?? 3218}`;

const CATALOGUE = "/projects";
const NOTHING = "гомеопатия";
/** Stands in the description of one golden project and in no title. */
const DESCRIBED = { word: "дерматоскопия", title: "Школа дерматовенеролога" };

const cards = (page: Page) => page.locator('[data-feed-card="project"]');
const titles = (page: Page) => page.locator("[data-project-card-link]");
const count = (page: Page) => page.getByTestId("list-count");
const scale = (page: Page) => page.locator("[data-projects-scale]");
const bar = (page: Page) => page.getByTestId("list-bar");
const search = (page: Page) =>
  bar(page).getByRole("searchbox", { name: "Проект" });
const stage = (page: Page, name: string) =>
  page.getByRole("group", { name: "Стадия" }).getByRole("button", { name });
const more = (page: Page) => page.getByRole("link", { name: "Показать ещё" });
const plate = (page: Page) => page.locator("[data-projects-plate]");
const reset = (page: Page) =>
  page.getByRole("link", { name: "Сбросить всё" }).first();
const atCatalogue = (url: URL) => url.pathname === CATALOGUE;

async function pickOutput(page: Page, title: string) {
  await page.getByRole("combobox", { name: "Результат" }).click();
  await page.getByRole("option", { name: title }).click();
  // The list stays open for the next pick.
  await page.keyboard.press("Escape");
}

test.describe("030 the projects catalogue over the real API", () => {
  test.skip(
    !LIVE_PORTAL,
    "requires a live Academy portal over the real API (E2E_PORTAL_URL)",
  );

  test("050 EARS-20, 030 EARS-10 @journey: a visitor finds a project by a word of its description, opens it and returns to the same list", async ({
    page,
    browser,
    baseURL,
  }) => {
    await page.goto("/");
    await page
      .getByTestId("storefront-header")
      .getByRole("link", { name: "Проекты", exact: true })
      .click();
    await expect(page).toHaveURL(atCatalogue);
    await expect(cards(page)).toHaveCount(12);
    await expect(count(page)).toHaveText(
      /^Всего: \d+ проект(а|ов)? · показаны первые 12$/,
    );
    const whole = await scale(page).textContent();

    await search(page).pressSequentially(DESCRIBED.word);
    await expect(titles(page)).toHaveText([DESCRIBED.title]);
    await expect(count(page)).toHaveText("Найдено: 1 проект");
    await expect(scale(page)).toHaveText(whole!);
    const found = page.url();

    await page.reload();
    await expect(titles(page)).toHaveText([DESCRIBED.title]);
    await expect(search(page)).toHaveValue(DESCRIBED.word);

    await titles(page).click();
    await expect(
      page.getByRole("heading", { level: 1, name: DESCRIBED.title }),
    ).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(found);
    await expect(titles(page)).toHaveText([DESCRIBED.title]);
    await expect(search(page)).toHaveValue(DESCRIBED.word);

    // The same link for somebody else.
    const guest = await browser.newContext(baseURL ? { baseURL } : {});
    const other = await guest.newPage();
    await other.goto(found);
    await expect(titles(other)).toHaveText([DESCRIBED.title]);
    await guest.close();

    await reset(page).click();
    await expect(page).toHaveURL(
      (url) => atCatalogue(url) && url.search === "",
    );
    await expect(cards(page)).toHaveCount(12);
    await expect(search(page)).toHaveValue("");
  });

  test("050 EARS-20 @journey: a visitor narrows the projects by stage and result, and each picked value is taken away on its own", async ({
    page,
  }) => {
    await page.goto(CATALOGUE);
    await stage(page, "Скоро").click();
    await expect(page).toHaveURL(/\?stage=soon$/);
    await expect(count(page)).toHaveText(/^Найдено: \d+ проект(а|ов)?/);
    for (const text of await cards(page).allTextContents())
      expect(text).toContain("Скоро");
    // Two stages are «or»; the completed stand last, after the soon ones.
    await stage(page, "Завершён").click();
    await expect(page).toHaveURL(/stage=soon&stage=completed$/);
    const badges = await cards(page).evaluateAll((nodes) =>
      nodes.map((node) => /Проект(Скоро|Завершён)/.exec(node.textContent)?.[1]),
    );
    expect(new Set(badges)).toEqual(new Set(["Скоро", "Завершён"]));
    expect(badges).toEqual([...badges].sort().reverse());

    // The stage and the result are «and».
    await stage(page, "Скоро").click();
    await pickOutput(page, "Подкаст");
    await expect(page).toHaveURL(
      (url) =>
        url.searchParams.getAll("stage").join() === "completed" &&
        url.searchParams.getAll("output").join() === "podkast",
    );
    await expect(count(page)).toHaveText(/^Найдено/);
    for (const text of await cards(page).allTextContents()) {
      expect(text).toContain("Завершён");
      expect(text).toContain("подкаст");
    }
    await page.getByRole("button", { name: "Убрать фильтр: Подкаст" }).click();
    await expect(page).toHaveURL(/\?stage=completed$/);
    await stage(page, "Завершён").click();
    await expect(page).toHaveURL(
      (url) => atCatalogue(url) && url.search === "",
    );
    await expect(cards(page)).toHaveCount(12);
  });

  test("050 EARS-20, EARS-12, EARS-10: the next 12 are added with the focus kept, and the length and the place survive a reload and «назад» from a project and from its partner", async ({
    page,
  }) => {
    await page.goto(CATALOGUE);
    const first = await titles(page).allTextContents();
    await more(page).click();
    await expect(page).toHaveURL(/\?count=24$/);
    await expect(cards(page).nth(12)).toBeVisible();
    const all = await cards(page).count();
    expect(all).toBeLessThanOrEqual(24);
    expect((await titles(page).allTextContents()).slice(0, 12)).toEqual(first);
    const last = (await more(page).count()) === 0;
    await expect(last ? titles(page).nth(12) : more(page)).toBeFocused();

    await page.reload();
    await expect(cards(page)).toHaveCount(all);
    const late = titles(page).nth(all - 3);
    const name = (await late.textContent())!;
    await late.scrollIntoViewIfNeeded();
    await late.click();
    await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
    await page.goBack();
    await expect(cards(page)).toHaveCount(all);
    await expect(late).toBeInViewport();

    const partner = page.locator("[data-project-card-partner]").last();
    await partner.scrollIntoViewIfNeeded();
    await partner.click();
    await expect(page).toHaveURL(/\/partners\/[\w-]+$/);
    await page.goBack();
    await expect(cards(page)).toHaveCount(all);
    await expect(partner).toBeInViewport();
  });

  test("050 EARS-14, 030 EARS-10 @journey: a visitor whom no project matched is told so, keeps the scale line and can clear the list or offer a project", async ({
    page,
  }) => {
    await page.goto(`${CATALOGUE}?q=${encodeURIComponent(NOTHING)}`);
    await expect(
      page.getByText(`Проекта «${NOTHING}» в каталоге нет`),
    ).toBeVisible();
    await expect(scale(page)).toBeVisible();
    await expect(cards(page)).toHaveCount(0);
    await reset(page).click();
    await expect(cards(page)).toHaveCount(12);
    await page.goBack();
    await plate(page).getByRole("link", { name: "Предложить проект" }).click();
    await expect(page).toHaveURL(/\/apply$/);
  });

  test("050 EARS-11: the catalogue's metadata carry its address without a search, a pick or a length", async ({
    page,
    baseURL,
  }) => {
    await page.goto(`${CATALOGUE}?q=школа&stage=running&count=24`);
    const address = new URL(CATALOGUE, baseURL).href;
    await expect(page).toHaveTitle("Проекты — Академия Doctor.School");
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      address,
    );
    await expect(page.locator('meta[property="og:url"]')).toHaveAttribute(
      "content",
      address,
    );
  });

  test("050 EARS-17, EARS-20 @journey: at 390 px both facets stand in «Фильтры», which counts what was picked", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(CATALOGUE);
    await expect(search(page)).toBeVisible();
    await expect(page.getByRole("group", { name: "Стадия" })).toHaveCount(0);
    await page.getByRole("button", { name: "Фильтры" }).click();
    const sheet = page.getByRole("dialog", { name: "Фильтры" });
    await stage(page, "Завершён").click();
    await sheet.getByRole("combobox", { name: "Результат" }).click();
    await page.getByRole("option", { name: "Подкаст" }).click();
    await expect(
      sheet.getByRole("button", { name: "Убрать фильтр: Подкаст" }),
    ).toBeVisible();
    await expectFitsAndPassesAxe(page);
    await sheet.getByRole("button", { name: /^Показать \d+$/ }).click();
    await expect(sheet).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Фильтры (2)" }),
    ).toBeFocused();
    await expect(page).toHaveURL(/stage=completed/);
    for (const text of await cards(page).allTextContents())
      expect(text).toContain("Завершён");
  });

  for (const view of VIEWS) {
    test(`050 EARS-17, EARS-18: at ${view.width} px, ${view.theme}, the catalogue fits, passes axe and is walked from the keyboard in reading order`, async ({
      page,
    }) => {
      await openIn(page, view, CATALOGUE);
      await expect(cards(page)).toHaveCount(12);
      await expectFitsAndPassesAxe(page);
      // A long partner's name is cut; it never widens the card past its column.
      const wider = await cards(page).evaluateAll((nodes) =>
        nodes
          .filter((node) => {
            const cell = node.closest("li")!.getBoundingClientRect();
            return node.getBoundingClientRect().right > cell.right + 1;
          })
          .map((node) => node.textContent),
      );
      expect(wider).toEqual([]);

      const inCards = await cards(page)
        .getByRole("link")
        .evaluateAll((links) => links.map((link) => link.textContent!));
      const facets =
        view.width === 390
          ? ["Фильтры"]
          : ["Проект идёт", "Скоро", "Завершён", "РезультатВсе результаты"];
      const expected = [
        ...facets,
        ...inCards,
        "Показать ещё",
        "Предложить проект",
        "Стать партнёром",
      ];
      await search(page).focus();
      const stops: string[] = [];
      for (const _ of expected) {
        await page.keyboard.press("Tab");
        stops.push(
          (await page.evaluate(() => {
            const at = document.activeElement;
            return at?.getAttribute("aria-label") ?? at?.textContent;
          })) ?? "",
        );
      }
      expect(stops).toEqual(expected);

      await page.goto(
        `${CATALOGUE}?q=${encodeURIComponent(NOTHING)}&output=kurs`,
      );
      await expect(page.getByText("Ничего не нашли")).toBeVisible();
      await expectFitsAndPassesAxe(page);
    });
  }
});

test.describe("030 the projects catalogue against the session double", () => {
  test.describe.configure({ mode: "serial" });
  test.skip(LIVE_PORTAL, "the session double answers these states");

  const state = (name: "empty" | "list") =>
    `${SESSION_DOUBLE}/__projects-catalogue/${name}`;
  test.afterEach(async ({ request }) => {
    await request.delete(state("list"));
  });

  for (const view of VIEWS) {
    test(`050 EARS-15, 030 EARS-10: at ${view.width} px, ${view.theme}, a failed read says so beside the closing block, and «Повторить» brings the list`, async ({
      page,
      request,
    }) => {
      await openIn(page, view, CATALOGUE);
      const failure = page.getByText("Не удалось загрузить проекты");
      await expect(failure).toBeVisible();
      await expect(plate(page)).toBeVisible();
      await expect(scale(page)).toHaveCount(0);
      await expect(bar(page)).toHaveCount(0);
      await expectFitsAndPassesAxe(page);

      await request.put(state("list"));
      await page.getByRole("button", { name: "Повторить" }).click();
      await expect(titles(page)).toHaveText([
        "Школа кардиологии",
        "Клуб хирургов",
      ]);
      await expect(failure).toHaveCount(0);
      await expect(page.locator("body")).not.toBeFocused();
    });

    test(`030 EARS-10: at ${view.width} px, ${view.theme}, a catalogue without a public project says that projects are being prepared, without a search`, async ({
      page,
      request,
    }) => {
      await request.put(state("empty"));
      await openIn(page, view, CATALOGUE);
      await expect(page.getByText("Проекты готовятся")).toBeVisible();
      await expect(bar(page)).toHaveCount(0);
      await expect(plate(page)).toBeVisible();
      await expectFitsAndPassesAxe(page);
    });
  }

  test("050 EARS-20, EARS-14: a search finds a word of the description; one with no match says so and is cleared by «Сбросить всё»", async ({
    page,
    request,
  }) => {
    await request.put(state("list"));
    await page.goto(CATALOGUE);
    // A stage that no project is on offers no chip.
    await expect(stage(page, "Скоро")).toBeVisible();
    await expect(stage(page, "Завершён")).toHaveCount(0);
    await search(page).pressSequentially("амбулаторного");
    await expect(titles(page)).toHaveText(["Школа кардиологии"]);
    await search(page).fill(NOTHING);
    await expect(
      page.getByText(`Проекта «${NOTHING}» в каталоге нет`),
    ).toBeVisible();
    await expect(cards(page)).toHaveCount(0);
    await expect(plate(page)).toBeVisible();
    await reset(page).click();
    await expect(titles(page)).toHaveCount(2);
  });
});
