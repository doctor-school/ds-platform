import { Module } from "@nestjs/common";
import { loadEnv } from "../config/env.schema.js";
import { KinescopeModule } from "../integrations/kinescope/kinescope.module.js";
import { RegistrationModule } from "../registration/registration.module.js";
import { EventPollsModule } from "../event-polls/event-polls.module.js";
import { RoomChannelModule } from "../room-channel/room-channel.module.js";
import { LearningAttendanceModule } from "../learning/learning-attendance.module.js";
import { TaxonomyModule } from "../taxonomy/taxonomy.module.js";
import { PointsModule } from "../points/points.module.js";
import { AttendanceFactsProducer } from "./attendance-facts.producer.js";
import { PresenceDerivationService } from "./presence-derivation.service.js";
import { PresencePublisher } from "./presence-publisher.service.js";
import { PresenceRepository } from "./presence.repository.js";
import { RoomController } from "./room.controller.js";
import { RoomPollsController } from "./room-polls.controller.js";
import { RoomRepository } from "./room.repository.js";
import { RoomService } from "./room.service.js";
import { ROOM_HEARTBEAT_INTERVAL_SECONDS } from "./room.tokens.js";

/**
 * 006 room module (EARS-1) — the server-side admission gate + the `RoomConfig`
 * grant read (design §2). It owns no auth primitive (the global `AuthzGuard` +
 * the 003 session enforce the authenticated ∧ role precondition), no
 * registration, and no event lifecycle authoring: it imports
 * {@link RegistrationModule} to read the 005 `EventRoster` (the `registered`
 * condition, REUSED not reimplemented — F-22), and reads the 004/007
 * `EventLifecycleState` (the `live` condition) read-only through its own thin
 * {@link RoomRepository} view of the `events` aggregate. The heartbeat cadence N
 * the grant carries is bound from config (`ROOM_HEARTBEAT_INTERVAL_SECONDS`),
 * never a hardcoded constant.
 *
 * EARS-4 layers the gated `RecordPresenceHeartbeat` command onto the SAME gate:
 * {@link PresenceRepository} owns the durable append-only presence table's
 * INSERT-only write (design §5). EARS-3 layers the gated `PostChatMessage` command
 * onto the same gate: {@link CentrifugoChatGateway} mints the gate-scoped
 * subscribe-only connection token the `RoomConfig` grant carries and publishes a
 * gated doctor's message to the Centrifugo room channel — the ONLY publish path
 * (design §4). Its config (`ROOM_CHAT_CONFIG`, `RoomChannelModule`) is bound from `CENTRIFUGO_*` env; a
 * Centrifugo-less runtime binds `null` and chat degrades to the truthful
 * unavailable state (grant carries `chat: null`).
 *
 * EARS-5 adds the read-time {@link PresenceDerivationService}: it derives the
 * per-doctor `EventPresence` minutes from the SAME append-only beats (parameterized
 * over N, concurrent-tab-coalesced) for the wave-1 manual sponsor export. It is a
 * standalone ops read (the `presence:export` CLI), NOT a public endpoint — the
 * derivation is never exposed on a public surface (EARS-8).
 *
 * EARS-5 also adds the {@link PresencePublisher}: the realtime side of the live
 * in-room count. On an accepted beat that CHANGES the distinct-doctor count — or
 * when stopped beats reach the count-only `2 × N` expiry — it publishes the recomputed count over the room's
 * Centrifugo channel ({@link CentrifugoChatGateway}), so subscribers render it
 * instantly; best-effort, so a transport blip degrades to the heartbeat-ack refresh
 * (#1136) rather than breaking a beat. WebSocket close alone changes nothing, and
 * the `2 × N` freshness grace adds no sponsor minutes.
 */
@Module({
  // 025 EARS-9 (#3845): the room reports attendance at the event's end
  // through `PointsEngine.record` ({@link AttendanceFactsProducer}).
  // 024 EARS-63 (#4198): the same end writes the learning attendance facts.
  // 052 (#5026): the viewer's poll read and vote pass this module's one gate;
  // `TaxonomyModule` brings the shared `Idempotency-Key` record of the vote.
  // 006 EARS-20 (#5233): `KinescopeModule` holds the signing key of the viewer token.
  imports: [
    RegistrationModule,
    PointsModule,
    LearningAttendanceModule,
    RoomChannelModule,
    EventPollsModule,
    TaxonomyModule,
    KinescopeModule,
  ],
  controllers: [RoomController, RoomPollsController],
  providers: [
    RoomService,
    RoomRepository,
    PresenceRepository,
    PresenceDerivationService,
    PresencePublisher,
    AttendanceFactsProducer,
    {
      provide: ROOM_HEARTBEAT_INTERVAL_SECONDS,
      useFactory: (): number => loadEnv().ROOM_HEARTBEAT_INTERVAL_SECONDS,
    },
  ],
  // 020 EARS-7 (#1770): the participation CTA reads the live presence aggregate
  // through the SAME repository and the SAME configured cadence the room grant
  // uses, so both surfaces can never disagree about how many colleagues are in
  // the room. 006 EARS-19 (#2911): `PresencePublisher` too, so an edit of the
  // event's «Показывать зрителям число участников» setting re-publishes the live
  // count to the audience the new value names. 025 EARS-9 (#3845):
  // `AttendanceFactsProducer`, run by the event's end in 007 `CloseRoom`.
  // Nothing else is exported.
  exports: [
    PresenceRepository,
    PresencePublisher,
    AttendanceFactsProducer,
    ROOM_HEARTBEAT_INTERVAL_SECONDS,
  ],
})
export class RoomModule {}
