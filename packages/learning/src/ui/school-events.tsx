import type { LearningSchoolRead } from "@ds/schemas";
import { EventsFeed } from "@ds/events-storefront/feed";
import type { EventsStorefrontHostConfig } from "@ds/events-storefront/host-config";
import type { EventsBlockRetryAction } from "@ds/events-storefront/retry";

import { SCHOOL_UI_COPY } from "./learning-ui-copy";
import { SectionHeading } from "./section-heading";

/** 023 EARS-15 — how many club events the school's section shows. */
const SCHOOL_EVENTS_LIMIT = 4;

/** What the host's events page is: the section is its feed block. */
export interface SchoolEventsHost {
  config: EventsStorefrontHostConfig;
  retry: EventsBlockRetryAction;
}

/**
 * 023 EARS-15 — «Вебинары-разборы»: the events feed block over the school's
 * club events alone. Cards, «Все события», the ended events in place of absent
 * upcoming ones, the empty state and «Повторить» are the block's.
 */
export function SchoolEvents({
  host,
  clubEventIds,
}: {
  host: SchoolEventsHost;
  clubEventIds: LearningSchoolRead["clubEventIds"];
}) {
  return (
    <section
      aria-labelledby="school-events"
      data-testid="school-events"
      className="px-gutter pt-section"
    >
      <div className="mx-auto max-w-content">
        <EventsFeed
          config={host.config}
          limit={SCHOOL_EVENTS_LIMIT}
          retry={host.retry}
          clubs={clubEventIds}
          heading={
            <SectionHeading id="school-events">
              {SCHOOL_UI_COPY.eventsHeading}
            </SectionHeading>
          }
        />
      </div>
    </section>
  );
}
