import { Logger, ServiceUnavailableException } from "@nestjs/common";
import { IdpDeadlineError } from "../auth/idp/idp.types.js";
import { deadlineLine } from "./bounded-fetch.js";
import {
  isRedisCommandTimeout,
  REDIS_COMMAND_LIMIT_MS,
} from "./redis-options.js";

/**
 * Whether a failure says only that Zitadel or Redis did not answer in time. Such
 * a failure is never a verdict on a password, a code or a session, so a method
 * that turns its failures into a refusal lets this one through (#4883).
 */
export function isDeadlineFailure(error: unknown): boolean {
  return error instanceof IdpDeadlineError || isRedisCommandTimeout(error);
}

const logger = new Logger("OutsideCall");

/**
 * The answer to a deadline failure no handler dealt with: the 503 of an
 * unreachable IdP. Any other error is returned as it is. The IdP's call has
 * logged its own line; ioredis logs none, so Redis's is written here.
 */
export function deadlineAsUnavailable(error: unknown): unknown {
  if (!isDeadlineFailure(error)) return error;
  if (isRedisCommandTimeout(error))
    logger.warn(deadlineLine("redis", "command", REDIS_COMMAND_LIMIT_MS));
  return new ServiceUnavailableException(
    "the service is temporarily unavailable",
  );
}
