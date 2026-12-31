import { describe, expect, it } from "vitest";
import { eventCalendarDays } from "./event-days.js";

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
    expect(
      eventCalendarDays({
        startsAt: new Date(startsAt),
        durationMin,
        participationFormat: "online",
        venueTimeZone: null,
      }),
    ).toEqual(days);
  });
});

describe("044 EARS-34 (V-43) — whose calendar the days are", () => {
  const event = (
    startsAt: string,
    durationMin: number,
    participationFormat: "online" | "offline" | "hybrid",
    venueTimeZone: string | null,
  ) =>
    eventCalendarDays({
      startsAt: new Date(startsAt),
      durationMin,
      participationFormat,
      venueTimeZone,
    });
  // 08:00 on 1 May in Петропавловск-Камчатский, 23:00 on 30 April in Moscow.
  const MORNING = "2027-04-30T20:00:00.000Z";

  it("044 EARS-34: an in-person event has the days of its city", () => {
    expect(event(MORNING, 240, "offline", "Asia/Kamchatka")).toEqual([
      "2027-05-01",
    ]);
  });

  it("044 EARS-34: an in-person event without a city has Moscow days", () => {
    expect(event(MORNING, 240, "offline", null)).toEqual([
      "2027-04-30",
      "2027-05-01",
    ]);
  });

  it.each(["online", "hybrid"] as const)(
    "044 EARS-34: a %s event has Moscow days, whatever its city",
    (format) => {
      expect(event(MORNING, 240, format, "Asia/Kamchatka")).toEqual([
        "2027-04-30",
        "2027-05-01",
      ]);
    },
  );

  it("044 EARS-34: a day of 25 or 23 hours abroad is still one day", () => {
    // Berlin's clocks go back on 31 October and forward on 28 March 2027.
    expect(
      event(
        "2027-10-30T08:00:00.000Z",
        3 * 24 * 60,
        "offline",
        "Europe/Berlin",
      ),
    ).toEqual(["2027-10-30", "2027-10-31", "2027-11-01", "2027-11-02"]);
    expect(
      event("2027-03-27T22:30:00.000Z", 25 * 60, "offline", "Europe/Berlin"),
    ).toEqual(["2027-03-27", "2027-03-28", "2027-03-29"]);
  });
});
