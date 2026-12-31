import {
  addEventSpecialty,
  chooseEventClassification,
  expectDateTime,
  fillDateTime,
  publishEvent,
  retireEventFromStorefronts,
  signInAsAdmin,
  typeEventCity,
} from "@ds/e2e/admin-events";
import { expect, type Page, test } from "@playwright/test";
import { evidenceShot } from "./support/evidence-shot";

/**
 * 007 EARS-26, EARS-28 (#2547), browser half — the city of an in-person event on
 * the admin form. The API e2e (`apps/api/test/admin/event-city.e2e-spec.ts`)
 * proves what is stored, refused and mailed; this proves what the operator sees:
 * the field that asks for the city, the zones of a region, the Moscow time below
 * the start, the hours that stay when the city changes, and the warning about
 * the letter.
 *
 * The settlement book is not loaded on every stand, so a saved event takes a
 * typed city; the type-ahead itself is driven over an answer of the same shape.
 */
const SPARE = "11111111-1111-4111-8111-111111111111";
const HINT = "Записавшимся придёт письмо о новом времени.";
const alerts = (page: Page, testId: string) =>
  page.getByTestId(testId).getByRole("alert");

async function openCreate(page: Page, title: string): Promise<void> {
  await page.goto("/events/create");
  await expect(page.getByTestId("event-form")).toBeVisible();
  await page.locator("#title").fill(title);
  await page.locator("#school").fill("Кардиология");
  await fillDateTime(page.locator("#startsAt"), "2031-04-23T10:00");
  await page.locator("#durationMin").fill("90");
  await chooseEventClassification(page, {
    kindTitle: "Конгресс",
    audience: "doctors",
  });
  await addEventSpecialty(page, "Терапия");
  await page.getByTestId("event-participation-format").selectOption("offline");
}

async function save(page: Page): Promise<void> {
  await page.getByTestId("submit-event").click();
  await expect(page.getByTestId("edit-ok")).toBeVisible();
}

test.describe("007 EARS-26, EARS-28 — the city of an in-person event", () => {
  test("007 EARS-26: a new in-person event without a city or a zone is refused at the field; a city abroad is typed with a chosen zone and read back", async ({
    page,
  }) => {
    await signInAsAdmin(page);
    await openCreate(page, `Очно за границей ${Date.now()}`);
    await page.getByTestId("submit-event").click();
    await expect(alerts(page, "event-city").first()).toContainText(
      "Укажите город проведения.",
    );
    await evidenceShot(page, "admin-city-required");

    await page
      .getByTestId("event-city-typed")
      .locator("xpath=ancestor::label[1]")
      .click();
    await page.getByTestId("event-city-name").fill("Берлин");
    await page.getByTestId("submit-event").click();
    await expect(alerts(page, "event-city").first()).toContainText(
      "Выберите часовой пояс города.",
    );

    // The city says that the time goes by its clock, so the date field no
    // longer says МСК.
    await expect(page.getByLabel("Начало")).toBeVisible();
    await expect(page.getByTestId("event-form")).toContainText(
      "Время будет прочитано по часам города, когда вы выберете часовой пояс.",
    );
    await expect(page.getByTestId("event-form")).not.toContainText(
      "Время указывается по Москве (МСК)",
    );
    await evidenceShot(page, "admin-city-no-zone");

    const zone = page.getByTestId("event-city-zone");
    await zone.click();
    const zones = page.locator(
      `[id="${await zone.getAttribute("aria-controls")}"]`,
    );
    const search = zones.getByRole("combobox");
    await search.fill("Абракадабра");
    await expect(zones).toContainText("Часовой пояс не найден.");
    for (const [query, name] of [
      ["Санкт-Петербург", "Europe/Moscow"],
      ["Казань", "Europe/Moscow"],
      ["Хабаровск", "Asia/Vladivostok"],
      ["Минск", "Europe/Minsk"],
      ["Стамбул", "Europe/Istanbul"],
      ["Лондон", "Europe/London"],
      ["Дубай", "Asia/Dubai"],
      ["Россия", "Asia/Yekaterinburg"],
      ["США", "America/New_York"],
      ["Europe/Paris", "Europe/Paris"],
      ["Берлин", "Europe/Berlin"],
    ] as const) {
      await search.fill(query);
      await expect(
        zones.getByRole("option").filter({ hasText: `(${name})` }),
      ).toBeVisible();
    }
    await expect(zones.getByRole("option")).toHaveCount(1);
    // Enter takes the highlighted option, so the place typed in full is first.
    for (const [query, name] of [
      ["Омск", "Asia/Omsk"],
      ["Рим", "Europe/Rome"],
      ["Порту", "Europe/Lisbon"],
      ["Томск", "Asia/Tomsk"],
      ["Сочи ", "Europe/Moscow"],
    ] as const) {
      await search.fill(query);
      await expect(zones.getByRole("option").first()).toContainText(
        `(${name})`,
      );
      await search.press("Enter");
      await expect(zone).toContainText(`(${name})`);
      await zone.click();
    }
    // Two cities of one name: both zones are offered.
    await search.fill("Железногорск");
    await expect(zones.getByRole("option")).toHaveCount(2);
    await search.fill("Берлин");
    await expect(zones.getByRole("option")).toHaveCount(1);
    await evidenceShot(page, "admin-city-zone-search");
    await zones.getByRole("option").click();
    await expect(page.getByTestId("event-moscow-time")).toHaveText(
      "По Москве: 23 апреля 2031 г., 11:00",
    );
    await fillDateTime(page.locator("#endsAt"), "2031-04-24T18:00");
    await evidenceShot(page, "admin-city-abroad");
    await page.getByTestId("submit-event").click();
    await page.waitForURL(/\/events\/[0-9a-f-]{36}$/);
    await page.reload();
    await expect(page.getByTestId("event-city-name")).toHaveValue("Берлин");
    await expect(page.getByTestId("event-city-zone")).toContainText(
      "(Europe/Berlin)",
    );
    await expectDateTime(page.locator("#startsAt"), "2031-04-23T10:00");
    await expectDateTime(page.locator("#endsAt"), "2031-04-24T18:00");
    await expect(page.getByTestId("event-detail-header")).toContainText(
      "23 апреля 2031 г., 10:00 МСК−1",
    );
  });

  test("007 EARS-26: a settlement brings its zone; a region with several zones offers them with the main one chosen", async ({
    page,
  }) => {
    await page.route("**/v1/public/settlements/search?*", (route) =>
      route.fulfill({
        json: {
          items: [
            {
              id: SPARE,
              fiasId: SPARE,
              title: "Якутск",
              kind: "г",
              region: {
                id: SPARE,
                fiasId: SPARE,
                title: "Республика Саха (Якутия)",
              },
              timeZones: ["Asia/Yakutsk", "Asia/Vladivostok", "Asia/Magadan"],
            },
          ],
        },
      }),
    );
    await signInAsAdmin(page);
    await openCreate(page, `Очно в Якутии ${Date.now()}`);
    const trigger = page.getByTestId("event-city-search");
    await trigger.click();
    const panel = page.locator(
      `[id="${await trigger.getAttribute("aria-controls")}"]`,
    );
    await expect(panel).toContainText("Начните вводить название города.");
    await panel.getByRole("combobox").fill("Якут");
    await panel.getByText("Якутск, Республика Саха (Якутия)").click();
    await expect(trigger).toContainText("Якутск, Республика Саха (Якутия)");
    const zone = page.getByTestId("event-city-zone");
    await expect(zone).toHaveValue("Asia/Yakutsk");
    await expect(zone.locator("option")).toHaveCount(3);
    await expect(page.getByTestId("event-moscow-time")).toHaveText(
      "По Москве: 23 апреля 2031 г., 04:00",
    );
    await zone.selectOption("Asia/Magadan");
    await expect(page.getByTestId("event-moscow-time")).toHaveText(
      "По Москве: 23 апреля 2031 г., 02:00",
    );
    await evidenceShot(page, "admin-city-three-zones");
  });

  test("007 EARS-26: a new typed city asks to check the zone until it is chosen again or the name returns", async ({
    page,
  }) => {
    await signInAsAdmin(page);
    await openCreate(page, `Очно с другим городом ${Date.now()}`);
    await typeEventCity(page, {
      name: "Екатеринбург",
      timeZone: "Asia/Yekaterinburg",
    });
    const check = page.getByTestId("event-city-zone-check");
    await expect(check).toHaveCount(0);
    await page.getByTestId("submit-event").click();
    await page.waitForURL(/\/events\/[0-9a-f-]{36}$/);

    const name = page.getByTestId("event-city-name");
    const zone = page.getByTestId("event-city-zone");
    await name.fill("Калининград");
    await expect(check).toHaveText(
      "Проверьте часовой пояс: он выбран для города «Екатеринбург».",
    );
    await expect(zone).toContainText("(Asia/Yekaterinburg)");
    await evidenceShot(page, "admin-city-zone-check");
    await name.fill("Екатеринбург");
    await expect(check).toHaveCount(0);

    await typeEventCity(page, {
      name: "Калининград",
      timeZone: "Europe/Kaliningrad",
    });
    await expect(check).toHaveCount(0);
    await save(page);
    await expect(check).toHaveCount(0);
    await name.fill("Советск");
    await expect(check).toContainText("«Калининград»");
    // A zone that also fits the new name is saved as it is and then belongs to it.
    await save(page);
    await expect(check).toHaveCount(0);
  });

  test("007 EARS-28: another city of a published event keeps the hours and warns about the letter; hours corrected to the same moment do not", async ({
    page,
  }) => {
    await signInAsAdmin(page);
    await openCreate(page, `Очно с переездом ${Date.now()}`);
    await typeEventCity(page);
    await page.getByTestId("submit-event").click();
    await page.waitForURL(/\/events\/[0-9a-f-]{36}$/);
    const id = new URL(page.url()).pathname.split("/").pop()!;
    await publishEvent(page);
    try {
      await expect(page.getByText(HINT)).toHaveCount(0);
      await typeEventCity(page, {
        name: "Владивосток",
        timeZone: "Asia/Vladivostok",
      });
      const start = page.locator("#startsAt");
      await expect(start).toHaveValue("2031-04-23T10:00");
      await expect(page.getByTestId("event-hours-kept")).toBeVisible();
      await expect(page.getByText(HINT)).toBeVisible();
      await evidenceShot(page, "admin-city-moved");

      await fillDateTime(start, "2031-04-23T17:00");
      await expect(page.getByText(HINT)).toHaveCount(0);
      await fillDateTime(start, "2031-04-23T10:00");
      await save(page);
      await expect(page.getByTestId("event-detail-header")).toContainText(
        "23 апреля 2031 г., 10:00 МСК+7",
      );
      await expect(page.getByText(HINT)).toHaveCount(0);
    } finally {
      await retireEventFromStorefronts(page, id);
    }
  });

  test("007 EARS-26: an in-person event that never had a city says that its time is Moscow's and is saved without one", async ({
    page,
  }) => {
    await signInAsAdmin(page);
    await openCreate(page, `Очно без города ${Date.now()}`);
    await typeEventCity(page);
    await page.getByTestId("submit-event").click();
    await page.waitForURL(/\/events\/[0-9a-f-]{36}$/);
    const id = new URL(page.url()).pathname.split("/").pop()!;
    // No screen makes such an event any more, so the read answers as for one
    // that was stored before the city existed.
    const sent: unknown[] = [];
    await page.route(`**/v1/admin/events/${id}`, async (route) => {
      if (route.request().method() === "PATCH") {
        sent.push(route.request().postData());
        return route.fulfill({
          response: await route.fetch({ method: "GET" }),
        });
      }
      const response = await route.fetch();
      return route.fulfill({
        response,
        json: {
          ...((await response.json()) as object),
          venueCity: null,
          venueTimeZone: null,
          settlement: null,
        },
      });
    });
    await page.reload();
    await expect(page.getByTestId("event-city")).toContainText(
      "Пока город не выбран, время показывается по Москве (МСК).",
    );
    await expect(page.getByTestId("event-detail-header")).toContainText(
      "10:00 МСК",
    );
    await page.locator("#description").fill("Новое описание");
    await page.getByTestId("submit-event").click();
    await expect.poll(() => sent.length).toBe(1);
    // The save is answered by this route: let it finish before the page closes.
    await page.unrouteAll({ behavior: "wait" });
  });
});
