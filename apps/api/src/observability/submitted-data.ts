import { HttpException, HttpStatus } from "@nestjs/common";
import type { ErrorEvent } from "@sentry/node";

import {
  databaseFailure,
  isQueryFailure,
  stackFrames,
} from "../database/database-failure.js";

/** A driver or system code (`23514`, `ECONNREFUSED`), never free text. */
const CODE = /^[A-Za-z0-9_]{1,40}$/;

/** The class, the code and the constraint of a failure, in one line. */
function failureLine(error: unknown): string {
  if (!(error instanceof Error)) return "failure: not an Error";
  const database = databaseFailure(error);
  const raw = database?.code ?? (error as { code?: unknown }).code;
  const code = typeof raw === "string" && CODE.test(raw) ? raw : "none";
  return `failure: ${error.constructor.name} code=${code} constraint=${database?.constraint ?? "none"}`;
}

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
  const safe = new Error(failureLine(error));
  if (!(error instanceof Error)) return safe;
  safe.stack = `${safe.name}: ${safe.message}${stackFrames(error)}`;
  return safe;
}

/**
 * Whether the error, one of its causes or one of the errors it aggregates
 * carries the arguments of a call: a failed query its parameters and the row,
 * an ioredis error its `command.args`.
 */
function carriesCallArguments(
  error: unknown,
  seen = new Set<unknown>(),
): boolean {
  if (typeof error !== "object" || error === null || seen.has(error))
    return false;
  seen.add(error);
  const { command, cause, errors } = error as {
    command?: { args?: unknown } | null;
    cause?: unknown;
    errors?: unknown;
  };
  return (
    isQueryFailure(error) ||
    Array.isArray(command?.args) ||
    carriesCallArguments(cause, seen) ||
    (Array.isArray(errors) &&
      errors.some((inner) => carriesCallArguments(inner, seen)))
  );
}

/**
 * The default for every route: {@link withoutSubmittedData} for an error that
 * carries call arguments, any other error as it is, message included.
 */
export function withoutCallArguments(error: unknown): unknown {
  return carriesCallArguments(error) ? withoutSubmittedData(error) : error;
}

/** The contexts the SDK fills itself; it may copy an error's own fields to others. */
const SDK_CONTEXTS = [
  "app",
  "cloud_resource",
  "culture",
  "device",
  "os",
  "runtime",
  "trace",
];

/**
 * The same default for an event of the error tracker, built from an `original`
 * that did not pass the exception filter: the SDK has already copied the
 * messages of the error and its causes, and may have copied its fields.
 */
export function eventWithoutCallArguments(
  event: ErrorEvent,
  original: unknown,
): ErrorEvent {
  if (!carriesCallArguments(original)) return event;
  const value = failureLine(original);
  for (const exception of event.exception?.values ?? [])
    exception.value = value;
  delete event.message;
  delete event.logentry;
  delete event.extra;
  event.contexts = Object.fromEntries(
    Object.entries(event.contexts ?? {}).filter(([name]) =>
      SDK_CONTEXTS.includes(name),
    ),
  );
  return event;
}
