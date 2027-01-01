import { inspect } from "node:util";
import { ConsoleLogger } from "@nestjs/common";
import * as Sentry from "@sentry/node";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { KinescopeIngest } from "@ds/schemas";
import {
  FAKE_SERVER,
  FAKE_SRT_PASSPHRASE,
  FAKE_STREAM_KEY,
  KinescopeDouble,
} from "../../../../packages/e2e/doubles/kinescope-api.mjs";
import { call, DEVICE, doctor, staffSession } from "../learning/harness.js";
import { adminHeaders } from "../setup/admin-session.js";
import {
  broadcastConfig,
  BroadcastHarness,
  CDNVIDEO,
  clientOver,
} from "../setup/kinescope-broadcast-harness.js";

// 007 EARS-31 (#5234) — the server and the stream key. The api runs its own client
// over an HTTP double whose every answer about a live event carries the known fake
// secrets, as Kinescope's answers do; the double refuses with a text that quotes the
// key too. So whatever passes an answer on would be found here.

vi.mock("@sentry/node", { spy: true });

const SECRETS = [FAKE_STREAM_KEY, FAKE_SRT_PASSPHRASE];
const INGEST = "/kinescope-broadcast/ingest";

describe.skipIf(!process.env.DATABASE_URL || !process.env.IDP_ISSUER)(
  "007 EARS-31 the server and the stream key (e2e)",
  () => {
    const double = new KinescopeDouble();
    let b: BroadcastHarness;
    let printed = "";

    /** Everything the process writes from now on. */
    function capture() {
      printed = "";
      for (const stream of [process.stdout, process.stderr]) {
        const write = stream.write.bind(stream) as (chunk: unknown) => boolean;
        vi.spyOn(stream, "write").mockImplementation((chunk: unknown) => {
          printed += String(chunk);
          return write(chunk);
        });
      }
      for (const level of ["log", "info", "warn", "error", "debug"] as const)
        vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
          printed += inspect(args, { depth: 10 });
        });
    }

    /** Every function of the Sentry SDK: whatever the api may hand over to it. */
    const sentryCalls = () =>
      Object.values(Sentry).filter((value) => vi.isMockFunction(value));

    /** The tables of the database that hold one of the secrets, by name. */
    async function tablesWithASecret(): Promise<string[]> {
      const { rows } = await b.h.pool.query<{ name: string }>(
        `SELECT quote_ident(schemaname) || '.' || quote_ident(tablename) AS name
           FROM pg_tables WHERE schemaname NOT IN ('pg_catalog', 'information_schema')`,
      );
      expect(rows.map((r) => r.name)).toEqual(
        expect.arrayContaining([
          "public.event_kinescope_broadcasts",
          "public.stream_config",
          "public.idempotency_keys",
        ]),
      );
      const holding: string[] = [];
      for (const { name } of rows) {
        const found = await b.h.pool.query(
          `SELECT 1 FROM ${name} AS t
            WHERE strpos(t::text, $1) > 0 OR strpos(t::text, $2) > 0 LIMIT 1`,
          SECRETS,
        );
        if (found.rowCount) holding.push(name);
      }
      return holding;
    }

    const shownRows = async (id: string) =>
      (
        await b.h.pool.query<{ subject_id: string; metadata: unknown }>(
          `SELECT subject_id, metadata FROM audit_ledger
            WHERE event_type = 'event.stream_key_shown' AND metadata->>'aggregateId' = $1`,
          [id],
        )
      ).rows;

    beforeAll(async () => {
      b = await BroadcastHarness.boot(clientOver(double), broadcastConfig());
      // The testing module prints errors only; the api prints every level.
      b.h.app.useLogger(new ConsoleLogger({ colors: false }));
    });
    afterEach(async () => {
      vi.restoreAllMocks();
      double.plan = {
        silent: false,
        lookupSilent: false,
        drmRefused: false,
        creates: [],
      };
      await b.cleanup();
    });
    afterAll(() => b.h.app.close());

    it("007 EARS-31: the key is found in no table, log line, audit row, error or other read", async () => {
      capture();
      for (const call of sentryCalls()) call.mockClear();
      const answers: string[] = [];
      const other = async (
        reply: Promise<{ body: unknown; status: number }>,
      ) => {
        const { body, status } = await reply;
        answers.push(JSON.stringify(body));
        return status;
      };

      // A refusal that quotes the key, a repeat without an answer, the lookup, the
      // confirmation: every path an answer of Kinescope takes.
      const id = await b.event("published");
      double.plan.creates = ["refuse", "created"];
      expect(await other(b.create(id))).toBe(200);
      expect((await b.row(id))?.state).toBe("failed");
      expect(await other(b.create(id))).toBe(200);
      expect((await b.row(id))?.outcome_unknown).toBe(true);
      expect(await other(b.check(id))).toBe(200);
      expect((await b.row(id))?.state).toBe("ready");

      const shown = await b.staff<KinescopeIngest>("POST", id, INGEST);
      expect(shown.status).toBe(200);
      expect(shown.body).toEqual({
        server: FAKE_SERVER,
        streamKey: FAKE_STREAM_KEY,
      });

      double.plan.silent = true;
      expect(await other(b.staff("POST", id, INGEST))).toBe(503);
      double.plan.silent = false;

      expect(await other(b.staff("GET", id, ""))).toBe(200);
      expect(await other(b.staff("GET", id, "/kinescope-broadcast"))).toBe(200);
      expect(await other(b.configure(id, CDNVIDEO))).toBe(200);
      expect(await other(b.configure(id, { provider: "kinescope" }))).toBe(200);
      expect(await other(b.staff("POST", id, "/open"))).toBe(200);
      const viewer = await doctor(b.h);
      const { rows } = await b.h.pool.query<{ slug: string }>(
        "SELECT slug FROM events WHERE id = $1",
        [id],
      );
      const slug = rows[0]!.slug;
      await b.h.pool.query(
        "INSERT INTO registrations (event_id, user_id) VALUES ($1, $2)",
        [id, viewer.personId],
      );
      await other(call(b.h, "GET", `/events/${slug}/room`, viewer.headers));
      await other(call(b.h, "GET", `/public/events/${slug}`));
      await b.sweep();
      expect(await other(b.staff("POST", id, "/close"))).toBe(200);
      await b.broadcasts.drain();
      expect((await b.row(id))?.state).toBe("finished");

      for (const secret of SECRETS) {
        expect(answers.join("\n")).not.toContain(secret);
        expect(printed).not.toContain(secret);
        expect(
          inspect(
            sentryCalls().map((call) => call.mock.calls),
            { depth: 10, maxArrayLength: null },
          ),
        ).not.toContain(secret);
      }
      expect(sentryCalls()).toContain(Sentry.captureMessage);
      // The capture itself works: the calls about the key are in the log.
      expect(printed).toContain("live.event.ingest");
      expect(await tablesWithASecret()).toEqual([]);
    });

    it("007 EARS-31: both roles that edit the stream get them with no-store, and each showing leaves one audit row without the key", async () => {
      const { id } = await b.ready("draft");
      const director = await staffSession(b.h, ["broadcast_director"]);
      for (const [n, sid] of [b.h.adminSid, director].entries()) {
        const res = await b.h.app.inject({
          method: "POST",
          url: `/v1/admin/events/${id}${INGEST}`,
          headers: { ...DEVICE, ...adminHeaders(sid) },
        });
        expect(res.statusCode, res.body).toBe(200);
        expect(res.headers["cache-control"]).toBe("no-store");
        expect(res.json()).toEqual({
          server: FAKE_SERVER,
          streamKey: FAKE_STREAM_KEY,
        });
        expect(await shownRows(id)).toHaveLength(n + 1);
      }
      const rows = await shownRows(id);
      // Whatever order the ledger answers in.
      expect(rows).toContainEqual({
        subject_id: b.h.adminSub,
        metadata: { aggregateId: id },
      });
      for (const { metadata } of rows)
        expect(metadata).toEqual({ aggregateId: id });
      expect(new Set(rows.map((r) => r.subject_id)).size).toBe(2);
    });

    it("007 EARS-31: another staff account, a doctor and a guest are refused alike, with and without a broadcast", async () => {
      const withOne = (await b.ready()).id;
      const without = await b.event("published");
      const editor = await staffSession(b.h, ["learning_rules_editor"]);
      const viewer = await doctor(b.h);
      const before = double.calls.length;
      const refusals: Record<string, unknown[]> = {};
      for (const [who, ask] of Object.entries({
        staff: (id: string) => b.staff("POST", id, INGEST, { sid: editor }),
        doctor: (id: string) =>
          call(b.h, "POST", `/admin/events/${id}${INGEST}`, viewer.headers),
        guest: (id: string) =>
          call(b.h, "POST", `/admin/events/${id}${INGEST}`),
      })) {
        refusals[who] = [];
        for (const id of [withOne, without]) {
          const { status, body } = await ask(id);
          expect([401, 403], who).toContain(status);
          refusals[who].push({ status, body });
        }
        expect(refusals[who][0], who).toEqual(refusals[who][1]);
      }
      expect(double.calls).toHaveLength(before);
      expect(await shownRows(withOne)).toHaveLength(0);
    });

    it("007 EARS-31: a silent Kinescope is a 503 with nothing shown and no audit row", async () => {
      const { id } = await b.ready();
      double.plan.silent = true;
      const res = await b.staff("POST", id, INGEST);
      expect(res.status).toBe(503);
      expect(res.body).toMatchObject({ code: "KINESCOPE_UNAVAILABLE" });
      expect(await shownRows(id)).toHaveLength(0);
    });

    it("007 EARS-31: nothing is shown before the broadcast is ready or after the event is over", async () => {
      const id = await b.event("published");
      for (const creates of [[], ["refuse"]] as const) {
        if (creates.length) {
          double.plan.creates = [...creates];
          await b.create(id);
        }
        const res = await b.staff("POST", id, INGEST);
        expect(res.status).toBe(409);
        expect(res.body).toMatchObject({
          code: "KINESCOPE_BROADCAST_NOT_READY",
        });
      }
      const over = await b.ready("live");
      await b.staff("POST", over.id, "/close");
      await b.broadcasts.drain();
      const before = double.calls.length;
      const res = await b.staff("POST", over.id, INGEST);
      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({ state: "ended" });
      expect(double.calls).toHaveLength(before);
      expect(await shownRows(over.id)).toHaveLength(0);
    });
  },
);
