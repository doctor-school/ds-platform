import { randomBytes, randomUUID } from "node:crypto";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { RoomConfigSchema } from "@ds/schemas";
import {
  signDrmToken,
  verifyDrmToken,
} from "../../src/integrations/kinescope/drm-token.js";
import { FakeKinescopeApi } from "../../src/integrations/kinescope/kinescope-api.fake.js";
import { KinescopeLiveState } from "../../src/integrations/kinescope/kinescope-live-state.js";
import {
  KINESCOPE_API,
  KINESCOPE_CONFIG,
  type KinescopeConfig,
} from "../../src/integrations/kinescope/kinescope.types.js";
import {
  bootHarness,
  DEVICE,
  doctor,
  type Harness,
} from "../learning/harness.js";
import { eventClassificationSql } from "../setup/event-classification.js";
import { deleteEventFixture } from "../setup/fixture-cleanup.js";

// 006 EARS-20 — the room read of a broadcast: the event id and the viewer token
// go to an admitted caller only.
//
// 006 EARS-21 — `drm-auth` for a broadcast, over HTTP and the real database:
// the token of the event AND an event in `live` whose stream it is. The clock
// of the held state is the test's; the database is slowed and failed at the
// pool, so other suites on the same database are not touched.

const KEY = randomBytes(32);
const CREDENTIALS = { login: "kinescope-drm", password: randomUUID() };
const HOLD_MS = 5_000;
const HOUR_MS = 3_600_000;

const basic = (c: { login: string; password: string }): string =>
  `Basic ${Buffer.from(`${c.login}:${c.password}`).toString("base64")}`;

const deferred = () => {
  let release!: () => void;
  const done = new Promise<void>((r) => (release = r));
  return { done, release };
};

describe.skipIf(!process.env.DATABASE_URL || !process.env.IDP_ISSUER)(
  "006 EARS-20 / EARS-21 the viewer token of a Kinescope broadcast (e2e)",
  () => {
    let h: Harness;
    let state: KinescopeLiveState;
    let config: KinescopeConfig;
    let clock = 0;
    const eventIds: string[] = [];

    beforeAll(async () => {
      const fake = new FakeKinescopeApi(randomUUID(), randomUUID());
      config = {
        apiToken: "test-token-never-sent",
        projectId: fake.projectId,
        liveProjectId: fake.liveProjectId,
        drmCallback: null,
        drmAuthCredentials: CREDENTIALS,
        drmJwtKey: KEY,
        drmTokenTtlSec: 900,
        liveDrmTokenTtlSec: 43_200,
        liveStateHoldMs: HOLD_MS,
        webhookCredentials: null,
        applyAccountSettings: false,
        webhookUrl: null,
        production: false,
        reconcileEveryMin: 24 * 60,
        handoffGiveUpHours: 24,
      };
      h = await bootHarness((b) =>
        b
          .overrideProvider(KINESCOPE_CONFIG)
          .useValue(config)
          .overrideProvider(KINESCOPE_API)
          .useValue(fake),
      );
      state = h.app.get(KinescopeLiveState, { strict: false });
      state.now = () => clock;
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    afterAll(async () => {
      for (const id of eventIds) await deleteEventFixture(h.pool, id);
      await h?.close();
    });

    /** An event in `live` whose stream is a Kinescope event of its own. */
    async function broadcast(
      eventState = "live",
    ): Promise<{ id: string; ref: string; slug: string }> {
      const id = randomUUID();
      const ref = randomUUID();
      const slug = `kin21-${id.slice(0, 8)}`;
      await h.pool.query(
        `INSERT INTO events
           (id, slug, title, school, starts_at, duration_min, description,
            specialties, state, kind_id, audience)
         VALUES ($1,$2,'Эфир','Кардиология сегодня',now(),90,'Описание',
            ARRAY['cardiology'],$3, ${eventClassificationSql()})`,
        [id, slug, eventState],
      );
      eventIds.push(id);
      await h.pool.query(
        "INSERT INTO stream_config (event_id, provider, embed_ref) VALUES ($1,'kinescope',$2)",
        [id, ref],
      );
      return { id, ref, slug };
    }

    const setState = (id: string, to: string) =>
      h.pool.query("UPDATE events SET state = $2 WHERE id = $1", [id, to]);

    const cancel = (id: string) =>
      h.pool.query(
        `UPDATE events SET state = 'cancelled', cancelled_from = 'published',
           cancellation_reason = 'other' WHERE id = $1`,
        [id],
      );

    async function post(body: unknown, authorization = basic(CREDENTIALS)) {
      const res = await h.app.inject({
        method: "POST",
        url: "/v1/integrations/kinescope/drm-auth",
        headers: { "content-type": "application/json", authorization },
        payload: JSON.stringify(body),
      });
      return res.statusCode;
    }

    const token = (vid: string) => signDrmToken(KEY, vid, 43_200);

    /** What Kinescope sends: exactly these five fields. */
    const ask = (
      id: string,
      over: Record<string, unknown> = {},
      authorization?: string,
    ) =>
      post(
        {
          id,
          ip: "203.0.113.9",
          type: "live",
          token: token(id),
          user_agent: "Kinescope/1.0",
          ...over,
        },
        authorization,
      );

    /**
     * The reads of the state of a broadcast. `gate` holds the ANSWER back: the
     * database has read already, as a slow network would leave it.
     */
    function watchReads(
      behaviour: {
        gate?: Promise<void>;
        fail?: boolean;
        onRead?: () => void;
      } = {},
    ): { count: number } {
      const reads = { count: 0 };
      const real = h.pool.query.bind(h.pool) as (...a: unknown[]) => unknown;
      vi.spyOn(h.pool, "query").mockImplementation(((...args: unknown[]) => {
        const q = args[0] as string | { text?: string };
        const text = typeof q === "string" ? q : (q.text ?? "");
        if (!/^\s*select[\s\S]*"stream_config"/i.test(text)) {
          return real(...args);
        }
        reads.count += 1;
        if (behaviour.fail) {
          return Promise.reject(new Error("database down"));
        }
        return Promise.resolve(real(...args)).then(async (result) => {
          behaviour.onRead?.();
          await behaviour.gate;
          return result;
        });
      }) as never);
      return reads;
    }

    const readRoom = (slug: string, headers: Record<string, string>) =>
      h.app.inject({ method: "GET", url: `/v1/events/${slug}/room`, headers });

    /** An open broadcast and a doctor registered for it through the 005 command. */
    async function watched() {
      const b = await broadcast("published");
      const viewer = await doctor(h);
      const registered = await h.app.inject({
        method: "POST",
        url: `/v1/events/${b.slug}/registration`,
        headers: viewer.headers,
      });
      expect(registered.statusCode, registered.payload).toBe(200);
      await setState(b.id, "live");
      return { ...b, viewer };
    }

    it("006 EARS-20: a registered doctor's read carries the event id and a token of a whole broadcast bound to it, and Kinescope's question with it is answered 200", async () => {
      const b = await watched();
      const res = await readRoom(b.slug, b.viewer.headers);
      expect(res.statusCode, res.payload).toBe(200);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      const { stream } = RoomConfigSchema.parse(res.json());
      expect(stream).toMatchObject({ provider: "kinescope", embedRef: b.ref });
      const { value, expiresInSec } = stream!.viewerToken!;
      expect(expiresInSec).toBe(43_200);
      const verdict = verifyDrmToken(KEY, value, b.ref);
      if (!verdict.ok) throw new Error(verdict.reason);
      expect(verdict.claims.exp - verdict.claims.iat).toBe(43_200);
      expect(await ask(b.ref, { token: value })).toBe(200);
    });

    it("006 EARS-20: the claims of the token name no person, and every read signs its own", async () => {
      const b = await watched();
      const read = async () => {
        const res = await readRoom(b.slug, b.viewer.headers);
        const token = RoomConfigSchema.parse(res.json()).stream!.viewerToken!;
        return JSON.parse(
          Buffer.from(token.value.split(".")[1]!, "base64url").toString(),
        ) as Record<string, unknown>;
      };
      const [first, second] = [await read(), await read()];
      expect(Object.keys(first).sort()).toEqual(["exp", "iat", "pid", "vid"]);
      expect(JSON.stringify(first)).not.toContain(b.viewer.personId);
      expect(first.pid).not.toBe(second.pid);
    });

    it("006 EARS-20: a guest, an unregistered doctor and a room that is not open get neither the token nor the event id", async () => {
      const b = await watched();
      const stranger = await doctor(h);
      const refusals: [number, Record<string, string>, string?][] = [
        [401, DEVICE],
        [403, stranger.headers],
        [409, b.viewer.headers, "ended"],
        [409, b.viewer.headers, "published"],
      ];
      for (const [status, headers, state] of refusals) {
        if (state) await setState(b.id, state);
        const res = await readRoom(b.slug, headers);
        expect(res.statusCode, state).toBe(status);
        expect(res.payload).not.toContain(b.ref);
        expect(res.payload).not.toContain("viewerToken");
      }
    });

    it("006 EARS-20: the public read of the event names neither the event id nor a token", async () => {
      const b = await watched();
      const res = await h.app.inject({
        method: "GET",
        url: `/v1/public/events/${b.slug}`,
      });
      expect(res.statusCode).toBe(200);
      expect(res.payload).not.toContain(b.ref);
      expect(res.payload).not.toContain("viewerToken");
    });

    it("006 EARS-20: another provider's stream has no token, and neither has Kinescope's without a signing key", async () => {
      const b = await watched();
      const token = async () => {
        const res = await readRoom(b.slug, b.viewer.headers);
        return RoomConfigSchema.parse(res.json()).stream!.viewerToken;
      };
      config.drmJwtKey = null;
      try {
        expect(await token()).toBeNull();
      } finally {
        config.drmJwtKey = KEY;
      }
      await h.pool.query(
        "UPDATE stream_config SET provider = 'youtube', embed_ref = 'dQw4w9WgXcQ' WHERE event_id = $1",
        [b.id],
      );
      expect(await token()).toBeNull();
    });

    it("006 EARS-21: the broadcast's own token plays while the event is live", async () => {
      const b = await broadcast();
      expect(await ask(b.ref)).toBe(200);
    });

    it("006 EARS-21: a wrong credential, no token, an expired, a foreign-signed, another event's and a lesson's token are refused before the database is read", async () => {
      const b = await broadcast();
      const other = await broadcast();
      const reads = watchReads();
      expect(
        await ask(b.ref, {}, basic({ ...CREDENTIALS, password: "nope" })),
      ).toBe(403);
      for (const bad of [
        undefined,
        signDrmToken(KEY, b.ref, 60, Date.now() - HOUR_MS),
        signDrmToken(randomBytes(32), b.ref, 900),
        token(other.ref),
        token(randomUUID()),
      ]) {
        expect(await ask(b.ref, { token: bad })).toBe(403);
      }
      expect(reads.count).toBe(0);
    });

    it("006 EARS-21: a held state never replaces the check of the token", async () => {
      const b = await broadcast();
      expect(await ask(b.ref)).toBe(200);
      const reads = watchReads();
      expect(await ask(b.ref)).toBe(200);
      expect(
        await ask(b.ref, {
          token: signDrmToken(KEY, b.ref, 60, Date.now() - HOUR_MS),
        }),
      ).toBe(403);
      expect(
        await ask(b.ref, {}, basic({ ...CREDENTIALS, password: "nope" })),
      ).toBe(403);
      expect(reads.count).toBe(0);
    });

    it("006 EARS-21: a room that is not open and a Kinescope event no event names are refused", async () => {
      for (const s of ["draft", "published", "ended", "hidden"]) {
        const b = await broadcast(s);
        expect(await ask(b.ref), s).toBe(403);
      }
      expect(await ask(randomUUID())).toBe(403);
    });

    it("006 EARS-21: a closed room, a cancelled event, a switched and a retired stream stop the token when the hold is over", async () => {
      const ends: ((b: { id: string }) => Promise<unknown>)[] = [
        (b) => setState(b.id, "ended"),
        (b) => cancel(b.id),
        (b) =>
          h.pool.query(
            "UPDATE stream_config SET provider = 'youtube', embed_ref = 'dQw4w9WgXcQ' WHERE event_id = $1",
            [b.id],
          ),
        (b) =>
          h.pool.query(
            "UPDATE stream_config SET embed_ref = $2 WHERE event_id = $1",
            [b.id, randomUUID()],
          ),
        (b) =>
          h.pool.query(
            "UPDATE stream_config SET record_status = 'retired', deleted_at = now() WHERE event_id = $1",
            [b.id],
          ),
      ];
      for (const end of ends) {
        const b = await broadcast();
        expect(await ask(b.ref)).toBe(200);
        await end(b);
        clock += HOLD_MS - 1;
        expect(await ask(b.ref)).toBe(200);
        clock += 1;
        expect(await ask(b.ref)).toBe(403);
      }
    });

    it("006 EARS-21: a «no» is not held, so a room that has just opened plays at once", async () => {
      const b = await broadcast("published");
      expect(await ask(b.ref)).toBe(403);
      await setState(b.id, "live");
      expect(await ask(b.ref)).toBe(200);
    });

    it("006 EARS-21: a failed read refuses, also when a held state has just expired, and is not held", async () => {
      const b = await broadcast();
      expect(await ask(b.ref)).toBe(200);
      watchReads({ fail: true });
      clock += HOLD_MS;
      expect(await ask(b.ref)).toBe(403);
      vi.restoreAllMocks();
      expect(await ask(b.ref)).toBe(200);
    });

    it("006 EARS-21: a read longer than 2 seconds refuses, and its late «yes» is not held", async () => {
      const b = await broadcast();
      const gate = deferred();
      watchReads({ gate: gate.done });
      const started = Date.now();
      expect(await ask(b.ref)).toBe(403);
      expect(Date.now() - started).toBeLessThan(4_000);
      gate.release();
      await setState(b.id, "ended");
      vi.restoreAllMocks();
      expect(await ask(b.ref)).toBe(403);
    });

    it("006 EARS-21: the hold counts from the start of a read, also when the room closes before its answer", async () => {
      const b = await broadcast();
      const read = deferred();
      const gate = deferred();
      watchReads({ gate: gate.done, onRead: read.release });
      const question = ask(b.ref);
      await read.done;
      await setState(b.id, "ended");
      clock += 1_500;
      gate.release();
      expect(await question).toBe(200);
      vi.restoreAllMocks();
      clock += HOLD_MS - 1_500 - 1;
      expect(await ask(b.ref)).toBe(200);
      clock += 1;
      expect(await ask(b.ref)).toBe(403);
    });

    it("006 EARS-21: questions that arrive together share one read", async () => {
      const b = await broadcast();
      const gate = deferred();
      const reads = watchReads({ gate: gate.done, onRead: gate.release });
      const answers = await Promise.all(
        Array.from({ length: 20 }, () => ask(b.ref)),
      );
      expect(new Set(answers)).toEqual(new Set([200]));
      expect(reads.count).toBe(1);
    });

    it("006 EARS-21: only `vod` is decided from the request alone; an absent or unknown type needs the condition of a broadcast", async () => {
      const b = await broadcast();
      const lesson = randomUUID();
      for (const type of [undefined, null, "widevine", "VOD", "", ["vod"]]) {
        expect(await ask(lesson, { type }), String(type)).toBe(403);
        expect(await ask(b.ref, { type }), String(type)).toBe(200);
      }
    });

    it("006 EARS-21: a lesson is answered with no database read", async () => {
      const lesson = randomUUID();
      const query = vi.spyOn(h.pool, "query");
      const connect = vi.spyOn(h.pool, "connect");
      expect(await ask(lesson, { type: "vod" })).toBe(200);
      expect(await ask(lesson, { type: "vod", token: token("other") })).toBe(
        403,
      );
      expect(query).not.toHaveBeenCalled();
      expect(connect).not.toHaveBeenCalled();
    });

    it("006 EARS-21: without a live project every question about a broadcast is refused with no read, and lessons play", async () => {
      const b = await broadcast();
      const live = config.liveProjectId;
      config.liveProjectId = null;
      try {
        const reads = watchReads();
        expect(await ask(b.ref)).toBe(403);
        expect(reads.count).toBe(0);
        expect(await ask(b.ref, { type: "vod" })).toBe(200);
      } finally {
        config.liveProjectId = live;
      }
    });
  },
);
