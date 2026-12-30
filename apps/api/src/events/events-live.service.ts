import { Inject, Injectable } from "@nestjs/common";
import type {
  AcademyEventFacets,
  EventAudience,
  EventLiveStrip,
  EventsLiveRead,
} from "@ds/schemas";
import { PresenceRepository } from "../room/presence.repository.js";
import { presenceVisibleTo } from "../room/presence-visibility.js";
import {
  ROOM_HEARTBEAT_INTERVAL_SECONDS,
  presenceWindowSeconds,
} from "../room/room.tokens.js";
import type { ParticipationRoutes } from "./participation-cta.resolver.js";
import { ParticipationService } from "./participation.service.js";
import type { EventTargeting } from "./event-targeting.js";
import { type LiveEventRow, EventsRepository } from "./events.repository.js";

/**
 * 019 EARS-6 (#1521) + wave-2 entry gate §4.3 D5 — «Идёт сейчас»: the ONE live
 * resolution both storefronts read, parameterised by audience. The doctor read
 * (`GET /v1/storefront/doctor/events/live`, audience `doctors`, targeted by the
 * remembered specialty) and the Academy read (`GET /v1/public/events/live`,
 * audience `experts`) differ only in what they hand in: the audience, the
 * doctor targeting and the calling host's route table. One selection, one
 * refresh interval, one self-clearing rule.
 *
 * ## Why this read exists at all
 *
 * Because the feed places an эфир by its start, not by its being on air. A
 * running «Будущие» window lists a `live` эфир that started before it opened
 * (004 EARS-9, #3639), but the month grid and every later window do
 * not — and even where it is listed it is one card among what is still to
 * come. The block is the one surface that, whatever window is rendered, puts
 * every running эфир first with its way in: the room for a registered viewer,
 * the event page for everyone else.
 *
 * ## Nothing is derived here that 006 or 020 already decide
 *
 * Liveness is 006's `state`. The ENTRY POLICY is 020's
 * {@link ParticipationService}: each strip asks for the participation CTA of
 * its event under the calling host's routes — `enter-room` means «registered,
 * the room is open», and its `href` is the room. Anything else, guest and
 * signed-in-unregistered alike, is sent to the event page, where 020 already
 * renders the honest next step.
 *
 * ## Two counts, one aggregate
 *
 * A registered viewer's count arrives with the CTA and excludes themself —
 * «коллеги» means other people (020 EARS-7). Everyone else is not in the room
 * and excludes nobody, so the count is read from the SAME
 * {@link PresenceRepository} aggregate over the SAME `2 × N` window.
 *
 * ## Several эфиры at once
 *
 * Every running эфир is a strip, earliest start first — the block shows two
 * and «Ещё N в эфире →» for the rest (019 «Amendment — 2026-10-05»). The order
 * is a deterministic tie-break over rows the selection already chose, not a
 * ranking: the strip has no score field and this method computes none.
 */
@Injectable()
export class EventsLiveService {
  constructor(
    @Inject(EventsRepository)
    private readonly repository: EventsRepository,
    @Inject(ParticipationService)
    private readonly participation: ParticipationService,
    @Inject(PresenceRepository)
    private readonly presence: PresenceRepository,
    @Inject(ROOM_HEARTBEAT_INTERVAL_SECONDS)
    private readonly heartbeatIntervalSeconds: number,
  ) {}

  async live(input: {
    /** The storefront the calling host serves (012 LD-12). */
    audience: EventAudience;
    /** The doctor storefront's targeting; `null` reads the whole audience. */
    targeting: EventTargeting | null;
    /** The calling host's route table — the only host-specific input. */
    routes: ParticipationRoutes;
    /** The authenticated subject, absent for a guest. */
    sub?: string | undefined;
    /** 019 EARS-30 — the caller's session carries a staff role. */
    staff?: boolean | undefined;
    /**
     * The doctor storefront's applied facets, as the ids of the live events
     * its feed predicate keeps (019 EARS-6, #2907); absent = no facet narrows.
     */
    onlyEventIds?: ReadonlySet<string> | undefined;
    /**
     * The Academy storefront's applied facets (019 EARS-6, #2907), narrowed
     * by the listing's own facet predicate; absent = no facet narrows.
     */
    academyFacets?: AcademyEventFacets | undefined;
  }): Promise<EventsLiveRead> {
    const rows = await this.repository.findLiveRows({
      audience: input.audience,
      targeting: input.targeting,
      academyFacets: input.academyFacets,
    });
    const kept =
      input.onlyEventIds === undefined
        ? rows
        : rows.filter((row) => input.onlyEventIds!.has(row.id));
    return Promise.all(kept.map((row) => this.toStrip(row, input)));
  }

  private async toStrip(
    row: LiveEventRow,
    input: {
      routes: ParticipationRoutes;
      sub?: string | undefined;
      staff?: boolean | undefined;
    },
  ): Promise<EventLiveStrip> {
    const staff = input.staff === true;
    const cta = await this.participation.cta(
      row.slug,
      input.routes,
      input.sub,
      staff,
    );
    const viewerIsRegistered = cta?.action === "enter-room";
    const href =
      viewerIsRegistered && cta.href !== null
        ? cta.href
        : input.routes.eventPath(row.slug);

    return {
      eventId: row.id,
      slug: row.slug,
      title: row.title,
      school: row.school,
      href,
      startsAt: row.startsAt.toISOString(),
      format: row.participationFormat,
      venueTimeZone: row.venueTimeZone,
      // Rendered as «до HH:MM» with its zone label and nothing else — no host branches on it.
      endsAt: new Date(
        row.startsAt.getTime() + row.durationMin * 60_000,
      ).toISOString(),
      // 019 EARS-30 / 006 EARS-19 — `null` where the event hides the count from
      // this reader; the registered branch inherits the CTA's own decision.
      presenceCount: viewerIsRegistered
        ? cta.presenceCount
        : presenceVisibleTo(row, staff)
          ? await this.presence.countLivePresence(
              row.id,
              presenceWindowSeconds(this.heartbeatIntervalSeconds),
            )
          : null,
      viewerIsRegistered,
    };
  }
}
