import {
  expectServerErrorPage,
  pinServerErrorVariant,
  serverErrorHeading,
  serverErrorRetry,
} from "@ds/e2e/server-error-page";
import { SERVER_ERROR_COPY } from "@ds/storefront-shell/server-error-copy";
import { expect, test } from "@playwright/test";

/**
 * #1652 — a page of the Academy that fails on the server is the failed-page
 * state of the platform's one error page, never the stock Next.js screen.
 * Backend-free tier: the session double fails «Мои события» for one session
 * value and answers it for another; `E2E_BROKEN_LAYOUT_URL` is a server whose
 * root layout fails on every page.
 */
const PAGE = "/account/events";
const as = (session: string) => ({ cookie: `__Host-ds_session=${session}` });

for (const width of [1280, 390]) {
  test.describe(`${width}px`, () => {
    test.use({ viewport: { width, height: 844 } });

    test("#1652: a failed read is the error page inside the shell, and the retry brings the page", async ({
      page,
    }) => {
      await page.setExtraHTTPHeaders(as("e2e-doctor"));
      await expectServerErrorPage(page, PAGE, { shell: true });

      // It fails again: a new copy of the screen in the same words, though a
      // pick of its own would be the other ones; the focus still on the retry.
      const words = await serverErrorHeading(page).innerText();
      const other = SERVER_ERROR_COPY.variants.findIndex(
        (v) => v.title !== words,
      );
      await pinServerErrorVariant(page, other);
      const pressed = await serverErrorRetry(page).elementHandle();
      await pressed!.focus();
      await page.keyboard.press("Enter");
      await expect
        .poll(() => pressed!.evaluate((button) => button.isConnected))
        .toBe(false);
      await expect(serverErrorRetry(page)).toBeFocused();
      await expect(serverErrorHeading(page)).toHaveText(words);

      // A slow server: the button shows its work until the answer comes.
      await page.setExtraHTTPHeaders(as("my-events"));
      let answer = () => {};
      const held = new Promise<void>((resolve) => (answer = resolve));
      await page.route(`**${PAGE}*`, async (route) => {
        await held;
        await route.continue();
      });
      await page.keyboard.press("Enter");
      await expect(serverErrorRetry(page)).toHaveAttribute("aria-busy", "true");
      await expect(serverErrorRetry(page).locator("svg")).toBeVisible();
      await expect(serverErrorRetry(page)).toBeFocused();
      answer();
      await expect(
        page.getByRole("heading", { level: 1, name: "Мои события" }),
      ).toBeVisible();
      await expect(serverErrorHeading(page)).toHaveCount(0);
      await expect(page.locator('meta[name="robots"]')).toHaveCount(0);
    });

    test("#1652: a failed root layout is the same state as a page of its own", async ({
      page,
    }) => {
      const url = `${process.env.E2E_BROKEN_LAYOUT_URL}/documents`;
      await expectServerErrorPage(page, url, { shell: false });
      await expect(page.locator("html")).toHaveAttribute("lang", "ru");
      // The retry loads the document again; the words stay the same.
      const words = await serverErrorHeading(page).innerText();
      const other = SERVER_ERROR_COPY.variants.findIndex(
        (v) => v.title !== words,
      );
      await pinServerErrorVariant(page, other);
      const reload = page.waitForEvent("load");
      await serverErrorRetry(page).click();
      await reload;
      expect(page.url()).toBe(url);
      await expect(serverErrorHeading(page)).toHaveText(words);
    });
  });
}

for (const [name, path] of [
  ["inside the shell", PAGE],
  ["without the root layout", `${process.env.E2E_BROKEN_LAYOUT_URL}/`],
] as const) {
  test(`#1652: the error page ${name} is dark on a dark system scheme`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.setExtraHTTPHeaders(as("e2e-doctor"));
    await page.goto(path);
    await expect(serverErrorHeading(page)).toBeVisible();
    await expect(page.locator("html")).toHaveClass(/(^|\s)dark(\s|$)/);
  });
}

for (const [index, variant] of SERVER_ERROR_COPY.variants.entries()) {
  test(`#1652: the error page can say «${variant.title}»`, async ({ page }) => {
    await pinServerErrorVariant(page, index);
    await page.setExtraHTTPHeaders(as("e2e-doctor"));
    await page.goto(PAGE);
    await expect(serverErrorHeading(page)).toHaveText(variant.title);
    await expect(page.getByText(variant.text)).toBeVisible();
  });
}
