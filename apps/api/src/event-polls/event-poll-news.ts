import { Inject, Injectable, Logger } from "@nestjs/common";
import type { RoomPollStateMessage } from "@ds/schemas";
import type { AuditedTransaction } from "../audit/audit-context.tx.js";
import { CentrifugoChatGateway } from "../room-channel/chat.gateway.js";
import { EventPollLiveResults } from "./event-poll-live-results.js";
import {
  EventPollsRepository,
  type PollRef,
} from "./event-polls.repository.js";
import { toResults, toView } from "./event-poll-views.js";

export interface PollNews {
  eventId: string;
  message: Omit<RoomPollStateMessage, "type" | "serverNow">;
}

/**
 * 052 EARS-5 — tells the rooms that a poll was opened or closed: `describe` in
 * the transaction that did it, `publish` after that transaction committed.
 */
@Injectable()
export class EventPollNews {
  private readonly logger = new Logger(EventPollNews.name);

  constructor(
    @Inject(EventPollsRepository) private readonly repo: EventPollsRepository,
    @Inject(CentrifugoChatGateway)
    private readonly channel: CentrifugoChatGateway,
    @Inject(EventPollLiveResults) private readonly live: EventPollLiveResults,
  ) {}

  /** The news of polls that `tx` has just opened or closed. */
  async describe(
    tx: AuditedTransaction,
    changed: readonly PollRef[],
  ): Promise<PollNews[]> {
    const news: PollNews[] = [];
    for (const { id, eventId } of changed) {
      const room = await this.repo.roomState(tx, eventId);
      const [row] = await this.repo.list(eventId, tx, id);
      if (!room || !row) throw new Error(`poll ${id} not found by its change`);
      news.push({
        eventId,
        message: {
          version: room.version,
          poll: toView(row),
          // The first opening and its closing are the first two transitions.
          openedBefore: row.poll.transitions > 2,
          results: row.poll.state === "closed" ? toResults(row, room) : null,
        },
      });
    }
    return news;
  }

  /**
   * In order, without making the caller wait: a message is a hint, the truth is
   * the read, so a failure is logged and nothing else.
   */
  publish(news: readonly PollNews[]): void {
    if (news.length === 0 || !this.channel.enabled) return;
    this.live.watchClosings();
    void this.send(news);
  }

  private async send(news: readonly PollNews[]): Promise<void> {
    for (const { eventId, message } of news)
      try {
        await this.channel.publishPollState(eventId, {
          type: "poll-state",
          serverNow: new Date().toISOString(),
          ...message,
        });
      } catch (err) {
        this.logger.warn(
          `poll-state version ${message.version} not sent to the room of event ${eventId}: ${String(err)}`,
        );
      }
  }
}
