import { openPlayerPage } from "@ds/e2e/page-ready";
import { expectFitsAndPassesAxe, tabStops } from "@ds/e2e/expert-page";
import { expectStorefrontNotFound } from "@ds/e2e/not-found-page";
import { expect, test, type Page } from "@playwright/test";

/**
 * 031 V-6, V-7 (#3614) — the expert page of doctor.school over the real API and
 * the golden seed, reached from an event, a course and a school.
 * `golden-expert-published` speaks on both sites, takes part in one project and
 * leads the school of the golden course. The failed reads are
 * `expert-page.spec.ts`, on the events double.
 *
 * Live event-page tier: it starts nothing and needs `E2E_DOCTOR_URL` and, for
 * the links that leave for the Academy, `E2E_PORTAL_URL`.
 */
const DOCTOR_URL = process.env.E2E_DOCTOR_URL?.replace(/\/$/, "");
const ACADEMY_URL = process.env.E2E_PORTAL_URL?.replace(/\/$/, "");
const EXPERT = "/experts/golden-expert-published";
const EXPERT_NAME = "Ветров Дмитрий Аркадьевич";
/** A past broadcast of the expert on each site, both inside the first five shown. */
const FOR_DOCTORS = {
  path: "/events/golden-expert-page-past-1",
  title: "Антикоагулянты после стентирования: разбор трёх случаев",
};
const FOR_EXPERTS = {
  path: "/webinars/golden-expert-page-past-4",
  title: "Резистентная гипертензия: с чего начать поиск причины",
};

const openPage = (page: Page, path: string) => page.goto(path);

/** Each place of doctor.school that names the person, and the name in it. */
const WAYS_IN = [
  {
    from: "a speaker's name on an event page",
    path: FOR_DOCTORS.path,
    open: openPlayerPage,
    within: (page: Page) => page.getByTestId("event-speaker-card"),
  },
  {
    from: "the author's name in the course header",
    path: "/courses/golden-course-path",
    open: openPage,
    within: (page: Page) =>
      page.locator("dl > div").filter({ hasText: "Ведущий эксперт" }),
  },
  {
    from: "the author's name in «Автор курса»",
    path: "/courses/golden-course-path",
    open: openPage,
    within: (page: Page) => page.getByTestId("event-speaker-card"),
  },
  {
    from: "the leading expert's name on a school page",
    path: "/schools/golden-school-cardiology",
    open: openPage,
    within: (page: Page) =>
      page.locator("p").filter({ hasText: /^Ведущий эксперт/ }),
  },
] as const;

const VIEWS = [
  { width: 1280, theme: "light" },
  { width: 1280, theme: "dark" },
  { width: 390, theme: "light" },
  { width: 390, theme: "dark" },
] as const;

test.describe("031 the expert page of doctor.school over the real API", () => {
  test.skip(
    !DOCTOR_URL || !ACADEMY_URL,
    "requires both live storefronts (E2E_DOCTOR_URL, E2E_PORTAL_URL)",
  );

  for (const { from, path, open, within } of WAYS_IN) {
    test(`031 EARS-16, EARS-5: ${from} opens the expert page here, and a past broadcast for doctors opens here too`, async ({
      page,
    }) => {
      await open(page, path);
      await within(page)
        .getByRole("link", { name: EXPERT_NAME, exact: true })
        .click();
      await expect(page).toHaveURL(`${DOCTOR_URL}${EXPERT}`);
      const main = page.getByRole("main");
      await expect(
        main.getByRole("heading", { level: 1, name: EXPERT_NAME }),
      ).toBeVisible();

      await main.getByRole("link", { name: FOR_DOCTORS.title }).click();
      await expect(page).toHaveURL(`${DOCTOR_URL}${FOR_DOCTORS.path}`);
      await expect(
        page.getByRole("heading", { level: 1, name: FOR_DOCTORS.title }),
      ).toBeVisible();
    });
  }

  test("031 EARS-9, EARS-10: the page has neither the breadcrumb nor the closing block, and its address is the one of this site", async ({
    page,
  }) => {
    await page.goto(EXPERT);
    const main = page.getByRole("main");
    await expect(main.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(main.locator('a[href$="/experts"]')).toHaveCount(0);
    await expect(main).not.toContainText("Кто ещё стоит за Doctor.School");
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      `${DOCTOR_URL}${EXPERT}`,
    );
    await expect(page.locator('meta[property="og:url"]')).toHaveAttribute(
      "content",
      `${DOCTOR_URL}${EXPERT}`,
    );
    const person = JSON.parse(
      (await page
        .locator('script[type="application/ld+json"]')
        .textContent()) ?? "",
    ) as Record<string, unknown>;
    expect(person).toMatchObject({
      "@type": "Person",
      name: EXPERT_NAME,
      url: `${DOCTOR_URL}${EXPERT}`,
    });
  });

  test("031 EARS-5: a broadcast for experts opens on the Academy", async ({
    page,
  }) => {
    await page.goto(EXPERT);
    await page.getByRole("link", { name: FOR_EXPERTS.title }).click();
    await expect(page).toHaveURL(`${ACADEMY_URL}${FOR_EXPERTS.path}`);
    await expect(
      page.getByRole("heading", { level: 1, name: FOR_EXPERTS.title }),
    ).toBeVisible();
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

  for (const { width, theme } of VIEWS) {
    test(`031 EARS-19: at ${width} px, ${theme}, the page fits, passes axe and gives each card one tab stop`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      // This site follows the remembered choice, not the system scheme.
      await page.addInitScript(
        (value) => window.localStorage.setItem("ds-theme", value),
        theme,
      );
      await page.goto(EXPERT);
      await expect(page.locator("html")).toHaveClass(
        theme === "dark" ? /(^|\s)dark(\s|$)/ : /^(?!.*\bdark\b)/,
      );
      const project = page.locator("[data-expert-project-row]");
      await expect(project).toBeVisible();
      await expectFitsAndPassesAxe(page);
      expect(
        await tabStops(
          page,
          page.getByRole("link", { name: "Идущий сейчас эфир (эталон)" }),
          project,
        ),
      ).toEqual([
        "Идущий сейчас эфир (эталон)",
        "Идущий сейчас эфир Академии (эталон)",
        "Отменённый эфир эксперта (эталон)",
        "Предстоящий эфир (эталон)",
        "Прошедший эфир с записью (эталон)",
        FOR_DOCTORS.title,
        "Сердечная недостаточность с сохранённой фракцией выброса",
        "Как читать суточное мониторирование ЭКГ",
        FOR_EXPERTS.title,
        "Показать ещё",
        "Школа кардиолога (эталон)",
      ]);
    });
  }
});
