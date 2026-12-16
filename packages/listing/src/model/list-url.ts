import {
  encodeQueryString,
  type ListQueryEntry,
  PUBLIC_LIST_LIMIT_MAX,
  type RawQueryRecord,
} from "@ds/schemas";

/** The keys a list owns in its page's URL; every other key passes through. */
export interface ListUrlKeys {
  /** The search and the facets, in the order the URL names them. */
  readonly applied: readonly string[];
  /** What states the length of one reading; a new reading starts without it. */
  readonly extent: readonly string[];
}

/**
 * The page's query with the applied set replaced by `values` (050 EARS-8): the
 * length resets — another search or facet is a new reading — and the page's
 * other keys stay. Without `values` this is the reset.
 */
export function withApplied(
  raw: RawQueryRecord,
  keys: ListUrlKeys,
  values: Readonly<Record<string, string | readonly string[] | undefined>> = {},
): RawQueryRecord {
  const next: RawQueryRecord = { ...raw };
  for (const key of [...keys.applied, ...keys.extent]) next[key] = undefined;
  for (const key of keys.applied) {
    const value = values[key];
    if (value === undefined || value.length === 0) continue;
    next[key] = typeof value === "string" ? value : [...value];
  }
  return next;
}

/** `path?entries`, or the bare path: an empty query leaves no «?» behind. */
export function hrefOf(
  path: string,
  entries: readonly ListQueryEntry[],
): string {
  const query = encodeQueryString(entries);
  return query ? `${path}?${query}` : path;
}

/** The keys of a list under the contract of `@ds/schemas` (050 «URL state»). */
export function listUrlKeys(facetKeys: readonly string[]): ListUrlKeys {
  return { applied: [...facetKeys, "q"], extent: ["count"] };
}

/**
 * The address of a raw query: the list's own keys first, in their declared
 * order, then the page's other keys as they stood — one state, one address.
 */
export function listHref(
  path: string,
  raw: RawQueryRecord,
  keys: ListUrlKeys,
): string {
  const own = [...keys.applied, ...keys.extent];
  const order = [
    ...own,
    ...Object.keys(raw).filter((key) => !own.includes(key)),
  ];
  return hrefOf(
    path,
    order.flatMap((key) =>
      [raw[key] ?? []].flat().map((value): ListQueryEntry => [key, value]),
    ),
  );
}

/**
 * The length «Показать ещё» asks for (050 EARS-12): one step more than now, up
 * to 1000; `null` when nothing is left to add.
 */
export function nextCount(input: {
  readonly count: number;
  readonly step: number;
  readonly total: number;
}): number | null {
  const { count, step, total } = input;
  if (count >= total || count >= PUBLIC_LIST_LIMIT_MAX) return null;
  return Math.min(count + step, PUBLIC_LIST_LIMIT_MAX);
}
