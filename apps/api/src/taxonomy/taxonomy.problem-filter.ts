import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  Inject,
  Logger,
} from "@nestjs/common";
import type { FastifyReply, FastifyRequest } from "fastify";
import {
  AdminAuthorityException,
  adminAuthorityProblem,
} from "../auth/admin-session/admin-authority.problem.js";
import { IdempotencyService } from "./idempotency.service.js";
import {
  PROBLEM_TYPE_BASE,
  resolveTraceId,
  TaxonomyError,
  toProblemDetails,
} from "./taxonomy.errors.js";

/**
 * What the log may say about a failure. A database failure carries the request's
 * data: drizzle puts every bound parameter in its message, Postgres the input
 * value in its message and the row in `detail`. Such a failure is logged as the
 * error class, the SQLSTATE (or the driver's own code), the names of the
 * constraint, table and column, and the stack frames only; any other error keeps
 * its message and stack.
 */
function loggableFailure(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  let query = false;
  let code: string | undefined;
  let constraint: string | undefined;
  let table: string | undefined;
  let column: string | undefined;
  for (let node: unknown = error, depth = 0; node && depth < 5; depth += 1) {
    const candidate = node as {
      query?: unknown;
      code?: unknown;
      severity?: unknown;
      constraint?: unknown;
      table?: unknown;
      column?: unknown;
      cause?: unknown;
    };
    // By shape, not by class: the workspace packages may load their own drizzle.
    if (
      typeof candidate.query === "string" ||
      typeof candidate.severity === "string"
    )
      query = true;
    if (typeof candidate.code === "string") code ??= candidate.code;
    if (typeof candidate.constraint === "string")
      constraint ??= candidate.constraint;
    if (typeof candidate.table === "string") table ??= candidate.table;
    if (typeof candidate.column === "string") column ??= candidate.column;
    node = candidate.cause;
  }
  const stack = error.stack ?? `${error.name}: ${error.message}`;
  if (!query) return stack;
  // The stack opens with the message, so the frames are what follows it.
  const at = stack.indexOf(error.message);
  const frames = at < 0 ? "" : stack.slice(at + error.message.length);
  return `${error.constructor.name} code=${code ?? "none"} constraint=${constraint ?? "none"} table=${table ?? "none"} column=${column ?? "none"}${frames}`;
}

/**
 * Scoped exception filter for the 012 controllers (EARS-16). Deliberately NOT
 * global: 007's admin surface has its own established response shape, and
 * silently reshaping it from a 012 slice would be an unrequested behaviour change
 * on live routes. Applied with `@UseFilters` on the taxonomy controllers, the
 * blast radius is exactly the routes this spec owns.
 *
 * It is also the single place a DETERMINISTIC post-record refusal is fenced-stored
 * (§6 bullet 3 / EARS-17). That belongs here rather than at the throw site for one
 * reason: the bytes stored must be the bytes sent. The filter builds the Problem
 * Details exactly once — including its `traceId` and `instance` — stores them, and
 * then writes the same object to the wire, so a replay cannot differ from the
 * original by a regenerated field.
 *
 * A store failure never suppresses the response: it is logged, the record stays
 * `processing`, and the request degrades to §6's takeover-eligible behaviour (a
 * later retry re-runs the command) instead of losing the answer to this caller.
 *
 * A non-`TaxonomyError` escapee is mapped by status: the 011 guard's own 401/403
 * become `ADMIN_SESSION_REQUIRED` / `PLATFORM_ADMIN_REQUIRED`, and anything
 * unclassified is logged and returned as an opaque 500 problem — never a stack
 * trace or an ORM message on the wire. The log of a database failure holds no
 * request data either ({@link loggableFailure}).
 */
@Catch()
export class TaxonomyProblemFilter implements ExceptionFilter {
  private readonly logger = new Logger(TaxonomyProblemFilter.name);

  constructor(
    @Inject(IdempotencyService)
    private readonly idempotency: IdempotencyService,
  ) {}

  async catch(exception: unknown, host: ArgumentsHost): Promise<void> {
    const http = host.switchToHttp();
    const req = http.getRequest<FastifyRequest>();
    const reply = http.getResponse<FastifyReply>();
    const traceId = resolveTraceId(req);
    const instance = req.url;

    if (exception instanceof TaxonomyError) {
      const body = toProblemDetails(exception.errorCode, traceId, {
        detail: exception.detail,
        instance,
        errors: exception.fieldErrors,
      });
      // Fenced-store the deterministic outcome BEFORE answering, so the record
      // and the caller cannot disagree about what happened.
      if (exception.replayLease) {
        try {
          await this.idempotency.storeTerminalOutcome(exception.replayLease, {
            status: body.status,
            body,
          });
        } catch (err) {
          this.logger.error(
            `could not fence-store the ${exception.errorCode} outcome of idempotency record ${exception.replayLease.key}; it stays takeover-eligible`,
            loggableFailure(err),
          );
        }
      }
      void reply
        .status(body.status)
        .header("content-type", "application/problem+json")
        .send(body);
      return;
    }

    // #1304: the global `AdminAuthorityGuard` refuses BEFORE any 012 work, with
    // a fully-formed problem body of its own. It is passed through verbatim
    // (only `traceId`/`instance` are added here, the two per-request fields the
    // guard cannot know) rather than re-derived from the status: the guard
    // distinguishes refusals this filter's status table cannot — 401
    // `STEP_UP_REQUIRED` vs 401 `ADMIN_SESSION_REQUIRED`, 403 `PD_OFFICER_REQUIRED`
    // vs 403 `PLATFORM_ADMIN_REQUIRED` — and its 503 has no status mapping here
    // at all, so without this branch a provider outage would surface as an opaque
    // 500 and lose the one distinction #1304 exists to preserve.
    if (exception instanceof AdminAuthorityException) {
      const body = {
        ...adminAuthorityProblem(exception.errorCode, exception.stepUpUrl),
        traceId,
        instance,
      };
      void reply
        .status(body.status)
        .header("content-type", "application/problem+json")
        .send(body);
      return;
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const mapped =
        status === 401
          ? "ADMIN_SESSION_REQUIRED"
          : status === 403
            ? "PLATFORM_ADMIN_REQUIRED"
            : status === 404
              ? "RESOURCE_NOT_FOUND"
              : status === 415
                ? "UNSUPPORTED_MEDIA_TYPE"
                : status === 400
                  ? "VALIDATION_FAILED"
                  : null;
      if (mapped) {
        const body = toProblemDetails(mapped, traceId, { instance });
        void reply
          .status(body.status)
          .header("content-type", "application/problem+json")
          .send(body);
        return;
      }
    }

    this.logger.error(
      `unclassified taxonomy failure (traceId=${traceId})`,
      loggableFailure(exception),
    );
    void reply
      .status(500)
      .header("content-type", "application/problem+json")
      .send({
        type: `${PROBLEM_TYPE_BASE}/internal`,
        title: "Internal error",
        status: 500,
        traceId,
        instance,
      });
  }
}
