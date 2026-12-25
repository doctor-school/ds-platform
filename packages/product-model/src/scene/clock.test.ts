import { describe, expect, it } from "vitest";

import { FrameClock } from "./clock";

describe("the clock of the drawn frames", () => {
  it("EARS-11: time runs between frames and stands still over a pause", () => {
    const clock = new FrameClock();
    expect(clock.frame(1000)).toBe(0);
    expect(clock.frame(1016)).toBe(16);
    clock.pause();
    expect(clock.frame(90_000)).toBe(16);
    expect(clock.frame(90_016)).toBe(32);
    expect(clock.time).toBe(32);
  });

  it("EARS-11: a frame stamped before the last one never turns time back", () => {
    const clock = new FrameClock();
    clock.frame(1000);
    expect(clock.frame(990)).toBe(0);
    expect(clock.frame(1010)).toBe(10);
  });
});
