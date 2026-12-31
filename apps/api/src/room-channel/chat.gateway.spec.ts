import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  RoomChatMessage,
  RoomPollResultsMessage,
  RoomPollStateMessage,
} from "@ds/schemas";
import { CentrifugoChatGateway, type RoomChatConfig } from "./chat.gateway.js";

/**
 * 006 EARS-19 — the server-enforced realtime boundary of the presence count
 * (design amendment 2026-10-28). The audience picks the Centrifugo channel the
 * count is published to — the shared room channel when the event shows the count
 * to viewers, the staff-only channel when it hides it — and every count
 * publication carries `skip_history`, because the `room` namespace allows client
 * history reads and a hidden count must never be stored where a viewer's
 * connection could read it back. This pins the real HTTP publish body against a
 * stubbed `fetch` — no Centrifugo.
 */

const EVENT = "6f9b2f1e-8f1a-4b7e-9c3d-2a1b3c4d5e6f";

const CONFIG: RoomChatConfig = {
  wsUrl: "ws://centrifugo.test/connection/websocket",
  apiBase: "http://centrifugo.test",
  apiKey: "test-api-key",
  hmacSecret: "test-hmac-secret",
  tokenTtlSeconds: 600,
};

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(
    new Response(JSON.stringify({ result: {} }), { status: 200 }),
  );
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** The single publish request the gateway sent: URL, headers and parsed body. */
function sentPublish(): {
  url: string;
  init: RequestInit;
  body: Record<string, unknown>;
} {
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
  return {
    url,
    init,
    body: JSON.parse(init.body as string) as Record<string, unknown>,
  };
}

describe("CentrifugoChatGateway.publishPresenceCount (006 EARS-19)", () => {
  it("006 EARS-19: publishes the count to the shared room channel with skip_history when the event shows it", async () => {
    const gateway = new CentrifugoChatGateway(CONFIG);

    await gateway.publishPresenceCount(EVENT, 7, "everyone");

    const { url, init, body } = sentPublish();
    expect(url).toBe("http://centrifugo.test/api/publish");
    expect(init.method).toBe("POST");
    expect(body.channel).toBe(`room:event:${EVENT}`);
    expect(body.skip_history).toBe(true);
    expect(body.data).toMatchObject({ type: "presence-count", count: 7 });
  });

  it("006 EARS-19: publishes the count to the staff-only channel with skip_history when the event hides it", async () => {
    const gateway = new CentrifugoChatGateway(CONFIG);

    await gateway.publishPresenceCount(EVENT, 3, "staff");

    const { body } = sentPublish();
    expect(body.channel).toBe(`room:staff:${EVENT}`);
    expect(body.channel).not.toBe(`room:event:${EVENT}`);
    expect(body.skip_history).toBe(true);
    expect(body.data).toMatchObject({ type: "presence-count", count: 3 });
  });

  it("006 EARS-19: a chat post still rides the room channel without skip_history", async () => {
    const gateway = new CentrifugoChatGateway(CONFIG);
    const message = {
      id: "m-1",
      text: "Здравствуйте",
    } as unknown as RoomChatMessage;

    await gateway.publish(EVENT, message);

    const { body } = sentPublish();
    expect(body.channel).toBe(`room:event:${EVENT}`);
    expect(body).not.toHaveProperty("skip_history");
  });
});

describe("CentrifugoChatGateway.publishPollState (052 EARS-5)", () => {
  const message: RoomPollStateMessage = {
    type: "poll-state",
    version: 1,
    serverNow: "2026-12-24T10:00:00.000Z",
    poll: {
      id: "0b0e6f5a-6d0e-4a55-9a0a-0f4f5b9f7c11",
      question: "Назначаете статины?",
      kind: "single",
      state: "open",
      options: [],
      openedAt: "2026-12-24T10:00:00.000Z",
      closesAt: null,
      closedAt: null,
      closedBy: null,
    },
    openedBefore: false,
    results: null,
  };

  it("052 EARS-5: goes to the room channel as it is, with skip_history", async () => {
    await new CentrifugoChatGateway(CONFIG).publishPollState(EVENT, message);

    const { body } = sentPublish();
    expect(body).toEqual({
      channel: `room:event:${EVENT}`,
      data: message,
      skip_history: true,
    });
  });

  it("052 EARS-5: a refused publication reaches the caller, who logs it", async () => {
    fetchMock.mockResolvedValue(new Response("", { status: 500 }));
    await expect(
      new CentrifugoChatGateway(CONFIG).publishPollState(EVENT, message),
    ).rejects.toThrow();
  });
});

describe("CentrifugoChatGateway.publishPollResults (052 EARS-9)", () => {
  it("052 EARS-9: goes to the room channel as it is, with skip_history, and does not wait for an answer without end", async () => {
    const message: RoomPollResultsMessage = {
      type: "poll-results",
      pollId: "0b0e6f5a-6d0e-4a55-9a0a-0f4f5b9f7c11",
      results: { asOf: "2026-12-24T10:00:00.000Z", percents: [], voters: null },
    };
    await new CentrifugoChatGateway(CONFIG).publishPollResults(EVENT, message);

    expect(sentPublish().body).toEqual({
      channel: `room:event:${EVENT}`,
      data: message,
      skip_history: true,
    });
    const init = fetchMock.mock.calls[0]![1] as RequestInit;
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });
});

describe("CentrifugoChatGateway.publishStreamChanged (006 EARS-25)", () => {
  it("006 EARS-25: the room channel gets the version alone, with skip_history", async () => {
    await new CentrifugoChatGateway(CONFIG).publishStreamChanged(EVENT, 7);

    const { body } = sentPublish();
    expect(body).toEqual({
      channel: `room:event:${EVENT}`,
      data: { type: "stream-changed", streamVersion: 7 },
      skip_history: true,
    });
  });
});
