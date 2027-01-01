import {
  type EventAdminDetail,
  type EventTimeZones,
  EventTimeZonesSchema,
  type EventParticipationFormat,
  type SettlementSearchItem,
  SettlementSearchResultSchema,
  zoneLabelOf,
} from "@ds/schemas";

/** The city of an event as the form holds it; empty strings while none is chosen. */
export interface EventCityFields {
  /** «Город за границей или не найден»: the name is typed, the zone chosen. */
  cityTyped: boolean;
  settlementId: string;
  venueCity: string;
  venueTimeZone: string;
}

export const NO_EVENT_CITY: EventCityFields = {
  cityTyped: false,
  settlementId: "",
  venueCity: "",
  venueTimeZone: "",
};

/** The city the event stores, as form fields. */
export function eventCityFields(detail?: EventAdminDetail): EventCityFields {
  if (!detail?.venueCity) return NO_EVENT_CITY;
  return {
    cityTyped: !detail.settlement,
    settlementId: detail.settlement?.id ?? "",
    venueCity: detail.venueCity,
    venueTimeZone: detail.venueTimeZone ?? "",
  };
}

/**
 * An in-person event that never had a city stays valid without one (007
 * EARS-26); every other in-person event needs it.
 */
export function cityIsOptional(
  detail?: Pick<EventAdminDetail, "participationFormat" | "venueCity">,
): boolean {
  return detail?.participationFormat === "offline" && detail.venueCity === null;
}

/**
 * The city a save sends: a settlement by its id, whose name the server takes
 * from the book, or a typed name with its zone. An online event names none.
 */
export function eventCityVars(
  city: EventCityFields,
  format: EventParticipationFormat,
): {
  settlementId?: string | null;
  venueCity?: string | null;
  venueTimeZone?: string | null;
} {
  if (format === "online") return {};
  if (!city.cityTyped && city.settlementId) {
    return {
      settlementId: city.settlementId,
      venueTimeZone: city.venueTimeZone || null,
    };
  }
  const venueCity = city.venueCity.trim();
  if (!venueCity) {
    return { settlementId: null, venueCity: null, venueTimeZone: null };
  }
  return {
    settlementId: null,
    venueCity,
    venueTimeZone: city.venueTimeZone || null,
  };
}

/** A suggestion in one line: names repeat, so each one names its region. */
export function settlementLabel(
  settlement: Pick<SettlementSearchItem, "title" | "region">,
): string {
  return settlement.region.title === settlement.title
    ? settlement.title
    : `${settlement.title}, ${settlement.region.title}`;
}

/** A zone of the server's list. */
export type EventTimeZone = EventTimeZones["items"][number];

/**
 * A zone as an operator reads it: «ОАЭ, МСК+1 (Asia/Dubai)». The place and the
 * difference from Moscow at the moment of the event tell zones apart. It is found
 * by the IANA name too, and by the country, regions and cities it does not show.
 */
export function timeZoneOption(
  {
    timeZone,
    place,
    searchWords = [],
  }: Pick<EventTimeZone, "timeZone"> & Partial<EventTimeZone>,
  at: Date,
): { value: string; label: string; keywords: readonly string[] } {
  const difference = zoneLabelOf(timeZone, at);
  return {
    value: timeZone,
    label: place
      ? `${place}, ${difference} (${timeZone})`
      : `${difference} (${timeZone})`,
    keywords: searchWords,
  };
}

/** A typed city with the zone that stands beside it. */
export type CityZone = Pick<EventCityFields, "venueCity" | "venueTimeZone">;

/**
 * The city the zone was chosen or stored for, when the typed name is another one;
 * `null` when nothing asks for a check. The zone is never cleared: a corrected
 * typo must not cost the choice.
 */
export function cityZoneWasChosenFor(
  { venueCity, venueTimeZone }: CityZone,
  chosen: CityZone | null,
  stored:
    { venueCity: string | null; venueTimeZone: string | null } | undefined,
): string | null {
  if (!venueTimeZone) return null;
  const cities = [chosen, stored].flatMap((pair) =>
    pair?.venueCity?.trim() && pair.venueTimeZone === venueTimeZone
      ? [pair.venueCity.trim()]
      : [],
  );
  return cities.includes(venueCity.trim()) ? null : (cities[0] ?? null);
}

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/**
 * One answer of the settlement type-ahead as a `useServerCombobox` page. The read
 * is not paged and takes no empty query, so an empty box offers nothing yet.
 */
export async function fetchSettlementPage(
  { q }: { q: string },
  fetchImpl: Fetch = fetch,
): Promise<{ data: SettlementSearchItem[]; total: number; page: number }> {
  if (!q.trim()) return { data: [], total: 0, page: 1 };
  const res = await fetchImpl(
    `/v1/public/settlements/search?q=${encodeURIComponent(q.trim())}`,
    { headers: { accept: "application/json" } },
  );
  if (!res.ok) throw new Error(`settlement search: HTTP ${res.status}`);
  const { items } = SettlementSearchResultSchema.parse(await res.json());
  return { data: items, total: items.length, page: 1 };
}

/** The zones a typed city may take: the server's list, not the browser's. */
export async function fetchEventTimeZones(
  fetchImpl: Fetch = fetch,
): Promise<EventTimeZone[]> {
  const res = await fetchImpl("/v1/admin/events/time-zones", {
    credentials: "include",
    headers: { accept: "application/json" },
  });
  if (!res.ok) throw new Error(`event time zones: HTTP ${res.status}`);
  return EventTimeZonesSchema.parse(await res.json()).items;
}
