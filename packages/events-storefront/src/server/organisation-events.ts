import { type ForwardedSession, forwardedHeaders } from "@ds/schemas";

import { adaptExpertBroadcasts } from "../adapters";
import type { ExpertBroadcastsPage } from "../model/expert-broadcasts";
import type { BlockRead } from "../model/feed";
import { EVENT_PAGE_READ_TIMEOUT_MS } from "./public-events";

const API_BASE = (
  process.env.API_PROXY_TARGET ?? "http://localhost:3000"
).replace(/\/$/, "");

/** `guest` — the read refused the session: the visitor counts as a guest (EARS-29). */
export type OrganisationEventsRead = BlockRead<ExpertBroadcastsPage> | "guest";

/**
 * 032 EARS-30 — the events of one organisation for a signed-in visitor, in the
 * shape of an expert's broadcasts; `limit` is the shown extent of the past ones.
 * The page waits for this read, so one without an answer within the read limit
 * counts as failed.
 */
export async function fetchOrganisationEvents(
  slug: string,
  limit: number,
  session: ForwardedSession,
): Promise<OrganisationEventsRead> {
  try {
    const res = await fetch(
      `${API_BASE}/v1/organisations/${encodeURIComponent(slug)}/events?limit=${limit}`,
      {
        headers: forwardedHeaders(session),
        cache: "no-store",
        signal: AbortSignal.timeout(EVENT_PAGE_READ_TIMEOUT_MS),
      },
    );
    if (res.status === 401 || res.status === 403) return "guest";
    if (!res.ok) return { ok: false };
    return { ok: true, value: adaptExpertBroadcasts(await res.json()) };
  } catch {
    return { ok: false };
  }
}
