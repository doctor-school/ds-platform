import { Injectable, Logger, type OnModuleInit } from "@nestjs/common";
import { HttpAdapterHost } from "@nestjs/core";
import { maskIpPrefix } from "./ip-mask.js";
import {
  requestNetworkStore,
  type RequestNetworkContext,
} from "./request-network.context.js";

/** The refusal statuses that owe an `api.refusal` stdout line (#4331). */
const REFUSAL_STATUSES = new Set([401, 403, 429]);

/** Longest `reason` carried into the line — refusal codes/messages are short constants. */
const MAX_REASON_LENGTH = 120;

/** The structured stdout line one refused response writes (shipped to Loki). */
export interface RefusalLogLine {
  evt: "api.refusal";
  status: number;
  route: string;
  reason: string | null;
  requestId: string;
  ip24: string | null;
}

/**
 * Build the `api.refusal` line for a response, or `null` when the status is not
 * a refusal. The `route` is the matched route TEMPLATE (never the raw path, so
 * no id or query string leaks); `reason` is the `code` the API already returns
 * in the body, falling back to its `message` — never a header, cookie, token or
 * request body. Everything here is either a route constant or masked.
 */
export function buildRefusalLogLine(input: {
  status: number;
  routeTemplate: string | undefined;
  payload: unknown;
  requestId: string;
  ip24: string | null;
}): RefusalLogLine | null {
  if (!REFUSAL_STATUSES.has(input.status)) return null;
  return {
    evt: "api.refusal",
    status: input.status,
    route: input.routeTemplate ?? "unmatched",
    reason: refusalReason(input.payload),
    requestId: input.requestId,
    ip24: input.ip24,
  };
}

function refusalReason(payload: unknown): string | null {
  if (typeof payload !== "string") return null;
  let body: unknown;
  try {
    body = JSON.parse(payload);
  } catch {
    return null;
  }
  if (body === null || typeof body !== "object") return null;
  const { code, message } = body as { code?: unknown; message?: unknown };
  const reason =
    typeof code === "string"
      ? code
      : typeof message === "string"
        ? message
        : null;
  return reason === null ? null : reason.slice(0, MAX_REASON_LENGTH);
}

const NETWORK = Symbol("ds.requestNetwork");

interface HookRequest {
  ip?: string;
  id: string;
  routeOptions?: { url?: string };
  raw?: { complete?: boolean };
  [NETWORK]?: RequestNetworkContext;
}

interface HookReply {
  statusCode: number;
}

type FastifyLike = {
  addHook: (event: string, fn: unknown) => void;
};

/**
 * Registers the request-network Fastify hooks (#4331). It runs in
 * `onModuleInit` — strictly before every `onApplicationBootstrap` hook
 * registrar (`AdminSessionAuthHook`, `SessionAuthHook`) — so its `onRequest`
 * hook is first in Fastify's chain and the session hooks' rejection rows run
 * inside the context.
 *
 * - `onRequest` opens the {@link requestNetworkStore} scope with `run(…, done)`;
 *   every later `onRequest` hook is invoked inside it.
 * - The arrival of the whole request is taken once Node has parsed the chunk its
 *   headers came in: with a small body that is all of it, and the session hooks
 *   that follow, which wait for Redis and the database, do not delay it. A body
 *   that comes later is timed when it is read, at `preValidation`: after the
 *   session hooks, before the guards and the handler.
 * - `preHandler` re-enters the same scope: body parsing resumes on the socket's
 *   stream events, which do not carry the `onRequest` scope, and the Nest route
 *   handler (guards, interceptors, controller) is invoked synchronously from the
 *   `preHandler` chain's `done`.
 * - `onSend` writes one `api.refusal` JSON line to stdout per 401/403/429
 *   (container stdout → Loki, `prod-incident-response.md` §4).
 */
@Injectable()
export class RequestNetworkHooks implements OnModuleInit {
  private readonly logger = new Logger(RequestNetworkHooks.name);

  constructor(private readonly adapterHost: HttpAdapterHost) {}

  onModuleInit(): void {
    // `HttpAdapterHost` is absent when the app is booted as a bare context (no
    // HTTP server, e.g. the endpoint-authz lint gate): no requests, no hooks.
    const fastify = this.adapterHost?.httpAdapter?.getInstance?.() as
      FastifyLike | undefined;
    if (!fastify?.addHook) {
      this.logger.warn(
        "No Fastify instance — request-network context and refusal log are off.",
      );
      return;
    }

    fastify.addHook(
      "onRequest",
      (req: HookRequest, _reply: HookReply, done: () => void) => {
        const ctx: RequestNetworkContext = {
          ip24: maskIpPrefix(req.ip),
          requestId: req.id,
          receivedAt: null,
        };
        req[NETWORK] = ctx;
        setImmediate(() => {
          if (req.raw?.complete) ctx.receivedAt ??= new Date();
        });
        requestNetworkStore.run(ctx, done);
      },
    );

    fastify.addHook(
      "preValidation",
      (req: HookRequest, _reply: HookReply, done: () => void) => {
        const ctx = req[NETWORK];
        if (ctx) ctx.receivedAt ??= new Date();
        done();
      },
    );

    fastify.addHook(
      "preHandler",
      (req: HookRequest, _reply: HookReply, done: () => void) => {
        const ctx = req[NETWORK];
        if (ctx) requestNetworkStore.run(ctx, done);
        else done();
      },
    );

    fastify.addHook(
      "onSend",
      (
        req: HookRequest,
        reply: HookReply,
        payload: unknown,
        done: (err: null, payload: unknown) => void,
      ) => {
        const line = buildRefusalLogLine({
          status: reply.statusCode,
          routeTemplate: req.routeOptions?.url,
          payload,
          requestId: req.id,
          ip24: req[NETWORK]?.ip24 ?? maskIpPrefix(req.ip),
        });
        if (line) process.stdout.write(`${JSON.stringify(line)}\n`);
        done(null, payload);
      },
    );
  }
}
