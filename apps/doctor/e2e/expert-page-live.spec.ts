import { expectStorefrontNotFound } from "@ds/e2e/not-found-page";
import { expect, test } from "@playwright/test";

/**
 * 031 V-7 (#3614) — doctor.school over the real API and the golden seed: a
 * speaker's name on an event page leads to the expert page of this site, and
 * from there to a broadcast for doctors here and to the rest on the Academy.
 * `golden-expert-published` has broadcasts on both sites and one project. The
 * failed reads and the layout are `expert-page.spec.ts`, on the events double.
 *
 * Live event-page tier: it starts nothing and needs only `E2E_DOCTOR_URL`, plus
 * `E2E_PORTAL_URL` for the origin of the Academy links.
 */
const DOCTOR_URL = process.env.E2E_DOCTOR_URL?.replace(/\/$/, "");
const ACADEMY_URL = process.env.E2E_PORTAL_URL?.replace(/\/$/, "");
const EXPERT = "/experts/golden-expert-published";
const EXPERT_NAME = "Ветров Дмитрий Аркадьевич";

test.describe("031 the expert page of doctor.school over the real API", () => {
  test.skip(
    !DOCTOR_URL || !ACADEMY_URL,
    "requires both live storefronts (E2E_DOCTOR_URL, E2E_PORTAL_URL)",
  );

  test("031 EARS-16, EARS-5, EARS-9: a speaker's name opens the expert page here, and a broadcast for doctors opens here too", async ({
    page,
  }) => {
    await page.goto("/events/golden-expert-page-past-1");
    await page
      .getByTestId("event-speaker-card")
      .getByRole("link", { name: EXPERT_NAME })
      .click();
    await expect(page).toHaveURL(`${DOCTOR_URL}${EXPERT}`);
    const main = page.getByRole("main");
    await expect(
      main.getByRole("heading", { level: 1, name: EXPERT_NAME }),
    ).toBeVisible();
    await expect(main.locator('a[href$="/experts"]')).toHaveCount(0);
    await expect(main).not.toContainText("Кто ещё стоит за Doctor.School");

    await expect(
      main.getByRole("link", { name: /^Резистентная гипертензия/ }),
    ).toHaveAttribute(
      "href",
      `${ACADEMY_URL}/webinars/golden-expert-page-past-4`,
    );
    await main
      .getByRole("link", { name: /^Антикоагулянты после стентирования/ })
      .click();
    await expect(page).toHaveURL(
      `${DOCTOR_URL}/events/golden-expert-page-past-1`,
    );
  });

  test("031 EARS-7: a project of the expert opens on the Academy", async ({
    page,
  }) => {
    await page.goto(EXPERT);
    await page.getByRole("link", { name: "Школа кардиолога (эталон)" }).click();
    await expect(page).toHaveURL(
      `${ACADEMY_URL}/projects/golden-school-published`,
    );
    await expect(
      page.getByRole("heading", { level: 1, name: /Школа кардиолога/ }),
    ).toBeVisible();
  });

  test("031 EARS-20, EARS-1: the catalogue and an expert who is not public answer 404 with nothing about the person", async ({
    page,
  }) => {
    for (const path of ["/experts", "/experts/golden-expert-draft"]) {
      await expectStorefrontNotFound(page, path, "guest");
      expect(await page.content()).not.toContain("Ларина");
    }
  });
});
