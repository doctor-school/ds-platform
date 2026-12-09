import {
  ADMIN_ORIGIN,
  bootstrapAdminSession,
  signInAsAdmin,
} from "@ds/e2e/admin-events";
import { expect, type Browser, type Page } from "@playwright/test";
import { createBdd } from "playwright-bdd";

import { test, type AdminWorld } from "../support/fixtures";
import {
  client,
  newLedger,
  portal,
  removeSeed,
  seedProject,
  type SeededProject,
  type SeedLedger,
} from "../support/project-page";

/**
 * 033 EARS-21 (#4033) — «Пока не готовы?» on the Academy «Подать заявку» page
 * (V-12): the scenario's project is seeded into the stand database at the head
 * of the 030 catalog with a run marker, a signed-out visitor opens `/apply` on
 * the real Academy storefront, sees that project as the shared project card
 * under «Посмотреть проекты →» and follows the link to the catalog. The seed is
 * removed after the scenario.
 *
 * The 033 Background is checked on the same stand: the author-application
 * consent document is published with its edition, and the team notification
 * list (EARS-11: the active accounts holding `platform_admin`) is not empty — a
 * freshly granted administrator signs in to the Admin and its mirrored account
 * is active with an email.
 */

const { Given, When, Then, Before, After } = createBdd(test);

/** The consent document of purpose `author-application-personal-data` (033 EARS-6). */
const CONSENT_DOCUMENTS: Record<string, string> = {
  "author-application-personal-data": "consent-author-application",
};

/** Ahead of every stand project in the operator's order (030 EARS-8). */
const HEAD_OF_CATALOG = -2_000_000;

interface State {
  browser: Browser;
  ledger: SeedLedger;
  projects: Map<string, SeededProject>;
  visitor?: Page;
}
const states = new WeakMap<AdminWorld, State>();
function state(world: AdminWorld): State {
  const value = states.get(world);
  if (!value) throw new Error("The «Подать заявку» original has not started");
  return value;
}

Before({ tags: "@apply-not-ready-journey" }, async ({ browser, world }) => {
  portal();
  states.set(world, {
    browser,
    ledger: newLedger("4033-bdd"),
    projects: new Map(),
  });
});
After({ tags: "@apply-not-ready-journey" }, async ({ world }) => {
  const current = state(world);
  await current.visitor?.context().close();
  await removeSeed(current.ledger);
});

/** The signed-out visitor, in its own browser context (no Admin cookies). */
async function visitor(world: AdminWorld): Promise<Page> {
  const current = state(world);
  if (current.visitor) return current.visitor;
  const context = await current.browser.newContext({ locale: "ru-RU" });
  current.visitor = await context.newPage();
  return current.visitor;
}

function seeded(world: AdminWorld, name: string): SeededProject {
  const known = state(world).projects.get(name);
  if (!known) throw new Error(`The project "${name}" was not seeded`);
  return known;
}

// ── Background ─────────────────────────────────────────────────────────────

Given(
  "the personal-data consent of purpose {string} has a current version",
  async ({ world }, purpose: string) => {
    const slug = CONSENT_DOCUMENTS[purpose];
    expect(slug, `no consent document for purpose ${purpose}`).toBeTruthy();
    const page = await visitor(world);
    const response = await page.goto(`${portal()}/documents/${slug}`);
    expect(response?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByText(/редакция/i).first()).toBeVisible();
  },
);

Given(
  "the team notification list is configured",
  async ({ page }) => {
    const admin = await bootstrapAdminSession(ADMIN_ORIGIN);
    await signInAsAdmin(page, admin);
    const c = client();
    await c.connect();
    try {
      const { rows } = await c.query<{ email: string }>(
        `SELECT email FROM users
          WHERE lower(email) = lower($1)
            AND deactivated_at IS NULL
            AND record_status = 'active'`,
        [admin.email],
      );
      expect(rows).toHaveLength(1);
    } finally {
      await c.end();
    }
  },
);

// ── The scenario ───────────────────────────────────────────────────────────

Given(
  /^the project "([^"]+)" is the first public project of the catalog$/,
  async ({ world }, name: string) => {
    const current = state(world);
    const project = await seedProject(current.ledger, {
      name,
      stage: "running",
      results: [{ kind: "school", title: `Школа ${name}` }],
      position: HEAD_OF_CATALOG,
    });
    current.projects.set(name, project);
    const page = await visitor(world);
    await page.goto(`${portal()}/projects`);
    await expect(
      page.locator("[data-projects-grid] a").first(),
    ).toHaveAttribute("href", `/projects/${project.slug}`);
  },
);

When("a visitor opens «Подать заявку»", async ({ world }) => {
  const page = await visitor(world);
  const response = await page.goto(`${portal()}/apply`);
  expect(response?.status()).toBe(200);
});

Then(
  /^«Пока не готовы\?» shows the card of "([^"]+)" and «Посмотреть проекты →» to the catalog$/,
  async ({ world }, name: string) => {
    const page = await visitor(world);
    const project = seeded(world, name);
    const exit = page.getByRole("region", { name: "Пока не готовы?" });
    await expect(exit).toBeVisible();
    const card = exit.getByRole("link", { name: new RegExp(project.title) });
    await expect(card).toHaveAttribute("href", `/projects/${project.slug}`);
    const projects = exit.getByRole("link", { name: "Посмотреть проекты →" });
    await expect(projects).toHaveAttribute("href", "/projects");
    await expect(exit.getByRole("link")).toHaveCount(2);
    await projects.click();
    await expect(page).toHaveURL(`${portal()}/projects`);
    await expect(
      page.getByRole("heading", { level: 1, name: "Проекты платформы" }),
    ).toBeVisible();
  },
);
