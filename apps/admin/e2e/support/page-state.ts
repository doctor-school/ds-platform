import { expect, type Locator, type Page } from "@playwright/test";

/**
 * The state checks the organisation flow specs share: each state at a desktop
 * width and at a 390 px phone, with the captures a PR body cites when
 * `E2E_SHOT_DIR` is set.
 */
const SHOT_DIR = process.env.E2E_SHOT_DIR;
const SIZES = { 1280: 900, 390: 844 } as const;

/** At both widths the page never scrolls sideways (EARS-14); a capture when asked, with `shown` in view. */
export async function pageState(
  page: Page,
  name: string,
  shown?: Locator,
): Promise<void> {
  for (const width of [390, 1280] as const) {
    await page.setViewportSize({ width, height: SIZES[width] });
    if (shown) await shown.scrollIntoViewIfNeeded();
    // A button that has just become available is still fading in.
    await page.evaluate(() =>
      Promise.allSettled(
        document
          .getAnimations()
          .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
          .map((a) => a.finished),
      ),
    );
    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(overflow, `${name} at ${width} px`).toBe(0);
    if (!SHOT_DIR) continue;
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await page.screenshot({
        path: `${SHOT_DIR}/${name}-${width}-${colorScheme}.png`,
      });
    }
    await page.emulateMedia({ colorScheme: "light" });
  }
}

/** A refusal is a Russian sentence, never the code of the API. */
export async function expectNoRawCode(page: Page): Promise<void> {
  await expect(page.locator("body")).not.toContainText(
    /[A-Z]{3,}_[A-Z_]{3,}|organisations?\.(errors|publish)|organisationRoles\./,
  );
}

/** Console errors of the page; a refused command is logged by the browser itself. */
export function watchConsole(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    if (/Failed to load resource.*40[0-9]/.test(message.text())) return;
    errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
}
