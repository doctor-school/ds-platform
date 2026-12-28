import { test, expect, type Page } from "@playwright/test";

import {
  authRequestId,
  doorPath,
  formPostFields,
  fulfillHostRedirect,
  HOST_ORIGIN,
  hostRoute,
  isIdpCallback,
} from "./support/sign-in-door";

/**
 * #1933 — the doctor storefront sign-in route as a CHROMELESS auth frame.
 *
 * The 017 shell guest cluster has pointed at `/login` since 017 shipped and the
 * route did not exist, so every signed-out visitor who pressed «Войти» met a
 * 404. This is the browser tier of the fix, and the only tier that can prove
 * what the Vitest projections cannot: that the shared `@ds/design-system/blocks`
 * `<LoginCard>` actually renders inside the doctor `(auth)` frame — no
 * storefront header, navigation or footer from ANY layer — at both the mobile
 * and desktop widths, that the sign-up door beside it leads to `/register` with
 * the arrival context intact, and that a rejected credential surfaces the
 * BLOCK's own error element rather than a doctor-local re-implementation of one.
 *
 * #3172 — the storefront's `/login` is a 303 entry now; the door renders on the
 * sign-in host from the entry hand-over (`support/sign-in-entry-api.mjs`
 * answers the render, with the EARS-71 intent the storefront entry would have
 * recorded), and every form command posts to the host API
 * (`/v1/sign-in-host/…`). What the storefront entry records from its own query
 * (`?method=`, `?handoff=`, `?returnTo=`) is pinned on the doctor tier
 * (`apps/doctor/e2e/storefront-entry.spec.ts`).
 *
 * Backend-free tier (`playwright.ci.config.ts`). The rejected-credential case
 * fulfills the host's password step with a real 401 at the network edge — a genuinely unreachable api would take
 * the `authErrorMessage` UNAVAILABLE branch instead, which is a different
 * outcome from the one under test.
 */

/** The RU generic the host maps a rejected credential to (`@ds/auth-flow/errors`). */
const WRONG_PASSWORD_COPY =
  "Не удалось войти. Проверьте данные и попробуйте снова.";

/** The RU generic the host maps a refused sign-in code to (`@ds/auth-flow/errors`). */
const WRONG_CODE_COPY = "Код не подошёл. Проверьте его или запросите новый.";

const MOBILE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 900 };

/** The plain door, and the door an intent-carrying entry hands over. */
const LOGIN = doorPath("doctor", "login");
const LOGIN_CODE = doorPath("doctor", "login", { code: true });
const LOGIN_HANDOFF = doorPath("doctor", "login", {
  code: true,
  handoff: true,
});
const KNOWN = "prp-pri-gonartroze";
const exactly = (path: string) => new RegExp(`${path.replace(/[?]/g, "\\?")}$`);
const LOGIN_CODE_URL = exactly(LOGIN_CODE);
const LOGIN_HANDOFF_URL = exactly(LOGIN_HANDOFF);

/** The block's own password form, reached through the ids it publishes. */
function passwordForm(page: Page) {
  return page.getByTestId("password-login-form");
}

for (const [label, viewport] of [
  ["mobile 390", MOBILE],
  ["desktop 1280", DESKTOP],
] as const) {
  test(`017 #1933: /login renders the shared LoginCard in the chromeless frame (${label})`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await page.goto(LOGIN);

    // The card is the SHARED block, identified by the ids it owns — a
    // doctor-local copy of the markup would not carry them.
    await expect(passwordForm(page)).toBeVisible();
    await expect(page.getByTestId("password-login-submit")).toBeVisible();
    await expect(page.getByTestId("login-method-password")).toBeVisible();
    await expect(page.getByTestId("login-method-otp")).toBeVisible();
    await expect(page.getByTestId("login-screen")).toBeVisible();

    // Chromeless, from every layer — the same contract 021 EARS-1.4 pins on the
    // sibling `/register` door: one screen, one CTA, no way to wander off it.
    await expect(page.locator("header")).toHaveCount(0);
    await expect(page.locator("footer")).toHaveCount(0);
    await expect(page.locator("nav")).toHaveCount(0);
    await expect(page.getByTestId("storefront-header")).toHaveCount(0);
    await expect(page.getByTestId("storefront-footer")).toHaveCount(0);

    // Exactly one non-empty h1: the block owns the heading, so a host that also
    // rendered one would double it (the defect this pins).
    const h1 = page.locator("h1");
    await expect(h1, "h1 count on /login").toHaveCount(1);
    await expect(h1, "h1 text on /login").not.toHaveText(/^\s*$/);
  });
}

test("017 #1933: the sign-up door leads to /register", async ({ page }) => {
  await page.goto(LOGIN);

  // On the host the door hop stays on the same auth request.
  const register = page.getByRole("link", { name: "Создать аккаунт" });
  await expect(register).toHaveAttribute(
    "href",
    `/register?authRequest=${authRequestId("doctor", "login")}`,
  );
  await register.click();
  await expect(page).toHaveURL(
    new RegExp(`/register\\?authRequest=${authRequestId("doctor", "login")}$`),
  );
  await expect(page.getByTestId("register-email")).toBeVisible();
});

test("017 #1933: the sign-up door carries the arrival context onward", async ({
  page,
}) => {
  // A legitimate in-app target must survive the hop into registration rather
  // than be dropped — otherwise a doctor sent to sign in from a gate loses
  // where they were going the moment they decide to register instead. On the
  // sign-in host the target is the auth request's own intent (EARS-71), so
  // the hop keeps the auth request, and the registration door it opens still
  // shows the эфир (this tier's double answers the event read).
  const id = authRequestId("doctor", "login", { eventTarget: KNOWN });
  await page.goto(doorPath("doctor", "login", { eventTarget: KNOWN }));

  const register = page.getByRole("link", { name: "Создать аккаунт" });
  await expect(register).toHaveAttribute(
    "href",
    new RegExp(`^/register\\?authRequest=${id}(&|$)`),
  );
  await register.click();
  await expect(page.getByTestId("register-email")).toBeVisible();
  await expect(page.locator("[data-webinar-card]:visible")).toContainText(
    "PRP при гонартрозе",
  );
});

// 003 EARS-43 — the congress-site entry `/login?method=code` opens the card on
// «По коду» with no tab click; the carried returnTo still rides onward exactly
// as without the param. An unknown value, or none, keeps «Пароль». Backend-free:
// the preselection is decided by the mount from the URL alone.
test("003 EARS-43: /login?method=code&returnTo=/account/congress opens on «По коду»", async ({
  page,
}) => {
  // The storefront entry records `method=code` as the intent and the account
  // target as the transaction's return path (doctor tier); the host renders
  // the intent.
  await page.goto(LOGIN_CODE);

  await expect(page.getByTestId("login-method-otp")).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.getByTestId("otp-identifier")).toBeVisible();
  // A preselection, not a lock: «Пароль» stays offered.
  await expect(page.getByTestId("login-method-password")).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Создать аккаунт" }),
  ).toHaveAttribute(
    "href",
    `/register?authRequest=${authRequestId("doctor", "login", { code: true })}`,
  );
});

for (const query of ["", "?method=bogus"]) {
  test(`003 EARS-43: /login${query} keeps «Пароль» preselected`, async ({
    page,
  }) => {
    // The host reads the intent from the entry answer only: a browser-sent
    // `method` is dropped (the storefront entry records no intent for an
    // unknown value — doctor tier).
    await page.goto(`${LOGIN}${query.replace("?", "&")}`);

    await expect(page.getByTestId("login-method-password")).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(passwordForm(page)).toBeVisible();
  });
}

// 003 EARS-44 — the Congress «Войти в кабинет» hand-off. Backend-free: the
// redemption is fulfilled at the network edge with the endpoint's own two
// bodies; the live journey (a real reference from a real sign-up, the mailed
// code, the cabinet) rides `login-handoff-live.spec.ts`.
const HANDOFF_REF = "Ab-_0123456789abcdefghijklmnopqrstuvwxyzABC";

test("003 EARS-44: /login?method=code&handoff=<ref> opens the code step for the returned address and strips the reference", async ({
  page,
}) => {
  // #3172 — the reference is held server-side by the auth request (the
  // storefront entry spent it into the intent, doctor tier); the host door
  // redeems it with the form binding alone and never names it.
  const redeemed: unknown[] = [];
  await page.route(hostRoute("/v1/auth/login/otp/handoff"), async (route) => {
    redeemed.push(route.request().postDataJSON());
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ status: "otp_sent", identifier: "doc@clinic.ru" }),
    });
  });

  const response = await page.goto(LOGIN_HANDOFF);

  // Leak control: no request leaving the page carries the reference as Referer.
  expect(response?.headers()["referrer-policy"]).toBe("no-referrer");
  await expect(page.getByTestId("otp-verify")).toBeVisible();
  await expect(page.getByText("Проверьте почту")).toBeVisible();
  await expect(page.getByText("doc@clinic.ru")).toBeVisible();
  // The address bar never carries a reference on the host.
  await expect(page).toHaveURL(LOGIN_HANDOFF_URL);
  expect(page.url()).not.toContain(HANDOFF_REF);
  expect(redeemed).toEqual([
    formPostFields("doctor", "login", { code: true, handoff: true }),
  ]);
});

test("003 EARS-44: a refused reference falls back silently to «По коду» with an empty field", async ({
  page,
}) => {
  await page.route(hostRoute("/v1/auth/login/otp/handoff"), (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ status: "handoff_refused" }),
    }),
  );

  await page.goto(LOGIN_HANDOFF);

  await expect(page).toHaveURL(LOGIN_HANDOFF_URL);
  await expect(page.getByTestId("login-method-otp")).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.getByTestId("otp-identifier")).toHaveValue("");
  await expect(page.getByTestId("otp-verify")).toHaveCount(0);
});

test("003 EARS-44: a malformed reference is never sent and still leaves the address bar", async ({
  page,
}) => {
  let calls = 0;
  await page.route(hostRoute("/v1/auth/login/otp/handoff"), (route) => {
    calls += 1;
    return route.abort();
  });

  // The storefront entry drops a malformed reference: its intent is the plain
  // code method (doctor tier), so the host door it hands over to sends no
  // redemption, and the address bar never carried one.
  await page.goto(LOGIN_CODE);

  await expect(page).toHaveURL(LOGIN_CODE_URL);
  await expect(page.getByTestId("otp-identifier")).toHaveValue("");
  expect(calls).toBe(0);
});

test("017 #1933: a rejected credential renders the block's own error", async ({
  page,
}) => {
  await page.route(hostRoute("/v1/auth/login"), (route) =>
    route.fulfill({
      status: 401,
      contentType: "application/json",
      body: JSON.stringify({ statusCode: 401, message: "Unauthorized" }),
    }),
  );

  await page.goto(LOGIN);

  const form = passwordForm(page);
  await form
    .getByLabel("Электронная почта или телефон")
    .fill("doctor@clinic.ru");
  await form.getByLabel("Пароль", { exact: true }).fill("wrong-password-123");
  await page.getByTestId("password-login-submit").click();

  // `role="alert"` is the design system's `<FormError>` — the assertion is that
  // the message arrives through the BLOCK, carrying the host's RU mapping.
  // #2027: an OPERATION-level failure is about the whole screen, so the canvas
  // (`design-source/auth.dc.html:56-61`) states it in `AuthCard.errorBanner` —
  // above the card title, and therefore OUTSIDE the password `<form>`. Scoped to
  // the block's own screen root, so a doctor-local re-implementation of the
  // element would still not satisfy it.
  const alert = page
    .getByTestId("login-screen")
    .getByRole("alert")
    .filter({ hasText: WRONG_PASSWORD_COPY });
  await expect(alert).toBeVisible();

  // Still on the door: a failed sign-in must not navigate anywhere.
  await expect(page).toHaveURL(exactly(LOGIN));
});

/**
 * 003 EARS-5 — a correct password on an account whose e-mail is not confirmed
 * yet: the host answers `otp_sent` and the door continues on the e-mail code
 * step of EARS-42 without navigating. The answers are fulfilled at the network
 * edge; the journey against the real backend is `@login-password-unconfirmed`.
 */
test("003 EARS-5: a password step answered with otp_sent continues on the e-mail code step", async ({
  page,
}) => {
  await page.setViewportSize(MOBILE);
  await page.route(hostRoute("/v1/auth/login"), (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        status: "otp_sent",
        identifier: "doctor@clinic.ru",
      }),
    }),
  );
  const codes: unknown[] = [];
  await page.route(hostRoute("/v1/auth/login/otp"), async (route) => {
    codes.push(route.request().postDataJSON());
    await fulfillHostRedirect(route);
  });

  await page.goto(LOGIN);
  const form = passwordForm(page);
  await form
    .getByLabel("Электронная почта или телефон")
    .fill("doctor@clinic.ru");
  await form.getByLabel("Пароль", { exact: true }).fill("correct-password-123");
  await page.getByTestId("password-login-submit").click();

  await expect(page.getByText("Проверьте почту")).toBeVisible();
  await expect(
    page.getByText("doctor@clinic.ru", { exact: true }),
  ).toBeVisible();
  await expect(page).toHaveURL(exactly(LOGIN));

  // Leaving the step returns to the password form, the identifier kept.
  await page.getByTestId("otp-change-method").click();
  await expect(form.getByLabel("Электронная почта или телефон")).toHaveValue(
    "doctor@clinic.ru",
  );
  await expect(form.getByLabel("Пароль", { exact: true })).toHaveValue("");

  await form.getByLabel("Пароль", { exact: true }).fill("correct-password-123");
  await page.getByTestId("password-login-submit").click();
  const cells = page.locator('input[autocomplete="one-time-code"]');
  await expect(cells).toBeFocused();
  await page.keyboard.type("482913");
  await page.waitForURL(isIdpCallback, { waitUntil: "commit" });
  expect(codes).toEqual([
    expect.objectContaining({
      identifier: "doctor@clinic.ru",
      channel: "email",
      code: "482913",
    }),
  ]);
});

/**
 * #2411 — the storefront signs in over the SAME channels as the Academy.
 *
 * The code step offers the SMS channel, a typed phone passes the identifier box
 * and the request the door sends is the Academy's own: `POST
 * /v1/auth/login/otp/request` with `channel: "sms"` (the one host-agnostic api
 * route both storefronts proxy to). The api answer is fulfilled at the network
 * edge with the route's real 200 body — this tier boots no api.
 */
test("003 EARS-7: a phone reaches the sign-in code step, as on the Academy", async ({
  page,
}) => {
  const sent: unknown[] = [];
  await page.route(hostRoute("/v1/auth/login/otp/request"), async (route) => {
    sent.push(route.request().postDataJSON());
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ status: "otp_sent" }),
    });
  });

  await page.goto(LOGIN);
  await page.getByTestId("login-method-otp").click();
  await page.getByTestId("otp-channel-sms").click();
  const id = page.getByTestId("otp-identifier");
  await id.fill("+79991234567");
  await expect(id).toHaveValue("+79991234567");
  await page.getByTestId("otp-send").click();

  await expect(page.getByTestId("otp-verify")).toBeVisible();
  expect(sent).toEqual([
    expect.objectContaining({ identifier: "+79991234567", channel: "sms" }),
  ]);
});

/**
 * #2881 — a typed code reaches the server once. The shared code step drew the
 * refusal but kept the six digits in the cells, so the re-enabled confirm
 * button sent the same refused code again (#1331 drive: two `verify 400`).
 * The refusal is fulfilled at the network edge with the api's real 400 body.
 */
test("003 EARS-22: a refused sign-in code empties the cells and is never sent again", async ({
  page,
}) => {
  await page.setViewportSize(MOBILE);
  await page.route(hostRoute("/v1/auth/login/otp/request"), (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ status: "otp_sent" }),
    }),
  );
  const verified: unknown[] = [];
  await page.route(hostRoute("/v1/auth/login/otp"), async (route) => {
    verified.push(route.request().postDataJSON());
    await route.fulfill({
      status: 400,
      contentType: "application/json",
      body: JSON.stringify({ statusCode: 400, message: "Bad Request" }),
    });
  });

  await page.goto(LOGIN);
  await page.getByTestId("login-method-otp").click();
  await page.getByTestId("otp-identifier").fill("doctor@clinic.ru");
  await page.getByTestId("otp-send").click();
  await expect(page.getByTestId("otp-verify")).toBeVisible();

  const cells = page.locator('input[autocomplete="one-time-code"]');
  await cells.click();
  await page.keyboard.type("482913");

  const refusal = page
    .getByTestId("login-screen")
    .getByRole("alert")
    .filter({ hasText: WRONG_CODE_COPY });
  await expect(refusal).toBeVisible();
  // The emptied cells draw no «enter the code» message beside the refusal.
  await expect(page.getByTestId("login-screen").getByRole("alert")).toHaveCount(
    1,
  );
  await expect(cells).toHaveValue("");
  await expect(cells).toBeFocused();
  expect(verified).toEqual([expect.objectContaining({ code: "482913" })]);

  // The confirm button and Enter no longer hold the refused code: no second
  // verify request leaves the page within a generous window.
  const resent = page
    .waitForRequest(
      (request) => request.url().endsWith("/v1/sign-in-host/login/otp"),
      {
        timeout: 2_000,
      },
    )
    .then(
      () => true,
      () => false,
    );
  await page.getByTestId("otp-verify").click();
  await page.keyboard.press("Enter");
  expect(await resent, "the refused code is not sent again").toBe(false);
  await expect(refusal).toBeVisible();
  expect(verified).toHaveLength(1);
  await expect(page).toHaveURL(exactly(LOGIN));
});

/**
 * #1955 — the wordmark on the auth door follows the THEME.
 *
 * Below the `layout:` breakpoint the brand panel is not rendered at all and the
 * form column carries the colour lockup instead (`@ds/auth-flow/shell`).
 * That lockup is the dark-ink `logo.svg`, and the storefront's dark theme paints
 * the page behind it near-black — so a doctor who had chosen dark met a wordmark
 * that had all but disappeared into the background. The fix renders BOTH assets
 * and lets the theme pick, which is what these cases pin: exactly one of the
 * pair is ever shown, and which one follows the `.dark` class the storefront's
 * own toggle sets (`lib/theme.ts`), not the operating system's preference.
 */
async function chooseDarkTheme(page: Page): Promise<void> {
  // #3172 — the storefront's stored choice reaches the sign-in host as the
  // shared `ds-theme` cookie (the host's theme carry-over, S3).
  await page
    .context()
    .addCookies([{ name: "ds-theme", value: "dark", url: HOST_ORIGIN }]);
}

test("017 #1955: the light auth wordmark shows on the light door, and only it", async ({
  page,
}) => {
  await page.setViewportSize(MOBILE);
  await page.goto(LOGIN);

  await expect(page.locator("html")).not.toHaveClass(/dark/);
  await expect(page.getByTestId("auth-wordmark")).toBeVisible();
  await expect(page.getByTestId("auth-wordmark-dark")).toBeHidden();
});

test("017 #1955: a remembered dark choice swaps in the light-ink wordmark, and only it", async ({
  page,
}) => {
  await page.setViewportSize(MOBILE);
  await chooseDarkTheme(page);
  await page.goto(LOGIN);

  // The theme is CLASS-based (the FOUC guard in the root layout applies the
  // stored choice before first paint), so the swap must key off `.dark` — a
  // `prefers-color-scheme` swap would ignore this doctor's explicit choice.
  await expect(page.locator("html")).toHaveClass(/dark/);
  await expect(page.getByTestId("auth-wordmark-dark")).toBeVisible();
  await expect(page.getByTestId("auth-wordmark")).toBeHidden();

  // One wordmark per viewport stays true (#237/#275) — the dark asset is a
  // SWAP, not a second mark added beside the first.
  await expect(page.locator("[data-testid^='auth-wordmark']")).toHaveCount(2);
  await expect(
    page.locator("[data-testid^='auth-wordmark']:visible"),
  ).toHaveCount(1);
});
