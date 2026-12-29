import { Module } from "@nestjs/common";

import { DatabaseModule } from "../../database/database.module.js";
import { EVENT_TABLES, readEventTables } from "./event-tables.js";
import { OldPlatformEvents } from "./events.service.js";

/**
 * #4612 — the root module of the `old-platform:events` process
 * (`events.main.ts`). It is no part of `AppModule` and takes nothing but the
 * database.
 */
@Module({
  imports: [DatabaseModule],
  providers: [
    OldPlatformEvents,
    { provide: EVENT_TABLES, useFactory: readEventTables },
  ],
})
export class OldPlatformEventsModule {}
