import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
} from "@nestjs/common";
import { SchedulerRegistry } from "@nestjs/schedule";

import { ReconcileService } from "./reconcile.service.js";
import { RECONCILE_SWEEP_INTERVAL_MS } from "./auth.tokens.js";
import { describeSyncFailure } from "./sync-failure.js";

/** A failed full sweep stays due; it is not started again before this long. */
const SWEEP_RETRY_MS = 30 * 60_000;

/**
 * The tick of the account sync (003 EARS-19): follow Zitadel's changes, and run
 * the daily full sweep when it is due. The two run side by side, each with its
 * own overlap guard, and neither failure reaches the process.
 *
 * Only the HTTP server entry starts it (`listenApiServer`): a one-off command
 * boots the same graph and must not sync in the background.
 */
@Injectable()
export class ReconcileScheduler implements OnModuleDestroy {
  /** Name the dynamic interval is registered under in the SchedulerRegistry. */
  static readonly INTERVAL_NAME = "auth-reconcile";

  private readonly logger = new Logger(ReconcileScheduler.name);
  private following = false;
  private sweeping = false;
  private noSweepBefore = 0;

  constructor(
    @Inject(ReconcileService) private readonly reconcile: ReconcileService,
    @Inject(RECONCILE_SWEEP_INTERVAL_MS) private readonly intervalMs: number,
    // Named, not inferred: tsx/esbuild mis-emits `design:paramtypes` for an
    // inferred parameter after an `@Inject` one (module README).
    @Inject(SchedulerRegistry) private readonly registry: SchedulerRegistry,
  ) {}

  start(): void {
    if (this.intervalMs <= 0) {
      this.logger.log(
        "account sync disabled (RECONCILE_SWEEP_INTERVAL_MS=0); the manual sweep remains",
      );
      return;
    }
    this.clearInterval();
    const handle = setInterval(() => {
      void this.runOnce();
    }, this.intervalMs);
    this.registry.addInterval(ReconcileScheduler.INTERVAL_NAME, handle);
    this.logger.log(`account sync scheduled every ${this.intervalMs}ms`);
  }

  onModuleDestroy(): void {
    this.clearInterval();
  }

  private clearInterval(): void {
    if (
      this.registry.getIntervals().includes(ReconcileScheduler.INTERVAL_NAME)
    ) {
      this.registry.deleteInterval(ReconcileScheduler.INTERVAL_NAME);
    }
  }

  /** One tick; resolves when what it started is over, and never rejects. */
  async runOnce(): Promise<void> {
    await Promise.all([this.followChanges(), this.sweepIfDue()]);
  }

  private async followChanges(): Promise<void> {
    if (this.following) {
      this.logger.warn("change pass still running — skipping this tick");
      return;
    }
    this.following = true;
    try {
      const { reconciled, deactivated } = await this.reconcile.followChanges();
      if (reconciled + deactivated > 0) {
        this.logger.log(
          `change pass complete — reconciled ${reconciled}, deactivated ${deactivated}`,
        );
      }
    } catch (err) {
      this.logger.error(
        `change pass failed, the next tick reads the same changes again: ${describeSyncFailure(err)}`,
      );
    } finally {
      this.following = false;
    }
  }

  private async sweepIfDue(): Promise<void> {
    if (this.sweeping || Date.now() < this.noSweepBefore) return;
    this.sweeping = true;
    try {
      if (!(await this.reconcile.isSweepDue())) return;
      const startedAt = Date.now();
      this.logger.log("full sweep started");
      const { reconciled, deactivated } = await this.reconcile.sweep();
      this.logger.log(
        `full sweep complete in ${Math.round((Date.now() - startedAt) / 1000)}s — reconciled ${reconciled}, deactivated ${deactivated}`,
      );
    } catch (err) {
      this.noSweepBefore = Date.now() + SWEEP_RETRY_MS;
      this.logger.error(
        `full sweep failed, still due, next try in ${SWEEP_RETRY_MS / 60_000} min: ${describeSyncFailure(err)}`,
      );
    } finally {
      this.sweeping = false;
    }
  }
}
