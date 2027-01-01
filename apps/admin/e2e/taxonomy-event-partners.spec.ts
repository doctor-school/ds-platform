import {
  chooseEventClassification,
  fillDateTime,
  signInAsAdmin,
} from "@ds/e2e/admin-events";
import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  searchRelationshipCombobox,
  selectRelationshipCombobox,
} from "./support/relationship-combobox";
import { evidenceShot } from "./support/evidence-shot";

/**
 * ADR-0016 design §2.17 (#4609), browser half — the REAL Refine → NestJS →
 * Postgres path for an event's partners: organisations picked from
 * «Организации» with a role, a partnership level, a note and the «Основной
 * партнёр» mark, on the event's «Партнёры» tab. It replaces the free-text
 * «Спонсор / партнёр» field of the event form.
 *
 * `apps/api/test/taxonomy/event-partners.e2e-spec.ts` proves the contract at
 * the API. This proves the operator's arc: two
 * partners added, one primary, a save that survives a reload, and the refusals
 * — an organisation already linked is not offered again, a second primary is
 * withheld and, when it won a race, refused on the mark with its holder named,
 * and a stale edit (412) offers a reload, never a retry. The public event read
 * then names neither partner (020 EARS-17, #4985).
 *
 * Dev-stand-gated + MANUAL like every other `apps/admin/e2e` flow spec. Run
 * against a booted admin + api:
 *
 *   E2E_ADMIN_URL=http://localhost:3200 IDP_ISSUER=… IDP_SERVICE_TOKEN=… \
 *   IDP_PROJECT_ID=… pnpm --filter @ds/admin exec playwright test \
 *     e2e/taxonomy-event-partners.spec.ts --config=playwright.flows.config.ts
 *
 * `E2E_SHOT_DIR` opts into the renders (desktop/mobile × light/dark) of each
 * state cited by the PR. Unset, the same spec writes no screenshots.
 */

interface Row {
  id: string;
  version: number;
  [key: string]: unknown;
}

/**
 * One admin API call from inside the signed-in page — the same cookie, CSRF
 * proof and protocol headers the admin's own transport sends. Used ONLY for
 * the «another operator» half of a race and for fixtures; the operator under
 * test acts through the UI.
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

async function activeRoles(page: Page): Promise<Map<string, string>> {
  const book = await adminApi<{ data: { id: string; title: string }[] }>(
    page,
    "/v1/admin/organisation-roles?status=active",
  );
  return new Map(book.data.map((role) => [role.title, role.id]));
}

/** A PUBLISHED organisation holding the named roles — one a public page may name. */
async function createOrganisation(
  page: Page,
  title: string,
  roleTitles: string[],
): Promise<{ title: string; id: string }> {
  const roles = await activeRoles(page);
  const row = await adminApi<Row>(page, "/v1/admin/organisations", "POST", {
    title,
    roleIds: roleTitles.map((roleTitle) => {
      const id = roles.get(roleTitle);
      if (!id) throw new Error(`Missing active role ${roleTitle}`);
      return id;
    }),
  });
  await adminApi(
    page,
    `/v1/admin/organisations/${row.id}/publish`,
    "POST",
    {},
    row.version,
  );
  return { title, id: row.id };
}

/** A platform event created through the form; returns its detail URL and id. */
async function createEvent(
  page: Page,
  title: string,
): Promise<{ url: string; id: string }> {
  await page.goto("/events/create");
  await page.locator("#title").fill(title);
  await page.locator("#school").fill("Кардиология");
  await fillDateTime(page.locator("#startsAt"), "2027-03-17T19:00");
  await page.locator("#durationMin").fill("90");
  // The free-text «Спонсор / партнёр» box is gone from the form (#4609).
  await expect(page.locator("#partnerRef")).toHaveCount(0);
  await page.getByTestId("program-pdf").setInputFiles({
    name: "program.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n%%EOF"),
  });
  await chooseEventClassification(page);
  await page.getByTestId("submit-event").click();
  await page.waitForURL(/\/events\/[0-9a-f-]{36}$/, { timeout: 20_000 });
  const url = page.url();
  return { url, id: url.split("/").pop()! };
}

async function openPartnersTab(page: Page, eventUrl: string): Promise<void> {
  await page.goto(eventUrl);
  await page.getByTestId("tab-partners").click();
  await page.getByTestId("event-partners-panel").waitFor({ state: "visible" });
}

/** Open the add dialog and pick the organisation and its role. */
async function fillAddDialog(
  page: Page,
  organisationTitle: string,
  roleTitle: string,
): Promise<Locator> {
  await page.getByTestId("event-organisation-add").click();
  const dialog = page.getByTestId("event-organisation-add-dialog");
  await expect(dialog).toBeVisible();
  await selectRelationshipCombobox(
    page,
    "event-partner-link-combobox",
    organisationTitle,
    organisationTitle,
  );
  const role = dialog.getByTestId("event-organisation-add-role");
  await expect(role).toBeEnabled();
  await role.selectOption({ label: roleTitle });
  return dialog;
}

async function rowIdOf(page: Page, title: string): Promise<string> {
  const row = page
    .getByTestId("event-partners-panel")
    .locator('[data-testid^="event-partner-row-"]')
    .filter({ hasText: title });
  return (await row.getAttribute("data-testid"))!.replace(
    "event-partner-row-",
    "",
  );
}

/** Tick or untick a checkbox through its wrapping DS label. */
async function toggle(control: Locator): Promise<void> {
  await control.locator("xpath=ancestor::label[1]").click();
}

test.describe.configure({ mode: "serial" });

test.describe("#4609 — an event's partners in the live admin", () => {
  test("#4609: an operator adds two partners from «Организации» with role, level and the primary mark; the save survives a reload and feeds the public read", async ({
    page,
  }) => {
    await signInAsAdmin(page);
    const stamp = Date.now();

    // ── The event form: no free-text «Спонсор / партнёр» box ────────────────
    await page.goto("/events/create");
    await expect(page.getByTestId("submit-event")).toBeVisible();
    await expect(page.locator("#partnerRef")).toHaveCount(0);
    await expect(page.getByText("Спонсор / партнёр")).toHaveCount(0);
    await evidenceShot(page, "event-form-without-partner-text");

    const event = await createEvent(page, `Партнёры события ${stamp}`);
    const first = await createOrganisation(page, `Промофарм ${stamp}`, [
      "Инвестор",
    ]);
    const second = await createOrganisation(page, `Медтех ${stamp}`, [
      "Инвестор",
      "Клиническая площадка",
    ]);

    // ── Empty: the sentence and the one way forward ─────────────────────────
    await openPartnersTab(page, event.url);
    const empty = page.getByTestId("event-partners-empty");
    await expect(empty).toContainText("Партнёров пока нет");
    await evidenceShot(page, "event-partners-empty");

    // ── The first partner: role, level, note and the primary mark ──────────
    let dialog = await fillAddDialog(page, first.title, "Инвестор");
    await dialog
      .getByTestId("event-organisation-add-level")
      .selectOption({ label: "Генеральный партнёр" });
    await dialog
      .getByTestId("event-organisation-add-note")
      .fill("Поддерживает школу.");
    await toggle(dialog.getByTestId("event-organisation-add-investor"));
    await evidenceShot(page, "event-partner-add-dialog", { fullPage: false });
    await dialog.getByTestId("event-organisation-add-submit").click();
    await expect(page.getByTestId("event-partners-notice")).toContainText(
      "Партнёр добавлен к событию.",
    );
    const firstId = await rowIdOf(page, first.title);
    await expect(
      page.getByTestId(`event-partner-primary-${firstId}`),
    ).toHaveText("Основной партнёр");
    await expect(page.getByTestId(`event-partner-level-${firstId}`)).toHaveText(
      "Генеральный партнёр",
    );

    // ── The mark is held: the next add withholds it and names the holder ────
    dialog = await fillAddDialog(page, second.title, "Клиническая площадка");
    await expect(
      dialog.getByTestId("event-organisation-add-investor"),
    ).toBeDisabled();
    await expect(
      dialog.getByTestId("event-organisation-add-investor-hint"),
    ).toContainText(`Основной партнёр уже назначен: ${first.title}`);
    await dialog.getByTestId("event-organisation-add-submit").click();
    await expect(page.getByTestId("event-partners-notice")).toContainText(
      "Партнёр добавлен к событию.",
    );
    const secondId = await rowIdOf(page, second.title);

    // ── An organisation already linked is not offered again ─────────────────
    await page.getByTestId("event-organisation-add").click();
    dialog = page.getByTestId("event-organisation-add-dialog");
    const picker = await searchRelationshipCombobox(
      page,
      "event-partner-link-combobox",
      String(stamp),
    );
    await expect(picker).toContainText("Подходящих организаций не найдено");
    await expect(picker.getByText(first.title, { exact: true })).toHaveCount(0);
    await expect(picker.getByText(second.title, { exact: true })).toHaveCount(
      0,
    );
    await page.keyboard.press("Escape");
    await dialog.getByRole("button", { name: "Отмена" }).click();

    // ── A reload reads the same two partners back ───────────────────────────
    await page.reload();
    await page.getByTestId("tab-partners").click();
    await expect(
      page.getByTestId(`event-partner-row-${firstId}`),
    ).toContainText(first.title);
    await expect(
      page.getByTestId(`event-partner-row-${secondId}`),
    ).toContainText(second.title);
    await expect(
      page.getByTestId(`event-partner-primary-${firstId}`),
    ).toBeVisible();
    await expect(page.getByTestId(`event-partner-role-${secondId}`)).toHaveText(
      "Клиническая площадка",
    );
    await evidenceShot(page, "event-partners-rows");

    // ── The public read names neither partner (020 EARS-17, #4985) ──────────
    const detail = await adminApi<Row>(page, `/v1/admin/events/${event.id}`);
    await adminApi(
      page,
      `/v1/admin/events/${event.id}/publish`,
      "POST",
      {},
      detail.version,
    );
    const publicPage = await page.evaluate(async (id) => {
      const response = await fetch(`/v1/public/events/${id}`);
      return { status: response.status, body: await response.text() };
    }, event.id);
    expect(publicPage.status).toBe(200);
    expect(JSON.parse(publicPage.body)).not.toHaveProperty("partners");
    expect(publicPage.body).not.toContain(first.title);
    expect(publicPage.body).not.toContain(second.title);
  });

  test("#4609: a second primary that won a race and a stale edit are refused, and nothing is saved", async ({
    page,
  }) => {
    await signInAsAdmin(page);
    const stamp = Date.now();
    const event = await createEvent(page, `Отказы партнёров ${stamp}`);
    const clinic = await createOrganisation(page, `Клиника ${stamp}`, [
      "Инвестор",
    ]);
    const rival = await createOrganisation(page, `Соперник ${stamp}`, [
      "Инвестор",
    ]);
    const roles = await activeRoles(page);
    await openPartnersTab(page, event.url);

    // ── A second primary won the race: refused on the mark, holder named ────
    let dialog = await fillAddDialog(page, clinic.title, "Инвестор");
    await toggle(dialog.getByTestId("event-organisation-add-investor"));
    await adminApi(page, "/v1/admin/event-partners", "POST", {
      eventId: event.id,
      partnerId: rival.id,
      roleId: roles.get("Инвестор"),
      isPrimary: true,
    });
    await dialog.getByTestId("event-organisation-add-submit").click();
    await expect(
      dialog.getByTestId("event-organisation-add-investor-hint"),
    ).toContainText(`Основной партнёр уже назначен: ${rival.title}`);
    await evidenceShot(page, "event-partner-refusal-primary", {
      fullPage: false,
    });
    // The operator takes the tick off and the same add goes through.
    await toggle(dialog.getByTestId("event-organisation-add-investor"));
    await dialog.getByTestId("event-organisation-add-submit").click();
    await expect(page.getByTestId("event-partners-notice")).toContainText(
      "Партнёр добавлен к событию.",
    );
    const clinicId = await rowIdOf(page, clinic.title);

    // ── A stale edit (412): a reload notice, never a retry ──────────────────
    await page.getByTestId(`event-organisation-edit-${clinicId}`).click();
    dialog = page.getByTestId(`event-organisation-edit-${clinicId}-dialog`);
    await dialog
      .getByTestId(`event-organisation-edit-${clinicId}-note`)
      .fill("Моя правка");
    const fresh = await adminApi<Row>(
      page,
      `/v1/admin/event-partners/${clinicId}`,
    );
    await adminApi(
      page,
      `/v1/admin/event-partners/${clinicId}`,
      "PATCH",
      { note: "Правка из другого окна" },
      fresh.version,
    );
    await dialog
      .getByTestId(`event-organisation-edit-${clinicId}-submit`)
      .click();
    const refusal = dialog.getByTestId(
      `event-organisation-edit-${clinicId}-error`,
    );
    await expect(refusal).toContainText("Связь изменили в другом окне");
    await evidenceShot(page, "event-partner-refusal-stale", {
      fullPage: false,
    });
    await dialog
      .getByTestId(`event-organisation-edit-${clinicId}-reload`)
      .click();
    await expect(page.getByTestId(`event-partner-note-${clinicId}`)).toHaveText(
      "Правка из другого окна",
    );
  });
});
