import {
  BadRequestException,
  Controller,
  Get,
  Header,
  NotFoundException,
  Param,
  Query,
  Req,
} from "@nestjs/common";
import { callerIsStaff } from "../auth/staff-role.js";
import type { FastifyRequest } from "fastify";
import {
  ApiExtraModels,
  ApiOkResponse,
  ApiQuery,
  getSchemaPath,
} from "@nestjs/swagger";
import {
  type AcademyEventFacets,
  DoctorEventsMonthCountsQuerySchema,
  DoctorEventsMonthSchema,
  type EventsLiveRead,
  hasAcademyEventFacets,
  parseAcademyEventFacets,
  type RawQueryValue,
  type MonthBroadcastEntry,
  type MonthlyEventCount,
  type ParticipationCta,
  type PublicEventPage,
  type PublicEventListingPage,
  PublicEventListingQuerySchema,
  type UpcomingBroadcastCard,
} from "@ds/schemas";
import { Authz, Public } from "../authz/index.js";
import { EventsService } from "./events.service.js";
import { InvalidEventListingCursorError } from "./events.service.js";
import {
  EventLiveStripDto,
  MonthBroadcastListDto,
  MonthlyEventCountsDto,
  ParticipationCtaDto,
  PublicEventListingPageDto,
  UpcomingBroadcastListDto,
} from "./events.dto.js";
import type { AroundEventRoutes } from "./around-event.resolver.js";
import { resolveAroundEvent } from "./around-event.resolver.js";
import { ACADEMY_ROUTES } from "./host-routes.js";
import { ParticipationService } from "./participation.service.js";
import { EventsLiveService } from "./events-live.service.js";

/**
 * 020 EARS-2 (#1765) — the ACADEMY host's «вокруг события» table. A speaker's
 * name leads to the expert page (031 EARS-16). There is no public school page
 * and no community screen on academy.doctor.school today (`#d-school` /
 * `#d-community` are unbuilt two-site-IA screens —
 * `specs/product/two-site-ia/functional-map-ru.md` L42, L46, L106, L123): a
 * `null` path drops the key, so the school is plain text — absent, never dead
 * (EARS-2 / EARS-19).
 */
export const ACADEMY_AROUND_ROUTES: AroundEventRoutes = {
  // No public school page on academy.doctor.school yet (#d-school, unbuilt).
  schoolPath: () => null,
  // Speakers are already only public experts (012 EARS-8), so the page opens.
  expertPath: ({ slug }) => `/experts/${slug}`,
  // No community screen on this host yet (#d-community, unbuilt).
  communityPath: () => null,
};

/**
 * 004 public event read surface — the read side of the webinar aggregate (004
 * design §4). `GET /v1/public/events/:idOrSlug` is the first **public**
 * (unauthenticated) classified endpoint in the webinar domain: a
 * sponsor-distributed link resolves to the full publish-safe `PublicEventPage`
 * server-side for ANY recipient, with no cookie required and no per-session
 * variation — a guest and a logged-in principal receive byte-for-byte the same
 * body (EARS-1). `@Public()` tells the 003 authentication layer to skip the
 * subject requirement; `@Authz({ access: "public" })` is the SSOT the global
 * guard, the completeness gate, and the matrix all read (EARS-10).
 *
 * Visibility policy lives in the service (004 design §2): `draft`/unknown →
 * 404; `published`/`live`/`ended`/`hidden` → 200 (a hidden link degrades to
 * a public notice body, never a dead 404 — EARS-5). Event authoring and the
 * lifecycle transitions that move the state are feature 007; 004 reads the state
 * they leave (seam → parent #549).
 *
 * Two routes: the single event page (`GET /v1/public/events/:idOrSlug`, EARS-1)
 * and the upcoming-broadcasts listing (`GET /v1/public/events`, EARS-7) — the
 * portal's `/webinars` listing reads the latter. Both are classified public with
 * the identical publish-safe posture (EARS-10).
 */
/**
 * 014 EARS-12 — the Academy facets of one read, decoded by the one codec
 * (`ACADEMY_EVENT_FACETS_QUERY_CODEC`). A malformed slug or an over-long search
 * is a 400; a slug that names no public record is ignored by the read
 * (`EventsService.knownFacets`, 050 EARS-10).
 */
function parseFacets(raw: Record<string, RawQueryValue>): AcademyEventFacets {
  const parsed = parseAcademyEventFacets(raw ?? {});
  if (!parsed.success) {
    throw new BadRequestException("invalid event facets");
  }
  return parsed.data;
}

@Controller({ path: "public/events", version: "1" })
export class EventsPublicController {
  constructor(
    private readonly events: EventsService,
    private readonly participation: ParticipationService,
    private readonly liveEvents: EventsLiveService,
  ) {}

  /**
   * 004 EARS-7 + EARS-15 — the bare-path public read (`GET /v1/public/events`).
   * Two shapes off one route:
   * - no query → the wave-1 upcoming-broadcasts listing (`UpcomingBroadcastCard[]`):
   *   `published`/`live` events, plus the event cancelled from `published` (004
   *   EARS-21), at or after the air-window cutoff, nearest air date
   *   first; an empty result is a valid `200 []` (EARS-7/EARS-11).
   * - `?month=YYYY-MM` → the month-grid projection (`MonthBroadcastEntry[]`,
   *   EARS-15): every publish-visible (`published`/`live`/`ended`) event, plus the
   *   event cancelled from `published` (EARS-21), whose
   *   start instant falls in the requested МСК month, INCLUDING the month's
   *   already-past events, ordered nearest first; an empty month is a valid
   *   `200 []`. A malformed `month` is a 400 before any read.
   *
   * - `?timeframe=upcoming|past` → the `/webinars` tab page
   *   (`PublicEventListingPage`, 014 EARS-11), paged either by the horizon
   *   `from`/`to` of the one codec (wave-2 entry gate §4.3 D2) or by `cursor`;
   *   the two never combine (400).
   *
   * Public + cacheable like the event page (no per-session variation). Placed
   * before `:idOrSlug` so the bare-path reads are unambiguous.
   */
  @Get()
  @ApiQuery({ name: "month", required: false })
  @ApiQuery({ name: "timeframe", required: false, enum: ["upcoming", "past"] })
  @ApiQuery({ name: "limit", required: false, type: Number })
  @ApiQuery({ name: "cursor", required: false, type: String })
  @ApiQuery({ name: "from", required: false, type: String })
  @ApiQuery({ name: "to", required: false, type: String })
  @ApiQuery({ name: "count", required: false, type: Number })
  @ApiQuery({ name: "project", required: false, isArray: true, type: String })
  @ApiQuery({ name: "expert", required: false, isArray: true, type: String })
  @ApiQuery({ name: "topic", required: false, isArray: true, type: String })
  @ApiQuery({ name: "q", required: false, type: String, maxLength: 160 })
  @ApiExtraModels(
    UpcomingBroadcastListDto,
    MonthBroadcastListDto,
    PublicEventListingPageDto,
  )
  @ApiOkResponse({
    schema: {
      oneOf: [
        { $ref: getSchemaPath(UpcomingBroadcastListDto) },
        { $ref: getSchemaPath(MonthBroadcastListDto) },
        { $ref: getSchemaPath(PublicEventListingPageDto) },
      ],
    },
  })
  @Public()
  @Header("Cache-Control", "public, max-age=30")
  @Authz({
    access: "public",
    check: "none",
    audit: "none",
    tests: ["EARS-7", "EARS-10", "EARS-11", "EARS-15"],
  })
  async list(
    @Query() raw: Record<string, RawQueryValue>,
    @Query("month") month?: string,
    @Query("timeframe") timeframe?: string,
    @Query("limit") limit?: string,
    @Query("cursor") cursor?: string,
    @Query("from") from?: string,
    @Query("to") to?: string,
    @Query("count") count?: string,
  ): Promise<
    UpcomingBroadcastCard[] | MonthBroadcastEntry[] | PublicEventListingPage
  > {
    // A horizon without a timeframe is a malformed listing query (400), never
    // a silent fall-through to the legacy bare read.
    const facets = parseFacets(raw);
    if (
      timeframe !== undefined ||
      from !== undefined ||
      to !== undefined ||
      count !== undefined
    ) {
      const parsed = PublicEventListingQuerySchema.safeParse({
        timeframe,
        limit,
        cursor,
        from,
        to,
        count,
        ...(await this.events.knownFacets(facets)),
      });
      if (!parsed.success) {
        throw new BadRequestException("invalid public event listing query");
      }
      return this.events
        .listPublicEvents(parsed.data)
        .catch((error: unknown) => {
          if (error instanceof InvalidEventListingCursorError) {
            throw new BadRequestException(error.message);
          }
          throw error;
        });
    }
    if (month === undefined) {
      // The legacy bare upcoming array takes no filter: a narrowed read names its
      // tense (`timeframe`) or its `month`, so a filter is never silently dropped.
      if (hasAcademyEventFacets(facets)) {
        throw new BadRequestException("the facets need a timeframe or a month");
      }
      return this.events.listUpcoming();
    }
    // Share only the calendar fields: the Academy has its own facet codec.
    const parsed = DoctorEventsMonthSchema.safeParse(month);
    if (!parsed.success) {
      throw new BadRequestException("invalid calendar month (YYYY-MM)");
    }
    // 014 EARS-12 — the month entries narrow by the same facets as the feed.
    return this.events.listMonthBroadcasts(
      parsed.data,
      await this.events.knownFacets(facets),
    );
  }

  /**
   * 004 EARS-16 — the month-picker counts (`GET /v1/public/events/month-counts`,
   * the `?year=YYYY` selector). Returns exactly 12 rows `{ month, count }` for the
   * requested year, counting the month read's events (publish-visible plus the
   * event cancelled from `published`, EARS-21) grouped by МСК calendar month;
   * months with no events carry `count: 0`.
   * A missing/malformed `year` is a 400 before any read. Public + cacheable like
   * the sibling reads. MUST be declared BEFORE `:idOrSlug` or the param route
   * would capture the literal `month-counts` segment.
   */
  @Get("month-counts")
  @ApiQuery({ name: "year", required: true })
  @ApiQuery({ name: "project", required: false, isArray: true, type: String })
  @ApiQuery({ name: "expert", required: false, isArray: true, type: String })
  @ApiQuery({ name: "topic", required: false, isArray: true, type: String })
  @ApiQuery({ name: "q", required: false, type: String, maxLength: 160 })
  @ApiOkResponse({ type: MonthlyEventCountsDto })
  @Public()
  @Header("Cache-Control", "public, max-age=30")
  @Authz({
    access: "public",
    check: "none",
    audit: "none",
    tests: ["EARS-16", "EARS-10"],
  })
  async monthCounts(
    @Query() raw: Record<string, RawQueryValue>,
    @Query("year") year?: string,
  ): Promise<MonthlyEventCount[]> {
    const facets = parseFacets(raw);
    const parsed =
      DoctorEventsMonthCountsQuerySchema.shape.year.safeParse(year);
    if (!parsed.success) {
      throw new BadRequestException("invalid calendar year (YYYY)");
    }
    return this.events.monthlyEventCounts(
      parsed.data,
      await this.events.knownFacets(facets),
    );
  }

  /**
   * Wave-2 entry gate §4.3 D5 — `GET /v1/public/events/live`, the Academy's
   * «Идёт сейчас»: every `experts` эфир running now under the applied Academy
   * facets and search (`project` / `expert` / `topic`, #2907; `q`), earliest first, `[]` when
   * none (019 EARS-6). The twin of `GET /v1/storefront/doctor/events/live` over
   * the ONE live resolution ({@link EventsLiveService}), handed this host's
   * audience and route table — the href is the room for a registered viewer and
   * the event page otherwise, both on `/webinars`.
   *
   * `@Public()` with an OPTIONAL principal like the participation sibling (a
   * guest is sent to the event page, never a 401), and `private, no-store`
   * because the href varies per viewer and the list changes the moment a room
   * closes. MUST be declared BEFORE `:idOrSlug`.
   */
  @Get("live")
  @ApiQuery({ name: "project", required: false, isArray: true, type: String })
  @ApiQuery({ name: "expert", required: false, isArray: true, type: String })
  @ApiQuery({ name: "topic", required: false, isArray: true, type: String })
  @ApiQuery({ name: "q", required: false, type: String, maxLength: 160 })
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
    @Query() raw: Record<string, RawQueryValue>,
  ): Promise<EventsLiveRead> {
    // 019 EARS-6 (#2907): the strip follows the Academy feed's applied facets,
    // decoded by the same codec; a malformed facet is a 400 before any read.
    const academyFacets = await this.events.knownFacets(parseFacets(raw));
    const sub = (req as { user?: { sub?: string } }).user?.sub;
    return this.liveEvents.live({
      audience: "experts",
      targeting: null,
      routes: ACADEMY_ROUTES,
      sub,
      staff: callerIsStaff(req),
      academyFacets,
    });
  }

  @Get(":idOrSlug")
  @Public()
  // Public and cacheable — no per-user variation, so a shared/edge cache is
  // safe. The short max-age bounds how long a just-transitioned event can look
  // stale against a lifecycle flip (004 design §4).
  @Header("Cache-Control", "public, max-age=30")
  @Authz({
    access: "public",
    check: "none",
    audit: "none",
    // EARS-5: a hidden direct link resolves to a 200 hidden-notice body on
    // this same route (never a 404/redirect) — its contract is pinned here too.
    tests: ["EARS-1", "EARS-5", "EARS-10"],
  })
  async page(@Param("idOrSlug") idOrSlug: string): Promise<PublicEventPage> {
    const found = await this.events.publicEventPage(idOrSlug);
    // A draft/unknown event is not-found — indistinguishable from a bad id, so a
    // hidden draft leaks no "exists but private" oracle (EARS-6, EARS-10).
    if (!found) throw new NotFoundException("event not found");
    // 020 EARS-2: the host contributes its route table and nothing else; the
    // link policy is the shared resolver. It reads no principal, so the body
    // stays byte-identical for a guest and a signed-in doctor (EARS-1).
    return {
      ...found,
      links: resolveAroundEvent(found, ACADEMY_AROUND_ROUTES),
    };
  }

  /**
   * 020 EARS-1 (#1764) — `GET /v1/public/events/:idOrSlug/participation`, the
   * Academy host's thin route over the ONE participation policy (LD-2). Its
   * doctor twin is `GET /v1/storefront/doctor/events/:idOrSlug/participation`;
   * both call the same {@link ParticipationService} and differ only in the route
   * table they hand it.
   *
   * `@Public()` with an OPTIONAL principal: a guest must be told «Участвовать»
   * rather than 401, and a signed-in doctor must be told «Вы записаны» — the
   * 003 session hook populates the subject when a session rides the request and
   * leaves it absent otherwise, so one route serves both without a second
   * authenticated variant.
   *
   * The answer VARIES per viewer, so unlike the page read it is `no-store`: a
   * shared cache must never hand one doctor's registered state to another
   * visitor. That per-viewer variance is exactly why the CTA is this sibling
   * read rather than a field of the `public, max-age=30` page body, whose
   * guest/principal byte-identity (004 EARS-1) stays intact.
   */
  @Get(":idOrSlug/participation")
  @Public()
  @Header("Cache-Control", "private, no-store")
  @ApiOkResponse({ type: ParticipationCtaDto })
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
    const sub = (req as { user?: { sub?: string } }).user?.sub;
    const cta = await this.participation.cta(
      idOrSlug,
      ACADEMY_ROUTES,
      sub,
      callerIsStaff(req),
    );
    // A draft/unknown event is not-found here for the same reason it is on the
    // page read — this route must not become the «exists but private» oracle
    // that read refuses to be (004 EARS-6).
    if (!cta) throw new NotFoundException("event not found");
    return cta;
  }
}
