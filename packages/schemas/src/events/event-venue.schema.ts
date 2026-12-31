import { z } from "zod";
import { isTimeZoneName } from "./event-wall-clock.js";
import type { EventParticipationFormat } from "./participation.schema.js";

/**
 * 007 EARS-26 (#2547) — the city and the zone the event itself stores, as every
 * read model carries them. Both are publish-safe and are null together: an
 * online event has neither, and an in-person event without a city shows МСК.
 * `venueTimeZone` is what `formatEventTime` needs beside the format.
 */
export const EventVenueTimeZoneSchema = z.string().min(1).nullable();

/** Spread into a projection that prints the name of the city too. */
export const EVENT_VENUE_SHAPE = {
  venueCity: z.string().min(1).nullable(),
  venueTimeZone: EventVenueTimeZoneSchema,
};

/** The longest city name: the limit of a settlement title (`events.venue_city`). */
export const EVENT_CITY_MAX_LENGTH = 256;

/**
 * Why a city, a zone, a start or an end of an event is refused (007 EARS-26 to
 * EARS-28), as `params.reason` of the 400 issue: the form names each at its field in its
 * own words.
 */
export const EVENT_TIME_REFUSALS = [
  /** An in-person event needs a city and an end, a city needs a zone, an event needs a start. */
  "required",
  /** No such settlement, or no such zone. */
  "unknown",
  /** The settlement has left the reference book and is newly chosen. */
  "retired",
  /** The region of the settlement does not live by this zone. */
  "region",
  /** The field belongs to an event of another participation format. */
  "format",
  /** The clocks of the city skip this time, or the date does not exist. */
  "skipped",
  /** The end is not later than the start. */
  "order",
  /** Longer than an event of this format may last ({@link EVENT_LENGTH_MAX_MINUTES}). */
  "tooLong",
] as const;
export type EventTimeRefusal = (typeof EVENT_TIME_REFUSALS)[number];

/**
 * The longest event of each format, in minutes (007 EARS-27): 14 days in person,
 * 24 hours for the others, whose attendance share is counted from the whole length.
 */
export const EVENT_LENGTH_MAX_MINUTES: Record<
  EventParticipationFormat,
  number
> = { offline: 14 * 24 * 60, hybrid: 24 * 60, online: 24 * 60 };

/** A start or an end typed on the wall of the hall, `YYYY-MM-DDTHH:mm`, in the zone of the city. */
export const LocalDateTimeSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/u);

/**
 * The city of an event as a command names it: a settlement of the reference
 * book, whose name and zone the SERVER takes from the book, or a typed city with
 * a zone. `venueTimeZone` goes with a settlement only to choose among the zones
 * of a region with several. `null` clears; an omitted key leaves.
 */
export const EVENT_CITY_INPUT_SHAPE = {
  settlementId: z.uuid().toLowerCase().nullish(),
  venueCity: z.string().trim().max(EVENT_CITY_MAX_LENGTH).nullish(),
  venueTimeZone: z
    .string()
    .trim()
    .max(64)
    .refine(isTimeZoneName, {
      params: { reason: "unknown" satisfies EventTimeRefusal },
    })
    .nullish(),
};

/**
 * `GET /v1/admin/events/time-zones` — the zones a typed city may take, each with
 * the Russian name of the place that lives by it — browsers do not carry them —
 * and with the words it is found by and never shown with: its country, regions
 * and cities.
 */
export const EventTimeZonesSchema = z.object({
  items: z.array(
    z.object({
      timeZone: z.string(),
      place: z.string(),
      searchWords: z.array(z.string()),
    }),
  ),
});
export type EventTimeZones = z.infer<typeof EventTimeZonesSchema>;
