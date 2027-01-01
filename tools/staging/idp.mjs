/**
 * The staging box's converge against the ONE shared Zitadel instance.
 *
 * Three jobs, all idempotent:
 *
 * 1. **Redirect URIs.** §3 «Identity» gives the stand one Zitadel, one project, one
 *    OIDC client, so a slot's `/auth/callback` works only if it is registered on that
 *    shared app. The registration write is WHOLE-SET — a partial list silently
 *    unregisters every other slot (#2064 addendum 2) — so the desired set is always
 *    the whole `renderIdpRedirectUris(registry, baseDomain)` output, unioned with the
 *    URIs `provision.sh` pinned through `IDP_REDIRECT_URIS` / `IDP_POST_LOGOUT_URIS`.
 *
 * 2. **Golden identities.** The accounts (five named + the #2805 worker pool) of `packages/db/src/seed/golden/idp.ts`
 *    are the fixture every regression scenario signs in as. `reset-identities`
 *    guarantees their existence, their password and their email-verified state, and on
 *    slot `main` replaces a suite account whose event history grew too long (#4914).
 *
 * 3. **The stage staff** (#2531, #5118, #5178). Two agent admins and an agent committee member
 *    outside the golden catalogue whose password and TOTP factor this file converges, so
 *    an agent can pass the admin's second-factor challenge without the owner's
 *    authenticator: one set for slot `main`, another for the PR slots (`stageStaffFor`).
 *
 * Shape of every function here: the PLANS are pure (`planRedirectUriConverge`,
 * `planGoldenIdentities`) and the effects arrive injected (`fetch`, `readFile`,
 * `log`), which is what lets the whole file be unit-tested without a Zitadel.
 *
 * Probe → act only when needed → a failing act is a HARD failure. There is no
 * tolerated-failure flag in this file: a redirect set that silently failed to
 * register produces `invalid redirect_uri` at login, which reads as a product bug.
 *
 * The PAT, the golden passwords and the `Authorization` header are NEVER logged and
 * never put into an error message — only presence flags are.
 */
import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";

/** Every failure this module raises. Never carries a credential in its message. */
export class IdpError extends Error {
  constructor(message) {
    super(message);
    this.name = "IdpError";
  }
}

/** The bootstrap PAT `provision.sh` also authenticates with (root:root 0600). */
export const IDP_PAT_FILE = "/etc/ds-platform/idp-bootstrap-pat.txt";

/**
 * Tool-owned, NON-secret: every golden subject id `seed:golden` needs.
 *
 * Subjects are opaque Zitadel ids, not credentials, so they live in their own
 * 0644 file rather than in the root-0700 secret set (`stage.env`) — which keeps
 * `reset-identities` from having to rewrite a secret-bearing file in place
 * (#2064 addendum 5, fork 1). The passwords stay owner-placed in `stage.env`.
 */
export const GOLDEN_SUBJECTS_PATH = "/etc/ds-platform/golden-subjects.env";

/** `provision.sh` defaults — the stage instance reuses the same project/app name. */
export const DEFAULT_PROJECT_NAME = "ds-platform-dev";
export const DEFAULT_APP_NAME = "ds-platform-dev";

/**
 * The golden fixture catalogue, mirroring `packages/db/src/seed/golden/idp.ts`.
 *
 * That TypeScript module is the SSOT of the contract; this file cannot import it,
 * because `tools/staging/*.mjs` runs as plain ESM with zero workspace dependencies
 * (`node tools/staging/idp.mjs`, no build step) — `packages/db` is not importable here. `idp.test.mjs`
 * therefore reads the TypeScript source and fails on any drift between the two, so
 * the mirror can never quietly diverge from the seed contract it serves.
 */
// `role` is mirrored too: `idp.test.mjs` compares the whole catalogue field by field
// against packages/db/src/seed/golden/idp.ts, and a field that is not mirrored is a
// field the drift test cannot see (#2064 addendum 6 §1).
export const GOLDEN_IDP_ACCOUNTS = Object.freeze([
  Object.freeze({
    key: "doctorUnverified",
    username: "golden.doctor.unverified@example.test",
    role: "doctor_guest",
    roleKeys: ["doctor_guest"],
    emailVerified: false,
    mfaEnrolled: false,
    idpAccountExpected: true,
    subjectEnvVar: "DS_GOLDEN_SUB_DOCTOR_UNVERIFIED",
    passwordEnvVar: "DS_GOLDEN_PASSWORD_DOCTOR_UNVERIFIED",
  }),
  Object.freeze({
    key: "doctorVerified",
    username: "golden.doctor.verified@example.test",
    role: "doctor_guest",
    roleKeys: ["doctor_guest"],
    emailVerified: true,
    mfaEnrolled: false,
    idpAccountExpected: true,
    subjectEnvVar: "DS_GOLDEN_SUB_DOCTOR_VERIFIED",
    passwordEnvVar: "DS_GOLDEN_PASSWORD_DOCTOR_VERIFIED",
  }),
  Object.freeze({
    key: "doctorMfa",
    username: "golden.doctor.mfa@example.test",
    role: "doctor_guest",
    roleKeys: ["doctor_guest"],
    emailVerified: true,
    // MFA enrolment is NOT converged here: the `doctorMfa` / `admin` factors are
    // enrolled in the owner's authenticator and `reset-identities` guarantees only
    // existence, password and email-verified state. The account agents pass a TOTP
    // challenge with is the agent admin below, whose factor IS converged (#2531).
    mfaEnrolled: true,
    idpAccountExpected: true,
    subjectEnvVar: "DS_GOLDEN_SUB_DOCTOR_MFA",
    passwordEnvVar: "DS_GOLDEN_PASSWORD_DOCTOR_MFA",
  }),
  Object.freeze({
    key: "doctorDeleted",
    username: "golden.doctor.deleted@example.test",
    role: "doctor_guest",
    roleKeys: ["doctor_guest"],
    emailVerified: true,
    mfaEnrolled: false,
    // No live IdP account may exist for the soft-deleted doctor, yet the seed still
    // needs a stable subject for its NOT NULL `users.zitadel_sub` — hence the
    // synthetic one below (#2064 addendum 5, fork 2).
    idpAccountExpected: false,
    subjectEnvVar: "DS_GOLDEN_SUB_DOCTOR_DELETED",
    passwordEnvVar: "DS_GOLDEN_PASSWORD_DOCTOR_DELETED",
  }),
  Object.freeze({
    key: "admin",
    username: "golden.admin@example.test",
    role: "platform_admin",
    // #2456: staff are users too — the visitor role plus the admin rights on top.
    // #4012: the owner's walk of 024 EARS-24 edits learning rules as this admin.
    roleKeys: ["doctor_guest", "platform_admin", "learning_rules_editor"],
    emailVerified: true,
    mfaEnrolled: true,
    idpAccountExpected: true,
    subjectEnvVar: "DS_GOLDEN_SUB_ADMIN",
    passwordEnvVar: "DS_GOLDEN_PASSWORD_ADMIN",
  }),
  // #2805 — the worker pool of `doctorVerified` (`GOLDEN_WORKER_POOL_SIZE` in
  // `ids.ts`): one account per parallel Playwright worker beyond worker 0. Each
  // shares the verified doctor's PASSWORD env var — no new secret — and has its
  // own subject.
  Object.freeze({
    key: "doctorVerifiedW1",
    username: "golden.doctor.verified.w1@example.test",
    role: "doctor_guest",
    roleKeys: ["doctor_guest"],
    emailVerified: true,
    mfaEnrolled: false,
    idpAccountExpected: true,
    subjectEnvVar: "DS_GOLDEN_SUB_DOCTOR_VERIFIED_W1",
    passwordEnvVar: "DS_GOLDEN_PASSWORD_DOCTOR_VERIFIED",
  }),
  Object.freeze({
    key: "doctorVerifiedW2",
    username: "golden.doctor.verified.w2@example.test",
    role: "doctor_guest",
    roleKeys: ["doctor_guest"],
    emailVerified: true,
    mfaEnrolled: false,
    idpAccountExpected: true,
    subjectEnvVar: "DS_GOLDEN_SUB_DOCTOR_VERIFIED_W2",
    passwordEnvVar: "DS_GOLDEN_PASSWORD_DOCTOR_VERIFIED",
  }),
  Object.freeze({
    key: "doctorVerifiedW3",
    username: "golden.doctor.verified.w3@example.test",
    role: "doctor_guest",
    roleKeys: ["doctor_guest"],
    emailVerified: true,
    mfaEnrolled: false,
    idpAccountExpected: true,
    subjectEnvVar: "DS_GOLDEN_SUB_DOCTOR_VERIFIED_W3",
    passwordEnvVar: "DS_GOLDEN_PASSWORD_DOCTOR_VERIFIED",
  }),
  Object.freeze({
    key: "doctorVerifiedW4",
    username: "golden.doctor.verified.w4@example.test",
    role: "doctor_guest",
    roleKeys: ["doctor_guest"],
    emailVerified: true,
    mfaEnrolled: false,
    idpAccountExpected: true,
    subjectEnvVar: "DS_GOLDEN_SUB_DOCTOR_VERIFIED_W4",
    passwordEnvVar: "DS_GOLDEN_PASSWORD_DOCTOR_VERIFIED",
  }),
  Object.freeze({
    key: "doctorVerifiedW5",
    username: "golden.doctor.verified.w5@example.test",
    role: "doctor_guest",
    roleKeys: ["doctor_guest"],
    emailVerified: true,
    mfaEnrolled: false,
    idpAccountExpected: true,
    subjectEnvVar: "DS_GOLDEN_SUB_DOCTOR_VERIFIED_W5",
    passwordEnvVar: "DS_GOLDEN_PASSWORD_DOCTOR_VERIFIED",
  }),
  Object.freeze({
    key: "doctorVerifiedW6",
    username: "golden.doctor.verified.w6@example.test",
    role: "doctor_guest",
    roleKeys: ["doctor_guest"],
    emailVerified: true,
    mfaEnrolled: false,
    idpAccountExpected: true,
    subjectEnvVar: "DS_GOLDEN_SUB_DOCTOR_VERIFIED_W6",
    passwordEnvVar: "DS_GOLDEN_PASSWORD_DOCTOR_VERIFIED",
  }),
  Object.freeze({
    key: "doctorVerifiedW7",
    username: "golden.doctor.verified.w7@example.test",
    role: "doctor_guest",
    roleKeys: ["doctor_guest"],
    emailVerified: true,
    mfaEnrolled: false,
    idpAccountExpected: true,
    subjectEnvVar: "DS_GOLDEN_SUB_DOCTOR_VERIFIED_W7",
    passwordEnvVar: "DS_GOLDEN_PASSWORD_DOCTOR_VERIFIED",
  }),
  Object.freeze({
    key: "doctorVerifiedW8",
    username: "golden.doctor.verified.w8@example.test",
    role: "doctor_guest",
    roleKeys: ["doctor_guest"],
    emailVerified: true,
    mfaEnrolled: false,
    idpAccountExpected: true,
    subjectEnvVar: "DS_GOLDEN_SUB_DOCTOR_VERIFIED_W8",
    passwordEnvVar: "DS_GOLDEN_PASSWORD_DOCTOR_VERIFIED",
  }),
  Object.freeze({
    key: "doctorVerifiedW9",
    username: "golden.doctor.verified.w9@example.test",
    role: "doctor_guest",
    roleKeys: ["doctor_guest"],
    emailVerified: true,
    mfaEnrolled: false,
    idpAccountExpected: true,
    subjectEnvVar: "DS_GOLDEN_SUB_DOCTOR_VERIFIED_W9",
    passwordEnvVar: "DS_GOLDEN_PASSWORD_DOCTOR_VERIFIED",
  }),
  Object.freeze({
    key: "doctorVerifiedW10",
    username: "golden.doctor.verified.w10@example.test",
    role: "doctor_guest",
    roleKeys: ["doctor_guest"],
    emailVerified: true,
    mfaEnrolled: false,
    idpAccountExpected: true,
    subjectEnvVar: "DS_GOLDEN_SUB_DOCTOR_VERIFIED_W10",
    passwordEnvVar: "DS_GOLDEN_PASSWORD_DOCTOR_VERIFIED",
  }),
  Object.freeze({
    key: "doctorVerifiedW11",
    username: "golden.doctor.verified.w11@example.test",
    role: "doctor_guest",
    roleKeys: ["doctor_guest"],
    emailVerified: true,
    mfaEnrolled: false,
    idpAccountExpected: true,
    subjectEnvVar: "DS_GOLDEN_SUB_DOCTOR_VERIFIED_W11",
    passwordEnvVar: "DS_GOLDEN_PASSWORD_DOCTOR_VERIFIED",
  }),
  Object.freeze({
    key: "doctorVerifiedW12",
    username: "golden.doctor.verified.w12@example.test",
    role: "doctor_guest",
    roleKeys: ["doctor_guest"],
    emailVerified: true,
    mfaEnrolled: false,
    idpAccountExpected: true,
    subjectEnvVar: "DS_GOLDEN_SUB_DOCTOR_VERIFIED_W12",
    passwordEnvVar: "DS_GOLDEN_PASSWORD_DOCTOR_VERIFIED",
  }),
  Object.freeze({
    key: "doctorVerifiedW13",
    username: "golden.doctor.verified.w13@example.test",
    role: "doctor_guest",
    roleKeys: ["doctor_guest"],
    emailVerified: true,
    mfaEnrolled: false,
    idpAccountExpected: true,
    subjectEnvVar: "DS_GOLDEN_SUB_DOCTOR_VERIFIED_W13",
    passwordEnvVar: "DS_GOLDEN_PASSWORD_DOCTOR_VERIFIED",
  }),
  Object.freeze({
    key: "doctorVerifiedW14",
    username: "golden.doctor.verified.w14@example.test",
    role: "doctor_guest",
    roleKeys: ["doctor_guest"],
    emailVerified: true,
    mfaEnrolled: false,
    idpAccountExpected: true,
    subjectEnvVar: "DS_GOLDEN_SUB_DOCTOR_VERIFIED_W14",
    passwordEnvVar: "DS_GOLDEN_PASSWORD_DOCTOR_VERIFIED",
  }),
  Object.freeze({
    key: "doctorVerifiedW15",
    username: "golden.doctor.verified.w15@example.test",
    role: "doctor_guest",
    roleKeys: ["doctor_guest"],
    emailVerified: true,
    mfaEnrolled: false,
    idpAccountExpected: true,
    subjectEnvVar: "DS_GOLDEN_SUB_DOCTOR_VERIFIED_W15",
    passwordEnvVar: "DS_GOLDEN_PASSWORD_DOCTOR_VERIFIED",
  }),
]);

/**
 * #4914: a golden account with more events than this is replaced by a fresh one.
 *
 * Zitadel sometimes reads every event of a user to answer one look-up, so a long
 * history makes a cold sign-in slow; the events belong to the user id.
 */
export const GOLDEN_EVENT_LIMIT = 2_000;

/**
 * The only accounts that may ever be deleted for their history: the suite's own.
 * Everything a person has in an authenticator app (`admin`, `doctorMfa`) and the tool's
 * staff accounts stay out of this list for good.
 */
export const GOLDEN_RECREATE_KEYS = Object.freeze([
  "doctorVerified",
  "doctorVerifiedW1",
  "doctorVerifiedW2",
  "doctorVerifiedW3",
  "doctorVerifiedW4",
  "doctorVerifiedW5",
  "doctorVerifiedW6",
  "doctorVerifiedW7",
  "doctorVerifiedW8",
  "doctorVerifiedW9",
  "doctorVerifiedW10",
  "doctorVerifiedW11",
  "doctorVerifiedW12",
  "doctorVerifiedW13",
  "doctorVerifiedW14",
  "doctorVerifiedW15",
]);

/** Root-only (0600), tool-owned: what the converge last set as each account's password. */
export const GOLDEN_PASSWORD_STATE_PATH = "/etc/ds-platform/golden-password-state.json";

/** Every `DS_GOLDEN_SUB_*` name — the five named accounts and the #2805 worker pool — in catalogue order. */
export const GOLDEN_SUBJECT_ENV_VARS = Object.freeze(
  GOLDEN_IDP_ACCOUNTS.map((account) => account.subjectEnvVar),
);

/**
 * The distinct `DS_GOLDEN_PASSWORD_*` names of the live accounts, in catalogue order.
 * Distinct, because the #2805 worker pool reuses the verified doctor's variable.
 */
export const GOLDEN_PASSWORD_ENV_VARS = Object.freeze([
  ...new Set(
    GOLDEN_IDP_ACCOUNTS.filter((account) => account.idpAccountExpected).map(
      (account) => account.passwordEnvVar,
    ),
  ),
]);

// --- pure plans --------------------------------------------------------------

/**
 * The soft-deleted doctor's synthetic subject.
 *
 * Deterministic (same username ⇒ same subject on every run, on every box) and
 * unmistakable: the `golden-deleted-` marker means a human reading `users.zitadel_sub`
 * knows no Zitadel account backs it, and the shape can never collide with a real
 * Zitadel id (those are decimal snowflakes).
 */
export function goldenDeletedSubject(username) {
  const digest = createHash("sha256").update(String(username)).digest("hex");
  return `golden-deleted-${digest.slice(0, 32)}`;
}

/**
 * The pinned URI list as `stage.env` spells it — comma separated, trimmed.
 *
 * The exact split `infra/dev-stand/idp/provision.sh` does (`:281-282`) on the same two
 * keys, so the stage's own hosts survive a slot converge: the write is whole-set, and
 * sending only what the slot registry renders would unregister everything provisioning
 * put there (#2064 addendum 6).
 */
export function parsePinnedUris(text) {
  return String(text ?? "")
    .split(",")
    .map((uri) => uri.trim())
    .filter(Boolean);
}

/** `a ∪ b`, order preserved, duplicates dropped — the whole-set union. */
export function unionUris(pinned, rendered) {
  return [...new Set([...(pinned ?? []), ...(rendered ?? [])])].filter(Boolean);
}

const sameSet = (a, b) => {
  const left = [...new Set(a ?? [])].sort();
  const right = [...new Set(b ?? [])].sort();
  return left.length === right.length && left.every((value, i) => value === right[i]);
};

/**
 * The OIDC app config the converge writes, minus `name`.
 *
 * Byte-for-byte the payload `infra/dev-stand/idp/provision.sh` builds (:291-309), so
 * a converge from either side leaves the app in the same state. `name` is stripped
 * exactly as `provision.sh` strips it on the update path: it belongs to the app
 * resource, not to its `oidc_config` sub-resource.
 */
function oidcConfigBody({ redirectUris, postLogoutRedirectUris, loginVersion }) {
  return {
    redirectUris,
    postLogoutRedirectUris,
    responseTypes: ["OIDC_RESPONSE_TYPE_CODE"],
    grantTypes: ["OIDC_GRANT_TYPE_AUTHORIZATION_CODE", "OIDC_GRANT_TYPE_REFRESH_TOKEN"],
    appType: "OIDC_APP_TYPE_WEB",
    authMethodType: "OIDC_AUTH_METHOD_TYPE_BASIC",
    version: "OIDC_VERSION_1_0",
    devMode: true,
    accessTokenType: "OIDC_TOKEN_TYPE_JWT",
    accessTokenRoleAssertion: true,
    idTokenRoleAssertion: true,
    idTokenUserinfoAssertion: true,
    // Login V2 is selected per app (ADR-0015 §4) and this converge OWNS the value as
    // desired state (`sharedAppLoginVersion`), the same one provision.sh step 3 writes:
    // the v1 management update resets an omitted loginVersion to «unspecified»
    // (= Login V1), so every write carries it and a wiped one is restored.
    loginVersion,
  };
}

/**
 * The shared headless app's desired Login V2 version: the IdP's own login UI,
 * `<IdP base URL>/ui/v2/login` — the value provision.sh step 3 derives
 * (`${IDP_LOGIN_BASE_URI:-${BASE_URL}/ui/v2/login}`), honouring the same
 * `IDP_LOGIN_BASE_URI` override. `idpBaseUrl` is the origin the slot tooling already
 * talks to (`resolveIdpBaseUrl` → `createIdpClient().origin`).
 */
export function sharedAppLoginVersion({ idpBaseUrl, loginBaseUri } = {}) {
  const override = String(loginBaseUri ?? "").trim();
  const origin = String(idpBaseUrl ?? "").trim().replace(/\/+$/, "");
  if (!override && !origin) {
    throw new IdpError("the shared app's Login V2 base_uri needs the IdP base URL");
  }
  return { loginV2: { baseUri: assertExactUri(override || `${origin}/ui/v2/login`) } };
}

const loginBaseUriOf = (config) => config?.loginVersion?.loginV2?.baseUri;

/**
 * ensure-present for the WHOLE redirect set AND the app's Login V2 version:
 * `{ action: "skip" }` when the app already carries exactly both, `{ action: "put",
 * body }` otherwise. A matching redirect set whose loginVersion was wiped (a write
 * from tooling that omitted it) or points elsewhere is a PUT, never a skip.
 *
 * The compare is order-insensitive (Zitadel does not promise to echo the order it was
 * given) while the write sends the ordered set, so a converge is stable: a second run
 * over the same registry skips instead of PUTting the same list forever.
 */
export function planRedirectUriConverge({ current, desired }) {
  const redirectUris = [...(desired?.redirectUris ?? [])];
  const postLogoutRedirectUris = [...(desired?.postLogoutUris ?? desired?.postLogoutRedirectUris ?? [])];
  const loginVersion = desired?.loginVersion;
  if (!loginBaseUriOf(desired)) {
    // A write without it would reset the app to Login V1 (see `oidcConfigBody`).
    throw new IdpError("the redirect converge needs the shared app's desired Login V2 version");
  }
  if (
    sameSet(current?.redirectUris, redirectUris) &&
    sameSet(current?.postLogoutRedirectUris, postLogoutRedirectUris) &&
    loginBaseUriOf(current) === loginBaseUriOf(desired)
  ) {
    return { action: "skip" };
  }
  return {
    action: "put",
    body: oidcConfigBody({ redirectUris, postLogoutRedirectUris, loginVersion }),
  };
}

/**
 * The ordered converge steps for the golden fixture, plus the subject map.
 *
 * `existing` maps username → `{ userId, emailVerified, grant, passwordCurrent }` for the
 * accounts the IdP currently holds (absent ⇒ no entry); `grant` is that user's
 * authorization on the shared project, `{ id, roleKeys }` or `null`. Membership decides
 * the verb:
 *
 * - `idpAccountExpected: true` — ensure-PRESENT. Created when absent; the password is
 *   set unless `passwordCurrent` proves the IdP already holds it (a drifted one is
 *   indistinguishable from a broken login, a repeated write only grows the account's
 *   history, #4914), and the email-verified state is converged.
 * - `idpAccountExpected: false` — ensure-ABSENT. Deleted only when a live account
 *   carries the username; never created.
 *
 * The one asymmetry: Zitadel has no «un-verify» verb, so an account that is verified
 * while the fixture demands an UNverified one is rebuilt (delete, then create with the
 * flag off) rather than left in a state the fixture does not describe.
 *
 * The project GRANT is converged the same way, and for the same reason the password
 * is: an account that exists and signs in but carries no `platform_admin` grant is
 * indistinguishable, from the walkthrough's side, from a broken admin. A created
 * account always gets one; a live one gets a step only when its role keys differ
 * from the catalogue's, so a converged box plans nothing here.
 */
export function planGoldenIdentities({ accounts, existing }) {
  const steps = [];
  const subjects = {};
  for (const account of accounts ?? []) {
    const live = existing?.[account.username];
    if (!account.idpAccountExpected) {
      subjects[account.subjectEnvVar] = goldenDeletedSubject(account.username);
      if (live?.userId) {
        steps.push({
          op: "delete",
          username: account.username,
          userId: live.userId,
          key: account.key,
        });
      }
      continue;
    }
    const mustRebuild = Boolean(live) && live.emailVerified === true && !account.emailVerified;
    if (live?.userId && !mustRebuild) {
      subjects[account.subjectEnvVar] = live.userId;
      if (!live.passwordCurrent) {
        steps.push({
          op: "set-password",
          username: account.username,
          userId: live.userId,
          key: account.key,
          passwordEnvVar: account.passwordEnvVar,
        });
      }
      if (account.emailVerified && !live.emailVerified) {
        steps.push({
          op: "verify-email",
          username: account.username,
          userId: live.userId,
          key: account.key,
        });
      }
      if (!sameSet(live.grant?.roleKeys, account.roleKeys)) {
        steps.push({
          op: "ensure-grant",
          username: account.username,
          userId: live.userId,
          key: account.key,
          grantId: live.grant?.id ?? null,
          roleKeys: account.roleKeys,
        });
      }
      continue;
    }
    if (mustRebuild) {
      steps.push({
        op: "delete",
        username: account.username,
        userId: live.userId,
        key: account.key,
      });
    }
    steps.push({
      op: "create",
      username: account.username,
      key: account.key,
      emailVerified: account.emailVerified,
      subjectEnvVar: account.subjectEnvVar,
      passwordEnvVar: account.passwordEnvVar,
    });
    // The password is set as its own step even though `create` carries one: the
    // create path and the converged path must leave exactly the same state, and a
    // single «set password» verb is one place to get that wrong instead of two.
    steps.push({
      op: "set-password",
      username: account.username,
      userId: null,
      key: account.key,
      passwordEnvVar: account.passwordEnvVar,
    });
    // Always on the create path: a user Zitadel has just minted carries no
    // authorization at all, so there is nothing to compare against.
    steps.push({
      op: "ensure-grant",
      username: account.username,
      userId: null,
      key: account.key,
      grantId: null,
      roleKeys: account.roleKeys,
    });
  }
  return { steps, subjects };
}

// --- the password state (#4914) ----------------------------------------------

const SCRYPT = Object.freeze({ N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });

const passwordDigest = (password, salt) =>
  scryptSync(password, Buffer.from(salt, "base64"), 32, SCRYPT);

/** What one password write leaves behind; `changedAt` is the IdP's own time of it. */
export function passwordRecord({ userId, password, changedAt }) {
  const salt = randomBytes(16).toString("base64");
  return { userId, salt, digest: passwordDigest(password, salt).toString("base64"), changedAt };
}

/** Why the password must be written, or `null` when the IdP provably still holds it. */
export function passwordWriteReason({ record, live, password }) {
  const { salt, digest, changedAt } = record ?? {};
  if ([salt, digest, changedAt].some((value) => typeof value !== "string" || !value)) {
    return "no record of an earlier write";
  }
  if (record.userId !== live.userId) return "the account is new";
  if (changedAt !== live.passwordChanged) return "it was changed at the IdP since";
  const stored = Buffer.from(digest, "base64");
  const wanted = passwordDigest(password, salt);
  return stored.length === wanted.length && timingSafeEqual(stored, wanted)
    ? null
    : "its configured value changed";
}

export function renderPasswordState(records) {
  return `${JSON.stringify({ version: 1, accounts: records }, null, 2)}\n`;
}

/** The records by username. Text that is not this file's format holds no record. */
export function parsePasswordState(text) {
  try {
    const parsed = JSON.parse(text);
    if (parsed?.version === 1 && parsed.accounts && typeof parsed.accounts === "object") {
      return parsed.accounts;
    }
  } catch {
    // Falls through: without a record every password is simply set again.
  }
  return {};
}

// --- the tool-owned subjects file --------------------------------------------

/** The 0644 file `reset-identities` writes and `renderSlotEnv` merges. */
export function renderGoldenSubjectsEnv(subjects) {
  const lines = [
    "# generated by tools/staging/idp.mjs (`ds-slot reset-identities`) — do not edit by hand",
    "# Opaque Zitadel subject ids, NOT secrets. The golden PASSWORDS live in",
    "# /etc/ds-platform/stage.env and stay owner-placed (#2064 addendum 5).",
  ];
  for (const name of GOLDEN_SUBJECT_ENV_VARS) {
    const value = subjects?.[name];
    if (!value) throw new IdpError(`golden subject ${name} is missing — refusing to write a blank`);
    lines.push(`${name}=${value}`);
  }
  lines.push("");
  return lines.join("\n");
}

/** The same file, read back. Unknown names are ignored; every catalogue name is required. */
export function parseGoldenSubjectsEnv(text) {
  const subjects = {};
  for (const line of String(text ?? "").split(/\r?\n/)) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (!match) continue;
    if (GOLDEN_SUBJECT_ENV_VARS.includes(match[1])) subjects[match[1]] = match[2];
  }
  const missing = GOLDEN_SUBJECT_ENV_VARS.filter((name) => !subjects[name]);
  if (missing.length) {
    throw new IdpError(
      `${GOLDEN_SUBJECTS_PATH} is missing ${missing.join(", ")} — run \`ds-slot reset-identities <slot>\` first`,
    );
  }
  return subjects;
}

/**
 * The subjects as they are on disk, or a refusal naming the command that writes them.
 *
 * Fail-closed on purpose: a slot env rendered with BLANK `DS_GOLDEN_SUB_*` would let
 * `slot up` run all the way to `seed:golden`, which then aborts inside a container
 * with a message about environment variables nobody set — the refusal has to name
 * `ds-slot reset-identities` at the point the operator can act on it.
 */
export function readGoldenSubjects({ readFile = readFileSync, path = GOLDEN_SUBJECTS_PATH } = {}) {
  let text;
  try {
    text = readFile(path, "utf8");
  } catch (err) {
    if (err?.code === "ENOENT") {
      throw new IdpError(
        `${path} does not exist — run \`ds-slot reset-identities <slot>\` once before bringing a slot up`,
      );
    }
    throw err;
  }
  return parseGoldenSubjectsEnv(text);
}

// --- the Zitadel client (injected `fetch`) -----------------------------------

/**
 * The smallest possible Zitadel client: one `request` verb over an injected `fetch`.
 *
 * Mirrors `provision.sh`'s `api()` helper — bearer PAT, JSON content type, the path
 * appended raw to the origin so `/management/v1/...`, `/auth/v1/...` and `/v2/...`
 * hang off the same base URL. A non-2xx is an IdpError carrying the method, the path
 * and the status — never the token, never a request body (which may hold a password).
 */
export function createIdpClient({ fetch: fetchImpl, baseUrl, pat }) {
  if (typeof fetchImpl !== "function") throw new IdpError("createIdpClient needs a `fetch`");
  if (!baseUrl) throw new IdpError("createIdpClient needs a base URL (IDP_BASE_URL)");
  if (!pat) throw new IdpError(`createIdpClient needs the bootstrap PAT (${IDP_PAT_FILE})`);
  const origin = String(baseUrl).replace(/\/$/, "");
  return {
    origin,
    async request(method, path, body, { allowStatus = [] } = {}) {
      let res;
      try {
        res = await fetchImpl(`${origin}${path}`, {
          method,
          headers: {
            Authorization: `Bearer ${pat}`,
            "Content-Type": "application/json",
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
      } catch (err) {
        throw new IdpError(
          `${method} ${path} could not reach the IdP at ${origin}: ${err?.message ?? err}`,
        );
      }
      // `allowStatus` is only for a caller that proves the outcome by its own re-read.
      if (!res.ok && allowStatus.includes(res.status)) return null;
      if (!res.ok) {
        throw new IdpError(`${method} ${path} answered ${res.status} (IdP at ${origin})`);
      }
      return await res.json();
    },
  };
}

// --- redirect-URI converge ---------------------------------------------------

/**
 * The shared project's id.
 *
 * Its own function because BOTH the redirect converge (which wants the app inside
 * the project) and the grant converge (which wants only the project) need it, and a
 * second copy of this lookup is a second place the «run provision.sh first» refusal
 * could drift.
 */
async function resolveProjectId(client, projectName) {
  const projects = await client.request("POST", "/management/v1/projects/_search", {
    queries: [{ nameQuery: { name: projectName, method: "TEXT_QUERY_METHOD_EQUALS" } }],
  });
  const projectId = (projects?.result ?? []).find((item) => item.name === projectName)?.id;
  if (!projectId) {
    throw new IdpError(
      `the shared project "${projectName}" does not exist on this IdP — this tool CONVERGES ` +
        "the stand's app, it never bootstraps it; run infra/dev-stand/idp/provision.sh first",
    );
  }
  return projectId;
}

async function resolveSharedApp(client, { projectName, appName }) {
  const projectId = await resolveProjectId(client, projectName);
  const apps = await client.request(
    "POST",
    `/management/v1/projects/${projectId}/apps/_search`,
    { queries: [{ nameQuery: { name: appName, method: "TEXT_QUERY_METHOD_EQUALS" } }] },
  );
  const appId = (apps?.result ?? []).find((item) => item.name === appName)?.id;
  if (!appId) {
    throw new IdpError(
      `the shared OIDC app "${appName}" does not exist in project "${projectName}" — run ` +
        "infra/dev-stand/idp/provision.sh first (this tool never creates the app)",
    );
  }
  return { projectId, appId };
}

/**
 * What the app's read-back lacks (`missing`) or carries beyond (`extra`) the desired
 * set, per list — a URI held in the wrong list is not converged — plus a Login V2
 * base_uri that differs from the desired one (`loginBaseUri: { want, have }`, else
 * `null`). Every list empty and no Login V2 difference ⇒ converged.
 */
export function diffRedirectSet({ current, desired }) {
  const diff = (have, want) => {
    const h = new Set(have ?? []);
    const w = new Set(want ?? []);
    return {
      missing: [...w].filter((uri) => !h.has(uri)).sort(),
      extra: [...h].filter((uri) => !w.has(uri)).sort(),
    };
  };
  return {
    redirect: diff(current?.redirectUris, desired?.redirectUris),
    postLogout: diff(
      current?.postLogoutRedirectUris,
      desired?.postLogoutUris ?? desired?.postLogoutRedirectUris,
    ),
    loginBaseUri:
      loginBaseUriOf(current) === loginBaseUriOf(desired)
        ? null
        : { want: loginBaseUriOf(desired), have: loginBaseUriOf(current) },
  };
}

const isConverged = ({ redirect, postLogout, loginBaseUri }) =>
  !loginBaseUri &&
  [redirect.missing, redirect.extra, postLogout.missing, postLogout.extra].every(
    (list) => list.length === 0,
  );

/** Converge attempts before a read-back mismatch is a hard failure (#2694). */
export const REDIRECT_CONVERGE_ATTEMPTS = 3;
/** Backoff before attempt N+1 is `N × this`, so 2 s then 4 s. */
export const REDIRECT_CONVERGE_BACKOFF_MS = 2000;

const realSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Converge the WHOLE redirect + post-logout set onto the shared OIDC app.
 *
 * The write is whole-set and parallel sessions converge the same app, so the set is
 * never a start-time snapshot: `readDesired` (an injected effect — the live slot read)
 * yields it immediately before the probe, and again after the write to check the
 * read-back. A read-back that lacks a live slot's callback, or still carries a removed
 * one, re-reads and re-converges, bounded by `attempts` with a growing backoff; still
 * wrong ⇒ `IdpError` naming every missing/extra URI. Never a silent success.
 *
 * The app's Login V2 version is part of the same desired state (`sharedAppLoginVersion`,
 * from the client's IdP origin or `loginBaseUri` = provision.sh's `IDP_LOGIN_BASE_URI`):
 * a parallel write that omitted it (= Login V1, and the api's headless sign-in then 404s
 * on its auth request) is restored by the next converge and checked on the read-back.
 *
 * Probe (`GET .../apps/{id}`) → PUT only on a difference → read-back; any failure of
 * a hop aborts. A slot whose callback is not registered fails login with `invalid
 * redirect_uri`, which is strictly worse than a refused `slot up`.
 */
export async function convergeRedirectUris({
  client,
  desired,
  readDesired = async () => desired,
  projectName = DEFAULT_PROJECT_NAME,
  appName = DEFAULT_APP_NAME,
  log = () => {},
  attempts = REDIRECT_CONVERGE_ATTEMPTS,
  backoffMs = REDIRECT_CONVERGE_BACKOFF_MS,
  sleep = realSleep,
  loginBaseUri,
}) {
  const loginVersion = sharedAppLoginVersion({ idpBaseUrl: client.origin, loginBaseUri });
  const readWant = async () => ({ ...(await readDesired()), loginVersion });
  const { projectId, appId } = await resolveSharedApp(client, { projectName, appName });
  const appPath = `/management/v1/projects/${projectId}/apps/${appId}`;
  let want = await readWant();
  let lastPut;
  let diff;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const current = (await client.request("GET", appPath))?.app?.oidcConfig ?? {};
    const plan = planRedirectUriConverge({ current, desired: want });
    if (plan.action === "put") {
      // A re-converge's probe can see a read-back that lagged the previous PUT, so it
      // PUTs the config the app already holds and Zitadel answers 400 «No changes».
      // That is judged by the read-back below, never surfaced as a bare 400 (the
      // first attempt's probe is fresh, so a 400 there stays a hard failure).
      const answer = await client.request(
        "PUT",
        `${appPath}/oidc_config`,
        plan.body,
        attempt > 1 ? { allowStatus: [400] } : {},
      );
      lastPut = plan.body;
      log(
        answer === null
          ? "  ↳ idp redirect set: PUT answered «no changes» — judging by the read-back"
          : `  ↳ idp redirect set converged: ${plan.body.redirectUris.length} redirect, ` +
              `${plan.body.postLogoutRedirectUris.length} post-logout URI(s)`,
      );
    } else {
      log(`  ↳ idp redirect set already holds ${current.redirectUris?.length ?? 0} URI(s)`);
    }
    const readBack = (await client.request("GET", appPath))?.app?.oidcConfig ?? {};
    // Re-read the live set: a slot that came up (or went down) during this write is
    // judged against the set as it is now, and becomes the next attempt's target.
    want = await readWant();
    diff = diffRedirectSet({ current: readBack, desired: want });
    if (isConverged(diff)) {
      return lastPut
        ? { action: "put", projectId, appId, body: lastPut, attempts: attempt }
        : { action: "skip", projectId, appId, attempts: attempt };
    }
    log(
      `  ↳ idp read-back differs from the live set (attempt ${attempt}/${attempts}): ` +
        describeDiff(diff),
    );
    if (attempt < attempts) await sleep(backoffMs * attempt);
  }
  throw new IdpError(
    `the shared IdP redirect set did not converge after ${attempts} attempt(s) — ` +
      `${describeDiff(diff)}. A parallel slot run may be rewriting it; re-run ` +
      "`stage:slot sync` once it finishes.",
  );
}

// --- storefront OIDC clients per slot (003 EARS-60, ADR-0015 §4) -------------

/** The two storefronts that each get their own confidential OIDC client. */
export const STOREFRONTS = Object.freeze(["academy", "doctor"]);
const STOREFRONT_APP_PREFIX = "ds-storefront-";
const SLOT_STOREFRONT_APP_RE = /^ds-storefront-(academy|doctor)-([a-z0-9][a-z0-9-]*)$/;

/** `ds-storefront-<storefront>-<slot>` — the per-slot client's app name. */
export function storefrontAppName(storefront, slot) {
  return `${STOREFRONT_APP_PREFIX}${storefront}-${slot}`;
}

const assertExactUri = (uri) => {
  // The same refusal provision.sh applies: one exact absolute https URI, never a
  // wildcard / query / glob / list (ADR-0015 §4 req. 1).
  if (!/^https:\/\/[^/\s]+(\/\S*)?$/.test(uri) || /[*?[,]/.test(uri)) {
    throw new IdpError(`refusing to register a non-exact storefront URI: ${JSON.stringify(uri)}`);
  }
  return uri;
};

/**
 * The oidc_config of one slot's storefront client, minus `name` — the stage shape of
 * the payload `provision.sh` step 3.bis builds: exactly one callback and one
 * post-logout URI on the slot's own storefront host, `private_key_jwt`, the slot's
 * sign-in host `login-<slot>` as this app's OWN Login V2 base_uri, and the slot API's
 * back-channel logout endpoint. Every URI is https, so dev mode stays off.
 */
export function storefrontClientConfig({ storefront, slot, baseDomain }) {
  if (!STOREFRONTS.includes(storefront)) {
    throw new IdpError(`unknown storefront ${JSON.stringify(storefront)}`);
  }
  const origin = `https://${storefront}-${slot}.${baseDomain}`;
  return {
    redirectUris: [assertExactUri(`${origin}/auth/callback`)],
    postLogoutRedirectUris: [assertExactUri(`${origin}/`)],
    responseTypes: ["OIDC_RESPONSE_TYPE_CODE"],
    grantTypes: ["OIDC_GRANT_TYPE_AUTHORIZATION_CODE", "OIDC_GRANT_TYPE_REFRESH_TOKEN"],
    appType: "OIDC_APP_TYPE_WEB",
    authMethodType: "OIDC_AUTH_METHOD_TYPE_PRIVATE_KEY_JWT",
    version: "OIDC_VERSION_1_0",
    devMode: false,
    accessTokenType: "OIDC_TOKEN_TYPE_JWT",
    accessTokenRoleAssertion: true,
    idTokenRoleAssertion: true,
    idTokenUserinfoAssertion: true,
    backChannelLogoutUri: assertExactUri(
      `https://api-${slot}.${baseDomain}/v1/auth/back-channel-logout`,
    ),
    loginVersion: { loginV2: { baseUri: assertExactUri(`https://login-${slot}.${baseDomain}`) } },
  };
}

const sameStorefrontConfig = (current, want) =>
  sameSet(current?.redirectUris, want.redirectUris) &&
  (current?.redirectUris ?? []).length === want.redirectUris.length &&
  sameSet(current?.postLogoutRedirectUris, want.postLogoutRedirectUris) &&
  (current?.postLogoutRedirectUris ?? []).length === want.postLogoutRedirectUris.length &&
  current?.authMethodType === want.authMethodType &&
  Boolean(current?.devMode) === want.devMode &&
  current?.backChannelLogoutUri === want.backChannelLogoutUri &&
  current?.loginVersion?.loginV2?.baseUri === want.loginVersion.loginV2.baseUri;

/**
 * What the per-slot storefront clients need: a `create` for each live slot's absent
 * client, an `update` for one whose config drifted, a `remove` for a slot client no
 * live slot owns (a `down`, or a slot that vanished — the whole-registry sweep). Apps
 * outside the `ds-storefront-<storefront>-<slot>` shape — the shared headless app, the
 * dev-default `ds-storefront-<storefront>` clients — are never touched.
 */
export function planStorefrontClients({ slots, baseDomain, existing }) {
  const live = new Set(slots ?? []);
  const byName = new Map();
  const remove = [];
  for (const app of existing ?? []) {
    const match = SLOT_STOREFRONT_APP_RE.exec(app?.name ?? "");
    if (!match) continue;
    if (live.has(match[2])) byName.set(app.name, app);
    else remove.push({ appId: app.id, name: app.name });
  }
  const create = [];
  const update = [];
  let keep = 0;
  for (const slot of [...live].sort()) {
    for (const storefront of STOREFRONTS) {
      const name = storefrontAppName(storefront, slot);
      const body = storefrontClientConfig({ storefront, slot, baseDomain });
      const app = byName.get(name);
      if (!app) create.push({ name, body });
      else if (!sameStorefrontConfig(app.oidcConfig, body)) update.push({ appId: app.id, name, body });
      else keep += 1;
    }
  }
  return { create, update, remove: remove.sort((a, b) => a.name.localeCompare(b.name)), keep };
}

/**
 * Converge the per-slot storefront clients to the live slot set (created on
 * `up`/`sync`, removed on `down` and by the sweep). Read-before-write; any failed hop
 * aborts as an `IdpError`. Only names and app ids are logged; the clients'
 * private_key_jwt keys are {@link ensureStorefrontClientKeys}'s.
 */
export async function convergeStorefrontClients({
  client,
  slots,
  baseDomain,
  projectName = DEFAULT_PROJECT_NAME,
  log = () => {},
}) {
  const projectId = await resolveProjectId(client, projectName);
  const appsPath = `/management/v1/projects/${projectId}/apps`;
  const found = await client.request("POST", `${appsPath}/_search`, {
    queries: [
      { nameQuery: { name: STOREFRONT_APP_PREFIX, method: "TEXT_QUERY_METHOD_STARTS_WITH" } },
    ],
  });
  const plan = planStorefrontClients({ slots, baseDomain, existing: found?.result ?? [] });
  // The api's sign-in-host client map (003 EARS-60) needs each slot's ids; a client id
  // is public (it travels in every authorize URL), so it may be returned and logged.
  const clientIds = {};
  const appIds = {};
  for (const app of found?.result ?? []) {
    if (SLOT_STOREFRONT_APP_RE.test(app?.name ?? "") && app?.oidcConfig?.clientId) {
      clientIds[app.name] = app.oidcConfig.clientId;
      if (app.id) appIds[app.name] = app.id;
    }
  }
  for (const { name, body } of plan.create) {
    const created = await client.request("POST", `${appsPath}/oidc`, { name, ...body });
    if (created?.clientId) clientIds[name] = created.clientId;
    if (created?.appId) appIds[name] = created.appId;
    log(`  ↳ idp storefront client ${name} created (appId ${created?.appId ?? "?"})`);
  }
  for (const { appId, name, body } of plan.update) {
    await client.request("PUT", `${appsPath}/${appId}/oidc_config`, body);
    log(`  ↳ idp storefront client ${name} converged`);
  }
  for (const { appId, name } of plan.remove) {
    await client.request("DELETE", `${appsPath}/${appId}`);
    log(`  ↳ idp storefront client ${name} removed (no live slot)`);
  }
  if (plan.keep) log(`  ↳ idp storefront clients already converged: ${plan.keep}`);
  for (const { name } of plan.remove) {
    delete clientIds[name];
    delete appIds[name];
  }
  return { projectId, ...plan, clientIds, appIds };
}

/**
 * The key id of a stored storefront client key — base64 of Zitadel's JSON
 * application key file `{type:"application",keyId,key,appId,clientId}`, the shape
 * the api env schema accepts — when it belongs to `appId`; else `null`.
 */
export function storefrontClientKeyId(value, appId) {
  if (typeof value !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return null;
  try {
    const file = JSON.parse(Buffer.from(value, "base64").toString("utf8"));
    return file?.type === "application" &&
      file.appId === appId &&
      typeof file.key === "string" &&
      typeof file.keyId === "string" &&
      file.keyId
      ? file.keyId
      : null;
  } catch {
    return null;
  }
}

/**
 * 003 EARS-62 (ADR-0015 §4): the private_key_jwt keys of `slot`'s two storefront
 * clients. A stored key (`existing[storefront]`) is kept while its keyId is still
 * listed on its app (ListAppKeys); a missing, foreign or revoked one is replaced by
 * a fresh JSON key (AddAppKey `{"type":"KEY_TYPE_JSON"}` → `keyDetails`). Returns
 * `{ keys: { academy, doctor }, minted: [storefront…] }`. The key values are
 * returned to the caller's secret-file writer only — the log carries key ids and
 * verdicts, never a value. Any failed hop or unusable answer is an `IdpError`.
 */
export async function ensureStorefrontClientKeys({ client, projectId, result, slot, existing = {}, log = () => {} }) {
  const keys = {};
  const minted = [];
  for (const storefront of STOREFRONTS) {
    const name = storefrontAppName(storefront, slot);
    const appId = result?.appIds?.[name];
    if (!appId) {
      throw new IdpError(`the IdP returned no app id for ${name} — cannot key the slot's storefront client`);
    }
    const keysPath = `/management/v1/projects/${projectId}/apps/${appId}/keys`;
    const listed = await client.request("POST", `${keysPath}/_search`, {});
    const storedId = storefrontClientKeyId(existing[storefront], appId);
    if (storedId && (listed?.result ?? []).some((key) => key?.id === storedId)) {
      keys[storefront] = existing[storefront];
      log(`  ↳ idp storefront client ${name}: key ${storedId} kept`);
      continue;
    }
    const added = await client.request("POST", keysPath, { type: "KEY_TYPE_JSON" });
    const keyId = storefrontClientKeyId(added?.keyDetails, appId);
    if (!keyId) throw new IdpError(`the IdP returned no usable JSON key for ${name}`);
    keys[storefront] = added.keyDetails;
    minted.push(storefront);
    log(`  ↳ idp storefront client ${name}: key ${keyId} minted`);
  }
  return { keys, minted };
}

/**
 * `{ academy, doctor }` — the client ids of `slot`'s storefront pair out of a
 * {@link convergeStorefrontClients} result. Missing ⇒ an `IdpError`: a slot api
 * with half a client map would run with its sign-in host disabled (404).
 */
export function slotStorefrontClientIds(result, slot) {
  const ids = {};
  for (const storefront of STOREFRONTS) {
    const id = result?.clientIds?.[storefrontAppName(storefront, slot)];
    if (!id) {
      throw new IdpError(
        `the IdP returned no client id for ${storefrontAppName(storefront, slot)} — cannot wire the slot's sign-in host`,
      );
    }
    ids[storefront] = id;
  }
  return ids;
}

function describeDiff({ redirect, postLogout, loginBaseUri }) {
  const parts = [];
  if (loginBaseUri) {
    parts.push(
      `login V2 base_uri: want ${loginBaseUri.want}, have ${loginBaseUri.have ?? "none (= Login V1)"}`,
    );
  }
  for (const [name, list] of [
    ["redirect missing", redirect.missing],
    ["redirect extra", redirect.extra],
    ["post-logout missing", postLogout.missing],
    ["post-logout extra", postLogout.extra],
  ]) {
    if (list.length) parts.push(`${name}: ${list.join(", ")}`);
  }
  return parts.join("; ");
}

// --- golden identity converge ------------------------------------------------

/** User v2 search by email — the shape `apps/api`'s Zitadel client also uses. */
async function findUserByUsername(client, username, unique = false) {
  const data = await client.request("POST", "/v2/users", {
    queries: [{ emailQuery: { emailAddress: username } }],
  });
  const matches = data?.result ?? [];
  const hit = matches[0];
  if (unique && (matches.length > 1 || (matches.length === 1 && !hit?.userId))) {
    throw new IdpError(`ambiguous IdP account: ${username}`);
  }
  if (!hit?.userId) return null;
  return {
    userId: hit.userId,
    emailVerified: Boolean(hit.human?.email?.isVerified),
    username: hit.username,
    passwordChanged: hit.human?.passwordChanged,
    resourceOwner: hit.details?.resourceOwner,
    humanEmail: hit.human?.email?.email,
    hasPhone: Boolean(hit.human?.phone?.phone),
  };
}

/**
 * The user's authorization on the shared project, or `null`.
 *
 * The search is by user, not by project — Zitadel's grant search takes one query
 * shape per field and a user has at most a handful of grants — so the project
 * filter happens here. A user granted on some OTHER project must read as «no
 * grant», otherwise the converge would PUT the wrong authorization's roles.
 */
async function findUserGrant(client, { userId, projectId }) {
  const data = await client.request("POST", "/management/v1/users/grants/_search", {
    queries: [{ userIdQuery: { userId } }],
  });
  const hit = (data?.result ?? []).find((item) => item.projectId === projectId);
  if (!hit?.id) return null;
  return { id: hit.id, roleKeys: [...(hit.roleKeys ?? [])] };
}

/**
 * The organisation a created user lands in.
 *
 * `POST /v2/users/new` requires `organizationId` explicitly — it does not infer the
 * org from the token the way the retired `AddHumanUser` did. `IDP_ORG_ID` wins when
 * the box pins one; otherwise it is the PAT machine user's own org, which is the org
 * `provision.sh` provisioned the project into.
 */
async function resolveOrgId(client, env) {
  if (env?.IDP_ORG_ID) return env.IDP_ORG_ID;
  const me = await client.request("GET", "/auth/v1/users/me");
  const orgId = me?.user?.details?.resourceOwner ?? me?.user?.resourceOwner;
  if (!orgId) {
    throw new IdpError(
      "could not resolve the IdP organisation for a golden account create — set IDP_ORG_ID " +
        "in /etc/ds-platform/stage.env",
    );
  }
  return orgId;
}

/**
 * Whether the account holds more than `limit` events.
 *
 * Asked through the API, not in Postgres: the bootstrap PAT may read events (the api's
 * account sync uses the same route), and Zitadel's tables are its own business. The
 * search caps a page at 1,000 events whatever `limit` says, so a page longer than the
 * limit can never be read; an event's `sequence` numbers it within its own user, so one
 * event past the limit answers the question.
 */
async function hasEventPast(client, userId, limit) {
  const data = await client.request("POST", "/admin/v1/events/_search", {
    asc: true,
    limit: 1,
    sequence: limit,
    aggregateId: userId,
    aggregateTypes: ["user"],
  });
  const event = data?.events?.[0];
  if (!event) return false;
  if (event.aggregate?.id !== userId || !(Number(event.sequence) > limit)) {
    throw new IdpError(`the event search answered with something else than an event of ${userId}`);
  }
  return true;
}

/**
 * What a replaceable account may be signed in to with. The code factors hold nothing a
 * person would have to set up again: the api enrols them by itself when a code is asked
 * for (`ensureOtpFactor` in `apps/api/src/auth/idp/zitadel.idp.ts`). Whatever is not
 * named here, a method of a later Zitadel included, keeps the account.
 */
const REPLACEABLE_METHODS = Object.freeze([
  "AUTHENTICATION_METHOD_TYPE_PASSWORD",
  "AUTHENTICATION_METHOD_TYPE_OTP_EMAIL",
  "AUTHENTICATION_METHOD_TYPE_OTP_SMS",
]);
/** The same code factors as the factor search names them: the type is the entry's key. */
const REPLACEABLE_FACTORS = Object.freeze(["otpEmail", "otpSms"]);

function factorName(factor) {
  return (
    Object.keys(factor ?? {})
      .filter((key) => key !== "state")
      .join("+") || "unnamed factor"
  );
}

/**
 * What stands between this account and a delete, or `null` when the IdP itself says it
 * is signed in to with nothing but a password and one-time codes.
 *
 * Two reads, because each is blind alone: the factor search answers `{}` both for «no
 * factor» and for an unknown user, and the method list names passkeys the factor search
 * does not. The password in the method list is what makes the empty answer believable.
 */
async function deleteObstacle(client, account, live) {
  if (!GOLDEN_RECREATE_KEYS.includes(account.key)) return "it is not on the list of replaceable accounts";
  if (live.username !== account.username || live.humanEmail !== account.username) {
    return "the account found is not exactly this one";
  }
  const id = encodeURIComponent(live.userId);
  let factors;
  let methods;
  try {
    factors = await client.request("POST", `/management/v1/users/${id}/auth_factors/_search`, {});
    methods = await client.request("GET", `/v2/users/${id}/authentication_methods`);
  } catch (err) {
    return `the IdP did not say how it is signed in to (${err.message})`;
  }
  const names = methods?.authMethodTypes;
  const found = factors?.result ?? [];
  if (
    !factors ||
    !Array.isArray(found) ||
    !Array.isArray(names) ||
    !names.includes("AUTHENTICATION_METHOD_TYPE_PASSWORD")
  ) {
    return "the IdP did not say how it is signed in to";
  }
  const extra = [
    ...names.filter((name) => !REPLACEABLE_METHODS.includes(name)),
    ...found.map(factorName).filter((name) => !REPLACEABLE_FACTORS.includes(name)),
  ];
  return extra.length ? `it is signed in to in another way (${extra.join(", ")})` : null;
}

/**
 * Whether this account is to be replaced now: its history is past
 * {@link GOLDEN_EVENT_LIMIT} and nothing stands between it and a delete. A kept account
 * past the limit is logged with the reason.
 */
async function isReplacedNow({ client, account, live, log }) {
  if (!live || !GOLDEN_RECREATE_KEYS.includes(account.key)) return false;
  try {
    if (!(await hasEventPast(client, live.userId, GOLDEN_EVENT_LIMIT))) return false;
  } catch (err) {
    log(`  ⚠ ${account.username} kept: its events could not be counted (${err.message})`);
    return false;
  }
  const obstacle = await deleteObstacle(client, account, live);
  if (obstacle) {
    log(`  ⚠ ${account.username} kept, though it holds over ${GOLDEN_EVENT_LIMIT} events: ${obstacle}`);
  }
  return !obstacle;
}

const ADOPT_ATTEMPTS = 10;
const ADOPT_WAIT_MS = 500;

/**
 * The account another converge created first, after a create that answered 409. The user
 * search follows the write with a delay, hence the bounded wait. Anything else that
 * holds the name is an error.
 */
async function adoptCreatedAccount({ client, account, wait }) {
  for (let attempt = 1; attempt <= ADOPT_ATTEMPTS; attempt += 1) {
    const live = await findUserByUsername(client, account.username);
    if (
      live?.username === account.username &&
      live.humanEmail === account.username &&
      (await userHolds(client, live.userId, account.username))
    ) {
      return live;
    }
    if (attempt < ADOPT_ATTEMPTS) await wait(ADOPT_WAIT_MS);
  }
  throw new IdpError(`the IdP refuses to create ${account.username} as existing, but does not find it`);
}

/**
 * Whether the IdP holds this very user under this username. Read by id, because that
 * read is brought up to date first, while the search may still show a removed user.
 */
async function userHolds(client, userId, username) {
  const data = await client.request("GET", `/v2/users/${encodeURIComponent(userId)}`, undefined, {
    allowStatus: [404],
  });
  return data?.user?.userId === userId && data.user.username === username;
}

/**
 * The golden subjects the IdP confirms at this moment (#4914): the given ones, or the
 * account now found under the username when another converge replaced it meanwhile. An
 * account that is not there, because it is being replaced right now, is left out: the
 * run that replaces it carries its new subject on.
 */
export async function readCurrentSubjects({ client, subjects }) {
  const current = { ...subjects };
  for (const { idpAccountExpected, username, subjectEnvVar } of GOLDEN_IDP_ACCOUNTS) {
    if (!idpAccountExpected) continue;
    const given = subjects[subjectEnvVar];
    if (given && (await userHolds(client, given, username))) continue;
    delete current[subjectEnvVar];
    const found = (await findUserByUsername(client, username))?.userId;
    if (found && found !== given && (await userHolds(client, found, username))) {
      current[subjectEnvVar] = found;
    }
  }
  return current;
}

/**
 * Converge the golden fixture at the IdP and return the resolved subject map.
 *
 * Hard-failure everywhere: every create, password write, verification, grant and delete that
 * actually runs must succeed. The only «nothing to do» outcomes are membership facts
 * (already present / already absent), never a swallowed error.
 *
 * What is deliberately NOT converged: the TOTP enrolment of `doctorMfa` and `admin` —
 * the owner's authenticator holds those factors. `convergeStageStaff` below is the only
 * converge that touches factors, for the dedicated stage staff accounts.
 */
export async function convergeGoldenIdentities({
  client,
  accounts = GOLDEN_IDP_ACCOUNTS,
  validateAccount,
  beforeWrite,
  passwords = {},
  env = {},
  // The box names its own project (`IDP_PROJECT_NAME` in stage.env — `ds-platform-stage`
  // on stage-1); the dev default is only for a stand that carries no name at all.
  projectName = env.IDP_PROJECT_NAME || DEFAULT_PROJECT_NAME,
  // #4914: `{ read, write }` of the password state file. Without it every password is set.
  passwordState,
  // #4914: replace the accounts whose history is past the limit (slot `main` only).
  replaceLongHistories = false,
  wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  log = () => {},
}) {
  // Fail BEFORE the first write: a converge that creates two accounts and then dies
  // on a missing password leaves a half-built fixture behind.
  const missing = [
    ...new Set(
      accounts
        .filter((account) => account.idpAccountExpected)
        .map((account) => account.passwordEnvVar)
        .filter((name) => !passwords[name]),
    ),
  ];
  if (missing.length) {
    throw new IdpError(
      `missing golden password(s): ${missing.join(", ")} — they are owner-placed in ` +
        "/etc/ds-platform/stage.env (see infra/deploy/stage.env.example)",
    );
  }

  // Resolved on first use only: a box whose every golden account is absent never
  // needs the project until the first grant is written, and a fixture of purely
  // ensure-ABSENT accounts never needs it at all.
  let projectId;
  const projectIdOnce = async () => {
    projectId ??= await resolveProjectId(client, projectName);
    return projectId;
  };

  const existing = {};
  for (const account of accounts) {
    const live = await findUserByUsername(client, account.username, Boolean(validateAccount));
    if (!live) continue;
    existing[account.username] = account.idpAccountExpected
      ? {
          ...live,
          grant: await findUserGrant(client, {
            userId: live.userId,
            projectId: await projectIdOnce(),
          }),
        }
      : live;
    validateAccount?.(existing[account.username], { live: true });
  }

  const readRecords = async () => {
    if (!passwordState) return {};
    try {
      return parsePasswordState(await passwordState.read());
    } catch (err) {
      // Fails to the safe side: every password is set again.
      log(`  ⚠ the password state could not be read (${err.message}) — every password is written`);
      return {};
    }
  };
  const records = await readRecords();
  const written = {};
  // The staff accounts are never shared with a parallel create: there a conflict fails.
  const adoptConflicts = !validateAccount;
  const byKey = new Map(accounts.map((account) => [account.key, account]));
  const granted = new Set();
  const subjects = {};
  let orgId;
  const runStep = async (step) => {
    const account = byKey.get(step.key);
    if (step.op === "delete") {
      await client.request("DELETE", `/v2/users/${step.userId}`);
      delete existing[step.username];
      log(`  ↳ removed the live account for ${step.username}`);
    } else if (step.op === "create") {
      orgId ??= await resolveOrgId(client, env);
      const created = await client.request("POST", "/v2/users/new", {
        organizationId: orgId,
        username: account.username,
        human: {
          profile: { givenName: "Golden", familyName: account.key },
          // `returnCode: {}` keeps Zitadel from mailing a verification code the
          // fixture nobody reads would receive; `isVerified` sets the flag outright.
          email: account.emailVerified
            ? { email: account.username, isVerified: true }
            : { email: account.username, returnCode: {} },
        },
      }, adoptConflicts ? { allowStatus: [409] } : {});
      if (!created && adoptConflicts) {
        // Another slot's converge found the account absent too, and was first.
        const live = await adoptCreatedAccount({ client, account, wait });
        const grant = await findUserGrant(client, {
          userId: live.userId,
          projectId: await projectIdOnce(),
        });
        existing[step.username] = { ...live, grant };
        subjects[account.subjectEnvVar] = live.userId;
        log(`  ↳ ${step.username} was created by another converge — taken over`);
        return;
      }
      // Zitadel's User v2 CreateUser answers `{ id, creationDate, emailCode }` — `id`,
      // NOT the `userId` the older AddHumanUser returned (proven live, #203; the same
      // read is in apps/api/src/auth/idp/zitadel.idp.ts:441-452). `userId` stays as a
      // fallback only so an older Zitadel build cannot silently yield no subject.
      const userId = created?.id ?? created?.userId;
      if (!userId) throw new IdpError(`creating ${step.username} returned no user id`);
      existing[step.username] = { userId, emailVerified: account.emailVerified };
      validateAccount?.(existing[step.username], { live: false });
      subjects[account.subjectEnvVar] = userId;
      log(`  ↳ created ${step.username} (verified: ${account.emailVerified})`);
    } else if (step.op === "set-password") {
      const userId = step.userId ?? existing[step.username]?.userId;
      if (!userId) throw new IdpError(`no user id to set the password of ${step.username} on`);
      const password = passwords[step.passwordEnvVar];
      const answer = await client.request("POST", `/v2/users/${userId}/password`, {
        newPassword: { password, changeRequired: false },
      });
      if (passwordState) {
        // The write's own time is what the user search then shows as `passwordChanged`.
        const changedAt = answer?.details?.changeDate;
        written[step.username] = passwordRecord({ userId, password, changedAt });
      }
      if (existing[step.username]) existing[step.username].passwordCurrent = true;
      log(`  ↳ password set for ${step.username} (from ${step.passwordEnvVar})`);
    } else if (step.op === "verify-email") {
      // The two-hop flip proven live in #1131: SetEmail with `isVerified` is rejected
      // for an unchanged address, so a fresh code is returned (never delivered) and
      // immediately verified. The code lives in this local only — never logged.
      const issued = await client.request("POST", `/v2/users/${step.userId}/email/resend`, {
        returnCode: {},
      });
      const code = issued?.verificationCode ?? issued?.emailCode;
      if (!code) throw new IdpError(`the IdP returned no verification code for ${step.username}`);
      await client.request("POST", `/v2/users/${step.userId}/email/verify`, {
        verificationCode: code,
      });
      existing[step.username].emailVerified = true;
      log(`  ↳ email marked verified for ${step.username}`);
    } else if (step.op === "ensure-grant") {
      const userId = step.userId ?? existing[step.username]?.userId;
      if (!userId) throw new IdpError(`no user id to grant ${step.username} on`);
      const roles = step.roleKeys.join(", ");
      const putRoles = async (grantId) => {
        // The authorization exists and carries the wrong roles: REPLACE its role
        // set rather than adding a second grant, which Zitadel would refuse and
        // which would leave the user holding the stale role either way.
        await client.request("PUT", `/management/v1/users/${userId}/grants/${grantId}`, {
          roleKeys: step.roleKeys,
        });
        log(`  ↳ ${step.username} re-granted ${roles}`);
      };
      const held = existing[step.username]?.grant;
      if (step.grantId) {
        await putRoles(step.grantId);
      } else if (held && !sameSet(held.roleKeys, step.roleKeys)) {
        await putRoles(held.id);
      } else if (!held) {
        orgId ??= await resolveOrgId(client, env);
        const added = await client.request(
          "POST",
          `/management/v1/users/${userId}/grants`,
          {
            projectId: await projectIdOnce(),
            organizationId: orgId,
            roleKeys: step.roleKeys,
          },
          adoptConflicts ? { allowStatus: [409] } : {},
        );
        if (!added && adoptConflicts) {
          // The converge that shares this new account granted it first.
          const other = await findUserGrant(client, { userId, projectId: await projectIdOnce() });
          if (!other) throw new IdpError(`the grant of ${step.username} exists, but is not found`);
          if (!sameSet(other.roleKeys, step.roleKeys)) await putRoles(other.id);
        }
        log(`  ↳ ${step.username} granted ${roles}`);
      }
      if (existing[step.username]) {
        existing[step.username].grant = { ...held, roleKeys: [...step.roleKeys] };
      }
      granted.add(account.key);
    } else {
      throw new IdpError(`unknown golden identity step: ${step.op}`);
    }
  };

  if (replaceLongHistories) {
    // One account at a time, each created right after its own delete: a run that stops
    // leaves at most one absent, and the next converge creates that one.
    for (const account of accounts) {
      const live = existing[account.username];
      if (!(await isReplacedNow({ client, account, live, log }))) continue;
      // What the create needs is resolved first, so a delete is never left without one.
      orgId ??= await resolveOrgId(client, env);
      await client.request("DELETE", `/v2/users/${encodeURIComponent(live.userId)}`);
      delete existing[account.username];
      log(`  ↳ removed ${account.username}: over ${GOLDEN_EVENT_LIMIT} events — created again`);
      // Neither the seed nor a suite gives these accounts a phone, so none is created again.
      if (live.hasPhone) log(`  ⚠ ${account.username} had a phone number: the new account has none`);
      const replacement = planGoldenIdentities({ accounts: [account], existing: {} });
      for (const step of replacement.steps) await runStep(step);
    }
  }

  for (const account of accounts) {
    const live = existing[account.username];
    if (!live || !account.idpAccountExpected || !passwordState || live.passwordCurrent) continue;
    const reason = passwordWriteReason({
      record: records[account.username],
      live,
      password: passwords[account.passwordEnvVar],
    });
    live.passwordCurrent = reason === null;
    log(
      reason === null
        ? `  ↳ password of ${account.username} is unchanged — not written`
        : `  ↳ password of ${account.username} is written: ${reason}`,
    );
  }

  const plan = planGoldenIdentities({ accounts, existing });
  Object.assign(subjects, plan.subjects);
  await beforeWrite?.();
  for (const step of plan.steps) await runStep(step);

  if (Object.keys(written).length) {
    // Read again: another converge may have recorded other accounts meanwhile. A lost
    // record costs one repeated write, never a wrong skip.
    try {
      await passwordState.write(renderPasswordState({ ...(await readRecords()), ...written }));
    } catch (err) {
      // Only an optimisation: without the record the next converge writes them again.
      log(`  ⚠ the password state could not be written (${err.message}) — the next converge writes again`);
    }
  }

  // Say so out loud when a grant was already right. «Nothing in the log» and «the
  // grant step was silently skipped» read identically on a box the walkthrough
  // then fails on, and this converge is the only place that knows the difference.
  for (const account of accounts) {
    if (!account.idpAccountExpected || granted.has(account.key)) continue;
    log(`  ↳ ${account.username} already holds ${account.roleKeys.join(", ")}`);
  }

  for (const account of accounts) {
    if (subjects[account.subjectEnvVar]) continue;
    const userId = existing[account.username]?.userId;
    if (!userId) throw new IdpError(`no subject resolved for ${account.subjectEnvVar}`);
    subjects[account.subjectEnvVar] = userId;
  }
  return subjects;
}

// --- the stage staff (#2531, #5118) ------------------------------------------

/**
 * The staging-only admin agents sign in as on slot `main`.
 *
 * NOT part of the golden catalogue above, and deliberately so: the golden five mirror
 * `packages/db/src/seed/golden/idp.ts` and are what the seeded dataset references,
 * while this account exists only on the shared stage IdP so that an agent can pass the
 * admin's TOTP challenge without the owner's authenticator. Its mirror row is not
 * seeded: the api heals a missing mirror for an authenticated subject on the first
 * request (`apps/api/src/auth/mirror-self-heal.service.ts`) and marks the staff role
 * from the session's claims in the same pass, which is also what makes the sign-in
 * survive a `sync` that re-seeds the slot database.
 *
 * The golden admin's staff roles, `learning_rules_editor` included: the course journeys
 * of the slot suite change the rules of a published course as this account (#4950). Its
 * own username and its own secrets file. The
 * golden `admin` and `doctorMfa` factors belong to the owner's authenticator and are
 * never read, removed or enrolled by this file.
 */
export const STAGE_AGENT_ADMIN = Object.freeze({
  key: "agentAdmin",
  username: "golden.admin.agent@example.test",
  role: "platform_admin",
  roleKeys: Object.freeze(["doctor_guest", "platform_admin", "learning_rules_editor"]),
  emailVerified: true,
  mfaEnrolled: true,
  idpAccountExpected: true,
  subjectEnvVar: "DS_STAGE_AGENT_ADMIN_SUB",
  passwordEnvVar: "DS_STAGE_AGENT_ADMIN_PASSWORD",
  totpEnvVar: "DS_STAGE_AGENT_ADMIN_TOTP_SECRET",
  secretsPath: "/etc/ds-platform/stage-agent-admin.env",
});

export const STAGE_AGENT_COMMITTEE = Object.freeze({
  key: "agentCommittee",
  username: "golden.committee.agent@example.test",
  roleKeys: Object.freeze(["doctor_guest", "congress-program-committee"]),
  emailVerified: true,
  idpAccountExpected: true,
  subjectEnvVar: "DS_STAGE_AGENT_COMMITTEE_SUB",
  emailEnvVar: "DS_STAGE_AGENT_COMMITTEE_EMAIL",
  passwordEnvVar: "DS_STAGE_AGENT_COMMITTEE_PASSWORD",
  totpEnvVar: "DS_STAGE_AGENT_COMMITTEE_TOTP_SECRET",
  secretsPath: "/etc/ds-platform/stage-agent-committee.env",
});

/**
 * #5178: a second admin with the rights of the first. The part `courses` of the stage suite
 * signs staff in at the same time as the part `staff`, and the IdP accepts a one-time code
 * once per account.
 */
const STAGE_AGENT_COURSES = Object.freeze({
  ...STAGE_AGENT_ADMIN,
  key: "agentCourses",
  username: "golden.admin.agent.courses@example.test",
  subjectEnvVar: "DS_STAGE_AGENT_COURSES_SUB",
  passwordEnvVar: "DS_STAGE_AGENT_COURSES_PASSWORD",
  totpEnvVar: "DS_STAGE_AGENT_COURSES_TOTP_SECRET",
  secretsPath: "/etc/ds-platform/stage-agent-courses.env",
});

const MAIN_STAFF = Object.freeze({
  admin: STAGE_AGENT_ADMIN,
  committee: STAGE_AGENT_COMMITTEE,
  courses: STAGE_AGENT_COURSES,
});

/**
 * #5118: the accounts shared by all PR slots. The IdP accepts a one-time code once
 * per account, so a suite on a PR slot must not sign in as the accounts of `main`, whose
 * run decides a release. The rights and the variable names are the same; the values are
 * the ones of GitHub Environment `stage-pr`.
 */
const PR_SLOT_STAFF = Object.freeze({
  admin: Object.freeze({
    ...STAGE_AGENT_ADMIN,
    key: "prAgentAdmin",
    username: "golden.admin.agent.pr@example.test",
    secretsPath: "/etc/ds-platform/stage-pr-agent-admin.env",
  }),
  committee: Object.freeze({
    ...STAGE_AGENT_COMMITTEE,
    key: "prAgentCommittee",
    username: "golden.committee.agent.pr@example.test",
    secretsPath: "/etc/ds-platform/stage-pr-agent-committee.env",
  }),
  courses: Object.freeze({
    ...STAGE_AGENT_COURSES,
    key: "prAgentCourses",
    username: "golden.admin.agent.courses.pr@example.test",
    secretsPath: "/etc/ds-platform/stage-pr-agent-courses.env",
  }),
});

/** All of them: none of them may ever resolve to the subject of another. */
export const STAGE_STAFF_ACCOUNTS = Object.freeze([
  ...Object.values(MAIN_STAFF),
  ...Object.values(PR_SLOT_STAFF),
]);

/**
 * The one place that decides which staff accounts a slot uses: `{ admin, committee, courses }`.
 * Fail-closed: a caller that does not know its slot must not end up on the accounts of `main`.
 */
export function stageStaffFor(slot) {
  if (slot === "main") return MAIN_STAFF;
  if (/^pr-[1-9]\d*$/.test(slot ?? "")) return PR_SLOT_STAFF;
  throw new IdpError(`no stage staff accounts for slot ${JSON.stringify(slot)} — expected main or pr-<N>`);
}

/**
 * The secrets file body. Only the two known keys; an unminted one is omitted.
 *
 * The file is root-only (0600) and TOOL-owned, unlike the owner-placed golden passwords
 * in `stage.env`: the converge mints the password and the TOTP secret itself, so no
 * owner step stands between an agent and an admin sign-in.
 */
export function renderStageStaffSecrets(secrets, account) {
  const lines = [
    "# generated by tools/staging/idp.mjs (`ds-slot reset-identities`) — do not edit by hand",
    `# Stage credentials for ${account.username}. root:root 0600.`,
  ];
  for (const key of [account.passwordEnvVar, account.totpEnvVar]) {
    const value = secrets?.[key];
    if (value) lines.push(`${key}=${value}`);
  }
  lines.push("");
  return lines.join("\n");
}

/** The same file, read back; unknown names are ignored. */
export function parseStageStaffSecrets(text, account) {
  const secrets = {};
  const keys = [account.passwordEnvVar, account.totpEnvVar];
  for (const line of String(text ?? "").split(/\r?\n/)) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (match && keys.includes(match[1]) && match[2]) secrets[match[1]] = match[2];
  }
  return secrets;
}

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function base32Decode(text) {
  const clean = String(text ?? "")
    .replace(/\s+/g, "")
    .replace(/=+$/, "")
    .toUpperCase();
  if (!clean || /[^A-Z2-7]/.test(clean)) throw new IdpError("the TOTP secret is not base32");
  let bits = 0;
  let value = 0;
  const out = [];
  for (const char of clean) {
    value = ((value << 5) | BASE32_ALPHABET.indexOf(char)) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/**
 * RFC 6238 TOTP — SHA-1, 30-second step, six digits: the parameters Zitadel's
 * `POST /v2/users/{id}/totp` registration issues. Pure: the clock arrives as `nowMs`.
 */
export function totpCode(secret, nowMs) {
  const key = base32Decode(secret);
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Number(nowMs) / 1000 / 30)));
  const digest = createHmac("sha1", key).update(counter).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary = digest.readUInt32BE(offset) & 0x7fffffff;
  return String(binary % 1_000_000).padStart(6, "0");
}

/** The code to type right now, and how many seconds it stays valid. */
export function agentAdminCode(secrets, nowMs, account) {
  const secret = secrets?.[account.totpEnvVar];
  if (!secret) {
    throw new IdpError(
      `${account.secretsPath} holds no TOTP secret — run \`ds-slot reset-identities <slot>\` first`,
    );
  }
  const secondsLeft = 30 - (Math.floor(Number(nowMs) / 1000) % 30);
  return { code: totpCode(secret, nowMs), secondsLeft };
}

/**
 * What the agent admin's TOTP factor needs.
 *
 * - `absent`, or `not-ready` (a provisional registration nobody verified) → `enrol`:
 *   a repeat `POST /v2/users/{id}/totp` replaces a provisional one.
 * - `ready` with a stored secret → `keep`.
 * - `ready` WITHOUT a stored secret → `replace`: a factor nobody can produce a code
 *   for is a locked door, so it is removed and enrolled again.
 */
export function planAgentAdminTotp({ factor, storedSecret }) {
  if (factor === "absent" || factor === "not-ready") return "enrol";
  if (factor === "ready") return storedSecret ? "keep" : "replace";
  throw new IdpError(`unknown TOTP factor state: ${factor}`);
}

/**
 * The factor, read through the one route family the deployed Zitadel proved it
 * routes (`…/auth_factors/_search`, #1208) — the read `apps/api`'s `hasTotpFactor` does.
 */
async function readTotpFactorState(client, userId) {
  const data = await client.request(
    "POST",
    `/management/v1/users/${encodeURIComponent(userId)}/auth_factors/_search`,
    {},
  );
  const otp = (data?.result ?? []).find((factor) => factor.otp !== undefined);
  if (!otp) return "absent";
  return (otp.otp.state ?? otp.state) === "AUTH_FACTOR_STATE_READY" ? "ready" : "not-ready";
}

/** A password Zitadel's default complexity policy accepts: upper, lower, digit, symbol. */
function defaultRandomPassword() {
  return `Ag7!${randomBytes(18).toString("base64url")}`;
}

/**
 * Converge one staff account of the slot: the account (through `convergeGoldenIdentities`, so it
 * gets the same create / password / verify-email / grant verbs as the golden five),
 * then its TOTP factor — probe → act only when needed → re-read to prove the act.
 *
 * Persistence order keeps a crash recoverable: a minted password is written BEFORE
 * the first IdP write, and a minted TOTP secret BEFORE its verify — so a run that dies
 * halfway leaves either a stored secret for a provisional factor (the next run
 * re-enrols) or no stored secret for a ready one (the next run replaces it).
 *
 * The secrets never reach `log`, an error message, or the return value.
 */
export async function convergeStageStaff({
  client,
  readSecrets,
  writeSecrets,
  env = {},
  projectName = env.IDP_PROJECT_NAME || DEFAULT_PROJECT_NAME,
  now = () => Date.now(),
  randomPassword = defaultRandomPassword,
  log = () => {},
  goldenSubjects = {},
  passwordState,
  slot,
  actor = "admin",
  adminSubject,
}) {
  const staff = stageStaffFor(slot);
  if (!Object.hasOwn(staff, actor)) throw new IdpError("unknown stage staff actor");
  const committee = actor === "committee";
  // The first admin may have been made by hand, so only the tool-made accounts are held to it.
  const exact = actor !== "admin";
  const account = staff[actor];
  if (committee && !adminSubject) throw new IdpError("the stage agent admin subject is required");
  if (GOLDEN_IDP_ACCOUNTS.some((golden) => golden.username === account.username)) {
    throw new IdpError(`${account.username} is a golden account — refusing to converge its factor`);
  }
  const expectedOrg = exact ? await resolveOrgId(client, env) : undefined;
  // #5118: read only. No other staff account is written here, and none may be hit either.
  const otherStaff = new Map();
  for (const { username } of STAGE_STAFF_ACCOUNTS) {
    if (username === account.username) continue;
    const live = await findUserByUsername(client, username);
    if (live) otherStaff.set(live.userId, username);
  }
  const clashOf = (userId) => {
    const golden = Object.entries(goldenSubjects).find(([, id]) => id === userId);
    if (golden) return `golden subject ${golden[0]}`;
    if (userId === adminSubject) return "agent admin";
    return otherStaff.has(userId) ? `stage staff account ${otherStaff.get(userId)}` : null;
  };
  const validateSubject = (userId) => {
    const clash = clashOf(userId);
    if (!userId || clash) {
      throw new IdpError(
        `${account.username} resolved to ${clash ?? "no subject"} — refusing to modify it`,
      );
    }
  };
  const validateAccount = (resolved, { live }) => {
    validateSubject(resolved.userId);
    if (!exact || !live) return;
    // User v2 ListUsers searches by email, which can match a different account.
    if (
      resolved.username !== account.username ||
      resolved.humanEmail !== account.username ||
      resolved.resourceOwner !== expectedOrg
    ) {
      throw new IdpError(`${account.username} did not resolve to the expected stage human — refusing to modify it`);
    }
    if (resolved.grant?.roleKeys.some((role) => !account.roleKeys.includes(role))) {
      throw new IdpError(`${account.username} has an unexpected role — refusing to modify it`);
    }
  };

  let secrets = { ...((await readSecrets()) ?? {}) };
  const minted = !secrets[account.passwordEnvVar];
  if (minted) secrets = { ...secrets, [account.passwordEnvVar]: randomPassword() };
  const persistPassword = async () => {
    if (!minted) return;
    await writeSecrets(secrets);
    log(`  ↳ minted a password for ${account.username} (stored in ${account.secretsPath})`);
  };
  const subjects = await convergeGoldenIdentities({
    client,
    accounts: [account],
    validateAccount,
    beforeWrite: persistPassword,
    passwords: { [account.passwordEnvVar]: secrets[account.passwordEnvVar] },
    env: exact ? { ...env, IDP_ORG_ID: expectedOrg } : env,
    projectName,
    passwordState,
    log,
  });
  const userId = subjects[account.subjectEnvVar];
  validateSubject(userId);

  const factor = await readTotpFactorState(client, userId);
  const action = planAgentAdminTotp({
    factor,
    storedSecret: Boolean(secrets[account.totpEnvVar]),
  });
  if (action === "keep") {
    log(`  ↳ TOTP already enrolled for ${account.username}`);
    return { subject: userId, totp: "kept" };
  }

  if (action === "replace") {
    // A 404 is ambiguous on this instance (absent factor vs unrouted verb, #1208), so
    // neither it nor a 2xx is the answer — the re-read is.
    await client.request(
      "DELETE",
      `/management/v1/users/${encodeURIComponent(userId)}/auth_factors/otp`,
      undefined,
      { allowStatus: [404] },
    );
    if ((await readTotpFactorState(client, userId)) === "ready") {
      throw new IdpError(
        `${account.username} still holds a TOTP factor after its removal — not enrolling on top`,
      );
    }
    log(`  ↳ removed the TOTP factor of ${account.username} (no stored secret for it)`);
  }

  const registration = await client.request(
    "POST",
    `/v2/users/${encodeURIComponent(userId)}/totp`,
    {},
  );
  if (!registration?.secret) {
    throw new IdpError(`the TOTP registration of ${account.username} returned no secret`);
  }
  secrets = { ...secrets, [account.totpEnvVar]: registration.secret };
  await writeSecrets(secrets);
  await client.request("POST", `/v2/users/${encodeURIComponent(userId)}/totp/verify`, {
    code: totpCode(registration.secret, now()),
  });
  if ((await readTotpFactorState(client, userId)) !== "ready") {
    throw new IdpError(`the TOTP factor of ${account.username} is not READY after its verify`);
  }
  log(`  ↳ TOTP enrolled for ${account.username} (secret stored in ${account.secretsPath})`);
  return { subject: userId, totp: action === "replace" ? "replaced" : "enrolled" };
}
