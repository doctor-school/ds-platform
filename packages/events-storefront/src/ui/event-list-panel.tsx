"use client";

import { ListPanel, type ListPanelProps, ListPanelSheet } from "@ds/listing";
import type { RawQueryRecord } from "@ds/schemas";

import type { PluralNoun } from "../model/event-count";
import {
  type EventsFilterOptions,
  type EventsFilterSet,
  type SpecialtyChoice,
  appliedFacetsOf,
  filterLabelsOf,
  filterOptionsOf,
  withAppliedFacets,
  withOfferedValues,
} from "../model/facets";
import type { FeedFacetOptions } from "../model/feed";
import { pageHref } from "../model/feed-url";
import {
  appliedFacetsFrom,
  appliedListOf,
  eventListOptions,
  eventListSettings,
} from "../model/list-settings";
import { useRecoveredFeedRead } from "./feed-read-scope";

export interface EventListPanelProps {
  filterSet: EventsFilterSet;
  listing: string;
  raw: RawQueryRecord;
  options: EventsFilterOptions;
  /** The feed read's option block: it decides which controls render (`filterLabelsOf`). */
  optionBlock: FeedFacetOptions;
  /** The specialty book the options were named from. */
  specialties: readonly SpecialtyChoice[];
  /** The feed read's LD-9 signal: the absent scope reads as «Все специальности». */
  defaultScopeEmpty?: boolean;
  /** The events the reading matches; `null` when the feed read failed. */
  matching: number | null;
  noun: PluralNoun;
}

/**
 * The settings the page hands the list module, from the page's own feed read, or
 * — when that read failed and the feed's «Повторить» recovered it (019 EARS-9,
 * #2832) — from the retried one, so the panel ends as a full load would draw it.
 */
function useEventList(page: EventListPanelProps): ListPanelProps {
  const { filterSet, listing, specialties, noun } = page;
  const recovered = useRecoveredFeedRead();
  const optionBlock = recovered?.facetOptions ?? page.optionBlock;
  const scopeDefault = {
    defaultScopeEmpty:
      (recovered === null
        ? page.defaultScopeEmpty
        : recovered.defaultScopeEmpty) === true,
  };
  // The retried read re-derives the offered values; the names of applied
  // values it does not offer (the kind dictionary) are the page's (EARS-7).
  const options: EventsFilterOptions =
    recovered === null
      ? page.options
      : {
          ...filterOptionsOf(filterSet, optionBlock, specialties),
          ...(page.options.appliedNames
            ? { appliedNames: page.options.appliedNames }
            : {}),
        };
  const raw = withOfferedValues(page.raw, optionBlock);
  const applied = appliedFacetsOf(
    raw,
    (id) => options.specialty?.find((option) => option.id === id)?.label,
    scopeDefault,
  );
  return {
    settings: eventListSettings({
      labels: filterLabelsOf(filterSet, optionBlock),
      options,
      applied,
      noun,
      scopeDefault,
    }),
    options: eventListOptions(options, applied),
    applied: appliedListOf(applied, filterSet, scopeDefault),
    hrefOf: (next) =>
      pageHref(
        listing,
        withAppliedFacets(
          raw,
          appliedFacetsFrom(next, scopeDefault),
          filterSet,
          scopeDefault,
        ),
      ),
    total: recovered?.matching ?? page.matching,
  };
}

/** The panel of the column (≥1024 px, row 56). */
export function EventListPanel(props: EventListPanelProps) {
  return <ListPanel {...useEventList(props)} />;
}

/** «Фильтры (N)» and its sheet (below 1024 px, row 60). */
export function EventListSheet(props: EventListPanelProps) {
  return (
    <ListPanelSheet {...useEventList(props)} testIdPrefix="events-filter" />
  );
}
