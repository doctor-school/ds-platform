import { Logger } from "@nestjs/common";
import { DrizzleQueryError, getTableColumns, type SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { users, type User } from "@ds/db";
import type { IdpClient, IdpUser, IdpUserChange } from "./idp/idp.types.js";
import { DrizzlePhoneMirror } from "./phone/phone-mirror.js";
import { InMemoryReconcileStateStore } from "./reconcile-state.store.js";
import { ReconcileService } from "./reconcile.service.js";
import type {
  AuthAuditEvent,
  AuthAuditLog,
} from "./session/auth-audit.types.js";
import { UserMirrorService } from "./user-mirror.service.js";

/**
 * #119 + #753 + #4757: `ReconcileService` keeps the mirror in step with the
 * IdP, at full reconciliation depth (design §11). Both passes run here over the real `UserMirrorService` and an in-memory `users` table,
 * against a directory double that other writers can change at each step of the
 * pass. The same writes against Postgres: `test/auth/reconcile-depth.e2e-spec.ts`.
 */

type Row = Pick<
  User,
  | "zitadelSub"
  | "email"
  | "phone"
  | "emailVerified"
  | "phoneVerified"
  | "role"
  | "deactivatedAt"
  | "updatedAt"
>;

const SEEDED_AT = new Date("2026-01-01T00:00:00Z");

const rowOf = (zitadelSub: string, fields: Partial<Row> = {}): Row => ({
  zitadelSub,
  email: `${zitadelSub}@ds.test`,
  phone: null,
  emailVerified: false,
  phoneVerified: false,
  role: "doctor_guest",
  deactivatedAt: null,
  updatedAt: SEEDED_AT,
  ...fields,
});

/** The `users` table in memory, answering the statements the mirror issues. */
function usersTable(seed: Row[]) {
  const rows = seed.map((r) => ({ ...r }));
  const dialect = new PgDialect();
  const keyOf = new Map(
    Object.entries(getTableColumns(users)).map(([key, c]) => [c.name, key]),
  );
  const matching = (where?: SQL): Row[] => {
    if (!where) return [...rows];
    const { sql, params } = dialect.sqlToQuery(where);
    if (/^"users"\."zitadel_sub" in \([^)]*\)$/.test(sql))
      return rows.filter((row) => params.includes(row.zitadelSub));
    const terms = [
      ...sql.matchAll(
        /"users"\."(\w+)" (?:(is null)|(?:=|is not distinct from) \$(\d+))/g,
      ),
    ];
    if (terms.length !== sql.split(" and ").length) {
      throw new Error(`usersTable cannot evaluate: ${sql}`);
    }
    return rows.filter((row) =>
      terms.every(([, column, isNull, param]) => {
        const value = row[keyOf.get(column!) as keyof Row];
        return isNull ? value === null : value === params[Number(param) - 1];
      }),
    );
  };
  const assertEmailFree = (email: unknown, owner: string) => {
    if (email && rows.some((r) => r.zitadelSub !== owner && r.email === email))
      throw Object.assign(new Error("duplicate key"), {
        code: "23505",
        constraint: "users_email_unique",
      });
  };
  const assertPhoneFree = (phone: unknown, owner: string) => {
    if (phone && rows.some((r) => r.zitadelSub !== owner && r.phone === phone))
      throw Object.assign(new Error("duplicate key"), {
        code: "23505",
        constraint: "users_phone_unique",
      });
  };
  const done = (written: Row[]) =>
    Object.assign(Promise.resolve(), {
      returning: () => Promise.resolve(written.map((r) => ({ ...r }))),
    });
  const write = (hit: Row[], values: Partial<Row>) => {
    for (const row of hit) {
      assertEmailFree(values.email, row.zitadelSub);
      assertPhoneFree(values.phone, row.zitadelSub);
      Object.assign(row, values);
    }
    return done(hit);
  };
  const tx = {
    update: () => ({
      set: (values: Partial<Row>) => ({
        where: (where: SQL) => write(matching(where), values),
      }),
    }),
    insert: () => ({
      values: (values: Partial<Row> & { zitadelSub: string }) => {
        const existing = rows.filter((r) => r.zitadelSub === values.zitadelSub);
        const create = () => {
          assertEmailFree(values.email, values.zitadelSub);
          assertPhoneFree(values.phone, values.zitadelSub);
          const row = rowOf(values.zitadelSub, {
            ...values,
            email: values.email ?? null,
          });
          rows.push(row);
          return done([row]);
        };
        return {
          onConflictDoNothing: () => (existing.length ? done([]) : create()),
          onConflictDoUpdate: (c: { set: Partial<Row> }) =>
            existing.length ? write(existing, c.set) : create(),
        };
      },
    }),
  };
  const db = {
    ...tx,
    select: (fields?: Record<string, { name: string }>) => ({
      from: () => {
        const answer = (where?: SQL) => {
          const found = matching(where).map((row) =>
            fields
              ? Object.fromEntries(
                  Object.entries(fields).map(([key, column]) => [
                    key,
                    row[keyOf.get(column.name) as keyof Row],
                  ]),
                )
              : { ...row },
          );
          return Object.assign(Promise.resolve(found), {
            limit: (n: number) => Promise.resolve(found.slice(0, n)),
          });
        };
        return Object.assign(answer(), { where: answer });
      },
    }),
    transaction: (fn: (t: typeof tx) => unknown) => fn(tx),
  } as never;
  return {
    db,
    row: (sub: string) => rows.find((r) => r.zitadelSub === sub),
  };
}

type DirectoryUser = Partial<IdpUser> & { sub: string };

/** Other writers, run at one step of the pass. */
interface Meanwhile {
  /** After the user list was taken, before the sweep reads anything else. */
  afterList?: () => unknown;
  /** Right before one user is re-read at the IdP. */
  beforeRead?: (sub: string) => unknown;
  /** After that answer was formed, before the sweep acts on it. */
  afterRead?: (sub: string) => unknown;
}

function world(opts: {
  users: DirectoryUser[];
  rows?: Row[];
  /** Defaults to everybody. */
  holders?: string[];
}) {
  const directory = new Map<string, IdpUser>(
    opts.users.map((u) => [
      u.sub,
      { emailVerified: false, phoneVerified: false, active: true, ...u },
    ]),
  );
  const table = usersTable(opts.rows ?? []);
  const mirror = new UserMirrorService(table.db);
  const phones = new DrizzlePhoneMirror(table.db);
  const holders = opts.holders ?? opts.users.map((u) => u.sub);
  const granted: string[] = [];
  const reads: string[] = [];
  const events: AuthAuditEvent[] = [];
  const meanwhile: Meanwhile = {};
  let holderReads = 0;
  const changes: { sub: string; at: number; removed?: boolean }[] = [];
  const windows: [number, number][] = [];
  const unlisted = new Set<string>();
  const state = new InMemoryReconcileStateStore();
  const idp = {
    listUsers: async () => {
      const list = [...directory.values()].map((u) => ({ ...u }));
      await meanwhile.afterList?.();
      return list;
    },
    listProjectGrantsWithRoles: (roleKeys: readonly string[]) => {
      holderReads += 1;
      expect(roleKeys).toEqual(["doctor_guest"]);
      return Promise.resolve(
        holders.map((sub) => ({ grantId: `g-${sub}`, sub, roleKeys })),
      );
    },
    getUserOrThrow: async (sub: string) => {
      reads.push(sub);
      await meanwhile.beforeRead?.(sub);
      const user = directory.get(sub);
      const answer = user ? { ...user } : null;
      await meanwhile.afterRead?.(sub);
      return answer;
    },
    grantProjectRole: (sub: string) => {
      granted.push(sub);
      return Promise.resolve();
    },
    listUserChanges: (since: Date, until: Date): Promise<IdpUserChange[]> => {
      windows.push([since.getTime(), until.getTime()]);
      const named = changes.filter(
        (c) => c.at >= since.getTime() && c.at < until.getTime(),
      );
      return Promise.resolve(
        [...new Set(named.map((c) => c.sub))].map((sub) => ({
          sub,
          removed: named.some((c) => c.sub === sub && c.removed === true),
        })),
      );
    },
    listUsersBySub: (subs: readonly string[]) =>
      Promise.resolve(
        [...directory.values()].filter(
          (u) => subs.includes(u.sub) && !unlisted.has(u.sub),
        ),
      ),
    getProjectRoles: (sub: string) =>
      Promise.resolve(holders.includes(sub) ? ["doctor_guest"] : []),
  };
  const audit = {
    record: (e: AuthAuditEvent) => {
      events.push(e);
      return Promise.resolve();
    },
  } as unknown as AuthAuditLog;
  const service = new ReconcileService(
    idp as unknown as IdpClient,
    mirror,
    audit,
    state,
  );
  return {
    idp,
    service,
    state,
    /** What the IdP's change log holds. */
    changes,
    /** The change-log windows asked for. */
    windows,
    /** Users the IdP has, but its user search does not show yet. */
    unlisted,
    mirror,
    meanwhile,
    granted,
    reads,
    events,
    row: table.row,
    holderReads: () => holderReads,
    edit: (sub: string, fields: Partial<IdpUser>) =>
      Object.assign(directory.get(sub)!, fields),
    remove: (sub: string) => directory.delete(sub),
    add: (user: DirectoryUser) =>
      directory.set(user.sub, {
        emailVerified: false,
        phoneVerified: false,
        active: true,
        ...user,
      }),
    /** A doctor confirms: the IdP first, then the mirror (as the product does). */
    confirmPhone: async (sub: string, phone: string) => {
      Object.assign(directory.get(sub)!, { phone, phoneVerified: true });
      await phones.setConfirmedPhone(sub, phone);
    },
    confirmEmail: async (sub: string) => {
      Object.assign(directory.get(sub)!, { emailVerified: true });
      await mirror.markEmailVerified(sub);
    },
    sweep: () => service.sweep(),
  };
}

const PHONE = "+79990000001";
const DEACTIVATED = new Date("2026-02-02T00:00:00Z");

describe("ReconcileService.sweep — EARS-19 backstop", () => {
  it("EARS-19: mirrors and grants active human users the mirror lacks, by email or by phone", async () => {
    const w = world({
      users: [
        { sub: "a", email: "a@ds.test", emailVerified: true },
        { sub: "b", phone: PHONE, phoneVerified: true },
      ],
      holders: [],
    });
    expect(await w.sweep()).toEqual({ reconciled: 2, deactivated: 0 });
    expect(w.row("a")).toMatchObject({
      email: "a@ds.test",
      emailVerified: true,
    });
    expect(w.row("b")).toMatchObject({ phone: PHONE, phoneVerified: true });
    expect(w.granted).toEqual(["a", "b"]);
    expect(w.events).toEqual([]);
  });

  it("EARS-19: skips a machine/service account with neither email nor phone", async () => {
    const w = world({
      users: [{ sub: "machine" }, { sub: "human", email: "human@ds.test" }],
      rows: [rowOf("human")],
      holders: [],
    });
    expect(await w.sweep()).toEqual({ reconciled: 1, deactivated: 0 });
    expect(w.row("machine")).toBeUndefined();
    expect(w.granted).toEqual(["human"]);
    expect(w.reads).toEqual(["human"]);
  });

  it("EARS-19: an empty enumeration changes nothing", async () => {
    const w = world({ users: [], rows: [rowOf("a")] });
    expect(await w.sweep()).toEqual({ reconciled: 0, deactivated: 0 });
    expect(w.row("a")?.deactivatedAt).toBeNull();
  });

  it("EARS-19: deactivates a user Zitadel reports inactive and one it no longer has, without a grant", async () => {
    const w = world({
      users: [
        { sub: "stays", email: "stays@ds.test" },
        { sub: "inactive", email: "inactive@ds.test", active: false },
      ],
      rows: [rowOf("stays"), rowOf("inactive"), rowOf("ghost")],
      holders: ["stays"],
    });
    expect(await w.sweep()).toEqual({ reconciled: 1, deactivated: 2 });
    expect(w.row("inactive")?.deactivatedAt).toBeInstanceOf(Date);
    expect(w.row("ghost")?.deactivatedAt).toBeInstanceOf(Date);
    expect(w.row("stays")?.deactivatedAt).toBeNull();
    expect(w.granted).toEqual([]);
    // The next pass finds both already deactivated: nothing to ask or write.
    w.reads.length = 0;
    expect(await w.sweep()).toEqual({ reconciled: 1, deactivated: 0 });
    expect(w.reads).toEqual([]);
  });

  it("EARS-19: reactivates a soft-deleted user that reappears active", async () => {
    const w = world({
      users: [{ sub: "back", email: "back@ds.test" }],
      rows: [rowOf("back", { deactivatedAt: DEACTIVATED })],
    });
    await w.sweep();
    expect(w.row("back")?.deactivatedAt).toBeNull();
    expect(w.events).toEqual([]);
  });

  it("EARS-19: takes a value that differs at the IdP and audits the changed field names only", async () => {
    const w = world({
      users: [
        {
          sub: "u1",
          email: "new@ds.test",
          emailVerified: true,
          phone: PHONE,
          phoneVerified: true,
        },
      ],
      rows: [
        rowOf("u1", {
          email: "old@ds.test",
          emailVerified: true,
          role: "platform_admin",
        }),
      ],
    });
    await w.sweep();
    expect(w.row("u1")).toMatchObject({
      email: "new@ds.test",
      phone: PHONE,
      phoneVerified: true,
      role: "platform_admin",
    });
    expect(w.events).toEqual([
      {
        type: "ReconcileDivergence",
        sub: "u1",
        fields: ["email", "phone", "phone_verified"],
      },
    ]);
  });

  it("EARS-19 (#3330): a user already in step gets no write and no IdP read", async () => {
    const w = world({
      users: [
        { sub: "same", email: "SAME@ds.test" },
        { sub: "held", email: "held@ds.test", phone: PHONE },
        { sub: "phone-only", phone: "+79990000002" },
        { sub: "unmirrorable", phone: "+79990000003" },
        { sub: "off", email: "off@ds.test", active: false },
      ],
      rows: [
        rowOf("same"),
        // An unverified IdP phone is no account phone.
        rowOf("held"),
        // The only identifier of a row stays, unconfirmed.
        rowOf("phone-only", { email: null, phone: "+79990000002" }),
        rowOf("off", { deactivatedAt: DEACTIVATED }),
      ],
    });
    expect(await w.sweep()).toEqual({ reconciled: 4, deactivated: 0 });
    for (const sub of ["same", "held", "phone-only", "off"]) {
      expect(w.row(sub)?.updatedAt).toBe(SEEDED_AT);
    }
    expect(w.reads).toEqual([]);
    expect(w.events).toEqual([]);
  });

  it("EARS-19 (#4439): grants only the active users the one holder read lacks", async () => {
    const w = world({
      users: [
        { sub: "held", email: "held@ds.test" },
        { sub: "missing", email: "missing@ds.test" },
      ],
      rows: [rowOf("held"), rowOf("missing")],
      holders: ["held", "someone-else"],
    });
    expect(await w.sweep()).toEqual({ reconciled: 2, deactivated: 0 });
    expect(w.holderReads()).toBe(1);
    expect(w.granted).toEqual(["missing"]);
    expect(w.row("missing")?.updatedAt).toBe(SEEDED_AT);
  });

  it("EARS-19 (#4439): a failed holder read fails the sweep before any grant or mirror write", async () => {
    const w = world({
      users: [{ sub: "u1", email: "u1@ds.test" }],
      rows: [rowOf("ghost")],
    });
    w.idp.listProjectGrantsWithRoles = () =>
      Promise.reject(new Error("idp unavailable"));
    await expect(w.sweep()).rejects.toThrow("idp unavailable");
    expect(w.granted).toEqual([]);
    expect(w.row("u1")).toBeUndefined();
    expect(w.row("ghost")?.deactivatedAt).toBeNull();
  });

  it("EARS-19/51: a verified IdP phone another account holds is cleared, never thrown", async () => {
    const w = world({
      users: [
        {
          sub: "holder",
          email: "holder@ds.test",
          phone: PHONE,
          phoneVerified: true,
        },
        {
          sub: "loser",
          email: "loser@ds.test",
          emailVerified: true,
          phone: PHONE,
          phoneVerified: true,
        },
      ],
      rows: [
        rowOf("holder", { phone: PHONE, phoneVerified: true }),
        rowOf("loser", {
          emailVerified: true,
          phone: "+79990000009",
          phoneVerified: true,
        }),
      ],
    });
    await w.sweep();
    expect(w.row("loser")).toMatchObject({ phone: null, phoneVerified: false });
    expect(w.events).toHaveLength(1);
    await w.sweep(); // settled: no second event
    expect(w.events).toHaveLength(1);
  });

  it("EARS-19/35/41: a row whose e-mail is not confirmed gets no confirmation from the sync, nor a phone the IdP holds confirmed; both sides agree once the sign-in step has confirmed it", async () => {
    const w = world({
      users: [
        {
          sub: "u1",
          email: "new@ds.test",
          emailVerified: true,
          phone: PHONE,
          phoneVerified: true,
        },
      ],
      rows: [rowOf("u1", { email: "old@ds.test" })],
    });
    await w.sweep();
    expect(w.row("u1")).toMatchObject({
      email: "new@ds.test",
      emailVerified: false,
      phone: null,
      phoneVerified: false,
    });
    await w.sweep(); // settled: no second event
    expect(w.events).toEqual([
      { type: "ReconcileDivergence", sub: "u1", fields: ["email"] },
    ]);

    // The phone alone is not the whole step: the sign-in step writes the flag.
    w.edit("u1", { phone: undefined, phoneVerified: false });
    await w.sweep();
    expect(w.row("u1")).toMatchObject({ emailVerified: false, phone: null });
    await w.confirmEmail("u1");
    await w.sweep();
    expect(w.row("u1")).toMatchObject({ emailVerified: true, phone: null });
  });
});

describe("ReconcileService.sweep — accounts that change while it runs (#4658, #4757)", () => {
  const onStep = (
    w: ReturnType<typeof world>,
    step: "afterList" | "beforeRead" | "afterRead",
    act: () => unknown,
  ) => {
    w.meanwhile[step] = () => {
      delete w.meanwhile[step]; // once
      return act();
    };
  };

  it("EARS-19: a user who registers while the sweep runs stays active, as registered", async () => {
    const w = world({
      users: [{ sub: "human", email: "human@ds.test" }],
      rows: [rowOf("human"), rowOf("ghost")],
    });
    onStep(w, "afterList", async () => {
      w.add({ sub: "newcomer", email: "newcomer@ds.test" });
      await w.mirror.upsert({
        zitadelSub: "newcomer",
        email: "newcomer@ds.test",
      });
    });
    expect((await w.sweep()).deactivated).toBe(1);
    expect(w.row("newcomer")?.deactivatedAt).toBeNull();
    expect(w.row("ghost")?.deactivatedAt).toBeInstanceOf(Date);
  });

  it.each(["phone", "email"] as const)(
    "EARS-19: a %s confirmed after the list was read stays confirmed",
    async (what) => {
      const w = world({
        users: [{ sub: "d1", email: "d1@ds.test", phone: PHONE }],
        rows: [rowOf("d1")],
      });
      onStep(w, "afterList", () =>
        what === "phone" ? w.confirmPhone("d1", PHONE) : w.confirmEmail("d1"),
      );
      await w.sweep();
      expect(w.row("d1")).toMatchObject(
        what === "phone"
          ? { phone: PHONE, phoneVerified: true }
          : { emailVerified: true },
      );
      expect(w.events).toEqual([]);
    },
  );

  it.each(["beforeRead", "afterRead"] as const)(
    "EARS-19: a phone confirmed at the write (%s) stays confirmed; the next pass takes the rest",
    async (step) => {
      const w = world({
        users: [{ sub: "d1", email: "new@ds.test", phone: PHONE }],
        rows: [rowOf("d1", { email: "old@ds.test" })],
      });
      onStep(w, step, () => w.confirmPhone("d1", PHONE));
      await w.sweep();
      expect(w.row("d1")).toMatchObject({
        email: "old@ds.test",
        phone: PHONE,
        phoneVerified: true,
      });
      expect(w.events).toEqual([]);

      await w.sweep();
      expect(w.row("d1")).toMatchObject({
        email: "new@ds.test",
        phone: PHONE,
        phoneVerified: true,
      });
      expect(w.events).toEqual([
        { type: "ReconcileDivergence", sub: "d1", fields: ["email"] },
      ]);
    },
  );

  it.each<{
    column: string;
    row: Partial<Row>;
    idp: Partial<IdpUser>;
    write: (w: ReturnType<typeof world>) => unknown;
    kept: Partial<Row>;
  }>([
    {
      column: "email",
      row: { email: "old@ds.test" },
      idp: { email: "listed@ds.test" },
      write: (w) =>
        w.mirror.upsert({ zitadelSub: "d1", email: "newest@ds.test" }),
      kept: { email: "newest@ds.test" },
    },
    {
      column: "email_verified",
      row: { email: "old@ds.test" },
      idp: { email: "new@ds.test", phone: PHONE, phoneVerified: true },
      write: (w) => w.confirmEmail("d1"),
      kept: { emailVerified: true, email: "old@ds.test", phone: null },
    },
    {
      column: "phone",
      row: { email: "old@ds.test", phone: PHONE, phoneVerified: true },
      idp: { email: "new@ds.test", phone: PHONE, phoneVerified: true },
      write: (w) => w.confirmPhone("d1", "+79990000007"),
      kept: { phone: "+79990000007", phoneVerified: true },
    },
    {
      column: "phone_verified",
      row: { email: null, phone: PHONE, deactivatedAt: DEACTIVATED },
      idp: { phone: PHONE },
      write: (w) => w.confirmPhone("d1", PHONE),
      kept: { phone: PHONE, phoneVerified: true },
    },
  ])(
    "EARS-19: a write that changes only $column after the re-read is kept",
    async ({ row, idp, write, kept }) => {
      const w = world({
        users: [{ sub: "d1", ...idp }],
        rows: [rowOf("d1", row)],
      });
      onStep(w, "afterRead", () => write(w));
      await w.sweep();
      expect(w.row("d1")).toMatchObject(kept);
      expect(w.events).toEqual([]);
    },
  );

  it("EARS-19: a row created between the re-read and the write is not overwritten", async () => {
    const w = world({ users: [{ sub: "d1", email: "d1@ds.test" }] });
    onStep(w, "afterRead", async () => {
      await w.mirror.upsert({ zitadelSub: "d1", email: "d1@ds.test" });
      await w.confirmPhone("d1", PHONE);
    });
    await w.sweep();
    expect(w.row("d1")).toMatchObject({ phone: PHONE, phoneVerified: true });
  });

  it("EARS-19: a user reactivated after the list was read is not deactivated", async () => {
    const w = world({
      users: [{ sub: "d1", email: "d1@ds.test", active: false }],
      rows: [rowOf("d1")],
    });
    onStep(w, "afterList", () => w.edit("d1", { active: true }));
    expect(await w.sweep()).toEqual({ reconciled: 1, deactivated: 0 });
    expect(w.row("d1")?.deactivatedAt).toBeNull();
  });

  it("EARS-19: a user deactivated after the list was read is not reactivated or granted", async () => {
    const w = world({
      users: [{ sub: "d1", email: "d1@ds.test" }],
      rows: [rowOf("d1", { deactivatedAt: DEACTIVATED })],
      holders: [],
    });
    onStep(w, "afterList", () => w.edit("d1", { active: false }));
    expect(await w.sweep()).toEqual({ reconciled: 0, deactivated: 0 });
    expect(w.row("d1")?.deactivatedAt).toBe(DEACTIVATED);
    expect(w.granted).toEqual([]);
  });

  it("EARS-19: a user absent from the list but present at the IdP stays active", async () => {
    const w = world({
      users: [{ sub: "other", email: "other@ds.test" }],
      rows: [rowOf("other"), rowOf("hidden")],
      holders: ["other", "hidden"],
    });
    onStep(w, "afterList", () =>
      w.add({ sub: "hidden", email: "hidden@ds.test" }),
    );
    expect(await w.sweep()).toEqual({ reconciled: 2, deactivated: 0 });
    expect(w.row("hidden")?.deactivatedAt).toBeNull();
  });

  it("EARS-19: a failed re-read leaves that user alone, the others are done, and the pass reports it", async () => {
    const w = world({
      users: [
        { sub: "first", email: "first@ds.test" },
        { sub: "refused", email: "refused-new@ds.test" },
        { sub: "later", email: "later-new@ds.test" },
      ],
      rows: [
        rowOf("refused"),
        rowOf("later"),
        rowOf("refused-ghost"),
        rowOf("ghost"),
      ],
      holders: [],
    });
    w.meanwhile.beforeRead = (sub) => {
      if (sub.startsWith("refused")) throw new Error("HTTP 403");
    };
    const failure = await w.sweep().then(
      () => undefined,
      (err: Error) => err.message,
    );
    expect(failure).toMatch(/^2 user\(s\).*HTTP 403/);
    expect(failure).not.toContain("refused");
    expect(w.row("refused")).toEqual(rowOf("refused"));
    expect(w.row("refused-ghost")?.deactivatedAt).toBeNull();
    expect(w.granted).toEqual(["first", "later"]);
    expect(w.row("later")?.email).toBe("later-new@ds.test");
    expect(w.row("ghost")?.deactivatedAt).toBeInstanceOf(Date);
  });

  const many = Array.from({ length: 9 }, (_, i) => ({
    sub: `n${i + 1}`,
    email: `n${i + 1}@ds.test`,
  }));

  it("EARS-19: five failed re-reads in a row stop the pass at once", async () => {
    const w = world({ users: many, rows: [rowOf("ghost")] });
    w.meanwhile.beforeRead = () => {
      throw new Error("idp down");
    };
    await expect(w.sweep()).rejects.toThrow(/stopped.*idp down/);
    expect(w.reads).toHaveLength(5);
    expect(w.row("ghost")?.deactivatedAt).toBeNull();
  });

  it("EARS-19: an answered re-read starts the count of failed ones again", async () => {
    const w = world({ users: many });
    w.meanwhile.beforeRead = (sub) => {
      if (sub !== "n5") throw new Error("HTTP 500");
    };
    await expect(w.sweep()).rejects.toThrow(/^8 user\(s\)/);
    expect(w.reads).toHaveLength(9);
    expect(w.row("n5")).toBeDefined();
  });

  it("EARS-19: a user whose write fails for good does not hold up the sweep", async () => {
    const w = world({ users: many, holders: [] });
    const grant = w.idp.grantProjectRole;
    w.idp.grantProjectRole = (sub) =>
      sub === "n1" ? Promise.reject(new Error("grant refused")) : grant(sub);
    expect(await w.sweep()).toEqual({ reconciled: 8, deactivated: 0 });
    expect(w.row("n9")).toBeDefined();
    expect((await w.state.read()).sweptAt).toBeDefined();
  });

  it("EARS-19: five failed writes in a row stop the sweep, answered reads or not", async () => {
    const w = world({ users: many, holders: [] });
    w.idp.grantProjectRole = () => Promise.reject(new Error("grant refused"));
    await expect(w.sweep()).rejects.toThrow(/stopped.*grant refused/);
    expect(w.reads).toEqual(["n1", "n2", "n3", "n4", "n5"]);
    expect((await w.state.read()).sweptAt).toBeUndefined();
  });
});

describe("ReconcileService.followChanges (#4777)", () => {
  const NOW = Date.parse("2026-12-15T12:00:00Z");
  const MINUTE = 60_000;

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("003 EARS-19: brings the users the change log names in step, with no full sweep", async () => {
    const w = world({
      users: [
        { sub: "new", email: "new@ds.test", emailVerified: true },
        { sub: "edited", email: "after@ds.test" },
        { sub: "off", email: "off@ds.test", active: false },
        { sub: "back", email: "back@ds.test" },
        { sub: "same", email: "same@ds.test" },
        { sub: "untouched", email: "differs@ds.test" },
      ],
      holders: ["edited", "back", "same"],
      rows: [
        rowOf("edited", { email: "before@ds.test" }),
        rowOf("off"),
        rowOf("gone"),
        rowOf("back", { deactivatedAt: DEACTIVATED }),
        rowOf("same"),
        rowOf("untouched"),
      ],
    });
    w.idp.listUsers = () => Promise.reject(new Error("no full enumeration"));
    await w.state.advance({ bookmark: NOW - MINUTE });
    for (const sub of ["new", "edited", "off", "back", "same"])
      w.changes.push({ sub, at: NOW - 30_000 });
    w.changes.push({ sub: "gone", at: NOW - 30_000, removed: true });

    expect(await w.service.followChanges()).toEqual({
      reconciled: 3,
      deactivated: 2,
    });
    expect(w.row("new")).toMatchObject({ emailVerified: true });
    expect(w.row("edited")?.email).toBe("after@ds.test");
    expect(w.row("off")?.deactivatedAt).toBeInstanceOf(Date);
    expect(w.row("gone")?.deactivatedAt).toBeInstanceOf(Date);
    expect(w.row("back")?.deactivatedAt).toBeNull();
    expect(w.row("same")?.updatedAt).toBe(SEEDED_AT);
    expect(w.row("untouched")?.email).toBe("untouched@ds.test");
    expect(w.granted).toEqual(["new"]);
    expect(w.holderReads()).toBe(0);
    expect(w.reads).not.toContain("same");
  });

  it("003 EARS-19: a user the IdP does not show yet stays active; only a deletion in the log deactivates", async () => {
    const w = world({
      users: [{ sub: "searchless", email: "late@ds.test" }],
      rows: [rowOf("searchless"), rowOf("fresh"), rowOf("deleted")],
    });
    w.unlisted.add("searchless");
    await w.state.advance({ bookmark: NOW - MINUTE });
    w.changes.push(
      { sub: "searchless", at: NOW - 30_000 },
      { sub: "fresh", at: NOW - 30_000 },
      { sub: "deleted", at: NOW - 30_000 },
      { sub: "deleted", at: NOW - 20_000, removed: true },
    );
    expect((await w.service.followChanges()).deactivated).toBe(1);
    expect(w.row("searchless")).toMatchObject({
      email: "late@ds.test",
      deactivatedAt: null,
    });
    expect(w.row("fresh")?.deactivatedAt).toBeNull();
    expect(w.row("deleted")?.deactivatedAt).toBeInstanceOf(Date);
    // The pass succeeded: the account not shown yet did not hold the bookmark.
    expect((await w.state.read()).bookmark).toBeGreaterThan(NOW - MINUTE);
  });

  it("003 EARS-19: after an outage it reads from behind the bookmark in windows of at most five minutes, without a gap", async () => {
    const w = world({ users: [{ sub: "a", email: "a@ds.test" }] });
    const bookmark = NOW - 60 * MINUTE;
    await w.state.advance({ bookmark });
    w.changes.push({ sub: "a", at: bookmark + 15 * MINUTE });
    await w.service.followChanges();
    expect(w.row("a")).toBeDefined();
    expect(w.windows[0]![0]).toBeLessThan(bookmark);
    w.windows.forEach(([since, until], i) => {
      expect(until - since).toBeLessThanOrEqual(5 * MINUTE);
      if (i > 0) expect(since).toBe(w.windows[i - 1]![1]);
    });
    expect((await w.state.read()).bookmark).toBe(w.windows.at(-1)![1]);
  });

  it("003 EARS-19: the newest seconds wait for the next pass, so a registration writes its own row first", async () => {
    const w = world({ users: [{ sub: "a", email: "a@ds.test" }] });
    await w.state.advance({ bookmark: NOW - MINUTE });
    w.changes.push({ sub: "a", at: NOW - 1_000 });
    await w.service.followChanges();
    expect(w.row("a")).toBeUndefined();
    vi.setSystemTime(NOW + MINUTE);
    await w.service.followChanges();
    expect(w.row("a")).toBeDefined();
  });

  it("003 EARS-19: a failed read keeps the bookmark at the last finished window", async () => {
    const w = world({ users: [{ sub: "a", email: "a@ds.test" }] });
    const bookmark = NOW - 20 * MINUTE;
    await w.state.advance({ bookmark });
    w.changes.push({ sub: "a", at: NOW - 10 * MINUTE });
    const read = w.idp.getUserOrThrow;
    w.idp.getUserOrThrow = () => Promise.reject(new Error("HTTP 503"));
    await expect(w.service.followChanges()).rejects.toThrow("HTTP 503");
    const stopped = (await w.state.read()).bookmark!;
    expect(stopped).toBeGreaterThan(bookmark);
    expect(stopped).toBeLessThanOrEqual(NOW - 10 * MINUTE);

    w.idp.getUserOrThrow = read;
    await w.service.followChanges();
    expect(w.row("a")).toBeDefined();

    w.idp.listUserChanges = () => Promise.reject(new Error("HTTP 500"));
    const before = await w.state.read();
    await expect(w.service.followChanges()).rejects.toThrow("HTTP 500");
    expect(await w.state.read()).toEqual(before);
  });

  it("003 EARS-19: an email another mirror row holds leaves that user alone and holds up nobody", async () => {
    const w = world({
      users: [
        { sub: "second", email: "held@ds.test" },
        { sub: "next", email: "next@ds.test" },
      ],
      rows: [rowOf("held")],
    });
    await w.state.advance({ bookmark: NOW - MINUTE });
    w.changes.push(
      { sub: "second", at: NOW - 30_000 },
      { sub: "next", at: NOW - 30_000 },
    );
    await w.service.followChanges();
    expect(w.row("second")).toBeUndefined();
    expect(w.row("next")).toBeDefined();
    expect((await w.state.read()).bookmark).toBeGreaterThan(NOW - MINUTE);
  });

  /** `count` new users, all named by the log; the writes of some fail. */
  const failingWrites = async (
    step: "grant" | "mirror write",
    fails: (sub: string) => boolean,
    count: number,
  ) => {
    const users = Array.from({ length: count }, (_, i) => ({
      sub: `n${i + 1}`,
      email: `n${i + 1}@ds.test`,
      phone: PHONE.slice(0, -1) + i,
      phoneVerified: true,
    }));
    const w = world({ users, holders: [] });
    if (step === "grant") {
      const grant = w.idp.grantProjectRole;
      w.idp.grantProjectRole = (sub) =>
        fails(sub)
          ? Promise.reject(new Error("grant failed: HTTP 400"))
          : grant(sub);
    } else {
      const write = w.mirror.upsertIfUnchanged.bind(w.mirror);
      w.mirror.upsertIfUnchanged = (input, seen) =>
        fails(input.zitadelSub)
          ? Promise.reject(
              new DrizzleQueryError(
                "insert into users",
                [input.email, input.phone],
                Object.assign(new Error("check"), { code: "23514" }),
              ),
            )
          : write(input, seen);
    }
    await w.state.advance({ bookmark: NOW - MINUTE });
    for (const { sub } of users) w.changes.push({ sub, at: NOW - 30_000 });
    const lines: string[] = [];
    const log = vi
      .spyOn(Logger.prototype, "error")
      .mockImplementation((line: unknown) => void lines.push(String(line)));
    const outcome = await w.service.followChanges().then(
      () => "done",
      (err: Error) => err.message,
    );
    log.mockRestore();
    return { w, lines, outcome };
  };

  it.each([
    { step: "grant", cause: "HTTP 400" },
    { step: "mirror write", cause: "23514" },
  ] as const)(
    "003 EARS-19: a user whose $step fails for good is logged by its sub and holds up nobody",
    async ({ step, cause }) => {
      const { w, lines, outcome } = await failingWrites(
        step,
        (sub) => sub === "n1",
        2,
      );
      expect(outcome).toBe("done");
      expect(w.row("n2")).toBeDefined();
      expect(w.granted).toEqual(["n2"]);
      expect((await w.state.read()).bookmark).toBeGreaterThan(NOW - MINUTE);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain("n1");
      expect(lines[0]).toContain(cause);
      expect(lines[0]).not.toMatch(/@|\+?7999/);

      // The next pass reads the same change again and tries that user again.
      w.reads.length = 0;
      vi.setSystemTime(NOW + MINUTE);
      const log = vi
        .spyOn(Logger.prototype, "error")
        .mockImplementation(() => undefined);
      await w.service.followChanges();
      log.mockRestore();
      expect(w.reads).toContain("n1");
    },
  );

  it.each(["grant", "mirror write"] as const)(
    "003 EARS-19: five users in a row whose %s fails stop the pass and keep the bookmark",
    async (step) => {
      const { w, outcome } = await failingWrites(step, () => true, 7);
      expect(outcome).toMatch(/^stopped after 5 users in a row/);
      expect(outcome).not.toMatch(/@|\+?7999/);
      expect(w.reads).toHaveLength(5);
      expect((await w.state.read()).bookmark).toBe(NOW - MINUTE);
    },
  );

  it("003 EARS-19: without a bookmark there is nothing to follow", async () => {
    const w = world({ users: [{ sub: "a", email: "a@ds.test" }] });
    await w.service.followChanges();
    expect(w.windows).toEqual([]);
    expect(await w.state.read()).toEqual({});
  });
});

describe("ReconcileService.isSweepDue (#4777)", () => {
  const at = (iso: string) => Date.parse(iso);

  beforeEach(() => {
    vi.useFakeTimers({ now: at("2026-12-15T02:59:00+03:00") });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("003 EARS-19: due without a bookmark or a finished sweep, then once after each 03:00 Moscow time", async () => {
    const w = world({ users: [{ sub: "a", email: "a@ds.test" }] });
    expect(await w.service.isSweepDue()).toBe(true);
    await w.state.advance({ bookmark: Date.now() });
    expect(await w.service.isSweepDue()).toBe(true);
    await w.sweep();
    expect(await w.service.isSweepDue()).toBe(false);
    vi.setSystemTime(at("2026-12-15T03:00:00+03:00"));
    expect(await w.service.isSweepDue()).toBe(true);
    await w.sweep();
    vi.setSystemTime(at("2026-12-16T02:59:00+03:00"));
    expect(await w.service.isSweepDue()).toBe(false);
  });

  it("003 EARS-19: a first sweep sets the bookmark to its own start, before it reads anything", async () => {
    const w = world({ users: [{ sub: "a", email: "a@ds.test" }] });
    const startedAt = Date.now();
    w.meanwhile.afterList = async () => {
      expect(await w.state.read()).toEqual({ bookmark: startedAt });
      vi.advanceTimersByTime(60_000);
    };
    await w.sweep();
    expect(await w.state.read()).toEqual({
      bookmark: startedAt,
      sweptAt: startedAt + 60_000,
    });
  });

  it("003 EARS-19: a sweep that left a user unread is not recorded as finished", async () => {
    const w = world({ users: [{ sub: "a", email: "a@ds.test" }] });
    w.idp.getUserOrThrow = () => Promise.reject(new Error("HTTP 503"));
    await expect(w.sweep()).rejects.toThrow("HTTP 503");
    expect((await w.state.read()).sweptAt).toBeUndefined();
    expect(await w.service.isSweepDue()).toBe(true);
  });
});
