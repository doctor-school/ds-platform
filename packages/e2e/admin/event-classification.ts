import type { Page } from "@playwright/test";

/**
 * 012 EARS-26/29/30 (#2509) — the classification every event now carries. An
 * event is created with a kind, a participation format the kind allows and an
 * audience. Flow specs that only need *an* event pick the Academy defaults the
 * pre-#2509 rows were mapped to: the seeded «Эфир» kind (migration 0046; online
 * only, so the form selects the format itself) and the `experts` audience.
 */
export const ACADEMY_KIND_TITLE = "Эфир";

export async function chooseEventClassification(
  page: Page,
  options: {
    kindTitle?: string;
    audience?: "experts" | "doctors";
  } = {},
): Promise<void> {
  const kind = page.getByTestId("event-kind");
  // The kinds load from the dictionary; wait until the wanted option exists.
  await kind
    .locator("option", { hasText: options.kindTitle ?? ACADEMY_KIND_TITLE })
    .first()
    .waitFor({ state: "attached" });
  await kind.selectOption({ label: options.kindTitle ?? ACADEMY_KIND_TITLE });
  await page
    .getByTestId("event-audience")
    .selectOption(options.audience ?? "experts");
}

/**
 * #2612 — add one specialty of the Минздрав book to the event form. The field
 * is there only while the audience is `doctors`, so choose the audience first.
 */
export async function addEventSpecialty(
  page: Page,
  name: string,
): Promise<void> {
  const trigger = page.getByTestId("event-specialty");
  await trigger.click();
  const panel = page.locator(
    `[id="${await trigger.getAttribute("aria-controls")}"]`,
  );
  await panel.getByRole("combobox").fill(name);
  await panel.getByText(name, { exact: true }).click();
}

/**
 * 007 EARS-26 (#2547) — the city an in-person event needs, typed with its zone:
 * the way that works on a stand whose settlement book is not loaded. The field
 * is there only for an in-person or hybrid event, so choose the format first.
 */
export async function typeEventCity(
  page: Page,
  city: { name: string; timeZone: string } = {
    name: "Москва",
    timeZone: "Europe/Moscow",
  },
): Promise<void> {
  const typed = page.getByTestId("event-city-typed");
  if (!(await typed.isChecked()))
    await typed.locator("xpath=ancestor::label[1]").click();
  await page.getByTestId("event-city-name").fill(city.name);
  const trigger = page.getByTestId("event-city-zone");
  await trigger.click();
  const panel = page.locator(
    `[id="${await trigger.getAttribute("aria-controls")}"]`,
  );
  await panel.getByRole("combobox").fill(city.timeZone);
  await panel.getByText(`(${city.timeZone})`).click();
}
