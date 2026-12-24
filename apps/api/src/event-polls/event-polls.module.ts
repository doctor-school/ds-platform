import { Module } from "@nestjs/common";
import { loadEnv } from "../config/env.schema.js";
import { TaxonomyModule } from "../taxonomy/taxonomy.module.js";
import { EventPollDeadlines } from "./event-poll-deadlines.js";
import { EventPollsAdminController } from "./event-polls.admin.controller.js";
import { EventPollsRepository } from "./event-polls.repository.js";
import { EventPollsService } from "./event-polls.service.js";
import { ROOM_POLLS_ENABLED } from "./event-polls.tokens.js";

/**
 * 052 — polls of the broadcast room. `EventsModule` imports it for the end and
 * the copy of an event; it reads the events table itself and never imports back.
 * `TaxonomyModule` brings the one shared `Idempotency-Key` record.
 */
@Module({
  imports: [TaxonomyModule],
  controllers: [EventPollsAdminController],
  providers: [
    EventPollsRepository,
    EventPollDeadlines,
    EventPollsService,
    {
      provide: ROOM_POLLS_ENABLED,
      useFactory: (): boolean => loadEnv().ROOM_POLLS_ENABLED,
    },
  ],
  exports: [EventPollsService],
})
export class EventPollsModule {}
