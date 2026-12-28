import { randomUUID } from "node:crypto";
import { Test, type TestingModule } from "@nestjs/testing";
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { Logger, VersioningType } from "@nestjs/common";
import multipart from "@fastify/multipart";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type pg from "pg";
import type { DrizzleHandle } from "@ds/db";
import {
  type EventPollAdmin,
  type EventPollAdminList,
  EventPollAdminListSchema,
  EventPollAdminSchema,
  GRANTABLE_STAFF_ROLES,
} from "@ds/schemas";
import { listenApiServer } from "../../src/api-application.js";
import { AppModule } from "../../src/app.module.js";
import {
  DRIZZLE_DB,
  DRIZZLE_POOL,
} from "../../src/database/database.tokens.js";
import { IDP_CLIENT } from "../../src/auth/idp/idp.types.js";
import { FakeIdpClient } from "../../src/auth/idp/idp.fake.js";
import { EventPollDeadlines } from "../../src/event-polls/event-poll-deadlines.js";
import { EventPollLiveResults } from "../../src/event-polls/event-poll-live-results.js";
import { EventPollNews } from "../../src/event-polls/event-poll-news.js";
import {
  EventPollsRepository,
  POLL_DEADLINE_SOURCE,
} from "../../src/event-polls/event-polls.repository.js";
import { ROOM_POLLS_ENABLED } from "../../src/event-polls/event-polls.tokens.js";
import {
  type AdminSessionHandle,
  authHeaders,
  establishAdminSession,
} from "../setup/admin-session.js";
import {
  RATE_LIMIT_THRESHOLDS,
  RELAXED_RATE_LIMIT,
} from "../setup/rate-limit.js";
import {
  deleteEventFixture,
  deleteUserFixture,
} from "../setup/fixture-cleanup.js";
import { eventClassificationSql } from "../setup/event-classification.js";
import { signIn, withSignInHost } from "../setup/storefront-harness.js";

const PASSWORD = "Aa1!ufficiently-long-pw";
const DEVICE = { "user-agent": "Test/1.0", "accept-language": "en-US" };
const YES_NO = { question: "Назначаете статины?", options: ["Да", "Нет"] };

type EventState = "draft" | "published" | "live" | "ended" | "hidden";
type Answer = Awaited<ReturnType<NestFastifyApplication["inject"]>>;

interface PollRow {
  state: string;
  opened_at: Date | null;
  closes_at: Date | null;
  closed_at: Date | null;
  closed_by: string | null;
  transitions: number;
  record_status: string;
  deleted_at: Date | null;
}

interface LedgerRow {
  event_type: string;
  subject_id: string | null;
  metadata: Record<string, unknown>;
}

const seconds = (n: number) => new Date(Date.now() + n * 1000);

/**
 * 052 V-1, V-2 and the staff part of V-5: the poll commands and results of the
 * admin against the real database.
 */
describe.skipIf(!process.env.DATABASE_URL)("052 event polls (e2e)", () => {
  let app: NestFastifyApplication;
  let pool: pg.Pool;
  let fake: FakeIdpClient;
  let admin: AdminSessionHandle;
  let director: AdminSessionHandle;
  const staffEmails: string[] = [];
  const voterSubs: string[] = [];
  const eventIds: string[] = [];
  const keys: string[] = [];

  async function boot(polls: boolean): Promise<NestFastifyApplication> {
    const moduleRef: TestingModule = await withSignInHost(
      Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(IDP_CLIENT)
        .useValue(fake)
        .overrideProvider(RATE_LIMIT_THRESHOLDS)
        .useValue(RELAXED_RATE_LIMIT)
        .overrideProvider(ROOM_POLLS_ENABLED)
        .useValue(polls),
    ).compile();
    const booted = moduleRef.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(),
    );
    await booted.register(multipart, {
      limits: { fileSize: 25 * 1024 * 1024 },
    });
    booted.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });
    await booted.init();
    await booted.getHttpAdapter().getInstance().ready();
    return booted;
  }

  async function register(
    prefix: string,
    on = app,
  ): Promise<{ email: string; sub: string }> {
    const email = `ears052-${prefix}-${randomUUID().slice(0, 13)}@ds.test`;
    staffEmails.push(email);
    const reg = await on.inject({
      method: "POST",
      url: "/v1/auth/register",
      payload: {
        email,
        password: PASSWORD,
        consent: [{ purpose: "tos", version: "2026-01" }],
      },
    });
    expect(reg.statusCode).toBe(200);
    const { rows } = await pool.query<{ zitadel_sub: string }>(
      "SELECT zitadel_sub FROM users WHERE email = $1",
      [email],
    );
    return { email, sub: rows[0]!.zitadel_sub };
  }

  /** An admin session for a principal holding exactly `role` at the IdP. */
  async function staff(role: string, on = app): Promise<AdminSessionHandle> {
    const { email, sub } = await register("staff", on);
    await fake.revokeProjectRole(sub, "doctor_guest");
    await fake.grantProjectRole(sub, role);
    return establishAdminSession(on, {
      identifier: email,
      password: PASSWORD,
    });
  }

  async function makeEvent(state: EventState = "live"): Promise<string> {
    const id = randomUUID();
    await pool.query(
      `INSERT INTO events (id, slug, title, school, starts_at, duration_min, state, kind_id, audience)
       VALUES ($1, $2, 'Эфир с опросом', 'Кардиология', $3, 90, $4, ${eventClassificationSql()})`,
      [id, `polls-5025-${id}`, seconds(3600), state],
    );
    eventIds.push(id);
    return id;
  }

  const setEventState = (id: string, state: EventState) =>
    pool.query("UPDATE events SET state = $2 WHERE id = $1", [id, state]);

  interface SendOptions {
    as?: AdminSessionHandle;
    key?: string;
    on?: NestFastifyApplication;
  }

  /** One request to `/v1/admin/events/:id/polls…`, a new key unless given. */
  function send(
    method: "GET" | "POST" | "PATCH" | "DELETE",
    eventId: string,
    tail = "",
    payload?: object,
    { as = director, key = randomUUID(), on = app }: SendOptions = {},
  ) {
    keys.push(key);
    return on.inject({
      method,
      url: `/v1/admin/events/${eventId}/polls${tail}`,
      headers: { ...as.headers, "idempotency-key": key },
      ...(payload ? { payload } : {}),
    });
  }

  async function draft(
    eventId: string,
    body: object = YES_NO,
  ): Promise<EventPollAdmin> {
    const res = await send("POST", eventId, "", body);
    expect(res.statusCode, res.body).toBe(201);
    return EventPollAdminSchema.parse(res.json());
  }

  const open = (
    eventId: string,
    pollId: string,
    body: object = {},
    opts?: SendOptions,
  ) => send("POST", eventId, `/${pollId}/open`, body, opts);
  const close = (eventId: string, pollId: string, opts?: SendOptions) =>
    send("POST", eventId, `/${pollId}/close`, undefined, opts);

  /** The poll a successful command answered with. */
  function poll(res: Answer): EventPollAdmin {
    expect(res.statusCode, res.body).toBe(200);
    return EventPollAdminSchema.parse(res.json());
  }

  async function openedPoll(
    eventId: string,
    body: object = YES_NO,
    durationMinutes: number | null = 3,
  ): Promise<EventPollAdmin> {
    const { id } = await draft(eventId, body);
    return poll(await open(eventId, id, { durationMinutes }));
  }

  async function read(
    eventId: string,
    opts?: SendOptions,
  ): Promise<EventPollAdminList> {
    const res = await send("GET", eventId, "", undefined, opts);
    expect(res.statusCode, res.body).toBe(200);
    return EventPollAdminListSchema.parse(res.json());
  }

  async function pollRow(id: string): Promise<PollRow> {
    const { rows } = await pool.query<PollRow>(
      "SELECT * FROM event_polls WHERE id = $1",
      [id],
    );
    return rows[0]!;
  }

  /** Move the deadline of an open poll, as if it had been opened earlier. */
  const moveDeadline = (id: string, closesAt: Date) =>
    pool.query("UPDATE event_polls SET closes_at = $2 WHERE id = $1", [
      id,
      closesAt,
    ]);

  async function vote(
    target: EventPollAdmin,
    ...choices: number[]
  ): Promise<string> {
    const sub = `ears052-voter-${randomUUID()}`;
    voterSubs.push(sub);
    const user = await pool.query<{ id: string }>(
      "INSERT INTO users (zitadel_sub, email) VALUES ($1, $2) RETURNING id",
      [sub, `${sub}@ds.test`],
    );
    const userId = user.rows[0]!.id;
    const stored = await pool.query<{ id: string }>(
      `INSERT INTO event_poll_votes (poll_id, user_id, received_at)
       VALUES ($1, $2, $3) RETURNING id`,
      [target.id, userId, new Date()],
    );
    for (const choice of choices)
      await pool.query(
        `INSERT INTO event_poll_vote_options (poll_id, vote_id, option_id)
         VALUES ($1, $2, $3)`,
        [target.id, stored.rows[0]!.id, target.options[choice]!.id],
      );
    return userId;
  }

  /** The domain rows of a poll, oldest first. */
  async function pollAudit(pollId: string): Promise<LedgerRow[]> {
    const { rows } = await pool.query<LedgerRow>(
      `SELECT event_type, subject_id, metadata FROM audit_ledger
        WHERE event_type LIKE 'event\\_poll.%' AND metadata->>'aggregateId' = $1
        ORDER BY created_at`,
      [pollId],
    );
    return rows;
  }

  /** The captured changes of a row, oldest first. */
  async function capture(table: string, id: string): Promise<LedgerRow[]> {
    const { rows } = await pool.query<LedgerRow>(
      `SELECT event_type, subject_id, metadata FROM audit_ledger
        WHERE event_type = $1 AND metadata->'pk'->>'id' = $2 ORDER BY created_at`,
      [`data.${table}.update`, id],
    );
    return rows;
  }

  const endEvent = async (
    eventId: string,
    by: "close" | "transition",
    as: AdminSessionHandle = director,
  ) => {
    const { rows } = await pool.query<{ version: number }>(
      "SELECT version FROM events WHERE id = $1",
      [eventId],
    );
    return app.inject({
      method: "POST",
      url: `/v1/admin/events/${eventId}/${by}`,
      headers: { ...as.headers, "if-match": `"${rows[0]!.version}"` },
      ...(by === "transition" ? { payload: { to: "ended" } } : {}),
    });
  };

  async function untilBlocked(n: number): Promise<void> {
    await vi.waitFor(
      async () => {
        const { rows } = await pool.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM pg_stat_activity
            WHERE datname = current_database()
              AND cardinality(pg_blocking_pids(pid)) > 0`,
        );
        expect(rows[0]!.n).toBe(n);
      },
      { timeout: 10_000, interval: 25 },
    );
  }

  /** Queue the commands one by one behind the event row, then let them run. */
  async function queued(
    eventId: string,
    ...commands: (() => Promise<Answer>)[]
  ): Promise<Answer[]> {
    const gate = await pool.connect();
    const running: Promise<Answer>[] = [];
    try {
      await gate.query("BEGIN");
      await gate.query("SELECT 1 FROM events WHERE id = $1 FOR UPDATE", [
        eventId,
      ]);
      for (const command of commands) {
        running.push(command());
        await untilBlocked(running.length);
      }
    } finally {
      await gate.query("ROLLBACK");
      gate.release();
    }
    return Promise.all(running);
  }

  beforeAll(async () => {
    fake = new FakeIdpClient();
    app = await boot(true);
    pool = app.get<pg.Pool>(DRIZZLE_POOL);
    admin = await staff("platform_admin");
    director = await staff("broadcast_director");
  }, 60_000);

  afterEach(async () => {
    vi.restoreAllMocks();
    for (const id of eventIds.splice(0)) await deleteEventFixture(pool, id);
    for (const sub of voterSubs.splice(0))
      await deleteUserFixture(pool, "zitadel_sub", sub);
    await pool.query("DELETE FROM idempotency_keys WHERE key = ANY($1)", [
      keys.splice(0),
    ]);
  });

  afterAll(async () => {
    for (const email of staffEmails)
      await deleteUserFixture(pool, "email", email);
    await app?.close();
  });

  describe("drafts", () => {
    it("052 EARS-1: a draft keeps the options in the order given and has no results yet", async () => {
      const eventId = await makeEvent("draft");
      const created = await draft(eventId, {
        question: "  Что назначаете первым?  ",
        options: ["Б", "А", "В"],
        kind: "multiple",
      });
      expect(created).toEqual({
        id: expect.any(String) as string,
        question: "Что назначаете первым?",
        kind: "multiple",
        state: "draft",
        options: ["Б", "А", "В"].map((label) => ({
          id: expect.any(String) as string,
          label,
          votes: null,
          percent: null,
        })),
        voters: null,
        openedAt: null,
        closesAt: null,
        closedAt: null,
        closedBy: null,
      });
      const second = await draft(eventId);
      expect(second.kind).toBe("single");
      const list = await read(eventId);
      expect(list.enabled).toBe(true);
      expect(list.polls).toEqual([created, second]);
    });

    it("052 EARS-1: an invalid poll is refused with the reason at its field and nothing is stored", async () => {
      const eventId = await makeEvent("published");
      const refusals: [object, string][] = [
        [{ ...YES_NO, question: " " }, "question"],
        [{ ...YES_NO, options: ["Да"] }, "options"],
        [{ ...YES_NO, options: "абвгдежзикл".split("") }, "options"],
        [{ ...YES_NO, options: ["Да", "Нет", " да"] }, "options.2"],
        [{ ...YES_NO, options: ["Да", "я".repeat(151)] }, "options.1"],
        [{ ...YES_NO, kind: "ranked" }, "kind"],
      ];
      for (const [body, field] of refusals) {
        const res = await send("POST", eventId, "", body);
        expect(res.statusCode, field).toBe(400);
        const { errors } = res.json<{ errors: { path: unknown[] }[] }>();
        expect(errors.map((e) => e.path.join("."))).toContain(field);
      }
      expect((await read(eventId)).polls).toEqual([]);
    });

    it("052 EARS-1: a change replaces only what it names; options taken out are kept as retired rows", async () => {
      const eventId = await makeEvent("draft");
      const created = await draft(eventId, {
        question: "Чем лечите?",
        options: ["А", "Б", "В"],
      });
      const asked = poll(
        await send("PATCH", eventId, `/${created.id}`, {
          question: "Чем начинаете?",
          kind: "multiple",
        }),
      );
      expect(asked).toEqual({
        ...created,
        question: "Чем начинаете?",
        kind: "multiple",
      });

      const reordered = poll(
        await send("PATCH", eventId, `/${created.id}`, {
          options: ["А", "В", "Б", "Г"],
        }),
      );
      expect(reordered.options.map((o) => o.label)).toEqual([
        "А",
        "В",
        "Б",
        "Г",
      ]);
      expect(reordered.options[0]!.id).toBe(created.options[0]!.id);
      expect((await read(eventId)).polls).toEqual([reordered]);

      const { rows } = await pool.query<{ label: string; dated: boolean }>(
        `SELECT label, deleted_at IS NOT NULL AS dated FROM event_poll_options
          WHERE poll_id = $1 AND record_status = 'retired' ORDER BY label`,
        [created.id],
      );
      expect(rows).toEqual([
        { label: "Б", dated: true },
        { label: "В", dated: true },
      ]);

      const bad = await send("PATCH", eventId, `/${created.id}`, {
        options: ["А"],
      });
      expect(bad.statusCode).toBe(400);
    });

    it("052 EARS-1: a deleted draft leaves every read and stays in the database as retired", async () => {
      const eventId = await makeEvent("published");
      const { id } = await draft(eventId);
      const res = await send("DELETE", eventId, `/${id}`);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ id });
      expect((await read(eventId)).polls).toEqual([]);
      const row = await pollRow(id);
      expect(row.record_status).toBe("retired");
      expect(row.deleted_at).not.toBeNull();
      for (const again of [
        await send("DELETE", eventId, `/${id}`),
        await send("PATCH", eventId, `/${id}`, { kind: "multiple" }),
        await open(eventId, id),
      ])
        expect(again.statusCode).toBe(404);
    });

    it("052 EARS-1: from the first opening the poll can be neither changed nor deleted, closed or not", async () => {
      const eventId = await makeEvent();
      const opened = await openedPoll(eventId);
      const refuse = async () => {
        for (const res of [
          await send("PATCH", eventId, `/${opened.id}`, { kind: "multiple" }),
          await send("PATCH", eventId, `/${opened.id}`, {
            options: ["Нет", "Да"],
          }),
          await send("DELETE", eventId, `/${opened.id}`),
        ]) {
          expect(res.statusCode).toBe(409);
          expect(res.json()).toMatchObject({ code: "poll-not-draft" });
        }
      };
      await refuse();
      poll(await close(eventId, opened.id));
      await refuse();
      const [stored] = (await read(eventId)).polls;
      expect(stored!.kind).toBe("single");
      expect(stored!.options.map((o) => o.id)).toEqual(
        opened.options.map((o) => o.id),
      );
    });

    it("052 EARS-1: polls are prepared while the event is in draft, published or live, and not after it", async () => {
      const eventId = await makeEvent("draft");
      const { id } = await draft(eventId);
      for (const state of ["published", "live"] as const) {
        await setEventState(eventId, state);
        await draft(eventId);
      }
      for (const state of ["ended", "hidden"] as const) {
        await setEventState(eventId, state);
        for (const res of [
          await send("POST", eventId, "", YES_NO),
          await send("PATCH", eventId, `/${id}`, { kind: "multiple" }),
          await send("DELETE", eventId, `/${id}`),
        ]) {
          expect(res.statusCode, state).toBe(409);
          expect(res.json()).toMatchObject({ code: "event-not-editable" });
        }
        expect((await read(eventId)).polls).toHaveLength(3);
      }
    });

    it("052 EARS-1: an event of the old platform takes no polls", async () => {
      const eventId = await makeEvent("published");
      await pool.query("UPDATE events SET origin = 'legacy' WHERE id = $1", [
        eventId,
      ]);
      const res = await send("POST", eventId, "", YES_NO);
      expect(res.statusCode).toBe(409);
      expect(res.json()).toMatchObject({ code: "event-not-editable" });
    });

    it("052 EARS-1: an unknown event, an unknown poll and the poll of another event are not found", async () => {
      const eventId = await makeEvent();
      const { id } = await draft(await makeEvent());
      for (const event of [randomUUID(), "not-an-id"]) {
        expect((await send("GET", event)).statusCode).toBe(404);
        expect((await send("POST", event, "", YES_NO)).statusCode).toBe(404);
      }
      for (const other of [id, randomUUID(), "not-an-id"])
        for (const res of [
          await send("PATCH", eventId, `/${other}`, { kind: "multiple" }),
          await send("DELETE", eventId, `/${other}`),
          await open(eventId, other),
          await close(eventId, other),
        ])
          expect(res.statusCode).toBe(404);
    });

    it("052 EARS-1: a copied event gets the polls as drafts in the same order, without votes, states or deadlines", async () => {
      const eventId = await makeEvent();
      const closed = await openedPoll(eventId, {
        question: "Первый",
        options: ["В", "Б", "А"],
        kind: "multiple",
      });
      await vote(closed, 0, 2);
      poll(await close(eventId, closed.id));
      const stillOpen = await openedPoll(eventId, {
        ...YES_NO,
        question: "Второй",
      });
      const deleted = await draft(eventId, { ...YES_NO, question: "Лишний" });
      await send("DELETE", eventId, `/${deleted.id}`);
      await draft(eventId, { ...YES_NO, question: "Третий" });

      const key = randomUUID();
      const startsAt = seconds(86_400).toISOString();
      const copy = () =>
        app.inject({
          method: "POST",
          url: `/v1/admin/events/${eventId}/copy`,
          headers: { ...admin.headers, "idempotency-key": key },
          payload: { startsAt },
        });
      const res = await copy();
      keys.push(key);
      expect(res.statusCode, res.body).toBe(201);
      const copyId = res.json<{ id: string }>().id;
      eventIds.push(copyId);
      expect((await copy()).json<{ id: string }>().id).toBe(copyId);

      const copies = (await read(copyId)).polls;
      expect(copies.map((p) => p.question)).toEqual([
        "Первый",
        "Второй",
        "Третий",
      ]);
      for (const p of copies)
        expect(p).toMatchObject({
          state: "draft",
          voters: null,
          openedAt: null,
          closesAt: null,
          closedAt: null,
          closedBy: null,
        });
      expect(copies[0]!.kind).toBe("multiple");
      expect(copies[0]!.options.map((o) => o.label)).toEqual(["В", "Б", "А"]);
      expect(copies[0]!.options[0]!.id).not.toBe(closed.options[0]!.id);

      const [created] = await pollAudit(copies[1]!.id);
      expect(created).toMatchObject({
        event_type: "event_poll.created",
        subject_id: admin.sub,
        metadata: { eventId: copyId, sourcePollId: stillOpen.id },
      });
      expect((await pollRow(stillOpen.id)).state).toBe("open");
    });
  });

  describe("opening", () => {
    it("052 EARS-2: opening lasts three minutes by default, the chosen time, or has no limit, from the server's time", async () => {
      const arm = vi.spyOn(app.get(EventPollDeadlines), "arm");
      for (const [body, minutes] of [
        [{}, 3],
        [{ durationMinutes: 10 }, 10],
        [{ durationMinutes: null }, null],
      ] as const) {
        const eventId = await makeEvent();
        const { id } = await draft(eventId);
        const before = Date.now();
        const opened = poll(await open(eventId, id, body));
        const openedAt = Date.parse(opened.openedAt!);
        expect(openedAt).toBeGreaterThanOrEqual(before);
        expect(openedAt).toBeLessThanOrEqual(Date.now());
        expect(opened).toMatchObject({
          state: "open",
          voters: 0,
          closesAt:
            minutes === null
              ? null
              : new Date(openedAt + minutes * 60_000).toISOString(),
          closedAt: null,
          closedBy: null,
        });
        expect(opened.options.map((o) => [o.votes, o.percent])).toEqual([
          [0, 0],
          [0, 0],
        ]);
        if (minutes === null)
          expect(arm.mock.calls.map(([p]) => p)).not.toContain(id);
        else expect(arm).toHaveBeenCalledWith(id, new Date(opened.closesAt!));
      }
      const eventId = await makeEvent();
      const { id } = await draft(eventId);
      for (const durationMinutes of [0, 181, 1.5]) {
        const res = await open(eventId, id, { durationMinutes });
        expect(res.statusCode).toBe(400);
      }
      expect((await pollRow(id)).state).toBe("draft");
    });

    it("052 EARS-2: a poll does not open while its event is not live", async () => {
      const eventId = await makeEvent("draft");
      const { id } = await draft(eventId);
      for (const state of ["draft", "published", "ended", "hidden"] as const) {
        await setEventState(eventId, state);
        const res = await open(eventId, id);
        expect(res.statusCode, state).toBe(409);
        expect(res.json()).toMatchObject({ code: "event-not-live" });
      }
      expect((await pollRow(id)).transitions).toBe(0);
    });

    it("052 EARS-2: a second press keeps the first deadline", async () => {
      const eventId = await makeEvent();
      const first = await openedPoll(eventId);
      const again = poll(
        await open(eventId, first.id, { durationMinutes: 60 }, { as: admin }),
      );
      expect(again).toEqual(first);
      expect((await pollRow(first.id)).transitions).toBe(1);
    });

    it("052 EARS-2: two people opening one poll at the same moment open it once", async () => {
      const eventId = await makeEvent();
      const { id } = await draft(eventId);
      const [one, two] = await queued(
        eventId,
        () => open(eventId, id, { durationMinutes: 5 }),
        () => open(eventId, id, { durationMinutes: 60 }, { as: admin }),
      );
      expect(poll(two!)).toEqual(poll(one!));
      expect((await pollRow(id)).transitions).toBe(1);
      const audit = await pollAudit(id);
      expect(audit.map((r) => [r.event_type, r.subject_id])).toEqual([
        ["event_poll.created", director.sub],
        ["event_poll.opened", director.sub],
      ]);
    });

    it("052 EARS-3: two people opening two polls at the same moment open one, and the other is refused with its name", async () => {
      const eventId = await makeEvent();
      const a = await draft(eventId, { ...YES_NO, question: "Первый?" });
      const b = await draft(eventId, { ...YES_NO, question: "Второй?" });
      const [first, second] = await queued(
        eventId,
        () => open(eventId, a.id),
        () => open(eventId, b.id, {}, { as: admin }),
      );
      expect(poll(first!).state).toBe("open");
      expect(second!.statusCode).toBe(409);
      expect(second!.json()).toMatchObject({
        code: "another-poll-open",
        openPoll: { id: a.id, question: "Первый?" },
      });
      expect(await pollRow(b.id)).toMatchObject({
        state: "draft",
        transitions: 0,
      });
    });

    it("052 EARS-3: with another poll open the opening is refused and changes nothing", async () => {
      const eventId = await makeEvent();
      const running = await openedPoll(eventId, {
        ...YES_NO,
        question: "Идёт?",
      });
      const { id } = await draft(eventId);
      const res = await open(eventId, id);
      expect(res.statusCode).toBe(409);
      expect(res.json()).toMatchObject({
        code: "another-poll-open",
        openPoll: { id: running.id, question: "Идёт?" },
      });
      const [first, second] = (await read(eventId)).polls;
      expect(first).toEqual(running);
      expect(second!.state).toBe("draft");
      expect(await pollAudit(id)).toHaveLength(1);
      // A poll of another event is no obstacle.
      expect((await openedPoll(await makeEvent())).state).toBe("open");
    });

    it("052 EARS-3: the database itself refuses a second open poll of one event", async () => {
      const eventId = await makeEvent();
      await openedPoll(eventId);
      const { id } = await draft(eventId);
      await expect(
        pool.query(
          `UPDATE event_polls SET state = 'open', opened_at = now(), transitions = 1
            WHERE id = $1`,
          [id],
        ),
      ).rejects.toMatchObject({
        code: "23505",
        constraint: "event_polls_one_open_per_event",
      });
    });
  });

  describe("closing", () => {
    it("052 EARS-4: staff close the open poll; a second closing succeeds and changes nothing", async () => {
      const eventId = await makeEvent();
      const opened = await openedPoll(eventId);
      const closed = poll(await close(eventId, opened.id));
      expect(closed).toMatchObject({
        state: "closed",
        closedBy: "staff",
        openedAt: opened.openedAt,
        closesAt: opened.closesAt,
      });
      expect(poll(await close(eventId, opened.id, { as: admin }))).toEqual(
        closed,
      );
      expect((await pollRow(opened.id)).transitions).toBe(2);
      expect((await pollAudit(opened.id)).map((r) => r.event_type)).toEqual([
        "event_poll.created",
        "event_poll.opened",
        "event_poll.closed",
      ]);
      const { id } = await draft(eventId);
      const early = await close(eventId, id);
      expect(early.statusCode).toBe(409);
      expect(early.json()).toMatchObject({ code: "poll-not-open" });
    });

    it("052 EARS-4: after a restart the server closes every poll at its deadline with nobody reading", async () => {
      const past = await openedPoll(await makeEvent());
      const soon = await openedPoll(await makeEvent());
      const deadlines = [seconds(-30), seconds(0.7)];
      await moveDeadline(past.id, deadlines[0]!);
      await moveDeadline(soon.id, deadlines[1]!);
      const restarted = new EventPollDeadlines(
        app.get<DrizzleHandle["db"]>(DRIZZLE_DB),
        app.get(EventPollsRepository),
        app.get(EventPollNews),
      );
      try {
        await restarted.start();
        for (const [i, { id }] of [past, soon].entries()) {
          await vi.waitFor(
            async () => expect((await pollRow(id)).state).toBe("closed"),
            { timeout: 10_000, interval: 50 },
          );
          expect(await pollRow(id)).toMatchObject({
            closed_by: "deadline",
            closed_at: deadlines[i],
            transitions: 2,
          });
        }
      } finally {
        restarted.onModuleDestroy();
      }
    });

    it.each([
      ["EARS-4", "arms the deadlines", EventPollDeadlines],
      ["EARS-9", "starts the beat of the live results", EventPollLiveResults],
    ])("052 %s: the HTTP server %s when it starts", async (_, _what, loop) => {
      const start = vi.fn();
      await listenApiServer(
        {
          listen: vi.fn(),
          get: (token: unknown) =>
            token === loop ? { start } : { start: vi.fn() },
        } as unknown as NestFastifyApplication,
        0,
      );
      expect(start).toHaveBeenCalledOnce();
    });

    it("052 EARS-4: a poll past its deadline reads as closed by the deadline though no timer ran", async () => {
      const eventId = await makeEvent();
      const { id } = await openedPoll(eventId);
      const deadline = seconds(-60);
      await moveDeadline(id, deadline);
      const expected = {
        state: "closed",
        closedBy: "deadline",
        closedAt: deadline.toISOString(),
      };
      expect((await read(eventId)).polls[0]).toMatchObject(expected);
      expect(await pollRow(id)).toMatchObject({
        state: "closed",
        closed_by: "deadline",
        closed_at: deadline,
      });
      expect((await read(eventId)).polls[0]).toMatchObject(expected);
    });

    it("052 EARS-12: staff read the polls also when an expired one cannot be settled; it reads as closed, the failure is logged, and a command still fails", async () => {
      const eventId = await makeEvent();
      const { id } = await openedPoll(eventId);
      const deadline = seconds(-5);
      await moveDeadline(id, deadline);
      const settling = vi
        .spyOn(app.get(EventPollsRepository), "settleExpired")
        .mockRejectedValue(new Error("no connection"));
      const logged = vi.spyOn(Logger.prototype, "error");

      expect((await read(eventId)).polls[0]).toMatchObject({
        state: "closed",
        closedBy: "deadline",
        closedAt: deadline.toISOString(),
      });
      expect(logged).toHaveBeenCalledWith(
        expect.stringMatching(new RegExp(`${eventId}.*no connection`)),
      );
      expect((await close(eventId, id)).statusCode).toBe(500);
      expect((await pollRow(id)).state).toBe("open");

      settling.mockRestore();
      await read(eventId);
      expect((await pollRow(id)).state).toBe("closed");
    });

    it("052 EARS-4: a poll past its deadline stays closed by the deadline when staff press «Закрыть», and does not stop another opening", async () => {
      const eventId = await makeEvent();
      const late = await openedPoll(eventId);
      await moveDeadline(late.id, seconds(-5));
      expect(poll(await close(eventId, late.id)).closedBy).toBe("deadline");

      const again = poll(await open(eventId, late.id));
      expect(again.state).toBe("open");
      await moveDeadline(late.id, seconds(-5));
      const next = await openedPoll(eventId);
      expect(next.state).toBe("open");
      expect(await pollRow(late.id)).toMatchObject({
        state: "closed",
        closed_by: "deadline",
        transitions: 4,
      });
    });

    it.each(["close", "transition"] as const)(
      "052 EARS-4: the end of the event through /%s closes the open poll in the same transaction",
      async (by) => {
        const eventId = await makeEvent();
        const running = await openedPoll(eventId, YES_NO, null);
        const waiting = await draft(eventId);
        const res = await endEvent(eventId, by);
        expect(res.statusCode, res.body).toBe(200);
        expect(await pollRow(running.id)).toMatchObject({
          state: "closed",
          closed_by: "event_end",
          transitions: 2,
        });
        expect((await pollRow(waiting.id)).state).toBe("draft");
        const [event] = await capture("events", eventId);
        const closing = (await capture("event_polls", running.id)).at(-1)!;
        expect(closing.metadata["txid"]).toBe(event!.metadata["txid"]);
      },
    );

    it.each(["close", "transition"] as const)(
      "052 EARS-4: a poll whose deadline has passed stays closed by the deadline when the event ends through /%s",
      async (by) => {
        const eventId = await makeEvent();
        const { id } = await openedPoll(eventId);
        const deadline = seconds(-5);
        await moveDeadline(id, deadline);
        expect((await endEvent(eventId, by)).statusCode).toBe(200);
        expect(await pollRow(id)).toMatchObject({
          state: "closed",
          closed_by: "deadline",
          closed_at: deadline,
          transitions: 2,
        });
      },
    );

    it("052 EARS-4: an opening and the end of the event never leave a poll open in an ended event, whichever comes first", async () => {
      const first = await makeEvent();
      const a = await draft(first);
      const [opened, ended] = await queued(
        first,
        () => open(first, a.id),
        () => endEvent(first, "close"),
      );
      expect(poll(opened!).state).toBe("open");
      expect(ended!.statusCode, ended!.body).toBe(200);
      expect(await pollRow(a.id)).toMatchObject({
        state: "closed",
        closed_by: "event_end",
      });

      const second = await makeEvent();
      const b = await draft(second);
      const [end, late] = await queued(
        second,
        () => endEvent(second, "close"),
        () => open(second, b.id),
      );
      expect(end!.statusCode, end!.body).toBe(200);
      expect(late!.statusCode).toBe(409);
      expect(late!.json()).toMatchObject({ code: "event-not-live" });
      expect((await pollRow(b.id)).state).toBe("draft");
    });

    it("052 EARS-2: a poll opened again keeps its votes and gets a new deadline", async () => {
      const eventId = await makeEvent();
      const opened = await openedPoll(eventId, YES_NO, 1);
      await vote(opened, 0);
      await vote(opened, 0);
      await vote(opened, 1);
      const closed = poll(await close(eventId, opened.id));
      const again = poll(
        await open(eventId, opened.id, { durationMinutes: 20 }),
      );
      expect(again).toMatchObject({
        state: "open",
        voters: 3,
        options: [
          { votes: 2, percent: 67 },
          { votes: 1, percent: 33 },
        ],
        closedAt: null,
        closedBy: null,
      });
      expect(again.options).toEqual(closed.options);
      expect(Date.parse(again.closesAt!)).toBe(
        Date.parse(again.openedAt!) + 20 * 60_000,
      );
      expect((await pollRow(opened.id)).transitions).toBe(3);
    });
  });

  describe("staff results", () => {
    it("052 EARS-12: staff read votes, percents and voters while a poll runs and after the broadcast, and never who chose what", async () => {
      const eventId = await makeEvent();
      const several = await openedPoll(eventId, {
        question: "Что назначаете?",
        options: ["А", "Б", "В"],
        kind: "multiple",
      });
      const voters = [
        await vote(several, 0, 1),
        await vote(several, 0),
        await vote(several, 0, 1),
      ];
      const results = {
        voters: 3,
        options: [
          { label: "А", votes: 3, percent: 100 },
          { label: "Б", votes: 2, percent: 67 },
          { label: "В", votes: 0, percent: 0 },
        ],
      };
      expect((await read(eventId)).polls[0]).toMatchObject({
        state: "open",
        ...results,
      });
      poll(await close(eventId, several.id));
      const one = await openedPoll(eventId);
      voters.push(await vote(one, 1));

      expect((await endEvent(eventId, "close")).statusCode).toBe(200);
      await pool.query(
        "UPDATE events SET show_presence_count = false WHERE id = $1",
        [eventId],
      );
      const res = await send("GET", eventId, "", undefined, { as: admin });
      const { polls } = EventPollAdminListSchema.strict().parse(res.json());
      expect(polls[0]).toMatchObject({ state: "closed", ...results });
      expect(polls[1]).toMatchObject({
        state: "closed",
        closedBy: "event_end",
        voters: 1,
        options: [
          { votes: 0, percent: 0 },
          { votes: 1, percent: 100 },
        ],
      });
      for (const id of [...voters, ...voterSubs])
        expect(res.body).not.toContain(id);
    });
  });

  describe("access, audit and repeats", () => {
    const requests = (eventId: string, pollId: string) =>
      [
        ["GET", eventId, "", undefined],
        ["POST", eventId, "", YES_NO],
        ["PATCH", eventId, `/${pollId}`, { kind: "multiple" }],
        ["DELETE", eventId, `/${pollId}`, undefined],
        ["POST", eventId, `/${pollId}/open`, {}],
        ["POST", eventId, `/${pollId}/close`, undefined],
      ] as const;

    it("052 EARS-13: a guest, a doctor's account and every other staff role are refused on all six requests", async () => {
      const eventId = await makeEvent();
      const { id } = await draft(eventId);
      const doctor = await register("doctor");
      const doctorSid = await signIn(app, doctor.email, PASSWORD, {
        device: DEVICE,
      });
      const callers: [string, number, Record<string, string>][] = [
        ["guest", 401, DEVICE],
        ["doctor", 401, { ...DEVICE, ...authHeaders(doctorSid) }],
      ];
      for (const role of GRANTABLE_STAFF_ROLES)
        if (role !== "platform_admin" && role !== "broadcast_director")
          callers.push([role, 403, (await staff(role)).headers]);
      expect(callers.length).toBeGreaterThan(2);

      for (const [who, status, headers] of callers)
        for (const [method, event, tail, payload] of requests(eventId, id)) {
          const res = await app.inject({
            method,
            url: `/v1/admin/events/${event}/polls${tail}`,
            headers: { ...headers, "idempotency-key": randomUUID() },
            ...(payload ? { payload } : {}),
          });
          expect(res.statusCode, `${who} ${method} ${tail}`).toBe(status);
        }
      expect((await read(eventId)).polls).toHaveLength(1);
      expect(await pollAudit(id)).toHaveLength(1);
    }, 60_000);

    it("052 EARS-13: platform_admin and broadcast_director run a poll, and every change leaves one audit event with its actor", async () => {
      for (const as of [admin, director]) {
        const eventId = await makeEvent();
        const created = await send("POST", eventId, "", YES_NO, { as });
        expect(created.statusCode).toBe(201);
        const { id } = created.json<EventPollAdmin>();
        const change = { options: ["Да", "Нет", "Иногда"] };
        poll(await send("PATCH", eventId, `/${id}`, change, { as }));
        poll(await send("PATCH", eventId, `/${id}`, change, { as }));
        poll(await open(eventId, id, {}, { as }));
        poll(await close(eventId, id, { as }));
        poll(await open(eventId, id, {}, { as }));
        expect((await endEvent(eventId, "close", as)).statusCode).toBe(200);

        const ledger = await pollAudit(id);
        expect(ledger.map((r) => r.event_type)).toEqual([
          "event_poll.created",
          "event_poll.updated",
          "event_poll.opened",
          "event_poll.closed",
          "event_poll.opened",
          "event_poll.closed",
        ]);
        for (const row of ledger)
          expect(row).toMatchObject({
            subject_id: as.sub,
            metadata: { aggregateId: id, eventId },
          });
        expect(ledger[3]!.metadata["cause"]).toBe("staff");
        expect(ledger[5]!.metadata["cause"]).toBe("event_end");
        for (const row of await capture("event_polls", id))
          expect(row).toMatchObject({
            subject_id: as.sub,
            metadata: { source: "admin-ui" },
          });
      }
    });

    it("052 EARS-13: deleting a draft leaves one audit event with its actor", async () => {
      const eventId = await makeEvent("draft");
      const { id } = await draft(eventId);
      await send("DELETE", eventId, `/${id}`, undefined, { as: admin });
      expect(
        (await pollAudit(id)).map((r) => [r.event_type, r.subject_id]),
      ).toEqual([
        ["event_poll.created", director.sub],
        ["event_poll.deleted", admin.sub],
      ]);
    });

    it("052 EARS-13: a closing by the deadline is recorded to the system, whoever's request met it, and the rest of the request to its actor", async () => {
      const bySystem = async (id: string) => {
        const closed = (await pollAudit(id)).filter(
          (r) => r.event_type === "event_poll.closed",
        );
        expect(closed).toHaveLength(1);
        expect(closed[0]).toMatchObject({
          subject_id: null,
          metadata: { cause: "deadline", source: POLL_DEADLINE_SOURCE },
        });
        const row = (await capture("event_polls", id)).at(-1)!;
        expect(row).toMatchObject({
          subject_id: null,
          metadata: { source: POLL_DEADLINE_SOURCE },
        });
        return row.metadata["txid"];
      };
      const byDirector = {
        subject_id: director.sub,
        metadata: { source: "admin-ui" },
      };
      const expired = async (eventId: string) => {
        const { id } = await openedPoll(eventId);
        await moveDeadline(id, seconds(-5));
        return id;
      };

      const inRead = await makeEvent();
      const met = await expired(inRead);
      await read(inRead);
      await bySystem(met);

      const inOpening = await makeEvent();
      const before = await expired(inOpening);
      const next = await openedPoll(inOpening);
      const [opening] = await capture("event_polls", next.id);
      expect(opening).toMatchObject(byDirector);
      expect(opening!.metadata["txid"]).toBe(await bySystem(before));

      const inClosing = await makeEvent();
      const pressed = await expired(inClosing);
      poll(await close(inClosing, pressed));
      await bySystem(pressed);

      const inEnd = await makeEvent();
      const last = await expired(inEnd);
      expect((await endEvent(inEnd, "close")).statusCode).toBe(200);
      const [event] = await capture("events", inEnd);
      expect(event).toMatchObject(byDirector);
      expect(event!.metadata["txid"]).toBe(await bySystem(last));
    });

    it("052 EARS-1: a repeat under the same key answers the first result and creates nothing", async () => {
      const eventId = await makeEvent("draft");
      const key = randomUUID();
      const first = await send("POST", eventId, "", YES_NO, { key });
      const again = await send("POST", eventId, "", YES_NO, { key });
      expect(again.statusCode).toBe(201);
      expect(again.json()).toEqual(first.json());
      expect((await read(eventId)).polls).toHaveLength(1);
      const other = await send(
        "POST",
        eventId,
        "",
        { ...YES_NO, kind: "multiple" },
        { key },
      );
      expect(other.statusCode).toBe(409);
      expect(other.json()).toMatchObject({ code: "IDEMPOTENCY_KEY_REUSED" });
      const keyless = await app.inject({
        method: "POST",
        url: `/v1/admin/events/${eventId}/polls`,
        headers: director.headers,
        payload: YES_NO,
      });
      expect(keyless.statusCode).toBe(428);
    });

    it("052 EARS-2: a refused opening frees its key, so the same press works once the event is live", async () => {
      const eventId = await makeEvent("published");
      const { id } = await draft(eventId);
      const key = randomUUID();
      expect((await open(eventId, id, {}, { key })).statusCode).toBe(409);
      await setEventState(eventId, "live");
      expect(poll(await open(eventId, id, {}, { key })).state).toBe("open");
    });
  });

  describe("polls switched off", () => {
    it("052 EARS-14: the server refuses to open a poll and says so in the read; the rest works", async () => {
      const off = await boot(false);
      try {
        const there = { on: off, as: await staff("broadcast_director", off) };
        const eventId = await makeEvent();
        const { id } = await draft(eventId);
        const res = await open(eventId, id, {}, there);
        expect(res.statusCode).toBe(409);
        expect(res.json()).toMatchObject({ code: "polls-disabled" });
        const list = await read(eventId, there);
        expect(list.enabled).toBe(false);
        expect(list.polls[0]!.state).toBe("draft");

        await openedPoll(eventId);
        const running = (await read(eventId, there)).polls[1]!;
        const closed = await close(eventId, running.id, there);
        expect(poll(closed).state).toBe("closed");
      } finally {
        await off.close();
      }
    }, 60_000);
  });
});
