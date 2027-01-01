import {
  EVENTS_PAGE_QUERY_CODEC,
  type RawQueryRecord,
  rawQueryList,
} from "@ds/schemas";

import { withApplied } from "@ds/listing/model";

import { FILTER_COPY, type FilterLabels } from "../copy/filter-copy";
import type { FeedFacetOptions } from "./feed";
import { FACET_KEYS, listKeysOf, pageHref } from "./feed-url";

/** Which storefront's facet set a page has (019 `filterSet`). */
export type EventsFilterSet = "doctor" | "academy";

/** The two named specialty scopes beside a picked list. */
export type SpecialtyScopeMode = "mine-and-adjacent" | "all";
const SPECIALTY_MODES: readonly string[] = ["mine-and-adjacent", "all"];

export interface FacetChoice {
  readonly id: string;
  readonly label: string;
}

/**
 * What the page's URL applies, of either host's set; a host reads and writes its
 * own keys only.
 */
export interface AppliedFacets {
  readonly query: string;
  /** A picked list replaces the scope. */
  readonly specialtyScope: SpecialtyScopeMode | readonly FacetChoice[];
  readonly format: readonly string[];
  readonly kind: readonly string[];
  readonly city: readonly string[];
  readonly nmoOnly: boolean;
  readonly project: readonly string[];
  readonly expert: readonly string[];
  readonly topic: readonly string[];
}

/** The values the panel offers, by facet; one with none is left out. */
export type EventsFilterOptions = {
  [
    K in
      "format" | "kind" | "specialty" | "city" | "project" | "expert" | "topic"
  ]?: FacetChoice[];
} & {
  /** Names of applied kinds this reading does not offer (019 EARS-7). */
  appliedNames?: { kind: FacetChoice[] };
};

/**
 * What the feed read says about the default specialty scope (019 LD-9): with
 * `defaultScopeEmpty` — reported on every read, whatever scope the URL names —
 * this visitor's default is «Все специальности».
 */
export interface SpecialtyDefault {
  readonly defaultScopeEmpty?: boolean;
}

/** The specialty scope this visitor reads with nothing applied (019 LD-9). */
export function defaultSpecialtyScopeOf({
  defaultScopeEmpty = false,
}: SpecialtyDefault = {}): SpecialtyScopeMode {
  return defaultScopeEmpty ? "all" : "mine-and-adjacent";
}

/** Which specialty scope the page applies — the key of a scoped head subline. */
export type SpecialtyScopeKind = "mineAndAdjacent" | "all" | "picked";

/**
 * The specialty scope the page applies (019 LD-9, #2871): a URL naming no
 * scope reads as the visitor's default — «Все специальности» when their
 * «Моя и смежные» is empty — an explicit scope as itself, and picked
 * specialties as `picked`. The head subline follows it.
 */
export function specialtyScopeKindOf(
  raw: RawQueryRecord,
  specialtyDefault: SpecialtyDefault = {},
): SpecialtyScopeKind {
  const { specialtyScope } = appliedFacetsOf(raw, undefined, specialtyDefault);
  if (specialtyScope === "all") return "all";
  if (specialtyScope === "mine-and-adjacent") return "mineAndAdjacent";
  return "picked";
}

/**
 * The URL's facets, each value read alone (050 EARS-10): a malformed one, or a
 * format outside the fixed set, applies nothing (019 EARS-7). A picked specialty
 * is named from `specialtyLabel` (the specialty read), else by its id.
 * A URL naming no scope reads as the default — «Моя и смежные», or
 * «Все специальности» when the doctor's «Моя и смежные» is empty (LD-9).
 */
export function appliedFacetsOf(
  raw: RawQueryRecord,
  specialtyLabel: (id: string) => string | undefined = () => undefined,
  { defaultScopeEmpty = false }: SpecialtyDefault = {},
): AppliedFacets {
  const state = EVENTS_PAGE_QUERY_CODEC.read(raw);
  const scope = state.specialty;
  const { format, kind, city, project, expert, topic } = state;
  return {
    query: state.q ?? "",
    specialtyScope: Array.isArray(scope)
      ? scope
          .filter((id) => !SPECIALTY_MODES.includes(id))
          .map((id) => ({ id, label: specialtyLabel(id) ?? id }))
      : (scope ?? defaultSpecialtyScopeOf({ defaultScopeEmpty })),
    format,
    kind,
    city,
    nmoOnly: state.nmo === true,
    project,
    expert,
    topic,
  };
}

/**
 * The page's query with the host set's facets replaced by `applied` (row 58):
 * the view, the month and the tense stay; the extent and the day reset — a new
 * facet is a new reading. Removing the last picked specialty returns the scope
 * to the visitor's default scope (row 59, LD-9), which is left unwritten:
 * «Моя и смежные», or «Все специальности» when the doctor's «Моя и смежные»
 * is empty — then «Моя и смежные» is written and kept across later facet clicks,
 * so the fall-back does not take it back (LD-9).
 */
export function withAppliedFacets(
  raw: RawQueryRecord,
  applied: AppliedFacets,
  filterSet: EventsFilterSet,
  { defaultScopeEmpty = false }: SpecialtyDefault = {},
): RawQueryRecord {
  const keys = listKeysOf(filterSet);
  if (filterSet === "academy") {
    const { project, expert, topic, query: q } = applied;
    return withApplied(raw, keys, { project, expert, topic, q });
  }
  const scope = applied.specialtyScope;
  return withApplied(raw, keys, {
    format: applied.format,
    kind: applied.kind,
    city: applied.city,
    specialty:
      typeof scope !== "string"
        ? scope.map((ref) => ref.id)
        : scope === defaultSpecialtyScopeOf({ defaultScopeEmpty })
          ? undefined
          : scope,
    nmo: applied.nmoOnly ? "true" : undefined,
    q: applied.query,
  });
}

/**
 * An event kind's URL value and name, as the public kind dictionary serves it
 * — a published or a retired kind (012 EARS-28, Amendment — 2026-10-13).
 */
export interface KindTitle {
  readonly slug: string;
  readonly title: string;
}

/**
 * The page's query with every applied kind the dictionary does not carry
 * dropped — a slug that names no published or retired kind (never existed, a
 * draft, deleted) is not applied, like a format outside the fixed set: no
 * read, no chip, no count (019 EARS-7). A retired kind stays applied. A failed
 * dictionary read (`null`) drops nothing, so a transient failure never loses
 * an applied kind.
 */
export function withKnownKinds(
  raw: RawQueryRecord,
  kinds: readonly KindTitle[] | null,
): RawQueryRecord {
  const applied = rawQueryList(raw.kind) ?? [];
  if (kinds === null || applied.length === 0) return raw;
  const known = applied.filter((slug) =>
    kinds.some((kind) => kind.slug === slug),
  );
  if (known.length === applied.length) return raw;
  const { kind: _dropped, ...rest } = raw;
  return known.length === 0 ? rest : { ...rest, kind: known };
}

/**
 * The page's query without the picked specialties the book does not name (050
 * EARS-10): no read, no chip, no count. An empty book is a failed read, so it
 * drops nothing.
 */
export function withKnownSpecialties(
  raw: RawQueryRecord,
  book: readonly SpecialtyChoice[],
): RawQueryRecord {
  const applied = rawQueryList(raw.specialty) ?? [];
  if (book.length === 0) return raw;
  const known = applied.filter(
    (id) =>
      SPECIALTY_MODES.includes(id) || book.some((choice) => choice.code === id),
  );
  if (known.length === applied.length) return raw;
  return { ...raw, specialty: known.length === 0 ? undefined : known };
}

/** Whether the URL picks a specialty by its code, not one of the two scopes. */
export function picksSpecialty(raw: RawQueryRecord): boolean {
  return (rawQueryList(raw.specialty) ?? []).some(
    (id) => !SPECIALTY_MODES.includes(id),
  );
}

/**
 * The page's query without the values the feed read does not know (050 EARS-10):
 * a project, an expert or a topic of the Academy, a city of the doctor site. The
 * api ignores a value that is no option and offers every other picked one, so
 * what its options lack was not applied. A read that failed names no option of
 * any facet and drops nothing.
 */
export function withOfferedValues(
  raw: RawQueryRecord,
  read: FeedFacetOptions,
): RawQueryRecord {
  const next: RawQueryRecord = { ...raw };
  for (const key of ["project", "expert", "topic", "city"]) {
    const offered = read[key];
    const applied = rawQueryList(raw[key]);
    if (offered === undefined || applied === undefined) continue;
    const known = applied.filter((value) =>
      offered.some((option) => option.slug === value),
    );
    if (known.length < applied.length) next[key] = known;
  }
  return next;
}

/** A specialty the doctor specialty combobox offers — its URL value and name. */
export interface SpecialtyChoice {
  readonly code: string;
  readonly name: string;
}

/**
 * The panel's options for the host's facet set (rows 58, 59, D9): the
 * Academy project / expert / topic and the doctor kind (and city) from the
 * feed read's own option block, the doctor format from its fixed value set,
 * the doctor specialties from the specialty book. A facet the read names no
 * option for is left out, so the panel drops it (a doctor city, while no
 * event carries one). The kind dictionary names an applied kind the read does
 * not offer under this reading (a retired kind with no event in it), so its
 * chip keeps its title (019 EARS-7).
 */
export function filterOptionsOf(
  filterSet: EventsFilterSet,
  read: FeedFacetOptions,
  specialties: readonly SpecialtyChoice[],
  kinds: readonly KindTitle[] = [],
): EventsFilterOptions {
  const named = (key: string): FacetChoice[] | undefined => {
    const list = read[key] ?? [];
    return list.length === 0
      ? undefined
      : list.map((option) => ({ id: option.slug, label: option.title }));
  };
  const options: EventsFilterOptions = {};
  const put = (
    key: Exclude<keyof EventsFilterOptions, "appliedNames">,
    list?: FacetChoice[],
  ) => {
    if (list !== undefined) options[key] = list;
  };
  if (filterSet === "academy") {
    put("project", named("project"));
    put("expert", named("expert"));
    put("topic", named("topic"));
    return options;
  }
  put(
    "format",
    Object.entries(FILTER_COPY.format).map(([id, label]) => ({ id, label })),
  );
  put("kind", named("kind"));
  put(
    "specialty",
    specialties.map((choice) => ({ id: choice.code, label: choice.name })),
  );
  put("city", named("city"));
  if (kinds.length > 0) {
    options.appliedNames = {
      kind: kinds.map((kind) => ({ id: kind.slug, label: kind.title })),
    };
  }
  return options;
}

/**
 * The panel's labels for the host's set. A control whose value the data
 * cannot distinguish is not rendered: the switch «Только с НМО» appears only
 * when the feed read's option block names both НМО values with events — one
 * rule with the facets above (the option source decides presence). Today 007
 * carries no НМО flag (DEBT «PR for #1518»), so no read names it.
 */
export function filterLabelsOf(
  filterSet: EventsFilterSet,
  read: FeedFacetOptions,
): FilterLabels {
  const nmo = (read.nmo ?? []).filter((option) => option.count > 0);
  return {
    ...FILTER_COPY[filterSet],
    ...(filterSet === "doctor" && nmo.length >= 2
      ? { nmoOnly: FILTER_COPY.nmoOnly }
      : {}),
  };
}

/** «Сбросить» — the page with none of the host's facets (row 58). */
export function resetFacetsHref(
  listing: string,
  raw: RawQueryRecord,
  filterSet: EventsFilterSet,
): string {
  return pageHref(listing, withApplied(raw, listKeysOf(filterSet)));
}

/**
 * Whether the page's URL applies any facet of the host's set — read through
 * the codec, so a malformed value applies nothing, and neither does an
 * explicit default scope of this visitor (019 LD-9): «Моя и смежные», or
 * «Все специальности» when the doctor's «Моя и смежные» is empty.
 */
export function hasAppliedFacets(
  raw: RawQueryRecord,
  filterSet: EventsFilterSet,
  scopeDefault: SpecialtyDefault = {},
): boolean {
  const applied: RawQueryRecord = { ...raw };
  const specialty = rawQueryList(raw.specialty);
  if (
    specialty?.length === 1 &&
    specialty[0] === defaultSpecialtyScopeOf(scopeDefault)
  ) {
    applied.specialty = undefined;
  }
  const cleared: RawQueryRecord = { ...raw };
  for (const key of FACET_KEYS[filterSet]) cleared[key] = undefined;
  return pageHref("/", applied) !== pageHref("/", cleared);
}
