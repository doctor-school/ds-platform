"use client";

import {
  type EventPageMoment,
  eventPageDateLine,
  eventPageTimeParts,
} from "@ds/design-system/blocks";
import { useViewerZone } from "@ds/events-storefront/ui";

import { EVENT_PAGE_COPY } from "../copy/event-page-copy";

type ViewerZoneTimeProps = {
  /**
   * The moment the SERVER rendered the page at — what «the current year» means
   * for a date (020 EARS-2, #5214). The island never reads its own clock, so the
   * hydration pass prints the text the server printed.
   */
  now: Date;
} &
  /** The hero line — the one rendering that states the duration. */
  (
    | { moment: EventPageMoment & { durationMin: number }; part: "dateLine" }
    | {
        moment: EventPageMoment;
        /**
         * A sign-up card label, the ended meta row's date, or a start of the
         * cancelled notice: «28 августа в 19:00 МСК» in the sentence
         * (`dateAtTime`), «2 октября, пятница, 19:00 МСК» on the replacement
         * (`fullStart`).
         */
        part:
          | "time"
          | "date"
          | "dateWithYear"
          | "weekdayLabel"
          | "dateAtTime"
          | "fullStart";
      }
  );

/**
 * 020 «Amendment — 2026-10-02» (004 EARS-12 as amended, wave-3 gate D9) — the
 * event page's one client island for time. The server render and the hydration
 * pass both read `Europe/Moscow` (`useViewerZone` starts there), so they agree;
 * after mount an online or hybrid event re-formats into the viewer's zone with
 * its explicit label, the way the feed does since wave 2. An in-person
 * event reads in the zone of its city whatever the viewer's is.
 */
export function ViewerZoneTime({ moment, part, now }: ViewerZoneTimeProps) {
  const zone = useViewerZone();
  if (part === "dateLine")
    return <>{eventPageDateLine(moment, now, undefined, zone)}</>;
  const { time, date, dateWithYear, weekday, zoneLabel } = eventPageTimeParts(
    moment,
    now,
    zone,
  );
  if (part === "time") return <>{time}</>;
  if (part === "date") return <>{date}</>;
  if (part === "dateWithYear") return <>{dateWithYear}</>;
  if (part === "dateAtTime")
    return <>{EVENT_PAGE_COPY.cancelled.bodyStart(date, time, zoneLabel)}</>;
  if (part === "fullStart")
    return (
      <>
        {EVENT_PAGE_COPY.cancelled.replacementStart(
          date,
          weekday,
          time,
          zoneLabel,
        )}
      </>
    );
  return <>{`${weekday} · ${zoneLabel}`}</>;
}
