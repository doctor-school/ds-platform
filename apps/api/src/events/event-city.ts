import type { Event } from "@ds/db";
import {
  type EventParticipationFormat,
  type EventTimeRefusal,
  type EventTimeZones,
  instantToWallClock,
  MOSCOW_TIME_ZONE,
  shownTimeZoneOf,
  wallClockToInstant,
} from "@ds/schemas";
import type { EventSettlement } from "../addresses/settlements.repository.js";
import {
  type EventClassificationField,
  EventClassificationError,
} from "./event-classification.js";
import { timeZoneSearchWords } from "./time-zone-search-words.js";

// 007 EARS-26, EARS-28 (#2547) — the city of an event and the zone its start is
// typed in, as the write commands apply them. Pure rules over what was read: the
// settlement comes from `SettlementsRepository`, the clock from `@ds/schemas`.

/** What the event stores of its city. */
export type StoredCity = Pick<
  Event,
  "settlementId" | "venueCity" | "venueTimeZone"
>;

/** The city as a command names it; an omitted key leaves what is stored. */
export interface CityInput {
  settlementId?: string | null | undefined;
  venueCity?: string | null | undefined;
  venueTimeZone?: string | null | undefined;
}

const NO_CITY: StoredCity = {
  settlementId: null,
  venueCity: null,
  venueTimeZone: null,
};

function refuse(
  field: EventClassificationField,
  reason: EventTimeRefusal,
  message: string,
): never {
  throw new EventClassificationError(field, message, reason);
}

/**
 * The city an event holds after a command.
 *
 * - An online event holds none, whatever it held.
 * - An in-person event needs one when it is created, when it becomes an
 *   in-person one, and when it has one already; one that never had a city stays
 *   valid without it.
 * - A settlement gives its name and zone at the moment it is CHOSEN. Named again,
 *   it changes nothing the event stores, so a renamed or retired settlement and a
 *   changed zone table never move an event.
 */
export async function resolveEventCity(input: {
  city: CityInput;
  format: EventParticipationFormat;
  /** The event before the command; `null` for a new one. */
  stored:
    (StoredCity & { participationFormat: EventParticipationFormat }) | null;
  findSettlement: (id: string) => Promise<EventSettlement | null>;
}): Promise<StoredCity> {
  const { city, format, stored } = input;
  if (format === "online") {
    if (city.settlementId || city.venueCity || city.venueTimeZone) {
      refuse("venueCity", "format", "an online event has no city");
    }
    return NO_CITY;
  }
  const resolved = await namedCity(
    city,
    stored ?? NO_CITY,
    input.findSettlement,
  );
  const neverHadOne =
    stored?.participationFormat === "offline" && stored.venueCity === null;
  if (format === "offline" && resolved.venueCity === null && !neverHadOne) {
    refuse("venueCity", "required", "an in-person event needs a city");
  }
  return resolved;
}

async function namedCity(
  city: CityInput,
  stored: StoredCity,
  findSettlement: (id: string) => Promise<EventSettlement | null>,
): Promise<StoredCity> {
  // A typed city replaces a stored settlement; a zone alone keeps it.
  const settlementId =
    city.settlementId === undefined && !city.venueCity
      ? city.venueCity === undefined
        ? stored.settlementId
        : null
      : (city.settlementId ?? null);
  if (settlementId !== null) {
    return settlementCity(settlementId, city, stored, findSettlement);
  }
  const venueCity =
    (city.venueCity === undefined && city.settlementId === undefined
      ? stored.venueCity
      : city.venueCity) || null;
  const venueTimeZone =
    city.venueTimeZone === undefined
      ? venueCity !== null && venueCity === stored.venueCity
        ? stored.venueTimeZone
        : null
      : city.venueTimeZone;
  if (venueCity === null) {
    if (city.venueTimeZone) {
      refuse("venueCity", "required", "a zone needs the city it belongs to");
    }
    return NO_CITY;
  }
  if (!venueTimeZone) {
    refuse("venueTimeZone", "required", "a typed city needs its zone");
  }
  return { settlementId: null, venueCity, venueTimeZone };
}

async function settlementCity(
  settlementId: string,
  city: CityInput,
  stored: StoredCity,
  findSettlement: (id: string) => Promise<EventSettlement | null>,
): Promise<StoredCity> {
  const kept = settlementId === stored.settlementId;
  if (
    kept &&
    (!city.venueTimeZone || city.venueTimeZone === stored.venueTimeZone)
  ) {
    return {
      settlementId,
      venueCity: stored.venueCity,
      venueTimeZone: stored.venueTimeZone,
    };
  }
  const found = await findSettlement(settlementId);
  if (!found) refuse("settlementId", "unknown", "unknown settlement");
  if (found.retired && !kept) {
    refuse("settlementId", "retired", "this settlement left the book");
  }
  const venueCity = kept ? stored.venueCity : found.title;
  const asked = city.venueTimeZone;
  // A region the table does not hold is offered with the whole zone list.
  if (found.zones.length === 0) {
    if (!asked) {
      refuse("venueTimeZone", "required", "the zone of this region is unknown");
    }
    return { settlementId, venueCity, venueTimeZone: asked };
  }
  if (asked && !found.zones.includes(asked)) {
    refuse("venueTimeZone", "region", "the region does not live by this zone");
  }
  return { settlementId, venueCity, venueTimeZone: asked ?? found.zones[0]! };
}

/** «ОАЭ» for `Asia/Dubai`: the Russian name of the place that lives by a zone. */
function timeZonePlace(timeZone: string): string {
  const name = new Intl.DateTimeFormat("ru", {
    timeZone,
    timeZoneName: "shortGeneric",
  })
    .formatToParts(new Date())
    .find((part) => part.type === "timeZoneName")?.value;
  return name ?? timeZone;
}

let timeZones: EventTimeZones | undefined;

/** The zones a typed city may take; built once, a formatter per zone is slow. */
export function eventTimeZones(): EventTimeZones {
  timeZones ??= {
    items: Intl.supportedValuesOf("timeZone").map((timeZone) => ({
      timeZone,
      place: timeZonePlace(timeZone),
      searchWords: timeZoneSearchWords(timeZone),
    })),
  };
  return timeZones;
}

/** The zone the start of an event is typed in: the city's in person, МСК otherwise. */
export function typingZoneOf(event: {
  participationFormat: EventParticipationFormat;
  venueTimeZone: string | null;
}): string {
  return shownTimeZoneOf(event, MOSCOW_TIME_ZONE);
}

/** The instant a typed start names; a time the clocks skip is refused at its field. */
export function typedStart(
  local: string,
  zone: string,
  field: "startsAtLocal" | "startsAtMsk",
): Date {
  return (
    wallClockToInstant(local, zone) ??
    refuse(field, "skipped", `${local} does not exist in ${zone}`)
  );
}

/** The start in the one field of the format; the field of the other one is refused. */
export function startInput(
  input: {
    startsAtMsk?: string | undefined;
    startsAtLocal?: string | undefined;
  },
  format: EventParticipationFormat,
): { value: string | undefined; field: "startsAtLocal" | "startsAtMsk" } {
  const inPerson = format === "offline";
  const foreign = inPerson ? "startsAtMsk" : "startsAtLocal";
  if (input[foreign] !== undefined) {
    refuse(
      foreign,
      "format",
      `${foreign} is not the start of an ${format} event`,
    );
  }
  const field = inPerson ? "startsAtLocal" : "startsAtMsk";
  return { value: input[field], field };
}

/**
 * 007 EARS-28 — the start of an edited event. What the operator typed is the
 * time on the wall, so it is what stays: with no start in the request, or with
 * the one already shown, a new zone reads the stored hours in the new zone.
 * `undefined` when the instant does not change.
 *
 * The stored instant wins while neither the hours nor the zone change: the wall
 * clock has no seconds, and it names the first of two repeated hours only.
 */
export function editedStart(
  input: {
    startsAtMsk?: string | undefined;
    startsAtLocal?: string | undefined;
  },
  stored: {
    startsAt: Date;
    participationFormat: EventParticipationFormat;
    venueTimeZone: string | null;
  },
  next: {
    participationFormat: EventParticipationFormat;
    venueTimeZone: string | null;
  },
): Date | undefined {
  const from = typingZoneOf(stored);
  const to = typingZoneOf(next);
  const shown = instantToWallClock(stored.startsAt, from);
  const { value, field } = startInput(input, next.participationFormat);
  const local = value ?? shown;
  if (local === shown && from === to) return undefined;
  return typedStart(local, to, field);
}
