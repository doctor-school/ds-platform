import { signInAsAdmin } from "@ds/e2e/admin-events";
import { expect, type Browser, type Page } from "@playwright/test";
import { createBdd } from "playwright-bdd";

import { test, type AdminWorld } from "../support/fixtures";
import {
  client,
  expertCard,
  newLedger,
  openProjectPage,
  ORG_ROLE,
  OUTPUT_KIND,
  portal,
  removeSeed,
  saveSoughtExpert,
  seedProject,
  storedSoughtExpert,
  type SeededProject,
  type SeedLedger,
} from "../support/project-page";

/**
 * 030 EARS-21 (#3507) — the originals where the administrator writes
 * «Кого ищет проект» on the real Admin and a signed-out visitor reads the
 * Academy project page in the same run. The scenario projects and the
 * Background organisations are seeded into the stand database with a run
 * marker and removed after the scenario.
 */

const { Given, When, Then, Before, After } = createBdd(test);

interface State {
  browser: Browser;
  ledger: SeedLedger;
  projects: Map<string, SeededProject>;
  signedIn: boolean;
  visitor?: Page;
}
const states = new WeakMap<AdminWorld, State>();
function state(world: AdminWorld): State {
  const value = states.get(world);
  if (!value) throw new Error("The project page original has not started");
  return value;
}

Before({ tags: "@project-page-journeys" }, async ({ browser, world }) => {
  portal();
  states.set(world, {
    browser,
    ledger: newLedger("3507-bdd"),
    projects: new Map(),
    signedIn: false,
  });
});
After({ tags: "@project-page-journeys" }, async ({ world }) => {
  const current = state(world);
  await current.visitor?.context().close();
  await removeSeed(current.ledger);
});

/** The scenario's public project by its scenario name, seeded on first use. */
async function project(
  world: AdminWorld,
  name: string,
): Promise<SeededProject> {
  const current = state(world);
  const known = current.projects.get(name);
  if (known) return known;
  const seeded = await seedProject(current.ledger, {
    name,
    stage: name === "Ревматология" ? "soon" : "running",
    stageNote: name === "Ревматология" ? "идёт набор экспертов" : null,
    soughtExpert: name === "Ревматология" ? "эксперта по ревматологии" : null,
    results: [{ kind: "school", title: `Школа ${name}` }],
  });
  current.projects.set(name, seeded);
  return seeded;
}

async function signedIn(page: Page, world: AdminWorld): Promise<void> {
  const current = state(world);
  if (current.signedIn) return;
  await signInAsAdmin(page);
  await expect(page.getByTestId("nav-projects")).toBeVisible();
  current.signedIn = true;
}

/** The signed-out visitor, in its own browser context (no Admin cookies). */
async function visitor(world: AdminWorld): Promise<Page> {
  const current = state(world);
  if (current.visitor) return current.visitor;
  const context = await current.browser.newContext({ locale: "ru-RU" });
  current.visitor = await context.newPage();
  return current.visitor;
}

// ── Background ─────────────────────────────────────────────────────────────

Given(
  "the output kinds «Школа», «Конгресс», «Клуб» and «Подкаст» are active",
  async () => {
    const c = client();
    await c.connect();
    try {
      const { rows } = await c.query<{ title: string; status: string }>(
        "SELECT title, status FROM project_output_kinds WHERE title = ANY($1::text[])",
        [["Школа", "Конгресс", "Клуб", "Подкаст"]],
      );
      expect(rows).toHaveLength(4);
      for (const row of rows) expect(row.status).toBe("active");
    } finally {
      await c.end();
    }
    expect(OUTPUT_KIND.school).toBeTruthy();
  },
);

async function publishedOrganisation(
  world: AdminWorld,
  name: string,
  role: keyof typeof ORG_ROLE,
): Promise<void> {
  const ledger = state(world).ledger;
  const c = client();
  await c.connect();
  try {
    const { rows } = await c.query<{ id: string }>(
      `INSERT INTO organisations (slug, title, status, first_published_at)
       VALUES ($1, $2, 'published', now()) RETURNING id`,
      [
        `e2e-${ledger.run}-bg-${ledger.organisations.length}`,
        `${name} ${ledger.run}`,
      ],
    );
    ledger.organisations.push(rows[0]!.id);
    await c.query(
      "INSERT INTO organisation_role_assignments (organisation_id, role_id) VALUES ($1, $2)",
      [rows[0]!.id, ORG_ROLE[role]],
    );
  } finally {
    await c.end();
  }
}

Given(
  'the published organization "Фарма Плюс" holds the role «Инвестор»',
  async ({ world }) => {
    await publishedOrganisation(world, "Фарма Плюс", "investor");
  },
);
Given(
  'the published organization "ЦИТО" holds the role «Клиническая площадка»',
  async ({ world }) => {
    await publishedOrganisation(world, "ЦИТО", "clinic");
  },
);

// ── The administrator ──────────────────────────────────────────────────────

Given(
  "a platform administrator is signed in to the admin with a second factor",
  async ({ page, world }) => {
    await signedIn(page, world);
  },
);

When(
  /^the administrator sets «Кого ищет проект» of "([^"]+)" to «(.+)»$/,
  async ({ page, world }, name: string, value: string) => {
    const seeded = await project(world, name);
    await saveSoughtExpert(page, seeded, value);
    expect(await storedSoughtExpert(seeded.id)).toBe(value.trim());
  },
);

Given(
  /^the administrator clears «Кого ищет проект» of "([^"]+)"$/,
  async ({ page, world }, name: string) => {
    await signedIn(page, world);
    const seeded = await project(world, name);
    expect(await storedSoughtExpert(seeded.id)).not.toBeNull();
    await saveSoughtExpert(page, seeded, "");
    expect(await storedSoughtExpert(seeded.id)).toBeNull();
  },
);

// ── The visitor ────────────────────────────────────────────────────────────

When(
  /^a visitor opens the page of "([^"]+)"$/,
  async ({ world }, name: string) => {
    await openProjectPage(await visitor(world), await project(world, name));
  },
);

Then(
  /^the expert card of «Войти в проект» reads «(Проект ищет .+)»$/,
  async ({ world }, sentence: string) => {
    await expect(expertCard(await visitor(world))).toContainText(sentence);
  },
);

Then(
  /^the card keeps «([^»]+)» and «([^»]+)»$/,
  async ({ world }, heading: string, action: string) => {
    const page = await visitor(world);
    await expect(expertCard(page).getByRole("heading", { level: 3 })).toHaveText(
      heading,
    );
    await expect(
      expertCard(page).getByRole("link", { name: action }),
    ).toHaveAttribute("href", "/apply");
  },
);

Then(
  /^the expert card of «Войти в проект» reads «(Место в команде открыто)» with «([^»]+)»$/,
  async ({ world }, heading: string, action: string) => {
    const page = await visitor(world);
    await expect(expertCard(page).getByRole("heading", { level: 3 })).toHaveText(
      heading,
    );
    await expect(
      expertCard(page).getByRole("link", { name: action }),
    ).toHaveAttribute("href", "/apply");
  },
);

Then("the expert card shows no «Проект ищет» sentence", async ({ world }) => {
  const page = await visitor(world);
  await expect(expertCard(page)).not.toContainText("Проект ищет");
  await expect(page.locator("[data-project-sought]")).toHaveCount(0);
});
