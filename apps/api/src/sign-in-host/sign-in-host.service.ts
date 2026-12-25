import { timingSafeEqual } from "node:crypto";
import {
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common";
import type {
  SignInHostDoor,
  SignInHostEntryResponse,
  SignInHostStorefront,
} from "@ds/schemas";
import { AuthService, type SessionAcceptor } from "../auth/auth.service.js";
import { RateLimitService } from "../auth/rate-limit/rate-limit.service.js";
import {
  SIGN_IN_HOST_ENTRY_RATE_LIMIT_SCOPE,
  STOREFRONT_SILENT_CHECK_RATE_LIMIT_SCOPE,
  type RateLimitRefusal,
} from "../auth/rate-limit/rate-limit.types.js";
import { isDeadlineFailure } from "../outside-call/deadline-failure.js";
import { SessionService } from "../auth/session/session.service.js";
import {
  IDP_CLIENT,
  type IdpClient,
  type IdpSession,
} from "../auth/idp/idp.types.js";
import {
  clearRecordCookie,
  FORM_STATE_TTL_SECONDS,
  formCookie,
  recordCookie,
} from "./sign-in-host.cookies.js";
import type { SignInHostSettings } from "./sign-in-host.config.js";
import { SIGN_IN_HOST_IDP, type SignInHostIdp } from "./sign-in-host.idp.js";
import {
  freshCredentialAsked,
  recordCookieMaxAgeSeconds,
  recordExpiresAt,
  recordVerdict,
  SIGN_IN_HOST_SESSION_LIFETIME_SECONDS,
} from "./sign-in-host.policy.js";
import {
  SignInHostRecordStore,
  type SignInHostRecord,
} from "./sign-in-host-record.store.js";
import {
  newOpaqueId,
  resolveEntryIntent,
  SIGN_IN_HOST_STATE_STORE,
  type EntryIntent,
  type FormState,
  type SignInHostStateStore,
} from "./sign-in-host-state.store.js";
import {
  SIGN_IN_HOST_CLOCK,
  SIGN_IN_HOST_SETTINGS,
  type SignInHostClock,
} from "./sign-in-host.tokens.js";

const AUTH_REQUEST_ID = /^[A-Za-z0-9_-]{1,128}$/;

/** One refusal for every form-post check (CSRF, Origin, Sec-Fetch-Site, binding). */
const FORM_REFUSED = "form refused";

/**
 * A credential step overtaken by a revocation of its subject (EARS-12/41):
 * the storefront's one generic login refusal (EARS-16), no record kept.
 */
const STEP_REVOKED = "invalid credentials";

/** The request facts the sign-in host decides on — all taken from the browser's own request. */
export interface HostRequest {
  readonly cookies: Readonly<Record<string, string>>;
  readonly fingerprint: string;
  /** The client IP the sign-in-host server forwards (the entry's per-IP buckets, req. 9). */
  readonly ip: string;
  /** The edge-resolved ASN (`x-asn`), absent in dev — the interactive entry's per-ASN window. */
  readonly asn?: string | undefined;
}

export type EntryOutcome =
  | {
      readonly body: SignInHostEntryResponse;
      readonly setCookies: string[];
    }
  /**
   * 003 EARS-13: an entry that is not a storefront's silent check met the
   * `sign-in-host:entry` ceiling — the shared generic 429.
   */
  | { readonly throttled: RateLimitRefusal };

export interface StepOutcome {
  readonly url: string;
  readonly setCookies: string[];
}

/** A form post that passed ADR-0015 §4 req. 3: its state and the cookie keying it. */
export interface CheckedForm {
  readonly state: FormState;
  readonly formCookieId: string;
}

/** What the entry found behind the browser's sign-in-host cookie (its log line). */
type LiveRecordOutcome =
  | "no-cookie"
  | "no-row"
  | "foreign"
  | "expired"
  | "idle"
  | "revoked"
  | "record";

/**
 * 003 EARS-5 (amended) / 60 / 64 / 66 / 67 / 68 / 71 — the sign-in host's
 * decisions: what an auth request navigation renders or where it goes, and
 * what a successful credential step does with its session (replace the
 * shared record, finalise the auth request — never a storefront session).
 */
@Injectable()
export class SignInHostService {
  private readonly logger = new Logger(SignInHostService.name);

  constructor(
    @Inject(SIGN_IN_HOST_SETTINGS)
    private readonly settings: SignInHostSettings | null,
    @Inject(SIGN_IN_HOST_IDP) private readonly hostIdp: SignInHostIdp,
    @Inject(SIGN_IN_HOST_STATE_STORE)
    private readonly state: SignInHostStateStore,
    @Inject(IDP_CLIENT) private readonly idp: IdpClient,
    @Inject(SIGN_IN_HOST_CLOCK) private readonly clock: SignInHostClock,
    @Inject(SignInHostRecordStore)
    private readonly records: SignInHostRecordStore,
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(RateLimitService) private readonly limiter: RateLimitService,
  ) {}

  /** The module is disabled until every sign-in-host key is set: 404, as if the route did not exist. */
  private enabled(): SignInHostSettings {
    if (!this.settings) throw new NotFoundException();
    return this.settings;
  }

  /** The 404 gate alone, for routes whose work is the shared auth surface. */
  assertEnabled(): void {
    this.enabled();
  }

  /**
   * `GET /v1/sign-in-host/entry` — one auth-request navigation.
   */
  async entry(
    authRequest: string | undefined,
    req: HostRequest,
    cookieNames: { record: string; form: string },
  ): Promise<EntryOutcome> {
    const settings = this.enabled();
    const setCookies: string[] = [];
    const wellFormed =
      authRequest !== undefined && AUTH_REQUEST_ID.test(authRequest);
    // 003 EARS-13 / EARS-63 (f), ADR-0015 §4 req. 9 — the limit answers before
    // any read (form state, Zitadel). Every entry first takes a
    // `sign-in-host:entry` unit on the per-IP and per-ASN windows, keyed as the
    // storefront entry's so one origin meets one ceiling on both hosts.
    const decision = await this.limiter.consume({
      ip: req.ip,
      asn: req.asn,
      scope: SIGN_IN_HOST_ENTRY_RATE_LIMIT_SCOPE,
    });
    // Past a tripped entry limit only a silent check may still proceed (to its
    // `login_required`), and whether this is one is known only from Zitadel's
    // auth request — so that read is bought with a `oidc:silent-check` unit
    // up front: reads past the trip stay within the silent bucket's per-IP
    // ceiling, and with both spent the entry is the 429 without any read.
    const silentUnitTaken =
      !decision.allowed &&
      wellFormed &&
      (await this.limiter.tryConsume({
        ip: req.ip,
        scope: STOREFRONT_SILENT_CHECK_RATE_LIMIT_SCOPE,
      }));
    if (!decision.allowed && !silentUnitTaken) {
      return { throttled: decision.refusal };
    }

    const priorFormId = req.cookies[cookieNames.form];
    const prior = priorFormId ? await this.state.getForm(priorFormId) : null;
    // EARS-66 / EARS-67: anything that names no live auth request goes back to
    // the storefront this browser's form state recorded — from the fixed map,
    // never a URL parameter — or, with nothing recorded, to the doctor one.
    const back = (): EntryOutcome => ({
      body: {
        action: "redirect",
        url: settings.loginUrls[prior?.storefront ?? "doctor"],
      },
      setCookies,
    });

    const request = wellFormed
      ? await this.hostIdp.readAuthRequest(authRequest)
      : null;
    // The bucket is chosen from the auth request Zitadel holds, never from the
    // query: a storefront's `prompt=none` request counts in the silent bucket
    // only; every other entry (interactive, unreadable, a client outside the
    // map) keeps its `sign-in-host:entry` unit.
    const silent =
      request !== null &&
      settings.clients.has(request.clientId) &&
      request.prompt.includes("none");
    if (!decision.allowed && !silent) return { throttled: decision.refusal };
    if (decision.allowed && silent) {
      // The silent check gives its per-IP entry unit back. The per-ASN unit
      // stays charged: the limiter refunds per-IP units only.
      await this.limiter.refundIpUnit(
        req.ip,
        decision.receipt.ipWindowResetAtMs,
        SIGN_IN_HOST_ENTRY_RATE_LIMIT_SCOPE,
      );
    }
    if (!request) return back();

    // EARS-60: a client outside the fixed map — the admin client among them —
    // gets `access_denied` and no form; it never touches the record.
    const storefront = settings.clients.get(request.clientId);
    if (!storefront) {
      const url = await this.hostIdp.finaliseWithError(
        request.id,
        "access_denied",
      );
      return {
        body: { action: "redirect", url: url ?? settings.loginUrls.doctor },
        setCookies,
      };
    }

    // 003 EARS-63 / EARS-64 — one line per entry, at its decision: the record
    // the browser met (`unread` when the limit answered first, `unused` when a
    // usable record could not answer this entry, `refused` when Zitadel no
    // longer honoured it) and how the entry ended. No identifier: the
    // storefront, the prompt kind and the two outcomes only.
    const promptKind = request.prompt.includes("none") ? "none" : "interactive";
    const logEntry = (
      record: LiveRecordOutcome | "unread" | "unused" | "refused",
      result: "limited" | "finalised" | "login_required" | "form",
    ) =>
      this.logger.log(
        `entry storefront=${storefront} prompt=${promptKind} record=${record} result=${result}`,
      );

    // 003 EARS-63 (f), ADR-0015 §4 req. 9 — every entry of a `prompt=none`
    // auth request counts in the silent path's own per-IP bucket (once: a read
    // past the entry trip already took its unit above); a limited
    // one finalises with `login_required`, so the storefront callback ends it
    // as a guest render, never an error.
    if (
      silent &&
      !silentUnitTaken &&
      !(await this.limiter.tryConsume({
        ip: req.ip,
        scope: STOREFRONT_SILENT_CHECK_RATE_LIMIT_SCOPE,
      }))
    ) {
      const url = await this.hostIdp.finaliseWithError(
        request.id,
        "login_required",
      );
      logEntry("unread", "limited");
      return {
        body: {
          action: "redirect",
          url: url ?? settings.loginUrls[storefront],
        },
        setCookies,
      };
    }

    // EARS-71: the intent is spent on this read whatever happens next. A
    // reload of the same auth request (EARS-44 amended), and a hop between its
    // doors, re-render the method and the event target the spent intent
    // opened, from this browser's own form state for THIS auth request —
    // never its hand-off, so nothing is sent again; the event's card stays.
    const fresh = await resolveEntryIntent(
      this.state,
      request.loginHint,
      request.clientId,
    );
    const intent = fresh ?? reloadedIntent(prior, request.id);
    const handoffSpent =
      Boolean(fresh?.handoff) ||
      (!fresh && prior?.authRequestId === request.id && !!prior.handoffSpent);

    const now = this.clock();
    const live = await this.liveRecord(
      req.cookies[cookieNames.record],
      req.fingerprint,
      now,
      setCookies,
    );

    // Only a fresh intent names the door: Zitadel's arrival on `/login` opens
    // the door the entry chose. A re-render's door is the auth request's own
    // (`prompt=create` or login) — off `/login` its path fixes it anyway — so a
    // kept event target never turns a hop back to `/login` into the reset door.
    const door: SignInHostDoor =
      fresh?.door ?? (request.prompt.includes("create") ? "register" : "login");
    // A form-only entry — registration, reset — and the EARS-68
    // fresh-credential asks all render the form even with a record.
    const recordMayAnswer =
      live.record !== null &&
      door === "login" &&
      !freshCredentialAsked({
        prompt: request.prompt,
        maxAgeSeconds: request.maxAgeSeconds,
        lastCredentialAt: live.record.record.lastCredentialAt,
        now,
      }) &&
      // EARS-44 (amended), design lead decisions (2)/(3): a hand-off intent
      // uses the live record only when its LIVE reference names the record's
      // own account — a read-only peek (the `/own` logic against the record's
      // subject: nothing redeemed, no code sent). A refused or foreign
      // reference never rides the record, whosever it is: the form renders
      // and an accepted code replaces the record.
      // A reload of a hand-off form keeps that rule: the record never answers.
      !(!fresh && handoffSpent) &&
      (!intent?.handoff ||
        (await this.auth.isOwnLoginHandoff(
          intent.handoff,
          live.record.record.session.sub,
        ))) &&
      // EARS-5/64: an account whose confirmation is not finished signs in by a
      // code, so its record answers nothing until then.
      !(await this.auth.confirmationUnfinished(live.record.record.session.sub));
    let recordOutcome: Parameters<typeof logEntry>[0] =
      live.record && !recordMayAnswer ? "unused" : live.outcome;
    if (live.record && recordMayAnswer) {
      const { cookieId, record } = live.record;
      // EARS-64: a live record answers at once, without a form.
      const url = await this.hostIdp.finaliseWithSession(
        request.id,
        record.session,
      );
      if (url) {
        await this.records.touchFinalised(cookieId, now);
        logEntry(recordOutcome, "finalised");
        return { body: { action: "redirect", url }, setCookies };
      }
      // Zitadel no longer honours the session: the browser is signed out.
      await this.drop(cookieId, record.session, setCookies);
      recordOutcome = "refused";
    }

    // EARS-68: a silent check with no usable record is `login_required`.
    if (request.prompt.includes("none")) {
      const url = await this.hostIdp.finaliseWithError(
        request.id,
        "login_required",
      );
      logEntry(recordOutcome, "login_required");
      return {
        body: {
          action: "redirect",
          url: url ?? settings.loginUrls[storefront],
        },
        setCookies,
      };
    }

    logEntry(recordOutcome, "form");
    // Render: fresh form state under a fresh cookie (req. 3), recording the
    // storefront for a later stale request (EARS-66).
    const formId = newOpaqueId();
    const csrf = newOpaqueId();
    await this.state.putForm(
      formId,
      {
        csrfToken: csrf,
        storefront,
        authRequestId: request.id,
        intent,
        ...(handoffSpent ? { handoffSpent: true as const } : {}),
        // 003 EARS-24/39: the register door reaches its code step by a full
        // page load, i.e. a new render; the password this browser proved for
        // THIS auth request moves to the fresh form state with it.
        ...(prior?.proven?.authRequestId === request.id
          ? { proven: prior.proven }
          : {}),
      },
      FORM_STATE_TTL_SECONDS,
    );
    if (priorFormId) await this.state.deleteForm(priorFormId);
    setCookies.push(formCookie(formId));
    return {
      body: {
        action: "render",
        storefront,
        door,
        authRequest: request.id,
        csrf,
        ...(intent ? { intent: publicIntent(intent) } : {}),
      },
      setCookies,
    };
  }

  /**
   * ADR-0015 §4 req. 3 / EARS-70 server half — a form post is honoured only as
   * a same-origin `POST` from the sign-in host: `Origin` equal to the host's
   * own origin, `Sec-Fetch-Site: same-origin` when the browser sends it, and a
   * CSRF token equal to the one bound to the pre-existing form-state cookie for
   * this very auth request. Every miss is the one 403.
   */
  async checkFormPost(input: {
    origin: string | undefined;
    secFetchSite: string | undefined;
    formCookieId: string | undefined;
    csrf: string;
    authRequest: string;
  }): Promise<CheckedForm> {
    const settings = this.enabled();
    if (input.origin !== settings.hostOrigin)
      throw new ForbiddenException(FORM_REFUSED);
    if (
      input.secFetchSite !== undefined &&
      input.secFetchSite !== "same-origin"
    )
      throw new ForbiddenException(FORM_REFUSED);
    if (!input.formCookieId) throw new ForbiddenException(FORM_REFUSED);
    const state = await this.state.getForm(input.formCookieId);
    if (
      !state ||
      !sameSecret(state.csrfToken, input.csrf) ||
      state.authRequestId !== input.authRequest
    ) {
      throw new ForbiddenException(FORM_REFUSED);
    }
    return { state, formCookieId: input.formCookieId };
  }

  /**
   * EARS-24 (amended) — a registration-door post is honoured only on the route
   * of the storefront the form state recorded (chosen by the auth request's
   * `client_id`, never by the browser), so each storefront's own field set,
   * consents and consent versions are the ones stamped.
   */
  assertStorefront(form: CheckedForm, storefront: SignInHostStorefront): void {
    if (form.state.storefront !== storefront)
      throw new ForbiddenException(FORM_REFUSED);
  }

  /**
   * 003 EARS-24/39/41 — this form proved the password of the account `sub`: a
   * registration on it CREATED the account, or its password step accepted the
   * password while the e-mail is not confirmed. Record it in the form state
   * (bound to the host's form-state cookie and to this auth request, for the
   * form state's own lifetime), so the code step of the same browser is the warm
   * step (EARS-39). A registration that created nothing (an already-registered
   * address, EARS-16/23) records nothing.
   */
  async recordProvenPassword(
    form: CheckedForm,
    account: { sub: string; email: string } | null,
  ): Promise<void> {
    if (!account) return;
    await this.state.putForm(
      form.formCookieId,
      {
        ...form.state,
        proven: {
          sub: account.sub,
          email: account.email.trim().toLowerCase(),
          authRequestId: form.state.authRequestId,
          createdAt: this.clock().getTime(),
        },
      },
      FORM_STATE_TTL_SECONDS,
    );
  }

  /**
   * 003 EARS-39/41 — the account whose pre-verification password and phone the
   * code step keeps: the one this form recorded, for the same address and
   * the same auth request. Anything else (another browser, a cleared cookie, a
   * new auth request, another address) ⇒ `undefined`: the cold path.
   */
  provenAccount(form: CheckedForm, email: string): string | undefined {
    const r = form.state.proven;
    if (
      !r ||
      r.authRequestId !== form.state.authRequestId ||
      r.email !== email.trim().toLowerCase()
    )
      return undefined;
    return r.sub;
  }

  /** Spend the recorded proof once its code step was accepted (single use). */
  async spendProvenPassword(form: CheckedForm): Promise<void> {
    if (!form.state.proven) return;
    const live = await this.state.getForm(form.formCookieId);
    if (!live?.proven) return;
    const { proven: _spent, ...rest } = live;
    await this.state.putForm(form.formCookieId, rest, FORM_STATE_TTL_SECONDS);
  }

  /** The hand-off reference the form's spent intent carried (EARS-44 on the host), if any. */
  handoffOf(form: CheckedForm): string | undefined {
    return form.state.intent?.handoff;
  }

  /**
   * EARS-5 (amended) — what a successful credential step does with its checked
   * session, as the `accept` of the shared `AuthService` steps:
   *
   * 1. give the Zitadel session its explicit 30-day lifetime (fail closed);
   * 2. replace the record: terminate the old Zitadel session, delete its row,
   *    store the new one under a fresh cookie id (req. 5 fixation);
   * 3. finalise the auth request with the new session.
   *
   * No storefront session is minted here; that is the callback's redeem.
   */
  acceptInto(
    form: CheckedForm,
    req: HostRequest,
    recordCookieName: string,
  ): SessionAcceptor<StepOutcome> {
    const settings = this.enabled();
    // EARS-12 / EARS-41 — the credential instant is taken HERE, when the
    // controller builds the acceptor, i.e. BEFORE the credential check starts:
    // a check of the old password that races a revocation (a reset completing
    // elsewhere) is then stamped earlier than that revocation, never after it.
    const checkStartedAt = this.clock();
    return async (checked, step) => {
      // The ONE place the Zitadel session's lifetime is set: right after the
      // credential check, before the session reaches the record. Nothing later
      // on this session sets it again — a live record finalises authorizes
      // with `finaliseWithSession`, which carries no lifetime, and moves only
      // `lastFinalisedAt` (the idle clock), never `expiresAt` — so neither the
      // Zitadel session nor the record outlives 30 days from this step
      // (ADR-0015 §4; proven by the sign-in-host e2e «second use» case).
      const session = await this.hostIdp.setSessionLifetime(
        checked,
        SIGN_IN_HOST_SESSION_LIFETIME_SECONDS,
      );
      if (!session) {
        await this.idp.terminateSession(checked);
        this.logger.error(
          "sign-in host: the IdP refused the session lifetime; the step fails closed",
        );
        throw new HttpException(
          "sign-in temporarily unavailable",
          HttpStatus.SERVICE_UNAVAILABLE,
        );
      }
      const setCookies: string[] = [];
      const priorId = req.cookies[recordCookieName];
      if (priorId) {
        const prior = await this.records.find(priorId);
        if (prior) {
          // EARS-64: the replaced shared session ends everywhere — its Zitadel
          // session and every storefront session linked to it (EARS-10).
          await this.idp.terminateSession(prior.session);
          await this.sessions.revokeLinked(prior.session.zitadelSessionId);
        }
        await this.records.delete(priorId);
      }
      const now = this.clock();
      // A step that itself revoked the subject (reset, first verification) is
      // that revocation's one survivor: its record is stamped at the instant
      // its own fence was written, so only a LATER revocation ends it.
      const ownRevocation = step?.subjectRevokedAt;
      const credentialAt = ownRevocation ?? checkStartedAt;
      const cookieId = newOpaqueId();
      const expiresAt = recordExpiresAt(credentialAt);
      await this.records.insert(cookieId, {
        session,
        fingerprint: req.fingerprint,
        lastCredentialAt: credentialAt,
        expiresAt,
      });
      // The revocation's delete may have run before this insert: read its
      // fence again now that the row exists. A revocation at/after the
      // credential instant (strictly after one's own) ends this step.
      const revokedAt = await this.state.subjectRevokedAt(session.sub);
      if (
        revokedAt &&
        (ownRevocation
          ? revokedAt.getTime() > credentialAt.getTime()
          : revokedAt.getTime() >= credentialAt.getTime())
      ) {
        await this.records.delete(cookieId);
        await this.idp.terminateSession(session);
        throw new UnauthorizedException(STEP_REVOKED);
      }
      setCookies.push(
        recordCookie(cookieId, recordCookieMaxAgeSeconds(expiresAt, now)),
      );
      // No answer in time ends as a refusal does (#4883): the credential was
      // accepted and the record holds the session.
      const url = await this.hostIdp
        .finaliseWithSession(form.state.authRequestId, session)
        .catch((error: unknown) => {
          if (isDeadlineFailure(error)) return null;
          throw error;
        });
      // EARS-66: the auth request went stale while the person typed — the
      // record stands (they are signed in on the host), the browser goes back
      // to the storefront that started it.
      return {
        url: url ?? settings.loginUrls[form.state.storefront],
        setCookies,
      };
    };
  }

  /**
   * The cookie id and record behind `cookieId`, if it may answer this
   * request, and the outcome the entry logs: `no-cookie`, `no-row`, `foreign`
   * (a foreign fingerprint), `expired` (its 30-day end), `idle`, `revoked` or
   * `record`.
   */
  private async liveRecord(
    cookieId: string | undefined,
    fingerprint: string,
    now: Date,
    setCookies: string[],
  ): Promise<{
    outcome: LiveRecordOutcome;
    record: { cookieId: string; record: SignInHostRecord } | null;
  }> {
    if (!cookieId) return { outcome: "no-cookie", record: null };
    const record = await this.records.find(cookieId);
    if (!record) {
      setCookies.push(clearRecordCookie());
      return { outcome: "no-row", record: null };
    }
    const verdict = recordVerdict(record, now, fingerprint);
    if (verdict === "foreign" || verdict === "expired") {
      // EARS-64: foreign fingerprint or the 30-day end — deleted, its Zitadel
      // session terminated, the browser treated as signed out.
      await this.drop(cookieId, record.session, setCookies);
      return { outcome: verdict, record: null };
    }
    // EARS-12 / EARS-41: every session of the subject was revoked after this
    // record's credential step — a row that survived the revocation's delete
    // (a concurrent write) is signed out all the same.
    const revokedAt = await this.state.subjectRevokedAt(record.session.sub);
    if (revokedAt && record.lastCredentialAt.getTime() < revokedAt.getTime()) {
      await this.drop(cookieId, record.session, setCookies);
      return { outcome: "revoked", record: null };
    }
    if (verdict === "idle") {
      // EARS-64: the 7-day idle stops the record ANSWERING only — no silent
      // finalisation, the browser meets the form. The row and its cookie stay
      // and nothing is terminated or revoked (#4566): the storefront sessions
      // linked to its Zitadel session live on to their 30-day end, while the
      // record still holds that session — a credential step in this browser
      // replaces it (terminate + revoke linked, one shared session per
      // browser), and sign-out (EARS-10) and subject revocation (EARS-65)
      // still find and terminate it.
      return { outcome: verdict, record: null };
    }
    return { outcome: "record", record: { cookieId, record } };
  }

  private async drop(
    cookieId: string,
    session: IdpSession,
    setCookies: string[],
  ): Promise<void> {
    await this.idp.terminateSession(session);
    await this.sessions.revokeLinked(session.zitadelSessionId);
    await this.records.delete(cookieId);
    setCookies.push(clearRecordCookie());
  }

  /** The storefront `/login` a refused step falls back to. */
  loginUrlOf(storefront: SignInHostStorefront): string {
    return this.enabled().loginUrls[storefront];
  }
}

/**
 * 003 EARS-44 (amended) / EARS-71 — the intent a reload or door hop of the
 * SAME auth request re-renders: the door, method and event target the spent
 * intent opened, from this browser's own form state; never its hand-off
 * reference (owner Stage-B finding 2026-10-27, PR #3265: the card stays).
 */
function reloadedIntent(
  prior: FormState | null,
  authRequestId: string,
): EntryIntent | undefined {
  const spent = prior?.authRequestId === authRequestId ? prior.intent : null;
  if (!spent?.method && !spent?.eventTarget) return undefined;
  return {
    door: spent.door,
    ...(spent.method ? { method: spent.method } : {}),
    ...(spent.eventTarget ? { eventTarget: spent.eventTarget } : {}),
    clientId: spent.clientId,
  };
}

function publicIntent(intent: EntryIntent) {
  return {
    ...(intent.method ? { method: intent.method } : {}),
    ...(intent.eventTarget ? { eventTarget: intent.eventTarget } : {}),
    handoff: Boolean(intent.handoff),
  };
}

function sameSecret(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  return left.length === right.length && timingSafeEqual(left, right);
}
