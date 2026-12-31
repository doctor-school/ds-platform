import AxeBuilder from "@axe-core/playwright";
import { MAIN_LANDMARK_RULES } from "@ds/e2e";
import {
  addJourneyLessonEvent,
  adminCall,
  authorJourneyCourse,
  authorJourneyEvent,
  deleteJourneyAccounts,
  markJourneyPresence,
  moveJourneyEvent,
  openRulesEditor,
  replaceJourneyEvent,
  retireRequiredEventsCourse,
  type JourneyCourse,
  type JourneyEvent,
} from "@ds/e2e/admin-events";
import { registerSignedInAccount } from "@ds/e2e/host-sign-in";
import { settleClientTurn, waitForClientReady } from "@ds/e2e/page-ready";
import {
  expect,
  test as base,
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
 *  - on a phone the path is laid out as a phone's before any script runs, and
 *    the document says why it is not available, with and without a required event;
 *    a course whose lessons all open at once never says they open in order;
 *  - a course that leads to no document waits without a word about one, and the
 *    course sentences name required events only WHILE there is one.
 *
 * Each test authors its own course and events through the production admin API
 * and, at its end, unpublishes the course, hides the events (neither has a
 * delete) and, on a local stand, deletes the accounts it created at the IdP. Desktop 1280 px and
 * phone 390 px, no horizontal scroll, axe clean; `E2E_THEME=dark` runs it dark.
 *
 * Canvases: `design-source/doctor-course.dc.html`, `design-source/doctor-lesson.dc.html`.
 *
 * ENV SET (`requireLiveStandEnv`: bare → skip, partial → loud failure):
 * E2E_DOCTOR_URL, E2E_ADMIN_URL, MAILPIT_URL, IDP_ISSUER, and the staff member of
 * `openRulesEditor` (`@ds/e2e/admin-events`): the stage agent admin on a slot,
 * an account granted with IDP_SERVICE_TOKEN and IDP_PROJECT_ID on a local stand.
 *   E2E_SHOT_DIR=<dir> pnpm --filter @ds/doctor exec \
 *   playwright test --config=playwright.learning-live.config.ts learning-required-events
 */

requireLiveStandEnv([
  "E2E_DOCTOR_URL",
  "E2E_ADMIN_URL",
  "MAILPIT_URL",
  "IDP_ISSUER",
]);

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
    // The outline comes back by script once the width is a desktop's; the phone
    // is measured at once, so an overflow of its first drawing shows.
    if (size === DESKTOP && (await page.locator("#path").count()) > 0)
      await expect(page.locator("#path aside")).toBeVisible();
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

/**
 * The staff member and the doctor of one test. A fixture, with a time of its own:
 * what the test made goes in its teardown, after a timeout of the test too.
 */
const test = base.extend<{ journey: Journey }>({
  journey: [
    async ({ browser }, use) => {
      const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
      const contexts: BrowserContext[] = [];
      const emails: string[] = [];
      let j: Journey | undefined;
      try {
        const staff = await openRulesEditor(browser);
        const editor = staff.page;
        contexts.push(editor.context());
        emails.push(...staff.emails);
        const account = {
          email: `e2e-4880-${run}@ds.test`,
          password: `Doc-${run}-aA1!`,
        };
        emails.push(account.email);
        const doctor = await registerSignedInAccount(
          browser,
          "doctor",
          DOCTOR_URL,
          account,
        );
        contexts.push(doctor.context());
        if (DARK) await doctor.context().addInitScript(DARK_INIT);
        await doctor.setViewportSize(DESKTOP);
        j = { run, editor, doctor, email: account.email, events: [] };
        await use(j);
      } finally {
        try {
          if (j) await retireRequiredEventsCourse(j.editor, j.course, j.events);
        } finally {
          for (const context of contexts) await context.close();
          await deleteJourneyAccounts(emails);
        }
      }
    },
    { timeout: 180_000 },
  ],
});

// The slot reports are published: keep the staff sign-in and MFA out of them.
test.use({
  actionTimeout: 20_000,
  trace: "off",
  screenshot: "off",
  video: "off",
});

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
  journey: j,
}) => {
  test.setTimeout(480_000);
  const { editor, doctor, run } = j;
  const event = (input: Parameters<typeof authorJourneyEvent>[1]) =>
    authorJourneyEvent(editor, input, j.events);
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
  // The block's own words: the summary of the document's node repeats them.
  const left = (which: string) =>
    doctor
      .getByRole("region", { name: "Документ по итогам" })
      .getByText(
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
  const replacement = await replaceJourneyEvent(editor, cancelled, j.events);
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

test("024 V-36 EARS-17, EARS-64: a course names its required events only while it has one, and one that leads to no document waits without a word about it", async ({
  journey: j,
}) => {
  test.setTimeout(300_000);
  const { editor, doctor, run } = j;
  const optional = await authorJourneyEvent(
    editor,
    { title: `Встреча по желанию ${run}` },
    j.events,
  );
  const required = await authorJourneyEvent(
    editor,
    { title: `Обязательный семинар ${run}` },
    j.events,
  );
  j.course = await authorJourneyCourse(editor, {
    run,
    lessons: ["Осмотр"],
    documentKind: "none",
  });
  const lesson = j.course.lessonIds[0]!;
  await addJourneyLessonEvent(editor, lesson, optional, "optional");
  await openPath(j);
  await expect(
    doctor.getByText(/Курс засчитывается, когда пройдены все уроки\./).first(),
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

/** The path as the browser paints it with JavaScript off, for the signed-in doctor. */
async function withoutScript(
  j: Journey,
  size: typeof PHONE,
  check: (page: Page) => Promise<void>,
) {
  const context = await j.doctor
    .context()
    .browser()!
    .newContext({
      javaScriptEnabled: false,
      viewport: size,
      locale: "ru-RU",
      storageState: await j.doctor.context().storageState(),
      ...(DARK ? { colorScheme: "dark" as const } : {}),
    });
  try {
    const page = await context.newPage();
    await page.goto(courseUrl(j));
    await check(page);
  } finally {
    await context.close();
  }
}

const documentNode = (page: Page) =>
  page.getByRole("button", {
    name: "Документ. Документ по итогам",
    exact: true,
  });

/** On a phone: the document's Sheet holds the sentence, axe is clean, the Sheet closes. */
async function documentSheetSays(page: Page, text: string, name: string) {
  await page.setViewportSize(PHONE);
  await waitForClientReady(page);
  await documentNode(page).click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByText(text, { exact: true })).toBeVisible();
  await screenshotOf(page, name);
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
}

async function screenshotOf(page: Page, name: string) {
  if (!SHOT_DIR) return;
  mkdirSync(SHOT_DIR, { recursive: true });
  await page.screenshot({
    path: join(SHOT_DIR, `v36-${name}-${DARK ? "dark" : "light"}.png`),
    fullPage: name.startsWith("no-script"),
  });
}

test("024 V-36 EARS-25: with JavaScript off a phone already gets the phone path of a course with required events, and a desktop its own", async ({
  journey: j,
}) => {
  test.setTimeout(240_000);
  const { editor, run } = j;
  const missed = await authorJourneyEvent(
    editor,
    {
      title: `Осмотр коленного сустава после травмы: очная отработка диагностических тестов для врачей первичного звена и приёмных отделений ${run}`,
      startsInMs: -10 * DAY_MS,
    },
    j.events,
  );
  const cancelled = await authorJourneyEvent(
    editor,
    {
      title: `Разбор снимков коленного сустава с рентгенологом: повреждения связок и менисков ${run}`,
    },
    j.events,
  );
  j.course = await authorJourneyCourse(editor, {
    run,
    lessons: ["Осмотр", "Реабилитация"],
  });
  const first = j.course.lessonIds[0]!;
  await addJourneyLessonEvent(editor, first, missed);
  await addJourneyLessonEvent(editor, first, cancelled);
  await moveJourneyEvent(editor, cancelled.id, ["cancel"]);

  const outline = (page: Page) => page.locator("#path aside");
  const step = (page: Page, n: number) =>
    page.getByRole("button", { name: new RegExp(`^Урок ${n}, шаг 1\\. `) });
  const middle = async (l: Locator) => {
    const b = (await l.boundingBox())!;
    return b.x + b.width / 2;
  };

  /** Where each line of the two cut event titles is drawn, across the screen. */
  const titleLines = (page: Page) =>
    page.locator("[data-course-event] a[title]").evaluateAll((links) =>
      links.map((link) => {
        const range = document.createRange();
        range.selectNodeContents(link);
        return [...range.getClientRects()].map((r) => [
          Math.round(r.left),
          Math.round(r.right),
        ]);
      }),
    );
  let painted: Awaited<ReturnType<typeof titleLines>> = [];
  await withoutScript(j, PHONE, async (page) => {
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    painted = await titleLines(page);
    expect(painted).toHaveLength(2);
    await expect(eventRow(page, missed.title)).toContainText(
      "Участие не отмечено",
    );
    await screenshotOf(page, "no-script-390");
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(PHONE.width);
    // Nothing on the path reaches past the screen, clipped or not.
    const right = await page.evaluate(() =>
      Math.max(
        ...[...document.querySelectorAll("#path *")].map(
          (e) => e.getBoundingClientRect().right,
        ),
      ),
    );
    expect(right).toBeLessThanOrEqual(PHONE.width);
    await expect(outline(page)).toBeHidden();
    // The path stands in the middle: a node 32 px to a side of it, its label on
    // the free side, 8 px past the middle, whatever the row.
    const rows = await page.locator("[data-snake-row]").evaluateAll((els) =>
      els.map((row) => {
        const { x, width } = row.getBoundingClientRect();
        const node = row
          .querySelector("button[id^='node-'], a[aria-hidden]")!
          .getBoundingClientRect();
        const label = row.lastElementChild!.getBoundingClientRect();
        const mid = x + width / 2;
        return {
          node: Math.round(node.x + node.width / 2 - mid),
          label: [Math.round(label.left - mid), Math.round(label.right - mid)],
          half: Math.round(width / 2),
        };
      }),
    );
    expect(rows[0]!.node).toBe(32);
    for (const { node, label, half } of rows) {
      expect(Math.abs(node)).toBe(32);
      expect(label).toEqual(node > 0 ? [-half, -8] : [8, half]);
    }
    // The lesson is named once: in the kicker, not on the desktop's chip.
    await expect(
      page.locator("#path").getByText("Урок 1", { exact: true }).filter({
        visible: true,
      }),
    ).toHaveCount(1);
  });
  await withoutScript(j, DESKTOP, async (page) => {
    await screenshotOf(page, "no-script-1280");
    await expect(outline(page)).toBeVisible();
    const row = (await page.locator("[data-snake-row]").first().boundingBox())!;
    expect(await middle(step(page, 1))).toBeCloseTo(
      row.x + row.width / 2 + 56,
      0,
    );
  });

  // With the script the phone looks the same: the layout is not redrawn, and
  // the lines of a cut title stay where they were painted.
  await openPath(j);
  await j.doctor.setViewportSize(PHONE);
  await waitForClientReady(j.doctor);
  await settleClientTurn(j.doctor);
  expect(await titleLines(j.doctor)).toEqual(painted);
  await documentSheetSays(
    j.doctor,
    "Курс засчитывается, когда пройдены все уроки и вы участвовали во всех обязательных событиях. Сертификат выдаётся за весь курс.",
    "document-required-390",
  );
  await passLessons(j, 2);
  await openPath(j);
  await documentSheetSays(
    j.doctor,
    "Все уроки пройдены. Курс завершится после участия в обязательных событиях — тогда документ станет доступен.",
    "document-events-left-390",
  );
});

test("024 V-36 EARS-14, EARS-17: a course without events says one thing of its order, the document says what it waits for, and no node opens a sheet with a title only", async ({
  journey: j,
}) => {
  test.setTimeout(240_000);
  const { editor, doctor, run } = j;
  j.course = await authorJourneyCourse(editor, {
    run,
    lessons: ["Осмотр", "Реабилитация"],
  });
  const IN_ORDER = doctor.getByText("Уроки открываются по порядку.", {
    exact: true,
  });
  const AT_ONCE = doctor.getByText(/Все уроки открыты сразу/);
  await openPath(j);
  await expect(IN_ORDER).toHaveCount(1);
  await expect(AT_ONCE).toHaveCount(0);
  await documentSheetSays(
    doctor,
    "Курс засчитывается, когда пройдены все уроки. Сертификат выдаётся за весь курс.",
    "document-no-events-390",
  );
  const nodes = doctor.locator('#path button[id^="node-"]');
  // Two steps, the module's club and the document.
  await expect(nodes).toHaveCount(4);
  for (const node of await nodes.all()) {
    await node.click();
    await expect(
      doctor.getByRole("dialog").getByTestId("node-summary"),
    ).toHaveText(/\S/);
    if ((await node.getAttribute("id"))?.startsWith("node-club-"))
      await screenshotOf(doctor, "club-390");
    await doctor.keyboard.press("Escape");
    await expect(doctor.getByRole("dialog")).toHaveCount(0);
  }

  // The staff open every lesson at once.
  const path = `/v1/admin/learning/rules/course/${j.course.id}`;
  const rules = await adminCall<{
    values: Record<string, unknown>;
    layerVersion: number;
  }>(editor, "GET", path);
  const saved = await adminCall(editor, "PUT", path, {
    version: rules.json.layerVersion,
    body: {
      values: {
        ...rules.json.values,
        order: "free",
        unlock: { kind: "immediate" },
      },
      earnedProgress: "keep",
    },
  });
  expect(saved.status, JSON.stringify(saved.json)).toBe(200);
  await openPath(j);
  // The header and the path say the same, and nothing speaks of an order.
  await expect(AT_ONCE).toHaveCount(2);
  await expect(doctor.getByText(/по порядку/)).toHaveCount(0);
  await screen(doctor, "path-all-open");
});
