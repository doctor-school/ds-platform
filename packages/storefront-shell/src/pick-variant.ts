/** A random source in `[0, 1)` — injectable so a test can pin the variant. */
export type VariantRandom = () => number;

/** The index of one of `count` variants of an error page's copy, at random. */
export function pickVariant(
  count: number,
  random: VariantRandom = Math.random,
): number {
  return Math.min(count - 1, Math.floor(random() * count));
}
