import AxeBuilder from "@axe-core/playwright";
import { MAIN_LANDMARK_RULES } from "@ds/e2e";
import { expectStorefrontNotFound } from "@ds/e2e/not-found-page";
import { expect, test, type Page } from "@playwright/test";

/**
 * 031 (#3614) — the expert page `/experts/{slug}` on doctor.school, the module
 * the Academy mounts too. Events tier: its upstream double answers the reads of
 * `double-expert` and can make each of them fail, so what is particular to this
 * site and the failed section are proven here. The page over the real API is
 * `expert-page-live.spec.ts`.
 */
const API = `http://127.0.0.1:${process.env.DOCTOR_EVENTS_FAKE_API_PORT ?? 3214}`;
const ACADEMY = process.env.ACADEMY_PUBLIC_ORIGIN;
const EXPERT = "/experts/double-expert";
const BROADCAST = "Боль в груди на амбулаторном приёме";
const PROJECT = "Школа кардиолога";
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

const fail = (read: string) => `${API}/__public-expert/fail/${read}`;

async function expectFitsAndPassesAxe(page: Page) {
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

test.afterEach(async ({ request }) => {
  for (const read of ["expert", "broadcasts", "projects"])
    await request.delete(fail(read));
});

for (const width of [1280, 390]) {
  for (const theme of ["light", "dark"] as const) {
    test(`031 EARS-9, EARS-20: at ${width} px, ${theme}, the page has neither the breadcrumb nor the closing block`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: theme });
      const answer = await page.goto(EXPERT);
      expect(answer?.status()).toBe(200);
      const main = page.getByRole("main");
      await expect(
        main.getByRole("heading", { level: 1, name: /Соколовская/ }),
      ).toBeVisible();
      await expect(main.getByRole("link", { name: PROJECT })).toBeVisible();
      await expect(main.getByRole("link", { name: BROADCAST })).toBeVisible();
      // No way to a catalogue this site does not have.
      await expect(main.locator('a[href$="/experts"]')).toHaveCount(0);
      await expect(main).not.toContainText("Кто ещё стоит за Doctor.School");
      await expectFitsAndPassesAxe(page);
    });
  }
}

test("031 EARS-5, EARS-7: a broadcast for experts and a project open on the Academy", async ({
  page,
}) => {
  await page.goto(EXPERT);
  await expect(page.getByRole("link", { name: BROADCAST })).toHaveAttribute(
    "href",
    `${ACADEMY}/webinars/double-past-broadcast`,
  );
  await expect(page.getByRole("link", { name: PROJECT })).toHaveAttribute(
    "href",
    `${ACADEMY}/projects/double-project`,
  );
});

for (const { read, heading, failure, back, kept } of [
  {
    read: "broadcasts",
    heading: "Эфиры",
    failure: "Не удалось загрузить эфиры",
    back: BROADCAST,
    kept: PROJECT,
  },
  {
    read: "projects",
    heading: "Участие в проектах",
    failure: "Не удалось загрузить участие в проектах",
    back: PROJECT,
    kept: BROADCAST,
  },
]) {
  test(`031 EARS-8: when the ${read} cannot be read, the rest of the page stands and «Повторить» brings that section back with this site's links`, async ({
    page,
    request,
  }) => {
    await page.goto(EXPERT);
    const link = page.getByRole("link", { name: back });
    const href = await link.getAttribute("href");

    await request.put(fail(read));
    const answer = await page.reload();
    expect(answer?.status()).toBe(200);
    const section = page.getByRole("region", { name: heading, exact: true });
    await expect(section).toContainText(failure);
    await expect(link).toHaveCount(0);
    await expect(page.getByRole("link", { name: kept })).toBeVisible();

    // A second failure keeps the section and its «Повторить».
    const retry = section.getByRole("button", { name: "Повторить" });
    await retry.click();
    await expect(retry).toBeEnabled();
    await expect(section).toContainText(failure);

    await request.delete(fail(read));
    await retry.click();
    await expect(link).toHaveAttribute("href", href!);
    await expect(page.getByText(failure)).toHaveCount(0);
    await expect(page.getByRole("link", { name: kept })).toBeVisible();
    // The pressed button is gone: focus stays with the section it was in.
    await expect(page.getByRole("group", { name: heading })).toBeFocused();
  });
}

test("031 EARS-1: a failed read of the expert is the error page, not a 404, and «Повторить» opens the page", async ({
  page,
  request,
}) => {
  await request.put(fail("expert"));
  const answer = await page.goto(EXPERT);
  expect(answer?.status()).not.toBe(404);
  await expect(
    page.getByText("Не удалось загрузить страницу эксперта"),
  ).toBeVisible();
  await request.delete(fail("expert"));
  await page.getByRole("button", { name: "Повторить" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: /Соколовская/ }),
  ).toBeVisible();
});

test("031 EARS-1, EARS-20: an unknown expert and the catalogue answer this site's 404", async ({
  page,
}) => {
  for (const path of ["/experts/no-such-expert", "/experts"])
    await expectStorefrontNotFound(page, path, "guest");
});
