/** How many of `found` are each of `keys`; a key nobody has is 0. */
export const countBy = <K extends string>(
  keys: readonly K[],
  found: readonly string[],
): Record<K, number> =>
  Object.fromEntries(
    keys.map((k) => [k, found.filter((f) => f === k).length]),
  ) as Record<K, number>;

/** The rows under each key, in the order they came. */
export function groupBy<K, V>(
  rows: Iterable<V>,
  key: (row: V) => K,
): Map<K, V[]> {
  const groups = new Map<K, V[]>();
  for (const row of rows) {
    const k = key(row);
    const group = groups.get(k);
    if (group) group.push(row);
    else groups.set(k, [row]);
  }
  return groups;
}

export const isEmpty = (o: object) => Object.keys(o).length === 0;
