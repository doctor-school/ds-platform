import { expect, type Locator, type Page } from "@playwright/test";
import pg from "pg";

/**
 * 030 project page (#3507) — the real-stack seed and the visitor reads shared
 * by the flow spec `e2e/project-page.spec.ts` and the BDD originals of
 * `e2e/project-page-journeys/steps.ts`. Projects and organisations are written
 * straight into the stand database (`DATABASE_URL`) with a run marker and
 * removed afterwards; the Academy storefront (`E2E_PORTAL_URL`) reads them
 * through the public api as any visitor would.
 */

/** The migration-0055 seed output kinds (fixed ids). */
export const OUTPUT_KIND = {
  school: "03000000-0000-4000-8000-000000000001",
  club: "03000000-0000-4000-8000-000000000006",
} as const;
/** The 032 seed organisation roles (fixed ids). */
export const ORG_ROLE = {
  investor: "03200000-0000-4000-8000-000000000001",
  clinic: "03200000-0000-4000-8000-000000000002",
} as const;

export function portal(): string {
  const origin = process.env.E2E_PORTAL_URL;
  if (!origin)
    throw new Error("E2E_PORTAL_URL must name the Academy storefront");
  return origin.replace(/\/$/u, "");
}

export function client(): pg.Client {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString)
    throw new Error("E2E requires DATABASE_URL in the environment");
  return new pg.Client({ connectionString });
}

export interface SeedProject {
  name: string;
  stage: "running" | "soon" | "completed";
  stageNote?: string | null;
  soughtExpert?: string | null;
  status?: "published" | "draft";
  results: {
    kind: keyof typeof OUTPUT_KIND;
    title: string;
    description?: string | null;
    storefrontUrl?: string | null;
  }[];
  organisations?: {
    name: string;
    role: keyof typeof ORG_ROLE;
    note?: string | null;
    nameVisible?: boolean;
  }[];
  position?: number;
}

export interface SeededProject {
  id: string;
  slug: string;
  title: string;
}

/** Everything one run wrote, for {@link removeSeed}. */
export interface SeedLedger {
  run: string;
  projects: string[];
  organisations: string[];
}

export function newLedger(tag: string): SeedLedger {
  return {
    run: `${tag}-${Date.now().toString(36)}`,
    projects: [],
    organisations: [],
  };
}

export async function seedProject(
  ledger: SeedLedger,
  project: SeedProject,
): Promise<SeededProject> {
  const c = client();
  await c.connect();
  try {
    const slug = `e2e-${ledger.run}-${ledger.projects.length}`;
    const title = `${project.name} ${ledger.run}`;
    const status = project.status ?? "published";
    const { rows } = await c.query<{ id: string }>(
      `INSERT INTO projects
         (slug, stage, stage_note, sought_expert, title, description, cover_ref,
          default_audience, status, first_published_at, display_position)
       VALUES ($1, $2, $3, $4, $5, $6, NULL, 'experts', $7::taxonomy_status,
               CASE WHEN $7::text = 'published' THEN now() END, $8)
       RETURNING id`,
      [
        slug,
        project.stage,
        project.stageNote ?? null,
        project.soughtExpert ?? null,
        title,
        `О проекте «${project.name}».`,
        status,
        project.position ?? null,
      ],
    );
    const id = rows[0]!.id;
    ledger.projects.push(id);
    for (const [position, result] of project.results.entries()) {
      await c.query(
        `INSERT INTO project_results
           (project_id, output_kind_id, position, title, description, storefront_url)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          id,
          OUTPUT_KIND[result.kind],
          position,
          result.title,
          result.description ?? null,
          result.storefrontUrl ?? null,
        ],
      );
    }
    for (const [i, org] of (project.organisations ?? []).entries()) {
      const { rows: orgRows } = await c.query<{ id: string }>(
        `INSERT INTO organisations
           (slug, title, status, first_published_at, public_name_visible, public_logo_visible)
         VALUES ($1, $2, 'published', now(), $3, false) RETURNING id`,
        [
          `e2e-${ledger.run}-org-${ledger.organisations.length}`,
          `${org.name} ${ledger.run}`,
          org.nameVisible ?? true,
        ],
      );
      const orgId = orgRows[0]!.id;
      ledger.organisations.push(orgId);
      await c.query(
        `INSERT INTO organisation_role_assignments (organisation_id, role_id)
         VALUES ($1, $2)`,
        [orgId, ORG_ROLE[org.role]],
      );
      await c.query(
        `INSERT INTO project_organisations
           (project_id, organisation_id, is_primary, role_id, note)
         VALUES ($1, $2, $3, $4, $5)`,
        [id, orgId, i === 0, ORG_ROLE[org.role], org.note ?? null],
      );
    }
    return { id, slug, title };
  } finally {
    await c.end();
  }
}

export async function removeSeed(ledger: SeedLedger): Promise<void> {
  const c = client();
  await c.connect();
  try {
    await c.query(
      "DELETE FROM project_organisations WHERE project_id = ANY($1)",
      [ledger.projects],
    );
    await c.query("DELETE FROM project_results WHERE project_id = ANY($1)", [
      ledger.projects,
    ]);
    await c.query("DELETE FROM projects WHERE id = ANY($1)", [
      ledger.projects,
    ]);
    await c.query(
      "DELETE FROM organisation_role_assignments WHERE organisation_id = ANY($1)",
      [ledger.organisations],
    );
    await c.query("DELETE FROM organisations WHERE id = ANY($1)", [
      ledger.organisations,
    ]);
  } finally {
    await c.end();
  }
}

/** The stored «Кого ищет проект» of a project, straight from the database. */
export async function storedSoughtExpert(id: string): Promise<string | null> {
  const c = client();
  await c.connect();
  try {
    const { rows } = await c.query<{ sought_expert: string | null }>(
      "SELECT sought_expert FROM projects WHERE id = $1",
      [id],
    );
    return rows[0]!.sought_expert;
  } finally {
    await c.end();
  }
}

/** The expert card of «Войти в проект» on the Academy project page. */
export function expertCard(page: Page): Locator {
  return page.locator('[data-project-entry-card="expert"]');
}

/** Opens `/projects/{slug}` on the Academy and waits for the hero. */
export async function openProjectPage(
  page: Page,
  project: SeededProject,
): Promise<void> {
  await page.goto(`${portal()}/projects/${project.slug}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    project.title,
  );
}

/**
 * On the admin project detail, writes «Кого ищет проект» and saves; the save
 * is confirmed by the form's «saved» notice.
 */
export async function saveSoughtExpert(
  page: Page,
  project: SeededProject,
  value: string,
): Promise<void> {
  await page.goto(`/projects/${project.id}`);
  const field = page.getByTestId("project-sought-expert");
  await expect(field).toBeVisible();
  await field.fill(value);
  await page.getByTestId("submit-project").click();
  await expect(page.getByTestId("update-saved")).toBeVisible();
}
