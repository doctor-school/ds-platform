import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ApiEnvSchema } from "../../config/env.schema.js";
import {
  KinescopeApiClient,
  liveEventName,
  type KinescopeCallLogger,
  type KinescopeFetchLike,
} from "./kinescope-api.client.js";
import { FakeKinescopeApi } from "./kinescope-api.fake.js";
import { kinescopeConfigFromEnv } from "./kinescope.config.js";
import { KinescopeSettings } from "./kinescope-settings.js";
import type { KinescopeConfig } from "./kinescope.types.js";

// 007 EARS-29…EARS-34, 006 EARS-21/22 — the live-event calls of the Kinescope
// client, their fake and the live settings.

const TOKEN = "kt_secret-token-value-1234567890";
const PROJECT = "11111111-2222-4333-8444-555555555555";
const LIVE = "66666666-7777-4888-8999-aaaaaaaaaaaa";

/** The secrets of an answer: known values a test looks for everywhere. */
const SECRETS = {
  streamkey: "FAKE-STREAMKEY-0f1e2d",
  srt_passphrase: "FAKE-PASSPHRASE-3c4b5a",
  rtmp_link: "rtmp://FAKE-INGEST.example/live",
  srt_link: "srt://FAKE-SRT.example:9000?streamid=FAKE-STREAMKEY-0f1e2d",
};

interface Seen {
  url: string;
  method: string;
  body?: string;
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status });

const liveEvent = (over: Record<string, unknown> = {}) => ({
  id: randomUUID(),
  name: "Эфир",
  type: "recurring",
  parent_id: LIVE,
  created_at: "2026-12-30T10:00:00Z",
  stream: { status: "on-air" },
  ...SECRETS,
  ...over,
});

function setup(
  answer: (req: Seen) => Response | Promise<Response>,
  liveProjectId: string | null = LIVE,
) {
  const seen: Seen[] = [];
  const lines: string[] = [];
  const logger: KinescopeCallLogger = {
    log: (l) => lines.push(JSON.stringify(l)),
    warn: (l) => lines.push(JSON.stringify(l)),
  };
  const fetchImpl: KinescopeFetchLike = async (url, init) => {
    const req: Seen = {
      url,
      method: init.method,
      ...(init.body === undefined ? {} : { body: init.body }),
    };
    seen.push(req);
    return answer(req);
  };
  const client = new KinescopeApiClient(TOKEN, PROJECT, {
    fetchImpl,
    logger,
    liveProjectId,
  });
  return { client, seen, lines };
}

/** Everything of an error a log or a trace could print. */
function printed(error: unknown): string {
  const e = error as Error & { cause?: unknown };
  return [
    String(e),
    e.stack,
    JSON.stringify(e, Object.getOwnPropertyNames(e)),
    String(e.cause),
  ].join("\n");
}

function expectNoSecret(text: string): void {
  for (const secret of [...Object.values(SECRETS), "FAKE-"]) {
    expect(text).not.toContain(secret);
  }
}

const caught = (p: Promise<unknown>): Promise<unknown> =>
  p.then(
    () => {
      throw new Error("expected a rejection");
    },
    (e: unknown) => e,
  );

describe("the live-event calls of the Kinescope client", () => {
  const creationId = randomUUID();

  it("007 EARS-29: creates a recurring event in the live project with automatic start, standard latency, protection and a recording into the video project", async () => {
    const created = liveEvent();
    const { client, seen } = setup(() => json(200, { data: created }));
    expect(
      await client.createLiveEvent({
        creationId,
        eventTitle: "Актуальная терапия ХСН",
        protected: true,
      }),
    ).toEqual({ kind: "accepted", eventId: created.id });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      method: "POST",
      url: "https://api.kinescope.io/v2/live/events",
    });
    expect(JSON.parse(seen[0]!.body!)).toEqual({
      name: `Актуальная терапия ХСН [${creationId}]`,
      parent_id: LIVE,
      type: "recurring",
      auto_start: true,
      latency_mode: "standard",
      protected: true,
      record: { parent_id: PROJECT },
    });
  });

  it("007 EARS-29: the name holds at most 140 characters, shortens the title and keeps the creation id whole", () => {
    expect(liveEventName("Эфир", creationId)).toBe(`Эфир [${creationId}]`);
    const exact = "я".repeat(101);
    expect(liveEventName(exact, creationId)).toBe(`${exact} [${creationId}]`);
    for (const long of ["я".repeat(102), "😀".repeat(200)]) {
      const name = liveEventName(long, creationId);
      expect(name.length).toBeLessThanOrEqual(140);
      expect(name.endsWith(`… [${creationId}]`)).toBe(true);
      expect(Buffer.from(name).toString()).toBe(name);
    }
  });

  it("007 EARS-30: a 4xx is a refusal; a 5xx, 429, a timeout, a reset and an unreadable 2xx are unknown", async () => {
    const input = { creationId, eventTitle: "Эфир", protected: true };
    const cases: [() => Response, unknown][] = [
      [
        () =>
          json(400, {
            error: { code: 400001, message: `bad ${SECRETS.streamkey}` },
          }),
        { kind: "refused", httpStatus: 400, detail: "HTTP 400 (400001)" },
      ],
      [() => json(502, {}), { kind: "unknown", reason: "http_502" }],
      [() => json(429, {}), { kind: "unknown", reason: "http_429" }],
      [
        () => json(200, { data: { ...SECRETS } }),
        { kind: "unknown", reason: "invalid_response" },
      ],
      [
        () => {
          throw Object.assign(new Error("t"), { name: "TimeoutError" });
        },
        { kind: "unknown", reason: "timeout" },
      ],
      [
        () => {
          throw new Error("ECONNRESET");
        },
        { kind: "unknown", reason: "network_error" },
      ],
    ];
    for (const [answer, expected] of cases) {
      const { client, lines } = setup(answer);
      const outcome = await client.createLiveEvent(input);
      expect(outcome).toEqual(expected);
      expectNoSecret(JSON.stringify(outcome) + lines.join("\n"));
    }
  });

  it("007 EARS-30: the lookup reads every page of the live project in created_at order and keeps names that end with the creation id", async () => {
    const mark = `[${creationId}]`;
    const first = liveEvent({ name: `Эфир ${mark}` });
    const late = liveEvent({ name: `Эфир ${mark}` });
    const filler = Array.from({ length: 98 }, () => liveEvent());
    const pages = [
      [first, liveEvent({ name: `${mark} не в конце` }), ...filler],
      [late, liveEvent({ name: "Чужой", parent_id: randomUUID() })],
    ];
    const { client, seen, lines } = setup((req) => {
      const page = Number(new URL(req.url).searchParams.get("page"));
      return json(200, {
        data: pages[page - 1] ?? [],
        meta: { pagination: { page, per_page: 100, total: 102 } },
      });
    });
    const found = await client.listLiveEventsByCreationId(creationId);
    expect(found.map((e) => e.id)).toEqual([first.id, late.id]);
    expect(Object.keys(found[0]!).sort()).toEqual(["createdAt", "id", "name"]);
    expect(seen).toHaveLength(4);
    const query = new URL(seen[0]!.url);
    expect(query.pathname).toBe("/v2/live/events");
    expect(Object.fromEntries(query.searchParams)).toEqual({
      project_id: LIVE,
      page: "1",
      per_page: "100",
      order: "created_at.asc",
    });
    expectNoSecret(JSON.stringify(found) + lines.join("\n"));
  });

  it("007 EARS-30: without a total the lookup goes on to an empty page, and a list it cannot read whole is a failure, never «not found»", async () => {
    const wanted = liveEvent({ name: `Эфир [${creationId}]` });
    const other = liveEvent();
    const short = setup((req) => {
      const page = Number(new URL(req.url).searchParams.get("page"));
      return json(200, {
        data: page === 1 ? [other] : page === 2 ? [wanted] : [],
      });
    });
    expect(
      (await short.client.listLiveEventsByCreationId(creationId)).map(
        (e) => e.id,
      ),
    ).toEqual([wanted.id]);

    const endless = setup(() => json(200, { data: [liveEvent()] }));
    expect(
      await caught(endless.client.listLiveEventsByCreationId(creationId)),
    ).toMatchObject({ outcome: "too_many_pages" });

    const moved = setup(() =>
      json(200, { data: [{ ...wanted, parent_id: randomUUID() }] }),
    );
    expect(
      await caught(moved.client.listLiveEventsByCreationId(creationId)),
    ).toMatchObject({ outcome: "foreign_project" });

    const broken = setup(() => json(200, { data: [{ ...SECRETS }] }));
    const error = await caught(
      broken.client.listLiveEventsByCreationId(creationId),
    );
    expect(error).toMatchObject({ outcome: "invalid_response" });
    expectNoSecret(printed(error) + broken.lines.join("\n"));
  });

  describe("a list that changes while it is read", () => {
    const wanted = liveEvent({ name: `Эфир [${creationId}]` });
    const old = Array.from({ length: 100 }, () => liveEvent());
    /** A project of 101 events, the wanted one last; `between` runs after each first page. */
    const project = (between: (rows: unknown[]) => void, total = true) => {
      const rows: unknown[] = [...old, wanted];
      return setup((req) => {
        const page = Number(new URL(req.url).searchParams.get("page"));
        const answer = {
          data: rows.slice((page - 1) * 100, page * 100),
          ...(total ? { meta: { pagination: { total: rows.length } } } : {}),
        };
        if (page === 1) between(rows);
        return json(200, answer);
      });
    };
    const once = (change: (rows: unknown[]) => void) => {
      let done = false;
      return (rows: unknown[]) => {
        if (!done) change(rows);
        done = true;
      };
    };

    it("007 EARS-30: is read again, so a deletion between two pages never reads as «not found»", async () => {
      for (const [change, total] of [
        [(rows: unknown[]) => void rows.shift(), true],
        [(rows: unknown[]) => void rows.shift(), false],
        // The number of events stays the same.
        [
          (rows: unknown[]) => {
            rows.shift();
            rows.push(liveEvent());
          },
          true,
        ],
      ] as [(rows: unknown[]) => void, boolean][]) {
        const { client } = project(once(change), total);
        const found = await client.listLiveEventsByCreationId(creationId);
        expect(found.map((e) => e.id)).toEqual([wanted.id]);
      }
    });

    it("007 EARS-30: that never comes to rest, or keeps less than it counts, is a failure after a bounded number of reads", async () => {
      const restless = project((rows) => {
        rows.shift();
        rows.push(liveEvent());
      });
      expect(
        await caught(restless.client.listLiveEventsByCreationId(creationId)),
      ).toMatchObject({ outcome: "list_changed" });
      expect(restless.seen.length).toBeLessThanOrEqual(10);

      const short = setup((req) =>
        json(200, {
          data: new URL(req.url).searchParams.get("page") === "1" ? old : [],
          meta: { pagination: { total: 101 } },
        }),
      );
      expect(
        await caught(short.client.listLiveEventsByCreationId(creationId)),
      ).toMatchObject({ outcome: "list_changed" });
    });

    it("007 EARS-30: the fake fails the same way", async () => {
      const fake = new FakeKinescopeApi(PROJECT, LIVE);
      fake.listKeepsChanging = true;
      expect(
        await caught(fake.listLiveEventsByCreationId(creationId)),
      ).toMatchObject({ outcome: "list_changed" });
    });
  });

  it("007 EARS-33: the log line of a call about one event names that event", async () => {
    const e = liveEvent();
    const { client, lines } = setup(() => json(200, { data: e }));
    await client.getLiveEvent(e.id);
    await client.getLiveIngest(e.id);
    await client.endLiveStream(e.id);
    await client.deleteLiveEvent(e.id);
    expect(lines).toHaveLength(6);
    for (const line of lines) {
      expect(JSON.parse(line)).toMatchObject({ kinescopeEventId: e.id });
    }
    expectNoSecret(lines.join("\n"));
  });

  it("007 EARS-31: a read passes on named fields only; the server and the key come from one method alone", async () => {
    const e = liveEvent();
    const { client, lines } = setup(() => json(200, { data: e }));
    const read = await client.getLiveEvent(e.id);
    expect(read).toEqual({
      id: e.id,
      name: e.name,
      createdAt: e.created_at,
    });
    expect(await client.getLiveIngest(e.id)).toEqual({
      server: SECRETS.rtmp_link,
      streamKey: SECRETS.streamkey,
    });
    expectNoSecret(JSON.stringify(read) + lines.join("\n"));
  });

  it("007 EARS-31: no failure of a live call carries anything of the answer", async () => {
    const id = randomUUID();
    const answers: (() => Response)[] = [
      () => json(500, { error: { message: SECRETS.streamkey }, ...SECRETS }),
      () => json(200, { data: { ...SECRETS } }),
      () => json(200, { data: liveEvent({ id, streamkey: 5, name: 7 }) }),
      () => new Response(`{"streamkey":"${SECRETS.streamkey}"`),
      () => {
        throw new Error(SECRETS.streamkey);
      },
    ];
    for (const answer of answers) {
      const { client, lines } = setup(answer);
      for (const run of [
        () => client.getLiveEvent(id),
        () => client.getLiveIngest(id),
        () => client.endLiveStream(id),
        () => client.deleteLiveEvent(id),
        () => client.listLiveEventsByCreationId(creationId),
      ]) {
        expectNoSecret(printed(await caught(run())));
      }
      expectNoSecret(lines.join("\n"));
    }
  });

  it("007 EARS-33: ending the stream takes 400223 (HTTP 400 or 409) as nothing to end, and any other refusal as a failure", async () => {
    const e = liveEvent();
    const complete = (answer: () => Response) =>
      setup((req) =>
        req.method === "GET" ? json(200, { data: e }) : answer(),
      );
    const running = complete(() => json(200, { data: e }));
    expect(await running.client.endLiveStream(e.id)).toBe("ended");
    expect(running.seen[1]).toMatchObject({
      method: "PUT",
      url: `https://api.kinescope.io/v2/live/events/${e.id}/complete`,
    });
    for (const status of [400, 409]) {
      const idle = complete(() =>
        json(status, {
          error: { code: 400223, message: "live stream not started" },
        }),
      );
      expect(await idle.client.endLiveStream(e.id)).toBe("nothing-to-end");
    }
    const other = complete(() => json(400, { error: { code: 400246 } }));
    expect(await caught(other.client.endLiveStream(e.id))).toMatchObject({
      outcome: "http_error",
      httpStatus: 400,
    });
    const gone = setup(() => json(404, {}));
    expect(await gone.client.endLiveStream(e.id)).toBe("gone");
  });

  it("007 EARS-33: a 404 on the deletion means the event is already gone", async () => {
    const e = liveEvent();
    const del = (status: number) =>
      setup((req) =>
        req.method === "GET" ? json(200, { data: e }) : json(status, {}),
      );
    const ok = del(200);
    expect(await ok.client.deleteLiveEvent(e.id)).toBe("deleted");
    expect(ok.seen[1]).toMatchObject({
      method: "DELETE",
      url: `https://api.kinescope.io/v2/live/events/${e.id}`,
    });
    expect(await del(404).client.deleteLiveEvent(e.id)).toBe("gone");
    expect(await setup(() => json(404, {})).client.deleteLiveEvent(e.id)).toBe(
      "gone",
    );
    expect(await caught(del(500).client.deleteLiveEvent(e.id))).toMatchObject({
      httpStatus: 500,
    });
  });

  it("007 EARS-30: a lookup has one limit for all its reads, past which it fails instead of answering", async () => {
    let reads = 0;
    const client = new KinescopeApiClient(TOKEN, PROJECT, {
      liveProjectId: LIVE,
      lookupLimitMs: 60,
      logger: { log: () => undefined, warn: () => undefined },
      // Each read is well within the limit of a call, and no two agree.
      fetchImpl: async (_url, { signal }) => {
        reads += 1;
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(resolve, 40);
          signal?.addEventListener("abort", () => {
            clearTimeout(timer);
            reject(signal.reason as Error);
          });
        });
        return json(200, {
          data: [liveEvent()],
          meta: { pagination: { total: 101 } },
        });
      },
    });
    const error = await caught(client.listLiveEventsByCreationId(creationId));
    expect(String(error)).toContain("timeout");
    expect(reads).toBe(2);
  });

  it("007 EARS-34: an event of another project, or of none, is never read, ended or deleted", async () => {
    for (const parent_id of [PROJECT, null]) {
      const foreign = liveEvent({ parent_id });
      const { client, seen } = setup(() => json(200, { data: foreign }));
      expect(await client.getLiveEvent(foreign.id)).toBeNull();
      expect(await client.getLiveIngest(foreign.id)).toBeNull();
      for (const run of [
        client.endLiveStream(foreign.id),
        client.deleteLiveEvent(foreign.id),
      ]) {
        expect(await caught(run)).toMatchObject({ outcome: "foreign_project" });
      }
      expect(new Set(seen.map((s) => s.method))).toEqual(new Set(["GET"]));
    }
  });

  it("007 EARS-34: the strict callback of the live project goes to that project; without one no live call leaves the client", async () => {
    const callback = {
      url: "https://x.example/cb",
      username: "u",
      password: "p",
    };
    const { client, seen } = setup(() => json(200, { data: {} }));
    await client.putLiveProjectDrmAuth(callback);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      method: "PUT",
      url: `https://api.kinescope.io/v1/drm/auth/${LIVE}`,
    });
    expect(JSON.parse(seen[0]!.body!)).toEqual({ ...callback, strict: true });

    const off = setup(() => json(200, {}), null);
    const id = randomUUID();
    for (const run of [
      () =>
        off.client.createLiveEvent({
          creationId,
          eventTitle: "x",
          protected: true,
        }),
      () => off.client.getLiveEvent(id),
      () => off.client.getLiveIngest(id),
      () => off.client.listLiveEventsByCreationId(creationId),
      () => off.client.endLiveStream(id),
      () => off.client.deleteLiveEvent(id),
      () => off.client.putLiveProjectDrmAuth(callback),
    ]) {
      expect(await caught(run())).toMatchObject({ outcome: "not_configured" });
    }
    expect(off.seen).toEqual([]);
  });
});

describe("the live settings", () => {
  const BASE = {
    DATABASE_URL: "postgres://u:p@localhost:5432/db",
    KINESCOPE_API_TOKEN: TOKEN,
    KINESCOPE_PROJECT_ID: PROJECT,
  };
  const configOf = (extra: Record<string, string> = {}): KinescopeConfig =>
    kinescopeConfigFromEnv(ApiEnvSchema.parse({ ...BASE, ...extra }))!;
  const CALLBACK = {
    KINESCOPE_LIVE_PROJECT_ID: LIVE,
    KINESCOPE_DRM_CALLBACK_URL:
      "https://api-main.stage.doctor.school/v1/integrations/kinescope/drm-auth",
    KINESCOPE_DRM_AUTH_LOGIN: "kinescope",
    KINESCOPE_DRM_AUTH_PASSWORD: "x".repeat(24),
  };

  it("006 EARS-21/22: the live project is optional, a broadcast token lives 12 hours, a state is held 5 seconds and never longer", () => {
    expect(configOf({ KINESCOPE_LIVE_PROJECT_ID: "" })).toMatchObject({
      liveProjectId: null,
      liveDrmTokenTtlSec: 43_200,
      liveStateHoldMs: 5_000,
      drmTokenTtlSec: 900,
    });
    expect(configOf(CALLBACK).liveProjectId).toBe(LIVE);
    for (const bad of [
      { KINESCOPE_LIVE_PROJECT_ID: "not-a-uuid" },
      { KINESCOPE_LIVE_STATE_HOLD_MS: "5001" },
      { KINESCOPE_LIVE_DRM_TOKEN_TTL_SEC: "0" },
    ]) {
      expect(() => configOf(bad)).toThrow();
    }
  });

  const boot = async (config: KinescopeConfig, fail?: "video" | "live") => {
    const fake = new FakeKinescopeApi(PROJECT, LIVE);
    fake.failingDrmAuth = fail ?? null;
    const applied = await new KinescopeSettings(config, fake).apply();
    return { fake, applied };
  };

  it("007 EARS-34: every environment that does not name itself another one counts as production", () => {
    const of = (SENTRY_ENVIRONMENT?: string) =>
      configOf(SENTRY_ENVIRONMENT ? { SENTRY_ENVIRONMENT } : {}).production;
    expect(of()).toBe(true);
    expect(of("production")).toBe(true);
    expect(of("prod")).toBe(true);
    expect(of("stage")).toBe(false);
    expect(of("development")).toBe(false);
  });

  it("007 EARS-34: at boot the callback goes to the video project and to the live project; without a live project to the video project only", async () => {
    const both = await boot(configOf(CALLBACK));
    expect(both.fake.drmAuth).toHaveLength(1);
    expect(both.fake.liveDrmAuth).toEqual(both.fake.drmAuth);
    expect(both.applied).toMatchObject({
      drmCallback: true,
      liveDrmCallback: true,
    });
    const none = await boot(
      configOf({ ...CALLBACK, KINESCOPE_LIVE_PROJECT_ID: "" }),
    );
    expect(none.fake.operations()).toEqual(["drm.project-auth.put"]);
    const noCallback = await boot(
      configOf({ KINESCOPE_LIVE_PROJECT_ID: LIVE }),
    );
    expect(noCallback.fake.operations()).toEqual([]);
  });

  it("007 EARS-34: a failure of one callback does not skip the other", async () => {
    const video = await boot(configOf(CALLBACK), "video");
    expect(video.applied).toMatchObject({
      drmCallback: false,
      liveDrmCallback: true,
    });
    const live = await boot(configOf(CALLBACK), "live");
    expect(live.applied).toMatchObject({
      drmCallback: true,
      liveDrmCallback: false,
    });
  });
});

describe("the live events of the fake port", () => {
  const input = (creationId: string) => ({
    creationId,
    eventTitle: "Эфир",
    protected: true,
  });

  it("007 EARS-30: refuses, stays silent after creating or without creating, and creates a duplicate late", async () => {
    const fake = new FakeKinescopeApi(PROJECT, LIVE);
    fake.nextLiveCreates.push("refuse", "unknown-lost", "unknown-created");
    const id = randomUUID();
    expect((await fake.createLiveEvent(input(id))).kind).toBe("refused");
    expect((await fake.createLiveEvent(input(id))).kind).toBe("unknown");
    expect(await fake.listLiveEventsByCreationId(id)).toEqual([]);
    expect((await fake.createLiveEvent(input(id))).kind).toBe("unknown");
    expect(await fake.listLiveEventsByCreationId(id)).toHaveLength(1);

    fake.nextLiveCreates.push("late-duplicate");
    const dup = randomUUID();
    const made = await fake.createLiveEvent(input(dup));
    expect(made.kind).toBe("accepted");
    expect(await fake.listLiveEventsByCreationId(dup)).toHaveLength(1);
    fake.releaseLateDuplicates();
    const found = await fake.listLiveEventsByCreationId(dup);
    expect(found).toHaveLength(2);
    expect(made).toEqual({ kind: "accepted", eventId: found[0]!.id });
  });

  it("007 EARS-33: ends a running stream, has nothing to end otherwise, and a deleted event is gone", async () => {
    const fake = new FakeKinescopeApi(PROJECT, LIVE);
    const made = await fake.createLiveEvent(input(randomUUID()));
    if (made.kind !== "accepted") throw new Error("not accepted");
    const id = made.eventId;
    expect(await fake.endLiveStream(id)).toBe("nothing-to-end");
    fake.setOnAir(id);
    expect(await fake.endLiveStream(id)).toBe("ended");
    expect(await fake.getLiveIngest(id)).toMatchObject({
      streamKey: expect.any(String),
    });
    expect(await fake.deleteLiveEvent(id)).toBe("deleted");
    expect(await fake.deleteLiveEvent(id)).toBe("gone");
    expect(await fake.getLiveEvent(id)).toBeNull();
    expect(await fake.getLiveIngest(id)).toBeNull();
  });
});
