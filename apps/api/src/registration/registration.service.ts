import { Inject, Injectable } from "@nestjs/common";
import {
  type CongressParticipantCard,
  type CongressRosterList,
  type CongressRosterQuery,
  type EventLifecycleState,
  type EventRegistrationState,
  type EventRoster,
  isRegistrable,
  type MyEvents,
  type MyEventsTab,
} from "@ds/schemas";
import { AIR_WINDOW_MS } from "../events/events.service.js";
import {
  participationSoldOut,
  type ParticipationRoutes,
  resolveParticipationCta,
} from "../events/participation-cta.resolver.js";
import { RecordingsProjectionService } from "../recordings/index.js";
import {
  type EventForRegistration,
  type MyEventRow,
  OfflineSeatsExhaustedError,
  RegistrationRepository,
} from "./registration.repository.js";

/**
 * The calling host's room href for one «Мои события» row (wave-2 entry gate
 * §4.3 D8). Every row of this read is the caller's own registration, so the
 * decision is the ONE participation policy's `enter-room` branch (a registered
 * viewer on a `live` event) evaluated over the host's route table — the same
 * rule the event page's CTA applies (`resolveParticipationCta` in
 * `apps/api/src/events/participation-cta.resolver.ts`). Any other action means the room is not open to the caller: `null`.
 * `seatsLeft` cannot change the `enter-room` decision, so none is read.
 */
function myEventRoomHref(
  row: MyEventRow,
  routes: ParticipationRoutes,
): string | null {
  const cta = resolveParticipationCta(
    {
      slug: row.slug,
      state: row.state,
      format: row.participationFormat,
      seatsLeft: null,
      registered: true,
    },
    routes,
  );
  return cta.action === "enter-room" ? cta.href : null;
}

/**
 * The register affordance is offered only while the event is `published`
 * (upcoming) or `live` (design §5). `RegisterForEvent` on an `ended`/`hidden`
 * (or `draft`) event is refused with this error — HTTP-agnostic so the guard
 * stays a pure domain rule; the controller maps it to a 409 state conflict. No
 * registration is recorded. `state` is the offending current state. The
 * exhaustive gating semantics (affordance-absent, ended/hidden verification)
 * are the sibling EARS-9 handler; EARS-1 accepts published/live only.
 */
export class EventNotRegistrableError extends Error {
  constructor(readonly state: EventLifecycleState) {
    super(`registration is not offered while the event is ${state}`);
    this.name = "EventNotRegistrableError";
  }
}

/**
 * 020 EARS-9 (#2467) — a registrable event that offers no participation: a pure
 * offline event whose offline seats are exhausted, decided by the participation
 * policy's {@link participationSoldOut}. No waiting list exists, so the refusal
 * is final. HTTP-agnostic; the controller maps it to a 409 state conflict with
 * the `sold-out` reason. No registration is recorded.
 */
export class EventSoldOutError extends Error {
  constructor(readonly state: EventLifecycleState) {
    super("offline seats are exhausted and the event has no online half");
    this.name = "EventSoldOutError";
  }
}

/**
 * The authenticated subject has a live session but no 003 mirror row — it cannot
 * be attributed a registration. HTTP-agnostic; the controller maps it to a 401.
 * In practice the mirror is created by the 003 registration cascade, so a
 * logged-in `doctor_guest` always resolves; this is the fail-closed guard for the
 * impossible-but-not-silently-satisfied case (EARS-10).
 */
export class UnknownSubjectError extends Error {
  constructor(readonly sub: string) {
    super("authenticated subject has no user record");
    this.name = "UnknownSubjectError";
  }
}

/** Distinguishes "event does not exist" from a state refusal — mapped to a 404. */
export class RegistrationEventNotFoundError extends Error {
  constructor(readonly idOrSlug: string) {
    super(`event not found: ${idOrSlug}`);
    this.name = "RegistrationEventNotFoundError";
  }
}

/**
 * 005 registration write + per-user read (design §1, §3, §5). The single
 * `doctor_guest`-authenticated `RegisterForEvent` command and the immediate
 * `EventRegistrationState` read that flips to `registered` after it. Both paths
 * resolve the acting doctor's `user_id` from the authenticated Zitadel `sub`
 * (003 mirror) and the target event from its slug/id (007 read model, read-only).
 */
@Injectable()
export class RegistrationService {
  // Explicit `@Inject`: the `endpoint-authz` gate boots this graph under `tsx`,
  // which emits no `design:paramtypes` (the recordings module README's rule 6).
  constructor(
    @Inject(RegistrationRepository)
    private readonly repo: RegistrationRepository,
    @Inject(RecordingsProjectionService)
    private readonly recordings: RecordingsProjectionService,
  ) {}

  /**
   * `RegisterForEvent` (EARS-1 + EARS-3): record a registration against the
   * authenticated doctor's account in **one action** and return the registered
   * state so the event page flips immediately, no confirmation round-trip.
   * Idempotent (EARS-3) — a repeat via any path is a no-op that returns the
   * existing registration ({@link RegistrationRepository.upsertRegistration}):
   * the DB `UNIQUE (user_id, event_id)` constraint guarantees at most one row,
   * and the terminal `audit_ledger` entry is written once, on the first insert
   * only. Both the first insert and an idempotent repeat return
   * `{ registered: true, registeredAt }` (design §5). Gating: the event must be
   * `published`/`live` (else {@link EventNotRegistrableError}); the event must
   * exist in the active projection — a retired event included (else
   * {@link RegistrationEventNotFoundError}, ADR-0003 design §3.6 rule 3); a
   * caller not yet registered must not meet a sold-out event (020 EARS-9, else
   * the sold-out refusal); the subject must resolve to a mirror row (else
   * {@link UnknownSubjectError}).
   */
  async register(
    idOrSlug: string,
    sub: string,
  ): Promise<EventRegistrationState> {
    const userId = await this.resolveUser(sub);
    const event = await this.resolveEvent(idOrSlug);
    if (!isRegistrable(event.state)) {
      throw new EventNotRegistrableError(event.state);
    }
    // 020 EARS-9 (#2467) — the ONE participation policy's «мест нет»: a pure
    // offline event with no seats left is refused, so the automatic
    // guest-through-auth POST never registers what the CTA would not offer.
    // As in the policy, a held registration outranks the seat facts: the
    // caller's repeat stays the idempotent registered answer.
    if (participationSoldOut(event)) {
      const heldAt = await this.repo.findRegisteredAt(userId, event.id);
      if (heldAt) {
        return { registered: true, registeredAt: heldAt.toISOString() };
      }
      throw new EventSoldOutError(event.state);
    }
    // The read above is unlocked; the seat itself is taken in the
    // registration's transaction (020 EARS-9 / LD-5), and a lost race for the
    // last offline seat is the same sold-out refusal.
    try {
      const { registeredAt } = await this.repo.upsertRegistration(
        userId,
        event,
        sub,
      );
      return { registered: true, registeredAt: registeredAt.toISOString() };
    } catch (error) {
      if (error instanceof OfflineSeatsExhaustedError) {
        throw new EventSoldOutError(event.state);
      }
      throw error;
    }
  }

  /**
   * The per-caller `EventRegistrationState` read (design §4/§5) — `{ registered:
   * true, registeredAt }` when the caller holds a registration for the event,
   * `{ registered: false }` otherwise. Reads only the caller's own state (EARS-10).
   * A missing event is a 404 (never a silent `registered:false`).
   */
  async state(idOrSlug: string, sub: string): Promise<EventRegistrationState> {
    const userId = await this.resolveUser(sub);
    const event = await this.resolveEvent(idOrSlug);
    const registeredAt = await this.repo.findRegisteredAt(userId, event.id);
    return registeredAt
      ? { registered: true, registeredAt: registeredAt.toISOString() }
      : { registered: false };
  }

  /**
   * `MyEvents` (005 EARS-6, design §4/§5; 014 EARS-9, 014-design §8.3): ONE tab of
   * the authenticated doctor's «Мои события», plus both tabs' counts. Returns only
   * the caller's own registrations (EARS-10); an empty `data` is a valid result
   * (the surface renders the empty-state). A just-registered event appears on the
   * next read (005 EARS-7).
   *
   * Tab membership and ordering are the repository's single `tabMembership`
   * predicate: `upcoming` is `published`/`live` plus an event cancelled from
   * `published` (020 EARS-31) inside the 004 upcoming window
   * (`starts_at ≥ now − {@link AIR_WINDOW_MS}`) nearest-first, `recordings` is the
   * doctor's FULL `ended` history newest-first, and `hidden` and a draft-cancelled
   * event are in neither.
   *
   * The `recording` badge is resolved through feature 014's own canonical
   * projection service (#1340) in ONE batched statement for the whole page — the
   * same resolver the public archive page and the `/webinars` past tab read, so a
   * doctor's own row and the public card cannot disagree. It runs for the
   * `recordings` tab only: an upcoming event has no recording state to speak of,
   * and asking for one would be a pointless query on every Предстоящие read.
   *
   * `routes` is the CALLING host's route table — the host is the controller
   * serving the read, as D5 resolves the live-block href — and each row's
   * `roomHref` is resolved over it ({@link myEventRoomHref}).
   */
  async myEvents(
    sub: string,
    tab: MyEventsTab,
    routes: ParticipationRoutes,
    now: Date = new Date(),
  ): Promise<MyEvents> {
    const userId = await this.resolveUser(sub);
    const cutoff = new Date(now.getTime() - AIR_WINDOW_MS);
    const [rows, counts] = await Promise.all([
      this.repo.findMyEvents(userId, tab, cutoff),
      this.repo.countMyEvents(userId, cutoff),
    ]);
    if (tab === "upcoming") {
      return {
        tab,
        counts,
        data: rows.map((row) => ({
          ...row,
          recording: null,
          roomHref: myEventRoomHref(row, routes),
        })),
      };
    }
    const projections = await this.recordings.resolveRecordingProjections(
      rows.map((row) => row.eventId),
    );
    return {
      tab,
      counts,
      data: rows.map((row) => ({
        ...row,
        // `resolveRecordingProjections` sets an entry for EVERY requested id
        // (`preparing` when nothing is published), which is precisely why an
        // ended event with no recording is still LISTED and still badged.
        recording: projections.get(row.eventId) ?? null,
        roomHref: myEventRoomHref(row, routes),
      })),
    };
  }

  /**
   * `EventRoster` (EARS-8; design §2/§4): the set of **current** registrations
   * for one event — the durable basis 005 owns and feature 006 (room admission)
   * + the wave-2 sponsor report **consume** to admit/attribute exactly the
   * recorded registrations. Resolves the event by slug/id (a missing event is a
   * {@link RegistrationEventNotFoundError}, never a silent empty list), then reads
   * every registration row for it — wave 1 has no cancelled state, so the roster
   * is every row and every entry is current (Invariants). Each entry carries no
   * more than the `(doctor, event, registeredAt)` fact; no registrant PII (design
   * §4; EARS-8, EARS-10). It is the read 006 calls in-process; 005 owns and tests
   * it here.
   *
   * It stays PII-free and stays in-process: 044 EARS-18 does NOT widen this
   * method. The registrar's HTTP surface is {@link eventRosterPage} below, a
   * sibling read on its own contract, so the room gate keeps consuming exactly
   * the fact it always did.
   *
   * #2518 — staff are participants, not statistics: the caller states whether
   * staff accounts' registrations belong in its read. No runtime consumer
   * reads it today; a future one passes `excludeStaff: true` only for a
   * statistic and `false` when it admits or lists people.
   */
  async eventRoster(
    idOrSlug: string,
    options: { excludeStaff: boolean },
  ): Promise<EventRoster> {
    const event = await this.resolveEvent(idOrSlug);
    return this.repo.findEventRoster(event.id, options);
  }

  /**
   * 044 EARS-18 — the registrar's roster page: the same read model widened to the
   * answers the desk needs, paged and instant-searched, plus the event header the
   * screen and the printed sheet title themselves with.
   *
   * An unknown event is a {@link RegistrationEventNotFoundError}, never a silent
   * empty page — the same refusal {@link eventRoster} makes, so a mistyped slug
   * cannot read as «этот конгресс никто не зарегистрировался». An event that
   * exists with no registrations is the opposite case and is an ordinary empty
   * page.
   *
   * Unlike {@link eventRoster} it resolves the event through the roster header
   * read rather than the registration-eligibility read: the registrar opens the
   * roster of an event in ANY lifecycle state (a finished congress is exactly when
   * the roster is consulted), so gating this on registrability would be a rule
   * from a different feature.
   */
  async eventRosterPage(
    idOrSlug: string,
    query: CongressRosterQuery,
    congressDays: readonly string[],
  ): Promise<CongressRosterList> {
    const event = await this.repo.findEventHeader(idOrSlug);
    if (!event) throw new RegistrationEventNotFoundError(idOrSlug);
    const { items, total } = await this.repo.findEventRosterPage(
      event.id,
      query,
      congressDays,
    );
    return {
      items,
      page: query.page,
      pageSize: query.pageSize,
      total,
      event: {
        id: event.id,
        slug: event.slug,
        title: event.title,
        startsAt: event.startsAt.toISOString(),
      },
      congressDays: [...congressDays],
    };
  }

  /**
   * 044 EARS-36 — the participant card of `registrationId` inside the event
   * `idOrSlug`. An unknown event is a {@link RegistrationEventNotFoundError}
   * (as for the roster); a registration that is not one of that event's is
   * `undefined` — the caller answers 404 and reads nothing (EARS-38).
   */
  async participantCard(
    idOrSlug: string,
    registrationId: string,
    congressDays: readonly string[],
  ): Promise<CongressParticipantCard | undefined> {
    const event = await this.repo.findEventHeader(idOrSlug);
    if (!event) throw new RegistrationEventNotFoundError(idOrSlug);
    return this.repo.findParticipantCard(
      event.id,
      registrationId,
      congressDays,
    );
  }

  private async resolveUser(sub: string): Promise<string> {
    const userId = await this.repo.findUserIdBySub(sub);
    if (!userId) throw new UnknownSubjectError(sub);
    return userId;
  }

  private async resolveEvent(idOrSlug: string): Promise<EventForRegistration> {
    const event = await this.repo.findEventForRegistration(idOrSlug);
    if (!event) throw new RegistrationEventNotFoundError(idOrSlug);
    return event;
  }
}
