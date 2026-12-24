import { type Locator, type Page, expect, test } from "@playwright/test";

import { VIEWS, expectFitsAndPassesAxe, openIn } from "./support/public-page";

/**
 * 032 EARS-24 with 030 EARS-11, EARS-15 (#5008) — the links from a project card
 * and a project page to the partner page, over the real API and the golden seed
 * (`packages/db/src/seed/golden/partner-page.ts`): each project of that seed
 * names the volume partner first, the fifth one a partner hidden from the
 * catalogue.
 */
const PROJECT = "/projects/golden-partner-page-project-1";
const HIDDEN_FIRST = "/projects/golden-partner-page-project-5";
const HIDDEN_NAME = "Партнёр вне каталога (эталон)";
const INVESTOR = "Фонд «Медицинская перспектива»";

const cards = (page: Page) => page.locator('[data-feed-card="project"]');
const cardOf = (page: Page, project: string) =>
  cards(page).filter({ has: page.locator(`a[href="${project}"]`) });
const projectLink = (card: Locator) => card.locator("[data-project-card-link]");
const partnerLink = (card: Locator) =>
  card.locator("[data-project-card-partner]");
const organisations = (page: Page) =>
  page.getByRole("region", { name: "Организации в проекте", exact: true });
const more = (scope: Page | Locator, role: "button" | "link") =>
  scope.getByRole(role, { name: "Показать ещё" });

/** The project's card in the catalogue, which shows twelve more at a time. */
async function cardInCatalogue(page: Page, project: string): Promise<Locator> {
  await page.goto("/projects");
  await expect(cards(page).first()).toBeVisible();
  const card = cardOf(page, project);
  while ((await card.count()) === 0) {
    const shown = await cards(page).count();
    await more(page, "button").click();
    await expect.poll(() => cards(page).count()).toBeGreaterThan(shown);
  }
  return card;
}

const shadow = (target: Locator) =>
  target.evaluate((node) => getComputedStyle(node).boxShadow);

test.describe("032 the links from a project to its partners over the real API", () => {
  test.skip(
    !process.env.E2E_PORTAL_URL,
    "requires a live Academy portal over the real API (E2E_PORTAL_URL)",
  );

  test("032 EARS-24, EARS-15, EARS-16, EARS-17, EARS-19 @journey: a visitor goes from a project to its partner and on to the page for investors", async ({
    page,
  }) => {
    await page.goto(PROJECT);
    // The investor is shown by its logo: the logo is the link, named by it.
    const investor = organisations(page).getByRole("link", {
      name: INVESTOR,
      exact: true,
    });
    await expect(investor.getByRole("img")).toBeVisible();
    await investor.click();

    await expect(page).toHaveURL(/\/partners\/golden-partner-volume$/);
    await expect(
      page.getByRole("heading", { level: 1, name: INVESTOR, exact: true }),
    ).toBeVisible();
    await expect(page.locator("[data-organisation-roles]")).toHaveText(
      "Инвестор",
    );
    const projects = page.getByRole("region", { name: "Проекты", exact: true });
    const card = cardOf(page, PROJECT);
    await expect(cards(page).first()).toBeVisible();
    while ((await card.count()) === 0) {
      const shown = await cards(page).count();
      await more(projects, "link").click();
      await expect.poll(() => cards(page).count()).toBeGreaterThan(shown);
    }
    await expect(card.getByRole("link")).toHaveCount(1);
    await expect(card).not.toContainText("Партнёр ·");

    await page.getByRole("link", { name: "Стать инвестором" }).click();
    await expect(page).toHaveURL(/\/investors$/);
  });

  test("032 EARS-24, 030 EARS-11 @journey: anywhere on a card opens the project, the partner's name opens the partner", async ({
    page,
  }) => {
    const card = await cardInCatalogue(page, PROJECT);
    await expect(card).toContainText(`Партнёр · ${INVESTOR}`);
    await expect(partnerLink(card)).toHaveText(INVESTOR);
    const box = (await card.boundingBox())!;
    const name = (await partnerLink(card).boundingBox())!;
    const at = (x: number, y: number) => ({ x: x - box.x, y: y - box.y });
    for (const [where, position] of [
      ["the border", { x: 0.5, y: 0.5 }],
      ["the cover", { x: box.width / 2, y: 40 }],
      ["the description", { x: 60, y: box.height * 0.65 }],
      ["the word «Партнёр»", at(name.x - 20, name.y + name.height / 2)],
      ["the corner", { x: box.width - 4, y: box.height - 4 }],
    ] as const) {
      await card.click({ position });
      await expect(page, where).toHaveURL(new RegExp(`${PROJECT}$`));
      await cardInCatalogue(page, PROJECT);
    }

    await partnerLink(card).click();
    await expect(page).toHaveURL(/\/partners\/golden-partner-volume$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(INVESTOR);
  });

  test("032 EARS-24, 030 EARS-11: from the keyboard the project comes first, then the partner, and each shows its own focus", async ({
    page,
  }) => {
    const card = await cardInCatalogue(page, PROJECT);
    await expect(card.locator("a a")).toHaveCount(0);
    const settled = async (target: Locator) => {
      await page.waitForTimeout(250); // the 150 ms transition of the frame
      return shadow(target);
    };
    const atRest = await settled(card);

    await projectLink(card).focus();
    await page.keyboard.press("Tab");
    await expect(partnerLink(card)).toBeFocused();
    expect(await settled(partnerLink(card))).not.toBe("none");
    expect(await settled(card), "the frame is at rest").toBe(atRest);

    await page.keyboard.press("Shift+Tab");
    await expect(projectLink(card)).toBeFocused();
    expect(await settled(card), "the frame shows the focus").not.toBe(atRest);
    expect(await settled(partnerLink(card))).toBe("none");

    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/partners\/golden-partner-volume$/);

    await projectLink(await cardInCatalogue(page, PROJECT)).focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(new RegExp(`${PROJECT}$`));
  });

  test("032 EARS-24, EARS-33: a partner hidden from the catalogue is named in plain text, and every link to a partner opens a page", async ({
    page,
    request,
  }) => {
    const hrefs = async (scope: Page | Locator) =>
      scope
        .locator('a[href^="/partners/"]')
        .evaluateAll((links) => links.map((a) => a.getAttribute("href")!));

    const card = await cardInCatalogue(page, HIDDEN_FIRST);
    await expect(card.getByText(`Партнёр · ${HIDDEN_NAME}`)).toBeVisible();
    await expect(card.getByRole("link")).toHaveCount(1);
    const seen = await hrefs(page);

    await page.goto(HIDDEN_FIRST);
    const investor = organisations(page).locator(
      '[data-project-org="investor"]',
    );
    await expect(investor).toContainText(HIDDEN_NAME);
    await expect(investor.getByRole("link")).toHaveCount(0);
    seen.push(...(await hrefs(organisations(page))));

    expect(seen).toContain("/partners/golden-partner-full");
    for (const href of new Set(seen))
      expect((await request.get(href)).status(), href).toBe(200);
  });

  for (const view of VIEWS) {
    test(`032 EARS-24, EARS-27: at ${view.width} px, ${view.theme}, the cards and the organizations of a project fit and pass axe, and a long name is cut inside its card`, async ({
      page,
    }) => {
      for (const path of [PROJECT, HIDDEN_FIRST, "/projects"]) {
        await openIn(page, view, path);
        await expectFitsAndPassesAxe(page);
      }
      // The title breaks its lines as the bare text does, without its link.
      const [linked, bare] = await cards(page).evaluateAll((nodes) => {
        const widths = () =>
          nodes.map((node) => {
            const title = node.querySelector('[lang="ru"]')!;
            const range = document.createRange();
            range.selectNodeContents(
              document
                .createTreeWalker(title, NodeFilter.SHOW_TEXT)
                .nextNode()!,
            );
            return [...range.getClientRects()].map((line) =>
              Math.round(line.width),
            );
          });
        const linked = widths();
        for (const node of nodes) {
          const title = node.querySelector('[lang="ru"]')!;
          title.replaceChildren(title.textContent!);
        }
        return [linked, widths()];
      });
      expect(linked).toEqual(bare);
      const card = await cardInCatalogue(page, PROJECT);
      const before = (await card.boundingBox())!;
      // No golden card names a long partner first; the layout is what is asked.
      await partnerLink(card).evaluate((link) => {
        link.textContent = "Межобластная ассоциация ортопедов ".repeat(5);
      });
      const after = (await card.boundingBox())!;
      // A new layout may move a size by a rounding error, 320 to 320.00003.
      expect(after.width).toBeCloseTo(before.width, 1);
      expect(after.height).toBeCloseTo(before.height, 1);
      const link = (await partnerLink(card).boundingBox())!;
      expect(link.x + link.width).toBeLessThan(after.x + after.width);
      expect(
        await partnerLink(card).evaluate(
          (node) =>
            node.scrollWidth > node.clientWidth &&
            getComputedStyle(node).textOverflow,
        ),
      ).toBe("ellipsis");
    });
  }
});
