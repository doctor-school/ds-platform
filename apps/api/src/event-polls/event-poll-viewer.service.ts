import { Inject, Injectable, Logger } from "@nestjs/common";
import type { DrizzleHandle, EventPoll } from "@ds/db";
import type { CurrentEventPoll, EventPollVoteAck } from "@ds/schemas";
import type { AuditedTransaction } from "../audit/audit-context.tx.js";
import { DRIZZLE_DB } from "../database/database.tokens.js";
import { EventPollCommands, type PollCommand } from "./event-poll-commands.js";
import { EventPollDeadlines } from "./event-poll-deadlines.js";
import { EventPollLiveResults } from "./event-poll-live-results.js";
import {
  EventPollNotFoundError,
  EventPollVoteRefusedError,
} from "./event-polls.errors.js";
import {
  EventPollsRepository,
  type PollWithResults,
  type RoomState,
} from "./event-polls.repository.js";
import { isExpired, toResults, toView } from "./event-poll-views.js";

export interface CastVote {
  eventId: string;
  pollId: string;
  userId: string;
  optionIds: readonly string[];
  /** When the whole request had arrived (052-design «What counts as in time»). */
  receivedAt: Date;
}

interface Snapshot {
  room: RoomState;
  row: PollWithResults | null;
  /** The options the viewer chose. */
  own: string[] | null;
}

/**
 * 052 EARS-5, EARS-6, EARS-8 — the poll of a viewer in the room. The room module
 * owns the endpoints and has admitted the caller.
 */
@Injectable()
export class EventPollViewerService {
  private readonly logger = new Logger(EventPollViewerService.name);

  constructor(
    @Inject(DRIZZLE_DB) private readonly db: DrizzleHandle["db"],
    @Inject(EventPollsRepository) private readonly repo: EventPollsRepository,
    @Inject(EventPollDeadlines) private readonly deadlines: EventPollDeadlines,
    @Inject(EventPollCommands) private readonly commands: EventPollCommands,
    @Inject(EventPollLiveResults) private readonly live: EventPollLiveResults,
  ) {}

  /** The open poll, otherwise the one closed last, otherwise none. */
  async current(eventId: string, userId: string): Promise<CurrentEventPoll> {
    let shown = await this.snapshot(eventId, userId);
    // After the snapshot: a read can wait for the database past the deadline.
    let now = new Date();
    if (shown.row && isExpired(shown.row.poll, now)) {
      // The answer does not depend on it: the poll below reads as closed.
      if (await this.settle(eventId, now, "a viewer's read")) {
        shown = await this.snapshot(eventId, userId);
        now = new Date();
      }
    }

    const { room, row, own } = shown;
    const expired = row !== null && isExpired(row.poll, now);
    const poll = row && toView(row, expired);
    return {
      version: room.version,
      serverNow: now.toISOString(),
      poll,
      ownVote: own && { optionIds: own },
      results:
        row && (own || poll?.state === "closed") ? toResults(row, room) : null,
    };
  }

  /**
   * 052 EARS-10 — the poll version for the heartbeat answer, `null` when it cannot
   * be read. Never rejects: a beat counts whatever happens to the polls.
   */
  async version(eventId: string): Promise<number | null> {
    try {
      const now = new Date();
      const { version, expired } = await this.repo.beatState(eventId, now);
      return expired && (await this.settle(eventId, now, "a heartbeat"))
        ? (await this.repo.beatState(eventId, now)).version
        : version;
    } catch (err) {
      this.logger.error(
        `poll version of event ${eventId} not read for a heartbeat: ${String(err)}`,
      );
      return null;
    }
  }

  /** Whether the expired poll of the event is settled; a failure is logged. */
  private settle(eventId: string, now: Date, by: string): Promise<boolean> {
    return this.deadlines.settle({ eventId }, now).then(
      () => true,
      (err: unknown) => {
        this.logger.error(
          `expired poll of event ${eventId} not settled by ${by}: ${String(err)}`,
        );
        return false;
      },
    );
  }

  /**
   * 052-design «A vote». The key keeps no answer, so a repeat reads the vote and
   * the results anew and never brings back a number hidden since.
   */
  async vote(vote: CastVote, command: PollCommand): Promise<EventPollVoteAck> {
    let counted = false;
    try {
      await this.commands.run(command, 200, async (tx) => {
        counted = await this.store(tx, vote);
        return null;
      });
    } catch (err) {
      if (
        err instanceof EventPollVoteRefusedError &&
        err.refusal.code === "already-voted"
      )
        throw new EventPollVoteRefusedError(
          "already-voted",
          await this.stored(vote),
        );
      throw err;
    }
    if (counted) this.live.voted(vote.eventId, vote.pollId);
    return this.stored(vote);
  }

  /** True when the vote is new; the same vote stored before changes nothing. */
  private async store(
    tx: AuditedTransaction,
    vote: CastVote,
  ): Promise<boolean> {
    const { eventId, pollId, userId, optionIds, receivedAt } = vote;
    // Conflicts with every change of the poll and not with other votes.
    const poll = await this.repo.lockPoll(tx, eventId, pollId, "share");
    if (!poll || poll.state === "draft")
      throw new EventPollNotFoundError("poll");

    // First of all, so that a repeat succeeds after the closing and after the
    // end of the broadcast.
    const own = await this.repo.findVote(tx, pollId, userId);
    if (own) {
      requireSame(own, optionIds);
      return false;
    }

    if (!isInTime(poll, receivedAt))
      throw new EventPollVoteRefusedError("poll-closed");
    const offered = await this.repo.optionIds(tx, pollId);
    if (!isChoiceOf(poll, offered, optionIds))
      throw new EventPollVoteRefusedError("invalid-choice");
    if (
      await this.repo.insertVote(tx, { pollId, userId, receivedAt, optionIds })
    )
      return true;
    // A parallel vote of the same account was stored first.
    const parallel = await this.repo.findVote(tx, pollId, userId);
    requireSame(parallel ?? [], optionIds);
    return false;
  }

  private async stored(vote: CastVote): Promise<EventPollVoteAck> {
    const { eventId, userId, pollId } = vote;
    const { room, row, own } = await this.snapshot(eventId, userId, pollId);
    if (!row || !own)
      throw new Error(`a vote in poll ${pollId} is not found after its answer`);
    return { ownVote: { optionIds: own }, results: toResults(row, room) };
  }

  /** Everything an answer is made of, as of one moment. */
  private snapshot(
    eventId: string,
    userId: string,
    pollId?: string,
  ): Promise<Snapshot> {
    return this.db.transaction(
      async (tx) => {
        // The first statement: its time is the time of the snapshot.
        const room = await this.repo.roomState(tx, eventId);
        if (!room) throw new EventPollNotFoundError("event");
        const row = await this.repo.shown(tx, eventId, pollId);
        const own = row && (await this.repo.findVote(tx, row.poll.id, userId));
        return { room, row, own };
      },
      { isolationLevel: "repeatable read", accessMode: "read only" },
    );
  }
}

/**
 * Against the deadline the arrival decides, though the poll may have been
 * settled meanwhile; against staff and the end of the event, who holds the row
 * first (052 EARS-6).
 */
const isInTime = (poll: EventPoll, receivedAt: Date): boolean =>
  (poll.state === "open" || poll.closedBy === "deadline") &&
  (poll.closesAt === null || receivedAt < poll.closesAt);

const isChoiceOf = (
  { kind }: EventPoll,
  offered: readonly string[],
  chosen: readonly string[],
): boolean =>
  chosen.length > 0 &&
  (kind === "multiple" || chosen.length === 1) &&
  new Set(chosen).size === chosen.length &&
  chosen.every((id) => offered.includes(id));

function requireSame(own: readonly string[], chosen: readonly string[]): void {
  if (own.length !== chosen.length || !own.every((id) => chosen.includes(id)))
    throw new EventPollVoteRefusedError("already-voted");
}
