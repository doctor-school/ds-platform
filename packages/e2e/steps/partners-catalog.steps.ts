import { expect, type APIRequestContext, type Page } from "@playwright/test";

import { Given, Then, When } from "./support/fixtures.js";

/**
 * 032 — the partners catalogue journey (EARS-21, EARS-22, EARS-25; register
 * row A10; Issue #5007) on the real stack.
 *
 * The data is the golden seed of the slot, never fixture rows of this file
 * (realistic volumes, #4172). The scenario's organisation and its word
 * illustrate the class the journey needs: the Given reads the public list and
 * keeps one organisation of the named role whom a word of its name finds alone.
 * A failed read is a failed precondition, never a skip.
 */

const CATALOGUE = "/partners";

interface PartnerList {
  data: { slug: string; title: string }[];
  total: number;
  listTotal: number;
  facets: { role: { value: string; label: string; count: number }[] };
}

interface Walk {
  partner: { slug: string; title: string };
  /** A word of the name that no other organisation of the role answers to. */
  word: string;
  /** The address of the narrowed list, to compare with after «назад». */
  list?: string;
}

const walks = new WeakMap<object, Walk>();

function walkOf(world: object): Walk {
  const walk = walks.get(world);
  if (!walk) throw new Error("The 032 scenario did not read the partners.");
  return walk;
}

async function readPartners(
  request: APIRequestContext,
  query: Record<string, string> = {},
): Promise<PartnerList> {
  const path = `/v1/public/organisations?${new URLSearchParams(query)}`;
  const response = await request.get(path);
  expect(response.status(), `GET ${path}`).toBe(200);
  return (await response.json()) as PartnerList;
}

const cards = (page: Page) => page.locator("a[data-organisation-card]");
const bar = (page: Page) => page.getByTestId("list-bar");
const nameField = (page: Page) =>
  bar(page).getByRole("searchbox", { name: "Название" });

async function expectOnlyThePartner(page: Page, walk: Walk): Promise<void> {
  await expect(cards(page)).toHaveCount(1);
  await expect(cards(page)).toHaveAttribute(
    "href",
    `${CATALOGUE}/${walk.partner.slug}`,
  );
  await expect(cards(page)).toContainText(walk.partner.title);
}

// Whose project it is, a visitor learns from its catalogue card.
Given(
  'the published partner "Фарма Плюс" is the primary partner of the project "Школа кардиологии"',
  async ({ request, host }) => {
    expect(host.id).toBe("academy");
    const response = await request.get("/v1/public/projects?limit=1000");
    expect(response.status(), "GET /v1/public/projects").toBe(200);
    const { data } = (await response.json()) as {
      data: { investor: { title: string } | null }[];
    };
    expect(
      data.some(({ investor }) => investor?.title),
      "a published project names its partner",
    ).toBe(true);
  },
);

Given(
  'the published organization "Клиника Здоровье" holds the role «Клиническая площадка»',
  async ({ request, world, host }) => {
    expect(host.id).toBe("academy");
    const { facets, listTotal } = await readPartners(request);
    const role = facets.role.find(
      ({ label }) => label === "Клиническая площадка",
    );
    expect(role, "the role «Клиническая площадка» in the facet").toBeDefined();
    expect(role!.count).toBeGreaterThan(1);
    expect(role!.count, "the role narrows the list").toBeLessThan(listTotal);
    const { data } = await readPartners(request, { role: role!.value });
    for (const { slug, title } of data) {
      for (const word of title.match(/\p{L}{5,}/gu) ?? []) {
        const q = word.toLowerCase();
        const found = await readPartners(request, { role: role!.value, q });
        if (found.total === 1) {
          walks.set(world, { partner: { slug, title }, word: q });
          return;
        }
      }
    }
    throw new Error("No organisation of the role is found alone by a word.");
  },
);

When("the visitor opens «Партнёры» from the Academy menu", async ({ page }) => {
  await page.context().clearCookies();
  await page.goto("/");
  await page
    .getByTestId("storefront-header")
    .getByRole("link", { name: "Партнёры", exact: true })
    .click();
  await expect(page).toHaveURL((url) => url.pathname === CATALOGUE);
});

When(
  'the visitor picks the role «Клиническая площадка» and searches "здоровье"',
  async ({ page, world }) => {
    await bar(page).getByRole("combobox", { name: "Роль" }).click();
    await page.getByRole("option", { name: "Клиническая площадка" }).click();
    // The list of roles stays open for the next pick.
    await page.keyboard.press("Escape");
    await nameField(page).pressSequentially(walkOf(world).word);
  },
);

Then(
  'only the card of "Клиника Здоровье" is shown',
  async ({ page, world }) => {
    await expectOnlyThePartner(page, walkOf(world));
  },
);

When("the visitor opens the card and goes back", async ({ page, world }) => {
  const walk = walkOf(world);
  walk.list = page.url();
  await cards(page).click();
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: walk.partner.title,
      exact: true,
    }),
  ).toBeVisible();
  await page.goBack();
});

Then(
  "the picked role and the search are still there",
  async ({ page, world }) => {
    const walk = walkOf(world);
    await expect(page).toHaveURL(walk.list!);
    await expectOnlyThePartner(page, walk);
    await expect(nameField(page)).toHaveValue(walk.word);
    await expect(bar(page).locator("[data-facet-chip]")).toContainText([
      `Название: ${walk.word}`,
      "Клиническая площадка",
    ]);
  },
);
