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
 * 032 EARS-34 (V-22, #5009) with 020 EARS-17 — the links from the partner plate
 * of an event page to the partner pages, over the real API and the golden seed
 * (`packages/db/src/seed/golden/partner-page.ts` and `volume.ts`). The doctor
 * storefront's side is in `apps/doctor/e2e/event-page.spec.ts`.
 */
const EVENT = "/webinars/golden-event-upcoming";
const PARTNER = "Клиника «Северный мост»";
const PARTNER_PAGE = "/partners/golden-partner-full";
const TWO_PARTNERS = "golden-volume-event-145";
const HIDDEN_EVENT = "/webinars/golden-volume-event-38";
const HIDDEN_NAME = "Партнёр вне каталога (эталон)";
const LONG_NAME = "Межобластная ассоциация ортопедов ".repeat(5).trim();

const plate = (page: Page) => page.getByTestId("event-partners");
const names = (page: Page) => plate(page).locator("> div").last();
const shadow = (target: Locator) =>
  target.evaluate((node) => getComputedStyle(node).boxShadow);

test.describe("032 the links from an event page to its partners over the real API", () => {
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
    const link = plate(page).getByRole("link", { name: PARTNER, exact: true });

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

  test("032 EARS-34, 032 EARS-33: every name with a page is a link that opens, in the order of the read, and a partner hidden from the catalogue is plain text", async ({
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
    }, `/v1/events/${TWO_PARTNERS}/partners`);
    expect(partners.length).toBeGreaterThan(1);

    await openPlayerPage(page, `/webinars/${TWO_PARTNERS}`);
    await expect(names(page)).toHaveText(
      partners.map(({ label }) => label).join(" · "),
    );
    const hrefs = await plate(page)
      .getByRole("link")
      .evaluateAll((links) => links.map((a) => a.getAttribute("href")!));
    expect(hrefs).toEqual(partners.map(({ slug }) => `/partners/${slug}`));
    for (const href of hrefs)
      expect((await request.get(href)).status(), href).toBe(200);

    await openPlayerPage(page, HIDDEN_EVENT);
    await expect(names(page)).toHaveText(HIDDEN_NAME);
    await expect(plate(page).getByRole("link")).toHaveCount(0);
    expect(await page.content()).not.toContain("golden-partner-catalogue");
  });

  test("032 EARS-34, 020 EARS-17: no answer to a guest or to an ended session holds a partner's name, its address or the plate", async ({
    page,
    request,
  }) => {
    for (const cookie of [undefined, cookieOf("ended-session")])
      for (const text of await answersOf(request, EVENT, cookie)) {
        expect(text).not.toContain(PARTNER);
        expect(text).not.toMatch(
          /golden-partner|event-partners|Партнёрский материал/,
        );
      }
    await openPlayerPage(page, EVENT);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(plate(page)).toHaveCount(0);
  });

  test("032 EARS-34, 032 EARS-27: at both widths in both themes the plate fits and passes axe, and a linked name breaks its lines as the plain text does", async ({
    page,
  }) => {
    await provisionLoggedInDoctor(page);
    for (const view of VIEWS) {
      await openIn(page, view, `/webinars/${TWO_PARTNERS}`, openPlayerPage);
      await expect(plate(page).getByRole("link")).toHaveCount(2);
      await expectFitsAndPassesAxe(page);
      // No golden event names a long partner; the layout is what is asked.
      const [linked, plain] = await names(page).evaluate((line, long) => {
        line.querySelector("a")!.textContent = long;
        const lines = () => {
          const range = document.createRange();
          range.selectNodeContents(line);
          const tops = [...range.getClientRects()].map((r) =>
            Math.round(r.top),
          );
          return { tops: [...new Set(tops)], height: line.clientHeight };
        };
        const linked = lines();
        line.replaceChildren(line.textContent!);
        return [linked, lines()];
      }, LONG_NAME);
      expect(linked).toEqual(plain);
      await expectFitsAndPassesAxe(page);
    }
  });
});
