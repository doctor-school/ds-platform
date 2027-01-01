import {
  KinescopeIngestSchema,
  TYPED_STREAM_PROVIDERS,
  type EventAdminDetail,
  type KinescopeBroadcast,
  type KinescopeBroadcastRead,
  type KinescopeIngest,
  type StreamProvider,
} from "@ds/schemas";
import { adminCsrfHeaders } from "@/lib/admin-auth";

// 007 EARS-29…EARS-34 (007 design, «The stream card») — what the card shows of the
// event's Kinescope broadcast.

/** How often a card waiting for a broadcast reads its record again. */
export const KINESCOPE_REFRESH_MS = 5_000;

export function kinescopeBroadcastUrl(eventId: string, command = ""): string {
  return `/v1/admin/events/${eventId}/kinescope-broadcast${command}`;
}

export type KinescopeBlock =
  | "none"
  | "creating"
  | "unknown"
  | "failed"
  | "ready"
  | "ready-other"
  | "finished";

export function kinescopeBlock(
  broadcast: KinescopeBroadcast | null,
  streamIsKinescope: boolean,
): KinescopeBlock {
  switch (broadcast?.state) {
    case undefined:
      return "none";
    case "creating":
      return broadcast?.outcomeUnknown ? "unknown" : "creating";
    case "failed":
      return "failed";
    case "ready":
      return streamIsKinescope ? "ready" : "ready-other";
    case "finishing":
    case "finished":
      return "finished";
  }
}

/** Only a creation has an outcome to wait for; the sweep may bring it. */
export function kinescopeRefetchInterval(
  read: KinescopeBroadcastRead | undefined,
): number | false {
  return read?.broadcast?.state === "creating" ? KINESCOPE_REFRESH_MS : false;
}

/**
 * EARS-25, EARS-29 — may `after` be the event with the one write a broadcast makes when
 * it is ready: the stream of a `draft` or `published` event becomes Kinescope? Every
 * write is one version, so a longer step may hide somebody else's.
 */
export function isStreamOfBroadcast(
  before: EventAdminDetail,
  after: EventAdminDetail,
): boolean {
  return (
    after.version === before.version + 1 &&
    after.state === before.state &&
    (after.state === "draft" || after.state === "published") &&
    before.streamConfig?.provider !== "kinescope" &&
    after.streamConfig?.provider === "kinescope"
  );
}

/** The choices of the card (EARS-34). A stream that is Kinescope stays named. */
export function offeredProviders(
  available: boolean,
  current: StreamProvider | undefined,
): StreamProvider[] {
  return available || current === "kinescope"
    ? [...TYPED_STREAM_PROVIDERS, "kinescope"]
    : [...TYPED_STREAM_PROVIDERS];
}

export type StreamIngestAnswer =
  | { kind: "shown"; ingest: KinescopeIngest }
  | { kind: "unavailable" }
  | { kind: "refused" };

/**
 * EARS-31 — the server and the stream key, a secret: a plain `fetch`, because a
 * Refine mutation would keep the answer in its cache, and a failure is told by its
 * status alone, so no error ever holds a body.
 */
export async function readStreamIngest(
  eventId: string,
): Promise<StreamIngestAnswer> {
  try {
    const res = await fetch(kinescopeBroadcastUrl(eventId, "/ingest"), {
      method: "POST",
      credentials: "include",
      cache: "no-store",
      headers: { accept: "application/json", ...adminCsrfHeaders() },
    });
    if (!res.ok) return { kind: res.status >= 500 ? "unavailable" : "refused" };
    const parsed = KinescopeIngestSchema.safeParse(await res.json());
    return parsed.success
      ? { kind: "shown", ingest: parsed.data }
      : { kind: "unavailable" };
  } catch {
    return { kind: "unavailable" };
  }
}
