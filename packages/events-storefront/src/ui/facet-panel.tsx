"use client";

import Link from "next/link";
import {
  EventsFilter,
  type EventsFilterHost,
  type EventsFilterOptions,
  countAppliedFacets,
} from "@ds/design-system/blocks";
import { FilterSheet, openFiltersLabel, useListNavigation } from "@ds/listing";
import type { RawQueryRecord } from "@ds/schemas";

import { FILTER_COPY } from "../copy/filter-copy";
import type { PluralNoun } from "../model/event-count";
import {
  type SpecialtyChoice,
  appliedFacetsOf,
  defaultSpecialtyScopeOf,
  filterOptionsOf,
  resetFacetsHref,
  filterLabelsOf,
  withAppliedFacets,
} from "../model/facets";
import type { FeedFacetOptions } from "../model/feed";
import { pageHref } from "../model/feed-url";
import { useRecoveredFeedRead } from "./feed-read-scope";

export interface FacetPanelProps {
  filterSet: EventsFilterHost;
  listing: string;
  raw: RawQueryRecord;
  options: EventsFilterOptions;
  /** The feed read's option block: it decides which controls render (`filterLabelsOf`). */
  optionBlock: FeedFacetOptions;
  /** The specialty book the options were named from. */
  specialties: readonly SpecialtyChoice[];
  /** The feed read's LD-9 signal: the absent scope reads as «Все специальности». */
  defaultScopeEmpty?: boolean;
}

/**
 * The panel's options and option block: the page's own feed read, or — when
 * that read failed and the feed's «Повторить» recovered it (019 EARS-9, #2832)
 * — the retried read, so the panel ends as a full load would draw it.
 */
function useFacetSource({
  filterSet,
  options,
  optionBlock,
  specialties,
  defaultScopeEmpty = false,
}: FacetPanelProps): Pick<FacetPanelProps, "options" | "optionBlock"> & {
  recoveredMatching: number | null;
  defaultScopeEmpty: boolean;
} {
  const recovered = useRecoveredFeedRead();
  if (recovered === null)
    return { options, optionBlock, recoveredMatching: null, defaultScopeEmpty };
  // The retried read re-derives the offered values; the names of applied
  // values it does not offer (the kind dictionary) are the page's (EARS-7).
  const derived = filterOptionsOf(filterSet, recovered.facetOptions, specialties);
  return {
    options: options.appliedNames
      ? { ...derived, appliedNames: options.appliedNames }
      : derived,
    optionBlock: recovered.facetOptions,
    recoveredMatching: recovered.matching,
    defaultScopeEmpty: recovered.defaultScopeEmpty === true,
  };
}

/**
 * The host's facet panel bound to the page URL (wave-2 gate row 58): the
 * design-system `EventsFilter` at the host's `filterSet`; every change is a
 * soft push of the page's canonical URL (019 LD-1), so the server re-reads the
 * feed or the month under the new facets; «Сбросить» is a real link.
 */
export function FacetPanel({
  showHeader = true,
  ...panel
}: FacetPanelProps & { showHeader?: boolean }) {
  const { filterSet, listing, raw } = panel;
  const { options, optionBlock, defaultScopeEmpty } = useFacetSource(panel);
  const { go } = useListNavigation();
  const specialty = options.specialty ?? [];
  const scopeDefault = { defaultScopeEmpty };
  const applied = appliedFacetsOf(
    raw,
    (id) => specialty.find((option) => option.id === id)?.label,
    scopeDefault,
  );
  return (
    <EventsFilter
      host={filterSet}
      applied={applied}
      options={options}
      labels={filterLabelsOf(filterSet, optionBlock)}
      showHeader={showHeader}
      // LD-9: under the fall-back «Все специальности» is this visitor's
      // default — selected, never counted, nothing to reset on its own.
      defaultSpecialtyScope={defaultSpecialtyScopeOf(scopeDefault)}
      resetHref={resetFacetsHref(listing, raw, filterSet)}
      onChange={(next) =>
        go(
          pageHref(
            listing,
            withAppliedFacets(raw, next, filterSet, scopeDefault),
          ),
        )
      }
    />
  );
}

/**
 * Below 1024 px (row 60, the canvas sheet): «Фильтры (N)» opens the panel as a
 * right-side sheet; the footer resets, or closes on «Показать N событий» —
 * the live count of the reading the facets already applied.
 */
export function FacetSheet({
  matching,
  noun,
  ...panel
}: FacetPanelProps & { matching: number | null; noun: PluralNoun }) {
  const source = useFacetSource(panel);
  const scopeDefault = { defaultScopeEmpty: source.defaultScopeEmpty };
  const applied = countAppliedFacets(
    appliedFacetsOf(panel.raw, undefined, scopeDefault),
    panel.filterSet,
    { defaultSpecialtyScope: defaultSpecialtyScopeOf(scopeDefault) },
  );
  const shown = source.recoveredMatching ?? matching;
  return (
    <FilterSheet
      openLabel={openFiltersLabel(applied)}
      title={FILTER_COPY[panel.filterSet].title}
      description={FILTER_COPY.sheetDescription}
      testIdPrefix="events-filter"
      reset={
        <Link
          href={resetFacetsHref(panel.listing, panel.raw, panel.filterSet)}
          scroll={false}
        >
          {FILTER_COPY[panel.filterSet].reset}
        </Link>
      }
      showLabel={shown === null ? null : FILTER_COPY.showN(shown, noun)}
    >
      <FacetPanel {...panel} showHeader={false} />
    </FilterSheet>
  );
}
