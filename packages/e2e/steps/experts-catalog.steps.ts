import { expect, type APIRequestContext, type Page } from "@playwright/test";

import { Given, Then, When } from "./support/fixtures.js";

/**
 * 031 — the experts catalogue journeys (EARS-9, EARS-11…EARS-15, EARS-17;
 * register row A9; Issue #4828) on the real stack.
 *
 * The data is the golden seed of the slot, never fixture rows of this file
 * (realistic volumes, #4172). The scenario's figures and its project name
 * illustrate the classes the journey needs: the Given reads the public list,
 * requires more people than one portion and a project of several of them, and
 * keeps what the walk then compares the page with. A failed read is a failed
 * precondition, never a skip.
 */

const CATALOGUE = "/experts";
const PORTION = 24;
const NOBODY = "Иваноо";

interface ListedExpert {
  slug: string;
  name: string;
}

interface ExpertList {
  data: ListedExpert[];
  total: number;
  listTotal: number;
  facets: { project: { value: string; label: string; count: number }[] };
}

interface Walk {
  listTotal: number;
  project: { label: string; count: number };
  /** One person of the project, and a part of the surname only they have there. */
  person: ListedExpert;
  surnamePart: string;
}

const walks = new WeakMap<object, Walk>();
/** The person whose card on the home was pressed, and the number of the link. */
const homeWalks = new WeakMap<object, { name?: string; number?: string }>();

function kept<T>(map: WeakMap<object, T>, world: object): T {
  const value = map.get(world);
  if (!value) throw new Error("The 031 scenario did not read the experts.");
  return value;
}

async function readExperts(
  request: APIRequestContext,
  query: Record<string, string> = {},
): Promise<ExpertList> {
  const search = new URLSearchParams({ limit: String(PORTION), ...query });
  const path = `/v1/public/experts?${search}`;
  const response = await request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as ExpertList;
}

const plural = new Intl.PluralRules("ru");
const expertsCount = (n: number) => {
  const form = plural.select(n);
  if (form === "one") return `${n} эксперт`;
  return form === "few" ? `${n} эксперта` : `${n} экспертов`;
};

const atCatalogue = (url: URL) => url.pathname === CATALOGUE;
const cards = (page: Page) => page.locator("a[data-expert-card]");
const homeExperts = (page: Page) =>
  page.locator('[data-academy-section="experts"]');
const homeCards = (page: Page) =>
  homeExperts(page).locator("a[data-expert-card]");
const total = (page: Page) => page.locator("[data-experts-total]");
const bar = (page: Page) => page.getByTestId("list-bar");
const personHeading = (page: Page, name: string) =>
  page.getByRole("heading", { level: 1, name, exact: true });

Given(
  "{int} published experts, {int} of whom take part in the project {string}",
  async (
    { request, world, host },
    _published: number,
    _members: number,
    _project: string,
  ) => {
    expect(host.id).toBe("academy");
    const { listTotal, facets } = await readExperts(request);
    expect(listTotal, "more experts than one portion").toBeGreaterThan(PORTION);
    const project = facets.project.find(
      ({ count }) => count > 1 && count <= PORTION,
    );
    expect(project, "a project of several experts").toBeDefined();
    const members = await readExperts(request, { project: project!.value });
    for (const person of members.data) {
      const surnamePart = person.name.split(" ")[0]!.slice(0, 4);
      const found = await readExperts(request, {
        project: project!.value,
        q: surnamePart,
      });
      if (found.total === 1) {
        walks.set(world, { listTotal, project: project!, person, surnamePart });
        return;
      }
    }
    throw new Error("No expert of the project is found alone by the surname.");
  },
);

When(
  "a guest chooses «Эксперты» in the menu of the Academy",
  async ({ page }) => {
    await page.context().clearCookies();
    await page.goto("/");
    await page
      .getByTestId("storefront-header")
      .getByRole("link", { name: "Эксперты", exact: true })
      .click();
  },
);

Then(
  "the catalogue opens showing {string} in the header and the first {int} cards",
  async ({ page, world }, _count: string, portion: number) => {
    await expect(page).toHaveURL(atCatalogue);
    await expect(total(page)).toHaveText(
      expertsCount(kept(walks, world).listTotal),
    );
    await expect(cards(page)).toHaveCount(portion);
  },
);

When(
  "the guest picks {string} in «Проект»",
  async ({ page, world }, _project: string) => {
    const { project } = kept(walks, world);
    await bar(page).getByRole("combobox", { name: "Проект" }).click();
    await page
      .getByRole("option", { name: project.label, exact: true })
      .click();
    // The list of projects stays open for the next pick.
    await page.keyboard.press("Escape");
  },
);

Then(
  "{int} cards are shown, each naming the project {string}",
  async ({ page, world }, _count: number, _project: string) => {
    const { project } = kept(walks, world);
    await expect(cards(page).locator("[data-expert-project]")).toHaveText(
      Array.from({ length: project.count }, () => `Проект «${project.label}»`),
    );
    await expect(cards(page)).toHaveCount(project.count);
  },
);

Then(
  "the header still says «{int} эксперта»",
  async ({ page, world }, _count: number) => {
    await expect(total(page)).toHaveText(
      expertsCount(kept(walks, world).listTotal),
    );
  },
);

When(
  "the guest types a part of the surname of one of them in «Имя» and opens the card",
  async ({ page, world }) => {
    const { person, surnamePart } = kept(walks, world);
    await bar(page)
      .getByRole("searchbox", { name: "Имя" })
      .pressSequentially(surnamePart);
    await expect(cards(page)).toHaveCount(1);
    await cards(page).filter({ hasText: person.name }).click();
  },
);

Then(
  "the expert page opens showing {string} above the person's name",
  async ({ page, world }, label: string) => {
    const { person } = kept(walks, world);
    await expect(page).toHaveURL(
      (url) => url.pathname === `${CATALOGUE}/${person.slug}`,
    );
    const name = personHeading(page, person.name);
    await expect(name).toBeVisible();
    const trail = page
      .getByRole("navigation", { name: "Навигация" })
      .getByRole("link", { name: label, exact: true });
    await expect(trail).toHaveAttribute("href", CATALOGUE);
    const [above, below] = await Promise.all([
      trail.boundingBox(),
      name.boundingBox(),
    ]);
    expect(above!.y + above!.height).toBeLessThanOrEqual(below!.y);
  },
);

When("the guest returns with the browser's «назад»", async ({ page }) => {
  await page.goBack();
});

Then("the same card and both chips are shown", async ({ page, world }) => {
  const { person, project, surnamePart } = kept(walks, world);
  await expect(page).toHaveURL(atCatalogue);
  await expect(cards(page)).toHaveCount(1);
  await expect(cards(page)).toContainText(person.name);
  await expect(bar(page).locator("[data-facet-chip]")).toContainText([
    `Имя: ${surnamePart}`,
    project.label,
  ]);
});

Given(
  "more published experts than the home block shows",
  async ({ page, request, world, host }) => {
    expect(host.id).toBe("academy");
    const { listTotal } = await readExperts(request);
    await page.context().clearCookies();
    await page.goto("/");
    await expect(homeCards(page).first()).toBeVisible();
    expect(listTotal).toBeGreaterThan(await homeCards(page).count());
    homeWalks.set(world, {});
  },
);

When(
  "a guest presses a card in «Кто стоит за Doctor.School»",
  async ({ page, world }) => {
    await expect(
      homeExperts(page).getByRole("heading", {
        name: "Кто стоит за Doctor.School",
      }),
    ).toBeVisible();
    const card = homeCards(page).first();
    kept(homeWalks, world).name =
      (await card.locator("p").first().textContent()) ?? "";
    await card.click();
  },
);

Then(
  "the expert page opens showing {string} and that person's name",
  async ({ page, world }, label: string) => {
    await expect(page).toHaveURL((url) =>
      url.pathname.startsWith(`${CATALOGUE}/`),
    );
    await expect(page.getByText(label, { exact: true })).toBeVisible();
    await expect(
      personHeading(page, kept(homeWalks, world).name!),
    ).toBeVisible();
  },
);

When(
  "the guest returns to the home and presses «Все N экспертов»",
  async ({ page, world }) => {
    await page.goBack();
    await expect(page).toHaveURL((url) => url.pathname === "/");
    const link = homeExperts(page)
      .getByRole("link", { name: /^Все \d+ эксперт/ })
      .filter({ visible: true });
    kept(homeWalks, world).number = /\d+/.exec(
      (await link.textContent()) ?? "",
    )![0];
    await link.click();
  },
);

Then(
  "the catalogue opens showing {string} and the number from the link",
  async ({ page, world }, label: string) => {
    await expect(page).toHaveURL(atCatalogue);
    await expect(
      page.locator("main").getByText(label, { exact: true }).first(),
    ).toBeVisible();
    await expect(total(page)).toHaveText(
      expertsCount(Number(kept(homeWalks, world).number)),
    );
  },
);

Given(
  "the catalogue is searched for a name that no expert has",
  async ({ page, request, host }) => {
    expect(host.id).toBe("academy");
    expect((await readExperts(request, { q: NOBODY })).total).toBe(0);
    await page.context().clearCookies();
    await page.goto(`${CATALOGUE}?q=${encodeURIComponent(NOBODY)}`);
  },
);

Then(
  "the page says that there is no such expert and shows «Здесь может быть ваше имя»",
  async ({ page }) => {
    await expect(
      page.getByText(`Эксперта «${NOBODY}» в каталоге нет`),
    ).toBeVisible();
    await expect(page.getByText("Здесь может быть ваше имя")).toBeVisible();
  },
);

When("the guest presses «Присоединиться»", async ({ page }) => {
  await page.getByRole("link", { name: "Присоединиться" }).click();
});
