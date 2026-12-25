import { randomUUID } from "node:crypto";
import { expect, type BrowserContext, type Page } from "@playwright/test";
import { prepareCaptchaForJourney } from "../lib/captcha-stub.js";
import {
  captureResponse,
  type CapturedResponse,
} from "../lib/captured-response.js";
import { gatedPasswordLogin } from "../lib/gated-password-login.js";
import { privateAccess } from "../lib/host-sign-in.js";
import {
  captureAddressedMailCheckpoint,
  fetchRecoveryCode,
  mailpitUrlFor,
  nativeRecoveryMail,
  type AddressedMailCheckpoint,
} from "../lib/mailpit.js";
import {
  assertNoPrivateRegistrationAccess,
  differentVerificationCode,
  inputSecret,
  passwordCodeStepEvidence,
  registerOwnedCredentials,
  storefrontCallbackAcknowledgement,
  type OwnedCredentials,
} from "../lib/owned-registration.js";
import { waitForClientReady } from "../lib/page-ready.js";
import { assertSecureSession } from "../lib/secure-session.js";
import {
  hostCommand,
  isAuthCommandPath,
  signInHostApiPath,
} from "../lib/sign-in-host-api.js";
import { gotoStorefrontSignIn } from "../lib/storefront-entry-watch.js";
import { After, Given, Then, When } from "./support/auth-fixtures.js";

/*
 * 003 EARS-5 (amended): a correct password on an account whose e-mail is not
 * confirmed yet continues on the code step of EARS-42. Assertions project
 * credentials, codes and response bodies to booleans, like the sibling steps.
 */
interface UnfinishedRegistrant extends OwnedCredentials {
  contexts: BrowserContext[];
  /** The browser the person returns in; it never held the registration. */
  page: Page;
  posts: string[];
  before?: AddressedMailCheckpoint;
  submitted?: CapturedResponse;
  code?: string;
  priorCookie?: string | undefined;
}
const registrants = new WeakMap<Page, UnfinishedRegistrant>();
function registrant(key: Page): UnfinishedRegistrant {
  const state = registrants.get(key);
  if (!state) throw new Error("Owned unfinished registration was not prepared");
  return state;
}

const SESSION = "__Host-ds_session";
const codeField = (page: Page) =>
  page.locator('input[autocomplete="one-time-code"]');
const mailbox = (base: string) =>
  process.env.E2E_MAILPIT_URL ?? mailpitUrlFor(base);

async function submitPassword(
  state: UnfinishedRegistrant,
  base: string,
): Promise<CapturedResponse> {
  await gotoStorefrontSignIn(state.page, `${base}/login?returnTo=%2Faccount`);
  await waitForClientReady(state.page);
  await inputSecret(
    state.page.locator('input[autocomplete="username"]'),
    state.email,
  );
  await inputSecret(
    state.page.locator('input[autocomplete="current-password"]'),
    state.password,
  );
  // A password step that signs nobody in counts towards the login challenge.
  return gatedPasswordLogin(state.page, base, async () => {
    const pending = captureResponse(
      state.page,
      signInHostApiPath("/v1/auth/login"),
    );
    await state.page.getByTestId("password-login-submit").click();
    return pending;
  });
}

async function submitCode(
  state: UnfinishedRegistrant,
  code: string,
): Promise<CapturedResponse> {
  const pending = captureResponse(
    state.page,
    signInHostApiPath("/v1/auth/login/otp"),
  );
  await inputSecret(codeField(state.page), code);
  const answer = await pending;
  let submitted = false;
  try {
    const request = hostCommand(answer.response.request().postDataJSON());
    submitted =
      request.identifier === state.email &&
      request.channel === "email" &&
      request.code === code;
  } catch {
    /* Discard credential-bearing parser diagnostics. */
  }
  expect(submitted, "the code step submits the owned address and code").toBe(
    true,
  );
  return answer;
}

async function expectOwnAccount(
  state: UnfinishedRegistrant,
  answer: CapturedResponse,
  base: string,
): Promise<void> {
  expect({
    status: answer.response.status(),
    callback: storefrontCallbackAcknowledgement(answer.body, base),
  }).toEqual({ status: 200, callback: true });
  await state.page.waitForURL(
    (url) => url.origin === new URL(base).origin && url.pathname === "/account",
  );
  await waitForClientReady(state.page);
  await assertSecureSession(
    state.page,
    answer.response,
    base,
    state.priorCookie ? [state.priorCookie] : [],
  );
  state.priorCookie = (await state.page.context().cookies()).find(
    (cookie) => cookie.name === SESSION,
  )?.value;
  const own = await state.page.evaluate(async (email) => {
    const response = await fetch("/v1/me/profile", {
      credentials: "include",
      cache: "no-store",
    });
    const profile = await response.json().catch(() => ({}));
    return {
      status: response.status,
      sameEmail: profile.email === email,
      emailVerified: profile.emailVerified === true,
    };
  }, state.email);
  expect(own, "the owned account with its e-mail confirmed").toEqual({
    status: 200,
    sameEmail: true,
    emailVerified: true,
  });
}

async function signOut(page: Page): Promise<void> {
  const logout = await page.evaluate(
    async () =>
      (
        await fetch("/v1/auth/logout", {
          method: "POST",
          credentials: "include",
        })
      ).status,
  );
  expect(
    { logout, ...(await privateAccess(page)) },
    "owned session revoked",
  ).toEqual({ logout: 200, session: 401, profile: 401 });
}

Given(
  "a uniquely owned Academy registrant left before entering the registration code",
  async ({ page, browser, httpCredentials, world }) => {
    expect(world.host.id).toBe("academy");
    const newBrowser = async () => {
      const context = await browser.newContext({
        locale: "ru-RU",
        ...(httpCredentials ? { httpCredentials } : {}),
      });
      await prepareCaptchaForJourney(
        context,
        world.hostBaseUrl,
        process.env.BOT_PROTECTION_ENABLED === "false" ? false : undefined,
      );
      return context;
    };
    const registration = await newBrowser();
    const returning = await newBrowser();
    const state: UnfinishedRegistrant = {
      contexts: [registration, returning],
      page: await returning.newPage(),
      posts: [],
      email: `password-unconfirmed-5034-${randomUUID()}@example.test`,
      password: `Unconfirmed-${randomUUID()}-aA1!`,
    };
    registrants.set(page, state);
    await registerOwnedCredentials(
      await registration.newPage(),
      world.hostBaseUrl,
      state,
      "/account",
    );
    await registration.close();
    state.page.on("request", (request) => {
      const { pathname } = new URL(request.url());
      if (request.method() === "POST" && isAuthCommandPath(pathname))
        state.posts.push(pathname);
    });
  },
);

When(
  "that registrant returns in another browser and submits the registration password",
  async ({ page, world }) => {
    const state = registrant(page);
    state.before = await captureAddressedMailCheckpoint(
      nativeRecoveryMail(),
      mailbox(world.hostBaseUrl),
      state.email,
    );
    state.submitted = await submitPassword(state, world.hostBaseUrl);
  },
);

Then(
  "Academy opens its code step for that address, sends a fresh code and grants no private access",
  async ({ page, world }) => {
    const state = registrant(page);
    const submitted = state.submitted!;
    expect({
      status: submitted.response.status(),
      ...passwordCodeStepEvidence(
        submitted.response.request().postData() ?? "",
        submitted.body,
        state,
      ),
    }).toEqual({
      status: 200,
      credentialsMatch: true,
      acknowledgementMatches: true,
    });
    expect(new URL(state.page.url()).pathname).toBe("/login");
    await expect(
      state.page.getByRole("heading", { level: 1, name: "Проверьте почту" }),
    ).toBeVisible();
    expect(
      await state.page
        .locator("strong")
        .evaluateAll(
          (nodes, email) => nodes.some((node) => node.textContent === email),
          state.email,
        ),
      "the step names the owned address",
    ).toBe(true);
    await expect(codeField(state.page)).toHaveAttribute("maxlength", "6");
    await expect(state.page.getByTestId("password-login-form")).toHaveCount(0);
    await assertNoPrivateRegistrationAccess(
      state.page,
      (await submitted.response.headerValue("set-cookie")) ?? "",
      state,
    );
    state.code = await fetchRecoveryCode(
      nativeRecoveryMail(),
      mailbox(world.hostBaseUrl),
      state.email,
      state.before!,
      "register",
    );
    expect(
      /^\d{6}$/.test(state.code),
      "the delivered code has six digits",
    ).toBe(true);
  },
);

When(
  "that registrant enters a different six-digit code on that step",
  async ({ page }) => {
    const state = registrant(page);
    state.submitted = await submitCode(
      state,
      differentVerificationCode(state.code!),
    );
  },
);

Then(
  "the step stays with its generic refusal and empty cells and grants no private access",
  async ({ page }) => {
    const state = registrant(page);
    const refused = state.submitted!;
    expect(refused.response.status(), "the wrong code is refused").toBe(401);
    await expect(
      state.page.getByRole("alert").filter({
        hasText: "Код не подошёл. Проверьте его или запросите новый.",
      }),
    ).toBeVisible();
    await expect(codeField(state.page)).toHaveValue("");
    await expect(state.page.getByTestId("otp-verify")).toBeVisible();
    await assertNoPrivateRegistrationAccess(
      state.page,
      (await refused.response.headerValue("set-cookie")) ?? "",
      state,
    );
  },
);

When(
  "that registrant enters the delivered code on that step",
  async ({ page }) => {
    const state = registrant(page);
    state.submitted = await submitCode(state, state.code!);
  },
);

Then(
  "Academy opens that registrant's own account with its e-mail confirmed",
  async ({ page, world }) => {
    const state = registrant(page);
    await expectOwnAccount(state, state.submitted!, world.hostBaseUrl);
    expect(state.posts, "one password step and two code submissions").toEqual([
      signInHostApiPath("/v1/auth/login"),
      signInHostApiPath("/v1/auth/login/otp"),
      signInHostApiPath("/v1/auth/login/otp"),
    ]);
  },
);

Then(
  "after signing out the same password signs that registrant in without a code",
  async ({ page, world }) => {
    const state = registrant(page);
    await signOut(state.page);
    await expectOwnAccount(
      state,
      await submitPassword(state, world.hostBaseUrl),
      world.hostBaseUrl,
    );
  },
);

After("@login-password-unconfirmed", async ({ page }) => {
  const state = registrants.get(page);
  if (!state) return;
  try {
    const cookies = await state.page.context().cookies();
    if (cookies.some((cookie) => cookie.name === SESSION))
      await signOut(state.page);
  } finally {
    for (const context of state.contexts) await context.close();
    registrants.delete(page);
  }
});
