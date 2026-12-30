import { Module } from "@nestjs/common";
import { CongressModule } from "../congress/congress.module.js";
import { LearningAttendanceModule } from "../learning/learning-attendance.module.js";
import { PointsModule } from "../points/points.module.js";
import { RecordingsModule } from "../recordings/recordings.module.js";
import { ParticipationOutcomesModule } from "../room/participation-outcomes.module.js";
import { AttendanceAdminController } from "./attendance.admin.controller.js";
import { CongressAttendanceService } from "./congress-attendance.service.js";
import { DeskRegistrationAdminController } from "./desk-registration.admin.controller.js";
import { EventRosterAdminController } from "./event-roster.admin.controller.js";
import { EventGrantPolicy } from "../authz/event-grant.policy.js";
import { MyEventsController } from "./my-events.controller.js";
import { RegistrationController } from "./registration.controller.js";
import { RegistrationRepository } from "./registration.repository.js";
import { RegistrationService } from "./registration.service.js";

/**
 * 005 registration module — the `doctor_guest`-authenticated `RegisterForEvent`
 * command, the per-user `EventRegistrationState` read (design §1), and the
 * `MyEvents` «мои события» list (EARS-6). Depends on the @Global DatabaseModule
 * (DRIZZLE_DB); the global `AuthzGuard` enforces the per-route EARS-10
 * `doctor_guest` classification. It reads the `events` (007) and `users` (003)
 * tables read-only — no cross-module provider dependency, so it never edits the
 * 004/007 events surface.
 */
@Module({
  // 014 EARS-9: the «Записи» tab badges each finished registration with feature
  // 014's OWN canonical recording projection (#1340) rather than re-deriving the
  // edited-over-raw rule here — so the badge on a doctor's row and the badge on
  // the public card have one implementation.
  // 044 EARS-35: the desk route enters walk-ins through the congress intake
  // use-case itself (`CongressSignUpService`), never through a copy of it.
  // 025 EARS-14 — a sign-up reports `registration.created` to the points
  // engine inside the registration's transaction (`PointsEngine.record`).
  // 024 EARS-63 — an attendance mark writes the learning attendance facts,
  // and after the event's end the outcome (ADR-0016 design §2.19).
  imports: [
    RecordingsModule,
    CongressModule,
    PointsModule,
    LearningAttendanceModule,
    ParticipationOutcomesModule,
  ],
  // 044 EARS-18: the registrar's roster route is the third controller of this
  // module — the read model it serves is owned here, so the route lives beside
  // it rather than on the 007 `platform_admin` events surface (its own file
  // documents why the two authorization classes stay apart).
  controllers: [
    RegistrationController,
    MyEventsController,
    EventRosterAdminController,
    DeskRegistrationAdminController,
    // 044 EARS-34: the per-day attendance mark, on the same desk-route family.
    AttendanceAdminController,
  ],
  // 044 EARS-38: the event-binding step every desk route runs (stateless; it
  // reads `event_role_grants` through the @Global DRIZZLE_DB).
  providers: [
    RegistrationService,
    RegistrationRepository,
    EventGrantPolicy,
    CongressAttendanceService,
  ],
  exports: [RegistrationService],
})
export class RegistrationModule {}
