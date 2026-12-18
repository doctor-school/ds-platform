import * as React from "react";

import { cn } from "../lib/utils";

/**
 * The participation-format mark of an event (019 EARS-2, Amendment
 * 2026-12-17, #4803; source `design-source/unit-event-card-format.js`, owner
 * pick «Берём» 2026-12-17). One unit for the event card, the month grid and the
 * agenda / «Мои события» rows of both storefronts, so in-person, online and
 * hybrid events read apart everywhere by an icon AND a word — colour is never
 * the only cue.
 *
 *   • `plate` (the card's time plate): in person and hybrid sit in a 2px frame
 *     on the card surface; online is the bare icon + word. Past and cancelled
 *     cards pass `muted` — the same mark in muted ink, never the dark «Отменено»
 *     fill or the live red. The city stands inside the mark: on the wide
 *     layout on its own line without the dot, below 900px inline
 *     («Очно · Казань»), the WHOLE city moving to the next line when it does
 *     not fit.
 *   • `row` (agenda and «Мои события» rows): icon + word (+ city) on one line,
 *     in the school eyebrow's ink.
 *
 * The primitive holds NO copy: the word is the caller's catalog string, and the
 * format value is the read's own (`online` / `offline` / `hybrid`). Icons are
 * inline SVG — the package's icon convention.
 */
export type EventFormat = "online" | "offline" | "hybrid";

const PIN_OUTLINE =
  "M12 21.5s-7-6.3-7-11.7a7 7 0 0 1 14 0c0 5.4-7 11.7-7 11.7z";
const PIN_DOT = "M12 12.3a2.6 2.6 0 1 0 0-5.2 2.6 2.6 0 0 0 0 5.2z";
const CAMERA = ["M3 6.5h12v11H3z", "M15 10.8l6-3.6v9.6l-6-3.6z"];

function FormatIcon({ kind, size }: { kind: "pin" | "camera"; size: number }) {
  const paths = kind === "pin" ? [PIN_OUTLINE, PIN_DOT] : CAMERA;
  return (
    <svg
      data-format-icon={kind}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.6}
      strokeLinejoin="miter"
      aria-hidden="true"
      focusable="false"
      className="inline-block shrink-0"
    >
      {paths.map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}

export interface EventFormatMarkProps extends Omit<
  React.HTMLAttributes<HTMLSpanElement>,
  "children"
> {
  format: EventFormat;
  /** The format word from the caller's catalog — «Онлайн» / «Очно» / «Очно и онлайн». */
  label: string;
  /** The venue city; rendered for in-person and hybrid events only. */
  city?: string | null | undefined;
  /** `plate` — the card's time plate; `row` — an agenda / «Мои события» row. */
  look?: "plate" | "row";
  /** Past or cancelled: the same mark in muted ink. */
  muted?: boolean;
}

const EventFormatMark = React.forwardRef<HTMLSpanElement, EventFormatMarkProps>(
  (
    { format, label, city, look = "plate", muted = false, className, ...props },
    ref,
  ) => {
    const place = format !== "online" ? city || undefined : undefined;
    const framed = look === "plate" && format !== "online";
    const size = look === "plate" ? 13 : 14;
    return (
      <span
        ref={ref}
        data-event-format-mark={look}
        data-format={format}
        className={cn(
          "max-w-full flex-wrap items-start gap-x-1.25 gap-y-0.5 text-caption leading-snug font-extrabold normal-case tracking-normal",
          look === "row" ? "flex" : "inline-flex",
          framed && "border-2 border-current bg-card p-1.25",
          // Canvas ink: the framed plate is card ink on the card surface; the
          // bare online plate sits in the kind line and takes the kind
          // kicker's ink (`plateInk` of the time plate); the row mark sits in
          // the school eyebrow and takes its ink.
          muted
            ? "text-muted-foreground"
            : framed
              ? "text-card-foreground"
              : look === "row"
                ? "text-primary-action"
                : "text-tint-foreground",
          className,
        )}
        {...props}
      >
        <span className="inline-flex shrink-0 items-center gap-0.75 self-center">
          {format !== "online" ? <FormatIcon kind="pin" size={size} /> : null}
          {format !== "offline" ? (
            <FormatIcon kind="camera" size={size} />
          ) : null}
        </span>
        <span className="whitespace-nowrap">
          <span data-event-format-label="">{label}</span>
          {place ? (
            <span
              data-format-city-dot=""
              aria-hidden="true"
              className={look === "plate" ? "layout:hidden" : undefined}
            >
              {" ·"}
            </span>
          ) : null}
        </span>
        {place ? (
          <>
            {/* The dot is decoration; the space keeps word and city apart for a reader. */}
            <span className="sr-only"> </span>
            <span
              data-event-city={place}
              className={cn(
                "min-w-0 wrap-anywhere",
                look === "plate" && "layout:basis-full",
              )}
            >
              {place}
            </span>
          </>
        ) : null}
      </span>
    );
  },
);
EventFormatMark.displayName = "EventFormatMark";

/**
 * The one-icon form for a tight month-grid pill and its legend: an outline pin
 * in person, a FILLED pin hybrid, nothing online. Decorative — the caller
 * renders the format word for screen readers (pill) or beside it (legend).
 */
function EventFormatCalendarIcon({
  format,
  size = 12,
  className,
}: {
  format: EventFormat;
  size?: number;
  className?: string;
}) {
  if (format === "online") return null;
  const hybrid = format === "hybrid";
  return (
    <svg
      data-format-icon={hybrid ? "pin-filled" : "pin"}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={hybrid ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth={2.6}
      aria-hidden="true"
      focusable="false"
      className={cn("inline-block shrink-0 align-[-2px]", className)}
    >
      <path d={PIN_OUTLINE} />
      {hybrid ? null : <path d={PIN_DOT} />}
    </svg>
  );
}

export { EventFormatCalendarIcon, EventFormatMark };
