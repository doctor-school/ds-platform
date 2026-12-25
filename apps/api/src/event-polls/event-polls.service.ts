import { Inject, Injectable, Logger } from "@nestjs/common";
import type {
  CreateEventPollRequest,
  EventPollAdmin,
  EventPollAdminList,
  EventPollDeleted,
  OpenEventPollRequest,
  UpdateEventPollRequest,
} from "@ds/schemas";
import type { AuditedTransaction } from "../audit/audit-context.tx.js";
import { EventPollCommands, type PollCommand } from "./event-poll-commands.js";
import { EventPollDeadlines } from "./event-poll-deadlines.js";
import { EventPollNews, type PollNews } from "./event-poll-news.js";
import { isExpired } from "./event-poll-views.js";
import {
  EventPollNotFoundError,
  EventPollRefusedError,
} from "./event-polls.errors.js";
import {
  EventPollsRepository,
  type PollEvent,
  type PollWithResults,
} from "./event-polls.repository.js";
import { ROOM_POLLS_ENABLED } from "./event-polls.tokens.js";
import { percentOfVoters } from "./poll-results.js";

type Tx = AuditedTransaction;

const PREPARABLE_STATES: readonly PollEvent["state"][] = [
  "draft",
  "published",
  "live",
];

/** 052 — staff prepare, run and read the polls of an event. */
@Injectable()
export class EventPollsService {
  private readonly logger = new Logger(EventPollsService.name);

  constructor(
    @Inject(EventPollsRepository) private readonly repo: EventPollsRepository,
    @Inject(EventPollDeadlines) private readonly deadlines: EventPollDeadlines,
    @Inject(EventPollCommands) private readonly commands: EventPollCommands,
    @Inject(EventPollNews) private readonly news: EventPollNews,
    @Inject(ROOM_POLLS_ENABLED) private readonly enabled: boolean,
  ) {}

  async list(eventId: string): Promise<EventPollAdminList> {
    if (!(await this.repo.findEvent(eventId)))
      throw new EventPollNotFoundError("event");
    const rows = await this.repo.list(eventId);
    const now = new Date();
    if (rows.some((r) => isExpired(r.poll, now)))
      // The answer does not depend on it: `toAdmin` shows an expired poll as
      // closed, and the timer or the next read settles the row.
      await this.deadlines.settle({ eventId }, now).catch((err: unknown) => {
        this.logger.error(
          `expired polls of event ${eventId} not settled by a read: ${String(err)}`,
        );
      });
    return {
      enabled: this.enabled,
      serverNow: now.toISOString(),
      polls: rows.map((r) => toAdmin(r, now)),
    };
  }

  create(
    eventId: string,
    body: CreateEventPollRequest,
    command: PollCommand,
  ): Promise<EventPollAdmin> {
    return this.commands.run(command, 201, async (tx) => {
      await this.lockPreparableEvent(tx, eventId);
      const id = await this.repo.insertDraft(tx, eventId, body);
      await this.repo.audit(
        tx,
        "event_poll.created",
        { id, eventId },
        command.actor,
      );
      return this.view(tx, eventId, id);
    });
  }

  update(
    eventId: string,
    pollId: string,
    body: UpdateEventPollRequest,
    command: PollCommand,
  ): Promise<EventPollAdmin> {
    return this.commands.run(command, 200, async (tx) => {
      const { poll, options } = await this.lockDraft(tx, eventId, pollId);
      const question = body.question ?? poll.question;
      const kind = body.kind ?? poll.kind;
      const labels = body.options ?? options.map((o) => o.label);
      const sameOptions =
        labels.length === options.length &&
        options.every((o, i) => o.label === labels[i]);
      if (question !== poll.question || kind !== poll.kind || !sameOptions) {
        if (!sameOptions)
          await this.repo.replaceOptions(tx, pollId, options, labels);
        await this.repo.updateDraft(tx, pollId, { question, kind });
        await this.repo.audit(tx, "event_poll.updated", poll, command.actor);
      }
      return this.view(tx, eventId, pollId);
    });
  }

  delete(
    eventId: string,
    pollId: string,
    command: PollCommand,
  ): Promise<EventPollDeleted> {
    return this.commands.run(command, 200, async (tx) => {
      const { poll, options } = await this.lockDraft(tx, eventId, pollId);
      await this.repo.retireDraft(tx, pollId, options);
      await this.repo.audit(tx, "event_poll.deleted", poll, command.actor);
      return { id: pollId };
    });
  }

  async open(
    eventId: string,
    pollId: string,
    { durationMinutes }: OpenEventPollRequest,
    command: PollCommand,
  ): Promise<EventPollAdmin> {
    if (!this.enabled) throw new EventPollRefusedError("polls-disabled");
    const news: PollNews[] = [];
    const opened = await this.commands.run(command, 200, async (tx) => {
      const event = await this.repo.lockEvent(tx, eventId);
      if (!event) throw new EventPollNotFoundError("event");
      // Read after the lock: an opening that waited for it starts now.
      const now = new Date();
      const settled = await this.repo.settleExpired(tx, { eventId }, now);
      news.push(...(await this.news.describe(tx, settled)));
      const poll = await this.repo.lockPoll(tx, eventId, pollId);
      if (!poll) throw new EventPollNotFoundError("poll");
      if (event.state !== "live")
        throw new EventPollRefusedError("event-not-live");
      if (poll.state !== "open") {
        const other = await this.repo.findOtherOpen(tx, eventId, pollId);
        if (other) throw new EventPollRefusedError("another-poll-open", other);
        await this.repo.open(
          tx,
          pollId,
          now,
          durationMinutes === null
            ? null
            : new Date(now.getTime() + durationMinutes * 60_000),
        );
        await this.repo.audit(tx, "event_poll.opened", poll, command.actor);
        news.push(...(await this.news.describe(tx, [poll])));
      }
      return this.view(tx, eventId, pollId);
    });
    if (opened.closesAt !== null)
      this.deadlines.arm(pollId, new Date(opened.closesAt));
    this.news.publish(news);
    return opened;
  }

  async close(
    eventId: string,
    pollId: string,
    command: PollCommand,
  ): Promise<EventPollAdmin> {
    let news: PollNews[] = [];
    const closed = await this.commands.run(command, 200, async (tx) => {
      const poll = await this.repo.lockPoll(tx, eventId, pollId);
      if (!poll) throw new EventPollNotFoundError("poll");
      if (poll.state === "draft")
        throw new EventPollRefusedError("poll-not-open");
      const now = new Date();
      const changed = isExpired(poll, now)
        ? await this.repo.settleExpired(tx, { pollId }, now)
        : await this.repo.close(tx, { pollId }, "staff", now, command.actor);
      news = await this.news.describe(tx, changed);
      return this.view(tx, eventId, pollId);
    });
    this.news.publish(news);
    return closed;
  }

  /**
   * 052 EARS-4 — run inside the transaction that ends the event, after its row
   * was changed: an opening takes the same row first, so the two cannot
   * deadlock and no poll opens in a room that is closing. Returns what tells the
   * room, to be called once that transaction has committed.
   */
  async closeAtEventEnd(
    tx: Tx,
    eventId: string,
    actor: string | null,
  ): Promise<() => void> {
    const now = new Date();
    const changed = [
      ...(await this.repo.settleExpired(tx, { eventId }, now)),
      ...(await this.repo.close(tx, { eventId }, "event_end", now, actor)),
    ];
    const news = await this.news.describe(tx, changed);
    return () => this.news.publish(news);
  }

  /** 052 EARS-1 — the polls of a copied event, inside the copy's transaction. */
  async copyToEvent(
    tx: Tx,
    sourceEventId: string,
    eventId: string,
    actor: string | null,
  ): Promise<void> {
    const copiedAt = Date.now();
    const source = await this.repo.list(sourceEventId, tx);
    for (const [i, { poll, options }] of source.entries()) {
      const id = await this.repo.insertDraft(
        tx,
        eventId,
        {
          question: poll.question,
          kind: poll.kind,
          options: options.map((o) => o.label),
        },
        // The order of polls is the order of creation, and the default is one
        // instant for the whole transaction.
        new Date(copiedAt + i),
      );
      await this.repo.audit(tx, "event_poll.created", { id, eventId }, actor, {
        sourcePollId: poll.id,
      });
    }
  }

  private async lockPreparableEvent(tx: Tx, eventId: string): Promise<void> {
    const event = await this.repo.lockEvent(tx, eventId);
    if (!event) throw new EventPollNotFoundError("event");
    if (event.origin !== "platform" || !PREPARABLE_STATES.includes(event.state))
      throw new EventPollRefusedError("event-not-editable");
  }

  private async lockDraft(
    tx: Tx,
    eventId: string,
    pollId: string,
  ): Promise<PollWithResults> {
    await this.lockPreparableEvent(tx, eventId);
    const poll = await this.repo.lockPoll(tx, eventId, pollId);
    if (!poll) throw new EventPollNotFoundError("poll");
    if (poll.state !== "draft")
      throw new EventPollRefusedError("poll-not-draft");
    const [row] = await this.repo.list(eventId, tx, pollId);
    return row!;
  }

  private async view(
    tx: Tx,
    eventId: string,
    pollId: string,
  ): Promise<EventPollAdmin> {
    const [row] = await this.repo.list(eventId, tx, pollId);
    return toAdmin(row!, new Date());
  }
}

/** An expired poll reads as closed whether or not its row was settled yet. */
function toAdmin(
  { poll, options, voters }: PollWithResults,
  now: Date,
): EventPollAdmin {
  const expired = isExpired(poll, now);
  const opened = poll.state !== "draft";
  const closedAt = expired ? poll.closesAt : poll.closedAt;
  return {
    id: poll.id,
    question: poll.question,
    kind: poll.kind,
    state: expired ? "closed" : poll.state,
    options: options.map((o) => ({
      id: o.id,
      label: o.label,
      votes: opened ? o.votes : null,
      percent: opened ? percentOfVoters(o.votes, voters) : null,
    })),
    voters: opened ? voters : null,
    openedAt: poll.openedAt?.toISOString() ?? null,
    closesAt: poll.closesAt?.toISOString() ?? null,
    closedAt: closedAt?.toISOString() ?? null,
    closedBy: expired ? "deadline" : poll.closedBy,
  };
}
