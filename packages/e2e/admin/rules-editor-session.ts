import type { Browser, BrowserContext, Page } from "@playwright/test";
import { standHttpCredentials } from "../lib/stand-http-credentials";
import {
  bootstrapRulesEditorAccount,
  type BootstrapResult,
} from "./admin-session";
import { ADMIN_ORIGIN, signInAsAdmin } from "./sign-in";

/**
 * The staff member of the course journeys (024, #4950): `platform_admin` with
 * `learning_rules_editor`, signed in on the admin host.
 *
 *  - On a stage slot it is the stage agent admin the runner hands over
 *    (`STAGE_AGENT_ADMIN`, `tools/staging/idp.mjs`), enrolled in TOTP already.
 *    No journey needs the IdP service token there.
 *  - On a local stand, where none of the three variables is set, a new account
 *    is made and granted the roles on the stand's IdP (`IDP_SERVICE_TOKEN`).
 */
const STAGE_VARS = [
  "E2E_STAGE_ADMIN_EMAIL",
  "DS_STAGE_AGENT_ADMIN_PASSWORD",
  "DS_STAGE_AGENT_ADMIN_TOTP_SECRET",
] as const;

type StageStaff = BootstrapResult & { totpSecret: string };

/** The stage agent admin of this run; `undefined` on a local stand; a partly set env is an error. */
export function stageStaff(
  env: Readonly<Record<string, string | undefined>> = process.env,
): StageStaff | undefined {
  const missing = STAGE_VARS.filter((name) => !env[name]);
  if (missing.length === STAGE_VARS.length) return undefined;
  if (missing.length > 0)
    throw new Error(
      `the stage agent admin is set in part: ${missing.join(", ")}`,
    );
  const [email, password, totpSecret] = STAGE_VARS.map((name) => env[name]!);
  return { email: email!, password: password!, totpSecret: totpSecret! };
}

/**
 * The signed-in state of the stage agent admin, kept for the worker: the account
 * has one code per 30 seconds and a slot leg runs its specs in one worker, so a
 * sign-in per spec would make each wait for the next code.
 */
let stageSession:
  Awaited<ReturnType<BrowserContext["storageState"]>> | undefined;

export interface RulesEditorSession {
  /** On the admin origin, signed in. Close `page.context()` when done. */
  page: Page;
  /** The accounts made for this session, for `deleteJourneyAccounts`; none on a slot. */
  emails: string[];
}

/** A new admin page of the course journeys' staff member. */
export async function openRulesEditor(
  browser: Browser,
): Promise<RulesEditorSession> {
  const stage = stageStaff();
  const httpCredentials = standHttpCredentials();
  // The admin session is bound to the browser's language: the same on every context.
  const open = (storageState?: typeof stageSession) =>
    browser.newContext({
      baseURL: ADMIN_ORIGIN,
      viewport: { width: 1280, height: 900 },
      locale: "ru-RU",
      ...(httpCredentials ? { httpCredentials } : {}),
      ...(storageState ? { storageState } : {}),
    });

  if (stage && stageSession) {
    const context = await open(stageSession);
    try {
      const page = await context.newPage();
      await page.goto("/events", { waitUntil: "domcontentloaded" });
      const live = await page.evaluate(
        async () =>
          (await fetch("/v1/admin/auth/session", { credentials: "include" }))
            .ok,
      );
      if (live) return { page, emails: [] };
    } catch (error) {
      await context.close();
      throw error;
    }
    // Ended by the server meanwhile: sign in again.
    stageSession = undefined;
    await context.close();
  }

  const context = await open();
  try {
    const page = await context.newPage();
    const account = stage ?? (await bootstrapRulesEditorAccount(ADMIN_ORIGIN));
    await signInAsAdmin(page, account);
    if (stage) stageSession = await context.storageState();
    return { page, emails: stage ? [] : [account.email] };
  } catch (error) {
    await context.close();
    throw error;
  }
}
