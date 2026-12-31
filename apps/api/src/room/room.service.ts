import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import type {
  CurrentEventPoll,
  EventLifecycleState,
  EventPollVoteAck,
  PostChatMessageAck,
  PresenceHeartbeatAck,
  RoomChatMessage,
  RoomConfig,
  RoomStream,
} from "@ds/schemas";
import type { PollCommand } from "../event-polls/event-poll-commands.js";
import { EventPollViewerService } from "../event-polls/event-poll-viewer.service.js";
import { signDrmToken } from "../integrations/kinescope/drm-token.js";
import {
  KINESCOPE_CONFIG,
  type KinescopeConfig,
} from "../integrations/kinescope/kinescope.types.js";
import {
  RegistrationService,
  UnknownSubjectError,
} from "../registration/registration.service.js";
import { CentrifugoChatGateway } from "../room-channel/chat.gateway.js";
import { PresencePublisher } from "./presence-publisher.service.js";
import { PresenceRepository } from "./presence.repository.js";
import { presenceVisibleTo } from "./presence-visibility.js";
import { resolveRoomStream } from "./provider-enum.js";
import { RoomRepository, type EventForRoom } from "./room.repository.js";
import {
  ROOM_HEARTBEAT_INTERVAL_SECONDS,
  presenceWindowSeconds as derivePresenceWindowSeconds,
} from "./room.tokens.js";

/**
 * The event whose room was requested does not exist. HTTP-agnostic so the gate
 * stays a pure domain rule; the controller maps it to a 404 (indistinguishable
 * from an unknown slug — a hidden event leaks no oracle). `idOrSlug` is the
 * offending reference.
 */
export class RoomEventNotFoundError extends Error {
  constructor(readonly idOrSlug: string) {
    super(`event not found: ${idOrSlug}`);
    this.name = "RoomEventNotFoundError";
  }
}

/**
 * The authenticated caller is not registered for the event (their `(doctor,
 * event)` pair is absent from the 005 `EventRoster`). HTTP-agnostic — the
 * controller maps it to a 403 so the portal routes the caller to register (005,
 * EARS-6). No room content is served; the refusal is server-side (EARS-1).
 */
export class NotRegisteredError extends Error {
  constructor() {
    super("caller is not registered for this event");
    this.name = "NotRegisteredError";
  }
}

/**
 * The event exists and the caller is registered, but the event is not `live` —
 * the room is not open (not yet opened, or already closed). HTTP-agnostic — the
 * controller maps it to a 409 so the portal shows the truthful 004 lifecycle
 * state (EARS-6). `state` is the offending current state; no grant is issued.
 */
export class RoomNotLiveError extends Error {
  constructor(readonly state: EventLifecycleState) {
    super(`room is not open while the event is ${state}`);
    this.name = "RoomNotLiveError";
  }
}

/**
 * 006 EARS-1 — the server-side room admission gate (design §2). The single
 * policy `authenticated ∧ registered ∧ live` that guards all room content: a
 * caller receives the `RoomConfig` grant ONLY when all three hold, and a request
 * that fails any condition is refused SERVER-SIDE (401 / 403 / 409) — there is
 * no soft UI wall that renders the room for an ungated caller (EARS-1, EARS-8).
 *
 * The gate REUSES, never reimplements, its inputs (F-22 / requirements
 * Constraints): the `registered` condition reads the 005 `EventRoster` through
 * {@link RegistrationService} (006 adds no registration primitive and creates no
 * registration), and the `live` condition reads the 004/007-owned
 * `EventLifecycleState` through {@link RoomRepository} (a thin read-only view of
 * the `events` aggregate; 006 reads the state 007 writes, never mutates it). The
 * `authenticated` condition is the 003 BFF
 * session — the global `AuthzGuard` refuses an unauthenticated caller before the
 * handler runs; this service is the resource-scoped policy the `policy`
 * classification denotes (registration+live is a decision the role alone cannot
 * make — design §2).
 *
 * The same gate is the reusable admission decision the sibling gated commands
 * (`PostChatMessage` EARS-3, `RecordPresenceHeartbeat` EARS-4) evaluate before
 * any Centrifugo publish or Postgres append; EARS-1 ships the gate + the
 * `RoomConfig` read that issues the grant.
 */
@Injectable()
export class RoomService {
  // Explicit `@Inject(Class)` tokens (not bare paramtype reflection): the class
  // deps appear only in type positions here, which the esbuild-based test/tsx
  // transform elides — leaving `design:paramtypes` undefined and breaking DI in
  // the endpoint-authz gate boot. Naming the token as a value keeps the import
  // and the provider resolvable under every transform.
  constructor(
    @Inject(RoomRepository) private readonly rooms: RoomRepository,
    @Inject(RegistrationService)
    private readonly registration: RegistrationService,
    @Inject(PresenceRepository) private readonly presence: PresenceRepository,
    @Inject(CentrifugoChatGateway)
    private readonly chat: CentrifugoChatGateway,
    @Inject(PresencePublisher)
    private readonly presencePublisher: PresencePublisher,
    @Inject(ROOM_HEARTBEAT_INTERVAL_SECONDS)
    private readonly heartbeatIntervalSeconds: number,
    @Inject(EventPollViewerService)
    private readonly polls: EventPollViewerService,
    @Inject(KINESCOPE_CONFIG)
    private readonly kinescope: KinescopeConfig | null,
  ) {}

  /**
   * The single server-side admission gate (`authenticated ∧ registered ∧ live`)
   * every room operation evaluates before serving content or accepting a write
   * (design §2). Reused verbatim by the `RoomConfig` read (EARS-1) and the gated
   * `RecordPresenceHeartbeat` command (EARS-4) — there is ONE gate, not a
   * per-operation copy, so a beat can never be accepted on a laxer rule than the
   * config read. Conditions are evaluated in the design §2 order so a refusal
   * maps to the correct EARS-6 branch: the event must exist
   * ({@link RoomEventNotFoundError} → 404), the caller must be registered
   * ({@link NotRegisteredError} → 403, before the live check), and the event must
   * be `live` ({@link RoomNotLiveError} → 409). An authenticated subject with no
   * 003 mirror row cannot own a registration and is refused with the registration
   * layer's `UnknownSubjectError` (→ 401), never silently admitted. Returns the
   * resolved event on success.
   */
  private async admit(idOrSlug: string, sub: string): Promise<EventForRoom> {
    const event = await this.admitRegistered(idOrSlug, sub);
    // Live condition — the room is open only while the event is `live`.
    if (event.state !== "live") throw new RoomNotLiveError(event.state);
    return event;
  }

  /**
   * The gate without its live condition, for the vote alone: an open poll proves
   * that the event is live, and a repeated vote succeeds after its end (052
   * EARS-6).
   */
  private async admitRegistered(
    idOrSlug: string,
    sub: string,
  ): Promise<EventForRoom> {
    // Resolve the event first: a missing event is a 404, and the `live` check
    // needs its canonical state + id (the grant's / beat's room identity).
    const event = await this.rooms.findEventForRoom(idOrSlug);
    if (!event) throw new RoomEventNotFoundError(idOrSlug);

    // Registered condition — read the 005 roster via the caller's own
    // `EventRegistrationState` (reused, not reimplemented). `state()` resolves
    // the acting doctor from the authenticated `sub`; an unknown subject throws
    // `UnknownSubjectError` (→ 401). Checked BEFORE the live condition so an
    // unregistered caller is routed to register (403), per design §2.
    const { registered } = await this.registration.state(idOrSlug, sub);
    if (!registered) throw new NotRegisteredError();

    return event;
  }

  /**
   * Evaluate the admission gate for `(idOrSlug, sub)` and, on success, issue the
   * server-side `RoomAccess` grant as a {@link RoomConfig} (EARS-1). The grant
   * carries the server-config heartbeat cadence N the client drives its presence
   * loop from (EARS-4) and the EARS-2 embed source resolved from the 007-authored
   * stream config: the provider is read from the closed enum (never URL-sniffed),
   * and an absent/unknown provider yields `stream: null` — the truthful "stream
   * unavailable" room state, still a valid grant (the gate admitted the caller).
   */
  async roomConfig(
    idOrSlug: string,
    sub: string,
    staff = false,
  ): Promise<RoomConfig> {
    const event = await this.admit(idOrSlug, sub);
    // Resolve the acting doctor so the grant carries a gate-scoped, subscribe-only
    // chat credential minted for THIS caller + THIS room (EARS-3). `admit` already
    // proved a 003 mirror row exists (the `registered` check), so the resolve
    // succeeds; the `null` guard is fail-closed defence — a caller with no
    // resolvable id gets `chat: null`, never a token for a mis-attributed subject.
    const userId = await this.presence.findUserIdBySub(sub);
    const presenceCount = await this.presence.countLivePresence(
      event.id,
      this.presenceWindowSeconds(),
    );
    return {
      eventId: event.id,
      heartbeatIntervalSeconds: this.heartbeatIntervalSeconds,
      // The truthful go-live instant (007 `OpenRoom`) — `null` on a legacy live
      // row, where the room renders the pill with no minute suffix rather than
      // back-fill from the schedule. Serialized ISO-8601 with offset.
      liveAt: event.liveAt ? event.liveAt.toISOString() : null,
      // The live aggregate count seeded into the header on first render (EARS-8:
      // an integer, never per-doctor identity or the roster) — `null` when the
      // event hides it from this caller (EARS-19).
      presenceCount: presenceVisibleTo(event, staff) ? presenceCount : null,
      stream: this.roomStream(event),
      streamVersion: event.streamVersion,
      chat: userId ? this.chat.credential(userId, event.id, staff) : null,
    };
  }

  /** The stream of an admitted caller; signed only after {@link admit} (EARS-20). */
  private roomStream(event: EventForRoom): RoomStream | null {
    const stream = resolveRoomStream(event.streamConfig);
    if (!stream) return null;
    const key = this.kinescope?.drmJwtKey;
    if (stream.provider !== "kinescope" || !this.kinescope || !key) {
      return { ...stream, viewerToken: null };
    }
    const expiresInSec = this.kinescope.liveDrmTokenTtlSec;
    return {
      ...stream,
      viewerToken: {
        value: signDrmToken(key, stream.embedRef, expiresInSec),
        expiresInSec,
      },
    };
  }

  /**
   * The freshness window (seconds) for the live distinct-doctor count — the ONE
   * `2 × N` derivation shared with the realtime publisher and the 020
   * participation CTA (see `presenceWindowSeconds` in `room.tokens.ts`).
   */
  private presenceWindowSeconds(): number {
    return derivePresenceWindowSeconds(this.heartbeatIntervalSeconds);
  }

  /**
   * `PostChatMessage` (EARS-3; design §4) — behind the SAME gate as the config
   * read and the heartbeat: a guest / unregistered / non-`live` caller is refused
   * server-side ({@link admit}) and NO message is published (EARS-8). On admission
   * it mints a server-authoritative, PII-free {@link RoomChatMessage} (server
   * `id`, server `at`, a non-reversible `authorTag` derived from the acting
   * doctor — never their roster identity) and publishes it to the room channel
   * over Centrifugo, fanning it out to every subscriber in real time. Posting is
   * server-mediated: this is the ONLY publish path, so a client can never publish
   * directly to the channel with its subscribe-only token. Returns the ack the
   * poster's own client renders immediately (no fan-out round-trip wait).
   *
   * `text` arrives already validated + trimmed by the `PostChatMessageRequest`
   * DTO (the `packages/schemas` SSOT the portal composer shares); a Centrifugo
   * outage throws `ChatUnavailableError` (→ 503) rather than reporting a phantom
   * post — the message is never silently dropped.
   */
  async postChatMessage(
    idOrSlug: string,
    sub: string,
    text: string,
  ): Promise<PostChatMessageAck> {
    const event = await this.admit(idOrSlug, sub);
    const author = await this.presence.findChatAuthorBySub(sub);
    if (!author) throw new UnknownSubjectError(sub);
    const message: RoomChatMessage = {
      id: randomUUID(),
      authorTag: this.chat.authorTag(author.id),
      // The poster's own display name (EARS-16), shown to every participant; `null`
      // when unset → the portal renders the `authorTag` participant label instead.
      // Never a fabricated name from email/roster identity (EARS-8/EARS-15 spirit).
      authorName: author.displayName,
      text,
      at: new Date().toISOString(),
    };
    await this.chat.publish(event.id, message);
    return { eventId: event.id, message };
  }

  /**
   * `RecordPresenceHeartbeat` (EARS-4; design §5) — behind the SAME gate as the
   * config read: a guest / unregistered / non-`live` caller is refused
   * server-side ({@link admit}) and NO beat is appended (EARS-8). On admission it
   * appends exactly one immutable `(doctor, event, instant)` row to the durable
   * append-only presence table and returns the server-authoritative ack. The beat
   * is attributed to the acting doctor resolved from the authenticated `sub`; the
   * `registered` check inside `admit` already proved a 003 mirror row exists, so
   * the resolve succeeds — the `null` guard is fail-closed defence in depth (→
   * 401), never a silent admission. Concurrent tabs each append a raw beat; they
   * count once when the end of the event computes the minutes (EARS-5), not by
   * a write-time suppression here — presence is server-authoritative and durable,
   * never a client-trusted count.
   */
  async recordHeartbeat(
    idOrSlug: string,
    sub: string,
    staff = false,
  ): Promise<PresenceHeartbeatAck> {
    const event = await this.admit(idOrSlug, sub);
    const userId = await this.presence.findUserIdBySub(sub);
    if (!userId) throw new UnknownSubjectError(sub);
    const { beatAt } = await this.presence.appendBeat(userId, event.id);
    // Read the live count AFTER the append so this caller's own beat is inside the
    // window (the ack's count is therefore ≥ 1). The client refreshes the header's
    // «N врачей в комнате» indicator from it on every beat — no separate poll.
    const presenceCount = await this.presence.countLivePresence(
      event.id,
      this.presenceWindowSeconds(),
    );
    const pollVersion = await this.polls.version(event.id);
    // EARS-5 realtime push: fan the fresh count out over the room channel when this
    // beat CHANGED it (a join, or the caller's own first beat), and (re-)arm the
    // room's window-expiry timer so stopped beats are aged out and published too — WITHOUT
    // waiting on any observer's next beat. Fire-and-forget: the publisher swallows
    // every failure so a Centrifugo blip never turns this beat into a 5xx (the
    // portal then degrades to this same ack's count — #1136). The ack is unchanged.
    // The publisher fans out to staff only while the event hides the count
    // (EARS-19), so the count is always computed; the ack withholds it from a
    // viewer the setting excludes — read fresh on every beat, which is how a
    // mid-live toggle reaches an open room no later than its next accepted beat.
    void this.presencePublisher.onBeat(event.id, presenceCount);
    return {
      eventId: event.id,
      beatAt: beatAt.toISOString(),
      presenceCount: presenceVisibleTo(event, staff) ? presenceCount : null,
      pollVersion,
      streamVersion: event.streamVersion,
    };
  }

  /** 052 EARS-5 — the poll of the event with the caller's own vote. */
  async currentPoll(idOrSlug: string, sub: string): Promise<CurrentEventPoll> {
    const event = await this.admit(idOrSlug, sub);
    return this.polls.current(event.id, await this.userId(sub));
  }

  /** 052 EARS-6 — `CastVote`, behind the gate without its live condition. */
  async castVote(
    idOrSlug: string,
    sub: string,
    vote: { pollId: string; optionIds: readonly string[]; receivedAt: Date },
    command: PollCommand,
  ): Promise<EventPollVoteAck> {
    const event = await this.admitRegistered(idOrSlug, sub);
    const userId = await this.userId(sub);
    return this.polls.vote({ ...vote, eventId: event.id, userId }, command);
  }

  private async userId(sub: string): Promise<string> {
    const userId = await this.presence.findUserIdBySub(sub);
    if (!userId) throw new UnknownSubjectError(sub);
    return userId;
  }
}
