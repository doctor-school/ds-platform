import { Module } from "@nestjs/common";

import { DatabaseModule } from "../../database/database.module.js";
import { ExpertsRepository } from "../../taxonomy/experts.repository.js";
import { OldPlatformSpeakers } from "./speakers.service.js";

/**
 * #4611 — the root module of the `old-platform:speakers` process
 * (`speakers.main.ts`). It is no part of `AppModule` and takes nothing but the
 * database.
 */
@Module({
  imports: [DatabaseModule],
  providers: [OldPlatformSpeakers, ExpertsRepository],
})
export class OldPlatformSpeakersModule {}
