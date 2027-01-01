import {
  addEventSpecialty,
  chooseEventClassification,
  expectDateTime,
  fillDateTime,
  signInAsAdmin,
  typeEventCity,
} from "@ds/e2e/admin-events";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { evidenceShot } from "./support/evidence-shot";

/**
 * 007 EARS-26, EARS-27 (#5207) — the three date-time fields of the admin («Начало»,
 * «Окончание» and the start of a copy) read and take «дд.мм.гггг чч:мм» on a 24-hour
 * clock in every browser language, and take no date and no time that do not exist. A
 * native field took AM and PM from an English browser, and nobody saw it while every
 * spec ran in `ru-RU`.
 */
const UNFINISHED = "Укажите дату и время полностью: дд.мм.гггг чч:мм.";
const VLADIVOSTOK = { name: "Владивосток", timeZone: "Asia/Vladivostok" };

const alerts = (page: Page) =>
  page.getByTestId("event-form").getByRole("alert");

async function openCreate(page: Page): Promise<void> {
  await page.goto("/events/create");
  await expect(page.getByTestId("event-form")).toBeVisible();
  await page.locator("#title").fill(`Двадцать четыре часа ${Date.now()}`);
  await page.locator("#school").fill("Кардиология");
  await chooseEventClassification(page, {
    kindTitle: "Встреча клуба",
    audience: "doctors",
  });
  await addEventSpecialty(page, "Терапия");
  await page.getByTestId("event-participation-format").selectOption("offline");
  await typeEventCity(page, VLADIVOSTOK);
}

/** Puts the caret between two characters, as a click there would. */
async function caretAt(field: Locator, at: number): Promise<void> {
  await field.focus();
  await field.evaluate(
    (input: HTMLInputElement, position) =>
      input.setSelectionRange(position, position),
    at,
  );
}

async function paste(page: Page, field: Locator, text: string): Promise<void> {
  await field.focus();
  await field.press("ControlOrMeta+a");
  await page.evaluate((value) => navigator.clipboard.writeText(value), text);
  await field.press("ControlOrMeta+v");
}

/** Types a day with the first digit of its hours. */
async function typeUnfinished(field: Locator): Promise<void> {
  await field.fill("");
  await field.pressSequentially("230420311");
  await expect(field).toHaveValue("23.04.2031 1");
}

/** The keys typed at this place leave the field and its caret as they are. */
async function expectRefused(
  page: Page,
  field: Locator,
  at: number,
  keys: string,
): Promise<void> {
  const shown = await field.inputValue();
  await caretAt(field, at);
  for (const key of keys) {
    await page.keyboard.press(key);
    await expect(field, `${key} at ${at} of ${shown}`).toHaveValue(shown);
    expect(
      await field.evaluate((input: HTMLInputElement) => input.selectionStart),
    ).toBe(at);
  }
}

/** Every way an operator fills one field; it ends on 18:00 of `day`. */
async function drive(
  page: Page,
  field: Locator,
  day: 2 | 4,
  refused: (text: string | null) => Promise<void>,
): Promise<void> {
  // Typed: the separators come by themselves.
  await field.fill("");
  await expect(field).toHaveAttribute("placeholder", "дд.мм.гггг чч:мм");
  await field.pressSequentially("230420311000");
  await expect(field).toHaveValue("23.04.2031 10:00");

  // Corrected in the middle: nothing else moves, and the caret stays there.
  await caretAt(field, 12);
  await page.keyboard.press("8");
  await expect(field).toHaveValue("23.04.2031 18:00");
  expect(
    await field.evaluate((input: HTMLInputElement) => input.selectionStart),
  ).toBe(13);
  await caretAt(field, 2);
  await page.keyboard.press("Backspace");
  await page.keyboard.press("4");
  await expect(field).toHaveValue("24.04.2031 18:00");

  // 19 hours become 23 over the digits: the later one gives way to a real hour.
  await caretAt(field, 12);
  await page.keyboard.press("9");
  await expect(field).toHaveValue("24.04.2031 19:00");
  await caretAt(field, 11);
  await page.keyboard.press("2");
  await expect(field).toHaveValue("24.04.2031 20:00");
  await page.keyboard.press("3");
  await expect(field).toHaveValue("24.04.2031 23:00");

  // Pasted, also in the form the field stores.
  await paste(page, field, "25.04.2031 19:30");
  await expect(field).toHaveValue("25.04.2031 19:30");
  await paste(page, field, "2031-04-23T18:00");
  await expect(field).toHaveValue("23.04.2031 18:00");

  // A paste with PM is not read as the morning, and one of no real day as no other.
  for (const text of ["04/23/2031, 06:00 PM", "31.02.2031 10:00"]) {
    await paste(page, field, text);
    await expect(field).toHaveValue("23.04.2031 18:00");
  }

  // Not on the calendar, not on the clock: the key does not go in.
  await field.fill("");
  await field.pressSequentially("3102");
  await expect(field).toHaveValue("31.0");
  await field.pressSequentially("32031");
  await expect(field).toHaveValue("31.03.2031 ");
  await field.pressSequentially("25");
  await expect(field).toHaveValue("31.03.2031 2");
  await field.pressSequentially("37");
  await expect(field).toHaveValue("31.03.2031 23:07");
  await expectRefused(page, field, 4, "246");
  await expectRefused(page, field, 11, "39");
  await expectRefused(page, field, 14, "68");

  // 4 can only be the fourth day. Left unfinished, the field says so and keeps it.
  await field.fill("");
  await page.keyboard.press("4");
  await expect(field).toHaveValue("04.");
  await field.pressSequentially("42031");
  await expect(field).toHaveValue("04.04.2031 ");
  await field.press("Tab");
  await page.keyboard.press("Tab");
  await refused(UNFINISHED);
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await expect(field).toHaveValue("04.04.2031 ");

  // The calendar of the browser sets the day and leaves the hours.
  await fillDateTime(field, `2031-05-0${day - 1}T18:00`);
  await refused(null);
  const box = field.locator("xpath=..");
  await box.getByRole("button", { name: /календар/u }).click();
  await page.keyboard.press("ArrowRight");
  await expect(field).toHaveValue(`0${day}.05.2031 18:00`);
  await page.keyboard.press("Enter");
}

for (const locale of ["en-US", "ru-RU"]) {
  test.describe(`007 EARS-26, EARS-27 — a date and a time in a browser in ${locale}`, () => {
    test.use({ locale, permissions: ["clipboard-read", "clipboard-write"] });

    test(`007 EARS-27: ${locale} — the start and the end are typed, pasted, corrected and picked on a 24-hour clock, and saved as typed`, async ({
      page,
    }) => {
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await signInAsAdmin(page);
      expect(await page.evaluate(() => navigator.language)).toBe(locale);
      await openCreate(page);
      if (locale === "en-US") {
        await evidenceShot(page, "after-date-time-24h-empty", {
          desktopWidth: 1280,
        });
      }
      for (const [id, day] of [
        ["startsAt", 2],
        ["endsAt", 4],
      ] as const) {
        const field = page.locator(`#${id}`);
        const message = page
          .locator("div")
          .filter({ has: field })
          .last()
          .getByRole("alert");
        await drive(page, field, day, async (text) => {
          if (text === null) await expect(message).toHaveCount(0);
          else await expect(message).toContainText(text);
        });
      }

      // A submit with unfinished times sends nothing.
      await typeUnfinished(page.locator("#startsAt"));
      await typeUnfinished(page.locator("#endsAt"));
      await page.getByTestId("submit-event").click();
      await expect(alerts(page)).toHaveCount(2);
      await expect(alerts(page)).toContainText([UNFINISHED, UNFINISHED]);
      await expect(page.locator("#startsAt")).toBeFocused();
      await expect(page).toHaveURL(/\/events\/create$/u);
      if (locale === "en-US") {
        await evidenceShot(page, "after-date-time-24h-refused", {
          desktopWidth: 1280,
        });
      }

      await fillDateTime(page.locator("#startsAt"), "2031-04-23T18:00");
      await fillDateTime(page.locator("#endsAt"), "2031-04-24T21:30");
      await expect(alerts(page)).toHaveCount(0);
      await page.getByTestId("submit-event").click();
      await page.waitForURL(/\/events\/[0-9a-f-]{36}$/u);
      await page.reload();
      await expect(page.locator("#startsAt")).toHaveValue("23.04.2031 18:00");
      await expect(page.locator("#endsAt")).toHaveValue("24.04.2031 21:30");
      await expect(page.getByTestId("event-form")).not.toContainText(
        /\b[AP]M\b/u,
      );
      expect(
        await page.evaluate(async () => {
          const id = location.pathname.split("/").pop();
          const response = await fetch(`/v1/admin/events/${id}`);
          const { startsAt, durationMin } = (await response.json()) as {
            startsAt: string;
            durationMin: number;
          };
          return [startsAt, durationMin];
        }),
      ).toEqual(["2031-04-23T08:00:00.000Z", 1650]);
      if (locale === "en-US") {
        await evidenceShot(page, "after-date-time-24h", {
          desktopWidth: 1280,
        });
      }

      // 007 EARS-22 — the start of a copy is the same field.
      const source = page.url();
      await page.getByTestId("event-copy-open").click();
      const start = page.getByTestId("event-copy-starts-at");
      const error = page.getByTestId("event-copy-starts-at-error");
      await drive(page, start, 2, async (text) => {
        if (text === null) await expect(error).toHaveCount(0);
        else await expect(error).toContainText(text);
      });
      if (locale === "en-US") {
        await evidenceShot(page, "after-date-time-24h-copy", {
          desktopWidth: 1280,
        });
      }
      await typeUnfinished(start);
      await start.press("Enter");
      await expect(error).toContainText(UNFINISHED);
      expect(page.url()).toBe(source);
      await expect(start).toBeFocused();
      if (locale === "en-US") {
        await evidenceShot(page, "after-date-time-24h-copy-refused", {
          desktopWidth: 1280,
        });
      }
      await fillDateTime(start, "2031-06-05T09:15");
      await page.getByTestId("event-copy-submit").click();
      await page.waitForURL(
        (url) =>
          /\/events\/[0-9a-f-]{36}$/u.test(url.pathname) && url.href !== source,
      );
      await expectDateTime(page.locator("#startsAt"), "2031-06-05T09:15");
      expect(errors).toEqual([]);
    });
  });
}
