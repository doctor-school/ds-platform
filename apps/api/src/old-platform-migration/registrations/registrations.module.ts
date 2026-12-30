import { Module } from "@nestjs/common";

import { DatabaseModule } from "../../database/database.module.js";
import { OldPlatformRegistrations } from "./registrations.service.js";

/**
 * #4491 — the root module of the `old-platform:registrations` process
 * (`registrations.main.ts`). It is no part of `AppModule` and takes nothing but
 * the database, so it has no way to send a letter or to credit points.
 */
@Module({
  imports: [DatabaseModule],
  providers: [OldPlatformRegistrations],
})
export class OldPlatformRegistrationsModule {}
