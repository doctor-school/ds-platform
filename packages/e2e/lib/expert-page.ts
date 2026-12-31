import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page } from "@playwright/test";

import { MAIN_LANDMARK_RULES } from "./axe-landmarks.js";

/**
 * 031 EARS-19 — what the expert page owes a phone and the keyboard. One page
 * module serves both storefronts (#3614), so both check it with this.
 */

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

/** Nothing scrolls sideways and axe finds nothing at the current viewport and theme. */
export async function expectFitsAndPassesAxe(page: Page): Promise<void> {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
    "no sideways scroll",
  ).toBe(true);
  const { violations } = await new AxeBuilder({ page })
    .options({ rules: MAIN_LANDMARK_RULES })
    .withTags(WCAG_TAGS)
    // #2189 / #2180 — the leaf exclusions every storefront axe scan carries.
    .exclude('[data-testid="shell-topbar"]')
    .exclude('[data-testid="footer-giant"]')
    .analyze();
  expect(
    violations.map(({ id, nodes }) => ({
      id,
      nodes: nodes.flatMap((node) => node.target),
    })),
  ).toEqual([]);
}

/** The titles of the keyboard stops from `first` to `last`, both included. */
export async function tabStops(
  page: Page,
  first: Locator,
  last: Locator,
): Promise<string[]> {
  const names: string[] = [];
  await first.focus();
  for (let stop = 0; stop < 30; stop += 1) {
    if (await last.evaluate((row) => row === document.activeElement)) {
      const lines = await last
        .locator("> span:not([aria-hidden]) > span")
        .allTextContents();
      await expect(last).toHaveAccessibleName(lines.join(" "));
      names.push(await last.locator("[data-expert-project-title]").innerText());
      break;
    }
    names.push(
      (await page.evaluate(() => {
        const at = document.activeElement;
        const label = at?.getAttribute("aria-labelledby");
        return (label ? document.getElementById(label) : at)?.textContent;
      })) ?? "",
    );
    await page.keyboard.press("Tab");
  }
  return names;
}
