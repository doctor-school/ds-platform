import { describe, expect, it } from "vitest";
import { secretMatches } from "./secret-match.js";

// #119: the comparison must not leak the secret through its timing or length.
describe("secretMatches — constant-time shared-secret check", () => {
  it("EARS-19: fails closed when the expected secret is unset (undefined)", () => {
    expect(secretMatches("anything", undefined)).toBe(false);
  });

  it("EARS-19: fails closed when the expected secret is empty", () => {
    expect(secretMatches("anything", "")).toBe(false);
  });

  it("EARS-19: rejects when the provided secret is undefined", () => {
    expect(secretMatches(undefined, "s3cret")).toBe(false);
  });

  it("EARS-19: rejects a mismatching secret of equal length", () => {
    expect(secretMatches("s3cret", "S3CRET")).toBe(false);
  });

  it("EARS-19: does not throw and returns false on a length mismatch (no length leak)", () => {
    expect(() => secretMatches("short", "a-much-longer-secret")).not.toThrow();
    expect(secretMatches("short", "a-much-longer-secret")).toBe(false);
    expect(secretMatches("a-much-longer-provided-secret", "short")).toBe(false);
  });

  it("EARS-19: accepts an exact match", () => {
    expect(secretMatches("s3cret-value", "s3cret-value")).toBe(true);
  });

  it("EARS-19: handles multibyte/unicode secrets by byte comparison", () => {
    expect(secretMatches("naïve-секрет", "naïve-секрет")).toBe(true);
    expect(secretMatches("naïve-секрет", "naive-секрет")).toBe(false);
  });
});
