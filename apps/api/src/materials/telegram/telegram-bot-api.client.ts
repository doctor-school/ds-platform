import { Logger } from "@nestjs/common";
import { z } from "zod";
import {
  BotUserSchema,
  ChatInfoSchema,
  ChatMemberSchema,
  FileIdSchema,
  FilePathSchema,
  DeleteWebhookParamsSchema,
  GetUpdatesParamsSchema,
  RawUpdateSchema,
  TELEGRAM_FILE_MAX_BYTES,
  TelegramBotApiError,
  TelegramChatRefSchema,
  TelegramFileSchema,
  TelegramNotConfiguredError,
  type BotUser,
  type ChatInfo,
  type ChatMemberInfo,
  type GetUpdatesParams,
  type RawUpdate,
  type TelegramBotApi,
  type TelegramCallOptions,
  type TelegramCallOutcome,
  type TelegramChatRef,
  type TelegramFile,
} from "./telegram-bot-api.types.js";

// 048 slice 2 — ADR-0011 §2.2 channel #10 «Telegram Bot API». THE ONLY code
// that calls `https://api.telegram.org` (048-design §Egress). Sanitizer: only
// the typed methods below, parameters Zod-checked before any request (built
// from server config and the source list), every response Zod-checked. The
// token rides in the URL path, so no URL is ever logged or thrown: a failure
// surfaces as a `TelegramBotApiError` carrying the method, status and outcome
// only, and a transport error's own message (which may quote the URL) is
// dropped. A redirect is refused, so egress stays on `api.telegram.org`.
// Audit: one structured line per call — method, HTTP status, duration, outcome
// (EARS-36). Kill switch: no token → no call.

const API_ORIGIN = "https://api.telegram.org";
const DEFAULT_TIMEOUT_MS = 10_000;

// #4472, #4173 — from the RF hosting a large share of NEW connections to
// api.telegram.org never completes its TCP handshake (the flow is dead: SYN
// retransmits on it never recover; about 43 % of short calls were lost on
// production), while a fresh socket usually gets through. A healthy short call
// answers in ~150 ms on a new connection, so an idempotent read gets a short
// budget per attempt and many fresh attempts (the aborted socket is dropped,
// the next attempt opens its own). Each attempt is logged as its own call;
// after the last one the failure stands. Worst case per read:
// READ_ATTEMPTS × READ_ATTEMPT_TIMEOUT_MS = 12 s. The file download keeps its
// full timeout per attempt, up to DOWNLOAD_ATTEMPTS. The long poll keeps its
// single attempt: the poller's own loop repeats it.
const READ_ATTEMPT_TIMEOUT_MS = 1_500;
const READ_ATTEMPTS = 8;
const DOWNLOAD_ATTEMPTS = 3;
/**
 * The pause after an attempt that failed fast (a reset). It is taken out of
 * that attempt's unused budget, so it never extends the worst case.
 */
const RETRY_PAUSE_MS = 250;
const IDEMPOTENT_READS: ReadonlySet<string> = new Set([
  "getMe",
  "getChat",
  "getChatMember",
  "getFile",
  "deleteWebhook",
]);

export type FetchLike = (
  url: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
    redirect?: "error";
  },
) => Promise<Response>;

/** The structured log line sink; the Nest logger in production. */
export interface TelegramCallLogger {
  log(line: Record<string, unknown>): void;
  warn(line: Record<string, unknown>): void;
}

export interface TelegramBotApiClientOptions {
  fetchImpl?: FetchLike;
  logger?: TelegramCallLogger;
  timeoutMs?: number;
  /** Budget of one attempt of an idempotent read (#4472). */
  readAttemptTimeoutMs?: number;
}

const EnvelopeSchema = z.union([
  z.object({ ok: z.literal(true), result: z.unknown() }),
  z.object({
    ok: z.literal(false),
    error_code: z.number().int().optional(),
    description: z.string().optional(),
  }),
]);

function nestLogger(): TelegramCallLogger {
  const logger = new Logger("TelegramBotApi");
  return {
    log: (line) => logger.log(JSON.stringify(line)),
    warn: (line) => logger.warn(JSON.stringify(line)),
  };
}

export class TelegramBotApiClient implements TelegramBotApi {
  private readonly fetchImpl: FetchLike;
  private readonly logger: TelegramCallLogger;
  private readonly timeoutMs: number;
  private readonly readAttemptTimeoutMs: number;

  constructor(
    private readonly token: string | null,
    options: TelegramBotApiClientOptions = {},
  ) {
    this.fetchImpl = options.fetchImpl ?? (globalThis.fetch as FetchLike);
    this.logger = options.logger ?? nestLogger();
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.readAttemptTimeoutMs =
      options.readAttemptTimeoutMs ?? READ_ATTEMPT_TIMEOUT_MS;
  }

  async getUpdates(
    params: GetUpdatesParams,
    options: TelegramCallOptions = {},
  ): Promise<RawUpdate[]> {
    const body = GetUpdatesParamsSchema.parse(params);
    return this.call("getUpdates", body, z.array(RawUpdateSchema), options);
  }

  async deleteWebhook(options: TelegramCallOptions = {}): Promise<void> {
    const body = DeleteWebhookParamsSchema.parse({
      drop_pending_updates: false,
    });
    await this.call("deleteWebhook", body, z.literal(true), options);
  }

  async getMe(options: TelegramCallOptions = {}): Promise<BotUser> {
    return this.call("getMe", {}, BotUserSchema, options);
  }

  async getChat(chat: TelegramChatRef): Promise<ChatInfo> {
    const chat_id = TelegramChatRefSchema.parse(chat);
    return this.call("getChat", { chat_id }, ChatInfoSchema);
  }

  async getChatMember(
    chat: TelegramChatRef,
    userId: number,
  ): Promise<ChatMemberInfo> {
    const chat_id = TelegramChatRefSchema.parse(chat);
    const user_id = z.number().int().positive().parse(userId);
    return this.call("getChatMember", { chat_id, user_id }, ChatMemberSchema);
  }

  async getFile(fileId: string): Promise<TelegramFile> {
    const file_id = FileIdSchema.parse(fileId);
    return this.call("getFile", { file_id }, TelegramFileSchema);
  }

  async downloadFile(
    filePath: string,
    maxBytes: number = TELEGRAM_FILE_MAX_BYTES,
  ): Promise<Buffer> {
    const path = FilePathSchema.parse(filePath);
    return this.retryTransport(DOWNLOAD_ATTEMPTS, this.timeoutMs, () =>
      this.downloadAttempt(path, maxBytes),
    );
  }

  /** One download, logged as one call (EARS-36). */
  private async downloadAttempt(
    path: string,
    maxBytes: number,
  ): Promise<Buffer> {
    const token = this.requireToken();
    const method = "downloadFile";
    const started = Date.now();
    let status: number | null = null;
    try {
      const res = await this.fetchImpl(
        `${API_ORIGIN}/file/bot${token}/${path}`,
        {
          method: "GET",
          redirect: "error",
          signal: AbortSignal.timeout(this.timeoutMs),
        },
      );
      status = res.status;
      if (!res.ok) throw this.fail(method, "http_error", status, null, started);
      const declared = Number(res.headers.get("content-length") ?? "0");
      if (declared > maxBytes) {
        await res.body?.cancel();
        throw this.fail(method, "too_large", status, null, started);
      }
      const bytes = await this.readCapped(res, maxBytes);
      if (bytes === null)
        throw this.fail(method, "too_large", status, null, started);
      this.record(method, status, started, "ok");
      return bytes;
    } catch (error) {
      if (error instanceof TelegramBotApiError) throw error;
      throw this.fail(method, transportOutcome(error), status, null, started);
    }
  }

  private requireToken(): string {
    if (!this.token) throw new TelegramNotConfiguredError();
    return this.token;
  }

  private async call<T>(
    method: string,
    params: Record<string, unknown>,
    resultSchema: z.ZodType<T>,
    options: TelegramCallOptions = {},
  ): Promise<T> {
    if (!IDEMPOTENT_READS.has(method) || options.timeoutMs !== undefined) {
      return this.attempt(method, params, resultSchema, options);
    }
    return this.retryTransport(READ_ATTEMPTS, this.readAttemptTimeoutMs, () =>
      this.attempt(method, params, resultSchema, {
        ...options,
        timeoutMs: this.readAttemptTimeoutMs,
      }),
    );
  }

  /**
   * Run `attempt` until it answers, at most `attempts` times of `budgetMs`
   * each. Only a transport failure is repeated; an answer — an error, an
   * over-limit body or a refused redirect — stands.
   */
  private async retryTransport<T>(
    attempts: number,
    budgetMs: number,
    attempt: () => Promise<T>,
  ): Promise<T> {
    for (let n = 1; ; n += 1) {
      const started = Date.now();
      try {
        return await attempt();
      } catch (error) {
        const transient =
          error instanceof TelegramBotApiError &&
          (error.outcome === "timeout" || error.outcome === "network_error");
        if (!transient || n >= attempts) throw error;
        const unused = budgetMs - (Date.now() - started);
        const pause = Math.min(RETRY_PAUSE_MS, unused);
        if (pause > 0)
          await new Promise((resolve) => setTimeout(resolve, pause));
      }
    }
  }

  /** One HTTP exchange, logged as one call (EARS-36). */
  private async attempt<T>(
    method: string,
    params: Record<string, unknown>,
    resultSchema: z.ZodType<T>,
    options: TelegramCallOptions,
  ): Promise<T> {
    const token = this.requireToken();
    const timeout = AbortSignal.timeout(options.timeoutMs ?? this.timeoutMs);
    const started = Date.now();
    let status: number | null = null;
    let payload: unknown;
    try {
      const res = await this.fetchImpl(`${API_ORIGIN}/bot${token}/${method}`, {
        method: "POST",
        redirect: "error",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(params),
        signal: options.signal
          ? AbortSignal.any([timeout, options.signal])
          : timeout,
      });
      status = res.status;
      // A body lost on the way fails here like a lost connection; only one
      // that arrived whole is judged as an answer.
      payload = parseJson(await res.text());
    } catch (error) {
      const outcome = options.signal?.aborted
        ? "aborted"
        : transportOutcome(error);
      throw this.fail(method, outcome, status, null, started);
    }
    const envelope = EnvelopeSchema.safeParse(payload);
    if (!envelope.success) {
      throw this.fail(
        method,
        status !== null && status >= 400 ? "http_error" : "invalid_response",
        status,
        null,
        started,
      );
    }
    if (!envelope.data.ok) {
      throw this.fail(
        method,
        "api_error",
        status,
        envelope.data.description ?? null,
        started,
      );
    }
    const result = resultSchema.safeParse(envelope.data.result);
    if (!result.success) {
      throw this.fail(method, "invalid_response", status, null, started);
    }
    this.record(method, status, started, "ok");
    return result.data;
  }

  /** Read the body, stopping (null) once it passes `maxBytes`. */
  private async readCapped(
    res: Response,
    maxBytes: number,
  ): Promise<Buffer | null> {
    if (!res.body) return Buffer.alloc(0);
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks);
  }

  private record(
    method: string,
    httpStatus: number | null,
    started: number,
    outcome: TelegramCallOutcome,
  ): void {
    const line = {
      event: "telegram_bot_api_call",
      method,
      httpStatus,
      durationMs: Date.now() - started,
      outcome,
    };
    // A call the caller stopped on purpose is no failure worth a warning.
    if (outcome === "ok" || outcome === "aborted") this.logger.log(line);
    else this.logger.warn(line);
  }

  private fail(
    method: string,
    outcome: Exclude<TelegramCallOutcome, "ok">,
    httpStatus: number | null,
    description: string | null,
    started: number,
  ): TelegramBotApiError {
    this.record(method, httpStatus, started, outcome);
    return new TelegramBotApiError(
      method,
      outcome,
      httpStatus,
      description === null ? null : redact(description, this.token),
    );
  }
}

/** The parsed body, or `undefined` (no valid envelope) when it is not JSON. */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function transportOutcome(
  error: unknown,
): "timeout" | "network_error" | "redirect_refused" {
  if (!(error instanceof Error)) return "network_error";
  if (error.name === "TimeoutError" || error.name === "AbortError") {
    return "timeout";
  }
  // `redirect: "error"` rejects like any network failure; only the cause
  // Node's fetch attaches tells the two apart.
  return error.cause instanceof Error &&
    error.cause.message === "unexpected redirect"
    ? "redirect_refused"
    : "network_error";
}

/** Belt and braces: a token never survives into a string we keep. */
function redact(text: string, token: string | null): string {
  return token ? text.split(token).join("<redacted>") : text;
}
