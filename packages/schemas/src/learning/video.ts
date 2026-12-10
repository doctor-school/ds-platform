import { z } from "zod";

// 024 EARS-45…EARS-47 — the lesson video upload and its handoff to Kinescope
// (024-design §10.2, ADR-0017). The browser uploads the master straight into
// the private DS bucket by presigned multipart URLs; the API completes the
// upload and hands the stored master to Kinescope. No storage key and no
// Kinescope credential ever reaches a client.

/** The multipart part size the API presigns (S3 minimum is 5 MiB; 16 MiB keeps a 4 GB file under 256 parts). */
export const LEARNING_VIDEO_UPLOAD_PART_BYTES = 16 * 1024 * 1024;

/**
 * The state shown for a video target (EARS-46): the master's own state while it
 * is `uploading`, an abandoned upload as `error`, otherwise its latest handoff.
 */
export const LearningVideoUploadStateSchema = z.enum([
  "uploading",
  "sending",
  "processing",
  "done",
  "error",
]);
export type LearningVideoUploadState = z.infer<
  typeof LearningVideoUploadStateSchema
>;

/**
 * Why a video target is in `error` — a code the admin renders in Russian; the
 * provider's own wording stays in the API's records and logs.
 * - `abandoned` — the browser never completed the upload (no resend: upload again);
 * - `refused` — Kinescope refused the handoff request;
 * - `processing-failed` — Kinescope reported the video's processing failed;
 * - `gave-up` — Kinescope did not finish within `KINESCOPE_HANDOFF_GIVE_UP_HOURS`.
 */
export const LearningVideoErrorReasonSchema = z.enum([
  "abandoned",
  "refused",
  "processing-failed",
  "gave-up",
]);
export type LearningVideoErrorReason = z.infer<
  typeof LearningVideoErrorReasonSchema
>;

/** EARS-46 — the latest upload of one video target as the admin step read carries it. */
export const LearningVideoUploadSchema = z.strictObject({
  uploadId: z.uuid(),
  state: LearningVideoUploadStateSchema,
  fileName: z.string(),
  sizeBytes: z.number().int(),
  /** Set only in `error`. */
  errorReason: LearningVideoErrorReasonSchema.nullable(),
  /** «Отправить заново» is offered: `error` with the master stored (EARS-46). */
  resendable: z.boolean(),
});
export type LearningVideoUpload = z.infer<typeof LearningVideoUploadSchema>;

const videoFileName = z.string().trim().min(1).max(255);

/**
 * `POST /v1/admin/learning/steps/{stepId}/video-uploads` — start the upload of
 * a `video` step's master (no `partId`) or of a series part's (EARS-45). The
 * content type must be `video/*`; the size ceiling is the API's
 * `VIDEO_UPLOAD_MAX_BYTES`, checked by the API before any URL is issued.
 */
export const StartLearningVideoUploadRequestSchema = z.strictObject({
  partId: z.uuid().optional(),
  fileName: videoFileName,
  contentType: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^video\/[a-z0-9][a-z0-9.+-]*$/, "a video/* content type"),
  sizeBytes: z.number().int().min(1),
});
export type StartLearningVideoUploadRequest = z.infer<
  typeof StartLearningVideoUploadRequestSchema
>;

/** The presigned multipart URLs the browser PUTs the parts to, in part-number order. */
export const StartLearningVideoUploadResponseSchema = z.strictObject({
  uploadId: z.uuid(),
  partSizeBytes: z.number().int(),
  parts: z.array(
    z.strictObject({ partNumber: z.number().int().min(1), url: z.string() }),
  ),
});
export type StartLearningVideoUploadResponse = z.infer<
  typeof StartLearningVideoUploadResponseSchema
>;

/** `POST /v1/admin/learning/video-uploads/{uploadId}/complete` — the parts' ETags the storage answered. */
export const CompleteLearningVideoUploadRequestSchema = z.strictObject({
  parts: z
    .array(
      z.strictObject({
        partNumber: z.number().int().min(1).max(10_000),
        etag: z.string().min(1).max(200),
      }),
    )
    .min(1)
    .max(10_000),
});
export type CompleteLearningVideoUploadRequest = z.infer<
  typeof CompleteLearningVideoUploadRequestSchema
>;
