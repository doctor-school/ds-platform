import { randomUUID } from "node:crypto";
import {
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from "@nestjs/common";
import {
  learningVideoHandoffs,
  learningVideoMasters,
  type DrizzleHandle,
} from "@ds/db";
import {
  fieldError,
  LearningAdminService,
  LearningServerError,
  displayUpload,
  type LearningCommandResult,
  type LearningComplete,
} from "@ds/learning/server";
import {
  LEARNING_VIDEO_UPLOAD_PART_BYTES,
  type CompleteLearningVideoUploadRequest,
  type LearningVideoUpload,
  type StartLearningVideoUploadRequest,
  type StartLearningVideoUploadResponse,
} from "@ds/schemas";
import { and, desc, eq, isNull, lt } from "drizzle-orm";
import { withRequestAuditContext } from "../../audit/audit-context.tx.js";
import { DRIZZLE_DB } from "../../database/database.tokens.js";
import { loadEnv } from "../../config/env.schema.js";
import {
  KINESCOPE_CONFIG,
  type KinescopeConfig,
} from "../../integrations/kinescope/kinescope.types.js";
import {
  OBJECT_STORAGE,
  type ObjectStorage,
} from "../../storage/storage.types.js";
import { VideoHandoffService } from "./video-handoff.service.js";

// 024 EARS-45, EARS-46 (024-design §10.2) — the master upload. The browser
// PUTs the parts straight into the private bucket by presigned URLs; the API
// starts and completes the multipart upload, reads the stored object's size
// and ETag, and writes the master `stored` + its handoff `sending` in ONE
// transaction before Kinescope is called (EARS-47).

/** Masters live under this prefix of the private uploads bucket (never the CDN). */
export const VIDEO_MASTER_PREFIX = "video-masters/";
/** SigV4's ceiling on a presigned URL's lifetime. */
const SIGV4_MAX_TTL_SEC = 7 * 24 * 3600;
/** S3's ceiling of parts per multipart upload. */
const MAX_PARTS = 10_000;

type Db = DrizzleHandle["db"];

@Injectable()
export class VideoUploadService {
  private readonly logger = new Logger("VideoUpload");
  private readonly maxBytes = loadEnv().VIDEO_UPLOAD_MAX_BYTES;
  private readonly abandonHours = loadEnv().VIDEO_UPLOAD_ABANDON_HOURS;
  /**
   * Every part URL is presigned at `start`, so each must outlive the whole
   * upload, not one part: valid for the upload's window (until the sweep
   * abandons it), capped at SigV4's 7 days.
   */
  private readonly partUrlTtlSec = Math.min(
    this.abandonHours * 3600,
    SIGV4_MAX_TTL_SEC,
  );

  constructor(
    @Inject(DRIZZLE_DB) private readonly db: Db,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    @Inject(KINESCOPE_CONFIG) private readonly config: KinescopeConfig | null,
    @Inject(LearningAdminService)
    private readonly learning: LearningAdminService,
    @Inject(VideoHandoffService) private readonly handoffs: VideoHandoffService,
  ) {}

  /** EARS-45 — the master record and the presigned part URLs; refused before any URL when oversize. */
  async start(
    stepId: string,
    input: StartLearningVideoUploadRequest,
    actorId: string | null,
    complete: LearningComplete,
  ): Promise<LearningCommandResult<StartLearningVideoUploadResponse>> {
    this.requireIntegration();
    if (input.sizeBytes > this.maxBytes)
      throw fieldError(
        "sizeBytes",
        `the file exceeds the upload limit of ${this.maxBytes} bytes`,
      );
    const partCount = Math.ceil(
      input.sizeBytes / LEARNING_VIDEO_UPLOAD_PART_BYTES,
    );
    if (partCount > MAX_PARTS)
      throw fieldError(
        "sizeBytes",
        "the file needs more parts than storage allows",
      );
    // The target is checked first (the source write's own rule), so a refused
    // target opens no multipart upload.
    await withRequestAuditContext(this.db, (tx) =>
      this.learning.assertVideoTarget(tx, stepId, input.partId ?? null),
    );
    const uploadId = randomUUID();
    const objectKey = `${VIDEO_MASTER_PREFIX}${uploadId}`;
    const multipartUploadId = await this.storage.createMultipartUpload(
      objectKey,
      input.contentType,
    );
    try {
      const parts: StartLearningVideoUploadResponse["parts"] = [];
      for (let n = 1; n <= partCount; n += 1) {
        parts.push({
          partNumber: n,
          url: await this.storage.presignUploadPart(
            objectKey,
            multipartUploadId,
            n,
            this.partUrlTtlSec,
          ),
        });
      }
      const body: StartLearningVideoUploadResponse = {
        uploadId,
        partSizeBytes: LEARNING_VIDEO_UPLOAD_PART_BYTES,
        parts,
      };
      return await withRequestAuditContext(this.db, async (tx) => {
        await this.learning.assertVideoTarget(tx, stepId, input.partId ?? null);
        await tx.insert(learningVideoMasters).values({
          id: uploadId,
          stepId,
          partId: input.partId ?? null,
          objectKey,
          multipartUploadId,
          fileName: input.fileName,
          contentType: input.contentType,
          declaredSizeBytes: input.sizeBytes,
          createdBySub: actorId,
        });
        const result = {
          status: 201 as const,
          body,
          etag: `"video-upload-${uploadId}"`,
        };
        await complete(tx, result);
        return result;
      });
    } catch (err) {
      await this.storage
        .abortMultipartUpload(objectKey, multipartUploadId)
        .catch(() => undefined);
      throw err;
    }
  }

  /**
   * EARS-45 — complete the multipart upload, record size and ETag, and write
   * the handoff (`sending`) in the same transaction; then hand off. A stored
   * size that differs from the declared one is refused and handed nowhere.
   */
  async complete(
    uploadId: string,
    input: CompleteLearningVideoUploadRequest,
    complete: LearningComplete,
  ): Promise<LearningCommandResult<LearningVideoUpload>> {
    this.requireIntegration();
    const [master] = await this.db
      .select()
      .from(learningVideoMasters)
      .where(eq(learningVideoMasters.id, uploadId));
    if (!master)
      throw new LearningServerError(
        "NOT_FOUND",
        "the video upload is not found",
      );
    if (master.state !== "uploading")
      throw new LearningServerError(
        "INVALID_TRANSITION",
        `the video upload is ${master.state}`,
      );
    await this.storage.completeMultipartUpload(
      master.objectKey,
      master.multipartUploadId,
      input.parts,
    );
    const head = await this.storage.head(master.objectKey);
    if (!head || head.sizeBytes !== master.declaredSizeBytes) {
      // Handed nowhere: the master is abandoned and its object removed.
      await this.db
        .update(learningVideoMasters)
        .set({ state: "abandoned", sizeBytes: head?.sizeBytes ?? null })
        .where(
          and(
            eq(learningVideoMasters.id, uploadId),
            eq(learningVideoMasters.state, "uploading"),
          ),
        );
      await this.storage.delete(master.objectKey).catch(() => undefined);
      throw fieldError(
        "parts",
        "the stored file's size differs from the declared size",
      );
    }
    const handoffId = randomUUID();
    const result = await withRequestAuditContext(this.db, async (tx) => {
      const [current] = await tx
        .select()
        .from(learningVideoMasters)
        .where(eq(learningVideoMasters.id, uploadId))
        .for("update");
      if (!current || current.state !== "uploading")
        throw new LearningServerError(
          "INVALID_TRANSITION",
          "the video upload is no longer uploading",
        );
      const [stored] = await tx
        .update(learningVideoMasters)
        .set({
          state: "stored",
          sizeBytes: head.sizeBytes,
          etag: head.etag,
          storedAt: new Date(),
        })
        .where(eq(learningVideoMasters.id, uploadId))
        .returning();
      const [handoff] = await tx
        .insert(learningVideoHandoffs)
        .values({ id: handoffId, masterId: uploadId })
        .returning();
      const r = {
        status: 202 as const,
        body: displayUpload(stored!, handoff!),
        etag: `"video-upload-${uploadId}"`,
      };
      await complete(tx, r);
      return r;
    });
    this.logger.log(
      JSON.stringify({ event: "VideoMasterStored", uploadId, handoffId }),
    );
    this.handoffs.kick(handoffId);
    return result;
  }

  /** EARS-46 — «Отправить заново»: a new handoff of the same stored master, only from `error`. */
  async resend(
    uploadId: string,
    complete: LearningComplete,
  ): Promise<LearningCommandResult<LearningVideoUpload>> {
    this.requireIntegration();
    const handoffId = randomUUID();
    const result = await withRequestAuditContext(this.db, async (tx) => {
      const [master] = await tx
        .select()
        .from(learningVideoMasters)
        .where(eq(learningVideoMasters.id, uploadId))
        .for("update");
      if (!master)
        throw new LearningServerError(
          "NOT_FOUND",
          "the video upload is not found",
        );
      const [latestOfTarget] = await tx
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
      const [handoff] = await tx
        .select()
        .from(learningVideoHandoffs)
        .where(eq(learningVideoHandoffs.masterId, uploadId))
        .orderBy(
          desc(learningVideoHandoffs.createdAt),
          desc(learningVideoHandoffs.id),
        )
        .limit(1);
      const shown = displayUpload(master, handoff ?? null);
      if (!shown.resendable || latestOfTarget?.id !== uploadId)
        throw new LearningServerError(
          "INVALID_TRANSITION",
          `a resend needs the latest upload in error with its master stored; it is ${shown.state}`,
        );
      const [created] = await tx
        .insert(learningVideoHandoffs)
        .values({ id: handoffId, masterId: uploadId })
        .returning();
      const r = {
        status: 202 as const,
        body: displayUpload(master, created!),
        etag: `"video-upload-${uploadId}"`,
      };
      await complete(tx, r);
      return r;
    });
    this.handoffs.kick(handoffId);
    return result;
  }

  /** EARS-49 — masters left `uploading` beyond the setting: multipart aborted, `abandoned`. */
  async abandonStale(now: Date): Promise<number> {
    const limit = new Date(now.getTime() - this.abandonHours * 3600 * 1000);
    const stale = await this.db
      .select()
      .from(learningVideoMasters)
      .where(
        and(
          eq(learningVideoMasters.state, "uploading"),
          lt(learningVideoMasters.createdAt, limit),
        ),
      );
    let n = 0;
    for (const m of stale) {
      await this.storage.abortMultipartUpload(m.objectKey, m.multipartUploadId);
      const moved = await this.db
        .update(learningVideoMasters)
        .set({ state: "abandoned" })
        .where(
          and(
            eq(learningVideoMasters.id, m.id),
            eq(learningVideoMasters.state, "uploading"),
          ),
        )
        .returning({ id: learningVideoMasters.id });
      n += moved.length;
    }
    return n;
  }

  private requireIntegration(): void {
    if (!this.config)
      throw new ServiceUnavailableException(
        "lesson video upload is not configured on this server",
      );
  }
}
