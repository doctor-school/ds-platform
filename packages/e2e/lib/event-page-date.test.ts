import { describe, expect, it } from "vitest";
import { expectedEventPageDate } from "./event-page-date.js";

describe("020 EARS-2 — the date the browser steps expect on the event page (#5214)", () => {
  it.each([
    ["2026-08-28T16:00:00.000Z", "Europe/Moscow", "28 августа"],
    ["2024-09-11T18:00:00.000Z", "Europe/Moscow", "11 сентября 2024"],
    // 00:30 on 1 January 2027 in Moscow, still 31 December in Калининград.
    ["2026-12-31T21:30:00.000Z", "Europe/Moscow", "1 января 2027"],
    ["2026-12-31T21:30:00.000Z", "Europe/Kaliningrad", "31 декабря"],
  ])("020 EARS-2: %s in %s reads «%s»", (startsAt, zone, date) => {
    const now = new Date("2026-08-23T09:00:00.000Z");
    expect(expectedEventPageDate(new Date(startsAt), zone, now)).toBe(date);
  });
});
