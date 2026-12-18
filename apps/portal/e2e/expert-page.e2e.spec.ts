import AxeBuilder from "@axe-core/playwright";
import { MAIN_LANDMARK_RULES } from "@ds/e2e";
import { expectStorefrontNotFound } from "@ds/e2e/not-found-page";
import { expect, test, type Page } from "@playwright/test";

/**
 * 031 V-4, V-6, V-7 (#4827) — the Academy expert page `/experts/{slug}`.
 *
 * Two tiers run this file. On the backend-free CI tier
 * (`playwright.ci.config.ts`) the session double answers the reads of one
 * expert and can make each of them fail: the failed section and the failed page
 * (EARS-8) live there. On the live tier (`playwright.config.ts`,
 * `E2E_PORTAL_URL` set) the page reads the real API and the golden seed:
 * `golden-expert-published` has broadcasts on both sites, 12 of them past.
 */
const LIVE_PORTAL = Boolean(process.env.E2E_PORTAL_URL);
const DOCTOR_URL = process.env.E2E_DOCTOR_URL?.replace(/\/$/, "");
const SESSION_DOUBLE = `http://127.0.0.1:${process.env.STOREFRONT_SESSION_DOUBLE_PORT ?? 3218}`;
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

const EXPERT = "/experts/golden-expert-published";
const EXPERT_NAME = "Ветров Дмитрий Аркадьевич";
const VIEWS = [
  { width: 1280, theme: "light" },
  { width: 1280, theme: "dark" },
  { width: 390, theme: "light" },
  { width: 390, theme: "dark" },
] as const;

const group = (page: Page, key: "live" | "upcoming" | "past") =>
  page.locator(`[data-expert-broadcasts="${key}"]`);
/** The broadcasts of a group, each by its title link. */
const titles = (page: Page, key: "live" | "upcoming" | "past") =>
  group(page, key).locator("li h3");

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

test.describe("031 the expert page over the real API", () => {
  test.skip(
    !LIVE_PORTAL,
    "requires a live Academy portal over the real API (E2E_PORTAL_URL)",
  );

  test("031 EARS-3, EARS-4, EARS-5, EARS-16 @journey: a visitor goes from a speaker's name to another recording of the same person", async ({
    page,
  }) => {
    await page.goto("/webinars/golden-event-past-recorded");
    await page
      .getByTestId("event-speaker-card")
      .getByRole("link", { name: EXPERT_NAME })
      .click();

    await expect(page).toHaveURL((url) => url.pathname === EXPERT);
    await expect(
      page.getByRole("heading", { level: 1, name: EXPERT_NAME }),
    ).toBeVisible();
    await expect(titles(page, "past")).toHaveText([
      "Прошедший эфир с записью (эталон)",
      "Антикоагулянты после стентирования: разбор трёх случаев",
      "Сердечная недостаточность с сохранённой фракцией выброса",
      "Как читать суточное мониторирование ЭКГ",
      "Резистентная гипертензия: с чего начать поиск причины",
    ]);
    // Only the broadcasts for doctors are marked.
    expect(
      await group(page, "past")
        .locator("li")
        .evaluateAll((cards) =>
          cards.map((card) => card.textContent?.includes("Для врачей")),
        ),
    ).toEqual([false, true, false, true, false]);

    await page
      .getByRole("link", {
        name: "Резистентная гипертензия: с чего начать поиск причины",
      })
      .click();
    await expect(page).toHaveURL(
      (url) => url.pathname === "/webinars/golden-expert-page-past-4",
    );
    await expect(
      page.getByRole("heading", { level: 1, name: /Резистентная гипертензия/ }),
    ).toBeVisible();
    await expect(page.getByText("Запись доступна")).toBeVisible();
  });

  test("031 EARS-15, EARS-5: a card of the home opens the person's page, and a past broadcast for doctors opens on doctor.school", async ({
    page,
  }) => {
    test.skip(!DOCTOR_URL, "requires the doctor storefront (E2E_DOCTOR_URL)");
    await page.goto("/");
    const card = page.locator("a[data-expert-card]:visible").first();
    const name = (await card.locator("p").first().textContent()) ?? "";
    await card.click();
    await expect(page).toHaveURL(/\/experts\/[^/?]+$/);
    await expect(page.getByText("Эксперт Академии")).toBeVisible();
    await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();

    await page.goto(EXPERT);
    await page
      .getByRole("link", { name: /^Антикоагулянты после стентирования/ })
      .click();
    await expect(page).toHaveURL(
      `${DOCTOR_URL}/events/golden-expert-page-past-1`,
    );
    await expect(
      page.getByRole("heading", { level: 1, name: /^Антикоагулянты/ }),
    ).toBeVisible();
  });

  test("031 EARS-4: the three groups stand in order, the cancelled broadcast is marked, and nothing is said where there is no recording", async ({
    page,
  }) => {
    await page.goto(EXPERT);
    const section = page.getByRole("region", { name: "Эфиры" });
    await expect(
      section.locator("[data-expert-broadcasts] > div:first-child h3"),
    ).toHaveText(["Сейчас", "Предстоящие", "Прошедшие"]);
    // The card draws the mark twice, one for each layout; one is visible.
    await expect(
      group(page, "live").getByText("В эфире").filter({ visible: true }),
    ).toHaveCount(2);
    await expect(titles(page, "upcoming").first()).toHaveText(
      "Отменённый эфир эксперта (эталон)",
    );
    await expect(group(page, "upcoming").getByText("Отменено")).toHaveCount(1);

    const past = group(page, "past").locator("li");
    const recorded = past.filter({ hasText: "Антикоагулянты" });
    await expect(recorded).toContainText("Запись · 45 мин");
    await expect(recorded.getByText("Смотреть запись")).toBeVisible();
    const silent = past.filter({ hasText: "Сердечная недостаточность" });
    await expect(silent).toBeVisible();
    await expect(silent).not.toContainText(/запис/i);
  });

  test("031 EARS-3, EARS-4: each broadcast stands once, the cancelled one offers no registration, and no text says who spoke or moderated", async ({
    page,
  }) => {
    await page.goto(`${EXPERT}?count=15`);
    const section = page.getByRole("region", { name: "Эфиры" });
    await expect(titles(page, "past")).toHaveCount(12);
    for (const key of ["live", "upcoming", "past"] as const) {
      const shown = await titles(page, key).allTextContents();
      expect(new Set(shown).size, key).toBe(shown.length);
    }

    const cancelled = group(page, "upcoming")
      .locator("li")
      .filter({ hasText: "Отменённый эфир эксперта (эталон)" });
    await expect(cancelled.getByText("Отменено")).toBeVisible();
    await expect(cancelled.getByRole("button")).toHaveCount(0);
    await expect(cancelled).not.toContainText(/запис|регистр/i);
    const hrefs = await cancelled
      .getByRole("link")
      .evaluateAll((links) => links.map((link) => link.getAttribute("href")));
    expect(hrefs.length).toBeGreaterThan(0);
    for (const href of hrefs)
      expect(href).toMatch(/golden-expert-page-cancelled/);

    await expect(section).not.toContainText(
      /спикер|модерат|выступа|модериров|ведущ/i,
    );
  });

  test("031 EARS-6: only the past broadcasts are paged, and the length survives a reload and «назад»", async ({
    page,
  }) => {
    await page.goto(EXPERT);
    await expect(titles(page, "past")).toHaveCount(5);
    await expect(page.getByText("Показаны 5 из 12")).toBeVisible();

    await page.getByRole("link", { name: "Показать ещё" }).click();
    await expect(titles(page, "past")).toHaveCount(12);
    await expect(page).toHaveURL(/\?count=15$/);
    await expect(page.getByRole("link", { name: "Показать ещё" })).toHaveCount(
      0,
    );
    await expect(page.getByText(/^Показаны/)).toHaveCount(0);

    await page.reload();
    await expect(titles(page, "past")).toHaveCount(12);
    await expect(titles(page, "live")).toHaveCount(2);
    await expect(titles(page, "upcoming")).toHaveCount(2);

    await page.getByRole("link", { name: /^Синкопе/ }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(/Синкопе/);
    await page.goBack();
    await expect(titles(page, "past")).toHaveCount(12);
  });

  test("031 EARS-7: every project names the person's role and leads to its page; one project has the plain heading", async ({
    page,
  }) => {
    await page.goto("/experts/golden-volume-expert-1");
    const projects = page.getByRole("region", {
      name: "Участие в проектах — роль в каждом своя",
    });
    const rows = projects.locator("[data-expert-project-row]");
    await expect(rows).toHaveCount(3);
    for (const role of await projects
      .locator("[data-expert-project-role]")
      .allTextContents()) {
      expect(["Куратор", "Участник"]).toContain(role);
    }

    await page.goto(EXPERT);
    const only = page.getByRole("region", {
      name: "Участие в проектах",
      exact: true,
    });
    const project = only.getByRole("link", {
      name: "Школа кардиолога (эталон)",
    });
    await expect(project).toContainText("школа · курс");
    await project.click();
    await expect(page).toHaveURL(/\/projects\/golden-school-published$/);
  });

  test("031 EARS-2: a person with only a name has a finished page, and equal role and credentials stand once", async ({
    page,
  }) => {
    await page.goto("/experts/golden-expert-name-only");
    await expect(
      page.getByRole("heading", { level: 1, name: "Соколовская Вера" }),
    ).toBeVisible();
    await expect(page.locator("[data-expert-initials]")).toHaveText("СВ");
    await expect(page.locator("[data-expert-section]")).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: "Все эксперты" }),
    ).toBeVisible();
    expect(
      (await page.getByRole("main").innerText()).split(/\n+/).filter(Boolean),
    ).toEqual([
      "Эксперты",
      "/",
      "Соколовская Вера",
      "СВ",
      "ЭКСПЕРТ АКАДЕМИИ",
      "Соколовская Вера",
      "Кто ещё стоит за Doctor.School",
      "Другие эксперты Академии, их эфиры и проекты.",
      "Все эксперты",
    ]);

    await page.goto("/experts/golden-volume-expert-5");
    await expect(
      page
        .locator("[data-expert-hero]")
        .getByText("Врач акушер-гинеколог высшей категории"),
    ).toHaveCount(1);
  });

  test("031 EARS-1, EARS-10: a draft expert and an unknown address answer the same 404 with nothing about the person", async ({
    page,
  }) => {
    for (const slug of ["golden-expert-draft", "golden-expert-never-existed"]) {
      await expectStorefrontNotFound(page, `/experts/${slug}`, "guest");
      expect(await page.content()).not.toContain("Ларина");
      await expect(
        page.locator(
          'link[rel="canonical"], script[type="application/ld+json"]',
        ),
      ).toHaveCount(0);
    }
  });

  test("031 EARS-10: the page names the person in its metadata, without the photo", async ({
    page,
    baseURL,
  }) => {
    await page.goto(`${EXPERT}?count=15`);
    const address = new URL(EXPERT, baseURL).href;
    await expect(page).toHaveTitle(new RegExp(EXPERT_NAME));
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      address,
    );
    await expect(page.locator('meta[property="og:url"]')).toHaveAttribute(
      "content",
      address,
    );
    await expect(page.locator('meta[property="og:image"]')).toHaveCount(0);
    const person = JSON.parse(
      (await page
        .locator('script[type="application/ld+json"]')
        .textContent()) ?? "",
    ) as Record<string, unknown>;
    expect(person).toMatchObject({
      "@type": "Person",
      name: EXPERT_NAME,
      url: address,
      jobTitle: "Профессор кафедры кардиологии",
    });
    expect(person).not.toHaveProperty("image");
  });

  for (const { width, theme } of VIEWS) {
    test(`031 EARS-19: at ${width} px, ${theme}, the page fits, passes axe and gives each card one tab stop`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: theme });
      await page.goto(EXPERT);
      await expect(page.locator("html")).toHaveClass(
        theme === "dark" ? /(^|\s)dark(\s|$)/ : /^(?!.*\bdark\b)/,
      );
      await expect(page.locator("[data-expert-project-row]")).toBeVisible();
      await expectFitsAndPassesAxe(page);

      const last = page.locator("[data-expert-project-row]");
      const names: string[] = [];
      await page
        .getByRole("link", { name: "Идущий сейчас эфир (эталон)" })
        .focus();
      for (let stop = 0; stop < 30; stop += 1) {
        names.push(
          (await page.evaluate(() => {
            const at = document.activeElement;
            const label = at?.getAttribute("aria-labelledby");
            return (label ? document.getElementById(label) : at)?.textContent;
          })) ?? "",
        );
        if (await last.evaluate((row) => row === document.activeElement)) break;
        await page.keyboard.press("Tab");
      }
      expect(names).toEqual([
        "Идущий сейчас эфир (эталон)",
        "Идущий сейчас эфир Академии (эталон)",
        "Отменённый эфир эксперта (эталон)",
        "Предстоящий эфир (эталон)",
        "Прошедший эфир с записью (эталон)",
        "Антикоагулянты после стентирования: разбор трёх случаев",
        "Сердечная недостаточность с сохранённой фракцией выброса",
        "Как читать суточное мониторирование ЭКГ",
        "Резистентная гипертензия: с чего начать поиск причины",
        "Показать ещё",
        "Школа кардиолога (эталон)",
      ]);
    });
  }

  test("031 EARS-16, EARS-20: doctor.school has neither address and leaves the speaker's name plain text", async ({
    page,
  }) => {
    test.skip(!DOCTOR_URL, "requires the doctor storefront (E2E_DOCTOR_URL)");
    for (const path of ["/experts", EXPERT]) {
      const answer = await page.goto(`${DOCTOR_URL}${path}`);
      expect(answer?.status(), path).toBe(404);
    }
    await page.goto(`${DOCTOR_URL}/events/golden-expert-page-past-1`);
    const speaker = page.getByTestId("event-speaker-card");
    await expect(speaker).toContainText(EXPERT_NAME);
    await expect(speaker.getByRole("link", { name: EXPERT_NAME })).toHaveCount(
      0,
    );
  });
});

test.describe("031 the expert page with a failed read", () => {
  test.describe.configure({ mode: "serial" });
  test.skip(LIVE_PORTAL, "the session double makes the reads fail");

  const fail = (read: string) =>
    `${SESSION_DOUBLE}/__public-expert/fail/${read}`;
  test.afterEach(async ({ request }) => {
    for (const read of ["expert", "broadcasts", "projects"])
      await request.delete(fail(read));
  });

  for (const { read, heading, failure, back, kept } of [
    {
      read: "broadcasts",
      heading: "Эфиры",
      failure: "Не удалось загрузить эфиры",
      back: "Боль в груди на амбулаторном приёме",
      kept: "Школа кардиолога",
    },
    {
      read: "projects",
      heading: "Участие в проектах",
      failure: "Не удалось загрузить участие в проектах",
      back: "Школа кардиолога",
      kept: "Боль в груди на амбулаторном приёме",
    },
  ]) {
    test(`031 EARS-8: when the ${read} cannot be read, the rest of the page stands and «Повторить» brings that section back`, async ({
      page,
      request,
    }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await request.put(fail(read));
      const answer = await page.goto("/experts/double-expert");
      expect(answer?.status()).toBe(200);
      await expect(
        page.getByRole("heading", { level: 1, name: /Соколовская/ }),
      ).toBeVisible();
      const section = page.getByRole("region", { name: heading, exact: true });
      await expect(section).toContainText(failure);
      await expect(page.getByRole("link", { name: kept })).toBeVisible();
      await expectFitsAndPassesAxe(page);

      // A second failure keeps the section and its «Повторить».
      const retry = section.getByRole("button", { name: "Повторить" });
      await retry.click();
      await expect(retry).toBeEnabled();
      await expect(section).toContainText(failure);

      await request.delete(fail(read));
      await retry.click();
      await expect(section.getByRole("link", { name: back })).toBeVisible();
      await expect(page.getByText(failure)).toHaveCount(0);
      await expect(page.getByRole("link", { name: kept })).toBeVisible();
      // The pressed button is gone: focus stays with the section it was in.
      await expect(page.getByRole("group", { name: heading })).toBeFocused();
    });
  }

  test("031 EARS-1: a failed read of the expert is the error page, not a 404, and «Повторить» opens the page", async ({
    page,
    request,
  }) => {
    await request.put(fail("expert"));
    const answer = await page.goto("/experts/double-expert");
    expect(answer?.status()).not.toBe(404);
    await expect(
      page.getByText("Не удалось загрузить страницу эксперта"),
    ).toBeVisible();
    await request.delete(fail("expert"));
    await page.getByRole("button", { name: "Повторить" }).click();
    await expect(
      page.getByRole("heading", { level: 1, name: /Соколовская/ }),
    ).toBeVisible();
  });
});
