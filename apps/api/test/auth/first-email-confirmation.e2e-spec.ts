import {
  afterEach,
  beforeAll,
  afterAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type pg from "pg";
import { DRIZZLE_POOL } from "../../src/database/database.tokens.js";
import {
  FAKE_VALID_CODE,
  type FakeIdpClient,
} from "../../src/auth/idp/idp.fake.js";
import { IdpUnavailableError } from "../../src/auth/idp/idp.types.js";
import { RateLimitService } from "../../src/auth/rate-limit/index.js";
import { AUTH_SENDING_DOOR_RATE_LIMIT_BUCKET } from "../../src/auth/rate-limit/rate-limit.types.js";
import { GENERIC_UNAVAILABLE } from "../../src/auth/auth.service.js";
import { ReconcileService } from "../../src/auth/reconcile.service.js";
import { SessionService } from "../../src/auth/session/session.service.js";
import { RECORD_COOKIE_NAME } from "../../src/sign-in-host/sign-in-host.cookies.js";
import { deleteUserFixture } from "../setup/fixture-cleanup.js";
import { RELAXED_RATE_LIMIT } from "../setup/rate-limit.js";
import {
  DEVICE,
  Jar,
  hostLogin,
  openHostForm,
  postHostForm,
  PASSWORD,
  storefrontHarness,
  type Storefront,
  type StorefrontHarness,
} from "../setup/storefront-harness.js";

// 003 EARS-5/35/41/58: an account signs in only once its e-mail is confirmed,
// and what the first confirmation keeps depends on whether the person proved
// the current password. Real Postgres, the IdP bound to the in-memory fake.
const CONSENT = [{ purpose: "tos", version: "2026-01" }];
const NEW_PASSWORD = "Aa1!another-long-pw";
const AWAY: Record<string, string> = {
  "user-agent": "Other/1.0",
  "accept-language": "ru-RU",
};

describe.skipIf(!process.env.DATABASE_URL)(
  "003 the first confirmation of an e-mail (e2e)",
  () => {
    let h: StorefrontHarness;
    let pool: pg.Pool;
    let idp: FakeIdpClient;
    const emails: string[] = [];
    const subs: string[] = [];

    beforeAll(async () => {
      h = await storefrontHarness();
      pool = h.app.get<pg.Pool>(DRIZZLE_POOL);
      idp = h.idp;
    });
    afterEach(async () => {
      vi.restoreAllMocks();
      for (const email of emails.splice(0))
        await deleteUserFixture(pool, "email", email);
      for (const sub of subs.splice(0)) idp.removeUser(sub);
    });
    afterAll(async () => {
      await h.close();
    });

    /** An account registered in another browser and left before its code. */
    async function unconfirmed(
      tag: string,
      on: StorefrontHarness = h,
      device: Record<string, string> = DEVICE,
    ): Promise<{ email: string; sub: string }> {
      const email = `first-${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@ds.test`;
      emails.push(email);
      const jar = new Jar();
      const form = await openHostForm(on.app, jar, { device });
      const res = await postHostForm(
        on.app,
        jar,
        "register",
        { email, password: PASSWORD, consent: CONSENT, ...form },
        device,
      );
      expect(res.statusCode, res.body).toBe(200);
      const { rows } = await pool.query<{ zitadel_sub: string }>(
        "select zitadel_sub from users where email = $1",
        [email],
      );
      const sub = rows[0]!.zitadel_sub;
      subs.push(sub);
      return { email, sub };
    }

    /** Give the account a confirmed sign-in phone, at the IdP and in the mirror. */
    async function withPhone(sub: string): Promise<string> {
      const phone = `+1555${String(Math.floor(Math.random() * 1e7)).padStart(7, "0")}`;
      idp.attachPhone(sub, phone);
      await pool.query(
        "update users set phone = $2, phone_verified = true where zitadel_sub = $1",
        [sub, phone],
      );
      return phone;
    }

    async function mirrored(sub: string) {
      const { rows } = await pool.query<{
        phone: string | null;
        phone_verified: boolean;
        email_verified: boolean;
      }>(
        "select phone, phone_verified, email_verified from users where zitadel_sub = $1",
        [sub],
      );
      return rows[0]!;
    }

    async function ledger(sub: string): Promise<string[]> {
      const { rows } = await pool.query<{ event_type: string }>(
        "select event_type from audit_ledger where subject_id::text = $1 or metadata::text like '%' || $1 || '%'",
        [sub],
      );
      return rows.map((r) => r.event_type);
    }

    const passwordWorks = async (email: string, password = PASSWORD) => {
      const res = await hostLogin(h.app, new Jar(), email, { password });
      return res.statusCode === 200 && res.json().status === "redirect";
    };

    for (const client of ["academy", "doctor"] as Storefront[]) {
      it(`EARS-5: on the ${client} storefront, when the password is correct and the e-mail is not confirmed, the system shall send a code and open no session; the accepted code signs in and keeps the password and the phone`, async () => {
        const { email, sub } = await unconfirmed(client);
        const phone = await withPhone(sub);
        const ended = vi.spyOn(idp, "terminateSession");
        const sent = vi.spyOn(idp, "resendEmailVerification");
        const finalised = h.hostIdp.finalised.length;
        const jar = new Jar();
        const form = await openHostForm(h.app, jar, { client });

        const step = await postHostForm(h.app, jar, "login", {
          identifier: email,
          password: PASSWORD,
          ...form,
        });
        expect(step.statusCode, step.body).toBe(200);
        expect(step.json()).toEqual({ status: "otp_sent", identifier: email });
        expect(jar.values.has(RECORD_COOKIE_NAME)).toBe(false);
        expect(h.hostIdp.finalised.length).toBe(finalised);
        expect(ended).toHaveBeenCalledTimes(1);
        expect(sent).toHaveBeenCalledExactlyOnceWith(email);
        expect((await mirrored(sub)).email_verified).toBe(false);

        const wrong = await postHostForm(h.app, jar, "login/otp", {
          identifier: email,
          code: "000000",
          channel: "email",
          ...form,
        });
        expect(wrong.statusCode).toBe(401);

        const done = await postHostForm(h.app, jar, "login/otp", {
          identifier: email,
          code: FAKE_VALID_CODE,
          channel: "email",
          ...form,
        });
        expect(done.statusCode, done.body).toBe(200);
        expect(done.json()).toMatchObject({ status: "redirect" });
        expect(jar.values.has(RECORD_COOKIE_NAME)).toBe(true);
        expect(await mirrored(sub)).toEqual({
          phone,
          phone_verified: true,
          email_verified: true,
        });
        expect(idp.signInMethods(sub)).toEqual(["password", `phone:${phone}`]);
        expect(await passwordWorks(email)).toBe(true);
      });
    }

    it("EARS-16: when the e-mail is not confirmed, a wrong password shall get the answer an unknown address gets, and send nothing", async () => {
      const { email } = await unconfirmed("wrong");
      const sent = vi.spyOn(idp, "resendEmailVerification");
      const wrong = await hostLogin(h.app, new Jar(), email, {
        password: "not-the-password",
      });
      const unknown = await hostLogin(
        h.app,
        new Jar(),
        `nobody-${Date.now()}@ds.test`,
        { password: PASSWORD },
      );
      expect([wrong.statusCode, wrong.body]).toEqual([401, unknown.body]);
      expect(unknown.statusCode).toBe(401);
      expect(sent).not.toHaveBeenCalled();
    });

    it("EARS-58: when a confirmed phone belongs to an account with an unconfirmed e-mail, the system shall treat it as an unknown number, for a password and for an SMS code", async () => {
      const { sub } = await unconfirmed("phone");
      const phone = await withPhone(sub);
      const nobody = "+15550000001";
      const answers = [];
      for (const identifier of [phone, nobody]) {
        const jar = new Jar();
        const form = await openHostForm(h.app, jar);
        const byPassword = await postHostForm(h.app, jar, "login", {
          identifier,
          password: PASSWORD,
          ...form,
        });
        const asked = await postHostForm(h.app, jar, "login/otp/request", {
          identifier,
          channel: "sms",
          ...form,
        });
        const byCode = await postHostForm(h.app, jar, "login/otp", {
          identifier,
          code: FAKE_VALID_CODE,
          channel: "sms",
          ...form,
        });
        answers.push(
          [byPassword, asked, byCode].map((r) => [r.statusCode, r.body]),
        );
      }
      expect(answers[0]).toEqual(answers[1]);
      expect(answers[0]!.map(([status]) => status)).toEqual([401, 200, 401]);
      expect(await ledger(sub)).not.toContain("auth.otp.sent");
    });

    it("EARS-41: when the first confirmation comes without the current password, the account shall keep only what the confirming person set", async () => {
      const { email, sub } = await unconfirmed("code");
      const phone = await withPhone(sub);
      expect(idp.signInMethods(sub)).toEqual(["password", `phone:${phone}`]);

      // The password step of ANOTHER browser proves nothing for this one.
      const other = await hostLogin(
        h.app,
        new Jar(),
        email,
        { password: PASSWORD },
        { device: AWAY },
      );
      expect(other.json().status).toBe("otp_sent");

      const res = await hostLogin(h.app, new Jar(), email, {
        code: FAKE_VALID_CODE,
      });
      expect(res.statusCode, res.body).toBe(200);
      expect(idp.signInMethods(sub)).toEqual(["password"]);
      expect(await passwordWorks(email)).toBe(false);
      expect(await mirrored(sub)).toEqual({
        phone: null,
        phone_verified: false,
        email_verified: true,
      });
      expect(await ledger(sub)).toContain("auth.phone.changed");
    });

    it("EARS-39: the proof of the password shall hold only for the auth request it was given on", async () => {
      const { email, sub } = await unconfirmed("bound");
      await withPhone(sub);
      const jar = new Jar();
      expect(
        (await hostLogin(h.app, jar, email, { password: PASSWORD })).json()
          .status,
      ).toBe("otp_sent");
      // The same browser, a new auth request.
      const res = await hostLogin(h.app, jar, email, { code: FAKE_VALID_CODE });
      expect(res.statusCode, res.body).toBe(200);
      expect(idp.signInMethods(sub)).toEqual(["password"]);
      expect(await passwordWorks(email)).toBe(false);
    });

    async function reset(email: string) {
      await idp.requestPasswordReset(email);
      const jar = new Jar();
      const form = await openHostForm(h.app, jar);
      return postHostForm(h.app, jar, "password/reset/complete", {
        identifier: email,
        code: FAKE_VALID_CODE,
        newPassword: NEW_PASSWORD,
        ...form,
      });
    }

    it("EARS-35: when a completed reset is the first confirmation, only the new password shall sign the account in", async () => {
      const { email, sub } = await unconfirmed("reset");
      await withPhone(sub);
      const res = await reset(email);
      expect(res.statusCode, res.body).toBe(200);
      expect(idp.signInMethods(sub)).toEqual(["password"]);
      expect(await mirrored(sub)).toEqual({
        phone: null,
        phone_verified: false,
        email_verified: true,
      });
      expect(await passwordWorks(email)).toBe(false);
      expect(await passwordWorks(email, NEW_PASSWORD)).toBe(true);
    });

    it("EARS-35: when the e-mail is confirmed already, a reset shall keep the phone", async () => {
      const email = await h.account("reset-kept");
      emails.push(email);
      const { rows } = await pool.query<{ zitadel_sub: string }>(
        "select zitadel_sub from users where email = $1",
        [email],
      );
      const sub = rows[0]!.zitadel_sub;
      const phone = await withPhone(sub);
      expect((await reset(email)).statusCode).toBe(200);
      expect(idp.signInMethods(sub)).toEqual(["password", `phone:${phone}`]);
    });

    const down = () => Promise.reject(new IdpUnavailableError("down"));

    it.each(["code", "reset"] as const)(
      "EARS-41: when the phone cannot be removed at the first confirmation by %s, the system shall issue no session, let that phone sign nobody in, and remove it at the next sign-in",
      async (by) => {
        const { email, sub } = await unconfirmed(`stuck-${by}`);
        const phone = await withPhone(sub);
        const finalised = h.hostIdp.finalised.length;
        const removal = vi.spyOn(idp, "removePhone").mockImplementation(down);
        const res =
          by === "code"
            ? await hostLogin(h.app, new Jar(), email, {
                code: FAKE_VALID_CODE,
              })
            : await reset(email);
        expect(res.statusCode).toBe(503);
        expect(removal).toHaveBeenCalledTimes(2);
        expect(h.hostIdp.finalised.length).toBe(finalised);

        // The IdP holds the e-mail and the phone confirmed; the account sync
        // hands neither over while the removal is owed.
        await h.app.get(ReconcileService).sweep();
        expect(await mirrored(sub)).toEqual({
          phone: null,
          phone_verified: false,
          email_verified: false,
        });
        expect(idp.signInMethods(sub)).toContain(`phone:${phone}`);

        // Still refused: no sign-in step goes past an owed removal.
        const again = async () => {
          if (by === "reset")
            return hostLogin(h.app, new Jar(), email, {
              password: NEW_PASSWORD,
            });
          await idp.requestEmailLoginCode(email);
          return hostLogin(h.app, new Jar(), email, { code: FAKE_VALID_CODE });
        };
        expect((await again()).statusCode).toBe(503);
        removal.mockRestore();
        const next = await again();
        expect(next.statusCode, next.body).toBe(200);
        expect(next.json()).toMatchObject({ status: "redirect" });
        expect(idp.signInMethods(sub)).toEqual(["password"]);
        expect(await mirrored(sub)).toEqual({
          phone: null,
          phone_verified: false,
          email_verified: true,
        });
        // Finished once: the next sign-in asks for no removal.
        const later = vi.spyOn(idp, "removePhone");
        await idp.requestEmailLoginCode(email);
        expect(
          (await hostLogin(h.app, new Jar(), email, { code: FAKE_VALID_CODE }))
            .statusCode,
        ).toBe(200);
        expect(later).not.toHaveBeenCalled();
      },
    );

    it("EARS-35: when a reset can neither remove the phone nor confirm the e-mail, the new password shall not keep that phone", async () => {
      const { email, sub } = await unconfirmed("stuck-both");
      await withPhone(sub);
      vi.spyOn(idp, "removePhone").mockImplementation(down);
      vi.spyOn(idp, "markEmailVerified").mockResolvedValue(false);
      expect((await reset(email)).statusCode).toBe(503);
      await h.app.get(ReconcileService).sweep();
      expect((await mirrored(sub)).phone).toBeNull();
      vi.restoreAllMocks();

      const jar = new Jar();
      const form = await openHostForm(h.app, jar);
      const step = await postHostForm(h.app, jar, "login", {
        identifier: email,
        password: NEW_PASSWORD,
        ...form,
      });
      expect(step.json(), step.body).toMatchObject({ status: "otp_sent" });
      const done = await postHostForm(h.app, jar, "login/otp", {
        identifier: email,
        code: FAKE_VALID_CODE,
        channel: "email",
        ...form,
      });
      expect(done.statusCode, done.body).toBe(200);
      expect(idp.signInMethods(sub)).toEqual(["password"]);
      expect(await passwordWorks(email, NEW_PASSWORD)).toBe(true);
    });

    const expectUnavailable = (res: {
      statusCode: number;
      json(): unknown;
    }) => {
      expect(res.statusCode).toBe(503);
      expect(res.json()).toMatchObject({ message: GENERIC_UNAVAILABLE });
    };

    /**
     * The earlier sessions could not be ended: the address stays unconfirmed in
     * the mirror, past an account sync too, until a sign-in step ends them.
     */
    async function expectOwedUntilRevoked(
      sub: string,
      revocation: { mockRestore(): void },
      signIn: () => ReturnType<typeof hostLogin>,
    ) {
      const owed = { phone: null, phone_verified: false };
      expect(await mirrored(sub)).toEqual({ ...owed, email_verified: false });
      await h.app.get(ReconcileService).sweep();
      expect(await mirrored(sub)).toEqual({ ...owed, email_verified: false });

      revocation.mockRestore();
      const revoked = vi.spyOn(
        h.app.get(SessionService),
        "revokeAllBeforeVerification",
      );
      const next = await signIn();
      expect(next.statusCode, next.body).toBe(200);
      expect(next.json()).toMatchObject({ status: "redirect" });
      expect(revoked).toHaveBeenCalledTimes(1);
      expect(await mirrored(sub)).toEqual({ ...owed, email_verified: true });
      // Finished once.
      expect((await signIn()).statusCode).toBe(200);
      expect(revoked).toHaveBeenCalledTimes(1);
    }

    it("EARS-41: when the first accepted e-mail code cannot end the earlier sessions, the system shall answer unavailable, open no session, and take the phone off all the same", async () => {
      const { email, sub } = await unconfirmed("unrevoked-code");
      await withPhone(sub);
      const finalised = h.hostIdp.finalised.length;
      const ended = vi.spyOn(idp, "terminateSession");
      const revocation = vi
        .spyOn(h.app.get(SessionService), "revokeAllBeforeVerification")
        .mockRejectedValue(new Error("session store down"));
      expectUnavailable(
        await hostLogin(h.app, new Jar(), email, { code: FAKE_VALID_CODE }),
      );
      expect(h.hostIdp.finalised.length).toBe(finalised);
      expect(ended).toHaveBeenCalledTimes(1);
      expect(idp.signInMethods(sub)).toEqual(["password"]);
      await expectOwedUntilRevoked(sub, revocation, async () => {
        await idp.requestEmailLoginCode(email);
        return hostLogin(h.app, new Jar(), email, { code: FAKE_VALID_CODE });
      });
    });

    it("EARS-35: when a reset that is the first confirmation cannot end the earlier sessions, the phone shall go all the same and the checked session shall end", async () => {
      const { email, sub } = await unconfirmed("unrevoked");
      await withPhone(sub);
      const finalised = h.hostIdp.finalised.length;
      const ended = vi.spyOn(idp, "terminateSession");
      const revocation = vi
        .spyOn(h.app.get(SessionService), "revokeAllForSub")
        .mockRejectedValue(new Error("session store down"));
      expectUnavailable(await reset(email));
      expect(revocation).toHaveBeenCalledTimes(1);
      expect(h.hostIdp.finalised.length).toBe(finalised);
      expect(ended).toHaveBeenCalledTimes(1);
      expect(idp.signInMethods(sub)).toEqual(["password"]);
      await expectOwedUntilRevoked(sub, revocation, () =>
        hostLogin(h.app, new Jar(), email, { password: NEW_PASSWORD }),
      );
    });

    it("EARS-12: when the e-mail is confirmed already, a reset that cannot end the earlier sessions shall keep the phone and end the checked session", async () => {
      const email = await h.account("reset-unrevoked");
      emails.push(email);
      const { rows } = await pool.query<{ zitadel_sub: string }>(
        "select zitadel_sub from users where email = $1",
        [email],
      );
      const sub = rows[0]!.zitadel_sub;
      const phone = await withPhone(sub);
      const ended = vi.spyOn(idp, "terminateSession");
      vi.spyOn(h.app.get(SessionService), "revokeAllForSub").mockRejectedValue(
        new Error("session store down"),
      );
      expect((await reset(email)).statusCode).toBeGreaterThanOrEqual(500);
      expect(ended).toHaveBeenCalledTimes(1);
      expect(idp.signInMethods(sub)).toEqual(["password", `phone:${phone}`]);
    });

    it("EARS-5: when the IdP cannot say whether the e-mail is confirmed, the system shall answer unavailable, send nothing and end the checked session", async () => {
      const { email } = await unconfirmed("unread");
      const ended = vi.spyOn(idp, "terminateSession");
      const sent = vi.spyOn(idp, "resendEmailVerification");
      vi.spyOn(idp, "getUserOrThrow").mockRejectedValue(new Error("down"));
      const res = await hostLogin(h.app, new Jar(), email, {
        password: PASSWORD,
      });
      expect(res.statusCode).toBe(503);
      expect(sent).not.toHaveBeenCalled();
      expect(ended).toHaveBeenCalledTimes(1);
    });

    it("EARS-13: repeating a correct password shall stay inside the per-user window and the sending doors' per-IP budget", async () => {
      const run = Date.now() % 250;
      for (const [limits, allowed, ip] of [
        [{ perUserPer15Min: 3 }, 3, `198.51.100.${run}`],
        [
          { scopedPerIpPer15Min: { [AUTH_SENDING_DOOR_RATE_LIMIT_BUCKET]: 3 } },
          // The registration itself took one unit of the sending budget.
          2,
          `203.0.113.${run}`,
        ],
      ] as const) {
        const device = { ...DEVICE, "x-forwarded-for": ip };
        const low = await storefrontHarness({
          ...RELAXED_RATE_LIMIT,
          ...limits,
        });
        try {
          const { email } = await unconfirmed("flood", low, device);
          if ("perUserPer15Min" in limits)
            await low.app
              .get(RateLimitService)
              .reset({ ip, identifier: email });
          const sent = vi.spyOn(low.idp, "resendEmailVerification");
          const statuses: number[] = [];
          for (let i = 0; i < 5; i++) {
            const res = await hostLogin(
              low.app,
              new Jar(),
              email,
              { password: PASSWORD },
              { device },
            );
            statuses.push(res.statusCode);
          }
          expect(statuses.filter((s) => s === 200)).toHaveLength(allowed);
          expect(statuses.at(-1)).toBe(429);
          expect(sent).toHaveBeenCalledTimes(allowed);
        } finally {
          await low.close();
        }
      }
    });
  },
);
