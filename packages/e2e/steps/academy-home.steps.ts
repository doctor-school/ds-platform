import AxeBuilder from "@axe-core/playwright";
import { expect, type APIRequestContext, type Page } from "@playwright/test";

import { MAIN_LANDMARK_RULES } from "../lib/axe-landmarks.js";
import { Given, Then, When } from "./support/fixtures.js";

/**
 * 029 — the Academy home journeys (EARS-1…EARS-3, EARS-5, EARS-7…EARS-9,
 * EARS-11; verification V-4, V-5, V-7; Issue #4244) on the real stack.
 *
 * The data is the golden seed of the slot, never fixture rows of this file
 * (realistic volumes, #4172). The Background's figures are the scenario's
 * illustration of the platform's shape, so the Background steps read the
 * platform's own public counts, require every class the scenario names to be present (its figures illustrate; golden volumes differ)
 * and keep the figures; a step quoting a count line («3 проекта в производстве
 * · 12 экспертов») asserts the same sentence with the figures the platform
 * gave (V-4: «reads the counts computed from seeded data»). A failed read is a
 * failed precondition here, never a skipped one.
 */

/** The Russian plural form of `n`: one / few / many by its last two digits. */
function pluralRu(
  n: number,
  [one, few, many]: readonly [string, string, string],
): string {
  const lastTwo = Math.abs(n) % 100;
  const last = lastTwo % 10;
  if (lastTwo >= 11 && lastTwo <= 14) return many;
  if (last === 1) return one;
  if (last >= 2 && last <= 4) return few;
  return many;
}

/** The counted nouns of the 029 count lines, by the stem the scenario writes. */
const COUNTED = {
  проект: ["проект", "проекта", "проектов"],
  эксперт: ["эксперт", "эксперта", "экспертов"],
  партнёр: ["партнёр", "партнёра", "партнёров"],
} as const;
type Counted = keyof typeof COUNTED;

/** The platform's figures the Background read, per scenario. */
const seeded = new WeakMap<object, Record<Counted, number>>();

function figuresOf(world: object): Record<Counted, number> {
  const figures = seeded.get(world);
  if (!figures) throw new Error("029 Background did not read the platform.");
  return figures;
}

function figuresFor(world: object): Record<Counted, number> {
  const figures = seeded.get(world) ?? { проект: 0, эксперт: 0, партнёр: 0 };
  seeded.set(world, figures);
  return figures;
}

async function readJson<T>(
  request: APIRequestContext,
  path: string,
): Promise<T> {
  const response = await request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

interface CatalogItem {
  slug: string;
  stage: string;
}

/** The quoted count line, restated with the platform's figures. */
function withSeededFigures(line: string, figures: Record<Counted, number>) {
  let restated = 0;
  const text = line.replace(
    /\d+ (проект|эксперт|партнёр)\S*/g,
    (_match, stem: Counted) => {
      restated += 1;
      const n = figures[stem];
      return `${n} ${pluralRu(n, COUNTED[stem])}`;
    },
  );
  expect(restated, `"${line}" names no counted figure`).toBeGreaterThan(0);
  return text;
}

function hero(page: Page) {
  return page.locator('[data-academy-section="hero"]');
}

function heroCard(page: Page, card: string) {
  const id = { Экспертам: "experts", Партнёрам: "partners" }[card];
  if (!id) throw new Error(`No hero card "${card}" on the 029 home.`);
  return hero(page).locator(`[data-hero-card="${id}"]`);
}

function personaBlock(page: Page, block: string) {
  const id = { Экспертам: "experts", Инвесторам: "investors" }[block];
  if (!id) throw new Error(`No persona block "${block}" on the 029 home.`);
  return page.locator(
    `[data-academy-section="personas"] [data-persona="${id}"]`,
  );
}

function homeSection(page: Page, id: string) {
  return page.locator(
    `[data-testid="academy-home-sections"] > [data-academy-section="${id}"]`,
  );
}

async function openHome(page: Page): Promise<void> {
  expect((await page.goto("/", { waitUntil: "load" }))?.status()).toBe(200);
  await expect(page.getByTestId("academy-home-sections")).toBeVisible();
}

async function expectPath(page: Page, path: string): Promise<void> {
  await expect(page).toHaveURL((url) => url.pathname === path);
  // The destination rendered, not a not-found page under the right address.
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
}

// ── Background ────────────────────────────────────────────────────────────────

Given(
  "the platform has {int} public projects at the stage {string} and {int} at the stage {string}",
  async (
    { request, world },
    running: number,
    runningStage: string,
    other: number,
    otherStage: string,
  ) => {
    // The whole catalog, counted here: the page reads its number from the facet.
    const catalog = await readJson<{ data: CatalogItem[] }>(
      request,
      "/v1/public/projects?limit=1000",
    );
    const atStage = (stage: string) =>
      catalog.data.filter((item) => item.stage === stage).length;
    expect(atStage(runningStage), `${running} illustrates`).toBeGreaterThan(0);
    expect(atStage(otherStage), `${other} illustrates`).toBeGreaterThan(0);
    figuresFor(world).проект = atStage("running");
  },
);

Given(
  "the platform has {int} published experts and {int} draft experts",
  async ({ request, world }, published: number, _drafts: number) => {
    // Drafts are invisible to a guest by contract (029 EARS-4 / EARS-16); the
    // public count is the published ones alone.
    const { count } = await readJson<{ count: number }>(
      request,
      "/v1/public/experts/count",
    );
    expect(count, `${published} illustrates`).toBeGreaterThan(0);
    figuresFor(world).эксперт = count;
  },
);

Given(
  "the platform has {int} published organisations",
  async ({ request, world }, published: number) => {
    const { count } = await readJson<{ count: number }>(
      request,
      "/v1/public/organisations/count",
    );
    expect(count, `${published} illustrates`).toBeGreaterThan(0);
    figuresFor(world).партнёр = count;
  },
);

Given(
  "the platform has upcoming events and published materials",
  async ({ request }) => {
    const events = await readJson<{ data: unknown[] }>(
      request,
      "/v1/public/events?timeframe=upcoming",
    );
    expect(events.data.length).toBeGreaterThan(0);
    const feed = await readJson<{ data: unknown[] }>(
      request,
      "/v1/public/feed?limit=1",
    );
    expect(feed.data.length).toBeGreaterThan(0);
  },
);

// ── The home ──────────────────────────────────────────────────────────────────

// Keyword-agnostic: the journeys open the home in a `Given`, the rules in a `When`.
Given("a guest opens the Academy home", async ({ page, host }) => {
  expect(host.id).toBe("academy");
  await page.context().clearCookies();
  await openHome(page);
});

Then("the hero shows the line {string}", async ({ page }, line: string) => {
  await expect(hero(page).getByText(line, { exact: true })).toBeVisible();
});

Then(
  "the {string} card reads {string}",
  async ({ page, world }, card: string, line: string) => {
    const testId =
      card === "Экспертам"
        ? "academy-expert-count-line"
        : "academy-partner-count-line";
    await expect(heroCard(page, card).getByTestId(testId)).toHaveText(
      withSeededFigures(line, figuresOf(world)),
    );
  },
);

/** The heading each 029 section shows, by its `data-academy-section` id. */
const SECTION_HEADINGS: Record<string, string> = {
  "Кто мы": "who",
  "Кто стоит за Doctor.School": "experts",
  "Что мы делаем": "projects",
  "Ближайшие эфиры": "events",
  "Новости, блог и видео": "feed",
};

Then(
  "the sections follow in order {string}, {string}, {string}, {string}, {string}, persona entries",
  async ({ page }, a: string, b: string, c: string, d: string, e: string) => {
    const headings = [a, b, c, d, e];
    const order = await page
      .locator('[data-testid="academy-home-sections"] > [data-academy-section]')
      .evaluateAll((sections) =>
        sections.map((section) => section.getAttribute("data-academy-section")),
      );
    const expected = [
      "hero",
      ...headings.map((heading) => SECTION_HEADINGS[heading]),
      "personas",
    ];
    expect(order).toEqual(expected);
    for (const heading of headings) {
      await expect(
        homeSection(page, SECTION_HEADINGS[heading]!).getByRole("heading", {
          name: heading,
        }),
      ).toBeVisible();
    }
  },
);

When(
  "the guest taps {string} in the {string} card",
  async ({ page }, action: string, card: string) => {
    await heroCard(page, card)
      .getByRole("link", { name: action, exact: true })
      .click();
  },
);

When(
  "the guest taps {string} in the {string} block",
  async ({ page }, action: string, block: string) => {
    await personaBlock(page, block)
      .getByRole("link", { name: action, exact: true })
      .click();
  },
);

Then("the guest is on {string}", async ({ page }, path: string) => {
  await expectPath(page, path);
});

When(
  "the guest returns to the home and taps {string}",
  async ({ page }, action: string) => {
    await page.goBack({ waitUntil: "load" });
    await expect(page).toHaveURL((url) => url.pathname === "/");
    await homeSection(page, "personas")
      .getByRole("link", { name: action, exact: true })
      .click();
  },
);

When(
  "the guest returns and taps {string} in the {string} block",
  async ({ page }, action: string, block: string) => {
    await page.goBack({ waitUntil: "load" });
    await expect(page).toHaveURL((url) => url.pathname === "/");
    await personaBlock(page, block)
      .getByRole("link", { name: action, exact: true })
      .click();
  },
);

When(
  "the guest returns and taps {string}",
  async ({ page }, action: string) => {
    await page.goBack({ waitUntil: "load" });
    await expect(page).toHaveURL((url) => url.pathname === "/");
    await page
      .getByTestId("academy-home-sections")
      .getByRole("link", { name: action, exact: true })
      .click();
  },
);

Then("the home has no partnership form", async ({ page }) => {
  await page.goBack({ waitUntil: "load" });
  await expect(page).toHaveURL((url) => url.pathname === "/");
  const home = page.getByTestId("academy-home-sections");
  await expect(home).toBeVisible();
  await expect(home.locator("form")).toHaveCount(0);
  await expect(home.locator("input, textarea, select")).toHaveCount(0);
});

// ── Projects and events (EARS-7, 030 EARS-12) ────────────────────────────────

/** The project page the first home card opened, per scenario. */
const openedProject = new WeakMap<object, string>();

function projectCards(page: Page) {
  return homeSection(page, "projects").locator('a[href^="/projects/"]');
}

Then(
  "{string} shows the first three projects of the catalog marked «Показывать на главной»",
  async ({ page, request }, heading: string) => {
    const block = homeSection(page, SECTION_HEADINGS[heading]!);
    await expect(block.getByRole("heading", { name: heading })).toBeVisible();
    const marked = await readJson<{ data: CatalogItem[] }>(
      request,
      "/v1/public/projects?onHome=true",
    );
    const expected = marked.data
      .slice(0, 3)
      .map((item) => `/projects/${item.slug}`);
    expect(expected.length).toBeGreaterThan(0);
    const shown = await projectCards(page).evaluateAll((links) => [
      ...new Set(links.map((link) => link.getAttribute("href"))),
    ]);
    expect(shown).toEqual(expected);
  },
);

Then(
  "{string} shows at most {int} event cards and a link {string}",
  async ({ page }, heading: string, cap: number, more: string) => {
    const block = homeSection(page, SECTION_HEADINGS[heading]!);
    await expect(block.getByRole("heading", { name: heading })).toBeVisible();
    const feed = block.getByTestId("events-feed");
    await expect(feed).toBeVisible();
    const cards = await feed
      .locator('a[href^="/webinars/"]')
      .evaluateAll((links) => [
        ...new Set(links.map((link) => link.getAttribute("href"))),
      ]);
    expect(cards.length).toBeGreaterThan(0);
    expect(cards.length).toBeLessThanOrEqual(cap);
    await expect(block.getByTestId("events-feed-show-more")).toHaveText(more);
  },
);

When("the guest opens the first project card", async ({ page, world }) => {
  const first = projectCards(page).first();
  const href = await first.getAttribute("href");
  expect(href).toMatch(/^\/projects\/[^/]+$/);
  openedProject.set(world, href!);
  await first.click();
});

Then("the guest is on that project's page", async ({ page, world }) => {
  const href = openedProject.get(world);
  expect(href).toBeDefined();
  await expectPath(page, href!);
});

// ── The phone (EARS-11, V-7) ─────────────────────────────────────────────────

Given("the viewport is {int} px wide", async ({ page }, width: number) => {
  await page.setViewportSize({ width, height: 844 });
});

Then("the page has no horizontal scroll", async ({ page }) => {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});

/** Each box starts below the previous one ends: one column, nothing side by side. */
async function expectStacked(boxes: ReturnType<Page["locator"]>) {
  const rects = await boxes.evaluateAll((elements) =>
    elements.map((element) => {
      const rect = element.getBoundingClientRect();
      return { top: rect.top, bottom: rect.bottom };
    }),
  );
  expect(rects.length).toBe(2);
  expect(rects[1]!.top).toBeGreaterThanOrEqual(rects[0]!.bottom);
}

Then("the hero cards and the persona blocks are stacked", async ({ page }) => {
  await expectStacked(hero(page).locator("[data-hero-card]"));
  await expectStacked(
    page.locator('[data-academy-section="personas"] [data-persona]'),
  );
});

Then("the page passes the accessibility check", async ({ page }) => {
  // 048 EARS-14 — axe reads the materials rail once its first read settled.
  await expect(
    page.locator('[data-academy-section="feed"] [aria-busy="true"]'),
  ).toHaveCount(0);
  // Two NODE exclusions, the same as every axe run over the shared storefront
  // shell (`apps/doctor/e2e/a11y/account-axe.e2e.spec.ts`): the BBM topbar
  // (owner-accepted contrast, Issue #2189) and the footer's aria-hidden giant
  // wordmark (#2180). No rule is allowlisted.
  const results = await new AxeBuilder({ page })
    .exclude('[data-testid="shell-topbar"]')
    .exclude('[data-testid="footer-giant"]')
    .options({ rules: MAIN_LANDMARK_RULES })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(
    results.violations.map((violation) => ({
      id: violation.id,
      nodes: violation.nodes.flatMap((node) => node.target),
    })),
  ).toEqual([]);
});
