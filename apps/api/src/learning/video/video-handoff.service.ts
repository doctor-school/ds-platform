import { Inject, Injectable, Logger } from "@nestjs/common";
import {
  learningVideoHandoffs,
  learningVideoMasters,
  type DrizzleHandle,
  type LearningVideoHandoffRow,
  type LearningVideoMasterRow,
} from "@ds/db";
import { LearningAdminService } from "@ds/learning/server";
import { and, desc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { withRequestAuditContext } from "../../audit/audit-context.tx.js";
import { DRIZZLE_DB } from "../../database/database.tokens.js";
import {
  KINESCOPE_API,
  KINESCOPE_CONFIG,
  type KinescopeApi,
  type KinescopeConfig,
  type KinescopeVideo,
} from "../../integrations/kinescope/kinescope.types.js";
import {
  OBJECT_STORAGE,
  type ObjectStorage,
} from "../../storage/storage.types.js";

// 024 EARS-47, EARS-49 (024-design §10.2, §10.3) — the handoff machine. Every
// pass over a handoff runs under its row lease (`lease_until`), so the inline
// send after a completion, a webhook re-read and the sweep never work one
// handoff at the same time. The rules:
// - the row is committed before any POST (the upload service writes it);
// - `outcome_unknown` is set and committed BEFORE the POST and cleared only by
//   an answer, so a crash mid-POST also counts as unknown;
// - an unknown outcome is never POSTed again before the title search of the
//   project found nothing; one or more found → the earliest-created adopted;
// - a recorded video id always wins; every other video titled with the
//   handoff id is deleted (also for 24 h after `done`);
// - only the Kinescope API's answer moves a handoff, never a webhook body.

/** A pass holds its handoff this long; a crashed pass's lease lapses. */
const LEASE_MS = 2 * 60 * 1000;
/** A `done` handoff is title-searched for this long after `finished_at` (EARS-49). */
export const DONE_SEARCH_WINDOW_MS = 24 * 60 * 60 * 1000;

type Db = DrizzleHandle["db"];

@Injectable()
export class VideoHandoffService {
  private readonly logger = new Logger("VideoHandoff");
  private readonly inFlight = new Set<Promise<void>>();

  constructor(
    @Inject(DRIZZLE_DB) private readonly db: Db,
    @Inject(KINESCOPE_API) private readonly kinescope: KinescopeApi | null,
    @Inject(KINESCOPE_CONFIG) private readonly config: KinescopeConfig | null,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    @Inject(LearningAdminService)
    private readonly learning: LearningAdminService,
  ) {}

  /** Work one handoff off the response path (after a completion or a resend). */
  kick(handoffId: string): void {
    const run = this.process(handoffId).catch((err: unknown) =>
      this.logger.error(
        `handoff ${handoffId} pass failed, left for the sweep: ${describe(err)}`,
      ),
    );
    this.inFlight.add(run);
    void run.finally(() => this.inFlight.delete(run));
  }

  /** Wait for every kicked pass (tests and a graceful shutdown). */
  async drain(): Promise<void> {
    while (this.inFlight.size > 0) await Promise.all([...this.inFlight]);
  }

  /** EARS-48 — the handoff of this environment that records `videoId`, if any. */
  async handoffOfVideo(videoId: string): Promise<string | null> {
    const [row] = await this.db
      .select({ id: learningVideoHandoffs.id })
      .from(learningVideoHandoffs)
      .where(eq(learningVideoHandoffs.kinescopeVideoId, videoId))
      .limit(1);
    return row?.id ?? null;
  }

  /** The handoffs the sweep works: `sending`, `processing`, and `done` within 24 h. */
  async dueHandoffs(now: Date): Promise<string[]> {
    const rows = await this.db
      .select({ id: learningVideoHandoffs.id })
      .from(learningVideoHandoffs)
      .where(
        or(
          inArray(learningVideoHandoffs.state, ["sending", "processing"]),
          and(
            eq(learningVideoHandoffs.state, "done"),
            sql`${learningVideoHandoffs.finishedAt} > ${new Date(now.getTime() - DONE_SEARCH_WINDOW_MS)}`,
          ),
        ),
      )
      .orderBy(learningVideoHandoffs.createdAt);
    return rows.map((r) => r.id);
  }

  /**
   * One pass over one handoff. Returns without work when the integration is
   * off, the handoff is leased by another pass, or it is finished.
   */
  async process(handoffId: string, now: Date = new Date()): Promise<void> {
    if (!this.kinescope || !this.config) return;
    const handoff = await this.claim(handoffId, now);
    if (!handoff) return;
    try {
      await this.work(handoff, now);
    } finally {
      // Only this pass's own lease: a pass that outlived it must not clear a
      // newer pass's claim.
      await this.db
        .update(learningVideoHandoffs)
        .set({ leaseUntil: null })
        .where(
          and(
            eq(learningVideoHandoffs.id, handoffId),
            eq(learningVideoHandoffs.leaseUntil, handoff.leaseUntil!),
          ),
        );
    }
  }

  private async work(h: LearningVideoHandoffRow, now: Date): Promise<void> {
    const api = this.kinescope!;
    if (h.state === "error") return;
    if (h.state === "done") {
      if (
        h.finishedAt &&
        now.getTime() - h.finishedAt.getTime() < DONE_SEARCH_WINDOW_MS
      ) {
        await this.searchAndPrune(h, h.kinescopeVideoId);
      }
      return;
    }
    // A handoff never POSTed (no recorded id, outcome not unknown) is sent now.
    if (h.state === "sending" && !h.kinescopeVideoId && !h.outcomeUnknown) {
      await this.send(h);
      return this.giveUpIfDue(h.id, now);
    }
    // Every other pass searches the project for the handoff's title first.
    const found = await this.searchAndPrune(h, h.kinescopeVideoId);
    let videoId = h.kinescopeVideoId;
    if (!videoId) {
      const adopted = found[0];
      if (!adopted) {
        // EARS-47: searched, none found → send again under the same handoff id.
        await this.send(h);
        return this.giveUpIfDue(h.id, now);
      }
      videoId = adopted.id;
      await this.db
        .update(learningVideoHandoffs)
        .set({
          kinescopeVideoId: videoId,
          state: "processing",
          outcomeUnknown: false,
          updatedAt: new Date(),
        })
        .where(eq(learningVideoHandoffs.id, h.id));
      this.event("VideoHandoffAdopted", { handoffId: h.id, videoId });
    }
    const video = await api.getVideo(videoId);
    await this.applyStatus(h.id, videoId, video);
    await this.giveUpIfDue(h.id, now);
  }

  /** EARS-47 — the POST, `outcome_unknown` committed first and cleared only by an answer. */
  private async send(h: LearningVideoHandoffRow): Promise<void> {
    const master = await this.masterOf(h.masterId);
    await this.db
      .update(learningVideoHandoffs)
      .set({ outcomeUnknown: true, updatedAt: new Date() })
      .where(eq(learningVideoHandoffs.id, h.id));
    const sourceUrl = await this.storage.urlFor(master.objectKey);
    const outcome = await this.kinescope!.uploadByUrl({
      sourceUrl,
      title: h.id,
    });
    if (outcome.kind === "accepted") {
      await this.db
        .update(learningVideoHandoffs)
        .set({
          kinescopeVideoId: outcome.videoId,
          state: "processing",
          outcomeUnknown: false,
          updatedAt: new Date(),
        })
        .where(eq(learningVideoHandoffs.id, h.id));
      this.event("VideoHandoffSent", {
        handoffId: h.id,
        videoId: outcome.videoId,
      });
      return;
    }
    if (outcome.kind === "refused") {
      await this.fail(h.id, "refused", outcome.detail);
      return;
    }
    this.event("VideoHandoffSent", {
      handoffId: h.id,
      outcome: "unknown",
      reason: outcome.reason,
    });
  }

  /**
   * The project's videos titled with the handoff id, earliest first; every one
   * but the kept video (the recorded id, else the earliest) is deleted.
   */
  private async searchAndPrune(
    h: LearningVideoHandoffRow,
    recorded: string | null,
  ): Promise<KinescopeVideo[]> {
    const videos = [...(await this.kinescope!.listVideosByTitle(h.id))].sort(
      (a, b) =>
        Date.parse(a.created_at) - Date.parse(b.created_at) ||
        a.id.localeCompare(b.id),
    );
    const keep = recorded ?? videos[0]?.id ?? null;
    for (const v of videos) {
      if (v.id === keep) continue;
      await this.kinescope!.deleteVideo(v.id);
      this.event("VideoDuplicateDeleted", { handoffId: h.id, videoId: v.id });
    }
    return videos.filter((v) => v.id === keep);
  }

  /** EARS-47 — apply the Kinescope API's answer for the handoff's video. */
  private async applyStatus(
    handoffId: string,
    videoId: string,
    video: KinescopeVideo | null,
  ): Promise<void> {
    if (video === null) {
      await this.fail(handoffId, "processing-failed", "the video is gone");
      return;
    }
    if (video.status === "error" || video.status === "aborted") {
      await this.fail(handoffId, "processing-failed", `status ${video.status}`);
      return;
    }
    if (video.status !== "done") return;
    const finished = await withRequestAuditContext(this.db, async (tx) => {
      const [h] = await tx
        .select()
        .from(learningVideoHandoffs)
        .where(eq(learningVideoHandoffs.id, handoffId))
        .for("update");
      if (!h || h.state === "done" || h.state === "error") return null;
      const durationSec =
        typeof video.duration === "number" && video.duration > 0
          ? Math.max(1, Math.round(video.duration))
          : null;
      const [master] = await tx
        .select()
        .from(learningVideoMasters)
        .where(eq(learningVideoMasters.id, h.masterId));
      if (!master) return null;
      // EARS-37 — a series part's media length comes from Kinescope: with no
      // duration yet the handoff stays `processing` for the next pass.
      if (master.partId !== null && durationSec === null) return null;
      await tx
        .update(learningVideoHandoffs)
        .set({
          state: "done",
          durationSec,
          finishedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(learningVideoHandoffs.id, handoffId));
      // Only the latest upload of its target swaps the source (EARS-46/47).
      const [latest] = await tx
        .select({ id: learningVideoMasters.id })
        .from(learningVideoMasters)
        .where(
          and(
            eq(learningVideoMasters.stepId, master.stepId),
            master.partId === null
              ? isNull(learningVideoMasters.partId)
              : eq(learningVideoMasters.partId, master.partId),
          ),
        )
        .orderBy(
          desc(learningVideoMasters.createdAt),
          desc(learningVideoMasters.id),
        )
        .limit(1);
      const latestUpload = latest?.id === master.id;
      const applied = latestUpload
        ? await this.learning.applyKinescopeSource(tx, {
            stepId: master.stepId,
            partId: master.partId,
            videoId,
            durationSec,
          })
        : false;
      return { applied, latestUpload };
    });
    if (finished) {
      this.event("VideoReady", {
        handoffId,
        videoId,
        sourceSet: finished.applied,
      });
    }
  }

  /** EARS-49 — a handoff still unfinished after the setting goes to `error`. */
  private async giveUpIfDue(handoffId: string, now: Date): Promise<void> {
    const limit = new Date(
      now.getTime() - this.config!.handoffGiveUpHours * 3600 * 1000,
    );
    const moved = await this.db
      .update(learningVideoHandoffs)
      .set({
        state: "error",
        errorReason: "gave-up",
        errorDetail: "Kinescope did not finish in time",
        outcomeUnknown: false,
        finishedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(learningVideoHandoffs.id, handoffId),
          inArray(learningVideoHandoffs.state, ["sending", "processing"]),
          lt(learningVideoHandoffs.createdAt, limit),
        ),
      )
      .returning({ id: learningVideoHandoffs.id });
    if (moved.length > 0)
      this.event("VideoHandoffFailed", { handoffId, reason: "gave-up" });
  }

  private async fail(
    handoffId: string,
    reason: "refused" | "processing-failed",
    detail: string,
  ): Promise<void> {
    const moved = await this.db
      .update(learningVideoHandoffs)
      .set({
        state: "error",
        errorReason: reason,
        errorDetail: detail.slice(0, 500),
        outcomeUnknown: false,
        finishedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(learningVideoHandoffs.id, handoffId),
          inArray(learningVideoHandoffs.state, ["sending", "processing"]),
        ),
      )
      .returning({ id: learningVideoHandoffs.id });
    if (moved.length > 0)
      this.event("VideoHandoffFailed", { handoffId, reason });
  }

  private async claim(
    handoffId: string,
    now: Date,
  ): Promise<LearningVideoHandoffRow | null> {
    const [row] = await this.db
      .update(learningVideoHandoffs)
      .set({ leaseUntil: new Date(now.getTime() + LEASE_MS) })
      .where(
        and(
          eq(learningVideoHandoffs.id, handoffId),
          or(
            isNull(learningVideoHandoffs.leaseUntil),
            lt(learningVideoHandoffs.leaseUntil, now),
          ),
        ),
      )
      .returning();
    return row ?? null;
  }

  private async masterOf(masterId: string): Promise<LearningVideoMasterRow> {
    const [master] = await this.db
      .select()
      .from(learningVideoMasters)
      .where(eq(learningVideoMasters.id, masterId));
    if (!master) throw new Error(`master ${masterId} not found`);
    return master;
  }

  private event(name: string, fields: Record<string, unknown>): void {
    this.logger.log(JSON.stringify({ event: name, ...fields }));
  }
}

function describe(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
