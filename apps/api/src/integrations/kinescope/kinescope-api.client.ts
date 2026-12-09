import { Logger } from "@nestjs/common";
import { z } from "zod";
import {
  KinescopeApiError,
  KinescopeVideoSchema,
  KinescopeWebhookSchema,
  type KinescopeApi,
  type KinescopeUploadOutcome,
  type KinescopeVideo,
  type KinescopeWebhook,
  type KinescopeWebhookInput,
} from "./kinescope.types.js";

// 024 §10.1 — ADR-0011 channel #13 «Kinescope». THE ONLY code that calls
// `api.kinescope.io` / `uploader.kinescope.io`. Sanitizer: only the
// channel-#13 operations; every request is built from server config (the
// token, the project) and API-generated values (the handoff id, a presigned
// GET of the master); every response is Zod-checked. The token rides only in
// the `Authorization` header; the presigned URL only in `X-Video-URL`. Neither
// — nor any response body — is ever logged or put into an error: a failure is
// a `KinescopeApiError` with the operation, the outcome and the HTTP status.
// Audit: one structured line per call (operation, HTTP status, duration,
// outcome).

const API_ORIGIN = "https://api.kinescope.io";
const UPLOADER_ORIGIN = "https://uploader.kinescope.io";
const DEFAULT_TIMEOUT_MS = 10_000;
const UPLOAD_TIMEOUT_MS = 30_000;
const LIST_PAGE_SIZE = 100;
const LIST_MAX_PAGES = 20;

export type KinescopeFetchLike = (
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  },
) => Promise<Response>;

/** The structured log line sink; the Nest logger in production. */
export interface KinescopeCallLogger {
  log(line: Record<string, unknown>): void;
  warn(line: Record<string, unknown>): void;
}

export interface KinescopeApiClientOptions {
  fetchImpl?: KinescopeFetchLike;
  logger?: KinescopeCallLogger;
  timeoutMs?: number;
}

const DataEnvelope = <T extends z.ZodType>(data: T) => z.object({ data });

const ListEnvelope = z.object({
  data: z.array(z.unknown()),
  meta: z
    .object({
      pagination: z
        .object({ page: z.number(), per_page: z.number(), total: z.number() })
        .partial()
        .nullish(),
    })
    .nullish(),
});

/** A refusal's message, for the operator; URLs are cut so no presigned query survives. */
const RefusalBody = z.object({
  error: z
    .object({ message: z.string().optional(), detail: z.string().optional() })
    .optional(),
  message: z.string().optional(),
});

function nestLogger(): KinescopeCallLogger {
  const logger = new Logger("KinescopeApi");
  return {
    log: (line) => logger.log(JSON.stringify(line)),
    warn: (line) => logger.warn(JSON.stringify(line)),
  };
}

const VIDEO_ID = /^[A-Za-z0-9-]{1,64}$/;

export class KinescopeApiClient implements KinescopeApi {
  private readonly fetchImpl: KinescopeFetchLike;
  private readonly logger: KinescopeCallLogger;
  private readonly timeoutMs: number;

  constructor(
    private readonly apiToken: string,
    private readonly projectId: string,
    options: KinescopeApiClientOptions = {},
  ) {
    this.fetchImpl =
      options.fetchImpl ?? (globalThis.fetch as KinescopeFetchLike);
    this.logger = options.logger ?? nestLogger();
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  async uploadByUrl(input: {
    sourceUrl: string;
    title: string;
  }): Promise<KinescopeUploadOutcome> {
    const started = Date.now();
    const operation = "video.upload";
    let res: Response;
    try {
      res = await this.fetchImpl(`${UPLOADER_ORIGIN}/v2/video`, {
        method: "POST",
        headers: {
          ...this.auth(),
          "X-Parent-ID": this.projectId,
          "X-Video-Title": input.title,
          "X-Video-URL": input.sourceUrl,
        },
        signal: AbortSignal.timeout(
          Math.max(this.timeoutMs, UPLOAD_TIMEOUT_MS),
        ),
      });
    } catch (error) {
      const outcome = transportOutcome(error);
      this.record(operation, null, started, outcome);
      return { kind: "unknown", reason: outcome };
    }
    const payload: unknown = await res.json().catch(() => undefined);
    if (res.ok) {
      const parsed = DataEnvelope(z.object({ id: z.string() })).safeParse(
        payload,
      );
      if (parsed.success && VIDEO_ID.test(parsed.data.data.id)) {
        this.record(operation, res.status, started, "ok");
        return { kind: "accepted", videoId: parsed.data.data.id };
      }
      // A 2xx without a readable id: the video may exist — the title search decides.
      this.record(operation, res.status, started, "invalid_response");
      return { kind: "unknown", reason: "invalid_response" };
    }
    if (res.status >= 500 || res.status === 429 || res.status === 408) {
      this.record(operation, res.status, started, "http_error");
      return { kind: "unknown", reason: `http_${res.status}` };
    }
    this.record(operation, res.status, started, "refused");
    return {
      kind: "refused",
      httpStatus: res.status,
      detail: refusalDetail(payload, res.status),
    };
  }

  async getVideo(videoId: string): Promise<KinescopeVideo | null> {
    if (!VIDEO_ID.test(videoId)) return null;
    const res = await this.call(
      "video.get",
      "GET",
      `${API_ORIGIN}/v1/videos/${encodeURIComponent(videoId)}`,
      { allowNotFound: true },
    );
    if (res === null) return null;
    const parsed = DataEnvelope(KinescopeVideoSchema).safeParse(res);
    if (!parsed.success) {
      throw new KinescopeApiError("video.get", "invalid_response", 200);
    }
    // EARS-53: a video of another project is not this environment's.
    return this.ownProject(parsed.data.data) ? parsed.data.data : null;
  }

  async listVideosByTitle(title: string): Promise<KinescopeVideo[]> {
    const found: KinescopeVideo[] = [];
    for (let page = 1; page <= LIST_MAX_PAGES; page += 1) {
      const query = new URLSearchParams({
        project_id: this.projectId,
        q: title,
        page: String(page),
        per_page: String(LIST_PAGE_SIZE),
        order: "created_at.asc",
      });
      const res = await this.call(
        "video.list",
        "GET",
        `${API_ORIGIN}/v1/videos?${query.toString()}`,
      );
      const parsed = ListEnvelope.safeParse(res);
      if (!parsed.success) {
        throw new KinescopeApiError("video.list", "invalid_response", 200);
      }
      for (const item of parsed.data.data) {
        const video = KinescopeVideoSchema.safeParse(item);
        // `q` is a search, not an equality: keep exact titles of this project only.
        if (
          video.success &&
          video.data.title === title &&
          this.ownProject(video.data)
        ) {
          found.push(video.data);
        }
      }
      const total = parsed.data.meta?.pagination?.total;
      if (
        parsed.data.data.length < LIST_PAGE_SIZE ||
        (typeof total === "number" && page * LIST_PAGE_SIZE >= total)
      ) {
        break;
      }
    }
    return found;
  }

  async deleteVideo(videoId: string): Promise<void> {
    // Scoped deletion (EARS-53): only a video this project holds is deleted.
    const video = await this.getVideo(videoId);
    if (video === null) return;
    await this.call(
      "video.delete",
      "DELETE",
      `${API_ORIGIN}/v1/videos/${encodeURIComponent(video.id)}`,
      { allowNotFound: true },
    );
  }

  async putProjectDrmAuth(input: {
    url: string;
    username: string;
    password: string;
  }): Promise<void> {
    await this.call(
      "drm.project-auth.put",
      "PUT",
      `${API_ORIGIN}/v1/drm/auth/${encodeURIComponent(this.projectId)}`,
      {
        body: {
          url: input.url,
          username: input.username,
          password: input.password,
          strict: true,
        },
      },
    );
  }

  async listWebhooks(): Promise<KinescopeWebhook[]> {
    const res = await this.call(
      "webhook.list",
      "GET",
      `${API_ORIGIN}/v1/webhooks`,
    );
    const parsed = z
      .object({ data: z.array(KinescopeWebhookSchema) })
      .safeParse(res);
    if (!parsed.success) {
      throw new KinescopeApiError("webhook.list", "invalid_response", 200);
    }
    return parsed.data.data;
  }

  async createWebhook(input: KinescopeWebhookInput): Promise<void> {
    await this.call("webhook.create", "POST", `${API_ORIGIN}/v1/webhooks`, {
      body: { ...input, events: [...input.events] },
    });
  }

  async updateWebhook(id: string, input: KinescopeWebhookInput): Promise<void> {
    await this.call(
      "webhook.update",
      "PUT",
      `${API_ORIGIN}/v1/webhooks/${encodeURIComponent(id)}`,
      { body: { ...input, events: [...input.events] } },
    );
  }

  /** EARS-53 — fail closed: a video that names no project is not this environment's. */
  private ownProject(video: KinescopeVideo): boolean {
    return video.project_id === this.projectId;
  }

  private auth(): Record<string, string> {
    return { Authorization: `Bearer ${this.apiToken}` };
  }

  private async call(
    operation: string,
    method: string,
    url: string,
    options: { body?: unknown; allowNotFound?: boolean } = {},
  ): Promise<unknown> {
    const started = Date.now();
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method,
        headers: {
          ...this.auth(),
          ...(options.body === undefined
            ? {}
            : { "Content-Type": "application/json" }),
        },
        ...(options.body === undefined
          ? {}
          : { body: JSON.stringify(options.body) }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      const outcome = transportOutcome(error);
      this.record(operation, null, started, outcome);
      throw new KinescopeApiError(operation, outcome, null);
    }
    if (options.allowNotFound && res.status === 404) {
      this.record(operation, 404, started, "not_found");
      return null;
    }
    if (!res.ok) {
      this.record(operation, res.status, started, "http_error");
      throw new KinescopeApiError(operation, "http_error", res.status);
    }
    const payload: unknown = await res.json().catch(() => undefined);
    this.record(operation, res.status, started, "ok");
    return payload;
  }

  private record(
    operation: string,
    httpStatus: number | null,
    started: number,
    outcome: string,
  ): void {
    const line = {
      event: "kinescope_api_call",
      operation,
      httpStatus,
      durationMs: Date.now() - started,
      outcome,
    };
    if (outcome === "ok" || outcome === "not_found") this.logger.log(line);
    else this.logger.warn(line);
  }
}

function transportOutcome(error: unknown): "timeout" | "network_error" {
  return error instanceof Error &&
    (error.name === "TimeoutError" || error.name === "AbortError")
    ? "timeout"
    : "network_error";
}

/** The provider's refusal wording, URLs cut and bounded; never shown to an editor. */
export function refusalDetail(payload: unknown, httpStatus: number): string {
  const parsed = RefusalBody.safeParse(payload);
  const text = parsed.success
    ? (parsed.data.error?.message ??
      parsed.data.error?.detail ??
      parsed.data.message ??
      "")
    : "";
  const clean = text
    .replace(/\S*:\/\/\S*/g, "<url>")
    .slice(0, 300)
    .trim();
  return clean === "" ? `HTTP ${httpStatus}` : `HTTP ${httpStatus}: ${clean}`;
}
