import {
  BadRequestException,
  Controller,
  Get,
  Header,
  Inject,
  NotFoundException,
  Param,
  Query,
  Req,
  UseFilters,
} from "@nestjs/common";
import { callerIsStaff } from "../auth/staff-role.js";
import { ApiOkResponse, ApiQuery } from "@nestjs/swagger";
import type { FastifyRequest } from "fastify";
import {
  type DoctorEventsFeed,
  type EventsLiveRead,
  type DoctorEventsMonthGrid,
  type EventPageView,
  type MonthlyEventCount,
  type ParticipationCta,
  parseDoctorEventsFeedClubs,
  parseDoctorEventsFeedQuery,
  parseDoctorEventsLiveQuery,
  parseDoctorEventsMonthCountsQuery,
  parseDoctorEventsMonthQuery,
  type RawQueryValue,
} from "@ds/schemas";
import { Authz, Public } from "../authz/index.js";
import { EventsService } from "../events/events.service.js";
import {
  EventLiveStripDto,
  EventPageViewDto,
  MonthlyEventCountsDto,
  ParticipationCtaDto,
} from "../events/events.dto.js";
import type { AroundEventRoutes } from "../events/around-event.resolver.js";
import { resolveAroundEvent } from "../events/around-event.resolver.js";
import { DOCTOR_ROUTES } from "../events/host-routes.js";
import { ParticipationService } from "../events/participation.service.js";
import {
  DoctorEventsFeedDto,
  DoctorEventsMonthGridDto,
} from "./doctor-events.dto.js";
import { DoctorEventsService } from "./doctor-events.service.js";
import { SpecialtyProblemFilter } from "./specialties.problem-filter.js";
import { readSpecialtyChoiceCookie } from "./specialty-choice.cookie.js";
import { SpecialtyChoiceService } from "./specialty-choice.service.js";

/**
 * 019 EARS-3 (#1518) — `GET /v1/storefront/doctor/events`, the day-grouped,
 * specialty-targeted feed of the doctor storefront (019-design §7) — and
 * EARS-4 (#1519) `GET …/events/month`, the `MonthGrid` projection of that same
 * read. Both live on ONE controller because they are one host projection with
 * two shapes (LD-3): same targeting, same cookie, same cache posture. The month
 * route serves the month view and the compact month of the one events page
 * (`@ds/events-storefront`, wave-2 gate rows 53, 56) — one contract.
 *
 * ## Host projection, not a second engine
 *
 * The controller does three things and no more: it decodes the URL with the ONE
 * shared query codec (`parseDoctorEventsFeedQuery` in `@ds/schemas`), it names
 * the viewer's specialty — a signed-in doctor's profile specialty, else 017's
 * anonymous-session cookie (019 EARS-3,
 * `SpecialtyChoiceService.targetingReference`) — and it hands both to
 * {@link DoctorEventsService}. Selection, lifecycle and publish
 * visibility stay with 007's aggregate; targeting stays with 017/018's managed
 * rows. Academy's `/v1/public/events` remains its own host projection over the
 * same owners (019-design §1.1, EARS-15).
 *
 * ## Public and session-optional
 *
 * `@Public()` + `@Authz({ access: "public" })`: EARS-12 requires the feed to be
 * FULLY readable with no account, and only the action on a card to need one. The
 * session and the cookie are read when present and their absence simply yields
 * the untargeted read
 * — it never gates the response and no gated payload is delivered to be hidden
 * client-side. A remembered reference that has since left the managed book is
 * therefore DEGRADED to the untargeted read in {@link DoctorEventsService},
 * not refused; the `SpecialtyProblemFilter` here matches the three sibling
 * storefront controllers, so anything this family does still throw leaves as
 * RFC 7807 `application/problem+json`.
 *
 * The response varies with the session and that cookie — both ride in the
 * `Cookie` header — so the cache is `private` with `Vary: Cookie`: a shared cache
 * must never hand one doctor's targeted feed to another visitor.
 */
/**
 * 020 EARS-2 (#1765) — the DOCTOR host's «вокруг события» table, the twin of
 * the Academy one. A speaker's name leads to the expert page of this site (031
 * EARS-16). An event states its school as text, not as a school of 023, and
 * there is no community screen (`#d-community`, unbuilt): a `null` path drops
 * the key, so the page renders plain text — absent, never dead (EARS-2 /
 * EARS-19).
 */
export const DOCTOR_AROUND_ROUTES: AroundEventRoutes = {
  // The event's school is text with no page of its own.
  schoolPath: () => null,
  // Speakers are already only public experts (012 EARS-8), so the page opens.
  expertPath: ({ slug }) => `/experts/${slug}`,
  // No community screen on doctor.school yet (#d-community, unbuilt).
  communityPath: () => null,
};

@Controller({ path: "storefront/doctor/events", version: "1" })
@UseFilters(SpecialtyProblemFilter)
export class DoctorEventsPublicController {
  constructor(
    @Inject(DoctorEventsService)
    private readonly feed: DoctorEventsService,
    // 020 LD-1: the doctor host reads the ONE public event projection and the
    // ONE participation policy of feature 004/020. It owns no read model, no
    // second projection and no storefront-local mapping — if it did, the two
    // hosts could disagree about the same event, which is the whole defect
    // EARS-1 exists to prevent.
    @Inject(EventsService)
    private readonly events: EventsService,
    @Inject(ParticipationService)
    private readonly participation: ParticipationService,
    @Inject(SpecialtyChoiceService)
    private readonly choices: SpecialtyChoiceService,
  ) {}

  /** The ONE specialty resolution of the four targeted reads (019 EARS-3; 017 LD-2). */
  private specialtyOf(req: FastifyRequest): Promise<string | null> {
    return this.choices.targetingReference(
      subOf(req),
      readSpecialtyChoiceCookie(req.headers.cookie),
    );
  }

  /** `GET /v1/storefront/doctor/events` — the bounded-horizon `DayGroup[]` feed. */
  @Get()
  @ApiQuery({ name: "day", required: false })
  @ApiQuery({ name: "tense", required: false, enum: ["upcoming", "past"] })
  @ApiQuery({ name: "from", required: false })
  @ApiQuery({ name: "to", required: false })
  @ApiQuery({ name: "format", required: false, isArray: true, type: String })
  @ApiQuery({ name: "kind", required: false, isArray: true, type: String })
  @ApiQuery({ name: "specialty", required: false, isArray: true, type: String })
  @ApiQuery({ name: "city", required: false, isArray: true, type: String })
  @ApiQuery({ name: "nmo", required: false, type: Boolean })
  @ApiQuery({ name: "free", required: false, type: Boolean })
  @ApiQuery({ name: "q", required: false })
  @ApiQuery({
    name: "clubs",
    required: false,
    description:
      "023 EARS-15: comma-separated event ids, the clubs of a school's modules. Replaces the specialty targeting; an empty value lists no events.",
  })
  @ApiOkResponse({ type: DoctorEventsFeedDto })
  @Public()
  @Header("Cache-Control", "private, max-age=30")
  // The read varies with the session and the specialty cookie, so the browser
  // cache must key on the Cookie header too — without this a specialty change
  // re-serves the previous targeting from the same URL for up to 30s.
  @Header("Vary", "Cookie")
  @Authz({
    access: "public",
    check: "none",
    audit: "none",
    tests: ["EARS-3"],
  })
  async read(
    @Req() req: FastifyRequest,
    @Query() query: Record<string, RawQueryValue>,
  ): Promise<DoctorEventsFeed> {
    const parsed = parseDoctorEventsFeedQuery(query ?? {});
    if (!parsed.success) {
      throw new BadRequestException("invalid doctor events feed query");
    }
    const clubs = parseDoctorEventsFeedClubs(query ?? {});
    if (!clubs.success) {
      throw new BadRequestException("invalid doctor events club filter");
    }

    return this.feed.feed({
      query: parsed.data,
      clubs: clubs.data,
      specialtyReference: await this.specialtyOf(req),
    });
  }

  /**
   * `GET /v1/storefront/doctor/events/month` — the `MonthGrid` of the month
   * view and the compact month of the one events page (wave-2 gate rows 53, 56).
   *
   * There is no `view` query parameter and no `tense`: the view is page state,
   * and the read covers the whole МСК month, past days included (019
   * «Amendment — 2026-10-05»). A malformed `month` is a 400
   * Problem Details at the boundary — unlike the feed's `to=`, a month cannot be
   * clamped to something honest, since there is no nearest month a reader could
   * be assumed to have meant.
   */
  @Get("month")
  @ApiQuery({
    name: "month",
    required: false,
    description: "ISO YYYY-MM; defaults to the current МСК month",
  })
  @ApiQuery({ name: "format", required: false, isArray: true, type: String })
  @ApiQuery({ name: "kind", required: false, isArray: true, type: String })
  @ApiQuery({ name: "specialty", required: false, isArray: true, type: String })
  @ApiQuery({ name: "city", required: false, isArray: true, type: String })
  @ApiQuery({ name: "nmo", required: false, type: Boolean })
  @ApiQuery({ name: "free", required: false, type: Boolean })
  @ApiQuery({ name: "q", required: false })
  @ApiOkResponse({ type: DoctorEventsMonthGridDto })
  @Public()
  @Header("Cache-Control", "private, max-age=30")
  @Header("Vary", "Cookie")
  @Authz({
    access: "public",
    check: "none",
    audit: "none",
    tests: ["EARS-4"],
  })
  async month(
    @Req() req: FastifyRequest,
    @Query() query: Record<string, RawQueryValue>,
  ): Promise<DoctorEventsMonthGrid> {
    const parsed = parseDoctorEventsMonthQuery(query ?? {});
    if (!parsed.success) {
      throw new BadRequestException("invalid doctor events month query");
    }

    return this.feed.month({
      query: parsed.data,
      specialtyReference: await this.specialtyOf(req),
    });
  }

  /**
   * Wave-2 entry gate §4.2 row 54 (PR 2.5) — the doctor month picker's
   * per-month counts, the counterpart of the Academy
   * `GET /v1/public/events/month-counts`: the same `year` and the same
   * `MonthlyEventCount[12]` answer, under the month read's posture (the
   * specialty cookie relay, session-optional, the same `Cache-Control`) and
   * its facets. Declared BEFORE `:idOrSlug`, which would capture the segment.
   */
  @Get("month-counts")
  @ApiQuery({ name: "year", required: true, description: "ISO YYYY" })
  @ApiQuery({ name: "format", required: false, isArray: true, type: String })
  @ApiQuery({ name: "kind", required: false, isArray: true, type: String })
  @ApiQuery({ name: "specialty", required: false, isArray: true, type: String })
  @ApiQuery({ name: "city", required: false, isArray: true, type: String })
  @ApiQuery({ name: "nmo", required: false, type: Boolean })
  @ApiQuery({ name: "free", required: false, type: Boolean })
  @ApiQuery({ name: "q", required: false })
  @ApiOkResponse({ type: MonthlyEventCountsDto })
  @Public()
  @Header("Cache-Control", "private, max-age=30")
  @Header("Vary", "Cookie")
  @Authz({
    access: "public",
    check: "none",
    audit: "none",
    tests: ["EARS-4"],
  })
  async monthCounts(
    @Req() req: FastifyRequest,
    @Query() query: Record<string, RawQueryValue>,
  ): Promise<MonthlyEventCount[]> {
    const parsed = parseDoctorEventsMonthCountsQuery(query ?? {});
    if (!parsed.success) {
      throw new BadRequestException("invalid doctor events month counts query");
    }

    return this.feed.monthCounts({
      query: parsed.data,
      specialtyReference: await this.specialtyOf(req),
    });
  }

  /**
   * 019 EARS-6 (#1521) — `GET /v1/storefront/doctor/events/live`, the
   * «Идёт сейчас» strips that stand above the feed: every targeted эфир
   * running now, earliest first, `[]` when none — the doctor twin of
   * `GET /v1/public/events/live` over the one live resolution (wave-2 gate D5).
   *
   * Declared BEFORE `@Get(":idOrSlug")` so the literal segment keeps winning
   * over the parameter — the same ordering rule `@Get("month")` follows.
   *
   * ## Why it is a route of its own and not a field of the feed
   *
   * Two reasons, both structural. The feed body is targeted but NOT per-viewer,
   * and the strip is per-viewer (its `href` depends on whether this reader holds
   * a registration) — folding it in would poison the feed's `private, max-age=30`
   * cache with one doctor's room link. And the strip is a LIVE fact the host
   * re-reads on its own bounded cadence (`EVENTS_LIVE_REFRESH_SECONDS`);
   * re-reading the whole day-grouped feed every 30 s to refresh one badge would
   * be the cost this split exists to avoid.
   *
   * `@Public()` with an OPTIONAL principal, exactly like the participation
   * sibling: a guest gets a strip pointing at the event page, never a 401 and
   * never a gated payload delivered to be hidden client-side. `no-store`,
   * because the answer varies per viewer AND changes the moment a room closes.
   */
  @Get("live")
  // The applied filter set (#2907): the strip reads the specialty scope and
  // the facets the feed below it reads — absent = «моя и смежные», no facet.
  @ApiQuery({ name: "format", required: false, isArray: true, type: String })
  @ApiQuery({ name: "kind", required: false, isArray: true, type: String })
  @ApiQuery({ name: "specialty", required: false, isArray: true, type: String })
  @ApiQuery({ name: "city", required: false, isArray: true, type: String })
  @ApiQuery({ name: "nmo", required: false, type: Boolean })
  @ApiQuery({ name: "free", required: false, type: Boolean })
  @ApiQuery({ name: "q", required: false })
  // `LiveStrip[]` (`EventsLiveReadSchema`): «nothing is live» — the most
  // common answer — is `[]`, a value of the same contract, never a null.
  @ApiOkResponse({ type: EventLiveStripDto, isArray: true })
  @Public()
  @Header("Cache-Control", "private, no-store")
  @Authz({
    access: "public",
    check: "none",
    audit: "none",
    tests: ["EARS-6"],
  })
  async live(
    @Req() req: FastifyRequest,
    @Query() query: Record<string, RawQueryValue>,
  ): Promise<EventsLiveRead> {
    const parsed = parseDoctorEventsLiveQuery(query ?? {});
    if (!parsed.success) {
      throw new BadRequestException("invalid doctor events live query");
    }
    return this.feed.live({
      query: parsed.data,
      specialtyReference: await this.specialtyOf(req),
      routes: DOCTOR_ROUTES,
      sub: subOf(req),
      staff: callerIsStaff(req),
    });
  }

  /**
   * 020 EARS-1 (#1764) — `GET /v1/storefront/doctor/events/:idOrSlug`, the
   * doctor storefront's read of ONE event.
   *
   * It delegates to feature 004's `EventsService.publicEventPage` and returns
   * its result unchanged: no second read model, no second projection, no
   * storefront-local mapping. That is what makes «the two hosts return
   * content-identical bodies for the same event» a structural property rather
   * than a test that has to be re-proved after every edit — there is exactly one
   * body to return. The storefront IS the envelope (header, nav, copy defaults),
   * and the envelope is the host's, not a field of the read.
   *
   * Public and cacheable on the same terms as the Academy route: the body has no
   * per-viewer variation (the per-viewer part is the sibling `…/participation`
   * read), so a shared cache is safe. Declared AFTER `@Get("month")` so the
   * literal segment keeps winning over this parameter.
   */
  @Get(":idOrSlug")
  @ApiOkResponse({ type: EventPageViewDto })
  @Public()
  @Header("Cache-Control", "public, max-age=30")
  @Authz({
    access: "public",
    check: "none",
    audit: "none",
    tests: ["EARS-1"],
  })
  async event(@Param("idOrSlug") idOrSlug: string): Promise<EventPageView> {
    const found = await this.events.publicEventPage(idOrSlug);
    // The visibility policy is 004's and is applied in the service: a `draft` or
    // unknown event is not-found on BOTH hosts identically, so the doctor
    // storefront cannot become the oracle the Academy route refuses to be
    // (004 EARS-6).
    if (!found) throw new NotFoundException("event not found");
    // 020 EARS-2: the ONE link policy, handed THIS host's route table. Both
    // hosts resolve every key absent today, so the two bodies stay identical.
    return { ...found, links: resolveAroundEvent(found, DOCTOR_AROUND_ROUTES) };
  }

  /**
   * 020 EARS-1 / LD-2 (#1764) — `GET /v1/storefront/doctor/events/:idOrSlug/participation`,
   * the doctor twin of the Academy participation route. Same
   * {@link ParticipationService}, same policy function, same six actions; the
   * only difference is {@link DOCTOR_ROUTES}, this host's own paths.
   *
   * `@Public()` with an OPTIONAL principal (a guest is told «Участвовать», not
   * 401) and `no-store`, because the answer varies per viewer.
   */
  @Get(":idOrSlug/participation")
  @ApiOkResponse({ type: ParticipationCtaDto })
  @Public()
  @Header("Cache-Control", "private, no-store")
  @Authz({
    access: "public",
    check: "none",
    audit: "none",
    tests: ["EARS-1"],
  })
  async participationCta(
    @Param("idOrSlug") idOrSlug: string,
    @Req() req: FastifyRequest,
  ): Promise<ParticipationCta> {
    const cta = await this.participation.cta(
      idOrSlug,
      DOCTOR_ROUTES,
      subOf(req),
      callerIsStaff(req),
    );
    if (!cta) throw new NotFoundException("event not found");
    return cta;
  }
}

/** The OPTIONAL session subject — `undefined` for a guest; these routes are public. */
function subOf(req: FastifyRequest): string | undefined {
  return (req as { user?: { sub?: string } }).user?.sub;
}
