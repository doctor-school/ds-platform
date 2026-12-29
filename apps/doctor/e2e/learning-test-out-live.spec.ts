import AxeBuilder from "@axe-core/playwright";
import { MAIN_LANDMARK_RULES } from "@ds/e2e";
import {
  adminCall,
  authorJourneyCourse,
  deleteJourneyAccounts,
  openRulesEditor,
  retireRequiredEventsCourse,
  type JourneyCourse,
} from "@ds/e2e/admin-events";
import { registerSignedInAccount } from "@ds/e2e/host-sign-in";
import { expectPhoneKeyboardReach } from "@ds/e2e/keyboard-walk";
import { settleClientTurn, waitForClientReady } from "@ds/e2e/page-ready";
import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Page,
} from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { requireLiveStandEnv } from "./support/live-stand-env";

/**
 * 024 EARS-20 (#4014) — a lesson's test-out on the REAL admin → NestJS →
 * Postgres → doctor-host path. Staff author a course of three lessons in strict
 * order; lesson 2 has a test-out test of 2 questions, the pass mark is 80 % and
 * the pause after a fail is 60 minutes.
 *
 *  - a guest who opens the test-out address gets the registration gate with
 *    this address as the return target, and no question;
 *  - a doctor opens the test from the path, reloads in the middle of it and
 *    answers half (reject): 50 %, the pause and the way on; the path says so
 *    above itself and every node of it reads as before; the address opened
 *    again shows the pause, no question; a lesson without a test-out test
 *    offers none;
 *  - another doctor answers everything (accept): lessons 1 and 2 are done,
 *    «Вы здесь» is on lesson 3, the path shows the credit above itself and in
 *    the summary of lesson 2.
 *
 * Every run authors its own course and doctors, and at its end unpublishes the
 * course (it has no delete) and, on a local stand, deletes the accounts at the
 * IdP: a repeated run on the same database starts clean. Desktop 1280 px and phone 390 px, no
 * horizontal scroll, axe clean; `E2E_THEME=dark` runs it dark.
 *
 * Canvases: `design-source/doctor-course.dc.html`, `design-source/doctor-lesson.dc.html`.
 *
 * ENV SET (`requireLiveStandEnv`: bare → skip, partial → loud failure):
 * E2E_DOCTOR_URL, E2E_ADMIN_URL, MAILPIT_URL, IDP_ISSUER, and the staff member of
 * `openRulesEditor` (`@ds/e2e/admin-events`): the stage agent admin on a slot,
 * an account granted with IDP_SERVICE_TOKEN and IDP_PROJECT_ID on a local stand.
 *   E2E_SHOT_DIR=<dir> pnpm --filter @ds/doctor exec \
 *   playwright test --config=playwright.learning-live.config.ts learning-test-out
 */

requireLiveStandEnv([
  "E2E_DOCTOR_URL",
  "E2E_ADMIN_URL",
  "MAILPIT_URL",
  "IDP_ISSUER",
]);

// The slot reports are published: keep the staff sign-in and MFA out of them.
test.use({
  actionTimeout: 20_000,
  trace: "off",
  screenshot: "off",
  video: "off",
});
test.describe.configure({ mode: "serial" });

const DOCTOR_URL = (process.env.E2E_DOCTOR_URL ?? "").replace(/\/$/, "");
const SHOT_DIR = process.env.E2E_SHOT_DIR;
const DARK = process.env.E2E_THEME === "dark";
const DARK_INIT = () => {
  try {
    localStorage.setItem("ds-theme", "dark");
  } catch {
    /* storage blocked: the class below still applies */
  }
  document.documentElement?.classList.add("dark");
};
const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };

const QUESTIONS = [
  {
    text: "Какой тест точнее всего показывает разрыв передней крестообразной связки?",
    right: "Тест Лахмана",
    wrong: "Тест Апли",
  },
  {
    text: "Когда после операции разрешают бег по прямой?",
    right: "Не раньше 12 недель",
    wrong: "Через 2 недели",
  },
] as const;
const NODE_LINK = "Перейти сюда — сдать тест по пропущенному";

/** Both widths: nothing scrolls sideways, axe is clean, a picture when asked for. */
async function screen(page: Page, name: string) {
  for (const [size, tag] of [
    [PHONE, "390"],
    [DESKTOP, "1280"],
  ] as const) {
    await page.setViewportSize(size);
    await waitForClientReady(page);
    await settleClientTurn(page);
    // A hover caught mid-transition reads as a contrast failure.
    await page.mouse.move(0, 0);
    await page.evaluate(() =>
      Promise.all(
        document
          .getAnimations()
          .filter((a) => a.effect?.getTiming().iterations !== Infinity)
          .map((a) => a.finished.catch(() => undefined)),
      ),
    );
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
      `${name}: the page scrolls sideways at ${tag} px`,
    ).toBe(true);
    const { violations } = await new AxeBuilder({ page })
      .options({ rules: MAIN_LANDMARK_RULES })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      // #2189 / #2180 — the shell's own exclusions, as in learning-lesson-events-live.spec.ts.
      .exclude('[data-testid="shell-topbar"]')
      .exclude('[data-testid="footer-giant"]')
      .analyze();
    expect(
      violations.map(
        (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`,
      ),
      `${name}: axe at ${tag} px`,
    ).toEqual([]);
    if (size === PHONE) await expectPhoneKeyboardReach(page, name);
    if (!SHOT_DIR) continue;
    mkdirSync(SHOT_DIR, { recursive: true });
    await page.screenshot({
      path: join(
        SHOT_DIR,
        `test-out-${name}-${tag}-${DARK ? "dark" : "light"}.png`,
      ),
      fullPage: true,
    });
  }
}

const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const contexts: BrowserContext[] = [];
const emails: string[] = [];
let editor: Page | undefined;
let course: JourneyCourse | undefined;

/** One admin write that must succeed. */
async function write(
  page: Page,
  method: "POST" | "PUT",
  path: string,
  version: number,
  body?: unknown,
) {
  const r = await adminCall(page, method, path, { version, body });
  expect(
    r.status,
    `${method} ${path} → ${JSON.stringify(r.json)}`,
  ).toBeLessThan(300);
}

/** Three lessons in strict order, a test-out test on the second; lessons 2 and 3 go out after it is written. */
async function authorTestOutCourse(page: Page): Promise<JourneyCourse> {
  const L = "/v1/admin/learning";
  const made = await authorJourneyCourse(page, {
    run,
    lessons: ["Осмотр колена", "Разрыв ПКС", "Реабилитация"],
    drafts: 2,
    documentKind: "none",
  });
  // Known before the rest is written: a failure below still takes the course off the storefront.
  course = made;
  const [, second, third] = made.lessonIds as [string, string, string];
  const versionOf = async (id: string) =>
    (await adminCall(page, "GET", `${L}/lessons/${id}`)).json.version;
  await write(
    page,
    "PUT",
    `${L}/lessons/${second}/test-out`,
    await versionOf(second),
    {
      questions: QUESTIONS.map((q) => ({
        text: q.text,
        options: [
          { text: q.wrong, correct: false },
          { text: q.right, correct: true },
        ],
      })),
    },
  );
  const rules = await adminCall<{
    layerVersion: number;
    values: Record<string, unknown>;
  }>(page, "GET", `${L}/rules/course/${made.id}`);
  await write(
    page,
    "PUT",
    `${L}/rules/course/${made.id}`,
    rules.json.layerVersion,
    {
      values: {
        ...rules.json.values,
        order: "strict",
        "test.threshold": 80,
        "testOut.allowed": true,
        "testOut.pauseMin": 60,
      },
    },
  );
  for (const id of [second, third])
    await write(
      page,
      "POST",
      `${L}/lessons/${id}/publish`,
      await versionOf(id),
    );
  return made;
}

async function signedInDoctor(browser: Browser, tag: string): Promise<Page> {
  const account = {
    email: `e2e-4014-${tag}-${run}@ds.test`,
    password: `Doc-${run}-aA1!`,
  };
  emails.push(account.email);
  const page = await registerSignedInAccount(
    browser,
    "doctor",
    DOCTOR_URL,
    account,
  );
  contexts.push(page.context());
  if (DARK) await page.context().addInitScript(DARK_INIT);
  await page.setViewportSize(DESKTOP);
  return page;
}

async function storefront(browser: Browser): Promise<Page> {
  const context = await browser.newContext({
    viewport: DESKTOP,
    locale: "ru-RU",
  });
  contexts.push(context);
  if (DARK) await context.addInitScript(DARK_INIT);
  return context.newPage();
}

const courseUrl = () => `${DOCTOR_URL}/courses/${course!.slug}`;
const testOutUrl = (lesson: number) =>
  `${courseUrl()}/test-outs/${course!.lessonIds[lesson - 1]}`;
const open = async (page: Page, url: string) => {
  await page.goto(url);
  await waitForClientReady(page);
};
const summary = (page: Page) =>
  page.getByRole("region", { name: "Выбранный шаг пути" });

/** Every node of the path in order, as it is named: «Урок N, шаг K. Тест. Название. Статус». */
const nodeLabels = (page: Page): Promise<string[]> =>
  page
    .locator('#path button[id^="node-"]')
    .evaluateAll((nodes) =>
      nodes.map((n) => n.getAttribute("aria-label") ?? ""),
    );

/** No question of the test is on screen, whole or in part. */
async function noQuestion(page: Page) {
  await expect(page.getByText(/^Вопрос \d+ из \d+$/)).toHaveCount(0);
  await expect(page.getByRole("radiogroup")).toHaveCount(0);
  for (const q of QUESTIONS)
    await expect(page.getByText(q.text, { exact: true })).toHaveCount(0);
}

/** From the path to the first question: the link at lesson 2, its summary, the start. */
async function openTestFromPath(page: Page) {
  await open(page, courseUrl());
  // Lesson 3 has no test-out test: the link stands at lesson 2 alone.
  await expect(page.getByRole("button", { name: NODE_LINK })).toHaveCount(1);
  await page.getByRole("button", { name: NODE_LINK }).click();
  await expect(
    summary(page).getByText("Досрочная сдача", { exact: true }),
  ).toBeVisible();
}

async function startFromSummary(page: Page) {
  await summary(page)
    .getByRole("link", { name: "Начать досрочную сдачу" })
    .click();
  await page.waitForURL(testOutUrl(2));
  await expect(
    page.getByRole("heading", { name: "Тест по уроку 2" }),
  ).toBeVisible();
}

/** Answers the test, the first `right` questions served correctly. */
async function answer(page: Page, right: number) {
  for (let i = 0; i < QUESTIONS.length; i++) {
    await expect(
      page.getByText(`Вопрос ${i + 1} из ${QUESTIONS.length}`),
    ).toBeVisible();
    // The draw may serve them in any order.
    const known = page.getByText(
      new RegExp(QUESTIONS.map((q) => q.text.replace(/[?]/g, "\\?")).join("|")),
    );
    const text = (await known.first().textContent())!.trim();
    const q = QUESTIONS.find((x) => x.text === text)!;
    await page
      .getByRole("radiogroup")
      .getByText(i < right ? q.right : q.wrong, { exact: true })
      .click();
    await page.getByRole("button", { name: "Ответить" }).click();
  }
}

test.beforeAll(async ({ browser }) => {
  test.setTimeout(240_000);
  const staff = await openRulesEditor(browser);
  contexts.push(staff.page.context());
  emails.push(...staff.emails);
  editor = staff.page;
  await authorTestOutCourse(editor);
});

test.afterAll(async () => {
  test.setTimeout(120_000);
  try {
    if (editor) await retireRequiredEventsCourse(editor, course, []);
  } finally {
    for (const context of contexts) await context.close();
    await deleteJourneyAccounts(emails);
  }
});

test("024 EARS-20, EARS-22: a guest who opens the test-out address gets the registration gate that leads back to it, and no question", async ({
  browser,
}) => {
  const guest = await storefront(browser);
  await open(guest, courseUrl());
  await expect(guest.getByRole("button", { name: NODE_LINK })).toHaveCount(0);

  await open(guest, testOutUrl(2));
  await expect(
    guest.getByText("Чтобы пройти урок, нужна регистрация. Вернём вас сюда.", {
      exact: true,
    }),
  ).toBeVisible();
  const gate = guest.locator("#gate").getByRole("link", {
    name: "Зарегистрироваться",
  });
  expect(decodeURIComponent((await gate.getAttribute("href")) ?? "")).toContain(
    new URL(testOutUrl(2)).pathname,
  );
  await noQuestion(guest);
  await expect(
    guest.getByRole("button", { name: "Начать досрочную сдачу" }),
  ).toHaveCount(0);
  await screen(guest, "guest");
});

test("024 EARS-20: a failed test-out leaves the path as it was and names the pause", async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const page = await signedInDoctor(browser, "fail");
  await openTestFromPath(page);
  await screen(page, "offer");
  const before = await nodeLabels(page);
  expect(before[1]).toMatch(/^Урок 2, шаг 1\. .*\. Закрыт$/);

  await startFromSummary(page);
  await expect(page.getByText("Вопрос 1 из 2")).toBeVisible();
  await screen(page, "question");
  // A reload in the middle of the test comes back to the open attempt.
  await page.reload();
  await waitForClientReady(page);
  await answer(page, 1);

  const card = page.getByTestId("test-out");
  const failed = async () => {
    await expect(card).toContainText("Досрочная сдача: 50 % при пороге 80 %.");
    await expect(card).toContainText(
      "Досрочная сдача не засчитана — на пути ничего не изменилось.",
    );
    // The minute may turn while the test looks at it.
    await expect(card).toContainText(
      /Следующая попытка досрочной сдачи — через (60|59|58)\sминут\./,
    );
    await expect(
      card.getByRole("link", { name: "Продолжить с урока 1, шаг 1" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Начать досрочную сдачу" }),
    ).toHaveCount(0);
  };
  await failed();
  await screen(page, "failed");
  // The pause holds when the address is opened again: no question, no start.
  await open(page, testOutUrl(2));
  await failed();
  await noQuestion(page);

  await open(page, courseUrl());
  expect(await nodeLabels(page)).toEqual(before);
  await expect(page.getByTestId("test-out-band")).toContainText(
    /Досрочная сдача урока 2 не засчитана: 50\s% при пороге 80\s%\. Следующая попытка — через \d+\sминут[уы]?; продолжайте с урока 1\./,
  );
  await expect(page.getByRole("button", { name: NODE_LINK })).toHaveCount(0);
  await page.getByRole("button", { name: /^Урок 2, шаг 1\. / }).click();
  await expect(summary(page)).toContainText(
    "Досрочная сдача не засчитана: 50 % при пороге 80 %.",
  );
  await expect(
    summary(page).getByRole("link", { name: "Начать досрочную сдачу" }),
  ).toHaveCount(0);
  await screen(page, "path-paused");

  // A lesson without a test-out test offers none at its address either.
  await open(page, testOutUrl(3));
  await expect(
    page.getByText("Досрочная сдача урока 3 сейчас недоступна.", {
      exact: true,
    }),
  ).toBeVisible();
  await noQuestion(page);
  await page.getByRole("link", { name: "К пути курса", exact: true }).click();
  await page.waitForURL(courseUrl());
});

test("024 EARS-20: a passed test-out credits the lesson and the one skipped before it, and «Вы здесь» moves on", async ({
  browser,
}) => {
  test.setTimeout(240_000);
  // A doctor of their own: the other doctor's fail and pause are not theirs.
  const page = await signedInDoctor(browser, "pass");
  await openTestFromPath(page);
  for (const label of await nodeLabels(page))
    expect(label).not.toMatch(/Пройден/);
  await startFromSummary(page);
  await answer(page, QUESTIONS.length);

  const card = page.getByTestId("test-out");
  await expect(
    card.getByText("Урок 2 засчитан", { exact: true }),
  ).toBeVisible();
  await expect(card).toContainText("Досрочная сдача: 100 % при пороге 80 %.");
  await expect(card).toContainText(
    "Вместе с уроком 2 засчитаны пропущенные шаги урока 1. Дальше по пути — урок 3.",
  );
  await screen(page, "passed");

  await card.getByRole("link", { name: "К пути курса — урок 3" }).click();
  await expect(page.getByTestId("test-out-band")).toContainText(
    "Досрочная сдача: 100 % при пороге 80 %. Засчитаны урок 2 и пропущенные шаги урока 1.",
  );
  await expect(summary(page)).toContainText("Засчитан досрочно");
  await waitForClientReady(page);
  const after = await nodeLabels(page);
  expect(after[0]).toMatch(/^Урок 1, шаг 1\. .*\. Пройден$/);
  expect(after[1]).toMatch(/^Урок 2, шаг 1\. .*\. Пройден$/);
  expect(after[2]).toMatch(/^Урок 3, шаг 1\. .*\. Вы здесь$/);
  await screen(page, "path-passed");

  // The credit is stored: the address opened again shows the pass, not the test.
  await open(page, testOutUrl(2));
  await expect(
    card.getByText("Урок 2 засчитан", { exact: true }),
  ).toBeVisible();
  await noQuestion(page);
});
