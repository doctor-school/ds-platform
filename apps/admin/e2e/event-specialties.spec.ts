import { expect, type Page, test } from "@playwright/test";
import {
  addEventSpecialty,
  chooseEventClassification,
  fillDateTime,
  signInAsAdmin,
} from "@ds/e2e/admin-events";

/**
 * ADR-0016 design §2.17 (#2612) — the specialties of an event on its form, on
 * the real api: an event for doctors picks them from the Минздрав book, keeps
 * their order and one «Основная»; an event for experts keeps the text «Для
 * кого». Dev-stand-gated and MANUAL like every `apps/admin/e2e` flow spec.
 */
const EVENT_URL = /\/events\/[0-9a-f-]{36}$/;
const rows = (page: Page) =>
  page.locator('[data-testid^="event-specialty-row-"]');
/** `Хирургия*` is the primary. */
async function shape(page: Page): Promise<string[]> {
  const names: string[] = [];
  for (const row of await rows(page).all()) {
    const [name, badge] = await row
      .locator("span")
      .first()
      .evaluate((el) => [
        el.firstChild?.textContent ?? "",
        el.querySelector("*")?.textContent ?? "",
      ]);
    names.push(badge === "Основная" ? `${name}*` : name!);
  }
  return names;
}
const save = (page: Page) => page.getByTestId("submit-event").click();

async function openCreate(page: Page, title: string): Promise<void> {
  await page.goto("/events/create");
  await page.locator("#title").fill(title);
  await page.locator("#school").fill("Школа терапии");
  await fillDateTime(page.locator("#startsAt"), "2031-07-17T19:00");
}

test.describe("#2612 — specialties on the event form", () => {
  test("007 EARS-1/2: pick, order, primary, remove; the saved event reads back the same; a specialty twice is refused at the field", async ({
    page,
  }) => {
    await signInAsAdmin(page);
    await openCreate(page, `Специальности ${Date.now()}`);
    // Neither field is there before the audience is chosen.
    await expect(page.getByTestId("event-specialties")).toHaveCount(0);
    await expect(page.locator("#specialties")).toHaveCount(0);
    await chooseEventClassification(page, {
      kindTitle: "Вебинар",
      audience: "doctors",
    });
    const field = page.getByTestId("event-specialties");
    await expect(field).toBeVisible();
    await expect(page.locator("#specialties")).toHaveCount(0);
    await expect(rows(page)).toHaveCount(0);

    await addEventSpecialty(page, "Терапия");
    await addEventSpecialty(page, "Хирургия");
    await addEventSpecialty(page, "Неврология");
    expect(await shape(page)).toEqual(["Терапия*", "Хирургия", "Неврология"]);

    await addEventSpecialty(page, "Хирургия");
    await expect(field.getByRole("alert")).toContainText(
      "«Хирургия» уже есть в списке.",
    );
    await expect(rows(page)).toHaveCount(3);

    // «Другое» is not offered.
    await page.getByTestId("event-specialty").click();
    const panel = page.locator(
      `[id="${await page.getByTestId("event-specialty").getAttribute("aria-controls")}"]`,
    );
    await panel.getByRole("combobox").fill("Другое");
    await expect(panel.getByText("Другое", { exact: true })).toHaveCount(0);
    await page.keyboard.press("Escape");
    // The closed list gives the focus back to its button, and only then may the
    // test move it on: a late return would send the next key to that button.
    await expect(panel).toHaveCount(0);
    await expect(page.getByTestId("event-specialty")).toBeFocused();

    // By keyboard: «Неврология» one up, then primary.
    await field.getByRole("button", { name: "Выше: Неврология" }).focus();
    await page.keyboard.press("Enter");
    await expect(field.getByRole("alert")).toHaveCount(0);
    await field
      .getByRole("button", { name: "Сделать основной: Неврология" })
      .focus();
    await page.keyboard.press("Space");
    expect(await shape(page)).toEqual(["Терапия", "Неврология*", "Хирургия"]);

    await save(page);
    await page.waitForURL(EVENT_URL, { timeout: 20_000 });
    await expect(rows(page)).toHaveCount(3);
    expect(await shape(page)).toEqual(["Терапия", "Неврология*", "Хирургия"]);

    // Removing the primary passes the mark on; the save keeps it.
    await field.getByRole("button", { name: "Убрать: Неврология" }).click();
    expect(await shape(page)).toEqual(["Терапия*", "Хирургия"]);
    await save(page);
    await expect(page.getByTestId("edit-ok")).toBeVisible();
    await page.reload();
    await expect(rows(page)).toHaveCount(2);
    expect(await shape(page)).toEqual(["Терапия*", "Хирургия"]);
  });

  test("012 EARS-29: a change of the audience says that the specialties go and shows «Для кого»; the way back before saving keeps them", async ({
    page,
  }) => {
    await signInAsAdmin(page);
    await openCreate(page, `Смена аудитории ${Date.now()}`);
    await chooseEventClassification(page, {
      kindTitle: "Вебинар",
      audience: "doctors",
    });
    await addEventSpecialty(page, "Терапия");
    await save(page);
    await page.waitForURL(EVENT_URL, { timeout: 20_000 });
    await expect(rows(page)).toHaveCount(1);

    const audience = page.getByTestId("event-audience");
    await audience.selectOption("experts");
    const lost = page.getByTestId("event-specialties-lost");
    await expect(lost).toContainText(
      "После сохранения специальности этого мероприятия будут убраны: Терапия.",
    );
    await expect(page.locator('label[for="specialties"]')).toHaveText(
      "Для кого",
    );
    await audience.selectOption("doctors");
    await expect(lost).toHaveCount(0);
    expect(await shape(page)).toEqual(["Терапия*"]);

    await audience.selectOption("experts");
    await page.locator("#specialties").fill("Эксперты в медицине, Подкастеры");
    await save(page);
    await expect(page.getByTestId("edit-ok")).toBeVisible();
    await expect(lost).toHaveCount(0);
    await page.reload();
    await expect(page.locator("#specialties")).toHaveValue(
      "Эксперты в медицине, Подкастеры",
    );
    await audience.selectOption("doctors");
    await expect(rows(page)).toHaveCount(0);
  });

  test("007 EARS-1: a specialty that left the book is refused by the server and marked at the field in Russian", async ({
    page,
  }) => {
    await signInAsAdmin(page);
    // The book read answers with an id the server does not hold.
    await page.route("**/v1/public/specialties/search*", async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      for (const entry of body.entries) {
        if (entry.name === "Терапия")
          entry.id = "11111111-1111-4111-8111-111111111111";
      }
      await route.fulfill({ response, json: body });
    });
    await openCreate(page, `Отказ ${Date.now()}`);
    await chooseEventClassification(page, {
      kindTitle: "Вебинар",
      audience: "doctors",
    });
    await addEventSpecialty(page, "Терапия");
    await save(page);
    const field = page.getByTestId("event-specialties");
    await expect(field.getByRole("alert")).toContainText(
      "Одной из специальностей больше нет в справочнике Минздрава. Уберите её и сохраните снова.",
    );
    await expect(page).toHaveURL(/\/events\/create$/);

    await field.getByRole("button", { name: "Убрать: Терапия" }).click();
    await addEventSpecialty(page, "Хирургия");
    await expect(field.getByRole("alert")).toHaveCount(0);
    await save(page);
    await page.waitForURL(EVENT_URL, { timeout: 20_000 });
    await expect(rows(page)).toHaveCount(1);
    expect(await shape(page)).toEqual(["Хирургия*"]);
  });
});
