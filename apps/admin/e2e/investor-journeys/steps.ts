import { randomUUID } from "node:crypto";

import AxeBuilder from "@axe-core/playwright";
import {
  ADMIN_ORIGIN,
  bootstrapAdminSession,
  signInAsAdmin,
  type BootstrapResult,
} from "@ds/e2e/admin-events";
import { expectStorefrontNotFound } from "@ds/e2e/not-found-page";
import {
  INVESTOR_REQUEST_CONSENT,
  INVESTOR_REQUEST_CONSENT_PURPOSE,
  INVESTOR_REQUEST_CONSENT_VERSION_TAG,
} from "@ds/schemas";
import {
  expect,
  type Browser,
  type Locator,
  type Page,
  type Route,
} from "@playwright/test";
import { createBdd } from "playwright-bdd";

import { test, type AdminWorld } from "../support/fixtures";
import { client, portal } from "../support/project-page";
import { openTeamChannel, type TeamChannelSink } from "../support/team-channel";

/**
 * 034 (#4240) — the «Инвесторам» journeys on the real stack (V-6…V-10): a
 * signed-out visitor on the Academy storefront (`E2E_PORTAL_URL`) reads the
 * page and sends «Обсудить проект» through the public intake into the shared
 * «Заявки» queue, meets the refusals on the way (an empty organisation, no
 * consent, a malformed work email, a server failure and its retry), follows
 * «Следующий шаг» to the catalog and does it all on a phone; the doctor
 * storefront (`E2E_DOCTOR_URL`) answers its not-found page; a platform
 * administrator works the request in «Заявки» on the real Admin.
 *
 * Every observation is the stand's own: the stored row and its notes are read
 * from the stand database (`DATABASE_URL`), «Заявка получена» from the Mailpit
 * inbox the api's mailer delivers to (`MAILPIT_URL`), the team notice from the
 * loopback webhook the api posts to (`support/team-channel.ts`). Rows and mails are told apart by checkpoints taken before
 * the send (the ids that already existed), never by clocks — the api, the
 * database and the inbox each run their own.
 *
 * The Background holds on the same stand. The investor kind has no consent
 * document of its own: its current version is the contract's tag
 * (`INVESTOR_REQUEST_CONSENT_VERSION_TAG`, the one value the intake accepts —
 * a stored row carrying it is the proof the api took it as current), and the
 * policy the consent row links to is published on the Academy. The
 * `platform_admin` holder is a freshly granted administrator who signs in to
 * the Admin, whose mirrored account is active — the one who works the request.
 */

const { Given, When, Then, Before, After } = createBdd(test);

const INTAKE = "/v1/public/applications/investor";
/** The intake's replay key (`applications.public.controller.ts`). */
const IDEMPOTENCY_KEY = "idempotency-key";
const INVESTORS = "/investors";
const INVESTORS_HEADING = "Инвесторам";
const CATALOG_HEADING = "Проекты платформы";
const FORM_NAME = "Обсудить проект — оставить заявку";
const SUBMIT = "Отправить заявку";
const SENT_TITLE = "Запрос отправлен";
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

/** The form's text fields by their label (the optional ones carry «необязательно»). */
const FIELDS = {
  organisation: "Организация",
  fullName: "ФИО",
  role: /^Роль в организации/,
  email: "Рабочая почта",
  task: /^Задача/,
} as const;
type Field = keyof typeof FIELDS;

interface Representative {
  organisation: string;
  fullName: string;
  email: string;
  role?: string;
  task?: string;
}

interface Snapshot {
  state: string;
  overflow: number;
  violations: { id: string; impact: string | null | undefined }[];
}

interface State {
  browser: Browser;
  /** The team channel the api posts to, open for this scenario (033 EARS-11). */
  teamChannel: TeamChannelSink;
  admin?: BootstrapResult;
  consentVersion?: string;
  viewport?: { width: number; height: number };
  visitor?: Page;
  /**
   * The `idempotency-key` header of every POST the visitor's page made to the
   * intake, in send order (null when a send carried none).
   */
  intakeKeys: Promise<string | null>[];
  /** What the visitor typed, by field. */
  typed: Partial<Record<Field, string>>;
  /** The investor rows of an address that existed before the send. */
  rowsBefore: Map<string, Set<string>>;
  /** The Mailpit messages of an address that existed before the send. */
  mailBefore: Map<string, Set<string>>;
  queued?: Representative & { id: string };
  note?: string;
  snapshots: Snapshot[];
}

const states = new WeakMap<AdminWorld, State>();
function state(world: AdminWorld): State {
  const value = states.get(world);
  if (!value) throw new Error("The 034 journey has not started");
  return value;
}

Before({ tags: "@feature:034" }, async ({ browser, world }) => {
  portal();
  states.set(world, {
    browser,
    teamChannel: await openTeamChannel(),
    intakeKeys: [],
    typed: {},
    rowsBefore: new Map(),
    mailBefore: new Map(),
    snapshots: [],
  });
});
After({ tags: "@feature:034" }, async ({ world }) => {
  await state(world).visitor?.context().close();
  await state(world).teamChannel.close();
});

// ── Stand access ───────────────────────────────────────────────────────────

function doctor(): string {
  const origin = process.env.E2E_DOCTOR_URL;
  if (!origin)
    throw new Error("E2E_DOCTOR_URL must name the doctor storefront");
  return origin.replace(/\/$/, "");
}

function mailpit(): string {
  const origin = process.env.MAILPIT_URL;
  if (!origin) throw new Error("MAILPIT_URL must name the stand's mail inbox");
  return origin.replace(/\/$/, "");
}

async function query<T extends object>(
  sql: string,
  params: unknown[],
): Promise<T[]> {
  const c = client();
  await c.connect();
  try {
    return (await c.query<T>(sql, params)).rows;
  } finally {
    await c.end();
  }
}

interface InvestorRow {
  id: string;
  status: string;
  consent_purpose: string;
  consent_version_tag: string;
  team_notice: string;
  receipt_notice: string;
}

async function investorRows(email: string): Promise<InvestorRow[]> {
  return query<InvestorRow>(
    `SELECT id, status, consent_purpose, consent_version_tag, team_notice, receipt_notice
       FROM applications
      WHERE kind = 'investor' AND lower(contact->>'email') = lower($1)`,
    [email],
  );
}

/** The investor rows of `email` stored since its checkpoint. */
async function newRows(world: AdminWorld, email: string) {
  const before = state(world).rowsBefore.get(email);
  if (!before) throw new Error(`no row checkpoint for ${email}`);
  return (await investorRows(email)).filter((r) => !before.has(r.id));
}

interface MailSummary {
  ID: string;
  Subject: string;
}

async function mailIds(email: string): Promise<MailSummary[]> {
  const url = `${mailpit()}/api/v1/search?limit=200&query=${encodeURIComponent(`to:"${email}"`)}`;
  const res = await fetch(url);
  expect(res.ok, `Mailpit search ${res.status}`).toBe(true);
  return ((await res.json()) as { messages: MailSummary[] }).messages;
}

async function mailText(id: string): Promise<string> {
  const res = await fetch(`${mailpit()}/api/v1/message/${id}`);
  expect(res.ok, `Mailpit message ${res.status}`).toBe(true);
  const body = (await res.json()) as { Text?: string; HTML?: string };
  return `${body.Text ?? ""}\n${body.HTML ?? ""}`;
}

async function checkpoint(world: AdminWorld, email: string): Promise<void> {
  const current = state(world);
  current.rowsBefore.set(
    email,
    new Set((await investorRows(email)).map((r) => r.id)),
  );
  current.mailBefore.set(
    email,
    new Set((await mailIds(email)).map((m) => m.ID)),
  );
}

/** The mails to `email` that arrived after its checkpoint, once settled. */
async function newMail(
  world: AdminWorld,
  email: string,
  subject: string,
): Promise<MailSummary[]> {
  const before = state(world).mailBefore.get(email);
  if (!before) throw new Error(`no mail checkpoint for ${email}`);
  const fresh = async () =>
    (await mailIds(email)).filter(
      (m) => !before.has(m.ID) && m.Subject.includes(subject),
    );
  await expect.poll(async () => (await fresh()).length).toBeGreaterThan(0);
  return fresh();
}

/** The one row a send stored, once the after-commit notices settled. */
async function settledRow(world: AdminWorld, email: string) {
  await expect
    .poll(async () => {
      const rows = await newRows(world, email);
      return rows.length === 1 &&
        rows[0]!.team_notice !== "pending" &&
        rows[0]!.receipt_notice !== "pending"
        ? "settled"
        : `${rows.length} row(s): ${rows.map((r) => `${r.team_notice}/${r.receipt_notice}`).join(", ")}`;
    })
    .toBe("settled");
  return (await newRows(world, email))[0]!;
}

// ── The visitor ────────────────────────────────────────────────────────────

/** The signed-out visitor, in its own browser context (no Admin cookies). */
async function visitor(world: AdminWorld): Promise<Page> {
  const current = state(world);
  if (current.visitor) return current.visitor;
  const context = await current.browser.newContext({
    locale: "ru-RU",
    ...(current.viewport ? { viewport: current.viewport } : {}),
  });
  const page = await context.newPage();
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      new URL(request.url()).pathname === INTAKE
    )
      current.intakeKeys.push(request.headerValue(IDEMPOTENCY_KEY));
  });
  current.visitor = page;
  return page;
}

async function openInvestors(world: AdminWorld): Promise<Page> {
  const page = await visitor(world);
  const response = await page.goto(`${portal()}${INVESTORS}`);
  expect(response?.status(), `GET ${INVESTORS}`).toBe(200);
  await expect(
    page.getByRole("heading", { level: 1, name: INVESTORS_HEADING }),
  ).toBeVisible();
  return page;
}

function form(page: Page): Locator {
  return page.getByRole("form", { name: FORM_NAME });
}

function field(page: Page, name: Field): Locator {
  const label = FIELDS[name];
  return form(page).getByLabel(label, { exact: typeof label === "string" });
}

function consent(page: Page): Locator {
  return form(page).getByRole("checkbox", {
    name: INVESTOR_REQUEST_CONSENT.label,
  });
}

/**
 * The visitor ticks the consent where it is drawn: the native box is
 * visually hidden behind the drawn one, so the click lands on its label.
 */
async function tickConsent(page: Page): Promise<void> {
  await form(page)
    .getByText(INVESTOR_REQUEST_CONSENT.label, { exact: true })
    .click();
  await expect(consent(page)).toBeChecked();
}

async function fill(
  world: AdminWorld,
  page: Page,
  name: Field,
  value: string,
): Promise<void> {
  if (name === "email") await checkpoint(world, value);
  await field(page, name).fill(value);
  state(world).typed[name] = value;
}

async function fillRepresentative(
  world: AdminWorld,
  page: Page,
  who: Representative,
): Promise<void> {
  await fill(world, page, "organisation", who.organisation);
  await fill(world, page, "fullName", who.fullName);
  await fill(world, page, "email", who.email);
  if (who.role) await fill(world, page, "role", who.role);
  if (who.task) await fill(world, page, "task", who.task);
}

/** A representative whose address no earlier run used. */
function freshRepresentative(): Representative {
  return {
    organisation: "ООО «Партнёр А»",
    fullName: "Иванова Анна Сергеевна",
    email: `investor-4240-${randomUUID()}@partner-a.test`,
    role: "Руководитель направления",
    task: "Ищем проект под аудиторию травматологов",
  };
}

async function submit(page: Page): Promise<void> {
  await form(page).getByRole("button", { name: SUBMIT }).click();
}

function sent(page: Page): Locator {
  return page.getByTestId("investor-sent");
}

async function snapshot(page: Page, label: string): Promise<Snapshot> {
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  // The playwright-axe gate's own scope (`apps/portal/e2e/a11y/*-axe`): the
  // shell's BBM topbar keeps its owner-accepted contrast (#2189) and the
  // footer's giant wordmark is aria-hidden decoration (#2180).
  const results = await new AxeBuilder({ page })
    .withTags(WCAG_TAGS)
    .exclude('[data-testid="shell-topbar"]')
    .exclude('[data-testid="footer-giant"]')
    .analyze();
  return {
    state: label,
    overflow,
    violations: results.violations.map((v) => ({ id: v.id, impact: v.impact })),
  };
}

// ── Background ─────────────────────────────────────────────────────────────

Given(
  "the personal-data consent of purpose {string} has a current version",
  async ({ world }, purpose: string) => {
    expect(purpose).toBe(INVESTOR_REQUEST_CONSENT_PURPOSE);
    expect(INVESTOR_REQUEST_CONSENT.versionTag).toBe(
      INVESTOR_REQUEST_CONSENT_VERSION_TAG,
    );
    expect(INVESTOR_REQUEST_CONSENT_VERSION_TAG).not.toBe("");
    state(world).consentVersion = INVESTOR_REQUEST_CONSENT_VERSION_TAG;
    // The policy the consent row links to is published on the Academy.
    const response = await (
      await visitor(world)
    ).request.get(`${portal()}${INVESTOR_REQUEST_CONSENT.policyHref}`);
    expect(response.status(), INVESTOR_REQUEST_CONSENT.policyHref).toBe(200);
  },
);

Given(
  "an active staff account holds the role {string}",
  async ({ page, world }, role: string) => {
    // `bootstrapAdminSession` grants exactly this role.
    expect(role).toBe("platform_admin");
    const admin = await bootstrapAdminSession(ADMIN_ORIGIN);
    await signInAsAdmin(page, admin);
    const rows = await query<{ email: string }>(
      `SELECT email FROM users
        WHERE lower(email) = lower($1)
          AND deactivated_at IS NULL
          AND record_status = 'active'`,
      [admin.email],
    );
    expect(rows).toHaveLength(1);
    state(world).admin = admin;
  },
);

// ── V-6: a representative reads the page and sends a request ───────────────

Given("a visitor is not signed in", async ({ world }) => {
  const page = await visitor(world);
  expect(await page.context().cookies()).toEqual([]);
});

When(
  "the visitor opens {string} on the Academy",
  async ({ world }, path: string) => {
    expect(path).toBe(INVESTORS);
    await openInvestors(world);
  },
);

Then(
  "the page shows «Как это работает», «Что получает инвестор», «Как оформляются отношения» and «Следующий шаг»",
  async ({ world }) => {
    const main = (await visitor(world)).getByRole("main");
    for (const title of [
      "Как это работает",
      "Что получает инвестор",
      "Как оформляются отношения",
      "Следующий шаг",
    ])
      await expect(
        main.getByRole("heading", { name: title, exact: true }),
      ).toBeVisible();
  },
);

Then(
  "the page shows no marketplace, no product card and no «Организация, не персона»",
  async ({ world }) => {
    const main = (await visitor(world)).getByRole("main");
    await expect(main).not.toContainText(/маркетплейс|витрин/i);
    await expect(main).not.toContainText(/продукт/i);
    await expect(main).not.toContainText("Организация, не персона");
    await expect(main.locator('[data-testid*="product"]')).toHaveCount(0);
  },
);

When(
  /^the visitor fills «Организация» with "([^"]+)", «ФИО» with "([^"]+)" and «Рабочая почта» with "([^"]+)"$/,
  async ({ world }, organisation: string, fullName: string, email: string) => {
    const page = await visitor(world);
    await fillRepresentative(world, page, { organisation, fullName, email });
  },
);

When("ticks the personal-data consent", async ({ world }) => {
  await tickConsent(await visitor(world));
});

When("taps «Отправить заявку»", async ({ world }) => {
  await submit(await visitor(world));
});

Then(
  "the form is replaced by «Запрос отправлен» with «Отправить ещё одну заявку»",
  async ({ world }) => {
    const page = await visitor(world);
    await expect(sent(page)).toBeVisible();
    await expect(sent(page)).toContainText(SENT_TITLE);
    await expect(
      sent(page).getByRole("button", { name: "Отправить ещё одну заявку" }),
    ).toBeVisible();
    await expect(form(page)).toHaveCount(0);
  },
);

Then(
  "one application of kind {string} with status {string} is stored with the consent purpose and version",
  async ({ world }, kind: string, status: string) => {
    expect(kind).toBe("investor");
    const email = state(world).typed.email!;
    const rows = await newRows(world, email);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      status,
      consent_purpose: INVESTOR_REQUEST_CONSENT_PURPOSE,
      consent_version_tag: state(world).consentVersion,
    });
  },
);

Then(
  "the team channel receives one message that names neither the organisation nor the representative",
  async ({ world }) => {
    const current = state(world);
    const row = await settledRow(world, current.typed.email!);
    expect(row.team_notice).toBe("sent");
    const forThisRequest = current.teamChannel.messages.filter((text) =>
      text.includes(`/applications/${row.id}`),
    );
    expect(forThisRequest).toHaveLength(1);
    expect(forThisRequest[0]).toContain("Новая заявка: Инвестор");
    for (const value of [
      current.typed.organisation!,
      current.typed.fullName!,
      current.typed.email!,
    ])
      expect(forThisRequest[0]).not.toContain(value);
  },
);

Then(
  /^"([^"]+)" receives the email «Заявка получена» that names no organisation and no task$/,
  async ({ world }, email: string) => {
    const current = state(world);
    const row = await settledRow(world, email);
    expect(row.receipt_notice).toBe("sent");
    const receipts = await newMail(world, email, "заявка получена");
    expect(receipts).toHaveLength(1);
    const text = await mailText(receipts[0]!.ID);
    expect(text).not.toContain(current.typed.organisation!);
    expect(text).not.toContain("Задача");
  },
);

// ── EARS-11: «Следующий шаг» leads to the projects ─────────────────────────

async function expectCatalog(page: Page, path: string): Promise<void> {
  await page.waitForURL((url) => new URL(url).pathname === path);
  await expect(
    page.getByRole("heading", { level: 1, name: CATALOG_HEADING }),
  ).toBeVisible();
}

function nextStep(page: Page): Locator {
  return page.getByRole("region", { name: "Следующий шаг" });
}

Given(
  "the Academy serves the public project catalog at {string}",
  async ({ world }, path: string) => {
    const page = await visitor(world);
    const response = await page.goto(`${portal()}${path}`);
    expect(response?.status(), `GET ${path}`).toBe(200);
    await expectCatalog(page, path);
  },
);

When("a visitor opens {string}", async ({ world }, path: string) => {
  expect(path).toBe(INVESTORS);
  await openInvestors(world);
});

Then(
  "«Следующий шаг» shows «Во что инвестировать — Проекты» linking to {string}",
  async ({ world }, path: string) => {
    const page = await visitor(world);
    const link = nextStep(page).getByRole("link", { name: "Проекты" });
    await expect(link).toHaveAttribute("href", path);
    await expect(link.locator("xpath=..")).toHaveText(
      "Во что инвестировать — Проекты",
    );
    // Followed, not only read: the destination is asserted by its own `h1`.
    await link.click();
    await expectCatalog(page, path);
    await page.goBack();
    await expect(nextStep(page)).toBeVisible();
  },
);

Then(
  "the page shows no link to a partners catalog, «Документы и лицензия» or an investor cabinet",
  async ({ world }) => {
    const main = (await visitor(world)).getByRole("main");
    await expect(main).not.toContainText("Кто уже инвестирует");
    await expect(main).not.toContainText("Документы и лицензия");
    const hrefs = await main
      .getByRole("link")
      .evaluateAll((links) => links.map((a) => a.getAttribute("href") ?? ""));
    expect(hrefs.filter((h) => h.includes("projects"))).toEqual(["/projects"]);
    for (const href of hrefs)
      expect(href, "a link to a page the Academy lacks").not.toMatch(
        /partners|licen|cabinet|account/i,
      );
  },
);

// ── EARS-5 / EARS-4: the refusals met on the form ──────────────────────────

Given(/^a visitor is on "([^"]+)"$/, async ({ world }, path: string) => {
  expect(path).toBe(INVESTORS);
  await openInvestors(world);
});

Given(
  /^a visitor is on "([^"]+)" with the required fields filled$/,
  async ({ world }, path: string) => {
    expect(path).toBe(INVESTORS);
    const page = await openInvestors(world);
    const { organisation, fullName, email } = freshRepresentative();
    await fillRepresentative(world, page, { organisation, fullName, email });
  },
);

When(
  "the visitor fills «ФИО» and «Рабочая почта», ticks the consent, leaves «Организация» empty and taps «Отправить заявку»",
  async ({ world }) => {
    const page = await visitor(world);
    const { fullName, email } = freshRepresentative();
    await fill(world, page, "fullName", fullName);
    await fill(world, page, "email", email);
    await tickConsent(page);
    await expect(field(page, "organisation")).toHaveValue("");
    await submit(page);
  },
);

When(
  "the visitor leaves the consent unticked and taps «Отправить заявку»",
  async ({ world }) => {
    const page = await visitor(world);
    await expect(consent(page)).not.toBeChecked();
    await submit(page);
  },
);

When(
  /^the visitor fills «Рабочая почта» with "([^"]+)" and taps «Отправить заявку»$/,
  async ({ world }, email: string) => {
    const page = await visitor(world);
    await field(page, "email").fill(email);
    state(world).typed.email = email;
    await submit(page);
  },
);

Then("nothing is sent", async ({ world }) => {
  const page = await visitor(world);
  // The refusal is rendered by the same click that would have sent.
  await expect(
    form(page).locator('[aria-invalid="true"]').first(),
  ).toBeVisible();
  await expect(sent(page)).toHaveCount(0);
  expect(state(world).intakeKeys).toHaveLength(0);
  const email = state(world).typed.email;
  if (email) expect(await newRows(world, email)).toEqual([]);
});

Then(
  /^«(Организация|Рабочая почта)» shows «([^»]+)»( and receives focus)?$/,
  async ({ world }, label: string, message: string, focus?: string) => {
    const page = await visitor(world);
    const input = field(
      page,
      label === "Организация" ? "organisation" : "email",
    );
    await expect(input).toHaveAttribute("aria-invalid", "true");
    await expect(input).toHaveAccessibleDescription(message);
    if (focus) await expect(input).toBeFocused();
  },
);

Then("«ФИО» and «Рабочая почта» keep their values", async ({ world }) => {
  const page = await visitor(world);
  const { typed } = state(world);
  await expect(field(page, "fullName")).toHaveValue(typed.fullName!);
  await expect(field(page, "email")).toHaveValue(typed.email!);
});

Then(
  /^the consent row shows «([^»]+)»$/,
  async ({ world }, message: string) => {
    const box = consent(await visitor(world));
    await expect(box).toHaveAttribute("aria-invalid", "true");
    await expect(box).toHaveAccessibleDescription(new RegExp(escape(message)));
  },
);

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// ── EARS-7: a server failure keeps the input; the retry creates one request ─

Given(
  /^a visitor is on "([^"]+)" with the form filled and the consent ticked$/,
  async ({ world }, path: string) => {
    expect(path).toBe(INVESTORS);
    const page = await openInvestors(world);
    await fillRepresentative(world, page, freshRepresentative());
    await tickConsent(page);
  },
);

const unavailable = (route: Route) => route.abort("connectionrefused");
const RETRY = "Попробовать ещё раз";

/** The failure state: a banner above the kept form. */
function failure(page: Page): Locator {
  return page.getByTestId("investor-unavailable");
}

function retryButton(page: Page): Locator {
  return failure(page).getByRole("button", { name: RETRY });
}

Given("the server is unavailable", async ({ world }) => {
  await (await visitor(world)).route(`**${INTAKE}`, unavailable);
});

When("the visitor taps «Отправить заявку»", async ({ world }) => {
  await submit(await visitor(world));
});

Then(
  /^the page shows «([^»]+)» with «Попробовать ещё раз»$/,
  async ({ world }, message: string) => {
    const page = await visitor(world);
    await expect(failure(page)).toBeVisible();
    await expect(failure(page)).toHaveText(new RegExp(escape(message)));
    await expect(retryButton(page)).toBeVisible();
  },
);

Then("every value is kept", async ({ world }) => {
  const page = await visitor(world);
  for (const [name, value] of Object.entries(state(world).typed))
    await expect(field(page, name as Field)).toHaveValue(value);
  await expect(consent(page)).toBeChecked();
});

When(
  "the server is available again and the visitor taps «Попробовать ещё раз»",
  async ({ world }) => {
    const page = await visitor(world);
    await page.unroute(`**${INTAKE}`, unavailable);
    await retryButton(page).click();
  },
);

Then("the page shows «Запрос отправлен»", async ({ world }) => {
  const page = await visitor(world);
  await expect(sent(page)).toBeVisible();
  await expect(sent(page)).toContainText(SENT_TITLE);
});

Then(
  "exactly one application of kind {string} is stored",
  async ({ world }, kind: string) => {
    expect(kind).toBe("investor");
    const current = state(world);
    // Two sends left the page (the refused one and the retry) under one key:
    // the refused send never reached the api, so one stored row alone would
    // also hold for a retry under a fresh key.
    const [refused, retry, ...more] = await Promise.all(current.intakeKeys);
    expect(more, "intake sends after the retry").toEqual([]);
    expect(refused, "the refused send's idempotency key").toBeTruthy();
    expect(retry, "the retry's idempotency key").toBe(refused);
    await settledRow(world, current.typed.email!);
    expect(await newRows(world, current.typed.email!)).toHaveLength(1);
  },
);

// ── EARS-10: the administrator works the request in «Заявки» ───────────────

Given(
  /^an investor request from "([^"]+)" is in the queue$/,
  async ({ world }, organisation: string) => {
    const who = { ...freshRepresentative(), organisation };
    const page = await visitor(world);
    const res = await page.request.post(`${portal()}${INTAKE}`, {
      headers: { "idempotency-key": randomUUID() },
      data: {
        contact: {
          organisation: who.organisation,
          fullName: who.fullName,
          role: who.role,
          email: who.email,
        },
        payload: { task: who.task },
        consent: { accepted: true, versionTag: state(world).consentVersion },
      },
    });
    expect(res.status(), await res.text()).toBe(201);
    const { id } = (await res.json()) as { id: string };
    state(world).queued = { ...who, id };
  },
);

When(
  "a platform administrator opens «Заявки» and filters «Инвесторы»",
  async ({ page }) => {
    await page.goto(`${ADMIN_ORIGIN}/`);
    await page
      .getByRole("link", { name: "Заявки", exact: true })
      .first()
      .click();
    await page.waitForURL((url) => new URL(url).pathname === "/applications");
    await page
      .getByTestId("applications-kind")
      .selectOption({ label: "Инвесторы" });
  },
);

Then(
  /^the request is listed with the kind «([^»]+)» and the subject «(.+)»$/,
  async ({ page, world }, kind: string, subject: string) => {
    const row = queueRow(page, state(world).queued!.id);
    await expect(row).toBeVisible();
    await expect(row.getByTestId(`row-${state(world).queued!.id}`)).toHaveText(
      kind,
    );
    await expect(row).toContainText(subject);
  },
);

/** The queue's table row of `id` — its kind cell carries `row-<id>`. */
function queueRow(page: Page, id: string): Locator {
  return page
    .getByTestId("applications-table")
    .locator('tr[data-clickable="true"]:visible')
    .filter({ has: page.getByTestId(`row-${id}`) });
}

When("the administrator opens it", async ({ page, world }) => {
  const { id } = state(world).queued!;
  await queueRow(page, id).click();
  await page.waitForURL(
    (url) => new URL(url).pathname === `/applications/${id}`,
  );
});

async function expectPair(list: Locator, label: string, value: string) {
  const pair = list
    .locator("div")
    .filter({ has: list.page().locator("dt", { hasText: label }) });
  await expect(pair.locator("dt").first()).toHaveText(label);
  await expect(pair.locator("dd").first()).toHaveText(value);
}

Then(
  "the detail shows «Организация», «ФИО», «Рабочая почта» and «Задача» with their values and the consent purpose and version",
  async ({ page, world }) => {
    const queued = state(world).queued!;
    // The contact as sent sits under «Заявитель», the task under «Что прислал
    // заявитель» (034 EARS-10).
    const applicant = page.getByTestId("application-applicant");
    await expectPair(applicant, "Организация", queued.organisation);
    await expectPair(applicant, "ФИО", queued.fullName);
    await expectPair(applicant, "Рабочая почта", queued.email);
    await expectPair(
      page.getByTestId("application-fields"),
      "Задача",
      queued.task!,
    );
    const consentList = page.getByTestId("application-consent");
    await expectPair(consentList, "Цель", INVESTOR_REQUEST_CONSENT_PURPOSE);
    await expectPair(consentList, "Версия", state(world).consentVersion!);
  },
);

When(
  "the administrator moves it to «На рассмотрении» and adds a note",
  async ({ page, world }) => {
    await page.getByTestId("application-take").click();
    await expect(page.getByTestId("application-saved")).toContainText(
      "Статус сохранён.",
    );
    await expect(page.getByTestId("application-detail-header")).toContainText(
      "На рассмотрении",
    );
    const note = `Созвон назначен — 4240 ${randomUUID()}`;
    await page.getByTestId("application-note-input").fill(note);
    await page.getByTestId("application-note-submit").click();
    await expect(page.getByTestId("application-saved")).toContainText(
      "Заметка добавлена.",
    );
    await expect(page.getByTestId("application-notes")).toContainText(note);
    state(world).note = note;
  },
);

Then(
  "the status and the note are stored under the administrator",
  async ({ world }) => {
    const current = state(world);
    const [admin] = await query<{ id: string }>(
      `SELECT id FROM users WHERE lower(email) = lower($1)`,
      [current.admin!.email],
    );
    expect(admin, "the administrator's account").toBeTruthy();
    const [row] = await query<{ status: string; status_changed_by: string }>(
      `SELECT status, status_changed_by FROM applications WHERE id = $1`,
      [current.queued!.id],
    );
    expect(row).toEqual({ status: "in_review", status_changed_by: admin!.id });
    const notes = await query<{ body: string; author_admin_id: string }>(
      `SELECT body, author_admin_id FROM application_notes WHERE application_id = $1`,
      [current.queued!.id],
    );
    expect(notes).toEqual([
      { body: current.note!, author_admin_id: admin!.id },
    ]);
  },
);

// ── EARS-2: the doctor storefront has no investor page ─────────────────────

When(
  "a visitor opens {string} on the doctor storefront",
  async ({ world }, path: string) => {
    expect(path).toBe(INVESTORS);
    const response = await (await visitor(world)).goto(`${doctor()}${path}`);
    expect(response?.status(), `GET ${path} on the doctor storefront`).toBe(
      404,
    );
  },
);

Then("the doctor storefront's not-found page is shown", async ({ world }) => {
  await expectStorefrontNotFound(
    await visitor(world),
    `${doctor()}${INVESTORS}`,
    "guest",
  );
});

// ── EARS-13: the page works on a phone ─────────────────────────────────────

Given("the viewport is {int} px wide", async ({ world }, width: number) => {
  const current = state(world);
  current.viewport = { width, height: 844 };
  // The Background's consent check may already have opened the visitor.
  await current.visitor?.setViewportSize(current.viewport);
});

When(
  /^a visitor opens "([^"]+)", submits the empty form, meets a server failure and then sends a valid request$/,
  async ({ world }, path: string) => {
    expect(path).toBe(INVESTORS);
    const current = state(world);
    const page = await openInvestors(world);
    expect(page.viewportSize()?.width).toBe(current.viewport?.width);
    current.snapshots.push(await snapshot(page, "the page"));

    await submit(page);
    await expect(field(page, "organisation")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    current.snapshots.push(await snapshot(page, "the form with its errors"));

    await fillRepresentative(world, page, freshRepresentative());
    await tickConsent(page);
    await page.route(`**${INTAKE}`, unavailable);
    await submit(page);
    await expect(retryButton(page)).toBeVisible();
    current.snapshots.push(await snapshot(page, "the failure"));

    await page.unroute(`**${INTAKE}`, unavailable);
    await retryButton(page).click();
    await expect(sent(page)).toBeVisible();
    current.snapshots.push(await snapshot(page, "the confirmation"));
    await settledRow(world, current.typed.email!);
  },
);

Then(
  "the page, the form with its errors, the failure and the confirmation have no horizontal page scroll",
  async ({ world }) => {
    const { snapshots } = state(world);
    expect(snapshots.map((s) => s.state)).toEqual([
      "the page",
      "the form with its errors",
      "the failure",
      "the confirmation",
    ]);
    for (const s of snapshots)
      expect(s.overflow, `horizontal scroll on ${s.state}`).toBeLessThanOrEqual(
        0,
      );
  },
);

Then("each of them passes the playwright-axe gate", async ({ world }) => {
  for (const s of state(world).snapshots)
    expect(s.violations, `axe violations on ${s.state}`).toEqual([]);
});
