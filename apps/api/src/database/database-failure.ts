/** What may be said of a failed query outside the process that ran it. */
export interface DatabaseFailure {
  errorClass: string;
  /** The SQLSTATE, or the driver's own code. */
  code: string;
  constraint: string;
  table: string;
  column: string;
  /** The stack below the message: frames only. */
  frames: string;
}

/**
 * The stack frames of an error without its message. The stack opens with the
 * message, so the frames are what follows it; when the message cannot be found
 * there, nothing is returned.
 */
export function stackFrames(error: Error): string {
  const stack = error.stack ?? "";
  const at = error.message ? stack.indexOf(error.message) : -1;
  return at < 0 ? "" : stack.slice(at + error.message.length);
}

/**
 * Whether this one error, not its causes, is a failed query: drizzle's has the
 * `query`, Postgres' a `severity`. By shape, not by class: the workspace
 * packages may load their own drizzle.
 */
export function isQueryFailure(error: object): boolean {
  const { query, severity } = error as { query?: unknown; severity?: unknown };
  return typeof query === "string" || typeof severity === "string";
}

/**
 * Describe a database failure without the request's data, or `null` when the
 * error is not one. Drizzle puts every bound parameter in its message, Postgres
 * the input value in its message and the row in `detail`, so a raw failure must
 * reach neither a log nor the error tracker: this keeps the error class, the
 * code, the names of the constraint, table and column, and the stack frames.
 */
export function databaseFailure(error: unknown): DatabaseFailure | null {
  if (!(error instanceof Error)) return null;
  let query = false;
  let code: string | undefined;
  let constraint: string | undefined;
  let table: string | undefined;
  let column: string | undefined;
  for (let node: unknown = error, depth = 0; node && depth < 5; depth += 1) {
    const candidate = node as {
      code?: unknown;
      constraint?: unknown;
      table?: unknown;
      column?: unknown;
      cause?: unknown;
    };
    if (isQueryFailure(candidate)) query = true;
    if (typeof candidate.code === "string") code ??= candidate.code;
    if (typeof candidate.constraint === "string")
      constraint ??= candidate.constraint;
    if (typeof candidate.table === "string") table ??= candidate.table;
    if (typeof candidate.column === "string") column ??= candidate.column;
    node = candidate.cause;
  }
  if (!query) return null;
  return {
    errorClass: error.constructor.name,
    code: code ?? "none",
    constraint: constraint ?? "none",
    table: table ?? "none",
    column: column ?? "none",
    frames: stackFrames(error),
  };
}
