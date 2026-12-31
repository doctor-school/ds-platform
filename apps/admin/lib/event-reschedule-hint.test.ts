import { describe, expect, it } from "vitest";
import { showsRescheduleHint } from "./event-reschedule-hint";

// 2027-03-04T16:30:00.000Z is 19:30 МСК.
const STORED = "2027-03-04T16:30:00.000Z";
const online = {
  state: "published",
  origin: "platform",
  startsAt: STORED,
  participationFormat: "online",
  venueTimeZone: null,
} as const;
const typed = (startsAt: string) => ({
  startsAt,
  participationFormat: "online" as const,
  venueTimeZone: "",
});

describe("007 EARS-19 — the reschedule hint under the date field", () => {
  it("007 EARS-19: a published event whose start field differs from the stored instant shows the hint", () => {
    expect(showsRescheduleHint(online, typed("2027-03-11T19:30"))).toBe(true);
  });

  it("007 EARS-19: the stored instant, an empty field or a non-published event shows no hint", () => {
    expect(showsRescheduleHint(online, typed("2027-03-04T19:30"))).toBe(false);
    expect(showsRescheduleHint(online, typed(""))).toBe(false);
    for (const state of ["draft", "live", "ended", "hidden"] as const) {
      expect(
        showsRescheduleHint({ ...online, state }, typed("2027-03-11T19:30")),
      ).toBe(false);
    }
    expect(showsRescheduleHint(undefined, typed("2027-03-11T19:30"))).toBe(
      false,
    );
  });
});

describe("007 EARS-28 — the hint follows the moment, whatever changed it", () => {
  // 10:00 in Moscow, in person.
  const moscow = {
    state: "published",
    origin: "platform",
    startsAt: "2027-04-23T07:00:00.000Z",
    participationFormat: "offline",
    venueTimeZone: "Europe/Moscow",
  } as const;
  const at = (startsAt: string, venueTimeZone: string) => ({
    startsAt,
    participationFormat: "offline" as const,
    venueTimeZone,
  });

  it("007 EARS-28: a city in another zone with the same hours shows it", () => {
    expect(
      showsRescheduleHint(moscow, at("2027-04-23T10:00", "Asia/Vladivostok")),
    ).toBe(true);
  });

  it("007 EARS-28: hours corrected to the same moment, or a city of the same zone, show none", () => {
    expect(
      showsRescheduleHint(moscow, at("2027-04-23T17:00", "Asia/Vladivostok")),
    ).toBe(false);
    expect(
      showsRescheduleHint(moscow, at("2027-04-23T10:00", "Europe/Simferopol")),
    ).toBe(false);
  });

  it("007 EARS-28: the untouched second of two repeated hours is no change", () => {
    // 1 November 2026, New York: 01:30 happens twice; the second is 06:30Z.
    const repeated = {
      ...moscow,
      startsAt: "2026-11-01T06:30:00.000Z",
      venueTimeZone: "America/New_York",
    };
    expect(
      showsRescheduleHint(repeated, at("2026-11-01T01:30", "America/New_York")),
    ).toBe(false);
  });
});
