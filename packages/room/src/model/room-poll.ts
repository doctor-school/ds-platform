import type { WebinarRoomPollSlot } from "@ds/design-system/webinar-room";

import type { RoomCopy } from "../copy/room-copy";

/**
 * 052 EARS-5 / 6 / 8 / 11 — what the room shows of a poll, and the pure rules over
 * it: the tab and the line of the layout, the spoken announcements, the time left.
 *
 * The states are those of the approved canvas `design-source/unit-room-poll.dc.html`.
 * The choice and the state of sending are HERE and not in the block: the block
 * leaves the screen with its tab, while a vote on its way goes on.
 */

export interface RoomPollOption {
  id: string;
  text: string;
}

export interface RoomPollResults {
  /** Whole percents of voters by option id; an absent option has 0. */
  percents: Readonly<Record<string, number>>;
  /** `null` where the event hides its number of participants (006 EARS-19). */
  voters: number | null;
}

export type RoomPollState =
  /** Not voted; `selected` is the choice so far. */
  | { phase: "open"; selected: readonly string[] }
  | { phase: "sending"; selected: readonly string[] }
  /** The server did not answer: the vote may or may not be stored. */
  | { phase: "unconfirmed"; selected: readonly string[] }
  /** Opened again, and it is not known yet whether this viewer has voted. */
  | { phase: "checking" }
  | { phase: "voted"; own: readonly string[]; results: RoomPollResults }
  /** Another choice was refused; `own` is the stored one. */
  | { phase: "refused"; own: readonly string[]; results: RoomPollResults }
  /** `results` is `null` in a closed poll that nobody answered. */
  | {
      phase: "closed";
      vote: "counted";
      own: readonly string[];
      results: RoomPollResults;
    }
  | {
      phase: "closed";
      /** `refused`: this viewer's vote came after the closing. */
      vote: "none" | "refused";
      results: RoomPollResults | null;
    };

export interface RoomPollView {
  id: string;
  question: string;
  /** Several answers allowed. */
  multiple: boolean;
  options: readonly RoomPollOption[];
  /** The deadline by the server's clock, epoch ms; `null` without a limit. */
  closesAt: number | null;
  state: RoomPollState;
}

/** The layout's poll slot without its content — the wording rules of the canvas. */
export function roomPollSlot(
  state: RoomPollState,
  copy: RoomCopy,
): Omit<WebinarRoomPollSlot, "content"> {
  const { poll: text } = copy;
  const open = state.phase !== "closed";
  const awaitsAnswer =
    state.phase === "open" ||
    state.phase === "unconfirmed" ||
    state.phase === "checking";
  const hasResults = "results" in state && state.results !== null;
  return {
    tabLabel: text.tab,
    openLabel: text.tabOpen,
    open,
    awaitsAnswer,
    noticeText: open ? text.live : text.closed,
    noticeAction: awaitsAnswer
      ? text.answer
      : hasResults
        ? text.showResults
        : text.showPoll,
  };
}

/**
 * EARS-11 — what assistive technology hears when the poll goes from `prev` to
 * `next`; `null` leaves the last words standing. Numbers are never spoken, so a
 * change of percents or of the voters' number says nothing.
 */
export function roomPollAnnouncement(
  prev: RoomPollView | null,
  next: RoomPollView | null,
  copy: RoomCopy,
): string | null {
  const { poll: text } = copy;
  if (next === null) return prev === null ? null : "";
  const { state } = next;
  if (prev === null || prev.id !== next.id) {
    // An entry into a poll already answered or closed is not news.
    return state.phase === "open" ? copy.pollOpened(next.question) : "";
  }
  if (state.phase === prev.state.phase) return null;
  if (state.phase === "closed") {
    return state.vote === "refused" ? text.notCounted : text.closed;
  }
  if (prev.state.phase === "closed") return text.reopened;
  switch (state.phase) {
    case "sending":
      // Emptied, or a second failure in the same words would stay silent.
      return "";
    case "unconfirmed":
      return text.unconfirmed;
    case "refused":
      return text.refused;
    case "voted":
      // Out of `checking` the vote is an old one, found again.
      return prev.state.phase === "checking" ? null : text.accepted;
    default:
      return null;
  }
}

/** Whole seconds until the deadline by the server's clock, never below zero. */
export function roomPollSecondsLeft(
  closesAt: number,
  serverOffsetMs: number,
  deviceNow: number,
): number {
  return Math.max(0, Math.ceil((closesAt - deviceNow - serverOffsetMs) / 1000));
}

/** «2:41», and «1:02:41» from an hour on. */
export function formatPollTime(seconds: number): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = pad(seconds % 60);
  return h > 0 ? `${h}:${pad(m)}:${s}` : `${m}:${s}`;
}
