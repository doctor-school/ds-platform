import { Inject, Injectable } from "@nestjs/common";
import { SchedulerRegistry } from "@nestjs/schedule";
import {
  KINESCOPE_CONFIG,
  type KinescopeConfig,
} from "../../integrations/kinescope/kinescope.types.js";
import { KinescopeReconcileSweep } from "../../integrations/kinescope/reconcile-sweep.js";
import { VideoHandoffService } from "./video-handoff.service.js";
import { VideoUploadService } from "./video-upload.service.js";

/**
 * 024 EARS-49 (024-design §10.3) — the sweep of the lesson video handoffs. Each
 * pass works every handoff `sending` or `processing` and every `done` one within
 * 24 h, then marks masters left `uploading` past `VIDEO_UPLOAD_ABANDON_HOURS`
 * abandoned.
 */
@Injectable()
export class VideoReconcileSweep extends KinescopeReconcileSweep {
  static readonly INTERVAL_NAME = "learning-video-reconcile";

  constructor(
    @Inject(KINESCOPE_CONFIG) config: KinescopeConfig | null,
    @Inject(VideoHandoffService) private readonly handoffs: VideoHandoffService,
    @Inject(VideoUploadService) private readonly uploads: VideoUploadService,
    @Inject(SchedulerRegistry) registry: SchedulerRegistry,
  ) {
    super(VideoReconcileSweep.INTERVAL_NAME, config, registry);
  }

  /** One pass; answers how many handoffs it worked and masters it abandoned. */
  async runOnce(
    now: Date = new Date(),
  ): Promise<{ handoffs: number; abandoned: number }> {
    return (
      (await this.exclusively(() => this.pass(now))) ?? {
        handoffs: 0,
        abandoned: 0,
      }
    );
  }

  protected async pass(
    now: Date,
  ): Promise<{ handoffs: number; abandoned: number }> {
    const due = await this.handoffs.dueHandoffs(now);
    await this.each(due, (id) => this.handoffs.process(id, now));
    return {
      handoffs: due.length,
      abandoned: await this.uploads.abandonStale(now),
    };
  }
}
