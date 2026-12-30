import { Module } from "@nestjs/common";

import { DatabaseModule } from "../../database/database.module.js";
import { ExpertsRepository } from "../../taxonomy/experts.repository.js";
import { PLACE_OFFSETS, readPlaceOffsets } from "../events/event-tables.js";
import { OldPlatformProgrammes } from "./programmes.service.js";

/**
 * #4612 — the root module of the `old-platform:programmes` process
 * (`programmes.main.ts`). It is no part of `AppModule` and takes nothing but
 * the database.
 */
@Module({
  imports: [DatabaseModule],
  providers: [
    OldPlatformProgrammes,
    ExpertsRepository,
    { provide: PLACE_OFFSETS, useFactory: readPlaceOffsets },
  ],
})
export class OldPlatformProgrammesModule {}
