import { MOSCOW_TIME_ZONE, formatEventTime } from "@ds/schemas";
import type { EventPageView } from "@ds/schemas";

import { EVENT_PAGE_COPY } from "../copy/event-page-copy";

/**
 * 020 EARS-30 (#4436) — what the cancelled page states, projected once from
 * the ONE public read's `cancellation` field (004 EARS-20) for both storefront
 * hosts. The read already decides what is public: `replacement` is non-null
 * only while the replacement is `published`, `live` or `ended`, and the
 * internal reason category never reaches it, so this projection only words
 * and routes what it is given.
 */
export interface CancelledNotice {
  /** The plate's mark — «Отменено». */
  stateLabel: string;
  /** The struck start time, МСК — «19:00». */
  time: string;
  /** «было назначено на 28 августа». */
  scheduled: string;
  /** «Событие отменено». */
  title: string;
  /** «Оно не состоится 28 августа в 19:00 МСК. …». */
  body: string;
  /** The operator's public text, absent when none (or only blanks) was given. */
  publicText: { label: string; text: string } | null;
  /** The «перенесено →» link on the visitor's own host, when public. */
  replacement: {
    eyebrow: string;
    href: string;
    title: string;
    start: string;
  } | null;
}

type CancelledCopy = typeof EVENT_PAGE_COPY.cancelled;

/** One instant in Moscow — the cancelled card states every time in МСК. */
function inMoscow(startsAt: string) {
  return formatEventTime({ startsAt, viewerZone: MOSCOW_TIME_ZONE });
}

/**
 * `eventPagePath` is the host's event route (`config.routes.eventPage`), so
 * the replacement link stays on the storefront the visitor is on.
 */
export function cancelledNotice(
  view: EventPageView,
  eventPagePath: string,
  copy: CancelledCopy = EVENT_PAGE_COPY.cancelled,
): CancelledNotice | null {
  if (view.state !== "cancelled" || view.cancellation === null) return null;
  const { publicText, replacement } = view.cancellation;
  const start = inMoscow(view.startsAt);
  const text = publicText?.trim() ? publicText : null;
  const next = replacement ? inMoscow(replacement.startsAt) : null;
  return {
    stateLabel: copy.stateLabel,
    time: start.time,
    scheduled: copy.scheduled(start.date),
    title: copy.title,
    body: copy.body(start.date, start.time, start.zoneLabel),
    publicText: text ? { label: copy.publicTextLabel, text } : null,
    replacement:
      replacement && next
        ? {
            eyebrow: copy.replacementEyebrow,
            href: `${eventPagePath}/${encodeURIComponent(replacement.slug)}`,
            title: replacement.title,
            start: copy.replacementStart(
              next.date,
              next.weekday,
              next.time,
              next.zoneLabel,
            ),
          }
        : null,
  };
}
