import { Catch, HttpException, HttpStatus } from "@nestjs/common";
import type { ArgumentsHost } from "@nestjs/common";

import { databaseFailure, stackFrames } from "../database/database-failure.js";
import { SentryExceptionFilter } from "./sentry-exception.filter.js";

/** A driver or system code (`23514`, `ECONNREFUSED`), never free text. */
const CODE = /^[A-Za-z0-9_]{1,40}$/;

/**
 * What may be logged and reported of a failure on a route that takes personal
 * data: the error class, its code, the database constraint and the stack
 * frames. The message, the `cause` and every other property are dropped, known
 * shape or not, because a client library puts the call's arguments there
 * (drizzle its parameters, ioredis its `command.args`).
 *
 * A refusal below 500 is returned as it is: it is neither logged nor reported.
 * A 5xx `HttpException` keeps its status and answer.
 */
export function withoutSubmittedData(error: unknown): unknown {
  if (error instanceof HttpException) {
    if (error.getStatus() < Number(HttpStatus.INTERNAL_SERVER_ERROR))
      return error;
    const safe = new HttpException(error.getResponse(), error.getStatus());
    safe.name = error.name;
    safe.stack = `${safe.name}: ${safe.message}${stackFrames(error)}`;
    return safe;
  }
  if (!(error instanceof Error)) return new Error("failure: not an Error");
  const database = databaseFailure(error);
  const raw = database?.code ?? (error as { code?: unknown }).code;
  const code = typeof raw === "string" && CODE.test(raw) ? raw : "none";
  const safe = new Error(
    `failure: ${error.constructor.name} code=${code} constraint=${database?.constraint ?? "none"}`,
  );
  safe.stack = `${safe.name}: ${safe.message}${stackFrames(error)}`;
  return safe;
}

/**
 * The global {@link SentryExceptionFilter} for a route whose request holds
 * personal data: same answers, but the log and the error tracker get
 * {@link withoutSubmittedData}. Bound with `@UseFilters` on the handler, it
 * covers every step of the request there: guards, pipes, interceptors and the
 * handler itself.
 */
@Catch()
export class SubmittedDataFilter extends SentryExceptionFilter {
  override catch(exception: unknown, host: ArgumentsHost): void {
    super.catch(withoutSubmittedData(exception), host);
  }
}
