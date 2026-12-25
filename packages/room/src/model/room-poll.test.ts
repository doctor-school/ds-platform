import { describe, expect, it } from "vitest";

import { roomCopyRu } from "../copy/room-copy-ru";
import { roomPollSlot, type RoomPollState } from "./room-poll";

const copy = roomCopyRu({ brandHome: "На главную" });
const results = { percents: { a: 100 }, voters: null };
const { answer, showPoll, showResults } = copy.poll;

/** The wording rules of the canvas `renderVals` (`hintText`, `hintButton`, `waits`, `pollLive`). */
describe("052 roomPollSlot — the tab and the line of a poll", () => {
  it.each<[RoomPollState, boolean, boolean, string]>([
    [{ phase: "open", selected: [] }, true, true, answer],
    [{ phase: "unconfirmed", selected: ["a"] }, true, true, answer],
    [{ phase: "checking" }, true, true, answer],
    [{ phase: "sending", selected: ["a"] }, true, false, showPoll],
    [{ phase: "voted", own: ["a"], results }, true, false, showResults],
    [{ phase: "refused", own: ["a"], results }, true, false, showResults],
    [
      { phase: "closed", vote: "counted", own: ["a"], results },
      false,
      false,
      showResults,
    ],
    [{ phase: "closed", vote: "none", results }, false, false, showResults],
    [{ phase: "closed", vote: "refused", results }, false, false, showResults],
    [{ phase: "closed", vote: "none", results: null }, false, false, showPoll],
    [{ phase: "closed", vote: "unknown", results }, false, false, showResults],
    [
      { phase: "closed", vote: "refused", results: undefined },
      false,
      false,
      showPoll,
    ],
    [
      { phase: "unconfirmed", selected: ["a"], closed: true },
      false,
      true,
      showPoll,
    ],
    [
      { phase: "sending", selected: ["a"], closed: true },
      false,
      false,
      showPoll,
    ],
  ])("052 EARS-11: %j", (state, open, awaitsAnswer, noticeAction) => {
    expect(roomPollSlot(state, copy)).toMatchObject({
      open,
      awaitsAnswer,
      noticeText: open ? copy.poll.live : copy.poll.closed,
      noticeAction,
    });
  });
});
