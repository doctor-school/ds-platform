import type { ListChoice, ListFacet } from "./settings";

/** One option of a facet as the list read answers it (050 «Read contract»). */
export interface ListFacetOption extends ListChoice {
  readonly count: number;
}

/** What is applied: the search text and the values of each facet. */
export interface AppliedList {
  readonly q: string;
  readonly facets: Readonly<Record<string, readonly string[]>>;
}

/** A facet with the options of this read. */
export type DrawnFacet = ListFacet & {
  readonly options: readonly ListChoice[];
};

/**
 * The facets the bar draws (050 EARS-4): one whose read answers no option is
 * left out, and comes back with the first option. A closed set keeps its
 * declared order and names; every other facet keeps the read's.
 */
export function drawnFacets(
  facets: readonly ListFacet[],
  options: Readonly<Record<string, readonly ListChoice[]>>,
): DrawnFacet[] {
  return facets.flatMap((facet): DrawnFacet[] => {
    const read = options[facet.key] ?? [];
    const offered =
      facet.kind === "chips"
        ? facet.values.flatMap(({ value, label }) =>
            read
              .filter((option) => option.value === value)
              .map((option) => ({ ...option, label })),
          )
        : read;
    return offered.length === 0 ? [] : [{ ...facet, options: offered }];
  });
}

/**
 * The facets a `side` panel draws (050 EARS-4): the values of a closed set and
 * of a mode do not come with the list, so those two always have options.
 */
export function panelFacets(
  facets: readonly ListFacet[],
  options: Readonly<Record<string, readonly ListChoice[]>>,
): DrawnFacet[] {
  return facets.flatMap((facet): DrawnFacet[] => {
    if (facet.kind === "chips") return [{ ...facet, options: facet.values }];
    const offered = options[facet.key] ?? [];
    return offered.length === 0 && facet.kind !== "mode-or-list"
      ? []
      : [{ ...facet, options: offered }];
  });
}

/**
 * The URL's values the list knows (050 EARS-10): a value that names no option
 * of this read gives no chip and no count, and leaves the address with the next
 * change.
 */
export function knownApplied(
  applied: AppliedList,
  facets: readonly DrawnFacet[],
): AppliedList {
  return {
    q: applied.q,
    facets: Object.fromEntries(
      facets.map((facet) => {
        const values = applied.facets[facet.key] ?? [];
        if (facet.kind === "mode-or-list") {
          const mode = values.length === 1 ? values[0] : undefined;
          if (facet.modes.some(({ value }) => value === mode)) {
            return [facet.key, mode === facet.defaultMode ? [] : values];
          }
        }
        return [
          facet.key,
          values.filter((value) =>
            facet.options.some((option) => option.value === value),
          ),
        ];
      }),
    ),
  };
}

/** How many facet values are applied — the N of «Фильтры (N)». */
export function countPicked(applied: AppliedList): number {
  return Object.values(applied.facets).reduce(
    (sum, values) => sum + values.length,
    0,
  );
}

/** Whether the search or any facet narrows the list. */
export function isNarrowed(applied: AppliedList): boolean {
  return applied.q !== "" || countPicked(applied) > 0;
}
