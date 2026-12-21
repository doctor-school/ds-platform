import { describe, expect, it } from "vitest";
import { eventMoscowDays } from "./event-days.js";

describe("044 EARS-34 — the Moscow calendar days of an ordinary event", () => {
  it.each([
    ["one evening", "2027-05-10T16:00:00.000Z", 90, ["2027-05-10"]],
    [
      "over midnight in Moscow, one date in UTC",
      "2027-05-10T20:00:00.000Z",
      120,
      ["2027-05-10", "2027-05-11"],
    ],
    [
      "over midnight in UTC, one date in Moscow",
      "2027-05-10T23:00:00.000Z",
      120,
      ["2027-05-11"],
    ],
    [
      "ending exactly at Moscow midnight",
      "2027-05-10T18:00:00.000Z",
      180,
      ["2027-05-10"],
    ],
    [
      "ending one minute after Moscow midnight",
      "2027-05-10T18:00:00.000Z",
      181,
      ["2027-05-10", "2027-05-11"],
    ],
    [
      "longer than a day, over a month end",
      "2027-05-30T06:00:00.000Z",
      3 * 24 * 60,
      ["2027-05-30", "2027-05-31", "2027-06-01", "2027-06-02"],
    ],
  ])("044 EARS-34: %s", (_name, startsAt, durationMin, days) => {
    expect(eventMoscowDays(new Date(startsAt), durationMin)).toEqual(days);
  });
});
