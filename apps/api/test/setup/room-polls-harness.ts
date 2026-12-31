import { randomUUID } from "node:crypto";
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { VersioningType } from "@nestjs/common";
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import {
  type EventPollAdmin,
  EventPollAdminSchema,
  type RoomPollResultsMessage,
  RoomPollResultsMessageSchema,
  type RoomPollStateMessage,
  RoomPollStateMessageSchema,
  type RoomStreamChangedMessage,
  RoomStreamChangedMessageSchema,
} from "@ds/schemas";
import type pg from "pg";
import { expect, vi } from "vitest";
import { AppModule } from "../../src/app.module.js";
import { FakeIdpClient } from "../../src/auth/idp/idp.fake.js";
import { IDP_CLIENT } from "../../src/auth/idp/idp.types.js";
import {
  RATE_LIMIT_STORE,
  type RateLimitStore,
} from "../../src/auth/rate-limit/rate-limit.store.js";
import { SESSION_COOKIE_NAME } from "../../src/auth/session/session.cookie.js";
import { DRIZZLE_POOL } from "../../src/database/database.tokens.js";
import type { RoomChatConfig } from "../../src/room-channel/chat.gateway.js";
import { ROOM_CHAT_CONFIG } from "../../src/room-channel/room-channel.tokens.js";
import {
  type AdminSessionHandle,
  establishAdminSession,
} from "./admin-session.js";
import { eventClassificationSql } from "./event-classification.js";
import { deleteEventFixture, deleteUserFixture } from "./fixture-cleanup.js";
import { RATE_LIMIT_THRESHOLDS, RELAXED_RATE_LIMIT } from "./rate-limit.js";
import { signIn, withSignInHost } from "./storefront-harness.js";

const PASSWORD = "Aa1!ufficiently-long-pw";
const DEVICE = { "user-agent": "Test/1.0", "accept-language": "en-US" };
const CENTRIFUGO = "http://centrifugo.test";
const CHAT_CONFIG: RoomChatConfig = {
  wsUrl: "ws://centrifugo.test/connection/websocket",
  apiBase: CENTRIFUGO,
  apiKey: "test-only-api-key",
  hmacSecret: "test-only-hmac-secret",
  tokenTtlSeconds: 600,
};

export type Answer = Awaited<ReturnType<NestFastifyApplication["inject"]>>;

export interface Viewer {
  sub: string;
  userId: string;
  headers: Record<string, string>;
}

/** One publication as Centrifugo receives it. */
export interface Publication<Message = RoomPollStateMessage> {
  channel: string;
  skip_history?: boolean;
  data: Message;
}

/** `poll-results`, with the moment Centrifugo got it, on a clock that never steps. */
export type ResultsPublication = Publication<RoomPollResultsMessage> & {
  at: number;
};

/**
 * 052 — the api, a director, viewers signed in through the storefront, and a
 * stand-in for Centrifugo's HTTP API that keeps what it is sent. Shared by the
 * room's poll suite, its stream suite (006 EARS-25) and the `agent_ro` one.
 */
export class RoomPollsHarness {
  /** The production ceilings can be put back for one test. */
  readonly thresholds = { ...RELAXED_RATE_LIMIT };
  readonly publications: Publication[] = [];
  readonly resultsPublications: ResultsPublication[] = [];
  readonly streamPublications: Publication<RoomStreamChangedMessage>[] = [];
  /** What Centrifugo answers a publication with. */
  centrifugoStatus = 200;
  app!: NestFastifyApplication;
  pool!: pg.Pool;
  director!: AdminSessionHandle;
  private readonly fake = new FakeIdpClient();
  private readonly emails: string[] = [];
  private readonly subs: string[] = [];
  private readonly eventIds: string[] = [];
  private readonly keys: string[] = [];
  private readonly realFetch = globalThis.fetch;

  async boot(): Promise<void> {
    globalThis.fetch = async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      if (!url.startsWith(CENTRIFUGO)) return this.realFetch(input, init);
      const at = performance.now();
      const sent = JSON.parse(String(init?.body)) as Publication<{
        type?: string;
      }>;
      if (this.centrifugoStatus !== 200)
        return new Response("", { status: this.centrifugoStatus });
      if (sent.data.type === "poll-state")
        this.publications.push({
          ...sent,
          data: RoomPollStateMessageSchema.strict().parse(sent.data),
        });
      if (sent.data.type === "poll-results")
        this.resultsPublications.push({
          ...sent,
          at,
          data: RoomPollResultsMessageSchema.strict().parse(sent.data),
        });
      if (sent.data.type === "stream-changed")
        this.streamPublications.push({
          ...sent,
          data: RoomStreamChangedMessageSchema.strict().parse(sent.data),
        });
      return Response.json({ result: {} });
    };
    const moduleRef = await withSignInHost(
      Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(IDP_CLIENT)
        .useValue(this.fake)
        .overrideProvider(RATE_LIMIT_THRESHOLDS)
        .useValue(this.thresholds)
        .overrideProvider(ROOM_CHAT_CONFIG)
        .useValue(CHAT_CONFIG),
    ).compile();
    // No logger, as in production: Fastify then keeps no request start of its own.
    this.app = moduleRef.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(),
    );
    this.app.enableVersioning({
      type: VersioningType.URI,
      defaultVersion: "1",
    });
    await this.app.init();
    await this.app.getHttpAdapter().getInstance().ready();
    this.pool = this.app.get<pg.Pool>(DRIZZLE_POOL);
    const { email, sub } = await this.account();
    await this.fake.revokeProjectRole(sub, "doctor_guest");
    await this.fake.grantProjectRole(sub, "broadcast_director");
    this.director = await establishAdminSession(this.app, {
      identifier: email,
      password: PASSWORD,
    });
  }

  /**
   * Remove the events and their votes; accounts stay until {@link close}, each
   * with a fresh minute of its own ceilings.
   */
  async clean(): Promise<void> {
    const windows = this.app.get<RateLimitStore>(RATE_LIMIT_STORE);
    for (const sub of this.subs)
      for (const surface of ["event-poll-read", "event-poll-vote"])
        await windows.clear(`account:${surface}:${sub}`);
    this.centrifugoStatus = 200;
    for (const id of this.eventIds.splice(0))
      await deleteEventFixture(this.pool, id);
    await this.pool.query("DELETE FROM idempotency_keys WHERE key = ANY($1)", [
      this.keys.splice(0),
    ]);
    this.publications.length = 0;
    this.resultsPublications.length = 0;
    this.streamPublications.length = 0;
  }

  async close(): Promise<void> {
    if (this.pool)
      for (const email of this.emails)
        await deleteUserFixture(this.pool, "email", email);
    await this.app?.close();
    globalThis.fetch = this.realFetch;
  }

  private async account(): Promise<{
    email: string;
    sub: string;
    userId: string;
  }> {
    const email = `ears052-room-${randomUUID().slice(0, 13)}@ds.test`;
    this.emails.push(email);
    const reg = await this.app.inject({
      method: "POST",
      url: "/v1/auth/register",
      payload: {
        email,
        password: PASSWORD,
        consent: [{ purpose: "tos", version: "2026-01" }],
      },
    });
    expect(reg.statusCode, reg.body).toBe(200);
    const { rows } = await this.pool.query<{ zitadel_sub: string; id: string }>(
      "SELECT zitadel_sub, id FROM users WHERE email = $1",
      [email],
    );
    this.subs.push(rows[0]!.zitadel_sub);
    return { email, sub: rows[0]!.zitadel_sub, userId: rows[0]!.id };
  }

  /** A signed-in doctor, or a member of staff in the storefront. */
  async viewer(staff = false): Promise<Viewer> {
    const { email, sub, userId } = await this.account();
    if (staff) await this.fake.grantProjectRole(sub, "platform_admin");
    const sid = await signIn(this.app, email, PASSWORD, { device: DEVICE });
    return {
      sub,
      userId,
      headers: { ...DEVICE, cookie: `${SESSION_COOKIE_NAME}=${sid}` },
    };
  }

  /** An event, live unless told otherwise, with `viewers` registered for it. */
  async event(
    viewers: readonly Viewer[] = [],
    { showCount = true, state = "live" } = {},
  ): Promise<string> {
    const id = randomUUID();
    await this.pool.query(
      `INSERT INTO events (id, slug, title, school, starts_at, duration_min, state,
                           show_presence_count, kind_id, audience)
       VALUES ($1, $2, 'Эфир с опросом', 'Кардиология', now() + interval '1 hour',
               90, $3, $4, ${eventClassificationSql()})`,
      [id, `polls-5026-${id}`, state, showCount],
    );
    this.eventIds.push(id);
    for (const { userId } of viewers)
      await this.pool.query(
        "INSERT INTO registrations (user_id, event_id) VALUES ($1, $2)",
        [userId, id],
      );
    return id;
  }

  showCount(eventId: string, show: boolean) {
    return this.pool.query(
      "UPDATE events SET show_presence_count = $2 WHERE id = $1",
      [eventId, show],
    );
  }

  // --- staff -----------------------------------------------------------------

  staff(eventId: string, tail: string, payload: object = {}, key = this.key()) {
    return this.app.inject({
      method: "POST",
      url: `/v1/admin/events/${eventId}/polls${tail}`,
      headers: { ...this.director.headers, "idempotency-key": key },
      payload,
    });
  }

  async draft(eventId: string, body: object = {}): Promise<EventPollAdmin> {
    const res = await this.staff(eventId, "", {
      question: "Назначаете статины?",
      options: ["Да", "Нет", "Иногда"],
      ...body,
    });
    expect(res.statusCode, res.body).toBe(201);
    return EventPollAdminSchema.parse(res.json());
  }

  async open(
    eventId: string,
    pollId: string,
    durationMinutes: number | null = null,
  ): Promise<EventPollAdmin> {
    const res = await this.staff(eventId, `/${pollId}/open`, {
      durationMinutes,
    });
    expect(res.statusCode, res.body).toBe(200);
    return EventPollAdminSchema.parse(res.json());
  }

  async opened(
    eventId: string,
    body: object = {},
    durationMinutes: number | null = null,
  ): Promise<EventPollAdmin> {
    const { id } = await this.draft(eventId, body);
    return this.open(eventId, id, durationMinutes);
  }

  closePoll(eventId: string, pollId: string) {
    return this.staff(eventId, `/${pollId}/close`);
  }

  async endEvent(eventId: string, by: "close" | "transition" = "close") {
    const { rows } = await this.pool.query<{ version: number }>(
      "SELECT version FROM events WHERE id = $1",
      [eventId],
    );
    return this.app.inject({
      method: "POST",
      url: `/v1/admin/events/${eventId}/${by}`,
      headers: {
        ...this.director.headers,
        "if-match": `"${rows[0]!.version}"`,
      },
      ...(by === "transition" ? { payload: { to: "ended" } } : {}),
    });
  }

  /** Move the deadline of an open poll, as if it had been opened earlier. */
  moveDeadline(pollId: string, closesAt: Date) {
    return this.pool.query(
      "UPDATE event_polls SET closes_at = $2 WHERE id = $1",
      [pollId, closesAt],
    );
  }

  // --- viewers ---------------------------------------------------------------

  key(): string {
    const key = randomUUID();
    this.keys.push(key);
    return key;
  }

  read(eventId: string, viewer?: Viewer) {
    return this.app.inject({
      method: "GET",
      url: `/v1/events/${eventId}/poll`,
      headers: viewer?.headers ?? DEVICE,
    });
  }

  /** One heartbeat of the room (006 EARS-4). */
  beat(eventId: string, viewer: Viewer) {
    return this.app.inject({
      method: "POST",
      url: `/v1/events/${eventId}/heartbeat`,
      headers: viewer.headers,
    });
  }

  vote(
    eventId: string,
    pollId: string,
    viewer: Viewer | undefined,
    optionIds: readonly string[],
    key = this.key(),
  ) {
    return this.app.inject({
      method: "POST",
      url: `/v1/events/${eventId}/polls/${pollId}/vote`,
      headers: { ...(viewer?.headers ?? DEVICE), "idempotency-key": key },
      payload: { optionIds },
    });
  }

  /**
   * A vote over a real connection, its headers and body in one piece; with
   * `held`, the body leaves only after `held` has resolved.
   */
  async voteOverSocket(
    eventId: string,
    pollId: string,
    viewer: Viewer,
    optionIds: readonly string[],
    held?: () => Promise<unknown>,
  ): Promise<Pick<Answer, "statusCode" | "body" | "json">> {
    const server = this.app.getHttpServer();
    if (!server.listening) await this.app.listen(0, "127.0.0.1");
    const body = JSON.stringify({ optionIds });
    const req = request({
      host: "127.0.0.1",
      port: (server.address() as AddressInfo).port,
      method: "POST",
      path: `/v1/events/${eventId}/polls/${pollId}/vote`,
      headers: {
        ...viewer.headers,
        "idempotency-key": this.key(),
        "content-type": "application/json",
        "content-length": Buffer.byteLength(body),
      },
      agent: false,
    });
    const answer = new Promise<{ statusCode: number; body: string }>(
      (resolve, reject) => {
        req.on("error", reject);
        req.on("response", (res) => {
          let text = "";
          res.setEncoding("utf8");
          res.on("data", (chunk: string) => (text += chunk));
          res.on("end", () =>
            resolve({ statusCode: res.statusCode!, body: text }),
          );
        });
      },
    );
    if (held) {
      req.flushHeaders();
      await held();
    }
    req.end(body);
    const { statusCode, body: text } = await answer;
    return {
      statusCode,
      body: text,
      json: <T>() => JSON.parse(text) as T,
    };
  }

  // --- order of competing transactions ----------------------------------------

  /** Wait until exactly `n` sessions of this database wait for a lock. */
  async untilBlocked(n: number): Promise<void> {
    await vi.waitFor(
      async () => {
        const { rows } = await this.pool.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM pg_stat_activity
            WHERE datname = current_database()
              AND cardinality(pg_blocking_pids(pid)) > 0`,
        );
        expect(rows[0]!.n).toBe(n);
      },
      { timeout: 10_000, interval: 25 },
    );
  }

  /**
   * Hold the poll row, queue the requests one by one behind it, let `meanwhile`
   * change what they will meet, then let them run in that order.
   */
  async queued(
    pollId: string,
    requests: readonly (() => Promise<Answer>)[],
    meanwhile?: (gate: pg.PoolClient) => Promise<unknown>,
  ): Promise<Answer[]> {
    const gate = await this.pool.connect();
    const running: Promise<Answer>[] = [];
    let done = false;
    try {
      await gate.query("BEGIN");
      await gate.query("SELECT 1 FROM event_polls WHERE id = $1 FOR UPDATE", [
        pollId,
      ]);
      for (const request of requests) {
        running.push(request());
        await this.untilBlocked(running.length);
      }
      await meanwhile?.(gate);
      await gate.query("COMMIT");
      done = true;
    } finally {
      if (!done) await gate.query("ROLLBACK");
      gate.release();
    }
    return Promise.all(running);
  }
}
