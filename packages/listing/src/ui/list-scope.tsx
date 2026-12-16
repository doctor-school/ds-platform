"use client";

import {
  type ReactNode,
  type RefObject,
  createContext,
  useContext,
  useLayoutEffect,
  useOptimistic,
  useRef,
} from "react";
import { useSearchDraft } from "@ds/design-system/facet-fields";
import type { RawQueryRecord } from "@ds/schemas";

import type { AppliedList } from "../model/facets";
import { listHref, listUrlKeys, withApplied } from "../model/list-url";
import { useListNavigation } from "./navigation";

interface Scope {
  readonly applied: AppliedList;
  readonly search: ReturnType<typeof useSearchDraft>;
  readonly pending: boolean;
  readonly resetHref: string;
  readonly barRef: RefObject<HTMLElement | null>;
  setSearch(q: string): void;
  setFacet(key: string, values: readonly string[]): void;
  reset(): void;
  follow(href: string): void;
}

const ListScopeContext = createContext<Scope | null>(null);

export function useListScope(): Scope {
  const scope = useContext(ListScopeContext);
  if (scope === null) throw new Error("A list part stands outside its list");
  return scope;
}

const EMPTY: AppliedList = { q: "", facets: {} };
const searchText = (text: string) => text.normalize("NFKC").trim();

/**
 * The one state of a list: what the URL applies, and — until the answer to a
 * change arrives — what the visitor has just chosen, so a second change made
 * meanwhile builds on the first (050 EARS-16). Nothing else is kept.
 */
export function ListScope({
  path,
  raw,
  facetKeys,
  applied: fromUrl,
  children,
}: {
  path: string;
  raw: RawQueryRecord;
  facetKeys: readonly string[];
  applied: AppliedList;
  children: ReactNode;
}) {
  const navigation = useListNavigation();
  const [applied, setOptimistic] = useOptimistic(fromUrl);
  const keys = listUrlKeys(facetKeys);
  const hrefFor = (next: AppliedList) =>
    listHref(path, withApplied(raw, keys, { ...next.facets, q: next.q }), keys);

  const apply = (next: AppliedList, replace = false) => {
    if (hrefFor(next) === hrefFor(applied)) return;
    navigation.go(hrefFor(next), {
      replace,
      before: () => setOptimistic(next),
    });
  };
  const search = useSearchDraft({
    value: applied.q,
    onCommit: (q) => apply({ ...applied, q }, true),
    normalize: searchText,
  });

  // A reset leaves the screen with what it cleared; focus then goes to the bar.
  const barRef = useRef<HTMLElement | null>(null);
  const focusBar = useRef(false);
  useLayoutEffect(() => {
    if (!focusBar.current) return;
    const active = document.activeElement;
    const lost = active === null || active === document.body;
    if (lost) barRef.current?.focus();
    if (lost || !navigation.pending) focusBar.current = false;
  });

  return (
    <ListScopeContext.Provider
      value={{
        applied,
        search,
        pending: navigation.pending,
        resetHref: hrefFor(EMPTY),
        barRef,
        setSearch: (q) => apply({ ...applied, q }, true),
        setFacet: (key, values) =>
          apply({ ...applied, facets: { ...applied.facets, [key]: values } }),
        reset() {
          search.clear();
          focusBar.current = true;
          apply(EMPTY);
        },
        follow: (href) => navigation.go(href),
      }}
    >
      {children}
    </ListScopeContext.Provider>
  );
}
