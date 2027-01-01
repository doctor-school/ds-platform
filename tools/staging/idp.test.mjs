import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  GOLDEN_IDP_ACCOUNTS,
  GOLDEN_PASSWORD_ENV_VARS,
  GOLDEN_SUBJECT_ENV_VARS,
  IdpError,
  convergeGoldenIdentities,
  convergeRedirectUris,
  convergeStorefrontClients,
  createIdpClient,
  planStorefrontClients,
  storefrontAppName,
  storefrontClientConfig,
  slotStorefrontClientIds,
  goldenDeletedSubject,
  parseGoldenSubjectsEnv,
  planGoldenIdentities,
  planRedirectUriConverge,
  renderGoldenSubjectsEnv,
  parsePinnedUris,
  unionUris,
  STAGE_AGENT_ADMIN,
  STAGE_STAFF_ACCOUNTS,
  agentAdminCode,
  convergeStageStaff,
  stageStaffFor,
  parseStageStaffSecrets,
  planAgentAdminTotp,
  renderStageStaffSecrets,
  totpCode,
} from "./idp.mjs";

// CI is Linux and the checkout path differs per runner — never a drive-letter literal.
const REPO_ROOT = execFileSync("git", ["rev-parse", "--show-toplevel"], {
  encoding: "utf8",
}).trim();

const PASSWORDS = Object.fromEntries(
  GOLDEN_IDP_ACCOUNTS.map((account) => [account.passwordEnvVar, "Secret-123!"]),
);

/** A `fetch` stub: routes are matched by `METHOD /path`, calls are recorded. */
function stubFetch(routes, calls = []) {
  return async (url, init = {}) => {
    const path = new URL(url).pathname;
    const method = init.method ?? "GET";
    const key = `${method} ${path}`;
    calls.push({ key, body: init.body ? JSON.parse(init.body) : undefined, init });
    // An array route answers in order and then repeats its last answer — a probe
    // and a read-back of the same app can see different states.
    const route = routes[key];
    const answer = Array.isArray(route) ? (route.length > 1 ? route.shift() : route[0]) : route;
    if (!answer) throw new Error(`unrouted request: ${key}`);
    return {
      ok: (answer.status ?? 200) < 400,
      status: answer.status ?? 200,
      async text() {
        return JSON.stringify(answer.body ?? {});
      },
      async json() {
        return answer.body ?? {};
      },
    };
  };
}

const APP_ROUTES = {
  "POST /management/v1/projects/_search": {
    body: { result: [{ id: "p1", name: "ds-platform-dev" }] },
  },
  "POST /management/v1/projects/p1/apps/_search": {
    body: { result: [{ id: "a1", name: "ds-platform-dev" }] },
  },
};

// The shared headless app's desired Login V2 base_uri: the IdP base URL's own login UI,
// the same default provision.sh step 3 derives (`${BASE_URL}/ui/v2/login`).
const LOGIN_V2 = { loginV2: { baseUri: "https://id.stage.example/ui/v2/login" } };

test("the deleted doctor's subject is deterministic, marked and never a Zitadel id", () => {
  const first = goldenDeletedSubject("golden.doctor.deleted@example.test");
  assert.equal(first, goldenDeletedSubject("golden.doctor.deleted@example.test"));
  assert.match(first, /^golden-deleted-[0-9a-f]{32}$/);
  assert.notEqual(first, goldenDeletedSubject("someone.else@example.test"));
});

test("a redirect set that already matches converges to a skip", () => {
  const plan = planRedirectUriConverge({
    // Order differs on purpose: the compare is order-insensitive, the write is ordered.
    current: {
      redirectUris: ["https://b/auth/callback", "https://a/auth/callback"],
      postLogoutRedirectUris: ["https://b", "https://a"],
      loginVersion: LOGIN_V2,
    },
    desired: {
      redirectUris: ["https://a/auth/callback", "https://b/auth/callback"],
      postLogoutUris: ["https://a", "https://b"],
      loginVersion: LOGIN_V2,
    },
  });
  assert.equal(plan.action, "skip");
});

test("a differing redirect set converges to a PUT carrying the whole ordered set", () => {
  const plan = planRedirectUriConverge({
    current: { redirectUris: ["https://a/auth/callback"], postLogoutRedirectUris: [] },
    desired: {
      redirectUris: ["https://a/auth/callback", "https://b/auth/callback"],
      postLogoutUris: ["https://a", "https://b"],
      loginVersion: LOGIN_V2,
    },
  });
  assert.equal(plan.action, "put");
  assert.deepEqual(plan.body.redirectUris, [
    "https://a/auth/callback",
    "https://b/auth/callback",
  ]);
  assert.deepEqual(plan.body.postLogoutRedirectUris, ["https://a", "https://b"]);
  // The PUT is the FULL oidc_config, not a redirect-only patch: the Zitadel update
  // replaces the config wholesale, and `name` is not part of the config resource.
  assert.equal(plan.body.appType, "OIDC_APP_TYPE_WEB");
  assert.equal(plan.body.name, undefined);
});

test("003 EARS-60: a wiped Login V2 version on a matching redirect set converges to a PUT carrying the desired one", () => {
  // Login V2 is selected per app (ADR-0015 §4): the v1 management update resets an
  // omitted loginVersion to «unspecified» (= Login V1), so a converge from older tooling
  // can wipe it while leaving the redirect set intact. The converge OWNS the value: a
  // wiped one is restored from the desired state, never echoed back.
  const plan = planRedirectUriConverge({
    current: { redirectUris: ["https://a/auth/callback"], postLogoutRedirectUris: [] },
    desired: { redirectUris: ["https://a/auth/callback"], postLogoutUris: [], loginVersion: LOGIN_V2 },
  });
  assert.equal(plan.action, "put");
  assert.deepEqual(plan.body.loginVersion, LOGIN_V2);
  assert.deepEqual(plan.body.redirectUris, ["https://a/auth/callback"]);
});

test("003 EARS-60: a matching redirect set and Login V2 base_uri converge to a skip", () => {
  const plan = planRedirectUriConverge({
    current: {
      redirectUris: ["https://a/auth/callback"],
      postLogoutRedirectUris: [],
      loginVersion: LOGIN_V2,
    },
    desired: { redirectUris: ["https://a/auth/callback"], postLogoutUris: [], loginVersion: LOGIN_V2 },
  });
  assert.equal(plan.action, "skip");
});

test("003 EARS-60: a different Login V2 base_uri converges to a PUT carrying the desired one", () => {
  const plan = planRedirectUriConverge({
    current: {
      redirectUris: ["https://a/auth/callback"],
      postLogoutRedirectUris: [],
      loginVersion: { loginV2: { baseUri: "https://login-pr-9.stage.example" } },
    },
    desired: { redirectUris: ["https://a/auth/callback"], postLogoutUris: [], loginVersion: LOGIN_V2 },
  });
  assert.equal(plan.action, "put");
  assert.deepEqual(plan.body.loginVersion, LOGIN_V2);
});

test("003 EARS-60: a redirect converge without a desired Login V2 version is refused, never a V1 write", () => {
  assert.throws(
    () =>
      planRedirectUriConverge({
        current: { redirectUris: [], postLogoutRedirectUris: [], loginVersion: LOGIN_V2 },
        desired: { redirectUris: ["https://a/auth/callback"], postLogoutUris: [] },
      }),
    IdpError,
  );
});

test("a URI the registry no longer renders is dropped by the converge", () => {
  const plan = planRedirectUriConverge({
    current: {
      redirectUris: ["https://a/auth/callback", "https://gone/auth/callback"],
      postLogoutRedirectUris: ["https://a"],
    },
    desired: {
      redirectUris: ["https://a/auth/callback"],
      postLogoutUris: ["https://a"],
      loginVersion: LOGIN_V2,
    },
  });
  assert.equal(plan.action, "put");
  assert.deepEqual(plan.body.redirectUris, ["https://a/auth/callback"]);
});

test("pinned URIs from stage.env survive a registry-derived converge", () => {
  assert.deepEqual(unionUris(["https://pinned", "https://a"], ["https://a", "https://b"]), [
    "https://pinned",
    "https://a",
    "https://b",
  ]);
});

test("the pinned URI lists are split exactly the way provision.sh splits them", () => {
  assert.deepEqual(parsePinnedUris("https://a/cb, https://b/cb "), [
    "https://a/cb",
    "https://b/cb",
  ]);
  // An unset or empty pin list is «no pins», never a blank URI in the whole-set write.
  assert.deepEqual(parsePinnedUris(""), []);
  assert.deepEqual(parsePinnedUris(undefined), []);
  assert.deepEqual(parsePinnedUris(",,"), []);
});

test("a failing read of the app config is a hard failure", async () => {
  const client = createIdpClient({
    fetch: stubFetch({
      ...APP_ROUTES,
      "GET /management/v1/projects/p1/apps/a1": { status: 503 },
    }),
    baseUrl: "https://id.stage.example",
    pat: "pat-value",
  });
  await assert.rejects(
    convergeRedirectUris({
      client,
      desired: { redirectUris: ["https://a/auth/callback"], postLogoutUris: [] },
    }),
    IdpError,
  );
});

test("a failing write of the redirect set is a hard failure", async () => {
  const client = createIdpClient({
    fetch: stubFetch({
      ...APP_ROUTES,
      "GET /management/v1/projects/p1/apps/a1": {
        body: { app: { oidcConfig: { redirectUris: [], postLogoutRedirectUris: [] } } },
      },
      "PUT /management/v1/projects/p1/apps/a1/oidc_config": { status: 500 },
    }),
    baseUrl: "https://id.stage.example",
    pat: "pat-value",
  });
  await assert.rejects(
    convergeRedirectUris({
      client,
      desired: { redirectUris: ["https://a/auth/callback"], postLogoutUris: [] },
    }),
    IdpError,
  );
});

test("an already converged app is read and left alone", async () => {
  const calls = [];
  const client = createIdpClient({
    fetch: stubFetch(
      {
        ...APP_ROUTES,
        "GET /management/v1/projects/p1/apps/a1": {
          body: {
            app: {
              oidcConfig: {
                redirectUris: ["https://a/auth/callback"],
                postLogoutRedirectUris: ["https://a"],
                loginVersion: LOGIN_V2,
              },
            },
          },
        },
      },
      calls,
    ),
    baseUrl: "https://id.stage.example",
    pat: "pat-value",
  });
  const result = await convergeRedirectUris({
    client,
    desired: { redirectUris: ["https://a/auth/callback"], postLogoutUris: ["https://a"] },
  });
  assert.equal(result.action, "skip");
  assert.equal(calls.filter((call) => call.key.startsWith("PUT ")).length, 0);
});

// --- converge-time read + read-back (#2694) ----------------------------------

const APP_PATH = "GET /management/v1/projects/p1/apps/a1";
const PUT_PATH = "PUT /management/v1/projects/p1/apps/a1/oidc_config";
const cb = (slot) => `https://api-${slot}.stage.example/auth/callback`;
const appWith = (slots, loginVersion = LOGIN_V2) => ({
  body: {
    app: { oidcConfig: { redirectUris: slots.map(cb), postLogoutRedirectUris: [], loginVersion } },
  },
});
const setOf = (slots) => ({ redirectUris: slots.map(cb), postLogoutUris: [] });

test("the converge writes the set read at converge time, not a start-time snapshot", async () => {
  const calls = [];
  const client = createIdpClient({
    fetch: stubFetch(
      {
        ...APP_ROUTES,
        [APP_PATH]: [appWith(["main", "pr-a"]), appWith(["main", "pr-a", "pr-b"])],
        [PUT_PATH]: { body: {} },
      },
      calls,
    ),
    baseUrl: "https://id.stage.example",
    pat: "pat-value",
  });
  // The command started when {main, pr-a} were live; pr-b came up from a parallel
  // session before this converge ran.
  const result = await convergeRedirectUris({
    client,
    desired: setOf(["main", "pr-a"]),
    readDesired: async () => setOf(["main", "pr-a", "pr-b"]),
    sleep: async () => {},
  });
  const puts = calls.filter((call) => call.key === PUT_PATH);
  assert.equal(puts.length, 1);
  assert.ok(puts[0].body.redirectUris.includes(cb("pr-b")));
  assert.equal(result.action, "put");
});

test("a read-back missing a live slot's callback re-reads the live set and re-converges", async () => {
  const calls = [];
  const client = createIdpClient({
    fetch: stubFetch(
      {
        ...APP_ROUTES,
        // probe → read-back (a parallel writer dropped pr-b) → probe → read-back OK
        [APP_PATH]: [
          appWith(["main"]),
          appWith(["main", "pr-a"]),
          appWith(["main", "pr-a"]),
          appWith(["main", "pr-a", "pr-b"]),
        ],
        [PUT_PATH]: { body: {} },
      },
      calls,
    ),
    baseUrl: "https://id.stage.example",
    pat: "pat-value",
  });
  let reads = 0;
  await convergeRedirectUris({
    client,
    desired: setOf(["main", "pr-a"]),
    readDesired: async () => (++reads === 1 ? setOf(["main", "pr-a"]) : setOf(["main", "pr-a", "pr-b"])),
    sleep: async () => {},
  });
  const puts = calls.filter((call) => call.key === PUT_PATH);
  assert.equal(puts.length, 2);
  assert.ok(puts[1].body.redirectUris.includes(cb("pr-b")));
});

test("a read-back that stays wrong fails loudly, naming the missing slot's callback", async () => {
  const client = createIdpClient({
    fetch: stubFetch({ ...APP_ROUTES, [APP_PATH]: appWith(["main"]), [PUT_PATH]: { body: {} } }),
    baseUrl: "https://id.stage.example",
    pat: "pat-value",
  });
  const sleeps = [];
  await assert.rejects(
    convergeRedirectUris({
      client,
      desired: setOf(["main", "pr-b"]),
      readDesired: async () => setOf(["main", "pr-b"]),
      sleep: async (ms) => sleeps.push(ms),
    }),
    (err) => err instanceof IdpError && /missing/.test(err.message) && err.message.includes(cb("pr-b")),
  );
  assert.equal(sleeps.length, 2, "three attempts, two backoffs between them");
});

test("a removed slot's callback still present after a down converge fails loudly as extra", async () => {
  const client = createIdpClient({
    fetch: stubFetch({
      ...APP_ROUTES,
      [APP_PATH]: appWith(["main", "pr-gone"]),
      [PUT_PATH]: { body: {} },
    }),
    baseUrl: "https://id.stage.example",
    pat: "pat-value",
  });
  await assert.rejects(
    convergeRedirectUris({
      client,
      desired: setOf(["main"]),
      readDesired: async () => setOf(["main"]),
      sleep: async () => {},
    }),
    (err) => err instanceof IdpError && /extra/.test(err.message) && err.message.includes(cb("pr-gone")),
  );
});

test("a re-converge PUT answered 400 «No changes» (read-back lagged) is judged by the next read-back", async () => {
  const calls = [];
  const client = createIdpClient({
    fetch: stubFetch(
      {
        ...APP_ROUTES,
        // probe → read-back lags the PUT → probe still stale → read-back caught up
        [APP_PATH]: [
          appWith(["main"]),
          appWith(["main"]),
          appWith(["main"]),
          appWith(["main", "pr-b"]),
        ],
        // Zitadel refuses an identical config with 400 «No changes».
        [PUT_PATH]: [{ body: {} }, { status: 400 }],
      },
      calls,
    ),
    baseUrl: "https://id.stage.example",
    pat: "pat-value",
  });
  const result = await convergeRedirectUris({
    client,
    desired: setOf(["main", "pr-b"]),
    readDesired: async () => setOf(["main", "pr-b"]),
    sleep: async () => {},
  });
  assert.equal(calls.filter((call) => call.key === PUT_PATH).length, 2);
  assert.equal(result.attempts, 2);
});

test("003 EARS-60: the converge restores a wiped Login V2 version derived from the IdP base URL", async () => {
  const calls = [];
  const client = createIdpClient({
    fetch: stubFetch(
      {
        ...APP_ROUTES,
        // probe: a parallel run of older tooling wiped loginVersion → read-back restored
        [APP_PATH]: [appWith(["main"], null), appWith(["main"])],
        [PUT_PATH]: { body: {} },
      },
      calls,
    ),
    baseUrl: "https://id.stage.example/",
    pat: "pat-value",
  });
  const result = await convergeRedirectUris({
    client,
    desired: setOf(["main"]),
    sleep: async () => {},
  });
  const puts = calls.filter((call) => call.key === PUT_PATH);
  assert.equal(puts.length, 1);
  assert.deepEqual(puts[0].body.loginVersion, LOGIN_V2);
  assert.equal(result.action, "put");
});

test("003 EARS-60: the converge honours provision.sh's IDP_LOGIN_BASE_URI override", async () => {
  const calls = [];
  const override = { loginV2: { baseUri: "https://login.stage.example/ui/v2/login" } };
  const client = createIdpClient({
    fetch: stubFetch(
      {
        ...APP_ROUTES,
        [APP_PATH]: [appWith(["main"]), appWith(["main"], override)],
        [PUT_PATH]: { body: {} },
      },
      calls,
    ),
    baseUrl: "https://id.stage.example",
    pat: "pat-value",
  });
  await convergeRedirectUris({
    client,
    desired: setOf(["main"]),
    loginBaseUri: " https://login.stage.example/ui/v2/login ",
    sleep: async () => {},
  });
  const puts = calls.filter((call) => call.key === PUT_PATH);
  assert.equal(puts.length, 1);
  assert.deepEqual(puts[0].body.loginVersion, override);
});

test("003 EARS-60: a read-back that keeps losing the Login V2 version fails loudly", async () => {
  const client = createIdpClient({
    fetch: stubFetch({
      ...APP_ROUTES,
      [APP_PATH]: appWith(["main"], null),
      [PUT_PATH]: { body: {} },
    }),
    baseUrl: "https://id.stage.example",
    pat: "pat-value",
  });
  await assert.rejects(
    convergeRedirectUris({ client, desired: setOf(["main"]), sleep: async () => {} }),
    (err) =>
      err instanceof IdpError &&
      err.message.includes("login V2 base_uri") &&
      err.message.includes(LOGIN_V2.loginV2.baseUri),
  );
});

test("a URI held in the wrong list does not pass the read-back", async () => {
  const client = createIdpClient({
    fetch: stubFetch({
      ...APP_ROUTES,
      [APP_PATH]: {
        body: {
          app: { oidcConfig: { redirectUris: [], postLogoutRedirectUris: [cb("main")] } },
        },
      },
      [PUT_PATH]: { body: {} },
    }),
    baseUrl: "https://id.stage.example",
    pat: "pat-value",
  });
  await assert.rejects(
    convergeRedirectUris({
      client,
      desired: setOf(["main"]),
      readDesired: async () => setOf(["main"]),
      sleep: async () => {},
    }),
    (err) =>
      err instanceof IdpError &&
      err.message.includes(`redirect missing: ${cb("main")}`) &&
      err.message.includes(`post-logout extra: ${cb("main")}`),
  );
});

test("an app the shared project does not carry is a hard failure, never a create", async () => {
  const client = createIdpClient({
    fetch: stubFetch({ "POST /management/v1/projects/_search": { body: { result: [] } } }),
    baseUrl: "https://id.stage.example",
    pat: "pat-value",
  });
  await assert.rejects(
    convergeRedirectUris({ client, desired: { redirectUris: [], postLogoutUris: [] } }),
    /provision\.sh/,
  );
});

// Every account the IdP must hold: the four named live accounts plus the #2805
// worker pool. Derived, so growing the pool never edits a count here.
const LIVE_ACCOUNT_COUNT = GOLDEN_IDP_ACCOUNTS.filter((account) => account.idpAccountExpected).length;

test("the catalogue holds the four named live accounts and the #2805 worker pool", () => {
  assert.equal(LIVE_ACCOUNT_COUNT, 4 + 15);
  const pool = GOLDEN_IDP_ACCOUNTS.filter((account) => /^doctorVerifiedW\d+$/.test(account.key));
  assert.equal(pool.length, 15);
  assert.ok(pool.every((account) => account.passwordEnvVar === "DS_GOLDEN_PASSWORD_DOCTOR_VERIFIED"));
  assert.equal(new Set(GOLDEN_SUBJECT_ENV_VARS).size, GOLDEN_SUBJECT_ENV_VARS.length);
});

test("the password names are distinct although the pool reuses one", () => {
  assert.deepEqual(GOLDEN_PASSWORD_ENV_VARS, [
    "DS_GOLDEN_PASSWORD_DOCTOR_UNVERIFIED",
    "DS_GOLDEN_PASSWORD_DOCTOR_VERIFIED",
    "DS_GOLDEN_PASSWORD_DOCTOR_MFA",
    "DS_GOLDEN_PASSWORD_ADMIN",
  ]);
});

test("a fresh box plans a create for every expected golden account", () => {
  const { steps, subjects } = planGoldenIdentities({
    accounts: GOLDEN_IDP_ACCOUNTS,
    existing: {},
  });
  assert.equal(steps.filter((step) => step.op === "create").length, LIVE_ACCOUNT_COUNT);
  assert.equal(
    steps.filter((step) => step.op === "delete").length,
    0,
    "nothing exists yet, so nothing may be deleted",
  );
  // The soft-deleted doctor gets its subject without ever touching the IdP.
  assert.match(subjects.DS_GOLDEN_SUB_DOCTOR_DELETED, /^golden-deleted-/);
});

test("a converged box plans no creates and still sets every password", () => {
  const existing = Object.fromEntries(
    GOLDEN_IDP_ACCOUNTS.filter((account) => account.idpAccountExpected).map((account) => [
      account.username,
      { userId: `id-${account.key}`, emailVerified: account.emailVerified },
    ]),
  );
  const { steps, subjects } = planGoldenIdentities({
    accounts: GOLDEN_IDP_ACCOUNTS,
    existing,
  });
  assert.equal(steps.filter((step) => step.op === "create").length, 0);
  assert.equal(steps.filter((step) => step.op === "delete").length, 0);
  assert.equal(steps.filter((step) => step.op === "set-password").length, LIVE_ACCOUNT_COUNT);
  assert.equal(steps.filter((step) => step.op === "verify-email").length, 0);
  assert.equal(subjects.DS_GOLDEN_SUB_ADMIN, "id-admin");
});

test("a golden account is re-verified when the IdP lost the verified flag", () => {
  const { steps } = planGoldenIdentities({
    accounts: GOLDEN_IDP_ACCOUNTS,
    existing: {
      "golden.doctor.verified@example.test": { userId: "id-v", emailVerified: false },
    },
  });
  assert.deepEqual(
    steps.filter((step) => step.op === "verify-email").map((step) => step.userId),
    ["id-v"],
  );
});

test("an account verified when the fixture says it must not be is rebuilt", () => {
  const { steps } = planGoldenIdentities({
    accounts: GOLDEN_IDP_ACCOUNTS,
    existing: {
      "golden.doctor.unverified@example.test": { userId: "id-u", emailVerified: true },
    },
  });
  const ops = steps
    .filter((step) => step.username.includes("unverified"))
    .map((step) => step.op);
  // Zitadel has no un-verify verb, so the only converge back to an UNverified
  // fixture is a rebuild — delete first, then create with the flag off.
  assert.deepEqual(ops, ["delete", "create", "set-password", "ensure-grant"]);
});

test("a created account is always granted its catalogue role", () => {
  const { steps } = planGoldenIdentities({ accounts: GOLDEN_IDP_ACCOUNTS, existing: {} });
  const grants = steps.filter((step) => step.op === "ensure-grant");
  // One per expected account, never for the soft-deleted doctor, and always as an
  // ADD (`grantId: null`) because a freshly minted user holds no authorization.
  assert.equal(grants.length, LIVE_ACCOUNT_COUNT);
  assert.ok(grants.every((step) => step.grantId === null));
  assert.deepEqual(
    grants.find((step) => step.username.includes("admin")).roleKeys,
    ["doctor_guest", "platform_admin", "learning_rules_editor"],
  );
});

test("a live account holding the wrong role is re-granted, not re-created", () => {
  const { steps } = planGoldenIdentities({
    accounts: GOLDEN_IDP_ACCOUNTS,
    existing: {
      "golden.admin@example.test": {
        userId: "id-a",
        emailVerified: true,
        grant: { id: "g-1", roleKeys: ["doctor_guest"] },
      },
    },
  });
  const admin = steps.filter((step) => step.username.includes("admin"));
  assert.deepEqual(
    admin.map((step) => step.op),
    ["set-password", "ensure-grant"],
  );
  const grant = admin.find((step) => step.op === "ensure-grant");
  assert.equal(grant.grantId, "g-1");
  assert.equal(grant.userId, "id-a");
  assert.deepEqual(grant.roleKeys, ["doctor_guest", "platform_admin", "learning_rules_editor"]);
});

test("a live account already holding its role plans no grant step", () => {
  const existing = Object.fromEntries(
    GOLDEN_IDP_ACCOUNTS.filter((account) => account.idpAccountExpected).map((account) => [
      account.username,
      {
        userId: `id-${account.key}`,
        emailVerified: account.emailVerified,
        grant: { id: `g-${account.key}`, roleKeys: [...account.roleKeys] },
      },
    ]),
  );
  const { steps } = planGoldenIdentities({ accounts: GOLDEN_IDP_ACCOUNTS, existing });
  assert.equal(steps.filter((step) => step.op === "ensure-grant").length, 0);
});

test("the deleted doctor is removed when a live account carries its username", () => {
  const { steps } = planGoldenIdentities({
    accounts: GOLDEN_IDP_ACCOUNTS,
    existing: {
      "golden.doctor.deleted@example.test": { userId: "id-d", emailVerified: true },
    },
  });
  assert.deepEqual(
    steps.filter((step) => step.op === "delete").map((step) => step.userId),
    ["id-d"],
  );
  assert.equal(
    steps.filter((step) => step.username.includes("deleted") && step.op === "create").length,
    0,
    "the soft-deleted doctor must never be re-created",
  );
});

test("the deleted doctor being absent is a no-op", () => {
  const { steps } = planGoldenIdentities({ accounts: GOLDEN_IDP_ACCOUNTS, existing: {} });
  assert.equal(steps.filter((step) => step.username.includes("deleted")).length, 0);
});

test("the golden subjects file round-trips through render and parse", () => {
  const subjects = Object.fromEntries(
    GOLDEN_SUBJECT_ENV_VARS.map((name, index) => [name, `sub-${index}`]),
  );
  assert.deepEqual(parseGoldenSubjectsEnv(renderGoldenSubjectsEnv(subjects)), subjects);
});

test("the golden account catalogue matches the seed contract in packages/db", () => {
  // `tools/staging` runs as plain ESM with zero app deps (no build step), so it
  // cannot import the TypeScript seed contract at runtime. This test reads that file
  // and fails the moment the two drift — the catalogue still has ONE source of truth.
  const source = readFileSync(join(REPO_ROOT, "packages/db/src/seed/golden/idp.ts"), "utf8");
  const field = (block, name) => {
    const match = new RegExp(name + ': ("[^"]+"|true|false)').exec(block);
    return match ? match[1].replaceAll('"', "") : undefined;
  };
  const parsed = source
    .slice(source.indexOf("GOLDEN_IDP_ACCOUNTS"))
    .split("Object.freeze({")
    .slice(1)
    .map((block) => ({
      key: field(block, "key"),
      username: field(block, "username"),
      role: field(block, "role"),
      roleKeys: [...(/roleKeys: \[([^\]]*)\]/.exec(block)?.[1] ?? "").matchAll(/"([^"]+)"/g)].map(
        (m) => m[1],
      ),
      emailVerified: field(block, "emailVerified") === "true",
      mfaEnrolled: field(block, "mfaEnrolled") === "true",
      idpAccountExpected: field(block, "idpAccountExpected") === "true",
      subjectEnvVar: field(block, "subjectEnvVar"),
      passwordEnvVar: field(block, "passwordEnvVar"),
    }));
  assert.deepEqual(
    parsed,
    GOLDEN_IDP_ACCOUNTS.map((account) => ({ ...account })),
  );
});

test("a converge creates the absent accounts and collects every subject", async () => {
  const calls = [];
  const client = createIdpClient({
    fetch: stubFetch(
      {
        "POST /v2/users": { body: { result: [] } },
        "GET /auth/v1/users/me": { body: { user: { details: { resourceOwner: "org-1" } } } },
        // The REAL CreateUser response: `{ id, creationDate, emailCode }` (#203).
        "POST /v2/users/new": { body: { id: "new-id", creationDate: "2026-09-11T00:00:00Z" } },
        "POST /v2/users/new-id/password": { body: {} },
        ...APP_ROUTES,
        "POST /management/v1/users/new-id/grants": { body: { userGrantId: "g-new" } },
      },
      calls,
    ),
    baseUrl: "https://id.stage.example",
    pat: "pat-value",
  });
  const lines = [];
  const subjects = await convergeGoldenIdentities({
    client,
    accounts: GOLDEN_IDP_ACCOUNTS,
    passwords: PASSWORDS,
    log: (line) => lines.push(line),
  });
  assert.equal(subjects.DS_GOLDEN_SUB_ADMIN, "new-id");
  assert.match(subjects.DS_GOLDEN_SUB_DOCTOR_DELETED, /^golden-deleted-/);
  assert.equal(calls.filter((call) => call.key === "POST /v2/users/new").length, LIVE_ACCOUNT_COUNT);
  // Every created account is granted, and the admin's grant carries its own role.
  const grants = calls.filter((call) => call.key === "POST /management/v1/users/new-id/grants");
  assert.equal(grants.length, LIVE_ACCOUNT_COUNT);
  assert.ok(grants.some((call) => call.body.roleKeys.includes("platform_admin")));
  assert.ok(grants.every((call) => call.body.projectId === "p1"));
  // Neither the PAT nor any password may reach the log.
  assert.doesNotMatch(lines.join("\n"), /pat-value|Secret-123!/);
});

test("a converge re-grants a live account whose role drifted, and says so", async () => {
  const admin = GOLDEN_IDP_ACCOUNTS.find((account) => account.role === "platform_admin");
  const calls = [];
  const client = createIdpClient({
    fetch: stubFetch(
      {
        "POST /v2/users": {
          body: { result: [{ userId: "id-a", human: { email: { isVerified: true } } }] },
        },
        "POST /management/v1/users/grants/_search": {
          body: { result: [{ id: "g-1", projectId: "p1", roleKeys: ["doctor_guest"] }] },
        },
        "POST /v2/users/id-a/password": { body: {} },
        "PUT /management/v1/users/id-a/grants/g-1": { body: {} },
        ...APP_ROUTES,
      },
      calls,
    ),
    baseUrl: "https://id.stage.example",
    pat: "pat-value",
  });
  const lines = [];
  await convergeGoldenIdentities({
    client,
    accounts: [admin],
    passwords: PASSWORDS,
    log: (line) => lines.push(line),
  });
  const put = calls.find((call) => call.key === "PUT /management/v1/users/id-a/grants/g-1");
  assert.deepEqual(put.body, {
    roleKeys: ["doctor_guest", "platform_admin", "learning_rules_editor"],
  });
  // An ADD alongside the existing authorization would be a second grant, not a fix.
  assert.equal(
    calls.filter((call) => call.key === "POST /management/v1/users/id-a/grants").length,
    0,
  );
  assert.match(lines.join("\n"), /re-granted doctor_guest, platform_admin, learning_rules_editor/);
});

test("a converge leaves a correct grant alone and logs that it already holds it", async () => {
  const admin = GOLDEN_IDP_ACCOUNTS.find((account) => account.role === "platform_admin");
  const calls = [];
  const client = createIdpClient({
    fetch: stubFetch(
      {
        "POST /v2/users": {
          body: { result: [{ userId: "id-a", human: { email: { isVerified: true } } }] },
        },
        "POST /management/v1/users/grants/_search": {
          body: {
            result: [{ id: "g-1", projectId: "p1", roleKeys: ["learning_rules_editor", "platform_admin", "doctor_guest"] }],
          },
        },
        "POST /v2/users/id-a/password": { body: {} },
        ...APP_ROUTES,
      },
      calls,
    ),
    baseUrl: "https://id.stage.example",
    pat: "pat-value",
  });
  const lines = [];
  await convergeGoldenIdentities({
    client,
    accounts: [admin],
    passwords: PASSWORDS,
    log: (line) => lines.push(line),
  });
  assert.equal(
    calls.filter((call) => call.key.includes("/grants/g-1")).length,
    0,
    "an equal role set must not be written back",
  );
  assert.match(
    lines.join("\n"),
    /golden\.admin@example\.test already holds doctor_guest, platform_admin, learning_rules_editor/,
  );
});

test("a grant on some other project does not pass for the shared one", async () => {
  const admin = GOLDEN_IDP_ACCOUNTS.find((account) => account.role === "platform_admin");
  const calls = [];
  const client = createIdpClient({
    fetch: stubFetch(
      {
        "POST /v2/users": {
          body: { result: [{ userId: "id-a", human: { email: { isVerified: true } } }] },
        },
        // Right roles, WRONG project — reading it as a match would leave the shared
        // project ungranted while the converge reported success.
        "POST /management/v1/users/grants/_search": {
          body: { result: [{ id: "g-x", projectId: "other", roleKeys: ["platform_admin"] }] },
        },
        "POST /v2/users/id-a/password": { body: {} },
        "GET /auth/v1/users/me": { body: { user: { details: { resourceOwner: "org-1" } } } },
        "POST /management/v1/users/id-a/grants": { body: { userGrantId: "g-new" } },
        ...APP_ROUTES,
      },
      calls,
    ),
    baseUrl: "https://id.stage.example",
    pat: "pat-value",
  });
  await convergeGoldenIdentities({ client, accounts: [admin], passwords: PASSWORDS });
  const added = calls.find((call) => call.key === "POST /management/v1/users/id-a/grants");
  assert.deepEqual(added.body, {
    projectId: "p1",
    organizationId: "org-1",
    roleKeys: ["doctor_guest", "platform_admin", "learning_rules_editor"],
  });
});

test("the subject of a created account comes from the CreateUser `id` field", async () => {
  // Zitadel User v2 answers a create with `{ id, creationDate, emailCode }` and no
  // `userId` at all; reading `userId` yields «returned no user id» on a live converge.
  // This stub carries ONLY `id`, so the old read cannot pass it.
  const calls = [];
  const admin = GOLDEN_IDP_ACCOUNTS.find((account) => account.role === "platform_admin");
  const client = createIdpClient({
    fetch: stubFetch(
      {
        "POST /v2/users": { body: { result: [] } },
        "GET /auth/v1/users/me": { body: { user: { details: { resourceOwner: "org-1" } } } },
        "POST /v2/users/new": { body: { id: "created-id", emailCode: "123456" } },
        "POST /v2/users/created-id/password": { body: {} },
        ...APP_ROUTES,
        "POST /management/v1/users/created-id/grants": { body: { userGrantId: "g-new" } },
      },
      calls,
    ),
    baseUrl: "https://id.stage.example",
    pat: "pat-value",
  });
  const subjects = await convergeGoldenIdentities({
    client,
    accounts: [admin],
    passwords: PASSWORDS,
    log: () => {},
  });
  assert.equal(subjects[admin.subjectEnvVar], "created-id");
  // The password write must address the same id the create returned.
  assert.ok(calls.some((call) => call.key === "POST /v2/users/created-id/password"));
});

test("a missing golden password is refused before anything is written to the IdP", async () => {
  const calls = [];
  const client = createIdpClient({
    fetch: stubFetch({}, calls),
    baseUrl: "https://id.stage.example",
    pat: "pat-value",
  });
  await assert.rejects(
    convergeGoldenIdentities({ client, accounts: GOLDEN_IDP_ACCOUNTS, passwords: {} }),
    /DS_GOLDEN_PASSWORD_ADMIN/,
  );
  assert.deepEqual(calls, []);
});

test("a failing create aborts the converge", async () => {
  const client = createIdpClient({
    fetch: stubFetch({
      "POST /v2/users": { body: { result: [] } },
      "GET /auth/v1/users/me": { body: { user: { details: { resourceOwner: "org-1" } } } },
      "POST /v2/users/new": { status: 500 },
    }),
    baseUrl: "https://id.stage.example",
    pat: "pat-value",
  });
  await assert.rejects(
    convergeGoldenIdentities({
      client,
      accounts: GOLDEN_IDP_ACCOUNTS,
      passwords: PASSWORDS,
    }),
    IdpError,
  );
});

test("a failing password write aborts the converge", async () => {
  const client = createIdpClient({
    fetch: stubFetch({
      "POST /v2/users": {
        body: { result: [{ userId: "id-1", human: { email: { isVerified: false } } }] },
      },
      "POST /v2/users/id-1/password": { status: 500 },
    }),
    baseUrl: "https://id.stage.example",
    pat: "pat-value",
  });
  await assert.rejects(
    convergeGoldenIdentities({
      client,
      accounts: [GOLDEN_IDP_ACCOUNTS[0]],
      passwords: PASSWORDS,
    }),
    IdpError,
  );
});

test("a failing delete of the soft-deleted doctor aborts the converge", async () => {
  const deleted = GOLDEN_IDP_ACCOUNTS.find((account) => !account.idpAccountExpected);
  const client = createIdpClient({
    fetch: stubFetch({
      "POST /v2/users": {
        body: { result: [{ userId: "id-d", human: { email: { isVerified: true } } }] },
      },
      "DELETE /v2/users/id-d": { status: 500 },
    }),
    baseUrl: "https://id.stage.example",
    pat: "pat-value",
  });
  await assert.rejects(
    convergeGoldenIdentities({ client, accounts: [deleted], passwords: PASSWORDS }),
    IdpError,
  );
});

test("the bearer token is sent but never echoed into an error message", async () => {
  const calls = [];
  const client = createIdpClient({
    fetch: stubFetch({ "POST /v2/users": { status: 401, body: { message: "nope" } } }, calls),
    baseUrl: "https://id.stage.example/",
    pat: "pat-value",
  });
  await assert.rejects(
    convergeGoldenIdentities({
      client,
      accounts: [GOLDEN_IDP_ACCOUNTS[0]],
      passwords: PASSWORDS,
    }),
    (err) => {
      assert.ok(err instanceof IdpError);
      assert.doesNotMatch(err.message, /pat-value/);
      return true;
    },
  );
  assert.equal(calls[0].init.headers.Authorization, "Bearer pat-value");
});

test("the grant converge resolves the project the box names in IDP_PROJECT_NAME, not the dev default", async () => {
  const admin = GOLDEN_IDP_ACCOUNTS.find((account) => account.role === "platform_admin");
  const calls = [];
  const client = createIdpClient({
    fetch: stubFetch(
      {
        "POST /v2/users": {
          body: { result: [{ userId: "id-a", human: { email: { isVerified: true } } }] },
        },
        "POST /management/v1/users/grants/_search": { body: { result: [] } },
        "POST /v2/users/id-a/password": { body: {} },
        "POST /management/v1/users/id-a/grants": { body: {} },
        // The stage IdP carries only its own project — the dev name must not be looked up.
        "POST /management/v1/projects/_search": {
          body: { result: [{ id: "p-stage", name: "ds-platform-stage" }] },
        },
      },
      calls,
    ),
    baseUrl: "https://id.stage.example",
    pat: "pat-value",
  });
  await convergeGoldenIdentities({
    client,
    accounts: [admin],
    passwords: PASSWORDS,
    env: { IDP_PROJECT_NAME: "ds-platform-stage", IDP_ORG_ID: "org-1" },
  });
  const search = calls.find((call) => call.key === "POST /management/v1/projects/_search");
  assert.equal(search.body.queries[0].nameQuery.name, "ds-platform-stage");
  const grant = calls.find((call) => call.key === "POST /management/v1/users/id-a/grants");
  assert.equal(grant.body.projectId, "p-stage");
});

// --- #2531: the agent admin and its converged TOTP ---------------------------

// RFC 6238 Appendix B, SHA-1 seed "12345678901234567890" in base32, 6-digit truncation.
const RFC_SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

test("totpCode reproduces the RFC 6238 SHA-1 vectors", () => {
  assert.equal(totpCode(RFC_SECRET, 59_000), "287082");
  assert.equal(totpCode(RFC_SECRET, 1_111_111_109_000), "081804");
  assert.equal(totpCode(RFC_SECRET, 1_234_567_890_000), "005924");
  assert.equal(totpCode(RFC_SECRET.toLowerCase(), 59_000), "287082");
  assert.throws(() => totpCode("not base32!", 0), IdpError);
});

test("agentAdminCode prints the current code and how long it stays valid", () => {
  const { admin } = stageStaffFor("pr-7");
  const out = agentAdminCode({ DS_STAGE_AGENT_ADMIN_TOTP_SECRET: RFC_SECRET }, 59_000, admin);
  assert.deepEqual(out, { code: "287082", secondsLeft: 1 });
  // The refusal names the file of the account that was asked for.
  assert.throws(() => agentAdminCode({}, 0, admin), (err) =>
    err.message.includes(admin.secretsPath) && /reset-identities/.test(err.message));
});

test("#5118: `main` keeps its accounts, the PR slots use others", () => {
  const main = stageStaffFor("main");
  assert.equal(main.admin.username, "golden.admin.agent@example.test");
  assert.equal(main.committee.username, "golden.committee.agent@example.test");
  assert.equal(main.admin.secretsPath, "/etc/ds-platform/stage-agent-admin.env");
  assert.equal(main.committee.secretsPath, "/etc/ds-platform/stage-agent-committee.env");

  const slot = stageStaffFor("pr-7");
  assert.equal(stageStaffFor("pr-5118"), slot, "the same for all PR slots");
  for (const actor of ["admin", "committee", "courses"]) {
    // Same rights and the same variable names: they differ in who signs in, not in what they may do.
    for (const key of ["roleKeys", "passwordEnvVar", "totpEnvVar", "subjectEnvVar"])
      assert.deepEqual(slot[actor][key], main[actor][key], `${actor}.${key}`);
  }
  assert.equal(STAGE_STAFF_ACCOUNTS.length, 6);
  for (const field of ["key", "username", "secretsPath"])
    assert.equal(new Set(STAGE_STAFF_ACCOUNTS.map((account) => account[field])).size, 6, field);
  for (const account of STAGE_STAFF_ACCOUNTS)
    assert.ok(!GOLDEN_IDP_ACCOUNTS.some((g) => g.username === account.username || g.key === account.key));
});

test("#5178: the courses part has an admin of its own, with the rights of the first and values of its own", () => {
  for (const slot of ["main", "pr-7"]) {
    const { admin, courses } = stageStaffFor(slot);
    assert.deepEqual(courses.roleKeys, admin.roleKeys);
    for (const field of ["username", "secretsPath", "subjectEnvVar", "passwordEnvVar", "totpEnvVar"])
      assert.notEqual(courses[field], admin[field], `${slot} ${field}`);
  }
  assert.equal(stageStaffFor("main").courses.username, "golden.admin.agent.courses@example.test");
  assert.equal(stageStaffFor("main").courses.secretsPath, "/etc/ds-platform/stage-agent-courses.env");
});

test("#5178: a hit on the courses admin that is not exactly this human, or has another role, is refused before a write", async () => {
  const human = {
    userId: "id-agent",
    username: "golden.admin.agent.courses@example.test",
    details: { resourceOwner: "org-stage" },
    human: { email: { email: "golden.admin.agent.courses@example.test", isVerified: true } },
  };
  const roles = (...roleKeys) => ({ body: { result: [{ id: "g-1", projectId: "p1", roleKeys }] } });
  for (const [hit, grant, error] of [
    [{ ...human, username: "golden.admin.agent@example.test" }, roles("doctor_guest"), /expected stage human/],
    [{ ...human, details: { resourceOwner: "org-foreign" } }, roles("doctor_guest"), /expected stage human/],
    [human, roles("doctor_guest", "congress-program-committee"), /unexpected role/],
  ]) {
    const h = agentHarness({
      actor: "courses",
      routes: agentRoutes({
        factorReads: ["AUTH_FACTOR_STATE_READY"],
        extra: { "POST /v2/users": { body: { result: [hit] } }, "POST /management/v1/users/grants/_search": grant },
      }),
    });
    await assert.rejects(h.run(), error);
    assert.equal(h.writes.length, 0);
    assert.ok(!h.calls.some((call) => /\/password|\/totp|\/auth_factors|\/grants$|^(PUT|DELETE) /.test(call.key)));
  }
});

test("#5118: nothing but a slot name chooses an account — no silent fall-back to `main`", () => {
  for (const slot of [undefined, "", "Main", "pr-", "pr-0", "pr-7x", "stage"])
    assert.throws(() => stageStaffFor(slot), IdpError, String(slot));
});

test("the agent admin is its own account, never one of the golden five", () => {
  assert.equal(STAGE_AGENT_ADMIN.username, "golden.admin.agent@example.test");
  // #4950: the course journeys of the slot suite change learning rules as this account.
  assert.deepEqual(STAGE_AGENT_ADMIN.roleKeys, ["doctor_guest", "platform_admin", "learning_rules_editor"]);
  assert.ok(!GOLDEN_IDP_ACCOUNTS.some((a) => a.username === STAGE_AGENT_ADMIN.username));
  assert.ok(!GOLDEN_IDP_ACCOUNTS.some((a) => a.key === STAGE_AGENT_ADMIN.key));
});

test("the TOTP plan: absent → enrol, provisional → enrol, ready+secret → keep, ready w/o secret → replace", () => {
  assert.equal(planAgentAdminTotp({ factor: "absent", storedSecret: false }), "enrol");
  assert.equal(planAgentAdminTotp({ factor: "absent", storedSecret: true }), "enrol");
  assert.equal(planAgentAdminTotp({ factor: "not-ready", storedSecret: true }), "enrol");
  assert.equal(planAgentAdminTotp({ factor: "ready", storedSecret: true }), "keep");
  assert.equal(planAgentAdminTotp({ factor: "ready", storedSecret: false }), "replace");
  assert.throws(() => planAgentAdminTotp({ factor: "weird", storedSecret: true }), IdpError);
});

test("the agent secrets file round-trips and never carries anything else", () => {
  const text = renderStageStaffSecrets({
    DS_STAGE_AGENT_ADMIN_PASSWORD: "Pw-1!x",
    DS_STAGE_AGENT_ADMIN_TOTP_SECRET: RFC_SECRET,
    STRAY: "nope",
  }, STAGE_AGENT_ADMIN);
  assert.ok(text.endsWith("\n"));
  assert.doesNotMatch(text, /STRAY/);
  assert.deepEqual(parseStageStaffSecrets(text, STAGE_AGENT_ADMIN), {
    DS_STAGE_AGENT_ADMIN_PASSWORD: "Pw-1!x",
    DS_STAGE_AGENT_ADMIN_TOTP_SECRET: RFC_SECRET,
  });
  // A secret not yet minted is omitted, not written blank.
  assert.doesNotMatch(renderStageStaffSecrets({ DS_STAGE_AGENT_ADMIN_PASSWORD: "p" }, STAGE_AGENT_ADMIN), /TOTP_SECRET=/);
});

/** A live agent admin (id-agent) plus a scripted factor-read sequence. */
function agentRoutes({ factorReads, extra = {} }) {
  let read = 0;
  return {
    "POST /v2/users": {
      body: { result: [{ userId: "id-agent", human: { email: { isVerified: true } } }] },
    },
    "POST /management/v1/users/grants/_search": {
      body: {
        result: [{ id: "g-1", projectId: "p1", roleKeys: [...STAGE_AGENT_ADMIN.roleKeys] }],
      },
    },
    "POST /v2/users/id-agent/password": { body: {} },
    get "POST /management/v1/users/id-agent/auth_factors/_search"() {
      const state = factorReads[Math.min(read, factorReads.length - 1)];
      read += 1;
      return { body: { result: state ? [{ otp: { state } }] : [] } };
    },
    ...APP_ROUTES,
    ...extra,
  };
}

const COMMITTEE_HUMAN = {
  userId: "id-agent",
  username: "golden.committee.agent@example.test",
  details: { resourceOwner: "org-stage" },
  human: {
    email: { email: "golden.committee.agent@example.test", isVerified: true },
  },
};

/**
 * `staff` is what the IdP answers for the staff accounts that are NOT being converged:
 * email → user id. The route `POST /v2/users` answers for the converged one.
 */
function agentHarness({
  routes,
  secrets = {},
  goldenSubjects = {},
  slot = "main",
  actor = "admin",
  adminSubject,
  staff = {},
}) {
  const calls = [];
  const writes = [];
  const lines = [];
  const stubbed = stubFetch(routes, calls);
  const client = createIdpClient({
    fetch: async (url, init) => {
      const email = JSON.parse(init.body ?? "{}").queries?.[0]?.emailQuery?.emailAddress;
      if (!email || email === stageStaffFor(slot)[actor].username) return stubbed(url, init);
      const userId = staff[email];
      return { ok: true, status: 200, json: async () => ({ result: userId ? [{ userId, username: email }] : [] }) };
    },
    baseUrl: "https://id.stage.example",
    pat: "pat-value",
  });
  const run = () =>
    convergeStageStaff({
      client,
      readSecrets: async () => ({ ...secrets }),
      writeSecrets: async (next) => {
        writes.push({ ...next, afterCalls: calls.length });
      },
      now: () => 59_000,
      randomPassword: () => "Generated-Pw-1!",
      log: (line) => lines.push(line),
      goldenSubjects,
      slot,
      actor,
      adminSubject,
      env: actor !== "admin" ? { IDP_ORG_ID: "org-stage" } : undefined,
    });
  return { calls, writes, lines, run };
}

test("an absent factor is registered, persisted BEFORE verify, verified with the derived code", async () => {
  const h = agentHarness({
    secrets: { DS_STAGE_AGENT_ADMIN_PASSWORD: "Stored-Pw-1!" },
    routes: agentRoutes({
      factorReads: [null, "AUTH_FACTOR_STATE_READY"],
      extra: {
        "POST /v2/users/id-agent/totp": { body: { uri: "otpauth://totp/x", secret: RFC_SECRET } },
        "POST /v2/users/id-agent/totp/verify": { body: {} },
      },
    }),
  });
  const result = await h.run();
  assert.equal(result.subject, "id-agent");
  assert.equal(result.totp, "enrolled");
  const verifyIndex = h.calls.findIndex((c) => c.key === "POST /v2/users/id-agent/totp/verify");
  assert.deepEqual(h.calls[verifyIndex].body, { code: "287082" });
  // The stored password is reused, never regenerated.
  const pw = h.calls.find((c) => c.key === "POST /v2/users/id-agent/password");
  assert.equal(pw.body.newPassword.password, "Stored-Pw-1!");
  // Exactly one write: the secret lands on the box before the verify call is made.
  assert.equal(h.writes.length, 1);
  assert.equal(h.writes[0].DS_STAGE_AGENT_ADMIN_TOTP_SECRET, RFC_SECRET);
  assert.equal(h.writes[0].DS_STAGE_AGENT_ADMIN_PASSWORD, "Stored-Pw-1!");
  assert.ok(h.writes[0].afterCalls <= verifyIndex);
  assert.ok(!h.calls.some((c) => c.key.startsWith("DELETE")));
  const log = h.lines.join("\n");
  assert.match(log, /TOTP enrolled for golden\.admin\.agent@example\.test/);
  assert.doesNotMatch(log, new RegExp(`${RFC_SECRET}|Stored-Pw-1!|287082|pat-value`));
});

test("a ready factor with a stored secret is kept — no TOTP write, «already enrolled»", async () => {
  const h = agentHarness({
    secrets: {
      DS_STAGE_AGENT_ADMIN_PASSWORD: "Stored-Pw-1!",
      DS_STAGE_AGENT_ADMIN_TOTP_SECRET: RFC_SECRET,
    },
    routes: agentRoutes({ factorReads: ["AUTH_FACTOR_STATE_READY"] }),
  });
  const result = await h.run();
  assert.equal(result.totp, "kept");
  assert.equal(h.writes.length, 0);
  assert.ok(!h.calls.some((c) => /\/totp|DELETE/.test(c.key)));
  assert.match(h.lines.join("\n"), /TOTP already enrolled for golden\.admin\.agent@example\.test/);
});

test("a ready factor WITHOUT a stored secret is removed on the agent account only, then re-enrolled", async () => {
  const h = agentHarness({
    secrets: { DS_STAGE_AGENT_ADMIN_PASSWORD: "Stored-Pw-1!" },
    routes: agentRoutes({
      factorReads: ["AUTH_FACTOR_STATE_READY", null, "AUTH_FACTOR_STATE_READY"],
      extra: {
        "DELETE /management/v1/users/id-agent/auth_factors/otp": { body: {} },
        "POST /v2/users/id-agent/totp": { body: { uri: "otpauth://totp/x", secret: RFC_SECRET } },
        "POST /v2/users/id-agent/totp/verify": { body: {} },
      },
    }),
  });
  const result = await h.run();
  assert.equal(result.totp, "replaced");
  assert.deepEqual(
    h.calls.filter((c) => c.key.startsWith("DELETE")).map((c) => c.key),
    ["DELETE /management/v1/users/id-agent/auth_factors/otp"],
  );
  // Every factor-touching call targets the agent's own id — the hard fence.
  assert.ok(
    h.calls
      .filter((c) => /totp|auth_factors/.test(c.key))
      .every((c) => c.key.includes("/id-agent/")),
  );
});

test("an agent admin search that resolves to a golden subject is refused before any write", async () => {
  const h = agentHarness({
    goldenSubjects: { DS_GOLDEN_SUB_ADMIN: "id-agent", DS_GOLDEN_SUB_DOCTOR_MFA: "id-mfa" },
    routes: agentRoutes({ factorReads: ["AUTH_FACTOR_STATE_READY"] }),
  });
  await assert.rejects(h.run(), /golden subject DS_GOLDEN_SUB_ADMIN/);
  assert.equal(h.writes.length, 0);
  assert.ok(!h.calls.some((call) => /\/password|\/totp|\/auth_factors|\/grants$|^(PUT|DELETE) /.test(call.key)));
});

test("the committee actor is granted only the committee and base guest roles", async () => {
  const h = agentHarness({
    actor: "committee",
    adminSubject: "id-admin",
    secrets: {
      DS_STAGE_AGENT_COMMITTEE_PASSWORD: "stored-test-password",
      DS_STAGE_AGENT_COMMITTEE_TOTP_SECRET: RFC_SECRET,
    },
    routes: agentRoutes({
      factorReads: ["AUTH_FACTOR_STATE_READY"],
      extra: {
        "POST /v2/users": { body: { result: [COMMITTEE_HUMAN] } },
        "POST /management/v1/users/grants/_search": {
          body: { result: [{ id: "g-1", projectId: "p1", roleKeys: ["doctor_guest"] }] },
        },
        "PUT /management/v1/users/id-agent/grants/g-1": { body: {} },
      },
    }),
  });
  assert.deepEqual(await h.run(), { subject: "id-agent", totp: "kept" });
  assert.deepEqual(h.calls.find((call) => call.key.startsWith("PUT ")).body, {
    roleKeys: ["doctor_guest", "congress-program-committee"],
  });
  assert.equal(h.calls.find((call) => call.key.endsWith("/password")).body.newPassword.password,
    "stored-test-password");
  assert.ok(!h.calls.some((call) => call.key.startsWith("DELETE")));
  assert.equal(h.writes.length, 0);
});

test("the committee actor refuses an admin, golden subject, or unexpected role before mutation", async () => {
  for (const [adminSubject, goldenSubjects, error] of [
    ["id-agent", {}, /agent admin/],
    ["id-admin", { DS_GOLDEN_SUB_ADMIN: "id-agent" }, /golden subject/],
    ["id-admin", {}, /unexpected role/],
  ]) {
    const h = agentHarness({
      actor: "committee",
      adminSubject,
      goldenSubjects,
      secrets: { DS_STAGE_AGENT_COMMITTEE_PASSWORD: "stored-test-password" },
      routes: agentRoutes({
        factorReads: ["AUTH_FACTOR_STATE_READY"],
        extra: { "POST /v2/users": { body: { result: [COMMITTEE_HUMAN] } } },
      }),
    });
    await assert.rejects(h.run(), error);
    assert.ok(!h.calls.some((call) => /\/password|\/totp|\/auth_factors|^(PUT|DELETE) /.test(call.key)));
    assert.equal(h.writes.length, 0);
  }
});

test("a singleton committee email hit must be the exact stage human before any write", async () => {
  for (const hit of [
    { ...COMMITTEE_HUMAN, username: "unrelated-doctor" },
    { ...COMMITTEE_HUMAN, details: { resourceOwner: "org-foreign" } },
    { ...COMMITTEE_HUMAN, human: undefined, machine: { name: "foreign" } },
    { ...COMMITTEE_HUMAN, human: { email: { email: "foreign@example.test" } } },
  ]) {
    const h = agentHarness({
      actor: "committee",
      adminSubject: "id-admin",
      routes: agentRoutes({
        factorReads: [],
        extra: {
          "POST /v2/users": { body: { result: [hit] } },
          "POST /management/v1/users/grants/_search": { body: { result: [] } },
          "POST /management/v1/users/id-agent/grants": { body: {} },
        },
      }),
    });
    await assert.rejects(h.run(), /expected stage human/);
    assert.ok(h.calls.every((call) => !/\/password|\/totp|\/auth_factors|\/grants$|^(PUT|DELETE) /.test(call.key)));
    assert.equal(h.writes.length, 0);
  }
});

test("#5118: a slot converges its own account and no other", async () => {
  for (const [slot, username] of [
    ["main", "golden.admin.agent@example.test"],
    ["pr-7", "golden.admin.agent.pr@example.test"],
  ]) {
    const staff = Object.fromEntries(STAGE_STAFF_ACCOUNTS.map((account, i) => [account.username, `id-other-${i}`]));
    const h = agentHarness({
      slot,
      staff,
      secrets: { DS_STAGE_AGENT_ADMIN_PASSWORD: "Stored-Pw-1!" },
      routes: agentRoutes({
        factorReads: [null, "AUTH_FACTOR_STATE_READY"],
        extra: {
          "POST /v2/users/id-agent/totp": { body: { uri: "u", secret: RFC_SECRET } },
          "POST /v2/users/id-agent/totp/verify": { body: {} },
        },
      }),
    });
    assert.deepEqual(await h.run(), { subject: "id-agent", totp: "enrolled" });
    assert.ok(!h.calls.some(({ key }) => key.includes("id-other-")), slot);
    const log = h.lines.join("\n");
    assert.ok(log.includes(`TOTP enrolled for ${username} (secret stored in ${stageStaffFor(slot).admin.secretsPath})`), log);
    for (const other of STAGE_STAFF_ACCOUNTS.filter((account) => account.username !== username))
      assert.ok(!log.includes(other.username) && !log.includes(other.secretsPath), other.username);
  }
});

test("#5118: a subject of any other staff account is refused before a write", async () => {
  for (const slot of ["main", "pr-7"]) {
    for (const actor of ["admin", "committee", "courses"]) {
      const own = stageStaffFor(slot)[actor];
      for (const other of STAGE_STAFF_ACCOUNTS.filter((account) => account !== own)) {
        const h = agentHarness({
          slot,
          actor,
          adminSubject: "id-admin",
          staff: { [other.username]: "id-agent" },
          routes: agentRoutes({ factorReads: ["AUTH_FACTOR_STATE_READY"] }),
        });
        await assert.rejects(h.run(), (err) =>
          err.message.includes(`${own.username} resolved to stage staff account ${other.username}`));
        assert.equal(h.writes.length, 0);
        assert.ok(!h.calls.some((call) => /\/password|\/totp|\/auth_factors|\/grants$|^(PUT|DELETE) /.test(call.key)));
      }
    }
  }
});

test("the live factor shape (state beside an empty `otp`) reads as READY and is kept", async () => {
  const routes = {
    ...agentRoutes({ factorReads: [] }),
    "POST /management/v1/users/id-agent/auth_factors/_search": {
      body: { result: [{ otp: {}, state: "AUTH_FACTOR_STATE_READY" }] },
    },
  };
  const h = agentHarness({
    secrets: { DS_STAGE_AGENT_ADMIN_PASSWORD: "Stored-Pw-1!", DS_STAGE_AGENT_ADMIN_TOTP_SECRET: RFC_SECRET },
    routes,
  });
  assert.equal((await h.run()).totp, "kept");
});

test("a removal the re-read cannot confirm is a hard failure, never an enrol on top", async () => {
  const h = agentHarness({
    secrets: { DS_STAGE_AGENT_ADMIN_PASSWORD: "Stored-Pw-1!" },
    routes: agentRoutes({
      factorReads: ["AUTH_FACTOR_STATE_READY", "AUTH_FACTOR_STATE_READY"],
      extra: { "DELETE /management/v1/users/id-agent/auth_factors/otp": { status: 404 } },
    }),
  });
  await assert.rejects(h.run(), /still holds a TOTP factor/);
  assert.ok(!h.calls.some((c) => c.key === "POST /v2/users/id-agent/totp"));
});

test("a verify the re-read does not confirm as READY is a hard failure", async () => {
  const h = agentHarness({
    secrets: { DS_STAGE_AGENT_ADMIN_PASSWORD: "Stored-Pw-1!" },
    routes: agentRoutes({
      factorReads: [null, "AUTH_FACTOR_STATE_NOT_READY"],
      extra: {
        "POST /v2/users/id-agent/totp": { body: { uri: "u", secret: RFC_SECRET } },
        "POST /v2/users/id-agent/totp/verify": { body: {} },
      },
    }),
  });
  await assert.rejects(h.run(), /not READY/);
});

test("a missing password is generated and persisted BEFORE the first IdP write", async () => {
  const h = agentHarness({
    secrets: {},
    routes: agentRoutes({
      factorReads: [null, "AUTH_FACTOR_STATE_READY"],
      extra: {
        "POST /v2/users/id-agent/totp": { body: { uri: "u", secret: RFC_SECRET } },
        "POST /v2/users/id-agent/totp/verify": { body: {} },
      },
    }),
  });
  await h.run();
  assert.equal(h.writes[0].DS_STAGE_AGENT_ADMIN_PASSWORD, "Generated-Pw-1!");
  const passwordWrite = h.calls.findIndex((c) => c.key === "POST /v2/users/id-agent/password");
  assert.ok(passwordWrite >= 0);
  assert.equal(h.writes[0].afterCalls, passwordWrite);
  const pw = h.calls[passwordWrite];
  assert.equal(pw.body.newPassword.password, "Generated-Pw-1!");
});

// --- per-slot storefront clients (003 EARS-60, ADR-0015 §4) -------------------

const BASE = "stage.example";

test("003 EARS-60: a slot's storefront client names exactly its own callback, post-logout, sign-in host and back-channel", () => {
  const config = storefrontClientConfig({ storefront: "academy", slot: "pr-12", baseDomain: BASE });
  assert.deepEqual(config.redirectUris, ["https://academy-pr-12.stage.example/auth/callback"]);
  assert.deepEqual(config.postLogoutRedirectUris, ["https://academy-pr-12.stage.example/"]);
  assert.deepEqual(config.loginVersion, { loginV2: { baseUri: "https://login-pr-12.stage.example" } });
  assert.equal(config.backChannelLogoutUri, "https://api-pr-12.stage.example/v1/auth/back-channel-logout");
  assert.equal(config.authMethodType, "OIDC_AUTH_METHOD_TYPE_PRIVATE_KEY_JWT");
  assert.equal(config.devMode, false);
  assert.equal("name" in config, false);
  const doctor = storefrontClientConfig({ storefront: "doctor", slot: "pr-12", baseDomain: BASE });
  assert.deepEqual(doctor.redirectUris, ["https://doctor-pr-12.stage.example/auth/callback"]);
});

test("003 EARS-60: a wildcard base domain or an unknown storefront is refused, never registered", () => {
  assert.throws(
    () => storefrontClientConfig({ storefront: "academy", slot: "pr-1", baseDomain: "*.example" }),
    IdpError,
  );
  assert.throws(
    () => storefrontClientConfig({ storefront: "admin", slot: "pr-1", baseDomain: BASE }),
    IdpError,
  );
});

test("003 EARS-60: the plan creates a live slot's absent clients, keeps converged ones, updates drift and removes a gone slot's", () => {
  const converged = (storefront, slot) => ({
    id: `id-${storefront}-${slot}`,
    name: storefrontAppName(storefront, slot),
    oidcConfig: storefrontClientConfig({ storefront, slot, baseDomain: BASE }),
  });
  const drifted = {
    ...converged("doctor", "main"),
    oidcConfig: {
      ...storefrontClientConfig({ storefront: "doctor", slot: "main", baseDomain: BASE }),
      redirectUris: [
        "https://doctor-main.stage.example/auth/callback",
        "https://evil.example/auth/callback",
      ],
    },
  };
  const plan = planStorefrontClients({
    slots: ["main", "pr-7"],
    baseDomain: BASE,
    existing: [
      converged("academy", "main"),
      drifted,
      converged("academy", "pr-3"),
      // Never touched: the shared headless app and the dev-default clients.
      { id: "headless", name: "ds-platform-dev" },
      { id: "dev-academy", name: "ds-storefront-academy" },
    ],
  });
  assert.deepEqual(
    plan.create.map((item) => item.name),
    ["ds-storefront-academy-pr-7", "ds-storefront-doctor-pr-7"],
  );
  assert.deepEqual(plan.update.map((item) => item.appId), ["id-doctor-main"]);
  assert.deepEqual(plan.update[0].body.redirectUris, ["https://doctor-main.stage.example/auth/callback"]);
  assert.deepEqual(plan.remove, [{ appId: "id-academy-pr-3", name: "ds-storefront-academy-pr-3" }]);
  assert.equal(plan.keep, 1);
});

test("003 EARS-60: the converge creates, rewrites and deletes over the IdP and leaves the headless app alone", async () => {
  const calls = [];
  const client = createIdpClient({
    fetch: stubFetch(
      {
        "POST /management/v1/projects/_search": {
          body: { result: [{ id: "p1", name: "ds-platform-dev" }] },
        },
        "POST /management/v1/projects/p1/apps/_search": {
          body: {
            result: [
              { id: "a1", name: "ds-platform-dev" },
              { id: "old", name: "ds-storefront-doctor-pr-3", oidcConfig: {} },
            ],
          },
        },
        "POST /management/v1/projects/p1/apps/oidc": { body: { appId: "new", clientId: "c" } },
        "DELETE /management/v1/projects/p1/apps/old": { body: {} },
      },
      calls,
    ),
    baseUrl: "https://id.stage.example",
    pat: "pat-value",
  });
  const lines = [];
  const result = await convergeStorefrontClients({
    client,
    slots: ["pr-9"],
    baseDomain: BASE,
    log: (line) => lines.push(line),
  });
  const keys = calls.map((call) => call.key);
  assert.equal(calls[1].body.queries[0].nameQuery.method, "TEXT_QUERY_METHOD_STARTS_WITH");
  assert.deepEqual(
    calls.filter((call) => call.key.endsWith("/apps/oidc")).map((call) => call.body.name),
    ["ds-storefront-academy-pr-9", "ds-storefront-doctor-pr-9"],
  );
  assert.ok(keys.includes("DELETE /management/v1/projects/p1/apps/old"));
  assert.ok(!keys.some((key) => key.includes("/apps/a1")));
  assert.equal(result.create.length, 2);
  assert.ok(!lines.join(" ").includes("pat-value"));
});

test("003 EARS-60: a failed storefront client write aborts the converge", async () => {
  const client = createIdpClient({
    fetch: stubFetch({
      "POST /management/v1/projects/_search": {
        body: { result: [{ id: "p1", name: "ds-platform-dev" }] },
      },
      "POST /management/v1/projects/p1/apps/_search": { body: { result: [] } },
      "POST /management/v1/projects/p1/apps/oidc": { status: 500, body: {} },
    }),
    baseUrl: "https://id.stage.example",
    pat: "pat-value",
  });
  await assert.rejects(
    convergeStorefrontClients({ client, slots: ["pr-9"], baseDomain: BASE }),
    IdpError,
  );
});

test("003 EARS-60: the converge reports each live slot's storefront client ids — kept ones from the search, created ones from the create answer", async () => {
  const client = createIdpClient({
    fetch: stubFetch({
      "POST /management/v1/projects/_search": {
        body: { result: [{ id: "p1", name: "ds-platform-dev" }] },
      },
      "POST /management/v1/projects/p1/apps/_search": {
        body: {
          result: [
            {
              id: "d9",
              name: "ds-storefront-doctor-pr-9",
              oidcConfig: {
                ...storefrontClientConfig({ storefront: "doctor", slot: "pr-9", baseDomain: BASE }),
                clientId: "client-doctor-pr-9",
              },
            },
          ],
        },
      },
      "POST /management/v1/projects/p1/apps/oidc": {
        body: { appId: "a9", clientId: "client-academy-pr-9" },
      },
    }),
    baseUrl: "https://id.stage.example",
    pat: "pat-value",
  });
  const result = await convergeStorefrontClients({ client, slots: ["pr-9"], baseDomain: BASE });
  assert.deepEqual(slotStorefrontClientIds(result, "pr-9"), {
    academy: "client-academy-pr-9",
    doctor: "client-doctor-pr-9",
  });
  // 3172: the app ids too — the client keys hang off the app, not the client id.
  assert.deepEqual(result.appIds, {
    "ds-storefront-academy-pr-9": "a9",
    "ds-storefront-doctor-pr-9": "d9",
  });
  assert.throws(() => slotStorefrontClientIds(result, "pr-4"), IdpError);
});
