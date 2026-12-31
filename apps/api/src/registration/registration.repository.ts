import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import type { DrizzleHandle } from "@ds/db";
import { LearningAttendanceProducer } from "@ds/learning/server";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import {
  auditLedger,
  consentRecords,
  events,
  registrationAttendance,
  registrations,
  specialtiesMinzdrav,
  users,
} from "@ds/db";
import {
  CONGRESS_SIGN_UP_CONSENT_PURPOSES,
  type CongressAttendanceHistoryEntry,
  type CongressDayAttendance,
  type CongressParticipantCard,
  type CongressParticipantDay,
  type CongressRosterQuery,
  type CongressRosterRow,
  CONGRESS_ROSTER_SORT_DEFAULT,
  type EventLifecycleState,
  type EventParticipationFormat,
  type EventRosterEntry,
  type MyEventItem,
  type MyEventsCounts,
  type MyEventsTab,
  mskClosingInstantAfterLastDay,
  mskDayStartInstant,
  normaliseContactPhone,
  PAST_BROADCAST_STATES,
  REGISTRABLE_EVENT_STATES,
} from "@ds/schemas";
import {
  and,
  asc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { DRIZZLE_DB } from "../database/database.tokens.js";
import { LISTED_CANCELLED } from "../events/listed-cancelled.js";
import { shownOrder } from "../events/event-shown-time.js";
import { AIR_WINDOW_MS } from "../events/still-to-come.js";
import { isParticipant } from "../auth/staff-role.js";
import {
  type AuditedTransaction,
  withRequestAuditContext,
} from "../audit/audit-context.tx.js";
import { PointsEngine } from "../points/engine/points-engine.service.js";
import { registrationCreatedFact } from "../points/registration-facts.js";
import {
  eventIsOver,
  ParticipationOutcomesService,
} from "../room/participation-outcomes.service.js";
import { formerDays } from "./event-days.js";

type Db = DrizzleHandle["db"];

/** Canonical UUID shape — decides whether `:idOrSlug` can match the uuid `id` column. */
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Canonical `audit_ledger` event id for a recorded webinar registration (design
 * §5; ADR-0003 §6). The `webinar.<class>.<event>` namespace mirrors the events
 * aggregate's `event.<transition>` and the auth ledger's `auth.<class>.<event>`
 * taxonomies (ADR-0001 §7.3). Written exactly once — on the first insert of a
 * `(user_id, event_id)` pair — never on an idempotent repeat (EARS-3). It is the
 * durable form of the `DoctorRegisteredForEvent` event; a repeat emits none.
 */
export const REGISTRATION_CREATED_AUDIT_TYPE = "webinar.registration.created";

/** The outcome of the idempotent upsert: the canonical instant + whether this call inserted the row. */
export interface RegistrationUpsert {
  registeredAt: Date;
  /** `true` only on the first insert for the pair — the sole path that emits the terminal audit row. */
  created: boolean;
}

/**
 * One «Мои события» row as it leaves SQL: every `MyEventItem` field EXCEPT
 * `recording` and `roomHref` (the calling host's room path, which the service
 * resolves from the route table the controller passes in). The recording projection is feature 014's own canonical resolver
 * (`RecordingsProjectionService`, #1340) — 005's repository does not re-derive it
 * from `event_recordings`, because a second derivation is exactly how the badge on
 * a doctor's own row starts disagreeing with the badge on the public card. The
 * service composes the two.
 */
export type MyEventRow = Omit<MyEventItem, "recording" | "roomHref">;

/**
 * The SQL membership predicate of one «Мои события» tab (014 EARS-9,
 * 014-design §8.3) — the single place either tab's membership is defined, shared
 * by the row query and the count query so a listed row and a counted row can never
 * be different sets.
 *
 * - `upcoming` — `published`/`live` inside the 004 air window
 *   (`starts_at ≥ now − AIR_WINDOW_MS`, so a live эфир whose start has passed
 *   still lists), plus an event cancelled from `published` (020 EARS-31: the row
 *   stays, marked) only while its start is in the future (`starts_at ≥ now`) —
 *   it never airs, so the air-window grace is not its own. A draft-cancelled
 *   event was never public and is in neither tab.
 * - `recordings` — every registration of a finished event
 *   ({@link PAST_BROADCAST_STATES}), with NO temporal window: the Записи tab is
 *   the doctor's whole finished history, so a two-year-old эфир is listed.
 *
 * `hidden` satisfies NEITHER predicate — feature 004's visibility policy hides an
 * hidden event from every listing, so it is in neither tab and in neither count.
 * A retired registration and a retired event are in neither as well (ADR-0003
 * design §3.6 rule 3): the page of a retired event answers 404.
 */
function tabMembership(tab: MyEventsTab, now: Date): SQL {
  return and(
    eq(registrations.recordStatus, "active"),
    ACTIVE_EVENT,
    tabEventStates(tab, now),
  )!;
}

/** The event-side half of {@link tabMembership}: the states and window of one tab. */
function tabEventStates(tab: MyEventsTab, now: Date): SQL {
  if (tab === "upcoming") {
    return or(
      and(
        inArray(events.state, [...REGISTRABLE_EVENT_STATES]),
        gte(events.startsAt, new Date(now.getTime() - AIR_WINDOW_MS)),
      ),
      // 020 EARS-31 — an event cancelled after it was announced keeps its
      // slot, marked, until its start; one cancelled as a draft was never
      // public (004 EARS-20).
      and(LISTED_CANCELLED, gte(events.startsAt, now)),
    )!;
  }
  return inArray(events.state, [...PAST_BROADCAST_STATES]);
}

/**
 * 044 EARS-30 — the «возможный дубль» derivation: a window count over the
 * normalised contact phone (EARS-29) across the rows of the enclosing query.
 * The caller scopes that query to ONE event (`WHERE event_id = …` runs before
 * the window), so the partition is the event's registrations. A NULL/empty key
 * (an answer-less platform-origin row, EARS-16) is forced to `false`: SQL
 * partitions all NULLs together, so without the guard every answer-less row on
 * an event would mark every other one. Shared by the PII-free roster fact and
 * the participant card so the two can never disagree.
 */
function possibleDuplicateOverScope() {
  const phoneKey = sql`nullif(${registrations.answers}->>'contactPhoneNormalised', '')`;
  return sql<boolean>`case
    when ${phoneKey} is null then false
    else count(*) over (partition by ${phoneKey}) > 1
  end`.as("possible_duplicate");
}

/**
 * The registration's answer-derived cells, with the EARS-16 account fallback
 * (`users` joined on `registrations.user_id`). One definition for the roster
 * row and the participant card, so a field reads the same in both.
 */
function registrationCells() {
  return {
    // `nullif(trim(...), '')` turns «nothing to show» into a NULL cell, so the
    // screen renders an empty cell rather than a stray space.
    fullName: sql<string>`coalesce(
      nullif(trim(concat_ws(' ',
        ${registrations.answers}->>'surname',
        ${registrations.answers}->>'firstName',
        ${registrations.answers}->>'patronymic'
      )), ''),
      nullif(trim(${users.displayName}), ''),
      ''
    )`,
    email: sql<
      string | null
    >`coalesce(nullif(${registrations.answers}->>'email', ''), ${users.email})`,
    // EARS-16 applies to the phone exactly as it does to the name and the
    // email: `users.phone` is one of «the account's own profile values», so a
    // platform-origin row renders it rather than an empty cell. EARS-29 forbids
    // WRITING a congress phone into `users.phone`; reading the account's own
    // number back is not that write. This cell is the SEARCH input (literal
    // «contains» over what was typed); the response maps it through
    // `normaliseContactPhone` so the admin only ever receives the normalised
    // E.164 value (EARS-29 stores the typed value, EARS-36 displays the
    // normalised one in a single format).
    phone: sql<string | null>`coalesce(
      nullif(${registrations.answers}->>'contactPhone', ''),
      nullif(trim(${users.phone}), '')
    )`,
    workplace: sql<
      string | null
    >`nullif(${registrations.answers}->>'workplace', '')`,
    city: sql<string | null>`nullif(${registrations.answers}->>'city', '')`,
    region: sql<string | null>`nullif(${registrations.answers}->>'region', '')`,
  };
}

/**
 * A caller's term as a literal inside a LIKE pattern: `%`, `_` and the escape
 * character itself are escaped (paired with `escape '\\'` at the use site), so a
 * registrar's fragment never turns into a wildcard matching the whole event.
 */
function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

/**
 * 044 EARS-21/23 — the ONE phone-fragment rule of the roster, shared by the
 * main search's phone arm and the «Телефон» column filter, matched against a
 * digits-only key (`79001112233`).
 *
 * The term goes through the intake's own `normaliseContactPhone` (a full
 * 11-digit `8…` becomes `7…`) and its leading `+` is dropped, so a FRAGMENT
 * matches anywhere in the digits: a registrar typing `9001112` means those
 * digits anywhere in the number. A shorter fragment that starts with the
 * domestic `8` (`8 900`, `8 (900) 05`) is the START of a domestically written
 * number, so it ALSO matches a number beginning with `7` + the rest — the same
 * `8 → 7` rewrite, applied where a fragment can carry it: at the front.
 * No digit → `undefined` (nothing to match).
 */
function phoneFragmentPredicate(digitsKey: SQL, term: string): SQL | undefined {
  const digits = normaliseContactPhone(term).replace(/^\+/, "");
  if (!digits) return undefined;
  const anywhere = sql`${digitsKey} like ${`%${digits}%`}`;
  return digits.startsWith("8") && digits.length < 11
    ? or(anywhere, sql`${digitsKey} like ${`7${digits.slice(1)}%`}`)
    : anywhere;
}

/** «ё» folded to «е» (either case) — hand-written names and workplaces. */
function foldYo(term: string): string {
  return term.replace(/ё/g, "е").replace(/Ё/g, "Е");
}

/**
 * 044 EARS-22/23/36 — the phone cell as the digits of `normaliseContactPhone`
 * (without its `+`), computed in SQL: digits only, an 11-digit domestic `8…`
 * read as `7…`, at most 15 digits. The answers' stored normalised number is
 * preferred; a platform-origin row falls back to the account's `users.phone`,
 * which is NOT stored normalised — so the rule is applied here, and the phone
 * sort, the phone filter and the displayed number (normalised in the mapper)
 * all key the same value. Empty → NULL.
 */
function normalisedPhoneDigits(
  phoneNormalised: SQL<string | null>,
  phone: SQL<string | null>,
): SQL<string | null> {
  return sql<
    string | null
  >`nullif(left(regexp_replace(regexp_replace(coalesce(${phoneNormalised}, ${phone}, ''), '[^0-9]', '', 'g'), '^8([0-9]{10})$', '7\\1'), 15), '')`;
}

/** The `specialties_minzdrav` join by the id the answers carry (EARS-25). */
const specialtyJoin = sql`${specialtiesMinzdrav.id} = nullif(${registrations.answers}->>'specialtyId', '')::uuid`;

/**
 * «This registration is one of this event's» — the predicate every desk route
 * that names a registration id applies (EARS-38): the attendance write and the
 * participant card both read nothing of another event's row.
 */
function registrationOfEvent(eventId: string, registrationId: string): SQL {
  return and(
    eq(registrations.id, registrationId),
    eq(registrations.eventId, eventId),
  )!;
}

/**
 * 044 EARS-34 — one roster row's attendance: every day of the event, then the
 * former days the registration is still marked on.
 */
function rowAttendance(
  marked: ReadonlySet<string> | undefined,
  eventDays: readonly string[],
): CongressDayAttendance[] {
  return [
    ...eventDays.map((day) => ({ day, present: marked?.has(day) ?? false })),
    ...formerDays(marked ?? [], eventDays).map((day) => ({
      day,
      present: true,
      former: true as const,
    })),
  ];
}

/** 044 EARS-18, EARS-34 — what the registrar's desk reads of an event. */
export interface EventHeader {
  id: string;
  slug: string;
  title: string;
  startsAt: Date;
  durationMin: number;
  participationFormat: EventParticipationFormat;
  venueTimeZone: string | null;
}

/**
 * The registration-gating view of an event: its id, the single lifecycle state,
 * and the two seat facts the 020 participation policy decides «мест нет» by —
 * the same `participation_format` / `seats_left` the event page's CTA reads.
 */
export interface EventForRegistration {
  id: string;
  state: EventLifecycleState;
  format: EventParticipationFormat;
  seatsLeft: number | null;
}

/**
 * #2466 (ADR-0003 design §3.6 rule 3) — a retired event (`record_status =
 * 'retired'`, `deleted_at` set) is absent from every write path: registering,
 * marking attendance. Spelled on `record_status` like `ACTIVE_EVENT` in
 * `events.repository.ts`, the predicate the active partial indexes are built on.
 */
const ACTIVE_EVENT = eq(events.recordStatus, "active");

/**
 * 020 EARS-9 / LD-5 — thrown inside the registration transaction when the
 * event's only half is offline and its last seat is already taken, so the
 * registration insert rolls back. The service answers it with the sold-out
 * refusal the pre-check gives.
 */
export class OfflineSeatsExhaustedError extends Error {
  constructor(readonly eventId: string) {
    super("the event's last offline seat is already taken");
    this.name = "OfflineSeatsExhaustedError";
  }
}

/**
 * 020 EARS-9 / LD-5 — the seat a first registration takes, inside its own
 * transaction. Only an event that can hold a seat (not `online`, `seats_left`
 * set) is locked, `FOR NO KEY UPDATE` — the lock the seat update itself takes,
 * which does not conflict with the `KEY SHARE` lock every concurrent
 * registration insert already holds through its foreign key (a `FOR UPDATE`
 * here deadlocks those inserts) — so registrations on a seat-limited event
 * serialize on it and the last seat goes to exactly one; every other
 * registration takes no lock on the event row.
 */
async function takeOfflineSeat(
  tx: AuditedTransaction,
  eventId: string,
): Promise<void> {
  // Only a row that can hold a seat is selected, so only it is locked; the
  // predicate is re-checked on the locked row (READ COMMITTED), never taken
  // from the caller's unlocked pre-read.
  const [row] = await tx
    .select({ format: events.participationFormat, seatsLeft: events.seatsLeft })
    .from(events)
    .where(
      and(
        eq(events.id, eventId),
        ne(events.participationFormat, "online"),
        isNotNull(events.seatsLeft),
      ),
    )
    .for("no key update");
  if (!row || row.seatsLeft === null) return;
  if (row.seatsLeft > 0) {
    await tx
      .update(events)
      .set({ seatsLeft: sql`${events.seatsLeft} - 1` })
      .where(eq(events.id, eventId));
    return;
  }
  if (row.format === "offline") throw new OfflineSeatsExhaustedError(eventId);
}

/**
 * Drizzle data access for the 005 registration record (design §2). 005 owns the
 * `registrations` write; it **reads** the `events` lifecycle state (owned by 007)
 * to gate the register affordance, and the `users` mirror (owned by 003)
 * read-only to resolve the authenticated Zitadel `sub` to its domain `user_id`.
 * Its one `events` write is the offline seat a first registration takes
 * ({@link takeOfflineSeat}, 020 EARS-9 / LD-5); it never writes `users`.
 */
@Injectable()
export class RegistrationRepository {
  constructor(
    @Inject(DRIZZLE_DB) private readonly db: Db,
    @Inject(PointsEngine) private readonly points: PointsEngine,
    @Inject(LearningAttendanceProducer)
    private readonly learning: LearningAttendanceProducer,
    @Inject(ParticipationOutcomesService)
    private readonly outcomes: ParticipationOutcomesService,
  ) {}

  /**
   * Resolve the authenticated Zitadel `sub` to its domain `users.id` (the 003
   * mirror row). `null` when no mirror exists for the subject — the caller maps
   * that to a refusal rather than inventing a row.
   */
  async findUserIdBySub(sub: string): Promise<string | null> {
    const [row] = await this.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.zitadelSub, sub))
      .limit(1);
    return row?.id ?? null;
  }

  /**
   * Resolve an event by its stable public slug OR its id (mirrors 004's
   * `findByIdOrSlug`) to its `{ id, state }` gating view. A non-UUID `idOrSlug`
   * matches the slug only — never fed to the uuid `id` column, whose comparison
   * would raise on a malformed value. `null` when no ACTIVE event matches — a
   * retired event is not found, as the public event read already answers
   * (#2466).
   */
  async findEventForRegistration(
    idOrSlug: string,
  ): Promise<EventForRegistration | null> {
    const key = UUID_RE.test(idOrSlug)
      ? or(eq(events.id, idOrSlug), eq(events.slug, idOrSlug))
      : eq(events.slug, idOrSlug);
    const [row] = await this.db
      .select({
        id: events.id,
        state: events.state,
        format: events.participationFormat,
        seatsLeft: events.seatsLeft,
      })
      .from(events)
      .where(and(key, ACTIVE_EVENT))
      .limit(1);
    if (!row) return null;
    return {
      id: row.id,
      state: row.state as EventLifecycleState,
      format: row.format as EventParticipationFormat,
      seatsLeft: row.seatsLeft,
    };
  }

  /**
   * The one-registration invariant as an idempotent upsert (EARS-3; design §2,
   * §5; ADR-0003 §5). `INSERT … ON CONFLICT (user_id, event_id) DO NOTHING` keyed
   * on the DB uniqueness constraint, then a read-back on the conflict path — so a
   * repeat via **any** path (one-tap, guest-through-auth, «мои события» re-entry)
   * returns the existing row and creates no duplicate. Correct under the
   * insert-race: two concurrent first-registers both key the same constraint, one
   * inserts and the other falls through to the read-back — never a duplicate row
   * nor a lost registration.
   *
   * On the **first insert only** — the sole moment `created` is true — one
   * terminal `audit_ledger` row ({@link REGISTRATION_CREATED_AUDIT_TYPE}) is
   * appended in the **same transaction** as the insert, so the row and its audit
   * entry commit atomically (design §5; ADR-0003 §6). An idempotent repeat
   * appends none — the exactly-one-then-none invariant (EARS-3, EARS-8). The
   * ledger row carries only the opaque Zitadel `sub` + the two ids; no PD.
   */
  async upsertRegistration(
    userId: string,
    event: Pick<EventForRegistration, "id">,
    sub: string,
  ): Promise<RegistrationUpsert> {
    const eventId = event.id;
    // 010 EARS-3/5 — attribute the registrations write to the acting caller
    // (source portal-api) via the audit-context wrapper.
    let publish: () => Promise<void> = async () => {};
    const upsert = await withRequestAuditContext(this.db, async (tx) => {
      const [inserted] = await tx
        .insert(registrations)
        .values({ userId, eventId })
        .onConflictDoNothing({
          target: [registrations.userId, registrations.eventId],
        })
        .returning({
          id: registrations.id,
          registeredAt: registrations.registeredAt,
        });

      if (inserted) {
        // 020 EARS-9 / LD-5 — the first insert takes its offline seat in this
        // transaction; a refusal rolls the insert back (only the first insert:
        // an idempotent repeat takes no second seat).
        await takeOfflineSeat(tx, eventId);
        // First insert → exactly one terminal audit_ledger row, atomically.
        await tx.insert(auditLedger).values({
          eventId: randomUUID(),
          eventType: REGISTRATION_CREATED_AUDIT_TYPE,
          subjectId: sub,
          // No PD — only the opaque subject + the aggregate/event ids.
          metadata: { registrationId: inserted.id, eventId },
        });
        // 025 EARS-14…17, 21 — the sign-up's fact, in the same transaction:
        // a priced item is reserved, and a refusal (`points-threshold-short`,
        // `points-reserve-limit`, `points-phone-unverified`) rolls the
        // registration back — the sign-up fails closed (EARS-17).
        const recorded = await this.points.record(
          tx,
          registrationCreatedFact({
            registrationId: inserted.id,
            personId: userId,
            itemRef: eventId,
            occurredAt: inserted.registeredAt,
          }),
        );
        publish = recorded.publishAfterCommit;
        return { registeredAt: inserted.registeredAt, created: true };
      }

      // Conflict → the pair is already registered; read back the existing
      // instant. No second audit row, no second DoctorRegisteredForEvent.
      const [existing] = await tx
        .select({ registeredAt: registrations.registeredAt })
        .from(registrations)
        .where(
          and(
            eq(registrations.userId, userId),
            eq(registrations.eventId, eventId),
          ),
        )
        .limit(1);
      if (!existing) {
        throw new Error("registration upsert found no row after conflict");
      }
      return { registeredAt: existing.registeredAt, created: false };
    });
    await publish();
    return upsert;
  }

  /**
   * The `MyEvents` read (EARS-6; design §4/§5): the caller's registered
   * **upcoming** events — `published`/`live` (the {@link REGISTRABLE_EVENT_STATES}
   * SSOT) plus an event cancelled from `published` (020 EARS-31), each a member
   * of the {@link MyEventItem} `state` set, so the query and the projection can
   * never disagree about what may appear — as of `now` by {@link tabMembership}
   * (a recently-started live event still lists inside the 004 air window; a
   * cancelled one leaves at its start) — ordered NEAREST
   * air date first (`starts_at ASC`). A `draft`/`ended`/`hidden` registration
   * drops by STATE, never by time (EARS-6: ended/hidden never list). Joined on
   * `registrations.event_id` filtered to `user_id = userId`, so it returns ONLY the
   * caller's own registrations — never another doctor's (EARS-10). An empty match
   * is a valid empty list (design §5). No registrant PII, no roster — only the thin
   * per-event choose-set the «мои события» card renders.
   */
  async findMyEvents(
    userId: string,
    tab: MyEventsTab,
    now: Date,
  ): Promise<MyEventRow[]> {
    const rows = await this.db
      .select({
        eventId: events.id,
        slug: events.slug,
        title: events.title,
        school: events.school,
        startsAt: events.startsAt,
        state: events.state,
        participationFormat: events.participationFormat,
        venueCity: events.venueCity,
        venueTimeZone: events.venueTimeZone,
      })
      .from(registrations)
      .innerJoin(events, eq(events.id, registrations.eventId))
      .where(and(eq(registrations.userId, userId), tabMembership(tab, now)))
      // Most-relevant-first on each side: the imminent эфир leads Предстоящие
      // (the shipped EARS-6 order), the most recent finished one leads Записи
      // (014 EARS-9); both in the order of the shown days (004 EARS-12).
      .orderBy(...shownOrder(tab === "upcoming" ? "asc" : "desc"));
    return rows.map((r) => ({
      eventId: r.eventId,
      slug: r.slug,
      title: r.title,
      school: r.school,
      startsAt: r.startsAt.toISOString(),
      // Narrowed to the tab's membership set by the SQL state filter above.
      state: r.state as MyEventRow["state"],
      participationFormat: r.participationFormat,
      venueCity: r.venueCity,
      venueTimeZone: r.venueTimeZone,
    }));
  }

  /**
   * Both tabs' row counts in ONE statement (014 EARS-9). The tab bar renders
   * «Предстоящие · N | Записи · N» in a single paint, so the count of the tab the
   * doctor is NOT looking at is needed on every read; issuing it as a second
   * round-trip per tab would make the two labels observably disagree while one
   * request is in flight. `FILTER` keeps it one index-backed pass over the
   * doctor's registrations.
   */
  async countMyEvents(userId: string, now: Date): Promise<MyEventsCounts> {
    const [row] = await this.db
      .select({
        upcoming: sql<number>`count(*) FILTER (WHERE ${tabMembership("upcoming", now)})::int`,
        recordings: sql<number>`count(*) FILTER (WHERE ${tabMembership("recordings", now)})::int`,
      })
      .from(registrations)
      .innerJoin(events, eq(events.id, registrations.eventId))
      .where(eq(registrations.userId, userId));
    return { upcoming: row?.upcoming ?? 0, recordings: row?.recordings ?? 0 };
  }

  /**
   * The `EventRoster` read (EARS-8; design §2/§4): the set of **current**
   * registrations for one event, each carrying no more than the `(doctor, event,
   * registeredAt)` fact — `{ userId, eventId, registeredAt }`. Owned by 005;
   * **consumed** by feature 006 (room admission) and the wave-2 sponsor report.
   *
   * Because wave 1 has **no** cancelled state and no soft-delete (owner
   * decision), the roster is simply every registration row for the event — no
   * `status`/`cancelled` filter, and every row is current (Invariants). Selects
   * ONLY the three record columns — no join to the `users` mirror, so no
   * registrant PII is ever read here (a consumer that needs identity joins to 003
   * itself, EARS-8/EARS-10). Ordered nearest-registered first
   * (`registered_at ASC`); an event with no registrations returns an empty list.
   *
   * 044 EARS-30 adds the `possibleDuplicate` marker, and adds it HERE rather
   * than as a column: it is derived per read by a window count over the
   * normalised contact phone (EARS-29) inside the event, so nothing is stored
   * and nothing is swept — when the team removes one of the sharing
   * registrations on request, the survivor simply stops being counted, with no
   * write to the surviving row. `WHERE event_id = …` is applied before the
   * window, so the partition is already scoped to this event. The phone itself
   * is neither selected nor returned: only the boolean leaves the query, so the
   * no-PII invariant above holds unchanged. Rows whose key is NULL or empty (a
   * platform-origin registration, EARS-16, has no answers at all) are forced to
   * `false` by the `CASE`: SQL partitions all NULLs together, so without that
   * guard every answer-less row on an event would mark every other one.
   *
   * #2518 — staff are participants, not statistics: every caller states
   * whether staff accounts' registrations belong in its read. No runtime
   * consumer reads this model today; the rule for a future one: pass
   * `excludeStaff: true` only when the read feeds a statistic, `false` when it
   * admits or lists people (the registration is recorded and shown, even for a
   * service account). The marker's window runs over
   * the same selected rows, so a staff row left out marks nobody.
   */
  async findEventRoster(
    eventId: string,
    options: { excludeStaff: boolean },
  ): Promise<EventRosterEntry[]> {
    const rows = await this.db
      .select({
        userId: registrations.userId,
        eventId: registrations.eventId,
        registeredAt: registrations.registeredAt,
        possibleDuplicate: possibleDuplicateOverScope(),
      })
      .from(registrations)
      .where(
        and(
          eq(registrations.eventId, eventId),
          options.excludeStaff
            ? isParticipant(registrations.userId)
            : undefined,
        ),
      )
      .orderBy(asc(registrations.registeredAt));
    return rows.map((r) => ({
      userId: r.userId,
      eventId: r.eventId,
      registeredAt: r.registeredAt.toISOString(),
      possibleDuplicate: r.possibleDuplicate,
    }));
  }

  /**
   * 044 EARS-18 — the SAME roster read, widened for the registrar's desk.
   *
   * It is a second method rather than an option on {@link findEventRoster}
   * because the two readers differ in what they are ALLOWED to see: feature 006
   * admits a doctor to a room and must keep reading the PII-free fact, while this
   * one resolves the person standing at the desk. Keeping them apart means a
   * future change to the room gate can never quietly widen into participant
   * contact data.
   *
   * Two properties are load-bearing:
   *
   *   • **Every answer-derived cell falls back to the account** (EARS-16): a
   *     platform-origin registration has `answers = null`, so its name, email
   *     and phone come from `users`, and a cell with neither stays empty rather
   *     than rendering a placeholder.
   *   • **`total` counts the filtered set over the whole event**, not the page:
   *     it is the pager's denominator, so it must be the same predicate without
   *     `limit`/`offset`.
   *
   * The order is the EARS-22 sort ({@link rosterOrderBy}); without one it is
   * the `registered_at ASC` the read model has always had, tie-broken by `id` so
   * that a page boundary is stable when two rows share an instant. The per-column
   * filters are EARS-23 ({@link rosterColumnFilterPredicates}). The «возможный
   * дубль» marker (EARS-30) and its yes/no filter (EARS-31) read
   * {@link eventDuplicates}, joined by id: the marker is computed over every
   * registration the roster shows — staff accounts' included, unless the
   * #2518 «Скрыть сотрудников» filter (`hideStaff`) drops them, and then they
   * mark nobody — BEFORE the search, the other filters, the sort and the page
   * apply, so a filter that hides one row of a sharing pair never unmarks the
   * other.
   */
  async findEventRosterPage(
    eventId: string,
    query: CongressRosterQuery,
    congressDays: readonly string[],
  ): Promise<{ items: CongressRosterRow[]; total: number }> {
    // The answers payload is the primary source; the account mirror is the
    // EARS-16 fallback.
    const { fullName, email, phone, workplace, city, region } =
      registrationCells();
    // Never rendered — searched only. The normalised form exists for comparison
    // (EARS-29), so a registrar typing `89001112233` finds the row that renders
    // `+7 (900) 111-22-33`.
    const phoneNormalised = sql<
      string | null
    >`nullif(${registrations.answers}->>'contactPhoneNormalised', '')`;

    const hideStaff = query.hideStaff === true;
    const duplicates = this.eventDuplicates(eventId, { hideStaff });

    const where = and(
      eq(registrations.eventId, eventId),
      // #2518 — a staff account's registration is a roster row (and in the
      // pager's total) unless the registrar hides staff.
      hideStaff ? isParticipant(registrations.userId) : undefined,
      this.rosterSearchPredicate(
        query.q,
        {
          fullName,
          email,
          phone,
          workplace,
          city,
          region,
          specialtyName: specialtiesMinzdrav.name,
        },
        phoneNormalised,
      ),
      this.rosterAttendancePredicate(query),
      ...this.rosterColumnFilterPredicates(query, {
        fullName,
        email,
        phone,
        phoneNormalised,
        workplace,
        city,
        region,
      }),
      query.possibleDuplicate === undefined
        ? undefined
        : eq(duplicates.possibleDuplicate, query.possibleDuplicate === "yes"),
    );

    const pageSize = query.pageSize;
    const offset = (query.page - 1) * pageSize;

    const rows = await this.db
      .select({
        registrationId: registrations.id,
        fullName,
        specialtyName: specialtiesMinzdrav.name,
        workplace,
        city,
        region,
        phone,
        email,
        registeredAt: registrations.registeredAt,
        confirmationMailStatus: registrations.confirmationMailStatus,
        possibleDuplicate: duplicates.possibleDuplicate,
      })
      .from(registrations)
      .innerJoin(duplicates, eq(duplicates.id, registrations.id))
      .leftJoin(users, eq(users.id, registrations.userId))
      .leftJoin(specialtiesMinzdrav, specialtyJoin)
      .where(where)
      .orderBy(
        ...this.rosterOrderBy(query, {
          fullName,
          city,
          phone,
          phoneNormalised,
        }),
      )
      .limit(pageSize)
      .offset(offset);

    const [counted] = await this.db
      .select({ total: sql<number>`count(*)::int` })
      .from(registrations)
      .innerJoin(duplicates, eq(duplicates.id, registrations.id))
      .leftJoin(users, eq(users.id, registrations.userId))
      .leftJoin(specialtiesMinzdrav, specialtyJoin)
      .where(where);

    const marks = await this.findAttendanceMarks(
      rows.map((r) => r.registrationId),
    );

    return {
      items: rows.map((r) => ({
        registrationId: r.registrationId,
        fullName: r.fullName,
        specialtyName: r.specialtyName ?? null,
        workplace: r.workplace ?? null,
        city: r.city ?? null,
        region: r.region ?? null,
        phone: normaliseContactPhone(r.phone ?? "") || null,
        email: r.email ?? null,
        registeredAt: r.registeredAt.toISOString(),
        confirmationMailStatus: r.confirmationMailStatus ?? null,
        possibleDuplicate: r.possibleDuplicate,
        attendance: rowAttendance(marks.get(r.registrationId), congressDays),
      })),
      total: counted?.total ?? 0,
    };
  }

  /**
   * 044 EARS-30 — the event-scoped «возможный дубль» subquery: one row per
   * registration of the event with its marker
   * ({@link possibleDuplicateOverScope}), the window running over the WHOLE
   * event's registrations — the same population the roster shows, so nothing
   * but the event and the #2518 `hideStaff` filter scope it. With staff shown
   * (the default) a staff registration counts like any row; with staff hidden
   * it is no roster row and makes no participant a «возможный дубль». The
   * participant card (always the default population) and the roster list both
   * join it by id, so on the default view the card, the row and the EARS-31
   * filter can never disagree, and no other filter or page can change a marker.
   */
  private eventDuplicates(eventId: string, options: { hideStaff: boolean }) {
    return this.db
      .select({
        id: registrations.id,
        possibleDuplicate: possibleDuplicateOverScope(),
      })
      .from(registrations)
      .where(
        and(
          eq(registrations.eventId, eventId),
          options.hideStaff ? isParticipant(registrations.userId) : undefined,
        ),
      )
      .as("duplicates");
  }

  /**
   * 044 EARS-22 (narrowed by EARS-37) — the roster ORDER BY: the one requested
   * column in the requested direction, then registration date and id ascending
   * as the tie-break, so equal keys keep today's order and a page boundary is
   * deterministic. No `sort` is {@link CONGRESS_ROSTER_SORT_DEFAULT}, which
   * yields exactly `registered_at ASC, id ASC` — the order before EARS-22.
   *
   * - Text columns order under the ICU Russian collation (`ru-x-icu`, shipped
   *   by the pgvector/postgres image on every stand): case-insensitive, «ё»
   *   beside «е», rather than the database's `en_US` byte-ish order that would
   *   put «Ё» before «А» and lowercase after uppercase. An empty cell is NULL
   *   (`nullif`), and `NULLS LAST` keeps it at the end in BOTH directions.
   * - The phone orders by its digits: the normalised form (EARS-29) where the
   *   answers carry one, else the rendered value, stripped to digits — never
   *   by the text as typed, whose brackets and spaces would decide the order.
   * - присутствие is the `attendanceDay` mark (the schema refuses the key
   *   without a day): a missing row is «not marked», so ascending puts the
   *   unmarked first and descending the marked.
   */
  private rosterOrderBy(
    query: CongressRosterQuery,
    cells: {
      fullName: SQL<string>;
      city: SQL<string | null>;
      phone: SQL<string | null>;
      phoneNormalised: SQL<string | null>;
    },
  ): SQL[] {
    const sort = query.sort ?? CONGRESS_ROSTER_SORT_DEFAULT.sort;
    const dir = query.dir === "desc" ? sql.raw("desc") : sql.raw("asc");
    const russian = (cell: SQL | AnyPgColumn): SQL =>
      sql`${cell} collate "ru-x-icu"`;
    const tieBreak = [asc(registrations.registeredAt), asc(registrations.id)];
    let key: SQL;
    switch (sort) {
      case "registeredAt":
        return [
          sql`${registrations.registeredAt} ${dir}`,
          asc(registrations.id),
        ];
      case "fullName":
        key = russian(sql`nullif(${cells.fullName}, '')`);
        break;
      case "specialty":
        key = russian(specialtiesMinzdrav.name);
        break;
      case "city":
        key = russian(cells.city);
        break;
      case "phone":
        key = normalisedPhoneDigits(cells.phoneNormalised, cells.phone);
        break;
      case "presence":
        key = sql`exists (
          select 1 from ${registrationAttendance}
           where ${registrationAttendance.registrationId} = ${registrations.id}
             and ${registrationAttendance.day} = ${query.attendanceDay}
             and ${registrationAttendance.present} = true
        )`;
        break;
    }
    return [sql`${key} ${dir} nulls last`, ...tieBreak];
  }

  /**
   * 044 EARS-34 — the presence filter as an `EXISTS` over
   * `registration_attendance`: `marked` keeps the rows marked present on the
   * day, `unmarked` every other row (never marked, or cleared). It is one more
   * conjunct of the roster's WHERE, so it composes with the search, the paging
   * and the count by construction. The day itself was checked against the
   * event's days by the service.
   */
  private rosterAttendancePredicate(
    query: CongressRosterQuery,
  ): SQL | undefined {
    if (query.attendanceDay === undefined || query.present === undefined) {
      return undefined;
    }
    const markedPresent = sql`exists (
      select 1 from ${registrationAttendance}
       where ${registrationAttendance.registrationId} = ${registrations.id}
         and ${registrationAttendance.day} = ${query.attendanceDay}
         and ${registrationAttendance.present} = true
    )`;
    return query.present === "marked"
      ? markedPresent
      : sql`not ${markedPresent}`;
  }

  /**
   * 044 EARS-23 — the per-column filters, one conjunct each, so they compose
   * with each other, the search, the presence filter, the paging and the count
   * by construction. Every filter reads the SAME cell expression the row
   * projects ({@link registrationCells}, the specialty join), so a filter never
   * disagrees with what the row — or the card — shows.
   *
   * - ФИО, место работы, email: case-insensitive «contains», the caller's
   *   wildcards escaped; ФИО and место работы fold «ё» to «е» on both sides.
   * - телефон: «contains» on digits against the normalised number (the
   *   account's own number for a platform-origin row), both sides under the
   *   intake's own `8 → 7` rule ({@link normalisedPhoneDigits}, also the
   *   EARS-22 phone sort key), so the filter matches what the row displays;
   *   the term follows the main search's {@link phoneFragmentPredicate}.
   * - город / область: case-insensitive EQUALITY with the directory value the
   *   admin's searchable selector offers (#2316 owner refinement); a stored
   *   value outside the directory is simply never offered.
   * - специальность: the resolved `specialties_minzdrav` id.
   * - статус письма: the EARS-27 outcome, `none` = never attempted (null).
   * - дата регистрации: an inclusive range of Moscow calendar days, `to`
   *   covering its whole day (up to 00:00 Moscow of the next day, exclusive).
   */
  private rosterColumnFilterPredicates(
    query: CongressRosterQuery,
    cells: {
      fullName: SQL<string>;
      email: SQL<string | null>;
      phone: SQL<string | null>;
      phoneNormalised: SQL<string | null>;
      workplace: SQL<string | null>;
      city: SQL<string | null>;
      region: SQL<string | null>;
    },
  ): SQL[] {
    const predicates: SQL[] = [];
    const contains = (cell: SQL, term: string | undefined): void => {
      if (!term) return;
      predicates.push(
        sql`coalesce(${cell}, '') ilike ${`%${escapeLike(term)}%`} escape '\\'`,
      );
    };
    const equalsIgnoringCase = (cell: SQL, term: string | undefined): void => {
      if (!term) return;
      predicates.push(
        sql`trim(coalesce(${cell}, '')) ilike ${escapeLike(term)} escape '\\'`,
      );
    };

    // ФИО and место работы are written by hand: «Фёдоров» and «Федоров» are
    // one name, so «ё» folds to «е» on both sides of the comparison.
    const containsFoldingYo = (cell: SQL, term: string | undefined): void => {
      if (!term) return;
      predicates.push(
        sql`translate(coalesce(${cell}, ''), 'Ёё', 'Ее') ilike ${`%${escapeLike(foldYo(term))}%`} escape '\\'`,
      );
    };

    containsFoldingYo(cells.fullName, query.name);
    containsFoldingYo(cells.workplace, query.workplace);
    contains(cells.email, query.email);
    equalsIgnoringCase(cells.city, query.city);
    equalsIgnoringCase(cells.region, query.region);

    if (query.phone) {
      const phone = phoneFragmentPredicate(
        sql`coalesce(${normalisedPhoneDigits(cells.phoneNormalised, cells.phone)}, '')`,
        query.phone,
      );
      if (phone) predicates.push(phone);
    }
    if (query.specialtyId !== undefined) {
      predicates.push(eq(specialtiesMinzdrav.id, query.specialtyId));
    }
    if (query.mailStatus !== undefined) {
      predicates.push(
        query.mailStatus === "none"
          ? isNull(registrations.confirmationMailStatus)
          : eq(registrations.confirmationMailStatus, query.mailStatus),
      );
    }
    if (query.registeredFrom !== undefined) {
      predicates.push(
        gte(
          registrations.registeredAt,
          mskDayStartInstant(query.registeredFrom),
        ),
      );
    }
    if (query.registeredTo !== undefined) {
      predicates.push(
        lt(
          registrations.registeredAt,
          mskClosingInstantAfterLastDay(query.registeredTo),
        ),
      );
    }
    return predicates;
  }

  /** The days each of `registrationIds` is marked present on (EARS-34). */
  private async findAttendanceMarks(
    registrationIds: readonly string[],
  ): Promise<Map<string, Set<string>>> {
    const marks = new Map<string, Set<string>>();
    if (registrationIds.length === 0) return marks;
    const rows = await this.db
      .select({
        registrationId: registrationAttendance.registrationId,
        day: registrationAttendance.day,
      })
      .from(registrationAttendance)
      .where(
        and(
          inArray(registrationAttendance.registrationId, [...registrationIds]),
          eq(registrationAttendance.present, true),
        ),
      );
    for (const row of rows) {
      const days = marks.get(row.registrationId) ?? new Set<string>();
      days.add(row.day);
      marks.set(row.registrationId, days);
    }
    return marks;
  }

  /**
   * 044 EARS-36 — the participant card of one registration OF `eventId`, or
   * `undefined` when the registration is not one of that event's (EARS-38: a
   * guessed id of another event reads nothing).
   *
   * - The answers and the account fallback are {@link registrationCells}, the
   *   roster's own definitions; the name parts are the answers alone (the
   *   account has only a display name, which `fullName` already falls back to).
   * - «возможный дубль» is {@link possibleDuplicateOverScope} computed over the
   *   event's registrations in a subquery — staff accounts' included, the
   *   roster's default population (#2518) — THEN narrowed to this
   *   registration: the window has to see every registration of the event to
   *   count a shared phone.
   * - Consents are the participant's congress sign-up consent rows.
   * - Attendance is the current `registration_attendance` value per configured
   *   day (`null` = never marked) and per former day that has a stored mark,
   *   cleared ones included (EARS-34), plus the day's 010 audit history ({@link findAttendanceHistory}).
   *
   * `account_created_by_intake` is deliberately never selected (EARS-36).
   */
  async findParticipantCard(
    eventId: string,
    registrationId: string,
    congressDays: readonly string[],
  ): Promise<CongressParticipantCard | undefined> {
    const cells = registrationCells();
    const duplicates = this.eventDuplicates(eventId, { hideStaff: false });
    const [row] = await this.db
      .select({
        registrationId: registrations.id,
        userId: registrations.userId,
        surname: sql<
          string | null
        >`nullif(${registrations.answers}->>'surname', '')`,
        firstName: sql<
          string | null
        >`nullif(${registrations.answers}->>'firstName', '')`,
        patronymic: sql<
          string | null
        >`nullif(${registrations.answers}->>'patronymic', '')`,
        ...cells,
        specialtyName: specialtiesMinzdrav.name,
        registeredAt: registrations.registeredAt,
        intakeOrigin: registrations.intakeOrigin,
        confirmationMailStatus: registrations.confirmationMailStatus,
        confirmationMailAt: registrations.confirmationMailAt,
        // A staff registration has no row in the participant-only subquery;
        // its card still opens, unmarked.
        possibleDuplicate: sql<boolean>`coalesce(${duplicates.possibleDuplicate}, false)`,
      })
      .from(registrations)
      .leftJoin(duplicates, eq(duplicates.id, registrations.id))
      .leftJoin(users, eq(users.id, registrations.userId))
      .leftJoin(specialtiesMinzdrav, specialtyJoin)
      .where(registrationOfEvent(eventId, registrationId))
      .limit(1);
    if (!row) return undefined;

    const consents = await this.db
      .select({
        purpose: consentRecords.purpose,
        version: consentRecords.version,
        capturedAt: consentRecords.capturedAt,
        origin: consentRecords.origin,
      })
      .from(consentRecords)
      .where(
        and(
          eq(consentRecords.userId, row.userId),
          inArray(consentRecords.purpose, [
            ...CONGRESS_SIGN_UP_CONSENT_PURPOSES,
          ]),
        ),
      )
      .orderBy(asc(consentRecords.capturedAt), asc(consentRecords.id));

    const current = await this.db
      .select({
        day: registrationAttendance.day,
        present: registrationAttendance.present,
      })
      .from(registrationAttendance)
      .where(eq(registrationAttendance.registrationId, registrationId));
    const currentByDay = new Map(current.map((c) => [c.day, c.present]));
    const storedFormerDays = formerDays(currentByDay.keys(), congressDays);
    const history = await this.findAttendanceHistory(
      registrationId,
      row.registeredAt,
    );

    return {
      registrationId: row.registrationId,
      surname: row.surname ?? null,
      firstName: row.firstName ?? null,
      patronymic: row.patronymic ?? null,
      fullName: row.fullName,
      specialtyName: row.specialtyName ?? null,
      workplace: row.workplace ?? null,
      city: row.city ?? null,
      region: row.region ?? null,
      phone: normaliseContactPhone(row.phone ?? "") || null,
      email: row.email ?? null,
      registeredAt: row.registeredAt.toISOString(),
      intakeOrigin: row.intakeOrigin,
      consents: consents.map((c) => ({
        purpose: c.purpose,
        version: c.version,
        capturedAt: c.capturedAt.toISOString(),
        origin: c.origin ?? null,
      })),
      confirmationMail: {
        status: row.confirmationMailStatus ?? null,
        at: row.confirmationMailAt?.toISOString() ?? null,
      },
      possibleDuplicate: row.possibleDuplicate,
      attendance: [
        ...congressDays.map((day): CongressParticipantDay => ({
          day,
          present: currentByDay.get(day) ?? null,
          history: history.get(day) ?? [],
        })),
        ...storedFormerDays.map((day): CongressParticipantDay => ({
          day,
          present: currentByDay.get(day) ?? null,
          former: true,
          history: history.get(day) ?? [],
        })),
      ],
    };
  }

  /**
   * 044 EARS-36 — the history of one registration's attendance marks, per day,
   * oldest first, read from the 010 change audit: the `audit_row_change()`
   * rows the trigger on `registration_attendance` appended (`metadata.table`,
   * `metadata.pk` = the row key, `metadata.diff.present.new` = the value after
   * the change; a DELETE leaves no mark, i.e. `false`).
   *
   * This is the first reader of `audit_ledger`, so it stays narrow: one table,
   * one registration's row keys. `created_at >= registeredAt` lets Postgres
   * prune the monthly partitions older than the registration itself — no
   * attendance row can predate its registration. The actor is the ledger's
   * `subject_id` resolved to the matching `users` display name, else that
   * user's email, else the raw `sub` (an actor with no `users` row, e.g. a
   * direct DB write); the source is the label as stored.
   */
  private async findAttendanceHistory(
    registrationId: string,
    since: Date,
  ): Promise<Map<string, CongressAttendanceHistoryEntry[]>> {
    const rows = await this.db
      .select({
        day: sql<string>`${auditLedger.metadata}->'pk'->>'day'`,
        present: sql<boolean>`coalesce((${auditLedger.metadata}->'diff'->'present'->>'new')::boolean, false)`,
        at: auditLedger.createdAt,
        actor: sql<
          string | null
        >`coalesce(nullif(trim(${users.displayName}), ''), ${users.email}::text, ${auditLedger.subjectId})`,
        source: sql<string>`coalesce(${auditLedger.metadata}->>'source', 'db-direct')`,
      })
      .from(auditLedger)
      .leftJoin(users, eq(users.zitadelSub, auditLedger.subjectId))
      .where(
        and(
          sql`${auditLedger.metadata}->>'table' = 'registration_attendance'`,
          sql`${auditLedger.metadata}->'pk'->>'registration_id' = ${registrationId}`,
          gte(auditLedger.createdAt, since),
        ),
      )
      .orderBy(asc(auditLedger.createdAt), asc(auditLedger.id));
    const byDay = new Map<string, CongressAttendanceHistoryEntry[]>();
    for (const r of rows) {
      const entries = byDay.get(r.day) ?? [];
      entries.push({
        present: r.present,
        at: r.at.toISOString(),
        actor: r.actor ?? null,
        source: r.source,
      });
      byDay.set(r.day, entries);
    }
    return byDay;
  }

  /**
   * 044 EARS-34 — whether a mark, standing or already cleared, is stored for
   * this registration of `eventId` on `day`.
   */
  async hasAttendanceMark(
    eventId: string,
    registrationId: string,
    day: string,
  ): Promise<boolean> {
    const rows = await this.db
      .select({ day: registrationAttendance.day })
      .from(registrationAttendance)
      .innerJoin(
        registrations,
        eq(registrations.id, registrationAttendance.registrationId),
      )
      .where(
        and(
          registrationOfEvent(eventId, registrationId),
          eq(registrationAttendance.day, day),
        ),
      )
      .limit(1);
    return rows.length > 0;
  }

  /**
   * 044 EARS-34 — set one registration's attendance on one day of the event, inside
   * the request audit context so the 010 trigger attributes the change to the
   * acting registrar (source `admin-ui`).
   *
   * Returns `false` — and writes nothing — when the registration is not a
   * registration OF `eventId`: the route never reveals, let alone mutates,
   * another event's row.
   *
   * A write that would not change the stored value touches no row, so the
   * ledger records changes, not touches:
   * - `present = true` is an upsert whose `DO UPDATE` only fires when the stored
   *   value differs (`IS DISTINCT FROM`);
   * - `present = false` only UPDATEs an existing `true` row — a day nobody
   *   marked already reads «not present», so clearing it inserts nothing.
   *
   * 024 EARS-63 — the same transaction brings the doctor's offline attendance
   * facts into agreement with the marks: the first `present` day writes them,
   * clearing the last one withdraws them.
   *
   * ADR-0016 design §2.19 (#4491) — after the event's end the outcome of the
   * registration follows the mark. The event row is held `FOR SHARE`: a mark
   * commits before the end, which then reads it, or waits for the end and finds
   * the event over. The outcome comes after `syncOffline`, whose lock on the
   * doctor puts concurrent marks in a row.
   */
  async setAttendance(
    eventId: string,
    registrationId: string,
    day: string,
    present: boolean,
  ): Promise<boolean> {
    const publish = await withRequestAuditContext(this.db, async (tx) => {
      // #2466 — the registration must be one of this event's AND the event
      // must be active: a retired event's attendance is never written.
      const [owned] = await tx
        .select({ userId: registrations.userId, state: events.state })
        .from(registrations)
        .innerJoin(events, eq(events.id, registrations.eventId))
        .where(and(registrationOfEvent(eventId, registrationId), ACTIVE_EVENT))
        .limit(1)
        .for("share", { of: events });
      if (!owned) return null;

      if (present) {
        await tx
          .insert(registrationAttendance)
          .values({ registrationId, day, present: true })
          .onConflictDoUpdate({
            target: [
              registrationAttendance.registrationId,
              registrationAttendance.day,
            ],
            set: { present: true },
            setWhere: sql`${registrationAttendance.present} is distinct from excluded.present`,
          });
      } else {
        await tx
          .update(registrationAttendance)
          .set({ present: false })
          .where(
            and(
              eq(registrationAttendance.registrationId, registrationId),
              eq(registrationAttendance.day, day),
              eq(registrationAttendance.present, true),
            ),
          );
      }
      const at = new Date();
      const publish = await this.learning.syncOffline(tx, {
        eventId,
        personId: owned.userId,
        at,
      });
      if (eventIsOver(owned.state as EventLifecycleState))
        await this.outcomes.applyMark(tx, { eventId, registrationId, at });
      return publish;
    });
    if (!publish) return false;
    await publish();
    return true;
  }

  /**
   * The EARS-21 instant search: one case-insensitive «contains» term over every
   * identifying cell of the row. The term is matched against the concatenation
   * rather than column-by-column so that «Иванов Москва» is not silently a
   * no-match on a per-column `OR` — and the caller's own `%`/`_`/`\` are escaped,
   * because a registrar typing a phone fragment must not be able to turn the
   * search into a wildcard that matches the whole event.
   *
   * The phone is the one cell where a literal «contains» is not enough: the
   * search cell is the typed text (EARS-29), so `+7 (900) 111-22-33` would be
   * invisible to a registrar typing `89001112233`. The normalised value EARS-29
   * stores beside it is what the row displays (EARS-36), so a term that
   * normalises to a phone of its own is ALSO matched against it, under the same
   * `8 → 7` and punctuation rules the intake applied to the stored value — which
   * is what makes the two comparable at all.
   */
  private rosterSearchPredicate(
    q: string | undefined,
    cells: Record<string, SQL<unknown> | SQL<string | null> | AnyPgColumn>,
    phoneNormalised: SQL<string | null>,
  ): SQL | undefined {
    const term = q?.trim();
    if (!term) return undefined;
    const escape = escapeLike;
    const blob = sql.join(
      Object.values(cells).map((cell) => sql`coalesce(${cell}, '')`),
      sql`, `,
    );
    const text = sql`concat_ws(' ', ${blob}) ilike ${`%${escape(term)}%`} escape '\\'`;

    // Four digits is the shortest run that is plausibly a phone fragment rather
    // than a house number inside an address the text arm already covers.
    if (term.replace(/\D/g, "").length < 4) return text;
    const phone = phoneFragmentPredicate(
      sql`ltrim(coalesce(${phoneNormalised}, ''), '+')`,
      term,
    );
    return phone ? or(text, phone) : text;
  }

  /**
   * 044 EARS-18 — the event header the roster page titles itself with. Read
   * separately from the rows because it must answer for an event with NO
   * registrations too: an empty roster is a valid page of a real event, not a 404.
   * The start and the duration also give the event its days (EARS-34).
   */
  async findEventHeader(idOrSlug: string): Promise<EventHeader | undefined> {
    const [row] = await this.db
      .select({
        id: events.id,
        slug: events.slug,
        title: events.title,
        startsAt: events.startsAt,
        durationMin: events.durationMin,
        participationFormat: events.participationFormat,
        venueTimeZone: events.venueTimeZone,
      })
      .from(events)
      .where(
        UUID_RE.test(idOrSlug)
          ? or(eq(events.id, idOrSlug), eq(events.slug, idOrSlug))
          : eq(events.slug, idOrSlug),
      )
      .limit(1);
    return row;
  }

  /**
   * The caller's registration instant for `(userId, eventId)`, or `null` when
   * they are not registered — the per-user `EventRegistrationState` read.
   */
  async findRegisteredAt(
    userId: string,
    eventId: string,
  ): Promise<Date | null> {
    const [row] = await this.db
      .select({ registeredAt: registrations.registeredAt })
      .from(registrations)
      .where(
        and(
          eq(registrations.userId, userId),
          eq(registrations.eventId, eventId),
        ),
      )
      .limit(1);
    return row?.registeredAt ?? null;
  }
}
