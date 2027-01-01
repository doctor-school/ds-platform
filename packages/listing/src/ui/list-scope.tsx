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
import {
  listHref,
  listUrlKeys,
  nextCount,
  withApplied,
} from "../model/list-url";
import { useListNavigation } from "./navigation";

interface Scope {
  readonly applied: AppliedList;
  readonly search: ReturnType<typeof useSearchDraft>;
  readonly pending: boolean;
  readonly resetHref: string;
  readonly barRef: RefObject<HTMLElement | null>;
  setSearch(q: string): void;
  setFacet(key: string, values: readonly string[]): void;
  /** The address of «Показать ещё» from the latest state asked for. */
  readonly moreHref: string;
  reset(): void;
  showMore(): void;
}

const ListScopeContext = createContext<Scope | null>(null);

export function useListScope(): Scope {
  const scope = useContext(ListScopeContext);
  if (scope === null) throw new Error("A list part stands outside its list");
  return scope;
}

const EMPTY: AppliedList = { q: "", facets: {} };
const searchText = (text: string) => text.normalize("NFKC").trim();

/** A length stated as a number of records: the URL's, and the rules of a step. */
interface CountExtent {
  readonly count: number;
  /** The length of a new reading; the URL does not state it. */
  readonly first: number;
  readonly step: number;
  readonly total: number;
}

/**
 * `horizon` — the length is a span of dates only the read knows (019 LD-2), so
 * the scope has no step of its own: `HorizonMore` takes the read's.
 */
type ListExtent = CountExtent | "horizon";

/**
 * {@link ListState} of a list whose page is rendered on the server: its address
 * is given as data.
 */
export function ListScope({
  path,
  raw,
  facetKeys,
  ...state
}: {
  path: string;
  raw: RawQueryRecord;
  facetKeys: readonly string[];
  applied: AppliedList;
  extent: CountExtent;
  children: ReactNode;
}) {
  const keys = listUrlKeys(facetKeys);
  return (
    <ListState
      {...state}
      hrefOf={(next, length) =>
        listHref(
          path,
          {
            ...withApplied(raw, keys, { ...next.facets, q: next.q }),
            ...(length === undefined ? {} : { count: String(length) }),
          },
          keys,
        )
      }
    />
  );
}

/**
 * The one state of a list: what the URL applies, and — until the answer to a
 * change arrives — what the visitor has just asked for, the length included.
 * Every action builds on that latest state, never on the answer on the screen,
 * so a second change keeps the first (050 EARS-16). Nothing else is kept.
 */
export function ListState({
  hrefOf: hrefFor,
  applied: fromUrl,
  extent,
  children,
}: {
  /** The page's address of a state; without a length, that of a new reading. */
  hrefOf: (next: AppliedList, length?: number) => string;
  applied: AppliedList;
  extent: ListExtent;
  children: ReactNode;
}) {
  const { first, ...length }: CountExtent =
    extent === "horizon" ? { count: 0, first: 0, step: 0, total: 0 } : extent;
  const navigation = useListNavigation();
  const [{ applied, count }, setAsked] = useOptimistic({
    applied: fromUrl,
    count: length.count,
  });
  const apply = (next: AppliedList, replace = false) => {
    if (hrefFor(next) === hrefFor(applied)) return;
    navigation.go(hrefFor(next), {
      replace,
      before: () => setAsked({ applied: next, count: first }),
    });
  };
  // The total on the screen says nothing about another reading still to come.
  const more =
    extent === "horizon"
      ? null
      : nextCount({
          count,
          step: length.step,
          total: applied === fromUrl ? length.total : Infinity,
        });
  const moreHref = hrefFor(applied, more ?? count);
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
  // «Показать ещё» hands focus to the first added card (`ListItems`). A step over
  // a facet still being read may end in a list too short for one, or in none:
  // the link is gone and focus goes to the bar, whose count states the result.
  const stepped = useRef(false);
  useLayoutEffect(() => {
    if (!stepped.current || navigation.pending) return;
    stepped.current = false;
    const active = document.activeElement;
    const lost = active === null || active === document.body;
    if (lost && more === null) barRef.current?.focus();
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
        moreHref,
        showMore() {
          if (more === null) return;
          stepped.current = true;
          navigation.go(moreHref, {
            before: () => setAsked({ applied, count: more }),
          });
        },
      }}
    >
      {children}
    </ListScopeContext.Provider>
  );
}
