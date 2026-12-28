import {
  afterEach,
  beforeAll,
  afterAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { Logger } from "@nestjs/common";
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
import { UserMirrorService } from "../../src/auth/user-mirror.service.js";
import { ReconcileService } from "../../src/auth/reconcile.service.js";
import { SessionService } from "../../src/auth/session/session.service.js";
import { RECORD_COOKIE_NAME } from "../../src/sign-in-host/sign-in-host.cookies.js";
import { deleteUserFixture } from "../setup/fixture-cleanup.js";
import { RELAXED_RATE_LIMIT } from "../setup/rate-limit.js";
import {
  ACADEMY,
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
        const sent = vi.spyOn(idp, "requestEmailLoginCode");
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
      const sent = vi.spyOn(idp, "requestEmailLoginCode");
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

    /** The password step and, when it asks for one, the code on the same form. */
    async function byPasswordAndCode(
      email: string,
      password = PASSWORD,
      jar = new Jar(),
    ) {
      const form = await openHostForm(h.app, jar);
      const step = await postHostForm(h.app, jar, "login", {
        identifier: email,
        password,
        ...form,
      });
      if (step.statusCode !== 200 || step.json().status !== "otp_sent")
        return step;
      return postHostForm(h.app, jar, "login/otp", {
        identifier: email,
        code: FAKE_VALID_CODE,
        channel: "email",
        ...form,
      });
    }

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
          if (by === "reset") return byPasswordAndCode(email, NEW_PASSWORD);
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
        byPasswordAndCode(email, NEW_PASSWORD),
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

    // The confirmation of these accounts is not finished: the IdP holds the
    // address confirmed, the `users` row does not.
    const unfinished = {
      "a row without the confirmation": (sub: string) => {
        idp.setIdentity(sub, { emailVerified: true });
        return Promise.resolve();
      },
      "an inactive row without it": async (sub: string) => {
        idp.setIdentity(sub, { emailVerified: true });
        await pool.query(
          "update users set deactivated_at = now() where zitadel_sub = $1",
          [sub],
        );
      },
    };

    it.each(Object.entries(unfinished))(
      "EARS-5: when only the IdP holds the e-mail confirmed (%s), the password step shall go on by a code and change nothing, and the code after it shall keep the password and the phone",
      async (_case, make) => {
        const { email, sub } = await unconfirmed("half");
        const phone = await withPhone(sub);
        await make(sub);
        const before = await mirrored(sub);
        const ended = vi.spyOn(idp, "terminateSession");
        const removed = vi.spyOn(idp, "removePhone");
        const replaced = vi.spyOn(idp, "replacePassword");
        const revoked = vi.spyOn(
          h.app.get(SessionService),
          "revokeAllBeforeVerification",
        );
        const finalised = h.hostIdp.finalised.length;
        const jar = new Jar();
        const form = await openHostForm(h.app, jar);
        const step = await postHostForm(h.app, jar, "login", {
          identifier: email,
          password: PASSWORD,
          ...form,
        });
        expect(step.json(), step.body).toEqual({
          status: "otp_sent",
          identifier: email,
        });
        expect(jar.values.has(RECORD_COOKIE_NAME)).toBe(false);
        expect(h.hostIdp.finalised.length).toBe(finalised);
        expect(ended).toHaveBeenCalledTimes(1);
        expect(revoked).not.toHaveBeenCalled();
        expect(await mirrored(sub)).toEqual(before);

        const done = await postHostForm(h.app, jar, "login/otp", {
          identifier: email,
          code: FAKE_VALID_CODE,
          channel: "email",
          ...form,
        });
        expect(done.statusCode, done.body).toBe(200);
        expect(revoked).toHaveBeenCalledTimes(1);
        expect(removed).not.toHaveBeenCalled();
        expect(replaced).not.toHaveBeenCalled();
        expect(idp.signInMethods(sub)).toEqual(["password", `phone:${phone}`]);
        expect(await mirrored(sub)).toEqual({
          phone,
          phone_verified: true,
          email_verified: true,
        });
      },
    );

    it.each(Object.entries(unfinished))(
      "EARS-41: when only the IdP holds the e-mail confirmed (%s), a code without the current password shall replace the password and take the phone off",
      async (_case, make) => {
        const { email, sub } = await unconfirmed("half-cold");
        await withPhone(sub);
        await make(sub);
        await idp.requestEmailLoginCode(email);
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
      },
    );

    it.each(["code", "stopped"] as const)(
      "EARS-41: when the first accepted code ends before the password is replaced (%s), no session shall open, the password shall go on by a code, and the next accepted code shall replace it",
      async (how) => {
        const { email, sub } = await unconfirmed(`owed-${how}`);
        await withPhone(sub);
        const finalised = h.hostIdp.finalised.length;
        if (how === "code")
          vi.spyOn(idp, "replacePassword").mockResolvedValue("failed");
        else
          vi.spyOn(idp, "submitEmailCode").mockImplementationOnce(async () => {
            await idp.markEmailVerified(sub);
            throw new Error("the process stopped here");
          });
        const cold = async () => {
          await idp.requestEmailLoginCode(email);
          return hostLogin(h.app, new Jar(), email, { code: FAKE_VALID_CODE });
        };
        expect((await cold()).statusCode).toBe(how === "code" ? 503 : 500);
        // The IdP holds the address confirmed now: refused again, by the same.
        if (how === "code") expect((await cold()).statusCode).toBe(503);
        await h.app.get(ReconcileService).sweep();
        expect((await mirrored(sub)).email_verified).toBe(false);
        const step = await hostLogin(h.app, new Jar(), email, {
          password: PASSWORD,
        });
        expect(step.json()).toEqual({ status: "otp_sent", identifier: email });
        expect(h.hostIdp.finalised.length).toBe(finalised);

        vi.restoreAllMocks();
        const next = await cold();
        expect(next.statusCode, next.body).toBe(200);
        expect(await passwordWorks(email)).toBe(false);
        expect(idp.signInMethods(sub)).toEqual(["password"]);
        expect(await mirrored(sub)).toEqual({
          phone: null,
          phone_verified: false,
          email_verified: true,
        });
      },
    );

    const byColdCode = async (email: string) => {
      await idp.requestEmailLoginCode(email);
      return hostLogin(h.app, new Jar(), email, { code: FAKE_VALID_CODE });
    };

    it.each(["password", "code"] as const)(
      "EARS-41: when the IdP holds the e-mail confirmed and the account has no row, a sign-in by %s shall keep the password and the phone, and the sync shall add the row as the IdP holds it",
      async (by) => {
        const { email, sub } = await unconfirmed(`restored-${by}`);
        const phone = await withPhone(sub);
        idp.setIdentity(sub, { emailVerified: true });
        await deleteUserFixture(pool, "email", email);

        const res =
          by === "password"
            ? await hostLogin(h.app, new Jar(), email, { password: PASSWORD })
            : await byColdCode(email);
        expect(res.statusCode, res.body).toBe(200);
        expect(res.json()).toMatchObject({ status: "redirect" });
        expect(idp.signInMethods(sub)).toEqual(["password", `phone:${phone}`]);
        await h.app.get(ReconcileService).sweep();
        expect(await mirrored(sub)).toEqual({
          phone,
          phone_verified: true,
          email_verified: true,
        });
        expect(await passwordWorks(email)).toBe(true);
      },
    );

    it.each([
      ["code", "with"],
      ["code", "without"],
      ["reset", "without"],
    ] as const)(
      "EARS-41: when a first confirmation by %s of an account without a row stops half-way, the sync shall not finish it, and the next code %s the current password shall",
      async (by, proof) => {
        const { email, sub } = await unconfirmed(`rowless-${by}-${proof}`);
        const phone = await withPhone(sub);
        await deleteUserFixture(pool, "email", email);
        const revocation = vi
          .spyOn(
            h.app.get(SessionService),
            by === "code" ? "revokeAllBeforeVerification" : "revokeAllForSub",
          )
          .mockRejectedValue(new Error("session store down"));
        if (by === "reset")
          vi.spyOn(idp, "removePhone").mockImplementation(down);
        const stopped =
          by === "reset"
            ? await reset(email)
            : proof === "with"
              ? await byPasswordAndCode(email, PASSWORD)
              : await byColdCode(email);
        expect(stopped.statusCode, stopped.body).toBe(503);
        expect(revocation).toHaveBeenCalled();
        expect((await idp.getUser(sub))?.emailVerified).toBe(true);
        vi.restoreAllMocks();

        await h.app.get(ReconcileService).sweep();
        expect((await mirrored(sub)).email_verified).toBe(false);
        expect(
          (
            await hostLogin(h.app, new Jar(), email, {
              password: by === "reset" ? NEW_PASSWORD : PASSWORD,
            })
          ).json(),
        ).toMatchObject(
          // A code step without the proof has replaced the password already.
          by === "code" && proof === "without"
            ? { message: expect.any(String) }
            : { status: "otp_sent" },
        );
        const next =
          proof === "with"
            ? await byPasswordAndCode(email, PASSWORD)
            : await byColdCode(email);
        expect(next.statusCode, next.body).toBe(200);
        expect(idp.signInMethods(sub)).toEqual(
          proof === "with" ? ["password", `phone:${phone}`] : ["password"],
        );
        expect(await mirrored(sub)).toEqual({
          phone: proof === "with" ? phone : null,
          phone_verified: proof === "with",
          email_verified: true,
        });
      },
    );

    /** The answer to `code` submitted for `email` by the login step or a reset. */
    async function submitted(
      by: "code" | "reset",
      email: string,
      code: string,
    ) {
      if (by === "reset") await idp.requestPasswordReset(email);
      else await idp.requestEmailLoginCode(email);
      const jar = new Jar();
      const form = await openHostForm(h.app, jar);
      return by === "reset"
        ? postHostForm(h.app, jar, "password/reset/complete", {
            identifier: email,
            code,
            newPassword: NEW_PASSWORD,
            ...form,
          })
        : postHostForm(h.app, jar, "login/otp", {
            identifier: email,
            code,
            channel: "email",
            ...form,
          });
    }

    it.each(["code", "reset"] as const)(
      "EARS-16/41: when another row holds the address of an account without a row, its first confirmation by %s shall get the answer a wrong code gets, leave the e-mail unconfirmed and log the subject only",
      async (by) => {
        const plain = await unconfirmed(`plain-${by}`);
        const wrong = await submitted(by, plain.email, "000000");

        const { email, sub } = await unconfirmed(`held-${by}`);
        await pool.query(
          "update users set zitadel_sub = $2 where zitadel_sub = $1",
          [sub, `other-${sub}`],
        );
        const error = vi.spyOn(Logger.prototype, "error");
        const finalised = h.hostIdp.finalised.length;
        for (const code of [FAKE_VALID_CODE, "000000"]) {
          error.mockClear();
          const res = await submitted(by, email, code);
          expect([res.statusCode, res.body]).toEqual([
            wrong.statusCode,
            wrong.body,
          ]);
          const lines = error.mock.calls
            .map((call) => String(call[0]))
            .filter((line) => line.includes(sub));
          expect(lines).toHaveLength(1);
          expect(lines[0]).not.toContain(email);
        }
        expect(wrong.statusCode).toBe(by === "code" ? 401 : 400);
        expect(h.hostIdp.finalised.length).toBe(finalised);
        expect(await idp.getUser(sub)).toMatchObject({ emailVerified: false });
        await pool.query(
          "update users set zitadel_sub = $1 where zitadel_sub = $2",
          [sub, `other-${sub}`],
        );
      },
    );

    it("EARS-41: when the row of an account cannot be written for a fault of the database, the system shall answer unavailable and leave the e-mail unconfirmed", async () => {
      const { email, sub } = await unconfirmed("no-database");
      vi.spyOn(
        h.app.get(UserMirrorService),
        "listIdentities",
      ).mockRejectedValue(new Error("connection lost"));
      const res = await submitted("code", email, FAKE_VALID_CODE);
      expect(res.statusCode, res.body).toBe(503);
      expect(await idp.getUser(sub)).toMatchObject({ emailVerified: false });
    });

    it("EARS-41: when the IdP holds another, unconfirmed address for an account whose row is confirmed, a code to that address without the current password shall be a first confirmation of it", async () => {
      const email = await h.account("readdressed");
      emails.push(email);
      const { rows } = await pool.query<{ zitadel_sub: string }>(
        "select zitadel_sub from users where email = $1",
        [email],
      );
      const sub = rows[0]!.zitadel_sub;
      await withPhone(sub);
      const next = `next-${email}`;
      idp.setIdentity(sub, { email: next, emailVerified: false });

      const res = await submitted("code", next, FAKE_VALID_CODE);
      expect(res.statusCode, res.body).toBe(200);
      expect(idp.signInMethods(sub)).toEqual(["password"]);
      expect(await passwordWorks(next)).toBe(false);
      expect(await mirrored(sub)).toEqual({
        phone: null,
        phone_verified: false,
        email_verified: true,
      });
    });

    /**
     * An account whose row is confirmed, with a phone, and whose address the
     * IdP has since changed to an unconfirmed one.
     */
    async function readdressed(tag: string) {
      const email = await h.account(tag);
      emails.push(email);
      const { rows } = await pool.query<{ zitadel_sub: string }>(
        "select zitadel_sub from users where email = $1",
        [email],
      );
      const sub = rows[0]!.zitadel_sub;
      const phone = await withPhone(sub);
      const next = `next-${email}`;
      emails.push(next);
      idp.setIdentity(sub, { email: next, emailVerified: false });
      return { email: next, sub, phone };
    }

    it.each([
      ["code", "sessions"],
      ["code", "password"],
      ["code", "phone"],
      ["reset", "sessions"],
      ["reset", "phone"],
      ["reset", "e-mail"],
    ] as const)(
      "EARS-41: when the row is confirmed, the IdP holds another, unconfirmed address and a first confirmation of it by %s fails at the %s, the confirmation shall stay unfinished until the next one does every step",
      async (by, step) => {
        const { email, sub } = await readdressed(`owed-${by}`);
        if (step === "sessions")
          vi.spyOn(
            h.app.get(SessionService),
            by === "code" ? "revokeAllBeforeVerification" : "revokeAllForSub",
          ).mockRejectedValue(new Error("session store down"));
        if (step === "password")
          vi.spyOn(idp, "replacePassword").mockResolvedValue("failed");
        if (step === "phone")
          vi.spyOn(idp, "removePhone").mockImplementation(down);
        if (step === "e-mail")
          vi.spyOn(idp, "markEmailVerified").mockResolvedValue(false);
        const finalised = h.hostIdp.finalised.length;
        expectUnavailable(await submitted(by, email, FAKE_VALID_CODE));
        expect(h.hostIdp.finalised.length).toBe(finalised);

        const owed = { phone: null, phone_verified: false };
        expect(await mirrored(sub)).toEqual({ ...owed, email_verified: false });
        await h.app.get(ReconcileService).sweep();
        expect(await mirrored(sub)).toEqual({ ...owed, email_verified: false });

        vi.restoreAllMocks();
        const next = await submitted(by, email, FAKE_VALID_CODE);
        expect(next.statusCode, next.body).toBe(200);
        expect(idp.signInMethods(sub)).toEqual(["password"]);
        expect(await passwordWorks(email)).toBe(false);
        expect(await mirrored(sub)).toEqual({ ...owed, email_verified: true });
      },
    );

    it.each(["code", "reset"] as const)(
      "EARS-41: when the row is confirmed and the IdP holds another, unconfirmed address, a refused %s shall leave the row unconfirmed with its phone, and change nothing at the IdP",
      async (by) => {
        const { email, sub, phone } = await readdressed(`refused-${by}`);
        const res = await submitted(by, email, "000000");
        expect(res.statusCode).toBe(by === "code" ? 401 : 400);
        expect(await mirrored(sub)).toEqual({
          phone,
          phone_verified: true,
          email_verified: false,
        });
        expect(idp.signInMethods(sub)).toEqual(["password", `phone:${phone}`]);
        // With the proof of the password both stay.
        expect((await byPasswordAndCode(email)).statusCode).toBe(200);
        expect(await mirrored(sub)).toEqual({
          phone,
          phone_verified: true,
          email_verified: true,
        });
        expect(await passwordWorks(email)).toBe(true);
      },
    );

    it.each(["code", "reset"] as const)(
      "EARS-41: when a confirmed row cannot be written before a first confirmation by %s, the system shall answer unavailable and leave the code unused",
      async (by) => {
        const { email, sub, phone } = await readdressed(`unwritten-${by}`);
        vi.spyOn(
          h.app.get(UserMirrorService),
          "withdrawEmailConfirmation",
        ).mockRejectedValue(new Error("connection lost"));
        expectUnavailable(await submitted(by, email, FAKE_VALID_CODE));
        expect(await idp.getUser(sub)).toMatchObject({ emailVerified: false });
        expect(idp.signInMethods(sub)).toEqual(["password", `phone:${phone}`]);
        expect((await mirrored(sub)).email_verified).toBe(true);
      },
    );

    it.each(["code", "reset"] as const)(
      "EARS-41: when the IdP holds the e-mail confirmed, a refused %s shall leave the row as it is",
      async (by) => {
        const email = await h.account(`untouched-${by}`);
        emails.push(email);
        const row = () =>
          pool.query("select * from users where email = $1", [email]);
        const before = (await row()).rows;
        expect((await submitted(by, email, "000000")).statusCode).toBe(
          by === "code" ? 401 : 400,
        );
        expect((await row()).rows).toEqual(before);
      },
    );

    it("EARS-41: when another browser finishes the confirmation while a code is being submitted, the finished confirmation shall stay", async () => {
      const { email, sub, phone } = await readdressed("raced");
      const mirror = h.app.get(UserMirrorService);
      const read = mirror.listIdentities.bind(mirror);
      let release!: () => void;
      const held = new Promise<void>((resolve) => (release = resolve));
      let arrived!: () => void;
      const reached = new Promise<void>((resolve) => (arrived = resolve));
      // The late step has read the row confirmed, and waits.
      vi.spyOn(mirror, "listIdentities").mockImplementationOnce(
        async (subs) => {
          const rows = await read(subs);
          arrived();
          await held;
          return rows;
        },
      );
      const late = submitted("code", email, "000000");
      await reached;
      expect((await byPasswordAndCode(email)).statusCode).toBe(200);
      release();
      expect((await late).statusCode).toBe(401);
      expect(await mirrored(sub)).toEqual({
        phone,
        phone_verified: true,
        email_verified: true,
      });
    });

    it.each(["confirming", "finishing"] as const)(
      "EARS-41: when the registration step proves the current password and submits one with the code, a replacement that fails while %s the e-mail shall answer unavailable, and the next code shall set the submitted password",
      async (when) => {
        const email = `first-warm-${when}-${Date.now()}@ds.test`;
        emails.push(email);
        const jar = new Jar();
        const form = await openHostForm(h.app, jar);
        expect(
          (
            await postHostForm(h.app, jar, "register", {
              email,
              password: PASSWORD,
              consent: CONSENT,
              ...form,
            })
          ).statusCode,
        ).toBe(200);
        const { rows } = await pool.query<{ zitadel_sub: string }>(
          "select zitadel_sub from users where email = $1",
          [email],
        );
        const sub = rows[0]!.zitadel_sub;
        subs.push(sub);
        const phone = await withPhone(sub);
        const verify = async () => {
          await idp.requestEmailLoginCode(email);
          return postHostForm(h.app, jar, "verify", {
            email,
            code: FAKE_VALID_CODE,
            registration: { password: NEW_PASSWORD, consent: CONSENT },
            ...form,
          });
        };
        if (when === "finishing") idp.setIdentity(sub, { emailVerified: true });
        vi.spyOn(idp, "replacePassword").mockResolvedValue("failed");
        expectUnavailable(await verify());
        expect((await mirrored(sub)).email_verified).toBe(false);

        vi.restoreAllMocks();
        const next = await verify();
        expect(next.statusCode, next.body).toBe(200);
        expect(await mirrored(sub)).toEqual({
          phone,
          phone_verified: true,
          email_verified: true,
        });
        expect(await passwordWorks(email)).toBe(false);
        expect(await passwordWorks(email, NEW_PASSWORD)).toBe(true);
      },
    );

    /** Hold the next call of `method` until `release`; `reached` tells it came. */
    function holdOnce(target: object, method: string) {
      let release!: () => void;
      const held = new Promise<void>((resolve) => (release = resolve));
      let arrived!: () => void;
      const reached = new Promise<void>((resolve) => (arrived = resolve));
      const call = (
        target as Record<string, (...args: unknown[]) => Promise<unknown>>
      )[method]!.bind(target);
      vi.spyOn(target as Record<string, typeof call>, method)
        // One held call; the later ones go straight through.
        .mockImplementationOnce(async (...args) => {
          arrived();
          await held;
          return call(...args);
        });
      return { reached, release };
    }

    it.each([
      ["code", "after"],
      ["code", "during"],
      ["reset", "after"],
      ["reset", "during"],
    ] as const)(
      "EARS-12/41: when a password was checked before the e-mail is confirmed by %s and its step goes on %s that confirmation, it shall open no session and the confirming session shall stay",
      async (by, when) => {
        const { email, sub } = await unconfirmed(`${when}-${by}`);
        // The password is accepted; the state of the account is not read yet.
        const step = holdOnce(idp, "getUserOrThrow");
        const other = new Jar();
        const late = hostLogin(
          h.app,
          other,
          email,
          { password: PASSWORD },
          { device: AWAY },
        );
        await step.reached;

        const jar = new Jar();
        const form = await openHostForm(h.app, jar);
        if (by === "reset") await idp.requestPasswordReset(email);
        const recording =
          when === "during"
            ? holdOnce(h.app.get(UserMirrorService), "markEmailVerified")
            : null;
        const own =
          by === "code"
            ? postHostForm(h.app, jar, "login/otp", {
                identifier: email,
                code: FAKE_VALID_CODE,
                channel: "email",
                ...form,
              })
            : postHostForm(h.app, jar, "password/reset/complete", {
                identifier: email,
                code: FAKE_VALID_CODE,
                newPassword: NEW_PASSWORD,
                ...form,
              });
        await (recording ? recording.reached : own);
        step.release();
        const answer = await late;
        if (when === "after") expect(answer.statusCode, answer.body).toBe(401);
        else
          expect(answer.json(), answer.body).toEqual({
            status: "otp_sent",
            identifier: email,
          });
        expect(other.values.has(RECORD_COOKIE_NAME)).toBe(false);

        recording?.release();
        const done = await own;
        expect(done.statusCode, done.body).toBe(200);
        expect((await mirrored(sub)).email_verified).toBe(true);
        expect(await passwordWorks(email)).toBe(false);
        // The confirming browser is signed in still.
        expect((await reopen(jar)).action).toBe("redirect");
      },
    );

    /** The host's answer to a new auth request in `jar`. */
    async function reopen(jar: Jar): Promise<{ action: string }> {
      const id = h.hostIdp.seedAuthRequest({ clientId: ACADEMY });
      const res = await h.app.inject({
        method: "GET",
        url: `/v1/sign-in-host/entry?authRequest=${id}`,
        headers: { ...DEVICE, cookie: jar.header() },
      });
      return res.json();
    }

    it("EARS-64: when the confirmation of the account is not finished, a live record shall get the form, and answer again once it is", async () => {
      const email = await h.account("record");
      emails.push(email);
      const jar = new Jar();
      expect(
        (await hostLogin(h.app, jar, email, { password: PASSWORD })).json(),
      ).toMatchObject({ status: "redirect" });
      const confirmed = (value: boolean) =>
        pool.query("update users set email_verified = $2 where email = $1", [
          email,
          value,
        ]);
      expect((await reopen(jar)).action).toBe("redirect");
      await confirmed(false);
      expect((await reopen(jar)).action).toBe("render");
      await confirmed(true);
      expect((await reopen(jar)).action).toBe("redirect");
    });

    it("EARS-5: when the IdP cannot say whether the e-mail is confirmed, the system shall answer unavailable, send nothing and end the checked session", async () => {
      const { email } = await unconfirmed("unread");
      const ended = vi.spyOn(idp, "terminateSession");
      const sent = vi.spyOn(idp, "requestEmailLoginCode");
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
          const sent = vi.spyOn(low.idp, "requestEmailLoginCode");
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
