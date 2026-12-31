import type { ReactNode } from "react";

import { Link } from "@ds/design-system/link";

import type { CancelledNotice } from "../model/cancelled-notice";

/**
 * 020 EARS-30 (#4436) — the cancelled page's card, in the place the sign-up
 * card holds on every other state (`event-page.dc.html` «отменено» phase,
 * owner Stage A on #4412: the «Отменено» mark, the struck start and the muted
 * time plate together). It keeps the sign-up card's box anatomy (2px border,
 * card surface, the hard cast) so the column reads as the same place, and it
 * carries no participation control of any kind: no CTA, no «Вы записаны», no
 * calendar, no room, no Pul and no «Уже записались» — the page resolves no
 * participation policy for a cancelled event at all.
 */
export function EventCancelledCard({
  notice,
  timeLabel,
  dateLabel,
  startLabel,
  replacementStartLabel,
  pinned = false,
}: {
  notice: CancelledNotice;
  /** The struck start — the page's viewer-zone time island, as the hero. */
  timeLabel: ReactNode;
  /** The sub-line's date — the same island. */
  dateLabel: ReactNode;
  /** The sentence's start, «28 августа 2026 в 19:00 МСК» — the same island. */
  startLabel: ReactNode;
  /** The replacement's start — the island over the replacement's own moment. */
  replacementStartLabel: ReactNode;
  /** Sticks to the viewport on desktop, as the sign-up card does. */
  pinned?: boolean;
}) {
  return (
    <div
      data-testid="event-cancelled-card"
      className={pinned ? "layout:sticky layout:top-5" : undefined}
    >
      <div className="border-2 border-border bg-card shadow-lg">
        <div
          data-testid="event-cancelled-time"
          className="flex flex-col items-start gap-2.5 border-b-2 border-border bg-muted px-6 py-5"
        >
          <span className="bg-foreground px-3 py-1.5 text-2xs font-extrabold uppercase tracking-micro text-background">
            {notice.stateLabel}
          </span>
          <div className="flex items-center gap-3.5">
            <s
              data-testid="event-cancelled-time-value"
              className="text-3xl font-extrabold leading-none tracking-tight tabular-nums text-muted-foreground"
            >
              {timeLabel}
            </s>
            {/* «на 28 августа 2026» is one inline block: a line too short for it
                moves it down whole, as the canvas breaks. */}
            <span className="text-caption font-extrabold uppercase leading-snug tracking-wider text-muted-foreground">
              <span
                data-testid="event-cancelled-scheduled-desktop"
                className="hidden layout:inline"
              >
                {notice.scheduled.desktop}{" "}
                <span className="inline-block">
                  {notice.scheduled.on} {dateLabel}
                </span>
              </span>
              <span
                data-testid="event-cancelled-scheduled-mobile"
                className="layout:hidden"
              >
                {notice.scheduled.mobile}{" "}
                <span className="inline-block">
                  {notice.scheduled.on} {dateLabel}
                </span>
              </span>
            </span>
          </div>
        </div>
        <div className="flex min-w-0 flex-col gap-4.5 px-6 py-5">
          <div>
            <p className="mb-2 text-lg font-bold tracking-tight text-foreground">
              {notice.title}
            </p>
            <p className="text-caption leading-relaxed text-muted-foreground">
              {notice.body.before} {startLabel}
              {notice.body.after}
            </p>
          </div>
          {notice.publicText ? (
            <div
              data-testid="event-cancelled-text"
              className="min-w-0 border-l-4 border-hairline py-0.5 pl-4"
            >
              <p className="mb-1.5 text-2xs font-extrabold uppercase tracking-micro text-faint">
                {notice.publicText.label}
              </p>
              <p className="whitespace-pre-line break-words text-sm leading-relaxed text-foreground">
                {notice.publicText.text}
              </p>
            </div>
          ) : null}
          {notice.replacement ? (
            <div className="min-w-0 border-2 border-border bg-card shadow-md">
              <Link
                data-testid="event-cancelled-replacement"
                href={notice.replacement.href}
                variant="wrapper"
                tone="neutral"
                className="block min-w-0"
              >
                <span className="flex min-w-0 items-center justify-between gap-4 px-4.5 py-3.5">
                  <span className="min-w-0">
                    <span className="block text-2xs font-extrabold uppercase tracking-micro text-primary-action">
                      {notice.replacement.eyebrow}
                    </span>
                    <span className="mt-1 block break-words text-base font-bold text-foreground">
                      {notice.replacement.title}
                    </span>
                    <span className="mt-0.5 block text-caption font-semibold text-balance text-muted-foreground">
                      {replacementStartLabel}
                    </span>
                  </span>
                  <span
                    aria-hidden="true"
                    className="text-xl font-extrabold text-primary-action"
                  >
                    →
                  </span>
                </span>
              </Link>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
