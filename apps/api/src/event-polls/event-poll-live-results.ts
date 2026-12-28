import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
} from "@nestjs/common";
import type { DrizzleHandle } from "@ds/db";
import { DRIZZLE_DB } from "../database/database.tokens.js";
import {
  CentrifugoChatGateway,
  POLL_RESULTS_TIMEOUT_MS,
} from "../room-channel/chat.gateway.js";
import { toResults } from "./event-poll-views.js";
import { EventPollsRepository } from "./event-polls.repository.js";

/** 052 EARS-9: at most one `poll-results` a second per event. */
const PAUSE_MS = 1_000;

/** 052 EARS-9: the rhythm where the event hides its number of participants. */
const BEAT_MS = 5_000;
/** A beat not over by then is given up, in time for the second one after it. */
const BEAT_LIMIT_MS = 2 * BEAT_MS - 1_000;
/** The latest start of a publication that surely ends within its beat. */
const LAST_SEND_MS = BEAT_LIMIT_MS - POLL_RESULTS_TIMEOUT_MS;
/** How long after a closing the beat still sends the message that follows it. */
const CLOSING_MS = 60_000;

/** An event whose last message went out less than {@link PAUSE_MS} ago, or is on its way. */
interface Room {
  /** The polls with votes no message has counted yet. */
  waiting: Set<string>;
  timer?: NodeJS.Timeout;
}

/**
 * 052 EARS-9 — sends the results of a poll to the room (052-design «Publishing
 * results»), in one of two ways by the event's setting at each message:
 *
 * - the number of participants is shown: after votes came in, at once after a
 *   pause, otherwise when the second is over, so the last vote of a series is
 *   always counted. The waiting is in memory;
 * - it is hidden: on a beat of the process that never looks at votes, so that
 *   neither the count nor the times of the messages tell of them.
 *
 * Only the HTTP server entry starts the beat (`listenApiServer`), as it does
 * `EventPollDeadlines`.
 */
@Injectable()
export class EventPollLiveResults implements OnModuleDestroy {
  private readonly logger = new Logger(EventPollLiveResults.name);
  private readonly rooms = new Map<string, Room>();
  private stopped = false;
  private timer?: NodeJS.Timeout;
  private beating = false;
  /** Until then a closing may be waiting for its message. */
  private closingsUntil = 0;
  /** The closings of the last {@link CLOSING_MS} that have had their message. */
  private readonly followed = new Set<string>();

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

  /** Start the beat; at once, so that a restart costs the rooms no message. */
  start(): void {
    if (this.stopped || this.timer || !this.channel.enabled) return;
    // Another process may have closed a poll and stopped before its message.
    this.watchClosings();
    this.timer = setInterval(() => void this.beat(), BEAT_MS);
    this.timer.unref();
    void this.beat();
  }

  /**
   * A closing may be coming or has come. The beat looks for closings only for a
   * while after this: no index serves that read.
   */
  watchClosings(): void {
    this.closingsUntil = Date.now() + CLOSING_MS;
  }

  onModuleDestroy(): void {
    this.stopped = true;
    clearInterval(this.timer);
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
    await this.publish(eventId, pollId, "shown");
    if (this.stopped) return;
    room.timer = setTimeout(() => void this.next(eventId, room), PAUSE_MS);
    room.timer.unref();
  }

  /**
   * One beat at a time. A link that died in silence never answers, and must not
   * silence every room with it: such a beat is given up, and what is left of it
   * starts no publication beside a later beat.
   */
  private async beat(): Promise<void> {
    if (this.beating) return;
    this.beating = true;
    const startedAt = performance.now();
    const mayStillSend = () => performance.now() - startedAt <= LAST_SEND_MS;
    let limit: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        this.sendBeat(mayStillSend),
        new Promise((_, reject) => {
          limit = setTimeout(
            () => reject(new Error(`given up after ${BEAT_LIMIT_MS} ms`)),
            BEAT_LIMIT_MS,
          );
          limit.unref();
        }),
      ]);
    } catch (err) {
      this.logger.warn(`a beat of poll results failed: ${String(err)}`);
    } finally {
      clearTimeout(limit);
      this.beating = false;
    }
  }

  private async sendBeat(mayStillSend: () => boolean): Promise<void> {
    const open = await this.repo.openPolls();
    if (open.length > 0) this.watchClosings();
    const now = new Date();
    // Side by side: a room whose message hangs holds back no other. The beat ends
    // with the last of them, also when one part fails, so no other starts beside it.
    const parts = await Promise.allSettled([
      ...open
        // Past its deadline it is closed, and its closing is settled elsewhere.
        .filter(
          ({ closesAt, showVoters }) =>
            !showVoters && (closesAt === null || closesAt > now),
        )
        .map(({ id, eventId }) =>
          this.publish(eventId, id, "hidden", mayStillSend),
        ),
      now.getTime() < this.closingsUntil &&
        this.followClosings(now, mayStillSend),
    ]);
    for (const part of parts) if (part.status === "rejected") throw part.reason;
  }

  /**
   * One message after each closing, a late vote or not. A whole beat after it, so
   * that a vote that came in time and is still being stored gets into it.
   */
  private async followClosings(
    now: Date,
    mayStillSend: () => boolean,
  ): Promise<void> {
    const closings = await this.repo.closedInHiddenEvents(
      new Date(now.getTime() - CLOSING_MS),
      new Date(now.getTime() - BEAT_MS),
    );
    if (!mayStillSend()) return;
    const due = new Map(
      closings.map((poll) => [`${poll.id}:${poll.transitions}`, poll]),
    );
    for (const closing of this.followed)
      if (!due.delete(closing)) this.followed.delete(closing);
    await Promise.all(
      [...due].map(async ([closing, { id, eventId }]) => {
        if (await this.publish(eventId, id, "hidden", mayStillSend))
          this.followed.add(closing);
      }),
    );
  }

  /**
   * Send the results if the event still has the setting they are sent for. False
   * when they could not be sent, which is logged.
   */
  private async publish(
    eventId: string,
    pollId: string,
    whereNumberIs: "shown" | "hidden",
    mayStillSend = () => true,
  ): Promise<boolean> {
    if (this.stopped) return false;
    try {
      const results = await this.db.transaction(
        async (tx) => {
          // The first statement: its time is the time of the snapshot.
          const room = await this.repo.roomState(tx, eventId);
          if (!room) throw new Error("not found");
          if (room.showVoters !== (whereNumberIs === "shown")) return null;
          const row = await this.repo.shown(tx, eventId, pollId);
          if (!row) throw new Error("not found");
          return toResults(row, room);
        },
        { isolationLevel: "repeatable read", accessMode: "read only" },
      );
      if (results) {
        if (!mayStillSend()) throw new Error("counted too late for its beat");
        await this.channel.publishPollResults(eventId, {
          type: "poll-results",
          pollId,
          results,
        });
      }
      return true;
    } catch (err) {
      this.logger.warn(
        `poll-results of poll ${pollId} not sent to the room of event ${eventId}: ${String(err)}`,
      );
      return false;
    }
  }
}
