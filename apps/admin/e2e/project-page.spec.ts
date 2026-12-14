import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { signInAsAdmin } from "@ds/e2e/admin-events";

import { expectNoPageSideScroll } from "./support/admin-write";
import {
  expertCard,
  newLedger,
  openProjectPage,
  portal,
  removeSeed,
  saveSoughtExpert,
  seatCurator,
  seedProject,
  storedSoughtExpert,
  type SeededProject,
} from "./support/project-page";

/**
 * 030 the Academy project page `/projects/{slug}` (#3507) on the REAL path —
 * public projects in the stand database, the Academy storefront reading
 * `GET /v1/public/projects/{slug}` server-side and its results in the browser:
 *
 * - EARS-14 — the catalog card opens the page; breadcrumb, hero (stage badge,
 *   curator as plain text, counts line), «Результаты» with «на doctor.school ↗»
 *   only on a result with a storefront page, «в плане» for a «Скоро» project,
 *   and the block's own load error with «Повторить» that reloads the block
 *   alone; a draft or unknown slug is the Academy not-found page with a real 404.
 * - EARS-15 — the investor named as text with the compliance line, the free
 *   place «Стать инвестором проекта», the other organisations with role and
 *   note, and an investor hidden by its name rule shown nowhere.
 * - EARS-16 / EARS-21 — «Войти в проект», whose two actions open the 033
 *   application page and the 034 investor page; the sought line only when set;
 *   the admin form field «Кого ищет проект» set → on the page, cleared → gone,
 *   121 characters → a field error and no change.
 * - EARS-20 — no side scroll at 390 px; axe WCAG 2 A/AA in both schemes.
 *
 * EARS-19 (the doctor storefront has no `/projects`) runs live in the 030 BDD
 * original «The doctor storefront has no projects».
 *
 * ENV SET: `E2E_PORTAL_URL`, `DATABASE_URL`, and for the admin test the admin
 * stand env of `playwright.flows.config.ts` (`E2E_ADMIN_URL`, `IDP_*`).
 * `E2E_SHOT_DIR` opts into the captures the PR body cites.
 */
const PORTAL = process.env.E2E_PORTAL_URL;
const SHOT_DIR = process.env.E2E_SHOT_DIR;
const WIDE = { width: 1280, height: 900 };
const NARROW = { width: 390, height: 844 };
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];
/** Ahead of every other project of the stand in the operator's order. */
const FIRST_POSITION = -2_100_000_000;
const SOUGHT = "эксперта по регенеративной медицине";

const ledger = newLedger("3507");

async function setScheme(page: Page, dark: boolean): Promise<void> {
  await page.evaluate((on) => {
    document.documentElement.classList.toggle("dark", on);
  }, dark);
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .filter((a) => a.effect?.getTiming().iterations !== Infinity)
      .every((a) => a.playState !== "running"),
  );
}

async function expectNoAxeViolations(page: Page, label: string) {
  for (const dark of [false, true]) {
    await setScheme(page, dark);
    const results = await new AxeBuilder({ page })
      .withTags(WCAG_TAGS)
      // The leaf exclusions of every portal axe scan: the BBM topbar's
      // owner-accepted contrast (#2189) and the aria-hidden footer wordmark (#2180).
      .exclude('[data-testid="shell-topbar"]')
      .exclude('[data-testid="footer-giant"]')
      .analyze();
    expect(
      results.violations.map((v) => ({ id: v.id, nodes: v.nodes.length })),
      `${label} (${dark ? "dark" : "light"})`,
    ).toEqual([]);
  }
  await page.evaluate(() => document.documentElement.classList.remove("dark"));
}

async function shots(page: Page, name: string): Promise<void> {
  if (!SHOT_DIR) return;
  for (const [viewport, size] of [
    ["1280", WIDE],
    ["390", NARROW],
  ] as const) {
    await page.setViewportSize(size);
    for (const dark of [false, true]) {
      await setScheme(page, dark);
      await page.screenshot({
        path: `${SHOT_DIR}/${name}-${viewport}-${dark ? "dark" : "light"}.png`,
        fullPage: true,
      });
    }
  }
  await page.evaluate(() => document.documentElement.classList.remove("dark"));
  await page.setViewportSize(WIDE);
}

test.describe("030 the Academy project page", () => {
  test.skip(
    !PORTAL && process.env.CI !== "true",
    "needs E2E_PORTAL_URL (the Academy storefront of this stand)",
  );
  test.describe.configure({ mode: "serial" });

  let running: SeededProject;
  let soon: SeededProject;
  let hidden: SeededProject;
  let draft: SeededProject;

  test.beforeAll(async () => {
    expect(PORTAL, "E2E_PORTAL_URL names the Academy storefront").toBeTruthy();
    running = await seedProject(ledger, {
      name: "Ортобиология",
      stage: "running",
      soughtExpert: SOUGHT,
      position: FIRST_POSITION,
      results: [
        {
          kind: "school",
          title: "Школа ортобиологии",
          description: "PRP и клеточные технологии в практике травматолога.",
          storefrontUrl: "https://doctor.school/schools/ortobiologiya",
        },
        {
          kind: "club",
          title: "Клуб ортобиологии",
          description: "Очные встречи врачей направления.",
        },
      ],
      organisations: [
        { name: "Ортелла Биотех", role: "investor" },
        {
          name: "ЦИТО",
          role: "clinic",
          note: "Очные разборы и стажировки школы",
        },
      ],
    });
    await seatCurator(ledger, running.id);
    soon = await seedProject(ledger, {
      name: "Ревматология",
      stage: "soon",
      stageNote: "идёт набор экспертов",
      position: FIRST_POSITION + 1,
      results: [{ kind: "school", title: "Школа ревматологии" }],
    });
    hidden = await seedProject(ledger, {
      name: "Скрытый партнёр",
      stage: "completed",
      position: FIRST_POSITION + 2,
      results: [{ kind: "school", title: "Школа без имени партнёра" }],
      organisations: [
        { name: "Безымянная фарма", role: "investor", nameVisible: false },
      ],
    });
    draft = await seedProject(ledger, {
      name: "Черновик",
      stage: "running",
      status: "draft",
      results: [{ kind: "school", title: "Школа-черновик" }],
    });
  });

  test.afterAll(async () => {
    await removeSeed(ledger);
  });

  test("030 EARS-14, EARS-15, EARS-16, EARS-21: a visitor opens a project from the catalog and reads its page", async ({
    page,
  }) => {
    await page.setViewportSize(WIDE);
    await page.goto(`${portal()}/projects`);
    await page.locator(`a[href="/projects/${running.slug}"]`).click();
    await expect(page).toHaveURL(`${portal()}/projects/${running.slug}`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      running.title,
    );
    await expect(page.getByRole("main")).toHaveCount(1);

    // EARS-14 — breadcrumb, stage badge, curator, counts line.
    const crumbs = page.getByRole("navigation", { name: "Навигация" });
    await expect(crumbs.getByRole("link", { name: "Проекты" })).toHaveAttribute(
      "href",
      "/projects",
    );
    await expect(page.getByText("проект идёт", { exact: true })).toBeVisible();
    await expect(
      page.getByText(/^2 результата · 1 эксперт · с \d{4} года$/),
    ).toBeVisible();
    // The curator is plain text: the name is on the page, and in no link.
    const curator = `Куратор ${ledger.run}`;
    await expect(
      page.getByText(`Куратор проекта — ${curator}`, { exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: curator })).toHaveCount(0);

    // EARS-14 — results: one storefront link, one plain card.
    const results = page.getByRole("region", { name: "Результаты проекта" });
    const linked = results.getByRole("link", { name: /Школа ортобиологии/ });
    await expect(linked).toHaveAttribute(
      "href",
      "https://doctor.school/schools/ortobiologiya",
    );
    await expect(linked).toContainText("на doctor.school ↗");
    await expect(results.getByRole("link")).toHaveCount(1);
    await expect(results.getByText("Клуб ортобиологии")).toBeVisible();

    // EARS-15 — the investor named as text, the clinic under its role.
    const orgs = page.getByRole("region", { name: "Организации в проекте" });
    const investor = orgs.locator('[data-project-org="investor"]');
    await expect(investor).toContainText(`Ортелла Биотех ${ledger.run}`);
    await expect(investor).toContainText(
      "Логотип не размещается — по комплаенсу партнёра организация названа текстом.",
    );
    await expect(investor).toContainText(
      "Партнёр не участвует в отборе тем и спикеров — программа остаётся за экспертами.",
    );
    await expect(orgs.getByText("Стать инвестором проекта")).toHaveCount(0);
    const clinic = orgs.locator('[data-project-org=""]');
    await expect(clinic).toContainText("Клиническая площадка");
    await expect(clinic).toContainText("Очные разборы и стажировки школы");

    // EARS-16 / EARS-21 — «Войти в проект».
    await expect(expertCard(page)).toContainText(
      `Проект ищет ${SOUGHT}.`,
    );
    await expect(
      page.getByRole("link", { name: "Зайти как эксперт — подать заявку" }),
    ).toHaveAttribute("href", "/apply");
    await expect(
      page.getByRole("link", { name: "Обсудить проект" }),
    ).toHaveAttribute("href", "/investors");

    await expectNoAxeViolations(page, `/projects/${running.slug}`);
    await page.setViewportSize(NARROW);
    await expectNoPageSideScroll(page);
    await page.setViewportSize(WIDE);
    await shots(page, "project-page-running");
  });

  test("030 EARS-16: the two actions of «Войти в проект» open the application page and the investor page", async ({
    page,
  }) => {
    for (const [action, path, title] of [
      ["Зайти как эксперт — подать заявку", "/apply", "Заявка автора"],
      ["Обсудить проект", "/investors", "Инвесторам"],
    ] as const) {
      await openProjectPage(page, running);
      await page.getByRole("link", { name: action }).click();
      await expect(page).toHaveURL(`${portal()}${path}`);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
    }
  });

  test("030 EARS-14: the results block fails alone and «Повторить» reloads it", async ({
    page,
  }) => {
    let failures = 1;
    await page.route(`**/v1/public/projects/${running.slug}/results`, (route) =>
      failures-- > 0
        ? route.fulfill({ status: 503, body: "{}" })
        : route.continue(),
    );
    await page.setViewportSize(WIDE);
    await openProjectPage(page, running);
    const results = page.getByRole("region", { name: "Результаты проекта" });
    await expect(
      results.getByText("Не удалось загрузить результаты проекта"),
    ).toBeVisible();
    // The rest of the page keeps working.
    await expect(expertCard(page)).toContainText("Место в команде открыто");
    if (SHOT_DIR) {
      await results.screenshot({
        path: `${SHOT_DIR}/project-page-results-error-1280-light.png`,
      });
    }
    await expectNoAxeViolations(page, "results error");
    await results.getByRole("button", { name: "Повторить" }).click();
    await expect(results.getByText("Школа ортобиологии")).toBeVisible();
    await expect(
      results.getByText("Не удалось загрузить результаты проекта"),
    ).toHaveCount(0);
  });

  test("030 EARS-14, EARS-15, EARS-21: a «Скоро» project plans its results, offers the free investor place and seeks nobody", async ({
    page,
  }) => {
    await page.setViewportSize(WIDE);
    await openProjectPage(page, soon);
    await expect(page.getByText("Скоро", { exact: true })).toBeVisible();
    await expect(page.getByText("идёт набор экспертов")).toBeVisible();
    const results = page.getByRole("region", { name: "Результаты проекта" });
    await expect(results.getByText("в плане")).toBeVisible();
    await expect(results.getByRole("link")).toHaveCount(0);
    const orgs = page.getByRole("region", { name: "Организации в проекте" });
    await expect(orgs.getByText("Стать инвестором проекта")).toBeVisible();
    await expect(
      orgs.getByRole("link", { name: "Инвесторам →" }),
    ).toHaveAttribute("href", "/investors");
    await expect(expertCard(page)).not.toContainText("Проект ищет");
    await expect(expertCard(page)).toContainText("Место в команде открыто");

    await expectNoAxeViolations(page, `/projects/${soon.slug}`);
    await page.setViewportSize(NARROW);
    await expectNoPageSideScroll(page);
    await page.setViewportSize(WIDE);
    await shots(page, "project-page-soon");
  });

  test("030 EARS-15: an investor hidden by its name rule is shown nowhere and leaves no free place", async ({
    page,
  }) => {
    await openProjectPage(page, hidden);
    await expect(page.getByText("Завершён", { exact: true })).toBeVisible();
    await expect(page.getByText(/Безымянная фарма/)).toHaveCount(0);
    await expect(
      page.getByRole("region", { name: "Организации в проекте" }),
    ).toHaveCount(0);
    await expect(page.getByText("Стать инвестором проекта")).toHaveCount(0);
  });

  test("030 EARS-14: a draft or unknown project is the Academy not-found page with a 404", async ({
    page,
  }) => {
    for (const slug of [draft.slug, `e2e-${ledger.run}-unknown`]) {
      const response = await page.goto(`${portal()}/projects/${slug}`);
      expect(response?.status(), slug).toBe(404);
      await expect(page.getByRole("heading", { level: 1 })).not.toHaveText(
        draft.title,
      );
    }
  });

  test("030 EARS-21: the administrator sets, clears and over-fills «Кого ищет проект» on the admin form", async ({
    page,
    browser,
  }) => {
    await signInAsAdmin(page);
    const visitor = await browser.newPage();
    try {
      // Set: trimmed, verbatim on the page.
      await saveSoughtExpert(page, soon, "  эксперта по ревматологии ");
      expect(await storedSoughtExpert(soon.id)).toBe("эксперта по ревматологии");
      await openProjectPage(visitor, soon);
      await expect(expertCard(visitor)).toContainText(
        "Проект ищет эксперта по ревматологии.",
      );

      // Over-long: a field error on the form, nothing saved.
      await page.goto(`/projects/${soon.id}`);
      await page.getByTestId("project-sought-expert").fill("я".repeat(121));
      await page.getByTestId("submit-project").click();
      await expect(
        page.getByText("Слишком длинное значение", { exact: false }),
      ).toBeVisible();
      await expect(page.getByTestId("update-saved")).toHaveCount(0);
      expect(await storedSoughtExpert(soon.id)).toBe("эксперта по ревматологии");
      if (SHOT_DIR) {
        await page.screenshot({
          path: `${SHOT_DIR}/admin-sought-expert-too-long.png`,
        });
      }

      // Clear: stored as null, the sentence leaves the page.
      await saveSoughtExpert(page, soon, "   ");
      expect(await storedSoughtExpert(soon.id)).toBeNull();
      await openProjectPage(visitor, soon);
      await expect(expertCard(visitor)).not.toContainText("Проект ищет");
      await expect(expertCard(visitor)).toContainText(
        "Зайти как эксперт — подать заявку",
      );
    } finally {
      await visitor.close();
    }
  });
});
