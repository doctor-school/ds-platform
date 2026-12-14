import { randomUUID } from "node:crypto";
import { VersioningType } from "@nestjs/common";
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { Test, type TestingModule } from "@nestjs/testing";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DrizzleHandle } from "@ds/db";
import { doctorSpecialties, idempotencyKeys, users } from "@ds/db";
import { SPECIALTY_OTHER_CODE, SpecialtyChoiceSchema } from "@ds/schemas";
import { AppModule } from "../../src/app.module.js";
import { DRIZZLE_DB } from "../../src/database/database.tokens.js";
import { SpecialtiesService } from "../../src/storefront/specialties.service.js";
import {
  SPECIALTY_CHOICE_COOKIE_NAME,
  readSpecialtyChoiceCookie,
} from "../../src/storefront/specialty-choice.cookie.js";
import { SpecialtyChoiceService } from "../../src/storefront/specialty-choice.service.js";
import { IdempotencyService } from "../../src/taxonomy/idempotency.service.js";
import { RateLimitService } from "../../src/auth/rate-limit/rate-limit.service.js";
import {
  RATE_LIMIT_CLOCK,
  SPECIALTY_CHOICE_RATE_LIMIT_SCOPE,
  type RateLimitThresholds,
} from "../../src/auth/rate-limit/rate-limit.types.js";
import {
  RATE_LIMIT_THRESHOLDS,
  RELAXED_RATE_LIMIT,
} from "../setup/rate-limit.js";

// 017 EARS-6 (#1482) — choice persistence and the sign-in cascade, over the REAL
// stack: Fastify + Postgres + the boot-time book seed + the 010 audit trigger.
//
// TWO tiers on purpose, and the split is not a convenience:
//
//  • the GUEST contract is exercised over HTTP (`app.inject`), because the whole
//    point of it is what the wire does — the `__Host-` cookie the response sets,
//    the cookie a later request replays, the 422 a non-member draws. None of
//    that is observable from the service.
//  • the DOCTOR contract is exercised against the real service + repository +
//    Postgres. A doctor request needs a live Zitadel-issued session, and
//    building a real-login harness here would be an integration-tier fixture
//    (#1490), while faking one would prove only that the fake accepts what the
//    handler asks it. The write path, the one-primary index, the retire-then-
//    insert history and LD-2's whole cascade all live BELOW the controller, and
//    that is exactly what these cases drive.
//
// No count literal and no specialty NAME literal appears here: entries come from
// the seeded book the read serves.
describe.skipIf(!process.env.DATABASE_URL)(
  "017 EARS-6 specialty choice persistence and the sign-in cascade (e2e)",
  () => {
    let app: NestFastifyApplication;
    let db: DrizzleHandle["db"];
    let choices: SpecialtyChoiceService;
    let specialties: SpecialtiesService;
    let idempotency: IdempotencyService;
    const seededDoctorIds: string[] = [];
    const usedKeys: string[] = [];

    beforeAll(async () => {
      // #1646: the guest POST is `@RateLimited`, and this functional suite makes
      // many guest mutations from one loopback address inside a single window.
      // The limiter's own behaviour is proven by the dedicated block below (and
      // by the auth abuse-limits e2e); here it must simply not interfere.
      const moduleRef: TestingModule = await Test.createTestingModule({
        imports: [AppModule],
      })
        .overrideProvider(RATE_LIMIT_THRESHOLDS)
        .useValue(RELAXED_RATE_LIMIT)
        .compile();
      app = moduleRef.createNestApplication<NestFastifyApplication>(
        new FastifyAdapter(),
      );
      app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });
      await app.init();
      await app.getHttpAdapter().getInstance().ready();

      db = app.get<DrizzleHandle["db"]>(DRIZZLE_DB);
      choices = app.get(SpecialtyChoiceService);
      specialties = app.get(SpecialtiesService);
      idempotency = app.get(IdempotencyService);
    }, 60_000);

    afterAll(async () => {
      for (const key of usedKeys) {
        await db.delete(idempotencyKeys).where(eq(idempotencyKeys.key, key));
      }
      // Test-owned rows only, by id. The link rows go first: the FK is
      // `RESTRICT`, which is the production invariant and not something a test
      // may work around.
      for (const doctorId of seededDoctorIds) {
        await db
          .delete(doctorSpecialties)
          .where(eq(doctorSpecialties.doctorId, doctorId));
        await db.delete(users).where(eq(users.id, doctorId));
      }
      await app?.close();
    });

    /** Two distinct book entries plus «Другое», taken from what the read serves. */
    async function bookEntries() {
      const book = await specialties.book();
      const other = book.entries.find((e) => e.code === SPECIALTY_OTHER_CODE);
      const nomenclature = book.entries.filter((e) => !e.isOther);
      expect(other).toBeDefined();
      expect(nomenclature.length).toBeGreaterThan(1);
      return {
        first: nomenclature[0]!,
        second: nomenclature[1]!,
        other: other!,
      };
    }

    async function seedDoctor(): Promise<{ id: string; sub: string }> {
      const sub = `ears6-${randomUUID()}`;
      const [row] = await db
        .insert(users)
        .values({ zitadelSub: sub, email: `${sub}@example.test` })
        .returning({ id: users.id });
      seededDoctorIds.push(row!.id);
      return { id: row!.id, sub };
    }

    async function activeLinkRows(doctorId: string) {
      return db
        .select()
        .from(doctorSpecialties)
        .where(
          and(
            eq(doctorSpecialties.doctorId, doctorId),
            eq(doctorSpecialties.status, "active"),
          ),
        );
    }

    function key(): string {
      const value = randomUUID();
      usedKeys.push(value);
      return value;
    }

    function chooseAsGuest(
      specialty: string,
      cookie?: string,
      idempotencyKey: string | null = key(),
    ) {
      return app.inject({
        method: "POST",
        url: "/v1/public/specialty-choice",
        payload: { specialty },
        headers: {
          ...(cookie ? { cookie } : {}),
          ...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
        },
      });
    }

    /** The `__Host-ds_specialty` value the response sets, as a `Cookie` header. */
    function cookieFrom(res: { headers: Record<string, unknown> }): string {
      const setCookie = res.headers["set-cookie"];
      const raw = Array.isArray(setCookie) ? setCookie[0] : setCookie;
      expect(typeof raw).toBe("string");
      const [pair] = String(raw).split(";");
      return pair!;
    }

    it("EARS-6.1: a guest's choice is recorded in the anonymous session and reopens the targeted view", async () => {
      const { first } = await bookEntries();

      const chosen = await chooseAsGuest(first.id);
      expect(chosen.statusCode).toBe(200);
      const body = SpecialtyChoiceSchema.parse(chosen.json());
      expect(body.specialty).toEqual(first);
      expect(body.storedIn).toBe("session");

      // The anonymous session is the `__Host-` cookie, with the attribute set
      // that prefix REQUIRES — a browser silently drops it otherwise, and the
      // guest's choice would be forgotten on the next page load.
      const setCookie = String(chosen.headers["set-cookie"]);
      expect(setCookie).toContain(`${SPECIALTY_CHOICE_COOKIE_NAME}=`);
      expect(setCookie).toContain("Path=/");
      expect(setCookie).toContain("HttpOnly");
      expect(setCookie).toContain("Secure");
      expect(setCookie).not.toContain("Domain=");
      expect(readSpecialtyChoiceCookie(setCookie)).toBe(first.id);

      // The return visit: the same browser, one read, the remembered entry.
      const returning = await app.inject({
        method: "GET",
        url: "/v1/public/specialty-choice",
        headers: { cookie: cookieFrom(chosen) },
      });
      expect(returning.statusCode).toBe(200);
      const remembered = SpecialtyChoiceSchema.parse(returning.json());
      expect(remembered.specialty).toEqual(first);
      expect(remembered.storedIn).toBe("session");
    });

    it("EARS-6.2: a browser that has not chosen is told so, not refused", async () => {
      const res = await app.inject({
        method: "GET",
        url: "/v1/public/specialty-choice",
      });
      expect(res.statusCode).toBe(200);
      expect(SpecialtyChoiceSchema.parse(res.json())).toEqual({
        specialty: null,
        storedIn: "none",
      });
    });

    it("EARS-6.3: re-choosing is idempotent and a re-choice re-targets", async () => {
      const { first, second } = await bookEntries();

      const again = await chooseAsGuest(
        first.id,
        `${SPECIALTY_CHOICE_COOKIE_NAME}=${first.id}`,
      );
      expect(again.statusCode).toBe(200);
      expect(SpecialtyChoiceSchema.parse(again.json()).specialty).toEqual(
        first,
      );

      const changed = await chooseAsGuest(second.id, cookieFrom(again));
      expect(changed.statusCode).toBe(200);
      expect(SpecialtyChoiceSchema.parse(changed.json()).specialty).toEqual(
        second,
      );
      expect(readSpecialtyChoiceCookie(cookieFrom(changed))).toBe(second.id);
    });

    it("EARS-6.4: «Другое» is remembered exactly like any other entry", async () => {
      const { other } = await bookEntries();
      const chosen = await chooseAsGuest(other.code);
      expect(chosen.statusCode).toBe(200);
      const body = SpecialtyChoiceSchema.parse(chosen.json());
      // LD-5: a real member, remembered by the same path — never a «no choice»
      // state and never a special case in the store.
      expect(body.specialty).toEqual(other);
      expect(body.specialty?.isOther).toBe(true);
      expect(body.storedIn).toBe("session");
    });

    it("EARS-6.5: a reference that names no member of the closed book is refused", async () => {
      const refused = await chooseAsGuest(randomUUID());
      expect(refused.statusCode).toBe(422);
      const problem = refused.json() as {
        errorCode: string;
        traceId: string;
        detail?: string;
      };
      expect(problem.errorCode).toBe("SPECIALTY_NOT_IN_BOOK");
      expect(problem.traceId).toBeTruthy();
      // Nothing was remembered — a refused choice writes no anonymous session.
      expect(refused.headers["set-cookie"]).toBeUndefined();
    });

    it("EARS-6.15: a guest mutation without Idempotency-Key is refused before a cookie is written", async () => {
      const { first } = await bookEntries();
      const refused = await chooseAsGuest(first.id, undefined, null);
      expect(refused.statusCode).toBe(428);
      expect(refused.json()).toMatchObject({
        errorCode: "IDEMPOTENCY_KEY_REQUIRED",
      });
      expect(refused.headers["set-cookie"]).toBeUndefined();
    });

    it("EARS-6.16: replaying a guest mutation returns the stored choice and re-emits its cookie", async () => {
      const { first } = await bookEntries();
      const replayKey = key();
      const firstResponse = await chooseAsGuest(first.id, undefined, replayKey);
      const replay = await chooseAsGuest(first.id, undefined, replayKey);
      expect(firstResponse.statusCode).toBe(200);
      expect(replay.statusCode).toBe(200);
      expect(replay.json()).toEqual(firstResponse.json());
      expect(
        readSpecialtyChoiceCookie(String(replay.headers["set-cookie"])),
      ).toBe(first.id);
    });

    it("EARS-6.6: a doctor's choice is recorded on the profile as ONE primary link row", async () => {
      const doctor = await seedDoctor();
      const { first, second } = await bookEntries();

      const chosen = await choices.chooseAsDoctor(doctor.sub, first.code);
      expect(chosen.specialty).toEqual(first);
      expect(chosen.storedIn).toBe("profile");

      const afterFirst = await activeLinkRows(doctor.id);
      expect(afterFirst).toHaveLength(1);
      expect(afterFirst[0]!.specialtyId).toBe(first.id);

      // Re-choosing the SAME entry touches nothing: no second row, no retired
      // row per click, and the answer is unchanged (017-design §7 idempotence).
      await choices.chooseAsDoctor(doctor.sub, first.id);
      expect(await activeLinkRows(doctor.id)).toHaveLength(1);

      // A DIFFERENT entry re-targets: still exactly one active primary — the
      // LD-1 cap is the partial unique index, not a service promise — and the
      // previous row survives as retired history rather than being overwritten.
      await choices.chooseAsDoctor(doctor.sub, second.id);
      const afterChange = await activeLinkRows(doctor.id);
      expect(afterChange).toHaveLength(1);
      expect(afterChange[0]!.specialtyId).toBe(second.id);

      const all = await db
        .select()
        .from(doctorSpecialties)
        .where(eq(doctorSpecialties.doctorId, doctor.id));
      const retired = all.filter((row) => row.status === "retired");
      expect(retired).toHaveLength(1);
      expect(retired[0]!.specialtyId).toBe(first.id);
      // The lifecycle CHECK the schema pins: retired ⇔ deleted_at set.
      expect(retired[0]!.deletedAt).not.toBeNull();
    });

    it("EARS-6.6: an active `additional` specialty is never read as the doctor's choice and survives a re-choice (#4490)", async () => {
      const doctor = await seedDoctor();
      const { first, second, other } = await bookEntries();
      await db.insert(doctorSpecialties).values({
        doctorId: doctor.id,
        specialtyId: second.id,
        role: "additional",
      });

      // With no primary row the profile holds no choice: the session one is
      // adopted instead of the additional specialty being served.
      const adopted = await choices.resolveForDoctor(doctor.sub, first.id);
      expect(adopted.choice.specialty).toEqual(first);
      expect(adopted.consumedSession).toBe(true);
      const read = await choices.resolveForDoctor(doctor.sub, null);
      expect(read.choice.specialty).toEqual(first);

      // A re-choice retires the primary row only.
      await choices.chooseAsDoctor(doctor.sub, other.id);
      const active = await activeLinkRows(doctor.id);
      expect(active.map((row) => [row.role, row.specialtyId]).sort()).toEqual([
        ["additional", second.id],
        ["primary", other.id],
      ]);
    });

    it("EARS-6.7: an anonymous choice is ADOPTED into a profile that holds none", async () => {
      const doctor = await seedDoctor();
      const { first } = await bookEntries();

      const resolved = await choices.resolveForDoctor(doctor.sub, first.id);
      expect(resolved.choice.specialty).toEqual(first);
      // It now lives on the PROFILE — the cross-device mechanism — and the
      // session value is consumed, so nothing is left to re-adopt later.
      expect(resolved.choice.storedIn).toBe("profile");
      expect(resolved.consumedSession).toBe(true);
      expect(await activeLinkRows(doctor.id)).toHaveLength(1);

      // Second navigation: nothing left in the session, profile answers.
      const again = await choices.resolveForDoctor(doctor.sub, null);
      expect(again.choice.specialty).toEqual(first);
      expect(again.consumedSession).toBe(false);
    });

    it("EARS-6.8: the PROFILE wins when it already holds one — the session value is discarded, never merged", async () => {
      const doctor = await seedDoctor();
      const { first, second } = await bookEntries();
      await choices.chooseAsDoctor(doctor.sub, first.id);

      const resolved = await choices.resolveForDoctor(doctor.sub, second.id);
      // No prompt, no merge, no queued conflict: the standing profile value is
      // the answer and the session one is dropped unread (LD-2).
      expect(resolved.choice.specialty).toEqual(first);
      expect(resolved.choice.storedIn).toBe("profile");
      expect(resolved.consumedSession).toBe(true);

      const rows = await activeLinkRows(doctor.id);
      expect(rows).toHaveLength(1);
      expect(rows[0]!.specialtyId).toBe(first.id);
    });

    it("EARS-6.9: a session value the book no longer serves is forgotten, never adopted", async () => {
      const doctor = await seedDoctor();

      const resolved = await choices.resolveForDoctor(doctor.sub, randomUUID());
      expect(resolved.choice).toEqual({ specialty: null, storedIn: "none" });
      // Fail-closed: a non-member can be neither shown nor written to a profile.
      expect(await activeLinkRows(doctor.id)).toHaveLength(0);
    });

    it("EARS-6.17: concurrent duplicate profile mutations serialize without false history or a uniqueness leak", async () => {
      const doctor = await seedDoctor();
      const { first } = await bookEntries();
      const route = "/v1/me/specialty";
      const leases = await Promise.all(
        [key(), key()].map(async (idempotencyKey) => {
          const outcome = await idempotency.begin({
            key: idempotencyKey,
            scope: "storefront.specialty-choice",
            actorId: doctor.sub,
            method: "PUT",
            route,
            fingerprint: idempotency.fingerprint({
              method: "PUT",
              path: route,
              payload: { specialty: first.id },
            }),
          });
          expect(outcome.kind).toBe("owned");
          if (outcome.kind !== "owned") throw new Error("expected owned lease");
          return outcome.lease;
        }),
      );

      const results = await Promise.all(
        leases.map((lease) =>
          choices.chooseAsDoctor(doctor.sub, first.id, lease),
        ),
      );
      expect(results).toEqual([
        { specialty: first, storedIn: "profile" },
        { specialty: first, storedIn: "profile" },
      ]);

      const all = await db
        .select()
        .from(doctorSpecialties)
        .where(eq(doctorSpecialties.doctorId, doctor.id));
      expect(all).toHaveLength(1);
      expect(all[0]).toMatchObject({
        specialtyId: first.id,
        status: "active",
      });
    });
  },
);

// #1646 (audit D2 of #1639) — the guest POST is the storefront's only
// unauthenticated write, and every accepted call inserts an `idempotency_keys`
// row keyed by a header the CALLER chooses. Its own app instance, because the
// limiter is stateful per instance and this block binds a LOW per-IP ceiling
// where the functional suite above binds the relaxed one.
//
// Per source ADDRESS, not per user: the ChooseSpecialty body carries no
// `identifier` / `email` / `phone`, so the guard's per-user window has nothing
// to key on. And per this route's OWN bucket — the decorator carries the
// `storefront:specialty-choice` scope tag, so the window it spends is disjoint
// from the auth doors' per-IP windows for the same address (003 EARS-13).
describe.skipIf(!process.env.DATABASE_URL)(
  "017 EARS-6 (#1646): the guest choice POST is rate-limited in its own per-address bucket",
  () => {
    const PER_IP_CEILING = 3;
    const WINDOW_MS = 15 * 60 * 1000;
    let app: NestFastifyApplication;
    let db: DrizzleHandle["db"];
    let specialties: SpecialtiesService;
    let limiter: RateLimitService;
    // Fake wall clock so the window boundary is crossed deterministically
    // instead of by waiting 15 real minutes.
    let now = Date.now();
    const usedKeys: string[] = [];

    beforeAll(async () => {
      const moduleRef: TestingModule = await Test.createTestingModule({
        imports: [AppModule],
      })
        .overrideProvider(RATE_LIMIT_THRESHOLDS)
        // Tight per-IP window so the boundary is reached in a few requests;
        // per-ASN wide open so the dimension under test is unambiguous.
        .useValue({
          perUserPer15Min: 1_000_000,
          perIpPer15Min: PER_IP_CEILING,
          perAsnPerHour: 1_000_000,
          // No scoped entry (#2294): this suite's scope is held to the
          // platform ceiling above, which is the dimension under test.
          scopedPerIpPer15Min: {},
        } satisfies RateLimitThresholds)
        .overrideProvider(RATE_LIMIT_CLOCK)
        .useValue(() => now)
        .compile();
      app = moduleRef.createNestApplication<NestFastifyApplication>(
        new FastifyAdapter(),
      );
      app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });
      await app.init();
      await app.getHttpAdapter().getInstance().ready();
      db = app.get<DrizzleHandle["db"]>(DRIZZLE_DB);
      specialties = app.get(SpecialtiesService);
      limiter = app.get(RateLimitService);
    }, 60_000);

    afterAll(async () => {
      for (const key of usedKeys) {
        await db.delete(idempotencyKeys).where(eq(idempotencyKeys.key, key));
      }
      await app?.close();
    });

    // Explicit source addresses (`remoteAddress` is what Fastify reports as
    // `request.ip` with no trusted proxy) so each case owns its window and the
    // key the guard derives is stated, not inferred from the inject default.
    const GUEST_IP = "203.0.113.41";
    const OTHER_GUEST_IP = "203.0.113.42";

    const chooseFrom = (remoteAddress: string, specialtyId: string) => {
      const idempotencyKey = randomUUID();
      usedKeys.push(idempotencyKey);
      return app.inject({
        method: "POST",
        url: "/v1/public/specialty-choice",
        payload: { specialty: specialtyId },
        headers: { "idempotency-key": idempotencyKey },
        remoteAddress,
      });
    };

    const anyMember = async () => {
      const book = await specialties.book();
      const member = book.entries.find((e) => !e.isOther)!;
      expect(member).toBeDefined();
      return member;
    };

    it("EARS-6.18: an anonymous caller inside the window is served, and the call over it is refused with a generic 429 problem", async () => {
      const member = await anyMember();
      const choose = () => chooseFrom(GUEST_IP, member.id);

      // Under the ceiling the route is untouched — a doctor choosing, changing
      // and re-changing their view must never meet the limiter.
      for (let i = 0; i < PER_IP_CEILING; i++) {
        const allowed = await choose();
        expect(allowed.statusCode).toBe(200);
        expect(SpecialtyChoiceSchema.parse(allowed.json()).specialty).toEqual(
          member,
        );
      }

      // The call over the ceiling is refused BEFORE the handler, so no further
      // `idempotency_keys` row is minted — which is the growth this closes.
      const throttled = await choose();
      expect(throttled.statusCode).toBe(429);
      expect(String(throttled.headers["content-type"])).toContain(
        "application/problem+json",
      );
      const problem = throttled.json() as {
        type: string;
        title: string;
        status: number;
        traceId: string;
        instance: string;
      };
      expect(problem.status).toBe(429);
      expect(problem.title).toBe("Too many requests");
      expect(problem.traceId).toBeTruthy();
      expect(problem.instance).toBe("/v1/public/specialty-choice");
      // Generic by contract (EARS-13/16): the body carries no threshold, no
      // window and no name for the breached dimension — a caller cannot learn
      // the budget by probing it.
      const wire = JSON.stringify(problem).toLowerCase();
      for (const leak of ["per-ip", "asn", "retry", "limit", "window"]) {
        expect(wire).not.toContain(leak);
      }

      // The refusal is scoped to the WRITE: the read stays available, so a
      // throttled browser still renders the choice it already made.
      const read = await app.inject({
        method: "GET",
        url: "/v1/public/specialty-choice",
      });
      expect(read.statusCode).toBe(200);

      // …and the refusal is TEMPORARY: once the 15-min window rolls the same
      // caller is served again. A limiter that latched shut would satisfy every
      // assertion above, so the recovery edge is asserted, not assumed — the
      // injected `RATE_LIMIT_CLOCK` is what makes it cheap to reach.
      now += WINDOW_MS;
      const recovered = await chooseFrom(GUEST_IP, member.id);
      expect(recovered.statusCode).toBe(200);
      expect(SpecialtyChoiceSchema.parse(recovered.json()).specialty).toEqual(
        member,
      );
    });

    it("EARS-6.18: the route's bucket is disjoint from the auth surface's — neither exhausts the other", async () => {
      const member = await anyMember();

      // Spend this address's AUTH verification window the way the argument-less
      // `@RateLimited()` verification doors (login, verify, reset-complete) do:
      // the unscoped bare-address window (003 EARS-13).
      for (let i = 0; i < PER_IP_CEILING; i++) {
        expect(await limiter.tryConsume({ ip: OTHER_GUEST_IP })).toBe(true);
      }
      expect(await limiter.tryConsume({ ip: OTHER_GUEST_IP })).toBe(false);

      // The storefront POST from that very address is unaffected — an auth burst
      // cannot lock a visitor out of choosing a specialty.
      const served = await chooseFrom(OTHER_GUEST_IP, member.id);
      expect(served.statusCode).toBe(200);

      // And the reverse, which is the failure this PR exists to prevent: draining
      // the storefront bucket must never spend the ceiling `/v1/auth/register`,
      // login and `password/reset` consume from the same address.
      for (let i = 1; i < PER_IP_CEILING; i++) {
        expect((await chooseFrom(OTHER_GUEST_IP, member.id)).statusCode).toBe(
          200,
        );
      }
      expect((await chooseFrom(OTHER_GUEST_IP, member.id)).statusCode).toBe(
        429,
      );
      // The auth window's own state is exactly where it was — still refusing on
      // its own count, and its scoped sibling's exhaustion added nothing to it.
      expect(await limiter.tryConsume({ ip: OTHER_GUEST_IP })).toBe(false);
      // A THIRD party's scope is likewise untouched by either.
      expect(
        await limiter.tryConsume({
          ip: OTHER_GUEST_IP,
          scope: `${SPECIALTY_CHOICE_RATE_LIMIT_SCOPE}:other`,
        }),
      ).toBe(true);
    });
  },
);
