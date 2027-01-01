import { describe, expect, it } from "vitest";
import { expectedEventDate } from "./event-date.js";

describe("004 EARS-12 — the date the browser steps expect of an event (#5214, #5311)", () => {
  it.each([
    ["2026-08-28T16:00:00.000Z", "Europe/Moscow", "28 августа 2026"],
    ["2024-09-11T18:00:00.000Z", "Europe/Moscow", "11 сентября 2024"],
    // 00:30 on 1 January 2027 in Moscow, still 31 December in Калининград.
    ["2026-12-31T21:30:00.000Z", "Europe/Moscow", "1 января 2027"],
    ["2026-12-31T21:30:00.000Z", "Europe/Kaliningrad", "31 декабря 2026"],
  ])("004 EARS-12: %s in %s reads «%s»", (startsAt, zone, date) => {
    expect(expectedEventDate(new Date(startsAt), zone)).toBe(date);
  });
});
