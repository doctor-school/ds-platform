import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { deleteUserFixture } from "../setup/fixture-cleanup.js";
import {
  hostLogin,
  Jar,
  lastHostSession,
  openHostForm,
  postHostForm,
  storefrontSession,
} from "../setup/storefront-harness.js";
import {
  DEVICE,
  LIVE_PHONE,
  SMS_LOGIN_EVENT,
  expectNoNewSms,
  freshPhone,
  liveHarness,
  mailBody,
  mailsTo,
  sinkMessages,
  smsCount,
  type LiveHarness,
} from "../support/live-phone.js";

// 003 EARS-5/35/41/58 against the dev-stand Zitadel: which sign-in methods an
// account holds after the first confirmation of its e-mail, as the IdP itself
// lists them. The fake-bound twin: `first-email-confirmation.e2e-spec.ts`.
const PASSWORD = "Aa1!first-password-x";
const NEW_PASSWORD = "Aa1!second-password-y";
const CONSENT = [{ purpose: "tos", version: "2026-01" }];
const PASSWORD_METHOD = "AUTHENTICATION_METHOD_TYPE_PASSWORD";
const SMS_METHOD = "AUTHENTICATION_METHOD_TYPE_OTP_SMS";
/** The confirmed mailbox itself: listed once somebody signed in by its code. */
const EMAIL_METHOD = "AUTHENTICATION_METHOD_TYPE_OTP_EMAIL";

describe.skipIf(!LIVE_PHONE)(
  "003 the first confirmation of an e-mail (live e2e)",
  () => {
    let h: LiveHarness;
    const created: { email: string; sub: string }[] = [];

    beforeAll(async () => {
      h = await liveHarness();
    }, 120_000);
    afterAll(async () => {
      for (const { email, sub } of created) {
        await deleteUserFixture(h.pool, "email", email);
        await h.idp.deleteUser(sub);
      }
      await h?.close();
    }, 60_000);

    /** One management call; the stand's answer as JSON. */
    async function zitadel(
      method: string,
      path: string,
      body?: unknown,
    ): Promise<{ status: number; json: Record<string, unknown> }> {
      const res = await fetch(
        `${process.env.IDP_ISSUER!.replace(/\/$/, "")}/v2/users/${path}`,
        {
          method,
          headers: {
            authorization: `Bearer ${process.env.IDP_SERVICE_TOKEN!}`,
            "content-type": "application/json",
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
        },
      );
      return {
        status: res.status,
        json: (await res.json()) as Record<string, unknown>,
      };
    }

    /** Everything the account can sign in with, as the IdP lists it. */
    async function signInMethods(sub: string) {
      const { json } = await zitadel("GET", `${sub}/authentication_methods`);
      const user = await h.idp.getUserOrThrow(sub);
      return {
        methods: ((json.authMethodTypes as string[] | undefined) ?? []).sort(),
        phone: user?.phone ?? null,
      };
    }

    /** The list is a projection: it follows a write within moments. */
    const expectMethods = (
      sub: string,
      expected: { methods: string[]; phone: string | null },
    ) =>
      expect
        .poll(() => signInMethods(sub), { timeout: 15_000, interval: 300 })
        .toEqual(expected);

    /** An account left before its code, holding a confirmed sign-in phone. */
    async function unconfirmedWithPhone(tag: string) {
      const email = `first-live-${tag}-${Date.now()}@ds.test`;
      const jar = new Jar();
      const form = await openHostForm(h.app, jar, { device: DEVICE });
      const res = await postHostForm(
        h.app,
        jar,
        "register",
        { email, password: PASSWORD, consent: CONSENT, ...form },
        DEVICE,
      );
      expect(res.statusCode, res.body).toBe(200);
      const { rows } = await h.pool.query<{ zitadel_sub: string }>(
        "select zitadel_sub from users where email = $1",
        [email],
      );
      const sub = rows[0]!.zitadel_sub;
      created.push({ email, sub });

      const phone = freshPhone();
      const set = await zitadel("POST", `${sub}/phone`, {
        phone,
        isVerified: true,
      });
      expect(set.status, JSON.stringify(set.json)).toBeLessThan(300);
      const factor = await zitadel("POST", `${sub}/otp_sms`, {});
      expect(factor.status, JSON.stringify(factor.json)).toBeLessThan(300);
      await h.pool.query(
        "update users set phone = $2, phone_verified = true where zitadel_sub = $1",
        [sub, phone],
      );
      await expectMethods(sub, {
        methods: [SMS_METHOD, PASSWORD_METHOD].sort(),
        phone,
      });
      return { email, sub, phone };
    }

    /** The code of the first mail to `email` that `send` causes. */
    async function mailedCode(
      email: string,
      send: () => Promise<unknown>,
    ): Promise<string> {
      const seen = new Set((await mailsTo(email, "")).map((m) => m.ID));
      await send();
      for (let i = 0; i < 40; i++) {
        for (const { ID } of await mailsTo(email, "")) {
          if (seen.has(ID)) continue;
          const code = (await mailBody(ID)).Text.match(/\b(\d{6})\b/)?.[1];
          if (code) return code;
        }
        await new Promise((r) => setTimeout(r, 300));
      }
      throw new Error("no mail with a code reached Mailpit");
    }

    const login = (
      identifier: string,
      credential: Parameters<typeof hostLogin>[3],
    ) =>
      hostLogin(h.app, new Jar(), identifier, credential, { device: DEVICE });

    const requestCode = (identifier: string, channel: "email" | "sms") =>
      h.app.inject({
        method: "POST",
        url: "/v1/auth/login/otp/request",
        headers: DEVICE,
        payload: { identifier, channel },
      });

    /** The phone signs nobody in: no password, and no SMS code is sent. */
    async function expectPhoneIsNobodys(phone: string) {
      expect((await login(phone, { password: PASSWORD })).statusCode).toBe(401);
      const before = await smsCount(phone);
      expect((await requestCode(phone, "sms")).statusCode).toBe(200);
      await expectNoNewSms(phone, before);
    }

    const mirrored = async (sub: string) =>
      (
        await h.pool.query(
          "select phone, phone_verified, email_verified from users where zitadel_sub = $1",
          [sub],
        )
      ).rows[0];

    it("EARS-41: by an e-mail code without the current password, the account keeps no sign-in method set before it", async () => {
      const { email, sub, phone } = await unconfirmedWithPhone("code");
      await expectPhoneIsNobodys(phone);

      // Wait for the mail of this step: only the later code is a live one.
      await mailedCode(email, async () => {
        const step = await login(email, { password: PASSWORD });
        expect(step.statusCode, step.body).toBe(200);
        expect(step.json()).toEqual({ status: "otp_sent", identifier: email });
      });

      // Another browser, which proved no password.
      const code = await mailedCode(email, () => requestCode(email, "email"));
      const res = await login(email, { code });
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json()).toMatchObject({ status: "redirect" });
      expect(lastHostSession(h.app).sub).toBe(sub);

      // The password left is one nobody holds.
      await expectMethods(sub, {
        methods: [EMAIL_METHOD, PASSWORD_METHOD].sort(),
        phone: null,
      });
      expect((await login(email, { password: PASSWORD })).statusCode).toBe(401);
      expect(await mirrored(sub)).toEqual({
        phone: null,
        phone_verified: false,
        email_verified: true,
      });
      await expectPhoneIsNobodys(phone);
      // Nothing left to remove is a success.
      await expect(h.idp.removePhone(sub)).resolves.toBeUndefined();
    }, 120_000);

    it("EARS-35: by a completed reset, the account keeps the new password only", async () => {
      const { email, sub, phone } = await unconfirmedWithPhone("reset");
      const code = await mailedCode(email, () =>
        h.app.inject({
          method: "POST",
          url: "/v1/auth/password/reset",
          headers: DEVICE,
          payload: { identifier: email },
        }),
      );
      const jar = new Jar();
      const form = await openHostForm(h.app, jar, { device: DEVICE });
      const res = await postHostForm(
        h.app,
        jar,
        "password/reset/complete",
        { identifier: email, code, newPassword: NEW_PASSWORD, ...form },
        DEVICE,
      );
      expect(res.statusCode, res.body).toBe(200);

      await expectMethods(sub, { methods: [PASSWORD_METHOD], phone: null });
      expect((await login(email, { password: PASSWORD })).statusCode).toBe(401);
      const next = await login(email, { password: NEW_PASSWORD });
      expect(next.json(), next.body).toMatchObject({ status: "redirect" });
      expect(await mirrored(sub)).toEqual({
        phone: null,
        phone_verified: false,
        email_verified: true,
      });
      await expectPhoneIsNobodys(phone);
    }, 120_000);

    it("EARS-5/39/41: by the code step after the correct password, the account keeps the password and the phone, and both sign in", async () => {
      const { email, sub, phone } = await unconfirmedWithPhone("proven");
      const jar = new Jar();
      const form = await openHostForm(h.app, jar, { device: DEVICE });
      const code = await mailedCode(email, async () => {
        const step = await postHostForm(
          h.app,
          jar,
          "login",
          { identifier: email, password: PASSWORD, ...form },
          DEVICE,
        );
        expect(step.json(), step.body).toMatchObject({ status: "otp_sent" });
      });
      const submit = (value: string) =>
        postHostForm(
          h.app,
          jar,
          "login/otp",
          { identifier: email, code: value, channel: "email", ...form },
          DEVICE,
        );
      const wrong = code === "000000" ? "111111" : "000000";
      expect((await submit(wrong)).statusCode).toBe(401);
      const done = await submit(code);
      expect(done.statusCode, done.body).toBe(200);
      expect(done.json()).toMatchObject({ status: "redirect" });

      await expectMethods(sub, {
        methods: [EMAIL_METHOD, SMS_METHOD, PASSWORD_METHOD].sort(),
        phone,
      });
      expect(await mirrored(sub)).toEqual({
        phone,
        phone_verified: true,
        email_verified: true,
      });
      for (const identifier of [email, phone]) {
        const res = await login(identifier, { password: PASSWORD });
        expect(res.json(), res.body).toMatchObject({ status: "redirect" });
      }

      expect((await requestCode(phone, "sms")).statusCode).toBe(200);
      const smsCode = async () => {
        const [hit] = await sinkMessages(
          phone,
          new Date(0).toISOString(),
          SMS_LOGIN_EVENT,
        );
        return (
          hit?.json?.args?.code ?? hit?.body?.match(/\b(\d{6})\b/)?.[1] ?? null
        );
      };
      await expect.poll(smsCode, { timeout: 15_000 }).toBeTruthy();
      const bySms = await login(phone, {
        code: String(await smsCode()),
        channel: "sms",
      });
      expect(bySms.json(), bySms.body).toMatchObject({ status: "redirect" });
      expect(lastHostSession(h.app).sub).toBe(sub);
    }, 120_000);

    it("EARS-41: when only the IdP holds the e-mail confirmed, a code without the current password replaces the password, and the session of that code still becomes a storefront session", async () => {
      const { email, sub, phone } = await unconfirmedWithPhone("half");
      expect(await h.idp.markEmailVerified(sub)).toBe(true);

      const code = await mailedCode(email, () => requestCode(email, "email"));
      const res = await login(email, { code });
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json()).toMatchObject({ status: "redirect" });
      const session = lastHostSession(h.app);
      expect(session.sub).toBe(sub);
      await expect(
        storefrontSession(h.app, session, "academy", DEVICE),
      ).resolves.toEqual(expect.any(String));

      await expectMethods(sub, {
        methods: [EMAIL_METHOD, PASSWORD_METHOD].sort(),
        phone: null,
      });
      expect((await login(email, { password: PASSWORD })).statusCode).toBe(401);
      expect(await mirrored(sub)).toEqual({
        phone: null,
        phone_verified: false,
        email_verified: true,
      });
      await expectPhoneIsNobodys(phone);
    }, 120_000);

    it("EARS-41: when an account has no row before its first confirmation, the code after the correct password writes one and keeps the password and the phone", async () => {
      const { email, sub, phone } = await unconfirmedWithPhone("rowless");
      await deleteUserFixture(h.pool, "email", email);
      const jar = new Jar();
      const form = await openHostForm(h.app, jar, { device: DEVICE });
      const code = await mailedCode(email, async () => {
        const step = await postHostForm(
          h.app,
          jar,
          "login",
          { identifier: email, password: PASSWORD, ...form },
          DEVICE,
        );
        expect(step.json(), step.body).toMatchObject({ status: "otp_sent" });
      });
      const done = await postHostForm(
        h.app,
        jar,
        "login/otp",
        { identifier: email, code, channel: "email", ...form },
        DEVICE,
      );
      expect(done.statusCode, done.body).toBe(200);
      await expectMethods(sub, {
        methods: [EMAIL_METHOD, SMS_METHOD, PASSWORD_METHOD].sort(),
        phone,
      });
      expect(await mirrored(sub)).toEqual({
        phone,
        phone_verified: true,
        email_verified: true,
      });
      expect((await login(email, { password: PASSWORD })).json()).toMatchObject(
        { status: "redirect" },
      );
    }, 120_000);
  },
);
