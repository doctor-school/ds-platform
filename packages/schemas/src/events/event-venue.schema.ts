import { z } from "zod";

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
