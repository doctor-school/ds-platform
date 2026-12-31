// tools/public-notes/stand-access.mjs — how `pnpm public-shot` gets past the stage
// gate and into a slot's admin (#4729).
//
// The gate (infra/deploy/compose/stg-infra/Caddyfile, #2210) accepts the basic-auth
// pair or the stand-wide cookie `ds_stage_gate`. The box holds only the pair's bcrypt
// hash, but it holds the cookie's value, so a workstation with ssh to the box needs no
// password: the base domain and the token are read through the staging tools' own box
// read (tools/staging/slot.mjs) and nothing else of stage.env leaves the box.
//
// The admin is entered as the dedicated agent admin (tools/staging/README.md → «Agent
// admin sign-in recipe»), never as the owner's golden admin. No secret reaches output,
// argv or an error text: ssh scripts go over stdin, secrets are typed through
// `evaluate` (Playwright quotes `fill()` values in its timeout logs), and a failed
// sign-in step is reported by its name only.

/* global document, Event, HTMLInputElement, location -- the in-page functions below run in the browser */

import { agentAdminCode, stageStaffFor } from "../staging/idp.mjs";
import {
  STAGE_ENV_FILE,
  assertBaseDomain,
  readBoxEnvKeys,
  requiredBaseDomain,
} from "../staging/slot.mjs";

export const GATE_COOKIE = "ds_stage_gate";
const GATE_KEYS = Object.freeze(["STAGE_BASE_DOMAIN", "STAGE_GATE_TOKEN"]);
/** `openssl rand -hex 32` (infra/deploy/stage.env.example); checked before it enters a header. */
const GATE_TOKEN_RE = /^[0-9a-f]{32,}$/i;

const EXPORT_WAY =
  "export STAGE_BASE_DOMAIN, E2E_HTTP_USER and E2E_HTTP_PASS (tools/staging/README.md)";
const SSH_WAY =
  "ssh access to the stage box (host `ds-stage-1` in your ssh config, or DS_STAGE_SSH)";

function refusal(message) {
  const err = new Error(`public-shot: ${message}`);
  err.exitCode = 2;
  return err;
}

/** The exported trio as a gate, or null when any of the three is missing. */
export function exportedGate(env) {
  if (!env.STAGE_BASE_DOMAIN || !env.E2E_HTTP_USER || !env.E2E_HTTP_PASS)
    return null;
  return {
    baseDomain: assertBaseDomain(env.STAGE_BASE_DOMAIN),
    httpCredentials: {
      username: env.E2E_HTTP_USER,
      password: env.E2E_HTTP_PASS,
    },
    token: null,
  };
}

/** The way through the stage gate: the exported trio when complete, else the box over ssh. */
export async function stageGate(env, readKeys = readBoxEnvKeys) {
  const exported = exportedGate(env);
  if (exported) return exported;
  let box;
  try {
    box = await readKeys(STAGE_ENV_FILE, GATE_KEYS);
  } catch (e) {
    throw refusal(
      `the stand's gate could not be read from the box (${e instanceof Error ? e.message : String(e)}). Two ways in: ${SSH_WAY}; or ${EXPORT_WAY}`,
    );
  }
  if (!GATE_TOKEN_RE.test(box.STAGE_GATE_TOKEN ?? ""))
    throw refusal(
      `${STAGE_ENV_FILE} on the box carries no usable STAGE_GATE_TOKEN (hex, infra/deploy/stage.env.example). The other way in: ${EXPORT_WAY}`,
    );
  return {
    baseDomain: requiredBaseDomain(box),
    httpCredentials: null,
    token: box.STAGE_GATE_TOKEN,
  };
}

/** The gate cookie exactly as the edge issues it: the stage base domain only, https only. */
export function gateCookie({ baseDomain, token }) {
  return {
    name: GATE_COOKIE,
    value: token,
    domain: `.${baseDomain}`,
    path: "/",
    secure: true,
    httpOnly: true,
    sameSite: "Lax",
  };
}

/** The password and TOTP secret of the slot's agent admin from its root-only file on the box. */
export async function readAgentAdmin(slot, readKeys = readBoxEnvKeys) {
  const { secretsPath, passwordEnvVar, totpEnvVar } = stageStaffFor(slot).admin;
  let secrets;
  try {
    secrets = await readKeys(secretsPath, [passwordEnvVar, totpEnvVar]);
  } catch (e) {
    throw refusal(
      `the agent admin's credentials could not be read from the box (${e instanceof Error ? e.message : String(e)}). An admin shot needs ${SSH_WAY}`,
    );
  }
  if (!secrets[passwordEnvVar] || !secrets[totpEnvVar])
    throw refusal(
      `${secretsPath} on the box is incomplete — run \`pnpm stage:slot reset-identities ${slot}\` first`,
    );
  return secrets;
}

// --- the admin sign-in ------------------------------------------------------------

const STEP_TIMEOUT_MS = 20_000;
/** A code with less left than this may expire on its way to the api. */
const MIN_CODE_SECONDS = 5;
/** The api refuses a replayed code (011 EARS-6), so a refusal waits for the next one. */
const CODE_ATTEMPTS = 3;

/** In the page: which sign-in screen is settled, or false while it is still moving. */
export function signInScreenInPage({ after }) {
  const shown = (sel) =>
    Boolean(document.querySelector(sel)?.getClientRects().length);
  const path = location.pathname;
  if (path === "/mfa/enroll") return "enroll";
  if (path === "/login") {
    if (shown('[data-testid="login-error"]')) return "refused";
    if (shown('[data-testid="login-outage"]')) return "outage";
    return after === "open" && shown("#email") ? "login" : false;
  }
  if (path === "/mfa/challenge") {
    if (shown('[data-testid="mfa-error"]')) return "refused";
    if (shown('[data-testid="mfa-outage"]')) return "outage";
    return after !== "code" && shown('[data-testid="mfa-challenge-form"] input')
      ? "challenge"
      : false;
  }
  return "in";
}

/** In the page: type a value the way React sees it, outside Playwright's call log. */
function typeInPage(element, text) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(
    element,
    text,
  );
  element.dispatchEvent(new Event("input", { bubbles: true }));
}

/** Sign the page in to a slot's admin as the agent admin. Never enrols a factor. */
export async function signInAgentAdmin(
  page,
  { stand, secrets, now = Date.now },
) {
  const account = stageStaffFor(stand.slot).admin;
  let phase = "opening the login page";
  const failed = (why) =>
    new Error(
      `public-shot: the agent admin sign-in on ${stand.label} failed while ${phase}${why ? `: ${why}` : ""}`,
    );
  // A Playwright error can quote page content and typed values, so only the step's
  // name leaves this function.
  const step = async (name, run) => {
    phase = name;
    try {
      return await run();
    } catch {
      throw failed();
    }
  };
  const screen = async (after) => {
    const handle = await page.waitForFunction(
      signInScreenInPage,
      { after },
      { timeout: STEP_TIMEOUT_MS },
    );
    return handle.jsonValue();
  };
  const type = (selector, value) =>
    page
      .locator(selector)
      .evaluate(typeInPage, value, { timeout: STEP_TIMEOUT_MS });

  // networkidle: the form is hydrated; before that a submit would be a native GET.
  const opened = await step("opening the login page", async () => {
    await page.goto("/login", { waitUntil: "networkidle" });
    return screen("open");
  });
  if (opened !== "login") throw failed(`unexpected screen «${opened}»`);
  if (new URL(page.url()).origin !== stand.origin)
    throw failed("the page left the slot's admin origin");
  const passed = await step("submitting the password", async () => {
    await type("#email", account.username);
    await type("#password", secrets[account.passwordEnvVar]);
    await page
      .locator('[data-testid="login-submit"]')
      .click({ timeout: STEP_TIMEOUT_MS });
    return screen("password");
  });
  if (passed !== "challenge")
    throw failed(
      passed === "enroll"
        ? "the account has no second factor — run `pnpm stage:slot reset-identities <slot>`"
        : `the admin answered «${passed}»`,
    );

  let answered;
  for (let attempt = 1; attempt <= CODE_ATTEMPTS; attempt += 1) {
    answered = await step("answering the code challenge", async () => {
      const { secondsLeft } = agentAdminCode(secrets, now(), account);
      if (attempt > 1 || secondsLeft < MIN_CODE_SECONDS)
        await page.waitForTimeout((secondsLeft + 1) * 1000);
      if (attempt > 1) {
        // A fresh screen, so the previous refusal is not read as this answer.
        await page.goto("/mfa/challenge", { waitUntil: "networkidle" });
        const again = await screen("open");
        if (again !== "challenge") return again;
      }
      // The sixth digit submits the form.
      await type(
        '[data-testid="mfa-challenge-form"] input',
        agentAdminCode(secrets, now(), account).code,
      );
      return screen("code");
    });
    if (answered !== "refused") break;
  }
  if (answered !== "in") throw failed(`the admin answered «${answered}»`);
}
