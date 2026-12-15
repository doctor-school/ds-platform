import {
  LearningCasePayloadStoredSchema,
  LearningMicrolearningPayloadStoredSchema,
  type LearningCasePayloadStored,
  type LearningMicrolearningPayloadStored,
} from "@ds/schemas";
import type { LearningStepModel } from "../model.js";

// What a stored step holds, read by the server and by the admin forms. No
// runtime import of the package itself, as in `video-end-window.ts`: the admin
// bundle cannot resolve the catalog's NodeNext `.js` imports.

type Stored = Pick<LearningStepModel, "payload">;

/** The media length a `video` or `podcast` payload declares, in seconds. */
export function videoDurationSec(step: Stored): number {
  const d = step.payload["durationSec"];
  return typeof d === "number" && d > 0 ? d : 0;
}

/** EARS-2 — a stored microlearning step's cards, in the author's order. */
export function microlearningCards(
  step: Stored,
): LearningMicrolearningPayloadStored["cards"] {
  const parsed = LearningMicrolearningPayloadStoredSchema.safeParse(step.payload);
  return parsed.success ? parsed.data.cards : [];
}

/** EARS-2 — a stored clinical case's stages, in the author's order. */
export function caseStages(step: Stored): LearningCasePayloadStored["stages"] {
  const parsed = LearningCasePayloadStoredSchema.safeParse(step.payload);
  return parsed.success ? parsed.data.stages : [];
}
