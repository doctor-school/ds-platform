import { describe, expect, it } from "vitest";

import { parseLearningReturnTarget } from "./return-target.js";

// 024 EARS-22 / 023 EARS-8 — the LEARNING family of return targets: the course
// pages and the school pages of the host that mounts them. The roots are host
// data; the guard and the segment boundary are the platform's one rule.

const ROOTS = { courses: "/courses", schools: "/schools" };

describe("024 EARS-22 · 023 EARS-8: the learning family is a legal return target on the host that declares it", () => {
  it.each([
    ["the course path", "/courses/osnovy-prp"],
    [
      "a step of the course",
      "/courses/osnovy-prp/steps/0b6a4c1e-4f6f-4b8e-9d1a-2f0c3e5d7a90",
    ],
    ["a school", "/schools/orto"],
    ["a school with the interest marker", "/schools/orto?capture=interest"],
  ])("024 EARS-22: %s round-trips as itself", (_label, value) => {
    expect(parseLearningReturnTarget(value, ROOTS)).toBe(value);
  });

  it.each([
    ["a prefix collision without a segment boundary", "/coursesX"],
    ["a plural-hyphen collision", "/courses-evil/x"],
    ["protocol-relative", "//evil.example/courses/x"],
    ["cross-origin", "https://evil.example/courses/x"],
    ["a traversal that ends in the family", "/events/../courses/x"],
    ["a traversal that leaves the family", "/courses/../account"],
    ["not a path at all", "courses/x"],
    ["a page of another family", "/account"],
    ["no value", null],
  ])("024 EARS-22: %s is refused", (_label, value) => {
    expect(parseLearningReturnTarget(value, ROOTS)).toBeNull();
  });

  it("024 EARS-27: a host that declares no learning root admits none", () => {
    expect(parseLearningReturnTarget("/courses/osnovy-prp", {})).toBeNull();
    expect(
      parseLearningReturnTarget("/schools/orto", { courses: "/courses" }),
    ).toBeNull();
  });
});
