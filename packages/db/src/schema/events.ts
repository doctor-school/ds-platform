import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  check,
  date,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

import { settlements, SETTLEMENT_TITLE_MAX } from "./addresses.js";
import { eventAudience, eventParticipationFormat } from "./event-vocabulary.js";
import { recordStatus } from "./lifecycle.js";
// A lazy `references(() => eventKinds.id)` only: taxonomy.ts imports this file
// for its own `events.id` references, so nothing here reads `eventKinds` while
// the module graph is still loading.
import { eventKinds } from "./taxonomy.js";

// 007 — the event-admin aggregate (the authoring vertical's write model, design
// §3; ADR-0003 Data Layer). 007 owns this write model; 004/005/006 read
// projections of it. The programme PDF is a `files` row linked through
// `event_programme_files` (`event-programme.ts`).
//
// #1278 — all three tables here are RETAINED, soft-removable rows (ADR-0003
// design §3.6): `record_status` + `deleted_at` express removal, the child FKs to
// `events.id` are `RESTRICT`, and nothing on this aggregate is ever physically
// deleted. `record_status` is deliberately NOT the same axis as `events.state`:
// `state` is the 007 EARS-7 domain machine (a `hidden` event is a present,
// readable row), `record_status` is presence-vs-removal.

/**
 * The event-lifecycle state vocabulary — the union of BOTH machines' states
 * (007 design §2 EARS-7 + 014 design §3.1 EARS-23). A real Postgres enum type
 * mirroring the `EventLifecycleStateSchema` API contract in `@ds/schemas` (the
 * DB owns the column type; the schema owns the wire contract) — drizzle-kit
 * emits the `CREATE TYPE` in the migration.
 *
 * It is deliberately ONE column and ONE type across two machines rather than a
 * per-machine column: an event holds exactly one state at a time, and
 * {@link eventOrigin} — not a second nullable column — says which machine that
 * state belongs to. Which values are legal for a given row is therefore a
 * domain rule (`@ds/schemas` `LIFECYCLE_TRANSITIONS`, enforced server-side and
 * verified by 014 EARS-23/27), not something the enum can express:
 *
 * * `platform` — `draft → published → live → ended → hidden` (007), with the
 *   terminal `cancelled` reached from `draft` or `published` (007 EARS-17);
 * * `legacy` — `hidden ⇄ in_archive` (014 §3.1 machine 2).
 *
 * `hidden` is the one value both machines share, and it means the same thing in
 * both: no public surface lists the event.
 */
export const eventLifecycleState = pgEnum("event_lifecycle_state", [
  "draft",
  "published",
  "live",
  "ended",
  "hidden",
  // 007 EARS-17 (#4427) — the terminal `platform` state reached only by
  // `CancelEvent`. Placed before `in_archive` so the admin list's state sort,
  // which orders by this enum's declared order, puts it after `hidden`.
  "cancelled",
  "in_archive",
]);

/**
 * 007 EARS-17 (#4427) — the internal reason category of a cancellation
 * («Перенос», «Решение партнёра», «Спикер», «Иное»). Mirrors
 * `EventCancellationReasonSchema` in `@ds/schemas`; never read publicly.
 */
export const eventCancellationReason = pgEnum("event_cancellation_reason", [
  "moved",
  "partner",
  "speaker",
  "other",
]);

/**
 * 014 EARS-23 (#1741) — the lifecycle DISCRIMINATOR: which machine this event
 * runs on. `platform` is a broadcast the platform hosts end to end (007);
 * `legacy` is an эфир held before features 006/007 existed, or run off-platform,
 * that exists only to carry its recording into the public archive.
 *
 * Set once at creation and rejected by every update path — no command moves an
 * event between machines, so a `legacy` row can never acquire a room record, a
 * stream config, a presence window or a `live` state (014-design §3.1).
 *
 * `platform` is the DEFAULT and the back-fill for every row that predates this
 * column: every event authored so far came through 007's own create path, so
 * «platform» is the truthful value for the existing corpus rather than a
 * placeholder. The platform create paths never send `origin` at all.
 */
export const eventOrigin = pgEnum("event_origin", ["platform", "legacy"]);

export const events = pgTable(
  "events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    /** URL-safe unique handle (title-derived); the 004 public page keys on it. */
    slug: text("slug").notNull().unique(),
    title: text("title").notNull(),
    /** Series / school kicker. */
    school: text("school").notNull(),
    /** Canonical UTC instant — entered + rendered as МСК (EARS-1, EARS-10). */
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    durationMin: integer("duration_min").notNull(),
    description: text("description").notNull().default(""),
    /**
     * The text labels «Для кого» of an event of the audience `experts`. An event
     * of the audience `doctors` names its specialties by `event_specialties`
     * (#2612); a text left here on such an event is read by nothing public.
     */
    specialties: text("specialties").array().notNull().default([]),
    /**
     * Where the event takes place, as the admin typed it (free text, trimmed,
     * ≤300 chars by the request schema); null when the admin left it empty.
     * 044 EARS-13 reads it for the congress confirmation email's «{место}»
     * and refuses a congress sign-up whose event has none (#2517).
     */
    venue: text("venue"),
    /**
     * 007 EARS-26 (#2547) — the city of an in-person or hybrid event. The event
     * stores its OWN name and zone: every surface reads these two, so a later
     * correction of the reference book, or a region that changes its zone, never
     * moves an event that has passed, and a city abroad needs no settlement.
     * `settlement_id` beside them only names the place. That an online event
     * holds none of the three is the write command's rule. An in-person event
     * without a city shows МСК.
     */
    settlementId: uuid("settlement_id").references(() => settlements.id, {
      onDelete: "restrict",
    }),
    venueCity: text("venue_city"),
    /** The IANA zone the event's time is typed, shown and counted in. */
    venueTimeZone: text("venue_time_zone"),
    state: eventLifecycleState("state").notNull().default("draft"),
    /**
     * 014 EARS-23 (#1741) — the immutable lifecycle discriminator
     * ({@link eventOrigin}). Never patched: the update path refuses a client
     * `origin`, and the two legacy commands assert it rather than write it.
     */
    origin: eventOrigin("origin").notNull().default("platform"),
    /**
     * 020 EARS-1 (#1764) — attendance mode. `online` is the DEFAULT and the
     * back-fill for every row that predates this column: every event the
     * platform has run so far was a webinar, so «online» is the truthful value
     * for the existing corpus rather than a placeholder.
     */
    participationFormat: eventParticipationFormat("participation_format")
      .notNull()
      .default("online"),
    /**
     * 012 LD-11 / EARS-26 (#2509) — the event's one kind, a required reference
     * into the open `event_kinds` dictionary (never a free-text tag). The kind's
     * `allowed_formats` must contain `participation_format` when the event is
     * created or saved; that check is the write command's, not a DB constraint,
     * because it spans two tables. Its counterpart is the kind's narrowing
     * command, which is refused while any event of that kind carries a removed
     * format, so no event ever holds a format its kind does not allow.
     */
    kindId: uuid("kind_id")
      .notNull()
      .references(() => eventKinds.id, { onDelete: "restrict" }),
    /**
     * 012 LD-12 / EARS-29 (#2509) — the event audience, the only selector of
     * its storefront: the doctor reads select `doctors`, the Academy reads
     * select `experts`. No default: every create names it.
     */
    audience: eventAudience("audience").notNull(),
    /**
     * 020 LD-5 (#1764) — the remaining offline seats. `null` means there is no
     * seat limit to run out of (an online event, or an offline/hybrid event
     * whose capacity the operator has not bounded) and is the back-fill for
     * every existing row; `0` means «мест нет» and is what drives
     * `switch-to-online` on a hybrid event and `sold-out` on a pure offline one.
     * The two are deliberately different values — conflating them would invent a
     * sold-out state for every online webinar.
     *
     * The seat TOTAL the format block renders beside it («N мест, осталось M»)
     * lands with that block at EARS-8 / #1771: modelling a column no read
     * projects yet would be the untracked seam F-22 forbids.
     */
    seatsLeft: integer("seats_left"),
    /**
     * 007 EARS-12 / 019 EARS-19 (#2913) — «Скрыть число записавшихся». A plain
     * authored display attribute (not lifecycle visibility, EARS-9): while it
     * is `true` every public card read serves `signUpCount: null`, so the
     * number never reaches a client to be hidden there. `true` is the default,
     * and migration 0053 moved every existing event to `true` (#3479): the
     * count shows only where an operator turns the option off.
     */
    hideSignUpCount: boolean("hide_sign_up_count").notNull().default(true),
    /**
     * 007 EARS-13 / 006 EARS-19 (#2911) — «Показывать зрителям число
     * участников». While `false` (the default and the back-fill) the API serves
     * no live presence count to a caller whose session carries no staff role:
     * the room read, heartbeat ack, realtime push, room-entry CTA and the
     * «Идёт сейчас» strip all carry `null` / nothing. Staff always see it.
     */
    showPresenceCount: boolean("show_presence_count").notNull().default(false),
    /**
     * #1593 — the optimistic-concurrency version of the event aggregate, the
     * same column `event_recordings` and every versioned taxonomy row already
     * carry (012-design §6). The 007 admin detail read projects it as the weak
     * `ETag` validator (`W/"<version>"`), and every admin mutation applies its
     * write CAS-guarded on the version the caller read at — `SET version =
     * version + 1 WHERE id = :id AND version = :expected`. A zero-row update is
     * the definition of "the row moved under the caller", answered 412.
     *
     * Starts at 1 and is monotonic per row, never reused: it is a change
     * COUNTER, not a content hash, so two edits that happen to restore the
     * original field values still produce different validators — a client
     * holding the pre-edit ETag must be told it is stale, because the audit
     * history it was reasoning about has moved on. Bumped on the committed
     * mutation only; a refused transition (409/412) writes nothing at all.
     */
    version: integer("version").notNull().default(1),
    /**
     * The actual go-live instant — server-stamped exactly once when the director
     * opens the room (the `published → live` transition, 007 EARS-5 `OpenRoom`),
     * `null` until then and on any event that never went live. Distinct from
     * `starts_at` (the *scheduled* wall-clock): the 006 room's live-elapsed
     * indicator («В эфире · N мин») is truthfully derived from the moment the room
     * actually opened, never from the schedule (a broadcast that starts late must
     * not show inflated elapsed minutes). Set once and never overwritten — the
     * closed lifecycle map forbids re-entering `live`, so there is no second
     * go-live to record; a legacy `live` row predating this column stays `null`
     * and the room renders the pill with no suffix (truthful, not back-filled).
     */
    liveAt: timestamp("live_at", { withTimezone: true }),
    /**
     * 014 EARS-1 (#1339) — the day the operator promises the recording by, shown
     * on the post-live «запись готовится» plaque (014-design §2). A `date`, not a
     * timestamp: the plaque promises a DAY, and a timezone-bearing instant would
     * invite a precision the operator never entered. `null` means «no date
     * promised» — the plaque then carries no date rather than a made-up one.
     */
    recordingExpectedBy: date("recording_expected_by"),
    /**
     * 007 EARS-17 (#4427) — the state a cancelled event left (`draft` or
     * `published`), so a draft cancelled before it was announced stays
     * non-public and a published one keeps its page with the notice. Non-null
     * iff `state = 'cancelled'` (table CHECK below).
     */
    cancelledFrom: eventLifecycleState("cancelled_from"),
    /** 007 EARS-17 — the internal reason category; non-null iff cancelled. */
    cancellationReason: eventCancellationReason("cancellation_reason"),
    /**
     * 007 EARS-17 — the operator's optional sentence for viewers (≤1000
     * characters, a blank text stored as null); null unless cancelled.
     */
    cancellationPublicText: text("cancellation_public_text"),
    /**
     * 007 EARS-23 — the event marked as this cancelled event's replacement.
     * Declared by the EARS-17 data model; written only by `CopyEvent` with
     * `asReplacement` (#4433). Null unless cancelled, never the row itself.
     */
    replacementEventId: uuid("replacement_event_id").references(
      (): AnyPgColumn => events.id,
      { onDelete: "restrict" },
    ),
    /**
     * #1278 retained-row lifecycle (ADR-0003 design §3.6). Removing an event is
     * `record_status = 'retired'` + `deleted_at = now()` in one transaction; the
     * row, its id and its slug survive forever, so a bookmarked event URL can
     * never later resolve to a different broadcast (§3.6 rule 5).
     */
    recordStatus: recordStatus("record_status").notNull().default("active"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check(
      "events_retired_iff_deleted",
      sql`(${t.recordStatus} = 'retired') = (${t.deletedAt} IS NOT NULL)`,
    ),
    // §3.6 rule 3: the default product/admin read path is the ACTIVE
    // projection, and a partial index serves exactly that path — the public
    // catalogue scan never pays for retired rows.
    //
    // The predicate MUST be spelled the same way the readers spell it —
    // `record_status = 'active'`, matching `ACTIVE_EVENT` in
    // `events.repository.ts`. `deleted_at IS NULL` is logically equivalent
    // through the CHECK above, but the planner proves partial-index
    // applicability from the query's own restriction clauses and never consults
    // a CHECK constraint to bridge the two, so an index predicated on the other
    // column would simply never be used.
    // 020 LD-5: seats are a count, never a negative. `null` (no limit) passes —
    // a CHECK is not violated by an unknown.
    check("events_seats_left_non_negative", sql`${t.seatsLeft} >= 0`),
    // 007 EARS-17 (#4427) — the cancellation columns travel with the state.
    // `state` is compared as text: the label `cancelled` is added to the enum
    // in the same migration, and Postgres refuses to cast a value added in the
    // running transaction to the enum type.
    check(
      "events_cancelled_from_draft_or_published",
      sql`${t.cancelledFrom} IN ('draft', 'published')`,
    ),
    check(
      "events_cancellation_iff_cancelled",
      sql`(${t.state}::text = 'cancelled') = (${t.cancelledFrom} IS NOT NULL AND ${t.cancellationReason} IS NOT NULL)`,
    ),
    check(
      "events_cancellation_fields_only_when_cancelled",
      sql`${t.state}::text = 'cancelled' OR (${t.cancelledFrom} IS NULL AND ${t.cancellationReason} IS NULL AND ${t.cancellationPublicText} IS NULL AND ${t.replacementEventId} IS NULL)`,
    ),
    check(
      "events_cancellation_public_text_length",
      sql`char_length(${t.cancellationPublicText}) <= 1000`,
    ),
    check(
      "events_replacement_not_self",
      sql`${t.replacementEventId} <> ${t.id}`,
    ),
    // 007 EARS-26 (#2547) — a city always comes with its zone, and a link to a
    // settlement never stands without the city it names.
    check(
      "events_venue_city_with_zone",
      sql`(${t.venueCity} IS NULL) = (${t.venueTimeZone} IS NULL)`,
    ),
    check(
      "events_settlement_with_city",
      sql`${t.settlementId} IS NULL OR ${t.venueCity} IS NOT NULL`,
    ),
    check(
      "events_venue_city_nonempty",
      sql`length(btrim(${t.venueCity})) > 0 AND length(${t.venueCity}) <= ${sql.raw(String(SETTLEMENT_TITLE_MAX))}`,
    ),
    index("events_active_starts_at_idx")
      .on(t.startsAt)
      .where(sql`${t.recordStatus} = 'active'`),
    // 019 EARS-17: the doctor kind facet filters `kind_id = ANY(...)`; the
    // retire-impact preview counts the events carrying a kind.
    index("events_kind_id_idx").on(t.kindId),
  ],
);

/**
 * The closed stream-provider enum (design §3, EARS-3). A real Postgres enum
 * mirroring `StreamProviderSchema` in `@ds/schemas` — `rutube | youtube | vk |
 * cdnvideo` (all RU-reachable, embeddable providers; vk/cdnvideo added #1134).
 * Extending it is an additive migration (`ALTER TYPE … ADD VALUE`), never a
 * URL-sniffed inference. drizzle-kit emits the enum change in the migration.
 */
export const streamProvider = pgEnum("stream_provider", [
  "rutube",
  "youtube",
  "vk",
  "cdnvideo",
  // 024 EARS-44 (ADR-0017): a lesson video's Kinescope id, written only by a
  // done handoff — never a typed source.
  "kinescope",
]);

/**
 * The event's stream config (design §3, EARS-3) — the `{ provider, embed_ref }`
 * the 006 room instantiates the player from, authored in 007. One config per
 * event: `event_id` is the PK **and** the FK, so `ConfigureStream` is an
 * idempotent upsert (a correction replaces the single row, never a state
 * reversal). `embed_ref` is the provider-scoped stream id — never a URL to be
 * sniffed.
 *
 * #1278 (ADR-0003 design §3.6): the FK is `RESTRICT`, so a stream config can no
 * longer be swept away as a side effect of touching its event, and "this event
 * has no stream any more" is the transition `record_status = 'retired'` +
 * `deleted_at = now()` on the retained row. Because the PK is the event id there
 * is exactly one config row per event for all time: re-configuring a retired
 * stream is the explicit restore of §3.6 rule 2 — the same row returns to
 * `active` with `deleted_at` cleared and the new provider/embed values — never a
 * second row and never a delete-then-insert.
 */
export const streamConfig = pgTable(
  "stream_config",
  {
    eventId: uuid("event_id")
      .primaryKey()
      .references(() => events.id, { onDelete: "restrict" }),
    provider: streamProvider("provider").notNull(),
    embedRef: text("embed_ref").notNull(),
    /** 006 EARS-25 — rises by one with every change of the stream. */
    version: integer("version").notNull().default(0),
    recordStatus: recordStatus("record_status").notNull().default("active"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [
    check(
      "stream_config_retired_iff_deleted",
      sql`(${t.recordStatus} = 'retired') = (${t.deletedAt} IS NOT NULL)`,
    ),
    // 006 EARS-21 — `drm-auth` finds the event of a broadcast by this id.
    index("stream_config_embed_ref_idx").on(t.embedRef),
  ],
);

/** 007 EARS-29, EARS-30, EARS-33 — the states of a Kinescope broadcast (007 design). */
export const kinescopeBroadcastState = pgEnum("kinescope_broadcast_state", [
  "creating",
  "ready",
  "failed",
  "finishing",
  "finished",
]);

/**
 * 007 EARS-29 (ADR-0017 A1) — the broadcast the platform created in Kinescope for
 * an event, at most one per event. `id` is the creation id: it ends the title in
 * Kinescope, and the row is committed before any call. There is no column for the
 * server or the stream key, on purpose (EARS-31).
 */
export const eventKinescopeBroadcasts = pgTable(
  "event_kinescope_broadcasts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    eventId: uuid("event_id")
      .notNull()
      .unique()
      .references(() => events.id, { onDelete: "restrict" }),
    state: kinescopeBroadcastState("state").notNull().default("creating"),
    /** Null until Kinescope confirmed the event; then the reference of the stream. */
    kinescopeEventId: text("kinescope_event_id").unique(),
    /** The last create's outcome was not learnt: look for the id before sending again. */
    outcomeUnknown: boolean("outcome_unknown").notNull().default(false),
    /** The request, the sweep and «Проверить сейчас» never work one row at once. */
    leaseUntil: timestamp("lease_until", { withTimezone: true }),
    /** `stream_config.version` at the last create or repeat (EARS-29). */
    streamVersionSeen: integer("stream_version_seen").notNull(),
    /** `KinescopeBroadcastFailureReasonSchema`; the text is in the admin catalogue. */
    failureReason: text("failure_reason"),
    /** When `state` was entered: both 24-hour limits of EARS-30 and EARS-33 count from it. */
    stateSince: timestamp("state_since", { withTimezone: true })
      .notNull()
      .defaultNow(),
    /** The IdP subject of the staff member who pressed «Создать трансляцию». */
    createdBy: text("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    readyAt: timestamp("ready_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [
    index("event_kinescope_broadcasts_state_idx").on(t.state, t.readyAt),
    check(
      "event_kinescope_broadcasts_failure_reason",
      sql`${t.failureReason} IS NULL OR ${t.failureReason} IN ('refused', 'protection-not-confirmed', 'gave-up', 'not-found')`,
    ),
    check(
      "event_kinescope_broadcasts_failed_has_reason",
      sql`(${t.state} = 'failed') = (${t.failureReason} IS NOT NULL)`,
    ),
    check(
      "event_kinescope_broadcasts_ready_has_id",
      sql`${t.state} NOT IN ('ready', 'finished') OR ${t.kinescopeEventId} IS NOT NULL`,
    ),
  ],
);

export type Event = typeof events.$inferSelect;
export type NewEvent = typeof events.$inferInsert;
export type StreamConfigRow = typeof streamConfig.$inferSelect;
export type NewStreamConfigRow = typeof streamConfig.$inferInsert;
export type KinescopeBroadcastRow =
  typeof eventKinescopeBroadcasts.$inferSelect;
