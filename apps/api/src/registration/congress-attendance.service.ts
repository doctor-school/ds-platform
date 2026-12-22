import {
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from "@nestjs/common";
import {
  CONGRESS_DAY_UNKNOWN,
  type CongressAttendanceResponse,
} from "@ds/schemas";
import { resolveCongressEventDays } from "../congress/congress-signup.config.js";
import {
  CONGRESS_SIGN_UP_ENV,
  type CongressSignUpEnvReader,
} from "../congress/congress-signup.tokens.js";
import { eventMoscowDays } from "./event-days.js";
import {
  type EventHeader,
  RegistrationRepository,
} from "./registration.repository.js";

/** The machine code of the «congress days not configured» refusal. */
export const CONGRESS_DAYS_UNCONFIGURED = "CONGRESS_DAYS_UNCONFIGURED" as const;

/**
 * 044 EARS-34 — the registrar's per-day attendance: the days of an event, the
 * day check, and the mark itself.
 *
 * The configured congress event (`CONGRESS_SIGNUP_EVENT_ID`) has the days its
 * deployment declares; any other event has its own Moscow calendar days. The
 * configuration is read PER CALL through the congress module's own env reader
 * (`CONGRESS_SIGN_UP_ENV`) with the same validation the intake applies — one
 * reader, one rule.
 *
 * Who marked a participant, and when, is not stored here: the write runs in the
 * request audit context and the 010 trigger on `registration_attendance`
 * appends the ledger row naming the acting registrar with source `admin-ui`.
 */
@Injectable()
export class CongressAttendanceService {
  private readonly logger = new Logger(CongressAttendanceService.name);

  // Explicit @Inject tokens — the API boots under `tsx`, which emits no
  // `design:paramtypes`.
  constructor(
    @Inject(RegistrationRepository)
    private readonly repo: RegistrationRepository,
    @Inject(CONGRESS_SIGN_UP_ENV)
    private readonly readEnv: CongressSignUpEnvReader,
  ) {}

  /**
   * The event `eventKey` addresses together with its days, ascending;
   * `undefined` when there is no such event.
   */
  async findEventWithDays(
    eventKey: string,
  ): Promise<{ event: EventHeader; days: readonly string[] } | undefined> {
    const event = await this.repo.findEventHeader(eventKey);
    return event && { event, days: this.daysOf(event) };
  }

  /**
   * The one answer to «which days does this event have». An ordinary event
   * never depends on the congress configuration. For the configured congress a
   * deployment without a usable `CONGRESS_SIGNUP_EVENT_DAYS` cannot answer, so
   * the desk's attendance surfaces refuse (503) rather than render a roster
   * with no day to mark; the reason goes to the server log.
   */
  private daysOf(event: EventHeader): readonly string[] {
    const env = this.readEnv();
    if (env.CONGRESS_SIGNUP_EVENT_ID?.toLowerCase() !== event.id) {
      return eventMoscowDays(event.startsAt, event.durationMin);
    }
    const resolved = resolveCongressEventDays(env.CONGRESS_SIGNUP_EVENT_DAYS);
    if (!resolved.ok) {
      this.logger.error(
        `congress attendance refused: configuration problem (${resolved.reason})`,
      );
      throw new ServiceUnavailableException({
        code: CONGRESS_DAYS_UNCONFIGURED,
        message: "Дни конгресса не настроены.",
      });
    }
    return resolved.days;
  }

  /** 422 `CONGRESS_DAY_UNKNOWN` unless `day` is one of the event's `days`. */
  assertEventDay(day: string, days: readonly string[]): void {
    if (!days.includes(day)) {
      throw new UnprocessableEntityException({
        code: CONGRESS_DAY_UNKNOWN,
        message: "Эта дата не является днём мероприятия.",
      });
    }
  }

  /**
   * Set `registrationId`'s attendance on `day`, one of the event's days. A
   * registration that is not one of `eventKey`'s — or an event that does not
   * exist — is the same 404.
   *
   * On a day the event no longer has, a stored mark can only be cleared; to set
   * one, or to clear a day that never had one, is the 422.
   */
  async mark(
    eventKey: string,
    registrationId: string,
    day: string,
    present: boolean,
  ): Promise<CongressAttendanceResponse> {
    const found = await this.findEventWithDays(eventKey);
    if (!found) throw new NotFoundException("registration not found");
    const clearsFormerDay =
      !present &&
      !found.days.includes(day) &&
      (await this.repo.hasAttendanceMark(found.event.id, registrationId, day));
    if (!clearsFormerDay) this.assertEventDay(day, found.days);
    const stored = await this.repo.setAttendance(
      found.event.id,
      registrationId,
      day,
      present,
    );
    if (!stored) throw new NotFoundException("registration not found");
    return { registrationId, day, present };
  }
}
