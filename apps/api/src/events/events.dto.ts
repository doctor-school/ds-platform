import { createZodDto } from "nestjs-zod";
import {
  CancelEventRequestSchema,
  ConfigureStreamRequestSchema,
  EventAdminListSchema,
  EventLiveStripSchema,
  EventPageViewSchema,
  EventPartnersSchema,
  KinescopeBroadcastReadSchema,
  KinescopeIngestSchema,
  LegacyBroadcastCreateBodySchema,
  ParticipationCtaSchema,
  MonthBroadcastListSchema,
  MonthlyEventCountsSchema,
  PublicEventListingPageSchema,
  TransitionEventRequestSchema,
  UpcomingBroadcastListSchema,
} from "@ds/schemas";

/** Paged response of `GET /v1/admin/events`, including picker pagination facts. */
export class EventAdminListDto extends createZodDto(EventAdminListSchema) {}

// nestjs-zod DTO at the I/O boundary (ADR-0002 §3). The schema is the SSOT in
// `@ds/schemas`; this class only adapts it to Nest's `@Body()` +
// `ZodValidationPipe` so a target outside the closed lifecycle enum is a 400
// before the EARS-7 guard handler runs. (The create request is multipart, so it
// is Zod-parsed manually in the controller — only this JSON body uses a DTO.)

/** `POST /v1/admin/events/:id/transition` body — the target lifecycle state (EARS-7). */
export class TransitionEventRequestDto extends createZodDto(
  TransitionEventRequestSchema,
) {}

/**
 * 007 EARS-17 (#4427) — `POST /v1/admin/events/:id/cancel` body. Strict: a
 * missing or unknown category, an over-long public text or a stray key is a
 * 400 at the `ZodValidationPipe`, before the handler runs.
 */
export class CancelEventRequestDto extends createZodDto(
  CancelEventRequestSchema,
) {}

/**
 * 014 EARS-24 (#1741) — `POST /v1/admin/legacy-broadcasts` body. The SSOT schema
 * is `.strict()`, so `origin` / `state` (both server-assigned) are a 400 at the
 * `ZodValidationPipe`, before the handler runs and before any row is written.
 */
export class LegacyBroadcastCreateDto extends createZodDto(
  LegacyBroadcastCreateBodySchema,
) {}

/**
 * `PUT /v1/admin/events/:id/stream` body — a provider of the closed enum with its
 * embed reference (EARS-3), or Kinescope with none (EARS-32). Anything else, a typed
 * Kinescope reference included, is a 400 at the `ZodValidationPipe`, before the
 * handler runs, so no config is recorded for it.
 */
// The schema is a union, and a class cannot extend one: the handler names the type.
export class ConfigureStreamRequestDto extends (createZodDto(
  ConfigureStreamRequestSchema,
) as unknown as new () => object) {}

/** 007 EARS-29, EARS-30 — the state of an event's Kinescope broadcast. */
export class KinescopeBroadcastReadDto extends createZodDto(
  KinescopeBroadcastReadSchema,
) {}

/** 007 EARS-31 — the server and the stream key: a secret. */
export class KinescopeIngestDto extends createZodDto(KinescopeIngestSchema) {}

/**
 * 020 EARS-1 (#1764) — the ONE server-resolved participation policy object
 * returned by `…/events/:idOrSlug/participation` on BOTH storefront hosts
 * (LD-2). Same schema, same DTO, two thin routes.
 */
export class ParticipationCtaDto extends createZodDto(ParticipationCtaSchema) {}

/**
 * 020 EARS-1 / LD-1 (#1764) — the ONE public event read, 004's `PublicEventPage`
 * widened in place. Both host routes (`GET /v1/public/events/:idOrSlug` and
 * `GET /v1/storefront/doctor/events/:idOrSlug`) answer with this exact shape;
 * their bodies are content-identical for the same event by construction, because
 * there is only one projection to answer with.
 */
export class EventPageViewDto extends createZodDto(EventPageViewSchema) {}

/** 020 EARS-17 (#4985) — the signed-in `GET /v1/events/:idOrSlug/partners`. */
export class EventPartnersDto extends createZodDto(EventPartnersSchema) {}

/** Public bare-path response without a selector (004 EARS-7). */
export class UpcomingBroadcastListDto extends createZodDto(
  UpcomingBroadcastListSchema,
) {}

/** Public bare-path response selected by `month=YYYY-MM` (004 EARS-15). */
export class MonthBroadcastListDto extends createZodDto(
  MonthBroadcastListSchema,
) {}

/** Cursor-paged public feed selected by `timeframe` (014 EARS-11). */
export class PublicEventListingPageDto extends createZodDto(
  PublicEventListingPageSchema,
) {}

/**
 * 019 EARS-6 / wave-2 entry gate §4.3 D5 — one strip of BOTH hosts' «Идёт
 * сейчас» reads (`GET /v1/public/events/live`, `GET
 * /v1/storefront/doctor/events/live`). Each route's 200 body is an ARRAY of
 * these, `[]` when nothing is live — a value the client parses with the same
 * schema as a full list, never an empty body or a `null` it special-cases.
 */
export class EventLiveStripDto extends createZodDto(EventLiveStripSchema) {}

/**
 * 004 EARS-16 — the month picker's 12 dense `{ month, count }` rows. One DTO
 * for both storefronts' per-month counts reads (the Academy `month-counts`
 * and the doctor counterpart of wave-2 gate row 54).
 */
export class MonthlyEventCountsDto extends createZodDto(
  MonthlyEventCountsSchema,
) {}
