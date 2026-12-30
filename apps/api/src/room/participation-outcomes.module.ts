import { Module } from "@nestjs/common";
import { loadEnv } from "../config/env.schema.js";
import { PointsModule } from "../points/points.module.js";
import { ParticipationOutcomesService } from "./participation-outcomes.service.js";
import { ROOM_HEARTBEAT_INTERVAL_SECONDS } from "./room.tokens.js";

/**
 * ADR-0016 design §2.19 (#4491) — the outcomes of an event's registrations, apart
 * from `RoomModule` because that module imports the 005 `RegistrationModule`,
 * whose desk marks write outcomes too. It binds the heartbeat cadence N, which
 * the minutes of an outcome and the room share.
 */
@Module({
  imports: [PointsModule],
  providers: [
    ParticipationOutcomesService,
    {
      provide: ROOM_HEARTBEAT_INTERVAL_SECONDS,
      useFactory: (): number => loadEnv().ROOM_HEARTBEAT_INTERVAL_SECONDS,
    },
  ],
  exports: [ParticipationOutcomesService, ROOM_HEARTBEAT_INTERVAL_SECONDS],
})
export class ParticipationOutcomesModule {}
