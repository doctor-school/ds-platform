import { describe, expect, it } from "vitest";
import {
  AIR_WINDOW_MS,
  eventHasPassed,
  eventIsStillOnAir,
} from "./still-to-come.js";

const NOW = new Date("2026-12-16T12:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const startedAgo = (ms: number) => new Date(NOW.getTime() - ms);

describe("024 EARS-58 — eventHasPassed", () => {
  it("EARS-58: an ended and an archived event have passed whatever the clock says", () => {
    for (const state of ["ended", "in_archive"] as const)
      expect(
        eventHasPassed(
          { state, startsAt: startedAgo(-HOUR), durationMin: 60 },
          NOW,
        ),
      ).toBe(true);
  });

  it("EARS-58: a published event has passed only when both its planned end and the air window are behind", () => {
    const published = (agoMs: number, durationMin: number) =>
      eventHasPassed(
        { state: "published", startsAt: startedAgo(agoMs), durationMin },
        NOW,
      );
    expect(published(7 * HOUR, 60)).toBe(true);
    // Past its end, inside the air window.
    expect(published(5 * HOUR, 60)).toBe(false);
    // Past the air window, still running by its plan.
    expect(published(7 * HOUR, 8 * 60)).toBe(false);
    // At either bound itself it has not passed yet.
    expect(published(AIR_WINDOW_MS, 60)).toBe(false);
    expect(published(8 * HOUR, 8 * 60)).toBe(false);
    expect(published(-HOUR, 60)).toBe(false);
  });

  it("EARS-58: a live, a cancelled, a draft and a hidden event have not passed", () => {
    for (const state of ["live", "cancelled", "draft", "hidden"] as const)
      expect(
        eventHasPassed(
          { state, startsAt: startedAgo(48 * HOUR), durationMin: 60 },
          NOW,
        ),
      ).toBe(false);
  });
});

describe("024 EARS-65 — eventIsStillOnAir", () => {
  it("EARS-65: a live event is still on air only when both its planned end and the air window are behind", () => {
    const live = (agoMs: number, durationMin: number) =>
      eventIsStillOnAir(
        { state: "live", startsAt: startedAgo(agoMs), durationMin },
        NOW,
      );
    expect(live(7 * HOUR, 60)).toBe(true);
    expect(live(5 * HOUR, 60)).toBe(false);
    expect(live(7 * HOUR, 8 * 60)).toBe(false);
    expect(live(AIR_WINDOW_MS, 60)).toBe(false);
  });

  it("EARS-65: an event in any other state is not on air", () => {
    for (const state of [
      "draft",
      "published",
      "ended",
      "in_archive",
      "hidden",
      "cancelled",
    ] as const)
      expect(
        eventIsStillOnAir(
          { state, startsAt: startedAgo(48 * HOUR), durationMin: 60 },
          NOW,
        ),
      ).toBe(false);
  });
});
