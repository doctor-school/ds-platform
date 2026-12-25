import { randomUUID } from "node:crypto";
import type { Mailer, MailRecipient } from "../../mailer/mailer.types.js";
import { type MessageLog, recordMessage } from "../../mailer/message-log.js";
import type { SmsTemplate } from "../../mailer/message-templates.js";
import {
  IdpAmbiguousEmailError,
  IdpInvalidArgumentError,
  IdpUnavailableError,
  normalizeSignInIdentifier,
  type AdminAuthorityVerdict,
  type CreatedUser,
  type CreateUserInput,
  type BeforeFirstConfirmation,
  type EmailCodeRegistration,
  type EmailCodeSubmission,
  type EmailCodeTrigger,
  type EmailLoginOutcome,
  type IdpClient,
  type IdpProjectGrant,
  type IdpProjectGrantHolder,
  type IdpSession,
  type PasswordReplacement,
  type PasswordResetSubmission,
  type IdpTokens,
  type IdpUser,
  type IdpUserChange,
  type PasswordLoginResult,
  type RevalidateAdminAuthorityInput,
  type SmsSendOutcome,
  type TotpRegistration,
} from "./idp.types.js";
import {
  generateTotpSecret,
  totpProvisioningUri,
  verifyTotpCode,
} from "./totp.js";

/**
 * The one OTP code the fake treats as valid. Tests submit this for the happy
 * path and anything else for the invalid/expired path (EARS-3/4).
 */
export const FAKE_VALID_CODE = "424242";

/**
 * The issuer label the fake stamps into its `otpauth://` provisioning URIs — the
 * name an authenticator app files the factor under. A fixed literal, not an
 * origin: it labels the platform, not a deployment, so the AGENTS.md §9
 * no-hardcoded-endpoint rule does not apply (the real adapter takes Zitadel's).
 */
export const FAKE_TOTP_ISSUER = "Doctor.School";

interface FakeRecord {
  sub: string;
  email?: string | undefined;
  phone?: string | undefined;
  emailVerified: boolean;
  phoneVerified: boolean;
  /** #753: whether Zitadel reports the account active. A deactivated record stays enumerable (the sweep must see it as present-but-inactive). */
  active: boolean;
  /** The BFF forwards the password to the IdP at create; the fake keeps it so the password check (EARS-5) is exercised. Never stored by `apps/api` itself (design §2). */
  password?: string | undefined;
  /** 047 EARS-5: the profile display name the create carried, if any. */
  displayName?: string | undefined;
}

/**
 * In-memory {@link IdpClient} (design §2 boundary made testable).
 *
 * It models exactly the Zitadel behaviours the domain logic branches on —
 * duplicate-identifier detection (enumeration safety, EARS-16), OTP code
 * verification (EARS-3/4), and a user list for the reconciliation sweep
 * (EARS-19) — with no network. It is the default binding when no Zitadel
 * credential is configured (the dev-stand has an empty `IDP_CLIENT_SECRET`), so
 * the BFF boots and the F1 flows run end-to-end against a real Postgres without
 * a live IdP. The real {@link ZitadelIdpClient} is bound when credentials exist.
 */
export class FakeIdpClient implements IdpClient {
  /**
   * #910/#1045 (EARS-29): the BFF mailer the verify/reset send hops deliver
   * the (fake, {@link FAKE_VALID_CODE}) one-time code through — mirroring the
   * real adapter's `returnCode` → mailer hand-off so the e2e matrix proves
   * "exactly one BFF-composed code email per trigger" without a live Zitadel.
   * Optional for legacy direct construction (specs that assert only on domain
   * state): without a mailer the code paths behave as before (codes are armed
   * in-memory; nothing is "delivered").
   */
  constructor(
    private readonly mailer?: Mailer,
    private readonly messageLog?: MessageLog,
  ) {}

  private recipient(record: FakeRecord, identifier: string): MailRecipient {
    return {
      email: record.email ?? identifier,
      account: { idpSubject: record.sub },
    };
  }

  /** Parity with the real adapter: one `queued` row per SMS code asked for. */
  private logSmsRequested(sub: string, template: SmsTemplate): void {
    recordMessage(this.messageLog, {
      account: { idpSubject: sub },
      channel: "sms",
      template,
      status: "queued",
    });
  }

  private readonly byEmail = new Map<string, FakeRecord>();
  private readonly byPhone = new Map<string, FakeRecord>();
  private readonly bySub = new Map<string, FakeRecord>();
  /**
   * Checked sessions awaiting their OIDC exchange: `zitadelSessionId` → the sub
   * plus the `sessionToken` minted for that session. The fake plays the IdP's own
   * session store, so it records the token it minted and the exchange VALIDATES
   * the token presented on the {@link IdpSession} handle against it (#143) — the
   * fake is no more permissive than the real adapter, which fails closed on a
   * missing/wrong proof-of-check token.
   */
  private readonly sessions = new Map<
    string,
    { sub: string; sessionToken: string }
  >();
  /** Per-identifier failed-check tally — asserted by EARS-5 tests; it never locks (003 EARS-15). */
  private readonly failed = new Map<string, number>();
  /** Subs with a live reset code → the code that completes it (EARS-11/12). Models Zitadel's forgot-password code flow; single-use, cleared on completion. */
  private readonly resetCodes = new Map<string, string>();
  /**
   * #157: project roles actually granted per `sub`, recorded by
   * {@link grantProjectRole}. The token/refresh claims surface ONLY these roles
   * (empty if never granted) — modelling Zitadel asserting
   * `urn:zitadel:iam:org:project:roles` only for granted roles. This replaces the
   * old hardcoded `roles:["doctor_guest"]`, which masked the missing real grant:
   * with this Map the default e2e/unit matrix only sees `doctor_guest` once one
   * of the three write paths (register / account sync / self-heal) has actually granted it.
   */
  private readonly grants = new Map<string, Set<string>>();
  /**
   * 011 EARS-3: subs holding a REGISTERED (ready) TOTP factor. Empty by default —
   * a freshly provisioned admin has no factor and therefore lands in forced
   * enrollment, which is the correct first-run behaviour (011 design §7).
   * Written by {@link verifyTotpRegistration} (a confirmed enrollment) and by the
   * {@link setTotpFactor} test accessor.
   */
  private readonly totpFactors = new Set<string>();
  /**
   * #1304: when non-`null`, every {@link revalidateAdminAuthority} call reports a
   * provider outage with this reason. See {@link setRevalidationUnavailable}.
   */
  private revalidationOutage: string | null = null;
  /**
   * 011 EARS-5/EARS-6: every TOTP factor the fake holds, `sub` → its shared
   * secret plus the time steps already consumed by an accepted code — whether the
   * factor is still provisional or has been promoted to registered
   * ({@link totpFactors} is the promotion marker, this is the material).
   *
   * **One ledger across both states, on purpose.** The consumed set is what makes
   * a replay refusable: a TOTP code is valid for its whole 30-second step, so
   * without recording the step an accepted code stays reusable for the remainder
   * of it (011 design §5). Splitting the ledger at promotion would make a code
   * burned on the enrollment verify replayable at the challenge endpoint inside
   * the same window — a fake strictly more permissive than the IdP, which is the
   * one direction the project rule forbids. Kept per-sub, so a re-registration
   * wipes both the secret and its ledger together.
   */
  private readonly totpSecrets = new Map<
    string,
    { secret: string; consumed: Set<number> }
  >();
  /** Subs with a live email login-OTP challenge (EARS-6). Set on request, cleared on a successful verify — models Zitadel requiring a challenge before the check. */
  private readonly emailOtpChallenges = new Set<string>();
  /** Subs with a live SMS login-OTP challenge (EARS-7). */
  private readonly smsOtpChallenges = new Set<string>();
  /** How many times the BFF asked the (native) provider to send an SMS login code — the EARS-14 assertion hinge: a budget-refused send never reaches here. */
  private smsSends = 0;
  private readonly smsResetSends: string[] = [];
  /**
   * A process-independent namespace keeps fresh fake instances from reusing a
   * retained Postgres mirror's subject on persistent e2e stands. The numeric
   * suffix remains useful for reading one instance's sequence in diagnostics.
   */
  private readonly subjectNamespace = randomUUID();
  private seq = 0;
  /**
   * #1128: whether {@link createUser} echoes a create-time verification code
   * (models Zitadel's `returnCode` echo on CreateUser). Default `true` — the
   * happy path where registration delivers the create-time code with no second
   * generation. {@link setCreateReturnsCode}(false) models a code-less create
   * response, driving the register cascade's fallback resend hop.
   */
  private createReturnsCode = true;
  /**
   * #1128: how many times {@link requestEmailVerification} had to REGENERATE a
   * code (called with no pre-obtained code → the fallback resend path). The
   * single-code happy path never increments this; the code-less-create fallback
   * increments it once — the assertion hinge for "no second code generation".
   */
  private emailCodeRegenerations = 0;

  createUser(input: CreateUserInput): Promise<CreatedUser> {
    // #202 fake/real parity (the regression net): real Zitadel hard-rejects a
    // human-user create with no email (`invalid AddHumanUserRequest.Email: value
    // is required`), so the fake MUST be no more permissive — a no-email create
    // raises the SAME typed deterministic-invalid-argument error the real adapter
    // raises, exercising the service's enumeration-safe mapping (never a 500) and
    // failing a future phone-only-registration regression in unit tests, not only
    // live. (Before #202 the fake accepted phone-only, which masked the broken
    // vertical that shipped register-by-phone 500-broken.)
    if (input.email == null || input.email === "") {
      return Promise.reject(
        new IdpInvalidArgumentError(
          "fake createUser: email is required (mirrors Zitadel)",
        ),
      );
    }
    const email = input.email.toLowerCase();
    const phone = input.phone;
    const existing =
      (email && this.byEmail.get(email)) ||
      (phone && this.byPhone.get(phone)) ||
      undefined;
    if (existing) {
      return Promise.resolve({ sub: existing.sub, alreadyExisted: true });
    }

    const sub = `fake-sub-${this.subjectNamespace}-${++this.seq}`;
    const record: FakeRecord = {
      sub,
      email,
      phone,
      // 047 EARS-5: an administrator-vouched staff address is created verified,
      // exactly as the real adapter sends `isVerified: true`.
      emailVerified:
        input.credential === "none" && input.emailVerified === true,
      phoneVerified: false,
      active: true,
      displayName:
        input.credential === "none" && input.profile
          ? (input.profile.displayName ??
            `${input.profile.givenName} ${input.profile.familyName}`)
          : undefined,
      // 044 EARS-4 fake/real parity: a `credential: "none"` create stores NO
      // credential, exactly as the real adapter omits `human.password` from the
      // wire body. The record therefore cannot satisfy `passwordLogin` (which
      // compares against `record.password`), which is the observable the
      // passwordless tests assert — a credential-less account is not
      // password-signable even with an empty string.
      password: input.credential === "none" ? undefined : input.password,
    };
    this.bySub.set(sub, record);
    if (email) this.byEmail.set(email, record);
    if (phone) this.byPhone.set(phone, record);
    // #1128: echo the create-time verification code (fake/real parity — the real
    // adapter reads it off the CreateUser `emailCode`). Suppressed when
    // `createReturnsCode` is false, modelling a code-less create response.
    return Promise.resolve({
      sub,
      alreadyExisted: false,
      verificationCode: this.createReturnsCode ? FAKE_VALID_CODE : undefined,
    });
  }

  async requestEmailVerification(
    sub: string,
    email?: string,
    code?: string,
  ): Promise<void> {
    // #1128 fake/real parity: when the caller holds the create-time `code`, mail
    // it DIRECTLY (no regeneration). When it is absent, the real adapter falls
    // back to the resend hop that regenerates — the fake models that regeneration
    // by counting it (the "no second code generation" assertion hinge). The
    // fake's code authority is FAKE_VALID_CODE (what verifyEmail accepts), so a
    // regenerated code is FAKE_VALID_CODE too. A mailer failure propagates, like
    // the real adapter's (EARS-29/30).
    if (code == null) this.emailCodeRegenerations++;
    const codeToSend = code ?? FAKE_VALID_CODE;
    const to = email ?? this.bySub.get(sub)?.email;
    if (this.mailer && to) {
      await this.mailer.sendVerificationCodeEmail(
        { email: to, account: { idpSubject: sub } },
        codeToSend,
      );
    }
  }

  /**
   * #1128 test control: make {@link createUser} omit (false) or echo (true) the
   * create-time verification code, so the register cascade's single-code happy
   * path and its code-less-create fallback are both exercisable off the fake.
   */
  setCreateReturnsCode(returns: boolean): void {
    this.createReturnsCode = returns;
  }

  /**
   * #1128 test accessor: how many times {@link requestEmailVerification} had to
   * regenerate a code (fell back because no create-time code was supplied). Zero
   * on the single-code happy path.
   */
  emailVerificationRegenerations(): number {
    return this.emailCodeRegenerations;
  }

  async resendEmailVerification(identifier: string): Promise<boolean> {
    // 003 EARS-25 (amended) fake/real parity: the code that fits the account
    // state is re-issued — the verification code for an existing, UNVERIFIED
    // account; a fresh `otp_email` login challenge (sign-in mail) for a VERIFIED
    // one, exactly the split the real adapter draws off `human.email.isVerified`;
    // an unknown identifier is a no-op. Every path resolves (never throws) so the
    // caller stays enumeration-safe (EARS-16); the boolean drives only the
    // server-side `otp.sent` ledger decision, never the response.
    const record = this.findByIdentifier(identifier);
    if (!record) return false;
    if (record.emailVerified) {
      this.emailOtpChallenges.add(record.sub);
      if (this.mailer) {
        const to = this.recipient(record, identifier);
        try {
          await this.mailer.sendLoginCodeEmail(to, FAKE_VALID_CODE);
        } catch {
          // Fire-and-forget parity with the real adapter: the challenge is armed.
        }
      }
      return true;
    }
    // EARS-29: the re-issued code rides the BFF mailer (same §13.3 artifact as
    // the initial send). A mailer failure = no code delivered = `false`, the
    // real adapter's exact swallow (EARS-30: nothing thrown, nothing leaked).
    if (this.mailer) {
      const to = this.recipient(record, identifier);
      try {
        await this.mailer.sendVerificationCodeEmail(to, FAKE_VALID_CODE);
      } catch {
        return false;
      }
    }
    return true;
  }

  requestPhoneVerification(sub: string): Promise<void> {
    // 003 EARS-47 resend: the real adapter throws when the user holds no phone.
    const record = this.bySub.get(sub);
    if (!record?.phone) {
      return Promise.reject(new Error("fake: no phone awaiting a code"));
    }
    this.phoneCodeRequests.push({ sub, phone: record.phone, delivery: "sms" });
    this.logSmsRequested(sub, "phone-confirmation-code-sms.v1");
    return Promise.resolve();
  }

  setPhone(
    sub: string,
    phone: string,
    delivery: "sms" | "none",
  ): Promise<void> {
    // 003 EARS-47: the number replaces the stored phone at once, unverified
    // (Zitadel has no pending-phone state).
    const record = this.bySub.get(sub);
    if (!record) {
      return Promise.reject(new IdpUnavailableError("fake: unknown sub"));
    }
    if (record.phone && this.byPhone.get(record.phone) === record) {
      this.byPhone.delete(record.phone);
    }
    record.phone = phone;
    record.phoneVerified = false;
    if (!this.byPhone.has(phone)) this.byPhone.set(phone, record);
    this.phoneCodeRequests.push({ sub, phone, delivery });
    if (delivery === "sms")
      this.logSmsRequested(sub, "phone-confirmation-code-sms.v1");
    return Promise.resolve();
  }

  removePhone(sub: string): Promise<void> {
    // 003 EARS-48/51: the phone is dropped, verified or awaiting its code.
    const record = this.bySub.get(sub);
    if (!record) {
      return Promise.reject(new IdpUnavailableError("fake: unknown sub"));
    }
    if (record.phone && this.byPhone.get(record.phone) === record) {
      this.byPhone.delete(record.phone);
    }
    record.phone = undefined;
    record.phoneVerified = false;
    return Promise.resolve();
  }

  /** Test inspection: every phone-code request (set or resend), in order. */
  readonly phoneCodeRequests: {
    sub: string;
    phone: string;
    delivery: "sms" | "none";
  }[] = [];

  verifyEmail(sub: string, code: string): Promise<boolean> {
    const record = this.bySub.get(sub);
    if (!record || code !== FAKE_VALID_CODE) return Promise.resolve(false);
    record.emailVerified = true;
    return Promise.resolve(true);
  }

  markEmailVerified(sub: string): Promise<boolean> {
    // EARS-35 fake/real parity: the code-less proof-of-mailbox flip. Idempotent —
    // resolves `true` ONLY when it actually changed state (unverified → verified),
    // so the caller emits exactly one terminal `auth.account.verified` row and no
    // duplicate on a re-run. An unknown sub, or an already-verified one, is a
    // `false` no-op — mirroring the real adapter's SetEmail(isVerified) skip.
    const record = this.bySub.get(sub);
    if (!record || record.emailVerified) return Promise.resolve(false);
    record.emailVerified = true;
    return Promise.resolve(true);
  }

  verifyPhone(sub: string, code: string): Promise<boolean> {
    const record = this.bySub.get(sub);
    if (!record?.phone || record.phoneVerified || code !== FAKE_VALID_CODE) {
      return Promise.resolve(false);
    }
    record.phoneVerified = true;
    return Promise.resolve(true);
  }

  passwordLogin(
    identifier: string,
    password: string,
  ): Promise<PasswordLoginResult> {
    const record =
      this.byEmail.get(normalizeSignInIdentifier(identifier)) ??
      this.phoneAccountRecord(identifier);

    // Unknown identifier and wrong password are indistinguishable (EARS-16); a
    // failed check is tallied, and never locks (003 EARS-15: lockout off).
    if (!record || record.password !== password) {
      this.failed.set(identifier, (this.failed.get(identifier) ?? 0) + 1);
      return Promise.resolve({ outcome: "rejected" });
    }

    return Promise.resolve({
      outcome: "authenticated",
      session: this.checkedSession(record.sub),
    });
  }

  exchangeSessionForTokens(session: IdpSession): Promise<IdpTokens> {
    const minted = this.sessions.get(session.zitadelSessionId);
    if (!minted) {
      // Exchanging an unknown/consumed session is a programming error in the
      // BFF, not a user-facing path — fail loud rather than mint a token.
      return Promise.reject(new Error("unknown zitadel session"));
    }
    // #143 fake/real parity (no more permissive than the real adapter): the real
    // ZitadelIdpClient links the OIDC auth request with the proof-of-check
    // `sessionToken` and fails closed on a missing/wrong one. Validate the token
    // presented on the port handle against the one this fake minted for the
    // session — a tampered or omitted token must fail, not mint, so a regression
    // that drops the end-to-end token thread is caught in unit tests.
    if (!session.sessionToken || session.sessionToken !== minted.sessionToken) {
      return Promise.reject(new Error("checked-session token mismatch"));
    }
    const sub = minted.sub;
    const refreshToken = `fake-refresh-${++this.seq}`;
    return Promise.resolve({
      accessToken: `fake-access-${session.zitadelSessionId}`,
      refreshToken,
      expiresInSeconds: 900,
      // #157: roles reflect ONLY what was actually granted via grantProjectRole
      // for this sub (empty if never granted) — not a hardcoded literal. The
      // `mfa` claim is present-but-false (the enforcement seam, design §7).
      claims: { sub, roles: this.grantedRoles(sub), mfa: false },
    });
  }

  /**
   * 011 EARS-3: drop the checked session, exactly as Zitadel's session delete
   * does. Fake/real parity in the strict direction (the project rule: a fake is
   * never MORE permissive than the real IdP) — after this the handle is dead, so
   * {@link exchangeSessionForTokens} on it rejects with "unknown zitadel
   * session" rather than minting tokens for an authentication the BFF refused.
   * Idempotent and fail-soft: terminating an unknown session resolves.
   */
  terminateSession(session: IdpSession): Promise<void> {
    this.sessions.delete(session.zitadelSessionId);
    return Promise.resolve();
  }

  /**
   * #157: authorize `sub` for `roleKey` — idempotent (a repeated grant is a
   * no-op, mirroring Zitadel's ALREADY_EXISTS). After this the sub's exchanged
   * token claims carry `roleKey`; before any grant they are empty.
   */
  grantProjectRole(
    sub: string,
    roleKey: string | readonly string[],
  ): Promise<void> {
    let roles = this.grants.get(sub);
    if (!roles) {
      roles = new Set<string>();
      this.grants.set(sub, roles);
    }
    for (const key of typeof roleKey === "string" ? [roleKey] : roleKey) {
      roles.add(key);
    }
    return Promise.resolve();
  }

  /**
   * 047 — the fake's grant id for `sub`: one grant per user and project, as in
   * Zitadel, so the id is derived from the subject.
   */
  private grantIdOf(sub: string): string {
    return `fake-grant-${sub}`;
  }

  getProjectGrant(sub: string): Promise<IdpProjectGrant | null> {
    const roles = this.grants.get(sub);
    if (!roles || roles.size === 0) return Promise.resolve(null);
    return Promise.resolve({
      grantId: this.grantIdOf(sub),
      roleKeys: [...roles],
    });
  }

  updateProjectGrantRoles(
    sub: string,
    grantId: string,
    roleKeys: readonly string[],
  ): Promise<void> {
    // Real-adapter parity: the PUT addresses an EXISTING grant; a wrong id or a
    // user with no grant is a refused write, never an implicit create.
    const roles = this.grants.get(sub);
    if (!roles || roles.size === 0 || grantId !== this.grantIdOf(sub)) {
      return Promise.reject(
        new IdpUnavailableError("fake: no such user grant to update"),
      );
    }
    this.grants.set(sub, new Set(roleKeys));
    return Promise.resolve();
  }

  removeProjectGrant(sub: string, grantId: string): Promise<void> {
    // Real-adapter parity: a grant already gone (Zitadel `404`) is removed.
    if (grantId === this.grantIdOf(sub)) this.grants.delete(sub);
    return Promise.resolve();
  }

  listProjectGrantsWithRoles(
    roleKeys: readonly string[],
  ): Promise<IdpProjectGrantHolder[]> {
    const holders: IdpProjectGrantHolder[] = [];
    for (const [sub, roles] of this.grants) {
      if (!roleKeys.some((key) => roles.has(key))) continue;
      const record = this.bySub.get(sub);
      holders.push({
        grantId: this.grantIdOf(sub),
        sub,
        roleKeys: [...roles],
        email: record?.email,
        displayName: record?.displayName,
      });
    }
    return Promise.resolve(holders);
  }

  /**
   * Like Zitadel, the fake does not keep emails unique across accounts (two
   * {@link seedUser} calls may share one): every account holding the email is
   * counted, and more than one is {@link IdpAmbiguousEmailError}.
   */
  findUserByEmail(email: string): Promise<string | null> {
    const wanted = email.toLowerCase();
    const holders = [...this.bySub.values()].filter(
      (record) => record.email === wanted,
    );
    if (holders.length > 1) {
      return Promise.reject(new IdpAmbiguousEmailError());
    }
    return Promise.resolve(holders[0]?.sub ?? null);
  }

  userHasPassword(sub: string): Promise<boolean> {
    const record = this.bySub.get(sub);
    if (!record) {
      return Promise.reject(new IdpUnavailableError("fake: unknown sub"));
    }
    return Promise.resolve(record.password !== undefined);
  }

  setUserPassword(sub: string, password: string): Promise<void> {
    const record = this.bySub.get(sub);
    if (!record) {
      return Promise.reject(new IdpUnavailableError("fake: unknown sub"));
    }
    record.password = password;
    return Promise.resolve();
  }

  /**
   * Test accessor: revoke `roleKey` from `sub` (idempotent — revoking an
   * ungranted role is a no-op, mirroring Zitadel's NOT_FOUND swallow). Models a
   * principal that holds a role WITHOUT the auto-granted `doctor_guest` baseline
   * (e.g. an operator provisioned `platform_admin`-only), so the authz classifier
   * for the session-self surface can be exercised against a single-role grant.
   */
  revokeProjectRole(sub: string, roleKey: string): Promise<void> {
    this.grants.get(sub)?.delete(roleKey);
    return Promise.resolve();
  }

  /** Test accessor: the project roles granted to `sub` (empty if none). */
  grantedRoles(sub: string): string[] {
    return [...(this.grants.get(sub) ?? [])];
  }

  /**
   * 011 EARS-13: the project roles `sub` holds — the same set
   * {@link grantedRoles} exposes, as the async IdP read the interface declares.
   *
   * Fake/real parity: an unknown sub resolves to `[]` ("holds no project role"),
   * which is what the real adapter's empty `result[]` means. The real adapter's
   * fault branch (a throw on any non-2xx) has no fake analogue, so the fake stays
   * no MORE permissive than the real one — `[]` never opens a door here, it
   * closes one.
   */
  getProjectRoles(sub: string): Promise<string[]> {
    return Promise.resolve(this.grantedRoles(sub));
  }

  /**
   * #1304 test seam: make the next revalidations report a PROVIDER OUTAGE.
   *
   * The real adapter reaches `unavailable` through transport errors, timeouts,
   * 429/5xx, a rejected service token, missing config and malformed payloads —
   * none of which an in-memory fake can produce naturally. Without this seam the
   * 503 branch (the branch whose whole purpose is that an outage is NOT a
   * credential denial) would be unreachable in the suite that exercises the
   * default binding. Pass `null` to restore normal operation.
   */
  setRevalidationUnavailable(reason: string | null): void {
    this.revalidationOutage = reason;
  }

  /**
   * #1304: live authority revalidation, modelling exactly the branches the real
   * adapter distinguishes — and no more permissive on any of them.
   *
   * The fake plays the IdP's own session store, so "the session is gone" is a
   * real absence from {@link sessions} (what {@link terminateSession} or a
   * force-logout produces) rather than a flag, and "the role is gone" is a real
   * absence from {@link grants} (what {@link revokeProjectRole} produces). The
   * account-state branch reads the same `active` field {@link deactivateUser}
   * writes and {@link listUsers} projects, so one deactivation is visible
   * identically to the sweep and to this check.
   *
   * Parity discipline (the recorded project rule): every input the real adapter
   * refuses, this refuses — an unknown session, a session bound to another
   * subject, a deactivated or absent account, a missing grant. The one branch the
   * fake cannot reach on its own is the provider outage, which is why
   * {@link setRevalidationUnavailable} exists; it can only ever make the fake
   * STRICTER, never more permissive.
   */
  revalidateAdminAuthority(
    input: RevalidateAdminAuthorityInput,
  ): Promise<AdminAuthorityVerdict> {
    const { zitadelSessionId, sub, requiredRole } = input;
    if (this.revalidationOutage !== null) {
      return Promise.resolve({
        outcome: "unavailable",
        reason: this.revalidationOutage,
      });
    }
    if (!zitadelSessionId || !sub) {
      return Promise.resolve({ outcome: "inactive", reason: "session_gone" });
    }
    const session = this.sessions.get(zitadelSessionId);
    if (!session) {
      return Promise.resolve({ outcome: "inactive", reason: "session_gone" });
    }
    if (session.sub !== sub) {
      return Promise.resolve({
        outcome: "inactive",
        reason: "session_subject_mismatch",
      });
    }
    const record = this.bySub.get(sub);
    if (!record || !record.active) {
      return Promise.resolve({
        outcome: "inactive",
        reason: "account_inactive",
      });
    }
    const roles = this.grantedRoles(sub);
    if (!roles.includes(requiredRole)) {
      return Promise.resolve({ outcome: "role_revoked", roles });
    }
    return Promise.resolve({ outcome: "active", sub, roles });
  }

  /**
   * 011 EARS-3: does `sub` hold a REGISTERED (ready) TOTP factor?
   *
   * Fake/real parity (the recorded project rule — a fake is never more
   * permissive than the real adapter): this resolves `true` **only** for a sub
   * explicitly recorded in {@link totpFactors}. There is no "any sub with a
   * password has a factor" shortcut, and no provisional/started state resolves
   * `true` — exactly what the Zitadel adapter does when it filters
   * the `ListHumanAuthFactors` search hop (`POST …/auth_factors/_search`,
   * #1208) down to a READY `otp` entry. An unrecorded sub is this fake's
   * counterpart of that search's empty `result[]`; the real adapter's fault
   * branch (a throw on any non-2xx) has no fake analogue, which keeps the fake
   * no MORE permissive than the real one. A PROVISIONAL factor — one
   * {@link startTotpRegistration} created and no correct code has confirmed —
   * deliberately resolves `false`: an unverified enrollment is not a usable
   * second factor, and treating it as one would route a half-enrolled admin
   * into a challenge they cannot pass.
   */
  hasTotpFactor(sub: string): Promise<boolean> {
    return Promise.resolve(this.totpFactors.has(sub));
  }

  /**
   * 011 EARS-5: register a provisional TOTP factor and return its material.
   *
   * The secret is a real RFC 4226 shared secret and the returned URI is the real
   * `otpauth://` provisioning form, so the fake's offer is structurally
   * indistinguishable from Zitadel's — the screen and the tests have nothing to
   * branch on. Re-registering REPLACES the provisional factor (and its consumed-
   * step ledger), which is exactly the port contract: the previous secret stops
   * verifying rather than lingering as a second live enrollment path.
   */
  startTotpRegistration(sub: string): Promise<TotpRegistration> {
    const secret = generateTotpSecret();
    const record = this.bySub.get(sub);
    const account = record?.email ?? record?.phone ?? sub;
    this.totpSecrets.set(sub, { secret, consumed: new Set() });
    return Promise.resolve({
      uri: totpProvisioningUri({
        issuer: FAKE_TOTP_ISSUER,
        account,
        secret,
      }),
      secret,
    });
  }

  /**
   * 011 EARS-5: verify the first code against the provisional factor and promote
   * it to REGISTERED.
   *
   * Fake/real parity is the whole point of this method (011 Constraints — _the
   * fake is never more permissive than the real one_). It runs the real RFC 6238
   * check, so it refuses, indistinguishably and without throwing:
   * - a **wrong** code (no accepted step produces it);
   * - an **expired** code (outside the ±1-step tolerance window);
   * - a **replayed** code (its step is already in the consumed ledger — the
   *   single-use-within-its-window rule of EARS-6);
   * - a subject with **no provisional factor** at all.
   *
   * The consumed ledger survives the promotion, so a code burned on enrollment
   * cannot be replayed at the challenge endpoint inside the same window.
   */
  verifyTotpRegistration(sub: string, code: string): Promise<boolean> {
    const factor = this.totpSecrets.get(sub);
    if (!factor) return Promise.resolve(false);
    const counter = verifyTotpCode(factor.secret, code);
    if (counter === undefined) return Promise.resolve(false);
    if (factor.consumed.has(counter)) return Promise.resolve(false);
    factor.consumed.add(counter);
    this.totpFactors.add(sub);
    return Promise.resolve(true);
  }

  /**
   * 011 EARS-6: the login-time factor check against a checked session.
   *
   * Fake/real parity, in the strict direction — this refuses, indistinguishably
   * and without throwing, every case the Zitadel `SetSession` TOTP check refuses:
   * - a session the IdP does not hold (unknown / already terminated);
   * - a **stale proof-of-check token** on the handle (the real adapter's PATCH is
   *   authorized by that token and 4xxs without it);
   * - a subject with **no REGISTERED factor** — a merely provisional enrollment
   *   is not a usable second factor, so a half-enrolled principal cannot pass a
   *   challenge here any more than at Zitadel;
   * - a **wrong** code (no accepted step produces it);
   * - an **expired** code (outside the ±1-step tolerance window);
   * - a **replayed** code — its step is already in the shared consumed ledger,
   *   which is what makes single-use-within-its-window (EARS-6) real rather than
   *   asserted, including a code burned on the enrollment verify.
   *
   * On acceptance it **rotates the session token** exactly as Zitadel documents
   * ("a new session token will be returned; the previous token will be
   * invalidated") and returns the fresh handle, so a BFF that dropped the rotated
   * token fails its downstream {@link exchangeSessionForTokens} here too instead
   * of only in production.
   */
  checkTotpFactor(
    session: IdpSession,
    code: string,
  ): Promise<IdpSession | null> {
    const minted = this.sessions.get(session.zitadelSessionId);
    if (!minted) return Promise.resolve(null);
    if (!session.sessionToken || session.sessionToken !== minted.sessionToken) {
      return Promise.resolve(null);
    }
    const sub = minted.sub;
    if (!this.totpFactors.has(sub)) return Promise.resolve(null);
    const factor = this.totpSecrets.get(sub);
    if (!factor) return Promise.resolve(null);
    const counter = verifyTotpCode(factor.secret, code);
    if (counter === undefined) return Promise.resolve(null);
    if (factor.consumed.has(counter)) return Promise.resolve(null);
    factor.consumed.add(counter);
    const rotated = `fake-session-token-${++this.seq}`;
    this.sessions.set(session.zitadelSessionId, { sub, sessionToken: rotated });
    return Promise.resolve({ ...session, sub, sessionToken: rotated });
  }

  /**
   * 011 EARS-13: the standalone possession proof, with the same strictness the
   * login-time check applies.
   *
   * Fake/real parity in the strict direction (011 Constraints). It refuses,
   * indistinguishably and without throwing, every case the Zitadel session
   * `user` + `totp` check pair refuses:
   * - a subject with **no REGISTERED factor** — a merely provisional enrollment
   *   proves nothing, so it cannot authorize a factor removal;
   * - a **wrong** code (no accepted step produces it);
   * - an **expired** code (outside the ±1-step tolerance window);
   * - a **replayed** code — its step is already in the SHARED consumed ledger, so
   *   a code burned on a login challenge cannot be re-spent here (and vice versa),
   *   which is what makes "the caller's CURRENT code" mean current.
   *
   * It changes nothing else: no factor is created, promoted, or removed, and no
   * session is minted — matching the real adapter, whose proof session is disposed
   * of in the same call.
   */
  checkTotpCode(sub: string, code: string): Promise<boolean> {
    if (!this.totpFactors.has(sub)) return Promise.resolve(false);
    const factor = this.totpSecrets.get(sub);
    if (!factor) return Promise.resolve(false);
    const counter = verifyTotpCode(factor.secret, code);
    if (counter === undefined) return Promise.resolve(false);
    if (factor.consumed.has(counter)) return Promise.resolve(false);
    factor.consumed.add(counter);
    return Promise.resolve(true);
  }

  /**
   * 011 EARS-13: remove `sub`'s registered TOTP factor.
   *
   * Idempotent, exactly as the real adapter is (which treats the management-v1
   * 404 as the converged state): removing a factor that is not there resolves
   * normally, so the endpoint cannot become a "does this admin hold a factor?"
   * oracle. The shared secret goes with it — a re-enrolment mints a new one, so a
   * removed factor can never be resurrected by replaying the old secret.
   */
  removeTotpFactor(sub: string): Promise<void> {
    this.totpFactors.delete(sub);
    this.totpSecrets.delete(sub);
    // The same convergence contract the real adapter enforces through its
    // `_search` re-read: this method resolves on PROVEN absence, never on "the
    // call did not fail". Trivially satisfied here — which is the point: the
    // assertion is what keeps a future fake edit from resolving while the factor
    // is still standing, i.e. from being more permissive than the real adapter
    // (011 Constraints) on the one property that decides whether an
    // `auth.mfa.reset` row is honest.
    if (this.totpFactors.has(sub)) {
      return Promise.reject(
        new IdpUnavailableError(
          "fake totp factor removal did not converge: the factor is still registered",
        ),
      );
    }
    return Promise.resolve();
  }

  /**
   * Test accessor: record (or clear) a REGISTERED TOTP factor for `sub`, so a
   * suite can reach the "already enrolled" branch of the EARS-3 policy fork
   * without driving the whole enrollment arc. Not part of {@link IdpClient} — the
   * real adapter's only factor writes are the register/verify pair above.
   *
   * Registering mints a real shared secret when the sub holds none, so the factor
   * it records is one an operator could actually produce codes for — a suite
   * reaches the EARS-6 challenge through {@link totpSecretFor} + the real RFC 6238
   * derivation, never through a back door that accepts any six digits.
   */
  setTotpFactor(sub: string, registered: boolean): void {
    if (registered) {
      if (!this.totpSecrets.has(sub)) {
        this.totpSecrets.set(sub, {
          secret: generateTotpSecret(),
          consumed: new Set(),
        });
      }
      this.totpFactors.add(sub);
    } else {
      this.totpFactors.delete(sub);
      this.totpSecrets.delete(sub);
    }
  }

  /**
   * Test accessor: the shared secret behind `sub`'s factor — the fake's stand-in
   * for what an operator reads off their authenticator app. Test-only and NOT on
   * {@link IdpClient}: the real adapter can never re-read a registered secret, so
   * exposing this on the port would invite production code to depend on something
   * that does not exist.
   */
  totpSecretFor(sub: string): string | undefined {
    return this.totpSecrets.get(sub)?.secret;
  }

  /** 003 EARS-58 parity: the account that holds `phone` verified. */
  private confirmedPhoneRecord(phone: string): FakeRecord | undefined {
    for (const record of this.bySub.values()) {
      if (record.phone === phone && record.phoneVerified) return record;
    }
    return undefined;
  }

  /**
   * 003 EARS-5/7/58 parity: a phone names an account for signing in only while
   * that account also holds its e-mail verified, the rule the real adapter
   * applies to a password, an SMS code and a reset.
   */
  private phoneAccountRecord(phone: string): FakeRecord | undefined {
    const record = this.confirmedPhoneRecord(phone);
    return record?.emailVerified ? record : undefined;
  }

  private findByIdentifier(identifier: string): FakeRecord | undefined {
    return (
      this.byEmail.get(identifier.toLowerCase()) ??
      this.phoneAccountRecord(identifier)
    );
  }

  /**
   * Mint a checked session for a sub that just passed a login check (password
   * EARS-5, or OTP EARS-6/7). Records the minted `sessionToken` server-side so the
   * downstream {@link exchangeSessionForTokens} can validate the token presented
   * on the port handle against it (#143 — the fake plays the IdP's session store),
   * and threads the same token onto the returned {@link IdpSession} handle.
   */
  private checkedSession(sub: string): IdpSession {
    const zitadelSessionId = `fake-session-${++this.seq}`;
    const sessionToken = `fake-session-token-${this.seq}`;
    this.sessions.set(zitadelSessionId, { sub, sessionToken });
    return { zitadelSessionId, sub, sessionToken };
  }

  requestEmailOtp(identifier: string): Promise<void> {
    // A challenge is armed only for an existing identifier, but the resolution is
    // identical either way (enumeration-safe, EARS-6/16) — an unknown identifier
    // is a silent no-op, never a throw.
    const record = this.findByIdentifier(identifier);
    if (record) this.emailOtpChallenges.add(record.sub);
    return Promise.resolve();
  }

  async requestEmailLoginCode(
    identifier: string,
    trigger: EmailCodeTrigger = "sign-in",
  ): Promise<EmailLoginOutcome> {
    // EARS-34 fake/real parity (no more permissive than the real adapter): the
    // real ZitadelIdpClient resolves the identifier + `human.email.isVerified` and
    // routes VERIFIED → arm otp_email, existing-UNVERIFIED → out-of-band
    // verification mail, unknown → no-op. The fake mirrors that exact three-way
    // split off its own `emailVerified` flag so a regression that arms a challenge
    // for an unverified account (the historic dead-end) fails in unit tests, not
    // only live. Every path resolves (never throws) so the caller stays
    // enumeration-safe (EARS-16).
    const record = this.findByIdentifier(identifier);
    if (!record) return "none";
    if (record.emailVerified) {
      // Existing + verified: arm the otp_email login challenge, exactly as
      // requestEmailOtp does — the branch EARS-6 leaves unchanged.
      this.emailOtpChallenges.add(record.sub);
      if (this.mailer) {
        const to = this.recipient(record, identifier);
        try {
          await (trigger === "re-registration"
            ? this.mailer.sendReRegistrationCodeEmail(to, FAKE_VALID_CODE, {
                lifetime: "5m",
                passwordKept: record.password != null,
              })
            : this.mailer.sendLoginCodeEmail(to, FAKE_VALID_CODE));
        } catch {
          // Fire-and-forget parity with the real adapter.
        }
      }
      return "challenge";
    }
    // Existing + unverified: re-issue the verify-to-sign-in code and dispatch the
    // branded §13.3 mail. The real adapter fires this off the response path; the
    // fake awaits it (no real latency) so the assertion sees the recorded send —
    // and swallows a send failure the same way (EARS-31), since the code WAS
    // issued so the outcome is still "verification" (the ledger row is owed).
    if (this.mailer) {
      const to = this.recipient(record, identifier);
      try {
        await (trigger === "re-registration"
          ? this.mailer.sendReRegistrationCodeEmail(to, FAKE_VALID_CODE, {
              lifetime: "1h",
              passwordKept: false,
            })
          : this.mailer.sendLoginCodeEmail(to, FAKE_VALID_CODE, "1h"));
      } catch {
        // Fire-and-forget parity: a delivery failure never changes the outcome —
        // the code was issued, so the caller still writes the otp.sent row.
      }
    }
    return "verification";
  }

  loginWithEmailOtp(
    identifier: string,
    code: string,
  ): Promise<IdpSession | null> {
    const record = this.findByIdentifier(identifier);
    // Unknown identifier, no live challenge, and wrong/expired code are all
    // indistinguishable (EARS-16): every miss resolves to null.
    if (
      !record ||
      !this.emailOtpChallenges.has(record.sub) ||
      code !== FAKE_VALID_CODE
    ) {
      return Promise.resolve(null);
    }
    this.emailOtpChallenges.delete(record.sub); // single-use
    return Promise.resolve(this.checkedSession(record.sub));
  }

  async submitEmailCode(
    identifier: string,
    code: string,
    beforeFirst: BeforeFirstConfirmation,
    registration?: EmailCodeRegistration,
  ): Promise<EmailCodeSubmission | null> {
    // 003 EARS-41 fake/real parity: the account state, never the caller,
    // picks the check; every miss is the same `null`.
    const record = this.findByIdentifier(identifier);
    if (!record) return null;
    if (!record.emailVerified && !(await beforeFirst(record.sub))) return null;
    if (code !== FAKE_VALID_CODE) return null;
    if (record.emailVerified) {
      if (!this.emailOtpChallenges.has(record.sub)) return null;
      this.emailOtpChallenges.delete(record.sub);
      if (
        registration &&
        "password" in registration &&
        record.password == null
      ) {
        record.password = registration.password;
      }
      const session = this.checkedSession(record.sub);
      return { sub: record.sub, verifiedNow: false, session };
    }
    record.emailVerified = true;
    // 003 EARS-41: the host-proven warm step keeps the typed password.
    const keep =
      registration !== undefined &&
      "keepPasswordOf" in registration &&
      registration.keepPasswordOf === record.sub;
    const submitted =
      registration && "password" in registration
        ? registration.password
        : undefined;
    if (
      !keep &&
      (await this.replacePassword(record.sub, submitted)) === "failed"
    )
      return {
        sub: record.sub,
        verifiedNow: true,
        session: null,
        passwordOwed: true,
      };
    const session = this.checkedSession(record.sub);
    return { sub: record.sub, verifiedNow: true, session };
  }

  replacePassword(
    sub: string,
    submitted?: string,
  ): Promise<PasswordReplacement> {
    const record = this.bySub.get(sub);
    // Invalidated: a value nobody holds, as the real adapter sets.
    if (record && (submitted !== undefined || record.password != null))
      record.password = submitted ?? `unrecorded-${randomUUID()}`;
    return Promise.resolve("replaced");
  }

  requestSmsOtp(identifier: string): Promise<SmsSendOutcome> {
    // The BFF calls this only after the EARS-14 budget allows the send, so every
    // call here is a real provider send — count it (the budget-refused path never
    // reaches this method). Whether a challenge is armed still depends on the
    // identifier existing; the outcome is a server-side decision only (the
    // EARS-18 ledger row, the EARS-56 counter), never a response (EARS-7/16).
    this.smsSends++;
    const record = this.phoneAccountRecord(identifier);
    if (!record)
      return Promise.resolve(
        this.confirmedPhoneRecord(identifier)
          ? "email_unverified"
          : "unconfirmed",
      );
    this.smsOtpChallenges.add(record.sub);
    this.logSmsRequested(record.sub, "login-code-sms.v1");
    return Promise.resolve("sent");
  }

  loginWithSmsOtp(
    identifier: string,
    code: string,
  ): Promise<IdpSession | null> {
    const record = this.phoneAccountRecord(identifier);
    if (
      !record ||
      !this.smsOtpChallenges.has(record.sub) ||
      code !== FAKE_VALID_CODE
    ) {
      return Promise.resolve(null);
    }
    this.smsOtpChallenges.delete(record.sub);
    return Promise.resolve(this.checkedSession(record.sub));
  }

  /** Test accessor: how many SMS login codes the BFF asked the provider to send. */
  smsOtpSendCount(): number {
    return this.smsSends;
  }

  /**
   * #202 test helper: attach a phone to an already-created user, standing in
   * for the post-registration confirmed-phone flow (EARS-47/48). Registration is
   * email-primary (no phone at create), but login-by-phone + SMS-OTP login
   * (EARS-7) operate on an attached phone — tests register by email, then attach
   * a phone here so the phone resolves for the login paths. Mirrors a real
   * `users/{id}/phone` add without exercising the (removed) phone-register branch.
   */
  attachPhone(sub: string, phone: string): void {
    const record = this.bySub.get(sub);
    if (!record) throw new Error(`attachPhone: unknown sub ${sub}`);
    record.phone = phone;
    // A phone that signs in is a confirmed phone (003 EARS-58).
    record.phoneVerified = true;
    this.byPhone.set(phone, record);
  }

  async requestPasswordReset(identifier: string): Promise<void> {
    const record =
      this.byEmail.get(identifier.toLowerCase()) ??
      this.phoneAccountRecord(identifier);
    // A code is issued only for an existing identifier, but the resolution is
    // identical either way — an unknown identifier is a silent no-op, never a
    // throw, so the caller's response stays enumeration-safe (EARS-11/16).
    if (!record) return;
    this.resetCodes.set(record.sub, FAKE_VALID_CODE);
    // EARS-29: the code rides the BFF mailer as the §13.4 artifact, to the
    // user's STORED email (a phone-keyed reset still emails the account email).
    // A mailer failure is swallowed — the real adapter's exact contract
    // (EARS-30/16: void either way, nothing thrown, nothing leaked).
    if (this.mailer && record.email) {
      try {
        await this.mailer.sendPasswordResetCodeEmail(
          this.recipient(record, record.email),
          FAKE_VALID_CODE,
        );
      } catch {
        // swallowed by design (enumeration-safe void)
      }
    }
  }

  requestSmsPasswordReset(phone: string): Promise<SmsSendOutcome> {
    // 003 EARS-53 parity: only a phone an account holds verified, on an account
    // whose email is verified, is texted the reset code (the real adapter
    // re-reads the IdP user before the send). The code stays inside the "IdP"
    // — no mailer, no BFF transit (EARS-30).
    const record = this.confirmedPhoneRecord(phone);
    if (!record) return Promise.resolve("unconfirmed");
    if (!record.emailVerified) return Promise.resolve("email_unverified");
    this.resetCodes.set(record.sub, FAKE_VALID_CODE);
    this.smsResetSends.push(phone);
    this.logSmsRequested(record.sub, "password-reset-code-sms.v1");
    return Promise.resolve("sent");
  }

  /** Test accessor (003 EARS-53): the phones a reset code was texted to, in order. */
  smsPasswordResetSends(): readonly string[] {
    return this.smsResetSends;
  }

  async completePasswordReset(
    identifier: string,
    code: string,
    newPassword: string,
    beforeFirst: BeforeFirstConfirmation,
  ): Promise<PasswordResetSubmission | null> {
    const record =
      this.byEmail.get(identifier.toLowerCase()) ??
      this.phoneAccountRecord(identifier);
    // Unknown identifier and invalid/expired code are indistinguishable (EARS-16).
    if (!record) return null;
    if (!record.emailVerified && !(await beforeFirst(record.sub))) return null;
    const expected = this.resetCodes.get(record.sub);
    if (!expected || expected !== code) return null;
    // The IdP is the only party that sets the password (design §2); the fake
    // updates its stored credential so a subsequent passwordLogin proves it.
    record.password = newPassword;
    this.resetCodes.delete(record.sub); // single-use code
    // #221: a completed reset auto-logs-in — hand back a CHECKED session (the same
    // shape passwordLogin yields) so the BFF mints a fresh session via the shared
    // establishment hop. The fake is no more permissive than the real adapter,
    // which likewise mints a post-reset session only after the password is set.
    return {
      sub: record.sub,
      emailWasVerified: record.emailVerified,
      session: this.checkedSession(record.sub),
    };
  }

  /** Test accessor: how many failed password checks the fake recorded for `identifier`. */
  failedAttempts(identifier: string): number {
    return this.failed.get(identifier) ?? 0;
  }

  /**
   * Test accessor (044 EARS-4): does this sub hold a credential at all?
   *
   * The real Zitadel equivalent is "does the user have a password auth factor",
   * which is not readable through the create response — so the fake exposes it
   * directly and the passwordless path is asserted here rather than live.
   */
  hasCredential(sub: string): boolean {
    return this.bySub.get(sub)?.password != null;
  }

  /**
   * Test accessor: every sign-in method `sub` holds (a one-time e-mail code
   * needs no method of its own). A method the fake learns later belongs here,
   * so a suite that lists them sees it.
   */
  signInMethods(sub: string): string[] {
    const r = this.bySub.get(sub);
    return [
      ...(r?.password != null ? ["password"] : []),
      ...(r?.phone ? [`phone:${r.phone}`] : []),
      ...(this.totpFactors.has(sub) ? ["totp"] : []),
    ];
  }

  /** #4894: subs the listings skip, and for how many more listings. */
  private readonly hidden = new Map<string, number>();

  /**
   * #4894 test control: model a user the IdP made but its users projection does
   * not hold (Zitadel skipped its `user.human.added`): {@link listUsers} and
   * {@link listUsersBySub} skip it for the next `listings` reads, every read by
   * default. It still exists: a create on its address meets it.
   */
  hideFromSearch(sub: string, listings = Infinity): void {
    this.hidden.set(sub, listings);
  }

  /** Whether a listing shows `sub`; a limited hiding is spent by the read. */
  private listed(sub: string): boolean {
    const left = this.hidden.get(sub);
    if (left === undefined) return true;
    if (left <= 1) this.hidden.delete(sub);
    else this.hidden.set(sub, left - 1);
    return false;
  }

  deleteUser(sub: string): Promise<void> {
    if (!this.bySub.has(sub))
      return Promise.reject(
        new IdpInvalidArgumentError("fake deleteUser: not found", 404),
      );
    this.hidden.delete(sub);
    this.removeUser(sub);
    return Promise.resolve();
  }

  listUsers(): Promise<IdpUser[]> {
    return Promise.resolve(
      [...this.bySub.values()]
        .filter((r) => this.listed(r.sub))
        .map((r) => ({
          sub: r.sub,
          email: r.email,
          phone: r.phone,
          emailVerified: r.emailVerified,
          phoneVerified: r.phoneVerified,
          active: r.active,
        })),
    );
  }

  getUser(sub: string): Promise<IdpUser | null> {
    // EARS-26 (#709): targeted per-sub read for the read-path mirror self-heal.
    // Mirrors the real adapter's fail-soft contract: an unknown sub is `null`,
    // never a throw.
    const r = this.bySub.get(sub);
    if (!r) return Promise.resolve(null);
    return Promise.resolve({
      sub: r.sub,
      email: r.email,
      phone: r.phone,
      emailVerified: r.emailVerified,
      phoneVerified: r.phoneVerified,
      active: r.active,
    });
  }

  getUserOrThrow(sub: string): Promise<IdpUser | null> {
    return this.getUser(sub);
  }

  async listUsersBySub(subs: readonly string[]): Promise<IdpUser[]> {
    return [...this.bySub.values()]
      .filter((r) => subs.includes(r.sub) && this.listed(r.sub))
      .map((r) => ({
        sub: r.sub,
        email: r.email,
        phone: r.phone,
        emailVerified: r.emailVerified,
        phoneVerified: r.phoneVerified,
        active: r.active,
      }));
  }

  /**
   * The change log (EARS-19) of the directory controls below: changes made at
   * the IdP by somebody else. The BFF's own flows write their mirror row
   * themselves and are not logged.
   */
  private readonly changes: (IdpUserChange & { at: number })[] = [];

  private logChange(sub: string, removed = false): void {
    this.changes.push({ sub, removed, at: Date.now() });
  }

  listUserChanges(since: Date, until: Date): Promise<IdpUserChange[]> {
    const bySub = new Map<string, IdpUserChange>();
    for (const { sub, removed, at } of this.changes) {
      if (at < since.getTime() || at >= until.getTime()) continue;
      bySub.set(sub, {
        sub,
        removed: removed || (bySub.get(sub)?.removed ?? false),
      });
    }
    return Promise.resolve([...bySub.values()]);
  }

  /**
   * Seed a user directly, bypassing the registration cascade — models a Zitadel
   * user the mirror does not hold yet, so the account sync (EARS-19) has a
   * divergence to close. `active` defaults true; pass
   * `active: false` to seed a present-but-deactivated user (#753).
   */
  seedUser(input: {
    sub: string;
    email?: string;
    phone?: string;
    active?: boolean;
  }): void {
    const record: FakeRecord = {
      sub: input.sub,
      email: input.email?.toLowerCase(),
      phone: input.phone,
      emailVerified: false,
      phoneVerified: false,
      active: input.active ?? true,
    };
    this.bySub.set(record.sub, record);
    if (record.email) this.byEmail.set(record.email, record);
    if (record.phone) this.byPhone.set(record.phone, record);
    this.logChange(record.sub);
  }

  /**
   * #753 test control: flip a user's Zitadel `state` between active and
   * inactive. A deactivated user stays enumerable by {@link listUsers} (present
   * but `active: false`) so the sweep sees the deactivation; reactivating clears
   * it so the sweep can restore the mirror row. Unknown sub throws (a test bug).
   */
  setActive(sub: string, active: boolean): void {
    const record = this.bySub.get(sub);
    if (!record) throw new Error(`setActive: unknown sub ${sub}`);
    record.active = active;
    this.logChange(sub);
  }

  /**
   * #753 test control: model a user **hard-deleted** in Zitadel — it drops out
   * of the enumeration entirely (not merely inactive), which the sweep detects
   * as an absent sub and soft-deletes the mirror row for.
   */
  removeUser(sub: string): void {
    const record = this.bySub.get(sub);
    if (!record) return;
    this.bySub.delete(sub);
    if (record.email) this.byEmail.delete(record.email);
    if (record.phone) this.byPhone.delete(record.phone);
    this.logChange(sub, true);
  }

  /** #753 test/seed helper: update a user's identity fields, modelling a Zitadel-side edit the sweep must reconcile onto the mirror (Zitadel-wins). */
  setIdentity(
    sub: string,
    fields: {
      email?: string;
      phone?: string;
      emailVerified?: boolean;
      phoneVerified?: boolean;
    },
  ): void {
    const record = this.bySub.get(sub);
    if (!record) throw new Error(`setIdentity: unknown sub ${sub}`);
    if (fields.email !== undefined) {
      if (record.email) this.byEmail.delete(record.email);
      record.email = fields.email.toLowerCase();
      this.byEmail.set(record.email, record);
    }
    if (fields.phone !== undefined) {
      if (record.phone) this.byPhone.delete(record.phone);
      record.phone = fields.phone;
      this.byPhone.set(record.phone, record);
    }
    if (fields.emailVerified !== undefined)
      record.emailVerified = fields.emailVerified;
    if (fields.phoneVerified !== undefined)
      record.phoneVerified = fields.phoneVerified;
    this.logChange(sub);
  }
}
