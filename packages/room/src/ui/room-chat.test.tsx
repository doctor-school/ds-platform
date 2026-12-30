// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { RoomChatCredential, RoomChatMessage } from "@ds/schemas";
import type { BrowserRoomApi } from "../client/room-api";
import { RoomChat, type RoomChatCopy } from "./room-chat";
import { PresenceCount, RoomPresenceProvider } from "./room-presence";

// 006 EARS-3 — the chat pane's history bootstrap (#843). «Пока нет сообщений»
// (`chatEmpty`) is a STATEMENT about the room, so it must never render while
// the answer is still in flight: after a reload the connect → subscribe →
// history round-trip takes seconds, and flashing the empty-state over an
// active conversation reads as staleness. Until the history read settles the
// pane shows a distinct loading state (DS `Skeleton`); only a SETTLED read
// with zero messages may state the room is empty.

// Passthrough copy: every injected string IS its key (#1722 — the pane reads no
// catalogue any more, so the host contract is exercised directly and the tests keep
// asserting on stable keys / testids rather than on RU wording).
const copy: RoomChatCopy = {
  chatHeading: "chatHeading",
  moderatorPin: "moderatorPin",
  chatLoading: "chatLoading",
  chatEmpty: "chatEmpty",
  chatEmptyEnded: "chatEmptyEnded",
  chatParticipant: "chatParticipant",
  chatYou: "chatYou",
  chatNewMessages: "chatNewMessages",
  chatSendError: "chatSendError",
  chatReconnecting: "chatReconnecting",
  chatDisconnected: "chatDisconnected",
  composerPlaceholder: "composerPlaceholder",
  composerSend: "composerSend",
  chatEnded: "chatEnded",
};

// The room's ONE browser transport, injected (#1722) — the chat pane no longer
// reaches `fetch` itself, and the token refresh the SDK calls is `api.refreshChatToken`.
const api: BrowserRoomApi = {
  readRoom: vi.fn(),
  postChatMessage: vi.fn(async () => {}),
  sendHeartbeat: vi.fn(async () => ({})),
  refreshChatToken: vi.fn(async () => "token"),
  setDisplayName: vi.fn(async () => {}),
  readPoll: vi.fn(async () => {
    throw new Error("not used");
  }),
  castPollVote: vi.fn(async () => ({ kind: "unconfirmed" as const })),
};

/** Shared handle into the mocked Centrifuge SDK: captured event handlers +
 * a per-test `history` implementation (deferred so tests control settling). */
const sdk = vi.hoisted(() => ({
  handlers: new Map<string, Array<(ctx: unknown) => void>>(),
  history: (() =>
    new Promise(() => {
      // default: never settles — each test overrides
    })) as () => Promise<{ publications: Array<{ data: unknown }> }>,
}));

vi.mock("centrifuge", () => ({
  Centrifuge: class {
    on(event: string, handler: (ctx: unknown) => void): void {
      const list = sdk.handlers.get(event) ?? [];
      list.push(handler);
      sdk.handlers.set(event, list);
    }
    removeListener(event: string, handler: (ctx: unknown) => void): void {
      const list = sdk.handlers.get(event) ?? [];
      sdk.handlers.set(
        event,
        list.filter((h) => h !== handler),
      );
    }
    connect(): void {}
    disconnect(): void {}
    history(): Promise<{ publications: Array<{ data: unknown }> }> {
      return sdk.history();
    }
  },
}));

const chat: RoomChatCredential = {
  url: "wss://rt.example/connection/websocket",
  token: "token",
  channel: "room:evt-1",
  staffChannel: null,
  selfTag: "A1",
};

const message: RoomChatMessage = {
  id: "6f9b2f1e-8f1a-4b7e-9c3d-2a1b3c4d5e6f",
  authorTag: "B2",
  text: "Уже в эфире, коллеги!",
  at: "2026-07-13T10:00:00.000Z",
};

function fire(event: string, ctx: unknown): void {
  act(() => {
    for (const handler of sdk.handlers.get(event) ?? []) handler(ctx);
  });
}

beforeEach(() => {
  sdk.handlers.clear();
  sdk.history = () =>
    new Promise(() => {
      // never settles — override per test
    });
});

describe("006 EARS-3 chat history bootstrap — loading is distinct from the empty-state (#843)", () => {
  it("EARS-3: while the history read is in flight, shows the loading skeleton — NEVER chatEmpty", () => {
    render(<RoomChat api={api} chat={chat} copy={copy} />);
    // In flight from mount (before and after `subscribed`).
    expect(screen.getByTestId("room-chat-loading")).toBeTruthy();
    expect(screen.queryByText("chatEmpty")).toBeNull();
    fire("subscribed", { channel: chat.channel });
    expect(screen.getByTestId("room-chat-loading")).toBeTruthy();
    expect(screen.queryByText("chatEmpty")).toBeNull();
    expect(
      screen.getByTestId("room-chat-messages").getAttribute("aria-busy"),
    ).toBe("true");
  });

  it("EARS-3: chatEmpty renders only after the history read settles with zero messages", async () => {
    let resolveHistory!: (v: { publications: Array<{ data: unknown }> }) => void;
    sdk.history = () =>
      new Promise((res) => {
        resolveHistory = res;
      });
    render(<RoomChat api={api} chat={chat} copy={copy} />);
    fire("subscribed", { channel: chat.channel });
    expect(screen.queryByText("chatEmpty")).toBeNull();
    act(() => resolveHistory({ publications: [] }));
    await waitFor(() => expect(screen.getByText("chatEmpty")).toBeTruthy());
    expect(screen.queryByTestId("room-chat-loading")).toBeNull();
    expect(
      screen.getByTestId("room-chat-messages").getAttribute("aria-busy"),
    ).toBe("false");
  });

  it("EARS-3: hydrated history replaces the loading state with messages — chatEmpty never appears", async () => {
    let resolveHistory!: (v: { publications: Array<{ data: unknown }> }) => void;
    sdk.history = () =>
      new Promise((res) => {
        resolveHistory = res;
      });
    render(<RoomChat api={api} chat={chat} copy={copy} />);
    fire("subscribed", { channel: chat.channel });
    act(() => resolveHistory({ publications: [{ data: message }] }));
    await waitFor(() => expect(screen.getByText(message.text)).toBeTruthy());
    expect(screen.queryByTestId("room-chat-loading")).toBeNull();
    expect(screen.queryByText("chatEmpty")).toBeNull();
  });

  it("EARS-3: a failed history read settles to the empty-state — it does not load forever", async () => {
    let rejectHistory!: (reason: unknown) => void;
    sdk.history = () =>
      new Promise((_res, rej) => {
        rejectHistory = rej;
      });
    render(<RoomChat api={api} chat={chat} copy={copy} />);
    fire("subscribed", { channel: chat.channel });
    act(() => rejectHistory(new Error("history unavailable")));
    await waitFor(() => expect(screen.getByText("chatEmpty")).toBeTruthy());
    expect(screen.queryByTestId("room-chat-loading")).toBeNull();
  });

  it("EARS-3: a live publication arriving before history settles renders immediately (loading yields to content)", () => {
    render(<RoomChat api={api} chat={chat} copy={copy} />);
    fire("publication", { channel: chat.channel, data: message });
    expect(screen.getByText(message.text)).toBeTruthy();
    expect(screen.queryByTestId("room-chat-loading")).toBeNull();
    expect(screen.queryByText("chatEmpty")).toBeNull();
  });
});

// 006 EARS-3 — a dead Centrifugo connection must be TRUTHFUL, never silent
// (#1124). A webinar outruns a single connection token TTL and a long-lived
// websocket drops and re-handshakes; the pane tracks the connection state and
// surfaces a reconnecting / disconnected banner rather than leaving an
// established conversation looking live-but-stale — and it NEVER swaps the
// established conversation for the «Пока нет сообщений» empty-state.
describe("006 EARS-3 connection state — a dropped connection is truthful, not silent (#1124)", () => {
  /** Bring the pane to a hydrated, connected, non-empty conversation. */
  function establishConversation(): void {
    let resolveHistory!: (v: { publications: Array<{ data: unknown }> }) => void;
    sdk.history = () =>
      new Promise((res) => {
        resolveHistory = res;
      });
    render(<RoomChat api={api} chat={chat} copy={copy} />);
    fire("connected", {});
    fire("subscribed", { channel: chat.channel });
    act(() => resolveHistory({ publications: [{ data: message }] }));
  }

  it("EARS-3.1: a dropped connection over an established conversation shows a reconnecting banner — NEVER the empty-state", async () => {
    establishConversation();
    await waitFor(() => expect(screen.getByText(message.text)).toBeTruthy());
    // The websocket drops → the SDK re-enters the connecting state (backoff retry).
    fire("connecting", {});
    expect(screen.getByTestId("room-chat-reconnecting")).toBeTruthy();
    // The conversation stays on screen; the empty-state never renders over it.
    expect(screen.getByText(message.text)).toBeTruthy();
    expect(screen.queryByText("chatEmpty")).toBeNull();
  });

  it("EARS-3.2: a terminal disconnect (gate no longer admits) surfaces a truthful disconnected banner, not a silent stale pane", async () => {
    establishConversation();
    await waitFor(() => expect(screen.getByText(message.text)).toBeTruthy());
    // getToken threw UnauthorizedError → the SDK stops permanently (disconnected).
    fire("disconnected", { code: 3500, reason: "unauthorized" });
    expect(screen.getByTestId("room-chat-disconnected")).toBeTruthy();
    expect(screen.queryByText("chatEmpty")).toBeNull();
  });

  it("EARS-3.3: a reconnect clears the reconnecting banner", async () => {
    establishConversation();
    await waitFor(() => expect(screen.getByText(message.text)).toBeTruthy());
    fire("connecting", {});
    expect(screen.getByTestId("room-chat-reconnecting")).toBeTruthy();
    fire("connected", {});
    expect(screen.queryByTestId("room-chat-reconnecting")).toBeNull();
    expect(screen.getByText(message.text)).toBeTruthy();
  });

  it("EARS-3.4: the reconnecting banner never shows during the FIRST connect — the loading skeleton owns that window", () => {
    render(<RoomChat api={api} chat={chat} copy={copy} />);
    // Initial connect: connecting + not yet hydrated → skeleton, no reconnect banner.
    fire("connecting", {});
    expect(screen.getByTestId("room-chat-loading")).toBeTruthy();
    expect(screen.queryByTestId("room-chat-reconnecting")).toBeNull();
  });
});

// 006 EARS-3 (#1123) — the Twitch-minimal ledger: a single scroll container that
// pins to the newest message, borderless single-paragraph rows with NO timestamp,
// and a «Новые сообщения ↓» chip when new messages arrive while the reader is
// scrolled up (so the page itself never scrolls and reading history is not
// yanked). While collapsed, arrivals feed the rail unread badge instead.
describe("006 EARS-3 Twitch-minimal ledger — stick-to-bottom + new-messages chip (#1123)", () => {
  const message2: RoomChatMessage = {
    id: "aa11bb22-cc33-44dd-88ee-99ff00112233",
    authorTag: "C3",
    text: "Второе сообщение, коллеги.",
    at: "2026-07-13T10:05:00.000Z",
  };

  /** Hydrate the pane to one message, connected. */
  function seedOneMessage(props?: Partial<Parameters<typeof RoomChat>[0]>): void {
    let resolveHistory!: (v: { publications: Array<{ data: unknown }> }) => void;
    sdk.history = () =>
      new Promise((res) => {
        resolveHistory = res;
      });
    render(<RoomChat api={api} chat={chat} copy={copy} {...props} />);
    fire("connected", {});
    fire("subscribed", { channel: chat.channel });
    act(() => resolveHistory({ publications: [{ data: message }] }));
  }

  /** jsdom's scrollTop is a no-op — override it so onScroll can read a value. */
  function setScrollTop(el: HTMLElement, value: number): void {
    Object.defineProperty(el, "scrollTop", {
      configurable: true,
      writable: true,
      value,
    });
  }

  it("EARS-3: a message row is a single borderless paragraph — name inline with the text, no timestamp column", async () => {
    seedOneMessage();
    await waitFor(() => expect(screen.getByText(message.text)).toBeTruthy());
    const row = screen.getByTestId("room-chat-message");
    // The whole row (name slot + text) is one element; the text lives directly in it.
    expect(row.textContent).toContain(message.text);
    // The ledger is the reversed scroll container (newest pinned to the bottom).
    expect(
      screen.getByTestId("room-chat-messages").className,
    ).toContain("flex-col-reverse");
  });

  it("EARS-3: while stuck to the bottom, a new message does NOT raise the chip", async () => {
    seedOneMessage();
    await waitFor(() => expect(screen.getByText(message.text)).toBeTruthy());
    fire("publication", { channel: chat.channel, data: message2 });
    await waitFor(() => expect(screen.getByText(message2.text)).toBeTruthy());
    expect(screen.queryByTestId("room-chat-chip")).toBeNull();
  });

  it("EARS-3: scrolled up, a new message raises the «Новые сообщения ↓» chip, and jumping clears it", async () => {
    seedOneMessage();
    await waitFor(() => expect(screen.getByText(message.text)).toBeTruthy());
    const ledger = screen.getByTestId("room-chat-messages");
    // Reader scrolls up (|scrollTop| ≥ 32 in the reversed ledger) → autoscroll pauses.
    setScrollTop(ledger, -200);
    fireEvent.scroll(ledger);
    fire("publication", { channel: chat.channel, data: message2 });
    await waitFor(() => expect(screen.getByTestId("room-chat-chip")).toBeTruthy());
    // Jump-to-newest clears the chip.
    fireEvent.click(screen.getByTestId("room-chat-chip"));
    expect(screen.queryByTestId("room-chat-chip")).toBeNull();
  });

  it("EARS-3: while collapsed, a new message feeds the unread callback and never raises the in-ledger chip", async () => {
    const onIncoming = vi.fn();
    seedOneMessage({ collapsed: true, onIncomingWhileCollapsed: onIncoming });
    await waitFor(() => expect(screen.getByText(message.text)).toBeTruthy());
    fire("publication", { channel: chat.channel, data: message2 });
    await waitFor(() => expect(onIncoming).toHaveBeenCalled());
    expect(screen.queryByTestId("room-chat-chip")).toBeNull();
  });
});

// 006 EARS-17 (#1121) — a chat row is authored by the poster's own display name,
// shown to every participant (owner decision 2026-07-23, Option A). The reader's
// OWN row stays «Вы»; a poster with no name set — and legacy history minted before
// the `authorName` field existed (the key is simply absent) — falls back to the
// non-PII «Участник <tag>» participant label. (The injected copy echoes keys, so the
// fallback label renders as "chatParticipant <tag>".)
describe("006 EARS-17 named chat authorship — the poster's real name authors their messages (#1121)", () => {
  /** Hydrate the pane with an explicit set of messages, connected. */
  function seedMessages(
    msgs: unknown[],
    props?: Partial<Parameters<typeof RoomChat>[0]>,
  ): void {
    let resolveHistory!: (v: { publications: Array<{ data: unknown }> }) => void;
    sdk.history = () =>
      new Promise((res) => {
        resolveHistory = res;
      });
    render(<RoomChat api={api} chat={chat} copy={copy} {...props} />);
    fire("connected", {});
    fire("subscribed", { channel: chat.channel });
    act(() => resolveHistory({ publications: msgs.map((m) => ({ data: m })) }));
  }

  it("EARS-17: another participant's message renders their display name as the author", async () => {
    const named = { ...message, authorName: "Мария Кузнецова" };
    seedMessages([named]);
    await waitFor(() => expect(screen.getByText(named.text)).toBeTruthy());
    const row = screen.getByTestId("room-chat-message");
    expect(row.textContent).toContain("Мария Кузнецова");
    // The non-PII participant-label fallback is NOT used when a name is present.
    expect(row.textContent).not.toContain("chatParticipant");
  });

  it("EARS-17: a null authorName falls back to the «Участник <tag>» participant label", async () => {
    const nullName = { ...message, authorTag: "B2", authorName: null };
    seedMessages([nullName]);
    await waitFor(() => expect(screen.getByText(nullName.text)).toBeTruthy());
    const row = screen.getByTestId("room-chat-message");
    expect(row.textContent).toContain("chatParticipant B2");
  });

  it("EARS-17: a legacy message with the authorName key absent renders the same tag fallback", async () => {
    // No authorName key at all — the schema is nullish so it still parses and the
    // render coalesces the missing key to the participant label (no migration).
    const legacy = {
      id: "aa11bb22-cc33-44dd-88ee-99ff00112233",
      authorTag: "C3",
      text: "Легаси-сообщение без имени.",
      at: "2026-07-13T10:05:00.000Z",
    };
    seedMessages([legacy]);
    await waitFor(() => expect(screen.getByText(legacy.text)).toBeTruthy());
    const row = screen.getByTestId("room-chat-message");
    expect(row.textContent).toContain("chatParticipant C3");
  });

  it("EARS-17: the reader's OWN message stays «Вы», even with a display name set", async () => {
    const ownNamed = {
      ...message,
      authorTag: chat.selfTag,
      authorName: "Пётр Чатов",
    };
    seedMessages([ownNamed]);
    await waitFor(() => expect(screen.getByText(ownNamed.text)).toBeTruthy());
    const row = screen.getByTestId("room-chat-message");
    expect(row.textContent).toContain("chatYou");
    expect(row.textContent).not.toContain("Пётр Чатов");
  });
});

/**
 * 006 EARS-7 (#1238) — the chat column after the broadcast ends. Design §8.3: the
 * chat DEGRADES, it does not vanish. The conversation that just happened stays
 * readable (doctors scroll back for the links and the speaker's answers); only the
 * composer goes, replaced by a line that says why — the server refuses a post to a
 * closed room, so leaving the control armed would offer a send that cannot land.
 */
describe("006 EARS-7 the ended room's chat keeps its ledger and drops the composer", () => {
  function renderEndedChat(
    msgs: unknown[],
    props?: Partial<Parameters<typeof RoomChat>[0]>,
  ): void {
    let resolveHistory!: (v: { publications: Array<{ data: unknown }> }) => void;
    sdk.history = () =>
      new Promise((res) => {
        resolveHistory = res;
      });
    render(<RoomChat api={api} chat={chat} copy={copy} {...props} />);
    fire("connected", {});
    fire("subscribed", { channel: chat.channel });
    act(() => resolveHistory({ publications: msgs.map((m) => ({ data: m })) }));
  }

  it("EARS-7.8: the composer is replaced by the truthful ended status line", async () => {
    renderEndedChat([message], { ended: true });

    await waitFor(() => expect(screen.getByTestId("room-chat-ended")).toBeTruthy());
    const strip = screen.getByTestId("room-chat-ended");
    expect(strip.getAttribute("role")).toBe("status");
    expect(strip.textContent).toBe("chatEnded");
    // No way left to attempt a send the server would refuse.
    expect(screen.queryByLabelText("composerPlaceholder")).toBeNull();
    expect(screen.queryByRole("button", { name: "composerSend" })).toBeNull();
  });

  it("EARS-7.8: the ledger the doctor was reading survives the close", async () => {
    renderEndedChat([message], { ended: true });

    await waitFor(() => expect(screen.getByText(message.text)).toBeTruthy());
    expect(screen.getByTestId("room-chat-messages")).toBeInTheDocument();
    expect(screen.queryByText("chatEmpty")).toBeNull();
  });

  it("EARS-7.8: an ended room whose settled history is empty says no messages were sent — never the live promise line", async () => {
    renderEndedChat([], { ended: true });

    await waitFor(() => expect(screen.getByText("chatEmptyEnded")).toBeTruthy());
    expect(screen.queryByText("chatEmpty")).toBeNull();
    // The ended strip stays — the empty line is the ledger's, not the composer's.
    expect(screen.getByTestId("room-chat-ended").textContent).toBe("chatEnded");
  });

  it("EARS-7.8: an ended room keeps the history latch — no empty line before the read settles", () => {
    render(<RoomChat api={api} chat={chat} copy={copy} ended />);
    fire("connected", {});
    fire("subscribed", { channel: chat.channel });

    expect(screen.getByTestId("room-chat-loading")).toBeTruthy();
    expect(screen.queryByText("chatEmptyEnded")).toBeNull();
    expect(screen.queryByText("chatEmpty")).toBeNull();
  });

  it("EARS-7.8: a live room with an empty settled history keeps the live empty line", async () => {
    renderEndedChat([]);

    await waitFor(() => expect(screen.getByText("chatEmpty")).toBeTruthy());
    expect(screen.queryByText("chatEmptyEnded")).toBeNull();
  });

  it("EARS-7.8: a live room keeps its composer — the strip is not the default", async () => {
    renderEndedChat([message]);

    await waitFor(() => expect(screen.getByText(message.text)).toBeTruthy());
    expect(screen.queryByTestId("room-chat-ended")).toBeNull();
    expect(screen.getByLabelText("composerPlaceholder")).toBeInTheDocument();
  });
});

/**
 * 006 EARS-19 (#2911) — while the setting is off, the server publishes the
 * realtime count only on the staff channel a staff caller's token lists
 * (`chat.staffChannel`). The pane must apply a count arriving there, and must
 * never treat anything else on that channel as a chat message.
 */
describe("006 EARS-19 the staff channel carries the count to a staff session", () => {
  const staffChat: RoomChatCredential = {
    ...chat,
    staffChannel: "room:staff:evt-1",
  };
  const presence = (n: number) => ({
    type: "presence-count",
    count: n,
    at: "2026-07-13T10:00:00.000Z",
  });

  function renderStaffRoom(credential: RoomChatCredential): void {
    render(
      <RoomPresenceProvider initialCount={null}>
        <PresenceCount format={(n) => `presenceCount:${n}`} />
        <RoomChat api={api} chat={credential} copy={copy} />
      </RoomPresenceProvider>,
    );
  }

  it("006 EARS-19: a count published on the staff channel appears in the header", () => {
    renderStaffRoom(staffChat);
    expect(screen.queryByTestId("room-presence-count")).toBeNull();
    fire("publication", {
      channel: "room:staff:evt-1",
      data: presence(5),
    });
    expect(screen.getByTestId("room-presence-count").textContent).toBe(
      "presenceCount:5",
    );
  });

  it("006 EARS-19: a chat-shaped publication on the staff channel never enters the ledger", () => {
    renderStaffRoom(staffChat);
    fire("publication", { channel: "room:staff:evt-1", data: message });
    expect(screen.queryByText(message.text)).toBeNull();
  });

  it("006 EARS-19: a viewer (no staff channel) ignores a foreign channel's count", () => {
    renderStaffRoom(chat);
    fire("publication", {
      channel: "room:staff:evt-1",
      data: presence(5),
    });
    expect(screen.queryByTestId("room-presence-count")).toBeNull();
  });
});
