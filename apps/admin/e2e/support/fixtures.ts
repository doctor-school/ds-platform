import { test as base } from "playwright-bdd";
import { createBdd } from "playwright-bdd";
import { SESSION_COOKIE_NAME } from "@ds/e2e/admin-events";

/**
 * Scenario-scoped world for the admin BDD steps — carries the created event id
 * across the arc's steps and the acting session's email. Kept tiny so the
 * subagent's return contract stays clean (heavy payloads never leave the browser
 * context).
 */
export interface AdminWorld {
  eventId?: string;
  email?: string;
  provider: string;
  embedRef: string;
  /**
   * The 011 MFA journey's scenario state (`steps/mfa.steps.ts`). Optional
   * because the 007 scenarios never establish it — a scenario that submits a
   * code without having provisioned an operator first is a mis-wired feature
   * file, and the steps say so rather than resolving to a blank account.
   */
  mfa?: MfaWorld;
  /** The last raw admin-route probe made from the page (011 EARS-2). */
  probe?: { status: number; body: string };
  /** Names and address authored by the standalone Expert journey (012). */
  expert?: {
    familyName: string;
    givenName: string;
    patronymic: string;
    publicUrl?: string;
  };
  /** Project and Experts authored by the executable 012 curator journey. */
  projectRoster?: {
    projectUrl: string;
    curatorName: string;
    memberName: string;
  };
  /** One project↔Expert row authored and re-read from both Admin endpoints (012). */
  projectExpertReverseAuthoring?: {
    projectTitle: string;
    projectUrl: string;
    expertName: string;
    expertUrl: string;
    rowId?: string;
  };
  /** Retained row carried across the executable 012 relationship-restore journey. */
  projectRelationshipRestore?: {
    projectTitle: string;
    projectUrl: string;
    expertName: string;
    expertUrl: string;
    rowId?: string;
  };
  /**
   * The 007 EARS-14 list journey (`event-list/steps.ts`): the run marker every
   * seeded school carries, the seeded ids by seed key, and the address the
   * operator stood on before a reload.
   */
  eventList?: {
    marker: string;
    ids: Partial<Record<"htn" | "back" | "dm" | "af" | "migraine", string>>;
    addressBeforeReload?: string;
  };
  /**
   * The 007 EARS-15/16 lifecycle journey (`lifecycle-confirm/steps.ts`): every
   * lifecycle command POST the page sent, by command name, in order.
   */
  lifecycleConfirm?: { commands: string[] };
  /** The 051 journeys (`capabilities/steps.ts`): what the next step compares with. */
  capabilities?: {
    /** Every request the page sent since the typing began. */
    requests?: string[];
    related?: string;
    topic?: string;
    asked?: string;
  };
  /** Retired curator row refused while another Expert holds the seat (012). */
  projectCuratorRestoreConflict?: {
    projectTitle: string;
    projectUrl: string;
    retiredExpertName: string;
    retiredExpertUrl: string;
    incumbentExpertName: string;
    retiredRowId?: string;
  };
}

/** Scenario state for the 011 admin MFA journey. */
export interface MfaWorld {
  email: string;
  password: string;
  /** The secret the enrollment screen rendered — what the operator's app holds. */
  secret?: string;
  /** Login-form submissions this scenario performed, retries included. */
  signIns: number;
  /** Primary-auth POSTs the BROWSER actually made — must never exceed `signIns`. */
  loginPosts: string[];
  /** The last TOTP time step a code was spent in (a code is single-use). */
  lastSpentCounter: number;
}

// playwright-bdd's bddgen detects the custom test instance by the
// `base.extend({ fixture: async ({}, use) => … })` shape — a renamed first param
// breaks that detection, so the empty-pattern first arg is required here.
export const test = base.extend<{ world: AdminWorld }>({
  // eslint-disable-next-line no-empty-pattern -- bddgen requires the `({}, use)` shape (see above)
  world: async ({}, use) => {
    await use({ provider: "rutube", embedRef: "" });
  },
});

/** The admin origin under test (the running Next admin app that proxies `/v1/*`). */
export function adminOrigin(): string {
  return process.env.E2E_ADMIN_URL ?? "http://localhost:3200";
}

/** The session-cookie name to inject into the browser context. */
export { SESSION_COOKIE_NAME };

export const { Given, When, Then, Before } = createBdd(test);
