import type {
  CurrentEventPoll,
  EventPollView,
  RoomConfig,
  RoomPollStateMessage,
} from "@ds/schemas";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { roomCopyRu } from "./copy/room-copy-ru";
import { RoomShell } from "./room-shell";

// 052 EARS-5 / 6 / 8 / 10 / 11 — the poll in the mounted room: only the network, the
// live channel and the clock are doubles.

const sdk = vi.hoisted(() => ({
  connections: 0,
  onConnect: () => {},
  handlers: new Map<string, Set<(ctx: unknown) => void>>(),
}));

vi.mock("centrifuge", () => ({
  Centrifuge: class {
    constructor() {
      sdk.connections += 1;
    }
    on(event: string, handler: (ctx: unknown) => void): void {
      const set = sdk.handlers.get(event) ?? new Set();
      sdk.handlers.set(event, set.add(handler));
    }
    removeListener(event: string, handler: (ctx: unknown) => void): void {
      sdk.handlers.get(event)?.delete(handler);
    }
    connect(): void {
      sdk.onConnect();
    }
    disconnect(): void {}
    history(): Promise<{ publications: unknown[] }> {
      return Promise.resolve({ publications: [] });
    }
  },
}));

const copy = roomCopyRu({ brandHome: "На главную" });
const text = copy.poll;
const CHANNEL = "room:event:1";
const NOW = Date.parse("2026-12-25T10:00:00.000Z");
const P1 = "11111111-1111-4111-8111-111111111111";
const P2 = "22222222-2222-4222-8222-222222222222";
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const poll = (state: "open" | "closed"): EventPollView => ({
  id: P1,
  question: "Какой метод вы выбираете?",
  kind: "single",
  state,
  options: [
    { id: A, label: "Открытая пластика" },
    { id: B, label: "Малоинвазивная пластика" },
  ],
  openedAt: "2026-12-25T09:58:00.000Z",
  closesAt: null,
  closedAt: state === "closed" ? "2026-12-25T10:00:00.000Z" : null,
  closedBy: state === "closed" ? "staff" : null,
});
const results = {
  asOf: "2026-12-25T10:00:01.000Z",
  percents: [
    { optionId: A, percent: 40 },
    { optionId: B, percent: 60 },
  ],
  voters: 10,
};
const NO_POLL: CurrentEventPoll = {
  version: 0,
  serverNow: new Date(NOW).toISOString(),
  poll: null,
  ownVote: null,
  results: null,
};
const OPEN = { ...NO_POLL, version: 1, poll: poll("open") };
const CLOSED = { ...NO_POLL, version: 2, poll: poll("closed"), results };

const news = (
  version: number,
  state: "open" | "closed",
  openedBefore = state === "closed",
): RoomPollStateMessage => ({
  type: "poll-state",
  version,
  serverNow: new Date(NOW).toISOString(),
  poll: poll(state),
  openedBefore,
  results: state === "closed" ? results : null,
});

type Answer = { status: number; body: unknown } | "no answer";
const ok = (body: unknown): Answer => ({ status: 200, body });

/** What the server answers now; a test changes it as the event goes on. */
let server: { poll: Answer; vote: Answer; heartbeat: Answer };
let calls: { url: string; init: RequestInit }[];
const sent = (part: string) => calls.filter(({ url }) => url.endsWith(part));
const reads = () => sent("/poll").length;

const config = {
  presenceCount: 3,
  liveAt: null,
  heartbeatIntervalSeconds: 600,
  stream: { provider: "vk", embedRef: "abc123" },
  streamVersion: 0,
  chat: {
    url: "wss://rt.example/connection/websocket",
    token: "token",
    channel: CHANNEL,
    staffChannel: null,
    selfTag: "A1",
  },
} as unknown as RoomConfig;

/** Moves the clock and lets the answers of the network land. */
const pass = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));

async function enter(over: Partial<RoomConfig> = {}) {
  const view = render(
    <RoomShell
      slug="hsn"
      config={{ ...config, ...over }}
      context={{ school: "Школа", title: "Эфир", speakers: "Иван Петров" }}
      startsAt="2026-12-25T09:50:00.000Z"
      startTime="12:50 МСК"
      renderedAt="2026-12-25T10:00:00.000Z"
      displayName="Иван Петров"
      copy={copy}
      routes={{ brandHome: "/", eventPage: "/e", accountEvents: "/a" }}
    />,
  );
  await pass();
  return view;
}

/** Enters with the live channel up, and forgets the reads of the entry. */
async function enterLive(over?: Partial<RoomConfig>) {
  const view = await enter(over);
  await goLive();
  calls = [];
  return view;
}

const emit = (event: string, ctx: unknown) => {
  for (const handler of sdk.handlers.get(event) ?? []) handler(ctx);
};
const publish = (data: unknown) =>
  act(() => emit("publication", { channel: CHANNEL, data }));

/** The answer to a connection: the SDK tells of the socket, then of each channel. */
const connectionAnswered = (channel = CHANNEL) => {
  emit("connected", {});
  emit("subscribed", { channel });
};
async function goLive(channel?: string): Promise<void> {
  act(() => connectionAnswered(channel));
  await pass();
}

function showTab(hidden: boolean): void {
  Object.defineProperty(document, "hidden", {
    configurable: true,
    value: hidden,
  });
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
}

const tab = () =>
  screen.queryByRole("button", { name: new RegExp(`^${text.tab}(,|$)`, "u") });
const openTab = () => fireEvent.click(tab()!);
const chatTab = () =>
  fireEvent.click(screen.getByRole("button", { name: copy.chatTab }));
const block = () => screen.getByTestId("room-poll");
const button = (name: string) => screen.getByRole("button", { name });
const option = (name: RegExp) => screen.getByRole("radio", { name });
const announcer = (container: HTMLElement) =>
  container.querySelector("p[role=status].sr-only");

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  // The longest of every random delay.
  vi.spyOn(Math, "random").mockReturnValue(1);
  sdk.connections = 0;
  sdk.onConnect = () => {};
  sdk.handlers.clear();
  calls = [];
  server = { poll: ok(NO_POLL), vote: "no answer", heartbeat: ok({}) };
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      calls.push({ url, init });
      const answer = url.endsWith("/poll")
        ? server.poll
        : url.endsWith("/vote")
          ? server.vote
          : url.endsWith("/heartbeat")
            ? server.heartbeat
            : ok({});
      if (answer === "no answer") throw new TypeError("Failed to fetch");
      return {
        ok: answer.status < 300,
        status: answer.status,
        json: async () => answer.body,
      } as unknown as Response;
    }),
  );
});

afterEach(() => {
  Reflect.deleteProperty(document, "hidden");
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("052 the room without a poll", () => {
  it("052 EARS-5: no poll, no tab and no line — the region that will speak is there", async () => {
    const { container } = await enter();
    expect(reads()).toBe(1);
    expect(tab()).toBeNull();
    expect(screen.queryByTestId("room-poll-notice")).toBeNull();
    expect(announcer(container)).toHaveTextContent("");
  });

  it("052 EARS-10: a failed read leaves the player and the chat as they are", async () => {
    server.poll = { status: 500, body: {} };
    const { container } = await enter();
    expect(tab()).toBeNull();
    expect(container.querySelector("iframe")).not.toBeNull();
    expect(screen.getByLabelText(copy.composerPlaceholder)).toBeEnabled();
  });
});

describe("052 the news of a poll", () => {
  it("052 EARS-5: a late viewer finds the open poll on entry", async () => {
    server.poll = ok(OPEN);
    await enter();
    expect(screen.getByTestId("room-poll-notice")).toBeInTheDocument();
    openTab();
    expect(block()).toHaveTextContent("Какой метод вы выбираете?");
  });

  it("052 EARS-5: a first opening comes with its message, and no room reads", async () => {
    await enter();
    await goLive();
    publish(news(1, "open"));
    expect(tab()).not.toBeNull();
    openTab();
    expect(option(/Открытая/)).toBeEnabled();
    await pass(60_000);
    expect(reads()).toBe(2);
  });

  it("052 EARS-10: the room reads again when the viewer returns to it", async () => {
    await enter();
    showTab(true);
    await pass(1_000);
    expect(reads()).toBe(1);
    server.poll = ok(OPEN);
    showTab(false);
    await pass();
    expect(reads()).toBe(2);
    expect(tab()).not.toBeNull();
  });

  it("052 EARS-10: opened again, the own vote is read within 3 seconds, and the form waits for it", async () => {
    server.poll = ok(CLOSED);
    await enter();
    publish(news(3, "open", true));
    openTab();
    expect(block()).toHaveTextContent(text.checking);
    expect(screen.queryByRole("radio")).toBeNull();
    server.poll = ok({ ...OPEN, version: 3 });
    await pass(2_900);
    expect(reads()).toBe(1);
    await pass(100);
    expect(reads()).toBe(2);
    expect(option(/Открытая/)).toBeEnabled();
  });

  it("052 EARS-10: closed, the own vote is read within 10 seconds, and the room does not guess it", async () => {
    server.poll = ok(OPEN);
    await enter();
    await goLive();
    openTab();
    server.poll = ok(CLOSED);
    publish(news(2, "closed"));
    expect(block()).toHaveTextContent("60%");
    await pass(9_900);
    expect(reads()).toBe(2);
    expect(block()).not.toHaveTextContent(text.notVoted);
    await pass(100);
    expect(block()).toHaveTextContent(text.notVoted);
    await pass(60_000);
    expect(reads()).toBe(3);
  });

  it("052 EARS-10: such a read that fails is repeated until it is answered", async () => {
    server.poll = ok(CLOSED);
    await enter();
    await goLive();
    publish(news(3, "open", true));
    openTab();
    server.poll = { status: 503, body: {} };
    await pass(3_000);
    expect(reads()).toBe(3);
    await pass(100);
    expect(reads()).toBe(3);
    await pass(3_000);
    expect(reads()).toBe(4);
    server.poll = ok({ ...OPEN, version: 3 });
    await pass(30_000);
    expect(option(/Открытая/)).toBeEnabled();
    const settled = reads();
    await pass(120_000);
    expect(reads()).toBe(settled);
  });

  it("052 EARS-10: without a live channel the reads alone carry the poll and the vote", async () => {
    server.poll = ok(OPEN);
    await enter({ chat: null });
    expect(sdk.connections).toBe(0);
    openTab();
    fireEvent.click(option(/Малоинвазивная/));
    server.vote = ok({ ownVote: { optionIds: [B] }, results });
    fireEvent.click(button(text.submit));
    await pass();
    expect(block()).toHaveTextContent(text.accepted);
  });
});

describe("052 the entry read and the live channel", () => {
  it("052 EARS-5: a poll closed before the channel is up is shown closed once it is", async () => {
    server.poll = ok(OPEN);
    await enter();
    openTab();
    server.poll = ok(CLOSED);
    await goLive();
    expect(block()).toHaveTextContent(text.closed);
    expect(block()).toHaveTextContent("60%");
    expect(reads()).toBe(2);
  });

  it("052 EARS-5: a poll opened before the channel is up is shown once it is", async () => {
    const { container } = await enter();
    expect(tab()).toBeNull();
    server.poll = ok(OPEN);
    await goLive();
    expect(screen.getByTestId("room-poll-notice")).toBeInTheDocument();
    expect(announcer(container)).toHaveTextContent(
      copy.pollOpened(poll("open").question),
    );
  });

  it("052 EARS-10: the socket and another channel bring no poll news, so they set off no read", async () => {
    await enter();
    act(() => emit("connected", {}));
    await goLive("room:event:1:staff");
    expect(reads()).toBe(1);
    await goLive();
    expect(reads()).toBe(2);
  });

  it("052 EARS-10: an entry read that starts after the subscription is the only one", async () => {
    sdk.onConnect = connectionAnswered;
    server.poll = ok(OPEN);
    await enter();
    await pass(60_000);
    expect(tab()).not.toBeNull();
    expect(reads()).toBe(1);
  });

  it("052 EARS-10: a later subscription sets off no read at once, and the chat keeps its connection", async () => {
    await enter();
    await goLive();
    act(() => emit("connecting", {}));
    await goLive();
    expect(reads()).toBe(2);
    expect(sdk.connections).toBe(1);
  });

  it("052 EARS-10: an entry read answered after the second one brings nothing old back", async () => {
    let answerEntry = (): void => {};
    const network = globalThis.fetch;
    const late = new Promise<void>((go) => (answerEntry = go));
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      const answer = await network(url, init);
      if (url.endsWith("/poll") && reads() === 1) await late;
      return answer;
    });
    server.poll = ok(OPEN);
    await enter();
    expect(tab()).toBeNull();
    server.poll = ok(CLOSED);
    await goLive();
    openTab();
    expect(block()).toHaveTextContent(text.closed);
    answerEntry();
    await pass();
    expect(block()).toHaveTextContent(text.closed);
  });
});

describe("052 EARS-10 when the room reads", () => {
  const random = (value: number) =>
    vi.mocked(Math.random).mockReturnValue(value);
  const results2 = (second: number, percent: number) => ({
    type: "poll-results",
    pollId: P1,
    results: {
      asOf: new Date(NOW + second * 1000).toISOString(),
      percents: [
        { optionId: A, percent: 100 - percent },
        { optionId: B, percent },
      ],
      voters: 20,
    },
  });
  /** Runs `ms` less a moment, then the moment: the read comes in the moment. */
  const readsExactlyAfter = async (ms: number) => {
    const before = reads();
    if (ms > 0) await pass(ms - 1);
    if (ms > 0) expect(reads(), `before ${ms} ms`).toBe(before);
    await pass(1);
    expect(reads(), `after ${ms} ms`).toBe(before + 1);
  };

  it.each([
    [0, 0],
    [0.5, 1_500],
    [1, 3_000],
  ])(
    "052 EARS-10: the live channel is up again: one read after 3 s × %s, and the poll opened meanwhile is there",
    async (share, ms) => {
      await enterLive();
      random(share);
      act(() => emit("connecting", {}));
      server.poll = ok(OPEN);
      act(() => connectionAnswered());
      await readsExactlyAfter(ms);
      expect(tab()).not.toBeNull();
      await pass(60_000);
      expect(reads()).toBe(1);
    },
  );

  it("052 EARS-10: a channel that comes and goes sets off one read, not one for each return", async () => {
    await enterLive();
    for (let n = 0; n < 3; n += 1) {
      act(() => emit("connecting", {}));
      await goLive();
      await pass(500);
    }
    await pass(60_000);
    expect(reads()).toBe(1);
  });

  it.each([
    [0, 0],
    [1, 3_000],
  ])(
    "052 EARS-10: a message that skips a version is shown at once and read after 3 s × %s",
    async (share, ms) => {
      await enterLive();
      random(share);
      server.poll = ok({ ...OPEN, version: 3 });
      publish(news(3, "open"));
      expect(tab()).not.toBeNull();
      await readsExactlyAfter(ms);
      await pass(60_000);
      expect(reads()).toBe(1);
    },
  );

  it("052 EARS-10: a newer version in the heartbeat answer is read within 3 seconds, the version on the screen is not", async () => {
    const answer = (pollVersion: number | null) =>
      ok({
        eventId: P1,
        beatAt: new Date(NOW).toISOString(),
        presenceCount: 5,
        pollVersion,
        streamVersion: 0,
      });
    server.heartbeat = answer(0);
    await enterLive({ heartbeatIntervalSeconds: 60 });
    server.heartbeat = answer(null);
    await pass(60_000);
    expect(reads()).toBe(0);
    server.heartbeat = answer(1);
    server.poll = ok(OPEN);
    await pass(60_000);
    await readsExactlyAfter(3_000);
    expect(tab()).not.toBeNull();
    await pass(180_000);
    expect(reads()).toBe(1);
  });

  it.each([
    [0, 2_000],
    [1, 5_000],
  ])(
    "052 EARS-10: the time ran out and no message came: a read 2 s and 3 s × %s later closes the poll",
    async (share, ms) => {
      const limited = {
        ...poll("open"),
        closesAt: new Date(NOW + 90_000).toISOString(),
      };
      server.poll = ok({ ...OPEN, poll: limited });
      random(share);
      await enterLive();
      openTab();
      server.poll = ok({
        ...CLOSED,
        version: 1,
        poll: { ...limited, state: "closed", closedBy: "deadline" },
      });
      await readsExactlyAfter(90_000 + ms);
      expect(block()).toHaveTextContent(text.closed);
      await pass(60_000);
      expect(reads()).toBe(1);
    },
  );

  it("052 EARS-10: a closing message in time spares that read", async () => {
    server.poll = ok({
      ...OPEN,
      poll: { ...poll("open"), closesAt: new Date(NOW + 5_000).toISOString() },
      ownVote: { optionIds: [B] },
      results,
    });
    await enterLive();
    await pass(5_000);
    publish(news(2, "closed"));
    await pass(60_000);
    expect(reads()).toBe(0);
  });

  it.each([
    [0.5, 15_000],
    [1, 30_000],
  ])(
    "052 EARS-10: without a live channel the room reads every 30 seconds, for the first time after 30 s × %s",
    async (share, first) => {
      random(share);
      await enter({ chat: null });
      expect(reads()).toBe(1);
      await readsExactlyAfter(first);
      await readsExactlyAfter(30_000);
      server.poll = ok(OPEN);
      await readsExactlyAfter(30_000);
      expect(tab()).not.toBeNull();
    },
  );

  it.each(["connecting", "disconnected"])(
    "052 EARS-10: a live channel that is lost (%s) is replaced by a read every 30 seconds until it is back",
    async (event) => {
      await enterLive();
      act(() => emit(event, {}));
      await readsExactlyAfter(30_000);
      await readsExactlyAfter(30_000);
      act(() => connectionAnswered());
      await readsExactlyAfter(3_000);
      await pass(120_000);
      expect(reads()).toBe(3);
    },
  );

  it("052 EARS-10: a read that failed is made again every 30 seconds until one is answered, and nothing else notices", async () => {
    const { container } = await enterLive();
    server.poll = { status: 500, body: {} };
    showTab(true);
    showTab(false);
    await pass();
    calls = [];
    await readsExactlyAfter(30_000);
    server.poll = ok(OPEN);
    await readsExactlyAfter(30_000);
    expect(tab()).not.toBeNull();
    await pass(120_000);
    expect(reads()).toBe(2);
    expect(container.querySelector("iframe")).not.toBeNull();
    expect(screen.getByLabelText(copy.composerPlaceholder)).toBeEnabled();
    expect(screen.queryByTestId("room-chat-reconnecting")).toBeNull();
  });

  it("052 EARS-9: the results change in front of a viewer who voted, older ones do not come back, and nobody is told", async () => {
    server.poll = ok({ ...OPEN, ownVote: { optionIds: [B] }, results });
    const { container } = await enterLive();
    openTab();
    publish(results2(5, 72));
    expect(block()).toHaveTextContent("72%");
    publish(results2(3, 55));
    expect(block()).toHaveTextContent("72%");
    expect(announcer(container)).toHaveTextContent("");
    await pass(60_000);
    expect(reads()).toBe(0);
  });

  it("052 EARS-9: a viewer who has not voted sees no results of an open poll", async () => {
    server.poll = ok(OPEN);
    await enterLive();
    openTab();
    publish(results2(5, 72));
    expect(block()).not.toHaveTextContent("72%");
  });

  it("052 EARS-10: no timer outlives the room", async () => {
    server.poll = ok({
      ...OPEN,
      poll: { ...poll("open"), closesAt: new Date(NOW + 5_000).toISOString() },
    });
    const { unmount } = await enterLive();
    act(() => emit("connecting", {}));
    await goLive();
    publish(news(4, "open", true));
    act(() => emit("connecting", {}));
    unmount();
    await pass(300_000);
    expect(reads()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("052 EARS-7 a vote without an answer", () => {
  const ended: Answer = {
    status: 409,
    body: { message: "not live", state: "ended" },
  };
  const tooLate: Answer = {
    status: 409,
    body: { code: "poll-closed", message: "x" },
  };
  const stored = ok({ ownVote: { optionIds: [B] }, results });
  const votes = () => sent("/vote");
  const keys = () =>
    new Set(
      votes().map(({ init }) =>
        new Headers(init.headers).get("idempotency-key"),
      ),
    );
  const late = () => screen.getByTestId("room-poll-late");

  /** In the room with a vote that nobody has answered; the beat is every 5 s. */
  async function withLostVote() {
    server.poll = ok(OPEN);
    server.vote = "no answer";
    const view = await enterLive({ heartbeatIntervalSeconds: 5 });
    openTab();
    fireEvent.click(option(/Малоинвазивная/));
    fireEvent.click(button(text.submit));
    await pass();
    expect(block()).toHaveTextContent(text.unconfirmed);
    return view;
  }
  async function broadcastEnds() {
    server.heartbeat = ended;
    server.poll = ended;
    await pass(5_000);
    expect(screen.getByTestId("room-player-ended")).toBeInTheDocument();
  }

  it("052 EARS-7: an open poll waits for the viewer, however long", async () => {
    await withLostVote();
    await pass(120_000);
    expect(votes()).toHaveLength(1);
    expect(block()).not.toHaveTextContent(text.accepted);
  });

  it.each<[string, Answer, string]>([
    ["stored", stored, text.accepted],
    ["refused", tooLate, text.notCounted],
    ["not answered", "no answer", text.unconfirmed],
  ])(
    "052 EARS-7: the closing sets off one repeat with the same key; it is %s",
    async (_, answer, words) => {
      const { container } = await withLostVote();
      server.vote = answer;
      server.poll = ok(CLOSED);
      publish(news(2, "closed"));
      await pass();
      expect(block()).toHaveTextContent(text.closed);
      expect(block()).toHaveTextContent(words);
      expect(announcer(container)).toHaveTextContent(words);
      await pass(120_000);
      expect(votes()).toHaveLength(2);
      expect(keys().size).toBe(1);
      if (answer !== "no answer") return;
      server.vote = stored;
      fireEvent.click(button(text.retry));
      await pass();
      expect(block()).toHaveTextContent(text.accepted);
      expect(keys().size).toBe(1);
    },
  );

  it.each<[string, Answer, string]>([
    ["stored", stored, text.accepted],
    ["refused", tooLate, text.lateNotCounted],
    ["not answered", "no answer", text.unconfirmed],
  ])(
    "052 EARS-7: the end of the broadcast sets off one repeat with the same key; it is %s, and the line beside the end card says so",
    async (_, answer, words) => {
      const { container } = await withLostVote();
      server.vote = answer;
      await broadcastEnds();
      expect(screen.queryByTestId("room-poll")).toBeNull();
      expect(late()).toHaveTextContent(words);
      expect(announcer(container)).toHaveTextContent(words);
      expect(container.querySelectorAll("[role=alert]")).toHaveLength(0);
      const before = reads();
      await pass(120_000);
      expect(votes()).toHaveLength(2);
      expect(keys().size).toBe(1);
      expect(reads()).toBe(before);
      if (answer !== "no answer") {
        expect(screen.queryByRole("button", { name: text.retry })).toBeNull();
        return;
      }
      server.vote = stored;
      act(() => button(text.retry).focus());
      fireEvent.click(button(text.retry));
      expect(announcer(container)).toHaveTextContent("");
      await pass();
      expect(late()).toHaveTextContent(text.accepted);
      // The button has left with the viewer's focus on it.
      expect(late()).toHaveFocus();
      expect(keys().size).toBe(1);
    },
  );

  it.each<[string, Answer]>([
    ["stored", stored],
    ["refused", tooLate],
  ])(
    "052 EARS-7: with the next poll on the screen the vote of the earlier one is repeated, and its outcome (%s) changes and says nothing there",
    async (_, answer) => {
      const { container } = await withLostVote();
      server.vote = answer;
      const next = { ...poll("open"), id: P2, question: "Второй опрос" };
      server.poll = ok({ ...OPEN, version: 3, poll: next });
      publish({ ...news(3, "open"), poll: next });
      const shown = block().innerHTML;
      await pass();
      expect(votes()).toHaveLength(2);
      expect(votes()[1]!.url).toContain(P1);
      expect(keys().size).toBe(1);
      expect(block().innerHTML).toBe(shown);
      expect(block()).toHaveTextContent("Второй опрос");
      expect(button(text.submit)).toBeDisabled();
      expect(announcer(container)).toHaveTextContent(
        copy.pollOpened("Второй опрос"),
      );
    },
  );

  it("052 EARS-7: while the room's repeat is on its way the line is the warning with the button sending", async () => {
    await withLostVote();
    let answer = (): void => {};
    const network = globalThis.fetch;
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      const reply = network(url, init);
      if (url.endsWith("/vote")) await new Promise<void>((go) => (answer = go));
      return reply;
    });
    server.vote = stored;
    const composer = screen.getByLabelText(copy.composerPlaceholder);
    await broadcastEnds();
    expect(late()).toHaveTextContent(text.unconfirmed);
    const sending = button(text.sending);
    expect(sending).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(sending);
    answer();
    await pass();
    expect(votes()).toHaveLength(2);
    expect(late()).toHaveTextContent(text.accepted);
    expect(late()).not.toHaveFocus();
    expect(composer).not.toHaveFocus();
  });

  it("052 EARS-7: the closing by the end of the event is told in both places", async () => {
    await withLostVote();
    server.vote = tooLate;
    const byEnd = news(2, "closed");
    publish({ ...byEnd, poll: { ...byEnd.poll, closedBy: "event_end" } });
    await pass();
    expect(block()).toHaveTextContent(text.notCounted);
    await broadcastEnds();
    expect(late()).toHaveTextContent(text.lateNotCounted);
    expect(votes()).toHaveLength(2);
  });

  it("052 EARS-7: a viewer whose vote was settled, or who did not vote, sees no line", async () => {
    server.poll = ok({ ...OPEN, ownVote: { optionIds: [B] }, results });
    const voted = await enter({ heartbeatIntervalSeconds: 5 });
    await broadcastEnds();
    expect(screen.queryByTestId("room-poll-late")).toBeNull();
    voted.unmount();
    server.heartbeat = ok({});
    server.poll = ok(OPEN);
    await enter({ heartbeatIntervalSeconds: 5 });
    openTab();
    fireEvent.click(option(/Малоинвазивная/));
    await broadcastEnds();
    expect(screen.queryByTestId("room-poll-late")).toBeNull();
    expect(votes()).toHaveLength(0);
  });
});

describe("052 voting in the room", () => {
  const key = (n: number) =>
    new Headers(sent("/vote")[n]!.init.headers).get("idempotency-key");

  it("052 EARS-6: the choice and an unconfirmed vote survive the tabs and the folded column; the repeat is the same request", async () => {
    server.poll = ok(OPEN);
    await enter();
    openTab();
    fireEvent.click(option(/Малоинвазивная/));
    chatTab();
    openTab();
    expect(option(/Малоинвазивная/)).toBeChecked();
    fireEvent.click(button(text.submit));
    fireEvent.click(button(copy.chatCollapse));
    await pass();
    fireEvent.click(button(copy.chatExpand));
    expect(block()).toHaveTextContent(text.unconfirmed);
    expect(option(/Малоинвазивная/)).toBeChecked();

    server.vote = ok({ ownVote: { optionIds: [B] }, results });
    fireEvent.click(button(text.retry));
    await pass();
    expect(block()).toHaveTextContent(text.accepted);
    expect(sent("/vote")).toHaveLength(2);
    expect(key(0)).toMatch(/^[0-9a-f-]{36}$/u);
    expect(key(1)).toBe(key(0));
    expect(sent("/vote")[1]!.init.body).toBe(sent("/vote")[0]!.init.body);
  });

  it("052 EARS-6: a vote that came too late is not accepted, and the results of the closing are read", async () => {
    server.poll = ok(OPEN);
    await enter({ chat: null });
    openTab();
    fireEvent.click(option(/Открытая/));
    server.vote = { status: 409, body: { code: "poll-closed", message: "x" } };
    server.poll = ok(CLOSED);
    fireEvent.click(button(text.submit));
    await pass();
    await pass();
    expect(block()).toHaveTextContent(text.notCounted);
    expect(block()).toHaveTextContent("60%");
    expect(block()).not.toHaveTextContent(text.notVoted);
  });
});

describe("052 the focus of a viewer who votes", () => {
  const question = () =>
    screen.getByRole("group", { name: poll("open").question });
  /** Chooses, and presses the focused button as Enter does. */
  const vote = () => {
    fireEvent.click(option(/Малоинвазивная/));
    act(() => button(text.submit).focus());
    fireEvent.click(button(text.submit));
  };

  it("052 EARS-11: stays on the button while the vote is sent, fails and is repeated, and one press sends one vote", async () => {
    server.poll = ok(OPEN);
    await enter();
    openTab();
    vote();
    const pressed = button(text.sending);
    // A natively disabled button loses the focus in a browser.
    expect(pressed).not.toHaveAttribute("disabled");
    expect(pressed).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(pressed);
    await pass();
    expect(sent("/vote")).toHaveLength(1);
    expect(button(text.retry)).toHaveFocus();
    expect(button(text.retry)).toBe(pressed);
    fireEvent.click(pressed);
    expect(button(text.sending)).toHaveFocus();
    await pass();
    expect(sent("/vote")).toHaveLength(2);
  });

  it.each<[string, Answer]>([
    ["accepted", ok({ ownVote: { optionIds: [B] }, results })],
    [
      "refused as too late",
      { status: 409, body: { code: "poll-closed", message: "x" } },
    ],
  ])(
    "052 EARS-11: goes on to the question when the vote is %s and the button leaves",
    async (_, answer) => {
      server.poll = ok(OPEN);
      await enter();
      openTab();
      server.vote = answer;
      vote();
      await pass();
      expect(screen.queryByRole("button", { name: text.submit })).toBeNull();
      expect(question()).toHaveFocus();
    },
  );

  it("052 EARS-11: stays where the viewer has moved it before the vote is answered", async () => {
    server.poll = ok(OPEN);
    await enter();
    openTab();
    server.vote = ok({ ownVote: { optionIds: [B] }, results });
    vote();
    act(() => tab()!.focus());
    await pass();
    expect(block()).toHaveTextContent(text.accepted);
    expect(tab()).toHaveFocus();
  });

  it("052 EARS-11: is not moved when the poll closes by itself under the button", async () => {
    server.poll = ok(OPEN);
    await enter();
    openTab();
    fireEvent.click(option(/Малоинвазивная/));
    act(() => button(text.submit).focus());
    publish(news(2, "closed"));
    expect(document.body).toHaveFocus();
  });
});

describe("052 EARS-9 results that come in a fixed rhythm", () => {
  const beat = (second: number, percents: typeof results.percents) =>
    publish({
      type: "poll-results",
      pollId: P1,
      results: {
        asOf: new Date(NOW + second * 1000).toISOString(),
        percents,
        voters: null,
      },
    });

  it("052 EARS-9: a viewer who has not voted sees no results, with votes or without, hears nothing and keeps the choice", async () => {
    server.poll = ok(OPEN);
    const { container } = await enterLive();
    openTab();
    fireEvent.click(option(/Малоинвазивная/));
    const said = announcer(container)!.textContent;
    const shown = block().textContent;
    const settled = reads();
    beat(5, []);
    beat(10, []);
    beat(15, results.percents);
    await pass();
    expect(block().textContent).toBe(shown);
    expect(option(/Малоинвазивная/)).toBeChecked();
    expect(announcer(container)!.textContent).toBe(said);
    expect(reads()).toBe(settled);
  });

  it("052 EARS-9: the same percents again change nothing for a viewer who has voted", async () => {
    server.poll = ok({ ...OPEN, ownVote: { optionIds: [B] }, results });
    const { container } = await enterLive();
    openTab();
    beat(5, results.percents);
    const said = announcer(container)!.textContent;
    const shown = block().textContent;
    expect(shown).toContain("60%");
    beat(10, results.percents);
    await pass();
    expect(block().textContent).toBe(shown);
    expect(announcer(container)!.textContent).toBe(said);
  });
});

describe("052 the poll beside the chat", () => {
  it("052 EARS-10: the chat takes no poll message, the poll no chat message, over one connection", async () => {
    await enter();
    fireEvent.click(button(copy.chatCollapse));
    publish(news(1, "open"));
    publish({ type: "poll-results", pollId: P1 });
    expect(screen.queryByTestId("room-chat-message")).toBeNull();
    expect(screen.queryByText(copy.chatUnread(1))).toBeNull();
    fireEvent.click(button(copy.chatExpand));
    openTab();
    const before = block().textContent;
    publish({
      id: "6f9b2f1e-8f1a-4b7e-9c3d-2a1b3c4d5e6f",
      authorTag: "B2",
      text: "Коллеги, добрый день",
      at: "2026-12-25T10:00:00.000Z",
    });
    expect(screen.getAllByTestId("room-chat-message")).toHaveLength(1);
    expect(block().textContent).toBe(before);
    expect(sdk.connections).toBe(1);
  });

  it("052 EARS-11: a poll that opens and closes leaves the typing and the focus in the chat", async () => {
    await enter();
    const composer = screen.getByLabelText(copy.composerPlaceholder);
    act(() => composer.focus());
    fireEvent.change(composer, { target: { value: "Пишу" } });
    publish(news(1, "open"));
    publish(news(2, "closed"));
    await pass(10_000);
    expect(composer).toHaveFocus();
    expect(composer).toHaveValue("Пишу");
    expect(composer).toBeVisible();
  });

  it("052 EARS-11: the region that speaks is one element from the entry to the end", async () => {
    const { container } = await enter();
    const region = announcer(container);
    publish(news(1, "open"));
    expect(region).toHaveTextContent(copy.pollOpened(poll("open").question));
    openTab();
    publish(news(2, "closed"));
    expect(region).toHaveTextContent(text.closed);
    expect(announcer(container)).toBe(region);
  });

  it.each([
    ["not known", false],
    ["known", true],
  ])(
    "052 EARS-11: an earlier poll opened again after a later one is spoken, the own vote in it %s",
    async (_, voted) => {
      const { container } = await enter();
      const said = () => announcer(container)!.textContent;
      const later = (version: number, state: "open" | "closed") => ({
        ...news(version, state),
        poll: { ...poll(state), id: P2, question: "Второй опрос" },
      });
      const vote = { ownVote: { optionIds: [B] }, results };
      publish(news(1, "open"));
      if (voted) {
        openTab();
        fireEvent.click(option(/Малоинвазивная/));
        server.vote = ok(vote);
        fireEvent.click(button(text.submit));
        await pass();
        expect(said()).toBe(text.accepted);
      }
      publish(news(2, "closed"));
      publish(later(3, "open"));
      expect(said()).toBe(copy.pollOpened("Второй опрос"));
      publish(later(4, "closed"));
      expect(said()).toBe(text.closed);
      publish(news(5, "open", true));
      expect(said()).toBe(copy.pollOpened(poll("open").question));
      // The read that finds the own vote, or none, adds nothing.
      server.poll = ok({ ...OPEN, version: 5, ...(voted ? vote : {}) });
      await pass(3_000);
      expect(said()).toBe(copy.pollOpened(poll("open").question));
    },
  );

  it("052 EARS-11: on entry an answered or a closed poll says nothing, an opening after it does", async () => {
    for (const found of [
      { ...OPEN, ownVote: { optionIds: [B] }, results },
      CLOSED,
    ]) {
      server.poll = ok(found);
      const { container, unmount } = await enter();
      expect(announcer(container)).toHaveTextContent("");
      publish({
        ...news(7, "open", true),
        poll: { ...poll("open"), id: P2, question: "Второй опрос" },
      });
      expect(announcer(container)).toHaveTextContent(
        copy.pollOpened("Второй опрос"),
      );
      unmount();
    }
  });

  it("052 EARS-11: an opening heard of before the first read is spoken", async () => {
    server.poll = "no answer";
    const { container } = await enter();
    publish(news(3, "open", true));
    expect(announcer(container)).toHaveTextContent(
      copy.pollOpened(poll("open").question),
    );
  });

  it("052 EARS-11: a closing the room has not heard of, then an opening again, is spoken", async () => {
    server.poll = ok(OPEN);
    const { container } = await enter();
    publish(news(3, "open", true));
    expect(announcer(container)).toHaveTextContent(text.reopened);
  });
});

describe("052 the end of the broadcast", () => {
  const ended: Answer = {
    status: 409,
    body: { message: "not live", state: "ended" },
  };

  it("052 EARS-5: the poll leaves the room with the end card, and nothing reads it any more", async () => {
    server.poll = ok(CLOSED);
    const { container } = await enter({ heartbeatIntervalSeconds: 5 });
    publish(news(3, "open", true));
    openTab();
    const region = announcer(container);
    server.poll = "no answer";
    await pass(3_000);
    server.heartbeat = ended;
    await pass(2_000);
    expect(screen.getByTestId("room-player-ended")).toBeInTheDocument();
    expect(tab()).toBeNull();
    expect(screen.queryByTestId("room-poll")).toBeNull();
    expect(announcer(container)).toBe(region);
    const before = reads();
    await goLive();
    showTab(true);
    showTab(false);
    publish(news(5, "open", true));
    await pass(120_000);
    expect(reads()).toBe(before);
    expect(tab()).toBeNull();
  });

  it("052 EARS-5: a read refused because the event has ended ends the room, as a refused heartbeat does", async () => {
    server.poll = ended;
    await enter();
    expect(screen.getByTestId("room-player-ended")).toBeInTheDocument();
  });
});
