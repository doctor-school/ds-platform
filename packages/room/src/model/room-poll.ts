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

/** The room copy the poll speaks with. */
export type RoomPollTexts = Pick<
  RoomCopy,
  "poll" | "pollVoters" | "pollTimeLeft" | "pollOpened"
>;

export type RoomPollState =
  /** Not voted; `selected` is the choice so far. */
  | { phase: "open"; selected: readonly string[] }
  /** `closed`: the poll closed before this vote was answered. */
  | {
      phase: "sending";
      selected: readonly string[];
      closed?: boolean;
      /** The room repeats an unconfirmed vote by itself (EARS-7). */
      byRoom?: boolean;
    }
  /** The server did not answer: the vote may or may not be stored. */
  | { phase: "unconfirmed"; selected: readonly string[]; closed?: boolean }
  /** Opened again, and it is not known yet whether this viewer has voted. */
  | { phase: "checking" }
  | { phase: "voted"; own: readonly string[]; results: RoomPollResults }
  /** Another choice was refused; `own` is the stored one. */
  | { phase: "refused"; own: readonly string[]; results: RoomPollResults }
  /**
   * `results` is `null` in a closed poll that nobody answered, `undefined` while
   * the results are not known yet.
   */
  | {
      phase: "closed";
      vote: "counted";
      own: readonly string[];
      results: RoomPollResults;
    }
  | {
      phase: "closed";
      /**
       * `refused`: this viewer's vote came after the closing. `unknown`: whether
       * this viewer has voted is not known yet, so the room says nothing of it.
       */
      vote: "none" | "refused" | "unknown";
      results: RoomPollResults | null | undefined;
    };

/** The line about the vote beside the end card of the broadcast (EARS-7). */
export type RoomPollLateVote =
  | { phase: "sending"; byRoom?: boolean }
  | { phase: "unconfirmed" | "accepted" | "refused" }
  /** Another choice of this account is the stored one. */
  | { phase: "otherChoice" };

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

export function isRoomPollClosed(state: RoomPollState): boolean {
  return (
    state.phase === "closed" || ("closed" in state && state.closed === true)
  );
}

/** The layout's poll slot without its content — the wording rules of the canvas. */
export function roomPollSlot(
  state: RoomPollState,
  copy: RoomPollTexts,
): Omit<WebinarRoomPollSlot, "content"> {
  const { poll: text } = copy;
  const open = !isRoomPollClosed(state);
  const awaitsAnswer =
    state.phase === "open" ||
    state.phase === "unconfirmed" ||
    state.phase === "checking";
  const hasResults = "results" in state && Boolean(state.results);
  return {
    tabLabel: text.tab,
    openLabel: text.tabOpen,
    open,
    awaitsAnswer,
    noticeText: open ? text.live : text.closed,
    noticeAction:
      awaitsAnswer && open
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
  copy: RoomPollTexts,
): string | null {
  const { poll: text } = copy;
  if (next === null) return prev === null ? null : "";
  const { state } = next;
  const closed = isRoomPollClosed(state);
  const wasClosed = prev === null || isRoomPollClosed(prev.state);
  if (prev === null || prev.id !== next.id) {
    // Found closed, a poll is not news; but the one open before it has closed too.
    if (closed) return wasClosed ? "" : text.closed;
    // Open, it is news in every phase, `checking` and an old vote included; only
    // what the viewer finds on entry and has answered already is not.
    return prev === null && "own" in state
      ? ""
      : copy.pollOpened(next.question);
  }
  if (state.phase === prev.state.phase && closed === wasClosed) return null;
  if (state.phase === "closed" && state.vote === "refused") {
    return text.notCounted;
  }
  if (closed && !wasClosed) return text.closed;
  if (!closed && wasClosed) return text.reopened;
  switch (state.phase) {
    case "sending":
      // Emptied, or a second failure in the same words would stay silent. The
      // room's own repeat leaves «Опрос закрыт» to be heard out.
      return state.byRoom ? null : "";
    case "unconfirmed":
      return text.unconfirmed;
    case "refused":
      return text.refused;
    case "closed":
      // Closed before: the vote on its way then has been answered now.
      return state.vote === "counted" ? text.accepted : null;
    case "voted":
      // Out of `checking` the vote is an old one, found again.
      return prev.state.phase === "checking" ? null : text.accepted;
    case "open":
    case "checking":
      // Out of `checking` the viewer has no vote: the opening was spoken already.
      // Out of any other phase the poll has been opened again, and the room had
      // not heard of the closing in between.
      return prev.state.phase === "checking" ? null : text.reopened;
  }
}

/** The words of the line about a late vote, seen and spoken alike. */
export function roomPollLateText(
  { phase }: RoomPollLateVote,
  { poll: text }: RoomPollTexts,
): string {
  switch (phase) {
    case "sending":
    case "unconfirmed":
      return text.unconfirmed;
    case "accepted":
      return text.lateAccepted;
    case "refused":
      return text.lateNotCounted;
    case "otherChoice":
      return text.refused;
  }
}

/** What is heard when that line goes from `prev` to `next`; `null`: nothing new. */
export function roomPollLateAnnouncement(
  prev: RoomPollLateVote | null,
  next: RoomPollLateVote | null,
  copy: RoomPollTexts,
): string | null {
  if (next === null || prev?.phase === next.phase) return null;
  if (prev !== null && next.phase === "sending") return next.byRoom ? null : "";
  return roomPollLateText(next, copy);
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
