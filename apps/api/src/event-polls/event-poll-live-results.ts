import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
} from "@nestjs/common";
import type { DrizzleHandle } from "@ds/db";
import { DRIZZLE_DB } from "../database/database.tokens.js";
import { CentrifugoChatGateway } from "../room-channel/chat.gateway.js";
import { toResults } from "./event-poll-views.js";
import { EventPollsRepository } from "./event-polls.repository.js";

/** 052 EARS-9: at most one `poll-results` a second per event. */
const PAUSE_MS = 1_000;

/** An event whose last message went out less than {@link PAUSE_MS} ago, or is on its way. */
interface Room {
  /** The polls with votes no message has counted yet. */
  waiting: Set<string>;
  timer?: NodeJS.Timeout;
}

/**
 * 052 EARS-9 — sends the new results to the room after votes came in: at once
 * after a pause, otherwise when the second is over, so the last vote of a series
 * is always counted. The state is in memory; what a restart loses, the next vote,
 * the closing or a read corrects (052-design «Publishing results»).
 */
@Injectable()
export class EventPollLiveResults implements OnModuleDestroy {
  private readonly logger = new Logger(EventPollLiveResults.name);
  private readonly rooms = new Map<string, Room>();
  private stopped = false;

  constructor(
    @Inject(DRIZZLE_DB) private readonly db: DrizzleHandle["db"],
    @Inject(EventPollsRepository) private readonly repo: EventPollsRepository,
    @Inject(CentrifugoChatGateway)
    private readonly channel: CentrifugoChatGateway,
  ) {}

  /** A vote was committed. Never throws and never makes the voter wait. */
  voted(eventId: string, pollId: string): void {
    if (this.stopped || !this.channel.enabled) return;
    const room = this.rooms.get(eventId);
    if (room) {
      room.waiting.add(pollId);
      return;
    }
    const opened: Room = { waiting: new Set([pollId]) };
    this.rooms.set(eventId, opened);
    void this.next(eventId, opened);
  }

  onModuleDestroy(): void {
    this.stopped = true;
    for (const { timer } of this.rooms.values()) clearTimeout(timer);
    this.rooms.clear();
  }

  private async next(eventId: string, room: Room): Promise<void> {
    const [pollId] = room.waiting;
    if (pollId === undefined) {
      this.rooms.delete(eventId);
      return;
    }
    // Before the count: a vote that comes during it waits for the next message.
    room.waiting.delete(pollId);
    try {
      await this.publish(eventId, pollId);
    } catch (err) {
      this.logger.warn(
        `poll-results of poll ${pollId} not sent to the room of event ${eventId}: ${String(err)}`,
      );
    }
    if (this.stopped) return;
    room.timer = setTimeout(() => void this.next(eventId, room), PAUSE_MS);
    room.timer.unref();
  }

  private async publish(eventId: string, pollId: string): Promise<void> {
    const results = await this.db.transaction(
      async (tx) => {
        // The first statement: its time is the time of the snapshot.
        const room = await this.repo.roomState(tx, eventId);
        const row = await this.repo.shown(tx, eventId, pollId);
        if (!room || !row) throw new Error("not found");
        return toResults(row, room);
      },
      { isolationLevel: "repeatable read", accessMode: "read only" },
    );
    await this.channel.publishPollResults(eventId, {
      type: "poll-results",
      pollId,
      results,
    });
  }
}
