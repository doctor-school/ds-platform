import { describe, expect, it } from "vitest";

import { FlightTime, FrameClock } from "./clock";

describe("the clock of the drawn frames", () => {
  it("EARS-11: time runs between frames and stands still over a pause", () => {
    const clock = new FrameClock();
    expect(clock.frame(1000)).toBe(0);
    expect(clock.frame(1016)).toBe(16);
    clock.pause();
    expect(clock.frame(90_000)).toBe(16);
    expect(clock.frame(90_016)).toBe(32);
  });

  it("EARS-11: a frame stamped before the last one never turns time back", () => {
    const clock = new FrameClock();
    clock.frame(1000);
    expect(clock.frame(990)).toBe(0);
    expect(clock.frame(1010)).toBe(10);
  });

  it("EARS-11: one long frame counts as a short one", () => {
    const clock = new FrameClock();
    clock.frame(1000);
    expect(clock.frame(1250)).toBe(250);
    expect(clock.frame(3250)).toBe(500);
    expect(clock.frame(3266)).toBe(516);
  });
});

describe("the time of a camera flight", () => {
  it("EARS-11: the wait for its first frame takes nothing off it", () => {
    const clock = new FrameClock();
    clock.frame(1000);
    const flight = new FlightTime(1500);
    expect(flight.part(clock.frame(3000))).toBe(0);
    expect(flight.part(clock.frame(3150))).toBeCloseTo(0.1);
  });

  it("EARS-11: a long frame inside it does not end it", () => {
    const clock = new FrameClock();
    const flight = new FlightTime(1500);
    expect(flight.part(clock.frame(1000))).toBe(0);
    expect(flight.part(clock.frame(4000))).toBeCloseTo(1 / 6);
  });

  it("EARS-11: it ends in its own time and not later", () => {
    const clock = new FrameClock();
    const flight = new FlightTime(1500);
    for (let stamp = 1000; stamp < 2500; stamp += 100)
      expect(flight.part(clock.frame(stamp))).toBeLessThan(1);
    expect(flight.part(clock.frame(2500))).toBe(1);
    expect(flight.part(clock.frame(2600))).toBe(1);
  });
});
