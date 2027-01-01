import { Logger } from "@nestjs/common";
import { z } from "zod";
import {
  KinescopeApiError,
  KinescopeVideoSchema,
  KinescopeWebhookSchema,
  type KinescopeApi,
  type KinescopeLiveCreateInput,
  type KinescopeLiveCreateOutcome,
  type KinescopeLiveEvent,
  type KinescopeLiveIngest,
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
//
// Every answer about a live event carries `streamkey` and `srt_passphrase`
// (007 EARS-31): the live calls parse named fields only, and a refusal keeps the
// provider's numeric code, never its text.

const API_ORIGIN = "https://api.kinescope.io";
const UPLOADER_ORIGIN = "https://uploader.kinescope.io";
const DEFAULT_TIMEOUT_MS = 10_000;
const UPLOAD_TIMEOUT_MS = 30_000;
const LIST_PAGE_SIZE = 100;
const LIST_MAX_PAGES = 20;
/** A live lookup must see every page: past this it fails instead of answering short. */
const LIVE_LIST_MAX_PAGES = 200;
/** Reads of a live list that keeps changing before the lookup gives up. */
const LIVE_LIST_MAX_READS = 4;
/** One limit for a whole lookup: an operator waits for it (#5238, review). */
const LIVE_LOOKUP_LIMIT_MS = 20_000;
const LIVE_NAME_MAX = 140;
/** «live stream not started» — HTTP 400 or 409 (#4987, «Measured on Kinescope»). */
const NOTHING_TO_END = 400223;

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
  lookupLimitMs?: number;
  /** The environment's live project; without it every live call is refused here. */
  liveProjectId?: string | null;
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

/** The provider's numeric error code, in either place an answer may hold it. */
const ErrorCodeBody = z.object({
  error: z
    .object({ code: z.coerce.number().int() })
    .optional()
    .catch(undefined),
  code: z.coerce.number().int().optional().catch(undefined),
});

/** What the client reads of a live event; the secrets of the answer are dropped here. */
const LiveEventAnswer = z.object({
  id: z.string().regex(/^[A-Za-z0-9-]{1,64}$/),
  name: z.string(),
  created_at: z.string(),
  // The parent of an event is the live project it was created in.
  parent_id: z.string().nullish(),
});

const LiveIngestAnswer = z.object({
  rtmp_link: z.string().min(1),
  streamkey: z.string().min(1),
});

const VIDEO_ID = /^[A-Za-z0-9-]{1,64}$/;

export class KinescopeApiClient implements KinescopeApi {
  private readonly fetchImpl: KinescopeFetchLike;
  private readonly logger: KinescopeCallLogger;
  private readonly timeoutMs: number;
  private readonly lookupLimitMs: number;
  private readonly liveProjectId: string | null;

  constructor(
    private readonly apiToken: string,
    private readonly projectId: string,
    options: KinescopeApiClientOptions = {},
  ) {
    this.fetchImpl =
      options.fetchImpl ?? (globalThis.fetch as KinescopeFetchLike);
    this.logger = options.logger ?? nestLogger();
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.lookupLimitMs = options.lookupLimitMs ?? LIVE_LOOKUP_LIMIT_MS;
    this.liveProjectId = options.liveProjectId ?? null;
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
    await this.putDrmAuth("drm.project-auth.put", this.projectId, input);
  }

  async createLiveEvent(
    input: KinescopeLiveCreateInput,
  ): Promise<KinescopeLiveCreateOutcome> {
    const operation = "live.event.create";
    const parentId = this.requireLiveProject(operation);
    const { creationId } = input;
    const started = Date.now();
    let res: Response;
    try {
      res = await this.fetchImpl(`${API_ORIGIN}/v2/live/events`, {
        method: "POST",
        headers: { ...this.auth(), "Content-Type": "application/json" },
        body: JSON.stringify({
          name: liveEventName(input.eventTitle, creationId),
          parent_id: parentId,
          type: "recurring",
          auto_start: true,
          latency_mode: "standard",
          protected: input.protected,
          record: { parent_id: this.projectId },
        }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      const reason = transportOutcome(error);
      this.record(operation, null, started, reason, { creationId });
      return { kind: "unknown", reason };
    }
    const payload: unknown = await res.json().catch(() => undefined);
    if (res.ok) {
      const parsed = DataEnvelope(LiveEventAnswer.pick({ id: true })).safeParse(
        payload,
      );
      const outcome = parsed.success ? "ok" : "invalid_response";
      this.record(operation, res.status, started, outcome, { creationId });
      // A 2xx without a readable id: the event may exist — the lookup decides.
      return parsed.success
        ? { kind: "accepted", eventId: parsed.data.data.id }
        : { kind: "unknown", reason: "invalid_response" };
    }
    if (res.status >= 500 || res.status === 429 || res.status === 408) {
      this.record(operation, res.status, started, "http_error", { creationId });
      return { kind: "unknown", reason: `http_${res.status}` };
    }
    this.record(operation, res.status, started, "refused", { creationId });
    const code = errorCode(payload);
    return {
      kind: "refused",
      httpStatus: res.status,
      detail: `HTTP ${res.status}${code === null ? "" : ` (${code})`}`,
    };
  }

  async getLiveEvent(eventId: string): Promise<KinescopeLiveEvent | null> {
    const read = await this.readLive("live.event.get", eventId);
    return typeof read === "string" ? null : read.event;
  }

  async getLiveIngest(eventId: string): Promise<KinescopeLiveIngest | null> {
    const operation = "live.event.ingest";
    const read = await this.readLive(operation, eventId);
    if (typeof read === "string") return null;
    const parsed = DataEnvelope(LiveIngestAnswer).safeParse(read.answer);
    if (!parsed.success) {
      throw new KinescopeApiError(operation, "invalid_response", 200);
    }
    return {
      server: parsed.data.data.rtmp_link,
      streamKey: parsed.data.data.streamkey,
    };
  }

  async listLiveEventsByCreationId(
    creationId: string,
  ): Promise<KinescopeLiveEvent[]> {
    const operation = "live.event.list";
    const limit = AbortSignal.timeout(this.lookupLimitMs);
    let before: Set<string> | null = null;
    for (let read = 1; read <= LIVE_LIST_MAX_READS; read += 1) {
      const list = await this.readLiveList(operation, creationId, limit);
      if (list === null) {
        before = null;
        continue;
      }
      // Pages shift when an event is deleted between them, and one can be
      // missed even while the total stays the same: two reads must agree.
      if (list.inOneAnswer || (before && sameIds(before, list.ids))) {
        return list.found;
      }
      before = list.ids;
    }
    throw new KinescopeApiError(operation, "list_changed", null);
  }

  /** One pass over every page; `null` when it met fewer events than a page counted. */
  private async readLiveList(
    operation: string,
    creationId: string,
    limit: AbortSignal,
  ): Promise<{
    ids: Set<string>;
    found: KinescopeLiveEvent[];
    inOneAnswer: boolean;
  } | null> {
    const projectId = this.requireLiveProject(operation);
    const ids = new Set<string>();
    const found = new Map<string, KinescopeLiveEvent>();
    let expected: number | null = null;
    for (let page = 1; page <= LIVE_LIST_MAX_PAGES; page += 1) {
      const query = new URLSearchParams({
        project_id: projectId,
        page: String(page),
        per_page: String(LIST_PAGE_SIZE),
        order: "created_at.asc",
      });
      const res = await this.call(
        operation,
        "GET",
        `${API_ORIGIN}/v2/live/events?${query.toString()}`,
        { logged: { creationId }, limit },
      );
      const parsed = ListEnvelope.extend({
        data: z.array(LiveEventAnswer),
      }).safeParse(res);
      // One unreadable event could be the one looked for: «not found» would
      // let a second be created.
      if (!parsed.success) {
        throw new KinescopeApiError(operation, "invalid_response", 200);
      }
      const { data, meta } = parsed.data;
      for (const item of data) {
        ids.add(item.id);
        if (!item.name.endsWith(`[${creationId}]`)) continue;
        // Skipping it would read as «not found» too.
        if (item.parent_id !== projectId) {
          throw new KinescopeApiError(operation, "foreign_project", null);
        }
        found.set(item.id, liveEventOf(item));
      }
      const total = meta?.pagination?.total;
      if (total !== undefined) expected = Math.max(expected ?? 0, total);
      const whole = expected !== null && ids.size >= expected;
      if (whole || (data.length === 0 && expected === null)) {
        return {
          ids,
          found: [...found.values()],
          inOneAnswer: whole && page === 1,
        };
      }
      if (data.length === 0) return null;
    }
    throw new KinescopeApiError(operation, "too_many_pages", null);
  }

  async endLiveStream(
    eventId: string,
  ): Promise<"ended" | "nothing-to-end" | "gone"> {
    const operation = "live.stream.complete";
    if (!(await this.ownLive(operation, eventId))) return "gone";
    const res = await this.call(
      operation,
      "PUT",
      `${API_ORIGIN}/v2/live/events/${encodeURIComponent(eventId)}/complete`,
      {
        allowNotFound: true,
        allowCode: NOTHING_TO_END,
        logged: { kinescopeEventId: eventId },
      },
    );
    if (res === ALLOWED_CODE) return "nothing-to-end";
    return res === null ? "gone" : "ended";
  }

  async deleteLiveEvent(eventId: string): Promise<"deleted" | "gone"> {
    const operation = "live.event.delete";
    if (!(await this.ownLive(operation, eventId))) return "gone";
    const res = await this.call(
      operation,
      "DELETE",
      `${API_ORIGIN}/v2/live/events/${encodeURIComponent(eventId)}`,
      { allowNotFound: true, logged: { kinescopeEventId: eventId } },
    );
    return res === null ? "gone" : "deleted";
  }

  async putLiveProjectDrmAuth(input: {
    url: string;
    username: string;
    password: string;
  }): Promise<void> {
    const operation = "drm.live-project-auth.put";
    await this.putDrmAuth(operation, this.requireLiveProject(operation), input);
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

  private requireLiveProject(operation: string): string {
    if (this.liveProjectId === null) {
      throw new KinescopeApiError(operation, "not_configured", null);
    }
    return this.liveProjectId;
  }

  /** `answer` holds the secrets of the event: only {@link getLiveIngest} opens it. */
  private async readLive(
    operation: string,
    eventId: string,
  ): Promise<
    { event: KinescopeLiveEvent; answer: unknown } | "gone" | "foreign"
  > {
    const projectId = this.requireLiveProject(operation);
    if (!VIDEO_ID.test(eventId)) return "gone";
    const answer = await this.call(
      operation,
      "GET",
      `${API_ORIGIN}/v2/live/events/${encodeURIComponent(eventId)}`,
      { allowNotFound: true, logged: { kinescopeEventId: eventId } },
    );
    if (answer === null) return "gone";
    const parsed = DataEnvelope(LiveEventAnswer).safeParse(answer);
    if (!parsed.success || parsed.data.data.id !== eventId) {
      throw new KinescopeApiError(operation, "invalid_response", 200);
    }
    // Fail closed, as ownProject: an event that names no project is not ours.
    if (parsed.data.data.parent_id !== projectId) return "foreign";
    return { event: liveEventOf(parsed.data.data), answer };
  }

  /**
   * Before an event is ended or deleted. One of another project is an error,
   * not «gone»: a caller must not record it as finished.
   */
  private async ownLive(operation: string, eventId: string): Promise<boolean> {
    const read = await this.readLive(operation, eventId);
    if (read === "foreign") {
      throw new KinescopeApiError(operation, "foreign_project", null);
    }
    return read !== "gone";
  }

  private async putDrmAuth(
    operation: string,
    projectId: string,
    input: { url: string; username: string; password: string },
  ): Promise<void> {
    await this.call(
      operation,
      "PUT",
      `${API_ORIGIN}/v1/drm/auth/${encodeURIComponent(projectId)}`,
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

  private auth(): Record<string, string> {
    return { Authorization: `Bearer ${this.apiToken}` };
  }

  private async call(
    operation: string,
    method: string,
    url: string,
    options: {
      body?: unknown;
      allowNotFound?: boolean;
      /** A provider error code that is an answer: resolves to {@link ALLOWED_CODE}. */
      allowCode?: number;
      logged?: LiveCallSubject;
      /** The limit of the operation this call is a part of. */
      limit?: AbortSignal;
    } = {},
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
        signal: AbortSignal.any([
          AbortSignal.timeout(this.timeoutMs),
          ...(options.limit ? [options.limit] : []),
        ]),
      });
    } catch (error) {
      const outcome = transportOutcome(error);
      this.record(operation, null, started, outcome, options.logged);
      throw new KinescopeApiError(operation, outcome, null);
    }
    if (options.allowNotFound && res.status === 404) {
      this.record(operation, 404, started, "not_found", options.logged);
      return null;
    }
    if (!res.ok) {
      if (
        options.allowCode !== undefined &&
        (res.status === 400 || res.status === 409) &&
        errorCode(await res.json().catch(() => undefined)) === options.allowCode
      ) {
        this.record(operation, res.status, started, "ok", options.logged);
        return ALLOWED_CODE;
      }
      this.record(operation, res.status, started, "http_error", options.logged);
      throw new KinescopeApiError(operation, "http_error", res.status);
    }
    const payload: unknown = await res.json().catch(() => undefined);
    this.record(operation, res.status, started, "ok", options.logged);
    return payload;
  }

  private record(
    operation: string,
    httpStatus: number | null,
    started: number,
    outcome: string,
    logged: LiveCallSubject = {},
  ): void {
    const line = {
      event: "kinescope_api_call",
      operation,
      httpStatus,
      durationMs: Date.now() - started,
      outcome,
      ...logged,
    };
    if (outcome === "ok" || outcome === "not_found") this.logger.log(line);
    else this.logger.warn(line);
  }
}

/** Which broadcast a line of the audit is about; ids only (ADR-0011 A3). */
interface LiveCallSubject {
  creationId?: string;
  kinescopeEventId?: string;
}

/** Marks an error answer whose code the caller allowed. */
const ALLOWED_CODE = Symbol("ALLOWED_CODE");

function errorCode(payload: unknown): number | null {
  const parsed = ErrorCodeBody.safeParse(payload);
  if (!parsed.success) return null;
  return parsed.data.error?.code ?? parsed.data.code ?? null;
}

function sameIds(a: Set<string>, b: Set<string>): boolean {
  return a.size === b.size && [...a].every((id) => b.has(id));
}

function liveEventOf(
  answer: z.infer<typeof LiveEventAnswer>,
): KinescopeLiveEvent {
  return { id: answer.id, name: answer.name, createdAt: answer.created_at };
}

/**
 * 007 design «Creating» — `<event title> [<creation id>]` within Kinescope's
 * 140 characters. Counted in UTF-16 units, never fewer than what Kinescope
 * counts; the title is cut between code points.
 */
export function liveEventName(eventTitle: string, creationId: string): string {
  const mark = ` [${creationId}]`;
  const room = LIVE_NAME_MAX - mark.length;
  if (eventTitle.length <= room) return `${eventTitle}${mark}`;
  let title = "";
  for (const char of eventTitle) {
    if (title.length + char.length > room - 1) break;
    title += char;
  }
  return `${title.trimEnd()}…${mark}`;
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
