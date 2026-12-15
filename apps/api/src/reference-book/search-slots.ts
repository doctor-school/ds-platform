import {
  Catch,
  HttpStatus,
  Inject,
  Injectable,
  type ArgumentsHost,
  type ExceptionFilter,
} from "@nestjs/common";
import type { FastifyReply } from "fastify";
import { GENERIC_THROTTLED } from "../auth/rate-limit/rate-limit.guard.js";
import { DRIZZLE_POOL } from "../database/database.tokens.js";

// #4790 (ADR-0016 design §2.15, §2.16) — how many reference-book searches may
// hold a database connection at once. A search is one transaction, so it keeps
// one pooled connection for its whole length; without a cap a burst of
// anonymous searches takes the whole pool and every other request waits for it.
// The per-address limit (`REFERENCE_BOOK_SEARCH_RATE_LIMIT_SCOPE`) bounds an
// address over 15 minutes, not a burst, and many addresses add up.

const MAX_RUNNING = 4;
const MAX_WAITING = 40;
/** A full queue empties within seconds. */
const RETRY_AFTER_SECONDS = 2;

/** All the searches that may run are running and all that may wait are waiting. */
export class SearchQueueFullError extends Error {}

@Injectable()
export class SearchSlots {
  private readonly maxRunning: number;
  private running = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(@Inject(DRIZZLE_POOL) pool: { options: { max: number } }) {
    // Leaves at least one connection to other reads (a pool of one has none).
    this.maxRunning = Math.max(1, Math.min(MAX_RUNNING, pool.options.max - 1));
  }

  /** Runs `search` in a slot; waiting for one happens here, without a connection. */
  async run<T>(search: () => Promise<T>): Promise<T> {
    if (this.running < this.maxRunning) {
      this.running++;
    } else if (this.waiting.length < MAX_WAITING) {
      // The finished search hands its slot over, so `running` stays as it is.
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    } else {
      throw new SearchQueueFullError();
    }
    try {
      return await search();
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.running--;
    }
  }
}

/** Answers a full queue the way the rate limiter refuses. */
@Catch(SearchQueueFullError)
export class SearchQueueFullFilter implements ExceptionFilter {
  catch(_error: SearchQueueFullError, host: ArgumentsHost): void {
    const statusCode = HttpStatus.TOO_MANY_REQUESTS;
    void host
      .switchToHttp()
      .getResponse<FastifyReply>()
      .status(statusCode)
      .header("Retry-After", String(RETRY_AFTER_SECONDS))
      // Nest has already set the route's `public, max-age=300` by now; a cached
      // refusal would outlive the flood.
      .header("Cache-Control", "no-store")
      .send({ statusCode, message: GENERIC_THROTTLED });
  }
}
