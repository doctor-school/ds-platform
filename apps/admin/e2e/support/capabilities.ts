import {
  SHOWN_STATES,
  type ShownState,
  publicCapabilities,
} from "@ds/capabilities";
import { createCapabilitySearch } from "@ds/capabilities/search";
import { expect, type Page } from "@playwright/test";
import { visible } from "./visible";

/**
 * 051 — what the section should show, taken from the content the admin under
 * test is built from. The states of unfinished work come from the snapshot of
 * the same checkout (`issue-states.json`): an image built with another one shows
 * other states (EARS-12, `../README.md`).
 */
export const map = publicCapabilities();
export const search = createCapabilitySearch(map.records);
export const PAGE_SIZE = 25;

export const recordOf = (id: string) => {
  const record = map.records.find((candidate) => candidate.id === id);
  if (!record) throw new Error(`no record ${id}`);
  return record;
};

export const stateLabel = (id: ShownState) =>
  SHOWN_STATES.find((state) => state.id === id)!.label;

export const placeOf = (id: string) => {
  const place = map.places.find((candidate) => candidate.id === id);
  if (!place) throw new Error(`no place ${id}`);
  return place;
};

/** The rows are drawn twice, a table and phone cards; one of them is shown. */
export const questions = (page: Page) =>
  visible(page.locator('summary[data-testid^="capability-"]'));
export const question = (page: Page, id: string) =>
  visible(page.getByTestId(`capability-${id}`));
export const answer = (page: Page, id: string) =>
  visible(page.getByTestId(`capability-answer-${id}`));

export const searchField = (page: Page) =>
  page.getByRole("searchbox", { name: "Ваш вопрос" });
export const total = (page: Page) => page.getByTestId("capabilities-total");
export const chips = (page: Page) =>
  page
    .getByTestId("capabilities-filters")
    .getByRole("button", { name: /^Убрать фильтр/ });

export async function openSection(page: Page, query = ""): Promise<void> {
  await page.goto(`/capabilities${query}`);
  await expect(
    page.getByRole("heading", { level: 1, name: "Что умеет платформа" }),
  ).toBeVisible();
}

/** The ids of the shown rows, in their order. */
export const shownIds = (page: Page) =>
  questions(page).evaluateAll((rows) =>
    rows.map((row) => row.dataset.testid!.replace("capability-", "")),
  );

/** The ids of the rows that stand open. */
export const openIds = (page: Page) =>
  questions(page).evaluateAll((rows) =>
    rows
      .filter((row) => row.closest("details")?.open)
      .map((row) => row.dataset.testid!.replace("capability-", "")),
  );
