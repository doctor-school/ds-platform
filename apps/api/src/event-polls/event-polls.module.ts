import { Module } from "@nestjs/common";
import { loadEnv } from "../config/env.schema.js";
import { RoomChannelModule } from "../room-channel/room-channel.module.js";
import { TaxonomyModule } from "../taxonomy/taxonomy.module.js";
import { EventPollCommands } from "./event-poll-commands.js";
import { EventPollDeadlines } from "./event-poll-deadlines.js";
import { EventPollLiveResults } from "./event-poll-live-results.js";
import { EventPollNews } from "./event-poll-news.js";
import { EventPollViewerService } from "./event-poll-viewer.service.js";
import { EventPollsAdminController } from "./event-polls.admin.controller.js";
import { EventPollsRepository } from "./event-polls.repository.js";
import { EventPollsService } from "./event-polls.service.js";
import { ROOM_POLLS_ENABLED } from "./event-polls.tokens.js";

/**
 * 052 — polls of the broadcast room. `EventsModule` imports it for the end and
 * the copy of an event, `RoomModule` for the viewer's read and vote behind the
 * room's gate; it reads the events table itself and never imports back.
 * `TaxonomyModule` brings the one shared `Idempotency-Key` record.
 */
@Module({
  imports: [TaxonomyModule, RoomChannelModule],
  controllers: [EventPollsAdminController],
  providers: [
    EventPollsRepository,
    EventPollCommands,
    EventPollNews,
    EventPollLiveResults,
    EventPollDeadlines,
    EventPollsService,
    EventPollViewerService,
    {
      provide: ROOM_POLLS_ENABLED,
      useFactory: (): boolean => loadEnv().ROOM_POLLS_ENABLED,
    },
  ],
  exports: [EventPollsService, EventPollViewerService],
})
export class EventPollsModule {}
