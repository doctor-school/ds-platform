import { expect, test } from "@playwright/test";

/**
 * 029 V-8 (Invariants, #4244) — the Academy home relaunch leaves the doctor
 * storefront's home untouched: `doctor.school/` renders its own hero and asks
 * for neither the expert count nor the organisation count the Academy hero
 * reads (`GET /v1/public/experts/count`, `GET /v1/public/organisations/count`).
 *
 * What a browser can observe is the page's own traffic and its markup; the
 * doctor app cannot import the Academy's server reads (`import-boundary`
 * guard: no app-to-app imports), which closes the server side.
 */
const ACADEMY_COUNTS = /^\/v1\/public\/(experts|organisations)\/count$/;

test("029 V-8: the doctor home requests no expert or organisation count and shows no Academy hero", async ({
  page,
}) => {
  const requested: string[] = [];
  page.on("request", (request) => requested.push(request.url()));

  expect((await page.goto("/", { waitUntil: "load" }))?.status()).toBe(200);
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: "Doctor.School — образование для врачей",
    }),
  ).toBeVisible();
  await page.waitForLoadState("networkidle");

  expect(
    requested.filter((url) => ACADEMY_COUNTS.test(new URL(url).pathname)),
  ).toEqual([]);
  await expect(page.getByTestId("academy-expert-count-line")).toHaveCount(0);
  await expect(page.getByTestId("academy-partner-count-line")).toHaveCount(0);
  await expect(
    page.getByText("Академия Doctor.School · закулисье платформы"),
  ).toHaveCount(0);
});
