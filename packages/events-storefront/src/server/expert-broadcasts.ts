import { adaptExpertBroadcasts } from "../adapters";
import type { ExpertBroadcastsPage } from "../model/expert-broadcasts";
import type { BlockRead } from "../model/feed";
import type { ReadRequest } from "./events-feed";

const API_BASE = (
  process.env.API_PROXY_TARGET ?? "http://localhost:3000"
).replace(/\/$/, "");

/**
 * 031 EARS-3 — the broadcasts of one expert for both audiences; `limit` is the
 * shown extent of the past ones. Any failure is a failed section (EARS-8), never
 * an expert without broadcasts.
 */
export async function fetchExpertBroadcasts(
  slug: string,
  limit: number,
  request: Pick<ReadRequest, "forwardedFor">,
): Promise<BlockRead<ExpertBroadcastsPage>> {
  try {
    const res = await fetch(
      `${API_BASE}/v1/public/experts/${encodeURIComponent(slug)}/broadcasts?limit=${limit}`,
      {
        headers: {
          accept: "application/json",
          ...(request.forwardedFor
            ? { "x-forwarded-for": request.forwardedFor }
            : {}),
        },
        cache: "no-store",
      },
    );
    if (!res.ok) return { ok: false };
    return { ok: true, value: adaptExpertBroadcasts(await res.json()) };
  } catch {
    return { ok: false };
  }
}
