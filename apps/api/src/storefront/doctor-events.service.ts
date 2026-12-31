import { Inject, Injectable } from "@nestjs/common";
import {
  type DoctorEventCard,
  type DoctorEventDayGroup,
  type DoctorEventFacetOptions,
  type DoctorEventsFeed,
  type DoctorEventsFeedQuery,
  type DoctorEventsLiveQuery,
  type DoctorEventsFeedTargeting,
  type DoctorEventsMonthCountsQuery,
  type DoctorEventsMonthGrid,
  type DoctorEventsMonthQuery,
  type MonthlyEventCount,
  type EventsLiveRead,
  doctorEventsFeedDayOf,
  doctorEventsMonthDayList,
  doctorEventsMonthFacets,
  doctorEventsMonthFirstDay,
  doctorEventsMonthNextFirstDay,
  doctorEventsMonthOf,
  formatDoctorEventsFeedDayLabel,
  MONTH_BROADCAST_STATES,
  PAST_BROADCAST_STATES,
  UPCOMING_BROADCAST_STATES,
} from "@ds/schemas";
import { eventEconomyFacts } from "../events/event-economy-facts.js";
import {
  boundEventHorizonRows,
  clampRequestedEdge,
  EVENT_HORIZON_READ_ORDER,
  EVENT_HORIZON_ROW_CAP,
  type EventHorizonReach,
  eventHorizonWindow,
  eventHorizonReachingFirstMatch,
  holdBackEventHorizonRows,
  eventHorizonTenseReach,
  eventHorizonUpcomingReach,
  resolveEventHorizonBeyond,
  resolveEventHorizonFromData,
} from "../events/event-horizon.js";
import { EventsLiveService } from "../events/events-live.service.js";
import type { EventTargeting } from "../events/event-targeting.js";
import { eventHasPassed } from "../events/still-to-come.js";
import { denseMonthlyCounts, tallyMonths } from "../events/monthly-counts.js";
import type { ParticipationRoutes } from "../events/participation-cta.resolver.js";
import { RecordingsProjectionService } from "../recordings/recordings.projection.js";
import {
  type DoctorFeedFilters,
  type DoctorFeedRow,
  DoctorEventsRepository,
} from "./doctor-events.repository.js";
import { SpecialtyError } from "./specialties.errors.js";
import { TargetingService } from "./targeting.service.js";

/**
 * 019 EARS-3 (#1518) — the day-grouped, specialty-targeted read — and
 * EARS-4 (#1519), the `MonthGrid` projection of the SAME read (see
 * {@link DoctorEventsService.month}).
 *
 * ## What this service is allowed to decide
 *
 * The horizon, the day grouping and the envelope. That is all. Targeting is
 * ASKED of 017's {@link TargetingService} (#1484), which resolves the managed
 * specialty → own direction → adjacent direction chain over 018's authored
 * adjacency rows (#1483) and the specialties adjacent through it. This service never compares two names, never computes
 * a likeness and holds no fallback that would widen a specialty with no
 * adjacency rows: such a specialty simply contributes an EMPTY adjacency list
 * and the feed then carries only that specialty's own events (@EARS-3 @failure).
 *
 * ## Why there is no ranking
 *
 * The order IS the calendar. Day groups ascend by day, items ascend by start
 * instant, and the response schema is `.strict()` — there is no field a score
 * could be written into and no code path that would compute one (EARS-3).
 *
 * ## Card fields
 *
 * `format` is the event's own attendance mode (`online | offline | hybrid`) and
 * `kind` its 012 event-kind dictionary entry `{ id, slug, title }` (019
 * amendment, 012 EARS-28) — both authored on the event, never derived from its
 * directions. `source` is the published project the event is linked to, falling
 * back to the authored `school`. НМО and the Pul cost come from
 * `eventEconomyFacts` (`../events/event-economy-facts.ts`), the one module the
 * 020 event page reads them from too (#1766), so a card and the page it opens
 * can never disagree. The feed reads only `audience = doctors` events (012
 * LD-12): an Academy (`experts`) event never reaches it.
 */
@Injectable()
export class DoctorEventsService {
  constructor(
    @Inject(DoctorEventsRepository)
    private readonly repository: DoctorEventsRepository,
    @Inject(TargetingService)
    private readonly targeting: TargetingService,
    // 019 EARS-6 (#1521) + wave-2 gate D5: the live strips come from the ONE
    // live resolution both storefronts share; this service hands it only the
    // doctor audience, the targeting and the doctor route table.
    @Inject(EventsLiveService)
    private readonly liveEvents: EventsLiveService,
    // Wave-2 gate rows 10, 31: a recorded card carries the ONE 014 recording
    // projection the Academy past card carries, so both hosts apply one
    // playability rule.
    @Inject(RecordingsProjectionService)
    private readonly recordings: RecordingsProjectionService,
  ) {}

  async feed(input: {
    query: DoctorEventsFeedQuery;
    /** The remembered specialty of the 017 anonymous session / profile; `null` for a visitor who has not chosen. */
    specialtyReference: string | null;
    /** 023 EARS-15 — the only events to list, in place of the targeting; empty = none, absent = no such filter. */
    clubs?: readonly string[] | undefined;
    now?: Date;
  }): Promise<DoctorEventsFeed> {
    const now = input.now ?? new Date();
    const today = doctorEventsFeedDayOf(now);
    const { query, clubs } = input;

    const { targeting, reach: targeted } =
      clubs === undefined
        ? await this.resolveTargeting(query, input.specialtyReference, now)
        : untargeted();

    // Row 30 — the tense is the lifecycle split the Academy listing applies,
    // shown in its own order: «Будущие» soonest first, «Прошедшие» newest first.
    const tenseRead = {
      states:
        query.tense === "past"
          ? PAST_BROADCAST_STATES
          : UPCOMING_BROADCAST_STATES,
      // 004 EARS-21 (#4636) — «Будущие» drops a cancelled event at its start.
      upcomingAt: query.tense === "past" ? null : now,
      order: query.tense === "past" ? "desc" : "asc",
      onlyEventIds: clubs,
    } as const;
    // The feed predicate AND the card facets the window obeys — what the
    // default «Прошедшие» screen counts (LD-2) and, #1803 + gate rows 30, 32,
    // what the next bound and the remainder are asked of.
    const listShownIn = async (range: EventHorizonReach) => {
      const rangeRows = await this.repository.findFeedRows({
        ...tenseRead,
        targeting: targeted,
        ...range,
        kindSlugs: query.kind,
        formats: query.format,
        q: query.q,
      });
      return applyCardFacets(
        rangeRows.map((row) => ({
          ...cardFacetsOf(row),
          shownAt: row.shownAt,
        })),
        query,
      ).map((row) => row.shownAt);
    };
    const requested = await resolveEventHorizonFromData(
      query,
      today,
      listShownIn,
    );
    const read = await this.repository.findFeedRows({
      ...tenseRead,
      targeting: targeted,
      ...eventHorizonWindow(requested, query.tense, today),
      kindSlugs: query.kind,
      formats: query.format,
      q: query.q,
      // Read from the moving edge, so the cap keeps the batch just asked for;
      // the bound hands the rows back in the tense's display order.
      order: EVENT_HORIZON_READ_ORDER[query.tense],
      limit: EVENT_HORIZON_ROW_CAP + 1,
    });
    // One response stays bounded; the extent it echoes is the one it holds.
    const bounded = boundEventHorizonRows(requested, query.tense, read);
    const rows = bounded.rows;

    const cards = await this.toCards(rows);
    // «Будущие» counts exactly (019 LD-2): the latest events of the extent's
    // last day past its `count` wait for the next step.
    const filtered = holdBackEventHorizonRows(
      applyCardFacets(cards, query),
      requested.heldBack,
    );

    const days = groupByDay(rows, filtered);
    // The next cursor («Будущие» `count`, «Прошедшие» an older `from`) and
    // the remainder — the one resolution both storefronts share.
    const beyond = await resolveEventHorizonBeyond(
      bounded.horizon,
      query.tense,
      listShownIn,
      { count: filtered.length, heldBack: requested.heldBack },
      today,
    );

    // #1973 — an empty default window under matches beyond opens on the
    // first match: the same read over the bound «Показать ещё» would name.
    const reach = eventHorizonReachingFirstMatch(
      query,
      filtered.length,
      beyond,
    );
    if (reach !== null) {
      return this.feed({ ...input, now, query: { ...query, ...reach } });
    }

    // Wave-2 gate §4.3 D9 — the facet panel's options over the tense's whole
    // reach (the window plus every widening), under the feed's targeting and
    // `q`; each option counted under the OTHER facets' selection.
    const facets = await this.facetOptions(
      query,
      { ...tenseRead, targeting: targeted },
      eventHorizonTenseReach(requested, query.tense, today),
    );

    return {
      tense: query.tense,
      // Wave-2 gate §4.3 D10 — the day this read resolved its horizon
      // against; the page takes its one today from here.
      today,
      facets,
      ...clampRequestedEdge(bounded.horizon, query.tense, rows, query, beyond),
      days,
      totalCount: filtered.length,
      total: filtered.length + beyond.remaining,
      // «показать ещё» is a URL edit, not a client paging state (LD-2/EARS-8):
      // the server names the next cursor, the client writes it into the address.
      nextCount: beyond.nextCount,
      nextFrom: beyond.nextFrom,
      remaining: beyond.remaining,
      nextBatch: beyond.nextBatch,
      targeting,
    };
  }

  /**
   * 019 EARS-4 (#1519) — the `MonthGrid` of
   * `GET /v1/storefront/doctor/events/month`: one cell per calendar day of the
   * month, over the SAME targeted read the day feed serves (019-design §3).
   *
   * ## Why the counts cannot drift from the feed
   *
   * Because there is no second selection path. The month read resolves
   * targeting with {@link resolveTargeting}, selects rows with the SAME
   * `findFeedRows` and filters them with the SAME `applyCardFacets` over the
   * SAME `cardFacetsOf` projection the feed uses — only the horizon differs,
   * and the grouping key is the same МСК day. A grid count and the size of the
   * feed's day group for that day are therefore the same number by
   * construction rather than by a test that would have to be re-proved on
   * every mapper change.
   *
   * ## One aggregate read, never a query per day
   *
   * The whole month is ONE `findFeedRows` call. Thirty round trips for thirty
   * cells would be the shape this explicitly is not.
   *
   * ## The whole month, past days included (019 «Amendment — 2026-10-05»)
   *
   * The month view is a view of the same page (wave-2 gate rows 51, 53): its
   * grid shows the month's past events as muted pills beside the scheduled
   * and live ones, so the read covers the whole МСК month in the
   * `MONTH_BROADCAST_STATES` publish window — the Academy month read's set.
   * `entries` carries those events (the pills); `hasLive` is the same
   * `state: "live"` the card carries — 006's lifecycle, never a start time
   * compared in code.
   */
  async month(input: {
    query: DoctorEventsMonthQuery;
    specialtyReference: string | null;
    now?: Date;
  }): Promise<DoctorEventsMonthGrid> {
    const now = input.now ?? new Date();
    const today = doctorEventsFeedDayOf(now);
    const month = input.query.month ?? doctorEventsMonthOf(today);

    const facets = doctorEventsMonthFacets(input.query);
    const { targeting, reach } = await this.resolveTargeting(
      facets,
      input.specialtyReference,
      now,
    );
    const rows = await this.monthWindowRows(
      facets,
      reach,
      doctorEventsMonthFirstDay(month),
      doctorEventsMonthNextFirstDay(month),
    );

    const counts = new Map<string, { count: number; hasLive: boolean }>();
    for (const row of rows) {
      const day = doctorEventsFeedDayOf(row.shownAt);
      const cell = counts.get(day) ?? { count: 0, hasLive: false };
      cell.count += 1;
      if (row.state === "live") cell.hasLive = true;
      counts.set(day, cell);
    }

    return {
      month,
      today,
      // Every day of the month is emitted, `count: 0` included, so a host
      // renders the grid straight from the response (019-design §3).
      days: doctorEventsMonthDayList(month).map((date) => ({
        date,
        count: counts.get(date)?.count ?? 0,
        hasLive: counts.get(date)?.hasLive ?? false,
      })),
      entries: rows.map((row) => ({
        id: row.id,
        slug: row.slug,
        title: row.title,
        school: row.school,
        startsAt: row.startsAt.toISOString(),
        state: row.state,
        participationFormat: row.participationFormat,
        venueCity: row.venueCity,
        venueTimeZone: row.venueTimeZone,
      })),
      targeting,
    };
  }

  /**
   * Wave-2 entry gate row 54 (PR 2.5) — the doctor month picker's per-month
   * counts of `GET /v1/storefront/doctor/events/month-counts`, the
   * counterpart of the Academy `month-counts`: 12 dense rows for the МСК
   * year. Each row is the size of that month's {@link month} grid for the same
   * targeting and facets — the SAME window selection ({@link monthWindowRows})
   * over the year, bucketed by the same МСК month, so the picker and the grid
   * cannot disagree.
   */
  async monthCounts(input: {
    query: DoctorEventsMonthCountsQuery;
    specialtyReference: string | null;
  }): Promise<MonthlyEventCount[]> {
    const facets = doctorEventsMonthFacets(input.query);
    const { reach } = await this.resolveTargeting(
      facets,
      input.specialtyReference,
      new Date(),
    );
    const year = Number(input.query.year);
    const rows = await this.monthWindowRows(
      facets,
      reach,
      `${year}-01-01`,
      `${year + 1}-01-01`,
    );
    return denseMonthlyCounts(
      tallyMonths(
        rows.map((row) =>
          Number(doctorEventsFeedDayOf(row.shownAt).slice(5, 7)),
        ),
      ),
    );
  }

  /**
   * The month read's selection over `[fromDay, toDay)` МСК: the feed's ONE
   * predicate (`findFeedRows`) in the `MONTH_BROADCAST_STATES` window, then the
   * feed's card facets over the feed's `cardFacetsOf` projection. Shared by
   * the grid and the per-month counts.
   */
  private async monthWindowRows(
    facets: ReturnType<typeof doctorEventsMonthFacets>,
    targeting: EventTargeting | null,
    fromDay: string,
    toDay: string,
  ): Promise<DoctorFeedRow[]> {
    const rows = await this.repository.findFeedRows({
      states: MONTH_BROADCAST_STATES,
      upcomingAt: null,
      order: "asc",
      targeting,
      fromInstant: new Date(`${fromDay}T00:00:00+03:00`),
      toInstant: new Date(`${toDay}T00:00:00+03:00`),
      // The grid places every эфир, a running one too, on its start day.
      running: false,
      kindSlugs: facets.kind,
      formats: facets.format,
      q: facets.q,
    });
    return applyCardFacets(
      rows.map((row) => ({ ...cardFacetsOf(row), row })),
      facets,
    ).map(({ row }) => row);
  }

  /**
   * 019 EARS-6 (#1521) — «Идёт сейчас» on the doctor storefront: every targeted
   * эфир running right now, earliest start first, `[]` when none (wave-2 gate
   * §4.2, D5). The selection, the entry policy and the counts are the shared
   * {@link EventsLiveService}'s; this method contributes the doctor's own
   * inputs — the `doctors` audience and the page's WHOLE applied filter set
   * (019 «Amendment — 2026-10-13», #2907): the targeting the feed resolves for
   * the specialty scope, and the feed's ONE predicate (`findFeedRows` +
   * `applyCardFacets`) over the `live` state for `kind` / `format` / `q` and
   * the card facets — so an эфир badged live in the feed below is never
   * missing from the strip, and the strip never shows one the feed hides.
   */
  async live(input: {
    /** The applied filter set — the feed read's own specialty scope and facets. */
    query: DoctorEventsLiveQuery;
    /** The remembered specialty of the 017 anonymous session; `null` degrades to the untargeted read. */
    specialtyReference: string | null;
    /** The calling host's route table — the only host-specific thing in this read. */
    routes: ParticipationRoutes;
    /** The authenticated subject, absent for a guest. */
    sub?: string | undefined;
    /** 019 EARS-30 — the caller's session carries a staff role. */
    staff?: boolean | undefined;
    now?: Date;
  }): Promise<EventsLiveRead> {
    // The strip follows the scope the feed below EFFECTIVELY reads — the
    // LD-9 fall-back to every specialty included (019 «Amendment —
    // 2026-10-13», #2907), so it runs the feed's own targeting resolution.
    const { query } = input;
    const { reach: targeting } = await this.resolveTargeting(
      query,
      input.specialtyReference,
      input.now ?? new Date(),
    );
    const rows = await this.repository.findFeedRows({
      states: ["live"],
      upcomingAt: null,
      order: "asc",
      targeting,
      fromInstant: null,
      toInstant: null,
      running: false,
      kindSlugs: query.kind,
      formats: query.format,
      q: query.q,
    });
    const onlyEventIds = new Set(
      applyCardFacets(
        rows.map((row) => ({ ...cardFacetsOf(row), id: row.id })),
        query,
      ).map((row) => row.id),
    );
    return this.liveEvents.live({
      audience: "doctors",
      targeting,
      routes: input.routes,
      sub: input.sub,
      staff: input.staff,
      onlyEventIds,
    });
  }

  /**
   * The read's targeting. `defaultScopeEmpty` describes the VISITOR, not the
   * query (019 LD-9 / EARS-9): whether the visitor's default «Моя и смежные»
   * — own and adjacent, by specialty link or by direction — holds no upcoming
   * doctors event. It
   * is reported on every read, whatever scope the URL names, so the page knows
   * this visitor's default scope. Only an ABSENT `specialty` — the default
   * «Моя и смежные» — falls back to every specialty on it; an explicit
   * `specialty` (`mine-and-adjacent` included) is never replaced. «Upcoming»
   * is exactly what the default «Будущие» feed lists: its states and its
   * reach from `today` 00:00 МСК on.
   */
  private async resolveTargeting(
    query: Pick<DoctorEventsFeedQuery, "specialty">,
    remembered: string | null,
    now: Date,
  ): Promise<ResolvedScope> {
    const today = doctorEventsFeedDayOf(now);
    const own = await this.resolveScope("mine-and-adjacent", remembered);
    const defaultScopeEmpty =
      own.reach !== null &&
      !(await this.repository.hasUpcomingEventOn(
        own.reach,
        eventHorizonUpcomingReach(today, today),
        now,
      ));
    if (query.specialty === undefined) {
      if (!defaultScopeEmpty) return own;
      return untargeted(own.targeting.specialtyReference, true);
    }
    const scope =
      query.specialty === "mine-and-adjacent"
        ? own
        : await this.resolveScope(query.specialty, remembered);
    return {
      reach: scope.reach,
      targeting: { ...scope.targeting, defaultScopeEmpty },
    };
  }

  private async resolveScope(
    specialty: NonNullable<DoctorEventsFeedQuery["specialty"]>,
    remembered: string | null,
  ): Promise<ResolvedScope> {
    if (specialty === "all") {
      return untargeted();
    }

    const references = Array.isArray(specialty)
      ? specialty
      : remembered === null
        ? []
        : [remembered];

    // A visitor who has chosen no specialty is not silently targeted on a guess
    // — the read degrades to the untargeted one, which is the readable-for-a-
    // guest posture of EARS-12.
    if (references.length === 0) {
      return untargeted();
    }

    const directionIds = new Set<string>();
    const adjacentDirectionIds = new Set<string>();
    const specialtyIds = new Set<string>();
    let mode: DoctorEventsFeedTargeting["mode"] = "general";
    let resolvedAny = false;

    for (const reference of references) {
      // A reference that has left the managed book DEGRADES the read, it never
      // refuses it. `__Host-ds_specialty` carries a one-year max-age against a
      // managed table, so a stale remembered reference is routine rather than
      // adversarial — and EARS-12 makes the feed fully readable with no account
      // at all. This is the same clamp-don't-reject posture `resolveHorizon`
      // applies to a hand-edited `to=`.
      const set = await this.resolveOrDegrade(reference);
      if (set === null) continue;
      resolvedAny = true;
      if (set.mode === "targeted") {
        mode = "targeted";
        specialtyIds.add(set.primary.id);
      }
      for (const direction of set.directions) directionIds.add(direction.id);
      // An explicit `specialty=<ids>` pick is the doctor asking for THOSE
      // specialties; the adjacency widening belongs to «моя и смежные».
      if (!Array.isArray(specialty)) {
        for (const direction of set.adjacentDirections) {
          adjacentDirectionIds.add(direction.id);
        }
        for (const row of await this.targeting.adjacentSpecialties(set)) {
          specialtyIds.add(row.id);
        }
      }
    }

    // Every reference left the book: report the untargeted read honestly rather
    // than a `targeted`/`general` envelope over an empty direction set, which
    // would render as «ничего не найдено» instead of the general feed.
    if (!resolvedAny) {
      return untargeted();
    }

    for (const id of directionIds) adjacentDirectionIds.delete(id);

    return {
      targeting: {
        mode,
        specialtyReference: Array.isArray(specialty)
          ? specialty.join(",")
          : remembered,
        directionIds: [...directionIds],
        adjacentDirectionIds: [...adjacentDirectionIds],
        defaultScopeEmpty: false,
      },
      reach: {
        directionIds: [...directionIds, ...adjacentDirectionIds],
        specialtyIds: [...specialtyIds],
      },
    };
  }

  /**
   * Resolve one specialty reference, or `null` when it names no member of the
   * closed book. Only that ONE semantic refusal is absorbed — every other
   * failure (a database fault, a bug in the traversal) still propagates, so the
   * degradation cannot hide a broken read behind a plausible-looking feed.
   */
  private async resolveOrDegrade(reference: string) {
    try {
      return await this.targeting.resolve(reference);
    } catch (error) {
      if (
        error instanceof SpecialtyError &&
        error.errorCode === "SPECIALTY_NOT_IN_BOOK"
      ) {
        return null;
      }
      throw error;
    }
  }

  /**
   * The doctor facet options (wave-2 gate §4.3 D9). `kind` is the Academy SQL
   * option rule over the feed's own predicate (014-design §9): counted under
   * the `format` facet in SQL, and under the constant card facts
   * (`nmo` / `free` / `city`) — which hold for every event or for none, so a
   * selection they reject zeroes every count. `city` gets no option here:
   * the facet comes with the settlement of #4952 (019 LD-4).
   */
  private async facetOptions(
    query: DoctorEventsFeedQuery,
    base: Pick<
      DoctorFeedFilters,
      "states" | "upcomingAt" | "targeting" | "onlyEventIds"
    >,
    reach: EventHorizonReach,
  ): Promise<DoctorEventFacetOptions> {
    const kind = await this.repository.findKindOptions({
      ...base,
      ...reach,
      formats: query.format,
      q: query.q,
    });
    const factsHold = constantCardFactsMatch(query);
    return {
      kind: kind.map((option) => ({
        ...option,
        count: factsHold ? option.count : 0,
      })),
      city: [],
    };
  }

  /**
   * 024 EARS-58 — the feed's own cards of the named events, for a read that
   * refers to events instead of listing them (the events of a lesson). An
   * event a doctor may not see has no entry. A passed event ({@link
   * eventHasPassed}) has the past card — a `published` one included, which the
   * feed lists in neither tense.
   */
  async cardsByIds(
    eventIds: readonly string[],
    now: Date,
  ): Promise<Map<string, DoctorEventCard>> {
    const cards = await this.toCards(
      await this.repository.findRowsByIds(eventIds),
      (row) => eventHasPassed(row, now),
    );
    return new Map(cards.map((card) => [card.id, card]));
  }

  /** `isPast` decides the past card and its recording; the feed's own reads go by the state alone. */
  private async toCards(
    rows: DoctorFeedRow[],
    isPast: (row: DoctorFeedRow) => boolean = (row) => isEnded(row.state),
  ): Promise<DoctorEventCard[]> {
    const ids = rows.map((row) => row.id);
    const pastIds = new Set(rows.filter(isPast).map((row) => row.id));
    const [speakers, projectTitles, signUps, recordings] = await Promise.all([
      this.repository.findLeadSpeakers(ids),
      this.repository.findProjectTitles(ids),
      // 019 EARS-19 (#2913) — an event whose operator hid the count is not
      // counted at all; its card serves `null`, never a number hidden later.
      this.repository.countSignUps(
        rows.filter((row) => !row.hideSignUpCount).map((row) => row.id),
      ),
      // The batch form — ONE statement for the whole page, never per card.
      this.recordings.resolveRecordingProjections([...pastIds]),
    ]);

    return rows.map((row) => ({
      id: row.id,
      // The slug travels as its own field AND as the minted `href`: 019 EARS-12
      // builds the guest `?resume=<slug>` return target from it, and a host that
      // had to slice it back out of `href` would be re-deriving an identifier.
      slug: row.slug,
      href: `/events/${row.slug}`,
      startsAt: row.startsAt.toISOString(),
      endsAt: new Date(
        row.startsAt.getTime() + row.durationMin * 60_000,
      ).toISOString(),
      // 019 amendment — the event's own attendance mode (in the facet fields)
      // and its 012 kind (`{ id, slug, title }`; the slug is the `?kind=` facet
      // vocabulary).
      ...cardFacetsOf(row),
      // 019 EARS-2 — the event's own city, in the format mark of the card.
      ...(row.venueCity === null ? {} : { city: row.venueCity }),
      venueTimeZone: row.venueTimeZone,
      kind: row.kind,
      title: row.title,
      speaker: speakers.get(row.id) ?? "",
      // The published project the event belongs to; `school` until linked.
      source: projectTitles.get(row.id) ?? row.school,
      signUpCount: row.hideSignUpCount ? null : (signUps.get(row.id) ?? 0),
      // 014 EARS-26 (#1741): `in_archive` is the legacy machine's «this эфир
      // happened and its recording is published» — the same fact `ended` carries
      // on the platform machine — so it projects to the SAME `recorded` card.
      // A separate card state would be the second surface 014-design §3.1
      // forbids.
      // 004 EARS-21 — an event cancelled from `published` keeps its slot as
      // its own `cancelled` card: no live signal, no participation affordance.
      state:
        row.state === "live"
          ? "live"
          : row.state === "cancelled"
            ? "cancelled"
            : pastIds.has(row.id)
              ? "recorded"
              : "normal",
      // Whether that recording is PLAYABLE is not this service's call: the card
      // carries the 014 projection and the shared package applies the one rule
      // (`isRecordingPlayable`) on both hosts (gate rows 10, 31).
      ...(pastIds.has(row.id) ? { recording: recordings.get(row.id)! } : {}),
    }));
  }
}

/**
 * One read's applied scope: what the response reports and what the query
 * restricts by (`null` = not targeted). The specialties of the scope stay in
 * `reach`: the reported targeting is the published contract of the feed.
 */
interface ResolvedScope {
  targeting: DoctorEventsFeedTargeting;
  reach: EventTargeting | null;
}

/** The read over every doctors event. */
function untargeted(
  specialtyReference: string | null = null,
  defaultScopeEmpty = false,
): ResolvedScope {
  return {
    targeting: {
      mode: "all",
      specialtyReference,
      directionIds: [],
      adjacentDirectionIds: [],
      defaultScopeEmpty,
    },
    reach: null,
  };
}

function isEnded(state: DoctorFeedRow["state"]): boolean {
  return state === "ended" || state === "in_archive";
}

/** The card fields the facets read — ONE projection for a card and for a row beyond the window. */
type CardFacetFields = Pick<DoctorEventCard, "format" | "nmo" | "pulCost">;

function cardFacetsOf(row: DoctorFeedRow): CardFacetFields {
  return { format: row.participationFormat, ...eventEconomyFacts() };
}

/**
 * The card-level facets — the ones 007 does not yet author as columns
 * (`nmo` / `free` / `city`; `format` and `kind` are columns and live in the SQL
 * predicate). Today they are constant facts of every event
 * ({@link eventEconomyFacts}), so they keep or drop a read whole and never
 * change which bound «показать ещё» names. ONE predicate, shared by the day
 * feed and the month grid (019-design §3, EARS-4).
 */
function applyCardFacets<T extends CardFacetFields>(
  cards: T[],
  facets: Pick<DoctorEventsFeedQuery, "nmo" | "free" | "city">,
): T[] {
  return cards.filter((card) => {
    if (facets.nmo === true && !card.nmo) return false;
    if (facets.free === true && card.pulCost !== 0) return false;
    // The city facet has no source yet (019 LD-4): it will compare the
    // settlement, not the name on the card, because names repeat (#4952).
    return facets.city.length === 0;
  });
}

/** Whether the constant card facts pass the read's card-level facets. */
function constantCardFactsMatch(
  facets: Pick<DoctorEventsFeedQuery, "nmo" | "free" | "city">,
): boolean {
  return (
    applyCardFacets(
      [{ format: "online" as const, ...eventEconomyFacts() }],
      facets,
    ).length === 1
  );
}

/** Chronological rows → day groups. A day with no surviving card is not emitted. */
function groupByDay(
  rows: DoctorFeedRow[],
  cards: DoctorEventCard[],
): DoctorEventDayGroup[] {
  const shownAt = new Map(rows.map((row) => [row.id, row.shownAt]));
  const groups: DoctorEventDayGroup[] = [];

  for (const card of cards) {
    const instant = shownAt.get(card.id);
    if (instant === undefined) continue;
    const day = doctorEventsFeedDayOf(instant);
    const last = groups.at(-1);
    if (last?.day === day) last.items.push(card);
    else {
      groups.push({
        day,
        label: formatDoctorEventsFeedDayLabel(day),
        items: [card],
      });
    }
  }

  return groups;
}
