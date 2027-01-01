import { randomBytes, randomUUID } from "node:crypto";
import { expect } from "vitest";
import type { EventLifecycleState, KinescopeBroadcastRead } from "@ds/schemas";
import {
  KinescopeApiClient,
  type KinescopeCallLogger,
} from "../../src/integrations/kinescope/kinescope-api.client.js";
import {
  KINESCOPE_API,
  KINESCOPE_CONFIG,
  type KinescopeApi,
  type KinescopeConfig,
} from "../../src/integrations/kinescope/kinescope.types.js";
import { KinescopeBroadcastService } from "../../src/event-broadcast/event-broadcast.service.js";
import { KinescopeBroadcastSweep } from "../../src/event-broadcast/event-broadcast.sweep.js";
import { KinescopeDouble } from "../../../../packages/e2e/doubles/kinescope-api.mjs";
import {
  bootHarness,
  call,
  DEVICE,
  type Harness,
  type Reply,
} from "../learning/harness.js";
import { adminHeaders } from "./admin-session.js";
import { eventClassificationSql } from "./event-classification.js";
import { deleteEventFixture } from "./fixture-cleanup.js";

// 007 EARS-29…EARS-34 (#5234) — the api over a fake Kinescope. The events are
// written by SQL: how an event is authored is not under test here.

export const PROJECT_ID = randomUUID();
export const LIVE_PROJECT_ID = randomUUID();

/** A stream set by hand before the broadcast, and the one chosen after it. */
export const CDNVIDEO = {
  provider: "cdnvideo",
  embedRef:
    "https://playercdn.cdnvideo.ru/aloha/players/auto_player1.html?clid=a&plid=b",
} as const;
export const OTHER_CDNVIDEO = {
  provider: "cdnvideo",
  embedRef:
    "https://playercdn.cdnvideo.ru/aloha/players/auto_player1.html?clid=a&plid=c",
} as const;

export function broadcastConfig(
  over: Partial<KinescopeConfig> = {},
): KinescopeConfig {
  return {
    apiToken: "test-token-never-sent",
    projectId: PROJECT_ID,
    liveProjectId: LIVE_PROJECT_ID,
    drmCallback: {
      url: "https://api.double.test/v1/integrations/kinescope/drm-auth",
      login: "kinescope-drm",
      password: randomUUID(),
    },
    drmAuthCredentials: null,
    drmJwtKey: randomBytes(32),
    drmTokenTtlSec: 900,
    liveDrmTokenTtlSec: 43_200,
    liveStateHoldMs: 5_000,
    webhookCredentials: null,
    applyAccountSettings: false,
    webhookUrl: null,
    production: false,
    reconcileEveryMin: 24 * 60,
    handoffGiveUpHours: 24,
    ...over,
  };
}

/** The api's own client over the HTTP double: what a real answer meets. */
export function clientOver(
  double: KinescopeDouble,
  logger?: KinescopeCallLogger,
): KinescopeApiClient {
  return new KinescopeApiClient("test-token-never-sent", PROJECT_ID, {
    liveProjectId: LIVE_PROJECT_ID,
    fetchImpl: double.fetch,
    ...(logger ? { logger } : {}),
  });
}

export interface BroadcastRow {
  id: string;
  state: string;
  kinescope_event_id: string | null;
  outcome_unknown: boolean;
  lease_until: Date | null;
  failure_reason: string | null;
  created_by: string | null;
}

export class BroadcastHarness {
  private readonly eventIds: string[] = [];

  private constructor(readonly h: Harness) {}

  static async boot(
    api: KinescopeApi | null,
    config: KinescopeConfig | null,
  ): Promise<BroadcastHarness> {
    return new BroadcastHarness(
      await bootHarness((b) =>
        b
          .overrideProvider(KINESCOPE_CONFIG)
          .useValue(config)
          .overrideProvider(KINESCOPE_API)
          .useValue(api),
      ),
    );
  }

  get broadcasts(): KinescopeBroadcastService {
    return this.h.app.get(KinescopeBroadcastService);
  }

  sweep(now?: Date): Promise<number> {
    return this.h.app.get(KinescopeBroadcastSweep).runOnce(now);
  }

  async event(
    state: EventLifecycleState = "draft",
    options: {
      origin?: "platform" | "legacy";
      stream?: { provider: string; embedRef: string } | null;
      title?: string;
    } = {},
  ): Promise<string> {
    const id = randomUUID();
    const cancelled = state === "cancelled";
    await this.h.pool.query(
      `INSERT INTO events
         (id, slug, title, school, starts_at, duration_min, description,
          specialties, state, origin, cancelled_from, cancellation_reason,
          kind_id, audience)
       VALUES ($1,$2,$3,'Кардиология сегодня',now(),90,'Описание',
          ARRAY['cardiology'],$4,$5,$6,$7, ${eventClassificationSql()})`,
      [
        id,
        `kin29-${id.slice(0, 8)}`,
        options.title ?? "Эфир о сердце",
        state,
        options.origin ?? "platform",
        cancelled ? "published" : null,
        cancelled ? "other" : null,
      ],
    );
    this.eventIds.push(id);
    const stream = options.stream === undefined ? CDNVIDEO : options.stream;
    if (stream)
      await this.h.pool.query(
        "INSERT INTO stream_config (event_id, provider, embed_ref, version) VALUES ($1,$2,$3,1)",
        [id, stream.provider, stream.embedRef],
      );
    return id;
  }

  /** An event the api itself created, removed with the others. */
  owns<T extends { id: string }>(event: T): T {
    this.eventIds.push(event.id);
    return event;
  }

  /** An event whose broadcast is `ready`, with the stream it then has. */
  async ready(state: "draft" | "published" | "live" = "published") {
    const id = await this.event(state);
    const created = await this.create(id);
    expect(created.status, JSON.stringify(created.body)).toBe(200);
    expect(created.body.broadcast?.state).toBe("ready");
    const { kinescope_event_id } = (await this.row(id))!;
    return { id, kinescopeEventId: kinescope_event_id! };
  }

  async ifMatch(id: string): Promise<string> {
    const { rows } = await this.h.pool.query<{ version: number }>(
      "SELECT version FROM events WHERE id = $1",
      [id],
    );
    return `W/"${rows[0]?.version ?? 1}"`;
  }

  /** A staff call under `/v1/admin/events`; `If-Match` is the current one unless given. */
  async staff<T = Record<string, unknown>>(
    method: "GET" | "POST" | "PUT",
    id: string,
    path: string,
    options: {
      payload?: unknown;
      ifMatch?: string | null;
      sid?: string;
    } = {},
  ): Promise<Reply<T>> {
    const ifMatch =
      options.ifMatch === undefined ? await this.ifMatch(id) : options.ifMatch;
    return call<T>(
      this.h,
      method,
      `/admin/events/${id}${path}`,
      {
        ...DEVICE,
        ...adminHeaders(options.sid ?? this.h.adminSid),
        ...(ifMatch ? { "if-match": ifMatch } : {}),
        "idempotency-key": randomUUID(),
      },
      options.payload,
    );
  }

  create(id: string, ifMatch?: string | null) {
    return this.staff<KinescopeBroadcastRead & { code?: string }>(
      "POST",
      id,
      "/kinescope-broadcast",
      ifMatch === undefined ? {} : { ifMatch },
    );
  }

  check(id: string) {
    return this.staff<KinescopeBroadcastRead & { code?: string }>(
      "POST",
      id,
      "/kinescope-broadcast/check",
    );
  }

  /** `UpdateEvent`: a multipart form with the changed fields in `payload`. */
  async edit(id: string, payload: unknown): Promise<{ status: number }> {
    const boundary = "ds5234";
    const res = await this.h.app.inject({
      method: "PATCH",
      url: `/v1/admin/events/${id}`,
      headers: {
        ...DEVICE,
        ...adminHeaders(this.h.adminSid),
        "if-match": await this.ifMatch(id),
        "content-type": `multipart/form-data; boundary=${boundary}`,
      },
      payload: `--${boundary}\r\nContent-Disposition: form-data; name="payload"\r\n\r\n${JSON.stringify(payload)}\r\n--${boundary}--\r\n`,
    });
    return { status: res.statusCode };
  }

  configure(id: string, payload: unknown) {
    return this.staff("PUT", id, "/stream", { payload });
  }

  async row(eventId: string): Promise<BroadcastRow | undefined> {
    const { rows } = await this.h.pool.query<BroadcastRow>(
      "SELECT * FROM event_kinescope_broadcasts WHERE event_id = $1",
      [eventId],
    );
    return rows[0];
  }

  async stream(eventId: string): Promise<{
    provider: string;
    embedRef: string;
  } | null> {
    const { rows } = await this.h.pool.query<{
      provider: string;
      embedRef: string;
    }>(
      'SELECT provider, embed_ref AS "embedRef" FROM stream_config WHERE event_id = $1',
      [eventId],
    );
    return rows[0] ?? null;
  }

  async cleanup(): Promise<void> {
    await this.broadcasts.drain();
    for (const id of this.eventIds.splice(0))
      await deleteEventFixture(this.h.pool, id);
  }
}
