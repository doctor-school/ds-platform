import { Inject, Injectable } from "@nestjs/common";
import { and, asc, eq, inArray, isNull, type SQL, sql } from "drizzle-orm";
import type { DrizzleHandle } from "@ds/db";
import {
  eventExperts,
  eventKinds,
  eventProjects,
  events,
  experts,
  projects,
} from "@ds/db";
import {
  type EventKindRef,
  type EventParticipationFormat,
  MONTH_BROADCAST_STATES,
  type MonthBroadcastEntryState,
  type PublicEventFacetOption,
  UPCOMING_BROADCAST_STATES,
} from "@ds/schemas";

import { textSearchCondition } from "../common/text-search.js";
import { facetOption } from "../events/facet-option.js";
import { PUBLIC_KIND_STATUSES } from "../taxonomy/event-kinds.repository.js";
import { projectPubliclyVisible } from "../taxonomy/project-public-visibility.js";

/** A lifecycle set a feed read selects — one tense's, or the month grid's. */
export type DoctorFeedStates =
  readonly (typeof MONTH_BROADCAST_STATES)[number][];
import { DRIZZLE_DB } from "../database/database.tokens.js";
import {
  eventIsTargeted,
  type EventTargeting,
  reachesNoEvent,
} from "../events/event-targeting.js";
import { listedStateWhere } from "../events/listed-cancelled.js";
import { countEventSignUps } from "../events/event-sign-ups.js";
import type { EventHorizonReach } from "../events/event-horizon.js";
import { shownOrder, shownStartsAt } from "../events/event-shown-time.js";
import { eventStartsInRange } from "../events/event-horizon-where.js";

type Db = DrizzleHandle["db"];

/**
 * 019 EARS-3 (#1518) — the Doctor projection's data access.
 *
 * This is NOT a second query engine (019-design §1.1, EARS-15): the events
 * themselves, their lifecycle and their public visibility stay owned by 007's
 * aggregate and its `MONTH_BROADCAST_STATES` publish window. What lives here is
 * exactly the Doctor-specific restriction — the managed traversal of 017/018
 * applied to that window over a bounded horizon — and nothing else.
 *
 * The targeting restriction is the shared {@link eventIsTargeted}, never a name
 * comparison of any kind: an event enters the feed only through an active,
 * managed row to a specialty or a direction the caller was handed
 * (@EARS-3 @failure).
 */
export interface DoctorFeedRow {
  id: string;
  slug: string;
  title: string;
  school: string;
  startsAt: Date;
  durationMin: number;
  /** The read set's state, or `cancelled` for the listed cancelled slot (004 EARS-21). */
  state: MonthBroadcastEntryState;
  /** 019 amendment — the event's own attendance mode (`online|offline|hybrid`). */
  participationFormat: EventParticipationFormat;
  /** 007 EARS-26 — the event's own city and zone. */
  venueCity: string | null;
  venueTimeZone: string | null;
  /** What places the event on a day of the feed and the month ({@link shownStartsAt}). */
  shownAt: Date;
  /** 012 EARS-28 — the event's kind, read from the dictionary. */
  kind: EventKindRef;
  /** 007 EARS-12 / 019 EARS-19 (#2913) — the card serves no registrant count. */
  hideSignUpCount: boolean;
}

/**
 * The card columns both feed reads select — the event plus its kind joined
 * from the 012 dictionary (`events.kind_id` is a NOT NULL FK, so the inner
 * join drops no event).
 */
const FEED_ROW_COLUMNS = {
  id: events.id,
  slug: events.slug,
  title: events.title,
  school: events.school,
  startsAt: events.startsAt,
  durationMin: events.durationMin,
  state: events.state,
  participationFormat: events.participationFormat,
  venueCity: events.venueCity,
  venueTimeZone: events.venueTimeZone,
  shownAt: shownStartsAt,
  kind: { id: eventKinds.id, slug: eventKinds.slug, title: eventKinds.title },
  hideSignUpCount: events.hideSignUpCount,
};

/**
 * 012 LD-12 / EARS-29 — the doctor storefront reads ONLY `audience = doctors`
 * events; an `experts` event belongs to the Academy and never shows here.
 */
const DOCTOR_AUDIENCE = eq(events.audience, "doctors");

export interface DoctorFeedFilters {
  /**
   * The lifecycle set the read selects (wave-2 gate row 30): «Будущие» =
   * `UPCOMING_BROADCAST_STATES`, «Прошедшие» = `PAST_BROADCAST_STATES` — the
   * split the Academy listing applies — so a not-yet-ended эфир is never past
   * and an ended one never upcoming, whatever window the read covers.
   */
  states: DoctorFeedStates;
  /**
   * 004 EARS-21 (#4636) — the instant a «Будущие» read is taken at: the event
   * cancelled from `published` keeps its slot there only while its start is in
   * the future, so it is admitted at or after this instant only. `null` for
   * every other read — the month keeps it on its day, past or future; the live
   * and past sets never hold it. The air window of an эфир from before today
   * is counted back from the same instant ({@link eventStartsInRange}).
   */
  upcomingAt: Date | null;
  /** `asc` = soonest first («Будущие», the month grid); `desc` = newest first («Прошедшие», LD-13). */
  order: "asc" | "desc";
  /** `null` = targeting off (`specialty=all`). */
  targeting: EventTargeting | null;
  /**
   * 023 EARS-15 — the only events the read may list, under every other
   * condition of the predicate; an empty list lists none. `undefined` = any event.
   */
  onlyEventIds?: readonly string[] | undefined;
  /**
   * Half-open horizon `[fromInstant, toInstant)` in UTC; `fromInstant: null` =
   * no older bound (the «Прошедшие» archive); `toInstant: null` = no newer
   * bound (the «Идёт сейчас» read, whose only horizon is the `live` state).
   */
  fromInstant: Date | null;
  toInstant: Date | null;
  /**
   * The horizon holds today, so every current эфир is in it whatever day it
   * started ({@link eventStartsInRange}, read at `upcomingAt`).
   */
  running: boolean;
  /** 012 event-kind dictionary SLUGS of the `kind` facet — matched on `events.kind_id`. */
  kindSlugs: string[];
  /** The `format` facet — matched on the event's own `participation_format` column. */
  formats: EventParticipationFormat[];
  q?: string | undefined;
  /** At most this many rows, in `order` — the horizon row cap; omitted = every matching row. */
  limit?: number;
}

/** The `format` facet over the event's own attendance-mode column. */
function formatClause(formats: EventParticipationFormat[]): SQL {
  return inArray(events.participationFormat, formats);
}

@Injectable()
export class DoctorEventsRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: Db) {}

  /**
   * The ONE selection predicate of the Doctor feed — eligibility window,
   * targeting, the `kind` and `format` facets and `q` — of {@link findFeedRows}, which serves the
   * rendered window AND the range beyond it («показать ещё» and its
   * remainder). One builder on purpose: «показать ещё» may only be offered for
   * events the very same predicate would then list, so a divergence here would
   * re-open #1803 (a control leading into an empty widening).
   */
  private feedWhere(filters: DoctorFeedFilters) {
    const where = [
      eq(events.recordStatus, "active"),
      DOCTOR_AUDIENCE,
      // 004 EARS-21 — a schedule set (upcoming, month) also keeps the event
      // cancelled from `published` in its slot; the live and past sets do not.
      listedStateWhere(filters.states, filters.upcomingAt),
    ];
    where.push(...eventStartsInRange(filters, filters.upcomingAt));

    // `specialty=all` drops the restriction entirely rather than passing every
    // id, so an event with no managed row is still readable on that view.
    if (filters.targeting !== null) {
      where.push(eventIsTargeted(this.db, filters.targeting));
    }
    if (filters.onlyEventIds !== undefined) {
      where.push(
        filters.onlyEventIds.length === 0
          ? sql`false`
          : inArray(events.id, [...filters.onlyEventIds]),
      );
    }
    // 019 EARS-17 — the kind facet reads the 012 dictionary: the event's own
    // `kind_id` among the kinds the slugs name (a retired kind is still matched,
    // because the event keeps its reference — EARS-28).
    if (filters.kindSlugs.length > 0) {
      where.push(this.kindClause(filters.kindSlugs));
    }
    // The `format` facet is the event's own column, so a facet-narrowed read
    // and its «показать ещё» probe count the same narrowed set (#1805).
    if (filters.formats.length > 0) {
      where.push(formatClause(filters.formats));
    }
    const search = this.searchClause(filters.q);
    if (search !== undefined) where.push(search);

    return where;
  }

  private searchClause(q: string | undefined): SQL | undefined {
    return textSearchCondition([events.title, events.school], q);
  }

  private kindClause(kindSlugs: string[]): SQL {
    return inArray(
      events.kindId,
      this.db
        .select({ id: eventKinds.id })
        .from(eventKinds)
        .where(inArray(eventKinds.slug, kindSlugs)),
    );
  }

  /**
   * Wave-2 gate §4.3 D9 — the `kind` facet's options over the events the
   * feed predicate selects WITHOUT the kind facet: every 012 kind one of them
   * carries, with `count` = those events under the `format` facet and the
   * search — neither takes a kind off the list (050 EARS-4).
   * The Academy option rule (014-design §9, `academyFacetOptions`): a kind no
   * base event carries is not an option; a zero-yield one stays at `0`. A
   * published or a retired kind is an option under its own title while its
   * events are in the reading; a draft kind never is (012 EARS-28, Amendment
   * — 2026-10-13). Ordered by title, then slug.
   */
  async findKindOptions(
    filters: Omit<DoctorFeedFilters, "kindSlugs" | "limit" | "order">,
  ): Promise<PublicEventFacetOption[]> {
    if (filters.targeting !== null && reachesNoEvent(filters.targeting)) {
      return [];
    }
    const where = this.feedWhere({
      ...filters,
      order: "asc",
      kindSlugs: [],
      formats: [],
      q: undefined,
    });
    const narrowed = and(
      filters.formats.length === 0 ? undefined : formatClause(filters.formats),
      this.searchClause(filters.q),
    );
    const count =
      narrowed === undefined
        ? sql<number>`count(DISTINCT ${events.id})::int`
        : sql<number>`(count(DISTINCT ${events.id}) FILTER (WHERE ${narrowed}))::int`;
    const rows = await this.db
      .select({ slug: eventKinds.slug, title: eventKinds.title, count })
      .from(events)
      .innerJoin(eventKinds, eq(eventKinds.id, events.kindId))
      // 012 EARS-28 / 019 EARS-17 (Amendment — 2026-10-13) — retiring a kind
      // does not take it out of the filter: its events keep the reference and
      // it stays a facet value; a draft kind is never offered.
      .where(and(...where, inArray(eventKinds.status, PUBLIC_KIND_STATUSES)))
      .groupBy(eventKinds.id)
      .orderBy(asc(eventKinds.title), asc(eventKinds.slug));
    return rows.map((row) => facetOption(row));
  }

  /**
   * 019 LD-9 / EARS-9 — whether the «Будущие» feed would list any event of
   * this scope over `reach` (from today on): the feed's ONE predicate
   * ({@link feedWhere}) with no facet applied, asked for one row. The test
   * behind the default scope's fall-back to every specialty — the same
   * states, audience, record-status, start range and targeting restriction the
   * feed reads, so what is «upcoming» here is exactly what the feed lists
   * ({@link eventStartsInRange}).
   */
  async hasUpcomingEventOn(
    targeting: EventTargeting,
    reach: EventHorizonReach,
    now: Date,
  ): Promise<boolean> {
    if (reachesNoEvent(targeting)) return false;
    const rows = await this.db
      .select({ id: events.id })
      .from(events)
      .where(
        and(
          ...this.feedWhere({
            states: UPCOMING_BROADCAST_STATES,
            upcomingAt: now,
            order: "asc",
            targeting,
            ...reach,
            kindSlugs: [],
            formats: [],
          }),
        ),
      )
      .limit(1);
    return rows.length > 0;
  }

  async findFeedRows(filters: DoctorFeedFilters): Promise<DoctorFeedRow[]> {
    // A scope with neither a specialty nor a direction has no events: the same
    // answer without a round trip.
    if (filters.targeting !== null && reachesNoEvent(filters.targeting)) {
      return [];
    }

    const where = this.feedWhere(filters);

    const query = this.db
      .select(FEED_ROW_COLUMNS)
      .from(events)
      .innerJoin(eventKinds, eq(eventKinds.id, events.kindId))
      .where(and(...where))
      .orderBy(...shownOrder(filters.order));
    const rows =
      filters.limit === undefined
        ? await query
        : await query.limit(filters.limit);

    return rows as DoctorFeedRow[];
  }

  /**
   * 024 EARS-58 — the named events a doctor may see, in no order: active, of
   * the doctor audience, in a state with a public page (the month read's set,
   * which keeps the event cancelled from `published`, before and after its
   * start alike). No horizon, targeting or facet applies.
   */
  async findRowsByIds(eventIds: readonly string[]): Promise<DoctorFeedRow[]> {
    if (eventIds.length === 0) return [];
    const rows = await this.db
      .select(FEED_ROW_COLUMNS)
      .from(events)
      .innerJoin(eventKinds, eq(eventKinds.id, events.kindId))
      .where(
        and(
          inArray(events.id, [...eventIds]),
          eq(events.recordStatus, "active"),
          DOCTOR_AUDIENCE,
          listedStateWhere(MONTH_BROADCAST_STATES),
        ),
      );
    return rows as DoctorFeedRow[];
  }

  /**
   * The lead speaker of each event, by the authored ordering (007 LD-1).
   *
   * 012 EARS-24 (#1607) — the single speaker source is the `event_experts` link
   * table. The eligibility predicate mirrors the canonical projection
   * (`SpeakerProjectionRepository.eligibleExpertLinks`) exactly: an ACTIVE link
   * to a `published`, non-retired, non-removed expert. An expert whose display
   * name cannot be assembled is not a public speaker and is skipped, so a
   * corrupted row degrades to «no lead speaker», never to a half-rendered one.
   * The order is the projection's: `position ASC`, then the stable link id.
   */
  async findLeadSpeakers(eventIds: string[]): Promise<Map<string, string>> {
    if (eventIds.length === 0) return new Map();
    const rows = await this.db
      .select({
        eventId: eventExperts.eventId,
        name: sql<
          string | null
        >`CASE WHEN ${experts.familyName} IS NULL OR ${experts.givenName} IS NULL THEN NULL ELSE concat_ws(' ', ${experts.familyName}, ${experts.givenName}, ${experts.patronymic}) END`,
      })
      .from(eventExperts)
      .innerJoin(experts, eq(experts.id, eventExperts.expertId))
      .where(
        and(
          inArray(eventExperts.eventId, eventIds),
          eq(eventExperts.status, "active"),
          isNull(eventExperts.deletedAt),
          eq(experts.status, "published"),
          isNull(experts.deletedAt),
          isNull(experts.contentRemovedAt),
        ),
      )
      .orderBy(
        asc(eventExperts.eventId),
        asc(eventExperts.position),
        asc(eventExperts.id),
      );

    const lead = new Map<string, string>();
    for (const row of rows) {
      if (row.name === null) continue;
      if (!lead.has(row.eventId)) lead.set(row.eventId, row.name);
    }
    return lead;
  }

  /**
   * 019 EARS-2 — the card's source line: the title of the PUBLIC project an
   * event is actively linked to (012 `event_projects`). Public is the one 030
   * EARS-17 predicate `projectPubliclyVisible`: published, not deleted, and
   * holding at least one result — a published project with no result is off
   * every public read, this one included. An event with no public project
   * falls back to its authored `school` in the service. Several links
   * resolve by title order, so the answer is deterministic.
   */
  async findProjectTitles(eventIds: string[]): Promise<Map<string, string>> {
    if (eventIds.length === 0) return new Map();
    const rows = await this.db
      .select({ eventId: eventProjects.eventId, title: projects.title })
      .from(eventProjects)
      .innerJoin(projects, eq(projects.id, eventProjects.projectId))
      .where(
        and(
          inArray(eventProjects.eventId, eventIds),
          eq(eventProjects.status, "active"),
          isNull(eventProjects.deletedAt),
          projectPubliclyVisible,
        ),
      )
      .orderBy(asc(eventProjects.eventId), asc(projects.title));

    const titles = new Map<string, string>();
    for (const row of rows) {
      if (!titles.has(row.eventId)) titles.set(row.eventId, row.title);
    }
    return titles;
  }

  /**
   * Live registrations per event — the «сколько коллег записалось» of EARS-2.
   * Participants only: a staff account's sign-up is not a colleague (#2456).
   */
  countSignUps(eventIds: string[]): Promise<Map<string, number>> {
    return countEventSignUps(this.db, eventIds);
  }
}
