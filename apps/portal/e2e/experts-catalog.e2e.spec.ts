import AxeBuilder from "@axe-core/playwright";
import { MAIN_LANDMARK_RULES } from "@ds/e2e";
import { expect, test, type Page } from "@playwright/test";

/**
 * 031 V-5, V-6 (#4828) — the Academy experts catalogue `/experts` and every link
 * that leads to it.
 *
 * Two tiers run this file. On the live tier (`playwright.config.ts`,
 * `E2E_PORTAL_URL` set) the page reads the real API and the golden seed: more
 * published experts than one portion, 21 projects with an expert. On the
 * backend-free CI tier (`playwright.ci.config.ts`) the session double answers
 * the states a seeded platform does not have: the failed read, nobody published,
 * no project to pick. What the list module does with any list is proved in
 * `@ds/listing`.
 */
const LIVE_PORTAL = Boolean(process.env.E2E_PORTAL_URL);
const SESSION_DOUBLE = `http://127.0.0.1:${process.env.STOREFRONT_SESSION_DOUBLE_PORT ?? 3218}`;
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

const CATALOGUE = "/experts";
const TITLE = "Кто стоит за Doctor.School";
const NOBODY = "Иваноо";
const VIEWS = [
  { width: 1280, theme: "light" },
  { width: 1280, theme: "dark" },
  { width: 390, theme: "light" },
  { width: 390, theme: "dark" },
] as const;

const cards = (page: Page) => page.locator("a[data-expert-card]");
const names = (page: Page) => cards(page).locator("p:first-child");
const total = (page: Page) => page.locator("[data-experts-total]");
const count = (page: Page) => page.getByTestId("list-count");
const bar = (page: Page) => page.getByTestId("list-bar");
const search = (page: Page) =>
  bar(page).getByRole("searchbox", { name: "Имя" });
const more = (page: Page) => page.getByRole("link", { name: "Показать ещё" });
const join = (page: Page) => page.getByRole("link", { name: "Присоединиться" });
const invite = (page: Page) => page.locator("[data-experts-invite]");
const atCatalogue = (url: URL) => url.pathname === CATALOGUE;

async function pickProject(page: Page, title: string) {
  await bar(page).getByRole("combobox").click();
  await page.getByRole("option", { name: title }).click();
  // The list stays open for the next pick.
  await page.keyboard.press("Escape");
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

async function openIn(
  page: Page,
  { width, theme }: (typeof VIEWS)[number],
  path = CATALOGUE,
) {
  await page.setViewportSize({ width, height: 900 });
  await page.emulateMedia({ colorScheme: theme });
  await page.goto(path);
  await expect(page.locator("html")).toHaveClass(
    theme === "dark" ? /(^|\s)dark(\s|$)/ : /^(?!.*\bdark\b)/,
  );
}

test.describe("031 the experts catalogue over the real API", () => {
  test.skip(
    !LIVE_PORTAL,
    "requires a live Academy portal over the real API (E2E_PORTAL_URL)",
  );

  test("031 EARS-17, EARS-11, EARS-12, EARS-13, EARS-9 @journey: a visitor finds an expert by project and name, opens the page and returns to the same list", async ({
    page,
  }) => {
    await page.goto("/");
    const header = page.getByTestId("storefront-header");
    await header.getByRole("link", { name: "Эксперты", exact: true }).click();
    await expect(page).toHaveURL(atCatalogue);
    await expect(
      page.getByRole("heading", { level: 1, name: TITLE }),
    ).toBeVisible();
    await expect(cards(page)).toHaveCount(24);
    const everybody = (await total(page).textContent()) ?? "";
    await expect(count(page)).toHaveText(
      `Всего: ${everybody} · показаны первые 24`,
    );
    for (const chrome of [header, page.getByRole("contentinfo")])
      await expect(
        chrome.getByRole("link", { name: "Эксперты", exact: true }),
      ).toHaveAttribute("aria-current", "page");

    // Each card names a project that was picked.
    await pickProject(page, "Школа неврологии");
    await expect(count(page)).toHaveText("Найдено: 3 эксперта");
    await pickProject(page, "Вопрос эксперту");
    await expect(count(page)).toHaveText("Найдено: 7 экспертов");
    const projects = await cards(page)
      .locator("[data-expert-project]")
      .allTextContents();
    expect(projects).toHaveLength(7);
    expect([...new Set(projects)].sort()).toEqual([
      "Проект «Вопрос эксперту»",
      "Проект «Школа неврологии»",
    ]);
    await expect(total(page)).toHaveText(everybody);

    await search(page).pressSequentially("иван");
    await expect(names(page)).toHaveText(["Иванова Мария Сергеевна"]);
    const list = page.url();
    await cards(page).click();
    await expect(
      page.getByRole("heading", { level: 1, name: "Иванова Мария Сергеевна" }),
    ).toBeVisible();
    await expect(
      header.getByRole("link", { name: "Эксперты", exact: true }),
    ).toHaveAttribute("aria-current", "true");
    const trail = page
      .getByRole("navigation", { name: "Навигация" })
      .getByRole("link", { name: "Эксперты" });
    await expect(trail).toHaveAttribute("href", CATALOGUE);

    await page.goBack();
    await expect(page).toHaveURL(list);
    await expect(names(page)).toHaveText(["Иванова Мария Сергеевна"]);
    await expect(search(page)).toHaveValue("иван");
    await expect(bar(page).locator("[data-facet-chip]")).toHaveCount(3);

    await page.goForward();
    await page.getByRole("link", { name: "Все эксперты" }).click();
    await expect(page).toHaveURL(atCatalogue);
    await expect(cards(page)).toHaveCount(24);
  });

  for (const width of [1280, 390]) {
    test(`031 EARS-15 @journey: at ${width} px «Все N экспертов» of the home leads to the catalogue with the same number`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/");
      const link = page
        .getByRole("link", { name: /^Все \d+ эксперт/ })
        .filter({ visible: true });
      const number = /\d+/.exec((await link.textContent()) ?? "")?.[0];
      await link.click();
      await expect(page).toHaveURL(atCatalogue);
      await expect(total(page)).toHaveText(new RegExp(`^${number} эксперт`));
    });
  }

  test("031 EARS-14 @journey: a visitor whom nobody matched is told so and is still invited to join", async ({
    page,
  }) => {
    await page.goto(`${CATALOGUE}?q=${encodeURIComponent(NOBODY)}`);
    await expect(
      page.getByText(`Эксперта «${NOBODY}» в каталоге нет`),
    ).toBeVisible();
    await expect(invite(page)).toContainText("Здесь может быть ваше имя");
    await join(page).click();
    await expect(page).toHaveURL(/\/apply$/);
  });

  test("031 EARS-12, EARS-11: the next 24 are added and focus is not lost, and the length and the place survive a reload and «назад»", async ({
    page,
  }) => {
    await page.goto(CATALOGUE);
    const first = await names(page).allTextContents();
    await more(page).click();
    await expect(page).toHaveURL(/\?count=48$/);
    await expect(cards(page).nth(24)).toBeVisible();
    const all = await cards(page).count();
    expect(all).toBeLessThanOrEqual(48);
    expect((await names(page).allTextContents()).slice(0, 24)).toEqual(first);
    // A long-lived stand holds more than 48 experts: the link then stays and keeps
    // focus; it goes to the first added card once the whole list is in.
    const last = (await more(page).count()) === 0;
    await expect(last ? cards(page).nth(24) : more(page)).toBeFocused();

    await page.reload();
    await expect(cards(page)).toHaveCount(all);
    const late = cards(page).nth(all - 3);
    await late.scrollIntoViewIfNeeded();
    await late.click();
    await expect(page.getByText("Эксперт Академии")).toBeVisible();
    await page.goBack();
    await expect(cards(page)).toHaveCount(all);
    // Not the top of the list: the card that was opened is on the screen again.
    await expect(late).toBeInViewport();
  });

  test("031 EARS-12: «Показать ещё» pressed while a project is being applied leaves focus at the list's bar", async ({
    page,
  }) => {
    await page.goto(CATALOGUE);
    // The list's answers come late, so the second press meets the first one.
    await page.route(/[?&]_rsc=/, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 700));
      await route.continue();
    });
    await pickProject(page, "Школа неврологии");
    await more(page).click();
    await expect(count(page)).toHaveText("Найдено: 3 эксперта");
    await expect(more(page)).toHaveCount(0);
    await expect(
      page.getByRole("region", { name: "Поиск и фильтры" }),
    ).toBeFocused();
  });

  test("031 EARS-2, EARS-11: a text equal in role and credentials stands once on the card and once in the page header", async ({
    page,
  }) => {
    const text = "Врач акушер-гинеколог высшей категории";
    await page.goto(`${CATALOGUE}?q=${encodeURIComponent("Морозова")}`);
    await expect(cards(page)).toHaveCount(1);
    await expect(cards(page).getByText(text)).toHaveCount(1);
    await cards(page).click();
    await expect(
      page.locator("[data-expert-hero]").getByText(text),
    ).toHaveCount(1);
  });

  test("031 EARS-10: the catalogue's address in its metadata carries no search, project or length", async ({
    page,
    baseURL,
  }) => {
    await page.goto(
      `${CATALOGUE}?q=${encodeURIComponent("иван")}&project=golden-volume-project-2&count=48`,
    );
    const address = new URL(CATALOGUE, baseURL).href;
    await expect(page).toHaveTitle(/^Эксперты/);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      address,
    );
    await expect(page.locator('meta[property="og:url"]')).toHaveAttribute(
      "content",
      address,
    );
  });

  for (const view of VIEWS) {
    test(`031 EARS-19: at ${view.width} px, ${view.theme}, the catalogue fits, passes axe and gives each card one tab stop named by its person`, async ({
      page,
    }) => {
      await openIn(page, view);
      await expect(cards(page)).toHaveCount(24);
      await expectFitsAndPassesAxe(page);

      await search(page).focus();
      await page.keyboard.press("Tab");
      await expect(page.locator(":focus")).toHaveAccessibleName("Проект");
      for (const card of await cards(page).all()) {
        await page.keyboard.press("Tab");
        await expect(card).toBeFocused();
        const lines = await card
          .locator("> div:last-child > p")
          .allTextContents();
        await expect(card).toHaveAccessibleName(lines.join(" "));
      }
      await page.keyboard.press("Tab");
      await expect(page.locator(":focus")).toHaveAccessibleName("Показать ещё");
      await page.keyboard.press("Tab");
      await expect(page.locator(":focus")).toHaveAccessibleName(
        "Присоединиться",
      );

      await page.goto(
        `${CATALOGUE}?q=${encodeURIComponent(NOBODY)}&project=golden-volume-project-2`,
      );
      await expect(page.getByText("Никого не нашли")).toBeVisible();
      await expectFitsAndPassesAxe(page);
    });
  }
});

test.describe("031 the experts catalogue without a list", () => {
  test.describe.configure({ mode: "serial" });
  test.skip(LIVE_PORTAL, "the session double answers these states");

  const state = (name: "empty" | "no-projects" | "list") =>
    `${SESSION_DOUBLE}/__experts-catalogue/${name}`;
  test.afterEach(async ({ request }) => {
    await request.delete(state("list"));
  });

  for (const view of VIEWS) {
    test(`031 EARS-14, EARS-19: at ${view.width} px, ${view.theme}, a failed read says so beside the invitation, and «Повторить» brings the list`, async ({
      page,
      request,
    }) => {
      await openIn(page, view);
      const failure = page.getByText("Не удалось загрузить экспертов");
      await expect(failure).toBeVisible();
      await expect(invite(page)).toBeVisible();
      await expect(total(page)).toHaveCount(0);
      await expectFitsAndPassesAxe(page);

      await request.put(state("list"));
      await page.getByRole("button", { name: "Повторить" }).click();
      await expect(names(page)).toHaveText(["Белова Анна", "Громов Илья"]);
      await expect(failure).toHaveCount(0);
      await expect(total(page)).toHaveText("2 эксперта");
      await expect(page.locator("body")).not.toBeFocused();
    });

    test(`031 EARS-14, EARS-19: at ${view.width} px, ${view.theme}, a catalogue with nobody in it invites the first experts and has no search`, async ({
      page,
      request,
    }) => {
      await request.put(state("empty"));
      await openIn(page, view);
      await expect(page.locator("[data-experts-empty]")).toContainText(
        "Сообщество Академии только собирается",
      );
      await expect(bar(page)).toHaveCount(0);
      await expect(invite(page)).toHaveCount(0);
      await expect(total(page)).toHaveCount(0);
      await expect(join(page)).toHaveAttribute("href", "/apply");
      await expectFitsAndPassesAxe(page);
    });
  }

  test("031 EARS-12: without projects to choose from there is a search by name and no field «Проект»", async ({
    page,
    request,
  }) => {
    await request.put(state("no-projects"));
    await page.goto(CATALOGUE);
    await expect(search(page)).toBeVisible();
    await expect(cards(page)).toHaveCount(2);
    await expect(bar(page).getByRole("combobox")).toHaveCount(0);
    await expect(page.getByText("Проект", { exact: true })).toHaveCount(0);
  });

  for (const { answer, text } of [
    {
      answer: "no-projects",
      text: "Другие эксперты Академии и их эфиры.",
    },
    {
      answer: "list",
      text: "Другие эксперты Академии, их эфиры и проекты.",
    },
  ] as const) {
    test(`031 EARS-9: with the catalogue answering «${answer}» the closing block of an expert page reads «${text}»`, async ({
      page,
      request,
    }) => {
      await request.put(state(answer));
      await page.goto("/experts/double-expert");
      await expect(page.getByText(text, { exact: true })).toBeVisible();
      await expect(
        page.getByRole("link", { name: "Все эксперты" }),
      ).toHaveAttribute("href", CATALOGUE);
    });
  }
});
