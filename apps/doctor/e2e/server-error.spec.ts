import {
  expectServerErrorPage,
  serverErrorHeading,
  serverErrorRetry,
} from "@ds/e2e/server-error-page";
import { expect, test } from "@playwright/test";

/**
 * #1652 — a page of the doctor storefront that fails on the server is the
 * failed-page state of the platform's one error page, never the stock Next.js
 * screen. Events tier: the upstream double fails «Мои события» for one session
 * value and answers it for another; `E2E_BROKEN_FRAME_URL` is a server whose
 * storefront frame fails on every page.
 */
const PAGE = "/account/events";
const as = (session: string) => ({ cookie: `__Host-ds_session=${session}` });

for (const width of [1280, 390]) {
  test.describe(`${width}px`, () => {
    test.use({ viewport: { width, height: 844 } });

    test("#1652: a failed read is the error page inside the shell, and the retry brings the page", async ({
      page,
    }) => {
      await page.setExtraHTTPHeaders(as("e2e-doctor-failed"));
      await expectServerErrorPage(page, PAGE, { shell: true });
      await page.setExtraHTTPHeaders(as("e2e-doctor-empty"));
      await serverErrorRetry(page).click();
      await expect(
        page.getByRole("heading", { level: 1, name: "Мои события" }),
      ).toBeVisible();
      await expect(serverErrorHeading(page)).toHaveCount(0);
    });

    test("#1652: a failed frame is the same state alone on the page", async ({
      page,
    }) => {
      const url = `${process.env.E2E_BROKEN_FRAME_URL}/documents`;
      await expectServerErrorPage(page, url, { shell: false });
    });
  });
}

/**
 * The root layout of this host reads nothing that can fail on the server, so its
 * failure is made in the browser: the theme it applies on mount throws once.
 */
test("#1652: a failed root layout is the same state, in the remembered theme", async ({
  page,
}) => {
  await page.addInitScript(() => {
    window.localStorage.setItem("ds-theme", "dark");
    const toggle = DOMTokenList.prototype.toggle;
    DOMTokenList.prototype.toggle = function () {
      DOMTokenList.prototype.toggle = toggle;
      throw new Error("e2e: the root layout fails");
    };
  });
  await page.goto("/documents");
  await expect(serverErrorHeading(page)).toBeVisible();
  await expect(page.getByTestId("storefront-header")).toHaveCount(0);
  await expect(page.locator("html")).toHaveClass(/(^|\s)dark(\s|$)/);
  await serverErrorRetry(page).click();
  await expect(serverErrorRetry(page)).toBeVisible();
});
