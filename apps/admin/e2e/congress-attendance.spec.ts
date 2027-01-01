import { mkdir } from "node:fs/promises";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import {
  ADMIN_ORIGIN,
  bootstrapRegistrarAccount,
  createPublishedEvent,
  eventSlugFromRoster,
  fillDateTime,
  signInAsAdmin,
} from "@ds/e2e/admin-events";
import { registerDoctorThroughPlatform } from "./support/congress-roster";
import { twoDayEvent } from "./support/event-days";
import { bindRegistrarToEvent } from "./support/event-grants";
import { expectRosterFits } from "./support/roster-fit";
import { visible } from "./support/visible";

/**
 * 044 EARS-34 / EARS-38 — the roster's «Присутствие» column and presence filter,
 * driven by a registrar bound to one event against the real admin →
 * api → Postgres chain (V-25). The marks are written by the real
 * `PUT …/attendance/:day` route and read back through the roster route; nothing
 * is mocked. The event is authored through the 007 admin form, the rows by the
 * platform registration path (EARS-16), the binding by the tech-lead SQL
 * runbook (`support/event-grants.ts`, until #2378).
 *
 * The event is an ordinary one held on two Moscow days, so its boxes are its own
 * days, not the configured congress's (#4921). Dev-stand-gated like the rest of
 * the flows tier:
 *
 *   E2E_ADMIN_URL=http://localhost:3200 IDP_ISSUER=… IDP_SERVICE_TOKEN=… \
 *   IDP_PROJECT_ID=… DATABASE_URL=… pnpm --filter @ds/admin exec playwright test \
 *     --config=playwright.flows.config.ts e2e/congress-attendance.spec.ts
 *
 * `E2E_SHOT_DIR` opts into the approved-non-canvas `responsive-web` evidence:
 * `attendance-cell-{desktop,mobile}-{light,dark}.png` + `attendance-filter.png`.
 * Dark = the design-system `.dark` token block on the document root (the admin
 * ships no theme toggle; the `congress-roster.spec.ts` recipe).
 */
const SHOT_DIR = process.env.E2E_SHOT_DIR;
const SCHEDULE = twoDayEvent();
const [
  { day: DAY_1, short: DAY_1_SHORT, label: DAY_1_LABEL },
  { day: DAY_2, short: DAY_2_SHORT, label: DAY_2_LABEL },
] = SCHEDULE.days;

const MARKED = "Абрамова Анна Ильинична";
const OTHERS = ["Борисова Вера Павловна", "Власова Галина Олеговна"];

async function setPalette(page: Page, palette: "light" | "dark") {
  await page.evaluate((mode) => {
    document.documentElement.classList.toggle("dark", mode === "dark");
  }, palette);
  await page.waitForFunction((mode) => {
    const channels = getComputedStyle(document.body).backgroundColor.match(
      /[\d.]+/g,
    );
    if (!channels || channels.length < 3) return false;
    const [r, g, b] = channels.map(Number);
    const luminance = (r * 299 + g * 587 + b * 114) / 1000;
    return mode === "dark" ? luminance < 128 : luminance >= 128;
  }, palette);
}

async function shot(page: Page, name: string): Promise<void> {
  if (!SHOT_DIR) return;
  await mkdir(SHOT_DIR, { recursive: true });
  await page.screenshot({
    path: path.join(SHOT_DIR, `${name}.png`),
    fullPage: true,
    animations: "disabled",
  });
}

/**
 * The day box of the ONE row on screen (the caller narrows by search first).
 * The table and the phone cards both render the cell; only the variant for
 * the current width is visible.
 */
function dayBox(page: Page, label: string) {
  return visible(page.getByRole("checkbox", { name: label }));
}

/** Click one box and wait for the real PUT to answer 200. */
async function mark(page: Page, label: string, day: string) {
  const answered = page.waitForResponse(
    (res) =>
      res.request().method() === "PUT" &&
      res.url().endsWith(`/attendance/${day}`),
  );
  await visible(page.getByTestId("attendance-cell"))
    .getByText(label === DAY_1_LABEL ? DAY_1_SHORT : DAY_2_SHORT)
    .click();
  expect((await answered).status()).toBe(200);
}

function nameCells(page: Page) {
  return visible(
    page
      .getByTestId("roster-table")
      .locator("[data-testid='roster-cell-fullName']"),
  );
}

test.describe.configure({ mode: "serial" });

test.describe("044 EARS-34 — attendance per event day on the roster", () => {
  let eventId = "";
  let deskContext: BrowserContext | undefined;
  let desk: Page;

  test.afterAll(async () => {
    await deskContext?.close();
  });

  test("044 EARS-34: a registrar bound to the event marks a day, it survives a reload, and unmarks it", async ({
    page,
    browser,
  }) => {
    test.setTimeout(300_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await signInAsAdmin(page);
    eventId = await createPublishedEvent(
      page,
      `Семинар-присутствие ${Date.now()}`,
      { startsAtMsk: SCHEDULE.startsAtMsk, durationMin: SCHEDULE.durationMin },
    );
    const slug = await eventSlugFromRoster(page, eventId);
    for (const name of [MARKED, ...OTHERS]) {
      await registerDoctorThroughPlatform(browser, slug, name);
    }

    // EARS-38 — the desk is a registrar bound to THIS event only.
    const registrar = await bootstrapRegistrarAccount(ADMIN_ORIGIN);
    await bindRegistrarToEvent(registrar.email, slug);
    deskContext = await browser.newContext({ baseURL: ADMIN_ORIGIN });
    desk = await deskContext.newPage();
    await desk.setViewportSize({ width: 1440, height: 900 });
    await signInAsAdmin(desk, registrar);
    await desk.waitForURL(new RegExp(`/events/${eventId}/roster$`));
    await expect(desk.getByTestId("roster-total")).toHaveText("Найдено: 3");

    // The column exists and every row carries one box per day of this event.
    await expect(
      desk.getByTestId("roster-table").locator("thead th").last(),
    ).toHaveText("Присутствие");
    await expect(
      visible(desk.getByRole("checkbox", { name: DAY_1_LABEL })),
    ).toHaveCount(3);
    await expect(
      visible(desk.getByRole("checkbox", { name: DAY_2_LABEL })),
    ).toHaveCount(3);

    const search = desk.getByRole("searchbox", { name: "Поиск участника" });
    await search.fill(MARKED);
    await expect(desk.getByTestId("roster-total")).toHaveText("Найдено: 1");
    await expect(dayBox(desk, DAY_1_LABEL)).not.toBeChecked();

    // A click is the whole act — no save button.
    await mark(desk, DAY_1_LABEL, DAY_1);
    await expect(dayBox(desk, DAY_1_LABEL)).toBeChecked();
    await expect(dayBox(desk, DAY_2_LABEL)).not.toBeChecked();
    await expect(desk.getByTestId("attendance-error")).toHaveCount(0);

    // Both renders of the row (table + phone cards) carry the confirmed mark:
    // crossing the md breakpoint without a reload shows it on the phone card.
    await desk.setViewportSize({ width: 390, height: 844 });
    await expect(dayBox(desk, DAY_1_LABEL)).toBeChecked();
    await desk.setViewportSize({ width: 1440, height: 900 });

    // The mark is the server's: a fresh read shows the first day set, the second untouched.
    await desk.reload();
    await expect(desk.getByTestId("roster-total")).toHaveText("Найдено: 3");
    await expect(
      visible(desk.getByRole("checkbox", { name: DAY_1_LABEL, checked: true })),
    ).toHaveCount(1);
    await shot(desk, "attendance-cell-desktop-light");
    await setPalette(desk, "dark");
    await shot(desk, "attendance-cell-desktop-dark");
    await setPalette(desk, "light");
    await desk.getByRole("searchbox", { name: "Поиск участника" }).fill(MARKED);
    await expect(desk.getByTestId("roster-total")).toHaveText("Найдено: 1");
    await expect(dayBox(desk, DAY_1_LABEL)).toBeChecked();
    await expect(dayBox(desk, DAY_2_LABEL)).not.toBeChecked();

    // Phone width: the record cards carry the same boxes, no sideways scroll.
    await desk.getByRole("searchbox", { name: "Поиск участника" }).fill("");
    await expect(desk.getByTestId("roster-total")).toHaveText("Найдено: 3");
    await desk.setViewportSize({ width: 390, height: 844 });
    await expect(
      visible(desk.getByRole("checkbox", { name: DAY_1_LABEL, checked: true })),
    ).toHaveCount(1);
    expect(
      await desk.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      ),
      "the roster does not scroll sideways on a phone",
    ).toBe(0);
    await shot(desk, "attendance-cell-mobile-light");
    await setPalette(desk, "dark");
    await shot(desk, "attendance-cell-mobile-dark");
    await setPalette(desk, "light");
    await desk.setViewportSize({ width: 1440, height: 900 });
    await desk.getByRole("searchbox", { name: "Поиск участника" }).fill(MARKED);
    await expect(desk.getByTestId("roster-total")).toHaveText("Найдено: 1");

    // Unmark and back: both directions are the same idempotent PUT.
    await mark(desk, DAY_2_LABEL, DAY_2);
    await expect(dayBox(desk, DAY_2_LABEL)).toBeChecked();
    await mark(desk, DAY_2_LABEL, DAY_2);
    await expect(dayBox(desk, DAY_2_LABEL)).not.toBeChecked();
    await desk.reload();
    await desk.getByRole("searchbox", { name: "Поиск участника" }).fill(MARKED);
    await expect(desk.getByTestId("roster-total")).toHaveText("Найдено: 1");
    await expect(dayBox(desk, DAY_1_LABEL)).toBeChecked();
    await expect(dayBox(desk, DAY_2_LABEL)).not.toBeChecked();
  });

  test("044 EARS-34: the presence filter narrows the roster by day — «Присутствовал» / «Не отмечен» — and composes with search", async () => {
    test.skip(!eventId, "depends on the event and desk seeded above");
    test.setTimeout(120_000);
    await desk.goto(`/events/${eventId}/roster`);
    await expect(desk.getByTestId("roster-total")).toHaveText("Найдено: 3");

    const day = desk.getByTestId("roster-attendance-day");
    const presence = desk.getByTestId("roster-attendance-presence");
    // A presence means nothing without its day.
    await expect(presence).toBeDisabled();
    await day.selectOption(DAY_1);
    await expect(presence).toBeEnabled();

    await presence.selectOption("marked");
    await expect(desk.getByTestId("roster-total")).toHaveText("Найдено: 1");
    await expect(nameCells(desk)).toHaveText([MARKED]);
    await shot(desk, "attendance-filter");
    await desk.setViewportSize({ width: 390, height: 844 });
    await shot(desk, "attendance-filter-mobile");
    await desk.setViewportSize({ width: 1440, height: 900 });

    await presence.selectOption("unmarked");
    await expect(desk.getByTestId("roster-total")).toHaveText("Найдено: 2");
    expect((await nameCells(desk).allInnerTexts()).sort()).toEqual(
      [...OTHERS].sort(),
    );

    // Composes with search: «Не отмечен» ∩ «Борисова».
    const search = desk.getByRole("searchbox", { name: "Поиск участника" });
    await search.fill("Борисова");
    await expect(desk.getByTestId("roster-total")).toHaveText("Найдено: 1");
    await expect(nameCells(desk)).toHaveText([OTHERS[0]!]);

    // Marking under an active filter re-reads the list: the row leaves the
    // «Не отмечен» set it no longer belongs to.
    await mark(desk, DAY_1_LABEL, DAY_1);
    await expect(desk.getByTestId("roster-total")).toHaveText("Найдено: 0");
    await search.fill("");
    await presence.selectOption("marked");
    await expect(desk.getByTestId("roster-total")).toHaveText("Найдено: 2");
    expect((await nameCells(desk).allInnerTexts()).sort()).toEqual(
      [MARKED, OTHERS[0]!].sort(),
    );

    // Clearing the day clears the presence and restores the whole roster.
    await day.selectOption("");
    await expect(presence).toBeDisabled();
    await expect(desk.getByTestId("roster-total")).toHaveText("Найдено: 3");
  });

  test("044 EARS-22: «Присутствие» sorts by the chosen day's mark — only while a day is chosen — in both directions", async () => {
    test.skip(!eventId, "depends on the event and desk seeded above");
    test.setTimeout(120_000);
    // After the filter test: Абрамова and Борисова are marked on the first day,
    // Власова is not.
    await desk.goto(`/events/${eventId}/roster`);
    await expect(desk.getByTestId("roster-total")).toHaveText("Найдено: 3");
    const table = desk.getByTestId("roster-table");
    // No day — a plain header, no sort control.
    await expect(table.locator("thead th").last()).toHaveText("Присутствие");
    await expect(
      table.locator("thead th").last().locator("button"),
    ).toHaveCount(0);

    await desk.getByTestId("roster-attendance-day").selectOption(DAY_1);
    const presence = table.getByRole("button", {
      name: `Присутствие день ${DAY_1_SHORT}`,
      exact: true,
    });
    // S1-3: «Присутствие» over a smaller «день ДД.ММ», one sort button.
    await expect(presence).toBeVisible();
    await expect(
      presence.getByText(`день ${DAY_1_SHORT}`, { exact: true }),
    ).toBeVisible();
    await expectRosterFits(desk, table);
    await presence.click();
    await expect(desk).toHaveURL(/[?&]sort=presence&dir=asc/);
    await expect(table.locator("thead th").last()).toHaveAttribute(
      "aria-sort",
      "ascending",
    );
    await expect(nameCells(desk).first()).toHaveText(OTHERS[1]!);
    await shot(desk, "roster-sort-presence-day");

    await presence.click();
    await expect(desk).toHaveURL(/[?&]sort=presence&dir=desc/);
    await expect(nameCells(desk).last()).toHaveText(OTHERS[1]!);

    // The day cleared: the sort falls back to the default — out of the address.
    await desk.getByTestId("roster-attendance-day").selectOption("");
    await expect(desk).not.toHaveURL(/[?&](sort|dir)=/);
    await expect(
      table.locator("thead th").last().locator("button"),
    ).toHaveCount(0);
    await expect(nameCells(desk)).toHaveText([MARKED, ...OTHERS]);

    // A reload drops the chosen day (it is not in the address): the stale
    // presence sort is rewritten to the default, never left to revive later.
    await desk.getByTestId("roster-attendance-day").selectOption(DAY_1);
    await presence.click();
    await expect(desk).toHaveURL(/[?&]sort=presence&dir=asc/);
    await desk.reload();
    await expect(desk).not.toHaveURL(/[?&](sort|dir)=/);
    await expect(nameCells(desk)).toHaveText([MARKED, ...OTHERS]);
  });

  test("044 EARS-34: the roster with the attendance column is axe-clean (WCAG 2.1 AA)", async () => {
    test.skip(!eventId, "depends on the event and desk seeded above");
    await desk.goto(`/events/${eventId}/roster`);
    await expect(desk.getByTestId("roster-total")).toHaveText("Найдено: 3");
    await desk.getByTestId("roster-attendance-day").selectOption(DAY_1);
    await expect(desk.getByTestId("roster-attendance-presence")).toBeEnabled();
    const results = await new AxeBuilder({ page: desk })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    const summary = results.violations.map((v) => ({
      id: v.id,
      impact: v.impact,
      nodes: v.nodes.map((n) => n.target).flat(),
    }));
    expect(summary, "axe violations on the roster").toEqual([]);
  });

  test("044 EARS-34: a mark for a day the event no longer has is refused — the box goes back and says so, and a fresh read offers only the event's day", async ({
    page,
  }) => {
    test.skip(!eventId, "depends on the event and desk seeded above");
    test.setTimeout(120_000);
    await desk.goto(`/events/${eventId}/roster`);
    await desk.getByRole("searchbox", { name: "Поиск участника" }).fill(MARKED);
    await expect(desk.getByTestId("roster-total")).toHaveText("Найдено: 1");
    // Two others are marked on the second day before it goes.
    for (const name of OTHERS) {
      await desk.getByRole("searchbox", { name: "Поиск участника" }).fill(name);
      await expect(nameCells(desk)).toHaveText([name]);
      await mark(desk, DAY_2_LABEL, DAY_2);
    }
    await desk.getByRole("searchbox", { name: "Поиск участника" }).fill(MARKED);
    await expect(nameCells(desk)).toHaveText([MARKED]);

    // The administrator shortens the event to its first day while the desk
    // still has the two-day list open.
    await page.setViewportSize({ width: 1440, height: 900 });
    await signInAsAdmin(page);
    await page.goto(`/events/${eventId}`);
    await page.locator("#durationMin").fill("90");
    await page.getByTestId("submit-event").click();
    await expect(page.getByTestId("edit-ok")).toBeVisible({ timeout: 20_000 });

    // The table row and the phone card each hold their own refusal, so the
    // mark is refused at both widths.
    for (const [name, width, height] of [
      ["desktop", 1440, 900],
      ["mobile", 390, 844],
    ] as const) {
      await desk.setViewportSize({ width, height });
      const answered = desk.waitForResponse(
        (res) =>
          res.request().method() === "PUT" &&
          res.url().endsWith(`/attendance/${DAY_2}`),
      );
      await visible(desk.getByTestId("attendance-cell"))
        .getByText(DAY_2_SHORT)
        .click();
      expect((await answered).status()).toBe(422);
      const error = visible(desk.getByTestId("attendance-error"));
      await expect(error).toContainText("Не удалось сохранить отметку.");
      await expect(error).toBeInViewport({ ratio: 1 });
      await expect(dayBox(desk, DAY_2_LABEL)).not.toBeChecked();
      await shot(desk, `attendance-refused-${name}-light`);
      await setPalette(desk, "dark");
      await shot(desk, `attendance-refused-${name}-dark`);
      await setPalette(desk, "light");
    }
    await desk.setViewportSize({ width: 1440, height: 900 });

    await desk.reload();
    await expect(desk.getByTestId("roster-total")).toHaveText("Найдено: 3");
    await expect(
      visible(desk.getByRole("checkbox", { name: DAY_1_LABEL })),
    ).toHaveCount(3);
    await expect(
      visible(desk.getByRole("checkbox", { name: DAY_2_LABEL })),
    ).toHaveCount(0);
    await shot(desk, "attendance-one-day");
  });

  test("044 EARS-34: a mark on a former day of the event is shown under its own label and can only be cleared", async () => {
    test.skip(!eventId, "depends on the marks and the shortened event above");
    test.setTimeout(120_000);
    const former = () => visible(desk.getByTestId("attendance-former"));
    const formerBox = () =>
      former().getByRole("checkbox", { name: /прежний день мероприятия/ });
    for (const [name, width, height, person] of [
      ["desktop", 1280, 900, OTHERS[0]!],
      ["mobile", 390, 844, OTHERS[1]!],
    ] as const) {
      await desk.setViewportSize({ width, height });
      await desk.goto(`/events/${eventId}/roster`);
      await expect(desk.getByTestId("roster-total")).toHaveText("Найдено: 3");
      // Only the rows still marked on the former day show it.
      await expect(former()).toHaveCount(name === "desktop" ? 2 : 1);
      await expect(former().first()).toContainText("Прежние дни мероприятия");
      expect(
        await desk.evaluate(
          () =>
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
        ),
        "the roster does not scroll sideways",
      ).toBe(0);
      await shot(desk, `attendance-former-${name}-light`);
      await setPalette(desk, "dark");
      await shot(desk, `attendance-former-${name}-dark`);
      await setPalette(desk, "light");

      await desk
        .getByRole("searchbox", { name: "Поиск участника" })
        .fill(person);
      await expect(desk.getByTestId("roster-total")).toHaveText("Найдено: 1");
      await expect(formerBox()).toBeChecked();
      const [, month, date] = DAY_2.split("-");
      const answered = desk.waitForResponse(
        (res) =>
          res.request().method() === "PUT" &&
          res.url().endsWith(`/attendance/${DAY_2}`),
      );
      await former()
        .getByText(`${date}.${month}.${DAY_2.slice(0, 4)}`)
        .click();
      expect((await answered).status()).toBe(200);
      await expect(former()).toHaveCount(0);
      await expect(desk.getByTestId("attendance-error")).toHaveCount(0);
      await desk.reload();
      await expect(desk.getByTestId("roster-total")).toHaveText("Найдено: 3");
      await expect(former()).toHaveCount(name === "desktop" ? 1 : 0);
    }
  });

  test("044 EARS-34: after the event is moved to another date the participant card shows the mark of the former day, clears it and keeps its history", async ({
    page,
  }) => {
    test.skip(!eventId, "depends on the first-day marks above");
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await signInAsAdmin(page);
    await page.goto(`/events/${eventId}`);
    await fillDateTime(page.locator("#startsAt"), `${DAY_2}T12:00`);
    await page.getByTestId("submit-event").click();
    await expect(page.getByTestId("edit-ok")).toBeVisible({ timeout: 20_000 });

    await desk.setViewportSize({ width: 1280, height: 900 });
    await desk.goto(`/events/${eventId}/roster`);
    await desk.getByRole("searchbox", { name: "Поиск участника" }).fill(MARKED);
    await expect(desk.getByTestId("roster-total")).toHaveText("Найдено: 1");
    await expect(dayBox(desk, DAY_2_LABEL)).not.toBeChecked();
    await visible(
      desk.getByRole("button", { name: `1 · ${MARKED}`, exact: true }),
    ).click();
    const former = desk
      .getByTestId("participant-card-panel")
      .getByTestId("attendance-former");
    const box = former.getByRole("checkbox", {
      name: /прежний день мероприятия/,
    });
    await expect(box).toBeChecked();
    const results = await new AxeBuilder({ page: desk })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(
      results.violations.map((v) => v.id),
      "axe violations with a former day on screen",
    ).toEqual([]);
    for (const [name, width] of [
      ["desktop", 1280],
      ["mobile", 390],
    ] as const) {
      await desk.setViewportSize({ width, height: 900 });
      for (const palette of ["light", "dark"] as const) {
        await setPalette(desk, palette);
        await shot(desk, `attendance-former-card-${name}-${palette}`);
      }
      await setPalette(desk, "light");
    }
    const answered = desk.waitForResponse(
      (res) =>
        res.request().method() === "PUT" &&
        res.url().endsWith(`/attendance/${DAY_1}`),
    );
    await former.getByText(DAY_1_SHORT).click();
    expect((await answered).status()).toBe(200);
    await expect(desk.getByTestId("attendance-former")).toHaveCount(0);

    // EARS-36 — the cleared former day stays in the card's history.
    const panel = desk.getByTestId("participant-card-panel");
    const history = panel.getByTestId(`participant-card-history-${DAY_1}`);
    for (const [name, width] of [
      ["desktop", 1280],
      ["mobile", 390],
    ] as const) {
      await desk.setViewportSize({ width, height: 900 });
      await desk.reload();
      await expect(panel.getByTestId("participant-card")).toBeVisible();
      await expect(panel.getByTestId("attendance-former")).toHaveCount(0);
      await panel.getByText(/^История отметок/).click();
      await expect(history).toContainText("прежний день мероприятия");
      await expect(
        history.getByTestId("participant-card-history-entry").last(),
      ).toContainText("снял");
      await history.scrollIntoViewIfNeeded();
      for (const palette of ["light", "dark"] as const) {
        await setPalette(desk, palette);
        await shot(desk, `attendance-former-history-${name}-${palette}`);
      }
      await setPalette(desk, "light");
    }
  });
});
