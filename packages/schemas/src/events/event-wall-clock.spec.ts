import { describe, expect, it } from "vitest";
import {
  instantToWallClock,
  isTimeZoneName,
  minutesToTypedEnd,
  wallClockOfEnd,
  wallClockToInstant,
} from "./event-wall-clock.js";

/** 007-design «Amendment — 2026-12-29» → Tests: the wall-clock conversion. */
describe("wallClockToInstant (007 EARS-26, EARS-28)", () => {
  it.each([
    // [local, zone, instant]
    ["2027-04-23T10:00", "Asia/Vladivostok", "2027-04-23T00:00:00.000Z"],
    ["2027-04-23T10:00", "Europe/Moscow", "2027-04-23T07:00:00.000Z"],
    ["2027-05-01T08:00", "Asia/Kamchatka", "2027-04-30T20:00:00.000Z"],
    ["2027-01-15T10:00", "Asia/Kolkata", "2027-01-15T04:30:00.000Z"],
    ["2027-07-15T10:00", "America/New_York", "2027-07-15T14:00:00.000Z"],
    ["2027-01-15T10:00", "America/New_York", "2027-01-15T15:00:00.000Z"],
    // Moscow lived by UTC+4 from 2011 to 2014.
    ["2012-06-01T10:00", "Europe/Moscow", "2012-06-01T06:00:00.000Z"],
    // The last minute before Berlin's clocks go forward, and the first after.
    ["2027-03-28T01:59", "Europe/Berlin", "2027-03-28T00:59:00.000Z"],
    ["2027-03-28T03:00", "Europe/Berlin", "2027-03-28T01:00:00.000Z"],
  ])("007 EARS-26: %s in %s is %s, and back", (local, zone, instant) => {
    expect(wallClockToInstant(local, zone)?.toISOString()).toBe(instant);
    expect(instantToWallClock(new Date(instant), zone)).toBe(local);
  });

  it.each([
    ["2027-03-28T02:00", "Europe/Berlin"],
    ["2027-03-28T02:59", "Europe/Berlin"],
    ["2027-03-14T02:30", "America/New_York"],
  ])(
    "007 EARS-26: %s in %s is an hour the clocks skip, so it is no instant",
    (l, z) => {
      expect(wallClockToInstant(l, z)).toBeNull();
    },
  );

  it.each([
    ["2027-10-31T02:30", "Europe/Berlin", "2027-10-31T00:30:00.000Z"],
    ["2027-11-07T01:30", "America/New_York", "2027-11-07T05:30:00.000Z"],
  ])(
    "007 EARS-26: %s occurs twice in %s and is the first of the two",
    (local, zone, instant) => {
      expect(wallClockToInstant(local, zone)?.toISOString()).toBe(instant);
    },
  );

  it.each(["2027-02-30T10:00", "2027-13-01T10:00", "2027-04-23T24:00", "nope"])(
    "007 EARS-26: %s is not a date and time",
    (local) => {
      expect(wallClockToInstant(local, "Europe/Moscow")).toBeNull();
    },
  );
});

describe("minutesToTypedEnd (007 EARS-27)", () => {
  it.each([
    // [start, end typed, zone, minutes]
    ["2027-04-23T00:00:00Z", "2027-04-24T18:00", "Asia/Vladivostok", 1920],
    ["2027-04-23T07:00:00Z", "2027-04-23T10:00", "Europe/Moscow", 0],
    ["2027-04-23T07:00:00Z", "2027-04-22T18:00", "Europe/Moscow", -960],
    // Berlin's clocks go forward on 28 March and back on 31 October.
    ["2027-03-27T09:00:00Z", "2027-03-28T10:00", "Europe/Berlin", 23 * 60],
    ["2027-10-30T08:00:00Z", "2027-10-31T10:00", "Europe/Berlin", 25 * 60],
  ])("007 EARS-27: from %s to %s in %s", (start, end, zone, minutes) => {
    expect(minutesToTypedEnd(new Date(start), end, zone, null)).toBe(minutes);
    expect(wallClockOfEnd(new Date(start), minutes, zone)).toBe(end);
  });

  it("007 EARS-27: an end the clocks skip names no length", () => {
    expect(
      minutesToTypedEnd(
        new Date("2027-03-27T09:00:00Z"),
        "2027-03-28T02:30",
        "Europe/Berlin",
        null,
      ),
    ).toBeNull();
  });

  it("007 EARS-27: an end that reads as the stored one keeps the stored length: seconds of the start, the second of two repeated hours", () => {
    const withSeconds = new Date("2027-04-23T07:00:30Z");
    expect(
      minutesToTypedEnd(withSeconds, "2027-04-23T11:30", "Europe/Moscow", 90),
    ).toBe(90);
    expect(
      minutesToTypedEnd(withSeconds, "2027-04-23T12:00", "Europe/Moscow", 90),
    ).toBe(120);
    // 01:30 to the second 02:30 is two hours; the first one is one hour away.
    const night = new Date("2027-10-30T23:30:00Z");
    const typed = ["2027-10-31T02:30", "Europe/Berlin"] as const;
    expect(minutesToTypedEnd(night, ...typed, 120)).toBe(120);
    expect(minutesToTypedEnd(night, ...typed, null)).toBe(60);
  });
});

describe("isTimeZoneName (007 EARS-26)", () => {
  it.each(["Europe/Berlin", "Asia/Calcutta", "Asia/Kolkata", "UTC"])(
    "007 EARS-26: %s is a zone",
    (zone) => expect(isTimeZoneName(zone)).toBe(true),
  );
  it.each(["Mars/Olympus", "+05:00", "-03:00", "05:00", "", " Europe/Berlin"])(
    "007 EARS-26: «%s» is not",
    (zone) => expect(isTimeZoneName(zone)).toBe(false),
  );
});
