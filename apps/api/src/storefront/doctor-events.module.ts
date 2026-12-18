import { Module } from "@nestjs/common";
import { EventsModule } from "../events/events.module.js";
import { RecordingsModule } from "../recordings/recordings.module.js";
import { DoctorEventsRepository } from "./doctor-events.repository.js";
import { DoctorEventsService } from "./doctor-events.service.js";
import { SpecialtiesRepository } from "./specialties.repository.js";
import { SpecialtiesService } from "./specialties.service.js";
import { TargetingRepository } from "./targeting.repository.js";
import { TargetingService } from "./targeting.service.js";

/**
 * 019 — the doctor events read with the targeting it stands on, as a module of
 * its own: `StorefrontModule` serves it and `LearningModule` takes the cards of
 * a lesson's events from it (024 EARS-58). `StorefrontModule` imports
 * `LearningModule` (018 EARS-5), so the read cannot live in the former.
 */
@Module({
  // `EventsModule` — the ONE live resolution (019 EARS-6); `RecordingsModule` —
  // the ONE 014 recording projection the Academy past card carries (wave-2 gate
  // rows 10, 31): the doctor's recorded card carries the same answer.
  imports: [EventsModule, RecordingsModule],
  providers: [
    SpecialtiesRepository,
    SpecialtiesService,
    TargetingRepository,
    TargetingService,
    DoctorEventsRepository,
    DoctorEventsService,
  ],
  exports: [
    SpecialtiesService,
    // `SpecialtyFeedService` reads the directions of a specialty from it.
    TargetingRepository,
    TargetingService,
    DoctorEventsService,
  ],
})
export class DoctorEventsModule {}
