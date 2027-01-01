import { Module } from "@nestjs/common";
import { KinescopeModule } from "../integrations/kinescope/kinescope.module.js";
import { KinescopeBroadcastService } from "./event-broadcast.service.js";
import { KinescopeBroadcastSweep } from "./event-broadcast.sweep.js";

/**
 * 007 EARS-29…EARS-34 (#5234) — the record of an event's Kinescope broadcast and its
 * sweep. A module of its own, because the events module holds no scheduler (007 LD-2:
 * no transition of an event is ever made by time), and this one makes none.
 */
@Module({
  imports: [KinescopeModule],
  providers: [KinescopeBroadcastService, KinescopeBroadcastSweep],
  exports: [KinescopeBroadcastService, KinescopeModule],
})
export class EventBroadcastModule {}
