import {
  type EventPartners,
  forwardedHeaders,
  type ForwardedSession,
  type PublicPartner,
} from "@ds/schemas";

const API_BASE = (
  process.env.API_PROXY_TARGET ?? "http://localhost:3000"
).replace(/\/$/, "");

/**
 * 020 EARS-17 (#4985) — the event's partners, read on the calling user's behalf
 * from the authenticated `GET /v1/events/:idOrSlug/partners`.
 *
 * A guest never sees them, so they are a second read beside the public
 * projection, as the playable source is (`event-playback.ts`): with no session
 * cookie no request is made, and a 401 (an expired or foreign session) names
 * nobody. Per-user ⇒ `no-store`.
 *
 * `null` means «nothing to name», and the page renders no plate. That covers a
 * failed read too — an unreachable api or a malformed body must not cost the
 * reader the event page.
 */
export async function fetchEventPartners(
  idOrSlug: string,
  session: ForwardedSession,
): Promise<PublicPartner[] | null> {
  if (!session.cookie) return null;
  try {
    const res = await fetch(
      `${API_BASE}/v1/events/${encodeURIComponent(idOrSlug)}/partners`,
      { headers: forwardedHeaders(session), cache: "no-store" },
    );
    if (!res.ok) return null;
    const body = (await res.json()) as Partial<EventPartners> | null;
    return Array.isArray(body?.partners) ? body.partners : null;
  } catch {
    return null;
  }
}
