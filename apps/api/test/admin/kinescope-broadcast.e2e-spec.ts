import { randomUUID } from "node:crypto";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { EventLifecycleState } from "@ds/schemas";
import { KinescopeBroadcastCommands } from "../../src/events/kinescope-broadcast.commands.js";
import { FakeKinescopeApi } from "../../src/integrations/kinescope/kinescope-api.fake.js";
import type { KinescopeConfig } from "../../src/integrations/kinescope/kinescope.types.js";
import {
  broadcastConfig,
  BroadcastHarness,
  CDNVIDEO,
  LIVE_PROJECT_ID,
  OTHER_CDNVIDEO,
  PROJECT_ID,
} from "../setup/kinescope-broadcast-harness.js";

// 007 EARS-29, EARS-30, EARS-33, EARS-34 (#5234) — the record of a Kinescope
// broadcast, against the fake Kinescope port and the real database.

const HOUR_MS = 3_600_000;
const inHours = (hours: number) => new Date(Date.now() + hours * HOUR_MS);

describe.skipIf(!process.env.DATABASE_URL || !process.env.IDP_ISSUER)(
  "007 EARS-29…34 the Kinescope broadcast of an event (e2e)",
  () => {
    const fake = new FakeKinescopeApi(PROJECT_ID, LIVE_PROJECT_ID);
    const config = broadcastConfig();
    const asBooted = { ...config };
    let b: BroadcastHarness;

    const creates = () =>
      fake.calls.filter((c) => c.operation === "live.event.create");
    /** The live calls since the last `beforeEach`, without the DRM callback. */
    const liveCalls = () =>
      fake.operations().filter((o) => o.startsWith("live."));
    const count = (operation: string) =>
      fake.operations().filter((o) => o === operation).length;

    beforeAll(async () => {
      b = await BroadcastHarness.boot(fake, config);
    });
    beforeEach(() => {
      Object.assign(config, asBooted);
      fake.calls.length = 0;
    });
    afterEach(async () => {
      vi.restoreAllMocks();
      fake.failing = false;
      fake.listKeepsChanging = false;
      fake.failingDrmAuth = null;
      fake.nextLiveCreates.length = 0;
      await b.cleanup();
      fake.liveEvents.clear();
    });
    afterAll(() => b.h.app.close());

    /** A record in `creating` whose create got no answer. */
    async function unanswered(
      state: "draft" | "published" | "live" = "published",
      outcome: "unknown-created" | "unknown-lost" = "unknown-created",
    ) {
      const id = await b.event(state);
      fake.nextLiveCreates.push(outcome);
      const { body } = await b.create(id);
      expect(body.broadcast).toMatchObject({
        state: "creating",
        outcomeUnknown: true,
      });
      return { id, creationId: (await b.row(id))!.id };
    }

    describe("creating (EARS-29)", () => {
      it("007 EARS-29: the record is committed before the call, and the request carries the creation id, the title and the protection", async () => {
        const id = await b.event("draft", { title: "Клуб кардиологов" });
        const seen: unknown[] = [];
        const send = fake.createLiveEvent.bind(fake);
        vi.spyOn(fake, "createLiveEvent").mockImplementation(async (input) => {
          // Another connection sees it: the transaction is over.
          seen.push(await b.row(id));
          return send(input);
        });
        const { status, body } = await b.create(id);
        expect(status).toBe(200);
        expect(body).toMatchObject({
          available: true,
          broadcast: { state: "ready", failureReason: null },
        });
        const row = (await b.row(id))!;
        expect(seen).toEqual([
          expect.objectContaining({
            id: row.id,
            state: "creating",
            outcome_unknown: true,
            created_by: b.h.adminSub,
          }),
        ]);
        // What the client makes of it (the live project, recurring, automatic start,
        // standard latency, recording) is `kinescope-live.spec.ts`.
        expect(creates()[0]!.arg).toEqual({
          creationId: row.id,
          eventTitle: "Клуб кардиологов",
          protected: true,
        });
        expect(row).toMatchObject({
          outcome_unknown: false,
          lease_until: null,
        });
      });

      it("007 EARS-29: a ready broadcast becomes the stream of a draft and of a published event, and leaves a live one alone", async () => {
        for (const state of ["draft", "published"] as const) {
          for (const stream of [CDNVIDEO, null]) {
            const id = await b.event(state, { stream });
            const before = await b.ifMatch(id);
            await b.create(id);
            expect(await b.stream(id), state).toEqual({
              provider: "kinescope",
              embedRef: (await b.row(id))!.kinescope_event_id,
            });
            // The card's form is outdated by it (EARS-25).
            expect(await b.ifMatch(id)).not.toBe(before);
          }
        }
        const live = await b.event("live");
        const before = await b.ifMatch(live);
        expect((await b.create(live)).body.broadcast?.state).toBe("ready");
        expect(await b.stream(live)).toEqual(CDNVIDEO);
        expect(await b.ifMatch(live)).toBe(before);
      });

      it("007 EARS-29: a second create returns the record and sends nothing, two at once included", async () => {
        const id = await b.event("published");
        const ifMatch = await b.ifMatch(id);
        const [one, two] = await Promise.all([
          b.create(id, ifMatch),
          b.create(id, ifMatch),
        ]);
        expect([one.status, two.status]).toEqual([200, 200]);
        expect(creates()).toHaveLength(1);
        // Read before the stream became Kinescope, as the second press of a double click is.
        const again = await b.create(id, ifMatch);
        expect(again.body.broadcast?.state).toBe("ready");

        const other = await unanswered();
        await b.create(other.id);
        expect(creates()).toHaveLength(2);
      });

      it("007 EARS-29: every other state and a legacy event are refused with nothing written and nothing sent", async () => {
        for (const [state, origin] of [
          ["ended", "platform"],
          ["hidden", "platform"],
          ["cancelled", "platform"],
          ["hidden", "legacy"],
          ["in_archive", "legacy"],
        ] as [EventLifecycleState, "platform" | "legacy"][]) {
          const id = await b.event(state, { origin, stream: null });
          const { status, body } = await b.create(id);
          expect(status, `${origin} ${state}`).toBe(409);
          expect(body).toMatchObject(
            origin === "legacy" ? { code: "INVALID_TRANSITION" } : { state },
          );
          expect(await b.row(id)).toBeUndefined();
        }
        expect(fake.calls).toEqual([]);
      });

      it("007 EARS-29: no precondition is 428, a stale one 412, an unknown event 404", async () => {
        const id = await b.event("published");
        const stale = await b.ifMatch(id);
        await b.configure(id, OTHER_CDNVIDEO);
        expect((await b.create(id, null)).status).toBe(428);
        expect((await b.create(id, stale)).status).toBe(412);
        expect((await b.create(randomUUID())).status).toBe(404);
        expect((await b.create("not-an-id", 'W/"1"')).status).toBe(404);
        expect(await b.row(id)).toBeUndefined();
        expect(fake.calls).toEqual([]);
      });

      it("007 EARS-29: a typed Kinescope reference is a 400 and changes nothing", async () => {
        const { id, kinescopeEventId } = await b.ready();
        await b.configure(id, CDNVIDEO);
        const { status } = await b.configure(id, {
          provider: "kinescope",
          embedRef: kinescopeEventId,
        });
        expect(status).toBe(400);
        expect(await b.stream(id)).toEqual(CDNVIDEO);
      });

      it("007 EARS-29: a stream saved after the create is not replaced by a late ready", async () => {
        const { id } = await unanswered();
        expect((await b.configure(id, OTHER_CDNVIDEO)).status).toBe(200);
        await b.sweep();
        expect((await b.row(id))?.state).toBe("ready");
        expect(await b.stream(id)).toEqual(OTHER_CDNVIDEO);
        expect((await b.configure(id, { provider: "kinescope" })).status).toBe(
          200,
        );
        expect(await b.stream(id)).toMatchObject({ provider: "kinescope" });
      });

      it("007 EARS-29: the same stream saved again counts as a change, and a repeat asks for the newest stream", async () => {
        const id = await b.event("published");
        fake.nextLiveCreates.push("refuse");
        await b.create(id);
        await b.configure(id, CDNVIDEO);
        await b.create(id);
        expect(await b.stream(id)).toMatchObject({ provider: "kinescope" });

        const same = await unanswered();
        await b.configure(same.id, CDNVIDEO);
        await b.sweep();
        expect(await b.stream(same.id)).toEqual(CDNVIDEO);
      });
    });

    describe("a refusal and an unknown outcome (EARS-30)", () => {
      it("007 EARS-30: a refusal is failed with its reason, keeps the stream and repeats under the same id", async () => {
        const id = await b.event("published");
        fake.nextLiveCreates.push("refuse");
        const { body } = await b.create(id);
        expect(body.broadcast).toMatchObject({
          state: "failed",
          failureReason: "refused",
        });
        expect(await b.stream(id)).toEqual(CDNVIDEO);
        const first = (await b.row(id))!;
        await b.sweep();
        expect(creates()).toHaveLength(1);

        expect((await b.create(id)).body.broadcast?.state).toBe("ready");
        expect((await b.row(id))?.id).toBe(first.id);
        expect(creates().map((c) => c.arg)).toEqual(
          Array(2).fill(expect.objectContaining({ creationId: first.id })),
        );
        // Nothing was created by the refusal, so there was nothing to look for.
        expect(count("live.event.list")).toBe(0);
      });

      it("007 EARS-30: after a timeout the event is looked up first; none found is sent again under the same id", async () => {
        const { id, creationId } = await unanswered(
          "published",
          "unknown-lost",
        );
        fake.calls.length = 0;
        expect((await b.check(id)).body.broadcast?.state).toBe("ready");
        expect(liveCalls()).toEqual(["live.event.list", "live.event.create"]);
        expect(creates()[0]!.arg).toMatchObject({ creationId });
        expect(fake.liveEvents.size).toBe(1);
      });

      it("007 EARS-30: one found is adopted, two found leave the earlier one, and nothing is sent", async () => {
        for (const extra of [0, 1]) {
          const { id, creationId } = await unanswered();
          const [first] = fake.liveEvents.keys();
          if (extra)
            await fake.createLiveEvent({
              creationId,
              eventTitle: "Эфир о сердце",
              protected: true,
            });
          fake.calls.length = 0;
          if (extra) await b.sweep();
          else await b.check(id);
          expect((await b.row(id))?.state).toBe("ready");
          expect((await b.row(id))?.kinescope_event_id).toBe(first);
          expect([...fake.liveEvents.keys()]).toEqual([first]);
          expect(creates()).toHaveLength(0);
          expect(await b.stream(id)).toEqual({
            provider: "kinescope",
            embedRef: first,
          });
          fake.liveEvents.clear();
        }
      });

      it("007 EARS-30: a restart in mid-call is looked up, one before the call is sent", async () => {
        const during = await b.event("published");
        const before = await b.event("published");
        vi.spyOn(fake, "createLiveEvent").mockRejectedValue(
          new Error("the process died"),
        );
        vi.spyOn(
          b.broadcasts as unknown as { confirmProtection(): Promise<boolean> },
          "confirmProtection",
        )
          .mockResolvedValueOnce(true)
          .mockRejectedValueOnce(new Error("the process died"));
        await b.create(during);
        await b.create(before);
        expect(await b.row(during)).toMatchObject({
          state: "creating",
          outcome_unknown: true,
        });
        expect(await b.row(before)).toMatchObject({
          state: "creating",
          outcome_unknown: false,
        });
        vi.restoreAllMocks();
        fake.calls.length = 0;
        await b.sweep();
        expect(liveCalls()).toEqual([
          "live.event.list",
          "live.event.create",
          "live.event.create",
        ]);
        for (const id of [during, before])
          expect((await b.row(id))?.state).toBe("ready");
      });

      it("007 EARS-30: a list that cannot be read whole sends nothing and keeps the record creating", async () => {
        const { id } = await unanswered("published", "unknown-lost");
        fake.calls.length = 0;
        fake.listKeepsChanging = true;
        const { status, body } = await b.check(id);
        expect(status).toBe(200);
        expect(body.broadcast).toMatchObject({
          state: "creating",
          outcomeUnknown: true,
        });
        await b.sweep();
        expect(creates()).toHaveLength(0);
      });

      it("007 EARS-30: while the call is under way, another card reads «creating» and not an unknown outcome", async () => {
        const id = await b.event("published");
        const send = fake.createLiveEvent.bind(fake);
        vi.spyOn(fake, "createLiveEvent").mockImplementation(async (input) => {
          const { body } = await b.staff("GET", id, "/kinescope-broadcast");
          expect(body).toMatchObject({
            broadcast: { state: "creating", outcomeUnknown: false },
          });
          return send(input);
        });
        expect((await b.create(id)).body.broadcast?.state).toBe("ready");
      });

      it("007 EARS-30: «Проверить сейчас» answers a ready record as it is and is refused where nothing is being created", async () => {
        const { id } = await b.ready();
        fake.calls.length = 0;
        const { status, body } = await b.check(id);
        expect(status).toBe(200);
        expect(body.broadcast?.state).toBe("ready");
        expect(fake.calls).toEqual([]);
        expect((await b.check(await b.event("draft"))).status).toBe(409);
      });

      it("007 EARS-30: an operator gets an answer before the admin's proxy gives up, and the pass goes on", async () => {
        const commands = b.h.app.get(KinescopeBroadcastCommands);
        const limit = commands.answerLimitMs;
        commands.answerLimitMs = 50;
        let release!: () => void;
        const held = new Promise<void>((r) => (release = r));
        const send = fake.createLiveEvent.bind(fake);
        vi.spyOn(fake, "createLiveEvent").mockImplementation(async (input) => {
          await held;
          return send(input);
        });
        const id = await b.event("published");
        const { status, body } = await b.create(id);
        commands.answerLimitMs = limit;
        expect(status).toBe(200);
        expect(body.broadcast).toMatchObject({
          state: "creating",
          outcomeUnknown: false,
        });
        release();
        await b.broadcasts.drain();
        expect((await b.row(id))?.state).toBe("ready");
      });

      it("007 EARS-30: no answer until the give-up time is failed, during an outage too, and the repeat still looks first", async () => {
        const { id } = await unanswered("published", "unknown-lost");
        fake.failing = true;
        await b.sweep(inHours(23));
        expect((await b.row(id))?.state).toBe("creating");
        await b.sweep(inHours(25));
        expect(await b.row(id)).toMatchObject({
          state: "failed",
          failure_reason: "gave-up",
          outcome_unknown: true,
        });
        fake.failing = false;
        fake.calls.length = 0;
        expect((await b.create(id)).body.broadcast?.state).toBe("ready");
        expect(liveCalls()).toEqual(["live.event.list", "live.event.create"]);
      });

      it("007 EARS-30: the give-up time of a repeat counts from the repeat", async () => {
        const { id } = await unanswered("published", "unknown-lost");
        await b.sweep(inHours(0));
        const again = await unanswered("published", "unknown-lost");
        fake.failing = true;
        await b.sweep(inHours(25));
        await b.h.pool.query(
          "UPDATE event_kinescope_broadcasts SET created_at = now() - interval '30 hours' WHERE event_id = $1",
          [again.id],
        );
        await b.create(again.id);
        await b.sweep();
        expect((await b.row(again.id))?.state).toBe("creating");
        expect((await b.row(id))?.state).toBe("ready");
      });

      it("007 EARS-30: a refused repeat does not forget that an earlier create got no answer", async () => {
        const { id } = await unanswered("published", "unknown-lost");
        fake.nextLiveCreates.push("refuse");
        await b.check(id);
        expect(await b.row(id)).toMatchObject({
          state: "failed",
          failure_reason: "refused",
          outcome_unknown: true,
        });
      });

      it("007 EARS-30: a late duplicate is deleted within 24 hours of ready, and not looked for after", async () => {
        const id = await b.event("published");
        fake.nextLiveCreates.push("late-duplicate");
        await b.create(id);
        const kept = (await b.row(id))!.kinescope_event_id;
        fake.releaseLateDuplicates();
        expect(fake.liveEvents.size).toBe(2);
        await b.sweep(inHours(23));
        expect([...fake.liveEvents.keys()]).toEqual([kept]);
        expect((await b.row(id))?.kinescope_event_id).toBe(kept);
        fake.calls.length = 0;
        await b.sweep(inHours(25));
        expect(count("live.event.list")).toBe(0);
      });

      it("007 EARS-30: in a pass that has run for long, a record still gets a whole lease", async () => {
        const { id, creationId } = await unanswered(
          "published",
          "unknown-lost",
        );
        const send = fake.createLiveEvent.bind(fake);
        vi.spyOn(fake, "createLiveEvent").mockImplementation(async (input) => {
          expect((await b.row(id))!.lease_until!.getTime()).toBeGreaterThan(
            Date.now() + 60_000,
          );
          // So «Проверить сейчас» meets the lease and sends no second create.
          await b.check(id);
          return send(input);
        });
        // The records before this one have taken three minutes.
        await b.sweep(new Date(Date.now() - 3 * 60_000));
        expect(
          creates().filter(
            (c) => (c.arg as { creationId: string }).creationId === creationId,
          ),
        ).toHaveLength(2);
        expect((await b.row(id))?.state).toBe("ready");
      });

      it("007 EARS-30: the recorded event is never deleted as a duplicate, even when another pass recorded it meanwhile", async () => {
        const { id, creationId } = await unanswered();
        const [earlier] = fake.liveEvents.keys();
        await fake.createLiveEvent({
          creationId,
          eventTitle: "Эфир о сердце",
          protected: true,
        });
        const recorded = [...fake.liveEvents.keys()].at(-1)!;
        const list = fake.listLiveEventsByCreationId.bind(fake);
        vi.spyOn(fake, "listLiveEventsByCreationId").mockImplementationOnce(
          async (asked) => {
            const found = await list(asked);
            await b.h.pool.query(
              `UPDATE event_kinescope_broadcasts
                  SET state = 'ready', kinescope_event_id = $2, outcome_unknown = false, ready_at = now()
                WHERE event_id = $1`,
              [id, recorded],
            );
            return found;
          },
        );
        await b.check(id);
        expect([...fake.liveEvents.keys()]).toEqual([recorded]);
        expect(recorded).not.toBe(earlier);
        expect((await b.row(id))?.kinescope_event_id).toBe(recorded);
      });

      it("007 EARS-30: one record is worked by one pass at a time", async () => {
        const { id, creationId } = await unanswered(
          "published",
          "unknown-lost",
        );
        fake.calls.length = 0;
        await Promise.all([b.check(id), b.check(id), b.sweep()]);
        expect(creates()).toHaveLength(1);
        await b.h.pool.query(
          "UPDATE event_kinescope_broadcasts SET lease_until = now() + interval '1 minute' WHERE id = $1",
          [creationId],
        );
        fake.calls.length = 0;
        await b.sweep();
        expect(liveCalls()).toEqual([]);
      });
    });

    describe("the end of the event (EARS-33)", () => {
      const close = (id: string) => b.staff("POST", id, "/close");
      const cancel = (id: string) =>
        b.staff("POST", id, "/cancel", { payload: { reason: "other" } });
      const transition = (id: string) =>
        b.staff("POST", id, "/transition", { payload: { to: "ended" } });

      it("007 EARS-33: the close, the generic transition and the cancellation end the stream and then delete the event", async () => {
        for (const [state, end] of [
          ["live", close],
          ["live", transition],
          ["draft", cancel],
          ["published", cancel],
        ] as const) {
          const { id, kinescopeEventId } = await b.ready(state);
          fake.setOnAir(kinescopeEventId);
          fake.calls.length = 0;
          expect((await end(id)).status).toBe(200);
          await b.broadcasts.drain();
          expect(await b.row(id)).toMatchObject({
            state: "finished",
            kinescope_event_id: kinescopeEventId,
          });
          expect(liveCalls().slice(0, 2)).toEqual([
            "live.stream.complete",
            "live.event.delete",
          ]);
          expect(fake.liveEvents.size).toBe(0);
          // Only the events of the live project are touched, never a recording.
          expect(
            fake.operations().filter((o) => o.startsWith("video.")),
          ).toEqual([]);
        }
      });

      it("007 EARS-33: also when the event plays another provider at that moment", async () => {
        const { id, kinescopeEventId } = await b.ready("live");
        fake.setOnAir(kinescopeEventId);
        expect(await b.stream(id)).toEqual(CDNVIDEO);
        await close(id);
        await b.broadcasts.drain();
        expect(fake.liveEvents.size).toBe(0);
        expect(await b.stream(id)).toEqual(CDNVIDEO);
      });

      it("007 EARS-33: no running stream and an event already deleted count as done", async () => {
        const silent = await b.ready("live");
        await close(silent.id);
        await b.broadcasts.drain();
        expect((await b.row(silent.id))?.state).toBe("finished");

        const gone = await b.ready("live");
        fake.liveEvents.delete(gone.kinescopeEventId);
        await close(gone.id);
        await b.broadcasts.drain();
        expect((await b.row(gone.id))?.state).toBe("finished");
      });

      it("007 EARS-33: a silent Kinescope fails neither command, and the finish is repeated until it is confirmed", async () => {
        for (const [state, end] of [
          ["live", close],
          ["published", cancel],
        ] as const) {
          const { id } = await b.ready(state);
          fake.failing = true;
          expect((await end(id)).status).toBe(200);
          await b.broadcasts.drain();
          expect((await b.row(id))?.state).toBe("finishing");
          await b.sweep(inHours(48));
          expect((await b.row(id))?.state).toBe("finishing");
          fake.failing = false;
          await b.sweep(inHours(49));
          expect((await b.row(id))?.state).toBe("finished");
          expect(fake.liveEvents.size).toBe(0);
        }
      });

      it("007 EARS-33: the close does not wait for Kinescope", async () => {
        const { id } = await b.ready("live");
        let release!: () => void;
        const held = new Promise<void>((r) => (release = r));
        vi.spyOn(fake, "endLiveStream").mockImplementation(async () => {
          await held;
          return "ended";
        });
        expect((await close(id)).status).toBe(200);
        expect((await b.row(id))?.state).toBe("finishing");
        release();
        await b.broadcasts.drain();
        expect((await b.row(id))?.state).toBe("finished");
      });

      it("007 EARS-33: a creation found after the close is finished and never becomes the stream", async () => {
        const { id } = await unanswered("published");
        fake.failing = true;
        await cancel(id);
        await b.broadcasts.drain();
        expect((await b.row(id))?.state).toBe("finishing");
        fake.failing = false;
        await b.sweep();
        expect((await b.row(id))?.state).toBe("finished");
        expect(fake.liveEvents.size).toBe(0);
        expect(await b.stream(id)).toEqual(CDNVIDEO);
      });

      it("007 EARS-33: an answer that arrives after the close is finished by the same pass", async () => {
        const id = await b.event("published");
        const send = fake.createLiveEvent.bind(fake);
        vi.spyOn(fake, "createLiveEvent").mockImplementation(async (input) => {
          expect((await cancel(id)).status).toBe(200);
          return send(input);
        });
        await b.create(id);
        await b.broadcasts.drain();
        expect((await b.row(id))?.state).toBe("finished");
        expect(fake.liveEvents.size).toBe(0);
        expect(await b.stream(id)).toEqual(CDNVIDEO);
      });

      it("007 EARS-33: a creation not found after the close is never sent again and fails after 24 hours", async () => {
        const { id } = await unanswered("published", "unknown-lost");
        fake.calls.length = 0;
        await cancel(id);
        await b.broadcasts.drain();
        await b.sweep(inHours(23));
        expect((await b.row(id))?.state).toBe("finishing");
        await b.sweep(inHours(25));
        expect(await b.row(id)).toMatchObject({
          state: "failed",
          failure_reason: "not-found",
        });
        expect(creates()).toHaveLength(0);
      });

      it("007 EARS-33: a failed record is finished only when its outcome is unknown", async () => {
        const known = await b.event("published");
        fake.nextLiveCreates.push("refuse");
        await b.create(known);
        fake.calls.length = 0;
        await cancel(known);
        await b.broadcasts.drain();
        expect((await b.row(known))?.state).toBe("failed");
        expect(fake.calls).toEqual([]);

        const unknown = await unanswered("published");
        fake.failing = true;
        await b.sweep(inHours(25));
        fake.failing = false;
        expect((await b.row(unknown.id))?.state).toBe("failed");
        await cancel(unknown.id);
        await b.broadcasts.drain();
        expect((await b.row(unknown.id))?.state).toBe("finished");
        expect(fake.liveEvents.size).toBe(0);
      });

      it("007 EARS-33: a new title and start, a switch, the publication and the opening call nothing in Kinescope", async () => {
        const { id, kinescopeEventId } = await b.ready("draft");
        const before = (await b.row(id))!;
        fake.calls.length = 0;
        for (const step of [
          () => b.staff("POST", id, "/publish"),
          // The start moves on a published event: a reschedule (EARS-19).
          () =>
            b.edit(id, { title: "Другое", startsAtMsk: "2027-03-04T19:30" }),
          () => b.configure(id, CDNVIDEO),
          () => b.staff("POST", id, "/open"),
          () => b.configure(id, { provider: "kinescope" }),
        ])
          expect((await step()).status).toBe(200);
        await b.broadcasts.drain();
        expect(fake.calls).toEqual([]);
        expect(await b.row(id)).toEqual(before);
        expect(await b.stream(id)).toEqual({
          provider: "kinescope",
          embedRef: kinescopeEventId,
        });
      });
    });

    it("007 EARS-33: a copy has no broadcast and gets its own", async () => {
      const source = await b.ready("published");
      const before = creates().length;
      const copied = await b.staff<{ id: string }>("POST", source.id, "/copy", {
        payload: { startsAt: "2027-03-04T16:30:00.000Z" },
      });
      expect(copied.status, JSON.stringify(copied.body)).toBe(201);
      const { id } = b.owns(copied.body);
      expect(await b.row(id)).toBeUndefined();
      expect(creates()).toHaveLength(before);
      await b.create(id);
      const own = (await b.row(id))!;
      expect(own.state).toBe("ready");
      expect(own.kinescope_event_id).not.toBe(source.kinescopeEventId);
      expect(fake.liveEvents.size).toBe(2);
    });

    describe("the environments (EARS-34)", () => {
      const withConfig = (over: Partial<KinescopeConfig>) =>
        Object.assign(config, asBooted, over);

      it("007 EARS-34: without a live project Kinescope is not offered and the command is refused", async () => {
        withConfig({ liveProjectId: null });
        const id = await b.event("published");
        const read = await b.staff("GET", id, "/kinescope-broadcast");
        expect(read.body).toEqual({ available: false, broadcast: null });
        const { status, body } = await b.create(id);
        expect(status).toBe(409);
        expect(body).toMatchObject({ code: "KINESCOPE_NOT_CONFIGURED" });
        expect(await b.row(id)).toBeUndefined();
        expect(fake.calls).toEqual([]);
      });

      it("007 EARS-34: production without the callback or the signing key is refused and sends nothing", async () => {
        for (const missing of [{ drmCallback: null }, { drmJwtKey: null }]) {
          withConfig({ production: true, ...missing });
          const id = await b.event("published");
          const { status, body } = await b.create(id);
          expect(status).toBe(409);
          expect(body).toMatchObject({ code: "KINESCOPE_NOT_CONFIGURED" });
          expect(await b.row(id)).toBeUndefined();
        }
        expect(fake.calls).toEqual([]);
        withConfig({ production: true });
        await b.ready("published");
      });

      it("007 EARS-34: only an environment without a callback creates a broadcast without protection", async () => {
        withConfig({ drmCallback: null });
        await b.ready("published");
        expect(creates()[0]!.arg).toMatchObject({ protected: false });
        expect(count("drm.live-project-auth.put")).toBe(0);
      });

      it("007 EARS-34: a callback that Kinescope does not confirm creates nothing; a confirmed one is asked once in a process", async () => {
        Object.assign(b.broadcasts, { protectionConfirmed: false });
        fake.failingDrmAuth = "live";
        const id = await b.event("published");
        expect((await b.create(id)).body.broadcast).toMatchObject({
          state: "failed",
          failureReason: "protection-not-confirmed",
          outcomeUnknown: false,
        });
        expect(creates()).toHaveLength(0);
        fake.failingDrmAuth = null;
        expect((await b.create(id)).body.broadcast?.state).toBe("ready");
        await b.ready("published");
        expect(count("drm.live-project-auth.put")).toBe(2);
        expect(fake.operations().indexOf("live.event.create")).toBeGreaterThan(
          fake.operations().lastIndexOf("drm.live-project-auth.put"),
        );
      });
    });
  },
);
