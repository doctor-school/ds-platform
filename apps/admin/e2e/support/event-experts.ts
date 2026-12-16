import { expect, type Page } from "@playwright/test";
import { adminWrite, type Written } from "./admin-write";

/** An expert authored through the admin API; a draft unless asked to publish. */
export async function seedExpert(
  page: Page,
  familyName: string,
  { publish = false }: { publish?: boolean } = {},
): Promise<Written & { name: string }> {
  const created = await adminWrite(page, {
    path: "/v1/admin/experts",
    payload: {
      familyName,
      givenName: "Тест",
      patronymic: "Тестович",
      professionalRole: "Врач-кардиолог",
    },
  });
  if (publish) {
    await adminWrite(page, {
      path: `/v1/admin/experts/${created.id}/publish`,
      version: created.version,
    });
  }
  return { ...created, name: `${familyName} Тест Тестович` };
}

/** An active speaker link of the expert to the event at the given position. */
export function linkExpert(
  page: Page,
  eventId: string,
  expertId: string,
  position: number,
): Promise<Written> {
  return adminWrite(page, {
    path: "/v1/admin/event-experts",
    payload: { eventId, expertId, programRole: "speaker", position },
  });
}

/** Open the «Эксперты» tab of the event the page is on. */
export async function openExpertsTab(page: Page): Promise<void> {
  await page.getByTestId("tab-experts").click();
  await expect(page.getByTestId("event-experts-panel")).toBeVisible();
}

/** The rows resolve their names one by one; wait until every one is shown. */
export async function expertNamesLoaded(page: Page): Promise<void> {
  await expect(page.getByTestId("event-experts-panel")).not.toContainText(
    "Загрузка",
  );
}
