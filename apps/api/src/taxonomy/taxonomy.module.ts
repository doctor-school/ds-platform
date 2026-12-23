import { Module } from "@nestjs/common";
import { FilesModule } from "../files/index.js";
import { DirectionAdjacencyAdminController } from "./direction-adjacency.admin.controller.js";
import { DirectionAdjacencyRepository } from "./direction-adjacency.repository.js";
import { DirectionAdjacencyService } from "./direction-adjacency.service.js";
import { DirectionSpecialtiesAdminController } from "./direction-specialties.admin.controller.js";
import { DirectionSpecialtiesRepository } from "./direction-specialties.repository.js";
import { DirectionSpecialtiesService } from "./direction-specialties.service.js";
import { EventExpertsAdminController } from "./event-experts.admin.controller.js";
import { EventExpertsRepository } from "./event-experts.repository.js";
import { EventExpertsService } from "./event-experts.service.js";
import { EventProjectsAdminController } from "./event-projects.admin.controller.js";
import {
  EventProjectsPublicController,
  ProjectEventsPublicController,
} from "./event-projects.public.controller.js";
import { EventProjectsRepository } from "./event-projects.repository.js";
import { EventProjectsService } from "./event-projects.service.js";
import { EventDirectionsAdminController } from "./event-directions.admin.controller.js";
import {
  EventDirectionsPublicController,
  DirectionEventsPublicController,
} from "./event-directions.public.controller.js";
import { EventDirectionsRepository } from "./event-directions.repository.js";
import { EventDirectionsService } from "./event-directions.service.js";
import { ExpertsAdminController } from "./experts.admin.controller.js";
import { ExpertsRepository } from "./experts.repository.js";
import { ExpertsService } from "./experts.service.js";
import { PublicExpertResolver } from "./public-expert.resolver.js";
import {
  OrganisationExpertsController,
  PublicOrganisationsController,
} from "./public-organisations.controller.js";
import { PublicOrganisationsRepository } from "./public-organisations.repository.js";
import { PublicOrganisationsService } from "./public-organisations.service.js";
import { IdempotencyService } from "./idempotency.service.js";
import { LifecycleImpactService } from "./lifecycle-impact.service.js";
import { MediaCleanupService } from "./media/media-cleanup.service.js";
import { StillImageNormalizer } from "./media/still-image-normalizer.js";
import { UploadReconcileService } from "./media/upload-reconcile.service.js";
import { MediaSlotRegistry } from "./media/media-slot.registry.js";
import { OrganisationRolesAdminController } from "./organisation-roles.admin.controller.js";
import { OrganisationRolesRepository } from "./organisation-roles.repository.js";
import { OrganisationRolesService } from "./organisation-roles.service.js";
import { OrganisationsAdminController } from "./organisations.admin.controller.js";
import { ProjectOutputKindsAdminController } from "./project-output-kinds.admin.controller.js";
import { ProjectOutputKindsRepository } from "./project-output-kinds.repository.js";
import { ProjectOutputKindsService } from "./project-output-kinds.service.js";
import { ProjectResultsRepository } from "./project-results.repository.js";
import { ProjectResultsService } from "./project-results.service.js";
import { OrganisationsRepository } from "./organisations.repository.js";
import { OrganisationsService } from "./organisations.service.js";
import {
  ProjectCuratorAdminController,
  ProjectExpertsAdminController,
} from "./project-experts.admin.controller.js";
import { ExpertsPublicController } from "./experts.public.controller.js";
import {
  ExpertProjectsPublicController,
  ProjectExpertsPublicController,
} from "./project-experts.public.controller.js";
import { ProjectExpertsRepository } from "./project-experts.repository.js";
import { ProjectExpertsService } from "./project-experts.service.js";
import { ProjectPartnersAdminController } from "./project-partners.admin.controller.js";
import { EventPartnersAdminController } from "./event-partners.admin.controller.js";
import { EventPartnersRepository } from "./event-partners.repository.js";
import { EventPartnersService } from "./event-partners.service.js";
import { PartnershipLevelsAdminController } from "./partnership-levels.admin.controller.js";
import {
  OrganisationCountPublicController,
  PartnerProjectsPublicController,
  ProjectPartnersPublicController,
} from "./project-partners.public.controller.js";
import { ProjectPartnersRepository } from "./project-partners.repository.js";
import { ProjectPartnersService } from "./project-partners.service.js";
import { ProjectsAdminController } from "./projects.admin.controller.js";
import { ProjectsRepository } from "./projects.repository.js";
import { ProjectsService } from "./projects.service.js";
import { PublicProjectSummaryService } from "./public-project-summary.service.js";
import { PublicProjectsController } from "./public-projects.controller.js";
import { PublicProjectsRepository } from "./public-projects.repository.js";
import { PublicProjectsService } from "./public-projects.service.js";
import { EventSpeakersPublicController } from "./speaker-projection.public.controller.js";
import { SpeakerProjectionRepository } from "./speaker-projection.repository.js";
import { SpeakerProjectionService } from "./speaker-projection.service.js";
import { TaxonomyProblemFilter } from "./taxonomy.problem-filter.js";
import { DirectionsAdminController } from "./directions.admin.controller.js";
import { DirectionsRepository } from "./directions.repository.js";
import { DirectionsService } from "./directions.service.js";
import {
  EventKindsAdminController,
  EventKindsPublicController,
} from "./event-kinds.admin.controller.js";
import { EventKindsRepository } from "./event-kinds.repository.js";
import { EventKindsService } from "./event-kinds.service.js";

/**
 * 012 — Content taxonomy (#1283 EARS-1 opens it with the project vertical).
 *
 * The three shared services are deliberately module-level, not project-level:
 * `IdempotencyService` is the §6 retained-record contract, `StillImageNormalizer`
 * the §2.2 shared media component, `MediaCleanupService` the §5.1 durable cleanup
 * obligation and `UploadReconcileService` its §6 counterpart for objects a
 * never-committed request uploaded. #1284 (experts) and #1285 (directions) are wired here alongside
 * them; #1286 follows and consumes them unchanged — there is no second
 * normalizer and no second record shape. A direction touches only the idempotency
 * record: it has no media slot at all (012-design §2 ER), so the three media
 * services are simply not among its dependencies.
 *
 * `DatabaseModule` and `StorageModule` are `@Global`, so no import list is needed.
 */
@Module({
  imports: [FilesModule],
  // No `ScheduleModule.forRoot()` here: @nestjs/schedule's explorer scans the
  // WHOLE application for @Cron providers, and `AuthModule` already registers it
  // once. A second registration installs a second explorer, which re-registers
  // every @Cron method under a fresh name, so every job runs twice (pinned by
  // the readiness e2e's single-ScheduleModule assertion).
  controllers: [
    ProjectsAdminController,
    ExpertsAdminController,
    DirectionsAdminController,
    // 012 EARS-25…28 (#2509) — the event-kind dictionary.
    EventKindsAdminController,
    OrganisationsAdminController,
    OrganisationRolesAdminController,
    // 030 EARS-3 (#3503) — the «Виды результатов» reference book.
    ProjectOutputKindsAdminController,
    // #1289 EARS-7 — the expert↔event JOIN surface. It lives in this module
    // rather than in `events` because its whole contract (retained lifecycle,
    // idempotency record, RFC 7807 filter) is the taxonomy one; the event side
    // contributes only the parent row it locks.
    EventExpertsAdminController,
    EventProjectsAdminController,
    // #1293 EARS-11 — the direction↔event JOIN surface, same reasoning as the two
    // above: the relationship contract is the taxonomy's, the event side
    // contributes only the parent row it locks.
    EventDirectionsAdminController,
    // The §5.2 public traversals. They mount here, not in the events
    // module, because the relationship is what they read (see the file header).
    EventProjectsPublicController,
    ProjectEventsPublicController,
    // #1291 EARS-9 — the expert↔project JOIN surface, plus the curator handover
    // which sits on `admin/projects` because its subject is the PROJECT (§3.2).
    ProjectExpertsAdminController,
    ProjectCuratorAdminController,
    ProjectExpertsPublicController,
    // 029 EARS-4 / EARS-16, 031 EARS-1 — `/v1/public/experts`, `/count`, `/:idOrSlug`.
    ExpertsPublicController,
    ExpertProjectsPublicController,
    // #1292 EARS-10 — the partner↔project JOIN surface and its two §5.2 reads.
    ProjectPartnersAdminController,
    EventPartnersAdminController,
    PartnershipLevelsAdminController,
    ProjectPartnersPublicController,
    OrganisationCountPublicController,
    // 032 slice 2 (#5006) — the partner page: `/v1/public/organisations/:slug`,
    // `/projects`, `/experts`, and the signed-in `/v1/organisations/:slug/experts`.
    PublicOrganisationsController,
    OrganisationExpertsController,
    PartnerProjectsPublicController,
    // 030 EARS-8 / 9 / 13 (#3505) — `/v1/public/projects`, `/scale`, `/:idOrSlug`, `/:idOrSlug/results`.
    PublicProjectsController,
    EventDirectionsPublicController,
    DirectionEventsPublicController,
    EventKindsPublicController,
    // #1290 EARS-8 — the standalone half of the canonical merged speaker
    // projection. Same reasoning: the merge policy is the taxonomy's, the
    // event contributes only the parent key.
    EventSpeakersPublicController,
    // #1483 (ADR-0016 §2.8) — the two direction reference relations: which
    // Минздрав specialties a direction serves, and which directions are
    // adjacent to it. They live here because a direction is a taxonomy entity
    // and both surfaces are the taxonomy relationship contract verbatim; 017's
    // targeting resolution (#1484) is their consumer, not their owner.
    DirectionSpecialtiesAdminController,
    DirectionAdjacencyAdminController,
  ],
  providers: [
    IdempotencyService,
    StillImageNormalizer,
    MediaSlotRegistry,
    MediaCleanupService,
    UploadReconcileService,
    ProjectsRepository,
    ProjectsService,
    ExpertsRepository,
    ExpertsService,
    PublicExpertResolver,
    DirectionsRepository,
    DirectionsService,
    EventKindsRepository,
    EventKindsService,
    OrganisationsRepository,
    OrganisationsService,
    OrganisationRolesRepository,
    OrganisationRolesService,
    ProjectOutputKindsRepository,
    ProjectOutputKindsService,
    ProjectResultsRepository,
    ProjectResultsService,
    EventExpertsRepository,
    EventExpertsService,
    EventProjectsRepository,
    EventProjectsService,
    ProjectExpertsRepository,
    ProjectExpertsService,
    ProjectPartnersRepository,
    ProjectPartnersService,
    EventPartnersRepository,
    EventPartnersService,
    // The ONE `PublicProjectSummary` builder (#1292). Module-level rather than
    // per-vertical because EARS-6, EARS-9 and EARS-10 all emit that DTO, and a
    // copy per vertical is how `primaryPartner` goes back to being null on one
    // route while being populated on another.
    PublicProjectSummaryService,
    // 030 EARS-8 / 9 / 13 (#3505) — the Academy catalog, scale line and page.
    PublicProjectsRepository,
    PublicProjectsService,
    PublicOrganisationsRepository,
    PublicOrganisationsService,
    EventDirectionsRepository,
    EventDirectionsService,
    SpeakerProjectionRepository,
    SpeakerProjectionService,
    DirectionSpecialtiesRepository,
    DirectionSpecialtiesService,
    DirectionAdjacencyRepository,
    DirectionAdjacencyService,
    // The §3.1 preview/confirmation seam, authored once for every 012 resource
    // with a retire/restore pair (#1288 is the first adopter, #1295/#1296 next).
    LifecycleImpactService,
    // Registered as a provider (not just referenced by class in `@UseFilters`)
    // so Nest resolves its IdempotencyService dependency: the filter is what
    // fenced-stores a deterministic refusal for replay (§6 bullet 3).
    TaxonomyProblemFilter,
  ],
  exports: [
    IdempotencyService,
    // #1290 EARS-8 — exported so the 004 event page and the upcoming-broadcast
    // listing (events module) read speakers through THIS resolver. Exporting it
    // is what makes «one canonical resolver» enforceable rather than aspirational.
    SpeakerProjectionService,
    // 031 EARS-1 (#4827) — the events module answers an expert's broadcasts
    // behind the same eligibility check as the two taxonomy reads.
    PublicExpertResolver,
    // 032 EARS-30 (#5006) — the same for a partner's events.
    PublicOrganisationsService,
    // Exported for the sibling relationship verticals (#1295 / #1296): they
    // adopt this exact envelope rather than re-deriving a token format.
    LifecycleImpactService,
    // Exported for 014's recordings module (#1339): it declares its own
    // controller, and a controller-level `@UseFilters(TaxonomyProblemFilter)`
    // is resolved from the DECLARING module's context. Exporting the existing
    // provider is what keeps 014 on ONE RFC 7807 filter instead of a copy.
    TaxonomyProblemFilter,
    StillImageNormalizer,
    // #3572 — exported so a module outside taxonomy that writes a media slot
    // through the same upload pipeline registers its column here (onModuleInit)
    // and both sweeps' reference predicate sees it.
    MediaSlotRegistry,
    MediaCleanupService,
    UploadReconcileService,
  ],
})
export class TaxonomyModule {}
