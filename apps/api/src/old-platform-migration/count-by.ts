/** How many of `found` are each of `keys`; a key nobody has is 0. */
export const countBy = <K extends string>(
  keys: readonly K[],
  found: readonly string[],
): Record<K, number> =>
  Object.fromEntries(
    keys.map((k) => [k, found.filter((f) => f === k).length]),
  ) as Record<K, number>;
