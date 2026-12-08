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
import { SESSION_COOKIE_NAME } from "../../src/auth/session/session.cookie.js";
import { SessionService } from "../../src/auth/session/session.service.js";
import { DRIZZLE_POOL } from "../../src/database/database.tokens.js";
import { RECORD_COOKIE_NAME } from "../../src/sign-in-host/sign-in-host.cookies.js";
import { SIGN_IN_HOST_IDLE_SECONDS } from "../../src/sign-in-host/sign-in-host.policy.js";
import { SignInHostRecordPurge } from "../../src/sign-in-host/sign-in-host-record.purge.js";
import { SignInHostRecordStore } from "../../src/sign-in-host/sign-in-host-record.store.js";
import {
  SIGN_IN_HOST_STATE_STORE,
  type SignInHostStateStore,
} from "../../src/sign-in-host/sign-in-host-state.store.js";
import {
  DEVICE,
  DOCTOR,
  Jar,
  storefrontHarness,
  type StorefrontHarness,
} from "../setup/storefront-harness.js";

/**
 * 003 EARS-64 — the 7-day idle stops a sign-in-host record ANSWERING, never
 * the person's storefront sessions (#4566): an idle record finalises nothing
 * silently, yet it stays — row and cookie — as the browser's holder of its
 * Zitadel session until its 30-day end. So a credential step in that browser
 * still replaces it (one shared session per browser), and sign-out (EARS-10)
 * and subject revocation (EARS-65 / EARS-12) still terminate it. Only a
 * foreign fingerprint, the 30-day end, a replacement, sign-out and subject
 * revocation terminate the record's Zitadel session (whose back-channel
 * logout, EARS-65, revokes every storefront session linked to it). The
 * record is aged in its row (the same columns the purge and the verdict read)
 * against the real clock, so the 7 days pass without an injected clock.
 */
describe.skipIf(!process.env.DATABASE_URL)(
  "003 EARS-64 — an idle sign-in-host record ends no storefront session (e2e)",
  () => {
    let h: StorefrontHarness;
    let pool: pg.Pool;
    let records: SignInHostRecordStore;
    let purge: SignInHostRecordPurge;
    let sessions: SessionService;
    let state: SignInHostStateStore;

    beforeAll(async () => {
      h = await storefrontHarness();
      pool = h.app.get<pg.Pool>(DRIZZLE_POOL);
      records = h.app.get(SignInHostRecordStore);
      purge = h.app.get(SignInHostRecordPurge);
      sessions = h.app.get(SessionService);
      state = h.app.get<SignInHostStateStore>(SIGN_IN_HOST_STATE_STORE);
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

    /**
     * Move `session.sub`'s sign-in history 7 days (and a minute) into the
     * past: every record's credential step and last finalisation, and the
     * revocation fence its registration's first verification wrote (EARS-41),
     * so their order stays the real one. `ended` also puts the records past
     * their 30-day end.
     */
    async function age(session: IdpSession, kind: "idle" | "ended") {
      const shiftMs = (SIGN_IN_HOST_IDLE_SECONDS + 60) * 1000;
      const expiresAt =
        kind === "ended"
          ? new Date(Date.now() - 60_000)
          : new Date(Date.now() + 20 * 24 * 60 * 60 * 1000);
      await pool.query(
        "UPDATE sign_in_host_records SET last_finalised_at = last_finalised_at - make_interval(secs => $2::double precision / 1000), last_credential_at = last_credential_at - make_interval(secs => $2::double precision / 1000), expires_at = $3 WHERE subject = $1",
        [session.sub, shiftMs, expiresAt],
      );
      const fence = await state.subjectRevokedAt(session.sub);
      if (fence)
        await state.markSubjectRevoked(
          session.sub,
          new Date(fence.getTime() - shiftMs),
          SIGN_IN_HOST_IDLE_SECONDS * 5,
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

    /** The storefront sign-out of `sid` (EARS-10). */
    async function signOut(sid: string) {
      const res = await h.app.inject({
        method: "POST",
        url: "/v1/auth/logout",
        headers: { ...DEVICE, cookie: `${SESSION_COOKIE_NAME}=${sid}` },
      });
      expect(res.statusCode, res.body).toBe(200);
    }

    it("003 EARS-64: the hourly purge keeps an idle record and terminates nothing; its storefront session still authenticates", async () => {
      const { session, sid, cookieId } = await signedIn("purge-idle");
      await age(session, "idle");
      const terminate = vi.spyOn(h.idp, "terminateSession");

      await purge.runOnce();

      expect(await records.find(cookieId)).not.toBeNull();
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

    it("003 EARS-64: a silent request meeting an idle record is login_required, terminating nothing and keeping the record and its cookie; the storefront session still authenticates", async () => {
      const { jar, session, sid, cookieId } = await signedIn("request-idle");
      await age(session, "idle");
      const terminate = vi.spyOn(h.idp, "terminateSession");
      const finalise = vi.spyOn(h.hostIdp, "finaliseWithSession");

      const res = await silentEntry(jar);

      expect(res.statusCode, res.body).toBe(200);
      expect(res.json()).toEqual({
        action: "redirect",
        url: expect.stringContaining("error=login_required"),
      });
      expect(finalise).not.toHaveBeenCalled();
      expect(res.cookies.map((c) => c.name)).not.toContain(RECORD_COOKIE_NAME);
      expect(jar.values.get(RECORD_COOKIE_NAME)).toBe(cookieId);
      expect(await records.find(cookieId)).not.toBeNull();
      expect(terminatedFor(terminate, session.sub)).toEqual([]);
      expect(await h.sessionLive(sid)).toBe(true);
    });

    it("003 EARS-64: an authorize meeting an idle record shows the form instead of finalising silently, terminating nothing and keeping the record and its cookie", async () => {
      const { jar, session, sid, cookieId } = await signedIn("form-idle");
      await age(session, "idle");
      const terminate = vi.spyOn(h.idp, "terminateSession");
      const finalise = vi.spyOn(h.hostIdp, "finaliseWithSession");
      const authRequest = h.hostIdp.seedAuthRequest({ clientId: DOCTOR });

      const res = await h.app.inject({
        method: "GET",
        url: `/v1/sign-in-host/entry?authRequest=${authRequest}`,
        headers: { ...DEVICE, cookie: jar.header() },
      });
      jar.apply(res.cookies);

      expect(res.statusCode, res.body).toBe(200);
      expect(res.json()).toMatchObject({ action: "render" });
      expect(finalise).not.toHaveBeenCalled();
      expect(jar.values.get(RECORD_COOKIE_NAME)).toBe(cookieId);
      expect(await records.find(cookieId)).not.toBeNull();
      expect(terminatedFor(terminate, session.sub)).toEqual([]);
      expect(await h.sessionLive(sid)).toBe(true);
    });

    it("003 EARS-10: an idle record (doctor storefront live) replaced by a credential sign-in on the Academy in the same browser, then one sign-out, leaves no live session on either storefront", async () => {
      const { address, jar, session, sid, cookieId } =
        await signedIn("replace-idle");
      await age(session, "idle");
      const terminate = vi.spyOn(h.idp, "terminateSession");

      const next = await h.hostSignIn(jar, address);

      // EARS-64 replacement: the idle record's Zitadel session ends with every
      // storefront session linked to it; the browser holds one record.
      expect(next.zitadelSessionId).not.toBe(session.zitadelSessionId);
      expect(terminate).toHaveBeenCalledWith(session);
      expect(await h.sessionLive(sid)).toBe(false);
      expect(await records.find(cookieId)).toBeNull();
      expect(
        await records.find(jar.values.get(RECORD_COOKIE_NAME)!),
      ).not.toBeNull();

      const academySid = await h.storefrontSession(next, "academy");
      await signOut(academySid);

      expect(terminate).toHaveBeenCalledWith(next);
      expect(await h.sessionLive(academySid)).toBe(false);
      expect(await h.sessionLive(sid)).toBe(false);
    });

    it("003 EARS-10: sign-out on the storefront behind an idle record, after the hourly purge, terminates its Zitadel session", async () => {
      const { session, sid, cookieId } = await signedIn("signout-idle");
      await age(session, "idle");
      const terminate = vi.spyOn(h.idp, "terminateSession");

      // A week on, the hourly purge has run over the idle record.
      await purge.runOnce();
      await signOut(sid);

      expect(terminate).toHaveBeenCalledExactlyOnceWith(session);
      expect(await records.find(cookieId)).toBeNull();
      expect(await h.sessionLive(sid)).toBe(false);
    });

    it("003 EARS-65: subject revocation by a password reset (EARS-12), after the hourly purge, terminates the Zitadel session behind an idle record", async () => {
      const { session, sid, cookieId } = await signedIn("reset-idle");
      await age(session, "idle");
      const terminate = vi.spyOn(h.idp, "terminateSession");

      // A week on, the hourly purge has run over the idle record.
      await purge.runOnce();
      await sessions.revokeAllForSub(session.sub);

      expect(terminate).toHaveBeenCalledWith(session);
      expect(await records.find(cookieId)).toBeNull();
      expect(await h.sessionLive(sid)).toBe(false);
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
