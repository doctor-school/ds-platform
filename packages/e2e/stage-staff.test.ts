import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Browser } from "@playwright/test";
import { deleteJourneyAccounts } from "./admin/required-events";
import { openRulesEditor, stageStaff } from "./admin/rules-editor-session";
import { signInAsAdmin } from "./admin/sign-in";

vi.mock("./admin/sign-in", () => ({
  ADMIN_ORIGIN: "https://admin.example.test",
  signInAsAdmin: vi.fn(async () => "factor"),
}));

const STAGE = {
  E2E_STAGE_ADMIN_EMAIL: "agent@example.test",
  DS_STAGE_AGENT_ADMIN_PASSWORD: "test-password",
  DS_STAGE_AGENT_ADMIN_TOTP_SECRET: "JBSWY3DPEHPK3PXP",
};

/** A browser whose admin session answers `live`; `states` keeps what each context was opened with. */
function browserWith(live: () => boolean) {
  const states: unknown[] = [];
  const browser = {
    newContext: async ({ storageState }: { storageState?: unknown }) => {
      states.push(storageState);
      const context = {
        newPage: async () => ({
          goto: async () => null,
          evaluate: async () => live(),
          context: () => context,
        }),
        storageState: async () => ({ cookies: ["signed-in"], origins: [] }),
        close: async () => {},
      };
      return context;
    },
  };
  return { browser: browser as unknown as Browser, states };
}

beforeEach(() => {
  for (const [name, value] of Object.entries(STAGE)) vi.stubEnv(name, value);
  vi.stubEnv("IDP_SERVICE_TOKEN", "");
  vi.mocked(signInAsAdmin).mockClear();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("a local stand has no stage staff, a partly set one is named", () => {
  expect(stageStaff({})).toBeUndefined();
  expect(() =>
    stageStaff({ E2E_STAGE_ADMIN_EMAIL: "agent@example.test" }),
  ).toThrow(
    /DS_STAGE_AGENT_ADMIN_PASSWORD, DS_STAGE_AGENT_ADMIN_TOTP_SECRET/,
  );
});

it("#4950: a slot signs the staff account in once for the worker, again only after its session ended", async () => {
  let live = true;
  const { browser, states } = browserWith(() => live);
  expect((await openRulesEditor(browser)).emails).toEqual([]);
  await openRulesEditor(browser);
  expect(signInAsAdmin).toHaveBeenCalledTimes(1);
  expect(states[1]).toEqual({ cookies: ["signed-in"], origins: [] });

  live = false;
  await openRulesEditor(browser);
  expect(signInAsAdmin).toHaveBeenCalledTimes(2);
});

it("#4950: on a slot the accounts of a journey stay, no call to the IdP is made", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  await deleteJourneyAccounts(["doctor@example.test"]);
  expect(fetch).not.toHaveBeenCalled();
});
