import type {
  DayAgendaRow,
  DotGridCell,
  MonthGridCell,
  MonthPickerCell,
  MonthPickerYear,
} from "@ds/design-system/blocks";
import {
  type MonthBroadcastEntry,
  type MonthlyEventCount,
  formatEventTime,
  MOSCOW_TIME_ZONE,
} from "@ds/schemas";

import { EVENT_FORMAT_WORDS, LISTING_COPY } from "../copy/listing-copy";
import type { PluralNoun } from "./event-count";
import type { BlockRead, EventsFeedPage, FeedTense } from "./feed";
import {
  type MonthDayCell,
  type MonthGrid,
  capDayEntries,
  formatAgendaDayTitle,
  formatCellDay,
  isMonthPast,
  monthShortLabels,
  orderDayEntries,
} from "./month-grid";

/**
 * The month view's block props from the one month model (wave-2 gate rows
 * 53–56) — the canvas kit's `gridWeeks` / `dotWeeks` / `agenda` / `pickerFor`
 * (`design-source/events-feed-kit.js`) over the read's entries, for both hosts.
 * Pure: hrefs come from the caller, copy from `LISTING_COPY.month`.
 */
const t = LISTING_COPY.month;

export interface MonthViewLinks {
  /** An event's page. */
  readonly event: (slug: string) => string;
  /** The feed moved to that day (row 53 «+N ещё», row 57). */
  readonly day: (isoDay: string) => string;
}

/** «time zone» by the feed card rule (004 EARS-12): the viewer's zone, the city's for an in-person event. */
function agendaTime(entry: MonthBroadcastEntry, viewerZone: string): string {
  const { time, zoneLabel } = formatEventTime({
    startsAt: entry.startsAt,
    participationFormat: entry.participationFormat,
    venueTimeZone: entry.venueTimeZone,
    viewerZone,
  });
  return `${time} ${zoneLabel}`;
}

/**
 * The time of a month cell: an in-person event shows it without the zone label
 * (004 EARS-24), which pushed the title out; the label is in the agenda of the
 * day and on the card.
 */
function pillTime(entry: MonthBroadcastEntry, viewerZone: string): string {
  const time = agendaTime(entry, viewerZone);
  return entry.participationFormat === "offline" ? time.split(" ")[0]! : time;
}

/** ≥1024 px: 7 columns, ≤3 pills «time zone · title» live first, «+N ещё» into the feed day. */
export function gridWeeksOf(
  grid: MonthGrid,
  links: MonthViewLinks,
  viewerZone: string,
): MonthGridCell[][] {
  return grid.weeks.map((week) =>
    week.map((cell, column): MonthGridCell => {
      if (!cell.inMonth || cell.isoDay === null) {
        return { dateLabel: String(cell.day), muted: true, mutedDate: true };
      }
      const { visible, overflow } = capDayEntries(cell.entries, viewerZone);
      return {
        dateLabel: cell.isToday
          ? `${cell.day}${t.todaySuffix}`
          : String(cell.day),
        today: cell.isToday,
        muted: column >= 5,
        mutedDate: cell.isPast,
        ...(visible.length > 0
          ? {
              pills: visible.map((entry) => ({
                href: links.event(entry.slug),
                time: pillTime(entry, viewerZone),
                title: entryTitle(entry),
                live: entry.state === "live",
                // 019 EARS-2 — the pill's format icon and its read-out word.
                format: entry.participationFormat,
                formatLabel: EVENT_FORMAT_WORDS[entry.participationFormat],
                // 004 EARS-21 — a cancelled pill is the muted past pill.
                past: cell.isPast || isEnded(entry) || isCancelled(entry),
                ...(isCancelled(entry) ? { cancelled: true } : {}),
              })),
            }
          : {}),
        ...(overflow > 0
          ? {
              more: {
                href: links.day(cell.isoDay),
                label: t.moreLink(overflow),
              },
            }
          : {}),
      };
    }),
  );
}

function isEnded(entry: MonthBroadcastEntry): boolean {
  return entry.state === "ended" || entry.state === "in_archive";
}

/** 004 EARS-21 — an event cancelled after it was announced keeps its day, marked. */
function isCancelled(entry: MonthBroadcastEntry): boolean {
  return entry.state === "cancelled";
}

/** The pill / agenda title — «Отменено · title» for a cancelled event (the canvas kit). */
function entryTitle(entry: MonthBroadcastEntry): string {
  return isCancelled(entry) ? t.cancelledTitle(entry.title) : entry.title;
}

function cancelledCount(entries: readonly MonthBroadcastEntry[]): number {
  return entries.filter(isCancelled).length;
}

/** The dot grid (below 1024 px, and the compact month of the feed column). */
export function dotWeeksOf(grid: MonthGrid, noun: PluralNoun): DotGridCell[][] {
  return grid.weeks.map((week) =>
    week.map((cell): DotGridCell => {
      const entries = cell.inMonth ? cell.entries : [];
      return {
        day: cell.day,
        inMonth: cell.inMonth,
        today: cell.isToday,
        dots: capDayEntries(entries, MOSCOW_TIME_ZONE).visible.map((entry) =>
          entry.state === "live"
            ? "live"
            : cell.isPast || isEnded(entry) || isCancelled(entry)
              ? "past"
              : "event",
        ),
        ariaLabel:
          cell.isoDay === null
            ? String(cell.day)
            : [
                formatCellDay(cell.isoDay),
                entries.length > 0
                  ? t.dayEventsLabel(entries.length, noun)
                  : null,
                cancelledCount(entries) > 0
                  ? t.dayCancelledLabel(cancelledCount(entries))
                  : null,
              ]
                .filter(Boolean)
                .join(", "),
      };
    }),
  );
}

/** The agenda of one tapped day (row 55). */
export interface AgendaDay {
  title: string;
  rows: DayAgendaRow[];
  emptyText: string;
}

export function agendaDaysOf(
  grid: MonthGrid,
  links: MonthViewLinks,
  noun: PluralNoun,
  viewerZone: string,
): Record<number, AgendaDay> {
  const days: Record<number, AgendaDay> = {};
  for (const cell of grid.weeks.flat()) {
    if (!cell.inMonth || cell.isoDay === null) continue;
    days[cell.day] = {
      title: `${formatAgendaDayTitle(cell.isoDay)}${cell.isToday ? t.todaySuffix : ""}`,
      emptyText: t.agendaEmpty(noun),
      rows: orderDayEntries(cell.entries, viewerZone).map((entry) => ({
        href: links.event(entry.slug),
        time: agendaTime(entry, viewerZone),
        school: entry.school,
        title: entryTitle(entry),
        live: entry.state === "live",
        liveLabel: t.agendaLive,
        // 019 EARS-2 — the row's format mark, the city inside it.
        formatMark: {
          format: entry.participationFormat,
          label: EVENT_FORMAT_WORDS[entry.participationFormat],
          city: entry.venueCity,
        },
      })),
    };
  }
  return days;
}

/** The day the agenda opens on: today in the current month, else the month's first event day. */
export function defaultAgendaDay(grid: MonthGrid): number {
  if (grid.todayDom !== null) return grid.todayDom;
  const first = grid.weeks
    .flat()
    .find((cell: MonthDayCell) => cell.inMonth && cell.entries.length > 0);
  return first?.day ?? 1;
}

/** The picker's years: each month's count, «архив» for an empty past month, muted when empty (row 54). */
export function pickerYearsOf(
  counts: readonly (readonly [string, readonly MonthlyEventCount[]])[],
  displayed: string,
  noun: PluralNoun,
  monthLink: (month: string) => string,
  /** The page's one today (D10) — «архив» marks a month before its month. */
  today: string,
): MonthPickerYear[] {
  const labels = monthShortLabels();
  return counts.map(([year, rows]) => {
    const byMonth = new Map(rows.map((row) => [row.month, row.count]));
    const months: MonthPickerCell[] = labels.map((label, i) => {
      const month = `${year}-${String(i + 1).padStart(2, "0")}`;
      const count = byMonth.get(i + 1) ?? 0;
      const current = month === displayed;
      return {
        label,
        note:
          count > 0
            ? t.pickerCount(count, noun)
            : isMonthPast(month, today)
              ? t.pickerPast
              : t.pickerEmpty(noun),
        current,
        muted: count === 0,
        ...(current ? {} : { href: monthLink(month) }),
      };
    });
    return { year, months };
  });
}

/**
 * The month the view opens on when the URL names none (#2768). «Будущие» opens
 * on today's month. «Прошедшие» opens on the month the latest past event shows
 * the feed read holds — that read is the tab's own, every facet applied, and
 * newest first, so its latest card is the latest matching past event — and on
 * today's month when there is none (or the read failed).
 */
export function defaultDisplayedMonth(
  read: BlockRead<EventsFeedPage>,
  tense: FeedTense,
  today: string,
): string {
  if (tense === "past" && read.ok && read.value.cards.length > 0) {
    return read.value.cards
      .map(
        (card) =>
          formatEventTime({
            startsAt: card.startsAt,
            participationFormat: card.format,
            venueTimeZone: card.venueTimeZone,
            viewerZone: MOSCOW_TIME_ZONE,
          }).groupMonth,
      )
      .reduce((latest, month) => (month > latest ? month : latest));
  }
  return today.slice(0, 7);
}
