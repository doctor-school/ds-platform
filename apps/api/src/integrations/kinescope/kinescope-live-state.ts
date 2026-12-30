import { Inject, Injectable } from "@nestjs/common";
import type { DrizzleHandle } from "@ds/db";
import { events, streamConfig } from "@ds/db";
import { and, eq } from "drizzle-orm";
import { DRIZZLE_DB } from "../../database/database.tokens.js";
import { KINESCOPE_CONFIG, type KinescopeConfig } from "./kinescope.types.js";

/** Kinescope waits 5 s for the whole answer (006 design, «What the room reads»). */
const READ_LIMIT_MS = 2_000;

/**
 * 006 EARS-21 — is the broadcast of a Kinescope event on? Only a «yes» is
 * held, by the start of its read: a room closed while the read was under way
 * must not add the length of the read to the 5 seconds.
 */
@Injectable()
export class KinescopeLiveState {
  /** Kinescope event id → the start of the read that said «yes». */
  private readonly held = new Map<string, number>();
  private readonly reads = new Map<string, Promise<boolean>>();
  /** Monotonic, so a corrected wall clock cannot lengthen a hold. */
  now = (): number => performance.now();

  constructor(
    @Inject(KINESCOPE_CONFIG) private readonly config: KinescopeConfig | null,
    @Inject(DRIZZLE_DB) private readonly db: DrizzleHandle["db"],
  ) {}

  /** `false` also for a read that failed or took too long; never rejects. */
  isOn(kinescopeEventId: string): Promise<boolean> {
    if (!this.config?.liveProjectId) return Promise.resolve(false);
    const since = this.held.get(kinescopeEventId);
    if (since !== undefined && !this.expired(since)) {
      return Promise.resolve(true);
    }
    const running = this.reads.get(kinescopeEventId);
    if (running) return running;
    const read = this.readAndHold(kinescopeEventId).finally(() =>
      this.reads.delete(kinescopeEventId),
    );
    this.reads.set(kinescopeEventId, read);
    return read;
  }

  private expired(since: number): boolean {
    return this.now() - since >= (this.config?.liveStateHoldMs ?? 0);
  }

  private async readAndHold(id: string): Promise<boolean> {
    for (const [key, since] of this.held) {
      if (this.expired(since)) this.held.delete(key);
    }
    const started = this.now();
    let timer: NodeJS.Timeout | undefined;
    try {
      const on = await Promise.race([
        this.read(id),
        new Promise<false>((resolve) => {
          timer = setTimeout(() => resolve(false), READ_LIMIT_MS);
        }),
      ]);
      // The timer alone is not enough: a blocked process fires it late.
      if (!on || this.now() - started > READ_LIMIT_MS) return false;
      this.held.set(id, started);
      return true;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  private async read(id: string): Promise<boolean> {
    const rows = await this.db
      .select({ eventId: streamConfig.eventId })
      .from(streamConfig)
      .innerJoin(events, eq(events.id, streamConfig.eventId))
      .where(
        and(
          eq(streamConfig.embedRef, id),
          eq(streamConfig.provider, "kinescope"),
          eq(streamConfig.recordStatus, "active"),
          eq(events.state, "live"),
          eq(events.recordStatus, "active"),
        ),
      )
      .limit(1);
    return rows.length > 0;
  }
}
