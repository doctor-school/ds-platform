import type pg from "pg";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { IdpSession } from "../../src/auth/idp/idp.types.js";
import { DRIZZLE_POOL } from "../../src/database/database.tokens.js";
import { RECORD_COOKIE_NAME } from "../../src/sign-in-host/sign-in-host.cookies.js";
import { SIGN_IN_HOST_IDLE_SECONDS } from "../../src/sign-in-host/sign-in-host.policy.js";
import { SignInHostRecordPurge } from "../../src/sign-in-host/sign-in-host-record.purge.js";
import { SignInHostRecordStore } from "../../src/sign-in-host/sign-in-host-record.store.js";
import {
  DEVICE,
  DOCTOR,
  Jar,
  storefrontHarness,
  type StorefrontHarness,
} from "../setup/storefront-harness.js";

/**
 * 003 EARS-64 — the 7-day idle expires the sign-in-host RECORD, never the
 * person's storefront sessions (#4566). Only a foreign fingerprint, the 30-day
 * end and a replacing credential step terminate the record's Zitadel session
 * (whose back-channel logout, EARS-65, revokes every storefront session linked
 * to it). Proved on both paths that meet an idle record: the hourly retention
 * purge and a sign-in-host request. The record is aged in its row (the same
 * columns the purge and the verdict read) against the real clock, so the
 * 7 days pass without an injected clock.
 */
describe.skipIf(!process.env.DATABASE_URL)(
  "003 EARS-64 — an idle sign-in-host record ends no storefront session (e2e)",
  () => {
    let h: StorefrontHarness;
    let pool: pg.Pool;
    let records: SignInHostRecordStore;
    let purge: SignInHostRecordPurge;

    beforeAll(async () => {
      h = await storefrontHarness();
      pool = h.app.get<pg.Pool>(DRIZZLE_POOL);
      records = h.app.get(SignInHostRecordStore);
      purge = h.app.get(SignInHostRecordPurge);
    });
    afterEach(async () => {
      vi.restoreAllMocks();
      await h.cleanup();
    });
    afterAll(async () => {
      await h.close();
    });

    /** One browser signed in on the doctor storefront: its record cookie, Zitadel session and storefront sid. */
    async function signedIn(tag: string) {
      const address = await h.account(tag);
      const jar = new Jar();
      const session = await h.hostSignIn(jar, address);
      const sid = await h.storefrontSession(session, "doctor");
      const cookieId = jar.values.get(RECORD_COOKIE_NAME)!;
      expect(await records.find(cookieId)).not.toBeNull();
      expect(await h.sessionLive(sid)).toBe(true);
      return { address, jar, session, sid, cookieId };
    }

    /** Age every record of `session.sub`: idle past 7 days, or past its 30-day end too. */
    async function age(session: IdpSession, kind: "idle" | "ended") {
      const idleMs = (SIGN_IN_HOST_IDLE_SECONDS + 60) * 1000;
      const lastFinalisedAt = new Date(Date.now() - idleMs);
      const expiresAt =
        kind === "ended"
          ? new Date(Date.now() - 60_000)
          : new Date(Date.now() + 20 * 24 * 60 * 60 * 1000);
      await pool.query(
        "UPDATE sign_in_host_records SET last_finalised_at = $2, last_credential_at = LEAST(last_credential_at, $2), expires_at = $3 WHERE subject = $1",
        [session.sub, lastFinalisedAt, expiresAt],
      );
    }

    function terminatedFor(
      terminate: { mock: { calls: Array<[IdpSession]> } },
      sub: string,
    ) {
      return terminate.mock.calls.filter(([s]) => s.sub === sub);
    }

    /** A silent doctor auth request met by `jar`'s record. */
    async function silentEntry(jar: Jar) {
      const authRequest = h.hostIdp.seedAuthRequest({
        clientId: DOCTOR,
        prompt: ["none"],
      });
      const res = await h.app.inject({
        method: "GET",
        url: `/v1/sign-in-host/entry?authRequest=${authRequest}`,
        headers: { ...DEVICE, cookie: jar.header() },
      });
      jar.apply(res.cookies);
      return res;
    }

    it("003 EARS-64: the hourly purge deletes an idle record without terminating its Zitadel session; its storefront session still authenticates", async () => {
      const { session, sid, cookieId } = await signedIn("purge-idle");
      await age(session, "idle");
      const terminate = vi.spyOn(h.idp, "terminateSession");

      expect(await purge.runOnce()).toBeGreaterThanOrEqual(1);

      expect(await records.find(cookieId)).toBeNull();
      expect(terminatedFor(terminate, session.sub)).toEqual([]);
      expect(await h.sessionLive(sid)).toBe(true);
    });

    it("003 EARS-64: the hourly purge still terminates the Zitadel session of a record past its 30-day end", async () => {
      const { session, cookieId } = await signedIn("purge-ended");
      await age(session, "ended");
      const terminate = vi.spyOn(h.idp, "terminateSession");

      await purge.runOnce();

      expect(await records.find(cookieId)).toBeNull();
      expect(terminate).toHaveBeenCalledWith(session);
    });

    it("003 EARS-64: a request meeting an idle record drops the record and clears its cookie, terminating nothing; the storefront session still authenticates", async () => {
      const { jar, session, sid, cookieId } = await signedIn("request-idle");
      await age(session, "idle");
      const terminate = vi.spyOn(h.idp, "terminateSession");

      const res = await silentEntry(jar);

      expect(res.statusCode, res.body).toBe(200);
      expect(res.json()).toEqual({
        action: "redirect",
        url: expect.stringContaining("error=login_required"),
      });
      expect(res.cookies).toContainEqual(
        expect.objectContaining({ name: RECORD_COOKIE_NAME, maxAge: 0 }),
      );
      expect(jar.values.has(RECORD_COOKIE_NAME)).toBe(false);
      expect(await records.find(cookieId)).toBeNull();
      expect(terminatedFor(terminate, session.sub)).toEqual([]);
      expect(await h.sessionLive(sid)).toBe(true);
    });

    it("003 EARS-64: a request meeting a record past its 30-day end still terminates it and revokes its storefront sessions", async () => {
      const { jar, session, sid, cookieId } = await signedIn("request-ended");
      await age(session, "ended");
      const terminate = vi.spyOn(h.idp, "terminateSession");

      const res = await silentEntry(jar);

      expect(res.statusCode, res.body).toBe(200);
      expect(await records.find(cookieId)).toBeNull();
      expect(terminate).toHaveBeenCalledExactlyOnceWith(session);
      expect(await h.sessionLive(sid)).toBe(false);
    });

    it("003 EARS-64: a request from a foreign browser still terminates the record and revokes its storefront sessions", async () => {
      const { jar, session, sid, cookieId } = await signedIn("request-foreign");
      const terminate = vi.spyOn(h.idp, "terminateSession");
      const authRequest = h.hostIdp.seedAuthRequest({
        clientId: DOCTOR,
        prompt: ["none"],
      });

      const res = await h.app.inject({
        method: "GET",
        url: `/v1/sign-in-host/entry?authRequest=${authRequest}`,
        headers: {
          ...DEVICE,
          "user-agent": "Another/1.0",
          cookie: jar.header(),
        },
      });

      expect(res.statusCode, res.body).toBe(200);
      expect(await records.find(cookieId)).toBeNull();
      expect(terminate).toHaveBeenCalledExactlyOnceWith(session);
      expect(await h.sessionLive(sid)).toBe(false);
    });
  },
);
