import { describe, expect, it } from "vitest";
import { showsRescheduleHint } from "./event-reschedule-hint";

// 2027-03-04T16:30:00.000Z is 19:30 МСК.
const STORED = "2027-03-04T16:30:00.000Z";

describe("007 EARS-19 — the reschedule hint under the date field", () => {
  it("007 EARS-19: a published event whose start field differs from the stored instant shows the hint", () => {
    expect(
      showsRescheduleHint(
        { state: "published", startsAt: STORED },
        "2027-03-11T19:30",
      ),
    ).toBe(true);
  });

  it("007 EARS-19: the stored instant, an empty field or a non-published event shows no hint", () => {
    expect(
      showsRescheduleHint(
        { state: "published", startsAt: STORED },
        "2027-03-04T19:30",
      ),
    ).toBe(false);
    expect(
      showsRescheduleHint({ state: "published", startsAt: STORED }, ""),
    ).toBe(false);
    for (const state of ["draft", "live", "ended", "hidden"] as const) {
      expect(
        showsRescheduleHint({ state, startsAt: STORED }, "2027-03-11T19:30"),
      ).toBe(false);
    }
    expect(showsRescheduleHint(undefined, "2027-03-11T19:30")).toBe(false);
  });
});
