/** Postgres unique-constraint violation SQLSTATE (`unique_violation`). */
const PG_UNIQUE_VIOLATION = "23505";

/**
 * True when the error is a Postgres unique-constraint violation. node-postgres
 * sets `.code` on the error, but drizzle wraps it (e.g. `DrizzleQueryError`)
 * with the pg error on `.cause`, so walk the cause chain.
 */
export function isUniqueViolation(err: unknown): boolean {
  for (let e: unknown = err, depth = 0; e != null && depth < 5; depth++) {
    if (
      typeof e === "object" &&
      (e as { code?: unknown }).code === PG_UNIQUE_VIOLATION
    ) {
      return true;
    }
    e = (e as { cause?: unknown }).cause;
  }
  return false;
}
