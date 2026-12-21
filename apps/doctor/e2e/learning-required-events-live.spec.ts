import AxeBuilder from "@axe-core/playwright";
import { MAIN_LANDMARK_RULES } from "@ds/e2e";
import {
  ADMIN_ORIGIN,
  addJourneyLessonEvent,
  authorJourneyCourse,
  authorJourneyEvent,
  bootstrapRulesEditorAccount,
  deleteJourneyAccounts,
  markJourneyPresence,
  moveJourneyEvent,
  replaceJourneyEvent,
  retireRequiredEventsCourse,
  signInAsAdmin,
  type JourneyCourse,
  type JourneyEvent,
} from "@ds/e2e/admin-events";
import {
  provisionConfirmedAccount,
  signInPageThroughHost,
} from "@ds/e2e/host-sign-in";
import { settleClientTurn, waitForClientReady } from "@ds/e2e/page-ready";
import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
} from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { requireLiveStandEnv } from "./support/live-stand-env";

/**
 * 024 V-36 (#4880), EARS-17, EARS-62…65 — a course waits for its required
 * events, on the REAL admin → NestJS → Postgres → doctor-host path:
 *  - a doctor passes every lesson of a course that requires a missed event, a
 *    cancelled one and one on air: the course stays not done and says so, first
 *    for several events, then for one;
 *  - the replacement of the cancelled event meets it: «Отменено» without «Вы
 *    участвовали»;
 *  - a `learning_rules_editor` attaches a substitute for the missed event
 *    through the change dialog of the published lesson; the doctor's
 *    participation in it completes the course and opens its document;
 *  - a course that leads to no document waits without a word about one, and the
 *    course sentences name required events only WHILE there is one.
 *
 * Each test authors its own course and events through the production admin API
 * and, at its end, unpublishes the course, hides the events (neither has a
 * delete) and deletes the accounts it created at the IdP. Desktop 1280 px and
 * phone 390 px, no horizontal scroll, axe clean; `E2E_THEME=dark` runs it dark.
 *
 * Canvases: `design-source/doctor-course.dc.html`, `design-source/doctor-lesson.dc.html`.
 *
 * ENV SET (`requireLiveStandEnv`: bare → skip, partial → loud failure):
 * E2E_DOCTOR_URL, E2E_ADMIN_URL, MAILPIT_URL, IDP_ISSUER, IDP_SERVICE_TOKEN
 * (the role grant also reads IDP_PROJECT_ID).
 *   E2E_SHOT_DIR=<dir> pnpm --filter @ds/doctor exec \
 *   playwright test --config=playwright.learning-live.config.ts learning-required-events
 */

requireLiveStandEnv([
  "E2E_DOCTOR_URL",
  "E2E_ADMIN_URL",
  "MAILPIT_URL",
  "IDP_ISSUER",
  "IDP_SERVICE_TOKEN",
]);

test.use({ actionTimeout: 20_000 });

const DAY_MS = 24 * 60 * 60 * 1000;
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

const NAMED = /участвовали (в|во всех) обязательн/;
const MUST = "Без участия курс не завершится. Урок можно пройти и без него.";
const MET = "Участие в событии засчитано для завершения курса.";

/** Both widths: nothing scrolls sideways, axe is clean, a picture when asked for. */
async function screen(page: Page, name: string) {
  for (const [size, tag] of [
    [PHONE, "390"],
    [DESKTOP, "1280"],
  ] as const) {
    await page.setViewportSize(size);
    await waitForClientReady(page);
    await settleClientTurn(page);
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
    ).toEqual([]);
    if (!SHOT_DIR) continue;
    mkdirSync(SHOT_DIR, { recursive: true });
    await page.screenshot({
      path: join(SHOT_DIR, `v36-${name}-${tag}-${DARK ? "dark" : "light"}.png`),
      fullPage: true,
    });
  }
}

interface Journey {
  run: string;
  editor: Page;
  doctor: Page;
  email: string;
  course?: JourneyCourse;
  events: JourneyEvent[];
}

/** The staff member and the doctor of one test; what they made goes at its end, on a failure too. */
async function journey(browser: Browser, steps: (j: Journey) => Promise<void>) {
  const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const contexts: BrowserContext[] = [];
  const emails: string[] = [];
  let j: Journey | undefined;
  try {
    const admin = await browser.newContext({
      baseURL: ADMIN_ORIGIN,
      viewport: DESKTOP,
      locale: "ru-RU",
    });
    contexts.push(admin);
    const staff = await bootstrapRulesEditorAccount(ADMIN_ORIGIN);
    emails.push(staff.email);
    const editor = await admin.newPage();
    await signInAsAdmin(editor, staff);
    const account = {
      email: `e2e-4880-${run}@ds.test`,
      password: `Doc-${run}-aA1!`,
    };
    emails.push(account.email);
    await provisionConfirmedAccount(browser, "doctor", DOCTOR_URL, account);
    const context = await browser.newContext({
      viewport: DESKTOP,
      locale: "ru-RU",
    });
    contexts.push(context);
    if (DARK) await context.addInitScript(DARK_INIT);
    const doctor = await context.newPage();
    await signInPageThroughHost(doctor, DOCTOR_URL, account);
    j = { run, editor, doctor, email: account.email, events: [] };
    await steps(j);
  } finally {
    if (j) await retireRequiredEventsCourse(j.editor, j.course, j.events);
    for (const context of contexts) await context.close();
    await deleteJourneyAccounts(emails);
  }
}

const eventRow = (page: Page, title: string): Locator =>
  page
    .locator("[data-course-event]")
    .filter({ has: page.getByText(title, { exact: true }) });
const courseUrl = (j: Journey) => `${DOCTOR_URL}/courses/${j.course!.slug}`;
const openPath = async (j: Journey) => {
  await j.doctor.goto(courseUrl(j));
  await waitForClientReady(j.doctor);
};

/** The doctor passes each lesson's one-question test on the step screen. */
async function passLessons(j: Journey, count: number) {
  const { doctor } = j;
  for (let n = 1; n <= count; n++) {
    await openPath(j);
    await openLesson(j, n);
    await doctor.getByRole("button", { name: "Начать тест" }).click();
    await doctor
      .getByRole("radiogroup")
      .getByText("Лахмана", { exact: true })
      .click();
    await doctor.getByRole("button", { name: "Ответить" }).click();
    await expect(doctor.getByText("Тест сдан: 100 %")).toBeVisible();
  }
}

/** The step screen of a lesson's only step. */
async function openLesson(j: Journey, n: number) {
  await openPath(j);
  const id = await j.doctor
    .getByRole("button", { name: new RegExp(`^Урок ${n}, шаг 1\\. `) })
    .first()
    .getAttribute("id");
  await j.doctor.goto(`${courseUrl(j)}/steps/${id!.replace(/^node-/, "")}`);
  await waitForClientReady(j.doctor);
}

async function takePart(j: Journey, event: JourneyEvent) {
  const status = await j.doctor.evaluate(
    async (slug) =>
      (
        await fetch(`/v1/events/${slug}/registration`, {
          method: "POST",
          credentials: "include",
        })
      ).status,
    event.slug,
  );
  expect(status, `registration for «${event.title}»`).toBe(200);
  await markJourneyPresence(j.editor, event, j.email);
}

test("024 V-36 EARS-62, EARS-64, EARS-65: a doctor who passed every lesson waits for the required events; a replacement and a substitute meet them, and the course and its document turn done", async ({
  browser,
}) => {
  test.setTimeout(480_000);
  await journey(browser, async (j) => {
    const { editor, doctor, run } = j;
    const event = async (
      input: Parameters<typeof authorJourneyEvent>[1],
    ): Promise<JourneyEvent> => {
      const made = await authorJourneyEvent(editor, input);
      j.events.push(made);
      return made;
    };
    const missed = await event({
      title: `Осмотр коленного сустава после травмы: очная отработка диагностических тестов для врачей первичного звена и приёмных отделений ${run}`,
      startsInMs: -10 * DAY_MS,
    });
    const cancelled = await event({
      title: `Разбор снимков коленного сустава с рентгенологом: повреждения связок и менисков, которые легко пропустить на первом приёме ${run}`,
    });
    const live = await event({
      title: `Эфир о реабилитации после операции на колене: сроки нагрузки, упражнения и ошибки, из-за которых пациент возвращается ${run}`,
      startsInMs: -5 * 60_000,
      state: "live",
    });
    j.course = await authorJourneyCourse(editor, {
      run,
      lessons: ["Осмотр", "Реабилитация"],
    });
    const [first, second] = j.course.lessonIds as [string, string];
    await addJourneyLessonEvent(editor, first, missed);
    await addJourneyLessonEvent(editor, first, cancelled);
    await addJourneyLessonEvent(editor, second, live);
    // It was called off after it had stood in the lesson.
    await moveJourneyEvent(editor, cancelled.id, ["cancel"]);

    await passLessons(j, 2);
    await openPath(j);
    await expect(eventRow(doctor, missed.title)).toContainText(
      "Участие не отмечено",
    );
    await expect(eventRow(doctor, cancelled.title)).toContainText("Отменено");
    await expect(eventRow(doctor, cancelled.title)).toContainText(
      "Вместо него назначат другое событие.",
    );
    await expect(eventRow(doctor, live.title)).toContainText("Идёт сейчас");
    await expect(eventRow(doctor, live.title)).toContainText(
      "Участие обязательно",
    );
    // Every lesson is done, the course is not; its document waits for several events.
    const left = (which: string) =>
      doctor.getByText(
        `Все уроки пройдены. Курс завершится после участия в ${which} — тогда документ станет доступен.`,
        { exact: true },
      );
    // The outline row is where the path says the document's state in words.
    const documentRow = (state: string) =>
      doctor.getByRole("link", {
        name: `Документ по итогам. ${state}`,
        exact: true,
      });
    await expect(documentRow("Закрыт")).toBeVisible();
    await expect(left("обязательных событиях")).toBeVisible();
    await expect(doctor.getByText(NAMED).first()).toBeVisible();
    await screen(doctor, "path-several-left");
    await openLesson(j, 2);
    await expect(doctor.getByText(MUST, { exact: true })).toBeVisible();
    await screen(doctor, "step-live");

    // The event on air: taken part in, whatever becomes of it later.
    await takePart(j, live);
    // The cancelled one is met by its replacement and gets no participation mark.
    const replacement = await replaceJourneyEvent(editor, cancelled);
    j.events.push(replacement);
    await takePart(j, replacement);
    await openPath(j);
    await expect(eventRow(doctor, live.title)).toContainText("Вы участвовали");
    await expect(eventRow(doctor, cancelled.title)).toContainText("Отменено");
    await expect(eventRow(doctor, cancelled.title)).not.toContainText(
      /Вы участвовали|Участие|назначат/,
    );
    await expect(left("обязательном событии")).toBeVisible();
    await screen(doctor, "path-one-left");
    await openLesson(j, 1);
    await expect(doctor.getByText(MET, { exact: true })).toBeVisible();
    await expect(
      doctor.getByText(
        "Курс завершится после участия. Урок можно пройти и без него.",
        { exact: true },
      ),
    ).toBeVisible();
    await screen(doctor, "step-cancelled-met");

    // The substitute for the missed one, through the dialog of the published lesson.
    const substitute = await event({
      title: `Повторная отработка тестов ${run}`,
    });
    await editor.goto(`/learning/lessons/${first}`);
    const section = editor.getByRole("region", { name: "События урока" });
    await section
      .getByRole("listitem")
      .filter({ hasText: missed.title })
      .getByRole("button", { name: "Назначить другое событие" })
      .click();
    // The way out leads to the picker: focus lands on it, the staff member opens it.
    const picker = editor.locator("#lesson-event");
    await expect(picker).toBeFocused();
    await picker.press("Enter");
    await editor
      .locator(`[id="${await picker.getAttribute("aria-controls")}"]`)
      .getByRole("combobox")
      .fill(substitute.title);
    await editor
      .getByRole("option", { name: new RegExp(substitute.title) })
      .click();
    await section.getByRole("button", { name: "Добавить событие" }).click();
    const dialog = editor.getByTestId("rule-change-dialog");
    await expect(
      dialog.getByLabel("Сохранить заработанные зачёты"),
    ).toBeChecked();
    await dialog.getByRole("button", { name: "Применить изменение" }).click();
    await expect(section.getByRole("listitem")).toHaveCount(3);
    await expect(section.getByRole("listitem").nth(2)).toContainText(
      `Назначено вместо события «${missed.title}»`,
    );

    await openPath(j);
    await expect(eventRow(doctor, substitute.title)).toContainText(
      "Участие обязательно",
    );
    await expect(left("обязательном событии")).toBeVisible();
    await takePart(j, substitute);
    await openPath(j);
    await expect(eventRow(doctor, substitute.title)).toContainText(
      "Вы участвовали",
    );
    await expect(eventRow(doctor, missed.title)).not.toContainText(/Участие/);
    await expect(doctor.getByText(/^Все уроки пройдены\. Курс/)).toHaveCount(0);
    await expect(documentRow("Пройден")).toBeVisible();
    await screen(doctor, "path-done");
    await openLesson(j, 1);
    await screen(doctor, "step-met-by-substitute");
  });
});

test("024 V-36 EARS-17, EARS-64: a course names its required events only while it has one, and one that leads to no document waits without a word about it", async ({
  browser,
}) => {
  test.setTimeout(300_000);
  await journey(browser, async (j) => {
    const { editor, doctor, run } = j;
    const optional = await authorJourneyEvent(editor, {
      title: `Встреча по желанию ${run}`,
    });
    const required = await authorJourneyEvent(editor, {
      title: `Обязательный семинар ${run}`,
    });
    j.events.push(optional, required);
    j.course = await authorJourneyCourse(editor, {
      run,
      lessons: ["Осмотр"],
      documentKind: "none",
    });
    const lesson = j.course.lessonIds[0]!;
    await addJourneyLessonEvent(editor, lesson, optional, "optional");
    await openPath(j);
    await expect(
      doctor
        .getByText(/Курс засчитывается, когда пройдены все уроки\./)
        .first(),
    ).toBeVisible();
    await expect(doctor.getByText(/обязательн/i)).toHaveCount(0);
    await screen(doctor, "path-no-required");

    await addJourneyLessonEvent(editor, lesson, required);
    await passLessons(j, 1);
    await openPath(j);
    await expect(doctor.getByText(NAMED).first()).toBeVisible();
    await expect(
      doctor.getByText(
        "Все уроки пройдены. Курс завершится после участия в обязательном событии.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      doctor.getByText(/удостоверени|сертификат|документ станет/i),
    ).toHaveCount(0);
    await screen(doctor, "path-no-document");

    await takePart(j, required);
    await openPath(j);
    await expect(eventRow(doctor, required.title)).toContainText(
      "Вы участвовали",
    );
    await expect(doctor.getByText(/^Все уроки пройдены\. Курс/)).toHaveCount(0);
    await screen(doctor, "path-no-document-done");
  });
});
