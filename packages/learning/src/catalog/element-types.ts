import {
  LEARNING_ELEMENT_TYPES,
  LEARNING_STEP_INPUTS,
  LEARNING_STEP_PAYLOAD_SCHEMAS,
  LearningCasePayloadStoredSchema,
  LearningMicrolearningPayloadStoredSchema,
  type LearningCasePayloadStored,
  type LearningMicrolearningPayloadStored,
  type LearningElementType,
} from "@ds/schemas";
import type { z } from "zod";
import { LEARNING_COPY_RU } from "../copy/learning-copy-ru.js";
import { VIDEO_END_WINDOW_SEC } from "./video-end-window.js";
import type { LearningStepModel } from "../model.js";
import type { LearningEvalContext, LearningItemRef } from "../evaluator/context.js";

// 024 EARS-2 — the element-type catalog as code. Each type declares its payload
// schema, the progress facts a client may report on it and its «viewed»
// definition with its default; a percentage is the setting of EARS-5, never a
// literal here. Adding a type is a code change.

export type LearningClientFactKind =
  | "position"
  | "opened"
  | "branch-chosen"
  | "card-viewed"
  | "case-answered"
  | "case-end";

/** A type's media slot under the 012 media contract (an uploaded object, never a URL). */
export interface LearningMediaDef {
  /** The content types the upload accepts. */
  contentTypes: readonly string[];
  maxBytes: number;
}

export interface LearningElementTypeDef {
  type: LearningElementType;
  payloadSchema: z.ZodType;
  /**
   * The payload as the step row holds it, for a type whose stored form carries
   * server-written parts the write schema refuses; absent = the write schema.
   */
  storedPayloadSchema?: z.ZodType;
  /** The step's required media, or null for a type with none (EARS-4 requires it on publish). */
  media: LearningMediaDef | null;
  /**
   * Whether the step plays from the 006 provider abstraction
   * (`{ provider, embedRef }`, as a 014 recording); EARS-4 requires it on publish.
   */
  providerSource: boolean;
  /** Whether a step of this type may be a partner's material (EARS-2, EARS-16). */
  partner: boolean;
  /** The facts `POST /v1/me/learning/facts` accepts on a step of this type. */
  clientFacts: readonly LearningClientFactKind[];
  /** The type's «viewed» definition over the doctor's facts and the resolved settings. */
  viewed(step: LearningStepModel, ctx: LearningEvalContext): boolean;
  /** The «viewed» clause of the completion sentence (EARS-17). */
  viewedPhrase(step: LearningStepModel, ctx: LearningEvalContext): string;
}

/** EARS-10 — the types a doctor plays from a position: one clamp, one target and one share for both. */
export function isPlayedStep(step: Pick<LearningStepModel, "type">): boolean {
  return step.type === "video" || step.type === "podcast";
}

/** The media length a `video` or `podcast` payload declares, in seconds. */
export function videoDurationSec(step: LearningStepModel): number {
  const d = step.payload["durationSec"];
  return typeof d === "number" && d > 0 ? d : 0;
}

/**
 * EARS-10 (#4060) — the furthest a provider-reported media length may shorten
 * the completion target below the typed length, as a share of it. A typed
 * length off by rounding or an intro/outro is absorbed; a client claiming a
 * much shorter media cannot halve the watching any further than this.
 */
export const VIDEO_PROVIDER_LENGTH_MIN_SHARE = 0.5;

/**
 * EARS-10 (#4060) — the length a video step is watched to: the media length the
 * provider's own player reported (the shortest one reported), never longer than
 * the typed length and never under {@link VIDEO_PROVIDER_LENGTH_MIN_SHARE} of
 * it; the typed length when the player reported none. It decides the target
 * only: every position is still clamped by the server clock.
 */
export function videoTargetSec(typedSec: number, reportedSec: number | null): number {
  if (typedSec <= 0 || reportedSec === null) return typedSec;
  const floor = Math.ceil(typedSec * VIDEO_PROVIDER_LENGTH_MIN_SHARE);
  return Math.max(floor, Math.min(typedSec, Math.floor(reportedSec)));
}

/**
 * EARS-10 (#4060) — the media length a position report carries, kept only when
 * the reported position has reached it (within {@link VIDEO_END_WINDOW_SEC}):
 * the length the player reports at the end of playback. A length reported
 * mid-play — a partial or streaming length (Rutube repeats `durationChange`
 * while streaming), an ad's — is not kept, so it never lowers the target. The
 * kept lengths' shortest is the one the target reads (LearningFactIndex).
 */
export function mediaLengthAtEnd(
  reportedPositionSec: number,
  mediaDurationSec: number | undefined,
): number | undefined {
  if (mediaDurationSec === undefined) return undefined;
  return reportedPositionSec >= mediaDurationSec - VIDEO_END_WINDOW_SEC
    ? mediaDurationSec
    : undefined;
}

/** EARS-10 — {@link videoTargetSec} of a played step over the doctor's facts. */
export function videoStepTargetSec(
  step: LearningStepModel,
  ctx: LearningEvalContext,
): number {
  return videoTargetSec(videoDurationSec(step), ctx.facts.mediaLength(step.id));
}

/**
 * EARS-10 — the position the server accepts from a client report: never past
 * the real media length, and never further than the server wall-clock time
 * since the doctor's first accepted position report on the step at the
 * fastest credited playback rate, plus the slack (both settings). The
 * allowance is anchored on that first report, so the slack is granted once —
 * back-to-back reports cannot add it again — and a first report
 * (`sinceFirstSec` null) gets the slack only. The allowance never takes back
 * an already accepted maximum. A clamped report is accepted with the clamped
 * value, so an honest client on a bad network never fails.
 */
export function clampReportedPosition(input: {
  reportedSec: number;
  durationSec: number;
  previousMaxSec: number;
  sinceFirstSec: number | null;
  maxPlaybackRate: number;
  slackSec: number;
}): number {
  const allowance = Math.max(
    input.previousMaxSec,
    Math.max(0, input.sinceFirstSec ?? 0) * input.maxPlaybackRate +
      input.slackSec,
  );
  const cap =
    input.durationSec > 0 ? Math.min(input.durationSec, allowance) : allowance;
  return Math.max(0, Math.min(Math.floor(input.reportedSec), Math.floor(cap)));
}

export { VIDEO_END_WINDOW_SEC } from "./video-end-window.js";

/** EARS-10 — the watched share, positions capped at the media length watched to. */
export function watchedShare(duration: number, maxPosition: number): number {
  if (duration <= 0) return 0;
  const position = Math.min(maxPosition, duration);
  if (position > 0 && duration - position <= VIDEO_END_WINDOW_SEC) return 100;
  return Math.floor((position / duration) * 100);
}

/** EARS-10 — the watched share of a video, the listened share of a podcast. */
export function watchedPercent(
  step: LearningStepModel,
  ctx: LearningEvalContext,
): number {
  return watchedShare(videoStepTargetSec(step, ctx), ctx.facts.maxPosition(step.id));
}

/** EARS-35 — one part of a stored `interactive-series` payload, as the evaluator reads it. */
export interface LearningSeriesPart {
  partId: string;
  /** The part's typed media length, 0 while no source is set. */
  durationSec: number;
}

function seriesPart(raw: unknown): LearningSeriesPart | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r["partId"] !== "string") return null;
  const d = r["durationSec"];
  return { partId: r["partId"], durationSec: typeof d === "number" && d > 0 ? d : 0 };
}

/** EARS-35 — a series step's intro part, or null when the payload holds none. */
export function seriesIntro(step: LearningStepModel): LearningSeriesPart | null {
  return seriesPart(step.payload["intro"]);
}

/** EARS-35 — a series step's branch parts, in the options' order. */
export function seriesBranches(step: LearningStepModel): LearningSeriesPart[] {
  const options = step.payload["options"];
  if (!Array.isArray(options)) return [];
  return options.map(seriesPart).filter((p): p is LearningSeriesPart => p !== null);
}

/** EARS-37 — a series step's part by id (the intro or a branch), or null when not of the step. */
export function seriesPartOf(
  step: LearningStepModel,
  partId: string,
): { part: LearningSeriesPart; intro: boolean } | null {
  const intro = seriesIntro(step);
  if (intro?.partId === partId) return { part: intro, intro: true };
  const branch = seriesBranches(step).find((b) => b.partId === partId);
  return branch ? { part: branch, intro: false } : null;
}

/** EARS-10 per part (EARS-37) — the length a series part is watched to. */
export function seriesPartTargetSec(
  step: LearningStepModel,
  part: LearningSeriesPart,
  ctx: LearningEvalContext,
): number {
  return videoTargetSec(part.durationSec, ctx.facts.mediaLength(step.id, part.partId));
}

/** EARS-38 — a series part's watched share, its clamped position counted up to its target. */
export function seriesPartWatchedPercent(
  step: LearningStepModel,
  part: LearningSeriesPart,
  ctx: LearningEvalContext,
): number {
  return watchedShare(
    seriesPartTargetSec(step, part, ctx),
    ctx.facts.maxPosition(step.id, part.partId),
  );
}

/** EARS-2 — a stored microlearning step's cards, in the author's order. */
export function microlearningCards(
  step: Pick<LearningStepModel, "payload">,
): LearningMicrolearningPayloadStored["cards"] {
  const parsed = LearningMicrolearningPayloadStoredSchema.safeParse(step.payload);
  return parsed.success ? parsed.data.cards : [];
}

/** EARS-2 — a stored clinical case's stages, in the author's order. */
export function caseStages(
  step: Pick<LearningStepModel, "payload">,
): LearningCasePayloadStored["stages"] {
  const parsed = LearningCasePayloadStoredSchema.safeParse(step.payload);
  return parsed.success ? parsed.data.stages : [];
}

export const LEARNING_ELEMENT_CATALOG: Readonly<
  Record<LearningElementType, LearningElementTypeDef>
> = {
  video: {
    type: "video",
    payloadSchema: LEARNING_STEP_PAYLOAD_SCHEMAS.video,
    ...LEARNING_STEP_INPUTS.video,
    clientFacts: ["position"],
    viewed: (step, ctx) =>
      watchedPercent(step, ctx) >= ctx.setting("viewed.video.percent", step),
    viewedPhrase: (step, ctx) =>
      LEARNING_COPY_RU.phrase.videoWatched(
        ctx.setting("viewed.video.percent", step),
      ),
  },
  download: {
    type: "download",
    payloadSchema: LEARNING_STEP_PAYLOAD_SCHEMAS.download,
    ...LEARNING_STEP_INPUTS.download,
    clientFacts: ["opened"],
    viewed: (step, ctx) => ctx.facts.opened(step.id),
    viewedPhrase: () => LEARNING_COPY_RU.phrase.downloadOpened,
  },
  test: {
    type: "test",
    payloadSchema: LEARNING_STEP_PAYLOAD_SCHEMAS.test,
    ...LEARNING_STEP_INPUTS.test,
    clientFacts: [],
    // EARS-18 — an entry test whose score does not count (EARS-8) is done
    // once submitted, whatever its score.
    viewed: (step, ctx) =>
      isEntryTest(step) && !entryTestCounts(step, ctx)
        ? ctx.facts.attempted(step.id)
        : ctx.facts.bestScore(step.id) >= ctx.setting("test.threshold", step),
    viewedPhrase: (step, ctx) =>
      isEntryTest(step) && !entryTestCounts(step, ctx)
        ? LEARNING_COPY_RU.phrase.entryTestSubmitted
        : LEARNING_COPY_RU.phrase.testPassed(ctx.setting("test.threshold", step)),
  },
  "interactive-series": {
    type: "interactive-series",
    payloadSchema: LEARNING_STEP_PAYLOAD_SCHEMAS["interactive-series"],
    ...LEARNING_STEP_INPUTS["interactive-series"],
    clientFacts: ["branch-chosen", "position"],
    // EARS-38 — one chosen branch watched to `viewed.video.percent`; the intro
    // is never read. Facts only grow and positions are maxima, so once true it
    // stays true (an option holding a fact is never removed, EARS-35).
    viewed: (step, ctx) => {
      const percent = ctx.setting("viewed.video.percent", step);
      return seriesBranches(step).some(
        (b) =>
          ctx.facts.chosen(step.id, b.partId) &&
          seriesPartWatchedPercent(step, b, ctx) >= percent,
      );
    },
    viewedPhrase: (step, ctx) =>
      LEARNING_COPY_RU.phrase.seriesWatched(
        ctx.setting("viewed.video.percent", step),
      ),
  },
  microlearning: {
    type: "microlearning",
    payloadSchema: LEARNING_STEP_PAYLOAD_SCHEMAS.microlearning,
    storedPayloadSchema: LearningMicrolearningPayloadStoredSchema,
    ...LEARNING_STEP_INPUTS.microlearning,
    clientFacts: ["card-viewed"],
    viewed: (step, ctx) => {
      const cards = microlearningCards(step);
      return cards.length > 0 && cards.every((c) => ctx.facts.cardViewed(step.id, c.cardId));
    },
    viewedPhrase: () => LEARNING_COPY_RU.phrase.cardsViewed,
  },
  podcast: {
    type: "podcast",
    payloadSchema: LEARNING_STEP_PAYLOAD_SCHEMAS.podcast,
    ...LEARNING_STEP_INPUTS.podcast,
    clientFacts: ["position"],
    viewed: (step, ctx) =>
      watchedPercent(step, ctx) >= ctx.setting("viewed.podcast.percent", step),
    viewedPhrase: (step, ctx) =>
      LEARNING_COPY_RU.phrase.podcastListened(
        ctx.setting("viewed.podcast.percent", step),
      ),
  },
  "clinical-case": {
    type: "clinical-case",
    payloadSchema: LEARNING_STEP_PAYLOAD_SCHEMAS["clinical-case"],
    storedPayloadSchema: LearningCasePayloadStoredSchema,
    ...LEARNING_STEP_INPUTS["clinical-case"],
    clientFacts: ["case-answered", "case-end"],
    // The end is accepted only with every question answered (EARS-10), so it decides alone.
    viewed: (step, ctx) => ctx.facts.caseEnded(step.id),
    viewedPhrase: () => LEARNING_COPY_RU.phrase.caseEnded,
  },
};

/** EARS-2 — the catalog entry, or undefined for a type it does not declare. */
export function elementType(type: string): LearningElementTypeDef | undefined {
  return (LEARNING_ELEMENT_TYPES as readonly string[]).includes(type)
    ? LEARNING_ELEMENT_CATALOG[type as LearningElementType]
    : undefined;
}

/** Whether a step is a lesson's exit test. */
export function isExitTest(step: LearningStepModel): boolean {
  return step.type === "test" && step.payload["kind"] === "exit";
}

/** Whether a step is a lesson's entry test (EARS-18). */
export function isEntryTest(step: LearningStepModel): boolean {
  return step.type === "test" && step.payload["kind"] === "entry";
}

/**
 * EARS-6, EARS-8 — an entry test's score counts toward completion only WHILE
 * the resolved `test.entryRequired` and `test.entryCounts` are both on.
 */
export function entryTestCounts(
  at: LearningStepModel | LearningItemRef,
  ctx: LearningEvalContext,
): boolean {
  return ctx.setting("test.entryRequired", at) && ctx.setting("test.entryCounts", at);
}
