import {
  chooseProjectDefaultAudience,
  chooseProjectStage,
} from "./support/event-classification";
import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  searchRelationshipCombobox,
  selectRelationshipCombobox,
} from "./support/relationship-combobox";
import { signInAsAdmin } from "@ds/e2e/admin-events";
import { evidenceShot } from "./support/evidence-shot";

/**
 * 012 EARS-10 (#1292) + 030 EARS-4 (#3504), browser half — the REAL Refine →
 * NestJS → Postgres path for the project↔organisation editor: the role the
 * organisation plays in the project, the note, and the «Инвестор проекта» mark.
 *
 * `apps/api/test/taxonomy/project-partners.e2e-spec.ts` proves the contract at
 * the API. This proves the OPERATOR-facing arc: the role is chosen from the
 * chosen organisation's own active roles; the panel never offers a second
 * investor (the mark is TAKEN OFF and then SET, two visible audited acts); and
 * every refusal the operator can fix lands on its field — a role the
 * organisation no longer holds, a note over 160 characters, a second investor
 * that won a race (named), a stale edit (reload, never retry).
 *
 * Dev-stand-gated + MANUAL like every other `apps/admin/e2e` flow spec. Run
 * against a booted admin + api:
 *
 *   E2E_ADMIN_URL=http://localhost:3201 IDP_ISSUER=… IDP_SERVICE_TOKEN=… \
 *   IDP_PROJECT_ID=… pnpm --filter @ds/admin exec playwright test \
 *     e2e/taxonomy-project-partners.spec.ts --config=playwright.flows.config.ts
 *
 * `E2E_SHOT_DIR` opts into the four renders (desktop/mobile × light/dark) of
 * each new state cited by the PR. Unset, the same spec writes no screenshots.
 */

interface Row {
  id: string;
  version: number;
  [key: string]: unknown;
}

/**
 * One admin API call from inside the signed-in page — the same cookie, CSRF
 * proof and protocol headers the admin's own transport sends. Used ONLY for
 * the «another operator» half of a race; the operator under test acts through
 * the UI.
 */
async function adminApi<T>(
  page: Page,
  path: string,
  method = "GET",
  body?: unknown,
  version?: number,
): Promise<T> {
  const answer = await page.evaluate(
    async ({ path, method, body, version }) => {
      const headers: Record<string, string> = { accept: "application/json" };
      if (method !== "GET") {
        headers["content-type"] = "application/json";
        headers["idempotency-key"] = crypto.randomUUID();
        const csrf = document.cookie
          .split("; ")
          .find((s) => s.startsWith("__Host-ds_admin_csrf="));
        if (!csrf) throw new Error("Admin CSRF cookie is absent");
        headers["x-ds-admin-csrf"] = decodeURIComponent(
          csrf.slice(csrf.indexOf("=") + 1),
        );
        if (version !== undefined) headers["if-match"] = `W/"${version}"`;
      }
      const response = await fetch(path, {
        method,
        credentials: "include",
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return { status: response.status, body: await response.json() };
    },
    { path, method, body, version },
  );
  if (answer.status >= 400) {
    throw new Error(
      `${method} ${path} → ${answer.status}: ${JSON.stringify(answer.body)}`,
    );
  }
  return answer.body as T;
}

/** The active 032 roles by title — the registry the role select draws from. */
async function activeRoles(page: Page): Promise<Map<string, string>> {
  const book = await adminApi<{ data: { id: string; title: string }[] }>(
    page,
    "/v1/admin/organisation-roles?status=active",
  );
  return new Map(book.data.map((role) => [role.title, role.id]));
}

/** A real project row; returns its title and detail URL. */
async function createProject(
  page: Page,
  title: string,
): Promise<{ title: string; url: string; id: string }> {
  await page.goto("/projects/create");
  await page.getByTestId("project-form").waitFor({ state: "visible" });
  await page.locator("#title").fill(title);
  await page.locator("#description").fill("Описание для проверки связей.");
  await chooseProjectDefaultAudience(page);
  await chooseProjectStage(page);
  await page.getByTestId("submit-project").click();
  await page.waitForURL(/\/projects\/[0-9a-f-]{36}$/, { timeout: 20_000 });
  const url = page.url();
  return { title, url, id: url.split("/").pop()! };
}

/**
 * A draft organisation holding the named 032 roles. Created through the API:
 * the organisation form is 032's surface (its own specs drive it); here it is
 * only the registry entry the project panel links to.
 */
async function createOrganisation(
  page: Page,
  title: string,
  roleTitles: string[],
): Promise<{ title: string; id: string; url: string }> {
  const roles = await activeRoles(page);
  const row = await adminApi<Row>(page, "/v1/admin/organisations", "POST", {
    title,
    roleIds: roleTitles.map((roleTitle) => {
      const id = roles.get(roleTitle);
      if (!id) throw new Error(`Missing active role ${roleTitle}`);
      return id;
    }),
  });
  return { title, id: row.id, url: `/organisations/${row.id}` };
}

/** Open the «Организации» tab of a project detail and wait for the panel. */
async function openPartnersTab(page: Page, projectUrl: string): Promise<void> {
  await page.goto(projectUrl);
  await page.getByTestId("tab-partners").click();
  await page
    .getByTestId("project-partners-panel")
    .waitFor({ state: "visible" });
}

/** Open the add dialog and pick the organisation and its role. */
async function fillAddDialog(
  page: Page,
  organisationTitle: string,
  roleTitle: string,
): Promise<Locator> {
  await page.getByTestId("project-organisation-add").click();
  const dialog = page.getByTestId("project-organisation-add-dialog");
  await expect(dialog).toBeVisible();
  await selectRelationshipCombobox(
    page,
    "project-partner-link-combobox",
    organisationTitle,
    organisationTitle,
  );
  const role = dialog.getByTestId("project-organisation-add-role");
  await expect(role).toBeEnabled();
  await role.selectOption({ label: roleTitle });
  return dialog;
}

/** Add one organisation through the dialog; returns its row id. */
async function addOrganisation(
  page: Page,
  organisationTitle: string,
  roleTitle: string,
  { note, investor = false }: { note?: string; investor?: boolean } = {},
): Promise<string> {
  const dialog = await fillAddDialog(page, organisationTitle, roleTitle);
  if (note)
    await dialog.getByTestId("project-organisation-add-note").fill(note);
  if (investor) {
    await dialog
      .getByTestId("project-organisation-add-investor")
      .locator("xpath=ancestor::label[1]")
      .click();
  }
  await dialog.getByTestId("project-organisation-add-submit").click();
  await expect(page.getByTestId("project-partners-notice")).toContainText(
    "Организация добавлена к проекту.",
  );
  return rowIdOf(page, organisationTitle);
}

async function rowIdOf(page: Page, title: string): Promise<string> {
  const row = page
    .getByTestId("project-partners-panel")
    .locator('[data-testid^="project-partner-row-"]')
    .filter({ hasText: title });
  return (await row.getAttribute("data-testid"))!.replace(
    "project-partner-row-",
    "",
  );
}

/** Tick or untick a checkbox through its wrapping DS label. */
async function toggle(control: Locator): Promise<void> {
  await control.locator("xpath=ancestor::label[1]").click();
}

test.describe.configure({ mode: "serial" });

test.describe("030 EARS-4 — a project's organisations in the live admin", () => {
  test("030 EARS-4: an operator adds organisations with their role, a note and the «Инвестор проекта» mark, and moves the mark by two visible edits", async ({
    page,
  }) => {
    await signInAsAdmin(page);
    const stamp = Date.now();
    const project = await createProject(page, `Организации проекта ${stamp}`);
    const first = await createOrganisation(page, `Фармаком ${stamp}`, [
      "Инвестор",
      "Клиническая площадка",
    ]);
    const second = await createOrganisation(page, `Медтех ${stamp}`, [
      "Клиническая площадка",
    ]);

    // ── Empty: the sentence and the one way forward ─────────────────────────
    await openPartnersTab(page, project.url);
    const empty = page.getByTestId("project-partners-empty");
    await expect(empty).toContainText("Организаций пока нет");
    await expect(empty.getByTestId("project-organisation-add")).toHaveText(
      "Добавить организацию",
    );
    await evidenceShot(page, "organisations-empty");

    // ── The role select waits for an organisation, then offers ITS roles ────
    await page.getByTestId("project-organisation-add").click();
    const dialog = page.getByTestId("project-organisation-add-dialog");
    await expect(
      dialog.getByTestId("project-organisation-add-role"),
    ).toBeDisabled();
    await expect(
      dialog.getByTestId("project-organisation-add-role-hint"),
    ).toContainText("Сначала выберите организацию");
    await evidenceShot(page, "organisation-add-dialog", { fullPage: false });
    const panel = await searchRelationshipCombobox(
      page,
      "project-partner-link-combobox",
      second.title,
    );
    await panel.getByText(second.title, { exact: true }).click();
    const role = dialog.getByTestId("project-organisation-add-role");
    await expect(role).toBeEnabled();
    // Only the chosen organisation's roles — «Инвестор» is not one of Медтех's.
    await expect(role.locator("option")).toHaveText([
      "Выберите роль",
      "Клиническая площадка",
    ]);
    await dialog.getByRole("button", { name: "Отмена" }).click();

    // ── Add the first as investor, with a note ──────────────────────────────
    const firstId = await addOrganisation(page, first.title, "Инвестор", {
      note: "Финансирует школу и площадку для практики.",
      investor: true,
    });
    const firstRow = page.getByTestId(`project-partner-row-${firstId}`);
    await expect(firstRow).toContainText("Инвестор");
    await expect(
      page.getByTestId(`project-partner-note-${firstId}`),
    ).toHaveText("Финансирует школу и площадку для практики.");
    await expect(
      page.getByTestId(`project-partner-primary-${firstId}`),
    ).toHaveText("Инвестор проекта");

    // ── The mark is held: the next add withholds it and names the holder ────
    const addDialog = await fillAddDialog(
      page,
      second.title,
      "Клиническая площадка",
    );
    await expect(
      addDialog.getByTestId("project-organisation-add-investor"),
    ).toBeDisabled();
    await expect(
      addDialog.getByTestId("project-organisation-add-investor-hint"),
    ).toContainText(`Инвестор проекта уже назначен: ${first.title}`);
    await addDialog.getByTestId("project-organisation-add-submit").click();
    await expect(page.getByTestId("project-partners-notice")).toContainText(
      "Организация добавлена к проекту.",
    );
    const secondId = await rowIdOf(page, second.title);
    await expect(
      page.getByTestId(`project-partner-role-${secondId}`),
    ).toHaveText("Клиническая площадка");
    await evidenceShot(page, "organisations-rows");

    // ── Edit: re-role the first and clear its note ──────────────────────────
    await page.getByTestId(`project-organisation-edit-${firstId}`).click();
    const edit = page.getByTestId(
      `project-organisation-edit-${firstId}-dialog`,
    );
    await expect(edit).toContainText(first.title);
    await evidenceShot(page, "organisation-edit-dialog", { fullPage: false });
    await edit
      .getByTestId(`project-organisation-edit-${firstId}-role`)
      .selectOption({ label: "Клиническая площадка" });
    await edit
      .getByTestId(`project-organisation-edit-${firstId}-note`)
      .fill("");
    // Take the mark off — the first of the two visible acts.
    await toggle(
      edit.getByTestId(`project-organisation-edit-${firstId}-investor`),
    );
    await edit
      .getByTestId(`project-organisation-edit-${firstId}-submit`)
      .click();
    await expect(page.getByTestId("project-partners-notice")).toContainText(
      "Изменения сохранены.",
    );
    await expect(
      page.getByTestId(`project-partner-role-${firstId}`),
    ).toHaveText("Клиническая площадка");
    await expect(
      page.getByTestId(`project-partner-note-${firstId}`),
    ).toHaveCount(0);
    await expect(
      page.getByTestId(`project-partner-primary-${firstId}`),
    ).toHaveCount(0);

    // ── …and set it on the second — the other act ───────────────────────────
    await page.getByTestId(`project-organisation-edit-${secondId}`).click();
    const editSecond = page.getByTestId(
      `project-organisation-edit-${secondId}-dialog`,
    );
    const investor = editSecond.getByTestId(
      `project-organisation-edit-${secondId}-investor`,
    );
    await expect(investor).toBeEnabled();
    await toggle(investor);
    await editSecond
      .getByTestId(`project-organisation-edit-${secondId}-submit`)
      .click();
    await expect(page.getByTestId("project-partners-notice")).toContainText(
      "Изменения сохранены.",
    );
    await expect(
      page.getByTestId(`project-partner-primary-${secondId}`),
    ).toBeVisible();
  });

  test("030 EARS-4: every refusal the operator can fix is shown on its field, and nothing is saved", async ({
    page,
  }) => {
    await signInAsAdmin(page);
    const stamp = Date.now();
    const project = await createProject(page, `Отказы организаций ${stamp}`);
    const clinic = await createOrganisation(page, `Клиника ${stamp}`, [
      "Инвестор",
      "Клиническая площадка",
    ]);
    const rival = await createOrganisation(page, `Соперник ${stamp}`, [
      "Инвестор",
    ]);
    await openPartnersTab(page, project.url);

    // ── A note over 160 characters: refused on «Заметка» ────────────────────
    let dialog = await fillAddDialog(page, clinic.title, "Инвестор");
    await dialog
      .getByTestId("project-organisation-add-note")
      .fill("Очень длинная заметка. ".repeat(8));
    await dialog.getByTestId("project-organisation-add-submit").click();
    await expect(
      dialog.getByTestId("project-organisation-add-note-hint"),
    ).toContainText("Заметка длиннее 160 символов");
    await evidenceShot(page, "organisation-refusal-note", { fullPage: false });
    await dialog.getByRole("button", { name: "Отмена" }).click();
    await expect(page.getByTestId("project-partners-empty")).toBeVisible();

    // ── The role was taken off the organisation meanwhile: refused on «Роль» ─
    dialog = await fillAddDialog(page, clinic.title, "Клиническая площадка");
    const roles = await activeRoles(page);
    const fresh = await adminApi<Row>(
      page,
      `/v1/admin/organisations/${clinic.id}`,
    );
    await adminApi(
      page,
      `/v1/admin/organisations/${clinic.id}`,
      "PATCH",
      { roleIds: [roles.get("Инвестор")] },
      fresh.version,
    );
    await dialog.getByTestId("project-organisation-add-submit").click();
    await expect(
      dialog.getByTestId("project-organisation-add-role-hint"),
    ).toContainText("У организации нет этой роли");
    await evidenceShot(page, "organisation-refusal-role", { fullPage: false });
    await dialog.getByRole("button", { name: "Отмена" }).click();

    // ── A second investor won the race: refused on the mark, holder named ───
    dialog = await fillAddDialog(page, clinic.title, "Инвестор");
    await toggle(dialog.getByTestId("project-organisation-add-investor"));
    await adminApi(page, "/v1/admin/project-partners", "POST", {
      projectId: project.id,
      partnerId: rival.id,
      roleId: roles.get("Инвестор"),
      isPrimary: true,
    });
    await dialog.getByTestId("project-organisation-add-submit").click();
    await expect(
      dialog.getByTestId("project-organisation-add-investor-hint"),
    ).toContainText(`Инвестор проекта уже назначен: ${rival.title}`);
    await evidenceShot(page, "organisation-refusal-investor", {
      fullPage: false,
    });
    // The operator takes the tick off and the same add goes through.
    await toggle(dialog.getByTestId("project-organisation-add-investor"));
    await dialog.getByTestId("project-organisation-add-submit").click();
    await expect(page.getByTestId("project-partners-notice")).toContainText(
      "Организация добавлена к проекту.",
    );
    const clinicId = await rowIdOf(page, clinic.title);

    // ── A stale edit: reload notice, never a retry ──────────────────────────
    await page.getByTestId(`project-organisation-edit-${clinicId}`).click();
    const edit = page.getByTestId(
      `project-organisation-edit-${clinicId}-dialog`,
    );
    await edit
      .getByTestId(`project-organisation-edit-${clinicId}-note`)
      .fill("Правка первого администратора.");
    const link = await adminApi<Row>(
      page,
      `/v1/admin/project-partners/${clinicId}`,
    );
    await adminApi(
      page,
      `/v1/admin/project-partners/${clinicId}`,
      "PATCH",
      { note: "Правка второго администратора." },
      link.version,
    );
    await edit
      .getByTestId(`project-organisation-edit-${clinicId}-submit`)
      .click();
    await expect(
      page.getByTestId(`project-organisation-edit-${clinicId}-error`),
    ).toContainText("Связь изменили в другом окне");
    await evidenceShot(page, "organisation-refusal-stale", { fullPage: false });
    await page
      .getByTestId(`project-organisation-edit-${clinicId}-reload`)
      .click();
    await expect(edit).toHaveCount(0);
    await expect(
      page.getByTestId(`project-partner-note-${clinicId}`),
    ).toHaveText("Правка второго администратора.");
  });

  test("012 EARS-22: an operator adds a project with a role from the organisation's own page", async ({
    page,
  }) => {
    await signInAsAdmin(page);
    const stamp = Date.now();
    const organisation = await createOrganisation(
      page,
      `Обратный партнёр ${stamp}`,
      ["Образовательный лицензиат"],
    );
    const project = await createProject(
      page,
      `Обратный партнёрский проект ${stamp}`,
    );

    await page.goto(organisation.url);
    await page.getByTestId("tab-projects").click();
    await expect(page.getByTestId("project-partners-empty")).toContainText(
      "Проектов пока нет",
    );
    await page.getByTestId("project-organisation-add").click();
    const dialog = page.getByTestId("project-organisation-add-dialog");
    await selectRelationshipCombobox(
      page,
      "project-organisation-project-combobox",
      project.title,
      project.title,
    );
    await dialog
      .getByTestId("project-organisation-add-role")
      .selectOption({ label: "Образовательный лицензиат" });
    await dialog.getByTestId("project-organisation-add-submit").click();

    await expect(page.getByTestId("project-partners-notice")).toContainText(
      "Организация добавлена к проекту.",
    );
    const rowId = await rowIdOf(page, project.title);
    await expect(page.getByTestId(`project-partner-role-${rowId}`)).toHaveText(
      "Образовательный лицензиат",
    );
  });

  test("012 EARS-22: from the organisation's own page the «Инвестор проекта» mark is withheld for a project that has an investor, and a mark that lost the race is refused by the server", async ({
    page,
  }) => {
    await signInAsAdmin(page);
    const stamp = Date.now();
    const held = await createProject(page, `Занятый инвестор ${stamp}`);
    const free = await createProject(page, `Свободный инвестор ${stamp}`);
    const incumbent = await createOrganisation(
      page,
      `Основной Фармаком ${stamp}`,
      ["Инвестор"],
    );
    const rival = await createOrganisation(page, `Быстрый Медтех ${stamp}`, [
      "Инвестор",
    ]);
    const candidate = await createOrganisation(page, `Новый Биотек ${stamp}`, [
      "Инвестор",
    ]);
    const investorRole = (await activeRoles(page)).get("Инвестор");
    await adminApi(page, "/v1/admin/project-partners", "POST", {
      projectId: held.id,
      partnerId: incumbent.id,
      roleId: investorRole,
      isPrimary: true,
    });

    // ── The chosen project already has an investor: the mark is not offered ─
    await page.goto(candidate.url);
    await page.getByTestId("tab-projects").click();
    await page.getByTestId("project-organisation-add").click();
    let dialog = page.getByTestId("project-organisation-add-dialog");
    await selectRelationshipCombobox(
      page,
      "project-organisation-project-combobox",
      held.title,
      held.title,
    );
    await expect(
      dialog.getByTestId("project-organisation-add-investor"),
    ).toBeDisabled();
    await expect(
      dialog.getByTestId("project-organisation-add-investor-hint"),
    ).toContainText(`Инвестор проекта уже назначен: ${incumbent.title}`);
    await dialog.getByRole("button", { name: "Отмена" }).click();

    // ── A free project, ticked — then another operator sets its investor ────
    await page.getByTestId("project-organisation-add").click();
    dialog = page.getByTestId("project-organisation-add-dialog");
    await selectRelationshipCombobox(
      page,
      "project-organisation-project-combobox",
      free.title,
      free.title,
    );
    await dialog
      .getByTestId("project-organisation-add-role")
      .selectOption({ label: "Инвестор" });
    const mark = dialog.getByTestId("project-organisation-add-investor");
    await expect(mark).toBeEnabled();
    await toggle(mark);
    await adminApi(page, "/v1/admin/project-partners", "POST", {
      projectId: free.id,
      partnerId: rival.id,
      roleId: investorRole,
      isPrimary: true,
    });
    const refused = page.waitForResponse(
      (response) =>
        response.url().endsWith("/v1/admin/project-partners") &&
        response.request().method() === "POST",
    );
    await dialog.getByTestId("project-organisation-add-submit").click();
    const answer = await refused;
    expect(answer.status()).toBe(409);
    expect((await answer.json()).errorCode).toBe("RELATIONSHIP_CONFLICT");
    await expect(
      dialog.getByTestId("project-organisation-add-investor-hint"),
    ).toContainText(`Инвестор проекта уже назначен: ${rival.title}`);
    await expect(page.getByTestId("project-partners-empty")).toBeVisible();

    // The operator takes the tick off and the same link goes through, unmarked.
    await toggle(mark);
    await dialog.getByTestId("project-organisation-add-submit").click();
    await expect(page.getByTestId("project-partners-notice")).toContainText(
      "Организация добавлена к проекту.",
    );
    const rowId = await rowIdOf(page, free.title);
    await expect(
      page.getByTestId(`project-partner-primary-${rowId}`),
    ).toHaveCount(0);
  });

  test("012 EARS-22: from the organisation's own page a retired investor link cannot be restored while another link holds the mark", async ({
    page,
  }) => {
    await signInAsAdmin(page);
    const stamp = Date.now();
    const project = await createProject(page, `Возврат основного ${stamp}`);
    const retired = await createOrganisation(page, `Старый основной ${stamp}`, [
      "Инвестор",
    ]);
    const incumbent = await createOrganisation(
      page,
      `Новый основной ${stamp}`,
      ["Инвестор"],
    );
    const investorRole = (await activeRoles(page)).get("Инвестор");
    await adminApi(page, "/v1/admin/project-partners", "POST", {
      projectId: project.id,
      partnerId: retired.id,
      roleId: investorRole,
      isPrimary: true,
    });

    // ── Retire the investor link from the organisation's page ──────────────
    await page.goto(retired.url);
    await page.getByTestId("tab-projects").click();
    const rowId = await rowIdOf(page, project.title);
    await page.getByTestId(`project-partner-retire-${rowId}`).click();
    await page.getByTestId(`project-partner-retire-${rowId}-submit`).click();
    await expect(page.getByTestId("project-partners-notice")).toContainText(
      "Связь снята.",
    );
    await toggle(page.getByTestId("project-partners-show-retired"));
    const restore = page.getByTestId(`project-partner-restore-${rowId}`);
    await expect(restore).toBeEnabled();

    // ── Another operator gives the mark to another link; this page has not
    //    re-read yet, so the restore reaches the server and is refused there ─
    await adminApi(page, "/v1/admin/project-partners", "POST", {
      projectId: project.id,
      partnerId: incumbent.id,
      roleId: investorRole,
      isPrimary: true,
    });
    await restore.click();
    const confirm = page.getByTestId(`project-partner-restore-${rowId}-submit`);
    await expect(confirm).toBeEnabled();
    const refused = page.waitForResponse(
      (response) =>
        response.url().includes(`/v1/admin/project-partners/${rowId}/`) &&
        response.request().method() === "POST",
    );
    await confirm.click();
    const answer = await refused;
    expect(answer.status()).toBe(409);
    expect((await answer.json()).errorCode).toBe("RELATIONSHIP_CONFLICT");
    await expect(
      page.getByTestId("project-partners-command-error"),
    ).toContainText(
      "У проекта уже есть инвестор. Сначала снимите отметку «Инвестор проекта» с текущего — ничего не изменилось.",
    );
    await expect(
      page.getByTestId(`project-partner-status-${rowId}`),
    ).toContainText("Снята");

    // ── Re-read: the restore is withheld and says why ──────────────────────
    await page.reload();
    await page.getByTestId("tab-projects").click();
    await toggle(page.getByTestId("project-partners-show-retired"));
    await expect(
      page.getByTestId(`project-partner-restore-${rowId}`),
    ).toBeDisabled();
    await expect(
      page.getByTestId(`project-partner-row-primary-taken-${rowId}`),
    ).toContainText("Сначала снимите отметку");
  });

  test("012 EARS-10: a retired link comes back as the SAME row, and a retired investor waits while another organisation holds the mark", async ({
    page,
  }) => {
    await signInAsAdmin(page);
    const stamp = Date.now();
    const project = await createProject(page, `Возврат связи ${stamp}`);
    const old = await createOrganisation(page, `Старый инвестор ${stamp}`, [
      "Инвестор",
    ]);
    const next = await createOrganisation(page, `Новый инвестор ${stamp}`, [
      "Инвестор",
    ]);

    await openPartnersTab(page, project.url);
    const rowId = await addOrganisation(page, old.title, "Инвестор", {
      investor: true,
    });

    // ── Retire through the §3.1 preview ────────────────────────────────────
    await page.getByTestId(`project-partner-retire-${rowId}`).click();
    await expect(
      page.getByTestId(`project-partner-retire-${rowId}-impact`),
    ).toBeVisible();
    await evidenceShot(page, "partner-link-retire-preview", {
      fullPage: false,
    });
    await page.getByTestId(`project-partner-retire-${rowId}-submit`).click();
    await expect(page.getByTestId("project-partners-notice")).toContainText(
      "Связь снята.",
    );
    await expect(page.getByTestId("project-partners-empty")).toBeVisible();

    // ── Another organisation takes the mark: the retired investor waits ────
    await addOrganisation(page, next.title, "Инвестор", { investor: true });
    await toggle(page.getByTestId("project-partners-show-retired"));
    await expect(
      page.getByTestId(`project-partner-restore-${rowId}`),
    ).toBeDisabled();
    await expect(
      page.getByTestId(`project-partner-row-primary-taken-${rowId}`),
    ).toContainText("Сначала снимите отметку");

    // ── The mark comes off: the SAME row comes back ────────────────────────
    const nextId = await rowIdOf(page, next.title);
    await page.getByTestId(`project-organisation-edit-${nextId}`).click();
    const edit = page.getByTestId(`project-organisation-edit-${nextId}-dialog`);
    await toggle(
      edit.getByTestId(`project-organisation-edit-${nextId}-investor`),
    );
    await edit
      .getByTestId(`project-organisation-edit-${nextId}-submit`)
      .click();
    await expect(page.getByTestId("project-partners-notice")).toContainText(
      "Изменения сохранены.",
    );
    await page.getByTestId(`project-partner-restore-${rowId}`).click();
    await page.getByTestId(`project-partner-restore-${rowId}-submit`).click();
    await expect(page.getByTestId("project-partners-notice")).toContainText(
      "Связь возвращена.",
    );
    await expect(
      page.getByTestId(`project-partner-primary-${rowId}`),
    ).toBeVisible();
  });
});
