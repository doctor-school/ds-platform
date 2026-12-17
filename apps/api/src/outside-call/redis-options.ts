import type { RedisOptions } from "ioredis";

/** The longest one Redis command may take, the wait for a connection included. */
export const REDIS_COMMAND_LIMIT_MS = 3_000;

/**
 * The options of every Redis client of the API (#4883): a Redis that accepts and
 * never answers fails the command within the limit instead of holding the
 * request. Only for a client none of whose commands block by design (`BLPOP`,
 * `XREAD BLOCK`, a subscription): ioredis cuts those off as well.
 *
 * The command limit also covers the wait for a connection: while Redis restarts
 * for longer than that, a command fails where it used to wait, and it stays
 * queued, so it may still take effect after its caller gave up.
 *
 * `lazyConnect` lets the API boot while Redis is briefly unreachable; it
 * connects on the first command.
 */
export const REDIS_CLIENT_OPTIONS = {
  lazyConnect: true,
  connectTimeout: 5_000,
  commandTimeout: REDIS_COMMAND_LIMIT_MS,
} as const satisfies RedisOptions;

/** ioredis's rejection of a command past `commandTimeout`; it has no class or code. */
export function isRedisCommandTimeout(error: unknown): boolean {
  return error instanceof Error && error.message === "Command timed out";
}
