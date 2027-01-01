import type {
  AppliedList,
  ListChoice,
  ListFacet,
  SideListSettings,
} from "@ds/listing/model";

import {
  FILTER_COPY,
  type FilterLabels,
  type PickCopy,
} from "../copy/filter-copy";
import type { PluralNoun } from "./event-count";
import {
  type AppliedFacets,
  type EventsFilterOptions,
  type EventsFilterSet,
  type FacetChoice,
  type SpecialtyDefault,
  defaultSpecialtyScopeOf,
} from "./facets";
import { FACET_KEYS } from "./feed-url";

/**
 * The events pages as settings of the list module (050 EARS-23): the facets of a
 * host's set in their order, their options, and the applied set in the module's
 * form and back.
 */

/** The one value of the switch «Только с НМО», as the URL writes it. */
const NMO_ON = "true";

const choices = (list: readonly FacetChoice[] = []): ListChoice[] =>
  list.map(({ id, label }) => ({ value: id, label }));

const pick = (copy: PickCopy) => ({
  ...copy,
  searchLabel: FILTER_COPY.searchLabel,
  emptyLabel: FILTER_COPY.emptyLabel,
});

/**
 * The kinds on the panel: those of the read, then the applied ones it does not
 * offer under this reading, named by the kind dictionary (019 EARS-7).
 */
function kindChoices(
  options: EventsFilterOptions,
  applied: readonly string[],
): ListChoice[] {
  const offered = choices(options.kind);
  const names = options.appliedNames?.kind ?? [];
  return [
    ...offered,
    ...applied
      .filter((slug) => !offered.some(({ value }) => value === slug))
      .map((slug) => ({
        value: slug,
        label: names.find(({ id }) => id === slug)?.label ?? slug,
      })),
  ];
}

export function eventListSettings({
  labels,
  options,
  applied,
  noun,
  scopeDefault,
}: {
  labels: FilterLabels;
  options: EventsFilterOptions;
  applied: AppliedFacets;
  noun: PluralNoun;
  /** 019 LD-9 — this visitor's default scope: selected, never counted or written. */
  scopeDefault: SpecialtyDefault;
}): SideListSettings {
  const { specialty, format, kind, city, nmoOnly } = labels;
  const kinds = kindChoices(options, applied.kind);
  const facets: ListFacet[] = [
    ...(specialty
      ? [
          {
            key: "specialty",
            kind: "mode-or-list" as const,
            ...pick(specialty),
            modes: [
              { value: "mine-and-adjacent", label: specialty.mine },
              { value: "all", label: specialty.all },
            ],
            defaultMode: defaultSpecialtyScopeOf(scopeDefault),
          },
        ]
      : []),
    ...(format
      ? [
          {
            key: "format",
            kind: "chips" as const,
            label: format,
            values: choices(options.format),
          },
        ]
      : []),
    ...(kind && kinds.length > 0
      ? [{ key: "kind", kind: "chips" as const, label: kind, values: kinds }]
      : []),
    ...(city ? [{ key: "city", kind: "pick" as const, ...pick(city) }] : []),
    ...(nmoOnly
      ? [{ key: "nmo", kind: "switch" as const, label: nmoOnly }]
      : []),
    ...(["project", "expert", "topic"] as const).flatMap((key) => {
      const copy = labels[key];
      return copy ? [{ key, kind: "pick" as const, ...pick(copy) }] : [];
    }),
  ];
  return {
    layout: "side",
    extent: "horizon",
    search: labels.query,
    facets,
    copy: {
      title: FILTER_COPY.title,
      sheetDescription: FILTER_COPY.sheetDescription,
      found: (total) => FILTER_COPY.found(total, noun),
      show: (total) => FILTER_COPY.showN(total, noun),
    },
  };
}

/** The options of the fields whose values come with a read. */
export function eventListOptions(
  options: EventsFilterOptions,
  { specialtyScope }: AppliedFacets,
): Record<string, ListChoice[]> {
  const book = choices(options.specialty);
  const picked = typeof specialtyScope === "string" ? [] : specialtyScope;
  return {
    // A failed read of the book offers nothing, and a picked one keeps its chip.
    specialty: [
      ...book,
      ...choices(picked).filter(
        ({ value }) => !book.some((choice) => choice.value === value),
      ),
    ],
    city: choices(options.city),
    nmo: [{ value: NMO_ON, label: FILTER_COPY.nmoOnly }],
    project: choices(options.project),
    expert: choices(options.expert),
    topic: choices(options.topic),
  };
}

/** The applied set of the host's own facets, in the module's form. */
export function appliedListOf(
  applied: AppliedFacets,
  filterSet: EventsFilterSet,
  scopeDefault: SpecialtyDefault,
): AppliedList {
  const { query, specialtyScope: scope, nmoOnly, ...lists } = applied;
  const values: Record<string, readonly string[]> = {
    ...lists,
    nmo: nmoOnly ? [NMO_ON] : [],
    specialty:
      typeof scope !== "string"
        ? scope.map(({ id }) => id)
        : scope === defaultSpecialtyScopeOf(scopeDefault)
          ? []
          : [scope],
  };
  const own = FACET_KEYS[filterSet];
  return {
    q: query,
    facets: Object.fromEntries(
      Object.entries(values).filter(([key]) => own.includes(key)),
    ),
  };
}

/** The other half of {@link appliedListOf}: what the module asks the page to apply. */
export function appliedFacetsFrom(
  { q, facets }: AppliedList,
  scopeDefault: SpecialtyDefault,
): AppliedFacets {
  const of = (key: string) => facets[key] ?? [];
  const specialty = of("specialty");
  const mode = specialty.length === 1 ? specialty[0] : undefined;
  return {
    query: q,
    specialtyScope:
      specialty.length === 0
        ? defaultSpecialtyScopeOf(scopeDefault)
        : mode === "mine-and-adjacent" || mode === "all"
          ? mode
          : specialty.map((id) => ({ id, label: id })),
    format: of("format"),
    kind: of("kind"),
    city: of("city"),
    nmoOnly: of("nmo").includes(NMO_ON),
    project: of("project"),
    expert: of("expert"),
    topic: of("topic"),
  };
}
