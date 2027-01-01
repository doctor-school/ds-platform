import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import type {
  DrizzleHandle,
  Event,
  EventKind,
  NewEvent,
  NewEventRecording,
  StoredFile,
} from "@ds/db";
import {
  claimDirections,
  claimEventKinds,
  claimEvents,
  claimExperts,
  claimOrganisations,
  claimProjects,
  auditLedger,
  eventDirections,
  eventExperts,
  eventKinds,
  eventOrganisations,
  eventProgrammeFiles,
  eventProjects,
  eventRecordings,
  eventRoleGrants,
  events,
  files,
  FIRST_PROGRAMME_FILE_POSITION,
  organisations,
  registrations,
  streamConfig,
} from "@ds/db";
import { withRequestAuditContext } from "../audit/audit-context.tx.js";
import { assertEventClassification } from "./event-classification.js";
import {
  type AcademyEventFacets,
  type EventAudience,
  type EventAdminListQuery,
  type EventSpecialtyLink,
  type EventSpecialtyLinksInput,
  type EventZoneFacts,
  MONTH_BROADCAST_STATES,
  MOSCOW_TIME_ZONE,
  mskClosingInstantAfterLastDay,
  mskDayStartInstant,
  PAST_BROADCAST_STATES,
  type PublicEventFacetOptions,
  type PublicPartner,
  shownTimeZoneOf,
  type StreamConfig,
} from "@ds/schemas";
import {
  and,
  asc,
  count,
  desc,
  eq,
  ilike,
  inArray,
  ne,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { DRIZZLE_DB } from "../database/database.tokens.js";
import { FilesService, type StoredUpload } from "../files/index.js";
import { MediaCleanupService } from "../taxonomy/media/media-cleanup.service.js";
import {
  readEventSpecialties,
  replaceEventSpecialties,
  assertSpecialtyFieldsFitAudience,
} from "./event-specialties.js";
import {
  eventIsTargeted,
  type EventTargeting,
  reachesNoEvent,
} from "./event-targeting.js";
import { listedStateWhere } from "./listed-cancelled.js";
import {
  shownBefore,
  shownFrom,
  shownOrder,
  shownStartsAt,
} from "./event-shown-time.js";
import { stillToComeWhere } from "./still-to-come.js";
import {
  activeEventOrganisationLink,
  eventIdsOfOrganisation,
} from "../taxonomy/organisation-links.js";
import {
  organisationHasPublicPage,
  organisationPageSlug,
  organisationPubliclyDisplayed,
  publicOrganisationColumns,
} from "../taxonomy/organisation-public-display.js";
import { countEventSignUps, partitionEventSignUps } from "./event-sign-ups.js";
import { countEventViewers } from "./event-viewers.js";
import { eventStartsInRange } from "./event-horizon-where.js";
import {
  academyFacetClauses,
  academyFacetOptions,
  knownAcademyFacets,
  NO_ACADEMY_FACETS,
} from "./academy-facets.js";
import {
  afterEventCursor,
  beforeEventCursor,
  eventCursorInstant,
} from "../taxonomy/public-event-cursor.js";

/**
 * The terminal `audit_ledger` row a named lifecycle transition appends (EARS-4;
 * ADR-0003 §6). `eventType` is the canonical domain event id (e.g.
 * `event.published`); `subjectId` is the acting `platform_admin` Zitadel `sub`
 * (or `null` when unavailable). The `from`/`to` states + the aggregate id land
 * in `metadata` — no PD is ever stored (ADR-0001 §7, ADR-0003 §6).
 */
export interface TransitionAudit {
  eventType: string;
  subjectId: string | null;
  from: Event["state"];
  /**
   * Command-specific, PD-free facts the row carries beside `from`/`to` — e.g.
   * 007 EARS-17's cancellation `reason`. Never free text an operator typed.
   */
  extra?: Record<string, string>;
}

/**
 * 007 EARS-17 (#4427) — the cancellation columns `CancelEvent` writes in the
 * same statement as `state = 'cancelled'` (the table CHECKs require them to
 * travel together).
 */
export interface CancellationWrite {
  cancelledFrom: "draft" | "published";
  cancellationReason: NonNullable<Event["cancellationReason"]>;
  cancellationPublicText: string | null;
}

/**
 * 007 EARS-21 — the active registrations (feature 005) on an event a
 * `published → cancelled` move committed, read in that transaction after the
 * state write locked the row: the cancellation letter's recipients.
 */
export type CancelledRegistrants = Array<{
  registrationId: string;
  userId: string;
}>;

/** 007 EARS-22 — the `audit_ledger` type `CopyEvent` appends on the copy. */
export const EVENT_COPIED_AUDIT_TYPE = "event.copied";

/** 007 EARS-23 — the `audit_ledger` type a replacement copy appends on the cancelled source. */
export const EVENT_REPLACEMENT_MARKED_AUDIT_TYPE = "event.replacement_marked";

/**
 * 007 EARS-23 — a replacement copy's compare-and-set on the source matched no
 * row: the source moved past the caller's `If-Match` (or left `cancelled`)
 * between the service's read and the write. Thrown inside the copy's
 * transaction, so the copy, its links and both audit rows roll back with it;
 * the service re-reads the source to answer 409 or 412.
 */
export class EventReplacementSourceMovedError extends Error {
  constructor(readonly sourceId: string) {
    super(`replacement source ${sourceId} moved since it was read`);
    this.name = "EventReplacementSourceMovedError";
  }
}

/**
 * 007 EARS-19 — the `audit_ledger` types a committed start change appends in
 * the `UpdateEvent` transaction: a `published` event is rescheduled (its
 * registrants get the EARS-20 letter), a `live` / `ended` one has its date
 * corrected (no letter). Distinct from `event.cancelled`, so reschedules and
 * cancellations are counted apart.
 */
export const EVENT_RESCHEDULED_AUDIT_TYPE = "event.rescheduled";
export const EVENT_DATE_CORRECTED_AUDIT_TYPE = "event.date_corrected";

/** The SQLSTATE of `AT TIME ZONE` with a name Postgres does not know. */
const INVALID_PARAMETER_VALUE = "22023";

/** One public partner before its logo address is signed (020 EARS-17). */
export type PublicPartnerRow = Omit<PublicPartner, "logoUrl"> & {
  logoKey: string | null;
};

/**
 * 007 EARS-19 — a start change `UpdateEvent` committed and recorded: which
 * audit type it wrote and the previous / new instant. `null` on the aggregate
 * when the start did not change value or the state records none (`draft`).
 */
export interface EventStartChange {
  kind:
    | typeof EVENT_RESCHEDULED_AUDIT_TYPE
    | typeof EVENT_DATE_CORRECTED_AUDIT_TYPE;
  from: Date;
  to: Date;
  /** 007 EARS-28 — what decides the zone each of the two is shown in. */
  fromZone: EventZoneFacts;
  toZone: EventZoneFacts;
  /** 007 EARS-28 — the letter names the two cities when they differ. */
  fromCity: string | null;
  toCity: string | null;
  /**
   * 007 EARS-20 — the active registrations (feature 005) on the event at the
   * commit, read under the same row lock: the reschedule letter's recipients.
   * Empty for `event.date_corrected` — a correction sends no letter.
   */
  registrants: Array<{ registrationId: string; userId: string }>;
}

/** The zones of a start change for its audit row: both, and only when they differ. */
function changedZones(
  change: EventStartChange,
): { fromZone: string; toZone: string } | undefined {
  const fromZone = shownTimeZoneOf(change.fromZone, MOSCOW_TIME_ZONE);
  const toZone = shownTimeZoneOf(change.toZone, MOSCOW_TIME_ZONE);
  return fromZone === toZone ? undefined : { fromZone, toZone };
}

/** The start-change audit type per lifecycle state; an absent state records none. */
const START_CHANGE_AUDIT_TYPE: Partial<
  Record<Event["state"], EventStartChange["kind"]>
> = {
  published: EVENT_RESCHEDULED_AUDIT_TYPE,
  live: EVENT_DATE_CORRECTED_AUDIT_TYPE,
  ended: EVENT_DATE_CORRECTED_AUDIT_TYPE,
};

/**
 * 007 EARS-22 — the event-scoped roles a copy carries over: those that may bind
 * more than one event. `event-registrar` is excluded — one registrar works
 * exactly one congress (044 EARS-38, `event_role_grants_registrar_user_uniq`).
 */
const MULTI_EVENT_SCOPED_ROLES = ["congress-program-committee"] as const;

/** Canonical UUID v-agnostic shape — used to decide whether `:idOrSlug` can match the uuid `id` column. */
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Db = DrizzleHandle["db"];
/** The drizzle transaction handle a repository write runs inside. */
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/**
 * #1278 (ADR-0003 design §3.6 rule 3) — every default read is the ACTIVE
 * projection. Retired rows stay in the table forever (a de-configured stream, a
 * retired event are historical facts), so the product read paths have to say so
 * explicitly.
 *
 * The predicate is `record_status = 'active'` and NOT the equivalent
 * `deleted_at IS NULL`, and the partial indexes (`events_active_starts_at_idx`,
 * …) are built on the SAME expression on purpose: Postgres proves a partial
 * index applicable from the query own restriction clauses alone and will not
 * derive one predicate from the other through the
 * `retired ⇔ deleted_at IS NOT NULL` CHECK. Writing the two sides differently
 * silently costs every one of these reads its index.
 */
const activeStreamOf = (eventId: string) =>
  and(
    eq(streamConfig.eventId, eventId),
    eq(streamConfig.recordStatus, "active"),
  );

/**
 * Write the one stream of an event and answer its new version. The caller holds the
 * event's row: every stream change locks it first.
 *
 * #1278 (§3.6 rule 2): because the PK is the event id there is exactly one
 * retained config row per event, so re-configuring a stream that was retired is
 * the explicit RESTORE of that same row — `record_status` back to `active` with
 * `deleted_at` cleared — never a second row and never a delete-then-insert.
 *
 * 006 EARS-25 — the version starts at 1, so that the first stream of a `live`
 * event is newer than the `0` its open rooms know.
 */
export async function writeStream(
  tx: Tx,
  eventId: string,
  { provider, embedRef }: StreamConfig,
): Promise<number> {
  const [written] = await tx
    .insert(streamConfig)
    .values({ eventId, provider, embedRef, version: 1 })
    .onConflictDoUpdate({
      target: streamConfig.eventId,
      set: {
        provider,
        embedRef,
        version: sql`${streamConfig.version} + 1`,
        recordStatus: "active",
        deletedAt: null,
      },
    })
    .returning({ version: streamConfig.version });
  return written!.version;
}

/**
 * The event is not removed (#1278). Exported so every public read that counts
 * events — 030's scale line and since-year included — spells the same
 * index-matching predicate.
 */
export const ACTIVE_EVENT = eq(events.recordStatus, "active");

/** 031 EARS-3 — the three groups of a person's or an organisation's broadcasts. */
function broadcastGroups(now: Date) {
  return {
    live: and(ACTIVE_EVENT, eq(events.state, "live"))!,
    upcoming: and(
      ACTIVE_EVENT,
      ...stillToComeWhere(now),
      ne(events.state, "live"),
    )!,
    past: and(ACTIVE_EVENT, listedStateWhere(PAST_BROADCAST_STATES))!,
  };
}

/** The event stands in one of those groups. */
export function inBroadcastGroup(now: Date): SQL {
  const { live, upcoming, past } = broadcastGroups(now);
  return or(live, upcoming, past)!;
}

/** Whose broadcasts are read: a person's (031 EARS-3) or an organisation's (032 EARS-30). */
export interface BroadcastSource {
  kind: "expert" | "organisation";
  id: string;
}

/**
 * 004 «Amendment — 2026-10-01» / 012 LD-12, EARS-29 — the Academy listing, its
 * month view and its counts read ONLY `audience = experts` events, server-side;
 * a `doctors` event belongs to the doctor storefront and is never sent here.
 * The public event page (by slug/id) is unchanged and not audience-scoped.
 */
const ACADEMY_AUDIENCE = eq(events.audience, "experts");

/**
 * Half-open МСК-day horizon `[fromInstant, toInstant)` of a listing read
 * (wave-2 gate §4.3 D2); `fromInstant: null` = no older bound (the «Прошедшие»
 * archive has no age floor).
 */
export interface EventListingWindow {
  fromInstant: Date | null;
  toInstant: Date;
  /** The window holds today: every current эфир is in it ({@link eventStartsInRange}). */
  running: boolean;
}

type ListingTense =
  { timeframe: "upcoming"; now: Date } | { timeframe: "past" };

/** The tense of a listing read taken at `now` — only «Будущие» reads the clock. */
function listingTense(timeframe: "upcoming" | "past", now: Date): ListingTense {
  return timeframe === "upcoming" ? { timeframe, now } : { timeframe };
}

/**
 * The ONE selection predicate of the Academy listing tabs — shared by the
 * pages, their counts and the «Показать ещё» probe, so a widening can only be
 * offered for events the very same predicate would then list (#1803).
 * «Будущие»: what is still to come at `now` ({@link stillToComeWhere}) —
 * `published`/`live` at or after the air-window cutoff, and the event cancelled
 * from `published` (004 EARS-21) only while its start is in the future;
 * «Прошедшие»: the {@link PAST_BROADCAST_STATES} set, read at no instant. A `window` (the horizon)
 * narrows either by start instant; `facets` (014 EARS-12, built by
 * {@link academyFacetClauses}) narrow it by the Academy facets.
 */
function listingWhere(
  tense: ListingTense,
  window?: EventListingWindow,
  facets: SQL[] = [],
): SQL[] {
  const where: SQL[] = [
    ...facets,
    ACTIVE_EVENT,
    ACADEMY_AUDIENCE,
    // 004 EARS-21 — «Будущие» also keeps an event cancelled from `published` in
    // its slot while its start is in the future; «Прошедшие» never lists it.
    ...(tense.timeframe === "upcoming"
      ? stillToComeWhere(tense.now)
      : [listedStateWhere(PAST_BROADCAST_STATES)]),
  ];
  if (window !== undefined) {
    const now = tense.timeframe === "upcoming" ? tense.now : null;
    where.push(...eventStartsInRange(window, now));
  }
  return where;
}

/**
 * A horizon page is grouped by day, so it reads in the order of the days
 * ({@link shownOrder}). A keyset page has no days: it stays on the
 * `(starts_at, id)` tuple its cursor carries.
 */
function listingOrder(
  order: "asc" | "desc",
  window: EventListingWindow | undefined,
): SQL[] {
  if (window !== undefined) return shownOrder(order);
  const direction = order === "asc" ? asc : desc;
  return [direction(events.startsAt), direction(events.id)];
}

/** One running эфир of the shared live resolution (019 EARS-6, wave-2 gate D5). */
export interface LiveEventRow {
  id: string;
  slug: string;
  title: string;
  school: string;
  startsAt: Date;
  participationFormat: Event["participationFormat"];
  venueTimeZone: string | null;
  durationMin: number;
  /** 019 EARS-30 / 006 EARS-19 — «Показывать зрителям число участников». */
  showPresenceCount: boolean;
}

/**
 * 012 EARS-26 — read the kind an edit leaves unchanged `FOR SHARE` inside the
 * write transaction: a concurrent retire / narrowing of the kind waits for this
 * write (or this write waits for it), so the classification check cannot be
 * raced. A write that gives an event its kind takes {@link claimKind} instead.
 */
async function lockKind(tx: Tx, kindId: string): Promise<EventKind | null> {
  const [kind] = await tx
    .select()
    .from(eventKinds)
    .where(eq(eventKinds.id, kindId))
    .for("share");
  return kind ?? null;
}

/**
 * 012 EARS-13 (#4734) — the kind an event is being given, claimed: a retire of
 * the kind being confirmed meanwhile is refused as stale instead of missing the
 * event (`link-parent-claim.ts`). An edit also claims the kind the event leaves,
 * whose incident set loses it. Claims of one kind queue until commit, so a write
 * that keeps the kind stays on {@link lockKind}.
 */
async function claimKind(
  tx: Tx,
  kindId: string,
  leavingKindId?: string,
): Promise<EventKind | null> {
  const claimed = await claimEventKinds(
    tx,
    leavingKindId === undefined ? [kindId] : [kindId, leavingKindId],
  );
  // A uuid the caller typed in upper case names the same row.
  return claimed.find((kind) => kind.id === kindId.toLowerCase()) ?? null;
}

/** The kind fields an admin event read projects (`kind`). */
export type EventKindProjection = Pick<EventKind, "id" | "slug" | "title">;

/**
 * One event aggregate with its (optional) stream config.
 *
 * 012 EARS-24 (#1607) — it carries NO speaker list any more. Speakers are
 * `event_experts` links resolved by the one canonical projection
 * (`SpeakerProjectionService`); the free-text speaker list left the contract
 * with the cutover release, so an aggregate that still carried it would be a
 * second, disagreeing source of the same public fact.
 */
export interface EventAggregate {
  event: Event;
  /** The `{ provider, embedRef }` the 006 room consumes (EARS-3); `null` until configured. */
  streamConfig: StreamConfig | null;
  /** The event's first programme file (ADR-0016 design §2.18). */
  programPdf: ProgramPdf | null;
  /** The event's active specialties, in the editor's order (#2612). */
  specialtyLinks: EventSpecialtyLink[];
}

/** The event row a listing card is built from; the page batches the rest. */
export type ListedEvent = Pick<EventAggregate, "event">;

/** An uploaded programme PDF as the write commands receive it. */
export type ProgramPdfUpload = Omit<StoredUpload, "kind">;

export type ProgramPdf = Pick<
  StoredFile,
  "storageKey" | "mimeType" | "sizeBytes" | "checksum"
>;

async function specialtiesOf(
  db: Db | Tx,
  eventId: string,
): Promise<EventSpecialtyLink[]> {
  return (await readEventSpecialties(db, [eventId])).get(eventId) ?? [];
}

/** The specialties of an event this transaction has just inserted. */
async function writeSpecialties(
  tx: Tx,
  event: Event,
  links: EventSpecialtyLinksInput,
): Promise<void> {
  assertSpecialtyFieldsFitAudience(event.audience, {
    text: event.specialties,
    links,
  });
  if (links.length > 0) await replaceEventSpecialties(tx, event.id, links);
}

/** The first programme file of an event, for a read inside or outside a transaction. */
async function firstProgrammeFile(
  db: Db | Tx,
  eventId: string,
): Promise<ProgramPdf | null> {
  const [file] = await db
    .select({
      storageKey: files.storageKey,
      mimeType: files.mimeType,
      sizeBytes: files.sizeBytes,
      checksum: files.checksum,
    })
    .from(eventProgrammeFiles)
    .innerJoin(files, eq(files.id, eventProgrammeFiles.fileId))
    .where(eq(eventProgrammeFiles.eventId, eventId))
    .orderBy(asc(eventProgrammeFiles.position))
    .limit(1);
  return file ?? null;
}

/**
 * The `(starts_at, id)` keyset position of a public-listing row. `startsAt` is
 * the TEXT rendering `eventCursorInstant` emits — microsecond-exact — never a
 * JavaScript `Date`, which would truncate the instant to milliseconds and make
 * the cutoff strictly less than the row that issued it (`public-event-cursor.ts`).
 */
export type EventListingCursor = { startsAt: string; id: string };

/** One listing aggregate plus the exact cursor token of its position. */
export type EventListingRow = {
  event: Event;
  startsAtCursor: string;
  /** What places the event on a day of the horizon ({@link shownStartsAt}). */
  shownAt: Date;
};

/**
 * Drizzle data access for the 007 event aggregate (design §3). Every write is
 * one transaction, so a partial aggregate is never persisted.
 */
@Injectable()
export class EventsRepository {
  constructor(
    @Inject(DRIZZLE_DB) private readonly db: Db,
    @Inject(FilesService) private readonly files: FilesService,
    @Inject(MediaCleanupService) private readonly cleanup: MediaCleanupService,
  ) {}

  /**
   * Make an uploaded PDF the event's FIRST programme file: a replacement takes
   * the place of the first link, and the event's other files stay. The caller
   * holds the event row, so two uploads of one event queue. The title goes with
   * the file it named. The replaced object goes through the retained cleanup job,
   * and only when no link holds its file any more.
   */
  private async setFirstProgrammeFile(
    tx: Tx,
    eventId: string,
    upload: ProgramPdfUpload,
  ): Promise<void> {
    const fileId = await this.files.store(tx, {
      ...upload,
      kind: "programme_file",
    });
    const [first] = await tx
      .select({
        id: eventProgrammeFiles.id,
        fileId: eventProgrammeFiles.fileId,
      })
      .from(eventProgrammeFiles)
      .where(eq(eventProgrammeFiles.eventId, eventId))
      .orderBy(asc(eventProgrammeFiles.position))
      .limit(1);
    if (!first) {
      await tx.insert(eventProgrammeFiles).values({
        eventId,
        fileId,
        position: FIRST_PROGRAMME_FILE_POSITION,
      });
      return;
    }
    await tx
      .update(eventProgrammeFiles)
      .set({ fileId, title: null, updatedAt: new Date() })
      .where(eq(eventProgrammeFiles.id, first.id));
    const freedKey = await this.files.release(tx, first.fileId, fileId);
    if (freedKey) {
      await this.cleanup.enqueue(tx, {
        cleanupKind: "replace",
        entityKind: "event",
        entityId: eventId,
        slot: "file",
        objectKey: freedKey,
      });
    }
  }

  /**
   * ADR-0016 design §2.17 (#4609) — the public partners of one event: the
   * titles of the organisations its ACTIVE `event_organisations` links
   * name, through the ONE 032 display predicate (published, not retired, name
   * shown), so a name-hidden organisation contributes nothing. The primary
   * first, then by title, each with its partner page (032 EARS-34) and the key of
   * a logo that may be shown (032 EARS-5). Only the
   * signed-in read serves them (020 EARS-17, #4985); the public event read
   * names no partner.
   */
  publicPartners(eventId: string): Promise<PublicPartnerRow[]> {
    return this.db
      .select({
        label: organisations.title,
        slug: organisationPageSlug,
        logoKey: publicOrganisationColumns.logoKey,
      })
      .from(eventOrganisations)
      .innerJoin(
        organisations,
        eq(organisations.id, eventOrganisations.organisationId),
      )
      .where(
        and(
          eq(eventOrganisations.eventId, eventId),
          eq(eventOrganisations.status, "active"),
          organisationPubliclyDisplayed,
        ),
      )
      .orderBy(
        desc(eventOrganisations.isPrimary),
        asc(organisations.title),
        asc(eventOrganisations.id),
      );
  }

  /** Is this stored object recorded as a file, i.e. did its write commit? */
  async holdsFile(storageKey: string): Promise<boolean> {
    const [row] = await this.db
      .select({ id: files.id })
      .from(files)
      .where(eq(files.storageKey, storageKey))
      .limit(1);
    return row !== undefined;
  }

  /** 050 EARS-10 — {@link knownAcademyFacets}. */
  knownFacets(facets: AcademyEventFacets): Promise<AcademyEventFacets> {
    return knownAcademyFacets(this.db, facets);
  }

  /** 014 EARS-12 — the applied Academy facets as `events` predicates. */
  private facetWhere(facets: AcademyEventFacets): SQL[] {
    return academyFacetClauses(this.db, facets);
  }

  /**
   * 014 EARS-12 — the facet options of one listing tense: the tense's
   * listing-eligible events (no horizon, no facet) as the base, each option
   * counted under the other facets' selections ({@link academyFacetOptions}).
   */
  facetOptions(
    timeframe: "upcoming" | "past",
    now: Date,
    facets: AcademyEventFacets,
  ): Promise<PublicEventFacetOptions> {
    return academyFacetOptions(
      this.db,
      listingWhere(listingTense(timeframe, now)),
      facets,
    );
  }

  /** 012 EARS-26 — the kinds of a page of events, in ONE read (retired kinds included). */
  async findKinds(
    ids: readonly string[],
  ): Promise<Map<string, EventKindProjection>> {
    if (ids.length === 0) return new Map();
    const rows = await this.db
      .select({
        id: eventKinds.id,
        slug: eventKinds.slug,
        title: eventKinds.title,
      })
      .from(eventKinds)
      .where(inArray(eventKinds.id, [...new Set(ids)]));
    return new Map(rows.map((row) => [row.id, row]));
  }

  /** Wave-2 entry gate §4.2 (A2) — the colleagues' sign-up count of a page of events, in ONE read. */
  countSignUps(ids: readonly string[]): Promise<Map<string, number>> {
    return countEventSignUps(this.db, ids);
  }

  /** 020 EARS-3 (#1767) — the same/adjacent specialty split of ONE event's colleague sign-ups. */
  partitionSignUps(
    eventId: string,
  ): Promise<{ sameSpecialty: number; adjacentSpecialties: number }> {
    return partitionEventSignUps(this.db, eventId);
  }

  /** Wave-3 gate H2 (row 43) — the distinct participants who were in the room of ONE event. */
  countViewers(eventId: string): Promise<number> {
    return countEventViewers(this.db, eventId);
  }

  async insert(
    event: NewEvent,
    programPdf?: ProgramPdfUpload,
    specialtyLinks: EventSpecialtyLinksInput = [],
  ): Promise<EventAggregate> {
    // 010 EARS-3/5 — the capture trigger attributes the resulting data.* rows to
    // the request actor/source (admin-ui) via the audit-context wrapper.
    return withRequestAuditContext(this.db, async (tx) => {
      // 012 EARS-26 — classification checked against the LOCKED kind row.
      assertEventClassification(
        await claimKind(tx, event.kindId),
        event.participationFormat ?? "online",
      );
      const [row] = await tx.insert(events).values(event).returning();
      if (!row) throw new Error("event insert returned no row");
      if (programPdf) await this.setFirstProgrammeFile(tx, row.id, programPdf);
      await writeSpecialties(tx, row, specialtyLinks);
      return {
        event: row,
        // A brand-new event carries no stream config until ConfigureStream runs.
        streamConfig: null,
        programPdf: programPdf ?? null,
        specialtyLinks: await specialtiesOf(tx, row.id),
      };
    });
  }

  /**
   * 007 EARS-22 (#4432) — `CopyEvent`'s write: the new `platform` `draft` row
   * and its copied links in ONE transaction, so a copy never exists without its
   * experts / projects / directions / partners / grants, nor they without it.
   *
   * The classification is checked against the LOCKED kind exactly as
   * {@link insert} checks a create (012 EARS-26): a retired kind or a format the
   * kind no longer allows throws before anything is written. Only ACTIVE links
   * are copied — a retired link is history of the source, not part of the
   * template. Of the event-scoped grants only those whose role may bind more
   * than one event are copied: a desk registrar binds exactly one congress
   * (044 EARS-38, the partial unique index), so that grant stays with the
   * source. One `event.copied` `audit_ledger` row naming the source is appended
   * on the copy (ADR-0003 §6), and `fence` (the fenced `Idempotency-Key`
   * completion) runs LAST in the same transaction.
   *
   * 007 EARS-23 — with `replacement` the same transaction points the CANCELLED
   * source's `replacement_event_id` at the copy (overwriting an earlier one) as
   * a compare-and-set on the source's `version` (its `If-Match`) and state,
   * bumps that version, and appends one `event.replacement_marked` row on the
   * source. A CAS miss throws {@link EventReplacementSourceMovedError}, which
   * rolls the whole copy back.
   */
  async insertCopy(
    event: NewEvent,
    programPdf: ProgramPdfUpload | null,
    sourceId: string,
    subjectId: string | null,
    fence?: (tx: Tx, result: EventAggregate) => Promise<void>,
    replacement?: { expectedSourceVersion: number },
  ): Promise<EventAggregate> {
    return withRequestAuditContext(this.db, async (tx) => {
      // Lock order (`link-parent-claim.ts`): the experts of the copied links,
      // then the source a replacement updates below, then the kind. The experts
      // are claimed because each copied link is a link write: a retire of the
      // expert being confirmed meanwhile is refused as stale.
      const speakers = await tx
        .select()
        .from(eventExperts)
        .where(
          and(
            eq(eventExperts.eventId, sourceId),
            eq(eventExperts.status, "active"),
          ),
        )
        .orderBy(asc(eventExperts.position));
      if (speakers.length > 0) {
        await claimExperts(
          tx,
          speakers.map((link) => link.expertId),
        );
      }
      if (replacement) await claimEvents(tx, [sourceId]);
      assertEventClassification(
        await claimKind(tx, event.kindId),
        event.participationFormat ?? "online",
      );
      const [row] = await tx.insert(events).values(event).returning();
      if (!row) throw new Error("event copy insert returned no row");
      if (programPdf) await this.setFirstProgrammeFile(tx, row.id, programPdf);
      if (speakers.length > 0) {
        await tx.insert(eventExperts).values(
          speakers.map((link) => ({
            eventId: row.id,
            expertId: link.expertId,
            programRole: link.programRole,
            role: link.role,
            position: link.position,
          })),
        );
      }
      // 012 EARS-13 — the copied links are link writes too: their projects and
      // directions are claimed before the inserts, so a retire being confirmed
      // meanwhile is refused as stale. A retired parent does not refuse the copy
      // (EARS-22 carries every active link).
      const projects = await tx
        .select({ projectId: eventProjects.projectId })
        .from(eventProjects)
        .where(
          and(
            eq(eventProjects.eventId, sourceId),
            eq(eventProjects.status, "active"),
          ),
        );
      if (projects.length > 0) {
        await claimProjects(
          tx,
          projects.map((p) => p.projectId),
        );
        await tx
          .insert(eventProjects)
          .values(projects.map((p) => ({ eventId: row.id, ...p })));
      }
      const directions = await tx
        .select({ directionId: eventDirections.directionId })
        .from(eventDirections)
        .where(
          and(
            eq(eventDirections.eventId, sourceId),
            eq(eventDirections.status, "active"),
          ),
        );
      if (directions.length > 0) {
        await claimDirections(
          tx,
          directions.map((d) => d.directionId),
        );
        await tx
          .insert(eventDirections)
          .values(directions.map((d) => ({ eventId: row.id, ...d })));
      }
      // #2612 — the specialties are carried whole: the order and the primary
      // mark. Every pair is in the book already, by its foreign key.
      const specialties = await specialtiesOf(tx, sourceId);
      await writeSpecialties(
        tx,
        row,
        specialties.map(({ specialtyId, isPrimary }) => ({
          specialtyId,
          isPrimary,
        })),
      );
      // ADR-0016 design §2.17 (#4609) — the event's partners are organisation
      // links, carried whole: role, level, note and the primary mark.
      const partners = await tx
        .select({
          organisationId: eventOrganisations.organisationId,
          roleId: eventOrganisations.roleId,
          partnershipLevelId: eventOrganisations.partnershipLevelId,
          note: eventOrganisations.note,
          isPrimary: eventOrganisations.isPrimary,
        })
        .from(eventOrganisations)
        .where(
          and(
            eq(eventOrganisations.eventId, sourceId),
            eq(eventOrganisations.status, "active"),
          ),
        );
      if (partners.length > 0) {
        await claimOrganisations(
          tx,
          partners.map((p) => p.organisationId),
        );
        await tx
          .insert(eventOrganisations)
          .values(partners.map((p) => ({ eventId: row.id, ...p })));
      }
      const grants = await tx
        .select({ userId: eventRoleGrants.userId, role: eventRoleGrants.role })
        .from(eventRoleGrants)
        .where(
          and(
            eq(eventRoleGrants.eventId, sourceId),
            inArray(eventRoleGrants.role, [...MULTI_EVENT_SCOPED_ROLES]),
          ),
        );
      if (grants.length > 0) {
        await tx
          .insert(eventRoleGrants)
          .values(grants.map((g) => ({ eventId: row.id, ...g })));
      }

      await tx.insert(auditLedger).values({
        eventId: randomUUID(),
        eventType: EVENT_COPIED_AUDIT_TYPE,
        subjectId,
        // No PD — the copy's id and the source's id only (ADR-0003 §6).
        metadata: { aggregateId: row.id, sourceEventId: sourceId },
      });

      if (replacement) {
        const [marked] = await tx
          .update(events)
          .set({
            replacementEventId: row.id,
            updatedAt: new Date(),
            // #1593 — the link is a change of the source, so every validator
            // issued for it before this transaction goes stale.
            version: sql`${events.version} + 1`,
          })
          .where(
            and(
              eq(events.id, sourceId),
              ACTIVE_EVENT,
              eq(events.state, "cancelled"),
              eq(events.version, replacement.expectedSourceVersion),
            ),
          )
          .returning({ id: events.id });
        if (!marked) throw new EventReplacementSourceMovedError(sourceId);
        await tx.insert(auditLedger).values({
          eventId: randomUUID(),
          eventType: EVENT_REPLACEMENT_MARKED_AUDIT_TYPE,
          subjectId,
          // No PD — the cancelled event's id and its replacement's id only.
          metadata: { aggregateId: sourceId, replacementEventId: row.id },
        });
      }

      const result: EventAggregate = {
        event: row,
        streamConfig: null,
        programPdf,
        specialtyLinks: specialties,
      };
      await fence?.(tx, result);
      return result;
    });
  }

  /**
   * 014 EARS-24 (#1741) — persist a whole `legacy` эфир: the event row AND the
   * one `event_recordings` row it exists to carry, in a SINGLE transaction.
   *
   * The recording is not optional and is not a second call. A two-step
   * create-then-attach shape could leave a `legacy` event with no recording —
   * an эфир that can never be archived (014 EARS-25's precondition), i.e. an
   * untracked seam (AGENTS.md §6, F-22). Doing it here makes «an archival эфир
   * always has something to archive» a database fact.
   *
   * The recording lands at its schema default status `draft`: creation only
   * files the cut, publishing it stays feature 014's own EARS-2 command, and
   * `ArchiveLegacyBroadcast` is gated on that publish having happened.
   */
  async insertLegacyBroadcast(
    event: NewEvent,
    recording: Omit<NewEventRecording, "eventId">,
    specialtyLinks: EventSpecialtyLinksInput = [],
  ): Promise<EventAggregate> {
    // 010 EARS-3/5 — one audit context for the whole aggregate, so the
    // `data.events.*` and `data.event_recordings.*` ledger rows all name the
    // same acting admin.
    return withRequestAuditContext(this.db, async (tx) => {
      assertEventClassification(
        await claimKind(tx, event.kindId),
        event.participationFormat ?? "online",
      );
      const [row] = await tx.insert(events).values(event).returning();
      if (!row) throw new Error("legacy event insert returned no row");
      await tx
        .insert(eventRecordings)
        .values({ ...recording, eventId: row.id });
      await writeSpecialties(tx, row, specialtyLinks);
      return {
        event: row,
        // A `legacy` эфир never acquires a stream config: `ConfigureStream` is
        // refused for it and `live` is unreachable on its machine.
        streamConfig: null,
        // Its create body carries no programme file either.
        programPdf: null,
        specialtyLinks: await specialtiesOf(tx, row.id),
      };
    });
  }

  /**
   * EARS-2 — edit one event authored fields in a single transaction so a partial
   * edit is never persisted. `patch` carries only the columns to overwrite (an
   * omitted column is untouched); `updated_at` is always bumped.
   *
   * 012 EARS-24 (#1607) — speakers are NOT part of this command any more: they
   * are `event_experts` links authored through the shared relationship command
   * (EARS-7/EARS-22), not a free-text list this write replaces. The caller (the
   * service) has already validated the pre-hide edit window and uploaded a
   * replacement `programPdf`. The write is a compare-and-set on `expectedVersion`
   * (007 EARS-25). Returns the updated aggregate, or `null` when no row matched:
   * the id does not exist or the event moved, which the service tells apart.
   *
   * 007 EARS-19 — under the same row lock the new `startsAt` is compared with
   * the stored instant: a different value on a `published` event appends one
   * `event.rescheduled` row, on a `live` / `ended` one `event.date_corrected`,
   * both `{ from, to }`, in THIS transaction; a `draft` or an equal value
   * appends nothing. The lock serialises two concurrent requests, so a doubled
   * PATCH carrying one new start records a single change. The recorded change
   * rides the result as `startChange` for the post-commit letter (EARS-20).
   */
  async updateEvent(
    id: string,
    patch: Partial<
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
    >,
    expectedVersion: number,
    subjectId: string | null = null,
    programPdf?: ProgramPdfUpload,
    specialtyLinks?: EventSpecialtyLinksInput,
  ): Promise<
    (EventAggregate & { startChange: EventStartChange | null }) | null
  > {
    return withRequestAuditContext(this.db, async (tx) => {
      // 012 EARS-26 — EVERY save re-checks the EFFECTIVE (kind, format) pair
      // under the row lock: a patch that changes only the kind or only the
      // format is checked against the stored other half.
      const [current] = await tx
        .select({
          kindId: events.kindId,
          format: events.participationFormat,
          state: events.state,
          startsAt: events.startsAt,
          venueCity: events.venueCity,
          venueTimeZone: events.venueTimeZone,
          audience: events.audience,
          version: events.version,
        })
        .from(events)
        .where(and(eq(events.id, id), ACTIVE_EVENT))
        .for("update");
      // EARS-25 — a stale save is refused as stale before its pair is judged
      // against a row it was not authored on.
      if (!current || current.version !== expectedVersion) return null;
      const kindId = patch.kindId?.toLowerCase() ?? current.kindId;
      assertEventClassification(
        kindId === current.kindId
          ? await lockKind(tx, kindId)
          : await claimKind(tx, kindId, current.kindId),
        patch.participationFormat ?? current.format,
      );
      // #2612 — against the audience this edit leaves the event with.
      const audience = patch.audience ?? current.audience;
      assertSpecialtyFieldsFitAudience(audience, {
        text: patch.specialties,
        links: specialtyLinks,
      });
      // On an event for doctors the text column belongs to nobody any more: an
      // empty text field is no value, not an order to clear what is stored.
      const { specialties: text, ...rest } = patch;
      const columns =
        audience === "experts" && text !== undefined
          ? { ...rest, specialties: text }
          : rest;
      const [row] = await tx
        .update(events)
        .set({
          ...columns,
          updatedAt: new Date(),
          // #1593 — an authoring edit moves the aggregate the admin detail read
          // projects, so it must invalidate any validator handed out before it.
          version: sql`${events.version} + 1`,
        })
        // A retired event is not editable — it resolves to `null` (404) exactly
        // as the reads do (#1278 §3.6 rule 3), never a silent write on a removed
        // aggregate.
        .where(
          and(
            eq(events.id, id),
            ACTIVE_EVENT,
            eq(events.version, expectedVersion),
          ),
        )
        .returning();
      if (!row) return null;
      if (programPdf) await this.setFirstProgrammeFile(tx, id, programPdf);
      // An event that is no longer for doctors keeps no specialty.
      const links = audience === "experts" ? [] : specialtyLinks;
      if (links) await replaceEventSpecialties(tx, id, links);

      // 007 EARS-19 — a start equal to the stored instant is not a change.
      const startChangeKind = START_CHANGE_AUDIT_TYPE[current.state];
      let startChange: EventStartChange | null = null;
      if (
        startChangeKind &&
        patch.startsAt !== undefined &&
        patch.startsAt.getTime() !== current.startsAt.getTime()
      ) {
        startChange = {
          kind: startChangeKind,
          from: current.startsAt,
          to: patch.startsAt,
          fromZone: {
            participationFormat: current.format,
            venueTimeZone: current.venueTimeZone,
          },
          toZone: {
            participationFormat: row.participationFormat,
            venueTimeZone: row.venueTimeZone,
          },
          fromCity: current.venueCity,
          toCity: row.venueCity,
          // 007 EARS-20 — recipients claimed at the commit: the event's active
          // registrations (a withdrawn row is `retired`, excluded).
          registrants:
            startChangeKind === EVENT_RESCHEDULED_AUDIT_TYPE
              ? await tx
                  .select({
                    registrationId: registrations.id,
                    userId: registrations.userId,
                  })
                  .from(registrations)
                  .where(
                    and(
                      eq(registrations.eventId, id),
                      eq(registrations.recordStatus, "active"),
                    ),
                  )
              : [],
        };
        await tx.insert(auditLedger).values({
          eventId: randomUUID(),
          eventType: startChangeKind,
          subjectId,
          // No PD — the aggregate id, the two instants and, when the start moved
          // with the zone (EARS-28), the two zones (ADR-0003 §6).
          metadata: {
            aggregateId: id,
            from: startChange.from.toISOString(),
            to: startChange.to.toISOString(),
            ...changedZones(startChange),
          },
        });
      }

      const [streamRow] = await tx
        .select()
        .from(streamConfig)
        .where(activeStreamOf(id));
      return {
        event: row,
        streamConfig: streamRow
          ? { provider: streamRow.provider, embedRef: streamRow.embedRef }
          : null,
        programPdf: programPdf ?? (await firstProgrammeFile(tx, id)),
        specialtyLinks: await specialtiesOf(tx, id),
        startChange,
      };
    });
  }

  /**
   * 007 EARS-26 — whether this Postgres knows a zone. Its zone data can be older
   * than the runtime's, and `AT TIME ZONE` with an unknown name raises.
   */
  async knowsTimeZone(zone: string): Promise<boolean> {
    try {
      await this.db.execute(sql`SELECT now() AT TIME ZONE ${zone}`);
      return true;
    } catch (err) {
      const state =
        (err as { code?: string }).code ??
        (err as { cause?: { code?: string } }).cause?.code;
      if (state === INVALID_PARAMETER_VALUE) return false;
      throw err;
    }
  }

  /**
   * EARS-3 — persist (upsert) the stream config for one event. One config per
   * event: the `event_id` PK makes this an idempotent write, so correcting the
   * config while `published` replaces the single row (no state reversal). The
   * caller (the service) has already validated the state window. The event's
   * compare-and-set on `expectedVersion` runs first (007 EARS-25): when no row
   * matches, nothing is written and the answer is `null`. The aggregate returned
   * is the one this transaction wrote, so its version never includes a later save.
   */
  async upsertStreamConfig(
    eventId: string,
    stream: StreamConfig,
    expectedVersion: number,
  ): Promise<(EventAggregate & { streamVersion: number }) | null> {
    // 010 EARS-3/5 — attribute the stream_config write to the acting admin.
    return withRequestAuditContext(this.db, async (tx) => {
      // #1593 — the stream config is part of the `EventAdminDetail` BODY, so a
      // config change is a change to the resource the `ETag` validates. Bumping
      // the event's counter in the SAME transaction is what stops a validator
      // read before this write from still passing after it; leaving the counter
      // on the `events` row (rather than versioning the child table) keeps ONE
      // validator for the one aggregate the admin surface actually addresses.
      const [row] = await tx
        .update(events)
        .set({ version: sql`${events.version} + 1`, updatedAt: new Date() })
        .where(
          and(
            eq(events.id, eventId),
            ACTIVE_EVENT,
            eq(events.version, expectedVersion),
          ),
        )
        .returning();
      if (!row) return null;
      const streamVersion = await writeStream(tx, eventId, stream);
      return {
        event: row,
        streamConfig: stream,
        streamVersion,
        programPdf: await firstProgrammeFile(tx, eventId),
        specialtyLinks: await specialtiesOf(tx, eventId),
      };
    });
  }

  /** Load the stream config for one event, or `null` when unconfigured. */
  private async loadStreamConfig(
    eventId: string,
  ): Promise<StreamConfig | null> {
    const [row] = await this.db
      .select()
      .from(streamConfig)
      .where(activeStreamOf(eventId));
    return row ? { provider: row.provider, embedRef: row.embedRef } : null;
  }

  /**
   * 007 EARS-14 — the operator event list and the reverse-relation / staff
   * pickers over one strict query. Every filter is one more `AND`, so search,
   * state and period compose with each other and with paging, and the `total`
   * counts exactly the filtered set:
   *
   * - search: a case-insensitive «contains» over the title, the slug or the
   *   school;
   * - state: equality on the one lifecycle state;
   * - period: an inclusive range of calendar days over the date the list SHOWS
   *   (007 EARS-14 as amended 2026-12-29): the date of the city for an in-person
   *   event, the Moscow date for the others; `startsTo` covers its whole day.
   */
  async listAdminPage(
    query: EventAdminListQuery,
  ): Promise<{ rows: Event[]; total: number }> {
    const predicates: SQL[] = [ACTIVE_EVENT];
    if (query.q) {
      const term = `%${escapeLike(query.q)}%`;
      predicates.push(
        or(
          ilike(events.title, term),
          ilike(events.slug, term),
          ilike(events.school, term),
        )!,
      );
    }
    if (query.state !== undefined) {
      predicates.push(eq(events.state, query.state));
    }
    if (query.startsFrom !== undefined) {
      predicates.push(shownFrom(mskDayStartInstant(query.startsFrom)));
    }
    if (query.startsTo !== undefined) {
      predicates.push(
        shownBefore(mskClosingInstantAfterLastDay(query.startsTo)),
      );
    }
    const where = and(...predicates);
    const rows = await this.db
      .select()
      .from(events)
      .where(where)
      .orderBy(...adminListOrderBy(query))
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize);
    const [totals] = await this.db
      .select({ value: count() })
      .from(events)
      .where(where);
    return { rows, total: Number(totals?.value ?? 0) };
  }

  /**
   * 004 EARS-7 + EARS-6 + EARS-21 — the upcoming-broadcasts read. Returns every
   * event still to come at `now` ({@link stillToComeWhere}): `published` or
   * `live` at or after `now − AIR_WINDOW_MS` (so a recently-started live event
   * still lists), plus the event cancelled from `published` while its start is
   * in the future, ordered NEAREST air date first (`starts_at ASC`).
   * The state filter is {@link listedStateWhere} over the
   * `UPCOMING_BROADCAST_STATES` SSOT — the states the
   * `UpcomingBroadcastCardState` card type carries — applied in SQL, so a
   * `draft`/`ended`/`hidden` event and one cancelled from `draft` drop from the
   * listing by STATE, never by time (EARS-6, EARS-20). Speakers are
   * NOT read here: the card speaker names come from the one canonical
   * `event_experts` projection, resolved for the whole page in two bounded
   * queries by the service. An empty match is a valid empty list (EARS-11).
   */
  async listUpcoming(
    now: Date,
    limit?: number,
    after: EventListingCursor | null = null,
    window?: EventListingWindow,
    /** `desc` = farthest first: the capped horizon read (`EVENT_HORIZON_READ_ORDER`). */
    order: "asc" | "desc" = "asc",
    facets: AcademyEventFacets = NO_ACADEMY_FACETS,
  ): Promise<EventListingRow[]> {
    const cursor = after ? afterEventCursor(after) : undefined;
    const query = this.db
      .select({
        event: events,
        startsAtCursor: eventCursorInstant,
        shownAt: shownStartsAt,
      })
      .from(events)
      .where(
        and(
          ...listingWhere(
            { timeframe: "upcoming", now },
            window,
            this.facetWhere(facets),
          ),
          cursor,
        ),
      )
      .orderBy(...listingOrder(order, window));
    const selected =
      limit === undefined ? await query : await query.limit(limit);
    return selected;
  }

  /**
   * 014 EARS-11 past archive, newest first, with a stable tuple cursor. The
   * state filter is the {@link PAST_BROADCAST_STATES} SSOT, so an `in_archive`
   * legacy эфир (014 EARS-26) sits in «Прошедшие» beside an `ended` platform
   * broadcast — the tab cannot disagree with the count below, which reads the
   * same set.
   */
  async listPast(
    limit: number | undefined,
    after: EventListingCursor | null,
    window?: EventListingWindow,
    /** `asc` = oldest first: the capped horizon read (`EVENT_HORIZON_READ_ORDER`). */
    order: "asc" | "desc" = "desc",
    facets: AcademyEventFacets = NO_ACADEMY_FACETS,
  ): Promise<EventListingRow[]> {
    const cursor = after ? beforeEventCursor(after) : undefined;
    const query = this.db
      .select({
        event: events,
        startsAtCursor: eventCursorInstant,
        shownAt: shownStartsAt,
      })
      .from(events)
      .where(
        and(
          ...listingWhere(
            { timeframe: "past" },
            window,
            this.facetWhere(facets),
          ),
          cursor,
        ),
      )
      .orderBy(...listingOrder(order, window));
    const selected =
      limit === undefined ? await query : await query.limit(limit);
    return selected;
  }

  /**
   * 031 EARS-3 / 032 EARS-30 — the broadcasts of one source in the three groups
   * of 031-design «Which broadcasts». The Academy listing predicate is not used:
   * these reads alone hold both audiences (012 «Amendment — 2026-12-15», «— 2026-12-23»).
   */
  async listBroadcastsOf(
    source: BroadcastSource,
    now: Date,
    limits: { current: number; past: number },
  ): Promise<{
    live: ListedEvent[];
    upcoming: ListedEvent[];
    past: ListedEvent[];
    pastTotal: number;
  }> {
    const own = inArray(
      events.id,
      source.kind === "organisation"
        ? eventIdsOfOrganisation(this.db, source.id)
        : this.db
            .select({ id: eventExperts.eventId })
            .from(eventExperts)
            .where(
              and(
                eq(eventExperts.expertId, source.id),
                eq(eventExperts.status, "active"),
              ),
            ),
    );
    const groups = broadcastGroups(now);
    const past = and(own, groups.past);
    const group = (
      where: SQL | undefined,
      limit: number,
      direction: "asc" | "desc" = "asc",
    ) =>
      this.db
        .select()
        .from(events)
        .where(where)
        .orderBy(...shownOrder(direction))
        .limit(limit);
    const [liveRows, upcomingRows, pastRows, totals] = await Promise.all([
      group(and(own, groups.live), limits.current),
      group(and(own, groups.upcoming), limits.current),
      group(past, limits.past, "desc"),
      this.db.select({ value: count() }).from(events).where(past),
    ]);
    const listed = (rows: Event[]): ListedEvent[] =>
      rows.map((event) => ({ event }));
    return {
      live: listed(liveRows),
      upcoming: listed(upcomingRows),
      past: listed(pastRows),
      pastTotal: totals[0]!.value,
    };
  }

  /**
   * 032 EARS-32 — how many broadcasts {@link listBroadcastsOf} has in its three
   * groups for each organisation of the partners catalogue, in one query; one
   * without any is absent.
   */
  countBroadcastsByOrganisation(
    now: Date,
  ): Promise<{ slug: string; eventCount: number }[]> {
    return this.db
      .select({
        slug: organisations.slug,
        eventCount: sql<number>`count(DISTINCT ${events.id})::int`,
      })
      .from(eventOrganisations)
      .innerJoin(events, eq(events.id, eventOrganisations.eventId))
      .innerJoin(
        organisations,
        eq(organisations.id, eventOrganisations.organisationId),
      )
      .where(
        and(
          activeEventOrganisationLink,
          organisationHasPublicPage,
          inBroadcastGroup(now),
        ),
      )
      .groupBy(organisations.id)
      .orderBy(asc(organisations.slug));
  }

  /** Counts backing the two controlled `/webinars` tabs. */
  async publicListingCounts(
    now: Date,
    facets: AcademyEventFacets = NO_ACADEMY_FACETS,
  ): Promise<{
    upcoming: number;
    past: number;
    upcomingSchools: number;
    pastSchools: number;
  }> {
    const narrow = this.facetWhere(facets);
    const [upcomingRow, pastRow] = await Promise.all([
      this.db
        .select({
          count: sql<number>`count(*)::int`,
          schools: sql<number>`count(DISTINCT ${events.school})::int`,
        })
        .from(events)
        .where(
          and(
            ...listingWhere({ timeframe: "upcoming", now }, undefined, narrow),
          ),
        ),
      this.db
        .select({
          count: sql<number>`count(*)::int`,
          schools: sql<number>`count(DISTINCT ${events.school})::int`,
        })
        .from(events)
        .where(and(...listingWhere({ timeframe: "past" }, undefined, narrow))),
    ]);
    return {
      upcoming: upcomingRow[0]?.count ?? 0,
      past: pastRow[0]?.count ?? 0,
      upcomingSchools: upcomingRow[0]?.schools ?? 0,
      pastSchools: pastRow[0]?.schools ?? 0,
    };
  }

  /**
   * Wave-2 entry gate §4.3 D2 (rows 30, 32) — the shown start of every
   * listing-eligible event inside `range`, under the SAME predicate
   * {@link listUpcoming} / {@link listPast} select with: what lies beyond the
   * rendered horizon, for the next «Показать ещё» bound and the remainder
   * (019 LD-2, #1803). Empty means the control is not offered.
   */
  async listListingShownIn(
    timeframe: "upcoming" | "past",
    now: Date,
    range: EventListingWindow,
    facets: AcademyEventFacets = NO_ACADEMY_FACETS,
  ): Promise<Date[]> {
    if (
      range.fromInstant !== null &&
      range.fromInstant.getTime() >= range.toInstant.getTime()
    ) {
      return [];
    }
    const rows = await this.db
      .select({ shownAt: shownStartsAt })
      .from(events)
      .where(
        and(
          ...listingWhere(
            listingTense(timeframe, now),
            range,
            this.facetWhere(facets),
          ),
        ),
      );
    return rows.map((row) => row.shownAt);
  }

  /**
   * 019 EARS-6 / wave-2 entry gate §4.3 D5 — the эфиры of ONE audience that are
   * RUNNING right now, earliest start first: the selection of the one live
   * resolution both storefronts read (`EventsLiveService`).
   *
   * The lifecycle filter is the single `live` state and there is NO horizon: a
   * running «Будущие» window lists an эфир that went live before it opened
   * (004 EARS-9, #3639), but the month grid and every later window do not, and
   * the live block is the one surface where every running эфир is reachable
   * whatever window is rendered. Liveness is 006's `state` column,
   * never `startsAt + durationMin` compared to `now()` (019-design §4).
   *
   * `targeting` is the doctor storefront's (017/018): `null` reads the whole
   * audience, a scope restricts through the one targeting restriction, and a
   * scope that names nothing reads nothing — the feed's own short-circuit.
   * The order is a deterministic tie-break, not a ranking.
   *
   * `academyFacets` are the Academy's applied project / expert / topic facets
   * (019 EARS-6, #2907): the strip narrows by the listing's own
   * {@link academyFacetClauses}, so it never shows an эфир the feed hides.
   */
  async findLiveRows(input: {
    audience: EventAudience;
    targeting: EventTargeting | null;
    academyFacets?: AcademyEventFacets | undefined;
  }): Promise<LiveEventRow[]> {
    if (input.targeting !== null && reachesNoEvent(input.targeting)) return [];
    const where = [
      ACTIVE_EVENT,
      eq(events.audience, input.audience),
      eq(events.state, "live"),
      ...this.facetWhere(input.academyFacets ?? NO_ACADEMY_FACETS),
    ];
    if (input.targeting !== null) {
      where.push(eventIsTargeted(this.db, input.targeting));
    }
    return this.db
      .select({
        id: events.id,
        slug: events.slug,
        title: events.title,
        school: events.school,
        startsAt: events.startsAt,
        durationMin: events.durationMin,
        participationFormat: events.participationFormat,
        venueTimeZone: events.venueTimeZone,
        showPresenceCount: events.showPresenceCount,
      })
      .from(events)
      .where(and(...where))
      .orderBy(asc(events.startsAt), asc(events.id));
  }

  /**
   * 004 EARS-15 — the month-range read. Every publish-visible event
   * (the {@link MONTH_BROADCAST_STATES} SSOT), plus the event cancelled from
   * `published` on its day (004 EARS-21, {@link listedStateWhere}), whose
   * shown start ({@link shownStartsAt}) falls in the half-open range `[start, end)`
   * — the МСК month boundaries computed by the caller
   * ({@link import("@ds/schemas").mskMonthRange}), so an in-person event stands in
   * the month of its city's date — in the order of the shown days
   * ({@link shownOrder}, which ends on the `id`, #4372). The month's already-past
   * `ended` events are INCLUDED by design (§3); `draft`/`hidden` drop by STATE,
   * never by time. The month-grid entry carries no speaker/commercial field, so
   * this returns the bare event rows (the service projects the thin allow-list).
   * An empty month is a valid empty list.
   */
  async listMonthBroadcasts(
    start: Date,
    end: Date,
    facets: AcademyEventFacets = NO_ACADEMY_FACETS,
  ): Promise<Event[]> {
    return this.db
      .select()
      .from(events)
      .where(
        and(
          ACTIVE_EVENT,
          ACADEMY_AUDIENCE,
          ...this.facetWhere(facets),
          // 004 EARS-21 — plus the event cancelled from `published`, on its day.
          listedStateWhere(MONTH_BROADCAST_STATES),
          shownFrom(start),
          shownBefore(end),
        ),
      )
      .orderBy(...shownOrder("asc"));
  }

  /**
   * 004 EARS-16 — per-month counts of the month read's events across one МСК
   * year: the {@link MONTH_BROADCAST_STATES} set plus the event cancelled from
   * `published` (004 EARS-21), in the half-open year range `[start, end)`.
   * Groups by the 1-based calendar month of the shown start
   * ({@link shownStartsAt}), so the grouping month is the month read's own.
   * Returns a `month → count` map for the months that HAVE events only; the
   * service fills the zero months so the response is always 12 rows.
   */
  async monthlyCounts(
    start: Date,
    end: Date,
    facets: AcademyEventFacets = NO_ACADEMY_FACETS,
  ): Promise<Map<number, number>> {
    const monthExpr = sql<number>`extract(month from (${shownStartsAt} at time zone 'Europe/Moscow'))::int`;
    const rows = await this.db
      .select({ month: monthExpr, count: sql<number>`count(*)::int` })
      .from(events)
      .where(
        and(
          ACTIVE_EVENT,
          ACADEMY_AUDIENCE,
          ...this.facetWhere(facets),
          // 004 EARS-21 — plus the event cancelled from `published`, on its day.
          listedStateWhere(MONTH_BROADCAST_STATES),
          shownFrom(start),
          shownBefore(end),
        ),
      )
      .groupBy(monthExpr);
    const byMonth = new Map<number, number>();
    for (const r of rows) byMonth.set(Number(r.month), Number(r.count));
    return byMonth;
  }

  /**
   * Apply a lifecycle state change AND append exactly one terminal
   * `audit_ledger` row (EARS-4; ADR-0003 §6) in a single transaction — the state
   * write and its audit row land together or not at all, so a transition can
   * never be applied without its ledger row (nor a spurious row written without
   * the state change). The caller (the named transition command in
   * `EventsService`) has already validated the move against the closed
   * transition set (the EARS-7 guard). Returns the updated aggregate, or `null`
   * when the id does not exist.
   */
  /**
   * @param fence an optional writer enlisted in the SAME transaction as the
   * state change and the audit row — the 012-design §6 idempotency completion
   * (EARS-17). It runs after the audit insert and throws to abort: a fenced-out
   * owner takes the whole transition down with it, so the record and the domain
   * can never disagree about whether the command applied.
   */
  /**
   * @param expectedVersion #1593 — when supplied, the state write is a
   * COMPARE-AND-SET on the aggregate's `version`, so the transition, its audit
   * row and the fence all fail together if the row moved since the caller read
   * it. Zero rows is ambiguous (gone, or moved) and is disambiguated by the
   * service, not here.
   */
  async updateStateWithAudit(
    id: string,
    state: Event["state"],
    audit: TransitionAudit,
    fence?: (tx: Tx, result: EventAggregate) => Promise<void>,
    expectedVersion?: number,
    cancellation?: CancellationWrite,
  ): Promise<
    (EventAggregate & { cancelledRegistrants?: CancelledRegistrants }) | null
  > {
    // 010 EARS-3/EARS-5 — run the state write inside the audit-context wrapper
    // so the generic capture trigger attributes the resulting
    // `data.events.update` row to the acting admin (`subject_id` = sub) with a
    // concrete `source`, never `db-direct`. The terminal ADR-0003 §6 lifecycle
    // row (below) is a separate, pre-existing obligation written in the SAME tx.
    return withRequestAuditContext(this.db, async (tx) => {
      const [row] = await tx
        .update(events)
        .set({
          state,
          updatedAt: new Date(),
          // Stamp the actual go-live instant exactly on the `published → live`
          // transition (007 `OpenRoom`), and only if it is still unset —
          // `coalesce` makes the write idempotent so a re-run never overwrites the
          // original go-live moment. `live` is unreachable a second time under the
          // closed lifecycle map, so this is set-once in practice; the guard is
          // defence in depth. Every other transition leaves `live_at` untouched.
          ...(state === "live"
            ? { liveAt: sql`coalesce(${events.liveAt}, now())` }
            : {}),
          // 007 EARS-17 — the cancellation record lands with the state itself.
          ...(cancellation ?? {}),
          // #1593 — the committed transition invalidates every validator issued
          // before it, inside the very transaction that applies it.
          version: sql`${events.version} + 1`,
        })
        .where(
          and(
            eq(events.id, id),
            ACTIVE_EVENT,
            ...(expectedVersion === undefined
              ? []
              : [eq(events.version, expectedVersion)]),
          ),
        )
        .returning();
      if (!row) return null;
      await tx.insert(auditLedger).values({
        eventId: randomUUID(),
        eventType: audit.eventType,
        subjectId: audit.subjectId,
        // No PD — only the aggregate id + the from/to states (ADR-0003 §6).
        metadata: {
          ...audit.extra,
          aggregateId: id,
          from: audit.from,
          to: state,
        },
      });
      const [streamRow] = await tx
        .select()
        .from(streamConfig)
        .where(activeStreamOf(id));
      const result: EventAggregate & {
        cancelledRegistrants?: CancelledRegistrants;
      } = {
        event: row,
        streamConfig: streamRow
          ? { provider: streamRow.provider, embedRef: streamRow.embedRef }
          : null,
        programPdf: await firstProgrammeFile(tx, id),
        specialtyLinks: await specialtiesOf(tx, id),
      };
      // 007 EARS-21 — a `published` event's cancellation claims its letter's
      // recipients at the commit: the active registrations (a withdrawn row is
      // `retired`, excluded). A cancelled `draft` has no public page and gets
      // no letter, so nothing is read for it.
      if (cancellation?.cancelledFrom === "published") {
        result.cancelledRegistrants = await tx
          .select({
            registrationId: registrations.id,
            userId: registrations.userId,
          })
          .from(registrations)
          .where(
            and(
              eq(registrations.eventId, id),
              eq(registrations.recordStatus, "active"),
            ),
          );
      }
      // Fenced idempotency completion, enlisted in this very transaction and run
      // LAST so it stores the committed outcome (012-design §6). It throws when a
      // newer lease owns the record, which rolls the state change and the audit
      // row back with it — a fenced-out owner cannot double-apply the command.
      await fence?.(tx, result);
      return result;
    });
  }

  /** The specialties of a page of events, in one read. */
  specialtiesOfEvents(
    ids: readonly string[],
  ): Promise<Map<string, EventSpecialtyLink[]>> {
    return readEventSpecialties(this.db, ids);
  }

  async findById(id: string): Promise<EventAggregate | null> {
    const [row] = await this.db
      .select()
      .from(events)
      .where(and(eq(events.id, id), ACTIVE_EVENT));
    if (!row) return null;
    return this.withStreamAndPdf(row);
  }

  /**
   * Resolve one event by its stable public slug OR its id (004 EARS-1 — the
   * sponsor-distributed link keys on the slug; id is the fallback). A non-UUID
   * `idOrSlug` matches the slug only — never fed to the uuid `id` column, whose
   * comparison would raise on a malformed value.
   */
  async findByIdOrSlug(idOrSlug: string): Promise<EventAggregate | null> {
    const where = UUID_RE.test(idOrSlug)
      ? or(eq(events.id, idOrSlug), eq(events.slug, idOrSlug))
      : eq(events.slug, idOrSlug);
    const [row] = await this.db
      .select()
      .from(events)
      .where(and(where, ACTIVE_EVENT));
    if (!row) return null;
    return this.withStreamAndPdf(row);
  }

  private async withStreamAndPdf(row: Event): Promise<EventAggregate> {
    return {
      event: row,
      streamConfig: await this.loadStreamConfig(row.id),
      programPdf: await firstProgrammeFile(this.db, row.id),
      specialtyLinks: await specialtiesOf(this.db, row.id),
    };
  }
}

/** Treat SQL wildcard characters in an operator query as literal text. */
function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (character) => `\\${character}`);
}

/**
 * 007 EARS-14 — the admin event-list `ORDER BY`. One column in the requested
 * direction, and every tie-break in that SAME direction ending on the id, so
 * `desc` is the exact reverse of `asc` and offset pages never repeat or skip a
 * row. No `sort` is the title ascending — the alphabetical order the pickers
 * that send no sort have always read.
 *
 * - The title and the school order under the ICU Russian collation
 *   (`ru-x-icu`, as the 044 roster sort does): case-insensitive, «ё» beside
 *   «е», whatever the database's default collation is.
 * - The state orders by the lifecycle enum's declared order (draft → published
 *   → live → ended → hidden → cancelled → in_archive), not by its spelling.
 * - The school and the state group many events, so inside a group the start
 *   date decides before the id.
 */
function adminListOrderBy(query: EventAdminListQuery): SQL[] {
  const dir = query.dir === "desc" ? sql.raw("desc") : sql.raw("asc");
  const russian = (column: typeof events.title | typeof events.school): SQL =>
    sql`${column} collate "ru-x-icu" ${dir}`;
  // The list shows the time of the city, so the date column sorts by it.
  const startsAt = sql`${shownStartsAt} ${dir}, ${events.startsAt} ${dir}`;
  const id = sql`${events.id} ${dir}`;
  switch (query.sort ?? "title") {
    case "startsAt":
      return [startsAt, id];
    case "title":
      return [russian(events.title), id];
    case "school":
      return [russian(events.school), startsAt, id];
    case "state":
      return [sql`${events.state} ${dir}`, startsAt, id];
  }
}
