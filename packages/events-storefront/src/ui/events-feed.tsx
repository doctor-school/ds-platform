import { type ReactNode, Suspense } from "react";
import { headers } from "next/headers";
import { forwardedSessionFrom } from "@ds/schemas";

import type { EventsStorefrontHostConfig } from "../host-config";
import type { SpecialtyChoice } from "../model/facets";
import { fetchSpecialtyChoices, readRequestFrom } from "../server";
import type { EventsBlockRetryAction } from "./events-block-retry";
import { FeedSkeleton, readMyEvents } from "./feed-sections";
import { NearestEventsSection, readNearestEvents } from "./nearest-events";
import { NearestEventsScope } from "./nearest-events-title";

/**
 * The events page's day feed block (019 EARS-3/EARS-9) mounted outside the
 * events page — a home's nearest events (017 EARS-9, 029 EARS-7, #1485): the
 * same upcoming feed read with no facet (the host's relayed cookie makes it
 * general before a specialty choice and targeted after it), the same
 * registered marks, empty state, «Повторить» and skeleton, capped to `limit`
 * cards with one «Все события» link to the full listing. With nothing upcoming
 * it shows the latest ended events of the past-tense read (#4411), and the
 * host's `heading` — its section heading with a {@link NearestEventsTitle} —
 * names the tense shown. The host passes its events page's own block-retry
 * action; a failed block's retry stays capped and re-runs the same reads.
 */
export async function EventsFeed({
  config,
  limit,
  retry,
  heading,
  clubs,
}: {
  config: EventsStorefrontHostConfig;
  limit: number;
  retry: EventsBlockRetryAction;
  /** The host's section heading; its {@link NearestEventsTitle} names the tense shown. */
  heading: ReactNode;
  /**
   * 023 EARS-15 — a school's club events: the block shows only them, in both
   * tenses and after a retry; an empty list shows none.
   */
  clubs?: readonly string[];
}) {
  const requestHeaders = await headers();
  const request = readRequestFrom(requestHeaders);
  const nearest = readNearestEvents(config, request, clubs);
  const mine = readMyEvents(
    config.contentSet.myEventsPath,
    forwardedSessionFrom(requestHeaders),
  );
  const specialties: Promise<SpecialtyChoice[]> =
    config.filterSet === "doctor"
      ? fetchSpecialtyChoices()
      : Promise.resolve([]);
  return (
    <Suspense
      fallback={
        <NearestEventsScope tense="upcoming">
          {heading}
          <FeedSkeleton />
        </NearestEventsScope>
      }
    >
      <NearestEventsSection
        config={config}
        nearest={nearest}
        mine={mine}
        specialties={specialties}
        kinds={Promise.resolve([])}
        request={request}
        retry={retry}
        limit={limit}
        heading={heading}
        {...(clubs === undefined ? {} : { clubs })}
      />
    </Suspense>
  );
}

/** #4411 — the host heading's text, named by the tense the block shows. */
export { NearestEventsTitle } from "./nearest-events-title";

/** 018 EARS-4 — the specialty feed's nearest-events block (same subpath). */
export { SpecialtyEventsBlock } from "./specialty-events";
