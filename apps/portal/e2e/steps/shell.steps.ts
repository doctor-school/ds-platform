import { HOSTS } from "@ds/e2e/hosts";
import { signInWithPassword } from "@ds/e2e/sign-in";
import { expect } from "@playwright/test";
import { Given, Then, When } from "../support/fixtures";
import {
  provisionDoctorCreds,
  provisionLoggedInDoctor,
} from "../support/doctor-session";
import {
  DISCOVERY_HEADING,
  DISCOVERY_HREF,
  MY_EVENTS_HREF,
  MY_EVENTS_LABEL,
  NAV_BROADCASTS,
  NAV_EXPERTS,
  NAV_PARTNERS,
  NAV_PROJECTS,
  setMyDisplayName,
  shellHeader,
  shellLogo,
  themeToggle,
} from "../support/shell";

/**
 * 008 shell-journey step definitions — the browser translation of the connected
 * shell arc (login → the discovery listing `/webinars` → shell nav → profile; guest
 * «Войти» on the same listing; mobile ≡ collapse). Driven on the live dev stand; the shared
 * Background step («the live dev stand is available», registration.steps.ts) gates
 * the whole feature on `LIVE_STAND` and is intentionally reused, not redefined.
 *
 * Every step title here is DISTINCT from the 004/005/006 journey steps —
 * playwright-bdd merges all step files into one registry, so a duplicated title is
 * an ambiguous-step error.
 */

const DOCTOR_NAME = "Иван Петров";
const DOCTOR_INITIALS = "ИП";

// ── Doctor logs in → lands on `/webinars` → shell nav → profile (EARS-1/2/6/7) ─

Given(
  "a registered doctor who is not yet signed in",
  async ({ page, context, world }) => {
    // Mint a real 003 account with KNOWN credentials + a saved display name (so the
    // avatar renders genuine initials), then drop the register auto-login session so
    // the next step drives a deliberate `/login` — the true post-login landing.
    const creds = await provisionDoctorCreds(page);
    world.email = creds.email;
    world.password = creds.password;
    await setMyDisplayName(page, DOCTOR_NAME);
    await context.clearCookies();
  },
);

When(
  "the doctor completes login via the feature-003 auth flow",
  async ({ page, world }) => {
    // The shared live sign-in walk: it waits for the login card to hydrate
    // before submitting (a pre-hydration click is a native `POST /login`).
    await signInWithPassword(page, HOSTS.academy, {
      email: world.email!,
      password: world.password!,
    });
  },
);

Then(
  "the doctor lands on the discovery front-door at {string}",
  async ({ page }, path: string) => {
    // EARS-7 as re-pointed by 013 EARS-15: with no valid return target the
    // post-login landing is the discovery listing — exactly `/webinars`.
    await page.waitForURL((url) => new URL(url).pathname === path);
    await expect(
      page.getByRole("heading", { name: DISCOVERY_HEADING }),
    ).toBeVisible();
  },
);

Then(
  "the persistent header shows the logo, the top-nav, a theme toggle, and the doctor's avatar icon",
  async ({ page }) => {
    // #1004: the login flow fires `refreshHeaderAuth()` before its soft
    // `router.push`, so the persistent header re-reads the session and shows the
    // avatar on THIS soft post-login landing — no hard reload. EARS-7 (the `/`
    // discovery landing) is already asserted; the avatar assertion below
    // auto-waits for the signaled re-read to resolve.
    const header = shellHeader(page);
    await expect(shellLogo(page)).toBeVisible();
    // The CONFIGURED academy nav is «Эфиры», «Проекты» (030 EARS-10) and «Эксперты» (031 EARS-17; the
    // doctor host adds «Моя лента», 017 EARS-1, #3674). For a SIGNED-IN academy doctor the canvas draws the
    // auth cluster's own «Мои события» → `/account/events` at the tail of that
    // same nav group (`design-source/ds-shell.dc.html` `user.links` line 209,
    // rendered line 33 — 008 EARS-5/EARS-11, restored by #2243). So assert the
    // names and hrefs the signed-in bar really carries, not a bare count.
    const nav = header.getByTestId("shell-nav-desktop");
    const broadcasts = nav.getByRole("link", { name: NAV_BROADCASTS });
    await expect(broadcasts).toBeVisible();
    await expect(broadcasts).toHaveAttribute("href", DISCOVERY_HREF);
    const myEvents = nav.getByRole("link", { name: MY_EVENTS_LABEL });
    await expect(myEvents).toBeVisible();
    await expect(myEvents).toHaveAttribute("href", MY_EVENTS_HREF);
    // …and exactly those, in the canvas order «Эфиры · Проекты · Эксперты · Партнёры · Мои события».
    await expect(nav.getByRole("link")).toHaveText([
      NAV_BROADCASTS,
      NAV_PROJECTS,
      NAV_EXPERTS,
      NAV_PARTNERS,
      MY_EVENTS_LABEL,
    ]);
    await expect(themeToggle(page)).toBeVisible();
    // EARS-5/6: the avatar is an icon showing the doctor's real initials.
    await expect(page.getByTestId("shell-avatar")).toHaveText(DOCTOR_INITIALS, {
      // Rendered text: the link also carries the `≡`-menu label (#3629).
      useInnerText: true,
    });
  },
);

When("the doctor activates «Эфиры» in the header nav", async ({ page }) => {
  await shellHeader(page)
    .getByTestId("shell-nav-desktop")
    .getByRole("link", { name: NAV_BROADCASTS })
    .click();
});

Then("the shell navigates to {string}", async ({ page }, path: string) => {
  await expect(page).toHaveURL(new RegExp(`${escapeRe(path)}$`));
});

When("the doctor activates the header avatar icon", async ({ page }) => {
  await page.getByTestId("shell-avatar").click();
});

Then(
  "the shell navigates to the profile {string}",
  async ({ page }, path: string) => {
    await expect(page).toHaveURL(new RegExp(`${escapeRe(path)}$`));
  },
);

// ── Guest sees «Войти» on the same `/webinars` listing (EARS-4/8) ──────────────

Given("a visitor with no authenticated session", async ({ context }) => {
  await context.clearCookies();
});

When("the visitor opens the discovery front-door", async ({ page }) => {
  // The listing's route is `/webinars` (008 «Amendment — 2026-08-17»: `/` is
  // the feature-013 Academy landing).
  await page.goto("/webinars", { waitUntil: "domcontentloaded" });
});

Then(
  "the discovery listing of upcoming broadcasts is shown",
  async ({ page }) => {
    await expect(
      page.getByRole("heading", { name: DISCOVERY_HEADING }),
    ).toBeVisible();
  },
);

Then(
  "the header shows a «Войти» button and no avatar and no «Выйти»",
  async ({ page }) => {
    await expect(page.getByTestId("shell-login")).toBeVisible();
    await expect(page.getByTestId("shell-avatar")).toHaveCount(0);
    await expect(shellHeader(page).getByText(/выйти/i)).toHaveCount(0);
  },
);

When("the visitor activates «Войти»", async ({ page }) => {
  await page.getByTestId("shell-login").click();
});

Then("the shell navigates to the login surface", async ({ page }) => {
  await expect(page).toHaveURL(/\/login(?:$|[?#])/);
});

// ── Mobile ≡ collapse (EARS-11/2) ─────────────────────────────────────────────

Given(
  "a doctor on an authenticated surface at a mobile viewport",
  async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    // A fresh 003 doctor (lands on /account), then a hard load of the authenticated
    // events surface so the header reads the session and renders the doctor branch
    // at the mobile breakpoint — and so the ≡ selection is a REAL navigation away
    // from the current route rather than a same-route no-op.
    await provisionLoggedInDoctor(page);
    await page.goto("/account/events", { waitUntil: "domcontentloaded" });
  },
);

When("the doctor opens the header ≡ navigation", async ({ page }) => {
  // The desktop nav is collapsed at ≤900px; the ≡ disclosure takes its place.
  await expect(page.getByTestId("shell-nav-desktop")).toBeHidden();
  await shellHeader(page)
    .getByTestId("shell-mobile-menu")
    .locator("summary")
    .click();
});

Then(
  "the ≡ dropdown carries the same nav items as the desktop bar",
  async ({ page }) => {
    // ONE host config value feeds both lists, so they cannot drift apart: the
    // configured «Эфиры», «Проекты», «Эксперты» and «Партнёры» plus the signed-in auth
    // link «Мои события» the canvas draws as a ≡ row (canvas line 50, 008
    // EARS-11/#2243) — the same items the desktop bar shows to this doctor.
    const mobileNav = page.getByTestId("shell-nav-mobile");
    await expect(mobileNav).toBeVisible();
    const broadcasts = mobileNav.getByRole("link", { name: NAV_BROADCASTS });
    await expect(broadcasts).toBeVisible();
    await expect(broadcasts).toHaveAttribute("href", DISCOVERY_HREF);
    const myEvents = mobileNav.getByRole("link", { name: MY_EVENTS_LABEL });
    await expect(myEvents).toBeVisible();
    await expect(myEvents).toHaveAttribute("href", MY_EVENTS_HREF);
    await expect(mobileNav.getByRole("link")).toHaveText([
      NAV_BROADCASTS,
      NAV_PROJECTS,
      NAV_EXPERTS,
      NAV_PARTNERS,
      MY_EVENTS_LABEL,
    ]);
  },
);

Then(
  "selecting «Эфиры» in the ≡ dropdown navigates to {string}",
  async ({ page }, path: string) => {
    // EARS-11 preserves every target's resolution (EARS-2).
    await page
      .getByTestId("shell-nav-mobile")
      .getByRole("link", { name: NAV_BROADCASTS })
      .click();
    await expect(page).toHaveURL(new RegExp(`${escapeRe(path)}(?:$|[?#])`));
  },
);

/** Regex-escape a literal pathname for a `toHaveURL` suffix match. */
function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
