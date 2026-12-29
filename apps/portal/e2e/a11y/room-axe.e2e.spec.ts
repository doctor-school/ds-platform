import { landOnPlayerPage } from "@ds/e2e/page-ready";
import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { MAIN_LANDMARK_RULES } from "@ds/e2e";
import { submitRegisterAndVerify } from "../support/doctor-session";
import { requireLiveStandEnv } from "../support/live-stand-env";

/**
 * 006 EARS-11 (#681, the decision-debt tracked out of #578 / PR #680) — repeatable
 * axe-core WCAG 2 A/AA scan of the REAL portal room route `/webinars/[slug]/room`
 * (spec `apps/docs/content/specs/features/006-webinar-room/`). It is the
 * portal-route twin of the `WebinarRoomLayout` showcase entry in the CI
 * `playwright-axe` BLOCK gate: the gate pins the DS primitive's geometry states,
 * while this spec scans the COMPOSED gated room a doctor actually reaches — the
 * 006 room header bar, the event context, the live chat aside, and the player
 * frame chrome — behind the real EARS-1 admission (authenticated ∧ registered ∧
 * live) on the seeded live room.
 *
 * SCOPE — the third-party provider EMBED SUBTREE (`room-player-rutube` /
 * `room-player-youtube`) is EXCLUDED: per EARS-9 the stream is a configured
 * provider FRAME only — the iframe's inner document is the provider's own
 * surface, outside the EARS-9 frame boundary and outside our remediation reach
 * (the same "not ours to fix here" rationale family as the sibling specs'
 * `.bg-header` exclusion of the 004 poster). The truthful stream-unavailable
 * state (`room-player-unavailable`) is OUR OWN surface and is NOT excluded.
 *
 * The 006 room-header band is now IN SCOPE: the two contrast findings this
 * scan surfaced on 2026-07-10 (the presence count `room-presence-count` and
 * the desktop exit-link label, formerly white `header-foreground` on
 * `bg-header` = 3.69:1) were remediated in #713 by deepening the shared
 * `header` band from blue.500 to blue.700 (white 8.14:1, AA in both themes) —
 * the text stays plain `header-foreground`, no plate, matching the canvas. The
 * same darker band also clears the on-header theme-toggle glyph. The
 * `.bg-header` exclude that tracked that debt is gone; the header is scanned
 * like the rest of the room composition.
 *
 * Dev-stand-gated like the sibling 005 scan: it provisions a real 003 doctor
 * (register + Mailpit OTP verify, auto-login) carrying a `returnTo` that also
 * completes the REAL 005 registration for the seeded live room, then enters the
 * room and scans. It is inert-green only on a BARE environment; a partially
 * exported env set fails loudly (#1871).
 *
 * ENV SET (#1871) — export ALL of these to run this scan; exporting SOME of them
 * fails loudly naming the missing ones (`../support/live-stand-env.ts`), while a
 * completely bare environment stays inert-green:
 *
 * | variable             | value on the dev stand                |
 * | -------------------- | ------------------------------------- |
 * | `E2E_PORTAL_URL`     | the running portal origin             |
 * | `IDP_ISSUER`         | the real Zitadel issuer               |
 * | `MAILPIT_URL`        | the Mailpit REST base (OTP sink)      |
 * | `E2E_ROOM_SLUG_LIVE` | `seed-005-live` (rutube provider)     |
 *
 * DOCTOR PROVISIONING: the scan SELF-SIGNS-UP a fresh doctor (register → Mailpit
 * OTP → auto-login). Zitadel/api throttles after ~4–5 signups per window (429) —
 * wait ~10 min between full runs rather than retrying into the throttle.
 *
 * BOTH THEMES (006 EARS-13, #702): the room header now ships the portal's theme
 * toggle — `.dark` on `<html>` is user-reachable on this very surface, so the
 * composed room is scanned in light AND dark (`THEMES` drives the matrix; the
 * scan applies the theme through the same class mechanism the toggle uses). A
 * dark render must introduce no new axe violations relative to light. The DS
 * primitive geometry is additionally covered (both themes) by the CI
 * `playwright-axe` gate via the showcase.
 *
 * STAND PRECONDITIONS (#1871) — beyond the variables above, the STAND itself must
 * be prepared; otherwise the tier fails against a CORRECT product render:
 *
 * - **Saved display name.** Any REUSED account (`E2E_DOCTOR_*` / `E2E_DOCTOR2_*`)
 *   must already have a display name saved. Without one, 006 EARS-14's JIT name
 *   prompt renders INSTEAD of the room composition and every in-room assertion
 *   fails. Specs that self-sign-up a fresh doctor satisfy that prompt inline
 *   instead, so this applies only to the exported reusable pair.
 * - **Raised rate-limit ceilings.** Boot the api with
 *   `RATE_LIMIT_PER_USER_15MIN=1000`, `RATE_LIMIT_PER_IP_15MIN=2000` and
 *   `RATE_LIMIT_PER_ASN_1H=5000`. The 003 EARS-13 defaults (10 per user per
 *   15 min, 20 per IP) are an order of magnitude below the ~25 real logins one
 *   serial run of this tier drives from a single IP: at the defaults the suite
 *   hard-429s mid-run and every login-based test dies on `waitForURL`. These
 *   ceilings are env-overridable BY DESIGN for exactly this window (#1076,
 *   `apps/api/src/auth/rate-limit/rate-limit.types.ts`).
 */
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];
const THEMES = ["light", "dark"] as const;
const SLUG = process.env.E2E_ROOM_SLUG_LIVE ?? "seed-005-live";

async function scan(page: Page, theme: (typeof THEMES)[number]) {
  await page.locator("main, body").first().waitFor({ state: "visible" });
  // Apply the theme under scan via the SAME mechanism the room-header toggle
  // uses — the `.dark` class on `<html>` (006 EARS-12/13, the DS token scope) —
  // then let colour TRANSITIONS settle: DS interactive primitives carry
  // `transition-all`/`transition-colors`, and an immediate post-toggle analyze
  // reads MID-TRANSITION computed colours (a phantom contrast failure).
  await page.evaluate(
    (dark) => document.documentElement.classList.toggle("dark", dark),
    theme === "dark",
  );
  await page.waitForTimeout(400);
  const results = await new AxeBuilder({ page })
    .options({ rules: MAIN_LANDMARK_RULES })
    .withTags(WCAG_TAGS)
    // The provider embed subtree is outside the EARS-9 frame boundary — see the
    // scope note above. `room-player-unavailable` (ours) stays in scope.
    .exclude('[data-testid="room-player-rutube"]')
    .exclude('[data-testid="room-player-youtube"]')
    .analyze();
  const summary = results.violations.map((v) => ({
    id: v.id,
    impact: v.impact,
    help: v.help,
    nodes: v.nodes.map((n) => n.target).flat(),
  }));
  expect(summary, `axe violations on ${page.url()} (${theme})`).toEqual([]);
}

test.describe.configure({ mode: "serial" });

requireLiveStandEnv([
  "E2E_PORTAL_URL",
  "IDP_ISSUER",
  "MAILPIT_URL",
  "E2E_ROOM_SLUG_LIVE",
]);

test.describe("006 EARS-11 axe-core a11y scan of the portal room route", () => {
  test("the gated live room composition passes WCAG 2 A/AA (both themes)", async ({
    page,
  }) => {
    // Provision a doctor REGISTERED for the seeded live room by riding the
    // guest-through-auth returnTo path (real 003 register→verify→auto-login +
    // real 005 registration), then enter the room through the real EARS-1 gate.
    await page.goto(
      `/register?returnTo=${encodeURIComponent(`/webinars/${SLUG}`)}`,
      { waitUntil: "domcontentloaded" },
    );
    await submitRegisterAndVerify(page);
    await landOnPlayerPage(page, new RegExp(`/webinars/${SLUG}(?:$|[?#])`));
    // A LIVE registered event renders the room-entry CTA «Войти в эфир», NOT the
    // «Вы записаны» statement — key off the card's locale-agnostic policy
    // attribute (#1871).
    await expect(page.getByTestId("event-signup-card")).toHaveAttribute(
      "data-cta-action",
      "enter-room",
    );

    await page.goto(`/webinars/${SLUG}/room`, {
      waitUntil: "domcontentloaded",
    });
    // The gate admits → the room url holds (no redirect). Since 006 EARS-14
    // (#803) a fresh doctor carries NO display name, so the server page renders
    // the just-in-time «Имя и фамилия» prompt INSTEAD of the room — complete it
    // the way `room-display-name.spec.ts` does, then the refreshed server page
    // composes the full room: context + chat aside + the rutube provider frame
    // (seed-005-live is the rutube-provider room).
    await landOnPlayerPage(page, new RegExp(`/webinars/${SLUG}/room$`));
    await expect(page.getByTestId("display-name-prompt")).toBeVisible();
    await page.getByTestId("display-name-input").fill("Тест Врачов");
    await page.getByTestId("display-name-submit").click();
    // Desktop Chrome (the only project in playwright.axe.config.ts): since #1123
    // `WebinarRoomLayout` mounts the one-line `room-context-strip` on desktop and
    // the `room-context` block only inside the mobile «О эфире» tab — asserting
    // the latter here failed the precondition before any axe scan ran.
    await expect(page.getByTestId("room-context-strip")).toBeVisible();
    await expect(page.getByTestId("room-chat").first()).toBeVisible();
    await expect(page.getByTestId("room-player-rutube")).toBeVisible();

    for (const theme of THEMES) await scan(page, theme);
  });
});
