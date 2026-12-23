import { headers } from "next/headers";
import { resolveServerAuth } from "@ds/auth-flow/server";
import { type ForwardedSession, forwardedSessionFrom } from "@ds/schemas";

/**
 * 032 EARS-29 — the session of this request once it is confirmed, or `null` for
 * a guest: no cookie, an ended session, or one that cannot be confirmed. The page
 * and every «Повторить» of a signed-in section ask it before their read, because
 * a read that merely fails says nothing about the session.
 */
export async function confirmedSession(): Promise<ForwardedSession | null> {
  const requestHeaders = await headers();
  const auth = await resolveServerAuth(requestHeaders);
  return auth.status === "guest" ? null : forwardedSessionFrom(requestHeaders);
}
