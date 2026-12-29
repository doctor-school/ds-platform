import AxeBuilder from "@axe-core/playwright";
import { MAIN_LANDMARK_RULES } from "@ds/e2e";
import {
  provisionConfirmedAccount,
  signInPageThroughHost,
} from "@ds/e2e/host-sign-in";
import {
  landOnPlayerPage,
  settleClientTurn,
  waitForClientReady,
} from "@ds/e2e/page-ready";
import { standHttpCredentials } from "@ds/e2e/stand-http-credentials";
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
 * 024 V-32 (#4839), EARS-22, EARS-25, EARS-59, EARS-60 — the events of a lesson
 * on the REAL doctor host → NestJS → Postgres path, in the 12-module golden
 * course (`GOLDEN_LESSON_EVENT_DEMO`):
 *  - a fresh doctor opens an event from the path, a cancelled one, and the
 *    event of a lesson whose steps are locked; «Начать курс» stays on a step;
 *  - a guest opens an event from the path and from a step screen, with no
 *    registration asked.
 * Desktop 1280 px and phone 390 px with no horizontal scroll, axe clean, no
 * console error on the learning screens.
 *
 * The events are found by their golden titles; the seed places them relative
 * to its own «now», so no date is asserted.
 *
 * Canvases: `design-source/doctor-course.dc.html`, `design-source/doctor-lesson.dc.html`.
 *
 * ENV SET (`requireLiveStandEnv`: bare → skip, partial → loud failure):
 * E2E_DOCTOR_URL, MAILPIT_URL, IDP_ISSUER, E2E_LEARNING_EVENTS_COURSE_SLUG
 * (`golden-course-clinical-cardiology-12`).
 *   E2E_SHOT_DIR=<dir> [E2E_THEME=dark] pnpm --filter @ds/doctor exec \
 *   playwright test --config=playwright.learning-live.config.ts learning-lesson-events
 */

requireLiveStandEnv([
  "E2E_DOCTOR_URL",
  "MAILPIT_URL",
  "IDP_ISSUER",
  "E2E_LEARNING_EVENTS_COURSE_SLUG",
]);

test.use({ actionTimeout: 20_000 });

const DOCTOR_URL = (process.env.E2E_DOCTOR_URL ?? "").replace(/\/$/, "");
const COURSE_URL = `${DOCTOR_URL}/courses/${process.env.E2E_LEARNING_EVENTS_COURSE_SLUG ?? ""}`;
const SHOT_DIR = process.env.E2E_SHOT_DIR;
const DARK = process.env.E2E_THEME === "dark";
const DARK_INIT = () => {
  try {
    localStorage.setItem("ds-theme", "dark");
  } catch {
    /* storage blocked: the class below still applies */
  }
  // Absent in a document that has not started parsing: the stored theme does it there.
  document.documentElement?.classList.add("dark");
};
const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };
const RUN = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

/** The golden events of three demo lessons: 1.1, 2.2 and 3.2. */
const SEMINAR = /^Очный семинар для кардиологов и терапевтов первичного звена/;
const CONGRESS = /^Конгресс для врачей \(эталон\)$/;
const CANCELLED = /^Встреча клуба кардиологов: трудные решения/;
const OPTIONAL = "Участие по желанию: в зачёт урока не входит.";

async function state(page: Page, name: string) {
  for (const [size, tag] of [
    [PHONE, "390"],
    [DESKTOP, "1280"],
  ] as const) {
    await page.setViewportSize(size);
    // The path takes the phone's geometry with the client, not before it.
    await waitForClientReady(page);
    await settleClientTurn(page);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    // Contrast is read on settled colours, after the hydration's own fades; the
    // pulse of an event on air never ends, so only finite animations are waited out.
    await page.evaluate(() =>
      Promise.all(
        document
          .getAnimations()
          .filter((a) => a.effect?.getTiming().iterations !== Infinity)
          .map((a) => a.finished.catch(() => undefined)),
      ),
    );
    const { violations } = await new AxeBuilder({ page })
      .options({ rules: MAIN_LANDMARK_RULES })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      // #2189 / #2180 — the shell's own exclusions, as in a11y-axe.e2e.spec.ts.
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
      path: join(
        SHOT_DIR,
        `events-${name}-${tag}-${DARK ? "dark" : "light"}.png`,
      ),
      fullPage: true,
    });
  }
}

/** A page whose console and page errors are kept while a learning screen is open. */
async function visitor(
  browser: Browser,
): Promise<{ context: BrowserContext; page: Page; errors: string[] }> {
  const context = await browser.newContext({
    locale: "ru-RU",
    viewport: DESKTOP,
    httpCredentials: standHttpCredentials(),
  });
  if (DARK) await context.addInitScript(DARK_INIT);
  const page = await context.newPage();
  const errors: string[] = [];
  const onCourse = () => page.url().startsWith(COURSE_URL);
  page.on(
    "pageerror",
    (e) => onCourse() && errors.push(`page: ${e.stack ?? e.message}`),
  );
  page.on("console", (m) => {
    if (m.type() === "error" && onCourse())
      errors.push(`console: ${m.text()} ${m.location().url}`);
  });
  return { context, page, errors };
}

/** The event's row on the path and its title link (the leaf repeats the link, hidden from assistive technology). */
function pathEvent(page: Page, title: RegExp): { row: Locator; link: Locator } {
  const row = page
    .locator("[data-course-event]")
    .filter({ has: page.getByText(title) })
    .first();
  return { row, link: row.getByRole("link") };
}

/** The step the event's row stands behind: its id and its accessible name. */
const stepBefore = (row: Locator) =>
  row.evaluate((el) => {
    const rows = [...document.querySelectorAll("[data-snake-row]")];
    let at = rows.indexOf(el) - 1;
    while (rows[at]?.hasAttribute("data-course-event")) at -= 1;
    const node = rows[at]!.querySelector('button[id^="node-"]')!;
    return {
      id: node.id.replace(/^node-/, ""),
      name: node.getAttribute("aria-label") ?? "",
    };
  });

/** Follows a link to the existing event page and sees the event there, not a sign-in. */
async function opensEventPage(page: Page, link: Locator, title: RegExp) {
  const href = (await link.getAttribute("href"))!;
  await link.click();
  await landOnPlayerPage(
    page,
    (url) => url.pathname === new URL(href, DOCTOR_URL).pathname,
  );
  await expect(
    page.getByRole("heading", { level: 1, name: title }),
  ).toBeVisible();
}

test.describe("024 V-32 — the events of a lesson", () => {
  test("024 EARS-59, EARS-60, EARS-25: a doctor opens an event from the path and from a locked lesson's step, a cancelled one says so on both, and «Начать курс» stays on the step", async ({
    browser,
  }) => {
    test.setTimeout(300_000);
    const doctor = {
      email: `e2e-4839-${RUN}@ds.test`,
      password: `Doc-${Date.now()}-aA1!`,
    };
    await provisionConfirmedAccount(browser, "doctor", DOCTOR_URL, doctor);
    const { context, page, errors } = await visitor(browser);
    await signInPageThroughHost(page, DOCTOR_URL, doctor);
    await page.goto(COURSE_URL);

    // The event stands behind the last step of its lesson and is no node: no state, no lock.
    const seminar = pathEvent(page, SEMINAR);
    await expect(seminar.link).toBeVisible();
    await expect(seminar.row.getByRole("button")).toHaveCount(0);
    const lastOfFirst = page
      .getByRole("button", { name: /^Урок 1, шаг \d+\. / })
      .last();
    expect(`node-${(await stepBefore(seminar.row)).id}`).toBe(
      await lastOfFirst.getAttribute("id"),
    );
    const firstStep = page.getByRole("button", { name: /^Урок 1, шаг 1\. / });
    const firstId = (await firstStep.getAttribute("id"))!.replace(/^node-/, "");
    await expect(
      page.getByRole("link", { name: "Начать курс" }).first(),
    ).toHaveAttribute("href", new RegExp(`/steps/${firstId}`));
    await state(page, "path-doctor");
    await opensEventPage(page, seminar.link, SEMINAR);

    // Cancelled after its publication: said on the path and on its page.
    await page.goto(COURSE_URL);
    const cancelled = pathEvent(page, CANCELLED);
    await expect(
      cancelled.row.getByText("Отменено", { exact: true }),
    ).toBeVisible();
    await opensEventPage(page, cancelled.link, CANCELLED);
    await expect(page.getByTestId("event-cancelled-card")).toContainText(
      "Событие отменено",
    );

    // A locked lesson: its step stays closed, its event opens.
    await page.goto(COURSE_URL);
    const step = await stepBefore(pathEvent(page, CONGRESS).row);
    expect(step.name).toMatch(/Закрыт$/);
    await page.goto(`${COURSE_URL}/steps/${step.id}`);
    await expect(
      page.getByText("Шаг откроется, когда будут пройдены предыдущие.").first(),
    ).toBeVisible();
    const section = page.getByRole("region", {
      name: "Событие к уроку",
      exact: true,
    });
    await expect(section.getByText(OPTIONAL, { exact: true })).toBeVisible();
    await state(page, "locked-step-doctor");
    await opensEventPage(page, section.getByRole("link").first(), CONGRESS);

    expect(errors).toEqual([]);
    await context.close();
  });

  test("024 EARS-22, EARS-59, EARS-60: a guest opens an event from the path and from a step screen on the phone, with no registration asked", async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const { context, page, errors } = await visitor(browser);
    await page.goto(COURSE_URL);
    const seminar = pathEvent(page, SEMINAR);
    await state(page, "path-guest");
    await page.setViewportSize(PHONE);
    const step = await stepBefore(seminar.row);
    await opensEventPage(page, seminar.link, SEMINAR);

    await page.goto(`${COURSE_URL}/steps/${step.id}`);
    const section = page.getByRole("region", {
      name: "События к уроку",
      exact: true,
    });
    await expect(section.getByText(OPTIONAL, { exact: true })).toHaveCount(3);
    await state(page, "step-guest");
    await page.setViewportSize(PHONE);
    const card = section
      .locator("[data-lesson-event]")
      .filter({ has: page.getByText(SEMINAR) });
    await opensEventPage(page, card.getByRole("link").first(), SEMINAR);

    expect(errors).toEqual([]);
    await context.close();
  });
});
