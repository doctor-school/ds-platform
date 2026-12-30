import { describe, expect, it } from "vitest";
import { MOSCOW_TIME_ZONE, formatEventTime } from "./event-time.js";

/**
 * 004 EARS-12 as amended 2026-12-29 — the one event-time formatter. Every
 * expectation names the zone explicitly, so the table holds on any host zone
 * (the suite is also run under `TZ=America/New_York`).
 */

// 2026-07-16 19:00 МСК (16:00Z) — a Thursday.
const EVENING = "2026-07-16T16:00:00.000Z";
// 2026-07-17 01:00 МСК (2026-07-16 22:00Z) — the previous day in London.
const ONE_AM_MSK = "2026-07-16T22:00:00.000Z";

describe("formatEventTime (004 EARS-12)", () => {
  it("004 EARS-12: a Moscow viewer of an online event reads the time labelled «МСК»", () => {
    const shown = formatEventTime({
      startsAt: EVENING,
      participationFormat: "online",
      viewerZone: MOSCOW_TIME_ZONE,
    });
    expect(shown).toMatchObject({
      date: "16 июля",
      time: "19:00",
      zoneLabel: "МСК",
      groupDay: "2026-07-16",
      groupMonth: "2026-07",
    });
  });

  it("004 EARS-12: a Yekaterinburg viewer of an online event reads it in МСК+2", () => {
    const shown = formatEventTime({
      startsAt: EVENING,
      participationFormat: "online",
      viewerZone: "Asia/Yekaterinburg",
    });
    expect(shown).toMatchObject({ time: "21:00", zoneLabel: "МСК+2" });
  });

  it("004 EARS-12: a Kolkata viewer of a hybrid event reads a difference that is not whole hours as МСК+2:30", () => {
    const shown = formatEventTime({
      startsAt: EVENING,
      participationFormat: "hybrid",
      viewerZone: "Asia/Kolkata",
    });
    expect(shown).toMatchObject({ time: "21:30", zoneLabel: "МСК+2:30" });
  });

  it.each([
    "Europe/Moscow",
    "Asia/Yekaterinburg",
    "Asia/Kolkata",
    "Europe/London",
    "America/New_York",
    "UTC",
  ])(
    "004 EARS-12: an offline event reads «МСК» for a viewer in %s",
    (viewerZone) => {
      const shown = formatEventTime({
        startsAt: EVENING,
        participationFormat: "offline",
        viewerZone,
      });
      expect(shown).toMatchObject({
        date: "16 июля",
        time: "19:00",
        zoneLabel: "МСК",
        groupDay: "2026-07-16",
      });
    },
  );

  it("004 EARS-12: a 01:00 МСК online event groups on the previous day for a London viewer", () => {
    const moscow = formatEventTime({
      startsAt: ONE_AM_MSK,
      participationFormat: "online",
      viewerZone: MOSCOW_TIME_ZONE,
    });
    const london = formatEventTime({
      startsAt: ONE_AM_MSK,
      participationFormat: "online",
      viewerZone: "Europe/London",
    });
    expect(moscow.groupDay).toBe("2026-07-17");
    expect(london).toMatchObject({
      date: "16 июля",
      time: "23:00",
      zoneLabel: "МСК−2",
      groupDay: "2026-07-16",
      groupMonth: "2026-07",
    });
  });

  // «−» is U+2212, written as an escape so that a hyphen cannot pass for it.
  it.each([
    ["Europe/Moscow", "2027-01-15T12:00:00.000Z", "МСК"],
    ["Europe/Minsk", "2027-01-15T12:00:00.000Z", "МСК"],
    ["Asia/Vladivostok", "2027-01-15T12:00:00.000Z", "МСК+7"],
    ["Europe/Kaliningrad", "2027-01-15T12:00:00.000Z", "МСК\u22121"],
    ["Asia/Kolkata", "2027-01-15T12:00:00.000Z", "МСК+2:30"],
    ["America/St_Johns", "2027-01-15T12:00:00.000Z", "МСК\u22126:30"],
    ["Pacific/Chatham", "2027-01-15T12:00:00.000Z", "МСК+10:45"],
    // A zone at the offset of UTC, by name and by its winter time.
    ["UTC", "2027-01-15T12:00:00.000Z", "МСК\u22123"],
    ["Europe/London", "2027-01-15T12:00:00.000Z", "МСК\u22123"],
    // Daylight saving: the label is the one of the event's own start.
    ["Europe/Berlin", "2027-01-15T12:00:00.000Z", "МСК\u22122"],
    ["Europe/Berlin", "2027-07-15T12:00:00.000Z", "МСК\u22121"],
    // Moscow lived by UTC+4 from 2011 to 2014: its own offset is read at the
    // start instant too.
    ["Europe/Moscow", "2013-06-15T12:00:00.000Z", "МСК"],
    ["Asia/Yekaterinburg", "2013-06-15T12:00:00.000Z", "МСК+2"],
    ["Europe/Berlin", "2013-01-15T12:00:00.000Z", "МСК\u22123"],
  ])(
    "004 EARS-12: the zone label counts from Moscow time at the start of the event — %s at %s reads «%s»",
    (viewerZone, startsAt, label) => {
      for (const participationFormat of ["online", "hybrid"] as const) {
        expect(
          formatEventTime({ startsAt, participationFormat, viewerZone })
            .zoneLabel,
        ).toBe(label);
      }
    },
  );

  it("004 EARS-12: the Moscow-pinned callers (admin, mail) get the long date, weekdays and month header of the same instant", () => {
    const shown = formatEventTime({
      startsAt: new Date(EVENING),
      viewerZone: MOSCOW_TIME_ZONE,
    });
    expect(shown).toMatchObject({
      dateWithYear: "16 июля 2026 г.",
      weekday: "четверг",
      weekdayShort: "чт",
      monthLabel: "Июль 2026",
      zoneLabel: "МСК",
    });
  });
});
