import { Inject, Injectable, Logger } from "@nestjs/common";
import { type DrizzleHandle, type Event, users } from "@ds/db";
import { inArray } from "drizzle-orm";
import { DRIZZLE_DB } from "../database/database.tokens.js";
import { MAILER, type Mailer } from "../mailer/mailer.types.js";
import {
  academyPublicOrigin,
  doctorStorefrontOrigin,
} from "../taxonomy/doctor-storefront-origin.js";
import { ACADEMY_ROUTES, DOCTOR_ROUTES } from "./host-routes.js";
import type { EventStartChange } from "./events.repository.js";

/** 007 EARS-20 — what one committed reschedule's letters are sent from. */
export interface EventRescheduledNotice {
  event: Pick<Event, "slug" | "title" | "audience">;
  change: Pick<EventStartChange, "from" | "to" | "registrants">;
}

/**
 * 007 «Letters» (007-design) — the one sender of the letters to an event's
 * registrants; EARS-20 the reschedule letter (EARS-21's cancellation letter
 * joins it). The
 * recipients were claimed in the `UpdateEvent` transaction (the active
 * registrations at the commit); this sender runs after that commit and off the
 * response path — the precedent of the 023 school-opened notice — so a slow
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
    notice: EventRescheduledNotice,
    env: NodeJS.ProcessEnv = process.env,
  ): void {
    const count = notice.change.registrants.length;
    if (count === 0) return;
    void this.send(notice, env).catch((err: unknown) => {
      this.logger.error(
        `event-rescheduled notices not sent (${count}): ${err instanceof Error ? err.message : String(err)}`,
      );
    });
  }

  private async send(
    { event, change }: EventRescheduledNotice,
    env: NodeJS.ProcessEnv,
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
          change.registrants.map((r) => r.userId),
        ),
      );
    const emailOf = new Map(rows.map((r) => [r.id, r.email] as const));
    for (const registrant of change.registrants) {
      try {
        await this.mailer.sendEventRescheduledNotice({
          email: emailOf.get(registrant.userId) ?? "",
          eventTitle: event.title,
          previousStartsAt: change.from,
          startsAt: change.to,
          eventUrl,
        });
      } catch {
        // The mailer's own diagnostics carry the sanitized provider outcome;
        // re-logging the error could put the recipient address in a log line.
        this.logger.warn(
          `event-rescheduled notice rejected for registration ${registrant.registrationId}`,
        );
      }
    }
  }
}
