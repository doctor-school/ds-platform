import { z } from "zod";

// 024 §10 (ADR-0017, ADR-0011 channel #13) — the Kinescope port. The typed
// client (`kinescope-api.client.ts`) is the only code that calls Kinescope;
// the fake (`kinescope-api.fake.ts`) implements the same port for tests. The
// port has exactly the channel-#13 operations: no method for the
// workspace-wide `PUT /v1/drm/auth` exists (024-design §10.5).

/** Nest DI token for the {@link KinescopeApi} port. */
export const KINESCOPE_API = Symbol("KINESCOPE_API");

/** Nest DI token for the resolved {@link KinescopeConfig} (`null` = the integration is off). */
export const KINESCOPE_CONFIG = Symbol("KINESCOPE_CONFIG");

/**
 * The environment's Kinescope settings (024-design §10.5). `projectId` scopes
 * every upload, list, adoption and deletion (EARS-53).
 */
export interface KinescopeConfig {
  apiToken: string;
  projectId: string;
  /** The environment's live project (007 EARS-34); null = no live call, and drm-auth refuses every broadcast. */
  liveProjectId: string | null;
  /** The project's DRM callback — set only where a public `drm-auth` URL exists. */
  drmCallback: { url: string; login: string; password: string } | null;
  /** The `drm-auth` route's Basic credentials (EARS-51); null = the route refuses every call. */
  drmAuthCredentials: { login: string; password: string } | null;
  /** The `drmAuthToken` signing key (EARS-50); null = no token is issued and drm-auth refuses. */
  drmJwtKey: Buffer | null;
  drmTokenTtlSec: number;
  /** The lifetime of a broadcast's viewer token (006 EARS-22). */
  liveDrmTokenTtlSec: number;
  /** How long drm-auth holds «this broadcast is on» (006 EARS-21). */
  liveStateHoldMs: number;
  /** The webhook's Basic credentials (EARS-48); null = the webhook route answers 401. */
  webhookCredentials: { login: string; password: string } | null;
  /** `true` only in production with `KINESCOPE_ACCOUNT_SETTINGS=apply` (EARS-53). */
  applyAccountSettings: boolean;
  /** The webhook endpoint production registers — derived from the DRM callback URL's origin. */
  webhookUrl: string | null;
  /** Every environment that is not explicitly another one: no unprotected broadcast (007 EARS-34). */
  production: boolean;
  reconcileEveryMin: number;
  handoffGiveUpHours: number;
}

/** The Kinescope video statuses the API reports. */
export const KinescopeVideoStatusSchema = z.enum([
  "pending",
  "uploading",
  "pre-processing",
  "processing",
  "aborted",
  "done",
  "error",
]);
export type KinescopeVideoStatus = z.infer<typeof KinescopeVideoStatusSchema>;

/** The fields of a Kinescope video the API reads; everything else is ignored. */
export const KinescopeVideoSchema = z.object({
  id: z.string().min(1).max(64),
  title: z.string(),
  status: KinescopeVideoStatusSchema,
  duration: z.number().nullish(),
  created_at: z.string(),
  project_id: z.string().nullish(),
});
export type KinescopeVideo = z.infer<typeof KinescopeVideoSchema>;

/** The outcome of one `POST uploader/v2/video` (EARS-47). */
export type KinescopeUploadOutcome =
  | { kind: "accepted"; videoId: string }
  | { kind: "refused"; httpStatus: number; detail: string }
  | { kind: "unknown"; reason: string };

/** What a create of a live event sends (007 EARS-29). */
export interface KinescopeLiveCreateInput {
  /** Ends the name in Kinescope, so the event can be found by it. */
  creationId: string;
  eventTitle: string;
  /** The viewer check; false only where the environment has no callback (007 EARS-34). */
  protected: boolean;
}

/** The outcome of one create of a live event (007 EARS-30). */
export type KinescopeLiveCreateOutcome =
  | { kind: "accepted"; eventId: string }
  | { kind: "refused"; httpStatus: number; detail: string }
  | { kind: "unknown"; reason: string };

/**
 * A live event as the API passes it on. An answer also carries the stream key
 * and the SRT passphrase, so a field is added here by name, never by spread.
 */
export interface KinescopeLiveEvent {
  id: string;
  name: string;
  createdAt: string;
}

/** The studio's server address and stream key — a secret (007 EARS-31). */
export interface KinescopeLiveIngest {
  server: string;
  streamKey: string;
}

/** An account webhook as `GET /v1/webhooks` lists it. */
export const KinescopeWebhookSchema = z.object({
  id: z.string().min(1),
  endpoint: z.string().nullish(),
  name: z.string().nullish(),
});
export type KinescopeWebhook = z.infer<typeof KinescopeWebhookSchema>;

export interface KinescopeWebhookInput {
  name: string;
  endpoint: string;
  login: string;
  password: string;
  events: readonly string[];
}

export interface KinescopeApi {
  /** `POST uploader/v2/video` by URL into the configured project, titled with the handoff id. */
  uploadByUrl(input: {
    sourceUrl: string;
    title: string;
  }): Promise<KinescopeUploadOutcome>;
  /** `GET /v1/videos/{id}`; `null` when absent or of another project. Rejects with {@link KinescopeApiError}. */
  getVideo(videoId: string): Promise<KinescopeVideo | null>;
  /** The configured project's videos titled exactly `title`, every page. Rejects with {@link KinescopeApiError}. */
  listVideosByTitle(title: string): Promise<KinescopeVideo[]>;
  /** `DELETE /v1/videos/{id}` — only a video of the configured project (checked first). */
  deleteVideo(videoId: string): Promise<void>;
  /** `PUT /v1/drm/auth/{projectId}` for the configured project, `strict: true`. */
  putProjectDrmAuth(input: {
    url: string;
    username: string;
    password: string;
  }): Promise<void>;
  // The live calls reach only the configured live project and reject with
  // {@link KinescopeApiError} `not_configured` where there is none (007 EARS-34).
  /** `POST /v2/live/events`. Rejects only with `not_configured`. */
  createLiveEvent(
    input: KinescopeLiveCreateInput,
  ): Promise<KinescopeLiveCreateOutcome>;
  /** `GET /v2/live/events/{id}`; `null` when absent or of another project. */
  getLiveEvent(eventId: string): Promise<KinescopeLiveEvent | null>;
  /**
   * Every event whose name ends with `[<creationId>]`, the earliest-created
   * first. Rejects when the list cannot be read whole, so `[]` means «not found».
   */
  listLiveEventsByCreationId(creationId: string): Promise<KinescopeLiveEvent[]>;
  /** The only method that returns the server and the key; `null` as {@link getLiveEvent}. */
  getLiveIngest(eventId: string): Promise<KinescopeLiveIngest | null>;
  /** `PUT …/{id}/complete`. Does not close the key: only a deletion does (007 EARS-33). */
  endLiveStream(eventId: string): Promise<"ended" | "nothing-to-end" | "gone">;
  /** `DELETE /v2/live/events/{id}`; its recordings stay in the video project. */
  deleteLiveEvent(eventId: string): Promise<"deleted" | "gone">;
  /** `PUT /v1/drm/auth/{liveProjectId}`, `strict: true`. */
  putLiveProjectDrmAuth(input: {
    url: string;
    username: string;
    password: string;
  }): Promise<void>;
  /** Account-wide — called only by the production settings apply (EARS-53). */
  listWebhooks(): Promise<KinescopeWebhook[]>;
  createWebhook(input: KinescopeWebhookInput): Promise<void>;
  updateWebhook(id: string, input: KinescopeWebhookInput): Promise<void>;
}

/** A Kinescope call that failed; carries no token, URL or body text. */
export class KinescopeApiError extends Error {
  constructor(
    readonly operation: string,
    readonly outcome: string,
    readonly httpStatus: number | null,
  ) {
    super(
      `Kinescope ${operation} failed: ${outcome}${httpStatus === null ? "" : ` (HTTP ${httpStatus})`}`,
    );
    this.name = "KinescopeApiError";
  }
}
