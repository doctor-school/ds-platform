import type {
  ConfirmPhoneRequest,
  ConfirmPhoneResponse,
  DoctorVerifyRequest,
  LoginHandoffRequest,
  LoginHandoffResponse,
  LoginRequest,
  LoginResponse,
  LogoutResponse,
  MyDisplayName,
  MyProfile,
  OtpRequest,
  OtpRequestResponse,
  OtpVerify,
  PasswordResetCompleteRequest,
  PasswordResetCompleteResponse,
  PasswordResetRequest,
  PasswordResetResponse,
  RefreshResponse,
  RequestPhoneCodeRequest,
  RequestPhoneCodeResponse,
  SessionClaims,
  SetDisplayNameRequest,
  SignInHostLoginResponse,
  VerifyResendRequest,
  VerifyResendResponse,
  VerifyRequest,
  VerifyResponse,
} from "@ds/schemas";

import type { AuthFlowApiConfig } from "../host-config";
import { leaveHost } from "../sign-in-host/host-history";
import { STOREFRONT_SIGN_OUT_PATH } from "../sign-out-path";

/**
 * The ONE same-origin BFF auth client both storefronts mount (#2027, gate rows
 * 6–8, 18, 20).
 *
 * Every call goes to a RELATIVE path with `credentials: "include"`, so the
 * request rides the CALLING host's own origin and that host's `/v1/:path*`
 * rewrite proxies it to the api. That is the whole point of the same-origin
 * proxy: the `__Host-ds_session` cookie the BFF sets is origin-locked (`__Host-`
 * = no Domain, exact origin), so it is only ever set and sent on the host that
 * minted it, and the access/refresh tokens never reach this client (003 EARS-8).
 * An absolute base URL here would break both halves at once, which is why the
 * host states PATHS (`AuthFlowApiConfig`) and never an origin.
 *
 * Only the three paths that genuinely differ per host are data; every other
 * endpoint of the table below is a package constant, so neither storefront can
 * drift onto its own route for a shared command.
 */

/** The `PUT` behind the inline display-name edit — the same write on both hosts. */
const DISPLAY_NAME_PATH = "/v1/me/display-name";

/** The 003 EARS-27 account self-read — the same read on both hosts. */
const PROFILE_PATH = "/v1/me/profile";

/** The 003 EARS-47/48 phone confirmation of `/account` — the same doors on both hosts. */
const PHONE_PATH = "/v1/me/phone";
const PHONE_CONFIRM_PATH = "/v1/me/phone/confirm";

/**
 * The header the api's bot-protection guard reads FIRST
 * (`apps/api/src/bot-protection/bot-protection.guard.ts`).
 *
 * ONE carrier for both storefronts (row 18): the token rides the header when one
 * exists and the header is ABSENT otherwise — never present-and-empty, which the
 * guard would read as a supplied-but-invalid token. The request body therefore
 * stays exactly the contract schema on every call.
 */
export const BOT_PROTECTION_TOKEN_HEADER = "x-smartcaptcha-token";

/**
 * A non-2xx BFF response — ONE envelope for every auth call of both hosts.
 *
 * The BFF keeps auth failures generic (003 EARS-16), so this carries only the
 * transport status plus the api's own machine-readable `code` when the body
 * carried one. Callers branch on `instanceof AuthError` and route through
 * `@ds/auth-flow/errors`; nothing user-facing reads `message`, which is the api's
 * own English text.
 *
 * `code` is a plain `string` rather than the bot-protection union: the api sends
 * codes this package does not enumerate, and narrowing them away here would make
 * a caller re-read the body to see what the api actually said.
 */
export class AuthError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
  ) {
    super(message);
    this.name = "AuthError";
  }
}

/** Best-effort code/message extraction; never discloses the BFF's internals. */
async function safeError(
  res: Response,
): Promise<{ message: string; code?: string }> {
  try {
    const data = (await res.json()) as { message?: unknown; code?: unknown };
    return {
      message:
        typeof data.message === "string"
          ? data.message
          : `request failed (${res.status})`,
      ...(typeof data.code === "string" ? { code: data.code } : {}),
    };
  } catch {
    // Non-JSON / empty body — fall through to the generic text.
  }
  return { message: `request failed (${res.status})` };
}

/**
 * The sign-in host's success answer (`SignInHostStepResponse`): the URL to
 * leave for, or `null` for every other answer shape.
 */
function hostRedirectOf(answer: unknown): string | null {
  if (typeof answer !== "object" || answer === null) return null;
  const { status, url } = answer as { status?: unknown; url?: unknown };
  return status === "redirect" && typeof url === "string" ? url : null;
}

/**
 * Build the auth client for ONE host from the paths that host states.
 *
 * A factory rather than a module singleton because the register/confirm commands
 * differ per storefront (the Academy posts the 003 routes, the doctor host posts
 * its storefront commands); everything else is identical, so binding the paths
 * once at the host boundary keeps every CALL SITE path-free.
 */
export function createAuthClient(api: AuthFlowApiConfig) {
  const auth = (segment: string): string => `${api.basePath}/${segment}`;

  /**
   * POST a JSON body, returning the parsed token-free body. Throws
   * {@link AuthError} on a non-2xx so callers branch on the error type rather
   * than on transport details.
   */
  async function postJson<TReq, TRes>(
    path: string,
    body: TReq,
    captchaToken?: string,
  ): Promise<TRes> {
    const { formPost } = api;
    const res = await fetch(path, {
      method: "POST",
      // Same-origin, but explicit: the session cookie must ride the request.
      credentials: "include",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        ...(captchaToken
          ? { [BOT_PROTECTION_TOKEN_HEADER]: captchaToken }
          : {}),
      },
      // #3170 — on the sign-in host every POST names its auth request and
      // carries the form-state CSRF token (ADR-0015 §4 req. 3).
      body: JSON.stringify(
        formPost
          ? {
              ...(body as object),
              authRequest: formPost.authRequest,
              csrf: formPost.csrf,
            }
          : body,
      ),
    });
    if (!res.ok) {
      const error = await safeError(res);
      throw new AuthError(res.status, error.message, error.code);
    }
    // Some endpoints (logout/refresh) carry only a status; all are JSON.
    const answer = (await res.json()) as TRes;
    const redirect = formPost ? hostRedirectOf(answer) : null;
    if (redirect) {
      // 003 EARS-5 (amended) — the host's credential step is done: the API
      // finalised the auth request, and the browser leaves for the URL it
      // named as a top-level navigation that REPLACES the host's history
      // entry (`leaveHost`): Back from the returned page is the page before
      // the sign-in, never this spent address. The promise never settles, so
      // no storefront completion of the calling screen runs on this origin.
      leaveHost(redirect);
      return new Promise<TRes>(() => {});
    }
    return answer;
  }

  /**
   * GET a session-scoped read, answering `null` on a 401 instead of throwing so
   * the caller runs the 003 EARS-9 silent-refresh-then-retry dance without
   * try/catch noise. Any other non-2xx is a real failure and throws.
   */
  async function getOrNull<TRes>(path: string): Promise<TRes | null> {
    const res = await fetch(path, {
      method: "GET",
      credentials: "include",
      headers: { accept: "application/json" },
    });
    if (res.status === 401) return null;
    if (!res.ok) {
      const error = await safeError(res);
      throw new AuthError(res.status, error.message, error.code);
    }
    return (await res.json()) as TRes;
  }

  return {
    /**
     * 003 EARS-5 password sign-in. `POST /v1/sign-in-host/login` is `@LoginChallenged()`
     * — a captcha appears only after repeated failures — so the token is
     * optional here and simply absent on an ordinary first attempt (row 20).
     * The host's redirect answer is followed by `postJson`; `otp_sent` (EARS-5
     * amended) reaches the caller, which opens the code step for `identifier`.
     */
    login: (body: LoginRequest, captchaToken?: string) =>
      postJson<LoginRequest, SignInHostLoginResponse>(
        auth("login"),
        body,
        captchaToken,
      ),

    /** 003 EARS-6/7 — issue a one-time sign-in code. `@BotProtected("otp-request")`. */
    requestOtp: (body: OtpRequest, captchaToken?: string) =>
      postJson<OtpRequest, OtpRequestResponse>(
        auth("login/otp/request"),
        body,
        captchaToken,
      ),

    /**
     * 003 EARS-44 — redeem a Congress hand-off reference: a live one sends the
     * account's code and names the address; every refused one answers
     * `handoff_refused`. No captcha (passed on the sign-up form); an EARS-13
     * limit throws the generic 429 like any code request.
     */
    redeemLoginHandoff: (body?: LoginHandoffRequest) =>
      postJson<Partial<LoginHandoffRequest>, LoginHandoffResponse>(
        auth("login/otp/handoff"),
        // #3170 — on the sign-in host the reference is held server-side (the
        // spent entry intent); the body never names one there.
        api.formPost ? {} : (body ?? {}),
      ),

    /** 003 EARS-6/7 — exchange the one-time code for a session on this origin. */
    loginWithOtp: (body: OtpVerify) =>
      postJson<OtpVerify, LoginResponse>(auth("login/otp"), body),

    /** 003 EARS-11 — initiate recovery. `@BotProtected("password-reset")`. */
    requestPasswordReset: (body: PasswordResetRequest, captchaToken?: string) =>
      postJson<PasswordResetRequest, PasswordResetResponse>(
        auth("password/reset"),
        body,
        captchaToken,
      ),

    /** 003 EARS-12 — complete recovery with the emailed code and a new password. */
    completePasswordReset: (body: PasswordResetCompleteRequest) =>
      postJson<PasswordResetCompleteRequest, PasswordResetCompleteResponse>(
        auth("password/reset/complete"),
        body,
      ),

    /**
     * The host's registration command (003 EARS-1 on the Academy, 021 EARS-19
     * on the doctor storefront). Generic in the body/answer because the two
     * commands carry different contracts; the ROUTE is `api.registerPath` and
     * the bot-protection rule is the shared one.
     */
    register: <TReq, TRes>(body: TReq, captchaToken?: string) =>
      postJson<TReq, TRes>(api.registerPath, body, captchaToken),

    /**
     * 003 EARS-41/23 — submit the code of the step after the registration
     * form, with the in-tab `registration` values when they are still held;
     * the answer sets the session itself. The ROUTE is `api.verifyPath`: the
     * Academy's `/v1/sign-in-host/verify` or the doctor's `/v1/sign-in-host/storefront/doctor/verify`, each
     * with its own `registration` contract. Deliberately takes NO token (row
     * 20): the code submit is not a bot-protected route.
     */
    verify: (body: VerifyRequest | DoctorVerifyRequest) =>
      postJson<VerifyRequest | DoctorVerifyRequest, VerifyResponse>(
        api.verifyPath,
        body,
      ),

    /** 003 EARS-25 — re-issue the registration code. `@BotProtected("verify-resend")`. */
    resendVerification: (body: VerifyResendRequest, captchaToken?: string) =>
      postJson<VerifyResendRequest, VerifyResendResponse>(
        auth("verify/resend"),
        body,
        captchaToken,
      ),

    /**
     * 003 EARS-10 (amended) — sign out through the storefront's own route,
     * which ends the shared session on both storefronts and sets the guest
     * marker on this one (EARS-63 (a)).
     */
    logout: () =>
      postJson<Record<string, never>, LogoutResponse>(
        STOREFRONT_SIGN_OUT_PATH,
        {},
      ),

    /** 003 EARS-9 — rotate the session server-side; the silent-refresh retry. */
    refresh: () =>
      postJson<Record<string, never>, RefreshResponse>(auth("refresh"), {}),

    /** Read the authenticated principal (`sub, roles[], mfa`); `null` on a 401. */
    session: () => getOrNull<SessionClaims>(auth("session")),

    /** 003 EARS-27 — the account-profile self-read behind `/account`. */
    profile: () => getOrNull<MyProfile>(PROFILE_PATH),

    /**
     * 003 EARS-47 — ask for (or re-send) the confirmation code to the typed
     * number. `already_confirmed` is the no-op success for the account's own
     * confirmed number; a number confirmed elsewhere answers `code_sent` too
     * (EARS-51), so the response never discloses it.
     */
    requestPhoneCode: (body: RequestPhoneCodeRequest) =>
      postJson<RequestPhoneCodeRequest, RequestPhoneCodeResponse>(
        PHONE_PATH,
        body,
      ),

    /** 003 EARS-48 — submit the SMS code; resolves the now-confirmed phone. */
    confirmPhone: (body: ConfirmPhoneRequest) =>
      postJson<ConfirmPhoneRequest, ConfirmPhoneResponse>(
        PHONE_CONFIRM_PATH,
        body,
      ),

    /** 006 EARS-14 — persist the display name through the one existing write. */
    async setDisplayName(body: SetDisplayNameRequest): Promise<MyDisplayName> {
      const res = await fetch(DISPLAY_NAME_PATH, {
        method: "PUT",
        credentials: "include",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const error = await safeError(res);
        throw new AuthError(res.status, error.message, error.code);
      }
      return (await res.json()) as MyDisplayName;
    },
  };
}

/** The bound surface one host mounts — a screen wires ONE object, a test swaps ONE seam. */
export type AuthClient = ReturnType<typeof createAuthClient>;
