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
  if (!query) return null;
  // The stack opens with the message, so the frames are what follows it.
  const stack = error.stack ?? "";
  const at = stack.indexOf(error.message);
  return {
    errorClass: error.constructor.name,
    code: code ?? "none",
    constraint: constraint ?? "none",
    table: table ?? "none",
    column: column ?? "none",
    frames: at < 0 ? "" : stack.slice(at + error.message.length),
  };
}

/**
 * The error to rethrow where a raw database failure would carry personal data
 * to the global filter (the log and the error tracker): the error class, the
 * SQLSTATE and the constraint name, with no `cause`. Any other error is
 * returned as it is.
 */
export function withoutQueryData(error: unknown): unknown {
  const failure = databaseFailure(error);
  if (!failure) return error;
  const safe = new Error(
    `database failure: ${failure.errorClass} code=${failure.code} constraint=${failure.constraint}`,
  );
  safe.stack = `${safe.name}: ${safe.message}${failure.frames}`;
  return safe;
}
