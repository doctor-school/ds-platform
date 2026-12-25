"use client";

import * as React from "react";
import { useForm, type Resolver } from "react-hook-form";
import { PhoneIdentifierSchema } from "@ds/schemas";

import { Button } from "../primitives/button";
import { Link as DsLink } from "../primitives/link";
import { Form, FormField, FormError } from "../primitives/form";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../primitives/tabs";
import {
  EmailField,
  IdentifierField,
  PasswordField,
  PhoneField,
  type PasswordRevealLabels,
} from "../primitives/fields";
import { cn } from "../lib/utils";
import { AUTH_EYEBROW, AuthCard } from "./auth-card";
import { OtpFocusScreen } from "./otp-focus-screen";

/**
 * `<LoginCard>` (#1666 slice A) — the ONE canonical sign-in composition both
 * storefronts mount (AGENTS.md §6 «Cross-front capability reuse before invention»,
 * ADR-0013 A1). It was lifted VERBATIM out of `apps/portal/app/login/page.tsx`
 * (#131 → #237 → #227 → #266): same elements, order, classes, `data-testid`s and
 * state presentation — only the app glue was replaced by props.
 *
 * What lives HERE (presentation + form mechanics):
 *   • the `<AuthCard>` frame with the `<h1>` title (the #1033 a11y landmark),
 *   • the #179 method `Tabs` (Radix unmounts the inactive `TabsContent`, so only
 *     the active method's fields exist in the DOM),
 *   • the EARS-5 password form and the EARS-6/7 OTP request form — each with its
 *     own RHF handle, `onTouched` validation (#200) and `Button.loading` pending
 *     affordance (#337),
 *   • the one code step (003 EARS-42) on `<OtpFocusScreen>` once a code was
 *     sent: the card's heading becomes «check your mail / phone» with the
 *     destination exactly as typed (#2607), the method tabs are hidden, the footer stays, and the #266
 *     no-remount resend mechanic (a `resendNonce` bump restarts the cooldown,
 *     clears the superseded code and shows the after-resend notice).
 *
 * What stays in the HOST app (the blocks-tier contract — see `./index.ts`): copy,
 * i18n, the zod resolvers (they carry the app's localized messages and the
 * `@ds/schemas` SSOT), BFF transport, EARS-16 outcome mapping, routing/redirects,
 * the captcha element (passed as a slot) and the link component (Next.js
 * `<Link>` via `renderLink`, so client-side navigation is preserved).
 *
 * The OTP stage is CONTROLLED by the host: `otp.sentIdentifier` flips to non-null
 * only once the host's protected request actually succeeded, which is what the
 * portal's bot-protection callback signals. The channel selection, in contrast, is
 * block state — it drives which field primitive renders and is handed back on every
 * OTP handler call.
 */

/** Resend cooldown (#227): the focus-screen restarts it on every `resendNonce` bump. */
export const LOGIN_RESEND_COOLDOWN_SECONDS = 30;

/** The two sign-in methods the tab switcher offers. */
export type LoginCardMethod = "password" | "otp";

/** The two passwordless channels — EARS-6 (email) / EARS-7 (sms). */
export type LoginCardOtpChannel = "email" | "sms";

/** EARS-5 password-login form values. */
export interface LoginCardPasswordValues {
  identifier: string;
  password: string;
}

/** EARS-6/7 code-request form values. */
export interface LoginCardOtpRequestValues {
  identifier: string;
  channel: LoginCardOtpChannel;
}

/** EARS-6/7 code-verification form values. */
export interface LoginCardOtpVerifyValues {
  identifier: string;
  code: string;
  channel: LoginCardOtpChannel;
}

/**
 * Every visible string the block renders — one entry per call site, grouped by
 * sub-form. No copy lives in the package (the #235 i18n contract).
 */
export interface LoginCardCopy {
  title: React.ReactNode;
  description: React.ReactNode;
  createAccount: React.ReactNode;
  forgotPassword: React.ReactNode;
  methodSwitcherLabel: string;
  methodPassword: React.ReactNode;
  methodOtp: React.ReactNode;
  password: {
    formLabel: string;
    identifierLabel: string;
    identifierPlaceholder: string;
    passwordLabel: string;
    /** Localized show/hide copy for the password reveal toggle (003 EARS-38);
     * omitted leaves the design-system RU default. */
    reveal?: PasswordRevealLabels;
    submit: React.ReactNode;
  };
  otp: {
    formLabel: string;
    heading: React.ReactNode;
    description: React.ReactNode;
    channelGroupLabel: string;
    channelEmail: React.ReactNode;
    channelSms: React.ReactNode;
    /** 003 EARS-55 (a) — the static hint under the channel switch, drawn only
     * while «SMS» is selected (canvas 130–132); absent = no hint. */
    channelSmsHint?: React.ReactNode;
    emailLabel: string;
    emailPlaceholder: string;
    phoneLabel: string;
    phonePlaceholder: string;
    sendCode: React.ReactNode;
    /** The code step's card heading per channel (canvas «Проверьте почту / телефон»). */
    verifyTitle: Record<LoginCardOtpChannel, React.ReactNode>;
    /** The code step's description «Мы отправили код на {destination}» — the destination as typed, per channel. */
    sentTo: (
      destination: string,
      channel: LoginCardOtpChannel,
    ) => React.ReactNode;
    /** The code label per channel (canvas «Код из письма / из сообщения»). */
    codeLabel: Record<LoginCardOtpChannel, string>;
    /** The line under the cells per channel — the code's lifetime (#2882); absent = none. */
    codeHint?: Record<LoginCardOtpChannel, React.ReactNode>;
    verifySubmit: React.ReactNode;
    resend: React.ReactNode;
    resendCountdown: (seconds: number) => React.ReactNode;
    /** The after-resend notice «Мы отправили новый код на {destination}», per channel. */
    resentTo: (
      destination: string,
      channel: LoginCardOtpChannel,
    ) => React.ReactNode;
    changeMethod: React.ReactNode;
  };
}

/** EARS-5 password-login wiring. */
export interface LoginCardPasswordProps {
  /** App-owned RHF resolver (localized messages + the app's identifier guard). */
  resolver: Resolver<LoginCardPasswordValues>;
  /** Awaited by RHF, so it drives `isSubmitting`. Transport + EARS-16 mapping are the host's. */
  onSubmit: (values: LoginCardPasswordValues) => Promise<void> | void;
  /**
   * Already-localized operation failure. Rendered by `<LoginCard>` in the card's
   * error banner above the title (canvas 56-61), not beside the submit.
   */
  error?: React.ReactNode;
  /** Host-side pending signal (e.g. an in-flight captcha challenge). */
  pending?: boolean;
  /** The host's bot-protection element, rendered where the page rendered it. */
  captchaSlot?: React.ReactNode;
}

/** EARS-6/7 passwordless-OTP wiring. */
export interface LoginCardOtpProps {
  /** Per-channel request resolvers — the guard differs (email vs E.164 phone, #192). */
  requestResolvers: Record<
    LoginCardOtpChannel,
    Resolver<LoginCardOtpRequestValues>
  >;
  /** Verify-step resolver. */
  verifyResolver: Resolver<LoginCardOtpVerifyValues>;
  /**
   * The channels this host SERVES (wave-1 gate row 21). With a single channel
   * no selector row is drawn at all and every request rides that channel —
   * a storefront that sends no SMS never offers one.
   */
  channels?: readonly LoginCardOtpChannel[];
  /**
   * Non-null once the host confirms a code was issued for it, by the code
   * request or by the password step (003 EARS-5) → the focus screen takes over.
   * `null` returns to the method the visitor came from.
   */
  sentIdentifier: string | null;
  /** Bumped by the host on each SUCCESSFUL resend (#266) — restarts the cooldown. */
  resendNonce: number;
  /** Already-localized error on the request step — drawn in the card's error banner. */
  error?: React.ReactNode;
  /** Already-localized error on the focus screen — drawn in the same banner. */
  screenError?: React.ReactNode;
  /** Host-side pending signal for the request submit. */
  pending?: boolean;
  /** The host's bot-protection element — mounted across BOTH stages, as on the page. */
  captchaSlot?: React.ReactNode;
  /** Fire-and-forget: the host's protected send flips `sentIdentifier` on success. */
  onRequest: (values: LoginCardOtpRequestValues) => void;
  /** Fire-and-forget: the host's protected resend bumps `resendNonce` on success. */
  onResend: (values: LoginCardOtpRequestValues) => void;
  /** Awaited by RHF, so it drives the focus-screen pending affordance. */
  onVerify: (values: LoginCardOtpVerifyValues) => Promise<void> | void;
  /** "Change method" — the host clears `sentIdentifier` and its error state. */
  onChangeMethod: () => void;
}

export interface LoginCardProps {
  copy: LoginCardCopy;
  /** Targets for the two footer links; the host renders them via `renderLink`. */
  links: { register: string; reset: string };
  /**
   * Host anchor renderer — the apps pass Next.js `<Link>` so client-side
   * navigation (and prefetch) survives the lift. Defaults to a plain `<a>`.
   */
  renderLink?: (props: {
    href: string;
    children: React.ReactNode;
  }) => React.ReactNode;
  /** Card glyph (app-supplied — the package carries no icon set). */
  icon?: React.ReactNode;
  /** The code step's glyph (canvas: the envelope); absent → `icon` stays. */
  codeStepIcon?: React.ReactNode;
  password: LoginCardPasswordProps;
  otp: LoginCardOtpProps;
  /**
   * Fired when the method tab changes. Radix unmounts the inactive `TabsContent`,
   * so each method's form remounts on a switch: the typed identifier is the one
   * value the block carries across (003 EARS-43, owner decision 2026-10-06, #2615)
   * — the password and the block's validation state start fresh. This is the
   * signal for the host to reset the state IT holds (errors, pending, the OTP
   * stage), so no error message survives the switch either.
   */
  onMethodChange?: (method: LoginCardMethod) => void;
  /**
   * Initially selected method tab. Defaults to `"password"` (#179: no
   * "last-used" persistence). Uncontrolled — exists so a catalogue/showcase host
   * can present the code-entry stage; the apps leave it at the default.
   *
   * WARNING: a product host must NOT wire this to a persisted "last used
   * method" — #179 deliberately keeps no auth UI state across visits.
   */
  defaultMethod?: LoginCardMethod;
  /** Resend cooldown in seconds; defaults to 30. */
  resendCooldownSeconds?: number;
  /**
   * The code step puts the caret in its first cell when it appears (003
   * EARS-22, #2881) — the code is the step's purpose. Defaults to `true`; only
   * a catalog that draws the step as a specimen beside others turns it off.
   */
  autoFocusCode?: boolean | undefined;
}

const defaultRenderLink = ({
  href,
  children,
}: {
  href: string;
  children: React.ReactNode;
}) => <a href={href}>{children}</a>;

export function LoginCard({
  copy,
  links,
  renderLink = defaultRenderLink,
  icon,
  codeStepIcon,
  password,
  otp,
  onMethodChange,
  defaultMethod = "password",
  resendCooldownSeconds = LOGIN_RESEND_COOLDOWN_SECONDS,
  autoFocusCode = true,
}: LoginCardProps) {
  const channels = otp.channels ?? DEFAULT_CHANNELS;
  // 003 EARS-43 (#2615): both method tabs share ONE typed identifier — each
  // tab's form seeds its identifier from it on mount and writes every edit
  // back, so switching «Пароль» ↔ «По коду» never makes the visitor retype
  // their address. Nothing else is carried (the password, validation state).
  const [identifier, setIdentifier] = React.useState("");
  // The channel is lifted here: the code step's HEADING (a card prop) names it.
  const [channel, setChannel] = React.useState<LoginCardOtpChannel>(() =>
    channelForIdentifier("", channels),
  );
  const [method, setMethod] = React.useState<LoginCardMethod>(defaultMethod);
  // 003 EARS-42 — once the host confirms a sent code, the card IS the code
  // step: its heading names the channel and the typed destination, and the
  // method tabs are hidden (canvas `showLoginTabs: !loginCodeStep`).
  const sentIdentifier = otp.sentIdentifier;
  // 003 EARS-5 — the password step can send a code too, always by e-mail: the
  // same code step then stands in for the password tab, and leaving it returns
  // there. The channel chosen earlier on «По коду» does not apply to it.
  const codeChannel =
    sentIdentifier !== null && method === "password" ? "email" : channel;
  // Canvas `auth.dc.html:56-61` — the operation-level failure of EITHER method
  // stands above the card title. Only one can be live at a time: the host clears
  // the other method's state in `onMethodChange`.
  const operationError = password.error ?? otp.screenError ?? otp.error;
  return (
    <AuthCard
      icon={
        sentIdentifier !== null && codeStepIcon !== undefined
          ? codeStepIcon
          : icon
      }
      errorBanner={
        operationError ? (
          <FormError variant="banner" className="mb-5">
            {operationError}
          </FormError>
        ) : null
      }
      // #1033: the page title is the document's single h1 (a11y landmark).
      // Bare h1 — Tailwind preflight makes it inherit the CardTitle styling,
      // so the render is pixel-identical.
      title={
        <h1>
          {sentIdentifier !== null
            ? copy.otp.verifyTitle[codeChannel]
            : copy.title}
        </h1>
      }
      description={
        sentIdentifier !== null
          ? copy.otp.sentTo(sentIdentifier, codeChannel)
          : copy.description
      }
      footer={
        <>
          <DsLink asChild>
            {/* 005 EARS-2: signup is a co-equal auth path — the event context
                  rides onward into /register so it survives this hop too. */}
            {renderLink({ href: links.register, children: copy.createAccount })}
          </DsLink>
          <DsLink asChild>
            {renderLink({ href: links.reset, children: copy.forgotPassword })}
          </DsLink>
        </>
      }
    >
      {/* #179: pick a sign-in method first (segmented control) and render
            ONLY that method's fields — Radix Tabs unmounts the inactive
            `TabsContent`, so the password fields are absent from the DOM while
            the OTP tab is active and vice-versa. Defaults to Password (no
            "last-used" persistence — not persisting auth UI state matches the
            security posture). */}
      <Tabs
        value={sentIdentifier !== null ? "otp" : method}
        onValueChange={(value) => {
          setMethod(value as LoginCardMethod);
          // A carried phone opens the code tab on the phone channel where this
          // host serves it; anything else opens it on email (003 EARS-43).
          if (value === "otp") {
            setChannel(channelForIdentifier(identifier, channels));
          }
          onMethodChange?.(value as LoginCardMethod);
        }}
      >
        {/* Canvas 66: the switcher's name is DRAWN above the tabs, not only
            announced — it keeps its `aria-label` too, so the tablist is still
            named for a screen reader that never sees the eyebrow. */}
        {sentIdentifier !== null ? null : (
          <>
            <p className={cn("mb-2", AUTH_EYEBROW)}>
              {copy.methodSwitcherLabel}
            </p>
            <TabsList aria-label={copy.methodSwitcherLabel}>
              <TabsTrigger value="password" data-testid="login-method-password">
                {copy.methodPassword}
              </TabsTrigger>
              <TabsTrigger value="otp" data-testid="login-method-otp">
                {copy.methodOtp}
              </TabsTrigger>
            </TabsList>
          </>
        )}
        <TabsContent value="password">
          <PasswordLogin
            copy={copy.password}
            {...password}
            initialIdentifier={identifier}
            onIdentifierChange={setIdentifier}
          />
        </TabsContent>
        {/* The code step has no tab row above it, so it drops the panel's
            tab-row offset: the field sits under the description as on /verify
            (canvas «ШАГ КОДА», auth.dc.html 64-66). */}
        <TabsContent
          value="otp"
          className={sentIdentifier !== null ? "mt-0" : undefined}
        >
          <OtpLogin
            copy={copy.otp}
            resendCooldownSeconds={resendCooldownSeconds}
            autoFocusCode={autoFocusCode}
            {...otp}
            channels={channels}
            channel={codeChannel}
            onChannelChange={setChannel}
            initialIdentifier={identifier}
            onIdentifierChange={setIdentifier}
          />
        </TabsContent>
      </Tabs>
    </AuthCard>
  );
}

/** EARS-5 password login. */
function PasswordLogin({
  copy,
  resolver,
  onSubmit,
  pending = false,
  captchaSlot,
  initialIdentifier,
  onIdentifierChange,
}: LoginCardPasswordProps & {
  copy: LoginCardCopy["password"];
} & CarriedIdentifierProps) {
  // #192: the resolver is app-owned and validates with a per-channel guard, NOT the
  // loose `LoginRequestSchema` (which stays `identifier: z.string().min(1)` so Zitadel
  // remains the credential authority). The identifier box accepts a valid email OR an
  // E.164 phone — Zitadel resolves whichever — so a bare numeric string like
  // `99545545445` is rejected before submit. The request body still matches the loose
  // contract.
  const form = useForm<LoginCardPasswordValues>({
    // `onTouched` (#200): flag a malformed identifier on blur, before submit —
    // applied consistently across every auth form.
    mode: "onTouched",
    resolver,
    defaultValues: { identifier: initialIdentifier, password: "" },
  });
  useCarriedIdentifier(form.watch, onIdentifierChange);

  return (
    <Form {...form}>
      <form
        // Pre-hydration safety net: a visitor who presses submit before the
        // bundle loads submits NATIVELY, and a `<form>` with no `method` is a
        // GET — which would put the password (or the one-time code) in the URL,
        // in the browser history and in every access log along the way. `post`
        // makes that native submit carry the fields in the BODY instead. `action`
        // is deliberately left off: the HTML default is the current document URL,
        // which is exactly the current path the fix calls for, and a path prop
        // would put a host route inside the design system.
        method="post"
        onSubmit={form.handleSubmit(onSubmit)}
        className="space-y-4"
        noValidate
        aria-label={copy.formLabel}
        data-testid="password-login-form"
      >
        {/* Union identifier box (email OR E.164 phone — Zitadel resolves it).
            UNMASKED, preserving the prior behavior (#192): only the OTP-sms channel
            masks. `<IdentifierField>` bakes in the union validation so a bare
            numeric string is rejected before submit. */}
        <FormField
          control={form.control}
          name="identifier"
          render={({ field }) => (
            <IdentifierField
              field={field}
              label={copy.identifierLabel}
              placeholder={copy.identifierPlaceholder}
            />
          )}
        />
        <FormField
          control={form.control}
          name="password"
          render={({ field }) => (
            <PasswordField
              field={field}
              purpose="current"
              label={copy.passwordLabel}
              {...(copy.reveal ? { revealLabels: copy.reveal } : {})}
            />
          )}
        />
        {captchaSlot}
        <Button
          type="submit"
          className="w-full"
          loading={form.formState.isSubmitting || pending}
          data-testid="password-login-submit"
        >
          {copy.submit}
        </Button>
      </form>
    </Form>
  );
}

const DEFAULT_CHANNELS: readonly LoginCardOtpChannel[] = ["email", "sms"];

/** 003 EARS-43 — the identifier one tab hands the other. */
interface CarriedIdentifierProps {
  /** The identifier typed on either tab so far — seeds this form on mount. */
  initialIdentifier: string;
  /** Every edit of this form's identifier, written back to the card. */
  onIdentifierChange: (identifier: string) => void;
}

/**
 * The code tab's channel for a carried identifier (003 EARS-43): a phone opens on
 * the phone channel where the host serves it; everything else — an email, a
 * partial value, nothing yet — on email, or on the host's only channel.
 */
function channelForIdentifier(
  identifier: string,
  channels: readonly LoginCardOtpChannel[],
): LoginCardOtpChannel {
  if (
    channels.includes("sms") &&
    PhoneIdentifierSchema.safeParse(identifier).success
  ) {
    return "sms";
  }
  return channels.includes("email") ? "email" : (channels[0] ?? "email");
}

/** Writes every identifier edit of a mounted tab's form back to the card. */
function useCarriedIdentifier(
  watch: (callback: (values: { identifier?: string }) => void) => {
    unsubscribe: () => void;
  },
  onIdentifierChange: (identifier: string) => void,
) {
  React.useEffect(() => {
    const subscription = watch((values) =>
      onIdentifierChange(values.identifier ?? ""),
    );
    return () => subscription.unsubscribe();
  }, [watch, onIdentifierChange]);
}

/** EARS-6/7 passwordless OTP login: request a code, then the code step takes over. */
function OtpLogin({
  copy,
  resendCooldownSeconds,
  requestResolvers,
  verifyResolver,
  sentIdentifier,
  resendNonce,
  screenError,
  channels,
  channel,
  onChannelChange,
  pending = false,
  captchaSlot,
  onRequest,
  onResend,
  onVerify,
  onChangeMethod,
  initialIdentifier,
  onIdentifierChange,
  autoFocusCode,
}: Omit<LoginCardOtpProps, "channels"> &
  CarriedIdentifierProps & {
    copy: LoginCardCopy["otp"];
    resendCooldownSeconds: number;
    autoFocusCode: boolean;
    channels: readonly LoginCardOtpChannel[];
    channel: LoginCardOtpChannel;
    onChannelChange: (channel: LoginCardOtpChannel) => void;
  }) {
  // #192: the resolver tracks the ACTIVE channel — email channel requires a valid
  // email, SMS channel requires an E.164 phone, so switching re-validates against the
  // right shape. The loose `OtpRequestSchema` is NOT used as the form guard (it stays
  // the BFF contract); the submitted body still matches it.
  const requestForm = useForm<LoginCardOtpRequestValues>({
    mode: "onTouched", // #200: flag a malformed identifier on blur, before submit.
    resolver: requestResolvers[channel],
    // Seeded with the carried identifier and the channel the card opened this
    // tab on, so a carried phone submits on the phone channel (003 EARS-43).
    defaultValues: { identifier: initialIdentifier, channel },
  });
  useCarriedIdentifier(requestForm.watch, onIdentifierChange);
  const smsHintId = React.useId();
  const showSmsHint = channel === "sms" && Boolean(copy.channelSmsHint);

  return (
    <div className="space-y-4" aria-label={copy.formLabel}>
      {sentIdentifier === null ? (
        <>
          <div className="space-y-1">
            <p className="text-sm font-medium">{copy.heading}</p>
            <p className="text-xs text-muted-foreground">{copy.description}</p>
          </div>

          {/* Channel selector — drives EARS-6 (email) vs EARS-7 (sms). Present only
              on the request step, and only where this host serves BOTH channels:
              a one-channel host has nothing to choose between, so the row is
              absent rather than a single locked button. Once a code is sent the
              focus-screen omits it by construction (#227), and "change method"
              returns here. */}
          {channels.length > 1 ? (
            <div className="space-y-2">
              {/* Canvas 106: the group's name is DRAWN above the buttons and
                  still names the radiogroup for assistive technology. */}
              <p className={AUTH_EYEBROW}>{copy.channelGroupLabel}</p>
              <div
                className="flex gap-2"
                role="radiogroup"
                aria-label={copy.channelGroupLabel}
                aria-describedby={showSmsHint ? smsHintId : undefined}
              >
                {channels.map((c) => (
                  <Button
                    key={c}
                    type="button"
                    variant={channel === c ? "default" : "outline"}
                    size="sm"
                    // Canvas `chBtn`: the channels split the row into equal halves.
                    className="flex-1"
                    role="radio"
                    aria-checked={channel === c}
                    data-testid={`otp-channel-${c}`}
                    onClick={() => {
                      onChannelChange(c);
                      // Clear the identifier on channel switch so a value typed for the
                      // previous channel (e.g. an email left in the box) does not linger
                      // into the other channel's stricter shape (#192).
                      requestForm.reset({ identifier: "", channel: c });
                    }}
                  >
                    {c === "email" ? copy.channelEmail : copy.channelSms}
                  </Button>
                ))}
              </div>
              {showSmsHint ? (
                <p id={smsHintId} className="text-xs text-muted-foreground">
                  {copy.channelSmsHint}
                </p>
              ) : null}
            </div>
          ) : null}

          <Form {...requestForm}>
            <form
              // Pre-hydration safety net: a visitor who presses submit before the
              // bundle loads submits NATIVELY, and a `<form>` with no `method` is a
              // GET — which would put the password (or the one-time code) in the URL,
              // in the browser history and in every access log along the way. `post`
              // makes that native submit carry the fields in the BODY instead. `action`
              // is deliberately left off: the HTML default is the current document URL,
              // which is exactly the current path the fix calls for, and a path prop
              // would put a host route inside the design system.
              method="post"
              // `values.channel` — not the `channel` state — so the submitted
              // channel is the one the resolver just validated the identifier
              // against; the two are kept in step by the `reset` on switch above.
              onSubmit={requestForm.handleSubmit((values) => onRequest(values))}
              className="space-y-4"
              noValidate
            >
              {/* The OTP request box is channel-specific: the email channel is a pure
                  email, the sms channel a pure (masked) phone — so it uses the
                  channel-appropriate primitive, not the union box. Both keep the
                  `otp-identifier` test id the e2e queries (via the primitive `testId`
                  prop) and the masked-vs-unmasked behavior (#192). */}
              <FormField
                control={requestForm.control}
                name="identifier"
                render={({ field }) =>
                  channel === "email" ? (
                    <EmailField
                      field={field}
                      testId="otp-identifier"
                      label={copy.emailLabel}
                      placeholder={copy.emailPlaceholder}
                    />
                  ) : (
                    <PhoneField
                      field={field}
                      testId="otp-identifier"
                      label={copy.phoneLabel}
                      placeholder={copy.phonePlaceholder}
                    />
                  )
                }
              />
              {/*
                Owner's canvas (`design-source/auth.dc.html:127-131`): the
                challenge stands immediately ABOVE the control it protects, on
                every auth screen — not at the head of the step.
              */}
              {captchaSlot}
              <Button
                type="submit"
                variant="secondary"
                className="w-full"
                loading={requestForm.formState.isSubmitting || pending}
                data-testid="otp-send"
              >
                {copy.sendCode}
              </Button>
            </form>
          </Form>
        </>
      ) : (
        <>
          <OtpVerifyForm
            copy={copy}
            identifier={sentIdentifier}
            channel={channel}
            resolver={verifyResolver}
            captchaSlot={captchaSlot}
            cooldownSeconds={resendCooldownSeconds}
            resendNonce={resendNonce}
            rejection={screenError}
            autoFocus={autoFocusCode}
            onVerify={onVerify}
            onResend={() => onResend({ identifier: sentIdentifier, channel })}
            onChangeMethod={onChangeMethod}
          />
        </>
      )}
    </div>
  );
}

/**
 * EARS-6/7 code step, rendered through `<OtpFocusScreen>` (003 EARS-42). Its OWN
 * `useForm` lives here so the `code` field is registered on this component's first
 * render: it mounts only once a code has been requested, so there is no
 * late-mounted Controller and no post-hoc seeding (both of which left the field
 * detached and dropped every keystroke — #131/#153 live). `identifier`+`channel`
 * come in as props (the BFF re-resolves them); the user only types the code.
 *
 * `resendNonce` is bumped by the host on a successful resend — it restarts the
 * cooldown, clears the now-stale code and shows the after-resend notice, all
 * WITHOUT a remount (#266, canvas 81-83).
 */
function OtpVerifyForm({
  copy,
  identifier,
  channel,
  resolver,
  captchaSlot,
  cooldownSeconds,
  resendNonce,
  rejection,
  autoFocus,
  onVerify,
  onResend,
  onChangeMethod,
}: {
  copy: LoginCardCopy["otp"];
  identifier: string;
  channel: LoginCardOtpChannel;
  resolver: Resolver<LoginCardOtpVerifyValues>;
  /** The challenge, drawn INSIDE the verify form above its submit (canvas 139-143). */
  captchaSlot?: React.ReactNode;
  cooldownSeconds: number;
  resendNonce: number;
  /** The focus screen's refusal — a new one clears the typed code (#2881). */
  rejection?: React.ReactNode;
  /** The caret into the first cell when the step appears (#2881). */
  autoFocus: boolean;
  onVerify: (values: LoginCardOtpVerifyValues) => Promise<void> | void;
  onResend: () => void;
  onChangeMethod: () => void;
}) {
  const verifyForm = useForm<LoginCardOtpVerifyValues>({
    mode: "onTouched", // #200: consistent on-blur validation across the auth forms.
    resolver,
    defaultValues: { identifier, code: "", channel },
  });

  // #266: on a resend (nonce bump) clear the now-superseded typed code — the
  // behaviour the old `key={resendNonce}` remount gave incidentally, now explicit so
  // the block no longer has to be remounted to reset. Skips the initial mount (the
  // field already defaults to ""); `resetField` is keyed only on the nonce. The
  // nonce VALUE seen last is compared, not a first-run flag: StrictMode runs the
  // mount effect twice, and a flag would read the second run as a resend.
  const seenResendNonce = React.useRef(resendNonce);
  const [resent, setResent] = React.useState(false);
  React.useEffect(() => {
    if (seenResendNonce.current === resendNonce) return;
    seenResendNonce.current = resendNonce;
    verifyForm.resetField("code");
    setResent(true);
    // Keyed only on the resend signal — `verifyForm` is a stable useForm handle.
  }, [resendNonce]);

  // #175: auto-submit once the sixth character of the code lands. The in-flight
  // guard (`isSubmitting`) prevents a double network call if completion races a manual
  // click / the Enter key, and stops a re-fire if a later keystroke/paste keeps the
  // value at full length.
  const submit = verifyForm.handleSubmit((values) =>
    onVerify({ ...values, identifier, channel }),
  );
  const onCodeComplete = React.useCallback(() => {
    if (verifyForm.formState.isSubmitting) return;
    void submit();
  }, [verifyForm.formState.isSubmitting, submit]);

  return (
    <Form {...verifyForm}>
      <FormField
        control={verifyForm.control}
        name="code"
        render={({ field }) => (
          <OtpFocusScreen
            field={field}
            codeLabel={copy.codeLabel[channel]}
            codeHint={copy.codeHint?.[channel]}
            submitLabel={copy.verifySubmit}
            backLabel={copy.changeMethod}
            resendLabel={copy.resend}
            resendCountdownLabel={copy.resendCountdown}
            cooldownSeconds={cooldownSeconds}
            resendNonce={resendNonce}
            isSubmitting={verifyForm.formState.isSubmitting}
            notice={resent ? copy.resentTo(identifier, channel) : null}
            rejection={rejection}
            autoFocus={autoFocus}
            onComplete={onCodeComplete}
            onSubmit={submit}
            onResend={onResend}
            onBack={onChangeMethod}
            captchaSlot={captchaSlot}
            testIds={{
              submit: "otp-verify",
              resend: "otp-resend",
              back: "otp-change-method",
              notice: "otp-resend-notice",
            }}
          />
        )}
      />
    </Form>
  );
}
