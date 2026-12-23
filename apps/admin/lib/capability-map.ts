import type { PublicCapability } from "@ds/capabilities";
import type { CapabilitySearch } from "@ds/capabilities/search";

/**
 * 051 EARS-2 / EARS-6 / EARS-7: what «Что умеет платформа» shows for an address.
 * The address is the one source of truth, so everything it means is decided here
 * and the component only draws the result.
 */
export interface CapabilitiesView {
  q: string;
  status: string;
  place: string;
  topic: string;
  page: number;
  /** The record the address names; it is shown open. */
  record: string;
}

export const CAPABILITIES_PAGE_SIZE = 25;
const SEARCH_MAX = 200;

const VIEW_DEFAULT: CapabilitiesView = {
  q: "",
  status: "",
  place: "",
  topic: "",
  page: 1,
  record: "",
};
const NO_FILTERS = { status: "", place: "", topic: "" };

/** The values the section knows, taken from what it was given to show. */
export interface CapabilitiesVocabulary {
  status: ReadonlySet<string>;
  place: ReadonlySet<string>;
  topic: ReadonlySet<string>;
  record: ReadonlySet<string>;
}

/** The text as the address keeps it. */
const searchText = (text: string) => text.trim().slice(0, SEARCH_MAX).trimEnd();

/** An unknown value is dropped alone; the rest of the link stands (EARS-7). */
export function capabilitiesViewFromAddress(
  params: URLSearchParams,
  known: CapabilitiesVocabulary,
): CapabilitiesView {
  const read = (key: string) => (params.get(key) ?? "").trim();
  const readKnown = (key: keyof CapabilitiesVocabulary) =>
    known[key].has(read(key)) ? read(key) : "";
  const page = Number(read("page"));
  return {
    q: searchText(read("q")),
    status: readKnown("status"),
    place: readKnown("place"),
    topic: readKnown("topic"),
    page: Number.isInteger(page) && page > 0 ? page : 1,
    record: readKnown("record"),
  };
}

export function capabilitiesHref(
  pathname: string,
  view: CapabilitiesView,
): string {
  const params = new URLSearchParams();
  const q = view.q.trim();
  if (q) params.set("q", q);
  for (const key of ["status", "place", "topic"] as const)
    if (view[key]) params.set(key, view[key]);
  if (view.page > 1) params.set("page", String(view.page));
  if (view.record) params.set("record", view.record);
  const query = params.toString();
  return query ? `${pathname}?${query}` : pathname;
}

export interface ShownCapabilities<T> {
  /** The view as shown: its page exists and its record is on that page. */
  view: CapabilitiesView;
  rows: T[];
  total: number;
  /** The records of every page, for the links between them (`relatedView`). */
  foundIds: ReadonlySet<string>;
  /** The record that stands open until the reader opens or closes one. */
  openId: string | null;
  /**
   * Why a search shows nothing (EARS-8): no record answers it, or answers exist
   * and the filters hide them all.
   */
  nothing: "no-answer" | "hidden-by-filters" | null;
  /** How many records answer the search without the filters. */
  answersTotal: number;
}

type Filterable = Pick<PublicCapability, "id" | "state" | "places" | "topic">;

export function showCapabilities<T extends Filterable>(
  records: readonly T[],
  search: CapabilitySearch<T>,
  asked: CapabilitiesView,
): ShownCapabilities<T> {
  const answers = asked.q ? search(asked.q) : null;
  const found = (answers ?? records).filter(
    (record) =>
      (!asked.status || record.state === asked.status) &&
      (!asked.topic || record.topic === asked.topic) &&
      (!asked.place || record.places.some(({ id }) => id === asked.place)),
  );
  const at = found.findIndex(({ id }) => id === asked.record);
  // A link that names a record shall show it open (EARS-7), so a search or a
  // filter that would hide it gives way; a related question relies on this too.
  if (at < 0 && records.some(({ id }) => id === asked.record))
    return showCapabilities(records, search, {
      ...VIEW_DEFAULT,
      record: asked.record,
    });

  const pageCount = Math.max(
    1,
    Math.ceil(found.length / CAPABILITIES_PAGE_SIZE),
  );
  const page =
    at < 0
      ? Math.min(asked.page, pageCount)
      : Math.floor(at / CAPABILITIES_PAGE_SIZE) + 1;
  const start = (page - 1) * CAPABILITIES_PAGE_SIZE;
  const best = answers && page === 1 ? found[0]?.id : undefined;
  return {
    view: { ...asked, page },
    rows: found.slice(start, start + CAPABILITIES_PAGE_SIZE),
    total: found.length,
    foundIds: new Set(found.map(({ id }) => id)),
    openId: asked.record || (best ?? null),
    nothing:
      !answers || found.length
        ? null
        : answers.length
          ? "hidden-by-filters"
          : "no-answer",
    answersTotal: answers?.length ?? 0,
  };
}

/**
 * Where the link of a related record leads: this list if it holds the record, else
 * the whole one. The page follows from the record when the link is opened.
 */
export function relatedView(
  { view, foundIds }: Pick<ShownCapabilities<unknown>, "view" | "foundIds">,
  id: string,
): CapabilitiesView {
  return {
    ...(foundIds.has(id) ? view : VIEW_DEFAULT),
    page: 1,
    record: id,
  };
}

/** The same text, a space typed after it included, is no new search (EARS-7). */
export function searchCapabilities(
  view: CapabilitiesView,
  text: string,
): CapabilitiesView {
  const q = searchText(text);
  return q === view.q ? view : narrowCapabilities(view, { q });
}

/** A change of what is searched for starts again at page 1 with no record named. */
export function narrowCapabilities(
  view: CapabilitiesView,
  change: Partial<Pick<CapabilitiesView, "q" | "status" | "place" | "topic">>,
): CapabilitiesView {
  return { ...view, ...change, page: 1, record: "" };
}

export function withoutFilters(view: CapabilitiesView): CapabilitiesView {
  return narrowCapabilities(view, NO_FILTERS);
}
