import { randomUUID } from "node:crypto";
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
    status?: "published" | "draft";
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
  /** 032 EARS-3 — the roles the run added to «Роли организаций». */
  organisationRoles: string[];
  experts: string[];
  /** 012 EARS-13 — the events {@link seedSpeakerEvent} wrote. */
  events: string[];
  /** 012 EARS-13 — the directions of the {@link seedSeriesLesson} schools. */
  directions: string[];
  /**
   * 030 EARS-22 — projects outside the run whose «Показывать на главной» a
   * scenario cleared; {@link removeSeed} sets the mark back on them.
   */
  homeMarksCleared: string[];
}

export function newLedger(tag: string): SeedLedger {
  return {
    run: `${tag}-${Date.now().toString(36)}`,
    projects: [],
    organisations: [],
    organisationRoles: [],
    experts: [],
    events: [],
    directions: [],
    homeMarksCleared: [],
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
         (slug, stage, stage_note, sought_expert, title, description,
          default_audience, status, first_published_at, display_position)
       VALUES ($1, $2, $3, $4, $5, $6, 'experts', $7::taxonomy_status,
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
         VALUES ($1, $2, $4::taxonomy_status,
                 CASE WHEN $4::text = 'published' THEN now() END, $3, false)
         RETURNING id`,
        [
          `e2e-${ledger.run}-org-${ledger.organisations.length}`,
          `${org.name} ${ledger.run}`,
          org.nameVisible ?? true,
          org.status ?? "published",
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

/**
 * 012 EARS-5 — seat a published expert as the project's one active curator,
 * so a draft of the run's project can be published again (the §2.3 curator
 * invariant). The expert is the run's own, removed by {@link removeSeed}.
 */
export async function seatCurator(
  ledger: SeedLedger,
  projectId: string,
): Promise<void> {
  const c = client();
  await c.connect();
  try {
    const { rows } = await c.query<{ id: string }>(
      `INSERT INTO experts
         (slug, family_name, given_name, credentials, professional_role,
          affiliation, bio, status, first_published_at)
       VALUES ($1, 'Куратор', $2, 'к.м.н.', 'Ревматолог', 'Клиника суставов',
               'Профессиональная биография куратора проекта.', 'published', now())
       RETURNING id`,
      [`e2e-${ledger.run}-person-${ledger.experts.length}`, ledger.run],
    );
    const expertId = rows[0]!.id;
    ledger.experts.push(expertId);
    await c.query(
      `INSERT INTO project_experts (project_id, expert_id, role)
       VALUES ($1, $2, 'curator')`,
      [projectId, expertId],
    );
  } finally {
    await c.end();
  }
}

export interface SeededExpert {
  id: string;
  name: string;
}

/**
 * 012 EARS-13/14 — a published expert of the run, or one whose content the
 * editors removed (`contentRemoved`: retired, with the personal fields cleared).
 */
export async function seedExpert(
  ledger: SeedLedger,
  familyName: string,
  { contentRemoved = false }: { contentRemoved?: boolean } = {},
): Promise<SeededExpert> {
  const c = client();
  await c.connect();
  try {
    const { rows } = await c.query<{ id: string }>(
      `INSERT INTO experts
         (slug, family_name, given_name, credentials, professional_role,
          affiliation, bio, status, first_published_at)
       VALUES ($1, $2, $3, 'к.м.н.', 'Ревматолог', 'Клиника суставов',
               'Ведёт приём и обучает ординаторов.', 'published', now())
       RETURNING id`,
      [
        `e2e-${ledger.run}-person-${ledger.experts.length}`,
        familyName,
        ledger.run,
      ],
    );
    const id = rows[0]!.id;
    ledger.experts.push(id);
    if (contentRemoved) {
      await c.query(
        `UPDATE experts
            SET status = 'retired', deleted_at = now(), content_removed_at = now(),
                family_name = NULL, given_name = NULL, credentials = NULL,
                professional_role = NULL, affiliation = NULL, bio = NULL
          WHERE id = $1`,
        [id],
      );
    }
    return { id, name: `${familyName} ${ledger.run}` };
  } finally {
    await c.end();
  }
}

/** Puts the expert on the project in the given 012 role. */
export async function linkExpertToProject(
  expertId: string,
  projectId: string,
  role: "curator" | "member",
): Promise<void> {
  const c = client();
  await c.connect();
  try {
    await c.query(
      "INSERT INTO project_experts (project_id, expert_id, role) VALUES ($1, $2, $3)",
      [projectId, expertId, role],
    );
  } finally {
    await c.end();
  }
}

/** An upcoming published event of the run with the expert as its speaker. */
export async function seedSpeakerEvent(
  ledger: SeedLedger,
  expertId: string,
  name: string,
): Promise<SeededProject> {
  const c = client();
  await c.connect();
  try {
    const slug = `e2e-${ledger.run}-event-${ledger.events.length}`;
    const title = `${name} ${ledger.run}`;
    const { rows } = await c.query<{ id: string }>(
      `INSERT INTO events
         (slug, title, school, starts_at, duration_min, state, kind_id, audience)
       VALUES ($1, $2, 'Ревматология', now() + interval '7 days', 60, 'published',
               (SELECT id FROM event_kinds
                 WHERE status = 'published' AND 'online' = ANY(allowed_formats)
                 ORDER BY id LIMIT 1),
               'experts')
       RETURNING id`,
      [slug, title],
    );
    const id = rows[0]!.id;
    ledger.events.push(id);
    await c.query(
      "INSERT INTO event_experts (event_id, expert_id, position) VALUES ($1, $2, 0)",
      [id, expertId],
    );
    return { id, slug, title };
  } finally {
    await c.end();
  }
}

/** 032 EARS-7 — an upcoming published event of the run with the organisation as its partner. */
export async function seedPartnerEvent(
  ledger: SeedLedger,
  organisationId: string,
  name: string,
): Promise<SeededProject> {
  const c = client();
  await c.connect();
  try {
    const slug = `e2e-${ledger.run}-event-${ledger.events.length}`;
    const title = `${name} ${ledger.run}`;
    const { rows } = await c.query<{ id: string }>(
      `INSERT INTO events
         (slug, title, school, starts_at, duration_min, state, kind_id, audience)
       VALUES ($1, $2, 'Кардиология', now() + interval '7 days', 60, 'published',
               (SELECT id FROM event_kinds
                 WHERE status = 'published' AND 'online' = ANY(allowed_formats)
                 ORDER BY id LIMIT 1),
               'experts')
       RETURNING id`,
      [slug, title],
    );
    const id = rows[0]!.id;
    ledger.events.push(id);
    await c.query(
      `INSERT INTO event_organisations (event_id, organisation_id, role_id, is_primary)
       VALUES ($1, $2, $3, true)`,
      [id, organisationId, ORG_ROLE.investor],
    );
    return { id, slug, title };
  } finally {
    await c.end();
  }
}

/** A published column of the expert; {@link removeSeed} removes it with them. */
export async function seedColumn(
  ledger: SeedLedger,
  expertId: string,
  name: string,
): Promise<SeededProject> {
  const c = client();
  await c.connect();
  try {
    const slug = `e2e-${ledger.run}-column`;
    const title = `${name} ${ledger.run}`;
    const { rows } = await c.query<{ id: string }>(
      `INSERT INTO materials
         (slug, kind, title, expert_id, status, first_published_at, body)
       VALUES ($1, 'column', $2, $3, 'published', now(),
               '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Текст колонки."}]}]}')
       RETURNING id`,
      [slug, title, expertId],
    );
    return { id: rows[0]!.id, slug, title };
  } finally {
    await c.end();
  }
}

/**
 * A published lesson whose interactive series names the expert in one of its
 * two options. The school, the course and the other option belong to
 * `otherExpertId`, so the lesson is the only learning record of `expertId`.
 */
export async function seedSeriesLesson(
  ledger: SeedLedger,
  expertId: string,
  otherExpertId: string,
  projectId: string,
  name: string,
): Promise<{ id: string; title: string }> {
  const c = client();
  await c.connect();
  const insert = async (
    table: string,
    row: Record<string, unknown>,
  ): Promise<string> => {
    const columns = Object.keys(row);
    const { rows } = await c.query<{ id: string }>(
      `INSERT INTO ${table} (${columns.join(", ")})
       VALUES (${columns.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id`,
      Object.values(row),
    );
    return rows[0]!.id;
  };
  const part = () => ({
    partId: randomUUID(),
    provider: "youtube",
    embedRef: "dQw4w9WgXcQ",
    durationSec: 40,
  });
  try {
    const n = ledger.directions.length;
    const title = `${name} ${ledger.run}`;
    const directionId = await insert("directions", {
      slug: `e2e-${ledger.run}-direction-${n}`,
      title: `Ревматология ${ledger.run}-${n}`,
    });
    ledger.directions.push(directionId);
    const schoolId = await insert("learning_schools", {
      direction_id: directionId,
      lead_expert_id: otherExpertId,
      project_id: projectId,
      slug: `e2e-${ledger.run}-school-${n}`,
      title: `Школа ${ledger.run}`,
      state: "published",
    });
    const courseId = await insert("learning_courses", {
      school_id: schoolId,
      project_id: projectId,
      slug: `e2e-${ledger.run}-course-${n}`,
      title: `Курс ${ledger.run}`,
      state: "published",
    });
    const moduleId = await insert("learning_modules", {
      course_id: courseId,
      position: 1,
      title: "Модуль 1",
    });
    const lessonId = await insert("learning_lessons", {
      module_id: moduleId,
      project_id: projectId,
      position: 1,
      title,
      state: "published",
    });
    await insert("learning_steps", {
      lesson_id: lessonId,
      position: 1,
      type: "interactive-series",
      title: "Две тактики",
      duration_min: 3,
      payload: JSON.stringify({
        intro: part(),
        choice: { heading: "Кто прав?", prompt: "Выберите мнение" },
        options: [expertId, otherExpertId].map((id, i) => ({
          ...part(),
          expertId: id,
          approach: `Подход ${i + 1}`,
        })),
      }),
    });
    return { id: lessonId, title };
  } finally {
    await c.end();
  }
}

export async function removeSeed(ledger: SeedLedger): Promise<void> {
  const c = client();
  await c.connect();
  try {
    // First, so a failing delete below cannot leave the stand's own
    // projects off the home.
    await c.query(
      "UPDATE projects SET show_on_home = true WHERE id = ANY($1)",
      [ledger.homeMarksCleared],
    );
    const courses = `SELECT c.id FROM learning_courses c
      JOIN learning_schools s ON s.id = c.school_id
      WHERE s.direction_id = ANY($1)`;
    const modules = `SELECT id FROM learning_modules WHERE course_id IN (${courses})`;
    for (const statement of [
      `DELETE FROM learning_steps WHERE lesson_id IN
         (SELECT id FROM learning_lessons WHERE module_id IN (${modules}))`,
      `DELETE FROM learning_lessons WHERE module_id IN (${modules})`,
      `DELETE FROM learning_modules WHERE course_id IN (${courses})`,
      `DELETE FROM learning_courses WHERE id IN (${courses})`,
      "DELETE FROM learning_schools WHERE direction_id = ANY($1)",
      "DELETE FROM directions WHERE id = ANY($1)",
    ]) {
      await c.query(statement, [ledger.directions]);
    }
    await c.query(
      "DELETE FROM project_organisations WHERE project_id = ANY($1)",
      [ledger.projects],
    );
    await c.query(
      "DELETE FROM project_experts WHERE project_id = ANY($1) OR expert_id = ANY($2)",
      [ledger.projects, ledger.experts],
    );
    await c.query("DELETE FROM project_results WHERE project_id = ANY($1)", [
      ledger.projects,
    ]);
    await c.query("DELETE FROM projects WHERE id = ANY($1)", [ledger.projects]);
    await c.query("DELETE FROM event_experts WHERE event_id = ANY($1)", [
      ledger.events,
    ]);
    await c.query("DELETE FROM event_organisations WHERE event_id = ANY($1)", [
      ledger.events,
    ]);
    await c.query("DELETE FROM events WHERE id = ANY($1)", [ledger.events]);
    await c.query(
      "DELETE FROM organisation_role_assignments WHERE organisation_id = ANY($1)",
      [ledger.organisations],
    );
    await c.query("DELETE FROM organisations WHERE id = ANY($1)", [
      ledger.organisations,
    ]);
    await c.query("DELETE FROM organisation_roles WHERE id = ANY($1)", [
      ledger.organisationRoles,
    ]);
    await c.query("DELETE FROM materials WHERE expert_id = ANY($1)", [
      ledger.experts,
    ]);
    await c.query("DELETE FROM experts WHERE id = ANY($1)", [ledger.experts]);
  } finally {
    await c.end();
  }
}

/**
 * 030 EARS-10 — runs `read` while the database holds no public project, then
 * publishes the same projects again, whatever `read` did. The shared dev
 * database is refused: other sessions read their projects there. CI and the
 * branch databases (`ds_dev_<n>`) have one reader, this run.
 */
export async function withNoPublicProject(
  read: () => Promise<void>,
): Promise<void> {
  const c = client();
  await c.connect();
  try {
    const { rows: db } = await c.query<{ name: string }>(
      "SELECT current_database() AS name",
    );
    if (db[0]!.name === "ds_dev")
      throw new Error("the empty catalog needs a branch database, not ds_dev");
    const { rows } = await c.query<{ id: string }>(
      "UPDATE projects SET status = 'draft' WHERE status = 'published' RETURNING id",
    );
    try {
      await read();
    } finally {
      await c.query(
        "UPDATE projects SET status = 'published' WHERE id = ANY($1)",
        [rows.map((row) => row.id)],
      );
    }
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

/** 030 EARS-22 — the stored «Показывать на главной» of a project. */
export async function storedShowOnHome(id: string): Promise<boolean> {
  const c = client();
  await c.connect();
  try {
    const { rows } = await c.query<{ show_on_home: boolean }>(
      "SELECT show_on_home FROM projects WHERE id = $1",
      [id],
    );
    return rows[0]!.show_on_home;
  } finally {
    await c.end();
  }
}

/** 030 EARS-22 — the 010 audit rows of a project's updates that name the mark. */
export async function showOnHomeAuditRows(id: string): Promise<number> {
  const c = client();
  await c.connect();
  try {
    const { rows } = await c.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM audit_ledger
        WHERE metadata->>'table' = 'projects'
          AND metadata->'pk'->>'id' = $1
          AND metadata::text LIKE '%show_on_home%'
          AND subject_id IS NOT NULL`,
      [id],
    );
    return rows[0]!.n;
  } finally {
    await c.end();
  }
}

/**
 * 030 EARS-22 — on the admin project detail, sets or clears «Показывать на
 * главной» and saves; the save is confirmed by the form's «saved» notice.
 */
export async function saveShowOnHome(
  page: Page,
  project: SeededProject,
  on: boolean,
): Promise<void> {
  await page.goto(`/projects/${project.id}`);
  const box = page.getByTestId("project-show-on-home");
  await expect(box).toBeAttached();
  // The DS Checkbox draws its box over the native input: the operator clicks
  // the label, as on every admin checkbox.
  if ((await box.isChecked()) !== on) {
    await box.locator("xpath=ancestor::label[1]").click();
  }
  await expect(box).toBeChecked({ checked: on });
  await page.getByTestId("submit-project").click();
  await expect(page.getByTestId("update-saved")).toBeVisible();
}

/** The project cards of a page, as their `/projects/{slug}` addresses. */
export function projectCardHrefs(scope: Locator): Promise<string[]> {
  return scope
    .locator("[data-project-card-link]")
    .evaluateAll((links) =>
      links.map((link) => link.getAttribute("href") ?? ""),
    );
}
