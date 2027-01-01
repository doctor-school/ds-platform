import AxeBuilder from "@axe-core/playwright";
import { MAIN_LANDMARK_RULES } from "@ds/e2e";
import {
  NOT_FOUND_HOME_LABEL,
  SIGNED_IN_COOKIE,
  expectStorefrontNotFound,
  notFoundHeading,
} from "@ds/e2e/not-found-page";
import { serverErrorHeading, serverErrorRetry } from "@ds/e2e/server-error-page";
import { expect, test } from "@playwright/test";

/**
 * #2478 — every unknown address on the doctor storefront renders the
 * not-found state of the platform's one error page, in Russian, inside the
 * storefront shell, HTTP 404 — for a guest and for a signed-in doctor. Events
 * tier: its upstream double answers the shell's session read by cookie.
 */
const PATHS = ["/no-such-page-2478", "/materials/no-such-material-2478"];
// Slugs the events double answers 404 for, on routes with a `loading.tsx` (#4550).
const ENTITY_PATHS = [
  "/events/no-such-event-2478",
  "/schools/no-such-school-4550",
];
// A public event the double answers.
const EVENT_PATH = "/events/double-event-page";
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

for (const viewer of ["guest", "doctor"] as const) {
  for (const width of [1280, 390]) {
    test.describe(`${viewer} at ${width}px`, () => {
      test.use({ viewport: { width, height: 844 } });
      test.beforeEach(async ({ page }) => {
        if (viewer === "doctor")
          await page.setExtraHTTPHeaders({ cookie: SIGNED_IN_COOKIE });
      });

      for (const path of PATHS) {
        test(`#2478: ${path} is the not-found page inside the shell`, async ({
          page,
        }) => {
          await expectStorefrontNotFound(page, path, viewer);
        });
      }

      // 033 EARS-2 — the author-application page lives only on the Academy
      // host; `doctor.school/apply` is this storefront's not-found page.
      test("EARS-2: /apply is the doctor storefront not-found page", async ({
        page,
      }) => {
        await expectStorefrontNotFound(page, "/apply", viewer);
      });

      // 034 EARS-2 — «Инвесторам» lives only on the Academy host;
      // `doctor.school/investors` is this storefront's not-found page.
      test("EARS-2: /investors is the doctor storefront not-found page", async ({
        page,
      }) => {
        await expectStorefrontNotFound(page, "/investors", viewer);
      });

      // 032 EARS-28 — the partners catalogue and the page of a partner live only
      // on the Academy host (#5006).
      for (const path of ["/partners", "/partners/golden-partner-full"]) {
        test(`032 EARS-28: ${path} is the doctor storefront not-found page`, async ({
          page,
        }) => {
          await expectStorefrontNotFound(page, path, viewer);
        });
      }

      // #2478, #4550 — a route's own `notFound()` inside the `(storefront)`
      // group renders inside the group layout's frame, never a second one, and
      // answers 404 although the route streams a skeleton (`loading.tsx`).
      for (const path of ENTITY_PATHS) {
        test(`#4550: ${path} answers 404 with the not-found page inside one shell`, async ({
          page,
        }) => {
          await expectStorefrontNotFound(page, path, viewer, {
            routeTitle: true,
          });
        });
      }

      test("#2478: the not-found page is WCAG 2 A/AA clean and «На главную» opens the home", async ({
        page,
      }) => {
        await expectStorefrontNotFound(page, PATHS[0]!, viewer);
        const results = await new AxeBuilder({ page })
          .options({ rules: MAIN_LANDMARK_RULES })
          .withTags(WCAG_TAGS)
          // #2189 / #2180 — the same owner-accepted leaf exclusions every
          // storefront axe scan carries (topbar contrast, decorative wordmark).
          .exclude('[data-testid="shell-topbar"]')
          .exclude('[data-testid="footer-giant"]')
          .analyze();
        expect(results.violations).toEqual([]);
        await page
          .getByRole("main")
          .getByRole("link", { name: NOT_FOUND_HOME_LABEL })
          .click();
        await expect(page).toHaveURL((url) => url.pathname === "/");
        await expect(notFoundHeading(page)).toHaveCount(0);
      });
    });
  }
}

// #2478 — the not-found page keeps the visitor's theme: a remembered dark
// choice (`ds-theme`) renders it dark, like every other storefront page.
test("#2478: a remembered dark theme renders the not-found page dark", async ({
  page,
}) => {
  await page.addInitScript(() => {
    window.localStorage.setItem("ds-theme", "dark");
  });
  await expectStorefrontNotFound(page, PATHS[0]!, "guest");
  await expect(page.locator("html")).toHaveClass(/(^|\s)dark(\s|$)/);
});

// 004 EARS-6 (#4550) — the check above the loading boundary and the page share
// one read, and the router's prefetch of a link to an event makes none.
test("#4550: a public event answers 200 with one read, and its prefetch reads nothing", async ({
  page,
  request,
}) => {
  const api = `http://127.0.0.1:${process.env.DOCTOR_EVENTS_FAKE_API_PORT ?? 3214}`;
  const reads = async () =>
    ((await (await request.get(`${api}/__e2e/event-page-reads`)).json()) as { reads: number }).reads;
  await page.goto("/documents");
  await reads();

  const prefetched = await page.evaluate(async (path) => {
    const res = await fetch(path, { headers: { RSC: "1", "Next-Router-Prefetch": "1" } });
    return { status: res.status, type: res.headers.get("content-type") };
  }, EVENT_PATH);
  expect(prefetched).toEqual({ status: 200, type: "text/x-component" });
  expect(await reads(), "reads of a prefetch").toBe(0);

  const response = await page.goto(EVENT_PATH);
  expect(response?.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Боль в спине: разбор случая");
  expect(await reads(), "reads of a page load").toBe(1);
});

// 023 EARS-4 (#4550) — the response waits for the school read, so a read that
// hangs must end in the failed page, never in a tab without a response.
test("EARS-4: a school read that hangs ends in the failed page with the retry", async ({
  page,
}) => {
  test.setTimeout(45_000);
  const response = await page.goto("/schools/double-school-hangs", { timeout: 20_000 });
  expect(response?.status(), "a failed read is not a 404").not.toBe(404);
  await expect(serverErrorHeading(page)).toBeVisible();
  await expect(serverErrorRetry(page)).toBeVisible();
});
