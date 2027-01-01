import type { Event } from "@ds/db";
import {
  EVENT_LENGTH_MAX_MINUTES,
  type EventOrigin,
  type EventParticipationFormat,
  type EventTimeRefusal,
  type EventTimeZones,
  instantToWallClock,
  minutesToTypedEnd,
  MOSCOW_TIME_ZONE,
  shownTimeZoneOf,
  timeZoneSearchWords,
  wallClockToInstant,
} from "@ds/schemas";
import type { EventSettlement } from "../addresses/settlements.repository.js";
import {
  type EventClassificationField,
  EventClassificationError,
} from "./event-classification.js";

// 007 EARS-26 to EARS-28 (#2547, #5207) — the city of an event, the zone its time
// is typed in and the length its end gives, as the write commands apply them. Pure rules over what was read: the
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

/** What decides in which clock, and in which fields, the time of an event is typed. */
export interface EventTypingFacts {
  participationFormat: EventParticipationFormat;
  venueTimeZone: string | null;
  origin: EventOrigin;
}

/**
 * An in-person event is typed as a start and an end by the clock of its city
 * (007 EARS-27). Any other event is typed as a start in МСК and minutes, and so
 * is an архивный эфир, whatever its format (014 EARS-24).
 */
function typedByCityClock(
  event: Pick<EventTypingFacts, "participationFormat" | "origin">,
): boolean {
  return event.participationFormat === "offline" && event.origin !== "legacy";
}

function typingZoneOf(event: EventTypingFacts): string {
  return typedByCityClock(event)
    ? shownTimeZoneOf(event, MOSCOW_TIME_ZONE)
    : MOSCOW_TIME_ZONE;
}

/** The instant a typed time names; a time the clocks skip is refused at its field. */
export function typedMoment(
  local: string,
  zone: string,
  field: "startsAtLocal" | "startsAtMsk" | "endsAtLocal",
): Date {
  return (
    wallClockToInstant(local, zone) ??
    refuse(field, "skipped", `${local} does not exist in ${zone}`)
  );
}

/** The time of an event as a command names it; an omitted key leaves what is stored. */
export interface TimeInput {
  startsAtMsk?: string | undefined;
  durationMin?: number | undefined;
  startsAtLocal?: string | undefined;
  endsAtLocal?: string | undefined;
}

/** The fields of the pair the event does not take are refused (007 EARS-27). */
function refuseForeignPair(input: TimeInput, next: EventTypingFacts): void {
  const foreign = typedByCityClock(next)
    ? (["startsAtMsk", "durationMin"] as const)
    : (["startsAtLocal", "endsAtLocal"] as const);
  for (const field of foreign) {
    if (input[field] !== undefined) {
      refuse(
        field,
        "format",
        `${field} is not how the time of this ${next.participationFormat} event is typed`,
      );
    }
  }
}

/** The length a typed end gives, refused at the end when it is no length. */
function typedLength(
  startsAt: Date,
  endLocal: string,
  zone: string,
  storedMinutes: number | null,
): number {
  const minutes = minutesToTypedEnd(startsAt, endLocal, zone, storedMinutes);
  if (minutes === null) {
    return refuse(
      "endsAtLocal",
      "skipped",
      `${endLocal} does not exist in ${zone}`,
    );
  }
  if (minutes <= 0) {
    refuse("endsAtLocal", "order", "the end is not later than the start");
  }
  if (minutes !== storedMinutes) {
    assertLength(minutes, "offline", "endsAtLocal");
  }
  return minutes;
}

function assertLength(
  minutes: number,
  format: EventParticipationFormat,
  field: "endsAtLocal" | "durationMin",
): void {
  const max = EVENT_LENGTH_MAX_MINUTES[format];
  if (minutes > max) {
    refuse(field, "tooLong", `an ${format} event lasts at most ${max} minutes`);
  }
}

/** What the event stores of its time: the one instant and the length in minutes. */
export interface StoredTime {
  startsAt: Date;
  durationMin: number;
}

/** 007 EARS-27 — the time of a new event; its schema has proven the pair is whole. */
export function createdTime(
  input: TimeInput,
  event: EventTypingFacts,
): StoredTime {
  refuseForeignPair(input, event);
  const zone = typingZoneOf(event);
  if (!typedByCityClock(event)) {
    return {
      startsAt: typedMoment(input.startsAtMsk!, zone, "startsAtMsk"),
      durationMin: input.durationMin!,
    };
  }
  const startsAt = typedMoment(input.startsAtLocal!, zone, "startsAtLocal");
  return {
    startsAt,
    durationMin: typedLength(startsAt, input.endsAtLocal!, zone, null),
  };
}

/**
 * 007 EARS-27, EARS-28 — what an edit changes of the time; an absent key changes
 * nothing. What the operator typed is the time on the wall, so it is what stays:
 * with no start in the request, or with the one already shown, a new zone reads
 * the stored hours in the new zone. The length stays unless the request gives
 * another one, and the switch to a format with a shorter limit checks it.
 *
 * The stored instant wins while neither the hours nor the zone change: the wall
 * clock has no seconds, and it names the first of two repeated hours only. The
 * stored length wins in the same way while the end it gives reads as typed.
 */
export function editedTime(
  input: TimeInput,
  stored: EventTypingFacts & StoredTime,
  next: Omit<EventTypingFacts, "origin">,
): Partial<StoredTime> {
  const after = { ...next, origin: stored.origin };
  refuseForeignPair(input, after);
  const from = typingZoneOf(stored);
  const to = typingZoneOf(after);
  const inCity = typedByCityClock(after);
  const shown = instantToWallClock(stored.startsAt, from);
  const local = (inCity ? input.startsAtLocal : input.startsAtMsk) ?? shown;
  const startsAt =
    local === shown && from === to
      ? stored.startsAt
      : typedMoment(local, to, inCity ? "startsAtLocal" : "startsAtMsk");
  const durationMin =
    input.endsAtLocal === undefined
      ? (input.durationMin ?? stored.durationMin)
      : typedLength(startsAt, input.endsAtLocal, to, stored.durationMin);
  if (
    input.durationMin !== undefined ||
    next.participationFormat !== stored.participationFormat
  ) {
    assertLength(durationMin, next.participationFormat, "durationMin");
  }
  return {
    ...(startsAt === stored.startsAt ? {} : { startsAt }),
    ...(durationMin === stored.durationMin ? {} : { durationMin }),
  };
}
