"use client";

import { useRef } from "react";
import NextLink from "next/link";
import { formatEventTime, type LearningLessonEvent } from "@ds/schemas";
import { isRecordingPlayable } from "@ds/events-storefront";
import { adaptDoctorEventCard } from "@ds/events-storefront/adapters";
import { eventPageHref } from "@ds/events-storefront/host-config";
import { Badge, Link, cn } from "@ds/design-system";

import type { LearningHostConfig } from "./host-config";
import { LEARNING_UI_COPY as C } from "./learning-ui-copy";
import { SNAKE, sideOf, snakeGeometry } from "./path-view";
import { EventMark, requiredEventView } from "./required-event";
import { useClamped } from "./use-clamped";

// 024 EARS-59, EARS-64 — an event of a lesson on the course path, per
// `design-source/doctor-course.dc.html`: a calendar leaf — on a short branch
// beside the line, or on the line itself when the event is required —, the
// kicker, the title, the event's state and the doctor's mark. It is a
// link to the existing event page and nothing more: no step, no lock, no
// registration here. The card is read through the events feed's own adapter.

type PathEventState = "upcoming" | "live" | "cancelled" | "recorded" | "past";

/** What the path shows of an event, in the words of the events feed's card model. */
function pathEventView(
  event: LearningLessonEvent,
  { config, viewerZone, registeredSlugs, signedIn }: PathEventContext,
) {
  const card = adaptDoctorEventCard(event.card);
  const time = formatEventTime({ startsAt: card.startsAt, participationFormat: card.format, viewerZone });
  const state: PathEventState =
    card.state === "past" ? (isRecordingPlayable(card.recording) ? "recorded" : "past") : card.state;
  const registered = (state === "upcoming" || state === "live") && registeredSlugs.includes(card.slug);
  const what = [card.kindTitle, card.city].filter(Boolean).join(" · ");
  const at = `${time.time} ${time.zoneLabel}`;
  const { mark, note } = requiredEventView(event, signedIn);
  // The path is short of room: only the notes that say what happens next.
  const pathNote = note === "missed" || note === "awaiting" ? C.event.pathNote[note] : null;
  const [day, month = ""] = time.date.split(" ");
  return {
    href: eventPageHref(config, card.slug),
    day,
    month: month.slice(0, 3),
    title: card.title,
    state,
    registered,
    mark,
    note: pathNote,
    kicker: `${what} · ${time.weekdayShort}, ${at}`,
    label: [
      what,
      card.title,
      `${time.date}, ${at}`,
      C.event.spoken[state],
      mark && C.event.mark[mark],
      pathNote?.replace(/\.$/, ""),
      registered && C.event.registered,
    ]
      .filter(Boolean)
      .join(". "),
  };
}

export interface PathEventContext {
  config: LearningHostConfig;
  viewerZone: string;
  /** false = a guest. */
  signedIn: boolean;
  /** The slugs of the doctor's registered events, as the events feed reads them. */
  registeredSlugs: readonly string[];
}

export function PathEvent({
  event,
  place,
  narrow,
  ...context
}: PathEventContext & {
  event: LearningLessonEvent;
  /** Its place on the line; null = on its branch, always to the right (`PathEventAt`). */
  place: number | null;
  narrow: boolean;
}) {
  const ev = pathEventView(event, context);
  const g = snakeGeometry(narrow);
  const S = SNAKE.side;
  const edge = S / 2 + 16;
  const off = (place === null ? 1 : sideOf(place)) * g.offset;
  const right = narrow || off > 0;
  const done = ev.mark === "done";
  const dim = ev.state === "cancelled" || (!done && (ev.state === "past" || ev.state === "recorded"));
  const titleRef = useRef<HTMLAnchorElement>(null);
  // As on a step: Chrome draws the «…» of a right-aligned clamped line outside its box.
  const clamped = useClamped(titleRef, !right, ev.title);
  return (
    <div
      data-snake-row=""
      data-course-event=""
      className="relative flex flex-col justify-center py-2"
      style={{ minHeight: place === null ? SNAKE.eventPitch : SNAKE.requiredPitch }}
    >
      <div
        className="absolute"
        style={{
          top: `calc(50% - ${S / 2}px)`,
          left: narrow ? g.axis + off - S / 2 : `calc(50% + ${off - S / 2}px)`,
        }}
      >
        {/* The leaf repeats the title's link: hidden from assistive technology, out of the tab order. */}
        <Link asChild variant="wrapper" tone="neutral">
          <NextLink href={ev.href} aria-hidden="true" tabIndex={-1}>
            <span
              className={cn(
                "flex flex-col border-2 bg-card [a:hover>&]:shadow-btn",
                done ? "border-primary-action" : dim ? "border-faint" : "border-border",
              )}
              style={{ width: S, height: S }}
            >
              <span
                className={cn(
                  "flex-none py-0.5 text-center text-eyebrow font-extrabold uppercase leading-tight",
                  done
                    ? "bg-primary-action text-primary-foreground"
                    : ev.state === "live"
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
        className={cn("flex min-w-0 flex-col gap-1", right ? "items-start text-left" : "items-end text-right")}
        style={
          narrow
            ? { marginLeft: g.axis + g.offset + edge }
            : right
              ? { marginLeft: `calc(50% + ${off + edge}px)` }
              : { marginRight: `calc(50% + ${-off + edge}px)` }
        }
      >
        <span className="text-xs font-bold tabular-nums text-muted-foreground">{ev.kicker}</span>
        <div
          className={cn("min-w-0 text-body-compact leading-snug wrap-anywhere hyphens-auto", clamped && "text-left")}
          style={{ letterSpacing: "var(--font-letter-spacing-title)" }}
        >
          <Link asChild variant="title" tone={dim ? "muted" : "neutral"} weight="strong">
            <NextLink ref={titleRef} href={ev.href} aria-label={ev.label} title={ev.title}>
              {ev.title}
            </NextLink>
          </Link>
        </div>
        {ev.mark || ev.state === "live" || ev.state === "cancelled" || ev.state === "recorded" ? (
          <div className={cn("flex flex-wrap items-center gap-x-2 gap-y-1", !right && "justify-end")}>
            {ev.state === "live" ? <Badge variant="live">{C.event.live}</Badge> : null}
            {ev.state === "cancelled" ? (
              <span className="bg-foreground px-2 py-1 text-eyebrow font-extrabold uppercase tracking-micro text-background">
                {C.event.cancelled}
              </span>
            ) : null}
            {ev.mark ? <EventMark mark={ev.mark} /> : null}
            {ev.state === "recorded" ? <Badge variant="success">{C.event.recorded}</Badge> : null}
          </div>
        ) : null}
        {ev.state === "past" ? (
          <span className="text-xs font-semibold text-muted-foreground">{C.event.past}</span>
        ) : null}
        {ev.registered && ev.state !== "live" ? (
          <span className="text-xs font-extrabold text-success-text">✓ {C.event.registered}</span>
        ) : null}
        {ev.note ? <span className="text-xs font-semibold text-muted-foreground">{ev.note}</span> : null}
      </div>
    </div>
  );
}
