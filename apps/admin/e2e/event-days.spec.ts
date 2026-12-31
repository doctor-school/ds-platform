import {
  addEventSpecialty,
  chooseEventClassification,
  expectDateTime,
  fillDateTime,
  signInAsAdmin,
  typeEventCity,
} from "@ds/e2e/admin-events";
import type { EventAdminDetail } from "@ds/schemas";
import { expect, type Page, test } from "@playwright/test";
import { evidenceShot } from "./support/evidence-shot";

/**
 * 007 EARS-27, EARS-28 (#5207), browser half — «Начало» and «Окончание» of an
 * in-person event on the admin form. The API e2e
 * (`apps/api/test/admin/event-days.e2e-spec.ts`) proves what is stored and
 * refused; this proves what the operator sees: the pair in the time of the city,
 * the end that follows the start, the refusals at their fields with the typed
 * values kept, and the start of a hybrid event by the clock of its city.
 */
const VLADIVOSTOK = { name: "Владивосток", timeZone: "Asia/Vladivostok" };
const BERLIN = { name: "Берлин", timeZone: "Europe/Berlin" };
const ORDER = "Окончание должно быть позже начала.";
const TOO_LONG = "Слишком долго: мероприятие длится не больше 14 дней.";
const SKIPPED = "В этом городе в указанный день нет такого времени";
const LENGTH_MAX = "Слишком много: максимум 1440 минут (24 часа).";

/** The line of the event page, whose own function decides whether it has the year (#5214). */
const siteLine = (rest: string) =>
  new RegExp(
    `^Сейчас на сайте: 23 апреля(?: 2031)?, ${rest.replace(/[()+]/gu, "\\$&")}$`,
    "u",
  );

const start = (page: Page) => page.locator("#startsAt");
const end = (page: Page) => page.locator("#endsAt");
const minutes = (page: Page) => page.locator("#durationMin");
const alerts = (page: Page) =>
  page.getByTestId("event-form").getByRole("alert");
const format = (page: Page) => page.getByTestId("event-participation-format");

async function openCreate(
  page: Page,
  title: string,
  participationFormat: "offline" | "hybrid",
): Promise<void> {
  await page.goto("/events/create");
  await expect(page.getByTestId("event-form")).toBeVisible();
  await page.locator("#title").fill(title);
  await page.locator("#school").fill("Ортопедия");
  // «Встреча клуба» allows every format, so the switch to online is offered.
  await chooseEventClassification(page, {
    kindTitle: "Встреча клуба",
    audience: "doctors",
  });
  await addEventSpecialty(page, "Терапия");
  await format(page).selectOption(participationFormat);
}

/** Saves the create form and returns the id of the new event. */
async function created(page: Page): Promise<string> {
  await page.getByTestId("submit-event").click();
  await page.waitForURL(/\/events\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId("event-form")).toBeVisible();
  return new URL(page.url()).pathname.split("/").pop()!;
}

async function twoDays(page: Page, city = VLADIVOSTOK): Promise<string> {
  await openCreate(page, `Два дня ${Date.now()}`, "offline");
  await typeEventCity(page, city);
  await fillDateTime(start(page), "2031-04-23T10:00");
  await fillDateTime(end(page), "2031-04-24T18:00");
  return created(page);
}

async function save(page: Page): Promise<void> {
  await page.getByTestId("submit-event").click();
  await expect(page.getByTestId("edit-ok")).toBeVisible();
}

/** What the server holds of the time of an event. */
async function stored(page: Page, id: string) {
  return page.evaluate(async (eventId) => {
    const res = await fetch(`/v1/admin/events/${eventId}`, {
      credentials: "include",
    });
    const { startsAt, durationMin } = (await res.json()) as {
      startsAt: string;
      durationMin: number;
    };
    return [startsAt, durationMin];
  }, id);
}

async function sameDays(page: Page): Promise<void> {
  await expectDateTime(start(page), "2031-04-23T10:00");
  await expectDateTime(end(page), "2031-04-24T18:00");
}

test.describe("007 EARS-27 — the start and the end of an in-person event", () => {
  test.beforeEach(async ({ page }) => {
    await signInAsAdmin(page);
  });

  test("007 EARS-27: a two-day event in another city is typed by its clock, saved, reopened with the same start and end and saved again", async ({
    page,
  }) => {
    await openCreate(page, `Два дня ${Date.now()}`, "offline");
    await typeEventCity(page, VLADIVOSTOK);
    await expect(minutes(page)).toHaveCount(0);
    await fillDateTime(page.getByLabel("Начало"), "2031-04-23T10:00");
    await fillDateTime(page.getByLabel("Окончание"), "2031-04-24T18:00");
    await expect(page.getByTestId("event-moscow-time")).toHaveText(
      "По Москве: 23 апреля 2031 г., 03:00",
    );
    await expect(page.getByTestId("event-days")).toHaveText(
      "Продолжительность: 2 дня",
    );
    await expect(page.getByTestId("event-site-line")).toHaveText(
      siteLine("10:00 (МСК+7) · 1920 минут"),
    );
    await evidenceShot(page, "after-in-person-range", { desktopWidth: 1280 });

    const id = await created(page);
    const time = ["2031-04-23T00:00:00.000Z", 1920];
    expect(await stored(page, id)).toEqual(time);
    await page.reload();
    await sameDays(page);
    await page.locator("#description").fill("Программа двух дней");
    await save(page);
    await sameDays(page);
    expect(await stored(page, id)).toEqual(time);
  });

  test("007 EARS-27: an end not later than the start, 14 days and a minute, and a skipped time are refused at their fields, and what was typed stays", async ({
    page,
  }) => {
    const id = await twoDays(page, BERLIN);
    const before = await stored(page, id);
    for (const [startsAt, endsAt, message] of [
      ["2031-04-23T10:00", "2031-04-23T10:00", ORDER],
      ["2031-04-23T10:00", "2031-04-22T18:00", ORDER],
      ["2031-04-23T10:00", "2031-05-07T10:01", TOO_LONG],
      // Berlin's clocks go forward at 02:00 on 30 March 2031.
      ["2031-03-30T02:30", "2031-03-30T12:00", SKIPPED],
      ["2031-03-29T10:00", "2031-03-30T02:30", SKIPPED],
    ] as const) {
      await fillDateTime(start(page), startsAt);
      await fillDateTime(end(page), endsAt);
      await page.getByTestId("submit-event").click();
      await expect(alerts(page)).toHaveCount(1);
      await expect(alerts(page)).toContainText(message);
      const refused = endsAt === "2031-03-30T12:00" ? start(page) : end(page);
      await expect(refused).toHaveAttribute("aria-invalid", "true");
      await expectDateTime(start(page), startsAt);
      await expectDateTime(end(page), endsAt);
      if (endsAt === "2031-04-22T18:00") {
        await evidenceShot(page, "after-in-person-range-refused", {
          desktopWidth: 1280,
        });
      }
    }
    expect(await stored(page, id)).toEqual(before);
    // 14 days to the minute are accepted.
    await fillDateTime(start(page), "2031-04-23T10:00");
    await fillDateTime(end(page), "2031-05-07T10:00");
    await expect(alerts(page)).toHaveCount(0);
    await save(page);
    expect(await stored(page, id)).toEqual(["2031-04-23T08:00:00.000Z", 20160]);
  });

  test("007 EARS-27: moving the start keeps the length, through a change of the clocks too; an end typed before the start waits for the start to be corrected", async ({
    page,
  }) => {
    await twoDays(page, BERLIN);
    await fillDateTime(start(page), "2031-05-14T10:00");
    await expectDateTime(end(page), "2031-05-15T18:00");
    // An emptied start in between loses nothing.
    await start(page).fill("");
    await expectDateTime(end(page), "2031-05-15T18:00");
    // The night of 26 October 2031 has 25 hours in Berlin.
    await fillDateTime(start(page), "2031-10-25T10:00");
    await expectDateTime(end(page), "2031-10-26T17:00");
    // The hours stay, and so does the length, in another zone.
    await typeEventCity(page, VLADIVOSTOK);
    await expectDateTime(start(page), "2031-10-25T10:00");
    await expectDateTime(end(page), "2031-10-26T18:00");

    await fillDateTime(end(page), "2031-10-24T18:00");
    await end(page).blur();
    await expect(alerts(page)).toContainText(ORDER);
    await fillDateTime(start(page), "2031-10-23T10:00");
    await expectDateTime(end(page), "2031-10-24T18:00");
    await expect(alerts(page)).toHaveCount(0);
    await start(page).blur();
    await fillDateTime(start(page), "2031-10-24T10:00");
    await expectDateTime(end(page), "2031-10-25T18:00");
    await save(page);
  });

  test("007 EARS-28: an end typed before the zone of the city is chosen keeps its hours, and the length is computed once the zone is known", async ({
    page,
  }) => {
    // Berlin's clocks go forward on 30 March 2031 and back on 26 October.
    for (const [startsAt, endsAt, length] of [
      ["2031-03-29T10:00", "2031-03-30T18:00", 31 * 60],
      ["2031-10-25T10:00", "2031-10-26T18:00", 33 * 60],
    ] as const) {
      await openCreate(page, `Пояс позже времени ${Date.now()}`, "offline");
      await fillDateTime(start(page), startsAt);
      await fillDateTime(end(page), endsAt);
      await typeEventCity(page, BERLIN);
      await expect(page.getByTestId("event-days")).toBeVisible();
      await expectDateTime(start(page), startsAt);
      await expectDateTime(end(page), endsAt);
      const id = await created(page);
      expect((await stored(page, id))[1]).toBe(length);
      await expectDateTime(end(page), endsAt);
    }

    // The zone skips the typed end: refused at once, and the hours stay.
    await openCreate(page, `Пояс пропускает час ${Date.now()}`, "offline");
    await fillDateTime(start(page), "2031-03-29T10:00");
    await fillDateTime(end(page), "2031-03-30T02:30");
    await typeEventCity(page, BERLIN);
    await expect(alerts(page)).toHaveCount(1);
    await expect(alerts(page)).toContainText(SKIPPED);
    await expect(end(page)).toHaveAttribute("aria-invalid", "true");
    await expectDateTime(end(page), "2031-03-30T02:30");
    await fillDateTime(end(page), "2031-03-30T03:30");
    await expect(alerts(page)).toHaveCount(0);

    // Another format in between does not end the wait; typed minutes do.
    for (const [other, typed, expected] of [
      ["online", null, "2031-03-30T18:00"],
      ["hybrid", null, "2031-03-30T18:00"],
      ["online", "120", "2031-03-29T12:00"],
    ] as const) {
      await openCreate(page, `Формат туда и обратно ${Date.now()}`, "offline");
      await fillDateTime(start(page), "2031-03-29T10:00");
      await fillDateTime(end(page), "2031-03-30T18:00");
      await format(page).selectOption(other);
      if (typed) await minutes(page).fill(typed);
      await format(page).selectOption("offline");
      await typeEventCity(page, BERLIN);
      await expect(page.getByTestId("event-days")).toBeVisible();
      await expectDateTime(end(page), expected);
    }

    // From one known zone to another the length stays, as EARS-28 says.
    await fillDateTime(start(page), "2031-03-29T10:00");
    await fillDateTime(end(page), "2031-03-30T18:00");
    await typeEventCity(page, VLADIVOSTOK);
    await expectDateTime(end(page), "2031-03-30T17:00");
  });

  test("007 EARS-27: a two-day event is refused at the length when it becomes online or hybrid, and accepted with a shorter one", async ({
    page,
  }) => {
    const id = await twoDays(page);
    const before = await stored(page, id);
    for (const other of ["hybrid", "online"] as const) {
      await format(page).selectOption(other);
      await expect(end(page)).toHaveCount(0);
      await expect(minutes(page)).toHaveValue("1920");
      await page.getByTestId("submit-event").click();
      await expect(alerts(page)).toHaveCount(1);
      await expect(alerts(page)).toContainText(LENGTH_MAX);
      await expect(minutes(page)).toHaveAttribute("aria-invalid", "true");
    }
    await evidenceShot(page, "after-long-length-refused", {
      desktopWidth: 1280,
    });
    expect(await stored(page, id)).toEqual(before);
    // Back in person nothing is lost.
    await format(page).selectOption("offline");
    await sameDays(page);
    await format(page).selectOption("online");
    await minutes(page).fill("90");
    await save(page);
    expect(await stored(page, id)).toEqual(["2031-04-23T07:00:00.000Z", 90]);
  });

  test("007 EARS-27: an event of 2880 minutes without a city opens with its end in МСК, is saved and takes a new end", async ({
    page,
  }) => {
    const id = await twoDays(page, {
      name: "Москва",
      timeZone: "Europe/Moscow",
    });
    // No screen makes an in-person event without a city any more, so the read
    // answers as for one stored before; the bodies of the saves are checked here
    // and what the server does with them in the API e2e.
    const sent: { startsAtLocal: string; endsAtLocal: string }[] = [];
    await page.route(`**/v1/admin/events/${id}`, async (route) => {
      if (route.request().method() === "PATCH") {
        const body = route.request().postDataBuffer()!.toString("utf8");
        sent.push(JSON.parse(/\{.*\}/su.exec(body)![0]) as (typeof sent)[0]);
      }
      const response = await route.fetch({ method: "GET" });
      return route.fulfill({
        response,
        json: {
          ...((await response.json()) as EventAdminDetail),
          venueCity: null,
          venueTimeZone: null,
          settlement: null,
          durationMin: 2880,
        },
      });
    });
    await page.reload();
    await expectDateTime(start(page), "2031-04-23T10:00");
    await expectDateTime(end(page), "2031-04-25T10:00");
    await expect(page.getByTestId("event-form")).toContainText(
      "Время указывается по Москве (МСК)",
    );
    await expect(page.getByTestId("event-days")).toHaveText(
      "Продолжительность: 3 дня",
    );
    await expect(page.getByTestId("event-site-line")).toHaveText(
      siteLine("10:00 (МСК) · 2880 минут"),
    );
    await page.getByTestId("submit-event").click();
    await expect.poll(() => sent.length).toBe(1);
    await fillDateTime(end(page), "2031-04-24T18:00");
    await page.getByTestId("submit-event").click();
    await expect.poll(() => sent.length).toBe(2);
    expect(sent.map((body) => [body.startsAtLocal, body.endsAtLocal])).toEqual([
      ["2031-04-23T10:00", "2031-04-25T10:00"],
      ["2031-04-23T10:00", "2031-04-24T18:00"],
    ]);
    await page.unrouteAll({ behavior: "wait" });
  });

  test("007 EARS-27: a hybrid event shows its start by the clock of its city only when the clocks differ", async ({
    page,
  }) => {
    await openCreate(page, `Гибрид ${Date.now()}`, "hybrid");
    const cityTime = page.getByTestId("event-city-time");
    await fillDateTime(start(page), "2031-04-23T10:00");
    await minutes(page).fill("90");
    await expect(cityTime).toHaveCount(0);
    await typeEventCity(page, {
      name: "Москва",
      timeZone: "Europe/Moscow",
    });
    await expect(cityTime).toHaveCount(0);
    await typeEventCity(page, VLADIVOSTOK);
    await expect(page.getByLabel("Дата и время (МСК)")).toBeVisible();
    await expect(cityTime).toHaveText(
      "В городе проведения: 23 апреля 2031 г., 17:00 МСК+7",
    );
    await evidenceShot(page, "after-hybrid-city-time", { desktopWidth: 1280 });
    const id = await created(page);
    expect(await stored(page, id)).toEqual(["2031-04-23T07:00:00.000Z", 90]);
    await expect(cityTime).toBeVisible();
  });
});
