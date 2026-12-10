import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from "@nestjs/common";
import { SchedulerRegistry } from "@nestjs/schedule";
import {
  KINESCOPE_CONFIG,
  type KinescopeConfig,
} from "../../integrations/kinescope/kinescope.types.js";
import { VideoHandoffService } from "./video-handoff.service.js";
import { VideoUploadService } from "./video-upload.service.js";

/**
 * 024 EARS-49 (024-design §10.3) — the reconciliation sweep, the running 012
 * pattern: a scheduler interval every `KINESCOPE_RECONCILE_EVERY_MIN` minutes,
 * a row lease per handoff (`VideoHandoffService.process`), and the handoff
 * table as the durable work list (no queue). Each pass works every handoff
 * `sending` or `processing` and every `done` one within 24 h, then marks
 * masters left `uploading` past `VIDEO_UPLOAD_ABANDON_HOURS` abandoned. Off
 * when the integration is off. A non-production environment, which receives
 * no webhook, learns every outcome here (EARS-53).
 */
@Injectable()
export class VideoReconcileSweep implements OnModuleInit, OnModuleDestroy {
  static readonly INTERVAL_NAME = "learning-video-reconcile";

  private readonly logger = new Logger(VideoReconcileSweep.name);
  private running = false;

  constructor(
    @Inject(KINESCOPE_CONFIG) private readonly config: KinescopeConfig | null,
    @Inject(VideoHandoffService) private readonly handoffs: VideoHandoffService,
    @Inject(VideoUploadService) private readonly uploads: VideoUploadService,
    @Inject(SchedulerRegistry) private readonly registry: SchedulerRegistry,
  ) {}

  onModuleInit(): void {
    this.clear();
    if (!this.config) return;
    const handle = setInterval(
      () => {
        void this.runOnce();
      },
      this.config.reconcileEveryMin * 60 * 1000,
    );
    handle.unref();
    this.registry.addInterval(VideoReconcileSweep.INTERVAL_NAME, handle);
  }

  onModuleDestroy(): void {
    this.clear();
  }

  /** One pass; answers how many handoffs it worked and masters it abandoned. */
  async runOnce(
    now: Date = new Date(),
  ): Promise<{ handoffs: number; abandoned: number }> {
    if (!this.config || this.running) return { handoffs: 0, abandoned: 0 };
    this.running = true;
    try {
      const due = await this.handoffs.dueHandoffs(now);
      for (const id of due) {
        try {
          await this.handoffs.process(id, now);
        } catch (err) {
          // One handoff's failure (a Kinescope outage) leaves it to the next pass.
          this.logger.warn(
            `handoff ${id} not reconciled: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
      const abandoned = await this.uploads.abandonStale(now);
      return { handoffs: due.length, abandoned };
    } catch (err) {
      this.logger.error(
        `video reconcile pass failed: ${err instanceof Error ? err.message : String(err)}`,
      );
      return { handoffs: 0, abandoned: 0 };
    } finally {
      this.running = false;
    }
  }

  private clear(): void {
    if (
      this.registry.getIntervals().includes(VideoReconcileSweep.INTERVAL_NAME)
    )
      this.registry.deleteInterval(VideoReconcileSweep.INTERVAL_NAME);
  }
}
