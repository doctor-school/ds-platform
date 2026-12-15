import { timingSafeEqual } from "node:crypto";

/**
 * Constant-time comparison of a presented shared secret against the configured
 * one: a plain `===` leaks timing proportional to the matching prefix. An unset
 * or empty `expected` and a missing `provided` never match.
 */
export function secretMatches(
  provided: string | undefined,
  expected: string | undefined,
): boolean {
  if (!expected || provided === undefined) return false;

  const expectedBuf = Buffer.from(expected, "utf8");
  const providedBuf = Buffer.from(provided, "utf8");

  // `timingSafeEqual` throws on unequal lengths, so a wrong-length secret is
  // compared as a zero buffer of the expected length and fails the length check.
  const sameLength = providedBuf.length === expectedBuf.length;
  const probe = sameLength ? providedBuf : Buffer.alloc(expectedBuf.length);
  const bytesEqual = timingSafeEqual(probe, expectedBuf);

  return sameLength && bytesEqual;
}
