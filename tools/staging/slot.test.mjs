// tools/staging/slot.test.mjs — Issue #2194 (the slot tool on the production
// deploy shape; staging tech spec §3 «Slots», §5 «Converge», §8 step 4).
//
// The regressions these lock: a slot name never reaches raw SQL, a shell argument
// or a hostname unvalidated; two slots never share a Redis logical database, and
// the allocation does not depend on the order docker happened to list containers
// in; the fourth preview is refused; `main` is never cloned or dropped; the live
// docker state — not a registry file — is the single authority on which slots are
// up; a teardown never removes an image another live slot is still running; and
// every remote command is rendered as TEXT (quoted, heredoc'd) rather than executed
// locally. All offline — every effect is injected.

import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { GOLDEN_SUBJECTS_PATH, GOLDEN_SUBJECT_ENV_VARS } from "./idp.mjs";
import { terminateBackendsStatement } from "./golden-db.mjs";
import { BOX_ENTRYPOINTS, DS_RELEASE_BIN } from "../deploy/lib/remote.mjs";
import {
  BUILD_CACHE_RESERVED_SPACE,
  CADDY_CONTAINER,
  GC_FREE_SPACE_FLOOR_BYTES,
  IMAGE_RETENTION,
  MINIO_CONTAINER,
  PREVIEW_SLOT_CAP,
  FLOOR_KEEP_NEWEST,
  REDIS_CONTAINER,
  SLOT_ENV_DIR,
  STAGE_ENV_FILE,
  SLOT_LOG_PATH,
  SlotError,
  agentAdminCodeOutput,
  allocateRedisDatabase,
  assertImagesBoot,
  assertPreviewCapacity,
  assertRunningVerdict,
  assertSlotName,
  basicAuthHeader,
  IMAGE_REGISTRY,
  IMAGES_WORKFLOW,
  REGISTRY_PULL_TOKEN_FILE,
  assertImageDigests,
  imageDigestScript,
  pullCommandPlan,
  registryLogoutCommand,
  SLOT_DOWN_IMAGE_TAG,
  resolveRecordedImages,
  selectImagesRun,
  validateImageManifest,
  caddyAttachCommand,
  caddyDetachCommand,
  caddyIsAttached,
  cloneDatabaseStatements,
  composeBase,
  downCommandPlan,
  composeProjectName,
  containerAliases,
  databaseAction,
  desiredRedirectSetAt,
  dropDatabaseStatements,
  healthVerdict,
  migrateCommandPlan,
  parseArgs,
  boxEnvKeysScript,
  parseEnvFile,
  parseLiveSlots,
  liveSlotsScript,
  planFreeSpaceFloor,
  freeSpaceFloorScript,
  registryRecordsScript,
  planResetIdentities,
  planSlotDown,
  planSlotReset,
  planSlotUp,
  planUnreferencedImageGc,
  pruneScript,
  quoteCommand,
  remoteWriteScript,
  requiredOperatorPassword,
  assertCaptchaCoherent,
  boxEntrypointsCheckScript,
  renderIdpRedirectUris,
  renderSlotDownEnv,
  renderSlotEnv,
  renderSlotSignInEnv,
  renderSlotInternalEnv,
  convergeSlotSignInEnv,
  slotClientKeysOf,
  resetIdentitiesLogLine,
  resetLogLine,
  resolveDesiredRedirectSet,
  resolveIdpBaseUrl,
  runSlotCommand,
  runSlotPlan,
  seedCommandPlan,
  shaInOriginMain,
  shortSha,
  s3Hostname,
  slotBucketCreateCommand,
  slotBucketName,
  slotBucketRemoveCommand,
  slotComposeFile,
  slotDatabaseName,
  slotEnvPath,
  slotSignInEnvPath,
  slotInternalEnvPath,
  slotTelegramEnvPath,
  slotHostnames,
  slotNetworkName,
  slotServiceSet,
  slotReleaseEnv,
  slotTreeDir,
  slotsWithClosedPrs,
  verifyImagesScript,
  verifyRunningScript,
} from "./slot.mjs";
import { PR_IMAGES_LABEL, RECORDED_IMAGE_NAMES } from "../deploy/lib/registry.mjs";

const BASE = "stage.doctor.school";
const SHA = "0123456789abcdef0123456789abcdef01234567";
const SHA2 = "89abcdef0123456789abcdef0123456789abcdef";

/** A recorded image set, as `runtime-images.yml` writes it into `images-<sha>.json`. */
const digestOf = (hex) => `sha256:${hex.repeat(64)}`;
const recordedImages = (prefix) =>
  Object.freeze({
    api: `${IMAGE_REGISTRY}/${prefix}api@${digestOf("a")}`,
    "api-migrate": `${IMAGE_REGISTRY}/${prefix}api-migrate@${digestOf("b")}`,
    portal: `${IMAGE_REGISTRY}/${prefix}portal@${digestOf("c")}`,
    admin: `${IMAGE_REGISTRY}/${prefix}admin@${digestOf("d")}`,
    doctor: `${IMAGE_REGISTRY}/${prefix}doctor@${digestOf("e")}`,
    login: `${IMAGE_REGISTRY}/${prefix}login@${digestOf("f")}`,
  });
const IMAGES = recordedImages("");
const PR_IMAGES = recordedImages("pr/");

/** The five tool-owned subject ids the golden-identity converge returns. */
const SUBJECTS = Object.fromEntries(
  GOLDEN_SUBJECT_ENV_VARS.map((name, index) => [name, `sub-${index + 1}`]),
);

/** What `parseLiveSlots` produces: the live compose projects and their images. */
function live(entries) {
  return Object.fromEntries(
    Object.entries(entries).map(([slot, images]) => [slot, { images }]),
  );
}

const SLOT_IMAGES = (sha) => [
  `ds-api:${sha}`,
  `ds-portal:${sha}`,
  `ds-admin:${sha}`,
  `ds-doctor:${sha}`,
];

function labels(plan) {
  return plan.steps.map((step) => step.label);
}

function stepOf(plan, label) {
  const step = plan.steps.find((entry) => entry.label === label);
  assert.ok(step, `no step labelled "${label}" in ${JSON.stringify(labels(plan))}`);
  return step;
}

// --- names -------------------------------------------------------------------

test("a slot name is `main` or `pr-<N>` and nothing else", () => {
  assert.equal(assertSlotName("main"), "main");
  assert.equal(assertSlotName("pr-2034"), "pr-2034");
  for (const bad of ["", "pr-0", "PR-1", "pr-01", "main; DROP", "../etc", undefined]) {
    assert.throws(() => assertSlotName(bad), SlotError);
  }
});

test("the compose project and network of a slot are derived from its name", () => {
  assert.equal(composeProjectName("pr-7"), "slot-pr-7");
  assert.equal(slotNetworkName("pr-7"), "slot-pr-7");
});

test("the slot database name passes the golden-db identifier guard", () => {
  assert.equal(slotDatabaseName("main"), "ds_main");
  assert.equal(slotDatabaseName("pr-2034"), "ds_pr_2034");
});

test("the five hostnames of a slot follow the wildcard record — the sign-in host is login-<slot>", () => {
  assert.deepEqual(slotHostnames("pr-7", BASE), {
    academy: `academy-pr-7.${BASE}`,
    doctor: `doctor-pr-7.${BASE}`,
    admin: `admin-pr-7.${BASE}`,
    api: `api-pr-7.${BASE}`,
    login: `login-pr-7.${BASE}`,
  });
  assert.throws(() => slotHostnames("pr-7", "not a domain"), SlotError);
});

test("container aliases are exactly what the Caddy (slot) snippet dials", () => {
  assert.deepEqual(containerAliases("pr-7"), {
    api: "pr-7-api",
    portal: "pr-7-portal",
    doctor: "pr-7-doctor",
    admin: "pr-7-admin",
    login: "pr-7-login",
    centrifugo: "pr-7-centrifugo",
  });
});

// --- the slot's sign-in host (#3171, ADR-0015 §4) -----------------------------

const recordKeyIn = (text) => text.match(/^SIGN_IN_RECORD_KEY=(.+)$/m)?.[1];

test("3171: the slot env carries the sign-in host's non-secret half — its own origin and the storefront /login pages", () => {
  const env = renderSlotEnv({ slot: "pr-7", sha: SHA, baseDomain: BASE, redisDb: 3, goldenSubjects: SUBJECTS });
  const lines = env.split("\n");
  assert.ok(lines.includes(`IDP_SIGN_IN_BASE_URI=https://login-pr-7.${BASE}`));
  assert.ok(lines.includes(`SIGN_IN_ACADEMY_LOGIN_URL=https://academy-pr-7.${BASE}/login`));
  // EARS-67: the doctor storefront's /login is also the direct-visit fallback.
  assert.ok(lines.includes(`SIGN_IN_DOCTOR_LOGIN_URL=https://doctor-pr-7.${BASE}/login`));
  assert.doesNotMatch(env, /SIGN_IN_RECORD_KEY|IDP_(ACADEMY|DOCTOR)_CLIENT_ID/);
});

const KEYS = { academy: "a2V5LWE=", doctor: "a2V5LWQ=" };

test("3171: the sign-in env is the slot's secret half — client ids plus a per-slot record key, kept across converges", () => {
  assert.equal(slotSignInEnvPath("pr-7"), "/etc/ds-platform/slots/pr-7.sign-in.env");
  const ids = { academy: "client-a", doctor: "client-d" };
  const first = renderSlotSignInEnv({ slot: "pr-7", clientIds: ids, clientKeys: KEYS, existing: "" });
  assert.match(first, /^IDP_ACADEMY_CLIENT_ID=client-a$/m);
  assert.match(first, /^IDP_DOCTOR_CLIENT_ID=client-d$/m);
  const key = recordKeyIn(first);
  assert.equal(Buffer.from(key, "base64").length, 32, "a fresh 32-byte AES-256-GCM key");
  // A re-converge keeps the key (records sealed under it stay readable)...
  assert.equal(renderSlotSignInEnv({ slot: "pr-7", clientIds: ids, clientKeys: KEYS, existing: first }), first);
  // ...and another slot never shares it.
  assert.notEqual(recordKeyIn(renderSlotSignInEnv({ slot: "pr-8", clientIds: ids, clientKeys: KEYS, existing: "" })), key);
  // A malformed stored key is replaced, never handed to an api that refuses to boot on it.
  const replaced = renderSlotSignInEnv({ slot: "pr-7", clientIds: ids, clientKeys: KEYS, existing: "SIGN_IN_RECORD_KEY=short\n" });
  assert.equal(Buffer.from(recordKeyIn(replaced), "base64").length, 32);
  assert.throws(() => renderSlotSignInEnv({ slot: "pr-7", clientIds: { academy: "x" }, clientKeys: KEYS, existing: "" }), SlotError);
  assert.throws(() => renderSlotSignInEnv({ slot: "pr-7", clientIds: ids, clientKeys: { academy: "k" }, existing: "" }), SlotError);
});

const tokenIn = (env) => /^INTERNAL_API_TOKEN=(.+)$/m.exec(env)?.[1] ?? "";

test("3172: the sign-in env carries the client keys and a per-slot INTERNAL_API_TOKEN, kept across converges", () => {
  const ids = { academy: "client-a", doctor: "client-d" };
  const first = renderSlotSignInEnv({ slot: "pr-7", clientIds: ids, clientKeys: KEYS, existing: "" });
  assert.match(first, /^IDP_ACADEMY_CLIENT_KEY=a2V5LWE=$/m);
  assert.match(first, /^IDP_DOCTOR_CLIENT_KEY=a2V5LWQ=$/m);
  const token = tokenIn(first);
  assert.ok(Buffer.byteLength(token) >= 32, "the api refuses a token under 32 bytes");
  // Kept across a re-converge (the storefront servers keep authenticating)...
  assert.equal(tokenIn(renderSlotSignInEnv({ slot: "pr-7", clientIds: ids, clientKeys: KEYS, existing: first })), token);
  // ...never shared with another slot, and a too-short stored token is replaced.
  assert.notEqual(tokenIn(renderSlotSignInEnv({ slot: "pr-8", clientIds: ids, clientKeys: KEYS, existing: "" })), token);
  const short = renderSlotSignInEnv({ slot: "pr-7", clientIds: ids, clientKeys: KEYS, existing: "INTERNAL_API_TOKEN=short\n" });
  assert.ok(Buffer.byteLength(tokenIn(short)) >= 32);
  assert.deepEqual(slotClientKeysOf(first), KEYS);
});

const KEY_MARKER = "PRIVATE-KEY-MATERIAL";
const keyFile = (keyId, appId) =>
  Buffer.from(
    JSON.stringify({ type: "application", keyId, key: `${KEY_MARKER}-${keyId}`, appId, clientId: `${appId}@ds` }),
  ).toString("base64");
/** A fake IdP client over the two key routes: ListAppKeys answers `listed[appId]`. */
function fakeKeyIdp({ listed = {}, addFails = false } = {}) {
  const calls = [];
  return {
    calls,
    async request(method, path, body) {
      calls.push(`${method} ${path}`);
      const match = /^\/management\/v1\/projects\/p1\/apps\/([^/]+)\/keys(\/_search)?$/.exec(path);
      if (!match || method !== "POST") throw new Error(`unrouted ${method} ${path}`);
      if (match[2]) return { result: (listed[match[1]] ?? []).map((id) => ({ id })) };
      assert.deepEqual(body, { type: "KEY_TYPE_JSON" });
      if (addFails) throw new Error(`${method} ${path} answered 500`);
      return { id: `new-${match[1]}`, keyDetails: keyFile(`new-${match[1]}`, match[1]) };
    },
  };
}
const CONVERGED = {
  projectId: "p1",
  clientIds: { "ds-storefront-academy-pr-7": "client-a", "ds-storefront-doctor-pr-7": "client-d" },
  appIds: { "ds-storefront-academy-pr-7": "app-a", "ds-storefront-doctor-pr-7": "app-d" },
};
const lineOf = (env, name) => new RegExp(`^${name}=(.*)$`, "m").exec(env)?.[1];

test("3172: the slot converge mints absent client keys straight into the written file and logs only key ids", async () => {
  const written = [];
  const internal = [];
  const lines = [];
  await convergeSlotSignInEnv({
    client: fakeKeyIdp(),
    result: CONVERGED,
    slot: "pr-7",
    readExisting: async () => "",
    write: async (contents) => written.push(contents),
    writeInternal: async (contents) => internal.push(contents),
    log: (line) => lines.push(line),
  });
  assert.equal(written.length, 1);
  assert.equal(internal.length, 1);
  // The storefront servers' file carries the api's token and nothing else.
  assert.equal(lineOf(internal[0], "INTERNAL_API_TOKEN"), tokenIn(written[0]));
  assert.deepEqual(
    internal[0].split(/\r?\n/).filter((line) => line && !line.startsWith("#")),
    [`INTERNAL_API_TOKEN=${tokenIn(written[0])}`],
  );
  assert.equal(lineOf(written[0], "IDP_ACADEMY_CLIENT_KEY"), keyFile("new-app-a", "app-a"));
  assert.equal(lineOf(written[0], "IDP_DOCTOR_CLIENT_KEY"), keyFile("new-app-d", "app-d"));
  const log = lines.join("\n");
  assert.ok(!log.includes(KEY_MARKER), "no key material in the log");
  assert.ok(!log.includes(keyFile("new-app-a", "app-a")));
  assert.ok(!log.includes(tokenIn(written[0])), "no token in the log");
  assert.match(log, /key new-app-a minted/);
  assert.match(log, /internal api token minted/);
});

test("3172: the slot converge keeps a stored key still listed on its app and replaces a revoked one", async () => {
  const existing = [
    `IDP_ACADEMY_CLIENT_KEY=${keyFile("old-a", "app-a")}`,
    `IDP_DOCTOR_CLIENT_KEY=${keyFile("old-d", "app-d")}`,
    `INTERNAL_API_TOKEN=${"t".repeat(44)}`,
    "",
  ].join("\n");
  const client = fakeKeyIdp({ listed: { "app-a": ["x", "old-a"], "app-d": [] } });
  const written = [];
  const internal = [];
  const lines = [];
  await convergeSlotSignInEnv({
    client,
    result: CONVERGED,
    slot: "pr-7",
    readExisting: async () => existing,
    write: async (contents) => written.push(contents),
    writeInternal: async (contents) => internal.push(contents),
    log: (line) => lines.push(line),
  });
  assert.equal(lineOf(internal[0], "INTERNAL_API_TOKEN"), "t".repeat(44), "the kept token is the one sliced out");
  assert.ok(!client.calls.includes("POST /management/v1/projects/p1/apps/app-a/keys"), "a kept key is not re-minted");
  assert.equal(lineOf(written[0], "IDP_ACADEMY_CLIENT_KEY"), keyFile("old-a", "app-a"));
  assert.equal(lineOf(written[0], "IDP_DOCTOR_CLIENT_KEY"), keyFile("new-app-d", "app-d"));
  assert.equal(tokenIn(written[0]), "t".repeat(44));
  assert.ok(!lines.join("\n").includes(KEY_MARKER));
  assert.match(lines.join("\n"), /key old-a kept/);
  assert.match(lines.join("\n"), /internal api token kept/);
});

test("3172: a client key the IdP cannot produce refuses the slot converge before anything is written", async () => {
  const written = [];
  const attempt = (client, result) =>
    convergeSlotSignInEnv({
      client,
      result,
      slot: "pr-7",
      readExisting: async () => "",
      write: async (contents) => written.push(contents),
      writeInternal: async (contents) => written.push(contents),
    });
  await assert.rejects(attempt(fakeKeyIdp({ addFails: true }), CONVERGED), SlotError);
  await assert.rejects(attempt(fakeKeyIdp(), { ...CONVERGED, appIds: {} }), SlotError);
  assert.deepEqual(written, []);
});

test("3172: the internal env is the token-only slice of the sign-in env; no key ever reaches it", () => {
  assert.equal(slotInternalEnvPath("pr-7"), "/etc/ds-platform/slots/pr-7.internal.env");
  const signIn = renderSlotSignInEnv({
    slot: "pr-7",
    clientIds: { academy: "client-academy-7", doctor: "client-doctor-7" },
    clientKeys: KEYS,
    existing: "",
  });
  const internal = renderSlotInternalEnv({ slot: "pr-7", signInEnv: signIn });
  assert.equal(lineOf(internal, "INTERNAL_API_TOKEN"), tokenIn(signIn));
  for (const name of ["IDP_ACADEMY_CLIENT_KEY", "IDP_DOCTOR_CLIENT_KEY", "SIGN_IN_RECORD_KEY", "IDP_ACADEMY_CLIENT_ID"]) {
    assert.equal(lineOf(internal, name), undefined, `${name} is not in the internal env`);
    assert.ok(!internal.includes(lineOf(signIn, name)), `${name}'s value is not in the internal env`);
  }
  assert.throws(() => renderSlotInternalEnv({ slot: "pr-7", signInEnv: "INTERNAL_API_TOKEN=short" }), SlotError);
});

test("3172: in the slot compose only the api mounts the sign-in env; portal and doctor mount only the internal env", () => {
  const compose = readFileSync(new URL("../../infra/deploy/compose/slot/compose.yml", import.meta.url), "utf8");
  const serviceBlock = (name) => {
    const start = compose.search(new RegExp(`^  ${name}:$`, "m"));
    assert.ok(start >= 0, `service ${name}`);
    const rest = compose.slice(start + 1);
    const next = rest.search(/^ {2}[a-z][a-z0-9-]*:$/m);
    return next < 0 ? rest : rest.slice(0, next);
  };
  const mounts = (block) => [...block.matchAll(/^\s+- (\/etc\/ds-platform\/\S+)$/gm)].map((m) => m[1]);
  const signIn = "/etc/ds-platform/slots/${SLOT:?}.sign-in.env";
  const internal = "/etc/ds-platform/slots/${SLOT:?}.internal.env";
  assert.ok(mounts(serviceBlock("api")).includes(signIn));
  for (const storefront of ["portal", "doctor"]) {
    assert.ok(!mounts(serviceBlock(storefront)).includes(signIn), `${storefront} must not mount the sign-in env`);
    assert.ok(mounts(serviceBlock(storefront)).includes(internal), `${storefront} mounts the internal env`);
  }
});

test("4165: only the slot api mounts the optional per-slot Telegram env; no rendered env carries the bot token", () => {
  const compose = readFileSync(new URL("../../infra/deploy/compose/slot/compose.yml", import.meta.url), "utf8");
  const optional = /- path: \/etc\/ds-platform\/slots\/\$\{SLOT:\?\}\.telegram\.env\n\s+required: false\n/g;
  const hits = [...compose.matchAll(optional)];
  assert.equal(hits.length, 1, "exactly one optional Telegram env mount");
  const apiStart = compose.search(/^ {2}api:$/m);
  const nextService = compose.slice(apiStart + 1).search(/^ {2}[a-z][a-z0-9-]*:$/m) + apiStart + 1;
  assert.ok(hits[0].index > apiStart && hits[0].index < nextService, "the api mounts it");
  const text = renderSlotEnv({ slot: "pr-7", sha: SHA, baseDomain: BASE, redisDb: 4, goldenSubjects: SUBJECTS });
  assert.doesNotMatch(text, /TELEGRAM_/);
});

test("5178: the slot api reconciles Kinescope every minute, and production keeps the default", () => {
  const compose = (name) => readFileSync(new URL(`../../infra/deploy/compose/${name}/compose.yml`, import.meta.url), "utf8");
  const slot = compose("slot");
  const setting = [...slot.matchAll(/^ {6}KINESCOPE_RECONCILE_EVERY_MIN: (.*)$/gm)];
  assert.deepEqual(setting.map((m) => m[1]), ['"1"']);
  const apiStart = slot.search(/^ {2}api:$/m);
  const nextService = slot.slice(apiStart + 1).search(/^ {2}[a-z][a-z0-9-]*:$/m) + apiStart + 1;
  assert.ok(setting[0].index > apiStart && setting[0].index < nextService, "the api gets it");
  assert.doesNotMatch(compose("api-prod"), /KINESCOPE_RECONCILE_EVERY_MIN/);
});

test("3171: up converges the slot's storefront clients and writes the sign-in env BEFORE the api starts", () => {
  const plan = planSlotUp({
    slot: "pr-7",
    sha: SHA,
    images: IMAGES,
    liveSlots: {},
    baseDomain: BASE,
    databaseExists: false,
    subjects: SUBJECTS,
    actor: "tech-lead",
  });
  const label = "converge the slot's sign-in host clients and env";
  const signIn = stepOf(plan, label);
  assert.equal(signIn.kind, "idp");
  assert.equal(signIn.op, "sign-in-host");
  assert.equal(signIn.membership, "include");
  assert.ok(labels(plan).indexOf(label) < labels(plan).indexOf("up -d"));
});

test("4165: down of a preview removes the slot's Telegram connector env; main keeps its own", () => {
  assert.equal(slotTelegramEnvPath("pr-7"), "/etc/ds-platform/slots/pr-7.telegram.env");
  const plan = planSlotDown({ slot: "pr-7", liveSlots: {}, baseDomain: BASE });
  assert.deepEqual(stepOf(plan, "remove telegram env").command, ["sudo", "rm", "-f", slotTelegramEnvPath("pr-7")]);
  assert.ok(labels(plan).indexOf("compose down") < labels(plan).indexOf("remove telegram env"));
  assert.ok(!labels(planSlotDown({ slot: "main", liveSlots: {}, baseDomain: BASE })).includes("remove telegram env"));
});

test("3171: down keeps compose loadable without the sign-in env and removes a preview's", () => {
  const plan = planSlotDown({ slot: "pr-7", liveSlots: {}, baseDomain: BASE });
  const ensure = stepOf(plan, "ensure sign-in env");
  // touch: never truncates a kept key (main's survives its own down).
  assert.deepEqual(ensure.command, ["sudo", "touch", slotSignInEnvPath("pr-7"), slotInternalEnvPath("pr-7")]);
  assert.ok(labels(plan).indexOf("ensure sign-in env") < labels(plan).indexOf("compose down"));
  assert.deepEqual(stepOf(plan, "remove sign-in env").command, [
    "sudo",
    "rm",
    "-f",
    slotSignInEnvPath("pr-7"),
    slotInternalEnvPath("pr-7"),
  ]);
  assert.ok(!labels(planSlotDown({ slot: "main", liveSlots: {}, baseDomain: BASE })).includes("remove sign-in env"));
});

test("a SHA that is not a full lowercase hex commit id is refused", () => {
  assert.equal(shortSha(SHA), SHA.slice(0, 7));
  for (const bad of ["", "abc", SHA.toUpperCase(), `${SHA}0`]) {
    assert.throws(() => shortSha(bad), SlotError);
  }
});

test("the slot tree and its compose file live under $HOME, one directory per slot", () => {
  assert.equal(slotTreeDir("pr-7"), "$HOME/ds-platform.slots/pr-7");
  assert.equal(
    slotComposeFile("pr-7"),
    "$HOME/ds-platform.slots/pr-7/infra/deploy/compose/slot/compose.yml",
  );
  assert.throws(() => slotTreeDir("../etc"), SlotError);
});

// --- live docker state replaces the registry ---------------------------------

test("live slots are read off the compose project label, never off a registry file", () => {
  const parsed = parseLiveSlots(
    [
      `slot-main\tds-api:${SHA}`,
      `slot-main\tds-portal:${SHA}`,
      `slot-main\tds-api:${SHA}`,
      `slot-pr-7\tds-api:${SHA2}`,
      `stg-infra\tcaddy:2`,
      "\tsome/dangling:latest",
      "",
    ].join("\n"),
  );
  assert.deepEqual(Object.keys(parsed).sort(), ["main", "pr-7"]);
  assert.deepEqual(parsed.main.images, [`ds-api:${SHA}`, `ds-portal:${SHA}`]);
  assert.deepEqual(parsed["pr-7"].images, [`ds-api:${SHA2}`]);
});

test("a compose project that is not a slot is never mistaken for one", () => {
  const parsed = parseLiveSlots(`slot-pr-0\tds-api:${SHA}\nslot-nope\tds-api:${SHA}`);
  assert.deepEqual(parsed, {});
});

test("main owns Redis database 0 and a preview never does", () => {
  assert.equal(allocateRedisDatabase("main", live({})), 0);
  assert.notEqual(allocateRedisDatabase("pr-1", live({})), 0);
});

test("the Redis database of a preview is deterministic", () => {
  assert.equal(allocateRedisDatabase("pr-1", live({})), 1 + (1 % 15));
  assert.equal(allocateRedisDatabase("pr-2034", live({})), 1 + (2034 % 15));
});

test("a taken Redis database is probed past, never shared", () => {
  // `pr-1` and `pr-16` both start at 1 + (N % 15) = 2.
  const slots = live({ "pr-1": [], "pr-16": [] });
  const first = allocateRedisDatabase("pr-1", slots);
  const second = allocateRedisDatabase("pr-16", slots);
  assert.notEqual(first, second);
});

test("Redis allocation does not depend on the order docker listed the slots", () => {
  const a = live({ "pr-1": [], "pr-16": [], "pr-31": [] });
  const b = live({ "pr-31": [], "pr-1": [], "pr-16": [] });
  for (const slot of ["pr-1", "pr-16", "pr-31"]) {
    assert.equal(allocateRedisDatabase(slot, a), allocateRedisDatabase(slot, b));
  }
  // …and the three are still mutually exclusive.
  const assigned = ["pr-1", "pr-16", "pr-31"].map((slot) => allocateRedisDatabase(slot, a));
  assert.equal(new Set(assigned).size, 3);
});

test("`main` never counts against the preview cap, and the fourth preview is refused", () => {
  const full = live({ main: [], "pr-1": [], "pr-2": [], "pr-3": [] });
  assert.equal(assertPreviewCapacity("main", full), "main");
  // An already-live preview converging again is not a fourth one.
  assert.equal(assertPreviewCapacity("pr-2", full), "pr-2");
  assert.throws(() => assertPreviewCapacity("pr-9", full), SlotError);
  assert.equal(PREVIEW_SLOT_CAP, 3);
});

// --- shell rendering ---------------------------------------------------------

test("a command is rendered as quoted TEXT, and `$HOME` is the one expansion kept", () => {
  assert.equal(quoteCommand(["sudo", "docker", "ps", "-a"]), "sudo docker ps -a");
  assert.equal(quoteCommand(["echo", "a b"]), "echo 'a b'");
  assert.equal(quoteCommand(["echo", "it's"]), "echo 'it'\\''s'");
  assert.equal(quoteCommand(["echo", "$USER"]), "echo '$USER'");
  assert.equal(
    quoteCommand(["ls", "$HOME/ds-platform.slots/pr-7"]),
    "ls $HOME/ds-platform.slots/pr-7",
  );
  assert.equal(
    quoteCommand(["sudo", "BUILDX_NO_DEFAULT_ATTESTATIONS=1", "docker", "compose", "build"]),
    "sudo BUILDX_NO_DEFAULT_ATTESTATIONS=1 docker compose build",
  );
});

test("a remote write is a root-owned heredoc, never a redirect the caller owns", () => {
  const script = remoteWriteScript("/etc/ds-platform/slots/main.env", "SLOT=main\n", 0o640);
  assert.match(script, /^sudo mkdir -p \/etc\/ds-platform\/slots$/m);
  assert.match(script, /^sudo tee \/etc\/ds-platform\/slots\/main\.env >\/dev\/null <<'DS_SLOT_EOF'$/m);
  assert.match(script, /^SLOT=main$/m);
  assert.match(script, /^DS_SLOT_EOF$/m);
  assert.match(script, /^sudo chmod 0640 \/etc\/ds-platform\/slots\/main\.env$/m);
  // `sudo cat > path` would redirect as the CALLING user and fail on a root-owned
  // directory — the whole reason this is `tee`.
  assert.ok(!/cat >/.test(script));
});

test("a 0600 write sets the mode before any byte lands — no umask window (#2531)", () => {
  const path = "/etc/ds-platform/stage-agent-admin.env";
  const lines = remoteWriteScript(path, "K=secret\n", 0o600).split("\n");
  const create = lines.indexOf(`sudo test -e ${path} || sudo install -m 0600 /dev/null ${path}`);
  const chmod = lines.indexOf(`sudo chmod 0600 ${path}`);
  const tee = lines.findIndex((line) => line.startsWith(`sudo tee ${path} `));
  assert.ok(create > 0 && chmod > create && tee > chmod, lines.join("\n"));
});

test("an append never truncates, and the delimiter can never be forged", () => {
  const appended = remoteWriteScript("/var/log/ds-platform/slot.log", "line\n", 0o640, {
    append: true,
  });
  assert.match(appended, /^sudo tee -a \/var\/log\/ds-platform\/slot\.log >\/dev\/null <<'DS_SLOT_EOF'$/m);
  assert.throws(
    () => remoteWriteScript("/tmp/x", "a\nDS_SLOT_EOF\nb\n", 0o640),
    SlotError,
  );
  // A body that does not end in a newline would silently gain one from the heredoc,
  // so the bytes on the box would differ from the bytes that were rendered.
  assert.throws(() => remoteWriteScript("/tmp/x", "no trailing newline", 0o640), SlotError);
});

test("a narrowed box env read prints the named keys only and never lets a name into the shell", () => {
  assert.equal(
    boxEnvKeysScript("/etc/ds-platform/stage.env", ["STAGE_BASE_DOMAIN", "STAGE_GATE_TOKEN"]),
    "sudo sed -nE '/^[[:space:]]*(export[[:space:]]+)?(STAGE_BASE_DOMAIN|STAGE_GATE_TOKEN)[[:space:]]*=/p' " +
      "/etc/ds-platform/stage.env",
  );
  assert.throws(() => boxEnvKeysScript("/etc/ds-platform/stage.env", ["A|.*"]), SlotError);
});

test("the box env file is parsed, not sourced", () => {
  const env = parseEnvFile(
    [
      "# a comment",
      "",
      "STAGE_BASE_DOMAIN=stage.doctor.school",
      "export IDP_EXTERNAL_SECURE=true",
      'IDP_PROJECT_NAME="DS Platform"',
      "DS_GOLDEN_PASSWORD_DOCTOR='p=a s$s'",
      "MALFORMED",
    ].join("\n"),
  );
  assert.equal(env.STAGE_BASE_DOMAIN, "stage.doctor.school");
  assert.equal(env.IDP_EXTERNAL_SECURE, "true");
  assert.equal(env.IDP_PROJECT_NAME, "DS Platform");
  assert.equal(env.DS_GOLDEN_PASSWORD_DOCTOR, "p=a s$s");
  assert.ok(!("MALFORMED" in env));
});

test("free space on the box is read from its own `df` — an unreadable answer fails, never «plenty»", () => {
  const box = runOnFakeBox(freeSpaceFloorScript({ refuse: true }), { images: [], digests: [], avail: "n/a" });
  assert.notEqual(box.status, 0);
  assert.match(box.stderr, /could not read free space/);
  assert.deepEqual(box.log, []);
});
// --- database ----------------------------------------------------------------

test("a preview database is dropped and re-cloned from the golden template", () => {
  const statements = cloneDatabaseStatements("pr-7");
  assert.deepEqual(statements, [
    'DROP DATABASE IF EXISTS "ds_pr_7" WITH (FORCE)',
    terminateBackendsStatement("ds_golden"),
    'CREATE DATABASE "ds_pr_7" TEMPLATE "ds_golden"',
  ]);
});

test("a slot database is dropped in ONE forced statement — no terminate-then-drop gap for the running api to reconnect into", () => {
  for (const statements of [
    cloneDatabaseStatements("pr-7"),
    dropDatabaseStatements("pr-7"),
    dropDatabaseStatements("main", { allowMain: true }),
  ]) {
    const dropIndex = statements.findIndex((statement) => /DROP DATABASE/.test(statement));
    assert.match(statements[dropIndex], /^DROP DATABASE IF EXISTS "ds_[a-z0-9_]+" WITH \(FORCE\)$/);
    const before = statements.slice(0, dropIndex);
    assert.ok(!before.some((statement) => /pg_terminate_backend/.test(statement)));
  }
  assert.deepEqual(dropDatabaseStatements("pr-7"), ['DROP DATABASE IF EXISTS "ds_pr_7" WITH (FORCE)']);
});

test("main is never cloned and never dropped — it is forward-migrated", () => {
  assert.throws(() => cloneDatabaseStatements("main"), SlotError);
  assert.throws(() => dropDatabaseStatements("main"), SlotError);
  const bootstrap = cloneDatabaseStatements("main", { bootstrap: true });
  assert.ok(!bootstrap.some((statement) => /DROP DATABASE/.test(statement)));
  assert.deepEqual(dropDatabaseStatements("main", { allowMain: true }), [
    'DROP DATABASE IF EXISTS "ds_main" WITH (FORCE)',
  ]);
});

test("what a converge does to the slot database", () => {
  assert.equal(databaseAction({ slot: "pr-7", action: "up", exists: true }), "clone");
  assert.equal(databaseAction({ slot: "main", action: "up", exists: false }), "bootstrap");
  assert.equal(databaseAction({ slot: "main", action: "up", exists: true }), "reuse");
  assert.equal(databaseAction({ slot: "main", action: "sync", exists: false }), "reuse");
});

// --- compose -----------------------------------------------------------------

test("every compose invocation is `sudo`, pinned to the slot's own shipped tree", () => {
  const base = composeBase("pr-7");
  assert.equal(base[0], "sudo");
  assert.deepEqual(base.slice(1, 3), ["docker", "compose"]);
  assert.ok(base.includes("/etc/ds-platform/stage.env"));
  assert.ok(base.includes(slotEnvPath("pr-7")));
  assert.ok(base.includes("slot-pr-7"));
  assert.ok(base.includes(slotComposeFile("pr-7")));
  assert.equal(slotEnvPath("pr-7"), `${SLOT_ENV_DIR}/pr-7.env`);
});

test("images are PULLED by their recorded digest and tagged locally, never built on the box", () => {
  const pull = pullCommandPlan(SHA, IMAGES);
  assert.equal(pull.kind, "ensure-present");
  assert.equal(pull.stallBudget, "build");
  assert.equal(pull.items.length, RECORDED_IMAGE_NAMES.length);
  const api = pull.items[0];
  // The probe reads the local tag's RepoDigests; only the recorded digest is a match.
  assert.deepEqual(api.probe.slice(0, 4), ["sudo", "docker", "image", "inspect"]);
  assert.equal(api.probe.at(-1), `ds-api:${SHA}`);
  const rendered = quoteCommand(api.apply);
  assert.ok(rendered.startsWith("sudo sh -c "));
  assert.ok(rendered.includes(`docker pull ${IMAGES.api}`));
  assert.ok(rendered.includes(`docker tag ${IMAGES.api} ds-api:${SHA}`));
  assert.ok(!/ build\b|compose/.test(rendered), "nothing is built");
  assert.equal(pull.items[1].probe.at(-1), `ds-api-migrate:${SHA}`);
});

test("the registry login reads the pull token ON the box; the token never reaches the command text", () => {
  for (const item of pullCommandPlan(SHA, IMAGES).items) {
    const rendered = quoteCommand(item.apply);
    assert.ok(
      rendered.includes(
        `docker login ${IMAGE_REGISTRY} -u ds-platform --password-stdin < ${REGISTRY_PULL_TOKEN_FILE}`,
      ),
    );
    assert.ok(!/--password[ =]|-p /.test(rendered), "no password argument");
    // The login never outlives its pull, failed pulls included: the token file stays
    // the only registry credential at rest on the box.
    assert.ok(
      item.apply.at(-1).startsWith(`trap 'docker logout ${IMAGE_REGISTRY} >/dev/null 2>&1' EXIT; `),
      "the pull shell logs out on exit",
    );
  }
});

test("after the pulls the box is logged out of the registry, as root, without the token in the plan", () => {
  const logout = registryLogoutCommand();
  assert.equal(logout.kind, "sh");
  assert.deepEqual(logout.command, ["sudo", "docker", "logout", IMAGE_REGISTRY]);
  const plan = upPlan();
  const order = labels(plan);
  assert.equal(order.indexOf("registry logout"), order.indexOf("pull recorded images") + 1);
  const text = JSON.stringify(plan.steps.flatMap((step) => [step.command, ...(step.items ?? []).map((i) => i.apply)]));
  assert.ok(!/--password[ =]|-p /.test(text), "no password argument anywhere in the up plan");
  assert.ok(text.includes(REGISTRY_PULL_TOKEN_FILE), "the token is read by path on the box, never inlined");
});

test("the pull refuses an image set that is not the five recorded digests", () => {
  assert.throws(() => pullCommandPlan(SHA, { ...IMAGES, api: undefined }), SlotError);
  assert.throws(() => pullCommandPlan(SHA, { ...IMAGES, api: `${IMAGE_REGISTRY}/api:latest` }), SlotError);
  assert.throws(() => pullCommandPlan("deadbeef", IMAGES), SlotError);
});

test("migrate and the branch golden seed run in the slot's own migrate image", () => {
  for (const plan of [migrateCommandPlan("pr-7"), seedCommandPlan("pr-7")]) {
    assert.equal(plan.kind, "sh");
    assert.ok(plan.command.includes("--profile"));
    assert.ok(plan.command.includes("migrate"));
    assert.ok(plan.command.includes("--rm"));
    assert.equal(plan.command[0], "sudo");
  }
  assert.ok(migrateCommandPlan("pr-7").command.includes("drizzle:migrate:ci"));
  assert.deepEqual(seedCommandPlan("pr-7").command.slice(-5), [
    "pnpm",
    "--dir",
    "../../packages/db",
    "run",
    "seed:golden",
  ]);
});

test("the boot probe skips the one-shot migrate service instead of demanding a PORT", () => {
  const compose = [
    "services:",
    "  api:",
    "    image: ds-api:${DEPLOY_SHA:-local}",
    "  migrate:",
    "    image: ds-api-migrate:${DEPLOY_SHA:-local}",
    "  portal:",
    "    image: ds-portal:${DEPLOY_SHA:-local}",
    "    environment:",
    '      PORT: "3001"',
    "",
  ].join("\n");
  const set = slotServiceSet(compose);
  assert.deepEqual(
    set.services.map((service) => service.name),
    ["api", "migrate", "portal"],
  );
  assert.deepEqual(
    set.longRunning.map((service) => service.name),
    ["api", "portal"],
  );
  // `api` is excluded from the probe by service-set.mjs itself; `migrate` would
  // otherwise throw for having no pinned PORT.
  assert.deepEqual(
    set.bootProbe.map((service) => service.name),
    ["portal"],
  );
});

// --- caddy -------------------------------------------------------------------

test("Caddy's attachment is planned as verify-then-act in BOTH directions", () => {
  const attach = caddyAttachCommand("pr-7");
  assert.equal(attach.kind, "ensure-present");
  assert.deepEqual(attach.items[0].apply, [
    "sudo",
    "docker",
    "network",
    "connect",
    "slot-pr-7",
    CADDY_CONTAINER,
  ]);
  const detach = caddyDetachCommand("pr-7");
  assert.equal(detach.kind, "ensure-absent");
  assert.deepEqual(detach.items[0].remove, [
    "sudo",
    "docker",
    "network",
    "disconnect",
    "slot-pr-7",
    CADDY_CONTAINER,
  ]);
  assert.equal(attach.items[0].match, detach.items[0].match);
});

test("the attachment probe is read for CONTENT, not for its exit status", () => {
  assert.equal(caddyIsAttached(""), false);
  assert.equal(caddyIsAttached("null"), false);
  assert.equal(caddyIsAttached('{"abc":{"Name":"other"}}'), false);
  assert.equal(caddyIsAttached(`{"abc":{"Name":"${CADDY_CONTAINER}"}}`), true);
  assert.throws(() => caddyIsAttached("not json"), SlotError);
  assert.throws(() => caddyIsAttached("[]"), SlotError);
});

// --- the slot bucket ---------------------------------------------------------

test("a slot's bucket is DNS-shaped: the dash survives where the database name loses it", () => {
  assert.equal(slotBucketName("pr-7"), "ds-pr-7");
  assert.equal(slotBucketName("main"), "ds-main");
  assert.equal(slotDatabaseName("pr-7"), "ds_pr_7");
  assert.throws(() => slotBucketName("PR-7"), SlotError);
});

test("the bucket is planned verify-then-act in BOTH directions, `mc mb` / `mc rb --force`", () => {
  const create = slotBucketCreateCommand("pr-7");
  assert.equal(create.kind, "ensure-present");
  const remove = slotBucketRemoveCommand("pr-7");
  assert.equal(remove.kind, "ensure-absent");
  // Same probe in both directions — one membership fact, driven to two ends.
  assert.deepEqual(create.items[0].probe, remove.items[0].probe);
  assert.match(create.items[0].apply.at(-1), /mc mb local\/ds-pr-7$/);
  assert.match(remove.items[0].remove.at(-1), /mc rb --force local\/ds-pr-7$/);
});

test("the bucket steps run inside the MinIO container and never put the secret in argv", () => {
  for (const step of [slotBucketCreateCommand("pr-7"), slotBucketRemoveCommand("pr-7")]) {
    for (const argv of [step.items[0].probe, step.items[0].apply ?? step.items[0].remove]) {
      assert.deepEqual(argv.slice(0, 5), ["sudo", "docker", "exec", MINIO_CONTAINER, "sh"]);
      // The credentials are shell variables expanded INSIDE the container, so they
      // reach neither the host's process list nor the run log.
      assert.match(argv.at(-1), /"\$MINIO_ROOT_USER" "\$MINIO_ROOT_PASSWORD"/);
      assert.ok(!/MINIO_ROOT_PASSWORD=/.test(argv.at(-1)));
    }
  }
});

test("a `sync` keeps the bucket: the step is ensure-present, never a re-create", () => {
  const plan = planSlotUp({
    slot: "pr-7",
    sha: SHA,
    images: IMAGES,
    liveSlots: live({ "pr-7": [] }),
    baseDomain: BASE,
    action: "sync",
    databaseExists: true,
    subjects: SUBJECTS,
    actor: "tech-lead",
  });
  const names = labels(plan);
  assert.equal(stepOf(plan, "create slot bucket").kind, "ensure-present");
  assert.ok(!names.includes("remove slot bucket"));
  // Before the migrate/seed pair: the seed may write objects.
  assert.ok(names.indexOf("create slot bucket") < names.indexOf("migrate"));
  assert.ok(names.indexOf("create slot bucket") < names.indexOf("seed:golden"));
});

// --- the slot env ------------------------------------------------------------

test("the per-slot env file carries no secret and no short-SHA tag", () => {
  const text = renderSlotEnv({
    slot: "pr-7",
    sha: SHA,
    baseDomain: BASE,
    redisDb: 4,
    goldenSubjects: SUBJECTS,
  });
  assert.match(text, /^SLOT=pr-7$/m);
  assert.match(text, new RegExp(`^DEPLOY_SHA=${SHA}$`, "m"));
  assert.match(text, /^SLOT_DB=ds_pr_7$/m);
  assert.match(text, /^REDIS_URL=redis:\/\/redis:6379\/4$/m);
  assert.match(text, new RegExp(`^IDP_ISSUER=https://id\\.${BASE.replace(/\./g, "\\.")}$`, "m"));
  // The image tag is now the FULL sha, exactly as production tags — there is no
  // `<slot>-<sha7>` tag family left to interpolate.
  assert.ok(!/SLOT_SHA7/.test(text));
  assert.ok(!/PASSWORD/.test(text));
  assert.ok(!/DATABASE_URL/.test(text));
  // Object storage: the four ADDRESSING keys, and never the credential half — the
  // slot compose interpolates S3_SECRET_KEY from MINIO_ROOT_PASSWORD in stage.env.
  assert.match(text, new RegExp(`^S3_ENDPOINT=https://s3\\.${BASE.replace(/\./g, "\\.")}$`, "m"));
  assert.match(text, /^S3_BUCKET_UPLOADS=ds-pr-7$/m);
  assert.match(text, /^S3_REGION=us-east-1$/m);
  assert.match(text, /^S3_FORCE_PATH_STYLE=true$/m);
  assert.ok(!/S3_SECRET_KEY/.test(text));
  assert.ok(!/S3_ACCESS_KEY/.test(text));
  // The PUBLIC host, never the container-internal one: a presigned SigV4 GET is
  // signed for the host the browser must fetch it from.
  assert.ok(!/minio:9000/.test(text));
  assert.equal(s3Hostname(BASE), `s3.${BASE}`);
  for (const name of GOLDEN_SUBJECT_ENV_VARS) {
    assert.match(text, new RegExp(`^${name}=${SUBJECTS[name]}$`, "m"));
  }
});

test("the slot env points the BFF mailer at the shared Mailpit, not only at a from-address", () => {
  const text = renderSlotEnv({
    slot: "pr-7",
    sha: SHA,
    baseDomain: BASE,
    redisDb: 4,
    goldenSubjects: SUBJECTS,
  });
  // `EMAIL_DELIVERY_MODE=mailpit` (from the shared stage.env) selects the intercept
  // transport, and `apps/api/src/mailer/mailer.module.ts` builds it from host + port
  // + from. With only `MAILER_SMTP_FROM` the transport fails CLOSED and every
  // verification-code email dies as `mailer_relay_failure … "code":"configuration"` —
  // observed on slots `pr-2239` and `main` on 2026-09-16. The host is the shared
  // `mailpit` service on the `stg-infra` network (the same one `IDP_SMTP_HOST` uses);
  // the per-slot partitioning stays the sender local part, per spec §3.
  assert.match(text, /^MAILER_SMTP_HOST=mailpit$/m);
  assert.match(text, /^MAILER_SMTP_PORT=1025$/m);
  assert.match(text, /^MAILER_SMTP_FROM=no-reply\+pr-7@/m);
});

test("a slot env asked for before the golden identities converged refuses and names it", () => {
  assert.throws(
    () =>
      renderSlotEnv({ slot: "pr-7", sha: SHA, baseDomain: BASE, redisDb: 4, goldenSubjects: {} }),
    (err) => err instanceof SlotError && /reset-identities/.test(err.message),
  );
});

test("main's Redis database is 0 in the env file it gets", () => {
  const text = renderSlotEnv({
    slot: "main",
    sha: SHA,
    baseDomain: BASE,
    redisDb: 0,
    goldenSubjects: SUBJECTS,
  });
  assert.match(text, /^REDIS_URL=redis:\/\/redis:6379\/0$/m);
  assert.match(text, /^MAILER_SMTP_HOST=mailpit$/m);
  assert.match(text, /^MAILER_SMTP_PORT=1025$/m);
  assert.match(text, /^MAILER_SMTP_FROM=no-reply\+main@/m);
});

test("046 «Letters» (#2634): a slot api gets no congress-letter origin — the letters carry no link", () => {
  const text = renderSlotEnv({
    slot: "pr-7",
    sha: SHA,
    baseDomain: BASE,
    redisDb: 4,
    goldenSubjects: SUBJECTS,
  });
  assert.doesNotMatch(text, /MAILER_DOCTOR_BASE_URL/);
});

test("#2619: a slot admin links «Публичная ссылка» to the slot's own academy host", () => {
  const text = renderSlotEnv({
    slot: "pr-7",
    sha: SHA,
    baseDomain: BASE,
    redisDb: 4,
    goldenSubjects: SUBJECTS,
  });
  assert.ok(
    text.split("\n").includes(`ACADEMY_PUBLIC_ORIGIN=https://academy-pr-7.${BASE}`),
  );
});

test("#3147: a slot's storefront footer crossings stay on the slot's own sibling hosts", () => {
  const text = renderSlotEnv({
    slot: "pr-7",
    sha: SHA,
    baseDomain: BASE,
    redisDb: 4,
    goldenSubjects: SUBJECTS,
  });
  const lines = text.split("\n");
  // The doctor storefront reads the Academy origin, the Academy the doctor one.
  assert.ok(lines.includes(`ACADEMY_PUBLIC_ORIGIN=https://academy-pr-7.${BASE}`));
  assert.ok(lines.includes(`DOCTOR_PUBLIC_ORIGIN=https://doctor-pr-7.${BASE}`));
});

test("a teardown renders only what compose needs to ADDRESS the project", () => {
  const text = renderSlotDownEnv({ slot: "pr-7" });
  assert.match(text, /^SLOT=pr-7$/m);
  assert.match(text, /^SLOT_DB=ds_pr_7$/m);
  // No subjects: a teardown must stay possible on a box where the golden identities
  // never converged. And no REAL sha: `down` matches containers by project label and
  // must work without knowing what was deployed — the tag is a fixed non-SHA filler.
  assert.ok(!/DS_GOLDEN_SUB_/.test(text));
  assert.match(text, new RegExp(`^DEPLOY_SHA=${SLOT_DOWN_IMAGE_TAG}$`, "m"));
  assert.ok(!/^[0-9a-f]{7,40}$/.test(SLOT_DOWN_IMAGE_TAG), "the filler is never mistaken for a commit");
});

/** `KEY=value` lines of an env file, as compose reads them. */
const envKeys = (text) =>
  new Set(
    text
      .split(/\r?\n/)
      .map((line) => line.match(/^([A-Z][A-Z0-9_]*)=/))
      .filter(Boolean)
      .map((match) => match[1]),
  );
const SLOT_COMPOSE_TEXT = readFileSync(
  new URL("../../infra/deploy/compose/slot/compose.yml", import.meta.url),
  "utf8",
);
test("4128: the entry-refusal fixtures use their storefront images without internal API credentials", () => {
  const { longRunning } = slotServiceSet(SLOT_COMPOSE_TEXT);
  for (const storefront of ["portal", "doctor"]) {
    const fixtureName = `${storefront}-entry-unavailable`;
    const fixture = longRunning.find((service) => service.name === fixtureName);
    const normal = longRunning.find((service) => service.name === storefront);
    assert.ok(
      fixture && normal,
      "fixture and normal service participate in the health gate",
    );
    assert.equal(fixture.image, normal.image);
    assert.equal(fixture.port, normal.port);
    const block = SLOT_COMPOSE_TEXT.match(
      new RegExp(`^ {2}${fixtureName}:\\r?\\n((?:^ {4}.*\\r?\\n)*)`, "m"),
    )?.[1];
    assert.ok(block);
    assert.match(block, /INTERNAL_API_URL: http:\/\/127\.0\.0\.1:3999/);
    assert.match(block, /INTERNAL_API_TOKEN: stage-entry-unavailable-fixture/);
    assert.doesNotMatch(
      block,
      /\b(?:env_file|volumes|ports|network_mode|depends_on):/,
    );
    if (storefront === "portal") {
      assert.ok(
        block.includes(
          "DOCTOR_PUBLIC_ORIGIN: https://doctor-${SLOT:?}.${STAGE_BASE_DOMAIN:?}",
        ),
      );
      assert.match(block, /healthcheck: &entry-unavailable-healthcheck/);
      assert.match(
        block,
        /sec-fetch-mode':'navigate','sec-fetch-dest':'document/,
      );
      assert.match(block, /r\.statusCode===503/);
    } else {
      assert.ok(
        block.includes(
          "ACADEMY_PUBLIC_ORIGIN: https://academy-${SLOT:?}.${STAGE_BASE_DOMAIN:?}",
        ),
      );
      assert.match(block, /healthcheck: \*entry-unavailable-healthcheck/);
    }
  }
});

const STAGE_ENV_EXAMPLE_KEYS = envKeys(
  readFileSync(new URL("../../infra/deploy/stage.env.example", import.meta.url), "utf8"),
);
/** Every `${NAME:?…}` the slot compose refuses to interpolate without (comments excluded). */
const composeRequiredVars = (text) =>
  new Set(
    [
      ...text
        .split(/\r?\n/)
        .filter((line) => !/^\s*#/.test(line))
        .join("\n")
        .matchAll(/\$\{([A-Z][A-Z0-9_]*):\?/g),
    ].map((match) => match[1]),
  );

test("`down` interpolates the slot compose: stage.env + the down env supply every required variable", () => {
  // Compose interpolates the WHOLE file on every command, `down` included, so a
  // `${VAR:?}` neither env file sets aborts the teardown after Caddy was detached.
  const required = composeRequiredVars(SLOT_COMPOSE_TEXT);
  assert.ok(required.has("DEPLOY_SHA"), "the image lines require a SHA");
  for (const slot of ["main", "pr-7"]) {
    const supplied = new Set([...STAGE_ENV_EXAMPLE_KEYS, ...envKeys(renderSlotDownEnv({ slot }))]);
    const missing = [...required].filter((name) => !supplied.has(name));
    assert.deepEqual(missing, [], `slot ${slot} down would abort on ${missing.join(", ")}`);
  }
  const down = downCommandPlan("pr-7").command;
  assert.deepEqual(down.slice(0, composeBase("pr-7").length), composeBase("pr-7"), "the env files above are the ones down reads");
  assert.ok(!down.includes("--rmi"), "down never resolves the filler tag to an image");
});

test("`up` still fails loudly without a real SHA: only the up env supplies it, never stage.env", () => {
  assert.ok(!STAGE_ENV_EXAMPLE_KEYS.has("DEPLOY_SHA"), "a stage.env SHA would mask a missing one");
  for (const line of SLOT_COMPOSE_TEXT.split(/\r?\n/).filter((l) => /^\s*image: ds-/.test(l))) {
    assert.match(line, /:\$\{DEPLOY_SHA:\?\}$/, `no default tag: ${line.trim()}`);
  }
  const required = composeRequiredVars(SLOT_COMPOSE_TEXT);
  const upEnv = renderSlotEnv({ slot: "pr-7", sha: SHA, baseDomain: BASE, redisDb: 4, goldenSubjects: SUBJECTS });
  const supplied = new Set([...STAGE_ENV_EXAMPLE_KEYS, ...envKeys(upEnv)]);
  assert.deepEqual([...required].filter((name) => !supplied.has(name)), []);
  assert.match(upEnv, new RegExp(`^DEPLOY_SHA=${SHA}$`, "m"));
  assert.throws(() => renderSlotEnv({ slot: "pr-7", sha: undefined, baseDomain: BASE, redisDb: 4, goldenSubjects: SUBJECTS }));
});

// --- the shared IdP redirect set ---------------------------------------------

test("the IdP redirect set covers every live slot, ordered and de-duplicated", () => {
  const set = renderIdpRedirectUris(["pr-7", "main", "pr-7"], BASE);
  assert.deepEqual(set.redirectUris, [
    `https://api-main.${BASE}/auth/callback`,
    `https://api-pr-7.${BASE}/auth/callback`,
  ]);
  assert.deepEqual(set.postLogoutUris, [
    `https://academy-main.${BASE}`,
    `https://doctor-main.${BASE}`,
    `https://admin-main.${BASE}`,
    `https://academy-pr-7.${BASE}`,
    `https://doctor-pr-7.${BASE}`,
    `https://admin-pr-7.${BASE}`,
  ]);
});

test("no live slot yields an empty redirect set, never a wildcard", () => {
  assert.deepEqual(renderIdpRedirectUris([], BASE), {
    redirectUris: [],
    postLogoutUris: [],
  });
});

test("the converge writes the env pins unioned with the rendered slot set", () => {
  const step = { desired: renderIdpRedirectUris(["pr-7"], BASE) };
  const resolved = resolveDesiredRedirectSet(step, {
    IDP_REDIRECT_URIS: `https://api.${BASE}/auth/callback`,
    IDP_POST_LOGOUT_URIS: `https://academy.${BASE}`,
  });
  assert.deepEqual(resolved.redirectUris, [
    `https://api.${BASE}/auth/callback`,
    `https://api-pr-7.${BASE}/auth/callback`,
  ]);
  assert.ok(resolved.postLogoutUris.includes(`https://academy.${BASE}`));
  assert.ok(resolved.postLogoutUris.includes(`https://academy-pr-7.${BASE}`));
});

test("no pins in the env leaves the rendered set untouched", () => {
  const step = { desired: renderIdpRedirectUris(["pr-7"], BASE) };
  assert.deepEqual(resolveDesiredRedirectSet(step, {}), step.desired);
});

test("up converges over the slots live AT CONVERGE TIME, not the start-time snapshot", () => {
  // Started when {main} was live; pr-9 came up from a parallel session meanwhile.
  const step = stepOf(
    upPlan({ liveSlots: live({ main: [] }) }),
    "converge the shared IdP redirect set",
  );
  const desired = desiredRedirectSetAt(step, ["main", "pr-7", "pr-9"], {});
  assert.deepEqual(desired, renderIdpRedirectUris(["main", "pr-7", "pr-9"], BASE));
});

test("up keeps its own slot in the converge-time set even if the live read misses it", () => {
  const step = stepOf(
    upPlan({ liveSlots: live({ main: [] }) }),
    "converge the shared IdP redirect set",
  );
  assert.deepEqual(desiredRedirectSetAt(step, ["main"], {}), renderIdpRedirectUris(["main", "pr-7"], BASE));
});

test("down never re-adds the removed slot, even if the converge-time read still lists it", () => {
  const step = stepOf(
    planSlotDown({ slot: "pr-7", liveSlots: live({ main: [], "pr-7": [] }), baseDomain: BASE }),
    "converge the shared IdP redirect set",
  );
  const desired = desiredRedirectSetAt(step, ["main", "pr-7", "pr-9"], {});
  assert.deepEqual(desired, renderIdpRedirectUris(["main", "pr-9"], BASE));
});

test("the converge-time set still carries the env pins", () => {
  const step = stepOf(upPlan(), "converge the shared IdP redirect set");
  const pin = `https://api.${BASE}/auth/callback`;
  const desired = desiredRedirectSetAt(step, [], { IDP_REDIRECT_URIS: pin });
  assert.deepEqual(desired.redirectUris, [pin, `https://api-pr-7.${BASE}/auth/callback`]);
});

// --- gc ----------------------------------------------------------------------

test("gc removes only `ds-*:<sha>` images no live slot is running", () => {
  const slots = live({ main: SLOT_IMAGES(SHA) });
  const plan = planUnreferencedImageGc({
    images: [...SLOT_IMAGES(SHA), ...SLOT_IMAGES(SHA2), "caddy:2", "postgres:17"],
    liveSlots: slots,
  });
  assert.deepEqual(plan.remove.sort(), SLOT_IMAGES(SHA2).sort());
  assert.equal(plan.commands[0].kind, "ensure-absent");
  assert.deepEqual(plan.commands[0].items[0].remove.slice(0, 4), [
    "sudo",
    "docker",
    "image",
    "rm",
  ]);
});

test("gc never touches the shared infra images, and removes no image when there is nothing to do", () => {
  const plan = planUnreferencedImageGc({
    images: ["caddy:2", "postgres:17", "ghcr.io/zitadel/zitadel:v2"],
    liveSlots: live({}),
  });
  assert.deepEqual(plan.remove, []);
  // Only the registry-record sweep, which derives its own set from the box (#3042).
  assert.deepEqual(plan.commands.map((step) => step.kind), ["registry-records"]);
});

test("gc takes down the slots whose PR is no longer open, and never `main`", () => {
  const slots = live({ main: [], "pr-7": [], "pr-8": [] });
  assert.deepEqual(slotsWithClosedPrs(slots, [8]), ["pr-7"]);
  assert.deepEqual(slotsWithClosedPrs(slots, [7, 8]), []);
});

// --- the ordered plans -------------------------------------------------------

function upPlan(overrides = {}) {
  return planSlotUp({
    slot: "pr-7",
    sha: SHA,
    images: IMAGES,
    liveSlots: live({}),
    baseDomain: BASE,
    action: "up",
    subjects: SUBJECTS,
    actor: "tech-lead",
    ...overrides,
  });
}

test("up: floor → ship → env → pull → verify → clone → bucket → migrate → seed → up → caddy → idp → verify → health → prune → identities", () => {
  assert.deepEqual(labels(upPlan()), [
    "hold the 10GB free-disk floor",
    "ship the tree",
    "write slot env",
    "pull recorded images",
    "registry logout",
    "verify recorded digests and boot",
    "clone database",
    "create slot bucket",
    "converge the slot's sign-in host clients and env",
    "migrate",
    "seed:golden",
    "api up",
    "up -d",
    "attach caddy",
    "converge the shared IdP redirect set",
    "verify the running images",
    "health",
    "prune images and build cache",
    "write the tool-owned golden subjects",
    "flush the slot's redis logical database",
    "audit the identity reset",
    "close the release",
  ]);
});

test("up ships the slot's own tree at the requested SHA, into the slot's own directory", () => {
  const ship = stepOf(upPlan(), "ship the tree");
  assert.equal(ship.kind, "ship");
  assert.equal(ship.sha, SHA);
  assert.equal(ship.liveDir, slotTreeDir("pr-7"));
  assert.equal(ship.tmpPrefix, "ds-slot-pr-7");
  // Nothing of the previous deploy is preserved: the slot tree is disposable.
  assert.deepEqual(ship.preserved, []);
});

// #3125: the box-global entrypoints (ds-release, ds-deploy-entrypoint, release-driver)
// are installed only by a `main` converge of a SHA contained in `origin/main`.
test("3125: a PR slot's ship never installs the box entrypoints", () => {
  assert.equal(stepOf(upPlan(), "ship the tree").installEntrypoints, false);
  assert.equal(stepOf(upPlan({ shaInMain: true }), "ship the tree").installEntrypoints, false);
});

test("3125: a `main` ship installs the entrypoints only for a SHA contained in main", () => {
  const main = (overrides) =>
    stepOf(upPlan({ slot: "main", liveSlots: live({ main: [] }), databaseExists: true, ...overrides }), "ship the tree");
  assert.equal(main({ shaInMain: true }).installEntrypoints, true);
  // A hotfix ref, or any `--ref` main does not contain: the box keeps what it has.
  assert.equal(main({ shaInMain: false }).installEntrypoints, false);
  // Unknown is not proof.
  assert.equal(main({}).installEntrypoints, false);
});

test("3125: `reset main` installs the entrypoints only for a SHA contained in main", () => {
  const ship = (shaInMain) =>
    stepOf(
      planSlotReset({
        sha: SHA,
        images: IMAGES,
        liveSlots: live({ main: [] }),
        baseDomain: BASE,
        actor: "tech-lead",
        subjects: SUBJECTS,
        shaInMain,
      }),
      "ship the tree",
    );
  assert.equal(ship(true).installEntrypoints, true);
  assert.equal(ship(false).installEntrypoints, false);
});

/** Runs the entrypoint check against `paths` in a local bash. */
function runEntrypointsCheck(paths) {
  return spawnSync("bash", ["-c", boxEntrypointsCheckScript(paths)], { encoding: "utf8" });
}

test("3125: a run that installs nothing checks the box HAS the entrypoints, and names the fix", () => {
  const dir = mkdtempSync(join(tmpdir(), "ds-3125-"));
  try {
    const present = join(dir, "ds-release").replaceAll("\\", "/");
    const absent = join(dir, "release-driver").replaceAll("\\", "/");
    writeFileSync(present, "#!/bin/sh\n", { mode: 0o755 });
    assert.equal(runEntrypointsCheck([present]).status, 0);
    const missing = runEntrypointsCheck([present, absent]);
    assert.notEqual(missing.status, 0);
    assert.match(missing.stderr, /box entrypoints absent/);
    assert.match(missing.stderr, /release-driver/);
    assert.match(missing.stderr, /converge `main` first/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("3125: the default entrypoint check covers every installed box entrypoint", () => {
  const script = boxEntrypointsCheckScript();
  for (const { dest } of BOX_ENTRYPOINTS) assert.ok(script.includes(dest), dest);
});

/** A fake `git` answering from a script of `{ status }` per subcommand. */
function fakeGit(answers) {
  const calls = [];
  const git = (args) => {
    calls.push(args.join(" "));
    const answer = answers[args[0]];
    return { status: answer ?? 0, stderr: answer ? `${args[0]} failed` : "" };
  };
  return { calls, git };
}

test("3125: shaInOriginMain fetches main, then asks merge-base --is-ancestor", () => {
  const yes = fakeGit({});
  assert.equal(shaInOriginMain(SHA, { git: yes.git }), true);
  assert.deepEqual(yes.calls, [
    "fetch --quiet origin main",
    `cat-file -e ${SHA}^{commit}`,
    `merge-base --is-ancestor ${SHA} origin/main`,
  ]);
  assert.equal(shaInOriginMain(SHA, { git: fakeGit({ "merge-base": 1 }).git }), false);
});

test("3125: a SHA the freshly fetched checkout does not know is not in main", () => {
  const { calls, git } = fakeGit({ "cat-file": 128 });
  assert.equal(shaInOriginMain(SHA, { git }), false);
  assert.ok(!calls.some((call) => call.startsWith("merge-base")));
});

test("3125: shaInOriginMain refuses on a failed fetch or a broken merge-base, never guesses", () => {
  assert.throws(() => shaInOriginMain(SHA, { git: fakeGit({ fetch: 128 }).git }), SlotError);
  assert.throws(() => shaInOriginMain(SHA, { git: fakeGit({ "merge-base": 128 }).git }), SlotError);
});

test("up verifies the images it pulled and the containers it started, against the SAME sha", () => {
  const plan = upPlan();
  assert.equal(stepOf(plan, "verify recorded digests and boot").sha, SHA);
  assert.deepEqual(stepOf(plan, "verify recorded digests and boot").images, IMAGES);
  assert.deepEqual(stepOf(plan, "pull recorded images").items.length, RECORDED_IMAGE_NAMES.length);
  assert.equal(stepOf(plan, "verify the running images").sha, SHA);
  const health = stepOf(plan, "health");
  assert.equal(health.kind, "health");
  assert.equal(health.url, `https://api-pr-7.${BASE}/v1/health`);
  assert.equal(health.sha, SHA);
});

test("up prunes on production's retention, never on an invented one", () => {
  const prune = stepOf(upPlan(), "prune images and build cache");
  assert.equal(prune.kind, "prune");
  assert.equal(prune.retention, IMAGE_RETENTION);
  assert.equal(prune.reservedSpace, BUILD_CACHE_RESERVED_SPACE);
});

test("up converges the shared IdP set over the live slots PLUS the one coming up", () => {
  const step = stepOf(
    upPlan({ liveSlots: live({ main: [], "pr-7": [] }) }),
    "converge the shared IdP redirect set",
  );
  assert.deepEqual(step.desired, renderIdpRedirectUris(["main", "pr-7"], BASE));
});

test("sync of main forward-migrates and never clones a fresh database", () => {
  const plan = planSlotUp({
    slot: "main",
    sha: SHA,
    images: IMAGES,
    liveSlots: live({ main: [] }),
    baseDomain: BASE,
    action: "sync",
    databaseExists: true,
    subjects: SUBJECTS,
    actor: "tech-lead",
  });
  assert.ok(!labels(plan).includes("clone database"));
  assert.ok(labels(plan).includes("migrate"));
});

test("the first `up main` on an empty box bootstraps ds_main from the template", () => {
  const plan = planSlotUp({
    slot: "main",
    sha: SHA,
    images: IMAGES,
    liveSlots: live({}),
    baseDomain: BASE,
    action: "up",
    databaseExists: false,
    subjects: SUBJECTS,
    actor: "tech-lead",
  });
  const clone = stepOf(plan, "clone database");
  assert.ok(!clone.statements.some((statement) => /DROP DATABASE/.test(statement)));
});

test("an unknown converge action is refused rather than defaulted to `up`", () => {
  assert.throws(() => upPlan({ action: "maybe" }), SlotError);
});

test("down: env → detach → compose down → network → database → bucket → images → tree → env → idp", () => {
  const plan = planSlotDown({
    slot: "pr-7",
    liveSlots: live({ "pr-7": SLOT_IMAGES(SHA) }),
    baseDomain: BASE,
  });
  assert.deepEqual(labels(plan), [
    "forget the release state",
    "ensure slot env",
    "ensure sign-in env",
    "detach caddy",
    "compose down",
    "remove slot network",
    "drop database",
    "remove slot bucket",
    "remove slot images",
    "remove the slot tree",
    "remove slot env",
    "remove sign-in env",
    "remove telegram env",
    "converge the shared IdP redirect set",
  ]);
  assert.ok(stepOf(plan, "compose down").command.includes("-v"));
});

test("down of main tears the containers down but keeps its persistent database", () => {
  const plan = planSlotDown({ slot: "main", liveSlots: live({ main: [] }), baseDomain: BASE });
  const names = labels(plan);
  assert.ok(!names.includes("drop database"));
  // Objects are as persistent as rows on `main`: `reset main` re-seeds the database
  // and never touches the bucket.
  assert.ok(!names.includes("remove slot bucket"));
  assert.ok(!names.includes("remove slot env"));
  assert.ok(!names.includes("remove the slot tree"));
  assert.ok(!stepOf(plan, "compose down").command.includes("-v"));
});

test("down removes an image no OTHER live slot is running", () => {
  const plan = planSlotDown({
    slot: "pr-7",
    liveSlots: live({ "pr-7": SLOT_IMAGES(SHA), main: SLOT_IMAGES(SHA2) }),
    baseDomain: BASE,
  });
  const step = stepOf(plan, "remove slot images");
  assert.deepEqual(
    step.items.map((item) => item.remove.at(-1)).sort(),
    SLOT_IMAGES(SHA).sort(),
  );
});

test("down NEVER removes an image a second slot at the same SHA is still running", () => {
  // The registry used to hide this: image tags are now global per SHA, so two slots
  // converged on one commit share every tag. Removing them would take the other slot
  // down with an ImageNotFound on its next restart.
  const plan = planSlotDown({
    slot: "pr-7",
    liveSlots: live({ "pr-7": SLOT_IMAGES(SHA), "pr-8": SLOT_IMAGES(SHA) }),
    baseDomain: BASE,
  });
  assert.ok(!labels(plan).includes("remove slot images"));
});

test("down converges the IdP set over the slots that REMAIN", () => {
  const step = stepOf(
    planSlotDown({
      slot: "pr-7",
      liveSlots: live({ main: [], "pr-7": [] }),
      baseDomain: BASE,
    }),
    "converge the shared IdP redirect set",
  );
  assert.deepEqual(step.desired, renderIdpRedirectUris(["main"], BASE));
});

test("the network and image removals are planned as verify-then-remove steps", () => {
  const plan = planSlotDown({
    slot: "pr-7",
    liveSlots: live({ "pr-7": SLOT_IMAGES(SHA) }),
    baseDomain: BASE,
  });
  for (const label of ["remove slot network", "remove slot images"]) {
    assert.equal(stepOf(plan, label).kind, "ensure-absent");
  }
});

// --- reset -------------------------------------------------------------------

test("`reset main` audits, stops the slot, then drops and re-clones `ds_main`", () => {
  const plan = planSlotReset({
    sha: SHA,
    images: IMAGES,
    liveSlots: live({ main: [] }),
    baseDomain: BASE,
    actor: "tech-lead",
    subjects: SUBJECTS,
  });
  const names = labels(plan);
  assert.deepEqual(names.slice(0, 3), [
    "audit the reset",
    "compose down",
    "re-clone the main database from the template",
  ]);
  const sql = stepOf(plan, "re-clone the main database from the template");
  assert.ok(sql.statements.some((statement) => /DROP DATABASE IF EXISTS "ds_main"/.test(statement)));
  assert.ok(!sql.statements.some((statement) => /DROP DATABASE IF EXISTS "ds_golden"/.test(statement)));
  // The converge that follows must NOT emit a second clone.
  assert.equal(names.filter((name) => name === "clone database").length, 0);
});

test("`reset main` refuses without a SHA to re-converge on", () => {
  assert.throws(
    () =>
      planSlotReset({
        sha: undefined,
        liveSlots: live({ main: [] }),
        baseDomain: BASE,
        actor: "tech-lead",
        subjects: SUBJECTS,
      }),
    SlotError,
  );
});

test("the audit lines name the human, the moment and the SHA", () => {
  const now = new Date("2026-09-11T10:00:00.000Z");
  assert.equal(
    resetLogLine({ actor: "tech-lead", sha: SHA, now }),
    `2026-09-11T10:00:00.000Z reset main by tech-lead sha=${SHA}\n`,
  );
  assert.equal(
    resetIdentitiesLogLine({ slot: "pr-7", actor: "tech-lead", now }),
    "2026-09-11T10:00:00.000Z reset-identities pr-7 by tech-lead\n",
  );
});

// --- reset-identities --------------------------------------------------------

test("`reset-identities` writes the subjects, flushes the slot's database and audits", () => {
  const plan = planResetIdentities({
    slot: "pr-7",
    liveSlots: live({ "pr-7": [] }),
    subjects: SUBJECTS,
    actor: "tech-lead",
  });
  assert.deepEqual(labels(plan), [
    "write the tool-owned golden subjects",
    "flush the slot's redis logical database",
    "audit the identity reset",
  ]);
  assert.equal(stepOf(plan, "write the tool-owned golden subjects").path, GOLDEN_SUBJECTS_PATH);
  const flush = stepOf(plan, "flush the slot's redis logical database");
  assert.deepEqual(flush.command, [
    "sudo",
    "docker",
    "exec",
    REDIS_CONTAINER,
    "redis-cli",
    "-n",
    String(plan.redisDb),
    "FLUSHDB",
  ]);
  assert.equal(stepOf(plan, "audit the identity reset").path, SLOT_LOG_PATH);
});

test("`reset-identities` flushes `main`'s database 0, never a preview's", () => {
  const plan = planResetIdentities({
    slot: "main",
    liveSlots: live({ main: [] }),
    subjects: SUBJECTS,
    actor: "tech-lead",
  });
  assert.equal(plan.redisDb, 0);
});

test("`reset-identities` refuses a preview that is not up and so owns no database", () => {
  assert.throws(
    () =>
      planResetIdentities({
        slot: "pr-7",
        liveSlots: live({ main: [] }),
        subjects: SUBJECTS,
        actor: "tech-lead",
      }),
    SlotError,
  );
});

// --- the executor ------------------------------------------------------------

function recordingEffects(extra = {}) {
  const calls = [];
  return {
    calls,
    effects: {
      sql: async (statement) => calls.push(["sql", statement]),
      sh: async (command) => calls.push(["sh", command.join(" ")]),
      write: async (path) => calls.push(["write", path]),
      append: async (path) => calls.push(["append", path]),
      probe: async () => ({ ok: false, stdout: "", stderr: "" }),
      idp: async (step) => {
        calls.push(["idp", step.op]);
        return undefined;
      },
      ...extra,
    },
  };
}

test("the executor runs every step in order through injected effects", async () => {
  const { calls, effects } = recordingEffects();
  await runSlotPlan(
    {
      steps: [
        { kind: "sql", label: "sql", statements: ["SELECT 1", "SELECT 2"] },
        { kind: "sh", label: "sh", command: ["true"] },
        { kind: "write", label: "write", path: "/tmp/a", contents: "x\n", mode: 0o640 },
        { kind: "append", label: "append", path: "/tmp/b", contents: "x\n", mode: 0o640 },
        { kind: "idp", label: "idp", op: "redirect-uris", desired: {} },
      ],
    },
    effects,
  );
  assert.deepEqual(calls, [
    ["sql", "SELECT 1"],
    ["sql", "SELECT 2"],
    ["sh", "true"],
    ["write", "/tmp/a"],
    ["append", "/tmp/b"],
    ["idp", "redirect-uris"],
  ]);
});

test("a failing step aborts the run", async () => {
  const { calls, effects } = recordingEffects({
    sh: async () => {
      throw new Error("boom");
    },
  });
  await assert.rejects(
    runSlotPlan(
      {
        steps: [
          { kind: "sh", label: "sh", command: ["false"] },
          { kind: "sql", label: "sql", statements: ["SELECT 1"] },
        ],
      },
      effects,
    ),
    /boom/,
  );
  assert.deepEqual(calls, []);
});

test("an `ensure-absent` item a probe finds absent is a success with nothing to do", async () => {
  const { calls, effects } = recordingEffects();
  await runSlotPlan(
    {
      steps: [
        {
          kind: "ensure-absent",
          label: "remove",
          items: [{ probe: ["inspect"], remove: ["rm"] }],
        },
      ],
    },
    effects,
  );
  assert.deepEqual(calls, []);
});

test("an `ensure-present` item a probe finds absent IS applied, and a failure aborts", async () => {
  const { calls, effects } = recordingEffects();
  await runSlotPlan(
    {
      steps: [
        {
          kind: "ensure-present",
          label: "attach",
          items: [{ probe: ["inspect"], apply: ["connect"] }],
        },
      ],
    },
    effects,
  );
  assert.deepEqual(calls, [["sh", "connect"]]);
});

test("an item that reads its probe's OUTPUT refuses an effect set with no `probe`", async () => {
  const { effects } = recordingEffects({ probe: undefined });
  await assert.rejects(
    runSlotPlan({ steps: [caddyAttachCommand("pr-7")] }, effects),
    /needs a `probe` effect/,
  );
});

test("an `append` step refuses a `write`-only effect set rather than truncating the trail", async () => {
  const { effects } = recordingEffects({ append: undefined });
  await assert.rejects(
    runSlotPlan(
      { steps: [{ kind: "append", label: "audit", path: "/tmp/x", contents: "x\n", mode: 0o640 }] },
      effects,
    ),
    /needs an `append`/,
  );
});

test("an `idp` step refuses an effect set without one rather than skipping the converge", async () => {
  const { effects } = recordingEffects({ idp: undefined });
  await assert.rejects(
    runSlotPlan(
      { steps: [{ kind: "idp", label: "converge", op: "redirect-uris", desired: {} }] },
      effects,
    ),
    /needs an `idp`/,
  );
});

test("every remote-only step kind refuses by NAME rather than being silently skipped", async () => {
  const { effects } = recordingEffects();
  for (const [kind, effect] of [
    ["ship", "ship"],
    ["verify-images", "verifyImages"],
    ["verify-running", "verifyRunning"],
    ["health", "health"],
    ["prune", "prune"],
  ]) {
    await assert.rejects(
      runSlotPlan({ steps: [{ kind, label: kind }] }, effects),
      new RegExp(`needs (a|an) \`${effect}\` effect`),
    );
  }
});

test("an unknown step kind is a hard failure, never a no-op", async () => {
  const { effects } = recordingEffects();
  await assert.rejects(
    runSlotPlan({ steps: [{ kind: "teleport", label: "t" }] }, effects),
    /unknown step kind/,
  );
});

// --- the CLI -----------------------------------------------------------------

test("the CLI takes the ref as `--ref <sha>`, the spelling the spec uses", () => {
  assert.deepEqual(parseArgs(["up", "pr-7", "--ref", SHA]), {
    command: "up",
    slot: "pr-7",
    sha: SHA,
  });
  assert.deepEqual(parseArgs(["sync", "main", "--ref", SHA]), {
    command: "sync",
    slot: "main",
    sha: SHA,
  });
  assert.throws(() => parseArgs(["up", "pr-7", SHA]), SlotError);
  assert.throws(() => parseArgs(["up", "pr-7"]), SlotError);
  assert.throws(() => parseArgs(["up", "pr-7", "--ref", "nope"]), SlotError);
});

test("the CLI parses the slot-only and argument-less commands", () => {
  assert.deepEqual(parseArgs(["down", "pr-7"]), {
    command: "down",
    slot: "pr-7",
    sha: undefined,
  });
  assert.deepEqual(parseArgs(["reset-identities", "pr-7"]).command, "reset-identities");
  assert.equal(parseArgs(["status"]).command, "status");
  assert.equal(parseArgs(["gc"]).command, "gc");
  assert.throws(() => parseArgs(["status", "extra"]), SlotError);
  assert.throws(() => parseArgs([]), SlotError);
  assert.throws(() => parseArgs(["teleport"]), SlotError);
});

test("`render` is gone — the edge is a static regexp vhost, not a generated include", () => {
  assert.throws(() => parseArgs(["render"]), SlotError);
});

test("`reset` refuses without `--yes`, and only `main` is resettable", () => {
  assert.deepEqual(parseArgs(["reset", "main", "--yes"]), {
    command: "reset",
    slot: "main",
    sha: undefined,
    yes: true,
  });
  assert.throws(() => parseArgs(["reset", "main"]), SlotError);
  assert.throws(() => parseArgs(["reset", "pr-7", "--yes"]), SlotError);
  assert.throws(() => parseArgs(["reset", "main", "--force"]), SlotError);
});

// --- the command layer -------------------------------------------------------

function staffEffectResult(step) {
  if (step.op === "golden-identities") return SUBJECTS;
  if (/^agent-(admin|committee|courses)$/.test(step.op)) {
    return { subject: `${step.op}-subject` };
  }
  return undefined;
}

test("`up` converges the golden identities FIRST — its subjects are the plan's input", async () => {
  const seen = [];
  const effects = {
    sql: async () => {},
    sh: async () => {},
    write: async (path, contents) => seen.push([path, contents]),
    append: async () => {},
    probe: async () => ({ ok: true, stdout: `{"a":{"Name":"${CADDY_CONTAINER}"}}` }),
    alignSubjects: async () => {},
    idp: async (step) => {
      seen.push(["idp", step.op]);
      if (step.op === "agent-committee") {
        assert.equal(step.adminSubject, "agent-admin-subject");
        assert.deepEqual(step.goldenSubjects, SUBJECTS);
      }
      return staffEffectResult(step);
    },
    ship: async () => {},
    verifyImages: async () => {},
    verifyRunning: async () => {},
    health: async () => {},
    prune: async () => {},
    diskFloor: async () => {},
  };
  const line = await runSlotCommand({
    options: { command: "up", slot: "pr-7", sha: SHA, actor: "tech-lead" },
    images: IMAGES,
    liveSlots: live({}),
    baseDomain: BASE,
    effects,
  });
  assert.equal(seen[0][1], "golden-identities");
  // #2531: the agent admin (account + TOTP) converges right behind the golden five.
  assert.equal(seen[1][1], "agent-admin");
  assert.equal(seen[2][1], "agent-committee");
  assert.equal(seen[3][1], "agent-courses");
  const env = seen.find(([path]) => path === slotEnvPath("pr-7"));
  assert.ok(env, "the slot env was written");
  assert.match(env[1], new RegExp(`${GOLDEN_SUBJECT_ENV_VARS[0]}=${SUBJECTS[GOLDEN_SUBJECT_ENV_VARS[0]]}`));
  assert.match(env[1], /^DS_STAGE_AGENT_COMMITTEE_SUB=agent-committee-subject$/m);
  assert.doesNotMatch(env[1], /DS_STAGE_AGENT_COMMITTEE_(PASSWORD|TOTP_SECRET)/);
  assert.match(line, /slot pr-7 converged/);
});

/** The ship step one `runSlotCommand` handed its `ship` effect. */
async function shippedStep(options, shaInMain) {
  let shipped;
  const effects = {
    sql: async () => {},
    sh: async () => {},
    write: async () => {},
    append: async () => {},
    probe: async () => ({ ok: true, stdout: `{"a":{"Name":"${CADDY_CONTAINER}"}}` }),
    idp: async (step) => staffEffectResult(step),
    alignSubjects: async () => {},
    ship: async (step) => {
      shipped = step;
    },
    verifyImages: async () => {},
    verifyRunning: async () => {},
    health: async () => {},
    prune: async () => {},
    diskFloor: async () => {},
    edgeConfig: async () => {},
  };
  await runSlotCommand({
    options: { actor: "tech-lead", ...options },
    images: IMAGES,
    liveSlots: live({ main: [] }),
    baseDomain: BASE,
    effects,
    databaseExists: true,
    shaInMain,
  });
  return shipped;
}

test("3125: a PR slot run never asks main's ancestry and installs no entrypoints", async () => {
  const never = () => {
    throw new Error("a PR slot must not ask whether its SHA is in main");
  };
  const ship = await shippedStep({ command: "up", slot: "pr-7", sha: SHA }, never);
  assert.equal(ship.installEntrypoints, false);
  assert.equal((await shippedStep({ command: "sync", slot: "pr-7", sha: SHA }, never)).installEntrypoints, false);
});

test("3125: an operator `up main` installs the entrypoints only when the SHA is in origin/main", async () => {
  const asked = [];
  const verdict = (answer) => (sha) => {
    asked.push(sha);
    return answer;
  };
  assert.equal((await shippedStep({ command: "up", slot: "main", sha: SHA }, verdict(true))).installEntrypoints, true);
  assert.equal((await shippedStep({ command: "up", slot: "main", sha: SHA }, verdict(false))).installEntrypoints, false);
  assert.equal(
    (await shippedStep({ command: "reset", slot: "main", sha: SHA, yes: true }, verdict(false))).installEntrypoints,
    false,
  );
  assert.deepEqual(asked, [SHA, SHA, SHA]);
  // No verdict at all is no proof.
  assert.equal((await shippedStep({ command: "up", slot: "main", sha: SHA })).installEntrypoints, false);
});

test("`reset-identities` converges the agent admin too (#2531)", async () => {
  const ops = [];
  const effects = {
    sql: async () => {},
    sh: async () => {},
    write: async () => {},
    append: async () => {},
    alignSubjects: async () => ops.push("align"),
    idp: async (step) => {
      ops.push(step.op);
      if (step.op === "agent-admin") assert.deepEqual(step.goldenSubjects, SUBJECTS);
      return staffEffectResult(step);
    },
  };
  await runSlotCommand({
    options: { command: "reset-identities", slot: "pr-7", actor: "tech-lead" },
    liveSlots: live({ "pr-7": [] }),
    baseDomain: BASE,
    effects,
  });
  assert.deepEqual(ops, [
    "golden-identities",
    "align",
    "agent-admin",
    "agent-committee",
    "agent-courses",
    "align",
  ]);
});

test("#5118: every identity converge names its slot, and the slot env gets that pair's committee member", async () => {
  for (const [slot, email] of [
    ["main", "golden.committee.agent@example.test"],
    ["pr-7", "golden.committee.agent.pr@example.test"],
  ]) {
    const staffSteps = [];
    const writes = new Map();
    const noop = async () => {};
    const effects = {
      ...Object.fromEntries(
        ["sql", "sh", "append", "alignSubjects", "ship", "verifyImages", "verifyRunning", "health", "prune", "diskFloor", "edgeConfig"].map(
          (name) => [name, noop],
        ),
      ),
      write: async (path, contents) => writes.set(path, contents),
      probe: async () => ({ ok: true, stdout: `{"a":{"Name":"${CADDY_CONTAINER}"}}` }),
      idp: async (step) => {
        if (!/^agent-/.test(step.op)) return staffEffectResult(step);
        staffSteps.push([step.op, step.slot]);
        return { subject: `${step.op}-of-${step.slot}` };
      },
    };
    const run = (options) =>
      runSlotCommand({
        options: { actor: "tech-lead", slot, ...options },
        images: IMAGES,
        liveSlots: live({ [slot]: [] }),
        baseDomain: BASE,
        effects,
        databaseExists: true,
      });
    await run({ command: "up", sha: SHA });
    const env = writes.get(slotEnvPath(slot));
    assert.match(env, new RegExp(`^DS_STAGE_AGENT_COMMITTEE_SUB=agent-committee-of-${slot}$`, "m"));
    assert.ok(env.split("\n").includes(`DS_STAGE_AGENT_COMMITTEE_EMAIL=${email}`), env);
    await run({ command: "reset-identities" });
    assert.deepEqual(staffSteps, [
      ["agent-admin", slot],
      ["agent-committee", slot],
      ["agent-courses", slot],
      ["agent-admin", slot],
      ["agent-committee", slot],
      ["agent-courses", slot],
    ]);
  }
});

test("#5178: `agent-courses <slot>` converges that one account: no golden account, no session, no other write", async () => {
  assert.deepEqual(parseArgs(["agent-courses", "main"]), { command: "agent-courses", slot: "main", sha: undefined });
  for (const bad of [["agent-courses"], ["agent-courses", "stage"], ["agent-courses", "main", "--yes"]])
    assert.throws(() => parseArgs(bad), SlotError);
  for (const slot of ["main", "pr-7"]) {
    const seen = [];
    const never = (name) => async () => assert.fail(`${name} must not run`);
    const line = await runSlotCommand({
      options: { command: "agent-courses", slot, actor: "tech-lead" },
      // A PR slot that is not up: the account belongs to all of them.
      liveSlots: live({}),
      baseDomain: BASE,
      effects: {
        ...Object.fromEntries(["sql", "sh", "write", "alignSubjects", "ship", "prune"].map((n) => [n, never(n)])),
        append: async (path, contents) => seen.push(["append", path, contents.split(" ").slice(1).join(" ")]),
        idp: async ({ op, slot: of, goldenSubjects }) => {
          seen.push([op, of, goldenSubjects]);
          return op === "golden-subjects" ? SUBJECTS : { subject: "s", totp: "enrolled" };
        },
      },
    });
    assert.deepEqual(seen, [
      ["golden-subjects", undefined, undefined],
      ["agent-courses", slot, SUBJECTS],
      ["append", "/var/log/ds-platform/slot.log", `agent-courses ${slot} by tech-lead\n`],
    ]);
    assert.match(line, slot === "main" ? /^golden\.admin\.agent\.courses@example\.test: TOTP enrolled/ : /courses\.pr@example/);
  }
});

test("#5118: `agent-admin-code` names its slot; without one it refuses instead of taking the codes of `main`", () => {
  assert.deepEqual(parseArgs(["agent-admin-code", "pr-7"]), {
    command: "agent-admin-code",
    slot: "pr-7",
    sha: undefined,
    json: false,
  });
  assert.equal(parseArgs(["agent-admin-code", "main", "--json"]).json, true);
  assert.equal(parseArgs(["agent-admin-code", "--json", "pr-7"]).slot, "pr-7");
  for (const old of [["agent-admin-code"], ["agent-admin-code", "--json"]])
    assert.throws(() => parseArgs(old), /requires <slot>.*pr-<N>.*main/s);
  for (const bad of [["stage"], ["pr-7", "pr-8"], ["pr-7", "--yes"]])
    assert.throws(() => parseArgs(["agent-admin-code", ...bad]), SlotError);
});

test("#5118: `agent-admin-code` reads the file of the slot's own account and prints that account", async () => {
  const secrets = "DS_STAGE_AGENT_ADMIN_PASSWORD=pw\nDS_STAGE_AGENT_ADMIN_TOTP_SECRET=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ\n";
  for (const [slot, path, username] of [
    ["main", "/etc/ds-platform/stage-agent-admin.env", "golden.admin.agent@example.test"],
    ["pr-7", "/etc/ds-platform/stage-pr-agent-admin.env", "golden.admin.agent.pr@example.test"],
  ]) {
    const reads = [];
    const print = (json) =>
      agentAdminCodeOutput({ slot, json }, { now: 59_000, readFile: async (file) => (reads.push(file), secrets) });
    assert.deepEqual(JSON.parse(await print(true)), { username, password: "pw", code: "287082", secondsLeft: 1 });
    assert.equal(await print(false), `287082  (${username}, valid 1s more)`);
    assert.deepEqual(reads, [path, path]);
  }
});

test("`down` needs no golden identities — a teardown must never be blocked by them", async () => {
  const calls = [];
  const effects = {
    sql: async () => {},
    sh: async (command) => calls.push(command.join(" ")),
    write: async () => {},
    append: async () => {},
    probe: async () => ({ ok: false, stdout: "" }),
    idp: async () => undefined,
  };
  const line = await runSlotCommand({
    options: { command: "down", slot: "pr-7", actor: "tech-lead" },
    liveSlots: live({ "pr-7": [] }),
    baseDomain: BASE,
    effects,
  });
  assert.match(line, /slot pr-7 is down/);
  assert.ok(calls.some((command) => /compose .*down/.test(command)));
});

test("`reset-identities` refuses an effect set with no `idp` effect", async () => {
  await assert.rejects(
    runSlotCommand({
      options: { command: "reset-identities", slot: "main", actor: "tech-lead" },
      liveSlots: live({ main: [] }),
      baseDomain: BASE,
      effects: { sql: async () => {}, sh: async () => {}, write: async () => {} },
    }),
    /needs an `idp` effect/,
  );
});

// --- the shared IdP origin ---------------------------------------------------

test("an explicit `IDP_BASE_URL` wins over the `IDP_EXTERNAL_*` trio", () => {
  assert.equal(
    resolveIdpBaseUrl({ IDP_BASE_URL: "https://id.example.org/", IDP_EXTERNAL_DOMAIN: "other" }),
    "https://id.example.org",
  );
});

test("the shared IdP origin comes from the trio, with the default port left implicit", () => {
  assert.equal(
    resolveIdpBaseUrl({
      IDP_EXTERNAL_DOMAIN: `id.${BASE}`,
      IDP_EXTERNAL_PORT: "443",
      IDP_EXTERNAL_SECURE: "true",
    }),
    `https://id.${BASE}`,
  );
  assert.equal(
    resolveIdpBaseUrl({
      IDP_EXTERNAL_DOMAIN: "localhost",
      IDP_EXTERNAL_PORT: "8080",
      IDP_EXTERNAL_SECURE: "false",
    }),
    "http://localhost:8080",
  );
});

test("an env carrying neither route is refused naming BOTH", () => {
  assert.throws(
    () => resolveIdpBaseUrl({}),
    (err) =>
      err instanceof SlotError &&
      /IDP_BASE_URL/.test(err.message) &&
      /IDP_EXTERNAL_DOMAIN/.test(err.message),
  );
});

// --- the five remote-only routines -------------------------------------------
//
// `ship` / `verify-images` / `verify-running` / `health` / `prune` are the steps with
// no offline fallback, so what is locked here is the TEXT each one sends to the box
// and the verdict each one reads back — never a live ssh. The shapes are production's
// (`tools/deploy/prod.mjs` `verifyImagesBoot` / `verifyRunningSha` / retention), and
// these tests are what keeps the pair from drifting into two different verifications.

/** The slot compose's SHA-tagged set, as `slotServiceSet` derives it. */
const BOOT_SERVICES = [
  { name: "api", image: "ds-api", port: 3000 },
  { name: "portal", image: "ds-portal", port: 3001 },
];
const RUNNING_SERVICES = [
  ...BOOT_SERVICES,
  { name: "doctor", image: "ds-doctor", port: 3004 },
];

test("the boot probe runs each image with BOTH compose env files and no published port", () => {
  const script = verifyImagesScript({ slot: "pr-7", sha: SHA, services: BOOT_SERVICES });
  assert.ok(script.includes(`--env-file ${STAGE_ENV_FILE}`));
  assert.ok(script.includes(`--env-file ${slotEnvPath("pr-7")}`));
  // Slot-scoped throwaway name: two slots boot-probing the same commit at once must
  // not collide on one container name.
  assert.match(script, /name="ds-slotcheck-pr-7-\$svc"/);
  assert.ok(script.includes(`"$repo:${SHA}"`));
  assert.ok(!/-p \d|--publish/.test(script), "the probe publishes no port");
  assert.match(script, /^probe api ds-api 3000$/m);
  assert.match(script, /^probe portal ds-portal 3001$/m);
});

test("the boot probe refuses a slot name and a SHA that are not derivable", () => {
  assert.throws(() => verifyImagesScript({ slot: "prod", sha: SHA, services: BOOT_SERVICES }), SlotError);
  assert.throws(() => verifyImagesScript({ slot: "pr-7", sha: "deadbeef", services: BOOT_SERVICES }), SlotError);
});

test("a non-booting image fails the converge by name; all-OK passes", () => {
  assert.throws(
    () => assertImagesBoot("api=OK\nportal=EXITED\n---- portal boot log ----", BOOT_SERVICES),
    (err) => err instanceof SlotError && /portal=EXITED/.test(err.message),
  );
  // A service the box printed no verdict for is a FAILURE, never a pass: a probe
  // whose output was truncated must not read as "everything booted".
  assert.throws(() => assertImagesBoot("api=OK", BOOT_SERVICES), /portal=NO-VERDICT/);
  assert.doesNotThrow(() => assertImagesBoot("api=OK\nportal=OK", BOOT_SERVICES));
});

test("the running verify asserts the SHA-tagged image AND health, per the container-name contract", () => {
  const script = verifyRunningScript({ slot: "pr-7", sha: SHA, services: RUNNING_SERVICES });
  for (const service of RUNNING_SERVICES) {
    // `container_name: ${SLOT}-<service>` — the Caddyfile dials these names too.
    assert.match(script, new RegExp(`docker inspect ${containerAliases("pr-7")[service.name]} `));
    assert.match(script, new RegExp(`= "${service.image}:${SHA}"`));
  }
  assert.match(script, /_h" = healthy/);
});

test("a running verify that did not converge fails the run rather than reporting success", () => {
  assert.throws(
    () => assertRunningVerdict("TIMEOUT api=ds-api:old(healthy)", { slot: "pr-7", sha: SHA }),
    (err) => err instanceof SlotError && /do NOT carry/.test(err.message) && /TIMEOUT/.test(err.message),
  );
  assert.doesNotThrow(() => assertRunningVerdict(`OK api=ds-api:${SHA}(healthy)`, { slot: "pr-7", sha: SHA }));
});

test("the prune derives the `ds-*` repos from the box and caps the BuildKit cache", () => {
  const script = pruneScript({ retention: IMAGE_RETENTION, reservedSpace: BUILD_CACHE_RESERVED_SPACE });
  assert.match(script, /docker images --format '\{\{\.Repository\}\}'/);
  assert.match(script, /\^ds-/);
  assert.ok(script.includes(`prune_repo "$repo" ${IMAGE_RETENTION}`));
  assert.match(script, new RegExp(`buildx prune -f --reserved-space ${BUILD_CACHE_RESERVED_SPACE}`));
});

test("the health verdict reads the version the slot's api actually serves", () => {
  assert.deepEqual(healthVerdict({ status: 200, body: `{"version":"${SHA}"}`, sha: SHA }).ok, true);
  // Caddy's stand-wide basic auth answers 401 when the operator password is wrong.
  assert.match(
    healthVerdict({ status: 401, body: "", sha: SHA }).reason,
    /401/,
  );
  assert.match(
    healthVerdict({ status: 200, body: `{"version":"${SHA2}"}`, sha: SHA })
      .reason,
    new RegExp(SHA2.slice(0, 12)),
  );
  assert.match(healthVerdict({ status: 200, body: "not json", sha: SHA }).reason, /JSON/);
  assert.match(healthVerdict({ status: 200, body: "{}", sha: SHA }).reason, /version/);
});

test("the health step fails closed without the operator-machine basic-auth password", () => {
  assert.throws(
    () => requiredOperatorPassword({}),
    (err) => err instanceof SlotError && /STAGE_BASIC_AUTH_PASS/.test(err.message),
  );
  assert.equal(requiredOperatorPassword({ STAGE_BASIC_AUTH_PASS: "s3cret" }), "s3cret");
  assert.equal(basicAuthHeader("stage", "s3cret"), `Basic ${Buffer.from("stage:s3cret").toString("base64")}`);
});

test("up|sync fail closed on an incoherent box captcha trio (#2207)", () => {
  // OFF is the coherent default: the api guard passes without a token and the
  // storefront renders the inactive placeholder — the site key MUST be empty then.
  assert.deepEqual(assertCaptchaCoherent({}), { enabled: false });
  assert.deepEqual(
    assertCaptchaCoherent({ BOT_PROTECTION_ENABLED: "false", SMARTCAPTCHA_SITE_KEY: "" }),
    { enabled: false },
  );
  assert.throws(
    () =>
      assertCaptchaCoherent({
        BOT_PROTECTION_ENABLED: "false",
        SMARTCAPTCHA_SITE_KEY: "CHANGE_ME_ysc1_site",
      }),
    (err) => err instanceof SlotError && /SMARTCAPTCHA_SITE_KEY/.test(err.message),
  );
  // ON needs BOTH real halves: a placeholder or missing half is exactly the
  // «every slot login answers 403» state observed on 2026-09-14.
  assert.deepEqual(
    assertCaptchaCoherent({
      BOT_PROTECTION_ENABLED: "true",
      SMARTCAPTCHA_SERVER_KEY: "ysc2_abcdefghijklmnopqrst0123456789",
      SMARTCAPTCHA_SITE_KEY: "ysc1_abcdefghijklmnopqrst0123456789",
    }),
    { enabled: true },
  );
  assert.throws(
    () =>
      assertCaptchaCoherent({
        BOT_PROTECTION_ENABLED: "true",
        SMARTCAPTCHA_SERVER_KEY: "CHANGE_ME_ysc2_staging_server_key",
        SMARTCAPTCHA_SITE_KEY: "ysc1_abcdefghijklmnopqrst0123456789",
      }),
    (err) => err instanceof SlotError && /SMARTCAPTCHA_SERVER_KEY/.test(err.message) && /403/.test(err.message),
  );
  assert.throws(
    () =>
      assertCaptchaCoherent({
        BOT_PROTECTION_ENABLED: "true",
        SMARTCAPTCHA_SERVER_KEY: "ysc2_abcdefghijklmnopqrst0123456789",
      }),
    (err) => err instanceof SlotError && /SMARTCAPTCHA_SITE_KEY/.test(err.message) && /403/.test(err.message),
  );
  // The api schema's sets are `true`/`1` and `false`/`0`/``, lower-cased before matching
  // (`z.stringbool`): `TRUE` + an empty site key is the #2207 403 again, never "OFF".
  assert.deepEqual(assertCaptchaCoherent({ BOT_PROTECTION_ENABLED: "1", SMARTCAPTCHA_SERVER_KEY: "ysc2_x", SMARTCAPTCHA_SITE_KEY: "ysc1_x" }), { enabled: true });
  assert.deepEqual(assertCaptchaCoherent({ BOT_PROTECTION_ENABLED: "TRUE", SMARTCAPTCHA_SERVER_KEY: "ysc2_x", SMARTCAPTCHA_SITE_KEY: "ysc1_x" }), { enabled: true });
  assert.throws(
    () => assertCaptchaCoherent({ BOT_PROTECTION_ENABLED: "True", SMARTCAPTCHA_SITE_KEY: "" }),
    (err) => err instanceof SlotError && /SMARTCAPTCHA_SITE_KEY/.test(err.message) && /403/.test(err.message),
  );
  assert.deepEqual(assertCaptchaCoherent({ BOT_PROTECTION_ENABLED: "False" }), { enabled: false });
  assert.deepEqual(assertCaptchaCoherent({ BOT_PROTECTION_ENABLED: "0" }), { enabled: false });
  // A value outside both sets is refused by name: the api container would not boot on it.
  assert.throws(
    () => assertCaptchaCoherent({ BOT_PROTECTION_ENABLED: "yes" }),
    (err) => err instanceof SlotError && /BOT_PROTECTION_ENABLED="yes"/.test(err.message),
  );
});

test("up|sync refuse an incoherent bot-protection test token on the box (#2605)", () => {
  const on = {
    BOT_PROTECTION_ENABLED: "true",
    SMARTCAPTCHA_SERVER_KEY: "ysc2_abcdefghijklmnopqrst0123456789",
    SMARTCAPTCHA_SITE_KEY: "ysc1_abcdefghijklmnopqrst0123456789",
    SENTRY_ENVIRONMENT: "stage",
  };
  const token = "a".repeat(64);
  // Coherent: ON with the full pair, a ≥32-char token and a non-production marker.
  assert.deepEqual(assertCaptchaCoherent({ ...on, BOT_PROTECTION_TEST_TOKEN: token }), { enabled: true });
  // An empty template line is "no token" — coherent in both modes.
  assert.deepEqual(assertCaptchaCoherent({ ...on, BOT_PROTECTION_TEST_TOKEN: "" }), { enabled: true });
  assert.deepEqual(assertCaptchaCoherent({ BOT_PROTECTION_TEST_TOKEN: "  " }), { enabled: false });
  // A token while bot protection is OFF is a meaningless half (nothing validates).
  assert.throws(
    () => assertCaptchaCoherent({ BOT_PROTECTION_ENABLED: "false", BOT_PROTECTION_TEST_TOKEN: token }),
    (err) => err instanceof SlotError && /BOT_PROTECTION_TEST_TOKEN/.test(err.message) && /off/.test(err.message),
  );
  // A short token is refused here by name — the api schema refuses to boot on it.
  assert.throws(
    () => assertCaptchaCoherent({ ...on, BOT_PROTECTION_TEST_TOKEN: "short" }),
    (err) => err instanceof SlotError && /BOT_PROTECTION_TEST_TOKEN/.test(err.message) && /32/.test(err.message),
  );
  // A token without a non-production SENTRY_ENVIRONMENT makes the api refuse to boot.
  assert.throws(
    () => assertCaptchaCoherent({ ...on, SENTRY_ENVIRONMENT: undefined, BOT_PROTECTION_TEST_TOKEN: token }),
    (err) => err instanceof SlotError && /SENTRY_ENVIRONMENT/.test(err.message),
  );
  assert.throws(
    () => assertCaptchaCoherent({ ...on, SENTRY_ENVIRONMENT: "production", BOT_PROTECTION_TEST_TOKEN: token }),
    (err) => err instanceof SlotError && /SENTRY_ENVIRONMENT/.test(err.message),
  );
});

/** A `probe` whose RepoDigests answer comes from a `ds-<image>:<sha>` → digests map. */
const repoDigestProbe = (byTag) => async (command) => {
  const digests = byTag[command.at(-1)];
  return digests ? { ok: true, stdout: `${digests.join("\n")}\n` } : { ok: false, stdout: "" };
};

test("EARS-1: a second slot at the same SHA reuses tags whose RepoDigests carry the recorded digest", async () => {
  const commands = [];
  const byTag = Object.fromEntries(
    Object.entries(IMAGES).map(([name, ref]) => [`ds-${name}:${SHA}`, [ref]]),
  );
  await runSlotPlan(
    { steps: [pullCommandPlan(SHA, IMAGES)] },
    { probe: repoDigestProbe(byTag), sh: async (command) => commands.push(command) },
  );
  assert.deepEqual(commands, []);
});

test("EARS-2: a missing tag, or one with a different digest, is re-pulled — siblings are kept", async () => {
  const commands = [];
  const byTag = Object.fromEntries(
    Object.entries(IMAGES).map(([name, ref]) => [`ds-${name}:${SHA}`, [ref]]),
  );
  delete byTag[`ds-api-migrate:${SHA}`];
  byTag[`ds-portal:${SHA}`] = [`${IMAGE_REGISTRY}/portal@${digestOf("f")}`];
  await runSlotPlan(
    { steps: [pullCommandPlan(SHA, IMAGES)] },
    { probe: repoDigestProbe(byTag), sh: async (command) => commands.push(command) },
  );
  assert.equal(commands.length, 2);
  assert.ok(quoteCommand(commands[0]).includes(`docker pull ${IMAGES["api-migrate"]}`));
  assert.ok(quoteCommand(commands[1]).includes(`docker tag ${IMAGES.portal} ds-portal:${SHA}`));
});

// --- the recorded image manifest (#2981) -------------------------------------

const manifestFor = (overrides = {}) => ({ sha: SHA, ref: "main", images: { ...IMAGES }, ...overrides });

test("a `main` manifest for the converged SHA is accepted for slot main and for a preview", () => {
  assert.deepEqual(validateImageManifest(manifestFor(), { slot: "main", sha: SHA }).images, IMAGES);
  assert.equal(validateImageManifest(manifestFor(), { slot: "pr-7", sha: SHA }).ref, "main");
});

test("slot main accepts a `hotfix/<N>-<slug>` manifest (the `--ref` release pre-flight converges it); a preview does not", () => {
  const hotfix = manifestFor({ ref: "hotfix/2981-pull-token" });
  assert.equal(validateImageManifest(hotfix, { slot: "main", sha: SHA }).ref, "hotfix/2981-pull-token");
  assert.throws(() => validateImageManifest(hotfix, { slot: "pr-7", sha: SHA }), SlotError);
  assert.throws(() => validateImageManifest(manifestFor({ ref: "hotfix/pull-token" }), { slot: "main", sha: SHA }), SlotError);
});

test("a preview accepts its own `pr/<N>` manifest; slot main never accepts a PR's digests", () => {
  const pr = manifestFor({ ref: "pr/7", images: { ...PR_IMAGES } });
  assert.deepEqual(validateImageManifest(pr, { slot: "pr-7", sha: SHA }).images, PR_IMAGES);
  assert.throws(() => validateImageManifest(pr, { slot: "main", sha: SHA }), /only `main`/);
  assert.throws(() => validateImageManifest(pr, { slot: "pr-8", sha: SHA }), SlotError);
  // The ref and the reference prefix must agree.
  assert.throws(() => validateImageManifest(manifestFor({ images: { ...PR_IMAGES } }), { slot: "main", sha: SHA }), SlotError);
  assert.throws(() => validateImageManifest(manifestFor({ ref: "pr/7" }), { slot: "pr-7", sha: SHA }), SlotError);
});

test("a manifest for another SHA, with a missing or extra key, or a malformed digest is refused", () => {
  assert.throws(() => validateImageManifest(manifestFor({ sha: SHA2 }), { slot: "main", sha: SHA }), /records .* not/);
  const missing = { ...IMAGES };
  delete missing.doctor;
  assert.throws(() => validateImageManifest(manifestFor({ images: missing }), { slot: "main", sha: SHA }), /doctor/);
  assert.throws(
    () => validateImageManifest(manifestFor({ images: { ...IMAGES, extra: IMAGES.api } }), { slot: "main", sha: SHA }),
    /extra/,
  );
  for (const bad of [
    `${IMAGE_REGISTRY}/api:${SHA}`,
    `${IMAGE_REGISTRY}/api@sha256:${"a".repeat(63)}`,
    `${IMAGE_REGISTRY}/portal@${digestOf("a")}`,
    `ghcr.io/x/api@${digestOf("a")}`,
  ]) {
    assert.throws(
      () => validateImageManifest(manifestFor({ images: { ...IMAGES, api: bad } }), { slot: "main", sha: SHA }),
      SlotError,
      bad,
    );
  }
  assert.throws(() => validateImageManifest(null, { slot: "main", sha: SHA }), SlotError);
});

const RUN_URL = "https://github.com/o/r/actions/runs/1";
const run = (overrides = {}) => ({
  databaseId: 1,
  status: "completed",
  conclusion: "success",
  event: "push",
  url: RUN_URL,
  ...overrides,
});

test("the newest successful runtime-images run is the one whose manifest is read", () => {
  assert.equal(selectImagesRun([run({ databaseId: 2 }), run()], { slot: "main", sha: SHA }).databaseId, 2);
  assert.equal(
    selectImagesRun([run({ databaseId: 3, event: "pull_request" })], { slot: "pr-7", sha: SHA }).databaseId,
    3,
  );
  // Slot main reads only a `main` build: a PR run for the same commit is not a candidate.
  assert.equal(
    selectImagesRun([run({ databaseId: 3, event: "pull_request" }), run({ databaseId: 2 })], { slot: "main", sha: SHA })
      .databaseId,
    2,
  );
});

test("no run, a run still in progress, or a failed run fails closed — nothing is built instead", () => {
  assert.throws(() => selectImagesRun([], { slot: "pr-7", sha: SHA }), /no images recorded for .*nothing to stage/s);
  assert.throws(
    () => selectImagesRun([run({ event: "pull_request" })], { slot: "main", sha: SHA }),
    /no images recorded/,
  );
  assert.throws(
    () => selectImagesRun([run({ status: "in_progress", conclusion: "" })], { slot: "main", sha: SHA }),
    (err) => err instanceof SlotError && err.message.includes(RUN_URL) && /in_progress; retry/.test(err.message),
  );
  assert.throws(
    () => selectImagesRun([run({ conclusion: "failure" })], { slot: "main", sha: SHA }),
    (err) => err instanceof SlotError && err.message.includes(RUN_URL) && /failure/.test(err.message),
  );
});

test("the manifest is resolved through `gh` on the operator side, then validated", async () => {
  const calls = [];
  const gh = async (argv) => {
    calls.push(argv);
    if (argv[1] !== "list") return "";
    return JSON.stringify(argv[3] === IMAGES_WORKFLOW ? [run({ databaseId: 42 })] : []);
  };
  const resolved = await resolveRecordedImages({
    slot: "main",
    sha: SHA,
    gh,
    tmpDir: "/tmp/x",
    readText: async (path) => {
      assert.equal(path.replaceAll("\\", "/"), `/tmp/x/images-${SHA}.json`);
      return JSON.stringify(manifestFor());
    },
  });
  assert.deepEqual(resolved.images, IMAGES);
  assert.equal(resolved.run.databaseId, 42);
  // A `main` commit's images are looked for in its Main candidate run first (#5127).
  assert.deepEqual(calls[0].slice(0, 6), ["run", "list", "--workflow", "main-candidate.yml", "--commit", SHA]);
  assert.deepEqual(calls[1].slice(0, 6), ["run", "list", "--workflow", "runtime-images.yml", "--commit", SHA]);
  assert.deepEqual(calls[2], ["run", "download", "42", "-n", `images-${SHA}`, "-D", "/tmp/x"]);
});

test("a run without its artifact (expired, never uploaded) refuses by run URL", async () => {
  await assert.rejects(
    resolveRecordedImages({
      slot: "main",
      sha: SHA,
      gh: async (argv) => {
        if (argv[1] === "list") return JSON.stringify(argv[3] === IMAGES_WORKFLOW ? [run()] : []);
        throw new Error("no artifact matches");
      },
      tmpDir: "/tmp/x",
      readText: async () => "",
    }),
    (err) => err instanceof SlotError && err.message.includes(RUN_URL) && err.message.includes(`images-${SHA}`),
  );
});

test("a PR run that pushed nothing names the `stage-slot` label that makes it push (#3701)", async () => {
  // An unlabelled internal PR run builds and boots from the tar and records no
  // `images-<sha>`, so a pr-slot must tell the operator how to get the images.
  await assert.rejects(
    resolveRecordedImages({
      slot: "pr-7",
      sha: SHA,
      gh: async (argv) => {
        if (argv[1] === "list")
          return JSON.stringify(argv[3] === IMAGES_WORKFLOW ? [run({ event: "pull_request" })] : []);
        throw new Error("no artifact matches");
      },
      tmpDir: "/tmp/x",
      readText: async () => "",
    }),
    (err) =>
      err instanceof SlotError &&
      err.message.includes(RUN_URL) &&
      err.message.includes(`label \`${PR_IMAGES_LABEL}\``) &&
      err.message.includes(`gh pr edit 7 --add-label ${PR_IMAGES_LABEL}`),
  );
  assert.equal(PR_IMAGES_LABEL, "stage-slot");
});

test("verify asserts every local tag's RepoDigests carry exactly the recorded digest", () => {
  const script = imageDigestScript({ sha: SHA, images: IMAGES });
  for (const [name, ref] of Object.entries(IMAGES)) {
    assert.ok(script.includes(`ds-${name}:${SHA}`));
    assert.ok(script.includes(`grep -Fxq '${ref}'`));
  }
  const ok = Object.keys(IMAGES).map((name) => `digest:${name}=OK`).join("\n");
  assert.doesNotThrow(() => assertImageDigests(ok, IMAGES));
  assert.throws(
    () => assertImageDigests(ok.replace("digest:portal=OK", "digest:portal=MISMATCH x"), IMAGES),
    (err) => err instanceof SlotError && /portal=MISMATCH/.test(err.message),
  );
  // Truncated output is a failure, never a pass.
  assert.throws(() => assertImageDigests("digest:api=OK", IMAGES), /doctor=NO-VERDICT/);
});

test("a converge without a recorded image set is refused, never planned with a build", () => {
  assert.throws(() => upPlan({ images: undefined }), SlotError);
});

test("EARS-3: retention preserves a shared requested tag and removes an unused old tag", () => {
  const dir = mkdtempSync(join(tmpdir(), "slot-retention-"));
  const removed = join(dir, "removed").replaceAll("\\", "/");
  const script = pruneScript({ retention: 1, reservedSpace: BUILD_CACHE_RESERVED_SPACE });
  try {
    const result = spawnSync(
      process.platform === "win32" ? join(process.env.ProgramFiles, "Git", "bin", "bash.exe") : "bash",
      ["--noprofile", "--norc", "-s"],
      { encoding: "utf8", env: { ...process.env, REMOVED: removed }, input: `
set -euo pipefail
: > "$REMOVED"
systemctl() { :; }
sudo() {
  shift
  case "$1 $2" in
    "ps -aq") echo container-id ;;
    "inspect --format") echo ds-api:${SHA} ;;
    "images --format") printf 'ds-api\\nds-api-migrate\\n' ;;
    "images ds-api"|"images ds-api-migrate") printf '2026-09-17\\tnewest\\n2026-09-16\\t${SHA}\\n2026-09-15\\t${SHA2}\\n' ;;
    "images --digests") : ;;
    "rmi "*) echo "$2" >> "$REMOVED" ;;
    "buildx prune"|"system df") : ;;
    *) echo "unexpected docker command: $*" >&2; return 1 ;;
  esac
}
${script}` },
    );
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(readFileSync(removed, "utf8").trim().split("\n"), [`ds-api:${SHA2}`, `ds-api-migrate:${SHA2}`]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("EARS-4: inventory uses original requested tags when docker ps shows image IDs", () => {
  const script = liveSlotsScript();
  assert.match(script, /docker inspect/);
  assert.match(script, /Config\.Image/);
  assert.doesNotMatch(script, /\{\{\.Image\}\}/);
  const slots = parseLiveSlots(
    `slot-main\tds-api:${SHA}\nslot-pr-7\tds-api:${SHA}\n`,
  );
  assert.equal(
    planSlotDown({
      slot: "pr-7",
      liveSlots: slots,
      baseDomain: BASE,
    }).steps.some((step) => step.label === "remove slot images"),
    false,
  );
  assert.deepEqual(
    planUnreferencedImageGc({ images: [`ds-api:${SHA}`], liveSlots: slots })
      .remove,
    [],
  );
});

// --- #2982: durable box steps through ds-release ------------------------------

test("2982: a slot's release env is stage-main or stage-pr-<N>", () => {
  assert.equal(slotReleaseEnv("main"), "stage-main");
  assert.equal(slotReleaseEnv("pr-2034"), "stage-pr-2034");
  assert.throws(() => slotReleaseEnv("pr-x"), SlotError);
});

test("2982: pull, migrate, seed, up and prune run as durable units; the converge closes its release", () => {
  const plan = upPlan();
  const release = (step) => ({ env: "stage-pr-7", sha: SHA, step });
  assert.deepEqual(stepOf(plan, "migrate").durable, release("migrate"));
  assert.deepEqual(stepOf(plan, "seed:golden").durable, release("seed"));
  assert.deepEqual(stepOf(plan, "api up").durable, release("up-api"));
  assert.deepEqual(stepOf(plan, "up -d").durable, release("up"));
  assert.deepEqual(stepOf(plan, "prune images and build cache").durable, release("prune"));
  const pulls = stepOf(plan, "pull recorded images").items.map((item) => item.durable);
  assert.ok(pulls.length > 0);
  for (const durable of pulls) assert.match(durable.step, /^pull-[a-z-]+$/);
  assert.equal(new Set(pulls.map((d) => d.step)).size, pulls.length, "one unit per image");
  // Short, idempotent bookkeeping stays a plain ssh command.
  assert.equal(stepOf(plan, "registry logout").durable, undefined);
  assert.equal(stepOf(plan, "create slot bucket").durable, undefined);
  assert.deepEqual(stepOf(plan, "close the release").command, [
    "sudo", DS_RELEASE_BIN, "finish", "stage-pr-7", SHA, "succeeded",
  ]);
});

test("2982: down and reset forget the release state the teardown / re-clone invalidates", () => {
  const down = planSlotDown({ slot: "pr-7", liveSlots: live({ "pr-7": SLOT_IMAGES(SHA) }), baseDomain: BASE });
  const forget = stepOf(down, "forget the release state");
  assert.equal(forget.kind, "ensure-absent");
  assert.deepEqual(forget.items[0].probe, ["sudo", "test", "-e", "/var/lib/ds-platform/release/stage-pr-7"]);
  assert.deepEqual(forget.items[0].remove, ["sudo", DS_RELEASE_BIN, "forget", "stage-pr-7"]);
  // `forget` refuses while a unit still runs — before any container is gone, so a
  // refused teardown leaves the slot (and the IdP redirect set) intact.
  assert.equal(labels(down)[0], "forget the release state");

  const reset = planSlotReset({
    sha: SHA, images: IMAGES, liveSlots: live({ main: [] }), baseDomain: BASE, actor: "tech-lead", subjects: SUBJECTS,
  });
  const names = labels(reset);
  const at = names.indexOf("forget the release state");
  assert.ok(at > names.indexOf("re-clone the main database from the template"));
  assert.ok(at < names.indexOf("migrate"), "the re-cloned database is migrated again");
  assert.deepEqual(stepOf(reset, "forget the release state").items[0].remove.at(-1), "stage-main");
});

test("2982: the executor hands an ensure-present item's own durable unit to `sh`", async () => {
  const seen = [];
  await runSlotPlan(
    {
      steps: [
        {
          kind: "ensure-present",
          label: "pull",
          items: [{ probe: ["false"], apply: ["pull", "a"], durable: { env: "stage-main", sha: SHA, step: "pull-a" } }],
        },
      ],
    },
    {
      sh: async (command, step) => {
        seen.push([command.join(" "), step.durable?.step, step.label]);
        if (command[0] === "false") throw new Error("absent");
      },
    },
  );
  assert.deepEqual(seen, [["false", undefined, "pull"], ["pull a", "pull-a", "pull"]]);
});

test("2982: `--retry-failed` is an explicit operator flag of up / sync / reset", () => {
  assert.deepEqual(parseArgs(["up", "pr-7", "--ref", SHA, "--retry-failed"]), {
    command: "up", slot: "pr-7", sha: SHA, retryFailed: true,
  });
  assert.equal(parseArgs(["reset", "main", "--yes", "--ref", SHA, "--retry-failed"]).retryFailed, true);
  assert.equal(parseArgs(["sync", "main", "--ref", SHA]).retryFailed, undefined);
  assert.throws(() => parseArgs(["down", "pr-7", "--retry-failed"]), SlotError);
});

test("2982: a converge that fails closes its release as failed, then rethrows", async () => {
  const commands = [];
  const effects = {
    sql: async () => {},
    sh: async (command) => commands.push(command.join(" ")),
    write: async () => {},
    append: async () => {},
    probe: async () => ({ ok: true, stdout: "" }),
    idp: async (step) => staffEffectResult(step),
    alignSubjects: async () => {},
    ship: async () => {},
    verifyImages: async () => {
      throw new SlotError("boot probe failed");
    },
    verifyRunning: async () => {},
    health: async () => {},
    prune: async () => {},
    diskFloor: async () => {},
  };
  await assert.rejects(
    runSlotCommand({
      options: { command: "up", slot: "pr-7", sha: SHA, actor: "tech-lead" },
      images: IMAGES, liveSlots: live({}), baseDomain: BASE, effects,
    }),
    /boot probe failed/,
  );
  assert.equal(commands.at(-1), `sudo ${DS_RELEASE_BIN} finish stage-pr-7 ${SHA} failed`);
});

// --- #3042 / #3248: registry digest records, the free-disk floor, progress ----

const BASH = process.platform === "win32" ? join(process.env.ProgramFiles, "Git", "bin", "bash.exe") : "bash";

/**
 * A fake box: `sudo docker …` / `sudo df …` answered from files in a temp dir, every
 * `rmi` and `image prune` recorded. `AVAIL` holds the free bytes `df` reports; a
 * successful `image prune` raises it to `PRUNED_AVAIL`. An `image prune -a` logs a
 * `pruned <ref>` line for every image no running container uses — what Docker would
 * remove — so a test of the kept set sees the prune too, not only the `rmi` loop.
 * `images` lists `<repo> <tag> <id>` lines, oldest first.
 */
function runOnFakeBox(
  script,
  {
    images,
    digests,
    running = [],
    units = [],
    beforeTagListing = ":",
    afterRecordsListing = ":",
    avail,
    prunedAvail = avail,
    refuseRmi = [],
    pruneSteps = [],
  },
) {
  const dir = mkdtempSync(join(tmpdir(), "slot-floor-"));
  const p = (name) => join(dir, name).replaceAll("\\", "/");
  writeFileSync(p("images"), images.join("\n") + "\n");
  writeFileSync(p("digests"), digests.join("\n") + (digests.length ? "\n" : ""));
  writeFileSync(p("running"), running.join("\n") + (running.length ? "\n" : ""));
  // `systemctl list-units --all --plain --no-legend` lines: UNIT LOAD ACTIVE SUB DESCRIPTION.
  writeFileSync(p("units"), units.join("\n") + (units.length ? "\n" : ""));
  writeFileSync(p("avail"), String(avail));
  writeFileSync(p("refuse"), refuseRmi.join("\n") + "\n");
  writeFileSync(p("log"), "");
  try {
    const result = spawnSync(BASH, ["--noprofile", "--norc", "-s"], {
      encoding: "utf8",
      timeout: 60_000,
      input: `
set -euo pipefail
D='${p("")}'
systemctl() {
  if [ "$1" != list-units ]; then echo "unexpected systemctl command: $*" >&2; return 1; fi
  cat "$D/units"
}
sudo() {
  if [ "$1" = df ]; then printf 'Avail\n%s\n' "$(cat "$D/avail")"; return; fi
  shift
  case "$1 $2" in
    "ps -aq") if [ -s "$D/running" ]; then echo cid; fi ;;
    "inspect --format") cat "$D/running" ;;
    "images --format")
      case "$3" in
        # The unfiltered listing carries the pulled registry records as well (their
        # repository is \`<registry>/<image>\`), exactly as on the box (#3455).
        *Repository*ID*) awk '{print $1, $3}' "$D/images"; awk '{split($1, r, "@"); print r[1], $2}' "$D/digests" ;;
        *Repository*Tag*) awk '{print $1 ":" $2}' "$D/images" ;;
        *) awk '{print $1}' "$D/images" ;;
      esac ;;
    "images --digests") cat "$D/digests"; ${afterRecordsListing} ;;
    "images ds-"*) ${beforeTagListing}; awk -v r="$2" '$1==r {print "2026-10-0" NR "\t" $2}' "$D/images" ;;
    "rmi "*)
      if grep -Fxq "$2" "$D/refuse"; then return 1; fi
      echo "rmi $2" >> "$D/log"
      awk -v ref="$2" '$1 ":" $2 != ref' "$D/images" > "$D/images.next"; mv "$D/images.next" "$D/images" ;;
    "image prune")
      for a in ${pruneSteps.join(" ")}; do sleep 1; if [ "$a" != same ]; then echo "$a" > "$D/avail"; fi; done
      echo "image prune $*" >> "$D/log"
      # Docker's semantics: \`-a\` removes every image no container uses, tagged or not
      # (the fake's images are all older than 24h); without it only dangling images go,
      # and every fake image carries a tag.
      case " $* " in
        *" -a"*) awk 'NR==FNR {used[$0]; next} (($1 ":" $2) in used)' "$D/running" "$D/images" > "$D/survivors"
          awk 'NR==FNR {kept[$1 ":" $2]; next} !(($1 ":" $2) in kept) {print "pruned " $1 ":" $2}' "$D/survivors" "$D/images" >> "$D/log"
          mv "$D/survivors" "$D/images" ;;
      esac
      echo ${prunedAvail} > "$D/avail" ;;
    "buildx prune"|"system df") : ;;
    *) echo "unexpected docker command: $*" >&2; return 1 ;;
  esac
}
${script}`,
    });
    return { ...result, log: readFileSync(p("log"), "utf8").trim().split("\n").filter(Boolean) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const REG = IMAGE_REGISTRY;
const FLOOR = GC_FREE_SPACE_FLOOR_BYTES;

test("3042: retention drops registry digest records no local `ds-<image>` tag shares — the orphan and the `pr/` one too", () => {
  const box = runOnFakeBox(pruneScript({ retention: 1, reservedSpace: BUILD_CACHE_RESERVED_SPACE }), {
    // `ds-api` keeps its newest tag (id1); the older SHA2 tag (id2) is pruned.
    images: [`ds-api ${SHA2} id2`, `ds-api ${SHA} id1`],
    digests: [
      `${REG}/api@sha256:kept id1`,
      `${REG}/api@sha256:pruned id2`,
      `${REG}/api@sha256:orphan id3`,
      `${REG}/pr/api@sha256:prorphan id4`,
      `${REG}/api@sha256:running id5`,
    ],
    refuseRmi: [`${REG}/api@sha256:running`],
    avail: FLOOR * 2,
  });
  assert.equal(box.status, 0, box.stderr);
  assert.deepEqual(box.log, [
    `rmi ds-api:${SHA2}`,
    `rmi ${REG}/api@sha256:pruned`,
    `rmi ${REG}/api@sha256:orphan`,
    `rmi ${REG}/pr/api@sha256:prorphan`,
  ]);
  // Both registry namespaces are listed: `*` does not cross a `/` in a reference filter.
  assert.ok(registryRecordsScript().includes(`reference=${REG}/*/*`));
});

test("3042: `gc` drops the registry digest records too, even with no slot image to remove", () => {
  const plan = planUnreferencedImageGc({ images: ["caddy:2"], liveSlots: live({}) });
  assert.deepEqual(plan.remove, []);
  assert.deepEqual(plan.commands.map((step) => step.kind), ["registry-records"]);
});

test("3248: above the floor the floor step reclaims nothing — the BuildKit cache stays", () => {
  const box = runOnFakeBox(freeSpaceFloorScript({ refuse: true }), {
    images: [`ds-api ${SHA2} id2`],
    digests: [`${REG}/api@sha256:orphan id3`],
    avail: FLOOR,
  });
  assert.equal(box.status, 0, box.stderr);
  assert.deepEqual(box.log, []);
});

test("3248: below the floor it reclaims registry orphans and the 24h dangling prune, keeping the running bundle", () => {
  const box = runOnFakeBox(freeSpaceFloorScript({ refuse: true }), {
    images: [`ds-api ${SHA2} id2`, `ds-api ${SHA} id1`, `ds-api-migrate ${SHA} id6`, "caddy 2 id9"],
    digests: [`${REG}/api@sha256:a id1`, `${REG}/api@sha256:orphan id3`],
    running: [`ds-api:${SHA}`],
    avail: FLOOR - 1,
    prunedAvail: FLOOR * 3,
  });
  assert.equal(box.status, 0, box.stderr);
  // The running SHA's bundle — its one-shot migrate image too, which no container
  // uses — survives the prune as well as the `rmi` loop: the fake prune removes what
  // Docker's would, and nothing is logged `pruned`.
  assert.deepEqual(box.log, [
    `rmi ${REG}/api@sha256:orphan`,
    "image prune image prune -f --filter until=24h",
  ]);
  assert.match(box.stdout, /below the 10GB floor/);
});

test("3306: below the floor the newest FLOOR_KEEP_NEWEST tags per repo survive — a concurrent converge keeps its fresh pull", () => {
  assert.equal(FLOOR_KEEP_NEWEST, 1 + PREVIEW_SLOT_CAP);
  const sha = (c) => c.repeat(40);
  // Oldest first: `ds-api` carries two old tags and FLOOR_KEEP_NEWEST newer ones. The
  // newest is another slot's fresh pull, not yet `up -d` — no container uses it.
  const older = [sha("1"), sha("2")];
  const newest = ["3", "4", "5", "6"].map(sha);
  const box = runOnFakeBox(freeSpaceFloorScript({ refuse: true }), {
    images: [
      ...older.map((tag, i) => `ds-api ${tag} old${i}`),
      ...newest.map((tag, i) => `ds-api ${tag} new${i}`),
      `ds-web ${sha("7")} web0`,
    ],
    digests: [],
    running: [`ds-api:${older[0]}`],
    avail: FLOOR - 1,
    prunedAvail: FLOOR * 3,
  });
  assert.equal(box.status, 0, box.stderr);
  // Only the old tag no container uses goes; the running old tag stays, and so does
  // every one of the newest — the prune does not take them either.
  assert.deepEqual(box.log, [`rmi ds-api:${older[1]}`, "image prune image prune -f --filter until=24h"]);
});

test("3306: the old `prune -af` would have taken a kept tag — the fake prune is genuine", () => {
  const box = runOnFakeBox("sudo docker image prune -af --filter until=24h", {
    images: [`ds-api ${SHA} id1`, `ds-api-migrate ${SHA} id6`],
    digests: [],
    running: [`ds-api:${SHA}`],
    avail: FLOOR,
  });
  assert.equal(box.status, 0, box.stderr);
  assert.deepEqual(box.log, ["image prune image prune -af --filter until=24h", `pruned ds-api-migrate:${SHA}`]);
});

// #3459: one release unit as `systemctl list-units --all --plain --no-legend` prints it.
const releaseUnit = (env, sha, step, active = "active", sub = "exited") =>
  `ds-${env}-${sha.slice(0, 12)}-${step}.service loaded ${active} ${sub} ds-release ${env} ${sha.slice(0, 12)} ${step}`;

test("3459: the prune spares the tags of a slot whose release is in flight — pulled, not yet `up -d`, ranked out of retention", () => {
  const fake = (units) =>
    runOnFakeBox(pruneScript({ retention: 1, reservedSpace: BUILD_CACHE_RESERVED_SPACE }), {
      // SHA2 is another slot's fresh pull of an OLDER build: outside retention, no container.
      images: [`ds-api-migrate ${SHA2} id2`, `ds-api-migrate ${SHA} id1`],
      digests: [`${REG}/pr/api-migrate@sha256:fresh id2`],
      units,
      avail: FLOOR * 2,
    });
  // The defect's control: no release unit names SHA2 — its tag and then its record go.
  assert.deepEqual(fake([]).log, [`rmi ds-api-migrate:${SHA2}`, `rmi ${REG}/pr/api-migrate@sha256:fresh`]);
  // Its pull unit has exited and its `up` has not run yet: the bundle stays whole.
  const box = fake([releaseUnit("stage-pr-3454", SHA2, "pull-api-migrate")]);
  assert.equal(box.status, 0, box.stderr);
  assert.deepEqual(box.log, []);
});

test("3459: below the floor the tag loop spares an in-flight release's tags past FLOOR_KEEP_NEWEST", () => {
  const sha = (c) => c.repeat(40);
  const older = [sha("1"), sha("2")];
  const newest = ["3", "4", "5", "6"].map(sha);
  const box = runOnFakeBox(freeSpaceFloorScript({ refuse: true }), {
    images: [...older.map((tag, i) => `ds-api ${tag} old${i}`), ...newest.map((tag, i) => `ds-api ${tag} new${i}`)],
    digests: [],
    units: [releaseUnit("stage-pr-7", older[1], "migrate", "active", "running")],
    avail: FLOOR - 1,
    prunedAvail: FLOOR * 3,
  });
  assert.equal(box.status, 0, box.stderr);
  assert.deepEqual(box.log, [`rmi ds-api:${older[0]}`, "image prune image prune -f --filter until=24h"]);
});

test("3459: the in-flight set is read AFTER the tag listing — a release that starts mid-prune keeps its tag", () => {
  const box = runOnFakeBox(pruneScript({ retention: 1, reservedSpace: BUILD_CACHE_RESERVED_SPACE }), {
    images: [`ds-api ${SHA2} id2`, `ds-api ${SHA} id1`],
    digests: [],
    // The unit appears while the repo is listed; its pull and tag follow the unit's start.
    beforeTagListing: `echo '${releaseUnit("stage-pr-9", SHA2, "pull-api", "active", "running")}' > "$D/units"`,
    avail: FLOOR * 2,
  });
  assert.equal(box.status, 0, box.stderr);
  assert.deepEqual(box.log, []);
});

test("3459: while a stage pull unit runs no registry record is removed — its record has no tag until `docker tag`", () => {
  const box = runOnFakeBox(registryRecordsScript(), {
    images: [`ds-api ${SHA} id1`],
    digests: [`${REG}/api@sha256:orphan id3`, `${REG}/pr/api@sha256:pulling id4`],
    units: [releaseUnit("stage-pr-7", SHA2, "pull-api", "active", "running"), releaseUnit("stage-main", SHA, "up")],
    avail: FLOOR * 2,
  });
  assert.equal(box.status, 0, box.stderr);
  assert.deepEqual(box.log, []);
  assert.match(box.stdout, /registry records kept: a pull is in flight \(ds-stage-pr-7-89abcdef0123-pull-api\.service\)/);
  // An exited pull unit is a finished pull — its record is tagged by then — so the orphan goes.
  const done = runOnFakeBox(registryRecordsScript(), {
    images: [`ds-api ${SHA} id1`],
    digests: [`${REG}/api@sha256:orphan id3`],
    units: [releaseUnit("stage-pr-7", SHA2, "pull-api")],
    avail: FLOOR * 2,
  });
  assert.equal(done.status, 0, done.stderr);
  assert.deepEqual(done.log, [`rmi ${REG}/api@sha256:orphan`]);
});

test("3459: the kept image IDs are read AFTER the pull check — a pull that tags mid-step keeps its record", () => {
  const box = runOnFakeBox(registryRecordsScript(), {
    images: [`ds-api ${SHA} id1`],
    digests: [`${REG}/pr/api@sha256:fresh id7`],
    units: [releaseUnit("stage-pr-7", SHA2, "pull-api", "active", "running")],
    // Right after the record listing the pull tags its image and its unit exits.
    afterRecordsListing: `echo 'ds-api ${SHA2} id7' >> "$D/images"; echo '${releaseUnit("stage-pr-7", SHA2, "pull-api")}' > "$D/units"`,
    avail: FLOOR * 2,
  });
  assert.equal(box.status, 0, box.stderr);
  assert.deepEqual(box.log, []);
});

test("3459: a box whose release units cannot be listed fails the prune — never a prune blind to in-flight releases", () => {
  const prune = pruneScript({ retention: 1, reservedSpace: BUILD_CACHE_RESERVED_SPACE });
  const box = runOnFakeBox(`systemctl() { return 1; }\n${prune}`, {
    images: [`ds-api ${SHA2} id2`, `ds-api ${SHA} id1`],
    digests: [],
    avail: FLOOR * 2,
  });
  assert.notEqual(box.status, 0);
  assert.deepEqual(box.log, []);
  assert.match(box.stderr, /could not list the stage release units/);
});

test("3248: still below the floor after reclaiming, `up` refuses to pull and names the free space", () => {
  const box = runOnFakeBox(freeSpaceFloorScript({ refuse: true }), {
    images: [], digests: [], avail: 1024 ** 3, prunedAvail: 2 * 1024 ** 3,
  });
  assert.equal(box.status, 1);
  assert.match(box.stderr, /2\.0 GiB free/);
  assert.match(box.stderr, /refusing to pull/);
});

test("3248: `gc` still below the floor warns but exits 0 — it reclaimed what it could", () => {
  const box = runOnFakeBox(freeSpaceFloorScript({ refuse: false }), {
    images: [], digests: [], avail: 1024 ** 3, prunedAvail: 2 * 1024 ** 3,
  });
  assert.equal(box.status, 0, box.stderr);
  assert.match(box.stdout, /2\.0 GiB free/);
});

test("3248: a long prune prints progress while it frees space, and nothing while it frees none", () => {
  const moving = runOnFakeBox(freeSpaceFloorScript({ refuse: false, beatSeconds: 1 }), {
    images: [], digests: [], avail: FLOOR - 3,
    pruneSteps: [FLOOR - 2, FLOOR - 1, FLOOR, FLOOR + 1], prunedAvail: FLOOR * 2,
  });
  assert.equal(moving.status, 0, moving.stderr);
  assert.ok((moving.stdout.match(/image prune still running/g) ?? []).length >= 2, moving.stdout);
  // A prune that frees nothing prints no beat: the stall watchdog still sees a hang.
  const stuck = runOnFakeBox(freeSpaceFloorScript({ refuse: false, beatSeconds: 1 }), {
    images: [], digests: [], avail: FLOOR - 3, pruneSteps: ["same", "same", "same"], prunedAvail: FLOOR - 3,
  });
  assert.equal(stuck.status, 0, stuck.stderr);
  assert.doesNotMatch(stuck.stdout, /still running/);
});

test("3248: `up` holds the free-disk floor BEFORE anything is shipped or pulled", () => {
  const steps = upPlan().steps;
  const floor = steps.findIndex((step) => step.kind === "disk-floor");
  const pull = steps.findIndex((step) => step.label === "pull recorded images");
  assert.equal(floor, 0);
  assert.ok(pull > floor);
  assert.equal(steps[floor].refuse, true);
});

test("3248: `gc` holds the floor without refusing", () => {
  const step = planFreeSpaceFloor({ refuse: false });
  assert.equal(step.kind, "disk-floor");
  assert.equal(step.refuse, false);
});

// #2920: the stage `main` converge owns the shared stg-infra edge config; a PR slot never
// installs it.
test("2920: a `main` up installs the stg-infra edge config from the shipped tree, right after the ship", () => {
  const plan = upPlan({ slot: "main", liveSlots: live({ main: [] }), databaseExists: true, shaInMain: true });
  const names = labels(plan);
  assert.equal(names[names.indexOf("ship the tree") + 1], "install the stg-infra edge config");
  const step = stepOf(plan, "install the stg-infra edge config");
  assert.equal(step.kind, "edge-config");
  assert.equal(step.sha, SHA);
  assert.equal(step.sourceDir, `${slotTreeDir("main")}/infra/deploy/compose/stg-infra`);
});

test("2920: a PR slot's up never installs the edge config; `reset main` does", () => {
  assert.ok(!labels(upPlan({ shaInMain: true })).includes("install the stg-infra edge config"));
  const reset = planSlotReset({
    sha: SHA,
    images: IMAGES,
    liveSlots: live({ main: [] }),
    baseDomain: BASE,
    actor: "tech-lead",
    subjects: SUBJECTS,
    shaInMain: true,
  });
  assert.ok(labels(reset).includes("install the stg-infra edge config"));
});

test("2920: a `main` converge on a SHA not on `main` (a hotfix ref) keeps the box's edge config", () => {
  const notOnMain = upPlan({ slot: "main", liveSlots: live({ main: [] }), databaseExists: true });
  assert.ok(!labels(notOnMain).includes("install the stg-infra edge config"));
  const reset = planSlotReset({
    sha: SHA,
    images: IMAGES,
    liveSlots: live({ main: [] }),
    baseDomain: BASE,
    actor: "tech-lead",
    subjects: SUBJECTS,
    shaInMain: false,
  });
  assert.ok(!labels(reset).includes("install the stg-infra edge config"));
});

test("2920: the edge-config step needs its box effect, with no offline fallback", async () => {
  const plan = { slot: "main", sha: SHA, steps: [{ kind: "edge-config", label: "install the stg-infra edge config" }] };
  await assert.rejects(runSlotPlan(plan, { sh: async () => {} }), /needs a `edgeConfig` effect/);
});
