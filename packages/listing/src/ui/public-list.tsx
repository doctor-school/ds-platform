import type { ReactNode } from "react";
import type { RawQueryRecord } from "@ds/schemas";

import { countLine } from "../model/count";
import {
  type ListFacetOption,
  countPicked,
  drawnFacets,
  isNarrowed,
  knownApplied,
} from "../model/facets";
import {
  listHref,
  listUrlKeys,
  nextCount,
  withApplied,
} from "../model/list-url";
import type { ListSettings } from "../model/settings";
import { ListBar } from "./list-bar";
import { ListBody } from "./list-body";
import { ListFailed, ListNoMatch } from "./list-message";
import { ListScope } from "./list-scope";

/** The answer of a list read (050 «Read contract»). */
export interface ListAnswer<Item> {
  readonly data: readonly Item[];
  readonly total: number;
  readonly listTotal: number;
  readonly facets: Readonly<Record<string, readonly ListFacetOption[]>>;
}

/** A list read: its answer, or the fact that it failed. */
export type ListRead<Item> =
  | { readonly ok: true; readonly value: ListAnswer<Item> }
  | { readonly ok: false };

export interface PublicListProps<Item> {
  settings: ListSettings<Item>;
  /** The page's whole query, the keys of its other parts included. */
  raw: RawQueryRecord;
  /** What the contract understood of it (`contract.url.read(raw)`). */
  state: { readonly q?: string | undefined; readonly count: number };
  read: ListRead<Item>;
  /** The page's own empty state, shown while the list has no record at all. */
  empty: ReactNode;
}

/**
 * One public list under its settings (feature 050): the bar, the chips, the
 * count, the records, «Показать ещё» and the states. The page spreads into it
 * the answer of `readPublicList` (`@ds/listing/server`); all state is in the URL.
 */
export function PublicList<Item>({
  settings,
  raw,
  state,
  read,
  empty,
}: PublicListProps<Item>) {
  const { path, search, facets, step, layout, copy } = settings;
  if (!read.ok) return <ListFailed {...copy.failed} />;
  const { data, total, listTotal, facets: options } = read.value;
  if (listTotal === 0) return <>{empty}</>;

  const facetKeys = facets.map((facet) => facet.key);
  const drawn = drawnFacets(facets, options);
  const applied = knownApplied(
    {
      q: search ? (state.q ?? "") : "",
      facets: state as Record<string, unknown> as Record<string, string[]>,
    },
    drawn,
  );
  const keys = listUrlKeys(facetKeys);
  const next = nextCount({ count: state.count, step, total });

  return (
    <ListScope path={path} raw={raw} facetKeys={facetKeys} applied={applied}>
      <ListBar
        search={search}
        facets={drawn}
        total={total}
        countLine={countLine({
          total,
          shown: data.length,
          narrowed: isNarrowed(applied),
          noun: copy.noun,
        })}
      />
      <ListBody
        className={layout.className}
        items={data.map((item) => ({
          key: settings.itemKey(item),
          card: settings.renderItem(item),
        }))}
        more={
          next === null
            ? null
            : {
                href: listHref(
                  path,
                  {
                    ...withApplied(raw, keys, {
                      ...applied.facets,
                      q: applied.q,
                    }),
                    count: String(next),
                  },
                  keys,
                ),
                label: copy.showMore ?? "Показать ещё",
              }
        }
        noMatch={
          total > 0 ? null : (
            <ListNoMatch
              {...copy.noMatch({
                q: applied.q,
                picked: countPicked(applied) > 0,
              })}
            />
          )
        }
      />
    </ListScope>
  );
}

/** The first load of a list (050 EARS-16): card shapes in the page's layout. */
export function ListSkeleton({
  layout,
  copy,
}: Pick<ListSettings<never>, "layout" | "copy">) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={copy.loading}
      className={layout.className}
    >
      {Array.from({ length: layout.skeletons }, (_, index) => (
        <div key={index} aria-hidden="true" className="grid min-w-0">
          {layout.renderSkeleton()}
        </div>
      ))}
    </div>
  );
}
