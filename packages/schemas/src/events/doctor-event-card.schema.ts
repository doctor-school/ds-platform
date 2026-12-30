import { z } from "zod";

import { RecordingProjectionSchema } from "../recordings/recordings.schema.js";
import { EventKindRefSchema } from "./events.schema.js";
import { EventVenueTimeZoneSchema } from "./event-venue.schema.js";
import { EventParticipationFormatSchema } from "./participation.schema.js";

/**
 * 019 EARS-2 — the shared event-card read model and its format vocabulary.
 *
 * The card's `format` is the closed delivery-mode axis `online | offline |
 * hybrid` and its `kind` is the event's one entry of 012's open event-kind
 * dictionary (019 «Amendment — 2026-10-01», #2509): the five-value catalogue
 * format retired, and a congress is a KIND (Конгресс), not a format.
 *
 * It is DELIBERATELY not the 012 `PublicEventSummarySchema` of
 * `taxonomy.schema.ts`: that one is the `.strict()` item DTO of
 * `GET /v1/public/projects/:key/events` and its strictness is a disclosure
 * boundary. Widening it would push 019's city/seats fields into an unrelated
 * taxonomy traversal, so 019's card payload is its own named model.
 *
 * Disclosure invariant (EARS-2, Invariants): NO field states who finances an
 * event and NO field carries a rouble price — the schema is `.strict()`, so a
 * sponsor/financier/price field added upstream is REJECTED here rather than
 * silently forwarded to the card.
 */
export const DoctorEventFormatSchema = EventParticipationFormatSchema;
export type DoctorEventFormat = z.infer<typeof DoctorEventFormatSchema>;

/** The seven canvas card states collapse onto the five payload states (019 §5). */
export const DoctorEventCardStateSchema = z.enum([
  "normal",
  "registered",
  "soldOut",
  "live",
  "recorded",
  /** 004 EARS-21 (#4435) — an event cancelled from `published`, kept in its slot marked «Отменено». */
  "cancelled",
]);
export type DoctorEventCardState = z.infer<typeof DoctorEventCardStateSchema>;

/**
 * The exact `PublicEventSummary` read model of 019's Event Model section — the
 * card payload. `pulCost` is attention points, never roubles, and `pulCost === 0`
 * renders no cost chip (#2534). `city`/`seatsLeft` are present exactly for an
 * offline-carrying event (`offline` or `hybrid`).
 */
export const DoctorEventCardSchema = z
  .object({
    id: z.string(),
    /**
     * The event's public slug — the SAME identifier `href` is minted from, but
     * carried as its own field so a host never has to parse an identifier back
     * out of a URL. 019 EARS-12 needs it: the guest CTA mints a
     * `?resume=<slug>` return target, and a slug re-derived by string-slicing
     * `href` would be a second, unvalidated identifier path.
     */
    slug: z.string(),
    href: z.string(),
    startsAt: z.string(),
    endsAt: z.string().nullable(),
    format: DoctorEventFormatSchema,
    /** The event's kind from the 012 dictionary; its `slug` is the `?kind=` facet value. */
    kind: EventKindRefSchema,
    title: z.string(),
    speaker: z.string(),
    source: z.string(),
    /** НМО is a chip and a facet only — never a heading or the primary filter. */
    nmo: z.boolean(),
    /** Cost in Pul attention points; `0` renders no cost label (019 EARS-2.4 as
     * amended 2026-11-10, #2534); a positive value renders «N Pul». */
    pulCost: z.number().int().nonnegative(),
    /**
     * Colleagues signed up — rendered in EVERY card state, except that it is
     * `null` while the event's «Скрыть число записавшихся» option is on
     * (019 EARS-19): the card then renders no count line at all.
     */
    signUpCount: z.number().int().nonnegative().nullable(),
    /** The event's own city (`venue_city`, 007 EARS-26). */
    city: z.string().optional(),
    /** The zone of that city — what an in-person card states its time in (004 EARS-12). */
    venueTimeZone: EventVenueTimeZoneSchema,
    seatsLeft: z.number().int().nonnegative().optional(),
    state: DoctorEventCardStateSchema,
    /**
     * The 014 recording answer — the SAME `RecordingProjection` the Academy
     * past card carries (`PastBroadcastCardSchema.recording`), from the same
     * batched projection read, so both hosts apply one playability rule
     * (wave-2 entry gate rows 10, 31). Present exactly on a `recorded` card
     * (the event has ended); `preparing` covers both a recording not yet
     * published and no recording at all.
     */
    recording: RecordingProjectionSchema.optional(),
  })
  .strict();
export type DoctorEventCard = z.infer<typeof DoctorEventCardSchema>;
