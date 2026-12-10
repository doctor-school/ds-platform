import {
  learningVideoHandoffs,
  learningVideoMasters,
  type LearningVideoHandoffRow,
  type LearningVideoMasterRow,
} from "@ds/db";
import {
  LearningVideoErrorReasonSchema,
  type LearningVideoUpload,
} from "@ds/schemas";
import { desc, inArray } from "drizzle-orm";
import type { LearningDb, LearningTx } from "./deps.js";

// 024 EARS-46 (024-design §10.2 «The displayed state») — the latest video
// upload of each video target, read for the admin step and the publish check.
// The masters and handoffs are written by the API's video services
// (`apps/api/src/learning/video/`); this module only reads them.

/** The key of a video target: a `video` step's own (`null`) or a series part's id. */
export type VideoTargetKey = string | null;

/**
 * The displayed state: the master's while `uploading` or `abandoned` (shown as
 * `error`, no resend), otherwise its latest handoff's; a stored master with no
 * handoff yet reads `sending` (the handoff is written in the same transaction).
 */
export function displayUpload(
  master: LearningVideoMasterRow,
  handoff: LearningVideoHandoffRow | null,
): LearningVideoUpload {
  const base = {
    uploadId: master.id,
    fileName: master.fileName,
    sizeBytes: master.sizeBytes ?? master.declaredSizeBytes,
  };
  if (master.state === "uploading")
    return {
      ...base,
      state: "uploading",
      errorReason: null,
      resendable: false,
    };
  if (master.state === "abandoned")
    return {
      ...base,
      state: "error",
      errorReason: "abandoned",
      resendable: false,
    };
  if (!handoff)
    return { ...base, state: "sending", errorReason: null, resendable: false };
  if (handoff.state === "error") {
    const reason = LearningVideoErrorReasonSchema.safeParse(
      handoff.errorReason,
    );
    return {
      ...base,
      state: "error",
      errorReason: reason.success ? reason.data : "refused",
      resendable: true,
    };
  }
  return {
    ...base,
    state: handoff.state,
    errorReason: null,
    resendable: false,
  };
}

/** The latest upload of every video target of the given steps: step id → target → upload. */
export async function latestVideoUploads(
  db: LearningDb | LearningTx,
  stepIds: readonly string[],
): Promise<Map<string, Map<VideoTargetKey, LearningVideoUpload>>> {
  const out = new Map<string, Map<VideoTargetKey, LearningVideoUpload>>();
  if (stepIds.length === 0) return out;
  const masters = await db
    .select()
    .from(learningVideoMasters)
    .where(inArray(learningVideoMasters.stepId, [...stepIds]))
    .orderBy(
      desc(learningVideoMasters.createdAt),
      desc(learningVideoMasters.id),
    );
  const latest = new Map<string, LearningVideoMasterRow>();
  for (const m of masters) {
    const key = `${m.stepId}:${m.partId ?? ""}`;
    if (!latest.has(key)) latest.set(key, m);
  }
  if (latest.size === 0) return out;
  const handoffs = await db
    .select()
    .from(learningVideoHandoffs)
    .where(
      inArray(
        learningVideoHandoffs.masterId,
        [...latest.values()].map((m) => m.id),
      ),
    )
    .orderBy(
      desc(learningVideoHandoffs.createdAt),
      desc(learningVideoHandoffs.id),
    );
  const latestHandoff = new Map<string, LearningVideoHandoffRow>();
  for (const h of handoffs) {
    if (!latestHandoff.has(h.masterId)) latestHandoff.set(h.masterId, h);
  }
  for (const m of latest.values()) {
    const targets = out.get(m.stepId) ?? new Map();
    targets.set(m.partId, displayUpload(m, latestHandoff.get(m.id) ?? null));
    out.set(m.stepId, targets);
  }
  return out;
}
