import { z } from "zod";
import { EVENT_VENUE_SHAPE } from "./event-venue.schema.js";
import { RecordingProjectionSchema } from "../recordings/recordings.schema.js";
import {
  PublicEventPageSpeakerSchema,
  PublicEventStateSchema,
} from "./events.schema.js";
import { EventParticipationFormatSchema } from "./participation.schema.js";

/**
 * 004 EARS-20 (#4434) — the cancellation a public page carries on an event
 * cancelled from `published`: the operator's public text (`null` when none was
 * given) and the replacement event once one is marked and public (007 EARS-23;
 * `null` otherwise). Strict and category-free: the internal reason category,
 * the left state and every operator field stay on the admin read (EARS-10).
 */
export const PublicEventCancellationSchema = z
  .object({
    publicText: z.string().nullable(),
    replacement: z
      .object({
        slug: z.string(),
        title: z.string(),
        startsAt: z.iso.datetime({ offset: true }),
        // The page states the start by 004 EARS-12: the replacement's own
        // format and the zone of its own city.
        format: EventParticipationFormatSchema,
        venueTimeZone: EVENT_VENUE_SHAPE.venueTimeZone,
      })
      .strict()
      .nullable(),
  })
  .strict();
export type PublicEventCancellation = z.infer<
  typeof PublicEventCancellationSchema
>;

/**
 * The public event-page projection lives in its own module for the same reason
 * `public-listing.schema.ts` does: it composes an EVENT contract with the
 * RECORDINGS contract, and `recordings.schema.ts` already imports the event
 * primitives (`StreamProviderSchema`, `EmbedRefSchema`,
 * `RecordingExpectedBySchema`). Declaring the composition inside
 * `events.schema.ts` would close that import into a cycle whose module-eval
 * order leaves a zod schema undefined at definition time — a runtime failure,
 * not a lint finding. Downstream composition modules are this package's
 * standing answer to that, so the projection sits one level below both halves.
 */

/**
 * `PublicEventPage` — the publish-safe projection returned by
 * `GET /v1/public/events/:idOrSlug` (004 design §3, EARS-1). It is an
 * ALLOW-LIST, not a redactor: only the fields named here are ever exposed, so a
 * new internal column stays invisible to the public API until it is explicitly
 * added to this projection (the structural guard behind EARS-10 — the recon §6
 * `getEmailsForOrder` roster can never touch a public surface). It carries NO
 * operator/commercial field (the raw partner ref, the program storage key, the
 * row timestamps, the admin `validTransitions`) and NO registrant PII.
 *
 * `startsAt` is the canonical UTC instant (ISO-8601); every surface renders it
 * in `Europe/Moscow` labeled МСК (EARS-12). `programPdfUrl` is OMITTED (not
 * null) when the event has no program PDF — the page renders the program section
 * without a download affordance rather than a broken link (EARS-2).
 */
/**
 * 020 EARS-2 (#1765) — `AroundEvent`, the read model's answer to «what else can
 * a reader of THIS event reach from here», resolved per HOST.
 *
 * Every member is optional and a missing key means exactly one thing: that
 * destination does not exist on the host that produced this body. There is no
 * `null` href and no empty string anywhere in the shape, because both would let
 * a client render an affordance that goes nowhere — the dead link EARS-2 and
 * EARS-19 forbid («absent rather than dead»). A consumer therefore never
 * branches on the VALUE of a link, only on whether the key is there.
 *
 * `speakerPages` is a LIST rather than a map keyed by name: the merged 012
 * EARS-8 speaker union has a stable identity only on its `expert` arm
 * (`expertSlug`), and a never-migrated legacy row has no identity at all — so a
 * legacy speaker can never acquire a page, and names are never compared.
 */
export const AroundEventLinkSchema = z.object({
  label: z.string().min(1),
  href: z.string().min(1),
});
export type AroundEventLink = z.infer<typeof AroundEventLinkSchema>;

export const AroundEventSpeakerPageSchema = z.object({
  /** The speaker's stable key — `expertSlug` of the 012 EARS-8 `expert` arm. */
  speakerKey: z.string().min(1),
  href: z.string().min(1),
});
export type AroundEventSpeakerPage = z.infer<
  typeof AroundEventSpeakerPageSchema
>;

export const AroundEventSchema = z.object({
  /** The event's school page — absent while the host mounts no school route. */
  school: AroundEventLinkSchema.optional(),
  /**
   * One entry per speaker that HAS a page on this host. A speaker with no page
   * simply has no entry; the array is `[]` when the host mounts no expert
   * route at all, never a list of empty hrefs.
   */
  speakerPages: z.array(AroundEventSpeakerPageSchema),
  /** The event's community destination — absent while the host has none. */
  communityHref: z.string().min(1).optional(),
});
export type AroundEvent = z.infer<typeof AroundEventSchema>;

/**
 * 020 EARS-3 (#1767) — the social proof of the sign-up count
 * (020-requirements «Read models»). `total` is the SAME colleagues' count the
 * 019 feed card projects as `signUpCount` — one count query feeds both, so the
 * card and the page a doctor opens from it cannot disagree. `sameSpecialty`
 * and `adjacentSpecialties` partition those registrants by their profile
 * specialty against the specialties the event names (#2612) and its directions,
 * through 017's managed targeting: a registrant whose specialty the event names
 * by an active link, or whose specialty owns one of the event's directions, is
 * «same»; otherwise one whose adjacent directions include an event direction, or
 * are linked to a specialty the event names, is «adjacent»; anyone else (no
 * specialty chosen, an unrelated one) counts in `total` only.
 *
 * `total` is positive by construction: zero sign-ups are no `SignUpProof` at
 * all (the read's `signUps` is `null`), never a zero-shaped object.
 */
export const SignUpProofSchema = z.object({
  total: z.number().int().positive(),
  sameSpecialty: z.number().int().nonnegative(),
  adjacentSpecialties: z.number().int().nonnegative(),
});
export type SignUpProof = z.infer<typeof SignUpProofSchema>;

export const EventPageViewBaseSchema = z.object({
  id: z.uuid(),
  slug: z.string(),
  title: z.string(),
  school: z.string(),
  startsAt: z.iso.datetime({ offset: true }),
  durationMin: z.number().int(),
  /**
   * 020 EARS-4 / EARS-14 (#1766) — whether the event credits НМО attention
   * points. НМО is a hero BADGE and a conditions-line value only, never the
   * headline (020-requirements §EARS-14, 020-design §НМО). `false` renders
   * NOTHING — no «нет», no placeholder — so the page states only facts it has.
   *
   * The same reading the 019 doctor feed card carries
   * (`DoctorEventCardSchema.nmo`), produced by the ONE helper
   * `eventEconomyFacts` in the API, so the card and the page cannot disagree.
   */
  nmo: z.boolean(),
  /**
   * 020 EARS-4 / EARS-12 (#1766) — cost in Pul attention points; `0` renders
   * nothing — no participation-cost row (#2534); a positive value renders
   * «N Pul». NEVER
   * roubles: the page carries no financing statement and no commerce
   * (020-requirements §invariants), and Pul is an attention unit, not a price.
   *
   * Required rather than optional: #1780 records the cost as the per-event
   * parameter it is, and an absent field would leave a consumer unable to tell
   * «zero» from «this read does not know».
   */
  pulCost: z.number().int().nonnegative(),
  description: z.string(),
  // 012 EARS-8: the merged legacy+expert union, produced by the ONE canonical
  // resolver that also feeds `/events/:key/speakers` and the upcoming card.
  speakers: z.array(PublicEventPageSpeakerSchema),
  specialties: z.array(z.string()),
  programPdfUrl: z.string().optional(),
  state: PublicEventStateSchema,
  /**
   * 004 EARS-20 (#4434) — non-null exactly when `state` is `cancelled`; every
   * other state carries `null` (never omitted, so a consumer cannot mistake «not
   * cancelled» for «this read does not know»).
   */
  cancellation: PublicEventCancellationSchema.nullable(),
  /**
   * 014 EARS-4 (#1341) — the SOURCE-FREE recording projection of 014-design §4,
   * carried by this one public read for every publicly reachable state. It is
   * deliberately the shared `RecordingProjection` rather than a page-local
   * shape: the archive listing badge, «Мои события» and this page all read the
   * one resolver, so «what does this event offer» has exactly one answer.
   *
   * It carries NO `provider` and NO `embedRef`. The playable source lives behind
   * the authenticated playback contract (014-design §5, #1343), which is what
   * makes the login gate a response-body fact rather than a rendering rule —
   * adding a source field here would put a playable reference into a guest's
   * HTML payload, the exact defect EARS-5 names.
   *
   * Never nullable and never omitted: `preparing` is the honest answer for an
   * event with no published non-retired row (an upcoming event included), and a
   * missing field would leave every consumer unable to tell «no recording» from
   * «this read does not know».
   */
  recording: RecordingProjectionSchema,
  /**
   * 020 EARS-1 / LD-1 (#1764) — the event's participation format
   * (020-design §4). Present on every publicly reachable state and identical on
   * both storefront hosts: WHERE an event happens is a fact of the event, never
   * of the host that renders it.
   *
   * This carries the format VALUE only. The `FormatBlock` union with its
   * per-format sub-blocks (the room block, the address/map/«как добраться», the
   * hybrid «очно / онлайн» tabs and their `mode` URL codec) is EARS-8 and is
   * tracked separately at #1771 — modelling the block here before its content
   * exists would be the untracked seam F-22 forbids.
   */
  format: EventParticipationFormatSchema,
  ...EVENT_VENUE_SHAPE,
  /**
   * 020 LD-5 (#1764) — the remaining offline seats, or `null` when there are no
   * seats to run out of (an `online` event, or an offline/hybrid event whose
   * capacity the operator has not bounded). `0` and `null` are therefore
   * DIFFERENT answers: `0` is «мест нет» and drives `switch-to-online` /
   * `sold-out` in the participation policy, `null` is «unlimited», and a client
   * that conflated them would invent a sold-out state for every online webinar.
   *
   * Never omitted: like `recording`, a missing field would leave a consumer
   * unable to tell «no seat limit» from «this read does not know».
   */
  seatsLeft: z.number().int().nonnegative().nullable(),
  /**
   * 020 EARS-3 (#1767) — the social proof, identical for a guest and a
   * signed-in reader (it is a fact of the event, not of the viewer). `null` —
   * absent, never zero-shaped — when the event has no colleague sign-up yet
   * and while its «Скрыть число записавшихся» option (007 EARS-12) is on: a
   * hidden count is not read at all, so the number never reaches the client.
   */
  signUps: SignUpProofSchema.nullable(),
  /**
   * Wave-3 entry gate H2 (row 43) — «Смотрели N коллег»: the number of
   * DISTINCT participants with an accepted room presence beat for the event
   * (006 EARS-4's durable `presence_beats`, the participant filter of the live
   * room count, no freshness window). `null` unless the event is `ended` and
   * that number is above zero — an upcoming or live page carries no viewers
   * count, and an эфир no colleague watched renders no «0».
   */
  viewers: z.number().int().positive().nullable(),
});

/**
 * The HOST-FREE half of the public event read — every field that is a fact of
 * the EVENT. `EventsService.publicEventPage` produces exactly this, and it is
 * identical on both storefronts because none of it depends on who is rendering.
 */
export type HostFreeEventPageView = z.infer<typeof EventPageViewBaseSchema>;

/**
 * 020 EARS-2 (#1765) — the public event read, `links` included. The `links`
 * half is the ONLY part of the body a host contributes, and it contributes it
 * through a route TABLE handed to one shared resolver
 * (`apps/api/src/events/around-event.resolver.ts`), never by composing hrefs of
 * its own. Guest and principal still receive byte-identical bodies: a link
 * depends on the host that served the request, never on the viewer.
 */
export const EventPageViewSchema = EventPageViewBaseSchema.extend({
  links: AroundEventSchema,
});
export type EventPageView = z.infer<typeof EventPageViewSchema>;

/**
 * 020 LD-1 — `EventPageView` IS 004's `PublicEventPage`, widened in place at its
 * canonical owner rather than forked into a 020-local read model. The two names
 * are kept as one schema and one type so every 004/012/014 consumer keeps
 * compiling and the identity «there is exactly one public event read» is a
 * repository fact rather than a review promise.
 */
export const PublicEventPageSchema = EventPageViewSchema;
export type PublicEventPage = EventPageView;
