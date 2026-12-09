import { expect, type Page } from "@playwright/test";

import { Given, Then, When } from "./support/fixtures.js";

/**
 * 034 EARS-11 — «Следующий шаг» of «Инвесторам» leads to the Academy's project
 * catalog (`034-scenarios.feature`, `@EARS-11 @journey`, `@host:academy`). The
 * link is followed, not only read: the destination is asserted by the catalog's
 * own `h1` (tech spec §6.2 — a navigation step asserts the destination, not the
 * address), then the visitor comes back to check what the page does NOT link to.
 */

const CATALOG_HEADING = "Проекты платформы";
const INVESTORS_HEADING = "Инвесторам";

async function expectCatalog(page: Page, path: string): Promise<void> {
  await page.waitForURL((url) => new URL(url).pathname === path);
  await expect(
    page.getByRole("heading", { level: 1, name: CATALOG_HEADING }),
  ).toBeVisible();
}

function nextStep(page: Page) {
  return page.getByRole("region", { name: "Следующий шаг" });
}

Given(
  "the Academy serves the public project catalog at {string}",
  async ({ page }, path: string) => {
    const response = await page.goto(path);
    expect(response?.status(), `GET ${path}`).toBe(200);
    await expectCatalog(page, path);
  },
);

When("a visitor opens {string}", async ({ page }, path: string) => {
  expect(path, "the 034 page this step opens").toBe("/investors");
  const response = await page.goto(path);
  expect(response?.status(), `GET ${path}`).toBe(200);
  await expect(
    page.getByRole("heading", { level: 1, name: INVESTORS_HEADING }),
  ).toBeVisible();
});

Then(
  "«Следующий шаг» shows «Во что инвестировать — Проекты» linking to {string}",
  async ({ page }, path: string) => {
    const link = nextStep(page).getByRole("link", { name: "Проекты" });
    await expect(link).toHaveAttribute("href", path);
    await expect(link.locator("xpath=..")).toHaveText(
      "Во что инвестировать — Проекты",
    );
    await link.click();
    await expectCatalog(page, path);
    await page.goBack();
    await expect(nextStep(page)).toBeVisible();
  },
);

Then(
  "the page shows no link to a partners catalog, «Документы и лицензия» or an investor cabinet",
  async ({ page }) => {
    const main = page.locator("main");
    await expect(main).not.toContainText("Кто уже инвестирует");
    await expect(main).not.toContainText("Документы и лицензия");
    const hrefs = await main
      .getByRole("link")
      .evaluateAll((links) => links.map((a) => a.getAttribute("href") ?? ""));
    expect(hrefs.filter((h) => h.includes("projects"))).toEqual(["/projects"]);
    for (const href of hrefs)
      expect(href, "a link to a page the Academy lacks").not.toMatch(
        /partners|licen|cabinet|account/i,
      );
  },
);
