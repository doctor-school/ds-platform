import { act, render, screen } from "@testing-library/react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { roomCopyRu } from "../copy/room-copy-ru";
import { BroadcastPill, useBroadcastMinutes } from "./room-presence";

/**
 * 006 EARS-10 (#4984) — the header pill against the SCHEDULED start: the clock,
 * not the opening of the room, moves it from the start time to «В эфире · N мин».
 */
const copy = roomCopyRu({ brandHome: "На главную" });
const START = "2026-12-24T16:00:00.000Z";
const MIN = 60_000;

const at = (offsetMinutes: number): string =>
  new Date(Date.parse(START) + offsetMinutes * MIN).toISOString();

interface ClockedPillProps {
  startsAt?: string;
  startTime?: string;
  renderedAt?: string;
  ended?: boolean;
}

/** The pill on the room's own clock, wired the way the shell wires it. */
function ClockedPill({
  startsAt = START,
  startTime = "19:00 МСК",
  renderedAt = START,
  ended = false,
}: ClockedPillProps) {
  const minutes = useBroadcastMinutes(startsAt, renderedAt);
  return (
    <BroadcastPill
      minutes={minutes}
      startTime={startTime}
      ended={ended}
      copy={copy}
    />
  );
}

const pill = (props: ClockedPillProps = {}) => (
  <ClockedPill renderedAt={new Date().toISOString()} {...props} />
);

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = "";
});

describe("006 EARS-10: the pill counts from the scheduled start", () => {
  it("006 EARS-10: 40 minutes before the start it names the start time — no «В эфире», no minutes", () => {
    vi.setSystemTime(at(-40));
    render(pill());

    expect(screen.getByText("Начало в 19:00 МСК")).toBeInTheDocument();
    expect(screen.queryByText(copy.liveBadge)).toBeNull();
    expect(screen.queryByTestId("room-live-duration")).toBeNull();
    expect(screen.getByTestId("room-pill").textContent).not.toContain("мин");
  });

  it("006 EARS-10: the open page turns live at the start on its own tick, in the same status element", () => {
    vi.setSystemTime(at(-1));
    render(pill());
    const before = screen.getByRole("status");
    expect(before).toHaveTextContent("Начало в 19:00 МСК");

    act(() => vi.advanceTimersByTime(MIN - 15_000));
    expect(screen.queryByText(copy.liveBadge)).toBeNull();

    act(() => vi.advanceTimersByTime(15_000));
    expect(screen.getByText(copy.liveBadge)).toBeInTheDocument();
    expect(screen.getByTestId("room-live-duration")).toHaveTextContent(
      "· 0 мин",
    );
    expect(screen.queryByText("Начало в 19:00 МСК")).toBeNull();
    // A polite announcement needs the live region to exist BEFORE its text changes.
    expect(screen.getByRole("status")).toBe(before);
  });

  it("006 EARS-10: 5 minutes after the start it reads «5 мин», and keeps counting", () => {
    vi.setSystemTime(at(5));
    render(pill());
    expect(screen.getByTestId("room-live-duration")).toHaveTextContent(
      "· 5 мин",
    );

    act(() => vi.advanceTimersByTime(MIN));
    expect(screen.getByTestId("room-live-duration")).toHaveTextContent(
      "· 6 мин",
    );
  });

  it("006 EARS-10: a moved start counts from the new start, in both directions", () => {
    vi.setSystemTime(at(5));
    const { rerender } = render(pill());

    rerender(pill({ startsAt: at(30), startTime: "19:30 МСК" }));
    expect(screen.getByText("Начало в 19:30 МСК")).toBeInTheDocument();
    expect(screen.queryByTestId("room-live-duration")).toBeNull();

    rerender(pill({ startsAt: at(-10), startTime: "18:50 МСК" }));
    expect(screen.getByTestId("room-live-duration")).toHaveTextContent(
      "· 15 мин",
    );
  });

  it.each([
    ["before the start", -40],
    ["after it", 5],
  ])("006 EARS-7: the ended pill wins %s", (_when, offset) => {
    vi.setSystemTime(at(offset));
    render(pill({ ended: true }));

    expect(screen.getByTestId("room-pill")).toHaveTextContent(copy.endedBadge);
    expect(screen.getByTestId("room-pill").textContent).toBe(copy.endedBadge);
  });
});

describe("006 EARS-10: the server and the first client render agree", () => {
  it.each([
    ["the start", -1000],
    ["a minute", 5 * MIN - 1000],
  ])(
    "006 EARS-10: a clock that crosses %s before hydration raises no mismatch",
    (_what, offsetMs) => {
      const served = Date.parse(START) + offsetMs;
      vi.setSystemTime(served);
      const tree = pill({ renderedAt: new Date(served).toISOString() });
      const host = document.createElement("div");
      host.innerHTML = renderToString(tree);
      document.body.append(host);
      const servedText = host.textContent;

      vi.setSystemTime(served + 2000);
      const onRecoverableError = vi.fn();
      const consoleError = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});
      let root!: Root;
      act(() => {
        root = hydrateRoot(host, tree, { onRecoverableError });
      });

      expect(onRecoverableError).not.toHaveBeenCalled();
      expect(consoleError).not.toHaveBeenCalled();
      expect(host.textContent).not.toBe(servedText);
      act(() => root.unmount());
      consoleError.mockRestore();
    },
  );
});
