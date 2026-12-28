import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import {
  auditLedger,
  type AuditSource,
  type DrizzleHandle,
  type EventPoll,
  eventPollOptions,
  eventPolls,
  events,
  eventPollVoteOptions,
  eventPollVotes,
  withSystemAuditSource,
} from "@ds/db";
import type { EventPollClosedBy, EventPollKind } from "@ds/schemas";
import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  lte,
  ne,
  sql,
} from "drizzle-orm";
import type { AuditedTransaction } from "../audit/audit-context.tx.js";
import { DRIZZLE_DB } from "../database/database.tokens.js";

type Db = DrizzleHandle["db"];
type Tx = AuditedTransaction;

/** Who a closing by the deadline is recorded to (052 EARS-13). */
export const POLL_DEADLINE_SOURCE =
  "system:event-poll-deadline" satisfies AuditSource;

export type PollAuditType =
  | "event_poll.created"
  | "event_poll.updated"
  | "event_poll.deleted"
  | "event_poll.opened"
  | "event_poll.closed";

export type PollEvent = Pick<
  typeof events.$inferSelect,
  "id" | "state" | "origin"
>;

export interface PollWithResults {
  poll: EventPoll;
  options: { id: string; label: string; votes: number }[];
  voters: number;
}

/** A poll that was opened or closed. */
export interface PollRef {
  id: string;
  eventId: string;
}

/** What the answers and messages to a room share, as of one statement. */
export interface RoomState {
  /** Openings and closings of all polls of the event (052-design «The version»). */
  version: number;
  /** 006 EARS-19 — the event shows its viewers how many people take part. */
  showVoters: boolean;
  asOf: Date;
}

export interface NewVote {
  pollId: string;
  userId: string;
  receivedAt: Date;
  optionIds: readonly string[];
}

export interface PollContent {
  question: string;
  kind: EventPollKind;
  options: readonly string[];
}

const ACTIVE_POLL = eq(eventPolls.recordStatus, "active");
const ACTIVE_OPTION = eq(eventPollOptions.recordStatus, "active");

/**
 * Reads the `events` table itself, as `room` does: the dependency points
 * events → event-polls and never back.
 */
@Injectable()
export class EventPollsRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: Db) {}

  async findEvent(id: string): Promise<PollEvent | null> {
    const [row] = await this.eventQuery(this.db, id);
    return row ?? null;
  }

  /**
   * `NO KEY UPDATE` conflicts with the state change of the event and lets
   * heartbeats and registrations insert rows that reference it.
   */
  async lockEvent(tx: Tx, id: string): Promise<PollEvent | null> {
    const [row] = await this.eventQuery(tx, id).for("no key update");
    return row ?? null;
  }

  private eventQuery(exec: Db | Tx, id: string) {
    return exec
      .select({ id: events.id, state: events.state, origin: events.origin })
      .from(events)
      .where(and(eq(events.id, id), eq(events.recordStatus, "active")));
  }

  async lockPoll(
    tx: Tx,
    eventId: string,
    pollId: string,
    strength: "no key update" | "share" = "no key update",
  ): Promise<EventPoll | null> {
    const [row] = await tx
      .select()
      .from(eventPolls)
      .where(
        and(
          eq(eventPolls.id, pollId),
          eq(eventPolls.eventId, eventId),
          ACTIVE_POLL,
        ),
      )
      .for(strength);
    return row ?? null;
  }

  async findOtherOpen(
    tx: Tx,
    eventId: string,
    pollId: string,
  ): Promise<{ id: string; question: string } | null> {
    const [row] = await tx
      .select({ id: eventPolls.id, question: eventPolls.question })
      .from(eventPolls)
      .where(
        and(
          eq(eventPolls.eventId, eventId),
          eq(eventPolls.state, "open"),
          ne(eventPolls.id, pollId),
        ),
      );
    return row ?? null;
  }

  /** The active polls in the order of creation, with their counted votes. */
  async list(
    eventId: string,
    exec: Db | Tx = this.db,
    pollId?: string,
  ): Promise<PollWithResults[]> {
    const polls = await exec
      .select()
      .from(eventPolls)
      .where(
        and(
          eq(eventPolls.eventId, eventId),
          ACTIVE_POLL,
          pollId ? eq(eventPolls.id, pollId) : undefined,
        ),
      )
      .orderBy(asc(eventPolls.createdAt), asc(eventPolls.id));
    return this.withResults(exec, polls);
  }

  /** The poll a viewer is shown: the open one, else the one closed last. */
  async shown(
    exec: Db | Tx,
    eventId: string,
    pollId?: string,
  ): Promise<PollWithResults | null> {
    const polls = await exec
      .select()
      .from(eventPolls)
      .where(
        and(
          eq(eventPolls.eventId, eventId),
          ACTIVE_POLL,
          ne(eventPolls.state, "draft"),
          pollId ? eq(eventPolls.id, pollId) : undefined,
        ),
      )
      .orderBy(
        desc(eq(eventPolls.state, "open")),
        desc(eventPolls.closedAt),
        desc(eventPolls.openedAt),
      )
      .limit(1);
    const [row] = await this.withResults(exec, polls);
    return row ?? null;
  }

  private async withResults(
    exec: Db | Tx,
    polls: EventPoll[],
  ): Promise<PollWithResults[]> {
    if (polls.length === 0) return [];
    const ids = polls.map((p) => p.id);
    const options = await exec
      .select({
        id: eventPollOptions.id,
        pollId: eventPollOptions.pollId,
        label: eventPollOptions.label,
      })
      .from(eventPollOptions)
      .where(and(inArray(eventPollOptions.pollId, ids), ACTIVE_OPTION))
      .orderBy(asc(eventPollOptions.position));
    const counts = await this.count(exec, ids);
    return polls.map((poll) => ({
      poll,
      options: options
        .filter((o) => o.pollId === poll.id)
        .map(({ id, label }) => ({ id, label, votes: counts.get(id) ?? 0 })),
      voters: counts.get(poll.id) ?? 0,
    }));
  }

  async roomState(exec: Db | Tx, eventId: string): Promise<RoomState | null> {
    const [row] = await exec
      .select({
        version: sql<number>`coalesce(sum(${eventPolls.transitions}), 0)::int`,
        showVoters: events.showPresenceCount,
        asOf: sql`statement_timestamp()`.mapWith(events.createdAt),
      })
      .from(events)
      .leftJoin(eventPolls, eq(eventPolls.eventId, events.id))
      .where(eq(events.id, eventId))
      .groupBy(events.id);
    return row ?? null;
  }

  /**
   * What a heartbeat needs of the polls (052 EARS-10), in one statement: the
   * version, and whether an open poll has passed its deadline.
   */
  async beatState(
    eventId: string,
    now: Date,
  ): Promise<{ version: number; expired: boolean }> {
    const [row] = await this.db
      .select({
        version: sql<number>`coalesce(sum(${eventPolls.transitions}), 0)::int`,
        expired: sql<boolean>`coalesce(bool_or(${and(
          eq(eventPolls.state, "open"),
          lte(eventPolls.closesAt, now),
        )}), false)`,
      })
      .from(eventPolls)
      .where(eq(eventPolls.eventId, eventId));
    return row!;
  }

  /** The options an account chose, in the order of the options. */
  async findVote(
    exec: Db | Tx,
    pollId: string,
    userId: string,
  ): Promise<string[] | null> {
    const rows = await exec
      .select({ optionId: eventPollOptions.id })
      .from(eventPollVotes)
      .innerJoin(
        eventPollVoteOptions,
        eq(eventPollVoteOptions.voteId, eventPollVotes.id),
      )
      .innerJoin(
        eventPollOptions,
        eq(eventPollOptions.id, eventPollVoteOptions.optionId),
      )
      .where(
        and(
          eq(eventPollVotes.pollId, pollId),
          eq(eventPollVotes.userId, userId),
        ),
      )
      .orderBy(asc(eventPollOptions.position));
    return rows.length > 0 ? rows.map((r) => r.optionId) : null;
  }

  async optionIds(tx: Tx, pollId: string): Promise<string[]> {
    const rows = await tx
      .select({ id: eventPollOptions.id })
      .from(eventPollOptions)
      .where(and(eq(eventPollOptions.pollId, pollId), ACTIVE_OPTION));
    return rows.map((r) => r.id);
  }

  /** False when the account has a vote in the poll already (052 EARS-6). */
  async insertVote(tx: Tx, { optionIds, ...vote }: NewVote): Promise<boolean> {
    const [stored] = await tx
      .insert(eventPollVotes)
      .values(vote)
      .onConflictDoNothing({
        target: [eventPollVotes.pollId, eventPollVotes.userId],
      })
      .returning({ id: eventPollVotes.id });
    if (!stored) return false;
    await tx.insert(eventPollVoteOptions).values(
      optionIds.map((optionId) => ({
        voteId: stored.id,
        optionId,
        pollId: vote.pollId,
      })),
    );
    return true;
  }

  /**
   * Votes per option id and voters per poll id, from one statement: the percents
   * and the number of voters then come from the same votes.
   */
  private async count(
    exec: Db | Tx,
    pollIds: string[],
  ): Promise<Map<string, number>> {
    const rows = await exec
      .select({
        pollId: eventPollVotes.pollId,
        optionId: sql<string | null>`${eventPollVoteOptions.optionId}`,
        people: sql<number>`count(distinct ${eventPollVotes.id})::int`,
      })
      .from(eventPollVotes)
      .innerJoin(
        eventPollVoteOptions,
        eq(eventPollVoteOptions.voteId, eventPollVotes.id),
      )
      .where(inArray(eventPollVotes.pollId, pollIds))
      .groupBy(
        sql`grouping sets ((${eventPollVotes.pollId}), (${eventPollVotes.pollId}, ${eventPollVoteOptions.optionId}))`,
      );
    return new Map(rows.map((r) => [r.optionId ?? r.pollId, r.people]));
  }

  async insertDraft(
    tx: Tx,
    eventId: string,
    content: PollContent,
    createdAt?: Date,
  ): Promise<string> {
    const [row] = await tx
      .insert(eventPolls)
      .values({
        eventId,
        question: content.question,
        kind: content.kind,
        ...(createdAt ? { createdAt } : {}),
      })
      .returning({ id: eventPolls.id });
    const pollId = row!.id;
    await this.insertOptions(
      tx,
      pollId,
      content.options.map((label, position) => ({ label, position })),
    );
    return pollId;
  }

  async updateDraft(
    tx: Tx,
    pollId: string,
    set: { question: string; kind: EventPollKind },
  ): Promise<void> {
    await tx
      .update(eventPolls)
      .set({ ...set, updatedAt: new Date() })
      .where(eq(eventPolls.id, pollId));
  }

  /** Retire the options whose place has another text now, and add the new ones. */
  async replaceOptions(
    tx: Tx,
    pollId: string,
    current: readonly { id: string; label: string }[],
    next: readonly string[],
  ): Promise<void> {
    const gone = current.filter((o, i) => o.label !== next[i]);
    await this.retireOptions(
      tx,
      gone.map((o) => o.id),
    );
    await this.insertOptions(
      tx,
      pollId,
      next
        .map((label, position) => ({ label, position }))
        .filter(({ label, position }) => current[position]?.label !== label),
    );
  }

  private async insertOptions(
    tx: Tx,
    pollId: string,
    options: { label: string; position: number }[],
  ): Promise<void> {
    if (options.length === 0) return;
    await tx
      .insert(eventPollOptions)
      .values(options.map((o) => ({ pollId, ...o })));
  }

  private async retireOptions(tx: Tx, ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    await tx
      .update(eventPollOptions)
      .set({ recordStatus: "retired", deletedAt: new Date() })
      .where(inArray(eventPollOptions.id, ids));
  }

  async retireDraft(
    tx: Tx,
    pollId: string,
    options: readonly { id: string }[],
  ): Promise<void> {
    const now = new Date();
    await this.retireOptions(
      tx,
      options.map((o) => o.id),
    );
    await tx
      .update(eventPolls)
      .set({ recordStatus: "retired", deletedAt: now, updatedAt: now })
      .where(eq(eventPolls.id, pollId));
  }

  async open(
    tx: Tx,
    pollId: string,
    openedAt: Date,
    closesAt: Date | null,
  ): Promise<void> {
    await tx
      .update(eventPolls)
      .set({
        state: "open",
        openedAt,
        closesAt,
        closedAt: null,
        closedBy: null,
        transitions: sql`${eventPolls.transitions} + 1`,
        updatedAt: openedAt,
      })
      .where(eq(eventPolls.id, pollId));
  }

  /** Close the open poll of an event, or one poll if it is open; what closed. */
  async close(
    tx: Tx,
    target: { eventId: string } | { pollId: string },
    by: Exclude<EventPollClosedBy, "deadline">,
    at: Date,
    actor: string | null,
  ): Promise<PollRef[]> {
    const closed = await tx
      .update(eventPolls)
      .set({
        state: "closed",
        closedAt: at,
        closedBy: by,
        transitions: sql`${eventPolls.transitions} + 1`,
        updatedAt: at,
      })
      .where(and(eq(eventPolls.state, "open"), targetOf(target)))
      .returning({ id: eventPolls.id, eventId: eventPolls.eventId });
    for (const poll of closed)
      await this.audit(tx, "event_poll.closed", poll, actor, { cause: by });
    return closed;
  }

  /**
   * Record the passed deadline of an open poll. The condition admits one winner,
   * so a deadline met by several requests at once is recorded and told to the
   * room once (052-design «The deadline»). Returns what this call settled.
   */
  async settleExpired(
    tx: Tx,
    target: { eventId: string } | { pollId: string },
    now: Date,
  ): Promise<PollRef[]> {
    return withSystemAuditSource(tx, POLL_DEADLINE_SOURCE, async (inner) => {
      const settled = await inner
        .update(eventPolls)
        .set({
          state: "closed",
          closedAt: sql`${eventPolls.closesAt}`,
          closedBy: "deadline",
          transitions: sql`${eventPolls.transitions} + 1`,
          updatedAt: now,
        })
        .where(
          and(
            eq(eventPolls.state, "open"),
            lte(eventPolls.closesAt, now),
            targetOf(target),
          ),
        )
        .returning({ id: eventPolls.id, eventId: eventPolls.eventId });
      for (const poll of settled)
        await this.audit(inner, "event_poll.closed", poll, null, {
          cause: "deadline",
          source: POLL_DEADLINE_SOURCE,
        });
      return settled;
    });
  }

  /** The open polls with a deadline, past ones included. */
  async openDeadlines(
    pollId?: string,
  ): Promise<{ pollId: string; closesAt: Date }[]> {
    const rows = await this.db
      .select({ pollId: eventPolls.id, closesAt: eventPolls.closesAt })
      .from(eventPolls)
      .where(
        and(
          eq(eventPolls.state, "open"),
          isNotNull(eventPolls.closesAt),
          pollId ? eq(eventPolls.id, pollId) : undefined,
        ),
      );
    return rows.map((r) => ({ pollId: r.pollId, closesAt: r.closesAt! }));
  }

  /**
   * 052 EARS-9 — every open poll, past its deadline or not, with the setting of
   * its event. Served by the partial index on open polls, so it costs next to
   * nothing while there is none.
   */
  openPolls(): Promise<
    (PollRef & { closesAt: Date | null; showVoters: boolean })[]
  > {
    return this.db
      .select({
        id: eventPolls.id,
        eventId: eventPolls.eventId,
        closesAt: eventPolls.closesAt,
        showVoters: events.showPresenceCount,
      })
      .from(eventPolls)
      .innerJoin(events, eq(events.id, eventPolls.eventId))
      .where(eq(eventPolls.state, "open"));
  }

  /**
   * 052 EARS-9 — the closings recorded after `after` and not later than `until`,
   * in live events that hide their number of participants. By `updated_at`: the
   * `closed_at` of a passed deadline is that deadline, not the moment it was
   * settled, and nothing else writes to a closed poll.
   */
  closedInHiddenEvents(
    after: Date,
    until: Date,
  ): Promise<(PollRef & { transitions: number })[]> {
    return this.db
      .select({
        id: eventPolls.id,
        eventId: eventPolls.eventId,
        transitions: eventPolls.transitions,
      })
      .from(eventPolls)
      .innerJoin(events, eq(events.id, eventPolls.eventId))
      .where(
        and(
          eq(eventPolls.state, "closed"),
          gt(eventPolls.updatedAt, after),
          lte(eventPolls.updatedAt, until),
          eq(events.state, "live"),
          eq(events.showPresenceCount, false),
        ),
      );
  }

  async audit(
    tx: Tx,
    eventType: PollAuditType,
    poll: { id: string; eventId: string },
    actor: string | null,
    extra: Record<string, string> = {},
  ): Promise<void> {
    await tx.insert(auditLedger).values({
      eventId: randomUUID(),
      eventType,
      subjectId: actor,
      metadata: { ...extra, aggregateId: poll.id, eventId: poll.eventId },
    });
  }
}

const targetOf = (target: { eventId: string } | { pollId: string }) =>
  "eventId" in target
    ? eq(eventPolls.eventId, target.eventId)
    : eq(eventPolls.id, target.pollId);
