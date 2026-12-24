import { randomUUID } from "node:crypto";
import { Inject, Injectable, Logger } from "@nestjs/common";
import { Cron, CronExpression } from "@nestjs/schedule";
import { and, eq, lte, or, sql } from "drizzle-orm";
import type { DrizzleHandle } from "@ds/db";
import { files, mediaCleanupJobs, mediaEntityKind, mediaSlot } from "@ds/db";
import { DRIZZLE_DB } from "../../database/database.tokens.js";
import { OBJECT_STORAGE, type ObjectStorage } from "../../storage/index.js";
import { MediaSlotRegistry } from "./media-slot.registry.js";

// 012-design §5.1 — the durable old-reference cleanup obligation and its leased
// worker.
//
// The split that matters: a committed media replace/clear MUST NOT be rolled
// back because object storage is unavailable. The domain change is what the
// operator asked for; deleting the superseded object is a separate, durable
// obligation. So the ref-swap transaction inserts one `active`/`pending` job
// (same transaction — an obligation that can be lost is not an obligation), and
// this worker finishes it afterwards, retrying until both providers acknowledge
// absence.
//
// Fencing: a worker CAS-acquires a NEWER `lease_epoch` before touching a
// provider, and completion matches on owner + epoch. A stale owner's late
// completion updates zero rows, so it can never declare cleanup done for work a
// newer owner is still doing.

type Db = DrizzleHandle["db"];
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** How long an acquired job stays leased before another worker may take it. */
export const CLEANUP_LEASE_MS = 5 * 60 * 1000;

export interface CleanupJobInput {
  cleanupKind: "replace" | "clear" | "content_removal";
  /** The `media_entity_kind` enum — a slot registered from outside taxonomy adds its kind there. */
  entityKind: (typeof mediaEntityKind.enumValues)[number];
  entityId: string;
  slot: (typeof mediaSlot.enumValues)[number];
  /** The RELEASED object key — the one that must eventually disappear. */
  objectKey: string;
  /** CDN key/path to purge or invalidate; equal to the object key by default. */
  cdnKey?: string;
}

@Injectable()
export class MediaCleanupService {
  private readonly logger = new Logger(MediaCleanupService.name);

  constructor(
    @Inject(DRIZZLE_DB) private readonly db: Db,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    @Inject(MediaSlotRegistry) private readonly slots: MediaSlotRegistry,
  ) {}

  /**
   * Enqueue the obligation INSIDE the caller's ref-swap transaction. Never call
   * this outside that transaction: a job without its ref change would delete a
   * live object, and a ref change without its job would leak one forever.
   */
  async enqueue(tx: Tx | Db, input: CleanupJobInput): Promise<string> {
    const [row] = await tx
      .insert(mediaCleanupJobs)
      .values({
        cleanupKind: input.cleanupKind,
        entityKind: input.entityKind,
        entityId: input.entityId,
        slot: input.slot,
        objectKey: input.objectKey,
        cdnKey: input.cdnKey ?? input.objectKey,
        status: "active",
        executionState: "pending",
      })
      .returning({ id: mediaCleanupJobs.id });
    if (!row) throw new Error("media cleanup job insert returned no row");
    return row.id;
  }

  /**
   * Run one bounded batch of due jobs. Returns how many reached the terminal
   * cleared shape. Safe to run concurrently on several instances — every step is
   * a fenced CAS.
   */
  async runDueJobs(limit = 10, now = new Date()): Promise<number> {
    const owner = randomUUID();
    const due = await this.db
      .select({
        id: mediaCleanupJobs.id,
        leaseEpoch: mediaCleanupJobs.leaseEpoch,
      })
      .from(mediaCleanupJobs)
      .where(
        and(
          eq(mediaCleanupJobs.status, "active"),
          or(
            eq(mediaCleanupJobs.executionState, "pending"),
            and(
              eq(mediaCleanupJobs.executionState, "processing"),
              lte(mediaCleanupJobs.leaseExpiresAt, now),
            ),
          ),
        ),
      )
      .limit(limit);

    let completed = 0;
    for (const job of due) {
      try {
        if (await this.processOne(job.id, job.leaseEpoch, owner, now)) {
          completed += 1;
        }
      } catch (err) {
        // One job must not stop the rest of the batch.
        this.logger.warn(
          `media cleanup job ${job.id} failed; retrying later: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    }
    return completed;
  }

  /**
   * Acquire → recheck references and drop the `files` row → delete every
   * version/derivative → purge the CDN key → complete under the matching
   * owner+epoch. Any provider failure records an ENUM-only error and leaves the
   * job active for a later attempt: the obligation is never dropped, and the row
   * never accumulates free-text provider output.
   */
  private async processOne(
    id: string,
    observedEpoch: number,
    owner: string,
    now: Date,
  ): Promise<boolean> {
    const nextEpoch = observedEpoch + 1;
    const [acquired] = await this.db
      .update(mediaCleanupJobs)
      .set({
        executionState: "processing",
        leaseEpoch: nextEpoch,
        leaseOwner: owner,
        leaseExpiresAt: new Date(now.getTime() + CLEANUP_LEASE_MS),
        attemptCount: sql`${mediaCleanupJobs.attemptCount} + 1`,
        updatedAt: now,
      })
      .where(
        and(
          eq(mediaCleanupJobs.id, id),
          eq(mediaCleanupJobs.leaseEpoch, observedEpoch),
          eq(mediaCleanupJobs.status, "active"),
        ),
      )
      .returning();
    // Lost the race — another worker owns a newer epoch. Not an error.
    if (!acquired?.objectKey) return false;

    const objectKey = acquired.objectKey;
    // Re-check every CURRENT media reference before deleting. An operator can
    // have re-pointed the row back at this key between enqueue and now; deleting
    // it then would break a live public projection.
    let unreferenced: boolean;
    try {
      unreferenced = await this.claimUnreferenced(objectKey);
    } catch (err) {
      // Give the job back now, not when its lease lapses. `last_error` names
      // provider failures only; the caller logs this one.
      await this.recordFailure(id, nextEpoch, owner, null);
      throw err;
    }
    if (!unreferenced) {
      await this.recordFailure(id, nextEpoch, owner, "still_referenced");
      return false;
    }

    try {
      await this.storage.delete(objectKey);
      if (acquired.cdnKey && acquired.cdnKey !== objectKey) {
        await this.storage.delete(acquired.cdnKey);
      }
      // Absence must be ACKNOWLEDGED, not assumed: a store that accepted the
      // delete but still serves the object is exactly the case that would leave
      // a "removed" cover publicly reachable.
      if (await this.storage.exists(objectKey)) {
        await this.recordFailure(id, nextEpoch, owner, "object_storage_unavailable");
        return false;
      }
    } catch (err) {
      this.logger.warn(
        `media cleanup job ${id} could not delete its object; retrying later: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      await this.recordFailure(id, nextEpoch, owner, "object_storage_unavailable");
      return false;
    }

    const [done] = await this.db
      .update(mediaCleanupJobs)
      .set({
        status: "expired",
        executionState: "completed",
        deletedAt: now,
        completedAt: now,
        objectKey: null,
        cdnKey: null,
        entityId: null,
        leaseOwner: null,
        leaseExpiresAt: null,
        lastError: null,
        updatedAt: now,
      })
      .where(
        and(
          eq(mediaCleanupJobs.id, id),
          eq(mediaCleanupJobs.leaseEpoch, nextEpoch),
          eq(mediaCleanupJobs.leaseOwner, owner),
          eq(mediaCleanupJobs.status, "active"),
        ),
      )
      .returning({ id: mediaCleanupJobs.id });
    // A zero-row fencing update cannot declare cleanup complete (§5.1).
    return Boolean(done);
  }

  /**
   * Claim `objectKey` for deletion: `true` when nothing references the object,
   * and then no `files` row describes it any more; `false` keeps both.
   *
   * The row goes in its own short transaction, BEFORE the object. A failed or
   * interrupted object delete therefore leaves an object without a row, which
   * the caller's job or upload locator still names, so the retry finishes it.
   * The other order could leave a row that describes a missing object.
   *
   * The row lock closes the gap between the check and the delete. A transaction
   * that is setting a link to the row holds a key-share lock on it, so the claim
   * waits for that commit and then sees the link. A link set after the claim
   * fails on its foreign key. A link that `FILE_LINKS` misses makes the delete
   * fail on `RESTRICT`, before the object is touched.
   *
   * An upload that has not committed has no row to lock. For a key made of the
   * request (`IdempotencyService.objectKeyFor`) the callers exclude it: a
   * cleanup job names it only after that request has committed, and the
   * reconcile holds the stolen request lease, so the command's fenced
   * completion fails and rolls its row back.
   *
   * A key made of the content comes back with the same content, so an open job
   * can name the key of a new upload. The files import
   * (`old-platform-migration/files/`) refuses to run then. The preview of a
   * Telegram post (`materials/telegram/telegram-preview.service.ts`) does not
   * check: a preview that changes and changes back before its job has run loses
   * its object if the claim falls between its upload and its commit (`DEBT.md`).
   *
   * PUBLIC because `UploadReconcileService` asks the same question about a
   * different handle (an upload locator rather than a cleanup job). Keeping ONE
   * predicate over ONE registry means a new media slot cannot be taught to one
   * sweep and forgotten in the other — which would let that sweep delete a live
   * object.
   */
  async claimUnreferenced(objectKey: string): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const described = eq(files.storageKey, objectKey);
      await tx
        .select({ id: files.id })
        .from(files)
        .where(described)
        .for("update");
      if (await this.isObjectReferenced(tx, objectKey)) return false;
      await tx.delete(files).where(described); // retained-data-ok: the row describes an object the caller deletes next, and no entity links to it (ADR-0016 design §2.21)
      return true;
    });
  }

  /**
   * Whether any current domain row still references `objectKey`, asked of
   * every media slot in {@link MediaSlotRegistry}. The registry is the
   * only list of slots: a slot absent from it is one whose live objects both
   * sweeps delete after their window.
   */
  private async isObjectReferenced(tx: Tx, objectKey: string): Promise<boolean> {
    for (const slot of this.slots.references()) {
      const [hit] = await tx
        .select({ hit: sql<number>`1` })
        .from(slot.table)
        .where(slot.holds(objectKey))
        .limit(1);
      if (hit) return true;
    }
    return false;
  }

  private async recordFailure(
    id: string,
    epoch: number,
    owner: string,
    error:
      | "object_storage_unavailable"
      | "cdn_unavailable"
      | "still_referenced"
      | null,
  ): Promise<void> {
    await this.db
      .update(mediaCleanupJobs)
      .set({
        executionState: "pending",
        lastError: error,
        leaseOwner: null,
        leaseExpiresAt: null,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(mediaCleanupJobs.id, id),
          eq(mediaCleanupJobs.leaseEpoch, epoch),
          eq(mediaCleanupJobs.leaseOwner, owner),
        ),
      );
  }

  /** Periodic drain. Best-effort immediate cleanup never replaces this. */
  @Cron(CronExpression.EVERY_5_MINUTES)
  async sweep(): Promise<void> {
    try {
      await this.runDueJobs();
    } catch (err) {
      this.logger.error(
        "media cleanup sweep failed",
        err instanceof Error ? err.stack : String(err),
      );
    }
  }
}
