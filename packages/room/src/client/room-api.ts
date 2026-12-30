"use client";

import {
  CurrentEventPollSchema,
  EventPollVoteAckSchema,
  EventPollVoteRefusalSchema,
  IDEMPOTENCY_KEY_HEADER,
  RoomConfigSchema,
  type CurrentEventPoll,
  type RoomConfig,
} from "@ds/schemas";

import type { RoomPollVoteOutcome } from "../model/room-poll-model";
import { fetchFreshChatToken } from "./room-chat-token";
import { setDisplayName as putDisplayName } from "./display-name-client";

/**
 * 006 EARS-2 / EARS-3 / EARS-4 / EARS-14 — the ONE home of every browser call the
 * room makes.
 *
 * Every endpoint is **relative** (`/v1/…`) and sends `credentials: "include"`.
 * That is not an implementation detail to be parameterised away: the session rides
 * the `__Host-ds_session` cookie, and the `__Host-` prefix LOCKS that cookie to the
 * exact origin that set it. Each host serves the BFF under its OWN origin through
 * its own `next.config.ts` rewrite (`/v1/:path*` → the api), so `doctor.school` and
 * `academy.doctor.school` hold SEPARATE sessions and an absolute base would be
 * wrong on at least one of them (ADR-0015 §4). The host-side half of this invariant
 * is asserted per app in `apps/portal/lib/next-config-rewrite.test.ts` and
 * `apps/doctor/lib/next-config-rewrite.test.ts` — it cannot live here, because a
 * `next.config.ts` import would drag `next` into this package.
 *
 * `fetchImpl` exists so the contract is unit-testable against a double; it defaults
 * to the ambient `fetch` and no caller passes it in production.
 */

/** A non-2xx room API response (gate refusal, validation reject, transient). */
export class RoomApiError extends Error {
  constructor(
    readonly status: number,
    endpoint: string,
    /**
     * 006 EARS-7 — the event lifecycle state the SERVER named in its refusal body
     * (`ConflictException({ message, state })`), when it named one. The room may
     * only learn that the broadcast ended from this value: a status alone cannot
     * tell an ended room from any other conflict, and the clock must never be the
     * source (design §6). `undefined` whenever the body is absent, not JSON, or
     * carries no string `state` — never guessed.
     */
    readonly state?: string,
  ) {
    super(`room api ${endpoint} failed (${status})`);
    this.name = "RoomApiError";
  }
}

/**
 * 006 EARS-7 — does this refusal PROVE the event left `live`?
 *
 * Only a 409 whose body names a lifecycle state other than `live` qualifies: that
 * is the exact shape the server's close path answers with
 * (`ConflictException({ message, state })`, pinned by
 * `apps/api/test/room/room-close.e2e-spec.ts`). Everything else — 401 (unknown
 * subject), 403 (not registered), 5xx, a network drop, a proxy error page whose
 * body will not parse — is a diagnostics-only failure. Promoting any of those
 * would paint «Эфир завершён» over a running broadcast on a transient blip, which
 * is strictly worse than the stale-live state this feature removes.
 */
export function provesRoomClosed(error: unknown): boolean {
  return (
    error instanceof RoomApiError &&
    error.status === 409 &&
    error.state !== undefined &&
    error.state !== "live"
  );
}

/** How long a read or a vote waits for an answer: a request that hangs is not one. */
const ANSWER_MS = 15_000;

/**
 * 052 EARS-6 — the answer to a vote. Only the two refusals the design names are
 * refusals of the vote. Any other answer leaves the viewer with the choice and
 * «Повторить»: an earlier attempt with the same key may have been stored.
 */
async function readVoteAnswer(res: Response): Promise<RoomPollVoteOutcome> {
  const body: unknown = await res.json();
  if (res.ok) {
    return { kind: "accepted", ...EventPollVoteAckSchema.parse(body) };
  }
  if (res.status === 409) {
    const { code } = EventPollVoteRefusalSchema.parse(body);
    if (code === "poll-closed") return { kind: code };
    if (code === "already-voted") {
      return { kind: code, ...EventPollVoteAckSchema.parse(body) };
    }
  }
  return { kind: "unconfirmed" };
}

/**
 * Best-effort read of the refusal body's `state`. A refusal is already the
 * unhappy path — an unreadable or unexpected body must degrade to `undefined`,
 * never to a throw that would replace the typed {@link RoomApiError} with a
 * parse error.
 */
async function readRefusalState(res: Response): Promise<string | undefined> {
  try {
    const body: unknown = await res.json();
    const state = (body as { state?: unknown } | null | undefined)?.state;
    return typeof state === "string" ? state : undefined;
  } catch {
    return undefined;
  }
}

export interface BrowserRoomApiOptions {
  readonly slug: string;
  readonly fetchImpl?: typeof fetch;
}

export interface BrowserRoomApi {
  /** EARS-3 — post one chat message to the room. */
  postChatMessage(text: string): Promise<void>;
  /** EARS-22 — the room's grant once more, behind the same gate. Not a beat. */
  readRoom(): Promise<RoomConfig>;
  /** EARS-4 — one presence beat; resolves with the ack body for the caller to parse. */
  sendHeartbeat(): Promise<unknown>;
  /** EARS-2 — a fresh gate-scoped chat connection token (centrifuge `getToken`). */
  refreshChatToken(): Promise<string>;
  /** EARS-14 — persist the doctor's display name (self-scoped by the session). */
  setDisplayName(displayName: string): Promise<void>;
  /** 052 EARS-5 — the current poll as this viewer sees it. */
  readPoll(): Promise<CurrentEventPoll>;
  /**
   * 052 EARS-6 — send a vote; never rejects. A repeat of a vote that was not
   * confirmed passes the same key and the same options.
   */
  castPollVote(vote: {
    pollId: string;
    optionIds: readonly string[];
    key: string;
  }): Promise<RoomPollVoteOutcome>;
}

export function createBrowserRoomApi({
  slug,
  fetchImpl,
}: BrowserRoomApiOptions): BrowserRoomApi {
  const doFetch: typeof fetch = (...args) => (fetchImpl ?? globalThis.fetch)(...args);
  const event = `/v1/events/${encodeURIComponent(slug)}`;

  return {
    async postChatMessage(text: string): Promise<void> {
      const res = await doFetch(`${event}/chat`, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ text }),
      });
      if (!res.ok) throw new RoomApiError(res.status, "chat", await readRefusalState(res));
    },

    async readRoom(): Promise<RoomConfig> {
      const res = await doFetch(`${event}/room`, {
        credentials: "include",
        headers: { accept: "application/json" },
        cache: "no-store",
        signal: AbortSignal.timeout(ANSWER_MS),
      });
      if (!res.ok) throw new RoomApiError(res.status, "room", await readRefusalState(res));
      return RoomConfigSchema.parse(await res.json());
    },

    async sendHeartbeat(): Promise<unknown> {
      const res = await doFetch(`${event}/heartbeat`, {
        method: "POST",
        credentials: "include",
        headers: { accept: "application/json" },
        // A beat is a fire-and-forget signal; keep it alive across an unload.
        keepalive: true,
      });
      if (!res.ok) {
        throw new RoomApiError(res.status, "heartbeat", await readRefusalState(res));
      }
      return (await res.json()) as unknown;
    },

    // Delegated so the centrifuge `getToken` refusal contract (UnauthorizedError on
    // a gate refusal, a plain retryable error on a transient) lives in exactly one
    // place — `./room-chat-token`.
    refreshChatToken: () => fetchFreshChatToken(slug, doFetch),

    // Delegated for the same reason: `DisplayNameError` is the typed non-2xx the
    // prompt already surfaces.
    setDisplayName: (displayName: string) => putDisplayName(displayName, doFetch),

    async readPoll(): Promise<CurrentEventPoll> {
      const res = await doFetch(`${event}/poll`, {
        credentials: "include",
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(ANSWER_MS),
      });
      if (!res.ok) throw new RoomApiError(res.status, "poll", await readRefusalState(res));
      return CurrentEventPollSchema.parse(await res.json());
    },

    async castPollVote({ pollId, optionIds, key }): Promise<RoomPollVoteOutcome> {
      try {
        const res = await doFetch(
          `${event}/polls/${encodeURIComponent(pollId)}/vote`,
          {
            method: "POST",
            credentials: "include",
            headers: {
              "content-type": "application/json",
              accept: "application/json",
              [IDEMPOTENCY_KEY_HEADER]: key,
            },
            body: JSON.stringify({ optionIds }),
            signal: AbortSignal.timeout(ANSWER_MS),
          },
        );
        return await readVoteAnswer(res);
      } catch {
        return { kind: "unconfirmed" };
      }
    },
  };
}
