import { setTimeout as sleep } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import { Logger } from "@nestjs/common";
import {
  type CurrentEventPoll,
  CurrentEventPollSchema,
  type EventPollAdmin,
  EventPollAdminListSchema,
  EventPollAdminSchema,
  type EventPollResults,
  type EventPollVoteAck,
  EventPollVoteAckSchema,
  EventPollVoteRefusalSchema,
  PresenceHeartbeatAckSchema,
} from "@ds/schemas";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { GENERIC_THROTTLED } from "../../src/auth/rate-limit/index.js";
import { SessionService } from "../../src/auth/session/session.service.js";
import { DRIZZLE_DB } from "../../src/database/database.tokens.js";
import { EventPollDeadlines } from "../../src/event-polls/event-poll-deadlines.js";
import { EventPollLiveResults } from "../../src/event-polls/event-poll-live-results.js";
import { EventPollsRepository } from "../../src/event-polls/event-polls.repository.js";
import { AttendanceFactsProducer } from "../../src/room/attendance-facts.producer.js";
import { CentrifugoChatGateway } from "../../src/room-channel/chat.gateway.js";
import {
  type Answer,
  RoomPollsHarness,
  type Viewer,
} from "../setup/room-polls-harness.js";

/**
 * 052 V-3, V-4 and the viewer's part of V-5: the poll as the room reads it, the
 * vote, the messages to the room and the version in the heartbeat, against the real database and with a stand-in
 * for Centrifugo's HTTP API.
 */
describe.skipIf(!process.env.DATABASE_URL)(
  "052 polls in the room (e2e)",
  () => {
    const h = new RoomPollsHarness();
    let anna: Viewer;
    let boris: Viewer;
    let clara: Viewer;

    beforeAll(async () => {
      await h.boot();
      [anna, boris, clara] = [
        await h.viewer(),
        await h.viewer(),
        await h.viewer(),
      ];
    }, 90_000);

    afterEach(async () => {
      vi.restoreAllMocks();
      await h.clean();
    });

    afterAll(() => h.close());

    const room = (opts?: { showCount?: boolean }) =>
      h.event([anna, boris, clara], opts);

    async function read(
      eventId: string,
      viewer = anna,
    ): Promise<CurrentEventPoll> {
      const res = await h.read(eventId, viewer);
      expect(res.statusCode, res.body).toBe(200);
      return CurrentEventPollSchema.strict().parse(res.json());
    }

    type Reply = Pick<Answer, "statusCode" | "body" | "json">;

    function accepted(res: Reply): EventPollVoteAck {
      expect(res.statusCode, res.body).toBe(200);
      return EventPollVoteAckSchema.strict().parse(res.json());
    }

    function refused(res: Reply, status: number, code: string) {
      expect(res.statusCode, res.body).toBe(status);
      const refusal = EventPollVoteRefusalSchema.strict().parse(res.json());
      expect(refusal.code).toBe(code);
      return refusal;
    }

    const option = (poll: EventPollAdmin, i: number) => poll.options[i]!.id;
    /** What the poll's options show, in their order. */
    const percents = (p: { percents: { percent: number }[] } | null) =>
      p?.percents.map((o) => o.percent);

    async function votes(
      pollId: string,
    ): Promise<{ user_id: string; option_id: string; received_at: Date }[]> {
      const { rows } = await h.pool.query<{
        user_id: string;
        option_id: string;
        received_at: Date;
      }>(
        `SELECT v.user_id, o.option_id, v.received_at FROM event_poll_votes v
         LEFT JOIN event_poll_vote_options o ON o.vote_id = v.id
        WHERE v.poll_id = $1`,
        [pollId],
      );
      return rows;
    }

    const sent = (n: number) =>
      vi.waitFor(() => expect(h.publications).toHaveLength(n));
    /** Let a message that should not exist show itself. */
    const settled = () => sleep(50);

    describe("the current poll", () => {
      it("052 EARS-5: a viewer reads the open poll whenever they enter, then the one closed last, until the next one opens", async () => {
        const eventId = await room();
        const none = await read(eventId);
        expect(none).toEqual({
          version: 0,
          serverNow: expect.any(String) as string,
          poll: null,
          ownVote: null,
          results: null,
        });

        const first = await h.draft(eventId, { question: "Первый?" });
        expect((await read(eventId)).poll).toBeNull();
        const opened = await h.open(eventId, first.id, 3);
        const open = await read(eventId);
        expect(open).toMatchObject({
          version: 1,
          ownVote: null,
          results: null,
        });
        expect(open.poll).toEqual({
          id: first.id,
          question: "Первый?",
          kind: "single",
          state: "open",
          options: first.options.map(({ id, label }) => ({ id, label })),
          openedAt: opened.openedAt,
          closesAt: opened.closesAt,
          closedAt: null,
          closedBy: null,
        });
        expect(Math.abs(Date.parse(open.serverNow) - Date.now())).toBeLessThan(
          5_000,
        );

        await h.closePoll(eventId, first.id);
        const second = await h.draft(eventId, { question: "Второй?" });
        const closed = await read(eventId);
        expect(closed.version).toBe(2);
        expect(closed.poll).toMatchObject({ id: first.id, state: "closed" });
        expect(closed.poll!.closedAt).not.toBeNull();
        expect(closed.results).toEqual({
          asOf: expect.any(String) as string,
          percents: [],
          voters: 0,
        });

        await h.open(eventId, second.id);
        expect((await read(eventId)).poll!.id).toBe(second.id);
        await h.closePoll(eventId, second.id);
        const last = await read(eventId);
        expect(last).toMatchObject({ version: 4, poll: { id: second.id } });
      });

      it("052 EARS-5: a poll past its deadline reads as closed though no timer ran and its row cannot be settled", async () => {
        const eventId = await room();
        const poll = await h.opened(eventId, {}, 3);
        const deadline = new Date(Date.now() - 1_000);
        await h.moveDeadline(poll.id, deadline);
        const settling = vi
          .spyOn(app(EventPollsRepository), "settleExpired")
          .mockRejectedValue(new Error("no connection"));
        const logged = vi.spyOn(Logger.prototype, "error");
        const expected = {
          state: "closed",
          closedAt: deadline.toISOString(),
        };
        const unsettled = await read(eventId);
        expect(unsettled.poll).toMatchObject(expected);
        expect(unsettled.results).not.toBeNull();
        expect(logged).toHaveBeenCalledWith(
          expect.stringMatching(new RegExp(`${eventId}.*no connection`)),
        );

        settling.mockRestore();
        const settledRead = await read(eventId);
        expect(settledRead.poll).toMatchObject(expected);
        expect(settledRead.version).toBe(2);
      });

      it("052 EARS-5: a read held back past the deadline answers with the time and the state after the wait", async () => {
        const eventId = await room();
        const poll = await h.opened(eventId, {}, 3);
        const deadline = new Date(Date.now() + 1_000);
        await h.moveDeadline(poll.id, deadline);
        const gate = await h.pool.connect();
        let answer: Promise<CurrentEventPoll>;
        try {
          await gate.query("BEGIN");
          await gate.query(
            "LOCK TABLE event_poll_votes IN ACCESS EXCLUSIVE MODE",
          );
          answer = read(eventId);
          await h.untilBlocked(1);
          expect(Date.now()).toBeLessThan(deadline.getTime());
          await sleep(deadline.getTime() - Date.now() + 20);
        } finally {
          await gate.query("COMMIT");
          gate.release();
        }
        const { poll: shown, serverNow } = await answer;
        expect(shown).toMatchObject({
          state: "closed",
          closedAt: deadline.toISOString(),
        });
        expect(Date.parse(serverNow)).toBeGreaterThanOrEqual(
          deadline.getTime(),
        );
      });

      it("052 EARS-13: a closing by the deadline met by a viewer's read is recorded once, to the system", async () => {
        const eventId = await room();
        const poll = await h.opened(eventId, {}, 3);
        await h.moveDeadline(poll.id, new Date(Date.now() - 1_000));
        await Promise.all([anna, boris, clara].map((v) => read(eventId, v)));
        const { rows } = await h.pool.query(
          `SELECT event_type, subject_id, metadata->>'cause' AS cause FROM audit_ledger
          WHERE event_type = 'event_poll.closed' AND metadata->>'aggregateId' = $1`,
          [poll.id],
        );
        expect(rows).toEqual([
          {
            event_type: "event_poll.closed",
            subject_id: null,
            cause: "deadline",
          },
        ]);
      });

      it("052 EARS-5: one answer comes from one snapshot, whatever is stored while it is read", async () => {
        const eventId = await room();
        const poll = await h.opened(eventId);
        const gate = await h.pool.connect();
        let answer: Promise<CurrentEventPoll>;
        try {
          await gate.query("BEGIN");
          await gate.query(
            "LOCK TABLE event_poll_votes IN ACCESS EXCLUSIVE MODE",
          );
          answer = read(eventId);
          await h.untilBlocked(1);
          const { rows } = await gate.query<{ id: string }>(
            `INSERT INTO event_poll_votes (poll_id, user_id, received_at)
           VALUES ($1, $2, now()) RETURNING id`,
            [poll.id, anna.userId],
          );
          await gate.query(
            "INSERT INTO event_poll_vote_options (poll_id, vote_id, option_id) VALUES ($1, $2, $3)",
            [poll.id, rows[0]!.id, option(poll, 0)],
          );
        } finally {
          await gate.query("COMMIT");
          gate.release();
        }
        expect(await answer).toMatchObject({
          version: 1,
          poll: { state: "open" },
          ownVote: null,
          results: null,
        });
        expect((await read(eventId)).ownVote).toEqual({
          optionIds: [option(poll, 0)],
        });
      });
    });

    describe("the vote", () => {
      it("052 EARS-6: a vote is stored with the account and stays with it after a reload", async () => {
        const eventId = await room();
        const poll = await h.opened(eventId);
        const before = Date.now();
        const ack = accepted(
          await h.vote(eventId, poll.id, anna, [option(poll, 1)]),
        );
        expect(ack.ownVote).toEqual({ optionIds: [option(poll, 1)] });
        expect(percents(ack.results)).toEqual([0, 100, 0]);
        const [stored, ...more] = await votes(poll.id);
        expect(more).toEqual([]);
        expect(stored).toMatchObject({
          user_id: anna.userId,
          option_id: option(poll, 1),
        });
        expect(stored!.received_at.getTime()).toBeGreaterThanOrEqual(before);
        expect(stored!.received_at.getTime()).toBeLessThanOrEqual(Date.now());

        const again = await read(eventId);
        expect(again.version).toBe(1);
        expect(again.ownVote).toEqual(ack.ownVote);
        expect(percents(again.results)).toEqual([0, 100, 0]);
      });

      it("052 EARS-6: the same choice again returns the stored vote, another one is refused with it — while the poll runs, after it closed and after the broadcast", async () => {
        const eventId = await room();
        const poll = await h.opened(eventId, { kind: "multiple" });
        const own = [option(poll, 0), option(poll, 2)];
        accepted(await h.vote(eventId, poll.id, anna, own));

        const check = async (when: string) => {
          const same = await h.vote(eventId, poll.id, anna, [...own].reverse());
          expect(accepted(same).ownVote, when).toEqual({ optionIds: own });
          expect(percents(accepted(same).results)).toEqual([100, 0, 100]);
          for (const other of [[own[0]!], [option(poll, 1)], []]) {
            const refusal = refused(
              await h.vote(eventId, poll.id, anna, other),
              409,
              "already-voted",
            );
            expect(refusal.ownVote, when).toEqual({ optionIds: own });
            expect(percents(refusal.results!)).toEqual([100, 0, 100]);
          }
        };
        await check("open");
        await h.closePoll(eventId, poll.id);
        await check("closed");
        expect((await h.endEvent(eventId)).statusCode).toBe(200);
        await check("ended");
        refused(await h.vote(eventId, poll.id, boris, own), 409, "poll-closed");
        expect(await votes(poll.id)).toHaveLength(2);
      });

      it("052 EARS-6: parallel votes of one account leave one vote and truthful answers", async () => {
        const eventId = await room();
        const poll = await h.opened(eventId);
        const [yes, no] = [option(poll, 0), option(poll, 1)];
        const key = h.key();
        const [one, repeat] = await h.queued(poll.id, [
          () => h.vote(eventId, poll.id, anna, [yes], key),
          () => h.vote(eventId, poll.id, anna, [yes], key),
        ]);
        expect(accepted(one!).ownVote).toEqual({ optionIds: [yes] });
        expect(accepted(repeat!).ownVote).toEqual({ optionIds: [yes] });

        const same = await h.queued(poll.id, [
          () => h.vote(eventId, poll.id, boris, [no]),
          () => h.vote(eventId, poll.id, boris, [no]),
        ]);
        for (const res of same)
          expect(accepted(res).ownVote).toEqual({ optionIds: [no] });

        const tabs = await h.queued(poll.id, [
          () => h.vote(eventId, poll.id, clara, [yes]),
          () => h.vote(eventId, poll.id, clara, [no]),
        ]);
        const stored = (await votes(poll.id)).filter(
          (v) => v.user_id === clara.userId,
        );
        expect(stored).toHaveLength(1);
        expect(tabs.map((r) => r.statusCode).sort()).toEqual([200, 409]);
        const own = { optionIds: [stored[0]!.option_id] };
        for (const res of tabs)
          if (res.statusCode === 200)
            expect(accepted(res).ownVote).toEqual(own);
          else expect(refused(res, 409, "already-voted").ownVote).toEqual(own);
        expect(await votes(poll.id)).toHaveLength(3);
      });

      it("052 EARS-6: a vote that reached the server before the deadline counts though the poll was settled before it was stored", async () => {
        const eventId = await room();
        const poll = await h.opened(eventId, {}, 3);
        const [res] = await h.queued(
          poll.id,
          [() => h.vote(eventId, poll.id, anna, [option(poll, 0)])],
          (gate) =>
            gate.query(
              `UPDATE event_polls SET state = 'closed', closed_by = 'deadline',
                    closes_at = $2, closed_at = $2, transitions = transitions + 1
              WHERE id = $1`,
              [poll.id, new Date()],
            ),
        );
        expect(percents(accepted(res!).results)).toEqual([100, 0, 0]);
        const final = await read(eventId, boris);
        expect(final.poll!.state).toBe("closed");
        expect(final.results).toMatchObject({ voters: 1 });
      });

      it("052 EARS-6: the arrival is counted before the sign-in is checked, not when the vote is processed", async () => {
        const eventId = await room();
        const poll = await h.opened(eventId, {}, 3);
        const sessions = app(SessionService);
        const getBySid = sessions.getBySid.bind(sessions);
        let deadline: Date;
        vi.spyOn(sessions, "getBySid").mockImplementationOnce(async (sid) => {
          await sleep(20);
          deadline = new Date();
          await h.moveDeadline(poll.id, deadline);
          await sleep(20);
          return getBySid(sid);
        });
        accepted(
          await h.voteOverSocket(eventId, poll.id, anna, [option(poll, 0)]),
        );
        const [stored] = await votes(poll.id);
        expect(stored!.received_at.getTime()).toBeLessThan(deadline!.getTime());
      });

      it("052 EARS-6: a vote whose body is held back past the deadline is refused, however early its headers came", async () => {
        const eventId = await room();
        const poll = await h.opened(eventId, {}, 3);
        const signIns = vi.spyOn(app(SessionService), "getBySid");
        const res = await h.voteOverSocket(
          eventId,
          poll.id,
          anna,
          [option(poll, 0)],
          async () => {
            await vi.waitFor(() => expect(signIns).toHaveBeenCalled());
            await sleep(20);
            await h.moveDeadline(poll.id, new Date());
            await sleep(20);
          },
        );
        refused(res, 409, "poll-closed");
        expect(await votes(poll.id)).toEqual([]);
      });

      it("052 EARS-6: a vote that reached the server after the deadline is refused, settled or not", async () => {
        const eventId = await room();
        const poll = await h.opened(eventId, {}, 3);
        await h.moveDeadline(poll.id, new Date(Date.now() - 1_000));
        const late = () => h.vote(eventId, poll.id, anna, [option(poll, 0)]);
        refused(await late(), 409, "poll-closed");
        await app(EventPollDeadlines).settle({ pollId: poll.id }, new Date());
        refused(await late(), 409, "poll-closed");
        expect(await votes(poll.id)).toEqual([]);
      });

      it.each([
        ["staff", (e: string, p: string) => h.closePoll(e, p)],
        ["the end of the event", (e: string) => h.endEvent(e)],
      ] as const)(
        "052 EARS-6: a vote against a closing by %s — the one that got the poll first decides",
        async (_by, closing) => {
          const eventId = await room();
          const first = await h.opened(eventId);
          const [counted, closed] = await h.queued(first.id, [
            () => h.vote(eventId, first.id, anna, [option(first, 0)]),
            () => closing(eventId, first.id),
          ]);
          expect(closed!.statusCode, closed!.body).toBe(200);
          accepted(counted!);
          expect(await votes(first.id)).toHaveLength(1);

          const other = await room();
          const second = await h.opened(other);
          const [end, refusal] = await h.queued(second.id, [
            () => closing(other, second.id),
            () => h.vote(other, second.id, anna, [option(second, 0)]),
          ]);
          expect(end!.statusCode, end!.body).toBe(200);
          refused(refusal!, 409, "poll-closed");
          expect(await votes(second.id)).toEqual([]);
        },
      );

      it("052 EARS-6: an empty choice, several where one is allowed, a repeated option and an option of another poll are refused; the key stays free", async () => {
        const eventId = await room();
        const past = await h.opened(eventId);
        await h.closePoll(eventId, past.id);
        const poll = await h.opened(eventId);
        const yes = option(poll, 0);
        const key = h.key();
        for (const choice of [
          [],
          [yes, option(poll, 1)],
          [yes, yes],
          [option(past, 0)],
          [randomUUID()],
        ])
          refused(
            await h.vote(eventId, poll.id, anna, choice, key),
            400,
            "invalid-choice",
          );
        const malformed = await h.vote(eventId, poll.id, anna, ["yes"], key);
        expect(malformed.statusCode).toBe(400);
        expect(await votes(poll.id)).toEqual([]);
        accepted(await h.vote(eventId, poll.id, anna, [yes], key));
      });

      it("052 EARS-6: a poll opened again takes new votes and keeps the old ones, and hides its results from who has not voted", async () => {
        const eventId = await room();
        const poll = await h.opened(eventId);
        accepted(await h.vote(eventId, poll.id, anna, [option(poll, 0)]));
        await h.closePoll(eventId, poll.id);
        const between = await h.opened(eventId);
        await h.closePoll(eventId, between.id);
        expect((await read(eventId, boris)).results).not.toBeNull();
        await h.open(eventId, poll.id);

        const fresh = await read(eventId, boris);
        expect(fresh).toMatchObject({ ownVote: null, results: null });
        const known = await read(eventId, anna);
        expect(known.ownVote).toEqual({ optionIds: [option(poll, 0)] });
        expect(percents(known.results)).toEqual([100, 0, 0]);
        refused(
          await h.vote(eventId, poll.id, anna, [option(poll, 1)]),
          409,
          "already-voted",
        );
        accepted(await h.vote(eventId, poll.id, boris, [option(poll, 1)]));
        expect(percents((await read(eventId)).results)).toEqual([50, 50, 0]);
      });

      it("052 EARS-6: the vote asks for an Idempotency-Key, binds it to the choice and stores no answer under it", async () => {
        const eventId = await room();
        const poll = await h.opened(eventId);
        const keyless = await h.vote(
          eventId,
          poll.id,
          anna,
          [option(poll, 0)],
          "",
        );
        expect(keyless.statusCode).toBe(428);
        expect(keyless.json()).toMatchObject({
          code: "IDEMPOTENCY_KEY_REQUIRED",
        });
        const key = h.key();
        accepted(await h.vote(eventId, poll.id, anna, [option(poll, 0)], key));
        const reused = await h.vote(
          eventId,
          poll.id,
          anna,
          [option(poll, 1)],
          key,
        );
        expect(reused.statusCode).toBe(409);
        expect(reused.json()).toMatchObject({ code: "IDEMPOTENCY_KEY_REUSED" });
        const { rows } = await h.pool.query(
          "SELECT execution_state, response_body FROM idempotency_keys WHERE key = $1",
          [key],
        );
        expect(rows).toEqual([
          { execution_state: "completed", response_body: null },
        ]);
      });

      it("052 EARS-14: a full room votes at the same moment, one in ten sends the vote twice, and staff see every vote once", async () => {
        const doctors: Viewer[] = [];
        // One by one, as `signIn` needs it.
        while (doctors.length < 30) doctors.push(await h.viewer());
        const eventId = await h.event(doctors);
        const poll = await h.opened(eventId);
        const ballots = doctors.map((viewer, i) => ({
          viewer,
          choice: option(poll, [0, 0, 0, 1, 1, 2][i % 6]!),
          key: h.key(),
          requests: i % 10 === 0 ? 2 : 1,
        }));

        const answers = await Promise.all(
          ballots.flatMap(({ viewer, choice, key, requests }) =>
            Array.from({ length: requests }, async () => ({
              choice,
              res: await h.vote(eventId, poll.id, viewer, [choice], key),
            })),
          ),
        );
        expect(answers).toHaveLength(33);
        for (const { choice, res } of answers)
          expect(accepted(res).ownVote).toEqual({ optionIds: [choice] });
        for (const { viewer, choice } of ballots)
          expect((await read(eventId, viewer)).ownVote).toEqual({
            optionIds: [choice],
          });

        const res = await h.app.inject({
          method: "GET",
          url: `/v1/admin/events/${eventId}/polls`,
          headers: h.director.headers,
        });
        expect(res.statusCode, res.body).toBe(200);
        const [staffView] = EventPollAdminListSchema.parse(res.json()).polls;
        expect(staffView!.voters).toBe(30);
        expect(staffView!.options.map((o) => o.votes)).toEqual([15, 10, 5]);
      }, 90_000);
    });

    describe("the results", () => {
      it("052 EARS-8: percents are of the voters, for one answer and for several, and never come with the votes per option", async () => {
        const eventId = await room();
        const single = await h.opened(eventId);
        accepted(await h.vote(eventId, single.id, anna, [option(single, 0)]));
        accepted(await h.vote(eventId, single.id, boris, [option(single, 0)]));
        const last = accepted(
          await h.vote(eventId, single.id, clara, [option(single, 1)]),
        );
        expect(last.results).toEqual({
          asOf: expect.any(String) as string,
          percents: [67, 33, 0].map((percent, i) => ({
            optionId: option(single, i),
            percent,
          })),
          voters: 3,
        });
        await h.closePoll(eventId, single.id);

        const several = await h.opened(eventId, { kind: "multiple" });
        const [a, b] = [option(several, 0), option(several, 1)];
        accepted(await h.vote(eventId, several.id, anna, [a, b]));
        const ack = accepted(await h.vote(eventId, several.id, boris, [a]));
        expect(percents(ack.results)).toEqual([100, 50, 0]);
        expect(ack.results.voters).toBe(2);
      });

      it("052 EARS-8: while the poll is open only those who voted get results; newer results carry a later time", async () => {
        const eventId = await room();
        const poll = await h.opened(eventId);
        const first = accepted(
          await h.vote(eventId, poll.id, anna, [option(poll, 0)]),
        );
        expect((await read(eventId, boris)).results).toBeNull();
        accepted(await h.vote(eventId, poll.id, boris, [option(poll, 1)]));
        const later = await read(eventId, anna);
        expect(percents(later.results)).toEqual([50, 50, 0]);
        expect(Date.parse(later.results!.asOf)).toBeGreaterThan(
          Date.parse(first.results.asOf),
        );
        await h.closePoll(eventId, poll.id);
        expect(percents((await read(eventId, clara)).results)).toEqual([
          50, 50, 0,
        ]);
      });

      it("052 EARS-8: with the number of participants hidden no answer and no message tells how many voted, a repeat under the same key included", async () => {
        const staff = await h.viewer(true);
        const eventId = await h.event([anna, boris, clara, staff], {
          showCount: true,
        });
        const poll = await h.opened(eventId);
        const key = h.key();
        const voteAgain = () =>
          h.vote(eventId, poll.id, anna, [option(poll, 0)], key);
        expect(accepted(await voteAgain()).results.voters).toBe(1);

        await h.showCount(eventId, false);
        expect(accepted(await voteAgain()).results.voters).toBeNull();
        const ack = accepted(
          await h.vote(eventId, poll.id, staff, [option(poll, 0)]),
        );
        expect(ack.results).toMatchObject({ voters: null });
        expect(percents(ack.results)).toEqual([100, 0, 0]);
        const refusal = refused(
          await h.vote(eventId, poll.id, anna, [option(poll, 1)]),
          409,
          "already-voted",
        );
        expect(refusal.results!.voters).toBeNull();
        expect((await read(eventId)).results!.voters).toBeNull();
        expect((await read(eventId, staff)).results!.voters).toBeNull();
        const staffView = await h.closePoll(eventId, poll.id);
        expect(EventPollAdminSchema.parse(staffView.json()).voters).toBe(2);
        await sent(2);
        expect(h.publications[1]!.data.results).toMatchObject({ voters: null });
        expect((await read(eventId, boris)).results!.voters).toBeNull();

        await h.showCount(eventId, true);
        expect((await read(eventId, boris)).results!.voters).toBe(2);
        expect(accepted(await voteAgain()).results.voters).toBe(2);
        await h.open(eventId, poll.id);
        await h.closePoll(eventId, poll.id);
        await sent(4);
        expect(h.publications[3]!.data.results).toMatchObject({ voters: 2 });
      });
    });

    describe("the messages to the room", () => {
      it("052 EARS-5: every opening and closing reaches the room channel, without history, with the version of its own transaction", async () => {
        const eventId = await room();
        const draft = await h.draft(eventId);
        const opened = await h.open(eventId, draft.id, 3);
        await sent(1);
        const read1 = await read(eventId);
        expect(h.publications[0]).toEqual({
          channel: `room:event:${eventId}`,
          skip_history: true,
          data: {
            type: "poll-state",
            version: 1,
            serverNow: expect.any(String) as string,
            poll: read1.poll,
            openedBefore: false,
            results: null,
          },
        });
        expect(h.publications[0]!.data.poll.closesAt).toBe(opened.closesAt);

        accepted(await h.vote(eventId, draft.id, anna, [option(draft, 2)]));
        await h.closePoll(eventId, draft.id);
        await sent(2);
        const closing = h.publications[1]!.data;
        const read2 = await read(eventId);
        expect(closing).toMatchObject({
          version: 2,
          poll: read2.poll,
          openedBefore: false,
          results: { percents: read2.results!.percents, voters: 1 },
        });

        await h.open(eventId, draft.id);
        await h.closePoll(eventId, draft.id);
        await sent(4);
        expect(
          h.publications
            .slice(2)
            .map(({ data }) => [
              data.version,
              data.poll.state,
              data.openedBefore,
              data.results === null,
            ]),
        ).toEqual([
          [3, "open", true, true],
          [4, "closed", true, false],
        ]);
      });

      it("052 EARS-5: a second press, a repeat under the same key and a refusal send nothing", async () => {
        const eventId = await room();
        const { id } = await h.draft(eventId);
        const other = await h.draft(eventId);
        const [openKey, closeKey] = [h.key(), h.key()];
        const press = (action: string, key?: string) =>
          h.staff(
            eventId,
            `/${id}/${action}`,
            action === "open" ? { durationMinutes: 3 } : {},
            key,
          );
        for (const key of [openKey, openKey, undefined])
          expect((await press("open", key)).statusCode).toBe(200);
        const refusal = await h.staff(eventId, `/${other.id}/open`, {});
        expect(refusal.statusCode).toBe(409);
        for (const key of [closeKey, closeKey, undefined])
          expect((await press("close", key)).statusCode).toBe(200);
        await settled();
        expect(h.publications.map((p) => p.data.poll.state)).toEqual([
          "open",
          "closed",
        ]);
      });

      it("052 EARS-5: a closing by the deadline is told once, by whoever settled it", async () => {
        const eventId = await room();
        const deadlines = app(EventPollDeadlines);
        const expired = async () => {
          const poll = await h.opened(eventId, {}, 3);
          await h.moveDeadline(poll.id, new Date(Date.now() - 1_000));
          return poll;
        };
        const byTimer = await expired();
        await Promise.all([
          deadlines.settle({ pollId: byTimer.id }, new Date()),
          deadlines.settle({ pollId: byTimer.id }, new Date()),
          read(eventId),
          read(eventId, boris),
        ]);
        await sent(2);

        // An opening that meets an expired poll tells both, the closing first.
        const met = await expired();
        const next = await h.opened(eventId);
        await sent(5);
        // As does a press of «Закрыть» that comes too late.
        await h.moveDeadline(next.id, new Date(Date.now() - 1_000));
        await h.closePoll(eventId, next.id);
        await sent(6);
        await settled();
        expect(
          h.publications.map(({ data }) => [
            data.version,
            data.poll.id,
            data.poll.state,
          ]),
        ).toEqual([
          [1, byTimer.id, "open"],
          [2, byTimer.id, "closed"],
          [3, met.id, "open"],
          [4, met.id, "closed"],
          [5, next.id, "open"],
          [6, next.id, "closed"],
        ]);
      });

      it.each(["close", "transition"] as const)(
        "052 EARS-5: the end of the event through /%s tells the room that its poll closed",
        async (by) => {
          const eventId = await room();
          const poll = await h.opened(eventId);
          accepted(await h.vote(eventId, poll.id, anna, [option(poll, 0)]));
          const ended = await h.endEvent(eventId, by);
          expect(ended.statusCode, ended.body).toBe(200);
          await sent(2);
          expect(h.publications[1]!.data).toMatchObject({
            version: 2,
            poll: { id: poll.id, state: "closed", closedBy: "event_end" },
            results: { voters: 1 },
          });
          const quiet = await room();
          expect((await h.endEvent(quiet, by)).statusCode).toBe(200);
          await settled();
          expect(h.publications).toHaveLength(2);
        },
      );

      it("052 EARS-5: a closing that was rolled back is not told", async () => {
        const eventId = await room();
        const poll = await h.opened(eventId, {}, 3);
        await sent(1);
        vi.spyOn(
          app(AttendanceFactsProducer),
          "recordEventEnd",
        ).mockRejectedValueOnce(new Error("no connection"));
        expect((await h.endEvent(eventId)).statusCode).toBe(500);

        // The refused opening had settled the expired poll before it was refused.
        await h.moveDeadline(poll.id, new Date(Date.now() - 1_000));
        const refusal = await h.staff(eventId, `/${randomUUID()}/open`, {});
        expect(refusal.statusCode).toBe(404);
        await settled();
        expect(h.publications).toHaveLength(1);
        const { rows } = await h.pool.query(
          "SELECT state FROM event_polls WHERE id = $1",
          [poll.id],
        );
        expect(rows).toEqual([{ state: "open" }]);
      });

      it("052 EARS-5: a publication that fails is logged and fails no command", async () => {
        const eventId = await room();
        const logged = vi.spyOn(Logger.prototype, "warn");
        h.centrifugoStatus = 500;
        const poll = await h.opened(eventId);
        expect((await h.closePoll(eventId, poll.id)).statusCode).toBe(200);
        const last = await h.opened(eventId);
        expect((await h.endEvent(eventId)).statusCode).toBe(200);
        await vi.waitFor(() =>
          expect(
            logged.mock.calls.filter(([line]) =>
              String(line).includes(`event ${eventId}`),
            ),
          ).toHaveLength(4),
        );
        const { rows } = await h.pool.query(
          "SELECT state, closed_by FROM event_polls WHERE id = $1",
          [last.id],
        );
        expect(rows).toEqual([{ state: "closed", closed_by: "event_end" }]);
      });
    });

    describe("the results on the live channel", () => {
      const published = (n: number) =>
        vi.waitFor(
          () => expect(h.resultsPublications.length).toBeGreaterThanOrEqual(n),
          { timeout: 5_000 },
        );
      /** Longer than a waiting message can be held back. */
      const allPublished = () => sleep(1_300);

      it("052 EARS-9: a burst of votes goes out at once and then at most once a second, the last vote included, without history", async () => {
        const crowd: Viewer[] = [];
        // One by one: the IdP double keeps one sign-in at a time.
        while (crowd.length < 9) crowd.push(await h.viewer());
        const eventId = await h.event([anna, ...crowd]);
        const poll = await h.opened(eventId);
        const start = performance.now();
        accepted(await h.vote(eventId, poll.id, anna, [option(poll, 0)]));
        await published(1);
        expect(h.resultsPublications[0]!.at - start).toBeLessThan(900);
        expect(h.resultsPublications[0]).toMatchObject({
          channel: `room:event:${eventId}`,
          skip_history: true,
          data: { type: "poll-results", pollId: poll.id },
        });
        expect(percents(h.resultsPublications[0]!.data.results)).toEqual([
          100, 0, 0,
        ]);

        for (const viewer of crowd) {
          accepted(await h.vote(eventId, poll.id, viewer, [option(poll, 1)]));
          await sleep(120);
        }
        await allPublished();
        const at = h.resultsPublications.map((p) => p.at);
        for (let n = 1; n < at.length; n += 1)
          // A timer may fire a moment before its millisecond is full.
          expect(at[n]! - at[n - 1]!).toBeGreaterThanOrEqual(998);
        // Ten votes in about a second and a half.
        expect(at.length).toBeGreaterThanOrEqual(2);
        expect(at.length).toBeLessThanOrEqual(5);
        const last = h.resultsPublications.at(-1)!.data.results;
        expect(last.voters).toBe(10);
        expect(percents(last)).toEqual([10, 90, 0]);
        const asOf = h.resultsPublications.map((p) =>
          Date.parse(p.data.results.asOf),
        );
        expect(asOf).toEqual([...asOf].sort((a, b) => a - b));
        // Votes change nothing about the state of the poll.
        expect(h.publications).toHaveLength(1);
      }, 20_000);

      it("052 EARS-9: after a pause the next vote goes out at once; a repeated and a refused vote send nothing", async () => {
        const eventId = await room();
        const poll = await h.opened(eventId);
        const key = h.key();
        accepted(await h.vote(eventId, poll.id, anna, [option(poll, 0)], key));
        await allPublished();
        accepted(await h.vote(eventId, poll.id, anna, [option(poll, 0)], key));
        accepted(await h.vote(eventId, poll.id, anna, [option(poll, 0)]));
        refused(
          await h.vote(eventId, poll.id, anna, [option(poll, 1)]),
          409,
          "already-voted",
        );
        await allPublished();
        expect(h.resultsPublications).toHaveLength(1);
        const next = performance.now();
        accepted(await h.vote(eventId, poll.id, boris, [option(poll, 1)]));
        await published(2);
        expect(h.resultsPublications[1]!.at - next).toBeLessThan(900);
      }, 20_000);

      it("052 EARS-9: a vote that came in time and was stored after the closing corrects the final numbers", async () => {
        const eventId = await room();
        const poll = await h.opened(eventId, {}, 3);
        await h.queued(
          poll.id,
          [() => h.vote(eventId, poll.id, anna, [option(poll, 2)])],
          (gate) =>
            gate.query(
              `UPDATE event_polls SET state = 'closed', closed_by = 'deadline',
                      transitions = transitions + 1, closes_at = $2, closed_at = $2
                WHERE id = $1`,
              [poll.id, new Date()],
            ),
        );
        await published(1);
        expect(h.resultsPublications[0]!.data).toMatchObject({
          pollId: poll.id,
          results: { voters: 1 },
        });
      });

      it("052 EARS-9: a publication that fails is logged, fails no vote and holds back no later one", async () => {
        const eventId = await room();
        const poll = await h.opened(eventId);
        await sent(1);
        const logged = vi.spyOn(Logger.prototype, "warn");
        h.centrifugoStatus = 500;
        accepted(await h.vote(eventId, poll.id, anna, [option(poll, 0)]));
        await vi.waitFor(() =>
          expect(
            logged.mock.calls.filter(([line]) =>
              String(line).startsWith("poll-results"),
            ),
          ).toHaveLength(1),
        );
        h.centrifugoStatus = 200;
        accepted(await h.vote(eventId, poll.id, boris, [option(poll, 0)]));
        await published(1);
        expect(h.resultsPublications[0]!.data.results.voters).toBe(2);
      });
    });

    describe("the results on the live channel where the number of participants is hidden", () => {
      const BEAT_MS = 5_000;
      /** How far from its beat a message may come on a busy machine. */
      const LATE_MS = 900;
      const CASES = [
        // Open all the time, with that many votes.
        "none",
        "one",
        "several",
        "shown",
        // Closed: how.
        "byStaff",
        "punctual",
        "late",
        "lapsed",
        "ended",
        "betweenProcesses",
        "switched",
      ] as const;
      type Case = (typeof CASES)[number];
      let got: Record<Case, { ms: number; results: EventPollResults }[]>;
      /** When the vote after the switch to «shown» was sent. */
      let votedWhereShown: number;

      /** An API process that starts now, beside the one that takes the requests. */
      function startProcess(): EventPollLiveResults {
        const live = new EventPollLiveResults(
          h.app.get(DRIZZLE_DB),
          app(EventPollsRepository),
          app(CentrifugoChatGateway),
        );
        live.start();
        return live;
      }

      // One period of real time for all cases, each in an event of its own.
      beforeAll(async () => {
        const events = {} as Record<Case, string>;
        const polls = {} as Record<Case, EventPollAdmin>;
        for (const name of CASES) {
          events[name] = await room({ showCount: name === "shown" });
          const limited = ["punctual", "late", "lapsed"].includes(name);
          polls[name] = await h.opened(events[name], {}, limited ? 3 : null);
        }
        const cast = (name: Case, viewer: Viewer, i: number) =>
          h.vote(events[name], polls[name].id, viewer, [
            option(polls[name], i),
          ]);
        const votes = async (...vote: Parameters<typeof cast>) => {
          accepted(await cast(...vote));
        };
        // Nothing has met this deadline yet, and the viewers have no open poll.
        await h.moveDeadline(polls.lapsed.id, new Date(Date.now() - 120_000));
        await votes("ended", anna, 0);

        const before = startProcess();
        await sleep(1_000);
        before.onModuleDestroy();
        await h.closePoll(events.betweenProcesses, polls.betweenProcesses.id);

        h.resultsPublications.length = 0;
        const startedAt = performance.now();
        const live = startProcess();
        const until = (ms: number) =>
          sleep(Math.max(0, startedAt + ms - performance.now()));
        try {
          await until(1_000);
          await h.closePoll(events.byStaff, polls.byStaff.id);
          await h.moveDeadline(polls.punctual.id, new Date());
          await read(events.punctual);
          await read(events.lapsed);
          expect((await h.endEvent(events.ended)).statusCode).toBeLessThan(300);
          const [late] = await h.queued(
            polls.late.id,
            [() => cast("late", anna, 2)],
            (gate) =>
              gate.query(
                `UPDATE event_polls SET state = 'closed', closed_by = 'deadline',
                        transitions = transitions + 1, closes_at = $2,
                        closed_at = $2, updated_at = $2
                  WHERE id = $1`,
                [polls.late.id, new Date()],
              ),
          );
          accepted(late!);
          await votes("several", anna, 0);
          await votes("switched", anna, 0);
          await until(2_600);
          await votes("several", boris, 1);
          await votes("one", anna, 0);

          await until(6_300);
          await votes("several", clara, 1);
          await h.showCount(events.switched, true);
          votedWhereShown = performance.now() - startedAt;
          await votes("switched", boris, 0);

          await until(11_000);
          await h.showCount(events.switched, false);
          await votes("switched", clara, 1);
          await until(16_000);
        } finally {
          live.onModuleDestroy();
        }
        const sentTo = (eventId: string) =>
          h.resultsPublications
            .filter((p) => p.channel === `room:event:${eventId}`)
            .map((p) => {
              expect(p.skip_history).toBe(true);
              return { ms: p.at - startedAt, results: p.data.results };
            });
        got = Object.fromEntries(
          CASES.map((name) => [name, sentTo(events[name])]),
        ) as typeof got;
      }, 60_000);

      /** On which beats the event got its messages; the start is beat 0. */
      const beats = (name: Case, messages = got[name]) =>
        messages.map(({ ms }) => {
          const beat = Math.floor(ms / BEAT_MS);
          expect(ms - beat * BEAT_MS).toBeLessThan(LATE_MS);
          return beat;
        });
      const shownBy = (name: Case) => got[name].map((m) => percents(m.results));
      const voters = (name: Case) => got[name].map((m) => m.results.voters);

      it("052 EARS-9: no vote, one vote and several votes give the same messages at the same times", () => {
        for (const name of ["none", "one", "several"] as const) {
          expect(beats(name)).toEqual([0, 1, 2, 3]);
          expect(voters(name)).toEqual([null, null, null, null]);
        }
        expect(shownBy("none")).toEqual([[], [], [], []]);
        const one = [100, 0, 0];
        expect(shownBy("one")).toEqual([[], one, one, one]);
        const all = [33, 67, 0];
        expect(shownBy("several")).toEqual([[], [50, 50, 0], all, all]);
        // Nobody voted where the number is shown, so nothing was sent there.
        expect(got.shown).toEqual([]);
      });

      it("052 EARS-9: one message follows every closing, a late vote or not, however late the deadline was settled", () => {
        for (const name of ["byStaff", "punctual", "late"] as const)
          expect(beats(name)).toEqual([0, 2]);
        expect(beats("lapsed")).toEqual([2]);
        expect(shownBy("late")).toEqual([[], [0, 0, 100]]);
        expect(shownBy("punctual")).toEqual([[], []]);
      });

      it("052 EARS-9: no message follows the end of the event", () => {
        expect(beats("ended")).toEqual([0]);
      });

      it("052 EARS-9: a switch of the setting during an open poll changes the way of sending with the next message, in both directions", () => {
        expect(voters("switched")).toEqual([null, null, 2, null]);
        const [first, second, afterVote, last] = got.switched;
        expect(beats("switched", [first!, second!, last!])).toEqual([0, 1, 3]);
        expect(afterVote!.ms).toBeGreaterThan(votedWhereShown);
        expect(afterVote!.ms - votedWhereShown).toBeLessThan(LATE_MS);
        expect(shownBy("switched").at(-1)).toEqual([67, 33, 0]);
      });

      it("052 EARS-9: a process that starts after another one stopped goes on at once with the open polls and follows a closing between the two", () => {
        expect(beats("none")[0]).toBe(0);
        expect(beats("betweenProcesses")).toHaveLength(1);
      });
    });

    describe("the version in the heartbeat", () => {
      const beat = async (eventId: string) => {
        const res = await h.beat(eventId, anna);
        expect(res.statusCode, res.body).toBe(200);
        return PresenceHeartbeatAckSchema.strict().parse(res.json());
      };

      it("052 EARS-10: every opening and closing moves it, a vote does not, and it is the version of the read", async () => {
        const eventId = await room();
        expect((await beat(eventId)).pollVersion).toBe(0);
        const poll = await h.opened(eventId);
        expect((await beat(eventId)).pollVersion).toBe(1);
        accepted(await h.vote(eventId, poll.id, anna, [option(poll, 0)]));
        expect((await beat(eventId)).pollVersion).toBe(1);
        await h.closePoll(eventId, poll.id);
        expect((await beat(eventId)).pollVersion).toBe(2);
        await h.opened(eventId);
        expect((await beat(eventId)).pollVersion).toBe(3);
        expect((await read(eventId)).version).toBe(3);
      });

      it("052 EARS-4: a beat that meets an expired poll settles it and carries the version of its closing", async () => {
        const eventId = await room();
        const poll = await h.opened(eventId, {}, 3);
        await h.moveDeadline(poll.id, new Date(Date.now() - 1_000));
        expect((await beat(eventId)).pollVersion).toBe(2);
        await sent(2);
        expect(h.publications[1]!.data.poll).toMatchObject({
          state: "closed",
          closedBy: "deadline",
        });
      });

      it("052 EARS-10: a beat counts though the polls cannot be read or settled", async () => {
        const eventId = await room();
        const poll = await h.opened(eventId, {}, 3);
        await h.moveDeadline(poll.id, new Date(Date.now() - 1_000));
        vi.spyOn(
          app(EventPollsRepository),
          "settleExpired",
        ).mockRejectedValueOnce(new Error("no connection"));
        expect((await beat(eventId)).pollVersion).toBe(1);
        vi.spyOn(app(EventPollsRepository), "beatState").mockRejectedValueOnce(
          new Error("no connection"),
        );
        expect(await beat(eventId)).toMatchObject({
          eventId,
          pollVersion: null,
        });
        const { rows } = await h.pool.query<{ n: number }>(
          "SELECT count(*)::int AS n FROM presence_beats WHERE event_id = $1",
          [eventId],
        );
        expect(rows[0]!.n).toBe(2);
      });
    });

    describe("access", () => {
      it("052 EARS-13: the read and the vote refuse a guest, an unregistered doctor and an event that is not live, and nothing is stored", async () => {
        const eventId = await h.event([anna]);
        const poll = await h.opened(eventId);
        const both = (id: string, viewer?: Viewer) =>
          Promise.all([
            h.read(id, viewer),
            h.vote(id, poll.id, viewer, [option(poll, 0)]),
          ]).then((all) => all.map((r) => r.statusCode));
        expect(await both(eventId)).toEqual([401, 401]);
        expect(await both(eventId, boris)).toEqual([403, 403]);
        expect(await both(randomUUID(), anna)).toEqual([404, 404]);

        expect((await h.endEvent(eventId)).statusCode).toBe(200);
        const read = await h.read(eventId, anna);
        expect(read.statusCode).toBe(409);
        expect(read.json()).toMatchObject({ state: "ended" });
        refused(
          await h.vote(eventId, poll.id, anna, [option(poll, 0)]),
          409,
          "poll-closed",
        );
        expect(await votes(poll.id)).toEqual([]);
      });

      it("052 EARS-13: a viewer reaches neither a draft nor a poll of another event, and cannot run polls", async () => {
        const eventId = await room();
        const draft = await h.draft(eventId);
        const foreign = await h.opened(await h.event([boris]));
        for (const poll of [draft, foreign])
          expect(
            (await h.vote(eventId, poll.id, anna, [option(poll, 0)]))
              .statusCode,
          ).toBe(404);
        expect((await h.vote(eventId, "nope", anna, [])).statusCode).toBe(404);
        const run = await h.app.inject({
          method: "POST",
          url: `/v1/admin/events/${eventId}/polls/${draft.id}/open`,
          headers: { ...anna.headers, "idempotency-key": h.key() },
          payload: {},
        });
        expect(run.statusCode).toBe(401);
      });

      it("052 EARS-13: many accounts behind one address vote and read, whatever the ceiling of that address elsewhere", async () => {
        // One by one: the helper `signIn` takes the session the storefront
        // finalised last, so parallel sign-ins would share one account.
        const ward: Viewer[] = [];
        while (ward.length < 25) ward.push(await h.viewer());
        const eventId = await h.event(ward);
        const poll = await h.opened(eventId);
        const ceiling = h.thresholds.perIpPer15Min;
        h.thresholds.perIpPer15Min = 5;
        try {
          const answers = await Promise.all(
            ward.flatMap((v) => [
              h.vote(eventId, poll.id, v, [option(poll, 0)]),
              h.read(eventId, v),
            ]),
          );
          expect(new Set(answers.map((r) => r.statusCode))).toEqual(
            new Set([200]),
          );
        } finally {
          h.thresholds.perIpPer15Min = ceiling;
        }
        const voters = (await votes(poll.id)).map((v) => v.user_id);
        expect(voters.sort()).toEqual(ward.map((v) => v.userId).sort());
      }, 90_000);

      it("052 EARS-13: one account gets 30 votes and 60 reads a minute, each counted by itself, and holds back nobody else", async () => {
        const eager = await h.viewer();
        const eventId = await h.event([eager, anna]);
        const poll = await h.opened(eventId);
        const codes = async (n: number, send: () => Promise<Answer>) => {
          const all: Answer[] = [];
          for (let i = 0; i < n; i++) all.push(await send());
          const last = all.pop()!;
          expect(new Set(all.map((r) => r.statusCode))).toEqual(new Set([200]));
          expect(last.statusCode).toBe(429);
          expect(last.json()).toMatchObject({ message: GENERIC_THROTTLED });
        };
        const vote = (v: Viewer) =>
          h.vote(eventId, poll.id, v, [option(poll, 0)]);
        await codes(31, () => vote(eager));
        await codes(61, () => h.read(eventId, eager));
        accepted(await vote(anna));
        await read(eventId, anna);
      }, 60_000);

      it("052 EARS-13: no line written during a vote names the account, a failure of the database included", async () => {
        const lines: string[] = [];
        for (const stream of [process.stdout, process.stderr])
          vi.spyOn(stream, "write").mockImplementation((chunk) => {
            lines.push(String(chunk));
            return true;
          });
        for (const level of ["log", "warn", "error", "debug"] as const)
          vi.spyOn(Logger.prototype, level).mockImplementation((...args) => {
            lines.push(
              args
                .map((a: unknown) =>
                  a instanceof Error
                    ? `${a.stack} ${JSON.stringify(a)}`
                    : typeof a === "string"
                      ? a
                      : JSON.stringify(a),
                )
                .join(" "),
            );
          });
        const eventId = await room();
        const poll = await h.opened(eventId);
        accepted(await h.vote(eventId, poll.id, anna, [option(poll, 0)]));
        refused(
          await h.vote(eventId, poll.id, anna, [option(poll, 1)]),
          409,
          "already-voted",
        );
        const repo = app(EventPollsRepository);
        const insertVote = repo.insertVote.bind(repo);
        // The insert itself fails, with the account among its parameters.
        vi.spyOn(repo, "insertVote").mockImplementationOnce((tx, vote) =>
          insertVote(tx, { ...vote, pollId: randomUUID() }),
        );
        const failed = await h.vote(eventId, poll.id, boris, [option(poll, 0)]);
        expect(failed.statusCode).toBe(500);
        const text = lines.join("\n");
        expect(text).toMatch(/23503|foreign key|code=/);
        for (const { sub, userId } of [anna, boris]) {
          expect(text).not.toContain(sub);
          expect(text).not.toContain(userId);
          expect(failed.body).not.toContain(userId);
        }
      });
    });

    /** A provider of the running api. */
    function app<T>(token: abstract new (...args: never[]) => T): T {
      return h.app.get<T>(token);
    }
  },
);
