import AxeBuilder from "@axe-core/playwright";
import { MAIN_LANDMARK_RULES } from "@ds/e2e";
import {
  deleteJourneyAccounts,
  openRulesEditor,
  retireRequiredEventsCourse,
} from "@ds/e2e/admin-events";
import { registerSignedInAccount } from "@ds/e2e/host-sign-in";
import { expectPhoneKeyboardReach } from "@ds/e2e/keyboard-walk";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { requireLiveStandEnv } from "./support/live-stand-env";

/**
 * 024 EARS-8, EARS-15, EARS-18 (#4014), EARS-19 (#4482) — the lesson's entry test on the REAL
 * admin → NestJS → Postgres → doctor-host path. Staff author a one-lesson
 * course through the admin API (no fixture SQL): the entry test (2 questions)
 * → a video → the exit test, with `test.entryRequired` on, and publish it.
 *
 *  - the entry test does not count (`test.entryCounts` off): the doctor sees
 *    the other steps locked with «Шаги 2–3 откроются после входного теста — при
 *    любом результате.» under the strip; the video opened directly shows the
 *    reason, the entry test's facts and «К входному тесту» — no player
 *    (reject); «К входному тесту» leads to the intro with «Результат входного
 *    теста не влияет на зачёт урока. После отправки вы увидите итог в
 *    процентах — без разбора ответов.» and a kicker with no pass mark; every
 *    answer wrong submits it and the result is blind (EARS-19): «Ответы
 *    приняты» and «Входной тест: 0 %.» only — no pass mark, verdict or
 *    answers —, the same after a reload, and «Перейти к шагу 2 — микролекция» opens
 *    the video (accept);
 *  - the entry test counts (`test.entryCounts` on): the intro shows the
 *    counts alert with the pass mark; a fail asks for a retake after the steps
 *    (reject), «Повторить тест» with every answer right passes it — «Входной
 *    тест сдан» (accept).
 *
 * Canvas: `design-source/doctor-lesson.dc.html` — `entryLockNote`,
 * `entryLockedView`, `entryIntro`, `entryResult` (owner GO #4014
 * c.7334706797); `entryBlind` (Stage A «Го» #4482 c.7347959086). Desktop 1280 px and phone 390 px, axe clean;
 * `E2E_THEME=dark` runs the same journey in the dark theme.
 *
 * ENV SET (`requireLiveStandEnv`: bare → skip, partial → loud failure):
 * E2E_DOCTOR_URL, E2E_ADMIN_URL, MAILPIT_URL, IDP_ISSUER, and the staff member of
 * `openRulesEditor` (`@ds/e2e/admin-events`): the stage agent admin on a slot,
 * an account granted with IDP_SERVICE_TOKEN and IDP_PROJECT_ID on a local stand.
 * Harness: the `learning-path-live.spec.ts` stand (api, doctor host, sign-in
 * host) plus the admin host at `E2E_ADMIN_URL`.
 *   E2E_SHOT_DIR=.github/ui-evidence/4014 pnpm --filter @ds/doctor exec \
 *   playwright test --config=playwright.learning-live.config.ts learning-entry-test
 */

requireLiveStandEnv(["E2E_DOCTOR_URL", "E2E_ADMIN_URL", "MAILPIT_URL", "IDP_ISSUER"]);

// The slot reports are published: keep the staff sign-in and MFA out of them.
test.use({ trace: "off", screenshot: "off", video: "off" });

const DOCTOR_URL = (process.env.E2E_DOCTOR_URL ?? "").replace(/\/$/, "");
const SHOT_DIR = process.env.E2E_SHOT_DIR;
const DARK = process.env.E2E_THEME === "dark";
const DARK_INIT = () => {
  try {
    localStorage.setItem("ds-theme", "dark");
  } catch {
    /* storage blocked: the class below still applies */
  }
  document.documentElement.classList.add("dark");
};
const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };
const RUN = `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;

async function shoot(page: Page, name: string) {
  if (!SHOT_DIR) return;
  mkdirSync(SHOT_DIR, { recursive: true });
  await page.screenshot({ path: join(SHOT_DIR, `${name}${DARK ? "-dark" : ""}.png`), fullPage: true });
}

async function axeClean(page: Page) {
  // The pointer is left where the last click was, over whatever button replaced the clicked one: a
  // hover transition caught mid-way reads as a contrast failure. The scan is of the resting state.
  await page.mouse.move(0, 0);
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  );
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
  const { violations } = await new AxeBuilder({ page })
    .options({ rules: MAIN_LANDMARK_RULES })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    // #2189 / #2180 — the same shared-shell leaf exclusions as learning-path-live.spec.ts.
    .exclude('[data-testid="shell-topbar"]')
    .exclude('[data-testid="footer-giant"]')
    .analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
}

/** Axe at both widths and a capture of each; the page is left at desktop width. */
async function evidence(page: Page, name: string) {
  await axeClean(page);
  await shoot(page, `${name}-1280`);
  await page.setViewportSize(PHONE);
  const spill = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  expect(spill, `${name}: the phone width side-scrolls`).toBe(false);
  // A fact value never spills out of its box (a nowrap value is wider than a third of the phone column).
  const spilled = await page.evaluate(() =>
    [...document.querySelectorAll("dl dd")]
      .filter((dd) => dd.scrollWidth > dd.clientWidth + 1)
      .map((dd) => dd.textContent),
  );
  expect(spilled, `${name}: a fact value spills out of its box at the phone width`).toEqual([]);
  await axeClean(page);
  await expectPhoneKeyboardReach(page, name);
  await shoot(page, `${name}-390`);
  await page.setViewportSize(DESKTOP);
}

interface Reply {
  status: number;
  etag: string | null;
  json: any; // eslint-disable-line @typescript-eslint/no-explicit-any
}

/** One admin API call from the admin origin: CSRF + `Idempotency-Key` on a write. */
async function api(
  page: Page,
  method: "GET" | "POST" | "PUT" | "PATCH",
  path: string,
  payload?: unknown,
  ifMatch?: string | null,
): Promise<Reply> {
  return page.evaluate(
    async ({ method, path, payload, ifMatch }) => {
      const csrf =
        document.cookie
          .split("; ")
          .find((pair) => pair.startsWith("__Host-ds_admin_csrf="))
          ?.split("=")[1] ?? "";
      const headers: Record<string, string> = { accept: "application/json" };
      if (method !== "GET") {
        headers["x-ds-admin-csrf"] = decodeURIComponent(csrf);
        headers["idempotency-key"] = crypto.randomUUID();
      }
      if (ifMatch) headers["if-match"] = ifMatch;
      let body: BodyInit | undefined;
      if (payload !== undefined) {
        headers["content-type"] = "application/json";
        body = JSON.stringify(payload);
      }
      const res = await fetch(path, { method, credentials: "include", headers, body });
      return { status: res.status, etag: res.headers.get("etag"), json: await res.json().catch(() => null) };
    },
    { method, path, payload, ifMatch },
  );
}

async function ok(reply: Promise<Reply>, what: string): Promise<Reply> {
  const r = await reply;
  expect(r.status, `${what} → ${JSON.stringify(r.json)}`).toBeLessThan(300);
  return r;
}

const ENTRY_QUESTIONS = [
  { text: "С какого теста начинают осмотр при травме колена?", right: "Тест Лахмана", wrong: "Тест Апли" },
  { text: "Что показывает МРТ в первые сутки после травмы?", right: "Отёк костного мозга", wrong: "Ничего не показывает" },
] as const;
const VIDEO = { title: "Разбор травмы ПКС у бегуньи", durationMin: 12 };

interface Course {
  id: string;
  slug: string;
  entryId: string;
  videoId: string;
}

/** The staff member of the file; its courses are taken off the storefront at the end (a course has no delete). */
let editor: Page | undefined;
const courses: Course[] = [];
const emails: string[] = [];
test.beforeAll(async ({ browser }) => {
  test.setTimeout(180_000);
  const staff = await openRulesEditor(browser);
  editor = staff.page;
  emails.push(...staff.emails);
});
test.afterAll(async () => {
  test.setTimeout(120_000);
  try {
    for (const course of courses) await retireRequiredEventsCourse(editor!, course);
  } finally {
    await editor?.context().close();
    await deleteJourneyAccounts(emails);
  }
});

/** One published course of one lesson: entry test → video → exit test; the entry test required, counting as asked. */
async function authorCourse(page: Page, counts: boolean): Promise<Course> {
  const run = `${RUN}${counts ? "c" : "n"}`;
  const slug = `entry-${run}`;
  const A = "/v1/admin";
  const direction = await ok(api(page, "POST", `${A}/directions`, { title: `Спортивная медицина ${run}` }), "direction");
  const expert = await ok(
    api(page, "POST", `${A}/experts`, {
      familyName: `Коленова${run}`,
      givenName: "Анна",
      professionalRole: "Спортивный врач",
      credentials: "к. м. н.",
      affiliation: "Академия Doctor.School",
      bio: "Ведёт школу спортивной медицины.",
    }),
    "expert",
  );
  const project = await ok(
    api(page, "POST", `${A}/projects`, { title: `Школа спортивной медицины ${run}`, stage: "running", defaultAudience: "doctors" }),
    "project",
  );
  const projectId = project.json.id as string;
  const school = await ok(
    api(page, "POST", `${A}/learning/schools`, {
      directionId: direction.json.id,
      leadExpertId: expert.json.id,
      projectId,
      slug: `school-${run}`,
      title: `Школа спортивной медицины ${run}`,
    }),
    "school",
  );
  const course = await ok(
    api(page, "POST", `${A}/learning/courses`, { schoolId: school.json.id, projectId, slug, title: `Травма колена ${run}` }),
    "course",
  );
  const courseId = course.json.id as string;
  const mod = await ok(api(page, "POST", `${A}/learning/modules`, { courseId, title: "Колено" }), "module");
  const lesson = await ok(
    api(page, "POST", `${A}/learning/lessons`, { moduleId: mod.json.id, projectId, title: "Разрыв ПКС" }),
    "lesson",
  );
  const opt = (text: string, correct: boolean) => ({ text, correct });
  const entry = await ok(
    api(page, "POST", `${A}/learning/steps`, {
      lessonId: lesson.json.id,
      type: "test",
      title: "Входной тест урока",
      durationMin: 10,
      payload: {
        kind: "entry",
        questions: ENTRY_QUESTIONS.map((q) => ({ text: q.text, options: [opt(q.wrong, false), opt(q.right, true)] })),
      },
    }),
    "entry test",
  );
  const video = await ok(
    api(page, "POST", `${A}/learning/steps`, {
      lessonId: lesson.json.id,
      type: "video",
      title: VIDEO.title,
      durationMin: VIDEO.durationMin,
      payload: { durationSec: VIDEO.durationMin * 60 },
    }),
    "video",
  );
  await ok(
    api(page, "PUT", `${A}/learning/steps/${video.json.id}/source`, { provider: "youtube", embedRef: "dQw4w9WgXcQ" }, video.etag),
    "video source",
  );
  await ok(
    api(page, "POST", `${A}/learning/steps`, {
      lessonId: lesson.json.id,
      type: "test",
      title: "Итоговый тест",
      durationMin: 5,
      payload: { kind: "exit", questions: [{ text: "Когда возвращаться к бегу?", options: [opt("Через 6 недель", false), opt("Не раньше 9 месяцев", true)] }] },
    }),
    "exit test",
  );
  const rules = await ok(api(page, "GET", `${A}/learning/rules/course/${courseId}`), "course rules");
  await ok(
    api(
      page,
      "PUT",
      `${A}/learning/rules/course/${courseId}`,
      { values: { ...rules.json.values, "test.entryRequired": true, "test.entryCounts": counts } },
      rules.etag,
    ),
    "course rules",
  );
  const read = await ok(api(page, "GET", `${A}/learning/lessons/${lesson.json.id}`), "lesson read");
  await ok(api(page, "POST", `${A}/learning/lessons/${lesson.json.id}/publish`, undefined, read.etag), "lesson publish");
  const c = await ok(api(page, "GET", `${A}/learning/courses/${courseId}`), "course read");
  await ok(api(page, "POST", `${A}/learning/courses/${courseId}/publish`, undefined, c.etag), "course publish");
  const made = { id: courseId, slug, entryId: entry.json.id as string, videoId: video.json.id as string };
  courses.push(made);
  return made;
}

async function signedInDoctor(browser: Browser, tag: string): Promise<Page> {
  const doctor = { email: `e2e-4014-${tag}-${RUN}@ds.test`, password: `Doc-${RUN}-aA1!` };
  emails.push(doctor.email);
  const page = await registerSignedInAccount(browser, "doctor", DOCTOR_URL, doctor);
  if (DARK) await page.context().addInitScript(DARK_INIT);
  await page.setViewportSize(DESKTOP);
  return page;
}

/** Answers every entry question right or wrong (the draw may serve them in any order). */
async function answerAll(page: Page, right: boolean) {
  for (let i = 0; i < ENTRY_QUESTIONS.length; i++) {
    await expect(page.getByText(`Вопрос ${i + 1} из ${ENTRY_QUESTIONS.length}`)).toBeVisible();
    let picked = false;
    for (const q of ENTRY_QUESTIONS) {
      if (!(await page.getByText(q.text, { exact: true }).isVisible())) continue;
      await page.getByRole("radiogroup").getByText(right ? q.right : q.wrong, { exact: true }).click();
      picked = true;
      break;
    }
    expect(picked, "no known entry question on screen").toBe(true);
    await page.getByRole("button", { name: "Ответить" }).click();
  }
}

test.describe("024 EARS-8/15/18 — the lesson's entry test", () => {
  test.describe.configure({ mode: "serial" });

  test("024 EARS-15/18/19: the other steps wait for the entry test; one that does not count, failed, opens them with a blind result — the score only", async ({ browser }) => {
    test.setTimeout(240_000);
    const c = await authorCourse(editor!, false);
    const page = await signedInDoctor(browser, "n");

    // Reject: the video opened directly shows the reason and the way to the entry test — no player.
    await page.goto(`${DOCTOR_URL}/courses/${c.slug}/steps/${c.videoId}`);
    const held = page.getByTestId("entry-locked-step");
    await expect(held).toBeVisible();
    await expect(page.getByTestId("entry-lock-note")).toHaveText(
      "Шаги 2–3 откроются после входного теста — при любом результате.",
    );
    await expect(held.getByText(/^Шаг 2 из 3 · Микролекция · видео · 12\sминут$/)).toBeVisible();
    await expect(held.getByRole("heading", { name: VIDEO.title })).toBeVisible();
    await expect(held.getByText("Шаг откроется после входного теста", { exact: true })).toBeVisible();
    await expect(
      held.getByText(
        /^Входной тест — первый шаг урока: 2 вопроса, около 10 минут\. Когда вы отправите ответы, откроются остальные шаги урока — при любом результате\.$/,
      ),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Смотреть видео" })).toHaveCount(0);
    // The strip's held boxes (every one but the step on screen) are not links.
    await expect(page.getByRole("img", { name: /^Шаг 3\. Итоговый тест\./ })).toBeVisible();
    await expect(page.getByRole("link", { name: /^Шаг 3\. Итоговый тест\./ })).toHaveCount(0);
    await evidence(page, "entry-locked-step");

    // «К входному тесту» → the intro of an entry test that does not count.
    await held.getByRole("link", { name: "К входному тесту" }).click();
    const intro = page.getByTestId("entry-test-intro");
    await expect(intro).toBeVisible();
    // EARS-19 — no pass mark in the kicker of an entry test that does not count.
    await expect(page.getByText(/^Шаг 1 из 3 · Входной тест · 2 вопроса$/)).toBeVisible();
    await expect(
      intro.getByText(
        "Результат входного теста не влияет на зачёт урока. После отправки вы увидите итог в процентах — без разбора ответов.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(intro.getByText("Входной тест входит в зачёт урока")).toHaveCount(0);
    await expect(intro.locator("dt")).toHaveText(["Вопросов", "Порог", "Время"]);
    await expect(intro.locator("dd").first()).toHaveText("2");
    await expect(intro.locator("dd").nth(2)).toHaveText(/^~10\sмин$/);
    await evidence(page, "entry-intro-not-counts");

    // Accept: every answer wrong — the answers are taken, the result is blind and the lesson opens.
    await intro.getByRole("button", { name: "Начать входной тест" }).click();
    await answerAll(page, false);
    const blind = async () => {
      const result = page.getByTestId("entry-test-result");
      const status = result.getByRole("status");
      await expect(status.locator("b")).toHaveText("Ответы приняты");
      await expect(status).toContainText(/Входной тест: 0\s%\.$/);
      await expect(result).not.toContainText("при пороге");
      await expect(result).not.toContainText(/Тест (не )?сдан|Входной тест сдан|разбирают темы, где были ошибки/);
      await expect(result.getByText("Ответы по вопросам")).toHaveCount(0);
      await expect(result.getByText("Разбор по этой ошибке")).toHaveCount(0);
      await expect(
        result.getByText(
          "Урок открыт — дальше по шагам, начиная с микролекции. Результат входного теста не влияет на зачёт урока.",
          { exact: true },
        ),
      ).toBeVisible();
      await expect(result.getByRole("button", { name: "Повторить тест" })).toHaveCount(0);
      await expect(page.getByTestId("entry-lock-note")).toHaveCount(0);
      return result;
    };
    await blind();
    await evidence(page, "entry-result-blind");
    // The same blind result from the stored attempt after a reload.
    await page.reload();
    const result = await blind();
    await result.getByRole("link", { name: "Перейти к шагу 2 — микролекция" }).click();
    await expect(page.getByRole("button", { name: "Смотреть видео" })).toBeVisible();
    await expect(page.getByTestId("entry-locked-step")).toHaveCount(0);
    await page.context().close();
  });

  test("EARS-8/18: an entry test that counts names the pass mark; a fail asks for a retake, a retry passes it", async ({ browser }) => {
    test.setTimeout(240_000);
    const c = await authorCourse(editor!, true);
    const page = await signedInDoctor(browser, "c");
    await page.goto(`${DOCTOR_URL}/courses/${c.slug}/steps/${c.entryId}`);
    const intro = page.getByTestId("entry-test-intro");
    const counts = intro.getByRole("status");
    await expect(counts).toContainText("Входной тест входит в зачёт урока");
    await expect(counts).toContainText(/Чтобы урок засчитался, сдайте его не ниже \d+\s%\./);
    await expect(intro.getByText("Результат входного теста не влияет на зачёт урока.")).toHaveCount(0);
    await evidence(page, "entry-intro-counts");

    // Reject: a fail asks for a retake after the steps.
    await intro.getByRole("button", { name: "Начать входной тест" }).click();
    await answerAll(page, false);
    const result = page.getByTestId("entry-test-result");
    await expect(result.getByText(/^Входной тест входит в зачёт урока: пересдайте его после шагов\./)).toBeVisible();
    await evidence(page, "entry-result-failed-counts");

    // Accept: the retry, every answer right — passed.
    await result.getByRole("button", { name: "Повторить тест" }).click();
    await answerAll(page, true);
    await expect(page.getByTestId("entry-test-result").getByText("Входной тест сдан", { exact: true })).toBeVisible();
    await expect(page.getByText(/^Входной тест: 100\s% при пороге \d+\s%\.$/)).toBeVisible();
    await expect(
      page.getByText("Урок открыт, входной тест засчитан в урок. Дальше по шагам — начиная с микролекции.", { exact: true }),
    ).toBeVisible();
    await evidence(page, "entry-result-passed");
    await page.context().close();
  });
});
