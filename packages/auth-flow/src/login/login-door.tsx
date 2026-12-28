"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import { type LoginRequest, type OtpChannel } from "@ds/schemas";
import {
  botProtectionFailureMessage,
  BotProtectionField,
  isBotProtectionRejected,
  isBotProtectionRequired,
  LoginCard,
  useBotProtectedAction,
  type LoginCardCopy,
  type LoginCardMethod,
  type LoginCardOtpChannel,
  type LoginCardOtpProps,
  type LoginCardOtpRequestValues,
  type LoginCardOtpVerifyValues,
  type LoginCardPasswordProps,
  type LoginCardPasswordValues,
} from "@ds/design-system/blocks";
import { OtpCodeFieldSchema } from "@ds/design-system/fields";

import { resolveAuthFlowCopy } from "../copy";
import { withBoldDestination } from "../copy/destination";
import { VerifyGlyph } from "../verify/verify-glyph";
import { botProtectionMessages, botProtectionSiteKey } from "../bot-protection";
import { createAuthClient } from "../client/auth-client";
import {
  completeResolvedReturnTarget,
  completeReturnTarget,
} from "../client/return-completion";
import {
  completionTargetAfterSignIn,
  landingAfterSignIn,
  type CompletionTarget,
} from "../client/signed-in-landing";
import { authErrorMessage } from "../errors";
import { identifierFieldSchema, otpIdentifierFormSchema } from "../fields";
import { makeResolver } from "../form-resolver";
import { AUTH_FLOW_CHANNELS, type AuthFlowHostConfig } from "../host-config";
import { withReturnTarget } from "@ds/schemas";
import { LoginGlyph } from "./login-glyph";
import { stripHandoffFromAddressBar } from "./login-handoff";
import type { ReactNode } from "react";
import { renderDoorLink } from "../sign-in-host/door-link";

/**
 * The ONE client sign-in door of the platform (#2027 PR 1.5, gate rows 21, 33–46).
 *
 * Both storefronts sign in through THIS component; what differs between them is
 * data — `AuthFlowHostConfig` — and never a branch. The card frame, method tabs,
 * password form, OTP request form and the #227 focus screen are the design-system
 * `<LoginCard>` block (ADR-0013 A1); what the door adds is the composition the two
 * hosts used to own twice: the live BFF calls (003 F2 password / F3 OTP), the
 * bot-protection retry-once orchestration, the EARS-16 outcome mapping, the
 * resolvers, and the post-login routing.
 *
 * On success the BFF sets the `__Host-ds_session` cookie and the door routes to
 * the carried target or the landing; no token ever touches this client (003
 * EARS-8). Two journeys live here: password sign-in (003 EARS-5) and the
 * passwordless sign-in code (003 EARS-6 email / EARS-7 SMS). An accepted
 * password on an unconfirmed address continues on the code step of the second.
 *
 * 005 EARS-2: a visitor carried in from an event's «Участвовать» CTA arrives with
 * a return target. On success — password or OTP — the carried registration
 * completes and the visitor lands on that event page registered; the footer links
 * carry the context onward into `/register` and `/reset` (rule S3: recovery is an
 * INTERRUPTION of wherever this visitor was going). A hostile value is refused by
 * the same same-origin guard at every consumption point.
 */
export type LoginDoorProps = {
  /** Everything that differs between the two storefronts (rows 21, 33–46). */
  config: AuthFlowHostConfig;
  /**
   * Where a visitor with NO carried target lands — resolved on the SERVER by the
   * mount, because a host may decide it per visitor (the doctor storefront's
   * specialty-aware feed). Published on the root element so the decision is
   * readable rather than recomputed here.
   */
  landing: string;
  /**
   * #2333 — the mount's server action that decides the landing AGAIN once the
   * sign-in has set a session (`landing` was decided at guest render, when a
   * profile specialty is invisible). Absent when that decision cannot change;
   * a failed call keeps `landing`.
   */
  resolveSignedInLanding?: () => Promise<string>;
  /**
   * 021 EARS-10 (#2477) — the mount's server action that judges the carried
   * эфир AGAIN once the sign-in succeeds (`completionTargetAction`, the one the
   * registration journey's `/verify` step calls). Present only while the
   * arrival carries a standing эфир target; a failed call keeps the
   * render-time decision.
   */
  resolveCompletionTarget?: () => Promise<CompletionTarget>;
  /**
   * The RAW carried `returnTo` param, for the footer LINKS only. Guarded here by
   * the same-origin rule before it decorates anything, so a hostile value is
   * never propagated onward.
   */
  returnTo?: string | null;
  /**
   * The completion target: the mount's own guard-reconstructed projection of the
   * arrival, in THIS host's vocabulary. The Academy's raw param already is that
   * value; the doctor mount projects the academy-shaped `/webinars/<slug>` gate
   * param onto its own `/events/<slug>` before handing it over. Absent on a
   * direct arrival, and then the landing simply stands.
   */
  returnTarget?: string | null;
  /**
   * 021 EARS-10 — the mount's эфир read answered «gone»: the arrival named an
   * эфир that no longer exists. `returnTarget` is then absent, and the parked
   * copy of the SAME arrival (014 EARS-6, on a host that parks) is consumed
   * without being used, so the dead page never comes back through the cookie.
   * Absent for every arrival the mount did not judge (room, account, a direct
   * arrival): those still complete over the parked target.
   */
  returnTargetGone?: boolean;
  /** The gate context the visitor arrived from — the plate beside the form (021 EARS-2). */
  returnContextPlate?: ReactNode;
  /**
   * 003 EARS-43 — the method tab the card OPENS on, decided by the mount from
   * `?method=` (only `code` selects `"otp"`). A preselection, not a lock: the
   * tab bar stays and the visitor can still switch. Absent ⇒ «Пароль».
   */
  defaultMethod?: LoginCardMethod;
  /**
   * 003 EARS-44 — the Congress hand-off reference the mount read from
   * `?handoff=` (already shape-checked; absent or malformed ⇒ `null`). The door
   * redeems it ONCE per page load: a live one opens straight on the code step
   * for the returned address, a refused one leaves the EARS-43 state.
   */
  handoffRef?: string | null;
  /**
   * #2659 — the visitor already holds a session. Only a hand-off link mounts
   * the door for them; once the reference is answered they leave for the
   * landing unless it needs the code step (a link for another account).
   */
  signedIn?: boolean;
};

/** EARS-5 — the identifier box this host serves, plus the length-only password rule. */
function passwordResolverOf(
  config: AuthFlowHostConfig,
): LoginCardPasswordProps["resolver"] {
  const identifier = identifierFieldSchema();
  const { fields, login } = resolveAuthFlowCopy(config);
  return makeResolver<
    LoginCardPasswordValues,
    LoginCardPasswordProps["resolver"]
  >({
    identifier: (value) => {
      if (!value?.trim()) {
        return fields.identifier.required ?? fields.identifier.invalid;
      }
      return identifier.safeParse(value).success
        ? null
        : fields.identifier.invalid;
    },
    // Length only — 003 EARS-36 owns the password policy and no surface may
    // declare a second one. The credential authority is the BFF, not this form.
    password: (value) =>
      value?.length ? null : login.password.passwordRequired,
  });
}

/** EARS-6/7 — the ACTIVE channel decides the shape: an email box or an E.164 box. */
function otpRequestResolverOf(
  config: AuthFlowHostConfig,
  channel: LoginCardOtpChannel,
): LoginCardOtpProps["requestResolvers"][LoginCardOtpChannel] {
  const schema = otpIdentifierFormSchema(channel as OtpChannel);
  const fields = resolveAuthFlowCopy(config).fields;
  const copy = channel === "email" ? fields.email : fields.phone;
  return makeResolver<
    LoginCardOtpRequestValues,
    LoginCardOtpProps["requestResolvers"][LoginCardOtpChannel]
  >({
    identifier: (value) => {
      if (!value?.trim()) {
        return copy.required ?? fields.identifier.required ?? copy.invalid;
      }
      // The channel rides the parse so the host's served-channel rule (row 21)
      // decides the shape; only the identifier's own verdict is rendered, the
      // way both hosts render it today.
      const parsed = schema.safeParse({ identifier: value, channel });
      const rejected =
        !parsed.success &&
        parsed.error.issues.some((issue) => issue.path[0] === "identifier");
      return rejected ? copy.invalid : null;
    },
  });
}

/** The focus-screen code box — the shape is the contract's, the sentence the host's. */
function otpVerifyResolverOf(
  config: AuthFlowHostConfig,
): LoginCardOtpProps["verifyResolver"] {
  return makeResolver<
    LoginCardOtpVerifyValues,
    LoginCardOtpProps["verifyResolver"]
  >({
    code: (value) =>
      OtpCodeFieldSchema.safeParse(value).success
        ? null
        : resolveAuthFlowCopy(config).login.otp.codeInvalid,
  });
}

/**
 * The host's login sentences, projected onto the block's copy slots. The two
 * `{…}`-templated lines are interpolated here rather than in the config, because
 * the block hands over a value (the typed destination, the remaining seconds)
 * that only exists at render time.
 */
function loginCardCopyOf(config: AuthFlowHostConfig): LoginCardCopy {
  const copy = resolveAuthFlowCopy(config).login;
  return {
    title: copy.title,
    description: copy.description,
    createAccount: copy.createAccount,
    forgotPassword: copy.forgotPassword,
    methodSwitcherLabel: copy.methodSwitcherLabel,
    methodPassword: copy.methodPassword,
    methodOtp: copy.methodOtp,
    password: {
      formLabel: copy.password.formLabel,
      identifierLabel: copy.password.identifierLabel,
      identifierPlaceholder: copy.password.identifierPlaceholder,
      passwordLabel: copy.password.passwordLabel,
      // 003 EARS-38: the reveal toggle copy rides the host catalog where the
      // host states one; ABSENT — spread, not `undefined` — leaves the
      // design-system RU default, which is a different thing from "no labels".
      ...(copy.password.reveal ? { reveal: copy.password.reveal } : {}),
      submit: copy.password.submit,
    },
    otp: {
      formLabel: copy.otp.formLabel,
      heading: copy.otp.heading,
      description: copy.otp.description,
      channelGroupLabel: copy.otp.channelGroupLabel,
      channelEmail: copy.otp.channelEmail,
      channelSms: copy.otp.channelSms,
      channelSmsHint: copy.otp.channelSmsHint,
      emailLabel: copy.otp.emailLabel,
      emailPlaceholder: copy.otp.emailPlaceholder,
      phoneLabel: copy.otp.phoneLabel,
      phonePlaceholder: copy.otp.phonePlaceholder,
      sendCode: copy.otp.sendCode,
      verifyTitle: copy.otp.verifyTitle,
      // Canvas 394 — the typed destination stands bold inside the sentence.
      sentTo: (destination, channel) =>
        withBoldDestination(copy.otp.sentTo[channel], destination),
      codeLabel: copy.otp.codeLabel,
      codeHint: copy.otp.codeLifetimeHint,
      verifySubmit: copy.otp.verifySubmit,
      resend: copy.otp.resend,
      resendCountdown: (seconds) =>
        copy.otp.resendCountdown.replace("{seconds}", String(seconds)),
      resentTo: (destination, channel) =>
        withBoldDestination(copy.otp.resentTo[channel], destination),
      changeMethod: copy.otp.changeMethod,
    },
  };
}

export function LoginDoor({
  config,
  landing,
  resolveSignedInLanding,
  resolveCompletionTarget,
  returnTo = null,
  returnTarget = null,
  returnTargetGone = false,
  returnContextPlate,
  defaultMethod = "password",
  handoffRef = null,
  signedIn = false,
}: LoginDoorProps) {
  const router = useRouter();
  const { errors, login } = resolveAuthFlowCopy(config);
  const failed = login.failed;
  // One client per host config — the paths are bound once at this boundary, so
  // every call below stays path-free (rows 6–8).
  const authClient = useMemo(() => createAuthClient(config.api), [config.api]);

  // ---- EARS-5 password login -------------------------------------------------
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordCaptchaError, setPasswordCaptchaError] = useState<
    string | null
  >(null);
  const passwordCaptcha = useBotProtectedAction({
    onVerified: () => setPasswordCaptchaError(null),
    onChallengeError: (failure) =>
      setPasswordCaptchaError(
        botProtectionFailureMessage(failure, botProtectionMessages(config)),
      ),
    onActionError: (err) => {
      if (isBotProtectionRejected(err)) {
        setPasswordCaptchaError(errors.botProtectionRejected);
        return;
      }
      if (isBotProtectionRequired(err)) {
        setPasswordCaptchaError(errors.botProtectionRequired);
        return;
      }
      setPasswordError(authErrorMessage(err, errors, failed.password));
    },
  });

  // #2333 — the session exists now: the landing is decided again for it (the
  // guest-render one could not see a profile specialty), then the carried
  // target, if any, is completed over it exactly as before. 021 EARS-10 — when
  // the mount found the эфир gone, the parked copy is consumed, never used: the
  // same completion the confirmation step takes. #2477 — a standing эфир is
  // judged again now, not when /login rendered, exactly as /verify judges it.
  async function completeAfterSignIn(): Promise<string> {
    const signedInLanding = await landingAfterSignIn(
      landing,
      resolveSignedInLanding,
    );
    if (returnTargetGone) {
      return completeResolvedReturnTarget(config, null, signedInLanding);
    }
    if (resolveCompletionTarget) {
      const target = await completionTargetAfterSignIn(
        { returnTarget, landing: signedInLanding },
        resolveCompletionTarget,
      );
      return completeResolvedReturnTarget(
        config,
        target.returnTarget,
        target.landing,
      );
    }
    return completeReturnTarget(config, returnTarget, signedInLanding);
  }

  async function finishLogin(values: LoginRequest, captchaToken?: string) {
    // Row 18: the captcha token travels as the `x-smartcaptcha-token` HEADER the
    // package sets, never as a body field — one carrier on both storefronts.
    const answer = await authClient.login(values, captchaToken);
    if (answer.status === "otp_sent") {
      // 003 EARS-5 (amended) — the password is right, the address is not
      // confirmed yet: the answer already sent the code, so the door continues
      // on the code step exactly as after a requested one.
      setSentIdentifier(answer.identifier);
      setResendNonce(0);
      return;
    }
    // The BFF set the `__Host-` cookie; the session shell reads it server-side.
    // 005 EARS-2: with a carried context the session now exists, so the carried
    // registration completes and the visitor lands back on that event page;
    // without one this is the 008 EARS-7 discovery front-door landing, which the
    // MOUNT resolved (a host may decide it per visitor) and the door honours.
    // #1004: the navigation renders the persistent header on the server again,
    // which reads the new session — the avatar appears without a hard reload.
    router.push(await completeAfterSignIn());
    // 008 EARS-5 (#2281): pages seen as a guest sit in the client Router Cache
    // with the guest `@chrome` header, and browser Back replays them. Dropping
    // the cache makes Back re-read the header from the server.
    router.refresh();
  }

  async function onPasswordSubmit(values: LoginCardPasswordValues) {
    setPasswordError(null);
    setPasswordCaptchaError(null);
    try {
      await finishLogin(values);
    } catch (err) {
      if (isBotProtectionRequired(err)) {
        // Retry ONCE with the ORIGINAL values: the challenge resumes the action
        // the visitor already submitted, never a re-read of a mutated form.
        const original = {
          identifier: values.identifier,
          password: values.password,
        };
        passwordCaptcha.request((captchaToken) =>
          finishLogin(original, captchaToken),
        );
        return;
      }
      // EARS-16: the login OUTCOME (wrong credential / unknown account) stays the
      // generic sentence so the UI never leaks an existence/error oracle. Only
      // the non-oracle statuses get a specific message: 429 → too-many-attempts,
      // 5xx/network → temporarily-unavailable.
      setPasswordError(authErrorMessage(err, errors, failed.password));
    }
  }

  // ---- EARS-6/7 passwordless sign-in code ------------------------------------
  // The block owns the channel selection and hands it back on every handler call;
  // the door owns the stage (a code is "sent" only once the protected request
  // actually succeeded — the bot-protection callback is the only place that knows).
  const [sentIdentifier, setSentIdentifier] = useState<string | null>(null);
  // #266: a successful resend bumps this nonce, which restarts the focus-screen
  // cooldown and clears the superseded typed code WITHOUT a remount.
  const [resendNonce, setResendNonce] = useState(0);
  const [otpRequestError, setOtpRequestError] = useState<string | null>(null);
  const [otpCaptchaError, setOtpCaptchaError] = useState<string | null>(null);
  const [otpVerifyError, setOtpVerifyError] = useState<string | null>(null);
  const otpCaptcha = useBotProtectedAction({
    onVerified: () => setOtpCaptchaError(null),
    onChallengeError: (failure) =>
      setOtpCaptchaError(
        botProtectionFailureMessage(failure, botProtectionMessages(config)),
      ),
    onActionError: (err) => {
      if (isBotProtectionRejected(err)) {
        setOtpCaptchaError(errors.botProtectionRejected);
        return;
      }
      if (isBotProtectionRequired(err)) {
        setOtpCaptchaError(errors.botProtectionRequired);
        return;
      }
      setOtpRequestError(authErrorMessage(err, errors, failed.otpRequest));
    },
  });

  async function sendOtp(
    identifier: string,
    channel: LoginCardOtpChannel,
    captchaToken?: string,
  ) {
    await authClient.requestOtp(
      { identifier, channel: channel as OtpChannel },
      captchaToken,
    );
  }

  function onOtpRequest(values: LoginCardOtpRequestValues) {
    setOtpRequestError(null);
    otpCaptcha.request(async (captchaToken) => {
      await sendOtp(values.identifier, values.channel, captchaToken);
      // Carry the identifier into the focus screen (the BFF re-resolves it on
      // verify); flipping it non-null is what mounts the verify stage.
      setSentIdentifier(values.identifier);
      setResendNonce(0);
    });
  }

  // #227/#266 resend: re-request the SAME identifier+channel code. On success bump
  // the nonce (the focus screen restarts its cooldown + the verify form clears the
  // stale code, both without a remount); on failure surface the error and stay.
  function onOtpResend(values: LoginCardOtpRequestValues) {
    setOtpRequestError(null);
    otpCaptcha.request(async (captchaToken) => {
      await sendOtp(values.identifier, values.channel, captchaToken);
      setResendNonce((n) => n + 1);
    });
  }

  async function onOtpVerify(values: LoginCardOtpVerifyValues) {
    // The one plate says the failure of the operation just performed (canvas
    // 53-56): a submitted code withdraws a stale resend / captcha sentence, so
    // its own refusal reaches the plate and empties the cells (#2881).
    setOtpRequestError(null);
    setOtpCaptchaError(null);
    setOtpVerifyError(null);
    try {
      // Mapped field-by-field, not cast: the block's structural values type and
      // the `OtpVerify` contract coincide today, and a future field on the
      // contract must fail typecheck HERE rather than ship a silent omission.
      await authClient.loginWithOtp({
        identifier: values.identifier,
        code: values.code,
        channel: values.channel as OtpChannel,
      });
      // 005 EARS-2: complete the carried registration (if any) now the session
      // exists, landing on the event page — else the resolved landing.
      router.push(await completeAfterSignIn());
      router.refresh();
    } catch (err) {
      setOtpVerifyError(authErrorMessage(err, errors, failed.otpVerify));
    }
  }

  // ---- 003 EARS-44 Congress hand-off -----------------------------------------
  // The reference sent the code itself (no captcha: that was passed on the
  // sign-up form), so a live answer flips the stage exactly as a successful
  // request does; resend and «← Изменить способ» then run their usual paths.
  // A refused reference changes nothing — the card already stands on «По коду»
  // with an empty field; an EARS-13 refusal shows the request's own sentence.
  // The ref guard keeps it to ONE call per page load, StrictMode included.
  const [handoffPending, setHandoffPending] = useState(false);
  // 003 EARS-44: a signed-in hand-off renders a form only if the answer
  // requires sign-in. This must also hold in server HTML and while routing.
  const [handoffNeedsSignIn, setHandoffNeedsSignIn] = useState(
    !signedIn || !handoffRef,
  );
  const handoffRedeemed = useRef(false);
  useEffect(() => {
    // Right after reading it, whatever happens next: a reload must not redeem
    // again and the reference must not stay in history.
    stripHandoffFromAddressBar();
    // #3170 — on the sign-in host the reference rides the spent entry intent
    // server-side; the transport redeems it without naming it.
    const redeems =
      handoffRef !== null || config.api.formPost?.handoff === true;
    if (!redeems || handoffRedeemed.current) return;
    handoffRedeemed.current = true;
    setHandoffPending(true);
    authClient
      .redeemLoginHandoff(handoffRef ? { ref: handoffRef } : undefined)
      .then(async (answer) => {
        if (answer.status === "otp_sent") {
          setSentIdentifier(answer.identifier);
          setResendNonce(0);
          setHandoffNeedsSignIn(true);
          return;
        }
        // #2659 — signed in already: the reference's own account answers
        // `already_signed_in`, and a refused reference has nothing to sign in
        // to, so either way the door is not for this visitor (#1955) — they
        // go where a sign-in would have taken them. A guest keeps the EARS-43
        // state on a refusal.
        if (answer.status === "already_signed_in" || signedIn) {
          router.push(await completeAfterSignIn());
          router.refresh();
        }
      })
      .catch((err: unknown) => {
        setOtpRequestError(authErrorMessage(err, errors, failed.otpRequest));
        setHandoffNeedsSignIn(true);
      })
      .finally(() => setHandoffPending(false));
    // Once per page load by design: the reference is read at mount only.
  }, []);

  function resetOtpStage() {
    setSentIdentifier(null);
    setOtpRequestError(null);
    setOtpCaptchaError(null);
    setOtpVerifyError(null);
  }

  // EARS-17: switching method is a TERMINAL path for anything in flight. The
  // block carries only the typed identifier across the switch (003 EARS-43) —
  // the password, the field errors and the rest of the tab's form state are
  // not carried; these calls clear the state the door holds — errors, the issued-code stage, and any challenge
  // in flight. Without the `reset()` calls a dismissed challenge would keep its
  // stored closure and replay it (a duplicate `requestOtp`, or a login the
  // visitor never re-submitted) when the field remounts on return to the tab.
  function onMethodChange() {
    setPasswordError(null);
    setPasswordCaptchaError(null);
    passwordCaptcha.reset();
    otpCaptcha.reset();
    resetOtpStage();
  }

  // ---- resolvers and copy (config-owned: the host's rules AND its sentences) --
  const passwordResolver = useMemo(() => passwordResolverOf(config), [config]);
  const requestResolvers = useMemo(
    () => ({
      email: otpRequestResolverOf(config, "email"),
      sms: otpRequestResolverOf(config, "sms"),
    }),
    [config],
  );
  const verifyResolver = useMemo(() => otpVerifyResolverOf(config), [config]);
  const copy = useMemo(() => loginCardCopyOf(config), [config]);

  // Rendered on BOTH hosts and across both stages: the challenge is the api
  // guard's, not one storefront's, and the element is a no-op wherever the host
  // configures no site key (the dev stand) — data, never a branch.
  const captchaSlot = (
    fieldProps: Omit<Parameters<typeof BotProtectionField>[0], "sitekey">,
  ) => (
    <BotProtectionField
      sitekey={botProtectionSiteKey(config)}
      {...fieldProps}
    />
  );

  if (!handoffNeedsSignIn) return null;

  return (
    <div
      data-testid="login-screen"
      // The server landing decision, carried on the element the command belongs
      // to — the same read model and vocabulary `/register` publishes as
      // `data-registration-landing` (021 LD-3/LD-4).
      data-login-landing={landing}
      className="flex w-full flex-col gap-4.5"
    >
      {/* Supplied or absent, never an empty frame (021 EARS-3 honest-empty rule). */}
      {returnContextPlate ? (
        <div data-testid="login-return-context">{returnContextPlate}</div>
      ) : null}

      <LoginCard
        icon={<LoginGlyph icon={config.brand.loginIcon} />}
        // Canvas 497 — the code step wears the confirmation's envelope glyph.
        codeStepIcon={<VerifyGlyph />}
        copy={copy}
        // 005 EARS-2: signup is a co-equal auth path — the arrival context rides
        // onward into /register so it survives this hop too.
        // Rule S3 (#2027): «Забыли пароль» carries the same context — recovery is
        // an INTERRUPTION of wherever this visitor was going, and `/reset` reads
        // the param back for both its own exit and its landing.
        links={{
          register: withReturnTarget(config.routes.register, returnTo),
          reset: withReturnTarget(config.routes.reset, returnTo),
        }}
        // 003 EARS-70 — plain door links: the host answers a door only for a
        // top-level navigation, so a router link's RSC prefetch is refused (403).
        renderLink={renderDoorLink}
        defaultMethod={defaultMethod}
        onMethodChange={onMethodChange}
        password={{
          resolver: passwordResolver,
          onSubmit: onPasswordSubmit,
          error: passwordCaptchaError ?? passwordError,
          pending: passwordCaptcha.pending,
          captchaSlot: captchaSlot(passwordCaptcha.fieldProps),
        }}
        otp={{
          // Row 21 — the channels the package serves on every storefront
          // (#2443); the same constant gates the OTP request schema.
          channels: AUTH_FLOW_CHANNELS,
          requestResolvers,
          verifyResolver,
          sentIdentifier,
          resendNonce,
          error: otpCaptchaError ?? otpRequestError,
          screenError: otpCaptchaError ?? otpRequestError ?? otpVerifyError,
          pending: otpCaptcha.pending || handoffPending,
          captchaSlot: captchaSlot(otpCaptcha.fieldProps),
          onRequest: onOtpRequest,
          onResend: onOtpResend,
          onVerify: onOtpVerify,
          onChangeMethod: resetOtpStage,
        }}
      />
    </div>
  );
}
