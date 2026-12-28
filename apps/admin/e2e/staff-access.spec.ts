import AxeBuilder from "@axe-core/playwright";
import {
  expect,
  test,
  type BrowserContext,
  type Locator,
  type Page,
} from "@playwright/test";
import {
  ADMIN_ORIGIN,
  bootstrapAdminSession,
  bootstrapDoctorSession,
  bootstrapRegistrarAccount,
  bootstrapSuperadminAccount,
  createPublishedEvent,
  eventSlugFromDetail,
  signInAsAdmin,
  totpCode,
  type BootstrapResult,
} from "@ds/e2e/admin-events";
import { confirmAccountEmail } from "@ds/e2e/storefront-session-seed";
import { evidenceShot } from "./support/evidence-shot";
import { bindRegistrarToEvent } from "./support/event-grants";
import { searchRelationshipCombobox } from "./support/relationship-combobox";
import {
  ageAdminSecondFactor,
  idpEmailVerified,
  idpRoleKeysOf,
} from "./support/staff-access";

/**
 * 047 V-9 (grant half) — «Доступы» driven against the real admin → api →
 * Zitadel → Postgres → Redis chain: a superadministrator (049 EARS-3) grants
 * staff roles from the admin — «Режиссёр трансляций» included (049 V-8) — the person signs in with the temporary password, the
 * step-up sends a stale second factor through the code screen and back, the
 * refusals change nothing, and a registrar or a platform administrator never
 * sees the section; «Отозвать»
 * revokes a row, the person's open admin session ends at once (V-9 revocation
 * half), and a stale second factor sends the revocation through the code screen
 * and back once.
 *
 * Dev-stand-gated like the rest of the flows tier, plus the session store:
 *
 *   E2E_ADMIN_URL=http://localhost:3200 IDP_ISSUER=… IDP_SERVICE_TOKEN=… \
 *   IDP_PROJECT_ID=… DATABASE_URL=… REDIS_URL=… \
 *   pnpm --filter @ds/admin exec playwright test \
 *     --config=playwright.flows.config.ts e2e/staff-access.spec.ts
 *
 * `REDIS_URL` is the api's own session store: the step-up test ages the
 * operator's second factor there (`ageAdminSecondFactor`). `E2E_SHOT_DIR` opts
 * into the approved-non-canvas `responsive-web` evidence of every state.
 */

function uniqueEmail(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@ds.test`;
}

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

const UNVERIFIED_REFUSAL =
  "Почта этой учётной записи не подтверждена. Попросите сотрудника подтвердить почту и повторите выдачу";

/** Wait for a TOTP step that began after `sinceMs`, so no code is a replay. */
async function codeAfter(
  page: Page,
  secret: string,
  sinceMs: number,
): Promise<string> {
  const nextStep = (Math.floor(sinceMs / 30_000) + 1) * 30_000;
  const wait = nextStep - Date.now() + 500;
  if (wait > 0) await page.waitForTimeout(wait);
  return totpCode(secret);
}

/**
 * The list row of `email`, found the way an administrator finds it on a stand
 * with many staff holders: through the section's own search, not the first page.
 */
async function rowOf(page: Page, email: string): Promise<Locator> {
  await page
    .getByRole("searchbox", { name: "Поиск по ФИО и почте" })
    .fill(email);
  return page.locator("tr", { hasText: email });
}

/** «Отозвать» of the row of `email` (and `role`, when the person holds several). */
async function openRevoke(
  page: Page,
  email: string,
  role?: string,
): Promise<Locator> {
  const rows = await rowOf(page, email);
  const row = role ? rows.filter({ hasText: role }) : rows;
  await row.first().getByRole("button", { name: "Отозвать" }).click();
  const dialog = page.getByTestId("staff-access-revoke-confirm");
  await expect(dialog).toBeVisible();
  return dialog;
}

async function openGrantForm(page: Page): Promise<void> {
  await page.getByTestId("staff-access-grant-open").click();
  await expect(page.getByTestId("staff-access-grant-form")).toBeVisible();
}

async function fillGrant(
  page: Page,
  values: { email: string; fullName: string; role: string; event?: string },
): Promise<void> {
  await page.getByTestId("staff-access-email").fill(values.email);
  await page.getByTestId("staff-access-fullName").fill(values.fullName);
  await page.getByTestId("staff-access-role").selectOption(values.role);
  if (values.event) {
    const panel = await searchRelationshipCombobox(
      page,
      "staff-access-event",
      values.event,
    );
    await panel
      .getByRole("option", { name: new RegExp(values.event) })
      .first()
      .click();
    await expect(page.getByTestId("staff-access-event")).toContainText(
      values.event,
    );
  }
}

test.describe.configure({ mode: "serial" });

test.describe("047 / 049 «Доступы» — a superadministrator grants staff access", () => {
  let adminContext: BrowserContext | undefined;
  let admin: Page;
  let adminAccount: BootstrapResult;
  let adminSecret = "";
  let signedInAt = 0;
  /** When the administrator's last TOTP code was entered — the next must be a later step. */
  let lastCodeAt = 0;
  /** The committee member granted below, kept signed in for the revocation (V-9). */
  let personContext: BrowserContext | undefined;
  let person: Page;
  const committee = { email: "" };
  let eventA = { id: "", title: "" };
  let eventB = { id: "", title: "" };
  const verifiedDoctor = { email: "" };

  test.afterAll(async () => {
    await personContext?.close();
    await adminContext?.close();
  });

  test("049 EARS-3/EARS-5: a superadministrator opens «Доступы» and sees every staff holder, their own rows without «Отозвать»", async ({
    browser,
  }) => {
    test.setTimeout(300_000);
    adminContext = await browser.newContext({ locale: "ru-RU" });
    admin = await adminContext.newPage();
    await admin.setViewportSize({ width: 1440, height: 900 });
    adminAccount = await bootstrapSuperadminAccount(ADMIN_ORIGIN);
    adminSecret = await signInAsAdmin(admin, adminAccount);
    signedInAt = Date.now();

    const stamp = Date.now();
    eventA = {
      title: `Конгресс доступы A ${stamp}`,
      id: await createPublishedEvent(admin, `Конгресс доступы A ${stamp}`),
    };
    eventB = {
      title: `Конгресс доступы B ${stamp}`,
      id: await createPublishedEvent(admin, `Конгресс доступы B ${stamp}`),
    };

    await admin.goto("/events");
    const nav = admin.getByTestId("nav-access");
    await expect(nav).toBeVisible();
    await expect(nav).toHaveText("Доступы");
    await evidenceShot(admin, "staff-access-nav");

    await nav.click();
    await admin.waitForURL(/\/access$/);
    await expect(
      admin.getByRole("table", { name: "Сотрудники с доступом к админке" }),
    ).toBeVisible();
    const ownRows = await rowOf(admin, adminAccount.email);
    await expect(ownRows).toHaveCount(2);
    await expect(ownRows.first()).toContainText("Суперадминистратор");
    await expect(ownRows.nth(1)).toContainText("Администратор платформы");
    // 049 EARS-5: neither the superadministrator row nor the caller's own
    // platform administrator row offers «Отозвать».
    await expect(ownRows.getByRole("button", { name: "Отозвать" })).toHaveCount(
      0,
    );
    // The shots are taken once the list has resolved, never on its skeleton:
    // first the caller's own rows found by the search, then the whole list.
    await evidenceShot(admin, "staff-access-list-superadmin");
    await admin
      .getByRole("searchbox", { name: "Поиск по ФИО и почте" })
      .fill("");
    await expect(
      admin.locator("tbody tr", { hasText: "@" }).first(),
    ).toBeVisible();
    await evidenceShot(admin, "staff-access-list");
  });

  test("047 EARS-3/EARS-5/EARS-6 (V-9): a new email gets «Программный комитет» for an event, a one-time password, signs in with it and lands on the event's «Заявки»", async ({
    browser,
  }) => {
    test.setTimeout(300_000);
    const email = uniqueEmail("committee-new");
    committee.email = email;
    await admin.goto("/access");
    await openGrantForm(admin);
    // «Мероприятие» belongs to a congress role only.
    await admin.getByTestId("staff-access-role").selectOption("platform_admin");
    await expect(admin.getByTestId("staff-access-event")).toHaveCount(0);
    const values = {
      email,
      fullName: "Сидорова Мария Ивановна",
      role: "congress-program-committee",
      event: eventA.title,
    };
    await fillGrant(admin, values);
    // The «Мероприятие» label names the event picker.
    await expect(
      admin.getByRole("combobox", { name: "Мероприятие" }),
    ).toBeVisible();
    await evidenceShot(admin, "staff-access-grant-form", {
      fullPage: false,
      prepare: async () => {
        if (
          (await admin.getByTestId("staff-access-email").inputValue()) !== email
        ) {
          await fillGrant(admin, values);
        }
      },
    });
    await admin.getByTestId("staff-access-grant-submit").click();

    const password = admin.getByTestId("staff-access-password");
    await expect(password).toBeVisible({ timeout: 30_000 });
    const temporaryPassword = await password.inputValue();
    expect(temporaryPassword.length).toBeGreaterThanOrEqual(12);
    await expect(admin.getByTestId("staff-access-password-warning")).toHaveText(
      /не будет показан повторно/,
    );
    await expect(admin.getByTestId("staff-access-password-copy")).toHaveText(
      "Скопировать",
    );
    // The field and its «Скопировать» are one control height (#2901 Stage-B).
    const fieldBox = await password.boundingBox();
    const copyBox = await admin
      .getByTestId("staff-access-password-copy")
      .boundingBox();
    expect(copyBox?.height).toBe(fieldBox?.height);
    await evidenceShot(admin, "staff-access-temp-password", {
      fullPage: false,
    });
    await admin.getByTestId("staff-access-grant-done").click();
    // Closing ends the display: the password is nowhere on the page any more.
    await expect(admin.getByText(temporaryPassword)).toHaveCount(0);
    const row = await rowOf(admin, email);
    await expect(row).toContainText("Программный комитет");
    await expect(row).toContainText(eventA.title);
    expect(await idpRoleKeysOf(email)).toEqual([
      "congress-program-committee",
      "doctor_guest",
    ]);

    // The person signs in with the temporary password, enrols TOTP (011) and
    // lands on the bound event's «Заявки». The session stays open for the
    // revocation below.
    personContext = await browser.newContext({ locale: "ru-RU" });
    person = await personContext.newPage();
    await signInAsAdmin(person, { email, password: temporaryPassword });
    await person.waitForURL(new RegExp(`/events/${eventA.id}/submissions`), {
      timeout: 20_000,
    });
    await expect(person.getByTestId("nav-access")).toHaveCount(0);
  });

  test("047 EARS-4: an existing account with a verified email gets the role added — no password, its roles kept", async () => {
    test.setTimeout(180_000);
    const doctor = await bootstrapDoctorSession(ADMIN_ORIGIN, "doc-verified");
    verifiedDoctor.email = doctor.email;
    await confirmAccountEmail(doctor);

    await admin.goto("/access");
    await openGrantForm(admin);
    await fillGrant(admin, {
      email: doctor.email,
      fullName: "Кузнецов Олег",
      role: "event-registrar",
      event: eventA.title,
    });
    await admin.getByTestId("staff-access-grant-submit").click();
    const existing = admin.getByTestId("staff-access-existing-account");
    await expect(existing).toBeVisible({ timeout: 30_000 });
    await expect(existing).toContainText(
      "Роль добавлена к существующей учётной записи",
    );
    await expect(admin.getByTestId("staff-access-password")).toHaveCount(0);
    await evidenceShot(admin, "staff-access-existing-account", {
      fullPage: false,
    });
    await admin.getByTestId("staff-access-grant-done").click();
    expect(await idpRoleKeysOf(doctor.email)).toEqual([
      "doctor_guest",
      "event-registrar",
    ]);
  });

  test("047 EARS-3: a complete grant and a registrar bound elsewhere are refused at the form, the input kept, nothing changed", async () => {
    test.setTimeout(120_000);
    await admin.goto("/access");
    await openGrantForm(admin);
    await fillGrant(admin, {
      email: verifiedDoctor.email,
      fullName: "Кузнецов Олег",
      role: "event-registrar",
      event: eventA.title,
    });
    await admin.getByTestId("staff-access-grant-submit").click();
    const error = admin.getByTestId("staff-access-grant-error");
    await expect(error).toHaveText(/уже есть этот доступ/, { timeout: 30_000 });

    const values = {
      email: verifiedDoctor.email,
      fullName: "Кузнецов Олег",
      role: "event-registrar",
      event: eventB.title,
    };
    await fillGrant(admin, values);
    await admin.getByTestId("staff-access-grant-submit").click();
    await expect(error).toContainText(
      `Сотрудник уже администратор Конгресса другого мероприятия — «${eventA.title}». Ничего не изменено.`,
      { timeout: 30_000 },
    );
    await expect(admin.getByTestId("staff-access-email")).toHaveValue(
      verifiedDoctor.email,
    );
    await evidenceShot(admin, "staff-access-refused", {
      fullPage: false,
      prepare: async () => {
        if (!(await error.isVisible())) {
          await fillGrant(admin, values);
          await admin.getByTestId("staff-access-grant-submit").click();
          await expect(error).toBeVisible({ timeout: 30_000 });
        }
      },
    });
    expect(await idpRoleKeysOf(verifiedDoctor.email)).toEqual([
      "doctor_guest",
      "event-registrar",
    ]);
  });

  test("047 EARS-3: an existing account whose email is not verified is refused and stays exactly as it was", async () => {
    test.setTimeout(120_000);
    const doctor = await bootstrapDoctorSession(ADMIN_ORIGIN, "doc-unverified");
    expect(await idpEmailVerified(doctor.email)).toBe(false);
    const before = await idpRoleKeysOf(doctor.email);

    await admin.goto("/access");
    await openGrantForm(admin);
    const values = {
      email: doctor.email,
      fullName: "Смирнова Ольга",
      role: "platform_admin",
    };
    await fillGrant(admin, values);
    await admin.getByTestId("staff-access-grant-submit").click();
    const error = admin.getByTestId("staff-access-grant-error");
    await expect(error).toContainText(UNVERIFIED_REFUSAL, { timeout: 30_000 });
    await expect(error).toHaveAttribute("data-refusal", "unverified");
    await expect(admin.getByTestId("staff-access-fullName")).toHaveValue(
      "Смирнова Ольга",
    );
    await evidenceShot(admin, "staff-access-refused-unverified", {
      fullPage: false,
      prepare: async () => {
        if (!(await error.isVisible())) {
          await fillGrant(admin, values);
          await admin.getByTestId("staff-access-grant-submit").click();
          await expect(error).toBeVisible({ timeout: 30_000 });
        }
      },
    });

    // Nothing changed: the same roles, the email still unverified, no row.
    expect(await idpRoleKeysOf(doctor.email)).toEqual(before);
    expect(await idpEmailVerified(doctor.email)).toBe(false);
    await admin.getByRole("button", { name: "Отмена" }).click();
    await admin.reload();
    await expect(
      admin.getByRole("table", { name: "Сотрудники с доступом к админке" }),
    ).toBeVisible();
    await rowOf(admin, doctor.email);
    await expect(
      admin
        .getByRole("region", { name: "Фильтры списка" })
        .getByText("Найдено: 0", { exact: true }),
    ).toBeVisible();
  });

  test("047 EARS-8 (V-9): with a 31-minute-old second factor the grant opens the code screen, and after the code it completes with the entered values", async () => {
    test.setTimeout(180_000);
    await ageAdminSecondFactor(adminAccount.email, 31 * 60_000);
    const email = uniqueEmail("committee-stepup");

    await admin.goto("/access");
    await openGrantForm(admin);
    await fillGrant(admin, {
      email,
      fullName: "Орлова Вера Павловна",
      role: "congress-program-committee",
      event: eventB.title,
    });
    await admin.getByTestId("staff-access-grant-submit").click();

    // The code screen of the same session — not the login.
    await admin.waitForURL(/\/mfa\/challenge\?mode=reverify/, {
      timeout: 20_000,
    });
    const challenge = new URL(admin.url());
    expect(challenge.searchParams.get("returnTo")).toBe("/access");
    expect(challenge.searchParams.get("endpoint")).toBe(
      "POST /v1/admin/staff-access/grants",
    );
    await expect(admin.getByTestId("mfa-challenge-form")).toBeVisible();
    await evidenceShot(admin, "staff-access-step-up");
    // Nothing was granted by the refused request.
    await expect.poll(() => idpRoleKeysOf(email).catch(() => [])).toEqual([]);

    const code = await codeAfter(admin, adminSecret, signedInAt);
    lastCodeAt = Date.now();
    await admin
      .getByTestId("mfa-challenge-form")
      .getByRole("textbox")
      .fill(code);

    // Back on «Доступы»: the grant was sent again with the entered values.
    await admin.waitForURL(/\/access$/, { timeout: 20_000 });
    await expect(admin.getByTestId("staff-access-password")).toBeVisible({
      timeout: 30_000,
    });
    await expect(admin.getByTestId("staff-access-grant-panel")).toContainText(
      "Орлова Вера Павловна",
    );
    await admin.getByTestId("staff-access-grant-done").click();
    const row = await rowOf(admin, email);
    await expect(row).toContainText("Программный комитет");
    await expect(row).toContainText(eventB.title);

    // Within the fresh window the next grant asks for no code.
    await openGrantForm(admin);
    await fillGrant(admin, {
      email: uniqueEmail("admin-window"),
      fullName: "Белов Игорь",
      role: "platform_admin",
    });
    await admin.getByTestId("staff-access-grant-submit").click();
    await expect(admin.getByTestId("staff-access-password")).toBeVisible({
      timeout: 30_000,
    });
    expect(admin.url()).toMatch(/\/access$/);
  });

  test("047 EARS-7/EARS-9 (V-9): «Отозвать» removes the row and the person's open admin session ends at once; the own rows offer no «Отозвать»", async () => {
    test.setTimeout(180_000);
    await admin.goto("/access");
    const listed = await rowOf(admin, committee.email);
    await expect(
      listed.first().getByRole("button", { name: "Отозвать" }),
    ).toBeVisible();

    const dialog = await openRevoke(admin, committee.email);
    await expect(dialog.getByRole("heading")).toHaveText(
      "Отозвать доступ: Сидорова Мария Ивановна — Программный комитет?",
    );
    await expect(dialog).toContainText(`Мероприятие: «${eventA.title}».`);
    await expect(dialog).toContainText("Сотрудник сразу выйдет из админки");
    const results = await new AxeBuilder({ page: admin })
      .include("[data-testid='staff-access-revoke-confirm']")
      .withTags(WCAG_TAGS)
      .analyze();
    const summary = results.violations.map(
      (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`,
    );
    expect(summary, "axe violations on the open revoke dialog").toEqual([]);
    await evidenceShot(admin, "staff-access-revoke-confirm", {
      fullPage: false,
      prepare: async () => {
        if (!(await dialog.isVisible())) {
          await openRevoke(admin, committee.email);
        }
      },
    });

    await dialog.getByRole("button", { name: "Отозвать" }).click();
    await expect(dialog).toBeHidden({ timeout: 30_000 });
    await expect(admin.locator("tr", { hasText: committee.email })).toHaveCount(
      0,
    );
    expect(await idpRoleKeysOf(committee.email)).toEqual(["doctor_guest"]);

    // EARS-9: the person's next admin navigation finds no session.
    await person.goto(`/events/${eventA.id}/submissions`);
    await person.waitForURL(/\/login/, { timeout: 20_000 });

    // 049 EARS-5: the caller's own rows draw no «Отозвать» at all — the API
    // refusal of its own platform_admin (047 EARS-7) is never offered.
    const own = await rowOf(admin, adminAccount.email);
    await expect(
      own.filter({ hasText: "Администратор платформы" }),
    ).toHaveCount(1);
    await expect(own.getByRole("button", { name: "Отозвать" })).toHaveCount(0);
  });

  test("047 EARS-8: with a 31-minute-old second factor «Отозвать» opens the code screen, and after the code the revocation completes once", async () => {
    test.setTimeout(180_000);
    await ageAdminSecondFactor(adminAccount.email, 31 * 60_000);

    await admin.goto("/access");
    const dialog = await openRevoke(
      admin,
      verifiedDoctor.email,
      "Администратор Конгресса",
    );
    await dialog.getByRole("button", { name: "Отозвать" }).click();

    await admin.waitForURL(/\/mfa\/challenge\?mode=reverify/, {
      timeout: 20_000,
    });
    const challenge = new URL(admin.url());
    expect(challenge.searchParams.get("returnTo")).toBe("/access");
    expect(challenge.searchParams.get("endpoint")).toBe(
      "POST /v1/admin/staff-access/revocations",
    );
    // Nothing was revoked by the refused request.
    expect(await idpRoleKeysOf(verifiedDoctor.email)).toEqual([
      "doctor_guest",
      "event-registrar",
    ]);

    const revocations: string[] = [];
    admin.on("request", (request) => {
      if (request.url().endsWith("/v1/admin/staff-access/revocations")) {
        revocations.push(request.method());
      }
    });
    const code = await codeAfter(admin, adminSecret, lastCodeAt);
    lastCodeAt = Date.now();
    await admin
      .getByTestId("mfa-challenge-form")
      .getByRole("textbox")
      .fill(code);

    // Back on «Доступы»: the saved revocation was sent once and the row is gone.
    await admin.waitForURL(/\/access$/, { timeout: 20_000 });
    await expect
      .poll(() => idpRoleKeysOf(verifiedDoctor.email), { timeout: 30_000 })
      .toEqual(["doctor_guest"]);
    await expect(admin.getByTestId("staff-access-revoke-confirm")).toBeHidden({
      timeout: 30_000,
    });
    await rowOf(admin, verifiedDoctor.email);
    await expect(
      admin.locator("tr", { hasText: verifiedDoctor.email }),
    ).toHaveCount(0);
    expect(revocations).toEqual(["POST"]);
  });

  test("047 EARS-7: a revocation that fails keeps the dialog open with «Повторить», which sends the same revocation", async () => {
    test.setTimeout(180_000);
    // The IdP outage cannot be forced against the real Zitadel: the `503` is
    // route-mocked; the retry goes to the real api.
    const email = uniqueEmail("admin-retry");
    await admin.goto("/access");
    await openGrantForm(admin);
    await fillGrant(admin, {
      email,
      fullName: "Зайцева Нина",
      role: "platform_admin",
    });
    await admin.getByTestId("staff-access-grant-submit").click();
    await expect(admin.getByTestId("staff-access-password")).toBeVisible({
      timeout: 30_000,
    });
    await admin.getByTestId("staff-access-grant-done").click();

    const revocations = "**/v1/admin/staff-access/revocations";
    await admin.route(revocations, (route) =>
      route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({
          statusCode: 503,
          message: "identity provider unavailable",
        }),
      }),
    );
    const dialog = await openRevoke(admin, email);
    await dialog.getByRole("button", { name: "Отозвать" }).click();
    const refusal = admin.getByTestId("staff-access-revoke-error");
    await expect(refusal).toHaveAttribute("data-refusal", "unavailable");
    await expect(dialog).toBeVisible();
    const retry = admin.getByTestId("staff-access-revoke-submit");
    await expect(retry).toHaveText("Повторить");
    await evidenceShot(admin, "staff-access-revoke-failed", {
      fullPage: false,
      prepare: async () => {
        if (!(await refusal.isVisible())) {
          await openRevoke(admin, email);
          await retry.click();
          await expect(refusal).toBeVisible();
        }
      },
    });

    await admin.unroute(revocations);
    await retry.click();
    await expect(dialog).toBeHidden({ timeout: 30_000 });
    await expect(admin.locator("tr", { hasText: email })).toHaveCount(0);
    await expect
      .poll(() => idpRoleKeysOf(email).catch(() => []))
      .not.toContain("platform_admin");
  });

  test("049 EARS-4/EARS-5 (V-8, V-9): a new email gets «Режиссёр трансляций» with no event, signs in with the temporary password and enrols TOTP; the row is revocable and «Доступы» is axe-clean with the new rows", async ({
    browser,
  }) => {
    test.setTimeout(300_000);
    const email = uniqueEmail("director-new");
    await admin.goto("/access");
    await openGrantForm(admin);
    const roleSelect = admin.getByTestId("staff-access-role");
    await expect(
      roleSelect.locator("option", { hasText: "Режиссёр трансляций" }),
    ).toHaveCount(1);
    await expect(
      roleSelect.locator("option", { hasText: "Суперадминистратор" }),
    ).toHaveCount(0);
    await fillGrant(admin, {
      email,
      fullName: "Режиссёров Пётр Ильич",
      role: "broadcast_director",
    });
    // A director is bound to no event: the form asks for none.
    await expect(admin.getByTestId("staff-access-event")).toHaveCount(0);
    await admin.getByTestId("staff-access-grant-submit").click();
    const password = admin.getByTestId("staff-access-password");
    await expect(password).toBeVisible({ timeout: 30_000 });
    const temporaryPassword = await password.inputValue();
    await admin.getByTestId("staff-access-grant-done").click();

    const row = await rowOf(admin, email);
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("Режиссёр трансляций");
    await expect(row.getByRole("button", { name: "Отозвать" })).toBeVisible();
    expect(await idpRoleKeysOf(email)).toEqual([
      "broadcast_director",
      "doctor_guest",
    ]);

    // V-9: «Доступы» is axe-clean showing the director row and, after the
    // section's search (the list pages, so a row is found the way an
    // administrator finds it), the superadministrator row.
    const axeViolations = async (): Promise<string[]> => {
      const results = await new AxeBuilder({ page: admin })
        .withTags(WCAG_TAGS)
        .analyze();
      return results.violations.map(
        (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`,
      );
    };
    expect(await axeViolations(), "axe violations on «Доступы»").toEqual([]);
    await evidenceShot(admin, "staff-access-list-director");
    const superadminRows = await rowOf(admin, adminAccount.email);
    await expect(
      superadminRows.filter({ hasText: "Суперадминистратор" }),
    ).toHaveCount(1);
    expect(await axeViolations(), "axe violations on «Доступы»").toEqual([]);

    // The director signs in with the temporary password and enrols TOTP (011).
    const context = await browser.newContext({ locale: "ru-RU" });
    try {
      const director = await context.newPage();
      const secret = await signInAsAdmin(director, {
        email,
        password: temporaryPassword,
      });
      expect(secret.length).toBeGreaterThan(0);
      await expect(director).not.toHaveURL(/\/(login|mfa)/);
      await expect(director.getByTestId("nav-access")).toHaveCount(0);
    } finally {
      await context.close();
    }
  });

  test("049 EARS-3 (V-8): a platform administrator sees no «Доступы» and the route shows the refusal page", async ({
    browser,
  }) => {
    test.setTimeout(300_000);
    const platformAdmin = await bootstrapAdminSession(ADMIN_ORIGIN);
    const context = await browser.newContext({ locale: "ru-RU" });
    try {
      const page = await context.newPage();
      await signInAsAdmin(page, platformAdmin);
      await page.goto("/events");
      await expect(page.getByTestId("nav-events")).toBeVisible();
      await expect(page.getByTestId("nav-access")).toHaveCount(0);
      await page.goto("/access");
      await expect(page.getByTestId("access-refused")).toHaveText(
        "У этой учётной записи нет доступа к этому разделу.",
      );
      await expect(page.getByTestId("staff-access-grant-open")).toHaveCount(0);
      await evidenceShot(page, "staff-access-platform-admin-refused");
    } finally {
      await context.close();
    }
  });

  test("047 EARS-1: a congress registrar sees no «Доступы» and the route refuses them", async ({
    browser,
  }) => {
    test.setTimeout(300_000);
    const registrar = await bootstrapRegistrarAccount(ADMIN_ORIGIN);
    await bindRegistrarToEvent(
      registrar.email,
      await eventSlugFromDetail(admin, eventA.id),
    );
    const context = await browser.newContext({ locale: "ru-RU" });
    try {
      const desk = await context.newPage();
      await signInAsAdmin(desk, registrar);
      await desk.waitForURL(/\/roster/, { timeout: 20_000 });
      await expect(desk.getByTestId("nav-access")).toHaveCount(0);
      await desk.goto("/access");
      await expect(desk.getByTestId("access-refused")).toBeVisible();
      await expect(desk.getByTestId("staff-access-grant-open")).toHaveCount(0);
    } finally {
      await context.close();
    }
  });
});
