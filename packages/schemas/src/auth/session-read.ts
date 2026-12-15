import type { SessionClaims } from "./auth.schema.js";

/**
 * The session read both sides of the storefront auth state make: the server's
 * `fetchSessionClaims` (`@ds/auth-flow/server`, against the api base) and the
 * browser's `readBrowserSession` below (same-origin through the storefront's
 * `/v1/*` proxy). One constant, so the reads cannot drift apart.
 */
export const AUTH_SESSION_PATH = "/v1/auth/session";

/** The part of `fetch` the read needs: this package is typed without the DOM. */
export type SessionFetch = (
  url: string,
  init: {
    credentials: "include";
    cache: "no-store";
    headers: Record<string, string>;
  },
) => Promise<{ status: number; json: () => Promise<unknown> }>;

export interface BrowserSession {
  status: number;
  /** The claims of a 200 answer; null on any other status. */
  claims: SessionClaims | null;
}

let inFlight: Promise<BrowserSession> | null = null;

/**
 * The browser's own session read. Its callers on one page — the shell's 003
 * EARS-73 return re-check (`@ds/storefront-shell`) and the lesson podcast
 * (`@ds/learning`, 024 EARS-16) — share the read that is in flight, so a
 * return to the tab makes one request. Rejects on a transport failure.
 */
export function readBrowserSession(
  doFetch: SessionFetch,
): Promise<BrowserSession> {
  inFlight ??= doFetch(AUTH_SESSION_PATH, {
    credentials: "include",
    cache: "no-store",
    headers: { accept: "application/json" },
  })
    .then(async (res) => ({
      status: res.status,
      claims:
        res.status === 200
          ? ((await res.json().catch(() => null)) as SessionClaims | null)
          : null,
    }))
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}
