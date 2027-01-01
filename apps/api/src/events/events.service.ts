import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Inject, Injectable, Logger } from "@nestjs/common";
import type { Event, NewEvent } from "@ds/db";
import {
  type CancelEventRequest,
  canTransition,
  isEventEditable,
  isStreamConfigurable,
  type ConfigureStreamRequest,
  type CopyEventRequest,
  type CreateEventRequest,
  CreateEventFieldsSchema,
  doctorEventsFeedDayOf,
  type EventAdminCancellation,
  type EventAdminDetail,
  type EventParticipationFormat,
  type EventAdminListItem,
  type EventAdminListQuery,
  type EventLifecycleState,
  type EventPartners,
  type EventOrigin,
  type ExpertBroadcasts,
  type OrganisationEventCounts,
  isNamedCancellationReplacement,
  isPublicEventPageReachable,
  type CancelledFrom,
  type PublicEventCancellation,
  type LegacyBroadcastCreateBody,
  type MonthBroadcastEntry,
  type MonthBroadcastEntryState,
  type AcademyEventFacets,
  type MonthlyEventCount,
  type PastBroadcastCard,
  type PublicEventListingPage,
  type PublicEventListingQuery,
  mskLocalToInstant,
  mskMonthRange,
  mskYearRange,
  type HostFreeEventPageView,
  type SignUpProof,
  type PublicEventPageSpeaker,
  type PublicEventState,
  slugifyTaxonomyTitle,
  type UpcomingBroadcastCard,
  type UpcomingBroadcastCardState,
  type UpdateEventRequest,
  validTransitions,
} from "@ds/schemas";
import { OBJECT_STORAGE, type ObjectStorage } from "../storage/index.js";
import { RecordingsProjectionService } from "../recordings/recordings.projection.js";
import { PresencePublisher } from "../room/presence-publisher.service.js";
import { AttendanceFactsProducer } from "../room/attendance-facts.producer.js";
import { CentrifugoChatGateway } from "../room-channel/chat.gateway.js";
import { EventPollsService } from "../event-polls/event-polls.service.js";
import { SpeakerProjectionService } from "../taxonomy/speaker-projection.service.js";
import {
  type CancellationWrite,
  type EventAggregate,
  type ListedEvent,
  type EventKindProjection,
  type EventListingCursor,
  EVENT_RESCHEDULED_AUDIT_TYPE,
  EventReplacementSourceMovedError,
  EventsRepository,
  type BroadcastSource,
  type ProgramPdf,
  type ProgramPdfUpload,
  type Tx,
} from "./events.repository.js";
import { SettlementsRepository } from "../addresses/settlements.repository.js";
import {
  type CityInput,
  editedStart,
  resolveEventCity,
  startInput,
  type StoredCity,
  typedStart,
  typingZoneOf,
} from "./event-city.js";
import { EventClassificationError } from "./event-classification.js";
import { KinescopeBroadcastService } from "../event-broadcast/event-broadcast.service.js";
import { EventRegistrantNotices } from "./event-registrant-notices.js";
import { eventEconomyFacts } from "./event-economy-facts.js";
import { publicSpecialtyNames } from "./event-specialties.js";
import { academyFacetsOf, NO_ACADEMY_FACETS } from "./academy-facets.js";
import { denseMonthlyCounts } from "./monthly-counts.js";
import {
  boundEventHorizonRows,
  clampRequestedEdge,
  EVENT_HORIZON_READ_ORDER,
  EVENT_HORIZON_ROW_CAP,
  type EventHorizonReach,
  eventHorizonWindow,
  eventHorizonReachingFirstMatch,
  holdBackEventHorizonRows,
  resolveEventHorizonBeyond,
  resolveEventHorizonFromData,
} from "./event-horizon.js";
import { EVENT_CURSOR_SHAPE } from "../taxonomy/public-event-cursor.js";

/** The cursor page's size when the read states none (014 EARS-11). */
const PUBLIC_EVENT_LISTING_PAGE_SIZE = 20;

export class InvalidEventListingCursorError extends Error {
  constructor() {
    super("this cursor was not issued by this API; start from the first page");
    this.name = "InvalidEventListingCursorError";
  }
}

/** 031-design D10 — the technical bound of the running and of the upcoming group. */
const CURRENT_BROADCASTS_CAP = 100;

/**
 * The public listing cursor is the SHARED `(starts_at, id)` event tuple
 * (`public-event-cursor.ts`) — the same opaque base64url envelope the 012
 * relationship traversals issue, so one grammar covers every event-ordered
 * public read. `startsAt` is the microsecond-exact text Postgres itself
 * rendered, never a JavaScript `Date`: a millisecond-truncated cutoff is
 * strictly LESS than the instant it came from, so the row that issued the
 * cursor matches `starts_at > cutoff` again and the zero-auth page loop never
 * terminates (#1888).
 */
function encodeEventListingCursor(cursor: EventListingCursor): string {
  return Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");
}

/**
 * Shape-validate a caller-supplied cursor before its values become SQL
 * operands. `EVENT_CURSOR_SHAPE` is the SSOT grammar; a cursor that fails it was
 * not issued here, and {@link InvalidEventListingCursorError} keeps the existing
 * 400 contract of `GET /v1/public/events` (014 EARS-11) unchanged.
 */
function decodeEventListingCursor(cursor?: string): EventListingCursor | null {
  if (cursor === undefined) return null;
  try {
    return EVENT_CURSOR_SHAPE.parse(
      JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")),
    );
  } catch {
    throw new InvalidEventListingCursorError();
  }
}

/** A program PDF extracted from the multipart request. */
export interface UploadedPdf {
  filename: string;
  contentType: string;
  body: Buffer;
}

/**
 * Canonical `audit_ledger` event id for the `draft → published` transition
 * (EARS-4; ADR-0003 §6). The `event.<transition>` namespace mirrors the auth
 * ledger's `auth.<class>.<event>` taxonomy (ADR-0001 §7.3) for the webinar
 * aggregate; the sibling transitions (open/close/hide — EARS-5/6) add
 * `event.went_live` / `event.ended` / `event.hidden` alongside it.
 */
export const EVENT_PUBLISHED_AUDIT_TYPE = "event.published";

/**
 * Canonical `audit_ledger` event id for the `published → live` transition — the
 * director opening the room (EARS-5; ADR-0003 §6). Same `event.<transition>`
 * namespace as {@link EVENT_PUBLISHED_AUDIT_TYPE}; consumed by 006 (the room
 * starts admitting registered doctors + presence capture) and 004 (the "live
 * now" signal).
 */
export const EVENT_WENT_LIVE_AUDIT_TYPE = "event.went_live";

/**
 * Canonical `audit_ledger` event id for the `live → ended` transition — the
 * director closing the room (EARS-5; ADR-0003 §6). Same `event.<transition>`
 * namespace; consumed by 006 (admission + heartbeat/chat acceptance stop, the
 * presence window is bounded) and 004 (the ended state).
 */
export const EVENT_ENDED_AUDIT_TYPE = "event.ended";

/**
 * Canonical `audit_ledger` event id for the `ended → hidden` transition — the
 * operator's manual post-broadcast hide (EARS-6, LD-2; ADR-0003 §6). Same
 * `event.<transition>` namespace as the sibling transitions; consumed by 004
 * (the event leaves the upcoming listing and its public page degrades to the
 * hidden notice). There is no scheduler — the row is written only by an
 * explicit operator command.
 */
export const EVENT_HIDDEN_AUDIT_TYPE = "event.hidden";

/**
 * 007 EARS-17 (#4427) — canonical `audit_ledger` event id for `CancelEvent`
 * (`draft → cancelled` / `published → cancelled`). The row carries the left
 * state and the internal reason category, never the public text, so
 * cancellations by category are a query over the ledger (007 design
 * «Amendment — 2026-12-01» → Counting).
 */
export const EVENT_CANCELLED_AUDIT_TYPE = "event.cancelled";

/**
 * 049 EARS-7 — the audit id per platform-machine target, so the generic
 * `:id/transition` guard stamps the same row the named command for that edge
 * does. The closed set ({@link canTransition}) under `platform` origin admits
 * exactly these four targets; any other target is refused as an invalid move.
 */
type PlatformTarget = "published" | "live" | "ended" | "hidden";
const PLATFORM_TRANSITION_AUDIT_TYPE: Record<PlatformTarget, string> = {
  published: EVENT_PUBLISHED_AUDIT_TYPE,
  live: EVENT_WENT_LIVE_AUDIT_TYPE,
  ended: EVENT_ENDED_AUDIT_TYPE,
  hidden: EVENT_HIDDEN_AUDIT_TYPE,
};

/**
 * 014 EARS-25 (#1741) — canonical `audit_ledger` event id for the legacy
 * machine's `hidden → in_archive` transition (`ArchiveLegacyBroadcast`,
 * 014-design §3.1; ADR-0003 §6). A DISTINCT type from the 007 transitions: it
 * records an operator PUBLISHING an эфир the platform never hosted into the
 * archive, which is not any of «we published it», «we aired it» or «we closed
 * the room». Collapsing it into `event.published` would make the ledger unable
 * to answer «did we host this broadcast?».
 */
export const EVENT_ARCHIVED_LEGACY_AUDIT_TYPE = "event.archived_legacy";

/**
 * 014 EARS-25 (#1741) — canonical `audit_ledger` event id for the legacy
 * machine's `in_archive → hidden` transition (`HideLegacyBroadcast`). DISTINCT
 * from {@link EVENT_HIDDEN_AUDIT_TYPE}, which records 007's terminal
 * `ended → hidden` move: this one is REVERSIBLE (the эфир can be archived
 * again), so a ledger that used one id for both could not tell a terminal hide
 * from a temporary one.
 */
export const EVENT_HIDDEN_LEGACY_AUDIT_TYPE = "event.hidden_legacy";

/**
 * The EARS-7 guard's refusal: the requested move is not one of the five legal
 * forward transitions from the event's current state. HTTP-agnostic — the
 * controller maps it to a 4xx state conflict — so the guard stays a pure domain
 * rule, testable without a transport. `from`/`to` are the offending pair.
 */
export class InvalidTransitionError extends Error {
  constructor(
    readonly from: EventLifecycleState,
    readonly to: EventLifecycleState,
    message = `illegal lifecycle transition ${from} → ${to}`,
  ) {
    super(message);
    this.name = "InvalidTransitionError";
  }
}

/**
 * 014 EARS-27 (#1741) — the WRONG-MACHINE refusal: the command itself does not
 * exist on the machine this event runs on, which is a different fact from «that
 * edge is not legal from here». Both answer the wire as 409
 * `INVALID_TRANSITION` (it stays an `InvalidTransitionError` subclass so the
 * controller's `instanceof` mapping is untouched and no client sees a new code),
 * but the message and the log line now name the mismatch instead of reading
 * «illegal lifecycle transition hidden → hidden» for a command that has no
 * target on this machine at all.
 *
 * `to` is the REAL requested target wherever the caller knows it — every named
 * command knows its own, and the generic `POST :id/transition` knows the body's.
 * It falls back to the current state only where there is genuinely nothing
 * better to report.
 */
export class WrongMachineCommandError extends InvalidTransitionError {
  constructor(
    /** The machine the refused command belongs to. */
    readonly machine: EventOrigin,
    origin: EventOrigin,
    from: EventLifecycleState,
    to?: EventLifecycleState,
  ) {
    super(
      from,
      to ?? from,
      `${machine}-machine command on a ${origin} event in state ${from}`,
    );
    this.name = "WrongMachineCommandError";
  }
}

/**
 * #1593 — the optimistic-concurrency refusal: the caller's `If-Match` named a
 * version the aggregate has already moved past, so the command it was about to
 * apply was decided against a stale read. HTTP-agnostic like every other refusal
 * in this module — the controller maps it to a 412 `PRECONDITION_FAILED` — so
 * the rule stays a pure domain rule, testable without a transport. Nothing is
 * mutated and no audit row is written: a lost update is refused, never merged.
 */
export class EventVersionConflictError extends Error {
  constructor(
    readonly expected: number,
    readonly actual: number,
  ) {
    super(
      `the event changed since it was read (expected version ${expected}, found ${actual})`,
    );
    this.name = "EventVersionConflictError";
  }
}

/**
 * The EARS-3 refusal: `ConfigureStream` was called on an event outside the
 * configurable window (`isStreamConfigurable`). HTTP-agnostic — the
 * controller maps it to a 409 state conflict — so the rule stays a pure domain
 * rule. `state` is the offending current state; no config is recorded.
 */
export class StreamNotConfigurableError extends Error {
  constructor(readonly state: EventLifecycleState) {
    super(`stream config is not editable while the event is ${state}`);
    this.name = "StreamNotConfigurableError";
  }
}

/**
 * The EARS-2 refusal: `UpdateEvent` was called on a `hidden` event, outside
 * the edit window (`isEventEditable`). HTTP-agnostic —
 * the controller maps it to a 409 state conflict — so the rule stays a pure
 * domain rule. `state` is the offending current state; the aggregate is untouched
 * and no program PDF is replaced.
 */
export class EventNotEditableError extends Error {
  constructor(readonly state: EventLifecycleState) {
    super(`event is not editable while ${state}`);
    this.name = "EventNotEditableError";
  }
}

/**
 * 014 EARS-25 (#1741) — the `ArchiveLegacyBroadcast` refusal: the эфир carries
 * no PUBLISHED, non-retired recording, so there is nothing to publish into the
 * archive. HTTP-agnostic — the controller maps it to a 409 `EVENT_NOT_FINISHED`,
 * the same code 014 §3 already uses for «this event is not in a state where a
 * recording may be published», read from the other direction. Nothing is
 * mutated and no audit row is written.
 */
export class EventNotFinishedError extends Error {
  constructor(readonly eventId: string) {
    super(`event ${eventId} has no published recording to archive`);
    this.name = "EventNotFinishedError";
  }
}

/**
 * 007 EARS-22 (#4432) — the source's authored fields fail `CreateEvent`'s
 * payload validation, so the copy is refused (400) with nothing written. The
 * kind/format refusal is the separate {@link EventClassificationError}, raised
 * against the locked kind inside the write transaction.
 */
export class EventCopyInvalidError extends Error {
  constructor(readonly issues: unknown[]) {
    super("the source event does not pass CreateEvent validation");
    this.name = "EventCopyInvalidError";
  }
}

/**
 * 007 EARS-23 — a copy asked to be the replacement («Это замена отменённого
 * мероприятия») of a source that is not `cancelled`. Refused 409
 * `EVENT_NOT_CANCELLED` with nothing written.
 */
export class EventNotCancelledError extends Error {
  constructor(readonly eventId: string) {
    super(`event ${eventId} is not cancelled, so a copy cannot replace it`);
    this.name = "EventNotCancelledError";
  }
}

/** The `CreateEvent` payload rules a copy re-runs — all but the start, which the copy takes itself, and the city, which it carries as stored. */
const COPY_VALIDATION = CreateEventFieldsSchema.omit({
  startsAtMsk: true,
  startsAtLocal: true,
  // The copy carries what the source stores, not a new choice (007 EARS-26).
  settlementId: true,
  venueCity: true,
  venueTimeZone: true,
});

/**
 * A writer a transition command enlists in its OWN transaction — 014 EARS-18's
 * fenced `Idempotency-Key` completion (012-design §6). Structurally typed on the
 * drizzle transaction handle so this module keeps no dependency on 012's
 * `IdempotencyService`: the controller owns the protocol, the service only
 * guarantees the write lands atomically with the state change and the audit row.
 * Throwing aborts the transition — that is what makes a fenced-out owner
 * incapable of double-applying the command.
 */
export type TransitionFence = (
  tx: Tx,
  detail: EventAdminDetail,
) => Promise<void>;

/**
 * 014 EARS-27 (#1741) — the mutual-exclusion refusal every BROADCAST-machine
 * entry point runs: a 007 command aimed at a `legacy` эфир is answered 409
 * `INVALID_TRANSITION` with the state untouched and no audit row.
 *
 * The origin-keyed map carries most of the exclusion in its SHAPE — `draft →
 * published`, `published → live`, `live → ended` exist on no legacy machine, so
 * `PublishEvent` / `OpenRoom` / `CloseRoom` fall out of {@link canTransition} on
 * their own. It does NOT carry all of it, and the two places it does not are
 * where this guard earns its keep:
 *
 *  - `HideEvent` targets `hidden`, and `in_archive → hidden` IS a legal LEGACY
 *    edge. Without the guard, 007's TERMINAL hide would apply to an archived
 *    эфир and stamp {@link EVENT_HIDDEN_AUDIT_TYPE} on a reversible move;
 *  - `ConfigureStream` is not a transition at all, so no map can refuse it — a
 *    `legacy` эфир never acquires a stream config (014-design §3.1);
 *  - the generic `POST :id/transition` writes state with no command-specific
 *    precondition (it does record its actor in `audit_ledger`), so both legacy
 *    edges are sealed off from it here.
 *
 * Applying it at every broadcast entry point rather than only where the map
 * leaks is deliberate: exclusion that has to be re-derived per command is
 * exclusion a future command forgets.
 */
function assertBroadcastCommandOrigin(
  event: Event,
  _from?: EventLifecycleState,
  to?: EventLifecycleState,
): void {
  if (event.origin !== "platform") {
    throw new WrongMachineCommandError(
      "platform",
      event.origin,
      event.state as EventLifecycleState,
      to,
    );
  }
}

/**
 * 014 EARS-27 (#1741) — the mirror guard: a LEGACY command
 * (`ArchiveLegacyBroadcast` / `HideLegacyBroadcast`) on a `platform` event is
 * refused with 409 `INVALID_TRANSITION`, the state untouched.
 *
 * The origin-keyed map carries most of the exclusion on its own, but not all of
 * it: `HideLegacyBroadcast` targets `hidden`, and `ended → hidden` IS a legal
 * edge on the platform machine (007's terminal `HideEvent`). Without this guard
 * the legacy command would apply to a platform `ended` event and stamp the
 * ledger with {@link EVENT_HIDDEN_LEGACY_AUDIT_TYPE} — a reversible-hide id on a
 * terminal hide, which is exactly the ambiguity the two ids exist to prevent.
 * Two commands may share a target only while each one is pinned to its own
 * machine.
 */
function assertLegacyCommandOrigin(
  event: Event,
  _from?: EventLifecycleState,
  to?: EventLifecycleState,
): void {
  if (event.origin !== "legacy") {
    throw new WrongMachineCommandError(
      "legacy",
      event.origin,
      event.state as EventLifecycleState,
      to,
    );
  }
}

/** The refusals an event write raises itself; each rolled its transaction back. */
function isDomainRefusal(err: unknown): boolean {
  return (
    err instanceof EventNotEditableError ||
    err instanceof EventVersionConflictError ||
    err instanceof EventNotCancelledError ||
    err instanceof EventClassificationError
  );
}

/** 007 EARS-2 / 014 EARS-23 — refuse an edit the event's state does not allow. */
function assertEditable(event: Event): void {
  const state = event.state as EventLifecycleState;
  if (!isEventEditable(state, event.origin))
    throw new EventNotEditableError(state);
}

/**
 * 007 EARS-3, EARS-32 — refuse a stream config the state does not take. The wrong
 * machine is named first (014 EARS-27): on a `legacy` эфир the command does not
 * exist at all.
 */
export function assertStreamConfigurable(event: Event): void {
  assertBroadcastCommandOrigin(event);
  const state = event.state as EventLifecycleState;
  if (!isStreamConfigurable(state, event.origin))
    throw new StreamNotConfigurableError(state);
}

/**
 * #1593 — refuse a command whose `If-Match` names a version the aggregate has
 * already moved past. Run LAST among the guards, after the closed-set check, the
 * command-specific precondition and the 014 EARS-18 preconditions: a request
 * that is illegal *whatever* version it was read at is answered with the reason
 * it is illegal (409 `INVALID_TRANSITION` / `EVENT_NOT_PAST`), not with «reload
 * and retry» — retrying it would only produce the same domain refusal. The
 * mirror image (a legal command against a stale read) is the 412 this raises.
 *
 * It is a PRE-CHECK, not the concurrency control: the repository's CAS clause is
 * what actually closes the read-to-write window. This exists so the common case
 * refuses before any transaction opens, with the same error either path raises.
 */
export function assertVersion(
  event: Event,
  expectedVersion: number | undefined,
): void {
  if (expectedVersion === undefined) return;
  if (event.version !== expectedVersion) {
    throw new EventVersionConflictError(expectedVersion, event.version);
  }
}

/**
 * The transitions the admin surface may offer for a loaded event: the closed-set
 * derivation for the event's OWN machine ({@link validTransitions} keyed by
 * `origin`) MINUS the `hidden → in_archive` edge when its 014 EARS-25
 * precondition does not hold.
 *
 * 014-design §3.1 requires «Архивировать» to appear only when the command would
 * succeed, and it names `EventAdminDetail.validTransitions` as the derivation —
 * so the refinement belongs on the read model, not as a second precondition copy
 * in the admin app (which cannot see the event's recordings at all).
 *
 * `hasPublishedRecording` is passed IN rather than resolved here because the
 * fact costs a query: the caller batches it for a list page and skips it
 * entirely for any event the edge is not reachable from.
 */
function offeredTransitions(
  event: Event,
  hasPublishedRecording: boolean,
): EventLifecycleState[] {
  const state = event.state as EventLifecycleState;
  return validTransitions(state, event.origin).filter(
    (to) => to !== "in_archive" || hasPublishedRecording,
  );
}

/**
 * 012 EARS-26 / EARS-29 — the classification an admin read projects: the kind
 * reference (a retired kind included — the reference is retained), the format
 * and the audience. The format is always one the kind allows: writes enforce it
 * and a narrowing that would strand an event is refused (EARS-25).
 */
function kindFields(
  e: Event,
  kind: EventKindProjection | undefined,
): Pick<EventAdminDetail, "kind" | "participationFormat" | "audience"> {
  // `events.kind_id` is a NOT NULL FK with ON DELETE RESTRICT, so a missing
  // row is a broken invariant, not a state to render.
  if (!kind) throw new Error(`event ${e.id} references a missing kind`);
  return {
    kind: { id: kind.id, slug: kind.slug, title: kind.title },
    participationFormat: e.participationFormat,
    audience: e.audience,
  };
}

/**
 * The URL handle of a new event (007 EARS-1, #2616): the title folded through
 * the canonical taxonomy slugify (Cyrillic transliterated — the same rule as
 * directions/projects/experts), capped at 60 characters, plus a random 8-hex
 * suffix that keeps it unique. A title with no sluggable character falls back
 * to `event`. Set once at create; an edit never re-slugs (shared links stay).
 */
function eventSlug(title: string): string {
  const base = slugifyTaxonomyTitle(title).slice(0, 60).replace(/-+$/g, "");
  const suffix = randomBytes(4).toString("hex");
  return `${base || "event"}-${suffix}`;
}

function sizeAndChecksum(bytes: Buffer): {
  sizeBytes: number;
  checksum: string;
} {
  return {
    sizeBytes: bytes.length,
    checksum: createHash("sha256").update(bytes).digest("hex"),
  };
}

/** The last segment of an object key (the stored file name of a program PDF). */
function basename(key: string): string {
  return safeName(key.slice(key.lastIndexOf("/") + 1).replace(/^\d+-/, ""));
}

/** Sanitize an uploaded filename into a safe object-key segment. */
function safeName(filename: string): string {
  return (
    filename
      .replace(/[^a-zA-Z0-9._-]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 120) || "program.pdf"
  );
}

/**
 * 007 authoring service — the write model (design §3). EARS-1 lands the create
 * path (event → `draft`, program PDF → object storage) plus the two admin reads
 * (`EventAdminList` / `EventAdminDetail`). The transition commands + the
 * server-side guard are sibling handlers (EARS-4…7); the lifecycle vocabulary +
 * the closed transition map are the shared SSOT in `@ds/schemas`.
 */
@Injectable()
export class EventsService {
  private readonly logger = new Logger(EventsService.name);

  constructor(
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    // Explicit token, not type-inferred: the root-level `endpoint-authz` gate
    // boots this graph under `tsx`, whose esbuild transform emits no
    // `design:paramtypes`. Nest then derives the dependency array from the
    // `@Inject` indices alone, so an undecorated parameter that happens to sit
    // BELOW the highest decorated index resolves to `undefined` and aborts the
    // boot. Same rule the taxonomy module already follows for every dependency.
    @Inject(EventsRepository) private readonly repo: EventsRepository,
    // 012 EARS-8 (#1290) — the ONE canonical merged speaker resolver. Both
    // public projections below read speakers through it; this service no longer
    // assembles a public speaker list of its own, which is precisely what keeps
    // the page, the standalone endpoint and the card from disagreeing.
    @Inject(SpeakerProjectionService)
    private readonly speakerProjection: SpeakerProjectionService,
    @Inject(RecordingsProjectionService)
    private readonly recordingsProjection: RecordingsProjectionService,
    // 006 EARS-19 (#2911) — re-publishes the live count when the setting flips.
    @Inject(PresencePublisher)
    private readonly presencePublisher: PresencePublisher,
    // 025 EARS-9 (#3845) — the event's end reports every doctor's attendance.
    @Inject(AttendanceFactsProducer)
    private readonly attendanceFacts: AttendanceFactsProducer,
    // 007 EARS-20 (#4430) — the reschedule letter to the event's registrants.
    @Inject(EventRegistrantNotices)
    private readonly registrantNotices: EventRegistrantNotices,
    // 052 EARS-1, EARS-4 — the polls end with the event and are copied with it.
    @Inject(EventPollsService)
    private readonly polls: EventPollsService,
    // 007 EARS-26 (#2547): the settlement an event is held in, by the book.
    @Inject(SettlementsRepository)
    private readonly settlements: SettlementsRepository,
    // 006 EARS-25 (#5236) — a change of the stream tells the open rooms.
    @Inject(CentrifugoChatGateway)
    private readonly channel: CentrifugoChatGateway,
    // 007 EARS-32, EARS-33 (#5234) — the event's own broadcast in Kinescope.
    @Inject(KinescopeBroadcastService)
    private readonly broadcasts: KinescopeBroadcastService,
  ) {}

  /**
   * 025 EARS-9 (#3845) — the work the end of an event adds to its transition.
   * Of an `ended` target `fence` records one `attendance.confirmed` per doctor with
   * presence inside the transaction that commits the end, and `publish` (run only
   * after that transaction committed) fires their `PointsCredited`. The open poll
   * closes in the same `fence` (052 EARS-4), and `publish` tells the room (052
   * EARS-5). Of `ended` and `cancelled` alike the Kinescope broadcast is marked as
   * finishing and then finished off the response path (007 EARS-33). Every other
   * target gets nothing. `live → ended` is the only edge into `ended`, reached by
   * `CloseRoom` and by the generic {@link transition}; both run this.
   */
  private endOfEvent(
    to: EventLifecycleState,
    actorSub: string | null,
  ): {
    fence?: (tx: Tx, row: EventAggregate) => Promise<void>;
    publish: () => Promise<void>;
  } {
    if (to !== "ended" && to !== "cancelled")
      return { publish: async () => {} };
    let publish: () => Promise<void> = async () => {};
    return {
      fence: async (tx, row) => {
        const finishBroadcast = await this.broadcasts.endWithEvent(
          tx,
          row.event.id,
        );
        if (to === "cancelled") {
          publish = async () => finishBroadcast();
          return;
        }
        const tellRoom = await this.polls.closeAtEventEnd(
          tx,
          row.event.id,
          actorSub,
        );
        const credit = await this.attendanceFacts.recordEventEnd(tx, {
          id: row.event.id,
          durationMin: row.event.durationMin,
          endedAt: row.event.updatedAt,
        });
        publish = async () => {
          finishBroadcast();
          tellRoom();
          await credit();
        };
      },
      publish: () => publish(),
    };
  }

  /**
   * EARS-1 — create an event in `draft` with the full field set. The typed
   * wall-clock — in the zone of the city in person, МСК otherwise (EARS-26) — is
   * folded into ONE canonical UTC instant; the program PDF (when
   * present) is uploaded to object storage and becomes the event's first
   * programme file. Speakers are NOT part of this payload: since 012 EARS-24 the
   * only speaker source is the `event_experts` link table, curated through the
   * event-experts admin panel.
   */
  async create(
    input: CreateEventRequest,
    pdf?: UploadedPdf,
  ): Promise<EventAdminDetail> {
    const slug = eventSlug(input.title);
    const { participationFormat } = input;
    const city = await this.cityOf(input, participationFormat, null);
    const start = startInput(input, participationFormat);
    const startsAt = typedStart(
      start.value!,
      typingZoneOf({ ...city, participationFormat }),
      start.field,
    );

    const programPdf = pdf ? await this.storeProgramPdf(slug, pdf) : undefined;

    const aggregate = await this.repo.insert(
      {
        slug,
        title: input.title,
        school: input.school,
        startsAt,
        ...city,
        durationMin: input.durationMin,
        description: input.description,
        specialties: input.specialties,
        // #2517 — a blank venue is stored as "no venue", never as "".
        venue: input.venue || null,
        state: "draft",
        // 012 EARS-26 / EARS-29 — the kind (checked against the format inside the
        // write transaction) and the storefront audience.
        kindId: input.kindId,
        participationFormat: input.participationFormat,
        audience: input.audience,
        // 007 EARS-12 (#2913, #3479) — «Скрыть число записавшихся», on by default.
        hideSignUpCount: input.hideSignUpCount,
        // 007 EARS-13 (#2911) — «Показывать зрителям число участников», default off.
        showPresenceCount: input.showPresenceCount,
      },
      programPdf,
      input.specialtyLinks,
    );

    return this.toDetail(aggregate);
  }

  /**
   * 007 EARS-22 (#4432) — `CopyEvent`: a new `platform` `draft` from a source in
   * any state of either machine, with the start the operator entered. The
   * source's authored fields, classification and display flags are composed
   * into a create input and validated as `CreateEvent` validates (the kind and
   * format against the locked kind, in the write); none of the per-occasion
   * data is carried — stream config, seats remainder, recording-readiness date,
   * go-live instant, registrations, recordings, presence, state.
   *
   * The program PDF (the source's first programme file) is copied server-side
   * to a new key under the copy's own slug BEFORE the insert: each event has an
   * object and a file row of its own. If the write then fails, the
   * new object is deleted best-effort and a failed delete is warn-logged with
   * the orphan key: a cleanup job needs a transaction that committed.
   *
   * 007 EARS-23 (#4433) — with `input.asReplacement` the copy is also marked as
   * the replacement of the source: the source must be `cancelled` (else
   * {@link EventNotCancelledError}, nothing written) and at
   * `expectedSourceVersion` (its `If-Match`; else
   * {@link EventVersionConflictError}). Both are checked before the PDF copy
   * and again as a compare-and-set inside the copy's transaction, which sets
   * the link and appends `event.replacement_marked` on the source.
   *
   * @returns the copy's `EventAdminDetail`, or `null` when the source does not exist.
   */
  async copy(
    sourceId: string,
    input: CopyEventRequest,
    actor: string | null,
    fence?: TransitionFence,
    expectedSourceVersion?: number,
  ): Promise<EventAdminDetail | null> {
    const source = await this.repo.findById(sourceId);
    if (!source) return null;
    const e = source.event;
    const replacement = input.asReplacement === true;
    if (replacement) {
      if (expectedSourceVersion === undefined) {
        // The controller requires the header before calling; a caller that
        // skipped it must not get an unconditional write.
        throw new Error("a replacement copy requires the source's If-Match");
      }
      if (e.state !== "cancelled") throw new EventNotCancelledError(e.id);
      assertVersion(e, expectedSourceVersion);
    }

    // 007 EARS-22 as amended — in person the start is typed in the source's city.
    const inPerson = e.participationFormat === "offline";
    if (inPerson !== (input.startsAtLocal !== undefined)) {
      throw new EventClassificationError(
        inPerson ? "startsAtLocal" : "startsAt",
        "the start of a copy follows the format of its source",
        "format",
      );
    }
    const startsAt =
      input.startsAtLocal === undefined
        ? new Date(input.startsAt!)
        : typedStart(input.startsAtLocal, typingZoneOf(e), "startsAtLocal");

    const parsed = COPY_VALIDATION.safeParse({
      title: e.title,
      school: e.school,
      durationMin: e.durationMin,
      description: e.description,
      // A text left on an event for doctors stays with the source (#2612); its
      // specialties are copied as links, in the write.
      specialties: e.audience === "experts" ? e.specialties : [],
      venue: e.venue,
      kindId: e.kindId,
      participationFormat: e.participationFormat,
      audience: e.audience,
      hideSignUpCount: e.hideSignUpCount,
      showPresenceCount: e.showPresenceCount,
    });
    if (!parsed.success) throw new EventCopyInvalidError(parsed.error.issues);
    const fields = parsed.data;

    const slug = eventSlug(fields.title);
    const programPdfKey = source.programPdf
      ? `events/programs/${slug}/${Date.now()}-${basename(source.programPdf.storageKey)}`
      : null;
    if (source.programPdf && programPdfKey) {
      await this.storage.copy(source.programPdf.storageKey, programPdfKey);
    }

    let aggregate: EventAggregate;
    try {
      const programPdf =
        source.programPdf && programPdfKey
          ? await this.describeCopy(source.programPdf, programPdfKey)
          : null;
      aggregate = await this.repo.insertCopy(
        {
          slug,
          title: fields.title,
          school: fields.school,
          startsAt,
          settlementId: e.settlementId,
          venueCity: e.venueCity,
          venueTimeZone: e.venueTimeZone,
          durationMin: fields.durationMin,
          description: fields.description,
          specialties: fields.specialties,
          venue: fields.venue || null,
          state: "draft",
          origin: "platform",
          kindId: fields.kindId,
          participationFormat: fields.participationFormat,
          audience: fields.audience,
          hideSignUpCount: fields.hideSignUpCount,
          showPresenceCount: fields.showPresenceCount,
        },
        programPdf,
        sourceId,
        actor,
        async (tx, row) => {
          await this.polls.copyToEvent(tx, sourceId, row.event.id, actor);
          if (fence) await fence(tx, await this.toDetail(row));
        },
        replacement && expectedSourceVersion !== undefined
          ? { expectedSourceVersion }
          : undefined,
      );
    } catch (caught) {
      let err = caught;
      if (caught instanceof EventReplacementSourceMovedError) {
        // The CAS missed: the source moved after the read above. Re-read to
        // answer with the refusal that now holds.
        const now = (await this.repo.findById(sourceId))?.event;
        err =
          now && now.state !== "cancelled"
            ? new EventNotCancelledError(sourceId)
            : new EventVersionConflictError(
                expectedSourceVersion ?? -1,
                now?.version ?? -1,
              );
      }
      if (programPdfKey)
        await this.deleteUnusedPdf(programPdfKey, "copy", sourceId, err);
      throw err;
    }
    return this.toDetail(aggregate);
  }

  /**
   * Delete the PDF stored for a write that was then refused. Best-effort: a
   * failure is warn-logged with the orphan key and never replaces the refusal.
   *
   * `cause` is the error the write failed with. Only a domain refusal proves that
   * nothing was written: any other one may be a commit whose answer was lost, so
   * the object goes only when no `files` row holds its key.
   */
  private async deleteUnusedPdf(
    key: string,
    write: "copy" | "edit",
    eventId: string,
    cause?: unknown,
  ): Promise<void> {
    try {
      if (
        cause !== undefined &&
        !isDomainRefusal(cause) &&
        (await this.repo.holdsFile(key))
      )
        return;
      await this.storage.delete(key);
    } catch (err) {
      this.logger.warn(
        `program-PDF delete failed after a refused ${write} — orphan object left in storage: key=${key} eventId=${eventId} error=${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  /**
   * 007 EARS-25 — a save whose compare-and-set matched no row: the event is gone
   * (returns, the caller answers 404) or it moved after the caller's check. The
   * refusal that now holds is raised, the state's own one first.
   */
  private async refuseMissedSave(
    id: string,
    expectedVersion: number,
    assertState: (event: Event) => void,
  ): Promise<void> {
    const now = (await this.repo.findById(id))?.event;
    if (!now) return;
    assertState(now);
    throw new EventVersionConflictError(expectedVersion, now.version);
  }

  /**
   * Upload a program PDF under a fresh, event-scoped key and describe the stored
   * bytes. A new key per upload (title slug + a random id) means a replacement
   * (EARS-2) never overwrites the superseded object in place: the event points
   * at the new object only once the swap commits.
   */
  private async storeProgramPdf(
    slug: string,
    pdf: UploadedPdf,
  ): Promise<ProgramPdfUpload> {
    const key = `events/programs/${slug}/${randomUUID()}-${safeName(pdf.filename)}`;
    const stored = await this.storage.put({
      key,
      body: pdf.body,
      contentType: pdf.contentType,
    });
    return {
      storageKey: stored.key,
      mimeType: pdf.contentType,
      ...sizeAndChecksum(pdf.body),
    };
  }

  /**
   * The copied object as its own file row describes it. A source made from an
   * old key has no size and checksum (ADR-0016 design §2.21), so the copy is read.
   */
  private async describeCopy(
    source: ProgramPdf,
    storageKey: string,
  ): Promise<ProgramPdfUpload> {
    const { mimeType, sizeBytes, checksum } = source;
    if (sizeBytes !== null && checksum !== null)
      return { storageKey, mimeType, sizeBytes, checksum };
    const bytes = await this.storage.getBytes(storageKey);
    if (!bytes) throw new Error(`the copied object ${storageKey} is missing`);
    return { storageKey, mimeType, ...sizeAndChecksum(bytes) };
  }

  /**
   * EARS-2 — `UpdateEvent`: edit an event's authored fields at any **pre-hide**
   * state and, when a replacement `programPdf` rides the request, put it in the
   * place of the event's first programme file so the 004 public page serves the **current** file and
   * the superseded file is no longer served. The operator never has to unpublish
   * to correct a detail — an edit is not a state reversal (the lifecycle `state`
   * is untouched here; it moves only through the guarded transition commands,
   * EARS-7). An edit to a `hidden` event is refused with
   * {@link EventNotEditableError} (`isEventEditable`) — the aggregate
   * is untouched and no PDF is replaced. Only the fields present in `input` are
   * overwritten (an omitted key leaves that field; `venue: null` explicitly
   * clears it). The start is typed in the zone of the city in person and in МСК
   * otherwise, and a new zone keeps the typed hours ({@link editedStart}).
   *
   * **GC-on-supersede (#627).** The transaction that swaps the file enqueues the
   * retained cleanup job of the superseded object, so the object goes after the
   * commit, is retried until it is gone, and stays while another link holds it
   * (`EventsRepository.setFirstProgrammeFile`).
   *
   * **Start change (007 EARS-19).** A new start instant committed on a
   * `published` event is recorded as `event.rescheduled`, on a `live` / `ended`
   * one as `event.date_corrected`, in the edit's own transaction and attributed
   * to `actor` ({@link EventsRepository.updateEvent}); a `draft` or an unchanged
   * start records nothing.
   *
   * **Version (EARS-25).** The edit is applied only to `expectedVersion` (its
   * `If-Match`), else {@link EventVersionConflictError}; a state that does not
   * allow the edit is named first. Both are checked before the upload and again
   * by the compare-and-set of the write. A replacement PDF uploaded for a write
   * that then fails is deleted.
   *
   * @returns the updated `EventAdminDetail`, or `null` when the id does not exist.
   */
  async update(
    id: string,
    input: UpdateEventRequest,
    expectedVersion: number,
    pdf?: UploadedPdf,
    actor: string | null = null,
  ): Promise<EventAdminDetail | null> {
    const current = await this.repo.findById(id);
    if (!current) return null;

    // 014 EARS-23 — `origin` is absent from `UpdateEventRequestSchema` and from
    // the patch key set below, so no update path can reach the column: an
    // `origin` key on the body is dropped at the I/O boundary and never becomes
    // a patch field. The discriminator is set once at creation, full stop.
    assertEditable(current.event);
    assertVersion(current.event, expectedVersion);

    const patch: Partial<
      Pick<
        NewEvent,
        | "title"
        | "school"
        | "startsAt"
        | "durationMin"
        | "description"
        | "specialties"
        | "venue"
        | "settlementId"
        | "venueCity"
        | "venueTimeZone"
        | "recordingExpectedBy"
        | "kindId"
        | "participationFormat"
        | "audience"
        | "hideSignUpCount"
        | "showPresenceCount"
      >
    > = {};
    // 007 EARS-26, EARS-28 — the city this edit leaves, and the start with it.
    // The write is a compare-and-set on the version read here, so what these
    // rules compared is what the write replaces.
    const participationFormat =
      input.participationFormat ?? current.event.participationFormat;
    const city = await this.cityOf(input, participationFormat, current.event);
    Object.assign(patch, city);
    const startsAt = editedStart(input, current.event, {
      participationFormat,
      venueTimeZone: city.venueTimeZone,
    });
    if (startsAt !== undefined) patch.startsAt = startsAt;
    // 012 EARS-26 / EARS-29 — the repository re-checks the EFFECTIVE pair.
    if (input.kindId !== undefined) patch.kindId = input.kindId;
    if (input.participationFormat !== undefined)
      patch.participationFormat = input.participationFormat;
    if (input.audience !== undefined) patch.audience = input.audience;
    // 007 EARS-12 (#2913) — an omitted key leaves the option as it is.
    if (input.hideSignUpCount !== undefined)
      patch.hideSignUpCount = input.hideSignUpCount;
    // 007 EARS-13 (#2911) — the same: an omitted key leaves the setting.
    if (input.showPresenceCount !== undefined)
      patch.showPresenceCount = input.showPresenceCount;
    if (input.title !== undefined) patch.title = input.title;
    if (input.school !== undefined) patch.school = input.school;
    if (input.durationMin !== undefined) patch.durationMin = input.durationMin;
    if (input.description !== undefined) patch.description = input.description;
    if (input.specialties !== undefined) patch.specialties = input.specialties;
    // #2517 — `null` clears the venue, a string sets it, `undefined` leaves it;
    // a blank string means «no venue» (stored null).
    if (input.venue !== undefined) patch.venue = input.venue || null;
    // 014 EARS-1 (#1339) — the operator's recording-readiness date. `null` clears
    // the promise, a `YYYY-MM-DD` string sets it, `undefined` leaves it. Stored as
    // a `date`, so the value round-trips as the day the operator typed.
    if (input.recordingExpectedBy !== undefined)
      patch.recordingExpectedBy = input.recordingExpectedBy;
    const programPdf = pdf
      ? await this.storeProgramPdf(current.event.slug, pdf)
      : undefined;

    let updated: Awaited<ReturnType<EventsRepository["updateEvent"]>>;
    try {
      updated = await this.repo.updateEvent(
        id,
        patch,
        expectedVersion,
        actor,
        programPdf,
        input.specialtyLinks,
      );
      if (!updated)
        await this.refuseMissedSave(id, expectedVersion, assertEditable);
    } catch (err) {
      if (programPdf)
        await this.deleteUnusedPdf(programPdf.storageKey, "edit", id, err);
      throw err;
    }
    if (!updated) {
      if (programPdf)
        await this.deleteUnusedPdf(programPdf.storageKey, "edit", id);
      return null;
    }

    // 007 EARS-20 (#4430) — a committed reschedule sends its letter to the
    // registrants claimed in that transaction: after the commit above, off the
    // response path, never failing the edit. A date correction (`live` /
    // `ended`) and an unchanged start send nothing.
    if (updated.startChange?.kind === EVENT_RESCHEDULED_AUDIT_TYPE) {
      this.registrantNotices.rescheduled({
        event: updated.event,
        change: updated.startChange,
      });
    }

    // 006 EARS-19 (#2911) — a change of «Показывать зрителям число участников»
    // on a live event re-publishes the live count to the audience the new value
    // names, so turning it on reaches every open room at once rather than at a
    // viewer's next beat (turning it off: viewers drop the count at their next
    // heartbeat ack). Best-effort and fire-and-forget — the edit never waits on
    // or fails because of the realtime transport.
    if (
      input.showPresenceCount !== undefined &&
      input.showPresenceCount !== current.event.showPresenceCount &&
      updated.event.state === "live"
    ) {
      void this.presencePublisher.refresh(updated.event.id);
    }

    return this.toDetail(updated);
  }

  /** `EventAdminList` — all events regardless of state (`platform_admin`-only). */
  async list(query: EventAdminListQuery): Promise<{
    data: EventAdminListItem[];
    total: number;
    page: number;
    pageSize: number;
  }> {
    const { rows, total } = await this.repo.listAdminPage(query);
    // 014 EARS-25 (#1741) — the archive edge is offered only when the эфир has
    // something to archive, so a page resolves recordings for the rows that can
    // reach that edge at all (`legacy` + `hidden`) in ONE batched read, never
    // per row and never for the rows the answer cannot change.
    const archivable = rows.filter(
      (row) => row.origin === "legacy" && row.state === "hidden",
    );
    const projections =
      archivable.length > 0
        ? await this.recordingsProjection.resolveRecordingProjections(
            archivable.map((row) => row.id),
          )
        : undefined;
    // 012 EARS-26 — the page's kinds in ONE read.
    const kinds = await this.repo.findKinds(rows.map((row) => row.kindId));
    return {
      data: rows.map((row) =>
        this.toListItem(
          row,
          projections?.get(row.id)?.state !== undefined &&
            projections.get(row.id)!.state !== "preparing",
          kinds.get(row.kindId),
        ),
      ),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** `EventAdminDetail` — the full editable aggregate (or null when not found). */
  async detail(id: string): Promise<EventAdminDetail | null> {
    const found = await this.repo.findById(id);
    return found ? this.toDetail(found) : null;
  }

  /**
   * EARS-3 — `ConfigureStream`: record the event's stream config from an
   * **explicit** provider in the closed enum plus an embed
   * reference (the provider-scoped stream id, never a URL to be sniffed — the
   * enum is validated at the I/O boundary by `ConfigureStreamRequestSchema`, so
   * an unknown provider is a 400 and never reaches here, and no config is
   * recorded for it). Kinescope comes without a reference: the event's own `ready`
   * broadcast is taken, else `KinescopeBroadcastNotReadyError` (EARS-32). The write is an idempotent upsert (one config per event),
   * so correcting a wrong reference while `published` replaces the single row
   * with **no state reversal** (US-3). Configuring is refused
   * ({@link StreamNotConfigurableError}) where `isStreamConfigurable` says no; the
   * 006 room instantiates the
   * player from exactly this persisted config, switching on `provider` — never
   * inferring it from the URL string. The write applies only to
   * `expectedVersion` (its `If-Match`, EARS-25). On a `live` event the open rooms
   * are told after the commit (EARS-32, 006 EARS-25).
   *
   * @returns the updated `EventAdminDetail`, or `null` when the id does not exist.
   */
  async configureStream(
    id: string,
    input: ConfigureStreamRequest,
    expectedVersion: number,
  ): Promise<EventAdminDetail | null> {
    const current = await this.repo.findById(id);
    if (!current) return null;

    assertStreamConfigurable(current.event);
    assertVersion(current.event, expectedVersion);
    // A close or a cancellation after this read has raised the event's version, so
    // the write below cannot set a broadcast that is being finished.
    const stream =
      input.provider === "kinescope"
        ? await this.broadcasts.streamOf(id)
        : input;

    const updated = await this.repo.upsertStreamConfig(
      id,
      stream,
      expectedVersion,
    );
    if (!updated)
      await this.refuseMissedSave(
        id,
        expectedVersion,
        assertStreamConfigurable,
      );
    if (!updated) return null;
    if (updated.event.state === "live")
      void this.tellRoomOfStream(id, updated.streamVersion);
    return this.toDetail(updated);
  }

  /**
   * 006 EARS-25 — a hint, not the truth: the next beat of a room carries the
   * version too, so a failure is logged and nothing else.
   */
  private async tellRoomOfStream(
    eventId: string,
    streamVersion: number,
  ): Promise<void> {
    if (!this.channel.enabled) return;
    try {
      await this.channel.publishStreamChanged(eventId, streamVersion);
    } catch (err) {
      this.logger.warn(
        `stream version ${streamVersion} not sent to the room of event ${eventId}: ${String(err)}`,
      );
    }
  }

  /**
   * EARS-7 — the single closed-set lifecycle guard. Move the event `to` a new
   * state iff `current → to` is one of the four legal forward transitions
   * ({@link canTransition}); every invalid jump (skip-forward, backward, reopen
   * `hidden`, the `published → draft` unpublish the PRD names none, or a
   * self-transition) is refused with {@link InvalidTransitionError} — the state
   * is never mutated. Enforcement is server-side, from the same closed map the
   * read-side `validTransitions` derives, so the admin UI and the API cannot
   * disagree about what is legal.
   *
   * A move made here is audited exactly like the named command for the same
   * edge (publish / open / close / hide — EARS-4/5/6): the state change and one
   * terminal `audit_ledger` row keyed to the acting principal are written
   * atomically, so «every 007 lifecycle transition records its actor» holds for
   * this entry point too (049 EARS-7).
   *
   * @returns the updated `EventAdminDetail`, or `null` when the id does not exist.
   */
  async transition(
    id: string,
    to: EventLifecycleState,
    actorSub: string | null,
    expectedVersion?: number,
  ): Promise<EventAdminDetail | null> {
    const current = await this.repo.findById(id);
    if (!current) return null;

    const from = current.event.state as EventLifecycleState;
    // 014 EARS-25/27 (#1741) — a `legacy` эфир has exactly TWO commands and both
    // are NAMED routes: `ArchiveLegacyBroadcast` carries the published-recording
    // precondition (409 `EVENT_NOT_FINISHED`) and `event.archived_legacy`,
    // `HideLegacyBroadcast` carries `event.hidden_legacy`. This generic endpoint
    // carries none of their preconditions or audit ids, so letting it reach
    // either legacy edge would be precisely the
    // «set-any-state escape hatch» 014-design §3.1 rules out: an эфир archived
    // with no recording to show and no feature-010 row to read it back from.
    // Refused 409 `INVALID_TRANSITION` before the version check and any write,
    // and the refusal carries the REAL requested `to` from the body — this is
    // the one entry point whose target the caller chose (#1815 review NIT A).
    assertBroadcastCommandOrigin(current.event, from, to);
    // Still keyed by the event's OWN machine, so a platform event cannot be
    // jumped onto the legacy machine's states either.
    if (!canTransition(from, to, current.event.origin)) {
      throw new InvalidTransitionError(from, to);
    }
    const auditType: string | undefined =
      PLATFORM_TRANSITION_AUDIT_TYPE[to as PlatformTarget];
    if (!auditType) throw new InvalidTransitionError(from, to);
    assertVersion(current.event, expectedVersion);
    const end = this.endOfEvent(to, actorSub);

    const updated = await this.repo.updateStateWithAudit(
      id,
      to,
      {
        eventType: auditType,
        subjectId: actorSub,
        from,
      },
      end.fence,
      expectedVersion,
    );
    const outcome = await this.resolveWriteOutcome(
      id,
      updated,
      expectedVersion,
    );
    if (updated) await end.publish();
    return outcome;
  }

  /**
   * Disambiguate a repository write that touched no row. The CAS clause and the
   * existence clause both live in one `WHERE`, so zero rows means EITHER the
   * aggregate is gone (404) OR it moved under the caller (412) — a distinction
   * the repository deliberately does not make (it has no notion of either HTTP
   * answer). Re-reading here is what keeps «not found» from being reported for a
   * row that is merely at a newer version.
   */
  private async resolveWriteOutcome(
    id: string,
    updated: EventAggregate | null,
    expectedVersion: number | undefined,
  ): Promise<EventAdminDetail | null> {
    if (updated) return this.toDetail(updated);
    if (expectedVersion === undefined) return null;
    const still = await this.repo.findById(id);
    if (!still) return null;
    throw new EventVersionConflictError(expectedVersion, still.event.version);
  }

  /**
   * EARS-4 — `PublishEvent`: the `draft → published` transition, the single
   * visibility signal that makes the event publicly reachable on the 004 event
   * page + upcoming listing and opens 005 registration gating (one state write,
   * no boolean flag — EARS-9). Runs through the same EARS-7 closed-set guard as
   * every other transition ({@link canTransition}): publish is **refused unless
   * the event is in `draft`** — any non-draft origin raises
   * {@link InvalidTransitionError} and the state is left untouched. On success
   * the state change and exactly one terminal `audit_ledger` row are written
   * atomically ({@link EventsRepository.updateStateWithAudit}), keyed to the
   * acting principal (`actorSub`).
   *
   * @returns the updated `EventAdminDetail`, or `null` when the id does not exist.
   */
  async publish(
    id: string,
    actorSub: string | null,
    expectedVersion?: number,
  ): Promise<EventAdminDetail | null> {
    return this.namedTransition(
      id,
      "published",
      EVENT_PUBLISHED_AUDIT_TYPE,
      actorSub,
      assertBroadcastCommandOrigin,
      undefined,
      expectedVersion,
    );
  }

  /**
   * EARS-5 — `OpenRoom`: the `published → live` transition, the director's
   * air-day action that opens the 006 room (admission of registered doctors +
   * presence capture start) and flips 004's "live now" signal off the same
   * `EventLifecycleState` (no second flag — EARS-9). Runs through the same EARS-7
   * closed-set guard as every transition ({@link canTransition}): open is
   * **refused unless the event is in `published`** — any other origin raises
   * {@link InvalidTransitionError} and the state is left untouched. On success
   * the state change and exactly one terminal `audit_ledger` row are written
   * atomically ({@link EventsRepository.updateStateWithAudit}), keyed to the
   * acting principal (`actorSub`). 006's own admission/heartbeat/chat
   * logic consumes this `live` window — it is not this handler's concern.
   *
   * @returns the updated `EventAdminDetail`, or `null` when the id does not exist.
   */
  async openRoom(
    id: string,
    actorSub: string | null,
    expectedVersion?: number,
  ): Promise<EventAdminDetail | null> {
    return this.namedTransition(
      id,
      "live",
      EVENT_WENT_LIVE_AUDIT_TYPE,
      actorSub,
      assertBroadcastCommandOrigin,
      undefined,
      expectedVersion,
    );
  }

  /**
   * EARS-5 — `CloseRoom`: the `live → ended` transition, the director's action
   * that closes the 006 room (admission + heartbeat/chat acceptance stop) and
   * **bounds the presence window** (006 EARS-7), and flips 004 to the ended
   * state off the same `EventLifecycleState`. Runs through the same EARS-7
   * closed-set guard: close is **refused unless the event is in `live`** — any
   * other origin raises {@link InvalidTransitionError} with the state untouched.
   * On success the state change and exactly one terminal `audit_ledger` row are
   * written atomically, keyed to the acting principal.
   *
   * @returns the updated `EventAdminDetail`, or `null` when the id does not exist.
   */
  async closeRoom(
    id: string,
    actorSub: string | null,
    expectedVersion?: number,
  ): Promise<EventAdminDetail | null> {
    return this.namedTransition(
      id,
      "ended",
      EVENT_ENDED_AUDIT_TYPE,
      actorSub,
      // 014 EARS-23/27 (#1741) — no command-specific STATE precondition any more.
      // `live → ended` is once again the ONLY edge into `ended` on the platform
      // machine (the 014 EARS-18 `published → ended` fork is gone), so the
      // closed-set check in {@link namedTransition} refuses every other origin
      // state on its own. What remains is the machine guard every broadcast
      // command carries: `CloseRoom` belongs to 007 and never applies to a
      // `legacy` эфир.
      assertBroadcastCommandOrigin,
      undefined,
      expectedVersion,
    );
  }

  /**
   * EARS-6 — `HideEvent`: the `ended → hidden` transition, the operator's
   * **manual** post-broadcast action (LD-2 — no scheduler, no time-based
   * automation in wave 1 fires it). After it, the event **leaves all public
   * surfaces**: 004's upcoming listing drops it by state and its public event
   * page degrades to the hidden-notice body (004 EARS-5) — both consuming the
   * single `EventLifecycleState` this writes, never a second flag (EARS-9). Runs
   * through the same EARS-7 closed-set guard as every transition
   * ({@link canTransition}): hide is **refused unless the event is in
   * `ended`** — any other origin raises {@link InvalidTransitionError} with the
   * state left untouched and no audit row. On success the state change and
   * exactly one terminal `audit_ledger` row are written atomically
   * ({@link EventsRepository.updateStateWithAudit}), keyed to the acting
   * principal (`actorSub`). `hidden` is terminal (no reopen — EARS-7).
   *
   * @returns the updated `EventAdminDetail`, or `null` when the id does not exist.
   */
  async hide(
    id: string,
    actorSub: string | null,
    expectedVersion?: number,
  ): Promise<EventAdminDetail | null> {
    return this.namedTransition(
      id,
      "hidden",
      EVENT_HIDDEN_AUDIT_TYPE,
      actorSub,
      // 014 EARS-27 (#1741) — the closed set does NOT carry this one on its own:
      // `in_archive → hidden` is a legal LEGACY edge, so a legacy эфир sitting in
      // `in_archive` would answer 007's terminal `HideEvent` with 200 and stamp
      // {@link EVENT_HIDDEN_AUDIT_TYPE} on a REVERSIBLE hide — the exact ledger
      // ambiguity the two ids exist to prevent, running mirror to the hole
      // {@link assertLegacyCommandOrigin} closes.
      assertBroadcastCommandOrigin,
      undefined,
      expectedVersion,
    );
  }

  /**
   * 014 EARS-25 (#1741) — `ArchiveLegacyBroadcast` («Архивировать»): the legacy
   * machine's `hidden → in_archive` transition. From that instant the эфир is
   * listed in the public archive exactly like an `ended` platform broadcast with
   * a published recording (EARS-26) — the same card, the same «Прошедшие» tab,
   * the same post-live page.
   *
   * Two guards on top of the closed-set check, in this order:
   *
   * 1. the origin-keyed map itself. `hidden → in_archive` exists ONLY under
   *    `legacy`, so the same call on a `platform` event is refused with 409
   *    `INVALID_TRANSITION` and no mutation (EARS-27) — no guard of its own;
   * 2. the эфир must already carry a PUBLISHED, non-retired recording — the
   *    thing it exists to carry. Refused with 409 `EVENT_NOT_FINISHED`
   *    otherwise, the same code 014 §3 already uses for «this event is not in a
   *    state where a recording may be published», read from the other direction.
   *
   * @param fence the 012-design §6 idempotency completion, enlisted in the same
   * transaction as the state change and the audit row.
   * @returns the updated `EventAdminDetail`, or `null` when the id does not exist.
   */
  /**
   * 007 EARS-17 (#4427) — `CancelEvent`: the `draft → cancelled` /
   * `published → cancelled` move of a `platform` event, the terminal state of
   * an event that did not take place. Runs through the same closed-set guard
   * as every named command: refused with {@link InvalidTransitionError} (409
   * `INVALID_TRANSITION`, no mutation) from `live` / `ended` / `hidden` /
   * `cancelled` and on every `legacy` event (the broadcast-machine origin
   * guard). On success the state, the left state, the category and the
   * public text are written in one statement with one `event.cancelled` row
   * carrying `{ from, reason }` — the public text never enters the ledger.
   *
   * @param fence the 012-design §6 idempotency completion, enlisted in the same
   * transaction as the state change and the audit row.
   * @returns the updated `EventAdminDetail`, or `null` when the id does not exist.
   */
  async cancel(
    id: string,
    body: CancelEventRequest,
    actorSub: string | null,
    fence?: TransitionFence,
    expectedVersion?: number,
  ): Promise<EventAdminDetail | null> {
    return this.namedTransition(
      id,
      "cancelled",
      EVENT_CANCELLED_AUDIT_TYPE,
      actorSub,
      assertBroadcastCommandOrigin,
      fence,
      expectedVersion,
      undefined,
      (from) => ({
        // The closed set admits `cancelled` only from these two states, and the
        // guard has run before this is called.
        cancelledFrom: from as CancellationWrite["cancelledFrom"],
        cancellationReason: body.reason,
        cancellationPublicText: body.publicText ?? null,
      }),
    );
  }

  async archiveLegacy(
    id: string,
    actorSub: string | null,
    fence?: TransitionFence,
    expectedVersion?: number,
  ): Promise<EventAdminDetail | null> {
    return this.namedTransition(
      id,
      "in_archive",
      EVENT_ARCHIVED_LEGACY_AUDIT_TYPE,
      actorSub,
      assertLegacyCommandOrigin,
      fence,
      expectedVersion,
      // Resolved INSIDE the command rather than handed in by the caller: the
      // read model's `validTransitions` is a hint the operator's screen may have
      // been holding for a while, and the archive gate has to be decided against
      // the state of the recordings NOW, not against what the panel rendered.
      async (event) => {
        const projection =
          await this.recordingsProjection.resolveRecordingProjection(event.id);
        if (projection.state === "preparing") {
          throw new EventNotFinishedError(event.id);
        }
      },
    );
  }

  /**
   * 014 EARS-25 (#1741) — `HideLegacyBroadcast` («Скрыть»): the legacy machine's
   * `in_archive → hidden` transition. The эфир leaves every listing, tab and
   * count, and its direct link renders feature 004's notice — the same meaning
   * `hidden` carries on the broadcast machine.
   *
   * Unlike 007's terminal `ended → hidden`, this move is REVERSIBLE: the эфир
   * can be archived again, which is why it writes its own
   * {@link EVENT_HIDDEN_LEGACY_AUDIT_TYPE} row rather than reusing
   * {@link EVENT_HIDDEN_AUDIT_TYPE} — a ledger that used one id for both could
   * not tell a terminal hide from a temporary one. It has no precondition beyond
   * the origin-keyed closed set: `in_archive → hidden` exists only under
   * `legacy`, so the same call on a `platform` event is refused 409
   * `INVALID_TRANSITION` with no mutation.
   *
   * @returns the updated `EventAdminDetail`, or `null` when the id does not exist.
   */
  async hideLegacy(
    id: string,
    actorSub: string | null,
    fence?: TransitionFence,
    expectedVersion?: number,
  ): Promise<EventAdminDetail | null> {
    return this.namedTransition(
      id,
      "hidden",
      EVENT_HIDDEN_LEGACY_AUDIT_TYPE,
      actorSub,
      assertLegacyCommandOrigin,
      fence,
      expectedVersion,
    );
  }

  /**
   * 014 EARS-24 (#1741) — `CreateLegacyBroadcast`: the «Архивный эфир» creation
   * entry. One `legacy` event authored from a title, a held-at instant, a
   * duration and a recording, BORN `hidden` — it appears on no public
   * surface until an explicit `ArchiveLegacyBroadcast`.
   *
   * `origin` and `state` are server-assigned, never read off the body (the
   * `.strict()` schema refuses either key at the I/O boundary). The эфир
   * acquires NO room record, NO stream config and NO presence window — not
   * because this method omits them, but because nothing on the legacy machine
   * can ever create them: `ConfigureStream` is refused by
   * {@link assertBroadcastCommandOrigin} and `live` is unreachable in
   * `LIFECYCLE_TRANSITIONS.legacy`.
   *
   * The event and its recording land in ONE transaction. A two-call shape —
   * create, then attach — could leave an эфир with no recording, which is an
   * эфир that can never be archived and therefore an untracked seam (AGENTS.md
   * §6, F-22); the repository is what makes «an archival эфир always has
   * something to archive» a database fact rather than a client convention.
   *
   * The automated import of #1742 lands its events through THIS path (EARS-24),
   * which is why the input is one validated body rather than an argument list
   * shaped for the admin form.
   */
  async createLegacyBroadcast(
    input: LegacyBroadcastCreateBody,
  ): Promise<EventAdminDetail> {
    const slug = eventSlug(input.title);
    const aggregate = await this.repo.insertLegacyBroadcast(
      {
        slug,
        title: input.title,
        school: input.school,
        startsAt: mskLocalToInstant(input.heldAtMsk),
        durationMin: input.durationMin,
        description: input.description,
        specialties: input.specialties,
        origin: "legacy",
        state: "hidden",
        kindId: input.kindId,
        participationFormat: input.participationFormat,
        audience: input.audience,
      },
      {
        kind: input.recording.kind,
        provider: input.recording.provider,
        embedRef: input.recording.embedRef,
        posterRef: input.recording.posterRef ?? null,
        durationSec: input.recording.durationSec ?? null,
      },
      input.specialtyLinks,
    );
    return this.toDetail(aggregate);
  }

  /**
   * The shared body of every named, audited transition command (publish / open /
   * close / hide / archive-legacy / hide-legacy — EARS-4/5/6 + 014 EARS-25): load the
   * aggregate, run the EARS-7 closed-set guard
   * ({@link canTransition}) — refusing an invalid jump with
   * {@link InvalidTransitionError}, state untouched — then write the state change
   * and exactly one terminal `audit_ledger` row atomically. Keeps the named
   * commands a single source of truth for the guard + audit obligation.
   *
   * @param extraGuard a command-specific precondition run after the closed-set
   * guard and before any write; it throws to refuse, leaving the state untouched.
   * @param fence an optional writer enlisted in the transition's own transaction
   * (012-design §6 idempotency completion) — see {@link TransitionFence}.
   * @param expectedVersion #1593 — the `If-Match` validator. Checked LAST among
   * the guards ({@link assertVersion}) and re-asserted as a CAS clause on the
   * write, so a stale caller is refused with a 412 and never applies a command
   * decided against a read the aggregate has moved past.
   * @returns the updated `EventAdminDetail`, or `null` when the id does not exist.
   */
  private async namedTransition(
    id: string,
    to: EventLifecycleState,
    auditType: string,
    actorSub: string | null,
    extraGuard?: (
      event: Event,
      from: EventLifecycleState,
      to: EventLifecycleState,
    ) => void,
    fence?: TransitionFence,
    expectedVersion?: number,
    asyncGuard?: (event: Event, from: EventLifecycleState) => Promise<void>,
    cancellation?: (from: EventLifecycleState) => CancellationWrite,
  ): Promise<EventAdminDetail | null> {
    const current = await this.repo.findById(id);
    if (!current) return null;

    const from = current.event.state as EventLifecycleState;
    // 014 EARS-27: the map is keyed by ORIGIN, so a broadcast command on a
    // `legacy` event and a legacy command on a `platform` event are both absent
    // edges — refused here, before anything else is read or written.
    if (!canTransition(from, to, current.event.origin)) {
      throw new InvalidTransitionError(from, to);
    }
    // The command's OWN target is handed to the guard, so a wrong-machine
    // refusal reports the move that was actually asked for rather than a
    // self-transition placeholder (#1815 review NIT A).
    extraGuard?.(current.event, from, to);
    await asyncGuard?.(current.event, from);
    assertVersion(current.event, expectedVersion);
    const end = this.endOfEvent(to, actorSub);
    const cancelled = cancellation?.(from);

    const updated = await this.repo.updateStateWithAudit(
      id,
      to,
      {
        eventType: auditType,
        subjectId: actorSub,
        from,
        ...(cancelled
          ? { extra: { reason: cancelled.cancellationReason } }
          : {}),
      },
      // The fence is handed the SAME projection this method returns, so the
      // completion the record stores and the body the caller receives cannot
      // differ (012-design §6). The end-of-event facts run first, so the
      // idempotency completion stays the transaction's LAST write.
      fence || end.fence
        ? async (tx, row) => {
            await end.fence?.(tx, row);
            if (fence) await fence(tx, await this.toDetail(row));
          }
        : undefined,
      expectedVersion,
      cancelled,
    );
    const outcome = await this.resolveWriteOutcome(
      id,
      updated,
      expectedVersion,
    );
    if (updated) await end.publish();
    // 007 EARS-21 (#4431) — a committed `published → cancelled` move sends the
    // cancellation letter to the registrants claimed in that transaction:
    // after the commit above, off the response path (the sender never throws).
    if (updated?.cancelledRegistrants) {
      this.registrantNotices.cancelled({
        event: updated.event,
        registrants: updated.cancelledRegistrants,
      });
    }
    return outcome;
  }

  /**
   * 007 EARS-17 / EARS-18 — the cancellation an admin read carries: non-null
   * only on a `cancelled` event, with the replacement (EARS-23) resolved when
   * one is marked.
   */
  private async cancellationOf(
    e: Event,
  ): Promise<EventAdminCancellation | null> {
    if (e.state !== "cancelled" || !e.cancelledFrom || !e.cancellationReason)
      return null;
    const replacement = e.replacementEventId
      ? ((await this.repo.findById(e.replacementEventId))?.event ?? null)
      : null;
    return {
      from: e.cancelledFrom as EventAdminCancellation["from"],
      reason: e.cancellationReason,
      publicText: e.cancellationPublicText,
      replacement: replacement
        ? {
            id: replacement.id,
            title: replacement.title,
            startsAt: replacement.startsAt.toISOString(),
            participationFormat: replacement.participationFormat,
            venueTimeZone: replacement.venueTimeZone,
            state: replacement.state as EventLifecycleState,
          }
        : null,
    };
  }

  /**
   * 004 EARS-1 + EARS-6 — the public event-page projection resolved by slug or
   * id, under the non-public visibility policy (004 design §2). The reachability
   * gate is the {@link isPublicEventPageReachable} SSOT predicate (derived from the
   * publicly-renderable allow-list, not a `draft` denylist): a state outside that
   * allow-list has no public projection (returns null → the controller answers
   * 404, indistinguishable from an unknown id — a hidden `draft` leaks no oracle,
   * EARS-6). `published` / `live` / `ended` / `hidden` all return the
   * publish-safe {@link HostFreeEventPageView} (a hidden event resolves to a 200 body
   * labeled `hidden`, never a 404 — EARS-5). The projection is an ALLOW-LIST:
   * only publish-safe fields are read onto the body (EARS-10).
   */
  /**
   * 020 EARS-2 (#1765) — the result is the HOST-FREE half of the read: every
   * field that is a fact of the EVENT. The `links` half is resolved by the
   * calling host route through `around-event.resolver.ts`, because «is there a
   * school page to link to» is a fact of the storefront serving the request,
   * not of the event — and this service knows no host.
   */
  async publicEventPage(
    idOrSlug: string,
  ): Promise<HostFreeEventPageView | null> {
    const found = await this.repo.findByIdOrSlug(idOrSlug);
    if (!found) return null;
    const state = found.event.state as EventLifecycleState;
    // 004 EARS-20 — a `cancelled` event answers by the state it left: one
    // cancelled from `draft` is not-found exactly as a draft is (EARS-6).
    if (!isPublicEventPageReachable(publicPageGateOf(found.event))) return null;
    return this.toPublicPage(found, state);
  }

  /**
   * 020 EARS-17 (#4985) — the partners of one event for a SIGNED-IN caller, a
   * display label, the partner page (032 EARS-34) and the signed logo address
   * per publicly shown organisation behind an active link. Behind
   * the same reachability gate as {@link publicEventPage}: a draft and an
   * unknown key are both `null` (the controller's one 404).
   */
  async eventPartners(idOrSlug: string): Promise<EventPartners | null> {
    const found = await this.repo.findByIdOrSlug(idOrSlug);
    if (!found) return null;
    if (!isPublicEventPageReachable(publicPageGateOf(found.event))) return null;
    const rows = await this.repo.publicPartners(found.event.id);
    return {
      partners: await Promise.all(
        rows.map(async ({ logoKey, ...partner }) => ({
          ...partner,
          logoUrl: logoKey ? await this.storage.urlFor(logoKey) : null,
        })),
      ),
    };
  }

  /**
   * 004 EARS-20 (#4434) — the cancellation a public page carries: non-null
   * only on a `cancelled` event (the gate has already refused one cancelled
   * from `draft`). It projects the public text and, when one is marked, the
   * replacement's slug, title, start and format — only while the replacement is
   * `published`, `live` or `ended` (007 EARS-23); a draft copy, a hidden or
   * archived event and a cancelled one are never named. The
   * internal reason category and the left state are never read onto it
   * (EARS-10); the admin read keeps them ({@link cancellationOf}).
   */
  private async publicCancellationOf(
    e: Event,
  ): Promise<PublicEventCancellation | null> {
    if (e.state !== "cancelled") return null;
    const replacement = e.replacementEventId
      ? ((await this.repo.findById(e.replacementEventId))?.event ?? null)
      : null;
    return {
      publicText: e.cancellationPublicText,
      replacement:
        replacement &&
        isNamedCancellationReplacement(replacement.state as EventLifecycleState)
          ? {
              slug: replacement.slug,
              title: replacement.title,
              startsAt: replacement.startsAt.toISOString(),
              format: replacement.participationFormat,
              venueTimeZone: replacement.venueTimeZone,
            }
          : null,
    };
  }

  /**
   * 004 EARS-7 — the upcoming-broadcasts listing. Returns the thin
   * {@link UpcomingBroadcastCard} projection for every event still to come at
   * `now` (`stillToComeWhere`): `published`/`live` at or after the air-window
   * cutoff (`now − AIR_WINDOW_MS`), plus the event cancelled from `published`
   * (004 EARS-21) while its start is in the future, ordered
   * nearest air date first. An empty result is a valid `[]` (the portal renders
   * the empty-state, EARS-11). `now` is injectable for deterministic tests.
   */
  async listUpcoming(now: Date = new Date()): Promise<UpcomingBroadcastCard[]> {
    const rows = await this.repo.listUpcoming(now);
    return this.toUpcomingCards(rows);
  }

  /**
   * 014 EARS-11 public list used by the controlled `/webinars` tabs. Two paging
   * modes off one read (wave-2 entry gate §4.3 D2): the horizon (`from`, `to`)
   * of the one codec — the doctor feed's own bounded window and «Показать ещё»
   * resolution ({@link resolveEventHorizon}, {@link resolveEventHorizonBeyond}) — or
   * the keyset cursor, which stays for other callers. The schema refuses the
   * two together.
   *
   * A read that states neither a bound nor a cursor page (`cursor` / `limit`)
   * is the horizon read of the tense's DEFAULT extent — the bare `/webinars`
   * and `?tense=past` the shared feed sends (D2, row 32) — exactly as the
   * doctor feed resolves a read without bounds. Without it the bare read was a
   * 20-card cursor page with no next bound, and «Показать ещё» never appeared.
   */
  async listPublicEvents(
    query: PublicEventListingQuery,
    now: Date = new Date(),
  ): Promise<PublicEventListingPage> {
    // 014 EARS-12 — the facets narrow every read below, the tab counts too.
    const facets = academyFacetsOf(query);
    const counts = await this.repo.publicListingCounts(now, facets);

    const horizonRead =
      query.from !== undefined ||
      query.to !== undefined ||
      query.count !== undefined ||
      (query.cursor === undefined && query.limit === undefined);
    if (horizonRead) {
      // Wave-2 gate §4.3 D10 — one today per read, echoed on the horizon.
      const today = doctorEventsFeedDayOf(now);
      // The listing predicate, every facet applied — what the default
      // «Прошедшие» screen counts (LD-2) and «what lies beyond» is asked of.
      const listShownIn = (range: EventHorizonReach) =>
        this.repo.listListingShownIn(query.timeframe, now, range, facets);
      const requested = await resolveEventHorizonFromData(
        {
          tense: query.timeframe,
          from: query.from,
          to: query.to,
          count: query.count,
        },
        today,
        listShownIn,
      );
      const window = eventHorizonWindow(requested, query.timeframe, today);
      // Read from the moving edge, so the cap keeps the batch just asked for.
      const order = EVENT_HORIZON_READ_ORDER[query.timeframe];
      const read =
        query.timeframe === "past"
          ? await this.repo.listPast(
              EVENT_HORIZON_ROW_CAP + 1,
              null,
              window,
              order,
              facets,
            )
          : await this.repo.listUpcoming(
              now,
              EVENT_HORIZON_ROW_CAP + 1,
              null,
              window,
              order,
              facets,
            );
      // One response stays bounded; the extent it echoes is the one it holds.
      const bounded = boundEventHorizonRows(
        requested,
        query.timeframe,
        read.map((row) => ({ row, shownAt: row.shownAt })),
      );
      // «Будущие» counts exactly (019 LD-2): the latest events of the
      // extent's last day past its `count` wait for the next step.
      const shown = holdBackEventHorizonRows(bounded.rows, requested.heldBack);
      const rows = shown.map(({ row }) => row);
      // «Будущие» grows its `count`, «Прошедшие» widens `from` backward (rows
      // 30, 32); the remainder rides along — the one resolution both hosts
      // share.
      const beyond = await resolveEventHorizonBeyond(
        bounded.horizon,
        query.timeframe,
        listShownIn,
        { count: rows.length, heldBack: requested.heldBack },
        today,
      );
      // #1973 — an empty default window under matches beyond opens on the
      // first match: the same read over the bound «Показать ещё» would name.
      const reach = eventHorizonReachingFirstMatch(
        { tense: query.timeframe, from: query.from },
        rows.length,
        beyond,
      );
      if (reach !== null) {
        return this.listPublicEvents({ ...query, ...reach }, now);
      }
      return {
        data: await this.toListingCards(query.timeframe, rows),
        counts,
        total: rows.length + beyond.remaining,
        // 014 EARS-12 — the options the facet panel beside this page lists.
        facets: await this.repo.facetOptions(query.timeframe, now, facets),
        pagination: { hasMore: beyond.remaining > 0, nextCursor: null },
        horizon: {
          today,
          ...clampRequestedEdge(
            bounded.horizon,
            query.timeframe,
            shown,
            { from: query.from, to: query.to },
            beyond,
          ),
          ...beyond,
        },
      };
    }

    const after = decodeEventListingCursor(query.cursor);
    const limit = query.limit ?? PUBLIC_EVENT_LISTING_PAGE_SIZE;
    const rows =
      query.timeframe === "past"
        ? await this.repo.listPast(limit + 1, after, undefined, "desc", facets)
        : await this.repo.listUpcoming(
            now,
            limit + 1,
            after,
            undefined,
            "asc",
            facets,
          );
    const hasMore = rows.length > limit;
    const pageRows = rows.slice(0, limit);
    const next = hasMore ? pageRows.at(-1) : undefined;

    return {
      data: await this.toListingCards(query.timeframe, pageRows),
      counts,
      total: counts[query.timeframe],
      pagination: {
        hasMore,
        nextCursor: next
          ? encodeEventListingCursor({
              startsAt: next.startsAtCursor,
              id: next.event.id,
            })
          : null,
      },
    };
  }

  /** 050 EARS-10 — the applied facets without the values that name no public record. */
  knownFacets(facets: AcademyEventFacets): Promise<AcademyEventFacets> {
    return this.repo.knownFacets(facets);
  }

  /**
   * 031 EARS-3 / 032 EARS-30 — the broadcasts of one source, both audiences: the running and
   * the upcoming ones whole, `limit` past ones and the number of all of them.
   * The query plan is fixed (031-design «Query plan»): one batch builds the
   * cards of the three groups, another reads the recordings of the past ones.
   */
  async listBroadcastsOf(
    source: BroadcastSource,
    limit: number,
    now: Date = new Date(),
  ): Promise<ExpertBroadcasts> {
    const { live, upcoming, past, pastTotal } =
      await this.repo.listBroadcastsOf(source, now, {
        current: CURRENT_BROADCASTS_CAP,
        past: limit,
      });
    for (const [group, rows] of Object.entries({ live, upcoming })) {
      if (rows.length < CURRENT_BROADCASTS_CAP) continue;
      this.logger.warn(
        `${source.kind} ${source.id}: the ${group} broadcasts reached the cap of ${CURRENT_BROADCASTS_CAP}`,
      );
    }
    const rows = [...live, ...upcoming, ...past];
    const cards = await this.toUpcomingCards(rows);
    const audiences = new Map(
      rows.map(({ event }) => [event.id, event.audience]),
    );
    const withAudience = <Card extends { id: string }>(card: Card) => ({
      ...card,
      audience: audiences.get(card.id)!,
    });
    const pastFrom = live.length + upcoming.length;
    const pastCards = await this.toPastCards(cards.slice(pastFrom));
    return {
      live: cards.slice(0, live.length).map((card) => withAudience(card)),
      upcoming: cards
        .slice(live.length, pastFrom)
        .map((card) => withAudience(card)),
      past: {
        data: pastCards.map((card) => withAudience(card)),
        total: pastTotal,
      },
    };
  }

  /** 032 EARS-32 — the event numbers of the partners catalogue. */
  async organisationEventCounts(
    now: Date = new Date(),
  ): Promise<OrganisationEventCounts> {
    return { counts: await this.repo.countBroadcastsByOrganisation(now) };
  }

  /** One listing page → its cards; a past page carries each event's recording answer. */
  private async toListingCards(
    timeframe: PublicEventListingQuery["timeframe"],
    rows: ListedEvent[],
  ): Promise<PublicEventListingPage["data"]> {
    const cards = await this.toUpcomingCards(rows);
    return timeframe === "past" ? this.toPastCards(cards) : cards;
  }

  /** The cards of past events with each one's recording answer, read in one batch. */
  private async toPastCards(
    cards: UpcomingBroadcastCard[],
  ): Promise<PastBroadcastCard[]> {
    const recordings =
      await this.recordingsProjection.resolveRecordingProjections(
        cards.map((card) => card.id),
      );
    return cards.map((card): PastBroadcastCard => ({
      ...card,
      state: "ended",
      recording: recordings.get(card.id)!,
    }));
  }

  /**
   * Rows → {@link UpcomingBroadcastCard}s with every per-card lookup batched
   * for the whole page — never one query per card: the speakers (012 EARS-8,
   * the merged resolver's result mapped, not re-merged — 012-design §5.2), the
   * 012 kinds (wave-2 gate D3) and the colleagues' sign-up count (A2), the
   * same count the doctor card carries. An event whose «Скрыть число
   * записавшихся» option is on (019 EARS-19, #2913) is not counted at all and
   * serves `signUpCount: null` — the number never reaches the client.
   */
  private async toUpcomingCards(
    rows: ListedEvent[],
  ): Promise<UpcomingBroadcastCard[]> {
    const ids = rows.map((row) => row.event.id);
    const [speakers, kinds, signUps, specialties] = await Promise.all([
      this.speakerProjection.resolveMany(ids),
      this.repo.findKinds(rows.map((row) => row.event.kindId)),
      this.repo.countSignUps(
        rows
          .filter((row) => !row.event.hideSignUpCount)
          .map((row) => row.event.id),
      ),
      this.repo.specialtiesOfEvents(ids),
    ]);
    return rows.map((row) => {
      const kind = kinds.get(row.event.kindId);
      // `events.kind_id` is a NOT NULL FK, so a missing kind is a broken
      // invariant, never a card to render without its label.
      if (kind === undefined) {
        throw new Error(
          `event ${row.event.id} has no kind ${row.event.kindId}`,
        );
      }
      return this.toUpcomingCard(
        row,
        speakers.get(row.event.id) ?? [],
        kind,
        row.event.hideSignUpCount ? null : (signUps.get(row.event.id) ?? 0),
        publicSpecialtyNames(row.event, specialties.get(row.event.id) ?? []),
      );
    });
  }

  /**
   * 004 EARS-15 — the month-range read. Returns the thin
   * {@link MonthBroadcastEntry} projection for every publish-visible
   * (`published`/`live`/`ended`) event, plus the event cancelled from `published`
   * (004 EARS-21), whose shown date falls in the requested
   * month, in the order of the shown days — the month's already-past `ended`
   * events INCLUDED by design (§3). The МСК month boundaries are the single SSOT
   * {@link mskMonthRange} half-open `[start, end)` range; the caller (controller)
   * has already validated the `YYYY-MM` shape (a malformed month is a 400 before
   * this runs). An empty month is a valid `[]`.
   */
  async listMonthBroadcasts(
    month: string,
    facets: AcademyEventFacets = NO_ACADEMY_FACETS,
  ): Promise<MonthBroadcastEntry[]> {
    const { start, end } = mskMonthRange(month);
    const rows = await this.repo.listMonthBroadcasts(start, end, facets);
    return rows.map((e) => this.toMonthEntry(e));
  }

  /**
   * 004 EARS-16 — the month-picker counts. Returns exactly 12 rows
   * `{ month, count }` for the requested year, counting the publish-visible
   * (`published`/`live`/`ended`) events and the event cancelled from `published`
   * (004 EARS-21) grouped by МСК calendar month. The repo
   * returns only the months that have events; the zero months are filled here so
   * the picker always receives a dense 12-row response. The caller (controller)
   * has already validated the `YYYY` shape (a malformed year is a 400).
   */
  async monthlyEventCounts(
    year: string,
    facets: AcademyEventFacets = NO_ACADEMY_FACETS,
  ): Promise<MonthlyEventCount[]> {
    const { start, end } = mskYearRange(year);
    return denseMonthlyCounts(
      await this.repo.monthlyCounts(start, end, facets),
    );
  }

  private toMonthEntry(e: Event): MonthBroadcastEntry {
    return {
      id: e.id,
      slug: e.slug,
      title: e.title,
      school: e.school,
      startsAt: e.startsAt.toISOString(),
      participationFormat: e.participationFormat,
      ...venueOf(e),
      // The repo filters to published/live/ended and the event cancelled from
      // `published` (EARS-21), so the residual is the month entry subset
      // (draft/hidden have no month projection — EARS-15).
      state: e.state as MonthBroadcastEntryState,
    };
  }

  private toUpcomingCard(
    a: ListedEvent,
    merged: PublicEventPageSpeaker[],
    kind: EventKindProjection,
    signUpCount: number | null,
    specialties: string[],
  ): UpcomingBroadcastCard {
    const e = a.event;
    return {
      id: e.id,
      slug: e.slug,
      title: e.title,
      school: e.school,
      startsAt: e.startsAt.toISOString(),
      specialties,
      // Card speakers are name-only — no `regalia`/credentials cross onto the
      // listing (thinner than the event page, EARS-10). The ORDER and the
      // membership are the merged resolver's (012 EARS-8); only the projection
      // is thinner.
      speakers: merged.map((s) => ({ name: s.name })),
      // The repo filters to published/live and the event cancelled from
      // `published` (EARS-21), so the residual is the card subset.
      state: e.state as UpcomingBroadcastCardState,
      // Wave-2 gate D3 — the event's own kind and attendance mode.
      kind: { id: kind.id, slug: kind.slug, title: kind.title },
      format: e.participationFormat,
      ...venueOf(e),
      signUpCount,
    };
  }

  private async toPublicPage(
    a: EventAggregate,
    state: EventLifecycleState,
  ): Promise<HostFreeEventPageView> {
    const e = a.event;
    const page: HostFreeEventPageView = {
      id: e.id,
      slug: e.slug,
      title: e.title,
      school: e.school,
      startsAt: e.startsAt.toISOString(),
      durationMin: e.durationMin,
      // 020 EARS-4 (#1766): НМО and the Pul cost come from the ONE helper the
      // 019 doctor feed card reads too, so the card and the page a doctor opens
      // from it can never disagree about what an event credits or costs.
      ...eventEconomyFacts(),
      description: e.description,
      // 012 EARS-8: the merged legacy+expert union from the ONE canonical
      // resolver — byte-identical to `GET /v1/public/events/:key/speakers`.
      speakers: await this.speakerProjection.resolve(e.id),
      specialties: publicSpecialtyNames(e, a.specialtyLinks),
      // 020 EARS-17 (#4985): this body is one and the same for a guest and a
      // signed-in user, so it names no partner to anyone; the names are
      // `eventPartners`.
      // `draft` is excluded above, so the residual states are the public subset.
      state: state as PublicEventState,
      // 014 EARS-4: the recording answer comes from the ONE canonical resolver
      // that `listPublicEvents` already reads, never a page-local rule — so the
      // card and the page can never disagree about what is published. The
      // projection is SOURCE-FREE by construction (no provider, no embed ref):
      // the login gate of 014-design §5 is enforced in the payload itself, not
      // in a rendering decision. Always present — `preparing` is the honest
      // answer when nothing is published, never an omitted field.
      recording: await this.recordingsProjection.resolveRecordingProjection(
        e.id,
      ),
      // 020 EARS-1 (#1764): the attendance mode and the remaining offline seats
      // are facts of the EVENT, so they are read here once and are identical on
      // both storefront hosts — `seatsLeft: null` means «no seat limit», which
      // is a different answer from `0` («мест нет»).
      format: e.participationFormat,
      ...venueOf(e),
      seatsLeft: e.seatsLeft,
      // 020 EARS-3 (#1767): a fact of the event, so one answer for a guest and
      // a signed-in reader on both hosts — the 019 card's own count, split.
      signUps: await this.signUpProof(e),
      // Wave-3 gate H2 (row 43): «Смотрели N коллег» belongs to an ended эфир
      // only; an upcoming or live page carries none, and zero renders nothing.
      viewers: await this.viewersOf(e.id, state),
      // 004 EARS-20 (#4434): the category-free cancellation, `null` unless
      // the event is cancelled.
      cancellation: await this.publicCancellationOf(e),
    };
    // Omit (not null) the field when the event carries no program PDF (EARS-2).
    // Signed at read time — the bucket is private, an unsigned URL is dead (#842).
    if (a.programPdf) {
      page.programPdfUrl = await this.storage.urlFor(a.programPdf.storageKey);
    }
    return page;
  }

  /**
   * 020 EARS-3 (#1767) — the event page's {@link SignUpProof}. `total` is read
   * through the ONE `countSignUps` the 019 feed card and the Academy listing
   * card read, so the page and the card cannot disagree; the split is added on
   * top. A hidden count (007 EARS-12 / 019 EARS-19) is not read at all, and
   * zero colleagues is no proof — both are `null`, never a zero-shaped object.
   */
  private async signUpProof(e: Event): Promise<SignUpProof | null> {
    if (e.hideSignUpCount) return null;
    const total = (await this.repo.countSignUps([e.id])).get(e.id) ?? 0;
    if (total === 0) return null;
    return { total, ...(await this.repo.partitionSignUps(e.id)) };
  }

  /** Wave-3 gate H2 (row 43) — the viewers count of an ended event, else `null`. */
  private async viewersOf(
    eventId: string,
    state: EventLifecycleState,
  ): Promise<number | null> {
    if (state !== "ended") return null;
    const viewers = await this.repo.countViewers(eventId);
    return viewers > 0 ? viewers : null;
  }

  private async toDetail(a: EventAggregate): Promise<EventAdminDetail> {
    const e = a.event;
    return {
      id: e.id,
      slug: e.slug,
      title: e.title,
      school: e.school,
      startsAt: e.startsAt.toISOString(),
      durationMin: e.durationMin,
      description: e.description,
      specialties: e.specialties,
      specialtyLinks: a.specialtyLinks,
      venue: e.venue,
      ...venueOf(e),
      settlement: await this.settlementOf(e),
      programPdfRef: a.programPdf?.storageKey ?? null,
      programPdfUrl: a.programPdf
        ? await this.storage.urlFor(a.programPdf.storageKey)
        : null,
      streamConfig: a.streamConfig,
      state: e.state as EventLifecycleState,
      origin: e.origin,
      validTransitions: offeredTransitions(
        e,
        await this.hasPublishedRecording(e),
      ),
      recordingExpectedBy: e.recordingExpectedBy,
      ...kindFields(e, (await this.repo.findKinds([e.kindId])).get(e.kindId)),
      // 007 EARS-12 (#2913) — the option's own state; never the count itself.
      hideSignUpCount: e.hideSignUpCount,
      // 007 EARS-13 (#2911) — the setting's own state; never the count itself.
      showPresenceCount: e.showPresenceCount,
      // 007 EARS-17 (#4427) — the cancellation record, read-only (EARS-18).
      cancellation: await this.cancellationOf(e),
      // #1593 — the validator the `ETag` carries, on the body too so a client
      // holding a parsed detail can re-derive it without retaining a header.
      version: e.version,
      createdAt: e.createdAt.toISOString(),
      updatedAt: e.updatedAt.toISOString(),
    };
  }

  /**
   * 007 EARS-26 — the city a create or an edit leaves the event with. A zone
   * newer than the database's own zone data would fail every read that groups
   * by the shown day, so a new one is asked of the database first.
   */
  private async cityOf(
    input: CityInput,
    format: EventParticipationFormat,
    stored: Event | null,
  ): Promise<StoredCity> {
    const city = await resolveEventCity({
      city: input,
      format,
      stored,
      findSettlement: (id) => this.settlements.findForEvent(id),
    });
    const zone = city.venueTimeZone;
    if (
      zone !== null &&
      zone !== stored?.venueTimeZone &&
      !(await this.repo.knowsTimeZone(zone))
    ) {
      throw new EventClassificationError(
        "venueTimeZone",
        "the database does not know this zone",
        "unknown",
      );
    }
    return city;
  }

  /** 007 EARS-26 — the settlement the event was given, for the form; `null` without one. */
  private async settlementOf(
    e: Event,
  ): Promise<EventAdminDetail["settlement"]> {
    const found = e.settlementId
      ? await this.settlements.findForEvent(e.settlementId)
      : null;
    return found && { id: found.id, region: found.region, zones: found.zones };
  }

  private toListItem(
    e: Event,
    hasPublishedRecording: boolean,
    kind: EventKindProjection | undefined,
  ): EventAdminListItem {
    return {
      ...kindFields(e, kind),
      id: e.id,
      slug: e.slug,
      title: e.title,
      school: e.school,
      startsAt: e.startsAt.toISOString(),
      durationMin: e.durationMin,
      state: e.state as EventLifecycleState,
      origin: e.origin,
      validTransitions: offeredTransitions(e, hasPublishedRecording),
      ...venueOf(e),
    };
  }

  /**
   * 014 EARS-25 (#1741) — does this event carry a published, non-retired
   * recording right now? Only ever asked of a `legacy` эфир sitting in `hidden`,
   * because that is the ONLY state the `hidden → in_archive` edge is reachable
   * from (see {@link offeredTransitions}) — every other event answers `false`
   * without a query. `preparing` is the projection's «nothing published» answer.
   */
  private async hasPublishedRecording(e: Event): Promise<boolean> {
    if (e.origin !== "legacy" || e.state !== "hidden") return false;
    const projection =
      await this.recordingsProjection.resolveRecordingProjection(e.id);
    return projection.state !== "preparing";
  }
}

/** 007 EARS-26 — the event's own city and zone, as every projection carries them. */
function venueOf(e: Event): Pick<Event, "venueCity" | "venueTimeZone"> {
  return { venueCity: e.venueCity, venueTimeZone: e.venueTimeZone };
}

/**
 * 004 EARS-20 — the two columns the event-page gate reads off a row, typed
 * for {@link isPublicEventPageReachable}.
 */
function publicPageGateOf(e: Event): {
  state: EventLifecycleState;
  cancelledFrom: CancelledFrom | null;
} {
  return {
    state: e.state as EventLifecycleState,
    cancelledFrom: e.cancelledFrom as CancelledFrom | null,
  };
}
