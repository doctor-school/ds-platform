import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
} from "@nestjs/common";
import type { DrizzleHandle } from "@ds/db";
import { DRIZZLE_DB } from "../database/database.tokens.js";
import { EventPollNews } from "./event-poll-news.js";
import { EventPollsRepository } from "./event-polls.repository.js";

/** The longest delay `setTimeout` keeps; a longer one would fire at once. */
const MAX_DELAY_MS = 2 ** 31 - 1;
const RETRY_MS = 5_000;

/**
 * Closes polls at their deadline (052 EARS-4). The timers only make the closing
 * prompt: every read and command that meets an expired poll settles it as well
 * (052-design «The deadline»).
 *
 * Only the HTTP server entry starts it (`listenApiServer`): a one-off command
 * boots the same graph and must not run timers.
 */
@Injectable()
export class EventPollDeadlines implements OnModuleDestroy {
  private readonly logger = new Logger(EventPollDeadlines.name);
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private stopped = false;

  constructor(
    @Inject(DRIZZLE_DB) private readonly db: DrizzleHandle["db"],
    @Inject(EventPollsRepository) private readonly repo: EventPollsRepository,
    @Inject(EventPollNews) private readonly news: EventPollNews,
  ) {}

  /** Arm every open poll again after a restart. Never rejects. */
  async start(): Promise<void> {
    try {
      for (const { pollId, closesAt } of await this.repo.openDeadlines())
        this.arm(pollId, closesAt);
    } catch (err) {
      this.logger.error(`open polls not read at start: ${String(err)}`);
      this.schedule("start", RETRY_MS, () => this.start());
    }
  }

  onModuleDestroy(): void {
    this.stopped = true;
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
  }

  arm(pollId: string, closesAt: Date): void {
    this.schedule(pollId, closesAt.getTime() - Date.now(), () =>
      this.fire(pollId),
    );
  }

  /**
   * Settle in a transaction of its own and tell the room; a no-op when nothing
   * has expired or another call was first.
   */
  async settle(
    target: { eventId: string } | { pollId: string },
    now: Date,
  ): Promise<void> {
    const news = await this.db.transaction(async (tx) =>
      this.news.describe(tx, await this.repo.settleExpired(tx, target, now)),
    );
    this.news.publish(news);
  }

  private schedule(
    key: string,
    delayMs: number,
    run: () => Promise<void>,
  ): void {
    clearTimeout(this.timers.get(key));
    if (this.stopped) return;
    const timer = setTimeout(
      () => {
        this.timers.delete(key);
        void run();
      },
      Math.min(Math.max(delayMs, 0), MAX_DELAY_MS),
    );
    timer.unref();
    this.timers.set(key, timer);
  }

  private async fire(pollId: string): Promise<void> {
    try {
      await this.settle({ pollId }, new Date());
      // Still open: the timer came a moment early, or the poll was opened again
      // with a later deadline.
      for (const next of await this.repo.openDeadlines(pollId))
        this.arm(next.pollId, next.closesAt);
    } catch (err) {
      this.logger.error(
        `poll ${pollId} not closed at its deadline, trying again: ${String(err)}`,
      );
      this.schedule(pollId, RETRY_MS, () => this.fire(pollId));
    }
  }
}
