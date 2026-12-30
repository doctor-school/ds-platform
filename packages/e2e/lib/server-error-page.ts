import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";
import { SERVER_ERROR_COPY } from "@ds/storefront-shell/server-error-copy";

import { MAIN_LANDMARK_RULES } from "./axe-landmarks.js";

/**
 * #1652 — the failed-page state of the platform's one error page as a browser
 * sees it, on either storefront.
 */
export const serverErrorRetry = (page: Page) =>
  page.getByRole("button", { name: SERVER_ERROR_COPY.retry, exact: true });

/** The page's `h1` — either variant's heading. */
export const serverErrorHeading = (page: Page) =>
  page.getByRole("heading", {
    level: 1,
    name: new RegExp(
      `^(?:${SERVER_ERROR_COPY.variants.map((v) => v.title).join("|")})$`,
      "u",
    ),
  });

/** Makes every failure of the page from now on pick the variant at `index`. */
export async function pinServerErrorVariant(page: Page, index: number) {
  const random = (index + 0.5) / SERVER_ERROR_COPY.variants.length;
  const pin = (value: number) => {
    Math.random = () => value;
  };
  await page.addInitScript(pin, random);
  await page.evaluate(pin, random);
}

/** Collects what React reports of a document it could not take over. */
export function watchHydrationErrors(page: Page): string[] {
  const seen: string[] = [];
  const note = (text: string) => {
    // React's production codes of a hydration mismatch, and its own words.
    if (/hydrat|did not match|#(?:418|422|423|425)\b/iu.test(text)) {
      seen.push(text);
    }
  };
  page.on("console", (m) => m.type() === "error" && note(m.text()));
  page.on("pageerror", (e) => note(e.message));
  return seen;
}

/**
 * One address whose render fails on the server: HTTP 500, never indexed, the
 * state alone in the page's one `<main>` with the retry and the way home, WCAG
 * 2 A/AA clean and no wider than the viewport. `shell`: the storefront header
 * and footer surround it.
 */
export async function expectServerErrorPage(
  page: Page,
  url: string,
  { shell }: { shell: boolean },
): Promise<void> {
  const hydration = watchHydrationErrors(page);
  const response = await page.goto(url);
  expect(response?.status(), `HTTP status of ${url}`).toBe(500);
  await expect(serverErrorHeading(page)).toBeVisible();
  await expect(page).toHaveTitle(SERVER_ERROR_COPY.pageTitle);
  await expect(page.locator('meta[name="robots"]').first()).toHaveAttribute(
    "content",
    /noindex/u,
  );
  await expect(page.locator("h1")).toHaveCount(1);
  const main = page.getByRole("main");
  await expect(main).toHaveCount(1);
  // The whole of the state: no error text, digest or code beside its words.
  const words = (await main.innerText()).split(/\n+/u);
  const variant = SERVER_ERROR_COPY.variants.find((v) => v.title === words[0]);
  expect(words).toEqual([
    variant?.title,
    variant?.text,
    SERVER_ERROR_COPY.retry,
    SERVER_ERROR_COPY.home,
  ]);
  await expect(main.getByRole("link")).toHaveAttribute("href", "/");
  for (const part of ["storefront-header", "storefront-footer"]) {
    await expect(page.getByTestId(part)).toHaveCount(shell ? 1 : 0);
  }
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(overflow, `horizontal overflow on ${url}`).toBeLessThanOrEqual(0);
  const axe = await new AxeBuilder({ page })
    .options({ rules: MAIN_LANDMARK_RULES })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    // #2189 / #2180 — the leaf exclusions every storefront axe scan carries.
    .exclude('[data-testid="shell-topbar"]')
    .exclude('[data-testid="footer-giant"]')
    .analyze();
  expect(axe.violations).toEqual([]);
  expect(hydration).toEqual([]);
}
