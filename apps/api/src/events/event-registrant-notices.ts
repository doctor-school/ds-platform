import { Inject, Injectable, Logger } from "@nestjs/common";
import { type DrizzleHandle, type Event, users } from "@ds/db";
import { inArray } from "drizzle-orm";
import { DRIZZLE_DB } from "../database/database.tokens.js";
import {
  MAILER,
  type Mailer,
  type MailRecipient,
} from "../mailer/mailer.types.js";
import {
  academyPublicOrigin,
  doctorStorefrontOrigin,
} from "../taxonomy/doctor-storefront-origin.js";
import { ACADEMY_ROUTES, DOCTOR_ROUTES } from "./host-routes.js";
import type {
  CancelledRegistrants,
  EventStartChange,
} from "./events.repository.js";

/** 007 EARS-20 — what one committed reschedule's letters are sent from. */
export interface EventRescheduledNotice {
  event: Pick<Event, "slug" | "title" | "audience">;
  change: Pick<
    EventStartChange,
    | "from"
    | "to"
    | "fromZone"
    | "toZone"
    | "fromCity"
    | "toCity"
    | "registrants"
  >;
}

/**
 * 007 EARS-21 — what one committed `published → cancelled` move's letters are
 * sent from: the committed row (its title, start and public text — the
 * internal category is never read) and the recipients claimed at the commit.
 */
export interface EventCancelledNotice {
  event: Pick<
    Event,
    | "slug"
    | "title"
    | "audience"
    | "startsAt"
    | "participationFormat"
    | "venueTimeZone"
    | "cancellationPublicText"
  >;
  registrants: CancelledRegistrants;
}

/**
 * 007 «Letters» (007-design) — the one sender of the letters to an event's
 * registrants: EARS-20 the reschedule letter, EARS-21 the cancellation letter.
 * The recipients were claimed in the command's transaction (`UpdateEvent` /
 * `CancelEvent` — the active registrations at the commit); this sender runs
 * after that commit and off the response path — the precedent of the 023 school-opened notice — so a slow
 * relay never holds the edit and no lookup or relay failure turns a committed
 * edit into a failed one. Each registrant's account email is resolved from
 * `users`; the link is the event page on the storefront the audience names
 * (`doctors` → the doctor storefront, `experts` → the Academy). A rejected
 * letter is logged by registration id (never the address) and never retried; a
 * failure before the sends (lookup, origin) is logged with the count of letters
 * it left unsent.
 */
@Injectable()
export class EventRegistrantNotices {
  private readonly logger = new Logger(EventRegistrantNotices.name);

  constructor(
    @Inject(DRIZZLE_DB) private readonly db: DrizzleHandle["db"],
    @Inject(MAILER) private readonly mailer: Mailer,
  ) {}

  rescheduled(
    { event, change }: EventRescheduledNotice,
    env: NodeJS.ProcessEnv = process.env,
  ): void {
    this.sendAll("event-rescheduled", event, change.registrants, env, (to) =>
      this.mailer.sendEventRescheduledNotice({
        ...to,
        eventTitle: event.title,
        previousStart: {
          startsAt: change.from,
          ...change.fromZone,
          venueCity: change.fromCity,
        },
        start: {
          startsAt: change.to,
          ...change.toZone,
          venueCity: change.toCity,
        },
      }),
    );
  }

  /**
   * 007 EARS-21 — the cancellation letter: the title, the start that will not
   * take place, the public text when one was given and the cancelled page (the
   * same event path; the page shows the cancellation notice, 020 EARS-30).
   */
  cancelled(
    { event, registrants }: EventCancelledNotice,
    env: NodeJS.ProcessEnv = process.env,
  ): void {
    this.sendAll("event-cancelled", event, registrants, env, (to) =>
      this.mailer.sendEventCancelledNotice({
        ...to,
        eventTitle: event.title,
        start: {
          startsAt: event.startsAt,
          participationFormat: event.participationFormat,
          venueTimeZone: event.venueTimeZone,
        },
        publicText: event.cancellationPublicText,
      }),
    );
  }

  private sendAll(
    kind: "event-rescheduled" | "event-cancelled",
    event: Pick<Event, "slug" | "audience">,
    registrants: CancelledRegistrants,
    env: NodeJS.ProcessEnv,
    sendOne: (to: MailRecipient & { eventUrl: string }) => Promise<void>,
  ): void {
    const count = registrants.length;
    if (count === 0) return;
    void this.send(kind, event, registrants, env, sendOne).catch(
      (err: unknown) => {
        this.logger.error(
          `${kind} notices not sent (${count}): ${err instanceof Error ? err.message : String(err)}`,
        );
      },
    );
  }

  private async send(
    kind: "event-rescheduled" | "event-cancelled",
    event: Pick<Event, "slug" | "audience">,
    registrants: CancelledRegistrants,
    env: NodeJS.ProcessEnv,
    sendOne: (to: MailRecipient & { eventUrl: string }) => Promise<void>,
  ): Promise<void> {
    const eventUrl =
      event.audience === "experts"
        ? new URL(
            ACADEMY_ROUTES.eventPath(event.slug),
            academyPublicOrigin(env),
          ).toString()
        : new URL(
            DOCTOR_ROUTES.eventPath(event.slug),
            doctorStorefrontOrigin(env),
          ).toString();
    const rows = await this.db
      .select({ id: users.id, email: users.email })
      .from(users)
      .where(
        inArray(
          users.id,
          registrants.map((r) => r.userId),
        ),
      );
    const emailOf = new Map(rows.map((r) => [r.id, r.email] as const));
    for (const registrant of registrants) {
      try {
        await sendOne({
          email: emailOf.get(registrant.userId) ?? "",
          account: { userId: registrant.userId },
          eventUrl,
        });
      } catch {
        // The mailer's own diagnostics carry the sanitized provider outcome;
        // re-logging the error could put the recipient address in a log line.
        this.logger.warn(
          `${kind} notice rejected for registration ${registrant.registrationId}`,
        );
      }
    }
  }
}
