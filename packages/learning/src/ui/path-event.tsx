"use client";

import NextLink from "next/link";
import { formatEventTime, type LearningLessonEvent } from "@ds/schemas";
import { isRecordingPlayable } from "@ds/events-storefront";
import { adaptDoctorEventCard } from "@ds/events-storefront/adapters";
import { eventPageHref } from "@ds/events-storefront/host-config";
import { Badge, Link, cn } from "@ds/design-system";

import type { LearningHostConfig } from "./host-config";
import { LEARNING_UI_COPY as C } from "./learning-ui-copy";
import { SNAKE, eventRowHeight, isLongEventTitle, snakeGeometry } from "./path-view";

// 024 EARS-59 — an event of a lesson on the course path, per
// `design-source/doctor-course.dc.html`: a calendar leaf on a short branch
// beside the line, the kicker, the full title and the event's state. It is a
// link to the existing event page and nothing more: no step, no lock, no
// registration here. The card is read through the events feed's own adapter.

type PathEventState = "upcoming" | "live" | "cancelled" | "recorded" | "past";

/** What the path shows of an event, in the words of the events feed's card model. */
function pathEventView(
  event: LearningLessonEvent,
  { config, viewerZone, registeredSlugs }: PathEventContext,
) {
  const card = adaptDoctorEventCard(event.card);
  const time = formatEventTime({ startsAt: card.startsAt, participationFormat: card.format, viewerZone });
  const state: PathEventState =
    card.state === "past" ? (isRecordingPlayable(card.recording) ? "recorded" : "past") : card.state;
  const registered = (state === "upcoming" || state === "live") && registeredSlugs.includes(card.slug);
  const what = [card.kindTitle, card.city].filter(Boolean).join(" · ");
  const at = `${time.time} ${time.zoneLabel}`;
  const [day, month = ""] = time.date.split(" ");
  return {
    href: eventPageHref(config, card.slug),
    day,
    month: month.slice(0, 3),
    title: card.title,
    state,
    registered,
    kicker: `${what} · ${time.weekdayShort}, ${at}`,
    label: [what, card.title, `${time.date}, ${at}`, C.event.spoken[state], registered ? C.event.registered : ""]
      .filter(Boolean)
      .join(". "),
  };
}

export interface PathEventContext {
  config: LearningHostConfig;
  viewerZone: string;
  /** The slugs of the doctor's registered events, as the events feed reads them. */
  registeredSlugs: readonly string[];
}

export function PathEvent({
  event,
  narrow,
  ...context
}: PathEventContext & { event: LearningLessonEvent; narrow: boolean }) {
  const ev = pathEventView(event, context);
  const g = snakeGeometry(narrow);
  const S = SNAKE.side;
  const edge = S / 2 + 16;
  const dim = ev.state === "past" || ev.state === "recorded" || ev.state === "cancelled";
  return (
    <div
      data-snake-row=""
      data-course-event=""
      className={cn("relative flex flex-col justify-center", isLongEventTitle(ev.title) ? "py-10" : "py-2")}
      style={{ minHeight: eventRowHeight(ev.title) }}
    >
      <div
        className="absolute"
        style={{
          top: `calc(50% - ${S / 2}px)`,
          left: narrow ? g.axis + g.offset - S / 2 : `calc(50% + ${g.offset - S / 2}px)`,
        }}
      >
        {/* The leaf repeats the title's link: hidden from assistive technology, out of the tab order. */}
        <Link asChild variant="wrapper" tone="neutral">
          <NextLink href={ev.href} aria-hidden="true" tabIndex={-1}>
            <span
              className={cn(
                "flex flex-col border-2 bg-card [a:hover>&]:shadow-btn",
                dim ? "border-faint" : "border-border",
              )}
              style={{ width: S, height: S }}
            >
              <span
                className={cn(
                  "flex-none py-0.5 text-center text-eyebrow font-extrabold uppercase leading-tight",
                  ev.state === "live"
                    ? "bg-live text-live-foreground"
                    : dim
                      ? "bg-muted text-muted-foreground"
                      : "bg-foreground text-background",
                )}
              >
                {ev.month}
              </span>
              <span
                className={cn(
                  "flex flex-1 items-center justify-center text-lg font-extrabold leading-none tabular-nums",
                  dim ? "text-muted-foreground" : "text-foreground",
                  ev.state === "cancelled" && "line-through",
                )}
              >
                {ev.day}
              </span>
            </span>
          </NextLink>
        </Link>
      </div>
      <div
        className="flex min-w-0 flex-col items-start gap-1 text-left"
        style={{ marginLeft: narrow ? g.axis + g.offset + edge : `calc(50% + ${g.offset + edge}px)` }}
      >
        <span className="text-xs font-bold tabular-nums text-muted-foreground">{ev.kicker}</span>
        <div
          className="min-w-0 text-body-compact leading-tight wrap-anywhere"
          style={{ letterSpacing: "var(--font-letter-spacing-title)" }}
        >
          <Link asChild variant="inline" tone={dim ? "muted" : "neutral"} weight="strong" className="inline-block">
            <NextLink href={ev.href} aria-label={ev.label}>
              {ev.title}
            </NextLink>
          </Link>
        </div>
        {ev.state === "live" ? <Badge variant="live">{C.event.live}</Badge> : null}
        {ev.state === "cancelled" ? (
          <span className="bg-foreground px-2 py-1 text-eyebrow font-extrabold uppercase tracking-micro text-background">
            {C.event.cancelled}
          </span>
        ) : null}
        {ev.state === "recorded" ? <Badge variant="success">{C.event.recorded}</Badge> : null}
        {ev.state === "past" ? (
          <span className="text-xs font-semibold text-muted-foreground">{C.event.past}</span>
        ) : null}
        {ev.registered && ev.state !== "live" ? (
          <span className="text-xs font-extrabold text-success-text">✓ {C.event.registered}</span>
        ) : null}
      </div>
    </div>
  );
}
