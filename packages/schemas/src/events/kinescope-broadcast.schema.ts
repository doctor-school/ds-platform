import { z } from "zod";

// 007 EARS-29…EARS-34 — the Kinescope broadcast of an event as the admin reads it.

export const KINESCOPE_BROADCAST_STATES = [
  "creating",
  "ready",
  "failed",
  "finishing",
  "finished",
] as const;
export const KinescopeBroadcastStateSchema = z.enum(KINESCOPE_BROADCAST_STATES);
export type KinescopeBroadcastState = z.infer<
  typeof KinescopeBroadcastStateSchema
>;

/**
 * Why a record is `failed`; the Russian text is in the admin catalogue:
 * - `refused` — Kinescope refused the creation;
 * - `protection-not-confirmed` — Kinescope did not confirm the viewer check, so
 *   nothing was sent (EARS-34);
 * - `gave-up` — no answer until the give-up time (EARS-30);
 * - `not-found` — after the close, no event with the creation id was found (EARS-33).
 */
export const KINESCOPE_BROADCAST_FAILURE_REASONS = [
  "refused",
  "protection-not-confirmed",
  "gave-up",
  "not-found",
] as const;
export const KinescopeBroadcastFailureReasonSchema = z.enum(
  KINESCOPE_BROADCAST_FAILURE_REASONS,
);
export type KinescopeBroadcastFailureReason = z.infer<
  typeof KinescopeBroadcastFailureReasonSchema
>;

export const KinescopeBroadcastSchema = z.object({
  state: KinescopeBroadcastStateSchema,
  /** `creating` whose last call got no answer: «Проверить сейчас». */
  outcomeUnknown: z.boolean(),
  failureReason: KinescopeBroadcastFailureReasonSchema.nullable(),
  createdAt: z.iso.datetime({ offset: true }),
  readyAt: z.iso.datetime({ offset: true }).nullable(),
  finishedAt: z.iso.datetime({ offset: true }).nullable(),
});
export type KinescopeBroadcast = z.infer<typeof KinescopeBroadcastSchema>;

/** The answer of the read, the create and «Проверить сейчас»; never a server or a key. */
export const KinescopeBroadcastReadSchema = z.object({
  /** The environment has a live project: the card may offer Kinescope (EARS-34). */
  available: z.boolean(),
  broadcast: KinescopeBroadcastSchema.nullable(),
});
export type KinescopeBroadcastRead = z.infer<
  typeof KinescopeBroadcastReadSchema
>;

/**
 * EARS-31 — the studio's server address and stream key, a secret. Only the answer
 * of `…/kinescope-broadcast/ingest` has this shape.
 */
export const KinescopeIngestSchema = z.object({
  server: z.string(),
  streamKey: z.string(),
});
export type KinescopeIngest = z.infer<typeof KinescopeIngestSchema>;

/** The refusal codes of the broadcast commands and of the switch to Kinescope. */
export const KINESCOPE_NOT_CONFIGURED = "KINESCOPE_NOT_CONFIGURED";
export const KINESCOPE_BROADCAST_NOT_READY = "KINESCOPE_BROADCAST_NOT_READY";
export const KINESCOPE_UNAVAILABLE = "KINESCOPE_UNAVAILABLE";
