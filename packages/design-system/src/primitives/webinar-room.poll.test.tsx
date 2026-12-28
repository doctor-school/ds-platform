// @vitest-environment jsdom
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { WebinarRoomLayout, type WebinarRoomPollSlot } from "./webinar-room";

// 052 EARS-5 / EARS-11 — the tab «Опрос» of the room shell
// (`design-source/unit-room-frame.dc.html`). The slot is optional: a room with
// no poll keeps the 006 shell its own suite pins (`webinar-room.test.tsx`).

let desktop = true;

// jsdom queues its own 0 ms selection task on every `focus()`; let it run before
// the setup's orphan-timer guard counts what is left.
afterEach(() => new Promise((resolve) => setTimeout(resolve, 0)));

beforeEach(() => {
  desktop = true;
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: desktop,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  });
});

// Mounts since the room settled: the first paint is always the desktop tree, so a
// phone mounts its own tree right after it (`renderRoom` starts the count there).
const mounts = { chat: 0, player: 0 };

/** A chat with a draft: a remount would empty the field and count again. */
function Chat() {
  React.useEffect(() => {
    mounts.chat += 1;
  }, []);
  return <input aria-label="Сообщение" />;
}

function Player() {
  React.useEffect(() => {
    mounts.player += 1;
  }, []);
  return <div data-testid="the-player" />;
}

const waiting: WebinarRoomPollSlot = {
  content: <div data-testid="the-poll">poll</div>,
  tabLabel: "Опрос",
  openLabel: "идёт сейчас",
  open: true,
  awaitsAnswer: true,
  noticeText: "Идёт опрос",
  noticeAction: "Ответить",
};

const answered: WebinarRoomPollSlot = {
  ...waiting,
  awaitsAnswer: false,
  noticeAction: "Показать результаты",
};

const closed: WebinarRoomPollSlot = {
  ...answered,
  open: false,
  noticeText: "Опрос закрыт",
};

function room(poll?: WebinarRoomPollSlot) {
  return (
    <WebinarRoomLayout
      player={<Player />}
      contextStrip={<div>strip</div>}
      context={<div data-testid="the-context">context</div>}
      chat={<Chat />}
      chatTabLabel="Чат"
      infoTabLabel="О эфире"
      chatHeading="Чат эфира"
      collapseLabel="Свернуть чат"
      expandLabel="Развернуть чат"
      poll={poll}
    />
  );
}

const tab = (name: RegExp) => screen.getByRole("button", { name });
const chatField = () => screen.getByLabelText("Сообщение");
const panel = () => screen.getByTestId("room-chat-panel");

function renderRoom(poll?: WebinarRoomPollSlot) {
  const view = render(room(poll));
  mounts.chat = 0;
  mounts.player = 0;
  return view;
}

describe.each([
  { viewport: "desktop", isDesktop: true, tabs: ["Чат", "Опрос"] },
  { viewport: "phone", isDesktop: false, tabs: ["Чат", "Опрос", "О эфире"] },
])("052 room shell with a poll · $viewport", ({ isDesktop, tabs }) => {
  beforeEach(() => {
    desktop = isDesktop;
  });

  it("052 EARS-5: a poll adds its tab, and the chat stays the open one", () => {
    const { rerender } = renderRoom();
    expect(screen.queryByRole("button", { name: /^Опрос/ })).toBeNull();
    rerender(room(closed));
    const shown = screen
      .getAllByRole("button")
      .filter((el) => el.hasAttribute("aria-pressed"));
    expect(shown.map((el) => el.textContent)).toEqual(tabs);
    expect(tab(/^Чат$/)).toHaveAttribute("aria-pressed", "true");
    expect(panel()).not.toHaveClass("hidden");
    expect(screen.queryByTestId("the-poll")).toBeNull();
  });

  it("052 EARS-11: an opening, a change and a closing leave the tab, the focus and the typed text alone", () => {
    const { rerender } = renderRoom();
    chatField().focus();
    fireEvent.change(chatField(), { target: { value: "Вопрос докладчику" } });
    for (const poll of [waiting, answered, closed, waiting, undefined]) {
      rerender(room(poll));
      expect(screen.queryByTestId("the-poll")).toBeNull();
      expect(chatField()).toHaveFocus();
      expect(chatField()).toHaveValue("Вопрос докладчику");
    }
    expect(mounts).toEqual({ chat: 0, player: 0 });
  });

  it("052 EARS-11: the chat stays mounted, only hidden, on every other tab", () => {
    renderRoom(waiting);
    fireEvent.change(chatField(), { target: { value: "черновик" } });
    for (const name of tabs.filter((label) => label !== "Чат")) {
      fireEvent.click(tab(new RegExp(`^${name}`)));
      expect(panel()).toHaveClass("hidden");
    }
    fireEvent.click(tab(/^Чат$/));
    expect(panel()).not.toHaveClass("hidden");
    expect(chatField()).toHaveValue("черновик");
    expect(mounts).toEqual({ chat: 0, player: 0 });
  });

  it("052 EARS-11: the line «Идёт опрос» calls to a poll that waits for this viewer, and opens its tab", () => {
    renderRoom(waiting);
    const notice = screen.getByTestId("room-poll-notice");
    expect(notice).toHaveTextContent("Идёт опрос");
    const answer = within(notice).getByRole("button", { name: "Ответить" });
    answer.focus();
    fireEvent.click(answer);
    expect(screen.getByTestId("the-poll")).toBeInTheDocument();
    expect(screen.queryByTestId("room-poll-notice")).toBeNull();
    // The pressed button is gone: a keyboard viewer goes on from the tab.
    expect(tab(/^Опрос/)).toHaveFocus();
  });

  it("052 EARS-11: no line once this viewer has answered or the poll is closed", () => {
    const { rerender } = renderRoom(answered);
    expect(screen.queryByTestId("room-poll-notice")).toBeNull();
    rerender(room(closed));
    expect(screen.queryByTestId("room-poll-notice")).toBeNull();
  });

  it("052 EARS-11: the tab of an open poll carries a dot and says so in its name", () => {
    const { rerender } = renderRoom(answered);
    expect(tab(/^Опрос/)).toHaveAccessibleName(/идёт сейчас/);
    expect(screen.getByTestId("room-poll-dot")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    rerender(room(closed));
    expect(tab(/^Опрос/)).toHaveAccessibleName("Опрос");
    expect(screen.queryByTestId("room-poll-dot")).toBeNull();
  });

  it("052 EARS-5: a poll that leaves returns its open tab to the chat, and the next one does not reopen it", () => {
    const { rerender } = renderRoom(waiting);
    fireEvent.click(tab(/^Опрос/));
    rerender(room());
    expect(panel()).not.toHaveClass("hidden");
    rerender(room(waiting));
    expect(screen.queryByTestId("the-poll")).toBeNull();
    expect(tab(/^Чат$/)).toHaveAttribute("aria-pressed", "true");
  });
});

describe("052 room shell · folded desktop column", () => {
  const fold = () => fireEvent.click(screen.getByLabelText("Свернуть чат"));

  it("052 EARS-11: the line under the player shows for every poll, and unfolds the column on its tab", () => {
    const { rerender } = renderRoom(waiting);
    fold();
    expect(screen.getAllByTestId("room-poll-notice")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /^Опрос/ })).toBeNull();
    rerender(room(closed));
    expect(screen.getByTestId("room-poll-notice")).toHaveTextContent(
      "Опрос закрыт",
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Показать результаты" }),
    );
    expect(screen.queryByTestId("room-chat-rail")).toBeNull();
    expect(screen.getByTestId("the-poll")).toBeInTheDocument();
    expect(tab(/^Опрос/)).toHaveFocus();
    expect(mounts).toEqual({ chat: 0, player: 0 });
  });

  it("052 EARS-11: the fold itself reports to the room, so its unread count starts again", () => {
    const onChatCollapsedChange = vi.fn();
    render(
      React.cloneElement(room(waiting), {
        onChatCollapsedChange,
        defaultCollapsed: true,
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Ответить" }));
    expect(onChatCollapsedChange).toHaveBeenCalledWith(false);
  });
});

describe("006 phone room without a poll", () => {
  it("052 EARS-11: the chat stays mounted under «О эфире», or its viewer would never hear of a poll", () => {
    desktop = false;
    renderRoom();
    fireEvent.change(chatField(), { target: { value: "черновик" } });
    fireEvent.click(tab(/^О эфире$/));
    expect(screen.getByTestId("the-context")).toBeInTheDocument();
    expect(panel()).toHaveClass("hidden");
    fireEvent.click(tab(/^Чат$/));
    expect(chatField()).toHaveValue("черновик");
    expect(mounts.chat).toBe(0);
  });
});

describe.each([
  ["desktop", true],
  ["phone", false],
])("052 room shell · the line under the player · %s", (_, isDesktop) => {
  it("052 EARS-7: stands between the player and the words about the broadcast or the tabs, and only when given", () => {
    desktop = isDesktop;
    const layout = (playerNotice?: React.ReactNode) => (
      <WebinarRoomLayout
        player={<div data-testid="the-player" />}
        contextStrip={<p data-testid="the-strip">strip</p>}
        context={<p>context</p>}
        chat={<p>chat</p>}
        slimBar={<p data-testid="the-strip">bar</p>}
        chatTabLabel="Чат"
        infoTabLabel="О эфире"
        chatHeading="Чат эфира"
        collapseLabel="Свернуть"
        expandLabel="Развернуть"
        playerNotice={playerNotice}
      />
    );
    const { rerender } = render(layout());
    expect(screen.queryByTestId("the-line")).toBeNull();
    rerender(layout(<p data-testid="the-line">line</p>));
    const order = [
      ...document.querySelectorAll(
        "[data-testid=the-player], [data-testid=the-line], [data-testid=the-strip]",
      ),
    ].map((node) => node.getAttribute("data-testid"));
    expect(order).toEqual(
      isDesktop
        ? ["the-player", "the-line", "the-strip"]
        : ["the-player", "the-strip", "the-line"],
    );
  });
});
