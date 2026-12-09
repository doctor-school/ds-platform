import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

import AxeBuilder from "@axe-core/playwright";
import {
  ADMIN_ORIGIN,
  bootstrapDoctorSession,
  bootstrapRegistrarAccount,
  signInAsAdmin,
  type BootstrapResult,
} from "@ds/e2e/admin-events";
import { expectStorefrontNotFound } from "@ds/e2e/not-found-page";
import { signInWithPassword, submitSignInHostForm } from "@ds/e2e/sign-in";
import { isSignInHostForm } from "@ds/e2e/sign-in-host-api";
import {
  PARTNERSHIP_CONSENT_PURPOSE,
  PARTNERSHIP_CONSENT_VERSION_TAG,
} from "@ds/schemas";
import {
  expect,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
  type Request,
} from "@playwright/test";
import { createBdd } from "playwright-bdd";

import { test, type AdminWorld } from "../support/fixtures";
import { client, portal } from "../support/project-page";
import { verifyEmailAtIdp } from "../support/staff-access";

/**
 * 033 V-9, V-10, V-11, V-13 (#4034) — the «Подать заявку» page on the real
 * Academy storefront and the shared «Заявки» queue on the real Admin, in one
 * run against one api and one database.
 *
 * Every applicant the scenarios name is a fresh account of this run: registered
 * the production way, its mailbox confirmed at the IdP, and signed in through
 * the sign-in host from the page's own «Войти / Регистрация». Applications are
 * sent through the form; the administrator works them through the Admin's own
 * controls. The database is read only to confirm what the screens claim was
 * stored. The server failure of EARS-8 is a refused connection at the
 * browser's network boundary: the request never reaches the api, exactly what
 * a visitor meets when the server is unavailable.
 *
 * #4620 — the api's mail (the team notice, «Заявка получена») is read back
 * from the job's Mailpit, and the refusing mailer of EARS-11 is that sink's
 * own SMTP refusal (its chaos triggers), never a stand-in transport. The
 * interim partnership records reach the queue only through the operator's
 * import CLI, which the journey runs as the runbook does.
 */

const { Given, When, Then, Before, After } = createBdd(test);

/** The scenarios' applicants: the account each label stands for. */
const APPLICANTS: Record<string, { name: string; prefix: string }> = {
  "anna@example.test": { name: "Анна Крылова", prefix: "e2e-4034-anna" },
};

const OUTCOMES: Record<string, "accepted" | "declined"> = {
  Принята: "accepted",
  Отклонена: "declined",
};

const CONSENT_LABEL = "Согласие на обработку персональных данных из заявки";
const ABOUT = "Травматолог, 12 лет практики";
const AUTHOR_POST = "/v1/me/applications/author";
/** The note body every erased application carries (033 EARS-20). */
const ERASED_NOTE = "[стёрто]";
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

interface Expert {
  email: string;
  password: string;
  page: Page;
  /** Every POST of the author application the page sent, in order. */
  posts: Request[];
}

interface State {
  browser: Browser;
  marker: string;
  contexts: BrowserContext[];
  experts: Map<string, Expert>;
  /** A signed-out visitor of a storefront. */
  visitor?: Page;
  /** The applicant the current scenario acts as. */
  expert?: Expert;
  application?: { id: string; topic: string; note?: string };
  /** The values typed into the form before a send (EARS-5, EARS-8). */
  typed?: { topic: string; format: string };
  staff?: Page;
  refusal?: { status: number; body: string };
  viewport?: { width: number; height: number };
  /** The address opened on the doctor storefront and its HTTP status. */
  doctor?: { path: string; status: number };
  /** The mail sink refuses every message for this scenario (EARS-11). */
  mailRefused?: boolean;
  /** The team notice the scenario's administrator received (EARS-11). */
  teamNotice?: string;
  /** The interim partnership records and the import's reports (EARS-19). */
  interim?: { directory: string; ids: string[]; reports: ImportReport[] };
}

/** The import CLI's one stdout line (`import-partnership-records.main.ts`). */
interface ImportReport {
  imported: number;
  alreadyPresent: number;
  invalid: string[];
}

const states = new WeakMap<AdminWorld, State>();
function state(world: AdminWorld): State {
  const value = states.get(world);
  if (!value)
    throw new Error("The 033 application-queue journey has not started");
  return value;
}

Before({ tags: "@application-queue-journey" }, async ({ browser, world }) => {
  portal();
  states.set(world, {
    browser,
    marker: randomUUID().slice(0, 8),
    contexts: [],
    experts: new Map(),
  });
});
After({ tags: "@application-queue-journey" }, async ({ world }) => {
  const current = state(world);
  // A refusing mailer never outlives its scenario (033 EARS-11).
  if (current.mailRefused) await setMailRefusal(false);
  for (const context of current.contexts) await context.close();
});

// ── Helpers ────────────────────────────────────────────────────────────────

async function newPage(
  current: State,
  options: { baseURL?: string } = {},
): Promise<Page> {
  const context = await current.browser.newContext({
    locale: "ru-RU",
    ...(current.viewport ? { viewport: current.viewport } : {}),
    ...options,
  });
  current.contexts.push(context);
  return context.newPage();
}

async function rows<T extends Record<string, unknown>>(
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

/** A fresh, confirmed account standing for the scenario's applicant label. */
async function provision(label: string): Promise<BootstrapResult> {
  const applicant = APPLICANTS[label];
  expect(applicant, `no applicant account for ${label}`).toBeTruthy();
  const account = await bootstrapDoctorSession(ADMIN_ORIGIN, applicant!.prefix);
  await verifyEmailAtIdp(account.email);
  return account;
}

/** From the account gate on `/apply` through the sign-in host and back. */
async function signInThroughGate(
  page: Page,
  account: BootstrapResult,
): Promise<void> {
  await page
    .getByTestId("apply-gate")
    .getByRole("link", { name: "Войти / Регистрация" })
    .click();
  await page.waitForURL((url) => isSignInHostForm(url.toString()));
  await submitSignInHostForm(page, { loginPath: "/login" }, account, portal());
  await page.waitForURL(`${portal()}/apply`);
}

function recordPosts(page: Page): Request[] {
  const posts: Request[] = [];
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      new URL(request.url()).pathname === AUTHOR_POST
    )
      posts.push(request);
  });
  return posts;
}

/** The applicant, signed in on the Academy and standing on «Подать заявку». */
async function signedInExpert(
  world: AdminWorld,
  label: string,
): Promise<Expert> {
  const current = state(world);
  const account = await provision(label);
  const page = await newPage(current);
  const response = await page.goto(`${portal()}/apply`);
  expect(response?.status()).toBe(200);
  await signInThroughGate(page, account);
  await expect(page.getByLabel(/^Тема/)).toBeVisible();
  const expert = { ...account, page, posts: recordPosts(page) };
  current.experts.set(label, expert);
  current.expert = expert;
  return expert;
}

function expertOf(world: AdminWorld, label: string): Expert {
  const expert = state(world).experts.get(label);
  if (!expert) throw new Error(`The applicant ${label} has not signed in`);
  return expert;
}

function currentExpert(world: AdminWorld): Expert {
  const expert = state(world).expert;
  if (!expert) throw new Error("No applicant is signed in in this scenario");
  return expert;
}

async function tickConsent(page: Page): Promise<void> {
  // The checkbox primitive's input is visually hidden; its label is the target.
  await page.getByText(CONSENT_LABEL, { exact: true }).click();
  await expect(
    page.getByRole("checkbox", { name: CONSENT_LABEL }),
  ).toBeChecked();
}

async function fillRequired(
  world: AdminWorld,
  page: Page,
  format = "курс-сериал",
): Promise<string> {
  const topic = `Ортобиология в амбулаторной практике · ${state(world).marker}`;
  await page.getByLabel(/^Тема/).fill(topic);
  await page.getByRole("button", { name: format }).click();
  state(world).typed = { topic, format };
  return topic;
}

async function fillForm(world: AdminWorld, page: Page): Promise<string> {
  const topic = await fillRequired(world, page);
  await page.getByLabel("О себе").fill(ABOUT);
  await tickConsent(page);
  return topic;
}

/** Fill and send the form; the id is the api's own answer to the POST. */
async function sendApplication(
  world: AdminWorld,
  expert: Expert,
): Promise<{ id: string; topic: string }> {
  const topic = await fillForm(world, expert.page);
  const answered = expert.page.waitForResponse(
    (r) =>
      r.request().method() === "POST" &&
      new URL(r.url()).pathname === AUTHOR_POST,
  );
  await expert.page.getByRole("button", { name: "Отправить заявку" }).click();
  const response = await answered;
  expect(response.status()).toBe(201);
  const { id } = (await response.json()) as { id: string };
  await expect(
    expert.page.getByRole("heading", { name: "Заявка отправлена" }),
  ).toBeVisible();
  const application = { id, topic };
  state(world).application = application;
  return application;
}

async function storedOf(email: string) {
  return rows<{
    id: string;
    kind: string;
    status: string;
    idempotency_key: string | null;
    consent_record_id: string | null;
  }>(
    `SELECT a.id, a.kind, a.status, a.idempotency_key, a.consent_record_id
       FROM applications a JOIN users u ON u.id = a.applicant_user_id
      WHERE lower(u.email) = lower($1)`,
    [email],
  );
}

function application(world: AdminWorld): {
  id: string;
  topic: string;
  note?: string;
} {
  const value = state(world).application;
  if (!value) throw new Error("No application was sent in this scenario");
  return value;
}

/** Every sentence of `text`, each visible on `page` (copy split across nodes). */
async function expectShown(page: Page, text: string): Promise<void> {
  for (const sentence of text.split(/(?<=[.!?])\s+/u))
    await expect(
      page
        .getByText(sentence, { exact: false })
        .filter({ visible: true })
        .first(),
    ).toBeVisible();
}

async function expectNoSideScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(overflow, `${page.url()} side-scrolls by ${overflow}px`).toBe(0);
}

// The Admin's own axe gate (`e2e/a11y/a11y-axe.e2e.spec.ts`): no violation.
async function expectAdminAxeClean(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  const found = results.violations.map((v) => ({
    id: v.id,
    nodes: v.nodes.flatMap((n) => n.target),
  }));
  expect(found, `axe violations on ${page.url()}`).toEqual([]);
}

// The Academy storefront's axe gate (`apps/portal/e2e/apply.e2e.spec.ts`).
async function expectStorefrontAxeClean(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page })
    .withTags(WCAG_TAGS)
    // #2189 — the shell topbar keeps its owner-accepted canvas contrast.
    .exclude('[data-testid="shell-topbar"]')
    // #2180 — the footer's giant wordmark is aria-hidden decoration.
    .exclude('[data-testid="footer-giant"]')
    .analyze();
  const serious = results.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => ({ id: v.id, nodes: v.nodes.flatMap((n) => n.target) }));
  expect(serious, `axe serious/critical violations on ${page.url()}`).toEqual(
    [],
  );
}

// ── The api's mail (EARS-11, EARS-12) ──────────────────────────────────────
// The api delivers its transactional mail to the job's Mailpit (`MAILPIT_URL`);
// the scenarios read it back there. Every applicant is a fresh account and its
// application a fresh id, so a mail is told apart by its recipient and the id.

function mailpit(): string {
  const origin = process.env.MAILPIT_URL;
  if (!origin) throw new Error("MAILPIT_URL must name the stand's mail inbox");
  return origin.replace(/\/$/, "");
}

interface MailSummary {
  ID: string;
  Subject: string;
}

async function mailTo(email: string): Promise<MailSummary[]> {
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

/** The texts of the mails to `email` whose subject carries `subject`. */
async function mailsOf(email: string, subject: string): Promise<string[]> {
  const found = (await mailTo(email)).filter((m) =>
    m.Subject.toLowerCase().includes(subject.toLowerCase()),
  );
  return Promise.all(found.map((m) => mailText(m.ID)));
}

/**
 * Mailpit's chaos triggers (the sink runs with `MP_ENABLE_CHAOS`): with
 * `refuse`, the SMTP server answers every `MAIL FROM` with a permanent
 * rejection, so the api's mailer is refused every message; without, it
 * accepts again.
 */
async function setMailRefusal(refuse: boolean): Promise<void> {
  const trigger = { ErrorCode: 550, Probability: refuse ? 100 : 0 };
  const res = await fetch(`${mailpit()}/api/v1/chaos`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      Authentication: { ...trigger, Probability: 0 },
      Sender: trigger,
      Recipient: { ...trigger, Probability: 0 },
    }),
  });
  expect(
    res.ok,
    `Mailpit chaos ${res.status} — the sink must run with MP_ENABLE_CHAOS=true`,
  ).toBe(true);
}

/** The application's notice outcomes once its after-commit sends settled. */
async function settledNotices(
  id: string,
): Promise<{ team_notice: string; receipt_notice: string }> {
  const read = async () =>
    (
      await rows<{ team_notice: string; receipt_notice: string }>(
        "SELECT team_notice, receipt_notice FROM applications WHERE id = $1",
        [id],
      )
    )[0];
  await expect
    .poll(
      async () => {
        const row = await read();
        return row &&
          row.team_notice !== "pending" &&
          row.receipt_notice !== "pending"
          ? "settled"
          : `${row?.team_notice}/${row?.receipt_notice}`;
      },
      { timeout: 60_000 },
    )
    .toBe("settled");
  return (await read())!;
}

/** The applicant's one stored application, kept as the scenario's own. */
async function storedApplication(world: AdminWorld) {
  const expert = currentExpert(world);
  const stored = await storedOf(expert.email);
  expect(stored).toHaveLength(1);
  state(world).application = {
    id: stored[0]!.id,
    topic: state(world).typed!.topic,
  };
  return stored[0]!;
}

function queueRow(page: Page, id: string): Locator {
  return page.locator("tr", { has: page.getByTestId(`row-${id}`) });
}

async function openQueue(page: Page, kindLabel?: string): Promise<void> {
  await page.goto("/applications");
  await expect(
    page.getByRole("heading", { level: 1, name: "Заявки" }),
  ).toBeVisible();
  if (kindLabel)
    await page
      .getByTestId("applications-kind")
      .selectOption({ label: kindLabel });
}

async function openDetail(page: Page, id: string): Promise<void> {
  await page.goto(`/applications/${id}`);
  await expect(page.getByTestId("application-heading")).toBeVisible();
}

async function takeIntoReview(page: Page): Promise<void> {
  await page.getByTestId("application-take").click();
  await expect(page.getByTestId("application-status")).toContainText(
    "На рассмотрении",
  );
}

async function addNote(page: Page, note: string): Promise<void> {
  await page.getByTestId("application-note-input").fill(note);
  await page.getByTestId("application-note-submit").click();
  await expect(page.getByTestId("application-notes")).toContainText(note);
}

async function closeAs(page: Page, outcomeLabel: string): Promise<void> {
  const outcome = OUTCOMES[outcomeLabel];
  expect(outcome, `no outcome «${outcomeLabel}»`).toBeTruthy();
  await page.getByTestId("application-close").click();
  const dialog = page.getByTestId("application-close-dialog");
  // The DS Radio input is visually hidden; the user clicks its visible label.
  await dialog.getByText(outcomeLabel, { exact: true }).click();
  await expect(
    dialog.getByTestId(`application-outcome-${outcome}`),
  ).toBeChecked();
  await dialog.getByTestId("application-close-submit").click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId("application-status")).toContainText(
    outcomeLabel,
  );
}

// ── The guest and the account gate (EARS-1, EARS-2, EARS-3) ────────────────

Given("a visitor is not signed in", async ({ world }) => {
  const current = state(world);
  current.visitor = await newPage(current);
  const cookies = await current.visitor.context().cookies(portal());
  expect(cookies.filter((c) => c.name === "__Host-ds_session")).toEqual([]);
});

When(
  "the visitor activates «Экспертам → Подать заявку» on the Academy home",
  async ({ world }) => {
    const page = state(world).visitor!;
    const response = await page.goto(`${portal()}/`);
    expect(response?.status()).toBe(200);
    await page
      .getByRole("region", { name: "Экспертам и партнёрам" })
      .getByRole("link", { name: "Подать заявку" })
      .click();
  },
);

Then(
  "the page «Подать заявку» opens under the heading «Заявка автора» with «Что будет дальше» and «Условия автора»",
  async ({ world }) => {
    const page = state(world).visitor!;
    await expect(page).toHaveURL(`${portal()}/apply`);
    await expect(
      page.getByRole("heading", { level: 1, name: "Заявка автора" }),
    ).toBeVisible();
    await expect(
      page.getByRole("region", { name: "Что будет дальше" }),
    ).toBeVisible();
    await expect(
      page.getByRole("region", { name: "Условия автора" }),
    ).toBeVisible();
  },
);

// A regular expression: a `/` in a cucumber expression is an alternation.
Then(
  /^the account gate «Заявка отправляется под той же учётной записью, что у врача» is shown with one action «Войти \/ Регистрация»$/,
  async ({ world }) => {
    const gate = state(world).visitor!.getByTestId("apply-gate");
    await expect(gate).toContainText(
      "Заявка отправляется под той же учётной записью, что у врача",
    );
    await expect(gate.getByRole("link")).toHaveCount(1);
    await expect(gate.getByRole("button")).toHaveCount(0);
    const action = gate.getByRole("link", { name: "Войти / Регистрация" });
    const href = new URL((await action.getAttribute("href")) ?? "", portal());
    expect(href.searchParams.get("returnTo")).toBe("/apply");
  },
);

Then("no form field is shown", async ({ world }) => {
  const page = state(world).visitor!;
  await expect(page.getByRole("textbox")).toHaveCount(0);
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  await expect(page.getByRole("combobox")).toHaveCount(0);
});

Then(
  "the page names no producer and links to no expert page",
  async ({ world }) => {
    const main = state(world).visitor!.locator("main");
    await expect(main).not.toContainText(/продюсер/iu);
    const hrefs = await main
      .locator("a")
      .evaluateAll((links) => links.map((a) => a.getAttribute("href") ?? ""));
    expect(hrefs.filter((href) => /\/experts?(\/|$|\?)/u.test(href))).toEqual(
      [],
    );
  },
);

// ── Sign-in returns to the form (EARS-3, EARS-4) ───────────────────────────

Given("a visitor is not signed in on «Подать заявку»", async ({ world }) => {
  const current = state(world);
  current.visitor = await newPage(current);
  const response = await current.visitor.goto(`${portal()}/apply`);
  expect(response?.status()).toBe(200);
  await expect(current.visitor.getByTestId("apply-gate")).toBeVisible();
});

When(
  /^the visitor signs in as "([^"]+)" through «Войти \/ Регистрация»$/,
  async ({ world }, label: string) => {
    const current = state(world);
    const account = await provision(label);
    // The account carries its name before this sign-in, as a returning doctor's
    // does: it is set once from another session through the profile write.
    const own = await newPage(current);
    await signInWithPassword(own, { loginPath: "/login" }, account, portal());
    const written = await own.evaluate(async (displayName) => {
      const res = await fetch("/v1/me/display-name", {
        method: "PUT",
        credentials: "include",
        headers: {
          accept: "application/json",
          "content-type": "application/json",
        },
        body: JSON.stringify({ displayName }),
      });
      return res.status;
    }, APPLICANTS[label]!.name);
    expect(written).toBe(200);
    await own.context().close();

    const page = current.visitor!;
    await signInThroughGate(page, account);
    current.expert = { ...account, page, posts: recordPosts(page) };
    current.experts.set(label, current.expert);
  },
);

Then("the visitor is back on «Подать заявку»", async ({ world }) => {
  const page = state(world).visitor!;
  await expect(page).toHaveURL(`${portal()}/apply`);
  await expect(page.getByTestId("apply-gate")).toHaveCount(0);
  await expect(page.getByLabel(/^Тема/)).toBeVisible();
});

Then(
  /^the form shows «Отправите как (.+) · ([^»]+)»$/,
  async ({ world }, name: string, label: string) => {
    const expert = expertOf(world, label);
    await expect(
      expert.page.getByText(`Отправите как ${name} · ${expert.email}`),
    ).toBeVisible();
  },
);

// ── The signed-in form (EARS-4 … EARS-8, EARS-10) ──────────────────────────

Given(
  /^the expert "([^"]+)" is signed in on «Подать заявку»$/,
  async ({ world }, label: string) => {
    await signedInExpert(world, label);
  },
);

Given(
  /^the expert "([^"]+)" is signed in on «Подать заявку» with the form filled$/,
  async ({ world }, label: string) => {
    const expert = await signedInExpert(world, label);
    await fillForm(world, expert.page);
  },
);

When(
  "the expert chooses the format «подкаст», ticks the consent, leaves «Тема» empty and taps «Отправить заявку»",
  async ({ world }) => {
    const { page } = currentExpert(world);
    await page.getByRole("button", { name: "подкаст" }).click();
    await tickConsent(page);
    await expect(page.getByLabel(/^Тема/)).toHaveValue("");
    await page.getByRole("button", { name: "Отправить заявку" }).click();
  },
);

When(
  "the expert fills the required fields, leaves the consent unticked and taps «Отправить заявку»",
  async ({ world }) => {
    const { page } = currentExpert(world);
    await fillRequired(world, page);
    await expect(
      page.getByRole("checkbox", { name: CONSENT_LABEL }),
    ).not.toBeChecked();
    await page.getByRole("button", { name: "Отправить заявку" }).click();
  },
);

Then("nothing is sent", async ({ world }) => {
  const expert = currentExpert(world);
  // The field error is the form's answer to the tap. Only once it shows has
  // the tap been handled, so a send it made would already be recorded.
  await expect(expert.page.locator('p[id$="-error"]').first()).toBeVisible();
  expect(expert.posts).toHaveLength(0);
  expect(await storedOf(expert.email)).toEqual([]);
});

Then("«Тема» shows what to fix and receives focus", async ({ world }) => {
  const { page } = currentExpert(world);
  await expect(page.getByText("Укажите тему заявки")).toBeVisible();
  await expect(page.getByLabel(/^Тема/)).toBeFocused();
});

Then("the format «подкаст» is still chosen", async ({ world }) => {
  const { page } = currentExpert(world);
  await expect(page.getByRole("button", { name: "подкаст" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(
    page.getByRole("checkbox", { name: CONSENT_LABEL }),
  ).toBeChecked();
});

Then(
  "the consent row shows «Отметьте согласие — без него заявку не отправить.»",
  async ({ world }) => {
    const { page } = currentExpert(world);
    await expect(
      page.getByText("Отметьте согласие — без него заявку не отправить."),
    ).toBeVisible();
    await expect(page.getByLabel(/^Тема/)).toHaveValue(
      state(world).typed!.topic,
    );
  },
);

Given("the server is unavailable", async ({ world }) => {
  const { page } = currentExpert(world);
  await page.route(`**${AUTHOR_POST}`, (route) =>
    route.abort("connectionrefused"),
  );
});

When("the expert taps «Отправить заявку»", async ({ world }) => {
  const { page } = currentExpert(world);
  await page.getByRole("button", { name: "Отправить заявку" }).click();
});

Then(/^the page shows «([^»]+)»$/, async ({ world }, text: string) => {
  await expectShown(currentExpert(world).page, text);
});

Then("every value is still in the form", async ({ world }) => {
  const { page } = currentExpert(world);
  const typed = state(world).typed!;
  await expect(page.getByLabel(/^Тема/)).toHaveValue(typed.topic);
  await expect(page.getByLabel("О себе")).toHaveValue(ABOUT);
  await expect(
    page.getByRole("button", { name: typed.format }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(
    page.getByRole("checkbox", { name: CONSENT_LABEL }),
  ).toBeChecked();
});

When(
  "the server is available again and the expert taps «Попробовать ещё раз»",
  async ({ world }) => {
    const { page } = currentExpert(world);
    await page.unroute(`**${AUTHOR_POST}`);
    await page.getByRole("button", { name: "Попробовать ещё раз" }).click();
  },
);

Then(
  "exactly one application is stored for that submission",
  async ({ world }) => {
    const expert = currentExpert(world);
    const keys = expert.posts.map((p) => p.headers()["idempotency-key"]);
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
    const stored = await storedOf(expert.email);
    expect(stored).toHaveLength(1);
    expect(stored[0]!.idempotency_key).toBe(keys[0]);
    expect(stored[0]!.kind).toBe("author");
    expect(stored[0]!.status).toBe("new");
    expect(stored[0]!.consent_record_id).not.toBeNull();
  },
);

Given(
  /^the expert "([^"]+)" has an application that is not closed$/,
  async ({ world }, label: string) => {
    const expert = await signedInExpert(world, label);
    const { id } = await sendApplication(world, expert);
    const [stored] = await rows<{ status: string }>(
      "SELECT status FROM applications WHERE id = $1",
      [id],
    );
    expect(stored?.status).not.toBe("closed");
  },
);

When("the expert opens «Подать заявку»", async ({ world }) => {
  const { page } = currentExpert(world);
  const response = await page.goto(`${portal()}/apply`);
  expect(response?.status()).toBe(200);
});

Then("the form is available", async ({ world }) => {
  const { page } = currentExpert(world);
  await expect(page.getByLabel(/^Тема/)).toBeEditable();
  await expect(page.getByLabel(/^Тема/)).toHaveValue("");
  await expect(
    page.getByRole("button", { name: "Отправить заявку" }),
  ).toBeEnabled();
});

// ── A sent application and its notices (EARS-4, EARS-6, EARS-7, EARS-9,
//    EARS-11, EARS-12) ─────────────────────────────────────────────────────

When(
  /^the expert fills «Тема» with "([^"]+)"$/,
  async ({ world }, topic: string) => {
    const { page } = currentExpert(world);
    await page.getByLabel(/^Тема/).fill(topic);
    state(world).typed = { topic, format: "" };
  },
);

When(
  /^chooses the specialty "([^"]+)" and the format «([^»]+)»$/,
  async ({ world }, specialty: string, format: string) => {
    const { page } = currentExpert(world);
    await page.getByRole("combobox").click();
    await page.getByRole("option", { name: specialty, exact: true }).click();
    await expect(page.getByRole("combobox")).toContainText(specialty);
    await page.getByRole("button", { name: format }).click();
    await expect(page.getByRole("button", { name: format })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    state(world).typed!.format = format;
  },
);

When("ticks the personal-data consent", async ({ world }) => {
  await tickConsent(currentExpert(world).page);
});

When("taps «Отправить заявку»", async ({ world }) => {
  const { page } = currentExpert(world);
  await page.getByRole("button", { name: "Отправить заявку" }).click();
});

Then(
  /^one application of kind "([^"]+)" with status "([^"]+)" is stored with its consent record$/,
  async ({ world }, kind: string, status: string) => {
    const stored = await storedApplication(world);
    expect(stored.kind).toBe(kind);
    expect(stored.status).toBe(status);
    const [consent] = await rows<{ purpose: string; same_user: boolean }>(
      `SELECT c.purpose, c.user_id = a.applicant_user_id AS same_user
         FROM applications a JOIN consent_records c ON c.id = a.consent_record_id
        WHERE a.id = $1`,
      [stored.id],
    );
    expect(consent).toEqual({
      purpose: "author-application-personal-data",
      same_user: true,
    });
  },
);

Then(
  "every active platform administrator receives one notification with the kind, the time and the link to the application in the admin",
  async ({ page, world }) => {
    const { id, topic } = application(world);
    // The api records `sent` only when the notice to every active account
    // holding `platform_admin` was accepted; one refusal records `failed`.
    expect((await settledNotices(id)).team_notice).toBe("sent");
    // The scenario's own administrator (the Background's fresh grant) is one
    // of them, and it received exactly one notice of this application.
    const mine = (await mailsOf(world.email!, "новая заявка: Автор")).filter(
      (text) => text.includes(`/applications/${id}`),
    );
    expect(mine).toHaveLength(1);
    const text = mine[0]!;
    expect(text).toContain("Вид заявки: Автор");
    const [stored] = await rows<{ submitted_at: Date }>(
      "SELECT submitted_at FROM applications WHERE id = $1",
      [id],
    );
    const time = new Intl.DateTimeFormat("ru-RU", {
      timeZone: "Europe/Moscow",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(stored!.submitted_at);
    expect(text).toMatch(new RegExp(`Получена: .+ в ${time} МСК`, "u"));
    state(world).teamNotice = text;

    // The link names the application on the admin sibling of the Academy
    // host. The job serves the Admin at ADMIN_ORIGIN, so the link's address
    // is opened there, as the signed-in administrator.
    const href = /https?:\/\/[^\s"<>]+\/applications\/[0-9a-f-]{36}/u.exec(
      text,
    );
    expect(href, "the notice carries the admin link").not.toBeNull();
    const link = new URL(href![0]);
    expect(link.hostname.split(".")[0]).toBe("admin");
    expect(link.pathname).toBe(`/applications/${id}`);
    await page.goto(new URL(link.pathname, ADMIN_ORIGIN).toString());
    await expect(page.getByTestId("application-heading")).toHaveText(topic);
  },
);

Then(
  "that notification names neither the topic nor the applicant",
  async ({ world }) => {
    const text = state(world).teamNotice!;
    const expert = currentExpert(world);
    expect(text).not.toContain(application(world).topic);
    expect(text.toLowerCase()).not.toContain(expert.email.toLowerCase());
    expect(text.toLowerCase()).not.toContain(
      expert.email.split("@")[0]!.toLowerCase(),
    );
  },
);

Then(
  /^"([^"]+)" receives the email «([^»]+)» that names no topic$/,
  async ({ world }, label: string, subject: string) => {
    const expert = expertOf(world, label);
    const { id, topic } = application(world);
    expect((await settledNotices(id)).receipt_notice).toBe("sent");
    const mails = await mailsOf(expert.email, subject);
    expect(mails).toHaveLength(1);
    expect(mails[0]).not.toContain(topic);
  },
);

// ── A failed team notification (EARS-11) ───────────────────────────────────

Given("the mailer refuses every message", async ({ world }) => {
  state(world).mailRefused = true;
  await setMailRefusal(true);
});

Then("the application is stored", async ({ world }) => {
  const stored = await storedApplication(world);
  expect(stored.kind).toBe("author");
  expect(stored.status).toBe("new");
  expect(stored.consent_record_id).not.toBeNull();
});

Then(
  "the admin list marks it «Команда не уведомлена»",
  async ({ page, world }) => {
    const current = state(world);
    const { id } = application(world);
    // The mark stands for an outcome the api recorded, never a pending send.
    const { team_notice } = await settledNotices(id);
    expect(team_notice).toBe(current.mailRefused ? "failed" : "skipped");
    if (current.mailRefused) {
      await setMailRefusal(false);
      current.mailRefused = false;
    }
    await openQueue(page, "Автор");
    await expect(
      page
        .getByTestId(`application-not-notified-${id}`)
        .filter({ visible: true }),
    ).toHaveText("Команда не уведомлена");
  },
);

// ── The queue (EARS-13 … EARS-17, EARS-20) ─────────────────────────────────

Given(
  "a platform administrator is signed in to the admin with a second factor",
  async ({ page, world }) => {
    // The Background signed this administrator in past its second factor.
    expect(
      world.email,
      "the Background signs the administrator in",
    ).toBeTruthy();
    const status = await page.evaluate(async () => {
      const res = await fetch("/v1/admin/applications", {
        credentials: "include",
        headers: { accept: "application/json" },
      });
      return res.status;
    });
    expect(status).toBe(200);
  },
);

Given(
  /^the expert "([^"]+)" has sent an application$/,
  async ({ world }, label: string) => {
    await sendApplication(world, await signedInExpert(world, label));
  },
);

When(
  "the administrator opens «Заявки» and filters «Автор»",
  async ({ page }) => {
    await openQueue(page, "Автор");
  },
);

Then(
  "the application is first in the list with its topic and status «Новая»",
  async ({ page, world }) => {
    const { id, topic } = application(world);
    const first = page
      .getByTestId("applications-table")
      .locator('[data-testid^="row-"]')
      .filter({ visible: true })
      .first();
    await expect(first).toHaveAttribute("data-testid", `row-${id}`);
    const row = queueRow(page, id);
    await expect(row).toContainText(topic);
    await expect(row).toContainText("Новая");
  },
);

When("the administrator opens it", async ({ page, world }) => {
  const { id } = application(world);
  await queueRow(page, id).click();
  await expect(page).toHaveURL(new RegExp(`/applications/${id}$`));
  await expect(page.getByTestId("application-heading")).toBeVisible();
});

Then(
  /^the detail shows every field sent, the consent version and the account "([^"]+)"$/,
  async ({ page, world }, label: string) => {
    const { id, topic } = application(world);
    const expert = expertOf(world, label);
    await expect(page.getByTestId("application-heading")).toHaveText(topic);
    const main = page.locator("main");
    await expect(main).toContainText(ABOUT);
    await expect(main).toContainText(/курс-сериал/iu);
    const [stored] = await rows<{ consent_version_tag: string }>(
      "SELECT consent_version_tag FROM applications WHERE id = $1",
      [id],
    );
    await expect(page.getByTestId("application-consent")).toContainText(
      stored!.consent_version_tag,
    );
    await expect(page.getByTestId("application-applicant")).toContainText(
      expert.email,
    );
  },
);

When(
  /^the administrator takes it into review, adds the note "([^"]+)" and closes it as «([^»]+)»$/,
  async ({ page, world }, note: string, outcome: string) => {
    await takeIntoReview(page);
    await addNote(page, note);
    application(world).note = note;
    await closeAs(page, outcome);
  },
);

Then(
  /^the application is closed with the outcome «([^»]+)» attributed to the administrator$/,
  async ({ page, world }, outcomeLabel: string) => {
    const { id } = application(world);
    await page.reload();
    await expect(page.getByTestId("application-status")).toContainText(
      outcomeLabel,
    );
    const [stored] = await rows<{
      status: string;
      outcome: string;
      closed_at: Date | null;
      by_admin: boolean;
    }>(
      `SELECT a.status, a.outcome, a.closed_at,
              a.status_changed_by = u.id AS by_admin
         FROM applications a, users u
        WHERE a.id = $1 AND lower(u.email) = lower($2)`,
      [id, world.email],
    );
    expect(stored).toMatchObject({
      status: "closed",
      outcome: OUTCOMES[outcomeLabel],
      by_admin: true,
    });
    expect(stored!.closed_at).not.toBeNull();
  },
);

Then(
  /^"([^"]+)" sees no note and no outcome on «Подать заявку»$/,
  async ({ world }, label: string) => {
    const { page } = expertOf(world, label);
    const response = await page.goto(`${portal()}/apply`);
    expect(response?.status()).toBe(200);
    const main = page.locator("main");
    await expect(page.getByLabel(/^Тема/)).toBeVisible();
    await expect(main).not.toContainText(application(world).note!);
    for (const word of ["Принята", "Отклонена", "Закрыта", "Истекла"])
      await expect(main).not.toContainText(word);
  },
);

Given(
  /^an application is closed as «([^»]+)»$/,
  async ({ page, world }, outcome: string) => {
    const { id } = await sendApplication(
      world,
      await signedInExpert(world, "anna@example.test"),
    );
    await openDetail(page, id);
    await takeIntoReview(page);
    await closeAs(page, outcome);
  },
);

When(
  "the administrator moves it to «На рассмотрении»",
  async ({ page, world }) => {
    const { id } = application(world);
    await openDetail(page, id);
    // A closed application offers no move at all; the move itself is then
    // sent as the Admin sends it — CSRF, idempotency key, the read version.
    await expect(page.getByTestId("application-take")).toHaveCount(0);
    await expect(page.getByTestId("application-close")).toHaveCount(0);
    state(world).refusal = await page.evaluate(async (applicationId) => {
      const path = `/v1/admin/applications/${applicationId}`;
      const read = await fetch(path, {
        credentials: "include",
        headers: { accept: "application/json" },
      });
      const csrf =
        document.cookie
          .split("; ")
          .find((pair) => pair.startsWith("__Host-ds_admin_csrf="))
          ?.split("=")[1] ?? "";
      const res = await fetch(`${path}/status`, {
        method: "POST",
        credentials: "include",
        headers: {
          accept: "application/json",
          "content-type": "application/json",
          "x-ds-admin-csrf": decodeURIComponent(csrf),
          "idempotency-key": crypto.randomUUID(),
          "if-match": read.headers.get("etag") ?? "",
        },
        body: JSON.stringify({ status: "in_review" }),
      });
      return { status: res.status, body: await res.text() };
    }, id);
  },
);

Then(
  "the move is refused and the application stays closed",
  async ({ page, world }) => {
    const { id } = application(world);
    const refusal = state(world).refusal!;
    expect(refusal.status, refusal.body).toBe(409);
    expect(refusal.body).toContain("APPLICATION_TRANSITION_NOT_ALLOWED");
    await page.reload();
    await expect(page.getByTestId("application-status")).toContainText(
      "Отклонена",
    );
    const [stored] = await rows<{ status: string; outcome: string }>(
      "SELECT status, outcome FROM applications WHERE id = $1",
      [id],
    );
    expect(stored).toEqual({ status: "closed", outcome: "declined" });
  },
);

Given(
  /^a staff member without the role "([^"]+)" is signed in to the admin$/,
  async ({ world }, role: string) => {
    expect(role).toBe("platform_admin");
    const current = state(world);
    const account = await bootstrapRegistrarAccount(ADMIN_ORIGIN);
    current.staff = await newPage(current, { baseURL: ADMIN_ORIGIN });
    await signInAsAdmin(current.staff, account);
  },
);

When("the staff member opens «Заявки»", async ({ world }) => {
  const staff = state(world).staff!;
  await staff.goto("/applications");
  state(world).refusal = await staff.evaluate(async () => {
    const res = await fetch("/v1/admin/applications", {
      credentials: "include",
      headers: { accept: "application/json" },
    });
    return { status: res.status, body: await res.text() };
  });
});

Then("access is refused", async ({ world }) => {
  const staff = state(world).staff!;
  const refusal = state(world).refusal!;
  expect(refusal.status, refusal.body).toBe(403);
  // The admin shell refuses the whole «Заявки» section before the list loads.
  await expect(
    staff.getByText("У этой учётной записи нет доступа к этому разделу."),
  ).toBeVisible();
  await expect(staff.locator('[data-testid^="row-"]')).toHaveCount(0);
});

Given(
  /^the expert "([^"]+)" has a closed application$/,
  async ({ page, world }, label: string) => {
    const { id } = await sendApplication(
      world,
      await signedInExpert(world, label),
    );
    await openDetail(page, id);
    await takeIntoReview(page);
    const note = `Позвонить во вторник · ${state(world).marker}`;
    await addNote(page, note);
    application(world).note = note;
    await closeAs(page, "Принята");
  },
);

When(
  "the administrator erases the applicant's personal data on it",
  async ({ page, world }) => {
    await openDetail(page, application(world).id);
    await page.getByTestId("application-erase").click();
    const dialog = page.getByTestId("application-erase-dialog");
    await dialog.getByTestId("application-erase-submit").click();
    await expect(dialog).toBeHidden();
  },
);

Then(
  "the application shows «Персональные данные стёрты» and keeps its kind, status and outcome",
  async ({ page, world }) => {
    const { id, topic } = application(world);
    await page.reload();
    await expect(page.getByTestId("application-erased")).toHaveText(
      "Персональные данные стёрты",
    );
    await expect(page.getByTestId("application-status")).toContainText(
      "Принята",
    );
    await expect(page.locator("main")).not.toContainText(topic);
    const [stored] = await rows<{
      kind: string;
      status: string;
      outcome: string;
      erased: boolean;
    }>(
      `SELECT kind, status, outcome,
              pd_erased_at IS NOT NULL AND applicant_user_id IS NULL
                AND subject_line IS NULL AND payload = '{"erased": true}'::jsonb
                AS erased
         FROM applications WHERE id = $1`,
      [id],
    );
    expect(stored).toEqual({
      kind: "author",
      status: "closed",
      outcome: "accepted",
      erased: true,
    });
  },
);

Then("its notes read the erasure sentinel", async ({ page, world }) => {
  const { id, note } = application(world);
  const notes = page.getByTestId("application-notes");
  await expect(notes).toContainText(ERASED_NOTE);
  await expect(notes).not.toContainText(note!);
  const stored = await rows<{ body: string }>(
    "SELECT body FROM application_notes WHERE application_id = $1",
    [id],
  );
  expect(stored.length).toBeGreaterThan(0);
  expect(stored.map((n) => n.body)).toEqual(stored.map(() => ERASED_NOTE));
});

// ── The interim partnership records (EARS-18, EARS-19) ─────────────────────
// The records arrive only through the operator's one-off import CLI. The
// journey writes them in the interim store's own shape (`<id>.json`, the
// retired portal file store's record) and runs the CLI the runbook names
// against the job's database — it boots the api's Nest graph on the job env,
// as the api itself does.

function interim(world: AdminWorld) {
  const value = state(world).interim;
  if (!value) throw new Error("No interim records were written");
  return value;
}

Given(
  /^the interim submissions directory holds (\d+) partnership records$/,
  async ({ world }, count: string) => {
    const current = state(world);
    const directory = await mkdtemp(join(tmpdir(), "e2e-4620-partnership-"));
    const ids: string[] = [];
    for (let i = 0; i < Number(count); i++) {
      const id = randomUUID();
      const acceptedAt = new Date().toISOString();
      ids.push(id);
      await writeFile(
        join(directory, `${id}.json`),
        JSON.stringify({
          id,
          acceptedAt,
          idempotencyKey: id,
          name: `Ирина Партнёрова ${i + 1}`,
          companyOrClinic: `ООО «Фарма ${current.marker}»`,
          contact: `e2e-4620-${current.marker}-${i}@pharma.test`,
          role: "Компания",
          consent: {
            purpose: PARTNERSHIP_CONSENT_PURPOSE,
            versionTag: PARTNERSHIP_CONSENT_VERSION_TAG,
            text: "Согласен(а) на обработку персональных данных в соответствии со 152-ФЗ.",
            textSha256: "0".repeat(64),
            policyUrl: "https://doctor.school/index/privacy-pay",
            accepted: true,
            acceptedAt,
          },
        }),
      );
    }
    current.interim = { directory, ids, reports: [] };
  },
);

When("the operator runs the partnership import twice", async ({ world }) => {
  const records = interim(world);
  const root = resolve(process.cwd(), "../..");
  for (let run = 0; run < 2; run++) {
    const { stdout } = await promisify(execFile)(
      process.execPath,
      [
        resolve(root, "node_modules/tsx/dist/cli.mjs"),
        resolve(
          root,
          "apps/api/src/applications/import-partnership-records.main.ts",
        ),
        records.directory,
      ],
      {
        cwd: resolve(root, "apps/api"),
        env: process.env,
        timeout: 120_000,
        maxBuffer: 8 * 1024 * 1024,
      },
    );
    const line = stdout.trim().split("\n").pop() ?? "";
    records.reports.push(JSON.parse(line) as ImportReport);
  }
});

Then(
  /^(\d+) applications of kind "([^"]+)" are stored$/,
  async ({ world }, count: string, kind: string) => {
    const { ids, reports } = interim(world);
    expect(reports[0]).toEqual({
      imported: Number(count),
      alreadyPresent: 0,
      invalid: [],
    });
    const stored = await rows<{ kind: string; status: string }>(
      "SELECT kind, status FROM applications WHERE legacy_record_id = ANY($1::uuid[])",
      [ids],
    );
    expect(stored).toHaveLength(Number(count));
    for (const row of stored) expect(row).toEqual({ kind, status: "new" });
  },
);

Then(
  /^the second run reports (\d+) already present$/,
  async ({ world }, count: string) => {
    expect(interim(world).reports[1]).toEqual({
      imported: 0,
      alreadyPresent: Number(count),
      invalid: [],
    });
  },
);

Then("no team notification is sent for them", async ({ world }) => {
  const stored = await rows<{
    id: string;
    team_notice: string;
    receipt_notice: string;
  }>(
    `SELECT id, team_notice, receipt_notice FROM applications
      WHERE legacy_record_id = ANY($1::uuid[])`,
    [interim(world).ids],
  );
  for (const row of stored)
    expect(row).toMatchObject({
      team_notice: "imported",
      receipt_notice: "not_applicable",
    });
  // Nor did the scenario's administrator receive a notice naming any of them.
  const notices = await mailsOf(world.email!, "новая заявка");
  for (const row of stored)
    expect(
      notices.filter((text) => text.includes(`/applications/${row.id}`)),
    ).toEqual([]);
});

Then(
  "the admin list shows no «Команда не уведомлена» mark on them",
  async ({ page, world }) => {
    const stored = await rows<{ id: string }>(
      "SELECT id FROM applications WHERE legacy_record_id = ANY($1::uuid[])",
      [interim(world).ids],
    );
    await page.goto("/applications");
    await page
      .getByTestId("applications-kind")
      .selectOption({ value: "partnership" });
    for (const { id } of stored) {
      await expect(queueRow(page, id).filter({ visible: true })).toBeVisible();
      await expect(
        page.getByTestId(`application-not-notified-${id}`),
      ).toHaveCount(0);
    }
  },
);

// ── A phone (EARS-22) ──────────────────────────────────────────────────────

Given(
  /^the viewport is (\d+) px wide$/,
  async ({ page, world }, width: string) => {
    const viewport = { width: Number(width), height: 844 };
    state(world).viewport = viewport;
    await page.setViewportSize(viewport);
  },
);

When(
  "a visitor opens «Подать заявку» and a platform administrator opens «Заявки»",
  async ({ page, world }) => {
    const current = state(world);
    current.visitor = await newPage(current);
    const response = await current.visitor.goto(`${portal()}/apply`);
    expect(response?.status()).toBe(200);
    await expect(current.visitor.getByTestId("apply-gate")).toBeVisible();
    await openQueue(page);
  },
);

Then("neither page scrolls horizontally", async ({ page, world }) => {
  await expectNoSideScroll(state(world).visitor!);
  await expectNoSideScroll(page);
});

Then("both pass the accessibility check", async ({ page, world }) => {
  await expectStorefrontAxeClean(state(world).visitor!);
  await expectAdminAxeClean(page);
});

When(
  /^the expert "([^"]+)" signs in on «Подать заявку» and taps «Отправить заявку» with the form empty$/,
  async ({ world }, label: string) => {
    const { page, posts } = await signedInExpert(world, label);
    await expect(page.getByLabel(/^Тема/)).toHaveValue("");
    await page.getByRole("button", { name: "Отправить заявку" }).click();
    await expect(page.getByText("Укажите тему заявки")).toBeVisible();
    await expect(
      page.getByText("Отметьте согласие — без него заявку не отправить."),
    ).toBeVisible();
    expect(posts).toHaveLength(0);
  },
);

When(
  "the expert fills the form and taps «Отправить заявку»",
  async ({ world }) => {
    await sendApplication(world, currentExpert(world));
  },
);

When("the administrator opens the application", async ({ page, world }) => {
  await openDetail(page, application(world).id);
});

Then(
  /^(the form with its errors|the confirmation|the application detail) does not scroll horizontally and passes the accessibility check$/,
  async ({ page, world }, screen: string) => {
    if (screen === "the application detail") {
      await expectNoSideScroll(page);
      await expectAdminAxeClean(page);
      return;
    }
    const expert = currentExpert(world).page;
    await expectNoSideScroll(expert);
    await expectStorefrontAxeClean(expert);
  },
);

// ── The doctor storefront (EARS-2) ─────────────────────────────────────────

When(
  /^a visitor opens "([^"]+)" on doctor\.school$/,
  async ({ world }, path: string) => {
    const origin = process.env.E2E_DOCTOR_URL;
    if (!origin) throw new Error("E2E_DOCTOR_URL names the doctor storefront");
    const current = state(world);
    current.visitor = await newPage(current, { baseURL: origin });
    const response = await current.visitor.goto(path);
    current.doctor = { path, status: response?.status() ?? 0 };
  },
);

Then("the doctor storefront not-found page is shown", async ({ world }) => {
  const current = state(world);
  const { path, status } = current.doctor!;
  expect(status, `HTTP status of ${path} on the doctor storefront`).toBe(404);
  await expectStorefrontNotFound(current.visitor!, path, "guest");
  await expect(current.visitor!.locator("main")).not.toContainText(
    "Заявка автора",
  );
});
