import {
  MARKETING_COMMUNICATIONS_PURPOSE,
  PARTNER_DATA_SHARING_PURPOSE,
} from "@ds/schemas";

import { consentStatementOf, resolveAuthFlowCopy } from "../copy";
import type { StorefrontOidcHost } from "../server/storefront-oidc";
import type {
  AuthFlowApiConfig,
  AuthFlowCopyOverride,
  AuthFlowHostConfig,
} from "../host-config";

/**
 * What the doctor storefront states about itself so the shared auth flow can
 * serve it (#2027, epic #2020 wave 1).
 *
 * Kept in the package (#3170, ADR-0013 A1) because TWO apps mount it: the doctor
 * storefront (`apps/doctor`) and the sign-in host (`apps/login`, ADR-0015 §4),
 * which renders this very config for a doctor-client auth request with only its
 * `api` projected onto the host routes — no app imports another app.
 *
 * The host value file of `@ds/auth-flow` on this host. A plain constant rather
 * than the Academy's hook: this storefront ships no i18n runtime. Its RU
 * auth sentences are the package's own defaults (#2027) — and what stays here is
 * the transport and the field SET. The SmartCaptcha site key is not a host value:
 * the package's server mounts read it from the runtime env per request (#2981).
 */

/**
 * Registration is the storefront's OWN command (021 EARS-19): it carries the
 * doctor profile and consents the 003 command knows nothing about. Everything
 * else — confirmation, sign-in, codes, recovery, session — is the same shared
 * `/v1/auth` surface the Academy posts to.
 */
export const DOCTOR_AUTH_FLOW_API: AuthFlowApiConfig = {
  basePath: "/v1/auth",
  registerPath: "/v1/storefront/doctor/register",
  verifyPath: "/v1/storefront/doctor/verify",
};

/**
 * The words this host overrides: NONE (#2027 — a field is one thing on both
 * storefronts). A genuinely host-specific sentence would be a deep-partial
 * override here.
 *
 * It is NAMED rather than merely omitted because the consent statements this
 * host RECORDS are resolved through it below: render and record read the same
 * value, so the day a host-specific sentence does appear, both move together
 * instead of the record keeping the older text (021 EARS-7).
 */
const DOCTOR_AUTH_FLOW_COPY: AuthFlowCopyOverride | undefined = undefined;

/** The consent rows as this host renders them — the source of the statements below. */
const DOCTOR_CONSENT_COPY = resolveAuthFlowCopy({
  copy: DOCTOR_AUTH_FLOW_COPY,
}).consents;

export const DOCTOR_AUTH_FLOW = {
  api: DOCTOR_AUTH_FLOW_API,
  copy: DOCTOR_AUTH_FLOW_COPY,
  /**
   * The auth routes `doctor.school` serves (gate §4.2), stated here as
   * LITERALS: a host config is data a server route file hands to the package,
   * so it may not reach back into `lib/` for them. `lib/auth-flow-routes.ts`
   * re-exports this table for the auth pages' guard and the storefront layout,
   * and a test pins `login`/`account` against the navigation SSOT.
   */
  routes: {
    login: "/login",
    register: "/register",
    // 003 EARS-24 / EARS-61 — the registration code step renders in place on
    // the sign-in host, whose `/verify` (`apps/login/app/verify/page.tsx`) is
    // the address it settles on and the route a reload enters.
    verify: "/verify",
    reset: "/reset",
    account: "/account",
    // 020 — the storefront event page a carried intent lands on.
    eventPathTemplate: "/events/:slug",
    // 006 EARS-6 / 020 EARS-7 — the room a guest bounced to `/login` returns to
    // (the same literal `lib/room-config.ts` states; pinned by the test).
    room: "/events/:slug/room",
    // 024 EARS-22 — the learning path a gated guest returns to (the same
    // literal `lib/learning.host-config.ts` states; pinned by the test).
    courses: "/courses",
    // 023 EARS-8 — the school screen a gated guest returns to (the same
    // literal `lib/learning.host-config.ts` states; pinned by the test).
    schools: "/schools",
    // 018 EARS-11 — the specialty feed a guest gated on its lesson card returns
    // to (the root of `landing.specialtyFeed` below; pinned by the test).
    feed: "/feed",
  },
  // 021 EARS-3 / LD-4 — a remembered specialty lands on ITS 018 feed
  // (`/feed/<code>`, the route `app/(storefront)/feed/[specialty]` serves); no
  // specialty, or an unresolved read, lands on the storefront home. The two reads
  // are named as paths (the same ones `lib/specialty-choice.ts` issues from the
  // browser); `@ds/auth-flow/server` reads them.
  landing: {
    afterLogin: "/",
    specialtyAware: true,
    specialtyFeed: "/feed/:code",
    // 021 EARS-10.5 — a gone эфир with no remembered specialty lands here
    // (the route `app/(storefront)/events` serves), never on the home.
    eventsFeed: "/events",
    // 021 EARS-10.5 — what each landing offers instead.
    eventGoneNotice: {
      specialtyFeed: "Посмотрите, что есть по вашей специальности.",
      eventsFeed: "Выберите другой эфир — здесь все ближайшие события.",
    },
    specialtyEndpoints: {
      signedIn: "/v1/me/specialty",
      guest: "/v1/public/specialty-choice",
      consumptionDeferredHeader: "x-ds-specialty-consumption-deferred",
    },
  },
  // The wordmark (`public/brand/` of each app that mounts it, viewBox 500×164). The form-column lockup
  // follows the class-based dark theme (#1955), so the white variant is stated.
  brand: {
    wordmark: {
      src: "/brand/logo.svg",
      darkSrc: "/brand/logo-white.svg",
      alt: "Doctor.School",
      width: 500,
      height: 164,
    },
    panel: { src: "/brand/logo-white.svg", width: 500, height: 164 },
    loginIcon: "shield-check-square",
    registerIcon: "user-plus-square",
  },
  register: {
    // 021 LD-7 (amended 2027-01-01) — back to `true` with #1544.
    promoField: false,
  },
  /**
   * 021 EARS-5 — the F-021-1 «вариант Б» consent read model, stated by the
   * host and rendered by the shared door.
   *
   * It is data on THIS side of the mount and not a constant inside the door for
   * the reason design §4 gives: the statement the doctor reads and the purpose
   * that is recorded must come from one source. That source is the resolved
   * copy above — `consentStatementOf` composes each statement out of the very
   * label and help line the door draws, so a re-worded row cannot leave a stale
   * sentence behind in the consent record.
   *
   * Exactly two tiers, in their rendered order: the access conditions that stand
   * above the submit, and the optional opt-in below it. The medical-worker
   * declaration is an access condition too (design §4's table) but is stated
   * separately — it is a precondition of the command the door owns and renders
   * unconditionally, so listing it as a tier item would give it two homes.
   */
  consents: {
    tiers: [
      {
        tier: "access-conditions",
        items: [
          {
            purpose: PARTNER_DATA_SHARING_PURPOSE,
            required: true,
            statement: consentStatementOf(DOCTOR_CONSENT_COPY.partnerDataItem),
          },
        ],
      },
      {
        tier: "marketing",
        items: [
          {
            purpose: MARKETING_COMMUNICATIONS_PURPOSE,
            required: false,
            statement: consentStatementOf(DOCTOR_CONSENT_COPY.marketingOptIn),
          },
        ],
      },
    ],
    // WHICH rows this storefront asks for; what each one SAYS is the package's.
    medicalWorkerDeclaration: true,
    partnerDataItem: true,
    marketingOptIn: true,
    /**
     * The version of the WORDING rendered above, stamped on every row this
     * host's registrations write (ADR-0009). #2027 re-worded the partner-data
     * row and the marketing opt-in to the canvas, so the version moved with
     * them; the API stamps the same value per purpose and keeps the untouched
     * medical-worker declaration on its own earlier one.
     */
    wordingVersion: "2026-09-22",
  },
} satisfies AuthFlowHostConfig;

/**
 * 003 EARS-61 / EARS-62 — this storefront as an OIDC client of the sign-in
 * host: the client key the API's per-environment map resolves to its Zitadel
 * `client_id` and its one `redirect_uri` (`/auth/callback`,
 * `STOREFRONT_CALLBACK_PATH`), and the config its landing rules come from.
 */
export const DOCTOR_STOREFRONT_OIDC = {
  client: "doctor",
  config: DOCTOR_AUTH_FLOW,
} as const satisfies StorefrontOidcHost;
