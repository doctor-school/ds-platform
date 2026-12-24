import { test, expect } from "@playwright/test";
import { LIVE_STAND, provisionLoggedInDoctor } from "../support/doctor-session";
import {
  shellHeader,
  shellLogo,
  DISCOVERY_HREF,
  EXPERTS_HREF,
  PARTNERS_HREF,
  NAV_BROADCASTS,
  NAV_EXPERTS,
  NAV_PARTNERS,
  NAV_PROJECTS,
  PROJECTS_HREF,
} from "../support/shell";

/**
 * 008 EARS-2 — every chrome navigation target resolves to a SHIPPED surface: the
 * logo and «Эфиры» both reach `/webinars`, the discovery front-door, «Проекты»
 * reaches the 030 catalog `/projects` and «Эксперты» the 031 one `/experts`. No inert or deferred target
 * («Школы» is Retired, EARS-10).
 *
 * The CONFIGURED Academy nav is «Эфиры», «Проекты» (030 EARS-10) and
 * «Эксперты» (031 EARS-17).
 * The signed-in doctor's «Мои события» → `/account/events` is NOT a config nav
 * item — it is the auth cluster's own link, drawn at the tail of the same nav
 * group (canvas `user.links` line 209, #2243) and owned by
 * `e2e/shell/doctor-header.spec.ts`; the guest assertions below therefore see
 * the configured three only.
 *
 * Two tiers: the href RESOLUTION is guest-checkable (only a running portal
 * needed); the driven navigation runs on the LIVE_STAND tier. Each `test.skip`s
 * cleanly when its env is absent.
 */

test.describe("008 EARS-2 header nav targets resolve to shipped surfaces (e2e)", () => {
  test.skip(!process.env.E2E_PORTAL_URL, "requires a live portal");

  test("008 EARS-2: the logo and top-nav items resolve to their shipped routes", async ({
    page,
    context,
  }) => {
    await context.clearCookies();
    await page.goto("/", { waitUntil: "domcontentloaded" });

    // Logo & «Эфиры» → the discovery front-door `/webinars` (`/` permanently
    // redirects there, so the chrome points at the canonical route).
    await expect(shellLogo(page)).toHaveAttribute("href", DISCOVERY_HREF);
    const nav = page.getByTestId("shell-nav-desktop");
    await expect(
      nav.getByRole("link", { name: NAV_BROADCASTS }),
    ).toHaveAttribute("href", DISCOVERY_HREF);
    // «Проекты» → the 030 catalog (030 EARS-10).
    await expect(nav.getByRole("link", { name: NAV_PROJECTS })).toHaveAttribute(
      "href",
      PROJECTS_HREF,
    );
    // «Эксперты» → the 031 catalogue (031 EARS-17).
    await expect(nav.getByRole("link", { name: NAV_EXPERTS })).toHaveAttribute(
      "href",
      EXPERTS_HREF,
    );
    // «Партнёры» → the 032 catalogue (032 EARS-25).
    await expect(nav.getByRole("link", { name: NAV_PARTNERS })).toHaveAttribute(
      "href",
      PARTNERS_HREF,
    );
    // For a GUEST the nav ships exactly what the host config declares — no
    // inert extras and no signed-in auth link (#2243).
    await expect(nav.getByRole("link")).toHaveText([
      NAV_BROADCASTS,
      NAV_PROJECTS,
      NAV_EXPERTS,
      NAV_PARTNERS,
    ]);
  });
});

test.describe("008 EARS-2 header nav drives navigation to the shipped surfaces (e2e)", () => {
  test.skip(!LIVE_STAND, "requires a live portal + real Zitadel + Mailpit");

  test("008 EARS-2: the logo and «Эфиры» both drive the doctor to the discovery front-door", async ({
    page,
  }) => {
    await provisionLoggedInDoctor(page);

    // From an authenticated surface, the logo returns to the front-door.
    await page.goto("/account/events", { waitUntil: "domcontentloaded" });
    await shellLogo(page).click();
    await expect(page).toHaveURL(
      new RegExp(`${escapeOrigin()}${DISCOVERY_HREF}(?:$|[?#])`),
    );

    // …and so does «Эфиры».
    await page.goto("/account/events", { waitUntil: "domcontentloaded" });
    await shellHeader(page)
      .getByTestId("shell-nav-desktop")
      .getByRole("link", { name: NAV_BROADCASTS })
      .click();
    await expect(page).toHaveURL(
      new RegExp(`${escapeOrigin()}${DISCOVERY_HREF}(?:$|[?#])`),
    );
  });
});

/** The portal origin, regex-escaped, so a URL match pins exactly one route. */
function escapeOrigin(): string {
  const base = process.env.E2E_PORTAL_URL ?? "http://localhost:3001";
  return base.replace(/\/$/, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
