import type { Locator, Page, Response } from "@playwright/test";

/** The «Организации» screens as the organisation flow specs of 032 address them. */
export const DETAIL = /\/organisations\/[0-9a-f-]{36}$/;
export const SIMILAR = "**/v1/admin/organisations/similar?*";

/** The input is `sr-only` behind its painted box: the label is the click target. */
export const toggle = (box: Locator) =>
  box.locator("xpath=ancestor::label[1]").click();

export const status = (page: Page) => page.getByTestId("organisation-status");
export const title = (page: Page) => page.getByTestId("organisation-title");

export const table = (page: Page) => page.getByTestId("organisations-table");
export const total = (page: Page) => page.getByTestId("organisations-total");
export const search = (page: Page) =>
  page.getByRole("searchbox", { name: "Поиск" });
export const chip = (page: Page, label: string) =>
  page
    .getByTestId("organisations-filters")
    .getByRole("button", { name: `Убрать фильтр: ${label}` });

export const hint = (page: Page) =>
  page.getByTestId("organisation-duplicate-hint");
export const matches = (page: Page) =>
  page.getByTestId("organisation-duplicate-match");

/** Fill a field and leave it, as an operator moving on does. */
export async function enter(field: Locator, value: string): Promise<void> {
  await field.fill(value);
  await field.press("Tab");
}

/** The look-alike read of the last entered value has been answered. */
export async function answered(
  page: Page,
  act: () => Promise<void>,
): Promise<number> {
  const [response] = await Promise.all([page.waitForResponse(SIMILAR), act()]);
  return response.status();
}

/** The id of the row that `act` creates by a POST to `path`, known before the page moves on. */
export async function createdId(
  page: Page,
  path: string,
  act: () => Promise<void>,
): Promise<string> {
  const created = (response: Response) =>
    response.request().method() === "POST" &&
    response.status() === 201 &&
    new URL(response.url()).pathname === path;
  const [response] = await Promise.all([page.waitForResponse(created), act()]);
  return ((await response.json()) as { id: string }).id;
}
