import { z } from "zod";
import { OffsetInstantInputSchema } from "../instant-input.js";

import {
  EVENT_CITY_INPUT_SHAPE,
  EVENT_LENGTH_MAX_MINUTES,
  EVENT_VENUE_SHAPE,
  EventVenueTimeZoneSchema,
  type EventTimeRefusal,
  LocalDateTimeSchema,
} from "./event-venue.schema.js";
import { EventParticipationFormatSchema } from "./participation.schema.js";

// 007 — Event-admin aggregate contracts (API SSOT, ADR-0002 §3, ADR-0006 §6.2).
// Framework-agnostic; `apps/api` wraps these with `createZodDto` at the I/O
// boundary and the Refine admin app (apps/admin) + the 004/005/006 consumers
// share the same types. This file covers the EARS-1 create surface (the write
// model 004/005/006 read projections of) plus the shared lifecycle vocabulary.

/**
 * The single event-lifecycle state machine (007 requirements EARS-7, design §2).
 * One closed enum replacing the legacy boolean scatter — the source of truth
 * every 004/005/006 surface reads. The forward transition set is the SSOT
 * {@link LIFECYCLE_TRANSITIONS}; EARS-1 authors only the `draft` entry state,
 * the transition commands + server-side guard are sibling handlers (EARS-4…7).
 */
export const EVENT_LIFECYCLE_STATES = [
  "draft",
  "published",
  "live",
  "ended",
  "hidden",
  // 007 EARS-17 (#4427) — the terminal state of a `platform` event that did not
  // take place, reached only through `CancelEvent` from `draft` or `published`.
  // Declared between `hidden` and `in_archive`: the admin list's state sort
  // follows this order (EARS-14 lifecycle order, 007-design «Amendment —
  // 2026-12-01» → Read models), and the Postgres enum carries the same order.
  "cancelled",
  "in_archive",
] as const;
export const EventLifecycleStateSchema = z.enum(EVENT_LIFECYCLE_STATES);
export type EventLifecycleState = z.infer<typeof EventLifecycleStateSchema>;

/**
 * 014 EARS-23 (#1741) — the lifecycle DISCRIMINATOR (014-design §3.1). Set once
 * at creation and rejected by every update path: it picks which machine the
 * event runs on and never changes, so no command moves an event between
 * machines and no event ever holds a state of the other machine.
 *
 * * `platform` — a broadcast the platform hosts end to end (feature 007);
 * * `legacy` — an эфир held before features 006/007 existed, or run
 *   off-platform, that exists to carry its recording into the public archive.
 *
 * 014 does NOT loosen 007's guard to accommodate the second kind. The owner
 * rejected that model on 2026-09-02, before it reached production: «у них же
 * должен быть отдельный жизненный цикл, а не развилка из двух вариантов в одном
 * ЖЦ». A second machine stands beside 007's instead, selected by this value.
 */
export const EVENT_ORIGINS = ["platform", "legacy"] as const;
export const EventOriginSchema = z.enum(EVENT_ORIGINS);
export type EventOrigin = z.infer<typeof EventOriginSchema>;

/**
 * 012 LD-12 / EARS-29 (#2509) — the event audience, the ONLY selector of the
 * storefront that shows an event: `doctors` → the doctor storefront (web and
 * mobile), `experts` → the Academy. Independent of the kind and the format.
 * Mirrors the `event_audience` Postgres enum.
 */
export const EVENT_AUDIENCES = ["doctors", "experts"] as const;
export const EventAudienceSchema = z.enum(EVENT_AUDIENCES);
export type EventAudience = z.infer<typeof EventAudienceSchema>;

/**
 * 019 «Amendment — 2026-10-01» / 012 EARS-28 — an event's one entry of the
 * event-kind dictionary as every read carries it: `{ id, slug, title }`, the
 * same shape as `PublicEventKind`. `.strict()`: a kind's allowed formats and
 * lifecycle are admin data and never ride a public read.
 */
export const EventKindRefSchema = z
  .object({
    id: z.string(),
    slug: z.string(),
    title: z.string(),
  })
  .strict();
export type EventKindRef = z.infer<typeof EventKindRefSchema>;

/**
 * The closed forward transition set, keyed by {@link EventOrigin} — 007 design
 * §2 (machine 1) and 014-design §3.1 (machine 2). The ONLY legal moves are the
 * ones listed under the event's own origin; every other move is refused
 * server-side (007 EARS-7 / 014 EARS-27). Kept here as the shared SSOT so the
 * admin UI derives its offered actions (`EventAdminDetail.validTransitions`) and
 * the server-side guard enforces refusal from the same map — there is no second
 * source to drift, and MUTUAL EXCLUSION is a property of the map's shape rather
 * than a guard bolted on beside it: a broadcast command on a `legacy` event and
 * a legacy command on a `platform` event are both simply absent edges.
 *
 * The 2026-08-17 `published → ended` amendment (014 EARS-18 `MarkEventEnded`) is
 * GONE with this map. It was the fork-in-one-lifecycle the owner rejected on
 * 2026-09-02 — «сам дизайн жизненного цикла неправильный. Если это эфир,
 * который прошёл ДО запуска платформы, то зачем там кнопка "Выйти в эфир"?» —
 * and it never reached production, so it is removed inline rather than amended
 * (AGENTS.md §6). An эфир the platform never hosted is now a `legacy` event on
 * its own machine, not a `platform` event taking a shortcut through 007's.
 */
export const LIFECYCLE_TRANSITIONS: Record<
  EventOrigin,
  Record<EventLifecycleState, readonly EventLifecycleState[]>
> = {
  // Machine 1 — feature 007's broadcast lifecycle, unchanged by 014 beyond the
  // EARS-28 `archived → hidden` rename. `in_archive` is unreachable here: it is
  // machine 2's state and a `platform` event never holds it.
  //
  // 007 EARS-17 (#4427) — `draft → cancelled` and `published → cancelled` are
  // the cancel edges, taken only by `CancelEvent` (the generic transition body
  // excludes the target — {@link TransitionTargetSchema}). `cancelled` has no
  // exit, and there is no `live → cancelled`: a started broadcast ends by
  // `CloseRoom`.
  platform: {
    draft: ["published", "cancelled"],
    published: ["live", "cancelled"],
    live: ["ended"],
    ended: ["hidden"],
    hidden: [],
    cancelled: [],
    in_archive: [],
  },
  // Machine 2 — 014-design §3.1, the owner's shape verbatim: «два состояния —
  // "Архивирован" (отображается в Архиве) и "Скрыто"». A `legacy` эфир is BORN
  // `hidden` (there is no create-time entry edge to declare here) and only the
  // two legacy commands move it. Every 007 state is unreachable: a `legacy`
  // event never has a room to open, so it can never be `live` or `ended`.
  legacy: {
    draft: [],
    published: [],
    live: [],
    ended: [],
    hidden: ["in_archive"],
    cancelled: [],
    in_archive: ["hidden"],
  },
};

/**
 * The transitions valid from `state` on `origin`'s machine (the admin surface
 * offers only these). `origin` is REQUIRED, not defaulted: a caller that does
 * not know which machine the event runs on cannot be given a legal answer, and a
 * `platform` default would silently offer «Выйти в эфир» on an archival эфир —
 * the exact defect 014-design §3.1 exists to remove.
 */
export function validTransitions(
  state: EventLifecycleState,
  origin: EventOrigin,
): EventLifecycleState[] {
  return [...LIFECYCLE_TRANSITIONS[origin][state]];
}

/**
 * The closed-set guard predicate (EARS-7). `true` iff moving `from → to` is one
 * of the five legal forward transitions. Every other move — a skip-forward, any
 * backward move, reopening `hidden`, the `published → draft` unpublish the PRD
 * names none, and any self-transition — is `false`. This is the single predicate
 * the server-side guard and the read-side `validTransitions` derive from, so the
 * admin UI (which offers only valid moves) and the API refusal can never drift.
 */
export function canTransition(
  from: EventLifecycleState,
  to: EventLifecycleState,
  origin: EventOrigin,
): boolean {
  return LIFECYCLE_TRANSITIONS[origin][from].includes(to);
}

/**
 * May the authored fields of an event be edited in `state` (007 EARS-2, 014
 * EARS-23)? The API refuses the edit and the admin card offers no form from this
 * one predicate.
 *
 * Origin-aware, because `hidden` means different things on the two machines. On
 * `platform` it is terminal, as is `cancelled` (EARS-17), so editing is a
 * pre-hide action. On `legacy` it is an ordinary working state: an эфир sits
 * there between its creation and «Архивировать» and again after «Скрыть», so
 * both of its states are editable.
 */
export function isEventEditable(
  state: EventLifecycleState,
  origin: EventOrigin,
): boolean {
  const editable: readonly EventLifecycleState[] =
    origin === "legacy"
      ? ["hidden", "in_archive"]
      : ["draft", "published", "live", "ended"];
  return editable.includes(state);
}

/**
 * May the stream config be written in `state` (007 EARS-3, EARS-32)? Before and
 * during the broadcast. A `legacy` event never has one (014 EARS-27).
 */
export function isStreamConfigurable(
  state: EventLifecycleState,
  origin: EventOrigin,
): boolean {
  return (
    origin === "platform" &&
    (state === "draft" || state === "published" || state === "live")
  );
}

/**
 * The targets the generic `TransitionEvent` body accepts: the closed lifecycle
 * enum MINUS `cancelled` (007 EARS-17, #4427). Cancelling requires a reason
 * category, so it runs only through `CancelEvent`; a bare `{ to: "cancelled" }`
 * would skip the category, and is therefore a 400 at the I/O boundary.
 */
export const TransitionTargetSchema = EventLifecycleStateSchema.exclude([
  "cancelled",
]);
export type TransitionTarget = z.infer<typeof TransitionTargetSchema>;

/**
 * The `TransitionEvent` command body (EARS-7). Carries only the target state,
 * constrained to {@link TransitionTargetSchema} — a target outside it is a
 * validation error (400) at the I/O boundary, before the guard runs; an
 * in-enum-but-out-of-order target is the guard's own refusal (a 4xx state
 * conflict). The transition is server-assigned through the guard, never a raw
 * client-supplied state write.
 */
export const TransitionEventRequestSchema = z.object({
  to: TransitionTargetSchema,
});
export type TransitionEventRequest = z.infer<
  typeof TransitionEventRequestSchema
>;

/**
 * 007 EARS-17 (#4427) — the internal reason category a cancellation carries,
 * the closed set «Перенос» / «Решение партнёра» / «Спикер» / «Иное». Internal:
 * it feeds the `event.cancelled` ledger counts and the admin read, and never
 * reaches a public read. Mirrors the `event_cancellation_reason` Postgres enum.
 */
export const EVENT_CANCELLATION_REASONS = [
  "moved",
  "partner",
  "speaker",
  "other",
] as const;
export const EventCancellationReasonSchema = z.enum(EVENT_CANCELLATION_REASONS);
export type EventCancellationReason = z.infer<
  typeof EventCancellationReasonSchema
>;

/** The longest public cancellation text, in characters (007 EARS-17). */
export const CANCELLATION_PUBLIC_TEXT_MAX = 1000;

/** The states a `platform` event may be cancelled from (007 EARS-17). */
export const CANCELLABLE_STATES = ["draft", "published"] as const;
export const CancelledFromSchema = z.enum(CANCELLABLE_STATES);
export type CancelledFrom = z.infer<typeof CancelledFromSchema>;

/**
 * The `CancelEvent` command body (`POST /v1/admin/events/:id/cancel`, 007
 * EARS-17). Strict: exactly one required `reason` from the closed set, and an
 * optional `publicText` — trimmed, at most
 * {@link CANCELLATION_PUBLIC_TEXT_MAX} characters after trimming, a blank text
 * read as none (`undefined`). A missing or unknown category or an over-long
 * text is a 400 at the I/O boundary.
 */
export const CancelEventRequestSchema = z
  .object({
    reason: EventCancellationReasonSchema,
    publicText: z
      .string()
      .trim()
      .max(CANCELLATION_PUBLIC_TEXT_MAX)
      .optional()
      .transform((text) => (text ? text : undefined)),
  })
  .strict();
export type CancelEventRequest = z.infer<typeof CancelEventRequestSchema>;

/**
 * 007 EARS-17 / EARS-18 — the cancellation an admin read carries on a cancelled
 * event: the state it left, the internal category, the public text, and the
 * replacement event once one is marked (EARS-23; `null` until then). Admin
 * only — the public read projects its own category-free shape (004/020).
 */
export const EventAdminCancellationSchema = z
  .object({
    from: CancelledFromSchema,
    reason: EventCancellationReasonSchema,
    publicText: z.string().nullable(),
    replacement: z
      .object({
        id: z.uuid(),
        title: z.string(),
        startsAt: z.iso.datetime({ offset: true }),
        participationFormat: EventParticipationFormatSchema,
        venueTimeZone: EventVenueTimeZoneSchema,
        state: EventLifecycleStateSchema,
      })
      .strict()
      .nullable(),
  })
  .strict();
export type EventAdminCancellation = z.infer<
  typeof EventAdminCancellationSchema
>;

/**
 * Canonical Moscow-time handling (EARS-1, EARS-10, design §3). The operator
 * enters a date + time understood as **МСК**; the system stores ONE canonical
 * UTC instant. Moscow is permanently UTC+3 (Russia abolished seasonal DST in
 * 2014), so the offset is a fixed constant — no tz database lookup is needed to
 * fold a МСК wall-clock into an instant.
 */
export const MSK_UTC_OFFSET = "+03:00";

/** A naive МСК wall-clock datetime — `YYYY-MM-DDTHH:mm`, no offset (the operator's local entry). */
export const MSK_LOCAL_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

/**
 * Fold a naive МСК wall-clock string into the canonical UTC instant. Pure + the
 * single SSOT for the МСК→instant conversion, so the API write path and any
 * consumer agree byte-for-byte. Throws on a malformed input (callers validate
 * with {@link MSK_LOCAL_DATETIME} first).
 */
export function mskLocalToInstant(local: string): Date {
  if (!MSK_LOCAL_DATETIME.test(local)) {
    throw new RangeError(`not a МСК wall-clock datetime: ${local}`);
  }
  const instant = new Date(`${local}:00${MSK_UTC_OFFSET}`);
  if (Number.isNaN(instant.getTime())) {
    throw new RangeError(`invalid МСК datetime: ${local}`);
  }
  return instant;
}

/**
 * The closed stream-provider enum (007 requirements EARS-3, design §3). The
 * provider is chosen **explicitly** by the operator — it is NEVER inferred by
 * sniffing the embed URL (the legacy mistake, recon §5). The 006 room switches
 * on this value to instantiate the right player. The set is
 * `rutube | youtube | vk | cdnvideo` — all RU-reachable, embeddable providers;
 * extending it further is an additive migration (rutube/youtube per the 006 owner
 * decision 2026-07-06; vk/cdnvideo added #1134), never a URL-sniffed inference.
 * This is the shared SSOT the API, the Refine admin app, the DB `stream_provider`
 * enum, and the 006 consumer all read.
 */
export const STREAM_PROVIDERS = [
  "rutube",
  "youtube",
  "vk",
  "cdnvideo",
  "kinescope",
] as const;
export const StreamProviderSchema = z.enum(STREAM_PROVIDERS);
export type StreamProvider = z.infer<typeof StreamProviderSchema>;

/**
 * The providers a person may TYPE as a source (024 EARS-44, ADR-0017 §2).
 * `kinescope` is a read-only member of the enum: a Kinescope source is written
 * only by a video handoff that Kinescope reported `done`, so every Kinescope
 * source has its master in DS storage. Every hand-typed source write — the 006
 * stream config, the 014 recordings, the 024 step and series-part source — reads
 * this set, so a typed `kinescope` is an enum refusal on `provider`.
 */
export const TYPED_STREAM_PROVIDERS = STREAM_PROVIDERS.filter(
  (p): p is Exclude<StreamProvider, "kinescope"> => p !== "kinescope",
);
export const TypedStreamProviderSchema = z.enum(
  TYPED_STREAM_PROVIDERS as [
    Exclude<StreamProvider, "kinescope">,
    ...Exclude<StreamProvider, "kinescope">[],
  ],
);
export type TypedStreamProvider = z.infer<typeof TypedStreamProviderSchema>;

/**
 * Which provider embeds talk to the parent page at all (006 design §3.1) — and
 * so which can report a playback clock (024 EARS-10). `cdnvideo` posts no
 * parent-directed message of any kind (verified by probe), so a video played
 * through it has no position source (#4055). The 006 room reads this as
 * `PROVIDER_HAS_PARENT_API` / `PROVIDER_HAS_CLOCK` (`packages/room`, where the
 * per-provider message parsing lives); it is kept here, beside the provider
 * enum, because the compiled api and the learning server must read the same
 * fact and cannot load the source-only room package.
 */
export const STREAM_PROVIDER_HAS_PARENT_API: Record<StreamProvider, boolean> = {
  youtube: true,
  rutube: true,
  vk: true,
  cdnvideo: false,
  kinescope: true,
};

/** The providers whose embed reports a playback clock, in enum order. */
export const STREAM_PROVIDERS_WITH_CLOCK: readonly StreamProvider[] =
  STREAM_PROVIDERS.filter((p) => STREAM_PROVIDER_HAS_PARENT_API[p]);

/**
 * A value that LOOKS LIKE a URL — a scheme separator (`://`), a leading
 * `http(s):`, or a leading `www.`. An `embedRef` must be a provider-scoped stream
 * id, never a URL to be sniffed (EARS-3, the legacy mistake recon §5), so the SSOT
 * rejects a URL-shaped value at the boundary — the server AND the admin form (which
 * derives its client validation from this schema) agree, and a wrong "paste the
 * whole share link" entry is refused rather than silently persisted for the 006
 * room to choke on.
 */
export const EMBED_REF_LOOKS_LIKE_URL = /:\/\/|^\s*(?:https?:|www\.)/i;

/**
 * The `embedRef` **base** field validator (EARS-3) — a bounded, trimmed token,
 * 1–300 chars. The single SSOT the api DTO and the admin client resolver both read
 * for the field-level bounds, so the two can never drift.
 *
 * The URL-shape rejection is deliberately NOT baked here: it is
 * **provider-scoped** and enforced in {@link ConfigureStreamRequestSchema}'s
 * cross-field refinement instead. For the id-style providers (`rutube`, `youtube`,
 * `vk`) a URL-shaped paste is the legacy "paste the whole share link" mistake and
 * is refused; for `cdnvideo` the embedRef IS the provisioned player URL
 * (host-allowlisted), so a field-level URL ban would wrongly reject the only valid
 * value. Keeping the URL guard in the provider-aware superRefine is what lets both
 * hold from one SSOT (#1134).
 */
// NB: deliberately NO baked `message` — a zod v4 schema-level message outranks a
// consumer's per-parse error map, which would leak English into the admin form's
// RU rendering (the 003 precedent, #200). Consumers key on the `custom` issue code
// + `embedRef` path instead.
export const EmbedRefSchema = z.string().trim().min(1).max(300);

/**
 * Per-provider embed-id shapes (EARS-3, #665 Stage-B). The provider's REAL id
 * format, researched from the providers' own embed contracts — not an invented
 * pattern — so a keyboard-mash token (the Stage-B repro `ччсапп`) is refused at
 * the SSOT boundary instead of persisting a reference the 006 player cannot embed:
 *
 * - `youtube` — the 11-character video id, alphabet `[A-Za-z0-9_-]` (the id in
 *   `youtu.be/<id>`, `watch?v=<id>`, `/live/<id>`; live streams carry a regular
 *   video id). Length and alphabet per YouTube's modified-base64 id scheme.
 * - `rutube` — the 32-character lowercase-hex video id (the id in
 *   `rutube.ru/video/<id>/` and `rutube.ru/play/embed/<id>`, per Rutube's own
 *   embed FAQ, rutube.ru/info/embed). Ids are machine-copied from the URL, so
 *   the canonical lowercase is required — an uppercase variant is not a valid
 *   Rutube path segment.
 * - `vk` — `oid_id` with an **OPTIONAL** `_hash` suffix (#1134). `oid` (owner id,
 *   **negative for a community**) + `id` (video id) identify the video; VK's
 *   current «Встроить» dialog for a PUBLIC video emits `video_ext.php?oid&id&hd`
 *   with **no hash** and the player renders from oid+id alone, so a bare `oid_id`
 *   is valid (live-verified 2026-07-24). Private/unlisted embeds carry the extra
 *   `hash` (a server-minted access token) — accepted as the third part. Either way
 *   this stays an opaque id, not a URL, so the no-URL-sniffing invariant
 *   (006-design §3) holds for vk: the portal re-composes `video_ext.php?oid&id`
 *   and appends `&hash` only when the ref carried one.
 * - `cdnvideo` — the **stored-URL exception** (#1134). CDNVideo provisions a whole
 *   hosted Aloha-player page per stream and hands the customer that URL; there is
 *   NO bare stream id to store. So `embedRef` for cdnvideo IS the full player URL,
 *   and its "shape" is a strict **https + host + path allowlist** pinned to
 *   `playercdn.cdnvideo.ru/aloha/players/` (covering both provisioned forms —
 *   `iframe_<client>_<stream>_player.html` and `auto_playerN.html?clid&plid`).
 *   The allowlist is the **SSRF guard**: because the value flows straight into the
 *   006 room's `<iframe src>`, pinning the origin means a mis-authored 007 config
 *   can never point the frame at an arbitrary host (006-design §3, inline).
 *
 * Extending {@link STREAM_PROVIDERS} later MUST add the new provider's shape here
 * (the `satisfies` clause makes a missing entry a compile error).
 */
export const EMBED_REF_SHAPES = {
  rutube: /^[0-9a-f]{32}$/,
  youtube: /^[A-Za-z0-9_-]{11}$/,
  vk: /^-?\d+_\d+(_[0-9a-f]{16,})?$/,
  cdnvideo:
    /^https:\/\/playercdn\.cdnvideo\.ru\/aloha\/players\/[A-Za-z0-9_.\-/]+\.html(\?[A-Za-z0-9_.\-/=&%]*)?$/,
  // The Kinescope API's video id (a UUID) — written only by a done handoff
  // (024 EARS-44, EARS-47), never typed.
  kinescope: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
} as const satisfies Record<StreamProvider, RegExp>;

/**
 * `ConfigureStream` request body (EARS-3). Records `{ provider, embedRef }`: the
 * provider is an explicit member of the closed enum (an out-of-enum value is a
 * 400 at the I/O boundary, before any handler runs, so no config is recorded for
 * an unknown provider); `embedRef` is the **provider-scoped stream reference**
 * ({@link EmbedRefSchema} bounds) that must match the chosen provider's real shape
 * ({@link EMBED_REF_SHAPES}) — never a free token. For the id-style providers
 * (`rutube`, `youtube`, `vk`) it is an opaque id and a URL-shaped paste is refused
 * (the legacy sniff mistake); `cdnvideo` is the recorded stored-URL exception —
 * its reference IS the host-allowlisted player URL. Configuring is an idempotent
 * upsert (one config per event); it is correctable before and during the
 * broadcast (US-3, 007 EARS-32), so a wrong reference is fixed with an edit, never a state reversal.
 */
// NB: the cross-field checks live on the OBJECT (the URL ban + shape both depend
// on the chosen provider) and stay silent while either field is still invalid on
// its own — each problem renders exactly one issue. As with EmbedRefSchema, NO
// baked `message` (#200); consumers key on `custom` + `embedRef` path. The URL ban
// emits an UNTAGGED issue (the admin resolver's "paste a link" copy); the shape
// mismatch carries `params.shape` (the provider), which picks the provider-named
// RU copy.
export const ConfigureStreamRequestSchema = z
  .object({
    provider: TypedStreamProviderSchema,
    embedRef: EmbedRefSchema,
  })
  .superRefine((value, ctx) => {
    refineEmbedRefForProvider(ctx, value.provider, value.embedRef);
  });

/**
 * The provider-scoped `embedRef` check, extracted so every surface that stores a
 * playable source runs the SAME one: 006's `ConfigureStream` above and 014's
 * `AttachRecording`/`UpdateRecording` (#1339). A second copy of this rule would be
 * a second answer to "is this a valid rutube id", and the two would drift the
 * first time a provider changes its id format.
 *
 * Silent while either field is invalid on its own — each problem renders exactly
 * one issue. Issues stay UNTAGGED for the URL ban (the "paste a link" copy) and
 * carry `params.shape` for the shape mismatch (#200: no baked English message).
 */
export function refineEmbedRefForProvider(
  ctx: z.RefinementCtx,
  provider: unknown,
  embedRef: unknown,
  path: PropertyKey[] = ["embedRef"],
): void {
  const parsedProvider = StreamProviderSchema.safeParse(provider);
  if (!parsedProvider.success) return;
  const parsedRef = EmbedRefSchema.safeParse(embedRef);
  if (!parsedRef.success) return;
  // Id-style providers reject a URL-shaped paste up front with the actionable
  // "you pasted a link" copy; `cdnvideo`'s reference IS a URL (validated by its
  // allowlist shape), so it is exempt from this guard (#1134).
  if (
    parsedProvider.data !== "cdnvideo" &&
    EMBED_REF_LOOKS_LIKE_URL.test(parsedRef.data)
  ) {
    ctx.addIssue({ code: "custom", path });
    return;
  }
  if (!EMBED_REF_SHAPES[parsedProvider.data].test(parsedRef.data)) {
    ctx.addIssue({
      code: "custom",
      path,
      params: { shape: parsedProvider.data },
    });
  }
}
export type ConfigureStreamRequest = z.infer<
  typeof ConfigureStreamRequestSchema
>;

/**
 * `StreamConfig` — the produced read model the 006 room consumes to instantiate
 * the player (design §3, §Read models). It is exactly `{ provider, embedRef }`;
 * the room switches on `provider` (never parsing the URL) and embeds `embedRef`.
 * Surfaced on {@link EventAdminDetailSchema} (`null` until configured) and read
 * by 006 over the same aggregate — one source, no drift.
 */
export const StreamConfigSchema = z.object({
  provider: StreamProviderSchema,
  embedRef: z.string(),
});
export type StreamConfig = z.infer<typeof StreamConfigSchema>;

/** The most specialties one event may name. */
export const EVENT_SPECIALTIES_MAX = 100;

/** Why a specialty choice was refused — `issues[].params.reason`, for the copy. */
export const EVENT_SPECIALTY_REFUSALS = [
  /** The same specialty twice. */
  "duplicate",
  /** Not exactly one primary among the chosen ones. */
  "primary",
  /** The id is not in the Минздрав book. */
  "unknown",
  /** «Другое» is not a specialty an event can name. */
  "other",
  /** The field belongs to an event of the other audience. */
  "audience",
] as const;
export type EventSpecialtyRefusal = (typeof EVENT_SPECIALTY_REFUSALS)[number];

/**
 * The specialties of an event for `doctors`, in the editor's order (ADR-0016
 * design §2.17, #2612): ids of the Минздрав book, each once, exactly one of
 * them primary when there is any. The book and the audience are the server's to
 * check. No baked `message` (#200): consumers key on `params.reason`.
 */
export const EventSpecialtyLinksInputSchema = z
  .array(
    z.strictObject({
      specialtyId: z.uuid().toLowerCase(),
      isPrimary: z.boolean(),
    }),
  )
  .max(EVENT_SPECIALTIES_MAX)
  .superRefine((links, ctx) => {
    const seen = new Set<string>();
    links.forEach((link, index) => {
      if (seen.has(link.specialtyId)) {
        ctx.addIssue({
          code: "custom",
          path: [index, "specialtyId"],
          params: { reason: "duplicate" satisfies EventSpecialtyRefusal },
        });
      }
      seen.add(link.specialtyId);
    });
    if (
      links.length > 0 &&
      links.filter((link) => link.isPrimary).length !== 1
    ) {
      ctx.addIssue({
        code: "custom",
        path: [],
        params: { reason: "primary" satisfies EventSpecialtyRefusal },
      });
    }
  });
export type EventSpecialtyLinksInput = z.infer<
  typeof EventSpecialtyLinksInputSchema
>;

/** One specialty of an event as the admin reads it, in the editor's order. */
export const EventSpecialtyLinkSchema = z.object({
  specialtyId: z.uuid(),
  name: z.string(),
  isPrimary: z.boolean(),
});
export type EventSpecialtyLink = z.infer<typeof EventSpecialtyLinkSchema>;

/**
 * `CreateEvent` request (EARS-1). The program PDF binary is NOT in this JSON —
 * it rides the same multipart request as the `programPdf` file part and is
 * uploaded to object storage; the stored reference lands on the aggregate. A
 * new event is always created in `draft` (the state is server-assigned, never
 * client-supplied).
 */
export const CreateEventFieldsSchema = z.object({
  title: z.string().trim().min(1).max(300),
  /** School / series kicker. */
  school: z.string().trim().min(1).max(200),
  /** Online and hybrid: date + time entered as МСК wall-clock (`YYYY-MM-DDTHH:mm`);
   * stored as one canonical instant. NO baked `message` — it would outrank a consumer's
   * per-parse error map and leak English into the admin RU rendering (#200). */
  startsAtMsk: z.string().regex(MSK_LOCAL_DATETIME).optional(),
  /** In person: the same wall-clock value in the zone of the city (007 EARS-26). */
  startsAtLocal: LocalDateTimeSchema.optional(),
  /** In person: the end in the same clock; the server stores the length (007 EARS-27). */
  endsAtLocal: LocalDateTimeSchema.optional(),
  /** 007 EARS-26 — the city: required in person, optional for a hybrid event. */
  ...EVENT_CITY_INPUT_SHAPE,
  /** Online and hybrid: the length in minutes. */
  durationMin: z.coerce
    .number()
    .int()
    .positive()
    .max(EVENT_LENGTH_MAX_MINUTES.online)
    .optional(),
  description: z.string().trim().max(20_000).default(""),
  /**
   * The text labels «Для кого» of an event of the audience `experts`; a value
   * on an event for `doctors` is refused (#2612).
   */
  specialties: z.array(z.string().trim().min(1).max(100)).max(100).default([]),
  /** The specialties of an event for `doctors`; one on `experts` is refused. */
  specialtyLinks: EventSpecialtyLinksInputSchema.default([]),
  /**
   * Where the event takes place (free text, #2517). Optional for every event;
   * 044 EARS-13 names it in the congress confirmation email and refuses a
   * congress sign-up whose event has none.
   */
  venue: z.string().trim().max(300).nullish(),
  /**
   * 012 EARS-26 (#2509) — exactly one kind of the event-kind dictionary: a
   * published, non-retired `event_kinds` id (checked by the server, which owns
   * the dictionary). Never a free-text string.
   */
  kindId: z.uuid(),
  /**
   * 020 EARS-1 — the attendance mode. Must be one the referenced kind allows
   * (012 EARS-26; refused with a field error otherwise). Defaults to `online`,
   * the format of every event the platform authored before it was editable.
   */
  participationFormat: EventParticipationFormatSchema.default("online"),
  /**
   * 012 EARS-29 (#2509) — the storefront selector. Required on every create:
   * the form prefills it from the linked project's default audience (EARS-30),
   * but the command never infers it.
   */
  audience: EventAudienceSchema,
  /**
   * 007 EARS-12 (#2913) — «Скрыть число записавшихся». A display attribute,
   * not lifecycle visibility: while it is on, every public card read serves
   * `signUpCount: null` (019 EARS-19). Default on — hidden unless the
   * operator turns it off (#3479).
   */
  hideSignUpCount: z.boolean().default(true),
  /**
   * 007 EARS-13 (#2911) — «Показывать зрителям число участников». While off,
   * a caller whose session carries no staff role receives no live presence
   * count (006 EARS-19). Default off.
   */
  showPresenceCount: z.boolean().default(false),
});

/**
 * {@link CreateEventFieldsSchema} with the time in the one pair of the format
 * (007 EARS-26, EARS-27): `startsAtLocal` with `endsAtLocal` in person,
 * `startsAtMsk` with `durationMin` otherwise.
 */
export const CreateEventRequestSchema = CreateEventFieldsSchema.superRefine(
  (event, ctx) => {
    const local = ["startsAtLocal", "endsAtLocal"] as const;
    const msk = ["startsAtMsk", "durationMin"] as const;
    const inPerson = event.participationFormat === "offline";
    for (const field of inPerson ? local : msk) {
      if (event[field] !== undefined) continue;
      ctx.addIssue({
        code: "custom",
        path: [field],
        params: { reason: "required" satisfies EventTimeRefusal },
      });
    }
    for (const field of inPerson ? msk : local) {
      if (event[field] === undefined) continue;
      ctx.addIssue({
        code: "custom",
        path: [field],
        params: { reason: "format" satisfies EventTimeRefusal },
      });
    }
  },
);
export type CreateEventRequest = z.infer<typeof CreateEventRequestSchema>;

/**
 * `CopyEvent` request (007 EARS-22, `POST /v1/admin/events/:id/copy`). The only
 * input is the copy's start — required, never carried over from the source: the
 * instant of an online or hybrid source, or the wall-clock time of the source's
 * city in person (`startsAtLocal`), which the server converts. Exactly one of the
 * two; the server refuses the one of the other format. Everything else comes from
 * the source on the server. Strict: an unknown key is a 400.
 *
 * `asReplacement` (007 EARS-23, «Это замена отменённого мероприятия») marks the
 * copy as the replacement of a `cancelled` source in the same transaction; it
 * then requires the source's `If-Match`, and a source that is not cancelled
 * answers 409 `EVENT_NOT_CANCELLED` with nothing written.
 */
export const CopyEventRequestSchema = z
  .object({
    startsAt: OffsetInstantInputSchema.optional(),
    startsAtLocal: LocalDateTimeSchema.optional(),
    asReplacement: z.boolean().optional(),
  })
  .strict()
  .superRefine((copy, ctx) => {
    if ((copy.startsAt === undefined) === (copy.startsAtLocal === undefined)) {
      ctx.addIssue({
        code: "custom",
        path: ["startsAt"],
        params: { reason: "required" satisfies EventTimeRefusal },
      });
    }
  });
export type CopyEventRequest = z.infer<typeof CopyEventRequestSchema>;

/**
 * `UpdateEvent` request (EARS-2). The edit form's JSON field — a **partial** of
 * the authored aggregate: every field is optional and carries **no default**, so
 * an omitted key leaves that field untouched (a `.partial()` of the create schema
 * would re-apply create's `""`/`[]` defaults and silently blank an omitted field
 * — the wrong semantics for an edit). A present key overwrites; `venue: null`
 * explicitly clears the venue (nullish), while an omitted `venue` leaves it.
 * The program-PDF **binary** is not in this JSON — like create it
 * rides the same multipart request as the `programPdf` file part, and a present
 * replacement supersedes the stored object reference (the 004 page then serves
 * the current file). The lifecycle `state` is **never** client-supplied here — an
 * edit is not a state reversal (there is no unpublish, EARS-7); state moves only
 * through the guarded transition commands. Editing is a **pre-hide** action;
 * the server refuses an edit to a `hidden` event (EARS-2, requirements Scope).
 */
/** `YYYY-MM-DD` — the plaque promises a day, never an instant (014-design §2). */
export const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
/**
 * 014 EARS-1 (#1339) — the operator's recording-readiness date.
 *
 * The regex alone only proves the SHAPE: `2026-13-45` matches it and would reach
 * Postgres as an out-of-range `date`, which the driver raises as an unhandled
 * error → a 500 the API itself authored (014-design §11 «no own 5xx», ADR-0002
 * §9). The calendar check is therefore part of the contract, not a UI nicety: a
 * date that does not exist is refused at the I/O boundary as a 400 Problem
 * Details, and the admin renders it as `recordings.validation.expectedBy`.
 */
export const RecordingExpectedBySchema = z
  .string()
  .regex(ISO_DATE_REGEX)
  .refine(isRealCalendarDay, { message: "must be a real calendar date" });

/**
 * `YYYY-MM-DD` names a day that actually exists.
 *
 * Deliberately NOT `Date.parse`: when the strict ISO parse fails V8 falls back to
 * its legacy parser, which ROLLS OVER an out-of-range day — `2026-02-31` comes
 * back as 3 March instead of `NaN`. Building the UTC instant and reading the
 * three components back is the only check that catches both the impossible month
 * and the impossible day, and it says «this day is not on the calendar» rather
 * than silently accepting a different day than the operator typed.
 */
function isRealCalendarDay(value: string): boolean {
  const [year, month, day] = value.split("-").map(Number);
  if (year === undefined || month === undefined || day === undefined)
    return false;
  const utc = new Date(Date.UTC(year, month - 1, day));
  return (
    utc.getUTCFullYear() === year &&
    utc.getUTCMonth() === month - 1 &&
    utc.getUTCDate() === day
  );
}

export const UpdateEventRequestSchema = z.object({
  title: z.string().trim().min(1).max(300).optional(),
  school: z.string().trim().min(1).max(200).optional(),
  /** Date + time re-entered as МСК wall-clock (`YYYY-MM-DDTHH:mm`); re-folded
   * into one canonical instant. NO baked `message` (see create schema note). */
  startsAtMsk: z.string().regex(MSK_LOCAL_DATETIME).optional(),
  /**
   * The same in the zone of the city, for an event this edit leaves in person.
   * With neither key a new zone keeps the stored hours (007 EARS-28).
   */
  startsAtLocal: LocalDateTimeSchema.optional(),
  /** The end beside it (007 EARS-27); omitted keeps the length. */
  endsAtLocal: LocalDateTimeSchema.optional(),
  /** 007 EARS-26 — the city; omitted leaves it, `null` clears it. */
  ...EVENT_CITY_INPUT_SHAPE,
  /**
   * The length in minutes, for an event whose time is МСК. The limit of the format
   * the edit leaves is the server's to check: an архивный эфир held in person
   * takes minutes too.
   */
  durationMin: z.coerce
    .number()
    .int()
    .positive()
    .max(EVENT_LENGTH_MAX_MINUTES.offline)
    .optional(),
  description: z.string().trim().max(20_000).optional(),
  /** As on create, against the audience the edit leaves the event with. */
  specialties: z.array(z.string().trim().min(1).max(100)).max(100).optional(),
  /**
   * The whole ordered set, replacing the stored one; an omitted key leaves it.
   * A change of the audience to `experts` retires the stored set by itself.
   */
  specialtyLinks: EventSpecialtyLinksInputSchema.optional(),
  /** `null` clears the venue (#2517); an omitted key leaves it. */
  venue: z.string().trim().max(300).nullish(),
  /**
   * 014 EARS-1 (#1339) — the day the operator promises the recording by
   * (`YYYY-MM-DD`), rendered on the post-live «запись готовится» plaque. `null`
   * clears the promise; an omitted key leaves it. A DATE and not an instant: the
   * plaque promises a day, and a timezone-bearing value would invite a precision
   * the operator never entered (014-design §2).
   */
  recordingExpectedBy: RecordingExpectedBySchema.nullish(),
  /** 012 EARS-26 — a different kind; omitted leaves it. Never clearable. */
  kindId: z.uuid().optional(),
  /** 020 EARS-1 / 012 EARS-26 — must be allowed by the (resulting) kind. */
  participationFormat: EventParticipationFormatSchema.optional(),
  /** 012 EARS-29 — the storefront selector; omitted leaves it. */
  audience: EventAudienceSchema.optional(),
  /** 007 EARS-12 (#2913) — «Скрыть число записавшихся»; omitted leaves it. */
  hideSignUpCount: z.boolean().optional(),
  /** 007 EARS-13 (#2911) — «Показывать зрителям число участников»; omitted leaves it. */
  showPresenceCount: z.boolean().optional(),
  /**
   * 014 EARS-23 (#1741) — `origin` is set once at creation and **rejected** by
   * every update path. Declared as `z.never().optional()` rather than simply
   * omitted: an omitted key would be STRIPPED by the object parser, and a
   * silently ignored `{ origin: "platform" }` is not a rejection — the caller
   * would read a 200 and believe the discriminator moved. Declaring the key with
   * an uninhabited type keeps it out of `UpdateEventRequest` (its inferred type
   * is `never | undefined`) while turning a present key into a 400 at the I/O
   * boundary. The rest of the body stays non-strict: 014 does not change how any
   * OTHER unknown key on this endpoint is treated.
   */
  origin: z.never().optional(),
});
export type UpdateEventRequest = z.infer<typeof UpdateEventRequestSchema>;

/**
 * The full editable aggregate for one event (`EventAdminDetail` read model,
 * design §Read models). `platform_admin`-authenticated; never public. Datetimes
 * are ISO-8601 UTC strings (the canonical instant); the admin surface renders
 * them back in МСК (EARS-10). `programPdfUrl` is a resolvable object-storage URL
 * for the current file; `null` when no PDF is attached.
 */
export const EventAdminDetailSchema = z.object({
  id: z.uuid(),
  slug: z.string(),
  title: z.string(),
  school: z.string(),
  startsAt: z.iso.datetime({ offset: true }),
  durationMin: z.number().int(),
  description: z.string(),
  /** The stored text labels — the «Для кого» field of an event for `experts`. */
  specialties: z.array(z.string()),
  /** The specialties of an event for `doctors`, in the editor's order (#2612). */
  specialtyLinks: z.array(EventSpecialtyLinkSchema),
  /** Where the event takes place (#2517); `null` when unset. */
  venue: z.string().nullable(),
  /**
   * 007 EARS-26 (#2547) — the city and the zone the event stores, and the
   * settlement of the reference book it was chosen from, if any. `zones` are
   * the zones the settlement's region lives by now, the main one first: the
   * form offers them when there are several, and the whole list when there are
   * none.
   */
  ...EVENT_VENUE_SHAPE,
  settlement: z
    .object({ id: z.uuid(), region: z.string(), zones: z.array(z.string()) })
    .nullable(),
  programPdfRef: z.string().nullable(),
  programPdfUrl: z.string().nullable(),
  /** The stream config the 006 room consumes (EARS-3); `null` until configured. */
  streamConfig: StreamConfigSchema.nullable(),
  state: EventLifecycleStateSchema,
  /**
   * 014 EARS-23 (#1741) — which lifecycle machine this event runs on. On the
   * detail body because the admin lifecycle bar renders one machine's vocabulary
   * or the other's and must never mix them; `validTransitions` below is already
   * derived per-machine on the server, so `origin` is what lets the admin LABEL
   * the offered moves correctly («Архивировать» vs «Скрыть»).
   */
  origin: EventOriginSchema,
  validTransitions: z.array(EventLifecycleStateSchema),
  /** 014 (#1339) — the operator's readiness date, or `null` when unpromised. */
  recordingExpectedBy: z.string().nullable(),
  /** 012 EARS-26 — the event's one kind (retired kinds included: the reference is retained). */
  kind: EventKindRefSchema,
  /** 020 EARS-1 — the attendance mode. */
  participationFormat: EventParticipationFormatSchema,
  /** 012 EARS-29 — the storefront selector. */
  audience: EventAudienceSchema,
  /**
   * 007 EARS-12 (#2913) — the option's own state, so the editor round-trips
   * it. No admin read carries the registrant count itself.
   */
  hideSignUpCount: z.boolean(),
  /** 007 EARS-13 (#2911) — the setting's own state; no admin read carries the count. */
  showPresenceCount: z.boolean(),
  /**
   * 007 EARS-17 (#4427) — the cancellation record; non-null only on a
   * `cancelled` event, rendered read-only on its admin page (EARS-18).
   */
  cancellation: EventAdminCancellationSchema.nullable(),
  /**
   * #1593 — the aggregate's optimistic-concurrency counter, and the value the
   * admin read's `ETag` carries as `W/"<version>"` (`taxonomyETag`). It is
   * on the BODY as well as the header for the same reason the 014 recordings
   * detail carries it: a client that holds a parsed detail can re-derive the
   * validator it must send back without having had to retain a transport header
   * it never modelled. Every committed admin mutation of the aggregate — the six
   * lifecycle transitions, the authoring `PATCH` and the stream-config `PUT` —
   * bumps it by one, so a held validator goes stale on ANY change the detail
   * read would have shown, not merely on a state change.
   */
  version: z.number().int(),
  createdAt: z.iso.datetime({ offset: true }),
  updatedAt: z.iso.datetime({ offset: true }),
});
export type EventAdminDetail = z.infer<typeof EventAdminDetailSchema>;

/** One row of the operator's `EventAdminList` (all states). `platform_admin`-only. */
export const EventAdminListItemSchema = EventAdminDetailSchema.pick({
  id: true,
  slug: true,
  title: true,
  school: true,
  startsAt: true,
  durationMin: true,
  state: true,
  origin: true,
  validTransitions: true,
  kind: true,
  participationFormat: true,
  audience: true,
  venueCity: true,
  venueTimeZone: true,
});
export type EventAdminListItem = z.infer<typeof EventAdminListItemSchema>;

/**
 * 007 EARS-14 — the operator event-list columns the sort applies to: the date,
 * the title, the school and the lifecycle state.
 */
export const EVENT_ADMIN_LIST_SORT_KEYS = [
  "startsAt",
  "title",
  "school",
  "state",
] as const;
export const EventAdminListSortKeySchema = z.enum(EVENT_ADMIN_LIST_SORT_KEYS);
export type EventAdminListSortKey = z.infer<typeof EventAdminListSortKeySchema>;

export const EventAdminListSortDirSchema = z.enum(["asc", "desc"]);
export type EventAdminListSortDir = z.infer<typeof EventAdminListSortDirSchema>;

/**
 * 007 EARS-14 — the order the operator event-list SCREEN opens with: the
 * newest event first. The endpoint itself does not default to it — a query
 * without `sort` keeps the alphabetical picker order (see `sort` below) — so the
 * screen sends this pair, and omits it from its address while it is the order.
 */
export const EVENT_ADMIN_LIST_SCREEN_SORT_DEFAULT = {
  sort: "startsAt",
  dir: "desc",
} as const satisfies {
  sort: EventAdminListSortKey;
  dir: EventAdminListSortDir;
};

/**
 * Strict offset query for the operator event list and the reverse-relation
 * picker. Strict on purpose (#1643): an unknown parameter is a caller error,
 * never a silently ignored filter.
 */
export const EventAdminListQuerySchema = z
  .object({
    page: z.coerce.number().int().positive().default(1),
    pageSize: z.coerce.number().int().positive().max(100).default(20),
    /**
     * Case-insensitive substring over the event title, the stable slug or
     * (007 EARS-14) the school.
     */
    q: z.string().trim().max(160).optional(),
    /**
     * 007 EARS-14 — the one active sort column. Absent = title ascending, the
     * alphabetical order the reverse-relation and staff-access pickers rely
     * on. The title and the school order under the Russian collation; every
     * order ends on the id in the same direction, so `desc` is the exact
     * reverse of `asc` and a page boundary never repeats or skips a row.
     */
    sort: EventAdminListSortKeySchema.optional(),
    /** 007 EARS-14 — the direction of `sort`; absent = ascending. */
    dir: EventAdminListSortDirSchema.optional(),
    /** 007 EARS-14 — exactly one lifecycle state, the legacy `in_archive` included. */
    state: EventLifecycleStateSchema.optional(),
    /**
     * 007 EARS-14 — the first Moscow calendar day of the start-date period
     * (inclusive, from its 00:00 Moscow time). The same ISO calendar-day shape
     * as `MskCalendarDaySchema`, spelled here because that module imports this
     * one.
     */
    startsFrom: z.iso.date().optional(),
    /** 007 EARS-14 — the last Moscow calendar day of the period (inclusive, the whole day). */
    startsTo: z.iso.date().optional(),
  })
  .strict()
  // An inverted period is a caller error, not an empty page. ISO calendar days
  // compare correctly as strings.
  .refine(
    (q) =>
      q.startsFrom === undefined ||
      q.startsTo === undefined ||
      q.startsFrom <= q.startsTo,
    {
      message: "startsFrom must not be after startsTo",
      path: ["startsTo"],
    },
  );
export type EventAdminListQuery = z.infer<typeof EventAdminListQuerySchema>;

export const EventAdminListSchema = z.object({
  data: z.array(EventAdminListItemSchema),
  total: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
});
export type EventAdminList = z.infer<typeof EventAdminListSchema>;

// ── 004 — public read side (PublicEventPage projection) ──────────────────────
// The publish-safe projections the 004 public (unauthenticated) query endpoints
// return. These are consumed read-only over the 007 write model; 004 owns no
// write path (004 design §3, requirements EARS-1/EARS-10).

/**
 * The public event-page lifecycle states — the subset of
 * {@link EVENT_LIFECYCLE_STATES} the public read surface may render. `draft` is
 * deliberately EXCLUDED: a draft event has no public projection (a request for
 * one is not-found, EARS-6), so `draft` can never appear on a `PublicEventPage`
 * body. `hidden` is present — a hidden direct link resolves to a public
 * notice body (EARS-5), never a 404. `in_archive` (014 EARS-26) is
 * present for the opposite reason: an archived legacy эфир is rendered on the
 * SAME `/webinars/[slug]` post-live page as an `ended` platform broadcast with
 * a published recording — same card, same tab, same player — so excluding it
 * here would be the «second route» 014-design §3.1 forbids.
 */
export const PUBLIC_EVENT_STATES = [
  "published",
  "live",
  "ended",
  "hidden",
  "in_archive",
] as const;
/**
 * The `state` a `PublicEventPage` body carries: the reachable
 * {@link PUBLIC_EVENT_STATES} plus `cancelled` (004 EARS-20, #4434). `cancelled`
 * is NOT in the state-only allow-list above, because the state alone does not
 * decide it: only an event cancelled from `published` has a public page — one
 * cancelled from `draft` is not-found exactly as a draft is. The page gate is
 * {@link isPublicEventPageReachable}.
 */
export const PublicEventStateSchema = z.enum([
  ...PUBLIC_EVENT_STATES,
  "cancelled",
]);
export type PublicEventState = z.infer<typeof PublicEventStateSchema>;

/**
 * The EARS-6 event-page reachability predicate — the single SSOT the public
 * visibility policy reads. `true` iff a public event-page request for an event in
 * `state` resolves to a body, i.e. `state` is one of the publicly-renderable
 * {@link PUBLIC_EVENT_STATES} (`published`/`live`/`ended`/`hidden`). `draft` is
 * the sole non-reachable state: its page is not-found, indistinguishable from a
 * non-existent id, so a hidden draft leaks no "exists but private" oracle (004
 * design §2). Derived from the same allow-list the {@link PublicEventState}
 * projection type is — an allow-list, not a blocklist — so any future non-public
 * state added to the machine is not-found BY DEFAULT and can never leak (this is
 * the structural half of EARS-6/EARS-10, mirroring the projection's allow-list
 * posture, not a `state === 'draft'` denylist that a new state would slip past).
 */
export function isPubliclyReachable(state: EventLifecycleState): boolean {
  return (PUBLIC_EVENT_STATES as readonly EventLifecycleState[]).includes(
    state,
  );
}

/**
 * 004 EARS-20 + EARS-21 — the ONE test of a cancelled event that stays public:
 * cancelled from `published` (it was announced; its link and its slot
 * circulate). Such an event keeps its public page (EARS-20) and its listing
 * slot (EARS-21); one cancelled from `draft` was never announced and is on no
 * public surface. Every in-memory public-visibility check reads this predicate;
 * the SQL reads use its fragment twin `LISTED_CANCELLED` of
 * `apps/api/src/events/listed-cancelled.ts`.
 */
export function isPublicCancelled(event: {
  state: string;
  cancelledFrom: string | null;
}): boolean {
  return (
    event.state === LISTED_CANCELLED_STATE &&
    event.cancelledFrom === ("published" satisfies CancelledFrom)
  );
}

/**
 * 004 EARS-20 (#4434) — the event-page gate over a whole event row: a
 * `cancelled` event answers by the state it left (007 EARS-17) — it has a
 * public page exactly when {@link isPublicCancelled}; one cancelled from
 * `draft` is not-found, indistinguishable from a non-existent event (EARS-6).
 * Every other state defers to {@link isPubliclyReachable}.
 */
export function isPublicEventPageReachable(event: {
  state: EventLifecycleState;
  cancelledFrom: CancelledFrom | null;
}): boolean {
  if (event.state === LISTED_CANCELLED_STATE) return isPublicCancelled(event);
  return isPubliclyReachable(event.state);
}

/**
 * 007 EARS-23 — the states in which a cancelled page names its replacement:
 * only `published`, `live` or `ended`. A replacement that is a draft copy,
 * hidden, in the archive or itself cancelled is never named
 * (`cancellation.replacement: null`).
 */
export const CANCELLATION_REPLACEMENT_STATES = [
  "published",
  "live",
  "ended",
] as const satisfies readonly EventLifecycleState[];

/** 007 EARS-23 — `true` iff a replacement in `state` is named on the cancelled page. */
export function isNamedCancellationReplacement(
  state: EventLifecycleState,
): boolean {
  return (
    CANCELLATION_REPLACEMENT_STATES as readonly EventLifecycleState[]
  ).includes(state);
}

/**
 * A publish-safe speaker entry (004 design §3) — display `name` + `credentials`
 * only. The internal write model's free-text `regalia` is projected to
 * `credentials`; no contact detail or other PII is ever exposed (EARS-10).
 */
export const PublicSpeakerSchema = z.object({
  name: z.string(),
  credentials: z.string(),
});
export type PublicSpeaker = z.infer<typeof PublicSpeakerSchema>;

/**
 * 012 EARS-8 — the EXPERT arm (012-design §5.2). An eligible (published,
 * non-retired) expert linked to the event through an active `event_experts`
 * row. `photoUrl` is PRESENT and nullable (an expert without a photo renders
 * the initials fallback of EARS-2, never a broken image); `role` is the
 * optional per-event caption authored on the link, not the expert's standing
 * professional role — PRESENT and null when the link carries none (EARS-31),
 * so the card renders without a kicker. The link's programme role is not part
 * of this public item.
 */
export const PublicExpertSpeakerSchema = z.object({
  source: z.literal("expert"),
  expertId: z.uuid(),
  expertSlug: z.string(),
  name: z.string(),
  credentials: z.string(),
  photoUrl: z.string().nullable(),
  role: z.string().nullable(),
});
export type PublicExpertSpeaker = z.infer<typeof PublicExpertSpeakerSchema>;

/**
 * 012 EARS-8 — the canonical page-speaker item: a STRICT discriminated union on
 * `source` (012-design §5.2). One resolver produces it for
 * `GET /v1/public/events/:idOrSlug/speakers` and for
 * `PublicEventPageSchema.speakers`, and the thinner
 * {@link UpcomingBroadcastSpeakerSchema} card array is mapped from the SAME
 * ordered result — so the shipped public surfaces cannot disagree.
 *
 * After the 012 EARS-24 cutover (#1607) the union has exactly ONE arm: an
 * `event_experts` link. The withdrawn `legacy` arm is gone with the free-text
 * speaker read path — the one-off manual re-entry, not a merge branch, is what
 * carries the historical rows across. The discriminator is KEPT so an
 * SDK consumer written against the merged union keeps narrowing on `source`.
 *
 * Ordering is LD-2's total order: `position ASC`, then stable link id ASC — the
 * second term is not decoration, because two links can share a position only in
 * corrupted data and a public list that reshuffles between two identical
 * requests is a defect.
 */
export const PublicEventPageSpeakerSchema = z.discriminatedUnion("source", [
  PublicExpertSpeakerSchema,
]);
export type PublicEventPageSpeaker = z.infer<
  typeof PublicEventPageSpeakerSchema
>;

/**
 * The body of `GET /v1/public/events/:idOrSlug/speakers` — the same ordered
 * union array the event page embeds. A bare array, not the cursor envelope of
 * the growing §5.2 base collections: an event's visible speaker set is bounded
 * by its own slot uniqueness, and the page embeds this exact array, so paging
 * one surface and not the other is precisely the disagreement EARS-8 forbids.
 */
export const PublicEventSpeakerListSchema = z.array(
  PublicEventPageSpeakerSchema,
);
export type PublicEventSpeakerList = z.infer<
  typeof PublicEventSpeakerListSchema
>;

/**
 * A backing partner as shown to a signed-in user — a display `label`, `slug`,
 * the address of its partner page, `null` when it has none (032 EARS-34), and
 * `logoUrl`, the short-lived signed address of its logo, `null` without a logo
 * or while its logo rule is off (020 EARS-17, 032 EARS-5).
 * No commercial terms, sponsor contract data, or operator notes cross onto the
 * wire (EARS-10).
 */
export const PublicPartnerSchema = z.object({
  label: z.string(),
  slug: z.string().nullable(),
  logoUrl: z.string().nullable(),
});
export type PublicPartner = z.infer<typeof PublicPartnerSchema>;

/**
 * `EventPartners` — the answer of `GET /v1/events/:idOrSlug/partners`, the
 * SIGNED-IN read of an event's partners (020 EARS-17, #4985): the primary
 * first, then by title; an event with no publicly shown partner answers an
 * empty list. A guest is refused with a 401 and never receives this body.
 */
export const EventPartnersSchema = z.object({
  partners: z.array(PublicPartnerSchema),
});
export type EventPartners = z.infer<typeof EventPartnersSchema>;

/**
 * The two lifecycle states an event may carry on the upcoming listing (004
 * design §3, §4, EARS-7). Only a `published` or a currently-airing `live` event
 * is listed — `ended`/`hidden` drop from the listing (EARS-9) and `draft` is
 * never public. A card whose event has left these two states is dropped on the
 * next read, so the card's `state` is a closed two-value subset, not the full
 * public-page enum.
 */
export const UPCOMING_BROADCAST_STATES = ["published", "live"] as const;
export const UpcomingBroadcastStateSchema = z.enum(UPCOMING_BROADCAST_STATES);
export type UpcomingBroadcastState = z.infer<
  typeof UpcomingBroadcastStateSchema
>;

/**
 * 004 EARS-21 (#4435) — the state a LISTED cancelled event carries. An event
 * cancelled from `published` keeps its slot on the date-ordered public lists
 * (the «Будущие» feed, the month grid, the project and direction lists), marked
 * «Отменено»; one cancelled from `draft` is on none. The selection is the SQL
 * fragment `LISTED_CANCELLED` of `apps/api/src/events/` (in-memory twin:
 * {@link isPublicCancelled}) — the read sets
 * ({@link UPCOMING_BROADCAST_STATES}, {@link MONTH_BROADCAST_STATES}) are NOT
 * widened, because a bare `cancelled` would also admit a draft-cancelled event.
 * Only the projections' `state` gains the value.
 */
export const LISTED_CANCELLED_STATE = "cancelled" as const;

/** The upcoming card's `state`: the read set plus the listed cancelled slot (EARS-21). */
export const UpcomingBroadcastCardStateSchema = z.enum([
  ...UPCOMING_BROADCAST_STATES,
  LISTED_CANCELLED_STATE,
]);
export type UpcomingBroadcastCardState = z.infer<
  typeof UpcomingBroadcastCardStateSchema
>;

/**
 * 014 EARS-26 (#1741) — the states a broadcast is read under «Прошедшие»: the
 * platform machine's terminal-but-visible `ended` AND the legacy machine's
 * `in_archive`.
 *
 * ONE named set rather than two `state = 'ended'` predicates, because the whole
 * point of the legacy machine is that an archived эфир is INDISTINGUISHABLE from
 * an ended broadcast on every public surface (same tab, same card, same count,
 * same page). Two independent filters would be two places to forget, and the
 * first one forgotten is an эфир the operator archived that never appears.
 * `hidden` is absent from both machines' side of this set — on either origin it
 * means «off every public surface».
 */
export const PAST_BROADCAST_STATES = ["ended", "in_archive"] as const;
export const PastBroadcastLifecycleStateSchema = z.enum(PAST_BROADCAST_STATES);
export type PastBroadcastLifecycleState = z.infer<
  typeof PastBroadcastLifecycleStateSchema
>;

/**
 * A card speaker (004 design §3) — display `name` only. The listing card's
 * choose-set is deliberately thinner than the event page's: no `credentials`, no
 * contact detail, no PII. The write model's `regalia` is not projected onto the
 * card at all.
 */
export const UpcomingBroadcastSpeakerSchema = z.object({
  name: z.string(),
});
export type UpcomingBroadcastSpeaker = z.infer<
  typeof UpcomingBroadcastSpeakerSchema
>;

/**
 * `UpcomingBroadcastCard` — the publish-safe projection returned by
 * `GET /v1/public/events?upcoming` (004 design §3, §4, EARS-7). A THINNER
 * allow-list than `PublicEventPageSchema`: only the card choose-set (EARS-8)
 * — `id, slug, title, school, startsAt, specialties[], speakers[]{name}, state,
 * kind, format, signUpCount` —
 * with **no** description, partners, program PDF, duration, or any
 * operator/commercial field or registrant PII (the structural half of EARS-10).
 * Like the event-page projection it is an allow-list, not a redactor: a new
 * internal column stays invisible on the card until explicitly added here.
 *
 * `startsAt` is the canonical UTC instant (ISO-8601); every surface renders it by
 * the one time-display rule, 004 EARS-12 as amended 2026-12-29 (the viewer's zone
 * for an online or hybrid event, the zone of its city for an in-person one).
 * Cards are returned ordered nearest air date first (`starts_at ASC`); an empty result is a valid `[]` (EARS-11).
 */
export const UpcomingBroadcastCardSchema = z.object({
  id: z.uuid(),
  slug: z.string(),
  title: z.string(),
  school: z.string(),
  startsAt: z.iso.datetime({ offset: true }),
  specialties: z.array(z.string()),
  speakers: z.array(UpcomingBroadcastSpeakerSchema),
  state: UpcomingBroadcastCardStateSchema,
  /**
   * Wave-2 entry gate §4.3 D3 — the event's 012 kind (`{ id, slug, title }`)
   * and its attendance mode, the two card labels (019 «Amendment —
   * 2026-10-01»). Projections of the event's own `kind_id` and
   * `participation_format`, the same fields the doctor card carries.
   */
  kind: EventKindRefSchema,
  format: EventParticipationFormatSchema,
  ...EVENT_VENUE_SHAPE,
  /**
   * Wave-2 entry gate §4.2 (owner decision A2) — the colleagues' sign-up count:
   * active participant registrations, the same count the doctor card carries.
   * Whether a card SHOWS it (upcoming and live, never past) is a UI rule.
   * `null` exactly while the event's «Скрыть число записавшихся» option is on
   * (019 EARS-19, 007 EARS-12): the number is never delivered to be hidden
   * client-side.
   */
  signUpCount: z.number().int().nonnegative().nullable(),
});
export type UpcomingBroadcastCard = z.infer<typeof UpcomingBroadcastCardSchema>;

/** The listing endpoint returns a bare array (an empty result is a valid `[]`, EARS-11). */
export const UpcomingBroadcastListSchema = z.array(UpcomingBroadcastCardSchema);
export type UpcomingBroadcastList = z.infer<typeof UpcomingBroadcastListSchema>;

// ── 004 wave-2 — month-calendar read side (MonthBroadcastEntry / MonthlyEventCount) ──
// The publish-safe projections the month view + its 12-month picker read (004
// requirements EARS-15/EARS-16, design §3/§4). Consumed read-only over the 007
// write model, same allow-list discipline as the wave-1 public projections.

/**
 * The lifecycle states an event may carry on the month grid (004 design §3,
 * EARS-15) and on the doctor storefront feed. The closed publish-VISIBLE subset
 * `published`/`live`/`ended`/`in_archive` — the month view INCLUDES the month's
 * already-past events (rendered as muted aggregate notes), which is why `ended`
 * is present here where the upcoming card's
 * {@link UPCOMING_BROADCAST_STATES} drops it.
 *
 * 014 EARS-26 (#1741): `in_archive` sits beside `ended` because it is the legacy
 * machine's SAME fact — «this эфир happened and its recording is published». An
 * archived legacy эфир is indistinguishable from an ended broadcast on every
 * public surface (014-design §3.1), so a grid or a feed that carried one and not
 * the other would be the second surface that design forbids.
 *
 * `draft` and `hidden` are deliberately absent on BOTH machines: they have NO
 * month projection (structurally, not by a denylist), so a new non-visible state
 * can never leak onto the grid.
 */
export const MONTH_BROADCAST_STATES = [
  "published",
  "live",
  "ended",
  "in_archive",
] as const;
export const MonthBroadcastStateSchema = z.enum(MONTH_BROADCAST_STATES);
export type MonthBroadcastState = z.infer<typeof MonthBroadcastStateSchema>;

/** The month entry's `state`: the read set plus the listed cancelled slot (EARS-21). */
export const MonthBroadcastEntryStateSchema = z.enum([
  ...MONTH_BROADCAST_STATES,
  LISTED_CANCELLED_STATE,
]);
export type MonthBroadcastEntryState = z.infer<
  typeof MonthBroadcastEntryStateSchema
>;

/**
 * `MonthBroadcastEntry` — the month-grid projection returned by
 * `GET /v1/public/events?month=YYYY-MM` (004 design §3, EARS-15). A THIN
 * allow-list like {@link UpcomingBroadcastCardSchema}: exactly
 * `id, slug, title, school, startsAt, state` — NO description, partners, program
 * PDF, duration, speakers, or any operator/commercial field or registrant PII
 * (the structural half of EARS-10). Like the sibling projections it is an
 * allow-list, not a redactor: a new internal column stays invisible on the entry
 * until explicitly added here.
 *
 * `startsAt` is the canonical UTC instant (ISO-8601); every surface renders it by
 * the one time-display rule, 004 EARS-12 as amended 2026-12-29 (the viewer's zone
 * for an online or hybrid event, the zone of its city for an in-person one).
 * Entries are returned ordered nearest air date first by the time they show; an empty month is a valid `200 []`.
 */
export const MonthBroadcastEntrySchema = z.object({
  id: z.uuid(),
  slug: z.string(),
  title: z.string(),
  school: z.string(),
  startsAt: z.iso.datetime({ offset: true }),
  state: MonthBroadcastEntryStateSchema,
  /** With `venueTimeZone`, picks the zone of the pill like the feed card (004 EARS-12). */
  participationFormat: EventParticipationFormatSchema,
  ...EVENT_VENUE_SHAPE,
});
export type MonthBroadcastEntry = z.infer<typeof MonthBroadcastEntrySchema>;

/** The month read returns a bare array (an empty month is a valid `[]`, EARS-15). */
export const MonthBroadcastListSchema = z.array(MonthBroadcastEntrySchema);
export type MonthBroadcastList = z.infer<typeof MonthBroadcastListSchema>;

/**
 * `MonthlyEventCount` — one row of the month-picker projection returned by
 * `GET /v1/public/events/month-counts?year=YYYY` (004 design §3, EARS-16).
 * `month` is the 1-based calendar month (1..12); `count` is the number of
 * publish-visible (`published`/`live`/`ended`) events, plus the event cancelled
 * from `published` (004 EARS-21), whose shown date falls in that
 * month. Months with no events carry `count: 0` — the response is
 * always exactly 12 rows ({@link MonthlyEventCountsSchema}), so the picker never
 * has to fill gaps.
 */
export const MonthlyEventCountSchema = z.object({
  month: z.number().int().min(1).max(12),
  count: z.number().int().nonnegative(),
});
export type MonthlyEventCount = z.infer<typeof MonthlyEventCountSchema>;

/** The counts endpoint returns exactly the 12 months of the requested year (EARS-16). */
export const MonthlyEventCountsSchema = z
  .array(MonthlyEventCountSchema)
  .length(12);
export type MonthlyEventCounts = z.infer<typeof MonthlyEventCountsSchema>;

/**
 * The `month` query-param shape for the month read (`YYYY-MM`, months `01`..`12`).
 * A malformed value is a 400 at the controller before any read runs. NO baked
 * `message` (repo rule #200) — the boundary rejects structurally.
 */
export const MONTH_PARAM = /^\d{4}-(0[1-9]|1[0-2])$/;

/** The `year` query-param shape for the counts read (`YYYY`). NO baked `message` (#200). */
export const YEAR_PARAM = /^\d{4}$/;

/**
 * The half-open UTC instant range `[start, end)` covering one МСК calendar month
 * — the single SSOT the month read filters on (`start <= starts_at < end`).
 * `start` is the first instant of the month at МСК midnight
 * (`YYYY-MM-01T00:00:00+03:00`); `end` is the first instant of the NEXT month at
 * МСК midnight (December rolls to next-year January). Moscow is permanently
 * UTC+3 ({@link MSK_UTC_OFFSET}), so no tz-db lookup is needed. Pure; throws a
 * `RangeError` on a malformed month (callers validate with {@link MONTH_PARAM}
 * first).
 */
export function mskMonthRange(month: string): { start: Date; end: Date } {
  if (!MONTH_PARAM.test(month)) {
    throw new RangeError(`not a YYYY-MM month: ${month}`);
  }
  const year = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7));
  const nextYear = m === 12 ? year + 1 : year;
  const nextMonth = m === 12 ? 1 : m + 1;
  const start = new Date(`${month}-01T00:00:00${MSK_UTC_OFFSET}`);
  const end = new Date(
    `${pad4(nextYear)}-${pad2(nextMonth)}-01T00:00:00${MSK_UTC_OFFSET}`,
  );
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    throw new RangeError(`invalid МСК month: ${month}`);
  }
  return { start, end };
}

/**
 * The half-open UTC instant range `[start, end)` covering one МСК calendar year
 * — the range the per-month counts aggregate over. `start` = МСК midnight of
 * `YYYY-01-01`; `end` = МСК midnight of the next year's `01-01`. Pure; throws a
 * `RangeError` on a malformed year (callers validate with {@link YEAR_PARAM}).
 */
export function mskYearRange(year: string): { start: Date; end: Date } {
  if (!YEAR_PARAM.test(year)) {
    throw new RangeError(`not a YYYY year: ${year}`);
  }
  const start = new Date(`${year}-01-01T00:00:00${MSK_UTC_OFFSET}`);
  const end = new Date(
    `${pad4(Number(year) + 1)}-01-01T00:00:00${MSK_UTC_OFFSET}`,
  );
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    throw new RangeError(`invalid МСК year: ${year}`);
  }
  return { start, end };
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}
function pad4(n: number): string {
  return String(n).padStart(4, "0");
}
