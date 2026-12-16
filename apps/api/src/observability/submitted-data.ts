import { HttpException, HttpStatus } from "@nestjs/common";
import type { ErrorEvent } from "@sentry/node";

import {
  databaseFailure,
  isQueryFailure,
  stackFrames,
} from "../database/database-failure.js";

/** A driver or system code (`23514`, `ECONNREFUSED`), never free text. */
const CODE = /^[A-Za-z0-9_]{1,40}$/;

/** The code a Redis error reply opens with (`NOAUTH`, `MISCONF`). */
const REPLY_CODE = /^[A-Z]{2,20}(?= |$)/;

/**
 * `pg` raises these without a code. The whole message must match, and only the
 * label leaves: a message may hold a value.
 */
const CONNECTION_FAILURES = new Map([
  ["timeout exceeded when trying to connect", "POOL_TIMEOUT"],
  ["Connection terminated due to connection timeout", "CONNECT_TIMEOUT"],
  ["Connection terminated unexpectedly", "CONNECTION_LOST"],
  ["Connection terminated", "CONNECTION_LOST"],
  [
    "Client has encountered a connection error and is not queryable",
    "CONNECTION_LOST",
  ],
]);

/** The error, its causes and the errors it aggregates, the outermost first. */
function related(error: unknown, seen = new Set<object>()): Set<object> {
  if (typeof error !== "object" || error === null || seen.has(error))
    return seen;
  seen.add(error);
  const { cause, errors } = error as { cause?: unknown; errors?: unknown };
  related(cause, seen);
  if (Array.isArray(errors)) errors.forEach((inner) => related(inner, seen));
  return seen;
}

/** The first system or driver code, else what the driver's message stands for. */
function failureCode(error: Error): string {
  const all = [...related(error)];
  for (const { code } of all as { code?: unknown }[])
    if (typeof code === "string" && CODE.test(code)) return code;
  for (const node of all) {
    if (!(node instanceof Error)) continue;
    const label =
      node.constructor.name === "ReplyError"
        ? REPLY_CODE.exec(node.message)?.[0]
        : CONNECTION_FAILURES.get(node.message);
    if (label) return label;
  }
  return "none";
}

/** The class, the code and the constraint of a failure, in one line. */
function failureLine(error: unknown): string {
  if (!(error instanceof Error)) return "failure: not an Error";
  const constraint = databaseFailure(error)?.constraint ?? "none";
  return `failure: ${error.constructor.name} code=${failureCode(error)} constraint=${constraint}`;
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
function carriesCallArguments(error: unknown): boolean {
  return [...related(error)].some(
    (node) =>
      isQueryFailure(node) ||
      Array.isArray(
        (node as { command?: { args?: unknown } | null }).command?.args,
      ),
  );
}

/**
 * The default of the global filter: {@link withoutSubmittedData} for an error that
 * carries call arguments, any other error as it is, message included.
 */
export function withoutCallArguments(error: unknown): unknown {
  return carriesCallArguments(error) ? withoutSubmittedData(error) : error;
}

/**
 * The same default as the text of a log line, for a place that logs a failure
 * itself instead of leaving it to the global filter.
 */
export function loggableFailure(error: unknown): string {
  const safe = withoutCallArguments(error);
  return safe instanceof Error ? (safe.stack ?? safe.message) : String(safe);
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
