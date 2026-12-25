import { expect, type APIRequestContext, type Page } from "@playwright/test";

import { Given, Then, When } from "./support/fixtures.js";

/**
 * 032 — the journey from a project to its partner (EARS-24 with EARS-15 to
 * EARS-17 and EARS-19; register row A11; Issue #5008) on the real stack.
 *
 * The data is the golden seed of the slot (realistic volumes, #4172). The
 * scenario's names illustrate the class: the Given reads the public projects
 * and keeps one whose primary partner has a page and the role «Инвестор».
 */

interface Named {
  slug: string;
  title: string;
}

const walks = new WeakMap<object, { project: Named; partner: Named }>();

function walkOf(world: object) {
  const walk = walks.get(world);
  if (!walk) throw new Error("The 032 scenario did not read the projects.");
  return walk;
}

async function read<T>(request: APIRequestContext, path: string): Promise<T> {
  const response = await request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as T;
}

const projects = (page: Page) =>
  page.getByRole("region", { name: "Проекты", exact: true });

Given(
  'a visitor is on the page of the project "Школа кардиологии"',
  async ({ page, request, world }) => {
    const { data } = await read<{
      data: (Named & {
        investor: { slug: string | null; title: string } | null;
      })[];
    }>(request, "/v1/public/projects?limit=1000");
    for (const { slug, title, investor } of data) {
      if (!investor?.slug) continue;
      const { roles } = await read<{ roles: string[] }>(
        request,
        `/v1/public/organisations/${investor.slug}`,
      );
      if (!roles.includes("Инвестор")) continue;
      walks.set(world, {
        project: { slug, title },
        partner: { slug: investor.slug, title: investor.title },
      });
      await page.context().clearCookies();
      await page.goto(`/projects/${slug}`);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
      return;
    }
    throw new Error("No public project has an investor with a partner page.");
  },
);

When(
  'the visitor opens "Фарма Плюс" in «Организации в проекте»',
  async ({ page, world }) => {
    await page
      .getByRole("region", { name: "Организации в проекте", exact: true })
      .getByRole("link", { name: walkOf(world).partner.title, exact: true })
      .click();
  },
);

Then(
  'the partner page of "Фарма Плюс" shows its name and the role «Инвестор»',
  async ({ page, world }) => {
    const { slug, title } = walkOf(world).partner;
    await expect(page).toHaveURL((url) => url.pathname === `/partners/${slug}`);
    await expect(
      page.getByRole("heading", { level: 1, name: title, exact: true }),
    ).toBeVisible();
    await expect(page.locator("[data-organisation-roles]")).toContainText(
      "Инвестор",
    );
  },
);

Then(
  'its «Проекты» holds the card of "Школа кардиологии" without a partner line',
  async ({ page, world }) => {
    const cards = projects(page).locator('[data-feed-card="project"]');
    const card = cards.filter({
      has: page.locator(`a[href="/projects/${walkOf(world).project.slug}"]`),
    });
    await expect(cards.first()).toBeVisible();
    // The section gives its projects in portions.
    while ((await card.count()) === 0) {
      const shown = await cards.count();
      await projects(page).getByRole("link", { name: "Показать ещё" }).click();
      await expect.poll(() => cards.count()).toBeGreaterThan(shown);
    }
    await expect(card.getByRole("link")).toHaveCount(1);
    await expect(card).not.toContainText("Партнёр ·");
  },
);

Then(
  "the page ends with «Стать инвестором» leading to the page for investors",
  async ({ page }) => {
    await page
      .getByRole("main")
      .getByRole("link", { name: "Стать инвестором", exact: true })
      .click();
    await expect(page).toHaveURL((url) => url.pathname === "/investors");
  },
);
