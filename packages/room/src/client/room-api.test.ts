import { describe, expect, it, vi } from "vitest";

import {
  createBrowserRoomApi,
  provesRoomClosed,
  RoomApiError,
} from "./room-api";

/**
 * 006 D6a — `createBrowserRoomApi` is the single home of every browser call the
 * room makes, and it is genuinely new code, so it gets its own contract suite.
 *
 * A wrong path, verb, or a missing `credentials: "include"` here is invisible to
 * every other gate: the app-level rewrite-parity tests assert the HOST rewrite, not
 * the CALLER's URL, and the moved model suites never touch the network. The four
 * endpoints must stay RELATIVE — the `__Host-ds_session` cookie is locked to the
 * origin that set it, so each storefront proxies `/v1/*` under its own origin and a
 * parameterised base would be wrong on at least one host.
 */

const GRANT = {
  eventId: "3f2504e0-4f89-41d3-9a0c-0305e82c3301",
  heartbeatIntervalSeconds: 60,
  liveAt: "2026-07-17T16:03:00.000Z",
  presenceCount: 1,
  stream: null,
  streamVersion: 0,
  chat: {
    url: "ws://stand.example/connection/websocket",
    token: "fresh-token-from-the-gate",
    channel: "room:event:3f2504e0-4f89-41d3-9a0c-0305e82c3301",
    staffChannel: null,
    selfTag: "A1B2C3D4",
  },
};

const POLL_ID = "11111111-1111-4111-8111-111111111111";
const OPTION_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const VOTE = {
  pollId: POLL_ID,
  optionIds: [OPTION_ID],
  key: "99999999-9999-4999-8999-999999999999",
};

function fetchDouble(status: number, body?: unknown): ReturnType<typeof vi.fn> {
  return vi.fn().mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
  });
}

function api(fetchImpl: ReturnType<typeof vi.fn>) {
  return createBrowserRoomApi({
    slug: "seed-005-live",
    fetchImpl: fetchImpl as unknown as typeof fetch,
  });
}

function callAt(
  fetchImpl: ReturnType<typeof vi.fn>,
  index: number,
): [string, RequestInit] {
  return fetchImpl.mock.calls[index] as [string, RequestInit];
}

describe("006 createBrowserRoomApi — the room's browser transport", () => {
  it("006 EARS-3: a chat post goes to POST /v1/events/:slug/chat with the session cookie", async () => {
    const fetchImpl = fetchDouble(201, {});
    await api(fetchImpl).postChatMessage("Здравствуйте!");
    const [url, init] = callAt(fetchImpl, 0);
    expect(url).toBe("/v1/events/seed-005-live/chat");
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("include");
    expect(init.body).toBe(JSON.stringify({ text: "Здравствуйте!" }));
    expect(init.headers).toMatchObject({ "content-type": "application/json" });
  });

  it("006 EARS-22: the room is read again by GET /v1/events/:slug/room, never as a heartbeat", async () => {
    const fetchImpl = fetchDouble(200, GRANT);
    expect(await api(fetchImpl).readRoom()).toEqual(GRANT);
    const [url, init] = callAt(fetchImpl, 0);
    expect(url).toBe("/v1/events/seed-005-live/room");
    expect(init.method ?? "GET").toBe("GET");
    expect(init.credentials).toBe("include");
    expect(init.cache).toBe("no-store");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("006 EARS-22: a refused read of the room carries the state the server named", async () => {
    const fetchImpl = fetchDouble(409, { state: "ended" });
    const refused = await api(fetchImpl)
      .readRoom()
      .catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(RoomApiError);
    expect(provesRoomClosed(refused)).toBe(true);
  });

  it("006 EARS-4: a heartbeat goes to POST /v1/events/:slug/heartbeat", async () => {
    const fetchImpl = fetchDouble(200, { presenceCount: 4 });
    await expect(api(fetchImpl).sendHeartbeat()).resolves.toEqual({
      presenceCount: 4,
    });
    const [url, init] = callAt(fetchImpl, 0);
    expect(url).toBe("/v1/events/seed-005-live/heartbeat");
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("include");
    // A beat must survive an unload — it is the signal that keeps the count honest.
    expect(init.keepalive).toBe(true);
  });

  it("006 EARS-2: a chat-token refresh reads GET /v1/events/:slug/room", async () => {
    const fetchImpl = fetchDouble(200, GRANT);
    await expect(api(fetchImpl).refreshChatToken()).resolves.toBe(
      "fresh-token-from-the-gate",
    );
    const [url, init] = callAt(fetchImpl, 0);
    expect(url).toBe("/v1/events/seed-005-live/room");
    // No `method` = GET; the gate re-issues the whole grant, not a weaker token.
    expect(init.method).toBeUndefined();
    expect(init.credentials).toBe("include");
  });

  it("006 EARS-14: a display-name save PUTs /v1/me/display-name", async () => {
    const fetchImpl = fetchDouble(204);
    await api(fetchImpl).setDisplayName("Иван Петров");
    const [url, init] = callAt(fetchImpl, 0);
    // Self-scoped by the session `sub` — never a body user id (EARS-16).
    expect(url).toBe("/v1/me/display-name");
    expect(init.method).toBe("PUT");
    expect(init.credentials).toBe("include");
    expect(init.body).toBe(JSON.stringify({ displayName: "Иван Петров" }));
  });

  it('006: every room call is relative and sends credentials:"include"', async () => {
    const fetchImpl = fetchDouble(200, GRANT);
    const room = api(fetchImpl);
    await room.postChatMessage("привет");
    await room.sendHeartbeat();
    await room.refreshChatToken();
    await room.setDisplayName("Иван");
    await room.readPoll().catch(() => {});
    await room.castPollVote(VOTE);
    expect(fetchImpl).toHaveBeenCalledTimes(6);
    for (const call of fetchImpl.mock.calls as [string, RequestInit][]) {
      const [url, init] = call;
      expect(url.startsWith("/v1/")).toBe(true);
      expect(init.credentials).toBe("include");
    }
  });

  it("006: a non-2xx surfaces the typed error, never a resolved promise", async () => {
    const room = api(fetchDouble(500));
    await expect(room.postChatMessage("x")).rejects.toBeInstanceOf(
      RoomApiError,
    );
    await expect(room.sendHeartbeat()).rejects.toBeInstanceOf(RoomApiError);
    // The gate-refusal / transient split for the token refresh is the centrifuge
    // `getToken` contract, pinned in room-chat-token.test.ts; here we only pin that
    // a non-2xx never resolves.
    await expect(api(fetchDouble(403)).refreshChatToken()).rejects.toThrow();
    await expect(
      api(fetchDouble(400)).setDisplayName("x"),
    ).rejects.toMatchObject({
      status: 400,
    });
  });

  // 006 EARS-7 (#1238) — the room learns the event ended from the refusal BODY,
  // never from the clock (design §6). `POST /v1/events/:slug/heartbeat` answers
  // 409 `{ message, state }` once the event leaves `live`, so the transport must
  // carry that `state` onto the typed error; a status alone cannot distinguish an
  // ended room from any other conflict.
  it("006 EARS-7: a 409 refusal carries the lifecycle state onto RoomApiError", async () => {
    const fetchImpl = fetchDouble(409, {
      message: "event is not live",
      state: "ended",
    });
    await expect(api(fetchImpl).sendHeartbeat()).rejects.toMatchObject({
      status: 409,
      state: "ended",
    });
  });

  it("006 EARS-7: a refusal with no readable state leaves it undefined, never guessed", async () => {
    await expect(
      api(fetchDouble(409, {})).sendHeartbeat(),
    ).rejects.toMatchObject({
      status: 409,
      state: undefined,
    });
    await expect(
      api(fetchDouble(403, null)).sendHeartbeat(),
    ).rejects.toMatchObject({
      status: 403,
      state: undefined,
    });
    const unparsable = vi.fn().mockResolvedValue({
      ok: false,
      status: 409,
      json: () => Promise.reject(new SyntaxError("not json")),
    });
    await expect(api(unparsable).sendHeartbeat()).rejects.toMatchObject({
      status: 409,
      state: undefined,
    });
  });
});

describe("052 createBrowserRoomApi — the poll", () => {
  const results = {
    asOf: "2026-12-25T10:00:00.000Z",
    percents: [{ optionId: OPTION_ID, percent: 100 }],
    voters: null,
  };
  const current = {
    version: 1,
    serverNow: "2026-12-25T10:00:00.000Z",
    poll: null,
    ownVote: null,
    results: null,
  };

  it("052 EARS-5: the read is GET /v1/events/:slug/poll, checked against the contract", async () => {
    const fetchImpl = fetchDouble(200, current);
    await expect(api(fetchImpl).readPoll()).resolves.toEqual(current);
    const [url, init] = callAt(fetchImpl, 0);
    expect(url).toBe("/v1/events/seed-005-live/poll");
    expect(init.method).toBeUndefined();
    // A read that hangs would keep the room waiting for good.
    expect(init.signal).toBeInstanceOf(AbortSignal);
    await expect(api(fetchDouble(200, {})).readPoll()).rejects.toThrow();
  });

  it("052 EARS-5: a read refused after the end of the event carries its state", async () => {
    const refused = api(fetchDouble(409, { message: "x", state: "ended" }));
    const error: unknown = await refused.readPoll().catch((e: unknown) => e);
    expect(error).toMatchObject({ status: 409, state: "ended" });
    expect(provesRoomClosed(error)).toBe(true);
    for (const [status, body] of [
      [409, { state: "live" }],
      [403, {}],
      [500, {}],
    ] as const) {
      const other: unknown = await api(fetchDouble(status, body))
        .readPoll()
        .catch((e: unknown) => e);
      expect(provesRoomClosed(other)).toBe(false);
    }
  });

  it("052 EARS-6: a vote is POST …/polls/:pollId/vote with the caller's key", async () => {
    const ack = { ownVote: { optionIds: [OPTION_ID] }, results };
    const fetchImpl = fetchDouble(200, ack);
    await expect(api(fetchImpl).castPollVote(VOTE)).resolves.toEqual({
      kind: "accepted",
      ...ack,
    });
    const [url, init] = callAt(fetchImpl, 0);
    expect(url).toBe(`/v1/events/seed-005-live/polls/${POLL_ID}/vote`);
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({ "idempotency-key": VOTE.key });
    expect(init.body).toBe(JSON.stringify({ optionIds: [OPTION_ID] }));
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("052 EARS-6: another choice refused brings the stored vote, a closed poll its own outcome", async () => {
    const stored = { ownVote: { optionIds: [OTHER_ID] }, results };
    await expect(
      api(
        fetchDouble(409, { code: "already-voted", message: "x", ...stored }),
      ).castPollVote(VOTE),
    ).resolves.toEqual({ kind: "already-voted", ...stored });
    await expect(
      api(fetchDouble(409, { code: "poll-closed", message: "x" })).castPollVote(
        VOTE,
      ),
    ).resolves.toEqual({ kind: "poll-closed" });
  });

  it.each<[string, number, unknown]>([
    ["a 500", 500, {}],
    ["a 503 that is not JSON", 503, new SyntaxError("not json")],
    [
      "a request in progress",
      409,
      { code: "IDEMPOTENCY_REQUEST_IN_PROGRESS", message: "x" },
    ],
    ["a refusal of the gate", 401, { message: "x" }],
    ["a lost registration", 403, { message: "x" }],
    ["too many requests", 429, { message: "x" }],
    ["an invalid choice", 400, { code: "invalid-choice", message: "x" }],
    ["a 200 with another body", 200, {}],
    [
      "an already-voted without the vote",
      409,
      { code: "already-voted", message: "x" },
    ],
    [
      "a poll-closed from a failing server",
      502,
      { code: "poll-closed", message: "x" },
    ],
  ])(
    "052 EARS-6: %s does not confirm the vote and does not refuse it",
    async (_name, status, body) => {
      const fetchImpl = vi.fn().mockResolvedValue({
        ok: status < 300,
        status,
        json: () =>
          body instanceof Error ? Promise.reject(body) : Promise.resolve(body),
      });
      await expect(api(fetchImpl).castPollVote(VOTE)).resolves.toEqual({
        kind: "unconfirmed",
      });
    },
  );

  it("052 EARS-6: a vote without an answer is not confirmed", async () => {
    const fetchImpl = vi
      .fn()
      .mockRejectedValue(new TypeError("Failed to fetch"));
    await expect(api(fetchImpl).castPollVote(VOTE)).resolves.toEqual({
      kind: "unconfirmed",
    });
  });
});
