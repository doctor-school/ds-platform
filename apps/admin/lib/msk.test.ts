import { describe, expect, it } from "vitest";
import { formatMskDateTime } from "./msk";

/**
 * 007 EARS-10 — the admin МСК presentation. Every absolute date/time renders in
 * `Europe/Moscow` from the stored canonical instant and never drifts to the
 * operator's local timezone. The formatter pins `timeZone: "Europe/Moscow"`, so
 * these assertions hold regardless of the machine's TZ (the same property the
 * Playwright `timezoneId` override asserts in the browser).
 */
describe("007 EARS-10 admin МСК formatting", () => {
  it("EARS-10: renders a canonical instant in Europe/Moscow (UTC+3), not UTC", () => {
    // 19:00 МСК on 2026-07-17 == 16:00Z; the label must read 19:00, not 16:00.
    const label = formatMskDateTime("2026-07-17T16:00:00.000Z");
    expect(label).toContain("19:00");
    expect(label).toContain("2026");
    expect(label).not.toContain("16:00");
  });
});
