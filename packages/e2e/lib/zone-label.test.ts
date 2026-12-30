import { describe, expect, it } from "vitest";
import { expectedZoneLabel, wholeZoneLabel } from "./zone-label.js";

describe("004 EARS-12 — the zone label the browser steps expect", () => {
  it.each([
    ["Europe/Moscow", "2027-01-15T16:00:00.000Z", "МСК"],
    ["Asia/Vladivostok", "2027-01-15T16:00:00.000Z", "МСК+7"],
    ["Asia/Kolkata", "2027-01-15T16:00:00.000Z", "МСК+2:30"],
    ["America/New_York", "2027-01-15T01:00:00.000Z", "МСК\u22128"],
    ["Europe/Berlin", "2027-07-15T16:00:00.000Z", "МСК\u22121"],
  ])("004 EARS-12: %s at %s expects «%s»", (zone, startsAt, label) => {
    expect(expectedZoneLabel(new Date(startsAt), zone)).toBe(label);
  });

  it("004 EARS-12: a whole label is not matched inside a longer one", () => {
    expect("19:00 (МСК) · 90 минут").toMatch(wholeZoneLabel("МСК"));
    expect("21:00 МСК+2").not.toMatch(wholeZoneLabel("МСК"));
    expect("16:00 МСК\u22123").not.toMatch(wholeZoneLabel("МСК"));
    expect("21:30 МСК+2:30").not.toMatch(wholeZoneLabel("МСК+2"));
    expect("19:00МСК16 июля").toMatch(wholeZoneLabel("МСК"));
    expect("21:00 МСК+2 · пт").toMatch(wholeZoneLabel("МСК+2"));
  });
});
