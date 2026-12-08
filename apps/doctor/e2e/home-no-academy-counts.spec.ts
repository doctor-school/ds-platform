import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";

/**
 * 029 V-8 (Invariants, #4244) — the Academy home relaunch leaves the doctor
 * storefront's home untouched: `doctor.school/` renders its own hero and asks
 * for neither the expert count nor the organisation count the Academy hero
 * reads (`GET /v1/public/experts/count`, `GET /v1/public/organisations/count`).
 *
 * Both sides of the page are observed. The BROWSER side is the page's own
 * traffic. The SERVER side is every api read the doctor app makes while
 * rendering: this tier points `serverApiBase()` (`API_PROXY_TARGET`) at the
 * storefront double (`playwright.ci.config.ts`), which records each request
 * (`GET /__requests`, `packages/e2e/doubles/storefront-internal-api.mjs`).
 * The home's own server read of the remembered specialty must appear in that
 * log under this test's marker cookie — proof the recorder sees the home's
 * server side — and no count read may appear in it at all.
 */
const ACADEMY_COUNTS = /^\/v1\/public\/(experts|organisations)\/count$/;
const DOUBLE_PORT = Number(process.env.STOREFRONT_DOUBLE_PORT ?? 3217);
const SERVER_REQUESTS = `http://127.0.0.1:${DOUBLE_PORT}/__requests`;

interface RecordedRequest {
  method: string;
  path: string;
  cookie: string;
}

test("029 V-8: the doctor home requests no expert or organisation count and shows no Academy hero", async ({
  page,
  context,
  baseURL,
}) => {
  const marker = `v8-${randomUUID()}`;
  await context.addCookies([
    { name: "ds_v8_probe", value: marker, url: baseURL! },
  ]);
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

  // Browser side.
  expect(
    requested.filter((url) => ACADEMY_COUNTS.test(new URL(url).pathname)),
  ).toEqual([]);

  // Server side.
  const recorded = (await (
    await page.request.get(SERVER_REQUESTS)
  ).json()) as RecordedRequest[];
  const ours = recorded.filter((r) => r.cookie.includes(marker));
  expect(ours.map((r) => r.path)).toContain("/v1/public/specialty-choice");
  expect(recorded.filter((r) => ACADEMY_COUNTS.test(r.path))).toEqual([]);

  await expect(page.getByTestId("academy-expert-count-line")).toHaveCount(0);
  await expect(page.getByTestId("academy-partner-count-line")).toHaveCount(0);
  await expect(
    page.getByText("Академия Doctor.School · закулисье платформы"),
  ).toHaveCount(0);
});
