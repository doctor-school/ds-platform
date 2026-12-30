import * as React from "react";

import { cn } from "../lib/utils";
import {
  EventFormatCalendarIcon,
  type EventFormat,
} from "../primitives/event-format-mark";
import { Link } from "../primitives/link";

/**
 * Neo-brutalist month-calendar grid — desktop pane (004 EARS-19, source
 * `design-source/events-feed-month.dc.html`). A DISPLAY-ONLY 7-column month grid:
 * each in-month day renders its events as pills (`time · title`, linking to the
 * event page), a red live pill for an airing event, or a muted linked pill for
 * an already-past event; today is outlined; weekend and neighbour-month cells
 * take the faint calendar surface. A state legend sits below the grid.
 *
 * A PRESENTATION unit only — all data (the МСК day bucketing, the today/past
 * flags), copy (the pill/day labels, legend + live labels), and routing (the pill
 * hrefs) are computed by the app and passed in. Geometry lives HERE in the SoT
 * (the `840px` min-width, `118px` cell height, the pill/day paddings) — the
 * app-scoped `no-arbitrary-tailwind-value` gate forbids those computed dimensions
 * in `apps/*`. Colour + type flow through tokens → light/dark flip automatically.
 * The grid scrolls horizontally on a narrow desktop viewport (`overflow-x-auto`),
 * never squeezing the 7 columns below their legible width.
 */

/** One event pill in a day cell — links to the event page (`/webinars/:slug`, EARS-8). */
export interface MonthGridPill {
  href: string;
  /** Start time with its zone, e.g. `19:00 МСК`; an in-person event's has no zone. */
  time: string;
  /** Event title. */
  title: string;
  /** Whether the event is airing now — renders the red live pill (EARS-9 parity). */
  live?: boolean;
  /** Whether the event has ended; keeps its title and link in a muted pill. */
  past?: boolean;
  /** The event was cancelled: `title` opens with that word, so the pill shows one line more. */
  cancelled?: boolean;
  /**
   * 019 EARS-2 (Amendment 2026-12-17) — the participation format: an outline
   * pin before the time in person, a filled pin hybrid, no icon online.
   */
  format?: EventFormat;
  /** The format word (catalog copy), read out before the time; required with {@link format}. */
  formatLabel?: string;
}

/** One day cell of the desktop grid. */
export interface MonthGridCell {
  /** The day label — a bare number, or the app-composed «16 · сегодня» for today. */
  dateLabel: string;
  /** Today's cell — outlined, with the date on a filled chip. */
  today?: boolean;
  /**
   * A weekend or neighbour-month cell — the faint calendar surface (owner rule
   * on #1052 verdict #2: the muted BACKGROUND marks weekends and out-of-month
   * filler ONLY; an empty weekday keeps the card surface).
   */
  muted?: boolean;
  /** The date ink reads muted (past / weekend / empty / neighbour day). */
  mutedDate?: boolean;
  /** Linked event pills; future/today may be capped, while past events stay explicit. */
  pills?: MonthGridPill[];
  /**
   * The «+N ещё» overflow link when the day carries more events than the
   * 3-pill cap (canvas update 2026-07-17) — targets the week listing anchored
   * at the day's group.
   */
  more?: { href: string; label: string };
  /** The muted aggregate note for an already-past day («2 эфира · прошли»). */
  note?: string;
}

export interface MonthCalendarGridProps {
  /** The 7 Monday-first weekday header labels («пн»…«вс»). */
  weekdays: readonly string[];
  /** Monday-first weeks, each exactly 7 cells. */
  weeks: readonly (readonly MonthGridCell[])[];
  /** Live-signal copy — «В эфире» (screen-reader label on a red pill; the pulsing dot is the visible cue). */
  liveLabel: string;
  /**
   * The legend labels — airing / planned / past-or-empty, then (019 EARS-2)
   * the in-person and hybrid pill icons when the host labels them.
   */
  legend: {
    live: string;
    planned: string;
    past: string;
    offline?: string;
    hybrid?: string;
  };
  /**
   * The bottom-right accent link to the NEXT month (displayed month + 1,
   * canvas line 155, «Декабрь 2026 →») — always-on regardless of event data
   * (owner rule on #1052 verdict #2).
   */
  nextMonthLink?: { href: string; label: string };
  /**
   * The return-from-future accent link to the PREVIOUS month («← Июнь 2026»),
   * rendered just left of the next-month link. The app supplies it ONLY when the
   * displayed month is strictly in the future (004 owner verdict #5 on #1052: the
   * current or a past month withholds it so backward browsing is never motivated).
   */
  prevMonthLink?: { href: string; label: string };
}

/**
 * The pulsing round live dot (mirrors the webinar-card signal); decorative — the
 * sr-only label carries the meaning. INLINE in the pill's single text run
 * (canvas line 240: the live prefix is an in-text glyph, not a left column), so
 * multi-line pill text wraps around it instead of centring beside it.
 */
function LiveDot() {
  return (
    <span
      aria-hidden="true"
      className="mr-1.5 inline-block size-1.5 rounded-full bg-live-foreground animate-live-pulse"
    />
  );
}

const NBSP = "\u00a0";

/**
 * The pill's visible run, `time zone · title`. The first letters of the title
 * must stand on a line the clamp shows, at the narrowest pill too (the grid's
 * `min-w`), so each part of the run is tied to the next one exactly where it
 * could otherwise break away and push the title down. A no-break space ties;
 * a tied word that does not fit its line is split there by `break-words`.
 *
 * - No zone (in person), or «МСК» with nothing before the time: line 1 holds
 *   `time zone ·`, so the run is plain text.
 * - A pin or the live dot narrows line 1, and a zone of five characters
 *   («МСК+7») fills it: «·» is tied to the title.
 * - Where the zone itself can wrap — a difference beside a pin or the dot,
 *   «МСК» beside both — it is tied to the title as well.
 * - A cancelled pill and a zone of six characters or more («МСК−10»,
 *   «МСК+2:30») have a line more ({@link pillLines}), so only «·» is tied: such a
 *   zone leaves its line no room for the title, and how much is left of it
 *   differs between browser versions.
 *
 * The label itself never breaks: neither «+» nor the minus sign U+2212 opens a
 * line break, as a hyphen would.
 */
function pillRun({
  time,
  title,
  live,
  cancelled,
  format,
  formatLabel,
}: MonthGridPill) {
  const pin = format && formatLabel && format !== "online";
  const [, zone = ""] = time.split(" ");
  const longZone = zone.length > "МСК".length;
  if (zone === "" || (!longZone && !pin)) return `${time} · ${title}`;
  if (cancelled || fillsLine(zone)) return `${time} ·${NBSP}${title}`;
  const zoneCanWrap = longZone ? Boolean(pin) || live === true : live === true;
  return `${time}${zoneCanWrap ? NBSP : " "}·${NBSP}${title}`;
}

/** «МСК−10», «МСК+2:30» — a zone that takes a line of a narrow pill by itself. */
function fillsLine(zone: string): boolean {
  return zone.length > "МСК+7".length;
}

/**
 * The most lines the pill shows: two, plus one for a zone that fills a line by
 * itself, plus the ones the word «Отменено» before the title takes — so the
 * title is readable in every cell, not only its marks. A shorter run takes
 * fewer.
 */
function pillLines({ time, cancelled }: MonthGridPill): string {
  const [, zone = ""] = time.split(" ");
  if (cancelled) {
    return zone.length > "МСК".length ? "line-clamp-4" : "line-clamp-3";
  }
  return fillsLine(zone) ? "line-clamp-3" : "line-clamp-2";
}

function LegendSwatch({ className }: { className?: string }) {
  return (
    <span aria-hidden="true" className={cn("size-3 shrink-0", className)} />
  );
}

const MonthCalendarGrid = React.forwardRef<
  HTMLDivElement,
  MonthCalendarGridProps & React.HTMLAttributes<HTMLDivElement>
>(
  (
    {
      weekdays,
      weeks,
      liveLabel,
      legend,
      nextMonthLink,
      prevMonthLink,
      className,
      ...props
    },
    ref,
  ) => (
    <div ref={ref} className={className} {...props}>
      {/* `relative`: the pills' `sr-only` words are absolute; unless this scroll
        box is their containing block they escape its clip and widen the page. */}
      <div className="relative mt-7 overflow-x-auto border-2 border-border bg-card shadow-lg">
        <div className="min-w-[840px]">
          {/* Weekday header. Display-only calendar → NO ARIA grid roles: an
            incomplete grid/row/gridcell chain fails `aria-required-parent`, and
            the semantics add nothing over the visible layout (the pills are
            links, the dates are text). Weekday ink is the AA-safe quiet tier
            (`text-muted-foreground`, #270) — the fainter `muted-2`/`faint`
            neutral-400/500 fails contrast on `bg-card`. */}
          <div className="grid grid-cols-7 border-b-2 border-border">
            {weekdays.map((name) => (
              <span
                key={name}
                className="p-3 text-eyebrow font-extrabold uppercase tracking-micro text-muted-foreground"
              >
                {name}
              </span>
            ))}
          </div>

          {weeks.map((week, wi) => (
            <div
              key={wi}
              className="grid grid-cols-7 border-b border-hairline last:border-b-0"
            >
              {week.map((cell, ci) => (
                <div
                  key={ci}
                  className={cn(
                    "min-h-[118px] border-r border-hairline p-2.5 last:border-r-0",
                    cell.muted && "bg-calendar-muted",
                    cell.today &&
                      "relative outline outline-[3px] -outline-offset-[3px] outline-primary-action",
                  )}
                >
                  <span
                    className={cn(
                      "text-caption font-extrabold",
                      cell.today
                        ? "bg-primary-action px-2 py-0.5 text-primary-foreground"
                        : cell.mutedDate
                          ? "text-muted-foreground"
                          : "text-foreground",
                    )}
                  >
                    {cell.dateLabel}
                  </span>

                  <div className="mt-0.5">
                    {/* Canvas lines 234–235: a BLOCK pill whose text is one inline
                      run `{time} · {title}` — it wraps inside the pill and never
                      leaks past the cell (the #1052 overflow defect came from
                      the flex row keeping the text span at content width). */}
                    {(cell.pills ?? []).map((pill, pi) => (
                      <a
                        key={pi}
                        href={pill.href}
                        className={cn(
                          "mt-1.5 block px-2 py-1.5 text-eyebrow leading-[1.35] break-words no-underline outline-none focus-visible:shadow-focus",
                          // Both pill kinds share the 700 text tier (owner
                          // verdict #3 on #1052 → #1080): the red fill is the
                          // live signal, the copy weighs like a planned pill.
                          // The 800 tier stays reserved for the micro uppercase
                          // LIVE badges (Badge `live`, webinar-card ribbon,
                          // day-agenda chip).
                          pill.live
                            ? "bg-live font-bold text-live-foreground"
                            : pill.past
                              ? "cursor-pointer border border-hairline bg-calendar-muted font-bold text-muted-foreground hover:border-primary-action hover:bg-muted hover:text-foreground active:bg-tint active:text-tint-foreground"
                              : "bg-tint font-bold text-tint-foreground",
                        )}
                      >
                        {/* Canvas `clamp2`: the pill's whole inline run clamps at
                          two lines ({@link pillLines}) inside an inner span (the `<a>` keeps its
                          padding/bg); the live dot + sr-only label stay IN the
                          run so wrapped text flows around the glyph. */}
                        <span className={cn(pillLines(pill), "break-words")}>
                          {/* The hidden words come first: the spaces that part
                            them for a screen reader then stand at the line's
                            start, where they collapse and widen no gap. */}
                          {pill.live ? (
                            <>
                              <span className="sr-only">{liveLabel}</span>{" "}
                            </>
                          ) : null}
                          {pill.format && pill.formatLabel ? (
                            <>
                              <span className="sr-only">{`${pill.formatLabel},`}</span>{" "}
                            </>
                          ) : null}
                          {pill.live ? <LiveDot /> : null}
                          {pill.format && pill.formatLabel ? (
                            <EventFormatCalendarIcon
                              format={pill.format}
                              className="mr-1"
                            />
                          ) : null}
                          {pillRun(pill)}
                        </span>
                      </a>
                    ))}

                    {cell.more ? (
                      <a
                        href={cell.more.href}
                        className="mt-1.5 block px-2 py-1 text-eyebrow font-extrabold text-tint-foreground underline decoration-2 underline-offset-3 outline-none focus-visible:shadow-focus"
                      >
                        {cell.more.label}
                      </a>
                    ) : null}

                    {cell.note ? (
                      <span className="mt-1.5 block text-eyebrow font-semibold text-muted-foreground">
                        {cell.note}
                      </span>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>

      {/* Legend row — canvas lines 149–156: the three labelled swatches left
        (WCAG 1.4.1: colour is never the only cue), the accent link to the
        nearest future month with events bottom-right. */}
      <div className="mt-6 flex flex-wrap items-center justify-between gap-4">
        <div
          data-testid="grid-legend"
          className="flex flex-wrap items-center gap-5 text-xs font-bold text-muted-foreground"
        >
          <span className="inline-flex items-center gap-2">
            <LegendSwatch className="bg-live" />
            {legend.live}
          </span>
          <span className="inline-flex items-center gap-2">
            <LegendSwatch className="bg-tint" />
            {legend.planned}
          </span>
          <span className="inline-flex items-center gap-2">
            <LegendSwatch className="border border-hairline bg-calendar-muted" />
            {legend.past}
          </span>
          {(["offline", "hybrid"] as const).map((format) =>
            legend[format] ? (
              <span key={format} className="inline-flex items-center gap-1.5">
                <EventFormatCalendarIcon format={format} size={14} />
                {legend[format]}
              </span>
            ) : null,
          )}
        </div>
        {prevMonthLink || nextMonthLink ? (
          <div className="flex flex-wrap items-center gap-5">
            {/* Return-from-future link (owner verdict #5) — left of the always-on
              next-month link, present only on a strictly-future month. */}
            {prevMonthLink ? (
              <Link
                variant="inline"
                href={prevMonthLink.href}
                data-testid="prev-month-link"
                className="text-caption font-bold"
              >
                {prevMonthLink.label}
              </Link>
            ) : null}
            {nextMonthLink ? (
              <Link
                variant="inline"
                href={nextMonthLink.href}
                data-testid="next-month-link"
                className="text-caption font-bold"
              >
                {nextMonthLink.label}
              </Link>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  ),
);
MonthCalendarGrid.displayName = "MonthCalendarGrid";

export { MonthCalendarGrid };
