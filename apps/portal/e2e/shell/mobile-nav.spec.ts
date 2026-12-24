import { test, expect } from "@playwright/test";
import {
  shellHeader,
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
 * 008 EARS-11 — at the mobile breakpoint (the canvas `≤900px`) the top-nav
 * collapses into a `≡` dropdown carrying the SAME items the desktop bar shows,
 * and every nav target still resolves (EARS-2). Driven at a 375px viewport
 * against the shipped header's native `<details>` dropdown.
 *
 * On the Academy that shared list is «Эфиры», «Проекты» (030 EARS-10) and
 * «Эксперты» (031 EARS-17), and
 * the dropdown's contract is «exactly what the host config declares». The signed-in doctor additionally gets the auth link «Мои
 * события» as a ≡ row (#2243) — driven by `shell/doctor-header.spec.ts`. The doctor-side collapse is owned by the shell journey.
 *
 * Public-surface tier: only a running portal is needed (`E2E_PORTAL_URL`). The
 * guest drive proves target resolution end-to-end. `test.skip`s cleanly on a bare
 * CI run.
 */

test.describe("008 EARS-11 mobile nav collapses into a ≡ dropdown (e2e)", () => {
  test.skip(!process.env.E2E_PORTAL_URL, "requires a live portal");

  test.use({ viewport: { width: 375, height: 800 } });

  test("008 EARS-11: at ≤900px the top-nav collapses into a ≡ dropdown carrying the configured nav items, targets resolving", async ({
    page,
    context,
  }) => {
    await context.clearCookies();
    await page.goto("/", { waitUntil: "domcontentloaded" });

    // The desktop nav is collapsed; the mobile `≡` disclosure takes its place.
    await expect(page.getByTestId("shell-nav-desktop")).toBeHidden();
    const menu = shellHeader(page).getByTestId("shell-mobile-menu");
    await expect(menu).toBeVisible();

    // Open the ≡ dropdown and confirm it carries the same nav items + targets.
    await menu.locator("summary").click();
    const mobileNav = page.getByTestId("shell-nav-mobile");
    await expect(mobileNav).toBeVisible();
    // The SAME configured targets as the desktop nav — one host config value
    // feeds both, so the two lists cannot drift apart. On the Academy that list
    // is «Эфиры», «Проекты», «Эксперты» and «Партнёры»; this drive is a GUEST, so the
    // signed-in auth link «Мои события» (#2243) is absent by design.
    await expect(mobileNav.getByRole("link")).toHaveText([
      NAV_BROADCASTS,
      NAV_PROJECTS,
      NAV_EXPERTS,
      NAV_PARTNERS,
    ]);
    const broadcasts = mobileNav.getByRole("link", { name: NAV_BROADCASTS });
    await expect(broadcasts).toHaveAttribute("href", DISCOVERY_HREF);
    await expect(
      mobileNav.getByRole("link", { name: NAV_PROJECTS }),
    ).toHaveAttribute("href", PROJECTS_HREF);
    await expect(
      mobileNav.getByRole("link", { name: NAV_EXPERTS }),
    ).toHaveAttribute("href", EXPERTS_HREF);
    await expect(
      mobileNav.getByRole("link", { name: NAV_PARTNERS }),
    ).toHaveAttribute("href", PARTNERS_HREF);

    // It closes again — a native `<details>`, trapping nothing.
    await menu.locator("summary").click();
    await expect(mobileNav).toBeHidden();

    // …and the target really navigates.
    await menu.locator("summary").click();
    await mobileNav.getByRole("link", { name: NAV_BROADCASTS }).click();
    await expect(page).toHaveURL(new RegExp(`${DISCOVERY_HREF}(?:$|[?#])`));
  });
});
