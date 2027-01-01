import { Inject, Injectable, Logger } from "@nestjs/common";
import {
  eventKinescopeBroadcasts,
  events,
  streamConfig,
  type DrizzleHandle,
  type Event,
  type KinescopeBroadcastRow,
} from "@ds/db";
import type {
  KinescopeBroadcastFailureReason,
  KinescopeBroadcastRead,
  StreamConfig,
} from "@ds/schemas";
import { and, eq, inArray, lte, or, sql } from "drizzle-orm";
import { withRequestAuditContext } from "../audit/audit-context.tx.js";
import { DRIZZLE_DB } from "../database/database.tokens.js";
import {
  KINESCOPE_API,
  KINESCOPE_CONFIG,
  type KinescopeApi,
  type KinescopeConfig,
} from "../integrations/kinescope/kinescope.types.js";
import {
  BackgroundPasses,
  describeError,
  DUPLICATE_SEARCH_WINDOW_MS,
  keepOne,
  underRowLease,
} from "../integrations/kinescope/record-first.js";
import {
  ACTIVE_EVENT,
  type Tx,
  writeStream,
} from "../events/events.repository.js";
import { KinescopeBroadcastNotReadyError } from "./event-broadcast.errors.js";

// 007 EARS-29, EARS-30, EARS-33 (007 design, «Amendment — 2026-12-30») — the record
// of an event's Kinescope broadcast, over the record-first rules of 024 §10.2:
// - the row is committed before any call, and `outcome_unknown` before every create,
//   so a crash in mid-call also means: look before repeating;
// - every pass runs under the row lease;
// - only an answer of the Kinescope API moves a record;
// - a create is sent only while the record is `creating`, so never after the close.
//
// Nothing here reads, holds or logs the server or the key (EARS-31).

/** EARS-33 — how long an event whose outcome was never learnt is looked up after the close. */
const LOOKUP_AFTER_CLOSE_MS = DUPLICATE_SEARCH_WINDOW_MS;

type Db = DrizzleHandle["db"];

@Injectable()
export class KinescopeBroadcastService {
  private readonly logger = new Logger("KinescopeBroadcast");
  private readonly passes = new BackgroundPasses(
    (id) => this.process(id),
    (id, err) =>
      this.logger.error(
        `broadcast ${id} pass failed, left for the sweep: ${describeError(err)}`,
      ),
  );
  /** Below the 30 seconds of the admin's proxy. */
  answerLimitMs = 25_000;
  /** EARS-34 — this process has seen Kinescope confirm the DRM callback. */
  private protectionConfirmed = false;

  constructor(
    @Inject(DRIZZLE_DB) private readonly db: Db,
    @Inject(KINESCOPE_API) private readonly kinescope: KinescopeApi | null,
    @Inject(KINESCOPE_CONFIG) private readonly config: KinescopeConfig | null,
  ) {}

  /** EARS-34 — the environment has a live project, so the card offers Kinescope. */
  get available(): boolean {
    return this.kinescope !== null && Boolean(this.config?.liveProjectId);
  }

  /** EARS-34 — `available`, and production only with the whole viewer check. */
  get mayCreate(): boolean {
    return (
      this.available &&
      (!this.config!.production ||
        (this.config!.drmCallback !== null && this.config!.drmJwtKey !== null))
    );
  }

  async find(eventId: string): Promise<KinescopeBroadcastRow | null> {
    const [row] = await this.db
      .select()
      .from(eventKinescopeBroadcasts)
      .where(eq(eventKinescopeBroadcasts.eventId, eventId));
    return row ?? null;
  }

  async read(eventId: string): Promise<KinescopeBroadcastRead> {
    const row = await this.find(eventId);
    return {
      available: this.available,
      broadcast: row && {
        state: row.state,
        // The flag is raised before a call: while a pass is at work, no answer is
        // missing yet.
        outcomeUnknown:
          row.outcomeUnknown &&
          !(row.leaseUntil !== null && row.leaseUntil > new Date()),
        failureReason:
          row.failureReason as KinescopeBroadcastFailureReason | null,
        createdAt: row.createdAt.toISOString(),
        readyAt: row.readyAt?.toISOString() ?? null,
        finishedAt: row.finishedAt?.toISOString() ?? null,
      },
    };
  }

  /** EARS-32 — the stream of an event that goes over to its own broadcast. */
  async streamOf(eventId: string): Promise<StreamConfig> {
    const row = await this.find(eventId);
    if (row?.state !== "ready" || !row.kinescopeEventId)
      throw new KinescopeBroadcastNotReadyError();
    return { provider: "kinescope", embedRef: row.kinescopeEventId };
  }

  /**
   * EARS-29, EARS-30 — commit the record of a create or of a repeat; no call yet.
   * `guard` refuses under the event's row lock by throwing. A record in `creating`
   * or `ready` is left as it is. Answers the record to work, `null` for no event.
   */
  async request(
    eventId: string,
    actorSub: string | null,
    guard: (event: Event, current: KinescopeBroadcastRow | null) => void,
  ): Promise<KinescopeBroadcastRow | null> {
    return withRequestAuditContext(this.db, async (tx) => {
      const event = await lockEvent(tx, eventId);
      if (!event) return null;
      const [current] = await tx
        .select()
        .from(eventKinescopeBroadcasts)
        .where(eq(eventKinescopeBroadcasts.eventId, eventId));
      guard(event, current ?? null);
      if (current && current.state !== "failed") return current;
      const asked = {
        state: "creating" as const,
        failureReason: null,
        stateSince: new Date(),
        streamVersionSeen: await streamVersionOf(tx, eventId),
      };
      const [row] = current
        ? await tx
            .update(eventKinescopeBroadcasts)
            .set(asked)
            .where(eq(eventKinescopeBroadcasts.id, current.id))
            .returning()
        : await tx
            .insert(eventKinescopeBroadcasts)
            .values({ eventId, createdBy: actorSub, ...asked })
            .returning();
      return row!;
    });
  }

  /**
   * EARS-33 — inside the transaction that closes the room or cancels the event: the
   * record becomes `finishing`. The function returned works it, and is called after
   * the commit, off the response path. A `failed` record whose outcome is known has
   * nothing in Kinescope and stays as it is.
   */
  async endWithEvent(tx: Tx, eventId: string): Promise<() => void> {
    const [row] = await tx
      .update(eventKinescopeBroadcasts)
      .set({ state: "finishing", failureReason: null, stateSince: new Date() })
      .where(
        and(
          eq(eventKinescopeBroadcasts.eventId, eventId),
          or(
            inArray(eventKinescopeBroadcasts.state, ["creating", "ready"]),
            and(
              eq(eventKinescopeBroadcasts.state, "failed"),
              eq(eventKinescopeBroadcasts.outcomeUnknown, true),
            ),
          ),
        ),
      )
      .returning({ id: eventKinescopeBroadcasts.id });
    return () => {
      if (row) void this.passes.kick(row.id);
    };
  }

  /**
   * The pass an operator waits for. One that takes longer than the admin's proxy waits
   * goes on by itself, and the card reads the record again. Never rejects: what fails is
   * left for the sweep.
   */
  async workNow(id: string): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      this.passes.kick(id),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, this.answerLimitMs);
      }),
    ]);
    clearTimeout(timer);
  }

  /** Wait for every pass run off the response path (tests). */
  drain(): Promise<void> {
    return this.passes.drain();
  }

  /**
   * What the sweep works: `creating`, `finishing`, and for 24 hours after success
   * the rest, for late duplicates (EARS-30).
   */
  async due(now: Date): Promise<string[]> {
    const rows = await this.db
      .select({ id: eventKinescopeBroadcasts.id })
      .from(eventKinescopeBroadcasts)
      .where(
        or(
          inArray(eventKinescopeBroadcasts.state, ["creating", "finishing"]),
          and(
            inArray(eventKinescopeBroadcasts.state, ["ready", "finished"]),
            sql`coalesce(${eventKinescopeBroadcasts.readyAt}, ${eventKinescopeBroadcasts.finishedAt}) > ${new Date(now.getTime() - DUPLICATE_SEARCH_WINDOW_MS)}`,
          ),
        ),
      )
      .orderBy(eventKinescopeBroadcasts.createdAt);
    return rows.map((r) => r.id);
  }

  /** One pass over one record; nothing when another pass holds it. */
  async process(id: string, now: Date = new Date()): Promise<void> {
    if (!this.available) return;
    await underRowLease(this.db, eventKinescopeBroadcasts, id, async (row) => {
      await this.work(row, now);
      if (row.state === "finishing") return;
      // The room closed while this pass was at work: its own pass met the lease.
      const after = await this.find(row.eventId);
      if (after?.state === "finishing") await this.finish(after, now);
    });
  }

  private async work(row: KinescopeBroadcastRow, now: Date): Promise<void> {
    switch (row.state) {
      case "failed":
        return;
      case "creating":
        try {
          return await this.create(row);
        } finally {
          // Also when the lookup failed: an outage must not hold a record for ever.
          await this.giveUpIfDue(
            row,
            "gave-up",
            this.config!.handoffGiveUpHours * 3600 * 1000,
            now,
          );
        }
      case "finishing":
        return this.finish(row, now);
      case "ready":
        return this.deleteDuplicates(
          row,
          (await this.lookUp(row.id, row.kinescopeEventId)).duplicates,
        );
      case "finished":
        return this.deleteAllFound(row.id);
    }
  }

  private async create(row: KinescopeBroadcastRow): Promise<void> {
    const api = this.kinescope!;
    if (row.outcomeUnknown) {
      const { kept, duplicates } = await this.lookUp(row.id, null);
      if (kept) {
        await this.settle(row, kept.id);
        return this.deleteDuplicates(row, [kept, ...duplicates]);
      }
    }
    if (!(await this.confirmProtection()))
      return this.fail(row, "protection-not-confirmed");
    const eventTitle = await this.markSent(row);
    if (eventTitle === null) return;
    const outcome = await api.createLiveEvent({
      creationId: row.id,
      eventTitle,
      protected: this.config!.drmCallback !== null,
    });
    switch (outcome.kind) {
      case "accepted":
        return this.settle(row, outcome.eventId);
      case "refused":
        return this.fail(row, "refused");
      case "unknown":
        this.event("KinescopeBroadcastOutcomeUnknown", {
          creationId: row.id,
          reason: outcome.reason,
        });
    }
  }

  /**
   * EARS-34 — before the first creation of this process, Kinescope must confirm the
   * viewer check of the live project, whatever happened at boot.
   */
  private async confirmProtection(): Promise<boolean> {
    if (!this.mayCreate) return false;
    const callback = this.config!.drmCallback;
    if (!callback || this.protectionConfirmed) return true;
    try {
      await this.kinescope!.putLiveProjectDrmAuth({
        url: callback.url,
        username: callback.login,
        password: callback.password,
      });
      this.protectionConfirmed = true;
      return true;
    } catch (err) {
      this.logger.error(
        `live project DRM callback not confirmed: ${describeError(err)}`,
      );
      return false;
    }
  }

  /**
   * «The outcome is unknown» is committed before the call. `null` when the room was
   * closed or this pass has lost its lease: then nothing may be sent.
   */
  private async markSent(row: KinescopeBroadcastRow): Promise<string | null> {
    const [sent] = await this.db
      .update(eventKinescopeBroadcasts)
      .set({ outcomeUnknown: true })
      .from(events)
      .where(
        and(
          eq(eventKinescopeBroadcasts.id, row.id),
          eq(eventKinescopeBroadcasts.state, "creating"),
          eq(eventKinescopeBroadcasts.leaseUntil, row.leaseUntil!),
          eq(events.id, eventKinescopeBroadcasts.eventId),
        ),
      )
      .returning({ title: events.title });
    return sent?.title ?? null;
  }

  /**
   * EARS-29 — Kinescope has the event. A `creating` record becomes `ready`, and with
   * it the stream of a `draft` or `published` event, unless somebody has changed the
   * stream since the create was asked for. After the close the id is only recorded:
   * such an event is finished and never becomes the stream (EARS-33).
   */
  private async settle(
    { id, eventId }: KinescopeBroadcastRow,
    kinescopeEventId: string,
  ): Promise<void> {
    const streamSet = await withRequestAuditContext(this.db, async (tx) => {
      const event = await lockEvent(tx, eventId);
      const [row] = await tx
        .select()
        .from(eventKinescopeBroadcasts)
        .where(eq(eventKinescopeBroadcasts.id, id))
        .for("update");
      const found = { kinescopeEventId, outcomeUnknown: false };
      const byId = eq(eventKinescopeBroadcasts.id, id);
      if (row?.state !== "creating") {
        if (row?.state === "finishing" && !row.kinescopeEventId)
          await tx.update(eventKinescopeBroadcasts).set(found).where(byId);
        return false;
      }
      const now = new Date();
      await tx
        .update(eventKinescopeBroadcasts)
        .set({ ...found, state: "ready", readyAt: now, stateSince: now })
        .where(byId);
      if (
        (event?.state !== "draft" && event?.state !== "published") ||
        (await streamVersionOf(tx, eventId)) !== row.streamVersionSeen
      )
        return false;
      await writeStream(tx, eventId, {
        provider: "kinescope",
        embedRef: kinescopeEventId,
      });
      await tx
        .update(events)
        .set({ version: sql`${events.version} + 1`, updatedAt: now })
        .where(eq(events.id, eventId));
      return true;
    });
    this.event("KinescopeBroadcastFound", {
      creationId: id,
      kinescopeEventId,
      streamSet,
    });
  }

  /**
   * EARS-33 — finish what the record holds in Kinescope. With no id yet it is only
   * looked up, never sent: none found within 24 hours ends the record as `failed`.
   */
  private async finish(row: KinescopeBroadcastRow, now: Date): Promise<void> {
    let kinescopeEventId = row.kinescopeEventId;
    if (!kinescopeEventId) {
      const { kept } = await this.lookUp(row.id, null);
      if (!kept)
        return this.giveUpIfDue(row, "not-found", LOOKUP_AFTER_CLOSE_MS, now);
      kinescopeEventId = kept.id;
      await this.settle(row, kinescopeEventId);
    }
    await this.finishInKinescope(kinescopeEventId);
    await this.deleteAllFound(row.id);
    await this.db
      .update(eventKinescopeBroadcasts)
      .set({
        state: "finished",
        finishedAt: new Date(),
        stateSince: new Date(),
        outcomeUnknown: false,
      })
      .where(
        and(
          eq(eventKinescopeBroadcasts.id, row.id),
          eq(eventKinescopeBroadcasts.state, "finishing"),
        ),
      );
    this.event("KinescopeBroadcastFinished", {
      creationId: row.id,
      kinescopeEventId,
    });
  }

  /**
   * The calls of a finish, in this order: ending alone leaves the key working, and a
   * deletion without the end loses the recording (#4987, «Measured on Kinescope»).
   * Each can be repeated. The read of the recordings (014 EARS-37, #4988) goes
   * between the two.
   */
  private async finishInKinescope(kinescopeEventId: string): Promise<void> {
    await this.kinescope!.endLiveStream(kinescopeEventId);
    await this.kinescope!.deleteLiveEvent(kinescopeEventId);
  }

  private async lookUp(creationId: string, recorded: string | null) {
    return keepOne(
      await this.kinescope!.listLiveEventsByCreationId(creationId),
      recorded,
      (found) => found.createdAt,
    );
  }

  /** After the finish no event with the creation id stays. */
  private async deleteAllFound(creationId: string): Promise<void> {
    for (const { id } of await this.kinescope!.listLiveEventsByCreationId(
      creationId,
    ))
      await this.deleteDuplicate(creationId, id);
  }

  /**
   * A deletion cannot be undone, so the recorded event is read again before each one
   * and never deleted, whatever this pass took for the kept one.
   */
  private async deleteDuplicates(
    { id, eventId }: KinescopeBroadcastRow,
    found: readonly { id: string }[],
  ): Promise<void> {
    for (const event of found) {
      const recorded = (await this.find(eventId))?.kinescopeEventId;
      if (recorded && recorded !== event.id)
        await this.deleteDuplicate(id, event.id);
    }
  }

  /** It was shown to nobody, so no signal can be on it. */
  private async deleteDuplicate(
    creationId: string,
    kinescopeEventId: string,
  ): Promise<void> {
    await this.kinescope!.deleteLiveEvent(kinescopeEventId);
    this.event("KinescopeBroadcastDuplicateDeleted", {
      creationId,
      kinescopeEventId,
    });
  }

  /**
   * Nothing was created by this attempt. An unknown outcome of an earlier one is
   * kept, so a repeat still looks first and the close still finishes what it finds.
   */
  private async fail(
    row: KinescopeBroadcastRow,
    failureReason: KinescopeBroadcastFailureReason,
  ): Promise<void> {
    await this.db
      .update(eventKinescopeBroadcasts)
      .set({
        state: "failed",
        failureReason,
        stateSince: new Date(),
        outcomeUnknown: row.outcomeUnknown,
      })
      .where(
        and(
          eq(eventKinescopeBroadcasts.id, row.id),
          inArray(
            eventKinescopeBroadcasts.state,
            row.outcomeUnknown ? ["creating"] : ["creating", "finishing"],
          ),
        ),
      );
    this.event("KinescopeBroadcastFailed", {
      creationId: row.id,
      reason: failureReason,
    });
  }

  private async giveUpIfDue(
    row: KinescopeBroadcastRow,
    failureReason: KinescopeBroadcastFailureReason,
    afterMs: number,
    now: Date,
  ): Promise<void> {
    const moved = await this.db
      .update(eventKinescopeBroadcasts)
      .set({ state: "failed", failureReason, stateSince: new Date() })
      .where(
        and(
          eq(eventKinescopeBroadcasts.id, row.id),
          eq(eventKinescopeBroadcasts.state, row.state),
          lte(
            eventKinescopeBroadcasts.stateSince,
            new Date(now.getTime() - afterMs),
          ),
        ),
      )
      .returning({ id: eventKinescopeBroadcasts.id });
    if (moved.length > 0)
      this.event("KinescopeBroadcastFailed", {
        creationId: row.id,
        reason: failureReason,
      });
  }

  private event(name: string, fields: Record<string, unknown>): void {
    this.logger.log(JSON.stringify({ event: name, ...fields }));
  }
}

/** The event's row first, then the record's: the order of the close and of a save. */
async function lockEvent(tx: Tx, eventId: string): Promise<Event | null> {
  const [event] = await tx
    .select()
    .from(events)
    .where(and(eq(events.id, eventId), ACTIVE_EVENT))
    .for("update");
  return event ?? null;
}

/** `0` before the first stream, as the open rooms read it (006 EARS-25). */
async function streamVersionOf(tx: Tx, eventId: string): Promise<number> {
  const [row] = await tx
    .select({ version: streamConfig.version })
    .from(streamConfig)
    .where(eq(streamConfig.eventId, eventId));
  return row?.version ?? 0;
}
