import type { EventPageMoment } from "@ds/design-system/blocks";
import type { EventPageView } from "@ds/schemas";

import { EVENT_PAGE_COPY } from "../copy/event-page-copy";

/**
 * 020 EARS-30 (#4436) — what the cancelled page states, projected once from
 * the ONE public read's `cancellation` field (004 EARS-20) for both storefront
 * hosts. The read already decides what is public: `replacement` is non-null
 * only while the replacement is `published`, `live` or `ended`, and the
 * internal reason category never reaches it, so this projection only words
 * and routes what it is given. It formats no time: every start is rendered by
 * the page's viewer-zone island (004 EARS-12), so the page states one zone.
 */
export interface CancelledNotice {
  /** The plate's mark — «Отменено». */
  stateLabel: string;
  /**
   * The plate sub-line's words before the date — «было назначено» on desktop,
   * «было» on mobile — and the preposition that stays with the date.
   */
  scheduled: { desktop: string; mobile: string; on: string };
  /** «Событие отменено». */
  title: string;
  /** The sentence's words around its start: «Оно не состоится … . Всем, …». */
  body: { before: string; after: string };
  /** The operator's public text, absent when none (or only blanks) was given. */
  publicText: { label: string; text: string } | null;
  /** The «перенесено →» link on the visitor's own host, when public. */
  replacement: {
    eyebrow: string;
    href: string;
    title: string;
    /** The replacement's own start and format — its zone is its own (EARS-12). */
    moment: EventPageMoment;
  } | null;
}

type CancelledCopy = typeof EVENT_PAGE_COPY.cancelled;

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
  const text = publicText?.trim() ? publicText : null;
  return {
    stateLabel: copy.stateLabel,
    scheduled: copy.scheduled,
    title: copy.title,
    body: copy.body,
    publicText: text ? { label: copy.publicTextLabel, text } : null,
    replacement: replacement
      ? {
          eyebrow: copy.replacementEyebrow,
          href: `${eventPagePath}/${encodeURIComponent(replacement.slug)}`,
          title: replacement.title,
          moment: {
            startsAt: replacement.startsAt,
            format: replacement.format,
            venueTimeZone: replacement.venueTimeZone,
          },
        }
      : null,
  };
}
