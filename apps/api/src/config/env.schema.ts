import {
  apiBootRequiredRuntimeEnv,
  isUnsetRuntimeEnvValue,
} from "@ds/schemas/runtime-env";
import { z } from "zod";

import { SMARTCAPTCHA_VALIDATE_URL } from "../bot-protection/smart-captcha.provider.js";
import { parseAtRestKey } from "../common/crypto/at-rest.js";
import { parseClientKey } from "../sign-in-host/storefront-oidc.jwt.js";

/** An empty or whitespace-only env line is unset; surrounding whitespace is trimmed. */
function blankIsUnset<T extends z.ZodType>(schema: T) {
  return z.preprocess(
    (v) => (typeof v === "string" ? v.trim() || undefined : v),
    schema,
  );
}

export const ApiEnvSchema = z.looseObject({
  DATABASE_URL: z.url(),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_POOL_MAX: z.coerce.number().int().positive().default(10),
  DATABASE_STATEMENT_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(5_000),
  // Bound on opening a pool connection (TCP connect + Postgres startup). An
  // unresponsive data box rejects the first query within this bound instead of
  // hanging the boot forever, so the boot-failure exit path runs (#3421).
  // pg-pool also applies it to waiting for a free pooled client: with all
  // DATABASE_POOL_MAX clients busy, a request that waits longer fails (5xx)
  // instead of queueing.
  DATABASE_CONNECT_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(5_000),

  // Bot protection (Yandex SmartCaptcha — design §10.1, ADR-0001 open-q #7).
  // Disabled by default so the dev-stand runs without a Yandex account; the
  // guard and widget stay wired, only the server-to-server validation is
  // skipped. Enable in any environment that holds a real SmartCaptcha keypair.
  BOT_PROTECTION_ENABLED: z
    .stringbool({ truthy: ["true", "1"], falsy: ["false", "0", ""] })
    .default(false),
  SMARTCAPTCHA_SERVER_KEY: z.string().optional(),
  SMARTCAPTCHA_VALIDATE_URL: z.url().default(SMARTCAPTCHA_VALIDATE_URL),
  // Non-production test token (#2605): a request token equal to it passes the
  // provider without a Yandex call, so the agent drives captcha-gated journeys
  // on a staging slot. Generated ON the box (`openssl rand -hex 32`), never
  // committed; an empty or whitespace-only line is unset and surrounding
  // whitespace is trimmed (as `assertCaptchaCoherent` reads it). Accepted only when SENTRY_ENVIRONMENT
  // positively names a non-production environment (`ApiEnvBootSchema` below).
  BOT_PROTECTION_TEST_TOKEN: z.preprocess(
    (v) => (typeof v === "string" ? v.trim() || undefined : v),
    z.string().min(32).optional(),
  ),

  // Identity provider (Zitadel — design §1/§2). The BFF binds the real Zitadel
  // adapter only when a service token is present; with no token (the dev-stand
  // default — `IDP_CLIENT_SECRET` is empty) it falls back to the in-memory fake
  // so the F1 flows run end-to-end against a real Postgres without a live IdP.
  IDP_ISSUER: z.string().optional(),
  IDP_SERVICE_TOKEN: z.string().optional(),
  // OIDC application config (design §3, §11) — the `ds-platform-dev` app created
  // in the Zitadel console (per-recipe follow-up, `infra/dev-stand/idp/bootstrap.md`).
  // Required for the session→token exchange (EARS-8) and refresh rotation
  // (EARS-9); absent ⇒ those two adapter paths fail closed. The dev-stand ships
  // `IDP_CLIENT_SECRET=CHANGE_ME` until the app is provisioned.
  IDP_CLIENT_ID: z.string().optional(),
  IDP_CLIENT_SECRET: z.string().optional(),
  // OIDC redirect URI registered on the application; the token exchange echoes it.
  IDP_REDIRECT_URI: z.url().optional(),
  // Space-separated OIDC scopes; the project-roles claim needs its scope, so the
  // adapter's default includes `urn:zitadel:iam:org:project:roles` when unset.
  IDP_SCOPES: z.string().optional(),
  // #157: the Zitadel project that owns the `doctor_guest` role — the `PROJECT_ID`
  // emitted by `infra/dev-stand/idp/provision.sh`. Required to grant the project
  // role per user on register / reconcile (the OIDC token's project-roles
  // claim, asserted only for granted roles, is the authz source the guard reads;
  // the `users.role` mirror is a downstream projection). Absent ⇒ `grantProjectRole`
  // fails closed, like the other OIDC-config-gated adapter paths.
  IDP_PROJECT_ID: z.string().optional(),
  // #203: the Zitadel **organization** that owns the registered users + the
  // project-role grant. The current resource API `CreateUser` (`POST /v2/users/new`)
  // and `CreateAuthorization` both REQUIRE an explicit `organizationId` in the
  // request body — the deprecated `AddHumanUser`/management-v1 grant inferred it
  // from the service token's own org, the resource API does not. Optional: when
  // unset the adapter resolves it once at runtime from the service account's own
  // org (`GET /management/v1/orgs/me`) and caches it, so the dev-stand needs no new
  // env; pin it explicitly in any multi-org deployment.
  IDP_ORG_ID: z.string().optional(),
  // 003 EARS-60/64/66/67, ADR-0015 §4 req. 7 — the sign-in-host block. The
  // client map lives here and only here: the two storefront OIDC clients
  // `infra/dev-stand/idp/provision.sh` step 3.bis emits (same names), the
  // storefront `/login` each one returns to (EARS-66; the doctor one is also the
  // EARS-67 direct-visit target), the sign-in host's own origin (the form-post
  // `Origin` check, ADR-0015 §4 req. 3 — the same base URI the clients are
  // registered with), and the at-rest key of the record (EARS-64: AES-256-GCM,
  // base64 of exactly 32 bytes; never logged). All optional: with any one of
  // them unset the sign-in-host module is disabled and its routes answer 404,
  // which is the production state until #3171 sets them. A blank template line
  // is unset; a malformed key or URL refuses to boot.
  IDP_ACADEMY_CLIENT_ID: blankIsUnset(z.string().min(1).optional()),
  IDP_DOCTOR_CLIENT_ID: blankIsUnset(z.string().min(1).optional()),
  IDP_SIGN_IN_BASE_URI: blankIsUnset(z.url().optional()),
  SIGN_IN_ACADEMY_LOGIN_URL: blankIsUnset(z.url().optional()),
  SIGN_IN_DOCTOR_LOGIN_URL: blankIsUnset(z.url().optional()),
  SIGN_IN_RECORD_KEY: blankIsUnset(
    z
      .string()
      .refine((v) => parseAtRestKey(v) !== null, {
        message: "SIGN_IN_RECORD_KEY must be base64 of exactly 32 bytes",
      })
      .optional(),
  ),
  // 003 EARS-62 / EARS-71, ADR-0015 §4 req. 2 — the storefront servers' internal
  // credential: every `/v1/internal/*` route answers 404 unless the request
  // carries `Authorization: Bearer <INTERNAL_API_TOKEN>` (≥32 bytes; never
  // logged). Unset, the internal routes do not exist. The storefront clients'
  // `private_key_jwt` keys are the Zitadel application key files
  // (`{type:"application",keyId,key,appId,clientId}`), base64 of the JSON on
  // one line; only the API holds them. A malformed value refuses to boot.
  INTERNAL_API_TOKEN: blankIsUnset(
    z
      .string()
      .refine((v) => Buffer.byteLength(v, "utf8") >= 32, {
        message: "INTERNAL_API_TOKEN must be at least 32 bytes",
      })
      .optional(),
  ),
  // 048 slice 3 (ADR-0011 §2.2 channel #11, EARS-39, EARS-51) — the VK
  // connector's three server-side secrets: the service key of the VK ID app,
  // the Callback secret and the confirmation string of the community's
  // Callback settings. Optional at boot: with any of them unset the connector
  // is off (the Callback route answers 404, nothing calls VK and the source
  // check reports «VK не подключён на сервере»). Never logged, returned or
  // stored.
  VK_SERVICE_KEY: blankIsUnset(
    z
      .string()
      .regex(/^[A-Za-z0-9._-]{16,512}$/, {
        message: "VK_SERVICE_KEY must be a VK service key",
      })
      .optional(),
  ),
  VK_CALLBACK_SECRET: blankIsUnset(
    z
      .string()
      .regex(/^[A-Za-z0-9]{8,50}$/, {
        message: "VK_CALLBACK_SECRET must be 8–50 Latin letters and digits",
      })
      .optional(),
  ),
  VK_CALLBACK_CONFIRMATION: blankIsUnset(
    z
      .string()
      .regex(/^[A-Za-z0-9]{1,64}$/, {
        message: "VK_CALLBACK_CONFIRMATION must be the confirmation string",
      })
      .optional(),
  ),
  // 024 §10.5 (ADR-0017, ADR-0011 channel #13) — lesson video on Kinescope.
  // One API token (the production token) in every environment; the
  // environments are separated by `KINESCOPE_PROJECT_ID` (EARS-53). With the
  // token or the project unset the integration is off: an upload start answers
  // 503, the sweep and the boot apply do nothing, the ingress routes refuse.
  // None of these values is ever logged, returned or stored.
  KINESCOPE_API_TOKEN: blankIsUnset(
    z
      .string()
      .regex(/^[A-Za-z0-9+/=_.-]{8,256}$/, {
        message: "KINESCOPE_API_TOKEN must be a Kinescope API token",
      })
      .optional(),
  ),
  KINESCOPE_PROJECT_ID: blankIsUnset(z.uuid().optional()),
  // 007 design «Environments» — unset: no live call, drm-auth refuses broadcasts.
  KINESCOPE_LIVE_PROJECT_ID: blankIsUnset(z.uuid().optional()),
  KINESCOPE_WEBHOOK_LOGIN: blankIsUnset(
    z
      .string()
      .regex(/^[A-Za-z0-9_.-]{1,64}$/)
      .optional(),
  ),
  KINESCOPE_WEBHOOK_PASSWORD: blankIsUnset(
    z
      .string()
      .regex(/^[A-Za-z0-9_.-]{16,128}$/)
      .optional(),
  ),
  KINESCOPE_DRM_CALLBACK_URL: blankIsUnset(
    z
      .url({ protocol: /^https$/ })
      .refine((u) => u.endsWith("/v1/integrations/kinescope/drm-auth"), {
        message:
          "KINESCOPE_DRM_CALLBACK_URL must be this API's /v1/integrations/kinescope/drm-auth",
      })
      .optional(),
  ),
  KINESCOPE_DRM_AUTH_LOGIN: blankIsUnset(
    z
      .string()
      .regex(/^[A-Za-z0-9_.-]{1,64}$/)
      .optional(),
  ),
  KINESCOPE_DRM_AUTH_PASSWORD: blankIsUnset(
    z
      .string()
      .regex(/^[A-Za-z0-9_.-]{16,128}$/)
      .optional(),
  ),
  KINESCOPE_DRM_JWT_KEY: blankIsUnset(
    z
      .string()
      .regex(/^[0-9a-f]{64}$/, {
        message: "KINESCOPE_DRM_JWT_KEY must be 32 bytes of hex",
      })
      .optional(),
  ),
  KINESCOPE_DRM_TOKEN_TTL_SEC: z.coerce
    .number()
    .int()
    .min(60)
    .max(86_400)
    .default(900),
  // 006 EARS-22 — a broadcast's viewer token outlives the broadcast.
  KINESCOPE_LIVE_DRM_TOKEN_TTL_SEC: z.coerce
    .number()
    .int()
    .min(60)
    .max(86_400)
    .default(43_200),
  // 006 EARS-21 allows at most 5 seconds.
  KINESCOPE_LIVE_STATE_HOLD_MS: z.coerce
    .number()
    .int()
    .min(0)
    .max(5_000)
    .default(5_000),
  KINESCOPE_ACCOUNT_SETTINGS: blankIsUnset(z.string().optional()),
  KINESCOPE_RECONCILE_EVERY_MIN: z.coerce
    .number()
    .int()
    .min(1)
    .max(60)
    .default(5),
  KINESCOPE_HANDOFF_GIVE_UP_HOURS: z.coerce
    .number()
    .int()
    .min(1)
    .max(24 * 14)
    .default(24),
  VIDEO_UPLOAD_MAX_BYTES: z.coerce
    .number()
    .int()
    .positive()
    .default(8 * 1024 * 1024 * 1024),
  VIDEO_UPLOAD_ABANDON_HOURS: z.coerce
    .number()
    .int()
    .min(1)
    .max(24 * 14)
    .default(24),
  // 048 slice 2 (ADR-0011 §2.2 channel #10, EARS-24, EARS-36) — the Telegram
  // connector's one server-side secret. Optional at boot: with the bot token
  // unset the connector is off (no update poller runs and nothing calls the
  // Bot API). Never logged, returned or stored.
  TELEGRAM_BOT_TOKEN: blankIsUnset(
    z
      .string()
      .regex(/^\d+:[A-Za-z0-9_-]+$/, {
        message: "TELEGRAM_BOT_TOKEN must be a Bot API token <id>:<secret>",
      })
      .optional(),
  ),
  // 033 EARS-11 — the incoming webhook of the team's Mattermost channel
  // «DS Лиды», where every new application is announced. Optional: unset, the
  // row records `skipped`. The URL is the credential, so it is never logged,
  // returned or stored, and its shape is not checked here: a malformed value
  // is a `failed` notice, never a refused boot.
  ACADEMY_LEADS_MATTERMOST_WEBHOOK_URL: blankIsUnset(z.string().optional()),
  IDP_ACADEMY_CLIENT_KEY: blankIsUnset(
    z
      .string()
      .refine((v) => parseClientKey(v) !== null, {
        message:
          "IDP_ACADEMY_CLIENT_KEY must be base64 of a Zitadel application key file",
      })
      .optional(),
  ),
  IDP_DOCTOR_CLIENT_KEY: blankIsUnset(
    z
      .string()
      .refine((v) => parseClientKey(v) !== null, {
        message:
          "IDP_DOCTOR_CLIENT_KEY must be base64 of a Zitadel application key file",
      })
      .optional(),
  ),

  // The period of the account-sync tick (003 EARS-19): each tick follows
  // Zitadel's changes and checks whether the daily full sweep is due. `0`
  // disables the background sync; the manual `reconcile:sweep` still works.
  ACCOUNT_SYNC_INTERVAL_MS: z.coerce
    .number()
    .int()
    .nonnegative()
    .default(60_000),

  // Server-side BFF session store (design §3, ADR-0001 §6: refresh stored
  // server-side in Redis). Bound to the Redis adapter when set; with no
  // REDIS_URL (the shared CI / dev-stand-without-redis default) the in-memory
  // session store is used, so the F2 flows run without a live Redis — mirroring
  // the IdP fake/real split.
  REDIS_URL: z.url().optional(),

  // Runtime feature flags (Unleash — #185). The api reads dev-stand runtime flags
  // (`bot-protection`, `email-delivery-real`, `sms-delivery-real`) from Unleash so
  // an operator toggles them in the admin UI without editing `.env.local` and
  // restarting. The SDK is bound ONLY when both URL + token are set (the dev-stand
  // recipe); with either unset (shared CI / Unleash-less default) every flag read
  // falls back to the env bootstrap default below — fail-closed for the security
  // flag (design of record §4). UNLEASH_URL carries the `/api` suffix the SDK
  // consumes (the bare origin is the admin UI). UNLEASH_API_TOKEN is the seeded
  // backend/client token (`UNLEASH_INIT_CLIENT_API_TOKEN` in `.env.local`).
  UNLEASH_URL: z.url().optional(),
  UNLEASH_API_TOKEN: z.string().optional(),
  // App name + environment the SDK reports to Unleash (the seeded tokens are
  // scoped to the `development` environment, #184). Defaulted so the dev-stand
  // recipe sets only URL + token.
  UNLEASH_APP_NAME: z.string().default("ds-api"),
  UNLEASH_ENVIRONMENT: z.string().default("development"),
  // SDK poll interval (ms) — short on the dev-stand so a UI toggle lands within
  // seconds (the per-request captcha read and the delivery `changed` reconcile
  // both ride this poll).
  UNLEASH_REFRESH_INTERVAL_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(5_000),

  // Delivery boot mode (#185) — the SINGLE source of truth for which Zitadel
  // notification provider is active at boot. provision.sh reads these and
  // activates the matching provider on boot; the api uses `mode === "real"` as its
  // Unleash-unreachable fallback for the `email-delivery-real` / `sms-delivery-real`
  // flags (the reconcile reacts to a flag change and `_activate`s the matching
  // pre-configured Zitadel provider — it holds NO SMTP/SMS secrets, only flips
  // which provider is active). `mailpit`/`sink` (the defaults) = intercept via
  // Mailpit/sms-sink; `real` = the real provider. One knob, no parallel boolean.
  EMAIL_DELIVERY_MODE: z.enum(["mailpit", "real"]).default("mailpit"),
  SMS_DELIVERY_MODE: z.enum(["sink", "real"]).default("sink"),

  // 003 EARS-33 — synthetic-send suppression seam for the #873 load-test (design
  // §14.8), a SEPARATE knob from the *_DELIVERY_MODE flags above (which are NOT
  // touched). Default OFF ⇒ the seam is fully inert: every send — tagged or not —
  // proceeds exactly as today. When ON, a transactional send whose recipient
  // carries the reserved synthetic tag (email domain suffix LOADTEST_SYNTHETIC_DOMAIN
  // / SMS number prefix LOADTEST_SYNTHETIC_MSISDN_PREFIX) is dropped BEFORE the
  // relay/provider hop and counted on `mailer_synthetic_suppressed_total{channel}`,
  // while every untagged recipient still sends. Three-state, fail-closed on the
  // toggle: off → normal always; on+tagged → suppressed; on+untagged → normal — so
  // a missing/false toggle can never suppress a real user's mail, and a synthetic
  // auth-burst never reaches the real mail.ru/Resend/SMS-Aero channels or burns the
  // warmed sender reputation. Parsed fail-closed: only "true"/"1" enables it.
  LOADTEST_SUPPRESS_SYNTHETIC: z
    .string()
    .optional()
    .transform((v) => v === "true" || v === "1"),
  LOADTEST_SYNTHETIC_DOMAIN: z.string().default("@loadtest.invalid"),
  LOADTEST_SYNTHETIC_MSISDN_PREFIX: z.string().default("+999"),

  // EARS-13 auth rate-limit ceilings (ADR-0001 §7) — ops / load-test-window
  // overrides (#1076, prep for the #873 phase-2 auth-burst window). UNSET ⇒ the
  // byte-identical EARS-13 defaults: per-user 10 / 15 min, per-IP 20 / 15 min,
  // per-ASN 100 / h. Set a var to a positive integer to override ONLY that one
  // ceiling. Kept as raw optional strings here (NOT `z.coerce.number()`) BY
  // DESIGN: the RateLimitModule factory (`resolveRateLimitThresholds`) validates
  // them fail-SAFE — a malformed / ≤0 / non-integer value is ignored with a loud
  // warn and the default is used for that field, so a fat-fingered window var can
  // never open an unlimited/disabled limiter nor crash api boot. A coerced
  // positive-int schema field would instead fail the WHOLE boot on a single typo
  // — the wrong failure mode for a transient knob flipped under a live window.
  // Revert = unset the var + restart the api (tools/loadtest/README.md → window
  // recipe); the revert is mandatory, part of the abort/closeout checklist.
  RATE_LIMIT_PER_USER_15MIN: z.string().optional(),
  RATE_LIMIT_PER_IP_15MIN: z.string().optional(),
  RATE_LIMIT_PER_ASN_1H: z.string().optional(),

  // EARS-14 SMS toll-fraud budget ceilings (design §10) — test-stand overrides
  // (#3047), the sibling of the EARS-13 vars above with the same fail-SAFE
  // contract (`resolveSmsBudgetThresholds`, sms-budget.types.ts). UNSET ⇒ the
  // byte-identical EARS-14 defaults: per-phone 3 / h, per-IP 10 / h, per-ASN
  // 100 / h, global 2000 / day. The stage slots lift the per-IP / per-ASN
  // ceilings because `pnpm e2e:stage` plays every SMS scenario from ONE runner
  // address; production sets none of them. Raw optional strings BY DESIGN, for
  // the same no-boot-crash reason as the rate-limit ceilings.
  SMS_BUDGET_PER_PHONE_1H: z.string().optional(),
  SMS_BUDGET_PER_IP_1H: z.string().optional(),
  SMS_BUDGET_PER_ASN_1H: z.string().optional(),
  SMS_BUDGET_GLOBAL_1D: z.string().optional(),

  // #1655 client-IP resolution: the comma-separated list of reverse proxies the
  // api trusts to have set `x-forwarded-for`. Entries are IP addresses, CIDR
  // blocks, or the `proxy-addr` preset names `loopback` / `linklocal` /
  // `uniquelocal`. UNSET ⇒ loopback + link-local + the private ranges, which is
  // exactly the container-network address space, so the Compose deployment
  // resolves the real client with no configuration. Like the rate-limit
  // ceilings above this stays a raw optional string (NOT a parsed union) BY
  // DESIGN: `resolveTrustProxy` (`config/trust-proxy.ts`) validates it fail-SAFE
  // — a malformed entry is dropped with a loud warn and the remaining valid
  // entries (or the default set) apply, so a typo can never crash api boot and
  // can never widen the trusted set to `true` (which would believe any caller's
  // forwarded header). Read at boot in `api-application.ts`, before Nest's DI
  // container exists, so it is resolved from `process.env` directly rather than
  // through this schema; the field is declared here so the var is documented
  // and survives the looseObject passthrough.
  TRUSTED_PROXIES: z.string().optional(),

  // Explicit Mailpit intercept for BFF email; an absent selected host fails closed.
  MAILER_SMTP_HOST: z.string().optional(),
  MAILER_SMTP_PORT: z.coerce.number().int().positive().optional(),
  MAILER_SMTP_USER: z.string().optional(),
  MAILER_SMTP_PASSWORD: z.string().optional(),
  MAILER_SMTP_FROM: z.string().optional(),

  // Shared BFF/native SMTP configuration. Validated by real-smtp.ts on selection:
  // explicit postbox or mail.ru, matching canonical host:465, complete credentials.
  // Strings remain optional at boot so explicit intercept can operate without real secrets.
  IDP_SMTP_REAL_PROVIDER: z.string().optional(),
  IDP_SMTP_REAL_HOST: z.string().optional(),
  IDP_SMTP_REAL_PORT: z.coerce.number().int().positive().optional(),
  IDP_SMTP_REAL_USER: z.string().optional(),
  IDP_SMTP_REAL_PASSWORD: z.string().optional(),
  IDP_SMTP_REAL_SENDER_ADDRESS: z.string().optional(),

  // 003 EARS-31 mail.ru reserve (BFF-only, own namespace, never the native
  // Zitadel profile). Joins the chain only when ENABLED and complete; enabled
  // and incomplete, or enabled while the primary is mail.ru, fails startup.
  MAILER_FALLBACK_SMTP_ENABLED: z
    .stringbool({ truthy: ["true", "1"], falsy: ["false", "0", ""] })
    .default(false),
  MAILER_FALLBACK_SMTP_PROVIDER: z.string().optional(),
  MAILER_FALLBACK_SMTP_HOST: z.string().optional(),
  MAILER_FALLBACK_SMTP_PORT: z.coerce.number().int().positive().optional(),
  MAILER_FALLBACK_SMTP_USER: z.string().optional(),
  MAILER_FALLBACK_SMTP_PASSWORD: z.string().optional(),
  MAILER_FALLBACK_SMTP_SENDER_ADDRESS: z.string().optional(),

  // Last BFF-only channel; true without a key fails startup (003 EARS-31).
  // No provider selection or promotion based on secret presence.
  RESEND_ENABLED: z
    .stringbool({ truthy: ["true", "1"], falsy: ["false", "0", ""] })
    .default(false),
  RESEND_API_KEY: z.string().optional(),

  // Error monitoring (self-hosted GlitchTip — DSO-125). Sentry SaaS is rejected
  // by 152-ФЗ (ADR-0004 §15 / ADR-0005 §10), so events go to an RF-zone GlitchTip
  // reached over the private VPC (`SENTRY_DSN` host = data-prod's VPC IP). The SDK
  // is initialised ONLY when SENTRY_DSN is set (prod `/etc/ds-platform/api.env`);
  // unset on the dev-stand / CI ⇒ a no-op (like the IdP / Redis fakes), so nothing
  // is reported off-box. Optional environment tag + tracing sample rate (default 0
  // — this is error monitoring only, no performance tracing).
  SENTRY_DSN: z.string().optional(),
  SENTRY_ENVIRONMENT: z.string().default("production"),
  SENTRY_TRACES_SAMPLE_RATE: z.coerce.number().min(0).max(1).default(0),

  // Keyed HMAC pepper for ledger identifier masking (ADR-0001 §7, ADR-0003 §6).
  // The `audit_ledger` records an `identifier_hash`, never raw PD; a bare digest
  // over a low-entropy identifier space is a reproducible existence oracle (a
  // rainbow table over a phone range), so the mask is HMAC-SHA256 keyed by this
  // server-side secret. Optional at the schema level only so the dev-stand / test
  // runtime boot without a configured secret; the audit writer fails closed when
  // it is unset in a non-test runtime (a deterministic test pepper is used under
  // VITEST so the e2e suite runs without provisioning one).
  AUDIT_IDENTIFIER_PEPPER: z.string().optional(),

  // 012-design §3.1 — the HMAC-SHA256 signing secret of the `Lifecycle-Impact-
  // Token` envelope. The token is what lets a confirmation assert that the
  // affected set the operator SAW is still the set the command would change; an
  // unsigned (or client-forgeable) envelope would turn that safeguard into
  // decoration, so the signature key is real server config, never derived at
  // boot. Optional at the schema level only so the dev-stand / test runtime boot
  // without a provisioned secret, exactly like AUDIT_IDENTIFIER_PEPPER above:
  // the issuer/verifier fails closed when it is unset in a non-test runtime, and
  // a deterministic test secret is used under VITEST so the e2e suite runs
  // without provisioning one. A prod/stand deploy MUST set it.
  LIFECYCLE_IMPACT_TOKEN_SECRET: z.string().optional(),

  // 044 EARS-5 — the event the public congress intake registers every submitter
  // for. The congress is ONE event whose uuid differs per environment (dev-stand
  // seed vs stage vs prod), and the public request deliberately carries no event
  // identifier: a caller able to name the event could register strangers for any
  // event in the catalogue. So the intake reads it from server configuration,
  // never from the submission.
  CONGRESS_SIGNUP_EVENT_ID: z.uuid().optional(),

  // 044 EARS-9 / ADR-0009 §2.1 — the version string stamped on the congress
  // personal-data `consent_records` row: the publication date of the consent
  // text plus the sha256 of the published text
  // (`YYYY-MM-DD.sha256-<64 lowercase hex>`). It is configuration and not a code
  // literal because the text is published on the congress site (a different
  // repository) and changing it must not require an API release; it is never
  // taken from the caller, who would otherwise choose which version they are
  // recorded as having accepted.
  //
  // Both keys are optional at the schema level only, exactly like
  // AUDIT_IDENTIFIER_PEPPER above, so every runtime that does not host the
  // congress intake still boots. The intake itself fails CLOSED: unset or
  // malformed ⇒ the submission is refused before any side effect, with the same
  // generic refusal every submitter gets.
  CONGRESS_SIGNUP_CONSENT_VERSION: z.string().optional(),

  // 044 EARS-7 — the ROUTE-SPECIFIC timing floor (integer milliseconds) the
  // congress intake's responses are padded to, so the new-account and the
  // existing-account branches resolve at the same instant. The platform-wide
  // 40 ms auth-door floor is far below both branches of this route and would
  // equalise nothing. Left as a plain string here and validated in
  // `congress-signup.config.ts` beside the other two keys, so a malformed value
  // refuses the submission through the one generic refusal instead of failing
  // the boot of every runtime that merely shares this schema. Unset ⇒ the
  // conservative default in that unit; raising it after a live p99 measurement
  // is an ops action, which is why it is configuration and not a constant.
  // 044 EARS-34 — the congress DAYS the registrar marks attendance on, as
  // comma-separated ascending ISO dates (`2027-04-23,2027-04-24`). Optional
  // here so every runtime that merely shares this schema still boots; the
  // intake refuses every submission without it, and the congress's own
  // attendance mark and roster refuse to run on it unset.
  CONGRESS_SIGNUP_EVENT_DAYS: z.string().optional(),

  CONGRESS_SIGNUP_TIMING_FLOOR_MS: z.string().optional(),

  // 003 EARS-41/16 — parsed fail-safe by verify-timing.ts on each request.
  AUTH_VERIFY_TIMING_FLOOR_MS: z.string().optional(),

  // 003 EARS-51 — the `POST /v1/me/phone` timing floor (whole ms, read per
  // request by `phone-timing.ts`); unset ⇒ 1000.
  PHONE_CODE_REQUEST_TIMING_FLOOR_MS: z.string().optional(),

  // 044 EARS-28 — the registration window: the instant the public congress
  // intake starts accepting submissions and the instant it stops, each an
  // ISO-8601 date-time that states its own OFFSET
  // (`2026-10-01T00:00:00.000+03:00`). Configuration and not code constants
  // because the instants differ per environment — the dev-stand and each stage
  // slot need a window that is open right now for the intake to be exercisable
  // at all, production needs the owner's real dates — and because the closing
  // date the owner settles on (#2292) must not cost an API release. Plain
  // strings here and validated in `congress-signup.config.ts` beside the other
  // 044 keys: unset, offset-less, unparseable or closing-before-opening refuses
  // the submission through the one generic refusal, instead of failing the boot
  // of every runtime that merely shares this schema.
  CONGRESS_SIGNUP_WINDOW_OPENS_AT: z.string().optional(),

  CONGRESS_SIGNUP_WINDOW_CLOSES_AT: z.string().optional(),

  // 006 webinar-room heartbeat cadence N (seconds) — the server-side config the
  // `RoomConfig` grant carries to the client (design §5: "cadence N is server
  // config, default 60 s"). The minutes computed at an event's end are parameterized over
  // N, so an operator-confirmed different cadence changes THIS value, not the
  // spec or the code. Read from config here, never a hardcoded constant.
  ROOM_HEARTBEAT_INTERVAL_SECONDS: z.coerce
    .number()
    .int()
    .positive()
    .default(60),

  // 006 EARS-3 — live chat over Centrifugo (design §4). Centrifugo is already in
  // the stack (dev stand + engineering-readiness); the room adds a
  // `room:event:<id>` channel + a gate-scoped subscribe-only connection token, not
  // a new transport. All three are OPTIONAL at the schema level so the shared CI /
  // Centrifugo-less runtime boots — when any is absent the room grant carries
  // `chat: null` (fail-closed, like the IdP / Redis / S3 fakes) and the portal
  // shows the truthful chat-unavailable state. On the dev-stand and in prod all
  // three are set; endpoint + keys are ALWAYS read here, never hardcoded
  // (requirements Constraints; AGENTS.md §9).
  //   • CENTRIFUGO_URL — the Centrifugo origin: the HTTP-API base the server
  //     publishes over, and the source the browser websocket endpoint is derived
  //     from (http→ws, https→wss). e.g. `http://truenas.local:8100` on the stand.
  //   • CENTRIFUGO_API_KEY — the `http_api` key the server presents to publish
  //     (`X-API-Key`) — the credential a browser NEVER holds, so a post can only
  //     ride the gated command server-side.
  //   • CENTRIFUGO_TOKEN_HMAC_SECRET — the HS256 secret the connection token is
  //     signed with; MUST match centrifugo config.json
  //     `client.token.hmac_secret_key` (the dev placeholder is
  //     `dev-only-not-a-secret`).
  CENTRIFUGO_URL: z.url().optional(),
  CENTRIFUGO_API_KEY: z.string().optional(),
  CENTRIFUGO_TOKEN_HMAC_SECRET: z.string().optional(),
  // The subscribe-only connection-token TTL (seconds). The token is gate-scoped to
  // the caller's one room channel; a modest default keeps a stale token from
  // outliving the room by much (the room re-issues it on each grant read).
  // Config-driven, never a hardcoded constant.
  CHAT_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(3600),

  // Object storage (007 — the program-PDF binary; ADR-0003 §, `.claude/rules/
  // dev-stand.md`). Timeweb Object Storage in prod; MinIO on the dev stand. All
  // optional at the schema level so the dev-stand / CI boot without a configured
  // bucket — the StorageModule binds the real S3 client only when S3_ENDPOINT +
  // bucket + credentials are present, and falls back to an in-memory fake
  // otherwise (mirrors the IdP fake). Endpoint/bucket are ALWAYS read from here,
  // never hardcoded (EARS-1 AC; AGENTS.md §9). `S3_FORCE_PATH_STYLE` defaults on
  // because MinIO serves path-style; a virtual-hosted-style prod bucket sets it off.
  S3_ENDPOINT: z.url().optional(),
  S3_REGION: z.string().default("us-east-1"),
  S3_BUCKET_UPLOADS: z.string().optional(),
  S3_ACCESS_KEY: z.string().optional(),
  S3_SECRET_KEY: z.string().optional(),
  S3_FORCE_PATH_STYLE: z
    .stringbool({ truthy: ["true", "1"], falsy: ["false", "0", ""] })
    .default(true),
});

export type ApiEnv = z.infer<typeof ApiEnvSchema>;

/**
 * Environments that positively declare themselves non-production (#2605). The
 * bot-protection test token is accepted only here; `SENTRY_ENVIRONMENT` is the
 * marker that already differs between api-prod (`production`, also the schema
 * default) and stage-1 (`stage`), so an unset marker refuses (fail-safe).
 */
export const NON_PRODUCTION_ENVIRONMENTS: ReadonlySet<string> = new Set([
  "stage",
  "development",
  "test",
]);

/**
 * #1468 — the variables a production api refuses to boot without: the
 * runtime-env contract's unconditional `api` entries (`@ds/schemas/runtime-env`,
 * the same list the release gate checks on the box before any state change).
 * Read once; a blank or `<placeholder>` value counts as missing.
 */
const PRODUCTION_REQUIRED_ENV: readonly string[] = apiBootRequiredRuntimeEnv();

/** The boot contract: the field schema plus the cross-field production refusals. */
const ApiEnvBootSchema = ApiEnvSchema.superRefine((env, ctx) => {
  if (env.NODE_ENV === "production") {
    const missing = PRODUCTION_REQUIRED_ENV.filter((name) => {
      const value = env[name];
      return typeof value !== "string" || isUnsetRuntimeEnvValue(value);
    });
    for (const name of missing) {
      // Names only — a value (even a placeholder) never reaches the message.
      ctx.addIssue({
        code: "custom",
        path: [name],
        message: `${name} is required in production (runtime-env contract, #1468); missing: ${missing.join(", ")}`,
      });
    }
  }
  if (
    env.BOT_PROTECTION_TEST_TOKEN !== undefined &&
    !NON_PRODUCTION_ENVIRONMENTS.has(env.SENTRY_ENVIRONMENT)
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["BOT_PROTECTION_TEST_TOKEN"],
      message: `BOT_PROTECTION_TEST_TOKEN is non-production only; refusing to boot with SENTRY_ENVIRONMENT="${env.SENTRY_ENVIRONMENT}" (allowed: ${[...NON_PRODUCTION_ENVIRONMENTS].join(", ")})`,
    });
  }
});

export function loadEnv(source: NodeJS.ProcessEnv = process.env): ApiEnv {
  const env = ApiEnvBootSchema.parse(source);
  assertKinescopeAccountSettingsAllowed(source);
  return env;
}

/**
 * 024 EARS-53 — `KINESCOPE_ACCOUNT_SETTINGS=apply` (the account-wide webhook)
 * boots only where the environment is EXPLICITLY `production`: read from the
 * raw source, because the schema's `production` default of
 * `SENTRY_ENVIRONMENT` must not count — an unset marker refuses too.
 */
export function assertKinescopeAccountSettingsAllowed(
  source: NodeJS.ProcessEnv,
): void {
  if (source.KINESCOPE_ACCOUNT_SETTINGS?.trim() !== "apply") return;
  const declared = source.SENTRY_ENVIRONMENT?.trim();
  if (declared !== "production") {
    throw new Error(
      `KINESCOPE_ACCOUNT_SETTINGS=apply is production-only; refusing to boot with SENTRY_ENVIRONMENT=${
        declared === undefined || declared === "" ? "<unset>" : `"${declared}"`
      }`,
    );
  }
}
