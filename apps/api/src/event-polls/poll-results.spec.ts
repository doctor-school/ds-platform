import { describe, expect, it } from "vitest";
import { percentOfVoters } from "./poll-results.js";

describe("052 poll results", () => {
  it.each([
    [0, 0, 0],
    [0, 7, 0],
    [1, 3, 33],
    [2, 3, 67],
    [1, 200, 1],
    [7, 7, 100],
  ])("052 EARS-8: %i of %i voters is %i percent", (votes, voters, percent) => {
    expect(percentOfVoters(votes, voters)).toBe(percent);
  });
});
