import {
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from "@nestjs/common";
import type { SchedulerRegistry } from "@nestjs/schedule";
import type { KinescopeConfig } from "./kinescope.types.js";
import { describeError } from "./record-first.js";

/**
 * 024-design §10.3 — a reconciliation sweep: a scheduler interval every
 * `KINESCOPE_RECONCILE_EVERY_MIN` minutes over a table of records that is itself
 * the durable work list (no queue). Off when the integration is off. An
 * environment without Kinescope's webhook learns every outcome here.
 */
export abstract class KinescopeReconcileSweep
  implements OnModuleInit, OnModuleDestroy
{
  protected readonly logger: Logger;
  private running = false;

  protected constructor(
    private readonly intervalName: string,
    protected readonly config: KinescopeConfig | null,
    private readonly registry: SchedulerRegistry,
  ) {
    this.logger = new Logger(new.target.name);
  }

  onModuleInit(): void {
    this.clear();
    if (!this.config) return;
    const handle = setInterval(
      () => {
        void this.exclusively(() => this.pass(new Date()));
      },
      this.config.reconcileEveryMin * 60 * 1000,
    );
    handle.unref();
    this.registry.addInterval(this.intervalName, handle);
  }

  onModuleDestroy(): void {
    this.clear();
  }

  protected abstract pass(now: Date): Promise<unknown>;

  /** One pass at a time in a process; `null` when it did not run or failed as a whole. */
  protected async exclusively<T>(run: () => Promise<T>): Promise<T | null> {
    if (!this.config || this.running) return null;
    this.running = true;
    try {
      return await run();
    } catch (err) {
      this.logger.error(`reconcile pass failed: ${describeError(err)}`);
      return null;
    } finally {
      this.running = false;
    }
  }

  /** One record's failure (a Kinescope outage) leaves it to the next pass. */
  protected async each(
    ids: readonly string[],
    process: (id: string) => Promise<void>,
  ): Promise<void> {
    for (const id of ids) {
      try {
        await process(id);
      } catch (err) {
        this.logger.warn(`${id} not reconciled: ${describeError(err)}`);
      }
    }
  }

  private clear(): void {
    if (this.registry.getIntervals().includes(this.intervalName))
      this.registry.deleteInterval(this.intervalName);
  }
}
