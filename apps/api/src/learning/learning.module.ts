import {
  Inject,
  Logger,
  Module,
  type OnApplicationBootstrap,
  type OnModuleInit,
} from "@nestjs/common";
import {
  type DrizzleHandle,
  learningQuestions,
  learningSteps,
} from "@ds/db";
import {
  LearningAdminService,
  LearningDoctorService,
  LearningEventBus,
  resumeRuleChanges,
  type LearningServerDeps,
} from "@ds/learning/server";
import { withRequestAuditContext } from "../audit/audit-context.tx.js";
import { DRIZZLE_DB } from "../database/database.tokens.js";
import { MailerModule } from "../mailer/mailer.module.js";
import { MAILER, type Mailer } from "../mailer/mailer.types.js";
import { PointsEngine } from "../points/engine/points-engine.service.js";
import { PointsModule } from "../points/points.module.js";
import {
  OBJECT_STORAGE,
  type ObjectStorage,
} from "../storage/storage.types.js";
import { MediaSlotRegistry } from "../taxonomy/index.js";
import { TaxonomyModule } from "../taxonomy/taxonomy.module.js";
import { LearningAdminController } from "./learning.admin.controller.js";
import { LearningProblemFilter } from "./learning.errors.js";
import { LearningMeController } from "./learning.me.controller.js";
import { learningNoticeSender } from "./learning.notices.js";
import { LearningPublicController } from "./learning.public.controller.js";

/** The `@ds/learning/server` seams wired once per process (024-design §1). */
export const LEARNING_DEPS = Symbol("LEARNING_DEPS");

/**
 * 024 — the learning path host. The logic lives in `@ds/learning/server`
 * (framework-free); this module only supplies its seams: the database, the
 * audit-attributed transaction (010), the 025 `PointsEngine` (facts recorded
 * inside the causing transaction), the 012 media signer for `download` files,
 * the in-process event bus and the 023 school-opened product notice
 * (`Mailer`). `TaxonomyModule` gives the shared 012 idempotency record, problem
 * filter and media pipeline.
 */
@Module({
  imports: [TaxonomyModule, PointsModule, MailerModule],
  controllers: [
    LearningAdminController,
    LearningPublicController,
    LearningMeController,
  ],
  providers: [
    LearningProblemFilter,
    {
      provide: LEARNING_DEPS,
      inject: [DRIZZLE_DB, PointsEngine, OBJECT_STORAGE, MAILER],
      useFactory: (
        db: DrizzleHandle["db"],
        points: PointsEngine,
        storage: ObjectStorage,
        mailer: Mailer,
      ): LearningServerDeps => ({
        db,
        transaction: (fn) => withRequestAuditContext(db, fn),
        points: { record: (tx, fact) => points.record(tx, fact) },
        media: { signedUrl: (key) => storage.urlFor(key) },
        events: new LearningEventBus(),
        notices: learningNoticeSender(
          db,
          mailer,
          new Logger("LearningSchoolOpenedNotice"),
        ),
      }),
    },
    {
      provide: LearningAdminService,
      inject: [LEARNING_DEPS],
      useFactory: (deps: LearningServerDeps) => new LearningAdminService(deps),
    },
    {
      provide: LearningDoctorService,
      inject: [LEARNING_DEPS],
      useFactory: (deps: LearningServerDeps) => new LearningDoctorService(deps),
    },
  ],
  exports: [LearningDoctorService],
})
export class LearningModule implements OnModuleInit, OnApplicationBootstrap {
  private readonly logger = new Logger(LearningModule.name);

  constructor(
    @Inject(MediaSlotRegistry) private readonly slots: MediaSlotRegistry,
    @Inject(LEARNING_DEPS) private readonly deps: LearningServerDeps,
  ) {}

  /** `learning_steps.media_ref` is a 012 media slot: both sweeps must see it before any cron runs (#3572). */
  onModuleInit(): void {
    this.slots.register(learningSteps.mediaRef);
    // 024 EARS-32 — an `image-choice` question's image.
    this.slots.register(learningQuestions.mediaRef);
  }

  /**
   * 024 EARS-31 — resume every rule change whose after-commit recompute was
   * interrupted (`recomputed_at` NULL). The recompute is the idempotent
   * projection diff; reads compute live meanwhile, so it runs in the
   * background and never delays boot.
   */
  onApplicationBootstrap(): void {
    void resumeRuleChanges(this.deps, undefined, (id, err) =>
      this.logger.error(
        `learning rule change ${id} recompute failed, left for the next resume: ${err instanceof Error ? err.message : String(err)}`,
      ),
    ).then(
      (n) => {
        if (n > 0)
          this.logger.log(`resumed ${n} learning rule change recompute(s)`);
      },
      (err: unknown) =>
        this.logger.error(
          `learning rule change resume failed: ${err instanceof Error ? err.message : String(err)}`,
        ),
    );
  }
}
