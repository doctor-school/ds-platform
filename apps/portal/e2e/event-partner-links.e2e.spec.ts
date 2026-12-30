import {
  expectPlayerPageUrl,
  goBackToPlayerPage,
  openPlayerPage,
} from "@ds/e2e/page-ready";
import type { EventPartners } from "@ds/schemas";
import { type Locator, type Page, expect, test } from "@playwright/test";

import { LIVE_STAND, provisionLoggedInDoctor } from "./support/doctor-session";
import {
  VIEWS,
  answersOf,
  cookieOf,
  expectFitsAndPassesAxe,
  openIn,
} from "./support/public-page";

/**
 * 020 EARS-17 (#4310) with 032 EARS-34 (V-22) — the «Партнёры» block of an event
 * page and its links to the partner pages, over the real API and the golden seed
 * (`packages/db/src/seed/golden/partner-page.ts` and `volume.ts`). The doctor
 * storefront's side is in `apps/doctor/e2e/event-page.spec.ts`.
 */
const EVENT = "/webinars/golden-event-upcoming";
const PARTNER = "Клиника «Северный мост»";
const PARTNER_PAGE = "/partners/golden-partner-full";
/** Eight partners: with a logo and without, a hidden logo, a long name, no page. */
const ALL_TILES = "golden-doctor-congress";
const NO_LOGO = [
  "Учебный центр «Интервал»",
  "Медицинский центр «Ладога»",
  "Партнёр вне каталога (эталон)",
];
const HIDDEN_NAME = "Партнёр вне каталога (эталон)";
/** 020 EARS-20 names 1440 and 390, the amendment of EARS-17 1280 and 390. */
const BLOCK_VIEWS = [
  ...VIEWS,
  { width: 1440, theme: "light" },
  { width: 1440, theme: "dark" },
] as const;

const block = (page: Page) => page.getByTestId("event-partners");
const tiles = (page: Page) => block(page).getByRole("listitem");
/** The name of each tile as a screen reader gets it. */
const names = (page: Page) =>
  tiles(page).evaluateAll((items) =>
    items.map((li) => li.querySelector("img")?.alt ?? li.textContent),
  );
const shadow = (target: Locator) =>
  target.evaluate((node) => getComputedStyle(node).boxShadow);
/** Every logo of the block has pixels: the signed addresses open. */
const expectLogosLoaded = (page: Page, count: number) =>
  expect
    .poll(() =>
      block(page)
        .getByRole("img")
        .evaluateAll((imgs) =>
          imgs.map((img) => (img as HTMLImageElement).naturalWidth > 0),
        ),
    )
    .toEqual(Array.from({ length: count }, () => true));

test.describe("020 the partners of an event page over the real API", () => {
  test.skip(
    !LIVE_STAND,
    "requires a live Academy portal, the IdP and Mailpit (E2E_PORTAL_URL, IDP_ISSUER, MAILPIT_URL)",
  );
  test.setTimeout(180_000);

  test("032 EARS-34: a signed-in visitor opens a partner from an event page by the mouse and by the keyboard, and «назад» returns to the event", async ({
    page,
  }) => {
    await provisionLoggedInDoctor(page);
    await openPlayerPage(page, EVENT);
    await expect(
      block(page).getByRole("heading", {
        level: 2,
        name: "Партнёр",
        exact: true,
      }),
    ).toBeVisible();
    const link = block(page).getByRole("link", { name: PARTNER, exact: true });

    await link.click();
    await expect(page).toHaveURL((url) => url.pathname === PARTNER_PAGE);
    await expect(
      page.getByRole("heading", { level: 1, name: PARTNER, exact: true }),
    ).toBeVisible();

    await goBackToPlayerPage(page);
    await expectPlayerPageUrl(page, (url) => url.pathname === EVENT);
    await expect(link).toBeVisible();
    expect(await shadow(link), "no ring at rest").toBe("none");
    await link.focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await expect(link).toBeFocused();
    expect(await shadow(link), "the ring of the focus").not.toBe("none");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL((url) => url.pathname === PARTNER_PAGE);
  });

  test("EARS-17: a signed-in user sees a tile per partner in the order of the read, a logo where one may be shown and the name otherwise, and a tile with a page leads to it", async ({
    page,
    request,
  }) => {
    await provisionLoggedInDoctor(page);
    // Read by the page: `page.request` keeps the `Secure` session cookie to
    // itself over the http of a local stand.
    const { partners } = await page.evaluate(async (path) => {
      const res = await fetch(path);
      if (!res.ok) throw new Error(`${path}: ${res.status}`);
      return (await res.json()) as EventPartners;
    }, `/v1/events/${ALL_TILES}/partners`);
    expect(partners).toHaveLength(8);

    await openPlayerPage(page, `/webinars/${ALL_TILES}`);
    await expect(
      block(page).getByRole("heading", { level: 2, name: "Партнёры" }),
    ).toBeVisible();
    await expect(block(page)).toContainText("Партнёрский материал");
    expect(await names(page)).toEqual(partners.map(({ label }) => label));
    await expectLogosLoaded(
      page,
      partners.filter(({ logoUrl }) => logoUrl !== null).length,
    );
    for (const name of NO_LOGO)
      await expect(
        tiles(page).filter({ hasText: name }).getByRole("img"),
        name,
      ).toHaveCount(0);

    const hrefs = await block(page)
      .getByRole("link")
      .evaluateAll((links) => links.map((a) => a.getAttribute("href")!));
    expect(hrefs).toEqual(
      partners.flatMap(({ slug }) => (slug ? [`/partners/${slug}`] : [])),
    );
    for (const href of hrefs)
      expect((await request.get(href)).status(), href).toBe(200);
    // 032 EARS-33 — a partner hidden from the catalogue has no page to lead to.
    const hidden = tiles(page).filter({ hasText: HIDDEN_NAME });
    await expect(hidden).toBeVisible();
    await expect(hidden.getByRole("link")).toHaveCount(0);
    expect(await page.content()).not.toContain("golden-partner-catalogue");
  });

  test("EARS-17: a logo whose file does not load gives way to the name, and the tile still leads to the partner", async ({
    page,
  }) => {
    await provisionLoggedInDoctor(page);
    await page.route(/\/golden\/partners\/100\.svg/, (route) =>
      route.fulfill({ status: 404 }),
    );
    await openPlayerPage(page, EVENT);
    const link = block(page).getByRole("link", { name: PARTNER, exact: true });
    await expect(link).toHaveText(PARTNER);
    await expect(block(page).getByRole("img")).toHaveCount(0);
    await expect(link).toHaveAttribute("href", PARTNER_PAGE);
  });

  test("EARS-17: no answer to a guest or to an ended session holds a partner's name, its address, the block or the mark (032 EARS-34)", async ({
    page,
    request,
  }) => {
    for (const cookie of [undefined, cookieOf("ended-session")])
      for (const text of await answersOf(request, EVENT, cookie)) {
        expect(text).not.toContain(PARTNER);
        expect(text).not.toMatch(
          /golden-partner|golden\/partners|event-partners|Партнёрский материал/,
        );
      }
    await openPlayerPage(page, EVENT);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(block(page)).toHaveCount(0);
    expect(
      await page.evaluate(
        async (path) => (await fetch(path)).status,
        `/v1/events/${ALL_TILES}/partners`,
      ),
    ).toBe(401);
  });

  test("EARS-17: at every width in both themes the block fits and passes axe (EARS-20)", async ({
    page,
  }) => {
    await provisionLoggedInDoctor(page);
    for (const view of BLOCK_VIEWS) {
      await openIn(page, view, `/webinars/${ALL_TILES}`, openPlayerPage);
      await expect(tiles(page)).toHaveCount(8);
      await expectLogosLoaded(page, 4);
      await expectFitsAndPassesAxe(page);
    }
  });
});
