import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import pg from "pg";

import { expectNoPageSideScroll } from "./support/admin-write";
import { withNoPublicProject } from "./support/project-page";

/**
 * 030 «Все проекты» and the home block «Что мы делаем» (#3506) on the REAL
 * path — public projects in the stand database, the Academy storefront reading
 * `GET /v1/public/projects` and `/v1/public/projects/scale` server-side:
 *
 * - EARS-5 / EARS-8 / EARS-10 / EARS-11 — «Проекты» in the Academy navigation
 *   opens the catalog; the cards follow the operator's order with «Завершён»
 *   last, carry their stage badge, outputs line or stage note and investor
 *   line, and «Показать ещё» reads the next ones.
 * - EARS-9 / EARS-10 — the header's scale line in Russian plural forms.
 * - EARS-12 — the home block shows the first three catalog cards, and
 *   «Все проекты →» opens the catalog.
 * - EARS-10 / EARS-12 — with no public project the catalog says that projects
 *   are being prepared and the home has no projects block.
 * - EARS-20 — both pages at 390 px without side scrolling, and an axe WCAG 2
 *   A/AA scan of each in both Academy schemes.
 *
 * EARS-19 (the doctor storefront's not-found page for `/projects`) runs live
 * in the 030 BDD original «The doctor storefront has no projects»
 * (`packages/e2e/steps/public-project-refusals.steps.ts`); the read-error
 * state is unit-pinned (`apps/portal/app/projects/(catalog)/page.test.tsx`).
 * The empty catalog takes the projects of the run's OWN database off the site
 * and publishes them again; the shared `ds_dev` is refused.
 *
 * ENV SET: `E2E_PORTAL_URL` (the Academy storefront; CI `admin-e2e` boots it
 * for the flows tier, so CI has no skip path) and `DATABASE_URL` (the stand
 * database the projects are seeded into). `E2E_SHOT_DIR` opts into the
 * captures the PR body cites. Run with `--config=playwright.flows.config.ts`.
 */
const PORTAL = process.env.E2E_PORTAL_URL;
const SHOT_DIR = process.env.E2E_SHOT_DIR;
const WIDE = { width: 1280, height: 900 };
const NARROW = { width: 390, height: 844 };
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

/** The migration-0055 seed output kind «Школа» (fixed id). */
const SCHOOL_KIND_ID = "03000000-0000-4000-8000-000000000001";
/** The 032 seed organisation role «Инвестор» (fixed id). */
const INVESTOR_ROLE_ID = "03200000-0000-4000-8000-000000000001";

const RUN = Date.now().toString(36);
/** Ahead of every other project of the stand in the operator's order. */
const FIRST_POSITION = -2_000_000_000;

interface Seeded {
  slug: string;
  title: string;
}

/** 13 public projects: one more than the first catalog page of 12. */
const RUNNING_EXTRA = 10;

const db = {
  projects: [] as string[],
  organisation: null as string | null,
};

function client(): pg.Client {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString)
    throw new Error("E2E requires DATABASE_URL in the environment");
  return new pg.Client({ connectionString });
}

async function seed(): Promise<{
  soon: Seeded;
  running: Seeded;
  completed: Seeded;
  extra: Seeded[];
}> {
  const c = client();
  await c.connect();
  try {
    const project = async (
      name: string,
      stage: "running" | "soon" | "completed",
      position: number,
      stageNote: string | null = null,
    ): Promise<Seeded> => {
      const slug = `e2e-3506-${RUN}-${db.projects.length}`;
      const title = `${name} ${RUN}`;
      const { rows } = await c.query<{ id: string }>(
        `INSERT INTO projects
           (slug, stage, stage_note, title, description, default_audience,
            status, first_published_at, display_position)
         VALUES ($1, $2, $3, $4, $5, 'experts', 'published', now(), $6)
         RETURNING id`,
        [slug, stage, stageNote, title, `О проекте «${name}».`, position],
      );
      const id = rows[0]!.id;
      db.projects.push(id);
      await c.query(
        `INSERT INTO project_results (project_id, output_kind_id, position, title)
         VALUES ($1, $2, 0, $3)`,
        [id, SCHOOL_KIND_ID, `Школа ${name}`],
      );
      return { slug, title };
    };
    // The scenario's operator order: completed, soon, running — the catalog
    // groups the completed one last.
    const completed = await project(
      "Кто стоит за брендом",
      "completed",
      FIRST_POSITION,
    );
    const soon = await project(
      "Ревматология",
      "soon",
      FIRST_POSITION + 1,
      "идёт набор команды",
    );
    const running = await project(
      "Ортобиология",
      "running",
      FIRST_POSITION + 2,
    );
    const extra: Seeded[] = [];
    for (let i = 0; i < RUNNING_EXTRA; i += 1) {
      extra.push(
        await project(`Школа ${i + 1}`, "running", FIRST_POSITION + 3 + i),
      );
    }
    const { rows } = await c.query<{ id: string }>(
      `INSERT INTO organisations (slug, title, status, first_published_at, public_name_visible, public_logo_visible)
       VALUES ($1, $2, 'published', now(), true, false) RETURNING id`,
      [`e2e-3506-pharma-${RUN}`, `Фарма Плюс ${RUN}`],
    );
    db.organisation = rows[0]!.id;
    await c.query(
      `INSERT INTO project_organisations (project_id, organisation_id, is_primary, role_id, note)
       VALUES ($1, $2, true, $3, NULL)`,
      [db.projects[2], db.organisation, INVESTOR_ROLE_ID],
    );
    return { soon, running, completed, extra };
  } finally {
    await c.end();
  }
}

async function cleanup(): Promise<void> {
  const c = client();
  await c.connect();
  try {
    await c.query(
      "DELETE FROM project_organisations WHERE project_id = ANY($1)",
      [db.projects],
    );
    await c.query("DELETE FROM project_results WHERE project_id = ANY($1)", [
      db.projects,
    ]);
    await c.query("DELETE FROM projects WHERE id = ANY($1)", [db.projects]);
    if (db.organisation) {
      await c.query("DELETE FROM organisations WHERE id = $1", [
        db.organisation,
      ]);
    }
  } finally {
    await c.end();
  }
}

/**
 * Switches the Academy scheme (`<html class="dark">`) and waits out the cards'
 * 150 ms colour transition, so a scan or capture sees the settled scheme, not
 * a mid-transition blend of the two. Only finite animations are awaited: the
 * home carries looping ones (a live marker, skeleton pulses) that never settle.
 */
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

/** axe WCAG 2 A/AA in both Academy schemes (`<html class="dark">`). */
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

/** The link of a card to its project: the title, whose area covers the card. */
const projectLink = (page: Page, slug: string) =>
  page.locator(`a[href="/projects/${slug}"]`);

const cardOf = (page: Page, slug: string) =>
  page
    .locator('[data-feed-card="project"]')
    .filter({ has: projectLink(page, slug) });

function cardHrefs(scope: Page | Locator) {
  return scope
    .locator("[data-project-card-link]")
    .evaluateAll((links) => links.map((a) => a.getAttribute("href")));
}

test.describe("030 «Все проекты» and «Что мы делаем» — Academy storefront", () => {
  // CI boots the Academy storefront for the flows tier, so CI has no skip
  // path: a missing URL there fails every test instead of passing them.
  test.skip(
    !PORTAL && process.env.CI !== "true",
    "needs E2E_PORTAL_URL (the Academy storefront of this stand)",
  );
  test.describe.configure({ mode: "serial" });

  let seeded: Awaited<ReturnType<typeof seed>>;

  test.beforeAll(async () => {
    expect(PORTAL, "E2E_PORTAL_URL names the Academy storefront").toBeTruthy();
    seeded = await seed();
  });

  test.afterAll(async () => {
    await cleanup();
  });

  test("030 EARS-5, EARS-8, EARS-10, EARS-11: a visitor browses the catalog in the operator's order", async ({
    page,
  }) => {
    await page.setViewportSize(WIDE);
    await page.goto(`${PORTAL}/`);
    // «Проекты» from the Academy navigation.
    await page
      .getByTestId("shell-nav-desktop")
      .getByRole("link", { name: "Проекты", exact: true })
      .click();
    await expect(page).toHaveURL(`${PORTAL}/projects`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Проекты платформы",
    );
    // One main landmark: the root layout's; the catalog renders none of its own.
    await expect(page.getByRole("main")).toHaveCount(1);

    // EARS-9 / EARS-10 — the scale line in Russian plural forms.
    await expect(page.locator("[data-projects-scale]")).toHaveText(
      /^\d+ проект(а|ов)? · \d+ партн(ёр|ёра|ёров)/,
    );

    const soonCard = cardOf(page, seeded.soon.slug);
    const runningCard = cardOf(page, seeded.running.slug);
    await expect(soonCard).toContainText("Скоро");
    await expect(soonCard).toContainText("идёт набор команды");
    await expect(runningCard).not.toContainText("Скоро");
    await expect(runningCard).not.toContainText("Завершён");
    await expect(runningCard).toContainText("школа");
    await expect(runningCard).toContainText(`Партнёр · Фарма Плюс ${RUN}`);

    // The first page: 12 cards, ours first in the operator's order.
    const first = await cardHrefs(page);
    expect(first).toHaveLength(12);
    expect(first.slice(0, 2)).toEqual([
      `/projects/${seeded.soon.slug}`,
      `/projects/${seeded.running.slug}`,
    ]);

    // «Показать ещё» reads the next ones; «Завершён» comes last of the running
    // and soon projects, so the list is read to its end.
    const more = page.getByRole("link", { name: "Показать ещё" });
    for (let count = 24; await more.isVisible(); count += 12) {
      await more.click();
      await expect(page).toHaveURL(`${PORTAL}/projects?count=${count}`);
    }
    const all = await cardHrefs(page);
    expect(all.length).toBeGreaterThan(12);
    const completedAt = all.indexOf(`/projects/${seeded.completed.slug}`);
    const lastExtra = all.indexOf(
      `/projects/${seeded.extra[seeded.extra.length - 1]!.slug}`,
    );
    expect(completedAt).toBeGreaterThan(lastExtra);
    await expect(cardOf(page, seeded.completed.slug)).toContainText("Завершён");
    await expect(
      page.locator('[data-feed-card="project"]').first(),
    ).not.toContainText(/Школа ·|Медиа|Программа/);

    // The closing invitation leads to the delivered 033 / 034 pages.
    const plate = page.locator("[data-projects-plate]");
    await expect(
      plate.getByRole("link", { name: "Предложить проект" }),
    ).toHaveAttribute("href", "/apply");
    await expect(
      plate.getByRole("link", { name: "Стать партнёром" }),
    ).toHaveAttribute("href", "/investors");

    // From the keyboard the project comes first, then its partner (032 EARS-24).
    const runningLink = projectLink(page, seeded.running.slug);
    await runningLink.focus();
    await page.keyboard.press("Tab");
    await expect(
      runningCard.getByRole("link", { name: `Фарма Плюс ${RUN}` }),
    ).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(runningLink).toBeFocused();
    if (SHOT_DIR) {
      // The card's focus ring and cast sit outside its box: clip around it.
      const box = (await runningCard.boundingBox())!;
      await page.screenshot({
        path: `${SHOT_DIR}/projects-card-focus.png`,
        clip: {
          x: box.x - 16,
          y: box.y - 16,
          width: box.width + 32,
          height: box.height + 32,
        },
      });
    }

    await expectNoAxeViolations(page, "/projects");
    await page.setViewportSize(NARROW);
    await expectNoPageSideScroll(page);
    await page.setViewportSize(WIDE);
    await shots(page, "projects-catalog");
  });

  test("030 EARS-12: the home shows the first three projects of the catalog", async ({
    page,
  }) => {
    await page.setViewportSize(WIDE);
    await page.goto(`${PORTAL}/projects`);
    const catalog = await cardHrefs(page);

    await page.goto(`${PORTAL}/`);
    const block = page.locator("#projects");
    await expect(
      block.getByRole("heading", { level: 2, name: "Что мы делаем" }),
    ).toBeVisible();
    const home = await cardHrefs(block);
    expect(home).toEqual(catalog.slice(0, 3));

    await expectNoAxeViolations(page, "/");
    await page.setViewportSize(NARROW);
    await expectNoPageSideScroll(page);
    await page.setViewportSize(WIDE);
    await block.scrollIntoViewIfNeeded();
    await shots(page, "home-projects");

    await block.getByRole("link", { name: "Все проекты →" }).click();
    await expect(page).toHaveURL(`${PORTAL}/projects`);
  });

  test("030 EARS-10, EARS-12: with no public project the catalog says so and the home hides its block", async ({
    page,
  }) => {
    await page.setViewportSize(WIDE);
    await withNoPublicProject(async () => {
      await page.goto(`${PORTAL}/projects`);
      await expect(page.getByText("Проекты готовятся")).toBeVisible();
      await expect(page.locator('[data-feed-card="project"]')).toHaveCount(0);
      await expect(page.locator("[data-projects-scale]")).toHaveCount(0);
      const plate = page.locator("[data-projects-plate]");
      await expect(
        plate.getByRole("link", { name: "Предложить проект" }),
      ).toBeVisible();
      await expect(
        plate.getByRole("link", { name: "Стать партнёром" }),
      ).toBeVisible();

      await page.goto(`${PORTAL}/`);
      await expect(page.getByTestId("academy-home-sections")).toBeVisible();
      await expect(
        page.locator('[data-academy-section="projects"]'),
      ).toHaveCount(0);
    });
  });
});
