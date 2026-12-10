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
  projectCardHrefs,
  removeSeed,
  saveShowOnHome,
  saveSoughtExpert,
  seedProject,
  showOnHomeAuditRows,
  storedShowOnHome,
  storedSoughtExpert,
  type SeededProject,
  type SeedLedger,
} from "../support/project-page";

/**
 * 030 EARS-21 (#3507) — the originals where the administrator writes
 * «Кого ищет проект» on the real Admin and a signed-out visitor reads the
 * Academy project page in the same run. 030 EARS-12 / EARS-22 (#4564) — the
 * administrator sets and clears «Показывать на главной», and the visitor reads
 * the Academy home block and the catalog. The scenario projects and the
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
  /** 030 EARS-22 — the stored audit count before the last mark save. */
  auditBefore?: number;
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

// ── 030 EARS-12 / EARS-22 (#4564): «Показывать на главной» ─────────────────

/**
 * Seeds the scenario's running public projects at the head of the catalog
 * (negative operator positions sort before any project the stand already
 * holds), so the first cards of the home and the catalog are the scenario's.
 */
async function headOfCatalog(
  world: AdminWorld,
  names: string[],
): Promise<SeededProject[]> {
  const current = state(world);
  const seeded: SeededProject[] = [];
  for (const [i, name] of names.entries()) {
    const one = await seedProject(current.ledger, {
      name,
      stage: "running",
      results: [{ kind: "school", title: `Школа ${name}` }],
      position: -1_000_000 + i,
    });
    current.projects.set(name, one);
    seeded.push(one);
  }
  return seeded;
}

async function setMark(world: AdminWorld, name: string, on: boolean) {
  const c = client();
  await c.connect();
  try {
    await c.query("UPDATE projects SET show_on_home = $2 WHERE id = $1", [
      (await project(world, name)).id,
      on,
    ]);
  } finally {
    await c.end();
  }
}

function hrefs(world: AdminWorld, names: string[]): string[] {
  return names.map(
    (name) => `/projects/${state(world).projects.get(name)!.slug}`,
  );
}

function homeBlock(page: Page) {
  return page.locator('[data-academy-section="projects"]');
}

async function openHome(world: AdminWorld): Promise<Page> {
  const page = await visitor(world);
  await page.goto(`${portal()}/`);
  await expect(page.getByTestId("academy-home-sections")).toBeVisible();
  return page;
}

async function openCatalog(world: AdminWorld): Promise<Page> {
  const page = await visitor(world);
  await page.goto(`${portal()}/projects`);
  await expect(page.locator('[data-feed-card="project"]').first()).toBeVisible();
  return page;
}

Given(
  /^the public project "([^"]+)" is marked «Показывать на главной»$/,
  async ({ world }, name: string) => {
    const seeded = await project(world, name);
    expect(await storedShowOnHome(seeded.id)).toBe(true);
  },
);

When(
  /^the administrator (clears|sets) «Показывать на главной» of "([^"]+)"(?: again)? and saves$/,
  async ({ page, world }, verb: string, name: string) => {
    const seeded = await project(world, name);
    state(world).auditBefore = await showOnHomeAuditRows(seeded.id);
    await saveShowOnHome(page, seeded, verb === "sets");
  },
);

Then(
  /^"([^"]+)" is saved with «Показывать на главной» off and the change is in the change audit$/,
  async ({ world }, name: string) => {
    const seeded = await project(world, name);
    expect(await storedShowOnHome(seeded.id)).toBe(false);
    expect(await showOnHomeAuditRows(seeded.id)).toBeGreaterThan(
      state(world).auditBefore ?? 0,
    );
  },
);

Then(
  /^"([^"]+)" is saved with «Показывать на главной» on$/,
  async ({ page, world }, name: string) => {
    const seeded = await project(world, name);
    expect(await storedShowOnHome(seeded.id)).toBe(true);
    await page.reload();
    await expect(page.getByTestId("project-show-on-home")).toBeChecked();
  },
);

Then(
  "a project the administrator creates next has «Показывать на главной» on",
  async ({ page }) => {
    await page.goto("/projects/create");
    await expect(page.getByTestId("project-show-on-home")).toBeChecked();
  },
);

Given(
  /^the running public projects "([^"]+)", "([^"]+)", "([^"]+)" and "([^"]+)" in the operator's order$/,
  async ({ world }, a: string, b: string, c: string, d: string) => {
    await headOfCatalog(world, [a, b, c, d]);
  },
);

Given(
  /^"([^"]+)" has «Показывать на главной» off$/,
  async ({ world }, name: string) => {
    await setMark(world, name, false);
  },
);

Given(
  /^there are (\d+) public projects and both have «Показывать на главной» off$/,
  async ({ world }, count: string) => {
    const names = Array.from(
      { length: Number(count) },
      (_, i) => `Проект ${i + 1}`,
    );
    await headOfCatalog(world, names);
    // «Every public project»: the stand's own public projects are taken off
    // the home for the scenario and put back by `removeSeed`.
    const current = state(world);
    const c = client();
    await c.connect();
    try {
      const { rows } = await c.query<{ id: string }>(
        `UPDATE projects SET show_on_home = false
          WHERE show_on_home AND NOT (id = ANY($1))
          RETURNING id`,
        [current.ledger.projects],
      );
      current.ledger.homeMarksCleared.push(...rows.map((row) => row.id));
    } finally {
      await c.end();
    }
    for (const name of names) await setMark(world, name, false);
  },
);

When("a visitor opens the Academy home", async ({ world }) => {
  await openHome(world);
});

Then(
  /^the projects block shows "([^"]+)", "([^"]+)" and "([^"]+)" in that order$/,
  async ({ world }, a: string, b: string, c: string) => {
    const block = homeBlock(await visitor(world));
    await expect(block).toBeVisible();
    expect(await projectCardHrefs(block)).toEqual(hrefs(world, [a, b, c]));
  },
);

Then(
  /^the hero's projects count still counts "([^"]+)"$/,
  async ({ world }, name: string) => {
    const page = await visitor(world);
    // The 029 hero counts the running items of the full catalog; the mark is
    // no part of the public predicate (status, not removed, has a result).
    const c = client();
    await c.connect();
    let running: string[];
    try {
      const { rows } = await c.query<{ id: string }>(
        `SELECT p.id FROM projects p
          WHERE p.status = 'published' AND p.deleted_at IS NULL
            AND p.stage = 'running'
            AND EXISTS (SELECT 1 FROM project_results r WHERE r.project_id = p.id)`,
      );
      running = rows.map((row) => row.id);
    } finally {
      await c.end();
    }
    const seeded = await project(world, name);
    expect(running).toContain(seeded.id);
    expect(await storedShowOnHome(seeded.id)).toBe(false);
    const line = page.getByTestId("academy-expert-count-line");
    await expect(line).toContainText(`${running.length} `);
    const figure = Number((await line.textContent())!.match(/\d+/)![0]);
    expect(figure).toBe(running.length);
  },
);

When("the visitor opens the catalog", async ({ world }) => {
  await openCatalog(world);
});

Then(
  /^the catalog shows "([^"]+)", "([^"]+)", "([^"]+)" and "([^"]+)" in that order$/,
  async ({ world }, a: string, b: string, c: string, d: string) => {
    const page = await visitor(world);
    const all = await projectCardHrefs(page.locator("main"));
    expect(all.slice(0, 4)).toEqual(hrefs(world, [a, b, c, d]));
  },
);

Then("the home has no projects block", async ({ world }) => {
  const page = await visitor(world);
  await expect(page.getByTestId("academy-home-sections")).toBeVisible();
  await expect(homeBlock(page)).toHaveCount(0);
});

Then("the catalog shows both projects", async ({ world }) => {
  const page = await visitor(world);
  const all = await projectCardHrefs(page.locator("main"));
  expect(all.slice(0, 2)).toEqual(hrefs(world, ["Проект 1", "Проект 2"]));
});
