import { type ListUrlKeys, hrefOf } from "@ds/listing/model";
import {
  EVENTS_PAGE_QUERY_CODEC,
  type ListQueryEntry,
  addDoctorEventsFeedDays,
  encodeDoctorEventsFeedClubs,
  type RawQueryRecord,
  rawQueryFromEntries,
  rawQueryScalar,
} from "@ds/schemas";

import type { EventsFilterSet } from "./facets";
import type { EventsFeedHorizon, FeedTense } from "./feed";

/**
 * The events page's URL — ONE codec for both storefronts and both views (019
 * LD-1, gate rows 17, 51; §4.3 D1): the view (`view=month`, absent = the
 * feed), the displayed month, the tense, the horizon and every facet of either
 * host's set. Every href the page writes is built here from the codec's own
 * entries, never hand-assembled; the field table's order IS the URL's key
 * order (`EVENTS_PAGE_QUERY_CODEC`, `@ds/schemas`).
 *
 * The legacy Academy listing params that leave the URL (§4.3 D1). */
const LEGACY_PARAMS = ["tab", "cursor", "cursorTrail", "page"] as const;

/**
 * The facet keys of each host's `filterSet` (row 58) — the facets that reach
 * that host's reads; the rest of the codec never leaves the page.
 */
export const FACET_KEYS: Readonly<Record<EventsFilterSet, readonly string[]>> =
  {
    doctor: ["format", "kind", "specialty", "city", "nmo", "free", "q"],
    academy: ["project", "expert", "topic", "q"],
  };

/**
 * What the list module replaces and resets of a host's URL: its facets, and the
 * horizon with the day — a new facet is a new reading.
 */
export function listKeysOf(filterSet: EventsFilterSet): ListUrlKeys {
  return {
    applied: FACET_KEYS[filterSet],
    extent: ["day", "from", "to", "count"],
  };
}

/** The horizon keys a feed read takes besides the facets. */
const HORIZON_KEYS = ["from", "to", "count"] as const;

/**
 * The codec's entries without the values the codec defaults to — the canonical
 * URL states only what differs from the default reading. `specialty` has no
 * entry: an absent scope is the server-resolved default (019 LD-9), and an
 * explicit «Моя и смежные» is a scope of its own that the URL keeps.
 */
const DEFAULTS: Readonly<Record<string, string>> = {
  tense: "upcoming",
};
function codecEntries(raw: RawQueryRecord): ListQueryEntry[] {
  return EVENTS_PAGE_QUERY_CODEC.reencode(raw).filter(
    ([key, value]) => DEFAULTS[key] !== value,
  );
}

/**
 * The page's query with each of its own keys as the codec understood it (050
 * EARS-10): every value stands alone and a malformed one is gone.
 */
export function pageQueryOf(raw: RawQueryRecord): RawQueryRecord {
  const understood = rawQueryFromEntries(codecEntries(raw));
  const { keys } = EVENTS_PAGE_QUERY_CODEC;
  return Object.fromEntries(
    Object.entries(raw).map(([key, value]) => [
      key,
      keys.includes(key) ? understood[key] : value,
    ]),
  );
}

/**
 * The page without its search, facets and length: its canonical address (050
 * EARS-11). The view, the month and the tense are pages of their own.
 */
export function canonicalHref(listing: string, raw: RawQueryRecord): string {
  const { view, month, tense } = raw;
  return pageHref(listing, { view, month, tense });
}

/** The page at a raw query — the canonical href of any state the page writes. */
export function pageHref(listing: string, raw: RawQueryRecord): string {
  return hrefOf(listing, codecEntries(raw));
}

/** The tense a raw query reads — «Будущие» unless it says `tense=past`. */
export function feedTenseOf(raw: RawQueryRecord): FeedTense {
  return rawQueryScalar(raw.tense) === "past" ? "past" : "upcoming";
}

/**
 * §4.3 D1 — a legacy Academy listing URL answers a permanent redirect to its
 * canonical form: `tab=past` → `tense=past`; `cursor`, `cursorTrail` and `page`
 * are dropped (the reader lands on the first batch); `view` / `month` keep
 * their meaning in the codec. `null` when the URL is canonical already.
 */
export function canonicalFeedRedirect(
  listing: string,
  raw: RawQueryRecord,
): string | null {
  if (!LEGACY_PARAMS.some((key) => raw[key] !== undefined)) return null;
  const tense = rawQueryScalar(raw.tab) === "past" ? "past" : feedTenseOf(raw);
  const rest: RawQueryRecord = { ...raw };
  for (const key of LEGACY_PARAMS) delete rest[key];
  rest.tense = tense === "past" ? "past" : undefined;
  return hrefOf(listing, codecEntries(rest));
}

/**
 * A tense tab's href: the facets stay, the horizon resets — a horizon is the
 * extent of one tense's reading and means nothing in the other.
 */
export function tenseHref(
  listing: string,
  raw: RawQueryRecord,
  tense: FeedTense,
): string {
  const next: RawQueryRecord = {
    ...raw,
    tense: tense === "past" ? "past" : undefined,
    from: undefined,
    to: undefined,
    count: undefined,
    day: undefined,
  };
  return hrefOf(listing, codecEntries(next));
}

/**
 * «Показать ещё» — the same reading over a wider extent: «Будущие» grows to
 * the read's `nextCount` events from `from` (a count, so a step adds exactly
 * its events even inside a day), «Прошедшие» widens `from` back to `nextFrom`
 * (D2). `null` when nothing lies beyond in the reading's direction.
 */
export function showMoreHref(
  listing: string,
  raw: RawQueryRecord,
  horizon: EventsFeedHorizon,
): string | null {
  if (feedTenseOf(raw) === "past") {
    if (horizon.nextFrom === null) return null;
    return hrefOf(
      listing,
      codecEntries({ ...raw, from: horizon.nextFrom, to: horizon.to }),
    );
  }
  if (horizon.nextCount === null) return null;
  return hrefOf(
    listing,
    codecEntries({
      ...raw,
      from: horizon.from,
      to: undefined,
      count: String(horizon.nextCount),
    }),
  );
}

/** The page query with one facet removed. */
export function withoutFeedQuery(
  raw: RawQueryRecord,
  key: string,
): RawQueryRecord {
  return { ...raw, [key]: undefined };
}

/** Only the entries of `keys`, in the codec's order. */
function onlyKeys(
  entries: readonly ListQueryEntry[],
  keys: readonly string[],
): ListQueryEntry[] {
  return entries.filter(([key]) => keys.includes(key));
}

/**
 * The feed READ's query: the horizon and the host set's facets of the codec,
 * with the tense under the name the host's read takes (`contentSet.tenseParam`)
 * — always stated, since a read without it is a different read on the Academy
 * api. The view, the month and the other host's facets never reach a read.
 */
export function feedReadQuery(
  raw: RawQueryRecord,
  tenseParam: string,
  filterSet: EventsFilterSet,
  /** 023 EARS-15 — a school's clubs; an empty list is a filter too. No URL of the page carries it. */
  clubs?: readonly string[],
): URLSearchParams {
  const tense = feedTenseOf(raw);
  const entries = onlyKeys(codecEntries(raw), [
    ...HORIZON_KEYS,
    ...FACET_KEYS[filterSet],
  ]);
  return new URLSearchParams([
    ...entries,
    [tenseParam, tense],
    ...(clubs === undefined ? [] : [encodeDoctorEventsFeedClubs(clubs)]),
  ]);
}

/**
 * The «Идёт сейчас» read's href (019 EARS-6, #2907). On both hosts the strip
 * follows the WHOLE applied filter set the feed reads — the host's facet keys
 * (the doctor's specialty scope and facets, the Academy's project / expert /
 * topic) — so it never shows an эфир the feed below it hides. The server render
 * and the browser's refresh both read THIS, so the strip can never answer a
 * different filter set than the one it was painted with. The horizon, the tense
 * and the view never reach it («now» is the strip's only horizon); the default
 * scope stays unstated, as in every href.
 */
export function liveReadHref(
  livePath: string,
  raw: RawQueryRecord,
  filterSet: EventsFilterSet,
): string {
  return hrefOf(livePath, onlyKeys(codecEntries(raw), FACET_KEYS[filterSet]));
}

/**
 * A month READ's query (row 54): the month (or the counts' year) and the host
 * set's facets — the month view and the picker narrow as the feed does.
 */
export function monthReadQuery(
  raw: RawQueryRecord,
  filterSet: EventsFilterSet,
  period: { month: string } | { year: string },
): URLSearchParams {
  const facets = onlyKeys(codecEntries(raw), FACET_KEYS[filterSet]);
  return new URLSearchParams([...Object.entries(period), ...facets]);
}

/** The view the URL selects — the feed unless it says `view=month`. */
export function pageViewOf(raw: RawQueryRecord): "feed" | "month" {
  return rawQueryScalar(raw.view) === "month" ? "month" : "feed";
}

/** The displayed month the URL names, if well-formed. */
export function pageMonthOf(raw: RawQueryRecord): string | undefined {
  return EVENTS_PAGE_QUERY_CODEC.read(raw).month;
}

/**
 * The switch between the two views of the one page (row 51): «Календарь на
 * месяц →» / «← Лента событий». The tense and the facets stay; the horizon and
 * the day are the feed's extent and leave with it.
 */
export function viewHref(
  listing: string,
  raw: RawQueryRecord,
  view: "feed" | "month",
): string {
  return hrefOf(
    listing,
    codecEntries({
      ...raw,
      view: view === "month" ? "month" : undefined,
      day: undefined,
      from: undefined,
      to: undefined,
      count: undefined,
    }),
  );
}

/**
 * The page with another displayed month (‹ ›, the picker, «Сегодня» — absent
 * = the current month): the view, the tense and the facets stay; a day
 * selection belongs to the month it was made in.
 */
export function monthHref(
  listing: string,
  raw: RawQueryRecord,
  month: string | undefined,
): string {
  return hrefOf(listing, codecEntries({ ...raw, month, day: undefined }));
}

/**
 * A tense's default extent as of `today`, as far as the href can know it —
 * the one horizon resolution of both reads (`resolveEventHorizonFromData`,
 * apps/api). Both tenses open on the 10 events nearest today (019 LD-2) — a
 * moving edge only the data knows — so the known extent is the empty one at
 * the fixed edge: «Будущие» `[today, today)`, «Прошедшие» `[tomorrow,
 * tomorrow)`, and a day switched to is always written in by widening the
 * moving edge to it.
 */
function defaultExtent(
  tense: FeedTense,
  today: string,
): { from: string; to: string } {
  const edge = tense === "past" ? addDoctorEventsFeedDays(today, 1) : today;
  return { from: edge, to: edge };
}

/**
 * THE day-href rule (rows 53, 56, 57) — the compact month's day click, the
 * month grid's «+N ещё» and the dot grid's agenda all take it: the feed moved
 * to `date`, with `day` (the day the feed scrolls to — it never narrows the
 * read) and that day's month.
 *
 * A day on the other side of today selects the tense that holds it: a day
 * before today reads «Прошедшие», today and later read «Будущие» (today is
 * «Будущие»'s anchor). `today` is the page's one today — the api's, carried by
 * the feed read (wave-2 gate §4.3 D10, `pageTodayOf`) — never inferred from
 * the extent, which the URL echoes and «Показать ещё» widens.
 *
 * With the tense unchanged the reader's extent is KEPT (the raw `from` / `to`,
 * a «Показать ещё» widening included) — a day click never shrinks the read to
 * the default one. A tense switch drops it for the other tense's default
 * extent. A day the extent does not hold widens it in the tense's direction so
 * the day is inside the read: «Будущие» widens the exclusive `to` to the day
 * after it — its last day too, which a `count` step may hold only in part
 * (019 LD-2) — and drops the `count`; «Прошедшие» widens `from` back to it.
 * With the tense unchanged and
 * no served extent known the href never invents one.
 */
export function dayHref(
  listing: string,
  raw: RawQueryRecord,
  date: string,
  horizon: { from: string; to: string } | undefined,
  today: string,
): string {
  const current = feedTenseOf(raw);
  const tense: FeedTense = date < today ? "past" : "upcoming";
  const switched = tense !== current;
  const extent = switched ? defaultExtent(tense, today) : horizon;
  // «Будущие»'s last day may continue past its `count` (019 LD-2), so a
  // click on it, too, takes the whole day in.
  const lastDay =
    extent === undefined ? undefined : addDoctorEventsFeedDays(extent.to, -1);
  const widen =
    extent === undefined
      ? {}
      : tense === "upcoming" && date >= lastDay!
        ? {
            from: extent.from,
            to: addDoctorEventsFeedDays(date, 1),
            count: undefined,
          }
        : tense === "past" && date < extent.from
          ? { from: date, to: extent.to }
          : {};
  return hrefOf(
    listing,
    codecEntries({
      ...raw,
      tense: tense === "past" ? "past" : undefined,
      ...(switched ? { from: undefined, to: undefined, count: undefined } : {}),
      ...widen,
      view: undefined,
      day: date,
      month: date.slice(0, 7),
    }),
  );
}
