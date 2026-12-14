import type { CrosswalkDomain } from "./reference-level.js";

/**
 * #4604 — which raw columns feed which `value_crosswalk` domain. Derived from
 * the mapping register (`tools/old-platform/mapping/register/*.csv`): a row
 * whose rule routes the value through value_crosswalk is a feed here or a
 * named exclusion below; `test/old-platform-migration/cleansing-feeds.spec.ts`
 * re-derives the list from the register and fails on any drift.
 *
 * `list`: the cell holds several titles separated by commas (outside quotes;
 * a known comma-bearing title of the domain is kept whole, `splitList`);
 * otherwise the cell is one value.
 */
export interface CleansingFeed {
  readonly domain: CrosswalkDomain;
  readonly schema: "bubble" | "directual";
  readonly table: string;
  readonly column: string;
  readonly list: boolean;
}

export interface CleansingFeedExclusion {
  readonly domain: CrosswalkDomain;
  /** `raw_<schema>.<table>.<column>`. */
  readonly column: string;
  readonly reason: string;
}

const feed = (
  domain: CrosswalkDomain,
  schema: CleansingFeed["schema"],
  table: string,
  column: string,
  list = false,
): CleansingFeed => ({ domain, schema, table, column, list });

/** The canonical name of a feed, independent of the raw schema prefix. */
export const feedName = (f: CleansingFeed) =>
  `raw_${f.schema}.${f.table}.${f.column}`;

/** In run order: domain by domain, then by name. */
export const CLEANSING_FEEDS: readonly CleansingFeed[] = [
  feed("settlement", "bubble", "users", "city"),
  feed("settlement", "bubble", "users", "city_text"),
  feed("settlement", "directual", "all_users", "city"),
  feed("settlement", "directual", "city", "fullName"),
  feed("settlement", "directual", "webuser", "city_text"),
  feed("med-organisation", "bubble", "users", "work_places", true),
  feed("med-organisation", "directual", "all_users", "work_places", true),
  feed("med-organisation", "directual", "all_users", "work_places_kate", true),
  feed("med-organisation", "directual", "webuser", "work_places", true),
  feed("med-organisation", "directual", "work_place", "title"),
  feed("specialty", "bubble", "events", "main_specialties", true),
  feed("specialty", "bubble", "events", "other_specialties", true),
  feed("specialty", "bubble", "users", "specialties", true),
  feed("specialty", "directual", "all_users", "specialties", true),
  feed("specialty", "directual", "speciality", "title"),
  feed("position", "bubble", "users", "positions", true),
  feed("position", "directual", "all_users", "positions", true),
  feed("position", "directual", "position", "title"),
  feed("association", "bubble", "users", "associations", true),
  feed("association", "directual", "all_users", "associations", true),
  feed("association", "directual", "association", "title"),
];

export const CLEANSING_FEED_EXCLUSIONS: readonly CleansingFeedExclusion[] = [
  {
    domain: "settlement",
    column: "raw_bubble.cities.fullName",
    reason:
      "parked mirror of raw_directual.city.fullName (Directual wins); its titles are fed through that column",
  },
  {
    domain: "settlement",
    column: "raw_directual.webuser.city",
    reason:
      "holds raw_directual.city ids, not titles; the titles are fed through raw_directual.city.fullName",
  },
  {
    domain: "settlement",
    column: "raw_directual.exchange_datawebhookdata.city",
    reason:
      "only the 12 exchange-only persons (#4505) read it; the people transform selects those rows and cleanses their cities through this module — feeding all 81k payload rows would queue values no DS row reads",
  },
  {
    domain: "med-organisation",
    column: "raw_directual.work_place.type",
    reason:
      "the old dictionary entry's kind, not an organisation title; it has no DS field and no value to match",
  },
  {
    domain: "specialty",
    column: "raw_bubble.specialties.title",
    reason:
      "parked mirror of raw_directual.speciality.title (identical titles, Directual wins); fed through that column",
  },
  {
    domain: "specialty",
    column: "raw_directual.webuser.specialties",
    reason:
      "holds raw_directual.speciality ids, not titles; the titles are fed through raw_directual.speciality.title",
  },
  {
    domain: "specialty",
    column: "raw_directual.event.main_specialties",
    reason:
      "holds raw_directual.speciality ids, not titles; the titles are fed through raw_directual.speciality.title",
  },
  {
    domain: "specialty",
    column: "raw_directual.event.other_specialties",
    reason:
      "holds raw_directual.speciality ids, not titles; the titles are fed through raw_directual.speciality.title",
  },
  {
    domain: "position",
    column: "raw_directual.webuser.positions",
    reason:
      "holds raw_directual.position ids, not titles; the titles are fed through raw_directual.position.title",
  },
  {
    domain: "association",
    column: "raw_directual.webuser.associations",
    reason:
      "holds raw_directual.association ids, not titles; the titles are fed through raw_directual.association.title",
  },
];
