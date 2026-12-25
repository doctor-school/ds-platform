import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ZitadelIdpClient,
  type FetchLike,
} from "../../src/auth/idp/zitadel.idp.js";
import {
  codeLifetimeLine,
  VERIFY_EMAIL_CODE_LIFETIME_SECONDS,
} from "../../src/mailer/code-emails.js";
import { SmtpMailer } from "../../src/mailer/smtp-mailer.js";
import { NOTIFICATION_SUBJECTS } from "../support/notification-subjects.js";
import { firstPasswordLogin } from "../support/zitadel-projection.js";

/**
 * EARS-3/29 real-adapter integration spec (design §4/§14 — the email-verification
 * send + verify round-trip): `requestEmailVerification` → `verifyEmail`
 * against a **running** Zitadel v4, with the delivered mail fetched from the
 * dev-stand Mailpit catch-all.
 *
 * #910/#1045 (EARS-29, supersedes the #869/#904 Zitadel-side send): the send is
 * `POST /v2/users/{id}/email/resend` with the **`returnCode`** oneof — Zitadel
 * generates/stores/expires/verifies the code but SENDS NOTHING; the adapter
 * hands the returned code to the BFF mailer, which composes the §13.3 branded,
 * Russian, code-only, **fully link-free** artifact and dispatches it over SMTP
 * (→ Mailpit here). The verify stays `POST /v2/users/{id}/email/verify`
 * (Zitadel-native, #148). The subject leads with the code (`482916 — код
 * подтверждения Doctor.School`, < 50 chars), the body shows the code as ONE
 * unbroken token with an explicit 1-hour expiry line and an ignore-if-not-you
 * line, and the mail carries **zero links of any kind** — no hosted-login-v2
 * URL, no portal navigation aid, nothing a mail scanner's GET prefetch
 * (mail.ru `checklink`) can consume, by construction. This spec asserts the
 * rendered artifact facts explicitly, then proves the manual journey: the code
 * a human would read from the mail round-trips through `verifyEmail`.
 *
 * Gated on the live-IdP env (`IDP_ISSUER` + `IDP_SERVICE_TOKEN`), mirroring the
 * #145 `zitadel-create-user` pattern — it SKIPS in the shared CI job (which sets
 * only `DATABASE_URL`; `IDP_ISSUER` is not in turbo `passThroughEnv`) and runs
 * only against a dev-stand whose Mailpit SMTP endpoint is reachable via
 * `MAILER_SMTP_HOST`/`MAILER_SMTP_PORT` (the BFF mailer is the sender now — the
 * Zitadel `verifyemail` message-text override is retired, #1045).
 *
 * Per the e2e convention this spec deletes its own users by email on teardown
 * (FakeIdpClient's deterministic fake-sub collides on `users.zitadel_sub`
 * otherwise).
 */
const LIVE_IDP = !!process.env.IDP_ISSUER && !!process.env.IDP_SERVICE_TOKEN;

/** Mailpit REST base — the dev-stand catch-all UI/API (recipe default :8025). */
const MAILPIT_BASE = (
  process.env.MAILPIT_URL ?? "http://truenas.local:8025"
).replace(/\/$/, "");

/**
 * Mints a password that satisfies the `@ds/schemas` creation baseline
 * (`NewPassword`: ≥8 + upper + lower + digit + symbol) — which since #147 mirrors
 * the live Zitadel default complexity policy, so the same fixture clears both the
 * BFF contract and the IdP (Zitadel remains the authority and may be stricter).
 */
function livePassword(): string {
  return `Int-${Date.now()}-aA1!`;
}

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/** The delivered-mail slice the #869 artifact assertions need. */
interface VerificationMail {
  Subject: string;
  Text: string;
  HTML: string;
}

/**
 * Poll Mailpit for the verification mail to `email` delivered AFTER `afterIso`
 * and return the FULL message (subject + both bodies) — the #869 assertions
 * target the rendered artifact, not just the extracted code. Selected by the
 * stable branded-subject tail (`NOTIFICATION_SUBJECTS.verifyEmail` — the subject
 * LEADS with the dynamic code, so equality can never match). Polled (not a fixed
 * sleep) because SMTP delivery is async after the 2xx send. The `afterIso`
 * filter is essential: `createUser` ALSO fires an initial verification email,
 * and the `resend` invalidates that earlier code — so we must skip the
 * create-email and only accept the resend mail (otherwise we would read a stale,
 * already-superseded code and `verifyEmail` would 4xx).
 */
async function fetchVerificationMail(
  email: string,
  afterIso: string,
  subjectTail: string = NOTIFICATION_SUBJECTS.verifyEmail,
): Promise<VerificationMail | null> {
  const after = Date.parse(afterIso);
  for (let attempt = 0; attempt < 30; attempt++) {
    const res = await fetch(
      `${MAILPIT_BASE}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`,
    );
    if (res.ok) {
      const data = (await res.json()) as {
        messages?: Array<{ ID?: string; Created?: string; Subject?: string }>;
      };
      // Messages come newest-first; take the first one created after the resend.
      const hit = (data.messages ?? []).find(
        (m) =>
          m.Created &&
          Date.parse(m.Created) >= after &&
          (m.Subject ?? "").includes(subjectTail),
      );
      if (hit?.ID) {
        const msgRes = await fetch(`${MAILPIT_BASE}/api/v1/message/${hit.ID}`);
        if (msgRes.ok) {
          const msg = (await msgRes.json()) as Partial<VerificationMail>;
          return {
            Subject: msg.Subject ?? "",
            Text: msg.Text ?? "",
            HTML: msg.HTML ?? "",
          };
        }
      }
    }
    await sleep(500);
  }
  return null;
}

describe.skipIf(!LIVE_IDP)("Zitadel email verification (integration)", () => {
  let client: ZitadelIdpClient;
  let mailer: SmtpMailer;
  const createdEmails: string[] = [];

  const newEmail = (): string => {
    const email = `int-148-${Date.now()}-${Math.random()
      .toString(36)
      .slice(2, 8)}@ds.test`;
    createdEmails.push(email);
    return email;
  };

  beforeAll(() => {
    // #910/#1045 (EARS-29): the adapter hands the returnCode-obtained code to
    // the BFF mailer — wire a REAL SmtpMailer at the dev-stand Mailpit
    // intercept (the same `MAILER_SMTP_*` source IdpModule reads), so the
    // delivered artifact this spec asserts is the production composition path.
    const mailpitHost =
      process.env.MAILER_SMTP_HOST ?? new URL(MAILPIT_BASE).hostname;
    const mailpitPort = Number.parseInt(
      process.env.MAILER_SMTP_PORT ?? "1025",
      10,
    );
    mailer = new SmtpMailer({
      intercept: {
        host: mailpitHost,
        port: Number.isFinite(mailpitPort) ? mailpitPort : 1025,
        from: process.env.MAILER_SMTP_FROM ?? "noreply@doctor.school",
      },
      real: undefined,
      isEnabled: () => false,
    });
    client = new ZitadelIdpClient({
      baseUrl: process.env.IDP_ISSUER!,
      serviceToken: process.env.IDP_SERVICE_TOKEN!,
      mailer,
    });
  });

  afterAll(async () => {
    // Clean up live test users by email (e2e convention) so reruns and the
    // FakeIdpClient-backed suites do not collide on the mirror's zitadel_sub.
    const base = process.env.IDP_ISSUER!.replace(/\/$/, "");
    const headers = {
      authorization: `Bearer ${process.env.IDP_SERVICE_TOKEN!}`,
      "content-type": "application/json",
    };
    for (const email of createdEmails) {
      try {
        const search = await fetch(`${base}/v2/users`, {
          method: "POST",
          headers,
          body: JSON.stringify({
            queries: [{ emailQuery: { emailAddress: email } }],
          }),
        });
        if (!search.ok) continue;
        const data = (await search.json()) as {
          result?: Array<{ userId?: string }>;
        };
        const userId = data.result?.[0]?.userId;
        if (userId) {
          await fetch(`${base}/v2/users/${userId}`, {
            method: "DELETE",
            headers,
          });
        }
      } catch {
        // Best-effort; the reconciliation sweep tolerates leftover users.
      }
    }
  });

  it("003 EARS-3: the delivered mail is the code-only branded RU artifact, and its code verifies (#148/#869)", async () => {
    const email = newEmail();
    const created = await client.createUser({
      email,
      password: livePassword(),
    });
    expect(created.alreadyExisted).toBe(false);
    expect(created.sub).toBeTruthy();

    // Zitadel auto-runs an initial verification code-gen on human-user creation
    // (with a password set), and that generation FINALIZES a couple of seconds
    // later — server-side, asynchronously. A `resend` fired before it settles is
    // overwritten by the late create code, so the freshly-mailed resend code then
    // 4xxs on verify (proven live on the dev-stand). Let the create-side gen
    // settle before the resend so the resend is the authoritative, last code.
    await sleep(3000);

    // The full round-trip is wrapped in a short retry as a belt-and-braces guard
    // against the residual settle race; in steady state the first attempt passes.
    // Each attempt marks a cutoff so we read THAT attempt's mail, never a stale
    // earlier one (`createUser`'s own mail, or a prior attempt's).
    let verified = false;
    for (let attempt = 0; attempt < 3 && !verified; attempt++) {
      const sentAt = new Date().toISOString();
      // The #148 fix: this hop 404'd before (wrong path `/email/_send_code`).
      // #910: the registrant's email rides the call — the BFF mailer needs the
      // delivery destination (exactly what the EARS-1 cascade passes).
      await expect(
        client.requestEmailVerification(created.sub, email),
      ).resolves.toBeUndefined();

      const mail = await fetchVerificationMail(email, sentAt);
      expect(
        mail,
        "verification mail should be delivered to Mailpit",
      ).toBeTruthy();

      // ── #869 rendered-artifact facts (owner Stage-A verdict + Issue AC) ────
      // Subject: leads with the six-digit code, branded tail, < 50 chars.
      expect(mail!.Subject).toMatch(
        /^[0-9]{6} — код подтверждения Doctor\.School$/,
      );
      expect(mail!.Subject.length).toBeLessThan(50);
      const code = mail!.Subject.slice(0, 6);

      // Body: the same code as ONE unbroken token (Stage-B verdict — no triad
      // grouping, so what the user sees is exactly what they type).
      expect(mail!.HTML).toContain(`<strong>${code}</strong>`);
      expect(mail!.Text).toContain(code);
      // The retired «без пробела» qualifier must be gone with the grouping.
      expect(mail!.Text).not.toContain("без пробела");
      expect(mail!.HTML).not.toContain("без пробела");
      // Explicit expiry line, rendered from the constant the deploy pins the
      // stage/prod VERIFY_EMAIL_CODE generator to (#2814). This test IdP runs a
      // shortened lifetime (#2764), so only the copy is asserted here.
      expect(mail!.Text).toContain(
        codeLifetimeLine(VERIFY_EMAIL_CODE_LIFETIME_SECONDS),
      );
      // Explicit "if you didn't register, ignore this email" line.
      expect(mail!.Text).toContain("проигнорируйте это письмо");

      // #910: the mail is FULLY LINK-FREE — zero `<a>` elements and zero URLs
      // (stronger than the former bare-link contract): nothing a mail
      // scanner's GET prefetch can consume, by construction. The hosted
      // login-v2 dead end (#869) is asserted gone a fortiori.
      expect(mail!.HTML.toLowerCase()).not.toMatch(/<a[\s>]/);
      expect(mail!.HTML).not.toMatch(/https?:\/\//);
      expect(mail!.Text).not.toMatch(/https?:\/\//);
      expect(mail!.HTML).not.toContain("/ui/v2");

      // ── the manual journey: the code a human reads from the mail verifies ──
      // (also proves the corrected `/email/verify` path, #148)
      verified = await client.verifyEmail(created.sub, code);
      if (!verified) await sleep(2000);
    }
    expect(verified).toBe(true);
    // Async SMTP delivery + the create/resend settle + retry run past vitest's 5s
    // default; this is a live cross-service round-trip, not a unit test.
  }, 45_000);

  it("003 EARS-41: the verification code mailed on a sign-in request verifies the address, invalidates the pre-verification password and signs in", async () => {
    const email = newEmail();
    const password = livePassword();
    const created = await client.createUser({ email, password });
    expect(created.alreadyExisted).toBe(false);
    // The password signs in before the code, so the refusal asserted at the end
    // is the password's removal, not a login name the IdP does not know yet.
    const before = await firstPasswordLogin(client, email, password);
    expect(before.sub).toBe(created.sub);
    // Let the create-side code generation settle (see EARS-3 above).
    await sleep(3000);

    let result: Awaited<ReturnType<typeof client.submitEmailCode>> = null;
    for (let attempt = 0; attempt < 3 && !result; attempt++) {
      const sentAt = new Date().toISOString();
      await expect(client.requestEmailLoginCode(email)).resolves.toBe(
        "verification",
      );
      // EARS-34: the verification code travels in the sign-in mail.
      const mail = await fetchVerificationMail(
        email,
        sentAt,
        NOTIFICATION_SUBJECTS.verifyEmailOtp,
      );
      expect(mail, "sign-in mail should be delivered to Mailpit").toBeTruthy();
      expect(mail!.Text).toContain("Код действует 1 час");
      const code = mail!.Subject.slice(0, 6);
      result = await client.submitEmailCode(email, code, () =>
        Promise.resolve(true),
      );
      if (!result) await sleep(2000);
    }

    expect(result).toMatchObject({ sub: created.sub, verifiedNow: true });
    expect(result!.session?.sessionToken).toBeTruthy();
    expect((await client.getUser(created.sub))?.emailVerified).toBe(true);
    // No pre-verification password survives the first accepted code.
    await expect(client.passwordLogin(email, password)).resolves.toEqual({
      outcome: "rejected",
    });
  }, 75_000);

  it("003 EARS-41: the code check reads a mirror-registered subject by id, never through the lagging user search (#3525)", async () => {
    const email = newEmail();
    const created = await client.createUser({
      email,
      password: livePassword(),
    });
    expect(created.alreadyExisted).toBe(false);
    // Let the create-side code generation settle (see EARS-3 above).
    await sleep(3000);

    // The registration mirror row names the subject (the directory port the
    // module binds to the `users` mirror); every hop is recorded so the test
    // proves the live `GET /v2/users/{id}` shape carries the subject.
    const hops: string[] = [];
    const recording: FetchLike = (url, init) => {
      hops.push(`${init.method} ${new URL(url).pathname}`);
      return fetch(url, init);
    };
    const mirrored = new ZitadelIdpClient({
      baseUrl: process.env.IDP_ISSUER!,
      serviceToken: process.env.IDP_SERVICE_TOKEN!,
      mailer,
      fetchImpl: recording,
      registeredEmails: {
        subjectFor: (address) =>
          Promise.resolve(address.toLowerCase() === email ? created.sub : null),
      },
    });

    let result: Awaited<ReturnType<typeof mirrored.submitEmailCode>> = null;
    for (let attempt = 0; attempt < 3 && !result; attempt++) {
      const sentAt = new Date().toISOString();
      // The sign-in request resolves its subject through the same mirror path.
      hops.length = 0;
      await expect(mirrored.requestEmailLoginCode(email)).resolves.toBe(
        "verification",
      );
      expect(hops[0]).toBe(`GET /v2/users/${created.sub}`);
      expect(hops).not.toContain("POST /v2/users");
      const mail = await fetchVerificationMail(
        email,
        sentAt,
        NOTIFICATION_SUBJECTS.verifyEmailOtp,
      );
      expect(mail, "sign-in mail should be delivered").toBeTruthy();
      hops.length = 0;
      result = await mirrored.submitEmailCode(
        email.toUpperCase(),
        mail!.Subject.slice(0, 6),
        () => Promise.resolve(true),
        { password: livePassword() },
      );
      if (!result) await sleep(2000);
    }

    expect(result).toMatchObject({ sub: created.sub, verifiedNow: true });
    expect(result!.session?.sessionToken).toBeTruthy();
    expect(hops[0]).toBe(`GET /v2/users/${created.sub}`);
    expect(hops).not.toContain("POST /v2/users");
  }, 60_000);
});
