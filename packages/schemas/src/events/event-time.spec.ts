import { describe, expect, it } from "vitest";
import {
  compareEventsAsShown,
  eventDayCount,
  MOSCOW_TIME_ZONE,
  formatEventTime,
} from "./event-time.js";
import { formatDoctorEventsFeedDayLabel } from "./doctor-events-feed.schema.js";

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
      venueTimeZone: null,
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
      venueTimeZone: null,
      viewerZone: "Asia/Yekaterinburg",
    });
    expect(shown).toMatchObject({ time: "21:00", zoneLabel: "МСК+2" });
  });

  it("004 EARS-12: a Kolkata viewer of a hybrid event reads a difference that is not whole hours as МСК+2:30", () => {
    const shown = formatEventTime({
      startsAt: EVENING,
      participationFormat: "hybrid",
      venueTimeZone: null,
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
    "004 EARS-12: an offline event without a city reads «МСК» for a viewer in %s",
    (viewerZone) => {
      const shown = formatEventTime({
        startsAt: EVENING,
        participationFormat: "offline",
        venueTimeZone: null,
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
      venueTimeZone: null,
      viewerZone: MOSCOW_TIME_ZONE,
    });
    const london = formatEventTime({
      startsAt: ONE_AM_MSK,
      participationFormat: "online",
      venueTimeZone: null,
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

describe("the date with its year (004 EARS-12, #5311)", () => {
  it("004 EARS-12: the full date and the day label carry the year without «г.», in every year", () => {
    for (const [startsAt, fullDate, dayLabel] of [
      [EVENING, "16 июля 2026", "16 июля 2026, четверг"],
      ["2021-09-28T16:00:00Z", "28 сентября 2021", "28 сентября 2021, вторник"],
      ["2031-05-01T16:00:00Z", "1 мая 2031", "1 мая 2031, четверг"],
    ] as const) {
      expect(
        formatEventTime({ startsAt, viewerZone: MOSCOW_TIME_ZONE }),
      ).toMatchObject({ fullDate, dayLabel });
    }
  });

  it("004 EARS-12: the year is that of the zone shown", () => {
    // 01:00 МСК on 1 January 2027, still 2026 in London.
    const newYear = {
      startsAt: "2026-12-31T22:00:00Z",
      participationFormat: "online",
      venueTimeZone: null,
    } as const;
    expect(
      formatEventTime({ ...newYear, viewerZone: MOSCOW_TIME_ZONE }).fullDate,
    ).toBe("1 января 2027");
    expect(
      formatEventTime({ ...newYear, viewerZone: "Europe/London" }).fullDate,
    ).toBe("31 декабря 2026");
  });

  it("019 EARS-2: the day label of the doctor feed read carries the year", () => {
    expect(formatDoctorEventsFeedDayLabel("2026-09-12")).toBe(
      "12 сентября 2026, суббота",
    );
  });
});

describe("the time of the city of an in-person event (004 EARS-12, #2547)", () => {
  // 10:00 on 23 April 2027 in Владивосток.
  const VLADIVOSTOK_TEN = "2027-04-23T00:00:00.000Z";

  it.each([
    "Europe/Moscow",
    "Asia/Vladivostok",
    "America/New_York",
    "Pacific/Kiritimati",
  ])(
    "004 EARS-12: an in-person event in Владивосток reads 10:00 МСК+7 for a viewer in %s",
    (viewerZone) => {
      expect(
        formatEventTime({
          startsAt: VLADIVOSTOK_TEN,
          participationFormat: "offline",
          venueTimeZone: "Asia/Vladivostok",
          viewerZone,
        }),
      ).toMatchObject({
        date: "23 апреля",
        time: "10:00",
        zoneLabel: "МСК+7",
        groupDay: "2027-04-23",
        groupMonth: "2027-04",
      });
    },
  );

  it("004 EARS-12: the day and the month are those of the city, not of Moscow", () => {
    // 08:00 on 1 May in Петропавловск-Камчатский, 23:00 on 30 April in Moscow.
    expect(
      formatEventTime({
        startsAt: "2027-04-30T20:00:00.000Z",
        participationFormat: "offline",
        venueTimeZone: "Asia/Kamchatka",
        viewerZone: MOSCOW_TIME_ZONE,
      }),
    ).toMatchObject({
      time: "08:00",
      groupDay: "2027-05-01",
      groupMonth: "2027-05",
    });
  });

  it.each([
    ["Europe/Moscow", "2027-01-15T09:00:00Z", "МСК"],
    ["Asia/Vladivostok", "2027-01-15T09:00:00Z", "МСК+7"],
    ["Europe/Kaliningrad", "2027-01-15T09:00:00Z", "МСК−1"],
    ["Asia/Kolkata", "2027-01-15T09:00:00Z", "МСК+2:30"],
    ["Europe/Berlin", "2027-01-15T09:00:00Z", "МСК−2"],
    ["Europe/Berlin", "2027-07-15T09:00:00Z", "МСК−1"],
  ])(
    "004 EARS-12: a city in %s at %s is labelled %s",
    (venueTimeZone, startsAt, zoneLabel) => {
      expect(
        formatEventTime({
          startsAt,
          participationFormat: "offline",
          venueTimeZone,
          viewerZone: "Asia/Tokyo",
        }).zoneLabel,
      ).toBe(zoneLabel);
    },
  );

  it.each(["online", "hybrid"] as const)(
    "004 EARS-12: the city of a %s event does not change the viewer's time",
    (participationFormat) => {
      expect(
        formatEventTime({
          startsAt: VLADIVOSTOK_TEN,
          participationFormat,
          venueTimeZone: "Asia/Vladivostok",
          viewerZone: MOSCOW_TIME_ZONE,
        }),
      ).toMatchObject({ time: "03:00", zoneLabel: "МСК" });
    },
  );
});

describe("compareEventsAsShown (004 EARS-12 «Order inside a day»)", () => {
  const event = (
    id: string,
    startsAt: string,
    venueTimeZone: string | null,
    state = "published",
  ) => ({
    id,
    startsAt,
    state,
    venueTimeZone,
    participationFormat: "offline" as const,
  });

  it("004 EARS-12: live first, then by the time shown and not by the instant; days in calendar order", () => {
    // 24 April: 12:30 in Новосибирск is an earlier instant than 10:00 in Moscow.
    const novosibirsk = event(
      "nsk",
      "2027-04-24T05:30:00Z",
      "Asia/Novosibirsk",
    );
    const moscow = event("msk", "2027-04-24T07:00:00Z", "Europe/Moscow");
    const live = event("live", "2027-04-24T15:00:00Z", null, "live");
    // 1:00 on 25 April in Владивосток — still 24 April in Moscow.
    const nextDay = event("vvo", "2027-04-24T15:00:00Z", "Asia/Vladivostok");
    expect(
      [nextDay, novosibirsk, moscow, live]
        .sort(compareEventsAsShown(MOSCOW_TIME_ZONE))
        .map((item) => item.id),
    ).toEqual(["live", "msk", "nsk", "vvo"]);
  });

  it("004 EARS-12: equal shown times go by the instant, then by the id", () => {
    const later = event("a", "2027-04-24T07:00:00Z", "Europe/Moscow");
    const earlier = event("z", "2027-04-24T00:00:00Z", "Asia/Vladivostok");
    const twin = event("b", "2027-04-24T07:00:00Z", "Europe/Moscow");
    expect(
      [twin, later, earlier]
        .sort(compareEventsAsShown(MOSCOW_TIME_ZONE))
        .map((item) => item.id),
    ).toEqual(["z", "a", "b"]);
  });
});

describe("eventDayCount (004 EARS-22)", () => {
  // 10:00 on 23 April 2027 in Владивосток, still 03:00 in Moscow.
  const days = (
    durationMin: number,
    over: Partial<Parameters<typeof eventDayCount>[0]> = {},
  ) =>
    eventDayCount({
      startsAt: "2027-04-23T00:00:00Z",
      participationFormat: "offline",
      venueTimeZone: "Asia/Vladivostok",
      durationMin,
      ...over,
    });

  it.each([
    ["10:00 to 18:00 the next day", 32 * 60, 2],
    ["10:00 to 00:00 — the last minute is of the first day", 14 * 60, 1],
    ["10:00 to 00:01", 14 * 60 + 1, 2],
    ["a full 48 hours ends on a third day", 2880, 3],
    ["14 days", 20_160, 15],
    ["90 minutes", 90, 1],
  ])("004 EARS-22: %s", (_name, minutes, expected) => {
    expect(days(minutes)).toBe(expected);
  });

  it("004 EARS-22: a meeting that ends after midnight is one day up to 12 hours", () => {
    const evening = { startsAt: "2027-04-23T09:00:00Z" }; // 19:00
    expect(days(330, evening)).toBe(1);
    expect(days(720, evening)).toBe(1);
    expect(days(721, evening)).toBe(2);
  });

  it("004 EARS-22: the days are counted by the clock of the city, and by Moscow's without one", () => {
    // 15 hours: to 01:00 of the next day in the city, to 18:00 in Moscow.
    expect(days(15 * 60)).toBe(2);
    expect(days(15 * 60, { venueTimeZone: null })).toBe(1);
  });

  it("004 EARS-22: an online or hybrid event is never over several days", () => {
    expect(days(1440, { participationFormat: "online" })).toBe(1);
    expect(days(1440, { participationFormat: "hybrid" })).toBe(1);
  });
});
