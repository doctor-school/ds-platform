import {
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from "@nestjs/common";
import { and, desc, eq, or, sql } from "drizzle-orm";
import type {
  ConsentOrigin,
  DrizzleHandle,
  IntakeOrigin,
  RegistrationAnswers,
} from "@ds/db";
import { consentRecords, events, pointsPrices, registrations } from "@ds/db";
import {
  CONGRESS_PERSONAL_DATA_PURPOSE,
  isRegistrable,
  toCongressSignUpAnswers,
  type CongressSignUpAnswers,
  type CongressSignUpConsentPurpose,
  type CongressSignUpSubmittedAnswers,
  type CongressSignUpWindowRefusal,
  type EventLifecycleState,
} from "@ds/schemas";
import { PasswordlessAccounts } from "../auth/passwordless-accounts.js";
import {
  type EventLetterStart,
  MAILER,
  type Mailer,
} from "../mailer/mailer.types.js";
import { DRIZZLE_DB } from "../database/database.tokens.js";
import {
  resolveCongressSignUpSettings,
  resolveCongressSignUpWindow,
  type CongressSignUpSettings,
} from "./congress-signup.config.js";
import {
  CONGRESS_SIGN_UP_CLOCK,
  CONGRESS_SIGN_UP_ENV,
  type CongressSignUpClock,
  type CongressSignUpEnvReader,
} from "./congress-signup.tokens.js";

type Db = DrizzleHandle["db"];

/** The audited transaction {@link PasswordlessAccounts.createPasswordlessAccount} opens. */
type AccountTransaction = Parameters<
  Parameters<PasswordlessAccounts["createPasswordlessAccount"]>[1]
>[0];

/**
 * 044 EARS-5 — the contract's answers object must be storable in the
 * `registrations.answers` column WITHOUT a cast, checked HERE because this
 * service is the column's only writer.
 *
 * `@ds/db` mirrors `CongressSignUpAnswersSchema` by hand (it sits below
 * `@ds/schemas` in the dependency order and declines the inversion), so the two
 * can drift. This assertion is where that drift becomes a compile error rather
 * than a runtime surprise in a jsonb column nobody reads until the roster does.
 */
type _CongressAnswersFitTheColumn =
  CongressSignUpAnswers extends RegistrationAnswers ? true : never;
const _congressAnswersFitTheColumn: _CongressAnswersFitTheColumn = true;
void _congressAnswersFitTheColumn;

/**
 * 044 — the ONE refusal every submitter gets when the intake cannot take a
 * submission for any reason other than the registration window.
 *
 * A misconfigured deployment and an event that is not registrable are two very
 * different facts, and the submitter is told neither. The endpoint is
 * unauthenticated, so a distinguishable refusal would let an outsider read the
 * state of a deployment. The operator gets the real reason in the server log.
 *
 * Whether the address already has an account is NOT one of the reasons: BOTH
 * paths are accepted (EARS-6 / EARS-7), which answers the «is this doctor on
 * the platform?» oracle more strongly than a shared refusal would.
 */
export const CONGRESS_SIGN_UP_UNAVAILABLE = {
  code: "sign-up-unavailable",
  message: "Заявка сейчас не может быть принята.",
} as const;

/** Canonical UUID shape — decides whether a desk event key can match `events.id`. */
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** EARS-5 / EARS-13 — the registrable event a submission is written against. */
interface RegistrableCongressEvent {
  id: string;
  title: string;
  start: EventLetterStart;
  /** The event's own venue, trimmed and non-blank (#2517). */
  venue: string;
}

/**
 * 044 EARS-35 — which door a congress submission came through. It is a
 * PARAMETER of the one intake, never a second intake: both doors run the same
 * account, registration, consent and confirmation-email steps below.
 *
 * - `site` — the public congress-site form (EARS-1): inside the configured
 *   window, for the configured event, an online consent.
 * - `desk` — a registrar's manual entry (EARS-35): no window (walk-ins arrive
 *   on the congress days, after the form has shut), for the event of the admin
 *   route (`eventKey`, id or slug — already admitted by the EARS-38 binding
 *   step), a consent captured on `paper`.
 *
 * The signed-in platform path (005 / 044 EARS-16) is not a door of this
 * use-case and writes no origin: it takes the column default `platform`.
 */
export type CongressIntake =
  | { origin: "site" }
  | { origin: "desk"; eventKey: string; consentOrigin: ConsentOrigin };

/**
 * What one intake did: the registration of the (account, event) pair, and
 * whether THIS call created it (`false` — the pair was already registered and
 * nothing was written, EARS-8). Whether the ACCOUNT existed before is
 * deliberately absent: it is recorded on the row (`account_created_by_intake`)
 * and answered to nobody — the public door answers one success state (EARS-7),
 * the desk names the registration and nothing more (EARS-35).
 */
export interface CongressIntakeOutcome {
  registrationId: string;
  created: boolean;
  /**
   * The account the registration is attached to — new or existing alike (044
   * EARS-7). The public door mints the 003 EARS-44 sign-in hand-off for it
   * (044 EARS-39); the desk does not.
   */
  accountId: string;
}

/** The human text of each window refusal (044 EARS-28). */
const WINDOW_REFUSAL_MESSAGES = {
  "not-yet-open": "Регистрация на конгресс ещё не открыта.",
  closed: "Регистрация на конгресс закрыта.",
} as const;

/**
 * 044 — the public congress intake, both account paths.
 *
 * The order of the checks is the design's, and it is load-bearing: the DTO pipe
 * has already validated the submission and the guards have already run the
 * captcha and the rate limiter, then the WINDOW is decided from the clock
 * alone — before the configuration is read, before the event is loaded and
 * before the account lookup — so a refusal outside the window is provably
 * identical for a known and an unknown address and provably writes nothing.
 *
 * Everything the accepted path writes (the `users` mirror where there is one to
 * write, the registration and its consent row) happens in ONE transaction,
 * opened by {@link PasswordlessAccounts.createPasswordlessAccount} and continued in the
 * callback this service passes it.
 *
 * That callback is ONE body for both account paths, not two branches: an address
 * the platform already knows and one it does not run exactly the same statements
 * in exactly the same order. This is what makes EARS-7's identical response true
 * by construction rather than by two code paths kept in sync — and it is why
 * `ON CONFLICT DO NOTHING` sits on the registration insert instead of a
 * preceding «is this pair already registered?» read: the uniqueness of
 * `(user_id, event_id)` is the database's invariant, and asking first would only
 * add a race the constraint already settles.
 */
@Injectable()
export class CongressSignUpService {
  private readonly logger = new Logger(CongressSignUpService.name);

  constructor(
    @Inject(DRIZZLE_DB) private readonly db: Db,
    @Inject(CONGRESS_SIGN_UP_CLOCK) private readonly now: CongressSignUpClock,
    @Inject(CONGRESS_SIGN_UP_ENV)
    private readonly readEnv: CongressSignUpEnvReader,
    @Inject(MAILER) private readonly mailer: Mailer,
    // Explicit, like every other parameter: the route-scan gate and the
    // api-client codegen boot under `tsx`, which emits no `design:paramtypes`.
    @Inject(PasswordlessAccounts)
    private readonly accounts: PasswordlessAccounts,
  ) {}

  /**
   * 044 EARS-1 / EARS-35 — take one congress submission through the door
   * `intake` names (see {@link CongressIntake}).
   */
  async signUp(
    request: CongressSignUpSubmittedAnswers,
    intake: CongressIntake,
  ): Promise<CongressIntakeOutcome> {
    // EARS-28 — the settings come FIRST because the window is one of them: the
    // window cannot be decided before the configuration that states it is
    // readable. A broken configuration therefore answers the one generic
    // refusal rather than a window refusal, which is the honest answer — «ещё
    // не открыта» would tell the submitter a date the deployment does not
    // actually have. Both still refuse before any side effect, which is what
    // EARS-28 requires of the window check.
    //
    // EARS-35 — the desk still reads the settings (the consent version it
    // stamps), but the window is the PUBLIC
    // form's and is not asked, and the event is the admin route's, not the
    // configured one.
    const settings = this.settingsOrRefuse();
    if (intake.origin === "site") this.assertInsideWindow(settings);
    const event =
      intake.origin === "site"
        ? await this.loadRegistrableEvent(settings.eventId)
        : await this.loadDeskEvent(intake.eventKey);
    const intakeOrigin: IntakeOrigin = intake.origin;
    const consentOrigin: ConsentOrigin | null =
      intake.origin === "desk" ? intake.consentOrigin : null;
    let outcome: CongressIntakeOutcome | undefined;

    const consent: {
      purpose: CongressSignUpConsentPurpose;
      version: string;
    }[] = [
      {
        purpose: CONGRESS_PERSONAL_DATA_PURPOSE,
        version: settings.consentVersion,
      },
    ];

    // Which account path this call took (new account vs an existing one) is
    // RECORDED on the registration row as `account_created_by_intake`, frozen by
    // `ON CONFLICT DO NOTHING` at the first submission. It is roster/audit data
    // only: since #2369 the confirmation email carries one copy for everyone
    // (EARS-13 production amendment), so nothing sent or answered branches on it.
    //
    // Nothing the participant may observe on the wire branches on the path
    // either (EARS-7) — the response is one success state for both.
    const account = await this.accounts.createPasswordlessAccount(
      {
        email: request.email,
        surname: request.surname,
        firstName: request.firstName,
        consent,
      },
      async (tx, userId, alreadyExisted) => {
        // EARS-5 / EARS-29: the typed answers, with the normalised contact
        // phone beside the typed one. `users.phone` is deliberately not
        // written — see `createPasswordlessAccount`.
        //
        // EARS-8: DO NOTHING, never DO UPDATE. The `(user_id, event_id)` unique
        // constraint says one registration RECORD per pair for all time, and the
        // FIRST submission is the one that registered the participant — a repeat
        // must not silently rewrite the answers an organiser is already reading
        // off the roster, nor move the registration instant.
        const [inserted] = await tx
          .insert(registrations)
          .values({
            userId,
            eventId: event.id,
            answers: toCongressSignUpAnswers(request),
            // Audit: the account path of the FIRST submission, kept by
            // `ON CONFLICT DO NOTHING` below; read by the roster, never by the
            // confirmation email (#2369).
            accountCreatedByIntake: !alreadyExisted,
            // EARS-35: the door of the FIRST submission, frozen with the rest
            // of the row by the same `ON CONFLICT DO NOTHING`.
            intakeOrigin,
          })
          .onConflictDoNothing({
            target: [registrations.userId, registrations.eventId],
          })
          .returning({ id: registrations.id });
        // EARS-8 — the pair was already registered: nothing was inserted, and
        // the existing row is the one the desk names (EARS-35).
        const registrationId =
          inserted?.id ??
          (await this.existingRegistrationId(tx, userId, event.id));
        outcome = {
          registrationId,
          created: inserted !== undefined,
          accountId: userId,
        };
        await this.recordConsentIfNewVersion(
          tx,
          userId,
          consent,
          consentOrigin,
        );
      },
    );

    // EARS-11: the transaction above has COMMITTED by the time
    // `createPasswordlessAccount` resolves, and the dispatch below is started
    // and not awaited - so the response is never delayed by the relay and can
    // never be turned into a refusal by it.
    this.dispatchConfirmationEmail({
      userId: account.userId,
      eventId: event.id,
      email: request.email,
      eventTitle: event.title,
      eventStart: event.start,
      eventVenue: event.venue,
    });

    if (!outcome) throw new Error("intake transaction produced no outcome");
    return outcome;
  }

  /** EARS-8 — the id of the registration the pair already has. */
  private async existingRegistrationId(
    tx: AccountTransaction,
    userId: string,
    eventId: string,
  ): Promise<string> {
    const [row] = await tx
      .select({ id: registrations.id })
      .from(registrations)
      .where(
        and(
          eq(registrations.userId, userId),
          eq(registrations.eventId, eventId),
        ),
      )
      .limit(1);
    if (!row) throw new Error("registration conflict without a registration");
    return row.id;
  }

  /**
   * 044 EARS-11 / EARS-12 - send the confirmation email off the response path
   * and record which way it went.
   *
   * Three properties, and each is why a line of this method looks the way it
   * does:
   *
   * 1. **It is started, never awaited** (the `void (async ...)()` of
   *    `AuthService.dispatchEmail`). A relay that is slow, unreachable or
   *    hostile must not be able to hold a committed registration's response
   *    open, and must not be able to fail it.
   * 2. **It reads the row back before sending.** The re-select is what makes
   *    EARS-12's "no second email" true: a participant who submits the form
   *    twice hits `ON CONFLICT DO NOTHING` on the registration, so the only
   *    record of the first dispatch is the column - and a `sent` there ends
   *    this method before the mailer is touched. A `failed` (or a `NULL` left
   *    by an interrupted first attempt) re-dispatches, which is the feature's
   *    ENTIRE recovery mechanism: no outbox, no scheduled sweep, the
   *    participant resubmitting (design section "Mail failure"). A re-send
   *    carries the same single copy as the first attempt - the email takes no
   *    input from the account path (EARS-13 production amendment, #2369), so
   *    the row's `account_created_by_intake` is not read here.
   * 3. **Every failure is swallowed, none is lost.** A relay rejection becomes
   *    `failed` on the row - a fact the roster can show and the next submission
   *    can act on - rather than a log line nobody reads. The outer `catch` is
   *    for the case where even that write fails: there is no caller left to
   *    tell, and an unhandled rejection off the response path would take the
   *    process down for a registration that is safely committed.
   *
   * The recorded instant is the moment the OUTCOME was known, not the moment
   * the send started: it is what a registrar reads as "when did we last try".
   */
  private dispatchConfirmationEmail(input: {
    userId: string;
    eventId: string;
    email: string;
    eventTitle: string;
    eventStart: EventLetterStart;
    eventVenue: string;
  }): void {
    const registrationRow = and(
      eq(registrations.userId, input.userId),
      eq(registrations.eventId, input.eventId),
    );

    void (async () => {
      try {
        const [existing] = await this.db
          .select({
            status: registrations.confirmationMailStatus,
          })
          .from(registrations)
          .where(registrationRow)
          .limit(1);

        // No row means the registration this mail is about does not exist -
        // nothing to confirm, and nothing to record an outcome on.
        if (!existing) return;
        if (existing.status === "sent") return;

        let status: "sent" | "failed" = "sent";
        try {
          await this.mailer.sendCongressRegistrationConfirmation({
            email: input.email,
            account: { userId: input.userId },
            eventTitle: input.eventTitle,
            eventStart: input.eventStart,
            eventVenue: input.eventVenue,
          });
        } catch {
          // The mailer's own diagnostics already carry the sanitized provider
          // outcome; re-logging the error here risks putting the recipient
          // address or provider text in a log line, and adds nothing.
          status = "failed";
          this.logger.warn(
            `congress confirmation email rejected for event ${input.eventId}`,
          );
        }

        // A `sent` outcome is written unconditionally; a `failed` one only
        // while the row is not already `sent`. Two dispatches for the same
        // registration can overlap — the participant double-submits, or
        // resubmits while a slow first attempt is still in the relay — and
        // without the predicate the loser's rejection would overwrite the
        // winner's success, turning a delivered email into a `failed` the
        // roster shows and the next submission re-sends on.
        await this.db
          .update(registrations)
          .set({
            confirmationMailStatus: status,
            confirmationMailAt: new Date(),
          })
          .where(
            status === "sent"
              ? registrationRow
              : and(
                  registrationRow,
                  sql`${registrations.confirmationMailStatus} IS DISTINCT FROM 'sent'`,
                ),
          );
      } catch {
        this.logger.warn(
          `congress confirmation email outcome could not be recorded for event ${input.eventId}`,
        );
      }
    })();
  }

  /**
   * EARS-8 / EARS-9 / EARS-10 — the consent ledger for this submission.
   *
   * Exactly ONE consent row per ACCEPTANCE, never one per submission: a
   * participant who sends the form twice agreed once, and a second identical row
   * would make an append-only ledger read as two separate acts of consent. A row
   * is written only when this pair has none yet, or when the version the server
   * publishes today differs from the one last recorded — in that case it IS a
   * fresh act of consent, to a different text, and belongs in the ledger as its
   * own row BESIDE (never instead of) the earlier one.
   *
   * The comparison is against the LATEST recorded row rather than «any row at
   * this version», so a participant who accepted v1, then v2, and then meets a
   * republished v1 is recorded as having accepted v1 again. `consent_records`
   * carries no unique constraint by design (ADR-0003 design §3.6 rule 4 — it is
   * legal evidence, and two acceptances of the same version at two instants are
   * two facts), so the idempotency of a repeat submission is THIS read, inside
   * the transaction the caller opened, and not a constraint.
   *
   * That makes the guarantee SEQUENTIAL, and deliberately so: two submissions
   * for the same participant racing under READ COMMITTED can both read «no row
   * at this version» and both insert, so a double-click can leave two identical
   * acceptance rows. For an append-only legal ledger that is a truthful record
   * of two submitted acceptances rather than a defect — nothing downstream
   * counts rows and the VERSION is what is read back — and closing it would
   * take either a constraint this ledger's own design rejects or a lock on the
   * participant row taken by every intake request. It is an open item on the
   * feature, not a promise this method silently makes.
   *
   * The medical-worker declaration is neither recorded nor demanded on this
   * surface (EARS-10): the only purposes written are the caller's.
   */
  private async recordConsentIfNewVersion(
    tx: AccountTransaction,
    userId: string,
    consent: readonly {
      purpose: CongressSignUpConsentPurpose;
      version: string;
    }[],
    // EARS-35 — `paper` for a desk-recorded consent, `null` (the column's
    // «online») for the site form. It marks HOW a new acceptance row was
    // captured; it is not part of the «same version already recorded?» rule —
    // one consent per version, whichever way it was captured.
    origin: ConsentOrigin | null,
  ): Promise<void> {
    for (const c of consent) {
      const [latest] = await tx
        .select({ version: consentRecords.version })
        .from(consentRecords)
        .where(
          and(
            eq(consentRecords.userId, userId),
            eq(consentRecords.purpose, c.purpose),
          ),
        )
        .orderBy(desc(consentRecords.capturedAt))
        .limit(1);

      if (latest?.version === c.version) continue;

      await tx.insert(consentRecords).values({
        userId,
        purpose: c.purpose,
        version: c.version,
        origin,
      });
    }
  }

  /** EARS-28 — the configured window against the clock, before any side effect. */
  private assertInsideWindow(settings: CongressSignUpSettings): void {
    const window = resolveCongressSignUpWindow(this.now(), {
      opensAt: settings.windowOpensAt,
      closesAt: settings.windowClosesAt,
    });
    if (window.state === "open") return;

    const refusal: CongressSignUpWindowRefusal =
      window.state === "not-yet-open"
        ? {
            code: "not-yet-open",
            message: WINDOW_REFUSAL_MESSAGES["not-yet-open"],
            opensAt: window.opensAt,
          }
        : { code: "closed", message: WINDOW_REFUSAL_MESSAGES.closed };

    throw new UnprocessableEntityException(refusal);
  }

  /** EARS-5 / EARS-9 / EARS-28 — the whole configured intake, or a refusal. */
  private settingsOrRefuse(): CongressSignUpSettings {
    const resolved = resolveCongressSignUpSettings(this.readEnv());
    if (!resolved.ok) {
      this.logger.error(
        `congress sign-up refused: configuration problem (${resolved.reason})`,
      );
      throw new UnprocessableEntityException(CONGRESS_SIGN_UP_UNAVAILABLE);
    }
    return resolved.settings;
  }

  /**
   * EARS-5 — the configured event must exist and be registrable BEFORE an
   * account is created, so a misconfigured event id cannot leave a credential-
   * less account behind with no registration to justify it.
   *
   * EARS-13 - it also returns the title, the start instant and the venue, read
   * on the SAME hop rather than by the mail dispatch a moment later. That
   * dispatch runs off the response path, where a second query would be a second
   * thing able to fail after the participant has already been told "accepted";
   * reading them here also guarantees the mail describes the very event the
   * registration was checked against.
   *
   * EARS-13 (#2517) - the venue is the EVENT's (`events.venue`, set in the
   * admin event form), and an event without one is refused here, BEFORE any
   * side effect, through the same generic refusal as an unregistrable event:
   * the venue is only read once the registration has committed and the mail is
   * being built, so an event nobody gave a venue would otherwise register
   * participants and only then discover it cannot tell them where to come.
   * Failing closed keeps «accepted» meaning «and you will be told where».
   */
  private async loadRegistrableEvent(
    eventId: string,
  ): Promise<RegistrableCongressEvent> {
    const [event] = await this.db
      .select({
        id: events.id,
        state: events.state,
        title: events.title,
        startsAt: events.startsAt,
        participationFormat: events.participationFormat,
        venueTimeZone: events.venueTimeZone,
        venue: events.venue,
      })
      .from(events)
      // #2466 — a retired event takes no registration on any path.
      .where(and(eq(events.id, eventId), eq(events.recordStatus, "active")))
      .limit(1);

    if (!event || !isRegistrable(event.state as EventLifecycleState)) {
      this.logger.error(
        `congress sign-up refused: configured event ${eventId} is ${
          event ? `in state ${event.state}` : "absent"
        }`,
      );
      throw new UnprocessableEntityException(CONGRESS_SIGN_UP_UNAVAILABLE);
    }

    const venue = event.venue?.trim();
    if (venue == null || venue === "") {
      this.logger.error(
        `congress sign-up refused: event ${eventId} has no venue (set «Место проведения» in the admin event form)`,
      );
      throw new UnprocessableEntityException(CONGRESS_SIGN_UP_UNAVAILABLE);
    }

    // 044 EARS-41 (#3810) — this intake is out of the spend
    // path. An email is enough to submit it, so running the points engine here
    // would let anyone hold or debit an existing doctor's Pul by typing that
    // doctor's address, and a threshold / reserve-limit / phone refusal would
    // tell a stranger that account's balance state. An event the 025 price
    // list prices above zero Pul is therefore refused with the same generic
    // refusal as an unregistrable event — it depends only on the event, never
    // on the email — before any account or registration; a priced item is
    // registered only through the authenticated doctor path (005). Unpriced
    // events (every congress event today) report nothing to points.
    const [price] = await this.db
      .select({ pulCost: pointsPrices.pulCost })
      .from(pointsPrices)
      .where(eq(pointsPrices.itemRef, event.id))
      .limit(1);
    if (price && price.pulCost > 0) {
      this.logger.error(
        `congress sign-up refused: event ${eventId} is priced in the 025 price list (a priced item registers only through the authenticated doctor path)`,
      );
      throw new UnprocessableEntityException(CONGRESS_SIGN_UP_UNAVAILABLE);
    }

    return {
      id: event.id,
      title: event.title,
      start: {
        startsAt: event.startsAt,
        participationFormat: event.participationFormat,
        venueTimeZone: event.venueTimeZone,
      },
      venue,
    };
  }

  /**
   * EARS-35 — the desk's event: the admin route's `:idOrSlug`, already
   * admitted by the EARS-38 binding step. An unknown event is the admin
   * surface's 404 (the roster route's mapping); a known one that is not
   * registrable refuses exactly as the site intake does, before any account.
   */
  private async loadDeskEvent(
    eventKey: string,
  ): Promise<RegistrableCongressEvent> {
    const [found] = await this.db
      .select({ id: events.id })
      .from(events)
      .where(
        and(
          UUID_RE.test(eventKey)
            ? or(eq(events.id, eventKey), eq(events.slug, eventKey))
            : eq(events.slug, eventKey),
          // #2466 — a retired event is the desk's 404, like an unknown one.
          eq(events.recordStatus, "active"),
        ),
      )
      .limit(1);
    if (!found) throw new NotFoundException("event not found");
    return this.loadRegistrableEvent(found.id);
  }
}
