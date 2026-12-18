import { Logger } from "@nestjs/common";
import type { FetchLike } from "../auth/idp/zitadel.idp.js";

/** The outside calls that carry a limit of ours; the `dep` field of the log line. */
export type OutsideDependency = "idp" | "captcha";

export interface BoundedFetchOptions {
  readonly dependency: OutsideDependency;
  readonly limitMs: number;
  /** The error the caller gets once the limit has passed. */
  readonly onDeadline: (step: string, limitMs: number) => Error;
}

/** {@link FetchLike} with a limit; the third argument replaces the default one. */
export type BoundedFetch = (
  url: string,
  init: Parameters<FetchLike>[1],
  limitMs?: number,
) => ReturnType<FetchLike>;

/**
 * The path segments our own calls are made of. Any other segment is an id (that
 * of an auth request is visitor input) and is logged as `:id`.
 */
const KNOWN_SEGMENTS = new Set(
  (
    "v1 v2 admin management oauth oidc orgs me users new sessions password " +
    "password_reset email phone resend verify totp otp otp_email otp_sms " +
    "authentication_methods auth_factors auth_requests grants events _search " +
    "authorize token keys validate " +
    "zitadel.authorization.v2.AuthorizationService CreateAuthorization"
  ).split(" "),
);

/** `POST /v2/users/:id/password`: the method and the path without any value. */
export function stepOf(method: string, url: string): string {
  const path = url.replace(/^[a-z]+:\/\/[^/?#]*/i, "").split(/[?#]/)[0] ?? "";
  const named = path
    .split("/")
    .map((s) => (s === "" || KNOWN_SEGMENTS.has(s) ? s : ":id"))
    .join("/");
  return `${method} ${named}`;
}

/** The one log line of a call cut off by its limit (#4883); it holds no value. */
export function deadlineLine(
  dependency: string,
  step: string,
  limitMs: number,
): string {
  return `evt=outside_call.deadline dep=${dependency} step="${step}" limit_ms=${limitMs}`;
}

/**
 * #4883: a `fetch` whose answer, the body included, must arrive within a limit.
 * At the limit the request is aborted, one line names the dependency, the step
 * and the limit, and the caller gets `onDeadline`'s error. A caller's own
 * signal keeps working beside it. A body nobody reads is not waited for.
 */
export function boundedFetch(
  base: FetchLike,
  options: BoundedFetchOptions,
): BoundedFetch {
  const logger = new Logger("OutsideCall");
  return async (url, init, limitMs = options.limitMs) => {
    const endsAt = Date.now() + limitMs;
    const controller = new AbortController();
    const signal = init.signal
      ? AbortSignal.any([init.signal, controller.signal])
      : controller.signal;

    const within = async <T>(work: Promise<T>): Promise<T> => {
      let timer: NodeJS.Timeout | undefined;
      const limit = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => {
            const step = stepOf(init.method, url);
            logger.warn(deadlineLine(options.dependency, step, limitMs));
            // Settled before the abort, so the caller gets this error, not the
            // abort's own.
            reject(options.onDeadline(step, limitMs));
            controller.abort();
          },
          Math.max(0, endsAt - Date.now()),
        );
      });
      try {
        return await Promise.race([work, limit]);
      } finally {
        clearTimeout(timer);
      }
    };

    const res = await within(base(url, { ...init, signal }));
    return {
      ok: res.ok,
      status: res.status,
      ...(res.headers ? { headers: res.headers } : {}),
      json: () => within(res.json()),
    };
  };
}
