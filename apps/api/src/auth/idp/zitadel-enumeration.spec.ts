import { describe, expect, it } from "vitest";
import { InMemoryReconcileStateStore } from "../reconcile-state.store.js";
import { ReconcileService } from "../reconcile.service.js";
import type { AuthAuditLog } from "../session/auth-audit.types.js";
import type { UserMirrorService } from "../user-mirror.service.js";
import type { FetchLike } from "./zitadel.idp.js";
import { ZitadelIdpClient } from "./zitadel.idp.js";

/**
 * #4447: the two full enumerations the EARS-19 sweep acts on. The sweep
 * soft-deletes every mirror row missing from `listUsers()`, so a list that is
 * not whole must throw, whatever the population. Both run here against a
 * directory double that pages the way Zitadel v4.17 does: users ordered by id
 * (descending unless `asc`), the total counted per request, the count absent on
 * a page past the end; grants in no order at all.
 */

const CONFIG = {
  baseUrl: "http://idp.test:9080",
  serviceToken: "svc-token",
  projectId: "proj-1",
  orgId: "org-1",
};

interface SearchBody {
  query: { offset: string | number; limit: number; asc?: boolean };
  sortingColumn?: string;
}

const subOf = (n: number) => `u-${String(n).padStart(7, "0")}`;
const subs = (count: number) =>
  Array.from({ length: count }, (_, i) => subOf(i));

function directory(opts: {
  users?: string[];
  grants?: string[];
  /** Overrides the reported user total; `null` omits it. */
  userTotal?: (real: number) => number | null;
  /** Overrides the grant rows of one request. */
  grantPage?: (request: number, offset: number, limit: number) => string[];
  /** Overrides the reported grant total; `null` omits it. */
  grantTotal?: number | null;
  /** Runs after each answered user page: the directory changes under the reader. */
  afterUserPage?: (request: number, users: string[]) => void;
  /** The same for an answered grant page. */
  afterGrantPage?: (request: number, grants: string[]) => void;
}) {
  const users = opts.users ?? [];
  const grants = opts.grants ?? [];
  const writes: string[] = [];
  let userRequests = 0;
  let grantRequests = 0;
  const answer = (json: unknown) =>
    Promise.resolve({
      ok: true,
      status: 200,
      json: () => Promise.resolve(json),
    });
  const fetchImpl: FetchLike = (url, init) => {
    const body = JSON.parse(init.body ?? "{}") as SearchBody;
    if (url.endsWith("/v2/users")) {
      userRequests += 1;
      const offset = Number(body.query.offset);
      const sorted = [...users].sort();
      if (!body.query.asc) sorted.reverse();
      const rows = sorted.slice(offset, offset + body.query.limit);
      const total = opts.userTotal
        ? opts.userTotal(users.length)
        : users.length;
      const json = {
        details:
          rows.length === 0 || total === null
            ? {}
            : { totalResult: String(total) },
        result: rows.map((userId) => ({
          userId,
          state: "USER_STATE_ACTIVE",
          human: { email: { email: `${userId}@ds.test`, isVerified: true } },
        })),
      };
      opts.afterUserPage?.(userRequests, users);
      return answer(json);
    }
    if (url.endsWith("/management/v1/users/grants/_search")) {
      grantRequests += 1;
      const offset = Number(body.query.offset);
      const { limit } = body.query;
      const rows = opts.grantPage
        ? opts.grantPage(grantRequests, offset, limit)
        : grants.slice(offset, offset + limit);
      const json = {
        details:
          opts.grantTotal === null
            ? {}
            : { totalResult: String(opts.grantTotal ?? grants.length) },
        result: rows.map((sub) => ({
          id: `g-${sub}`,
          userId: sub,
          projectId: "proj-1",
          roleKeys: ["doctor_guest"],
        })),
      };
      opts.afterGrantPage?.(grantRequests, grants);
      return answer(json);
    }
    if (init.method === "GET") {
      return Promise.resolve({
        ok: false,
        status: 404,
        json: () => Promise.resolve({ code: 5 }),
      });
    }
    writes.push(url);
    return answer({});
  };
  return {
    idp: new ZitadelIdpClient({ ...CONFIG, fetchImpl }),
    writes,
    requests: () => ({ users: userRequests, grants: grantRequests }),
  };
}

function mirrorOf(active: string[]) {
  const softDeleted: string[] = [];
  let upserts = 0;
  const mirror = {
    upsertIfUnchanged: () => {
      upserts += 1;
      return Promise.resolve({ changedIdentityFields: [] });
    },
    softDelete: (sub: string) => {
      softDeleted.push(sub);
      return Promise.resolve(true);
    },
    listActiveSubs: () => Promise.resolve(active),
    listIdentities: () =>
      Promise.resolve(
        new Map(
          active.map((sub) => [
            sub,
            {
              email: `${sub}@ds.test`,
              phone: null,
              emailVerified: true,
              phoneVerified: false,
              deactivatedAt: null,
            },
          ]),
        ),
      ),
  } as unknown as UserMirrorService;
  return { mirror, softDeleted, upserts: () => upserts };
}

const audit = { record: () => Promise.resolve() } as unknown as AuthAuditLog;

const sweepOf = (idp: ZitadelIdpClient, mirror: UserMirrorService) =>
  new ReconcileService(
    idp,
    mirror,
    audit,
    new InMemoryReconcileStateStore(),
  ).sweep();

describe("ZitadelIdpClient.listUsers returns the whole directory or throws (003 EARS-19, #4447)", () => {
  it("EARS-19: enumerates a directory past 100,000 users in full", async () => {
    const all = subs(100_350);
    const { idp, requests } = directory({ users: all });
    const listed = await idp.listUsers();
    expect(listed).toHaveLength(all.length);
    expect(new Set(listed.map((u) => u.sub)).size).toBe(all.length);
    expect(requests().users).toBeLessThan(115);
  });

  it("EARS-19: without a reported total, reads to the short page", async () => {
    const { idp } = directory({ users: subs(2_500), userTotal: () => null });
    await expect(idp.listUsers()).resolves.toHaveLength(2_500);
  });

  it("EARS-19: without a reported total, a directory past the fixed guard throws", async () => {
    const fetchImpl: FetchLike = (_url, init) => {
      const { query } = JSON.parse(init.body ?? "{}") as SearchBody;
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            result: subs(query.limit).map((_, i) => ({
              userId: subOf(Number(query.offset) + i),
            })),
          }),
      });
    };
    const idp = new ZitadelIdpClient({ ...CONFIG, fetchImpl });
    await expect(idp.listUsers()).rejects.toThrow(/incomplete/);
  });

  it("EARS-19: fewer users than the reported total throws", async () => {
    const { idp } = directory({ users: subs(250), userTotal: (n) => n + 1 });
    await expect(idp.listUsers()).rejects.toThrow(/incomplete/);
  });

  it("EARS-19: an empty page under a non-zero directory is not read as its end", async () => {
    const fetchImpl: FetchLike = () =>
      Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ details: { totalResult: "5" } }),
      });
    const idp = new ZitadelIdpClient({ ...CONFIG, fetchImpl });
    await expect(idp.listUsers()).rejects.toThrow(/incomplete/);
  });

  it("EARS-19: an empty directory is an empty list", async () => {
    await expect(directory({}).idp.listUsers()).resolves.toEqual([]);
  });

  it("EARS-19: users created while it pages are listed, nobody twice", async () => {
    const { idp } = directory({
      users: subs(3_000),
      afterUserPage: (request, users) => {
        if (request <= 3) users.push(subOf(10_000 + request));
      },
    });
    const listed = (await idp.listUsers()).map((u) => u.sub);
    expect(new Set(listed).size).toBe(listed.length);
    expect(listed).toEqual(
      expect.arrayContaining([...subs(3_000), subOf(10_001), subOf(10_002)]),
    );
  });

  it("EARS-19: users deleted while it pages hide nobody who stays", async () => {
    const stay = subs(4_500).slice(30);
    const { idp } = directory({
      users: subs(4_500),
      // The deletions move every later user across the page edge; the creations
      // keep the total unchanged, so the count alone would not show it.
      afterUserPage: (request, users) => {
        if (request !== 2) return;
        users.splice(0, 30);
        users.push(...subs(30).map((_, i) => subOf(10_000 + i)));
      },
    });
    const listed = new Set((await idp.listUsers()).map((u) => u.sub));
    expect(stay.filter((sub) => !listed.has(sub))).toEqual([]);
  });

  it("EARS-19: a deletion on every page does not exhaust the page budget", async () => {
    const all = subs(20_000);
    const { idp } = directory({
      users: [...all],
      afterUserPage: (_request, users) => {
        users.shift();
      },
    });
    const listed = (await idp.listUsers()).map((u) => u.sub);
    expect(listed).toEqual(all);
  });
});

describe("ZitadelIdpClient.getUserOrThrow reads one user or says why not (003 EARS-19, #4757)", () => {
  const reading = (status: number, json: () => Promise<unknown>) => {
    const calls: string[] = [];
    const fetchImpl: FetchLike = (url, init) => {
      calls.push(`${init.method} ${url}`);
      return Promise.resolve({ ok: status < 300, status, json });
    };
    return { idp: new ZitadelIdpClient({ ...CONFIG, fetchImpl }), calls };
  };
  const body = (json: unknown) => () => Promise.resolve(json);

  it("EARS-19: reads the user by id", async () => {
    const { idp, calls } = reading(
      200,
      body({
        user: {
          userId: "u 1",
          state: "USER_STATE_ACTIVE",
          human: {
            email: { email: "u1@ds.test", isVerified: true },
            phone: { phone: "+79990000001" },
          },
        },
      }),
    );
    await expect(idp.getUserOrThrow("u 1")).resolves.toEqual({
      sub: "u 1",
      email: "u1@ds.test",
      phone: "+79990000001",
      emailVerified: true,
      phoneVerified: false,
      active: true,
    });
    expect(calls).toEqual([`GET ${CONFIG.baseUrl}/v2/users/u%201`]);
  });

  it("EARS-19: any state but active is inactive", async () => {
    const { idp } = reading(
      200,
      body({ user: { userId: "u1", state: "USER_STATE_LOCKED" } }),
    );
    await expect(idp.getUserOrThrow("u1")).resolves.toMatchObject({
      active: false,
    });
  });

  it("EARS-19: Zitadel's own 404 (code 5) is a user who does not exist", async () => {
    const { idp } = reading(404, body({ code: 5 }));
    await expect(idp.getUserOrThrow("u1")).resolves.toBeNull();
  });

  it.each([
    ["a refused read", 403, body({})],
    ["an outage", 503, body({})],
    ["a 404 without Zitadel's code", 404, body({ message: "Not Found" })],
    ["a 404 that is not JSON", 404, () => Promise.reject(new SyntaxError("<"))],
    ["no user", 200, body({})],
    ["another user", 200, body({ user: { userId: "u2", state: "x" } })],
    ["no state", 200, body({ user: { userId: "u1" } })],
    ["no JSON", 200, () => Promise.reject(new SyntaxError("not JSON"))],
  ])(
    "EARS-19: %s throws, never reads as deleted",
    async (_case, status, json) => {
      await expect(
        reading(status, json).idp.getUserOrThrow("u1"),
      ).rejects.toThrow();
    },
  );
});

describe("ZitadelIdpClient.listProjectGrantsWithRoles throws on a list short of its total (#4447)", () => {
  const list = (idp: ZitadelIdpClient) =>
    idp.listProjectGrantsWithRoles(["doctor_guest"]);

  it("EARS-19: a page that repeats rows and hides others is read again until every grant is seen", async () => {
    const grants = subs(1_500);
    const { idp } = directory({
      grants,
      // The search takes no sort order: the first pass's second page repeats
      // rows of its first page instead of the last 500.
      grantPage: (request, offset, limit) =>
        request === 2
          ? grants.slice(0, 500)
          : grants.slice(offset, offset + limit),
    });
    await expect(list(idp)).resolves.toHaveLength(1_500);
  });

  it("EARS-19: grants created behind the cursor in every pass are not required", async () => {
    const atStart = subs(2_500);
    let created = 0;
    const { idp } = directory({
      grants: [...atStart],
      afterGrantPage: (_request, grants) => {
        grants.unshift(subOf(1_000_000 + (created += 1)));
      },
    });
    const listed = new Set((await list(idp)).map((holder) => holder.sub));
    expect(atStart.filter((sub) => !listed.has(sub))).toEqual([]);
  });

  it("EARS-19: a grant deleted before its page is read is not required", async () => {
    const { idp } = directory({
      grants: subs(1_500),
      afterGrantPage: (request, grants) => {
        if (request === 1) grants.pop();
      },
    });
    await expect(list(idp)).resolves.toHaveLength(1_499);
  });

  it("EARS-19: a grant every pass skips throws, whatever was created meanwhile", async () => {
    const grants = subs(1_500);
    const { idp } = directory({
      grants,
      grantPage: (_request, offset, limit) =>
        grants.slice(offset, offset + limit).filter((sub) => sub !== subOf(7)),
    });
    await expect(list(idp)).rejects.toThrow(/incomplete/);
  });

  it("EARS-19: fewer grants than the reported total throws", async () => {
    const { idp } = directory({ grants: subs(20), grantTotal: 21 });
    await expect(list(idp)).rejects.toThrow(/incomplete/);
  });

  it("EARS-19: a search that never ends throws instead of looping", async () => {
    const { idp } = directory({
      grantTotal: null,
      grantPage: (_request, _offset, limit) => subs(limit),
    });
    await expect(list(idp)).rejects.toThrow(/incomplete/);
  });
});

describe("ReconcileService.sweep over an enumeration that is not whole (003 EARS-19, #4447)", () => {
  it("EARS-19: a mirror row whose user sits past the 100,000th is not soft-deleted", async () => {
    const all = subs(100_350);
    const { idp } = directory({ users: all, grants: all });
    const { mirror, softDeleted } = mirrorOf([...all, "ghost"]);
    const result = await sweepOf(idp, mirror);
    expect(softDeleted).toEqual(["ghost"]);
    expect(result).toEqual({ reconciled: all.length, deactivated: 1 });
  });

  it("EARS-19: when the total is not reached the sweep fails before any write", async () => {
    const all = subs(250);
    const { idp, writes } = directory({
      users: all,
      grants: all,
      userTotal: (n) => n + 1,
    });
    const { mirror, softDeleted, upserts } = mirrorOf(all);
    await expect(sweepOf(idp, mirror)).rejects.toThrow(/incomplete/);
    expect(softDeleted).toEqual([]);
    expect(upserts()).toBe(0);
    expect(writes).toEqual([]);
  });
});

describe("ZitadelIdpClient.listUserChanges reads a whole window of the event log (003 EARS-19, #4777)", () => {
  const T0 = Date.parse("2026-12-15T10:00:00Z");
  interface LogEvent {
    sub: string;
    at: number;
    type?: string;
  }
  interface EventSearch {
    asc: boolean;
    limit: number;
    range: { since: string; until: string };
    aggregateTypes: string[];
    eventTypes: string[];
  }
  /** Answers as v4.17.3 does: both bounds exclusive, at most 1000 events. */
  const log = (events: LogEvent[]) => {
    const asked: { url: string; body: EventSearch }[] = [];
    const fetchImpl: FetchLike = (url, init) => {
      const body = JSON.parse(init.body ?? "{}") as EventSearch;
      asked.push({ url, body });
      const { since, until } = body.range;
      const found = events
        .filter(
          ({ at, type = "user.human.added" }) =>
            at > Date.parse(since) &&
            at < Date.parse(until) &&
            body.eventTypes.includes(type),
        )
        .slice(0, Math.min(body.limit, 1_000));
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            events: found.map(({ sub, at, type = "user.human.added" }) => ({
              aggregate: { id: sub },
              type: { type },
              creationDate: new Date(at).toISOString(),
            })),
          }),
      });
    };
    return { asked, idp: new ZitadelIdpClient({ ...CONFIG, fetchImpl }) };
  };
  const read = (idp: ZitadelIdpClient) =>
    idp.listUserChanges(new Date(T0), new Date(T0 + 300_000));

  it("003 EARS-19: names each user once, the window's first moment included, its end not", async () => {
    const { idp, asked } = log([
      { sub: "before", at: T0 - 1 },
      { sub: "first", at: T0 },
      { sub: "gone", at: T0 + 5 },
      { sub: "gone", at: T0 + 6, type: "user.removed" },
      { sub: "gone", at: T0 + 7, type: "user.locked" },
      { sub: "other", at: T0 + 8, type: "user.token.added" },
      { sub: "next", at: T0 + 300_000 },
    ]);
    expect(await read(idp)).toEqual([
      { sub: "first", removed: false },
      { sub: "gone", removed: true },
    ]);
    expect(asked).toHaveLength(1);
    expect(asked[0]!.url).toBe("http://idp.test:9080/admin/v1/events/_search");
    expect(asked[0]!.body).toMatchObject({
      asc: true,
      limit: 1_000,
      aggregateTypes: ["user"],
    });
    expect(asked[0]!.body.eventTypes.length).toBeLessThanOrEqual(30);
  });

  it("003 EARS-19: a page that ends inside one moment loses none of its events", async () => {
    // Events 995-1004 share one timestamp: the first page ends in the middle.
    const events = Array.from({ length: 2_300 }, (_, i) => ({
      sub: subOf(i),
      at: T0 + (i >= 995 && i < 1_005 ? 995 : i),
    }));
    const { idp, asked } = log(events);
    const named = (await read(idp)).map((c) => c.sub);
    expect(named).toEqual(events.map((e) => e.sub));
    expect(asked).toHaveLength(3);
  });

  it("003 EARS-19: a full page of one moment throws rather than skip or loop", async () => {
    const { idp, asked } = log(
      subs(1_001).map((sub) => ({ sub, at: T0 + 10 })),
    );
    await expect(read(idp)).rejects.toThrow(/cannot advance/);
    expect(asked.length).toBeLessThanOrEqual(2);
  });

  it.each([
    ["a refusal", false, {}],
    ["an event without a user", true, { events: [{ creationDate: "x" }] }],
  ])("003 EARS-19: %s throws", async (_case, ok, json) => {
    const fetchImpl: FetchLike = () =>
      Promise.resolve({
        ok,
        status: ok ? 200 : 500,
        json: () => Promise.resolve(json),
      });
    await expect(
      read(new ZitadelIdpClient({ ...CONFIG, fetchImpl })),
    ).rejects.toThrow(/event search/);
  });
});

describe("ZitadelIdpClient.listUsersBySub (003 EARS-19, #4777)", () => {
  it("003 EARS-19: reads the named users in one search and throws on a refusal", async () => {
    const bodies: unknown[] = [];
    const answering =
      (ok: boolean): FetchLike =>
      (_url, init) => {
        bodies.push(JSON.parse(init.body ?? "{}"));
        return Promise.resolve({
          ok,
          status: ok ? 200 : 503,
          json: () =>
            Promise.resolve({
              result: [
                {
                  userId: "u1",
                  state: "USER_STATE_LOCKED",
                  human: { email: { email: "u1@ds.test", isVerified: true } },
                },
              ],
            }),
        });
      };
    const client = (ok: boolean) =>
      new ZitadelIdpClient({ ...CONFIG, fetchImpl: answering(ok) });
    expect(await client(true).listUsersBySub(["u1", "u2"])).toEqual([
      {
        sub: "u1",
        email: "u1@ds.test",
        phone: undefined,
        emailVerified: true,
        phoneVerified: false,
        active: false,
      },
    ]);
    expect(bodies).toEqual([
      {
        query: { limit: 1_000 },
        queries: [{ inUserIdsQuery: { userIds: ["u1", "u2"] } }],
      },
    ]);
    await expect(client(false).listUsersBySub(["u1"])).rejects.toThrow(
      "HTTP 503",
    );
  });
});
