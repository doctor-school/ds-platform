import { describe, expect, it } from "vitest";
import {
  formatAdminEventTime,
  moscowTimeOf,
  startFieldValue,
  typedInstant,
} from "./event-time";

const vladivostok = {
  startsAt: "2027-04-23T00:00:00.000Z",
  origin: "platform",
  participationFormat: "offline",
  venueTimeZone: "Asia/Vladivostok",
} as const;

describe("007 EARS-10, EARS-26 — the time of an event in the admin", () => {
  it("007 EARS-26: an in-person event reads by the clock of its city, with the label", () => {
    expect(formatAdminEventTime(vladivostok)).toBe(
      "23 апреля 2027 г., 10:00 МСК+7",
    );
    expect(startFieldValue(vladivostok)).toBe("2027-04-23T10:00");
  });

  it("007 EARS-10: online, hybrid and an in-person event without a city read in МСК", () => {
    for (const event of [
      { ...vladivostok, participationFormat: "online", venueTimeZone: null },
      { ...vladivostok, participationFormat: "hybrid" },
      { ...vladivostok, venueTimeZone: null },
    ] as const) {
      expect(formatAdminEventTime(event)).toBe("23 апреля 2027 г., 03:00 МСК");
      expect(startFieldValue(event)).toBe("2027-04-23T03:00");
    }
  });

  it("007 EARS-27: the line «По Москве» gives the same moment with its own date, and only where the clocks differ", () => {
    const typed = {
      startsAt: "2027-04-23T01:00",
      participationFormat: "offline",
      venueTimeZone: "Asia/Vladivostok",
    } as const;
    expect(moscowTimeOf(typed)).toBe("22 апреля 2027 г., 18:00");
    expect(moscowTimeOf({ ...typed, venueTimeZone: "Europe/Kirov" })).toBe(
      null,
    );
    expect(moscowTimeOf({ ...typed, venueTimeZone: "" })).toBe(null);
    expect(moscowTimeOf({ ...typed, participationFormat: "hybrid" })).toBe(
      null,
    );
    expect(moscowTimeOf({ ...typed, startsAt: "" })).toBe(null);
  });

  it("007 EARS-28: an hour the clocks of the city skip names no moment", () => {
    expect(
      typedInstant({
        startsAt: "2027-03-28T02:30",
        participationFormat: "offline",
        venueTimeZone: "Europe/Berlin",
      }),
    ).toBe(null);
  });
});
