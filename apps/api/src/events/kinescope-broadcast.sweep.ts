import { Inject, Injectable } from "@nestjs/common";
import { SchedulerRegistry } from "@nestjs/schedule";
import {
  KINESCOPE_CONFIG,
  type KinescopeConfig,
} from "../integrations/kinescope/kinescope.types.js";
import { KinescopeReconcileSweep } from "../integrations/kinescope/reconcile-sweep.js";
import { KinescopeBroadcastService } from "./kinescope-broadcast.service.js";

/** 007 EARS-30, EARS-33 — the sweep of 024 §10.3 over the broadcasts of events. */
@Injectable()
export class KinescopeBroadcastSweep extends KinescopeReconcileSweep {
  static readonly INTERVAL_NAME = "event-kinescope-broadcast-reconcile";

  constructor(
    @Inject(KINESCOPE_CONFIG) config: KinescopeConfig | null,
    @Inject(KinescopeBroadcastService)
    private readonly broadcasts: KinescopeBroadcastService,
    @Inject(SchedulerRegistry) registry: SchedulerRegistry,
  ) {
    super(KinescopeBroadcastSweep.INTERVAL_NAME, config, registry);
  }

  /** One pass; answers how many records it worked. */
  async runOnce(now: Date = new Date()): Promise<number> {
    return (await this.exclusively(() => this.pass(now))) ?? 0;
  }

  protected async pass(now: Date): Promise<number> {
    const due = await this.broadcasts.due(now);
    await this.each(due, (id) => this.broadcasts.process(id, now));
    return due.length;
  }
}
