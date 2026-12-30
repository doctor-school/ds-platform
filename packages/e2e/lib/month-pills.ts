/**
 * #4349 — the pills a desktop month cell renders, predicted with the product's
 * own rule (`capDayEntries`, `@ds/events-storefront/month-grid`: live first,
 * then by the time shown to the viewer (004 EARS-12), at most three; EARS-19, the
 * canvas kit `design-source/events-feed-kit.js` `byDay`).
 *
 * The 004 month-view scenario checks every rendered pill against this plan,
 * so the classes it can demand are the classes the rule shows. On a month's
 * last day every planned эфир of the month sits on today, behind today's live
 * rooms; on the 1st before anything has ended nothing of the month is past
 * yet. `absent` names those days' reason instead of a floor the product
 * cannot meet.
 */
import { capDayEntries } from "@ds/events-storefront/month-grid";

export type PillClass = "live" | "planned" | "past";

export interface PillEntry {
  id: string;
  slug: string;
  startsAt: string;
  state: string;
  participationFormat: string;
  venueTimeZone: string | null;
}

export interface MonthPillPlan<E extends PillEntry> {
  /** Per shown day: the visible entries in render order, their classes, the folded rest. */
  days: Map<string, { visible: E[]; classes: PillClass[]; overflow: number }>;
  counts: Record<PillClass, number>;
  /**
   * Why the rule renders no pill of a class although the month holds such
   * entries, or `null` when it renders one (or the month holds none at all).
   */
  absent: Record<PillClass, string | null>;
}

/**
 * The zone an entry is shown in — 004 EARS-12: in person the city's, or Moscow's
 * without a city; otherwise the viewer's (Moscow's on the server, whose dates the
 * month grid keys its cells by).
 */
export function shownZoneOf(
  entry: Pick<PillEntry, "participationFormat" | "venueTimeZone">,
  viewerZone = "Europe/Moscow",
): string {
  return entry.participationFormat === "offline"
    ? (entry.venueTimeZone ?? "Europe/Moscow")
    : viewerZone;
}

/** The day of the month grid an entry stands on. */
export function shownDayOf(
  entry: Pick<PillEntry, "startsAt" | "participationFormat" | "venueTimeZone">,
): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: shownZoneOf(entry),
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(entry.startsAt));
}

const isEnded = (entry: PillEntry) =>
  entry.state === "ended" || entry.state === "in_archive";

/** 004 EARS-21 — an event cancelled from `published` keeps its day as the muted past pill. */
const isCancelled = (entry: PillEntry) => entry.state === "cancelled";

/** The pill class the month cell gives an entry (`gridWeeksOf`: live, else past day, ended or cancelled, else planned). */
export function pillClassOf(entry: PillEntry, today: string): PillClass {
  if (entry.state === "live") return "live";
  return shownDayOf(entry) < today || isEnded(entry) || isCancelled(entry)
    ? "past"
    : "planned";
}

/** `entries` in the read's own order (the month read is nearest-first). */
export function monthPillPlan<E extends PillEntry>(
  entries: readonly E[],
  today: string,
  viewerZone = "Europe/Moscow",
): MonthPillPlan<E> {
  const byDay = new Map<string, E[]>();
  for (const entry of entries) {
    const day = shownDayOf(entry);
    byDay.set(day, [...(byDay.get(day) ?? []), entry]);
  }
  const days: MonthPillPlan<E>["days"] = new Map();
  const counts: Record<PillClass, number> = { live: 0, planned: 0, past: 0 };
  for (const [day, dayEntries] of byDay) {
    const { visible, overflow } = capDayEntries(
      dayEntries as unknown as Parameters<typeof capDayEntries>[0],
      viewerZone,
    ) as unknown as { visible: E[]; overflow: number };
    const classes = visible.map((entry) => pillClassOf(entry, today));
    for (const c of classes) counts[c] += 1;
    days.set(day, { visible, classes, overflow });
  }
  const held = (c: PillClass) =>
    entries.some((entry) => pillClassOf(entry, today) === c);
  const reason = (c: PillClass): string | null => {
    if (counts[c] > 0 || !held(c)) return null;
    const days = [
      ...new Set(
        entries
          .filter((entry) => pillClassOf(entry, today) === c)
          .map(shownDayOf),
      ),
    ];
    return `every ${c} entry sits behind the three-pill cap of ${days.join(", ")}`;
  };
  return {
    days,
    counts,
    absent: {
      live: reason("live"),
      planned: reason("planned"),
      past: reason("past"),
    },
  };
}

/**
 * #4372 — why a month's read holds no past entry at all, or `null` when it
 * holds one (or when nothing excuses the absence).
 *
 * The month read carries only what has already aired as past (004 EARS-15:
 * the month's already-past events), so on the month's FIRST МСК day, before
 * its first эфир has ended, nothing of the month is past yet — the stage seed
 * on the 1st between 00:00 МСК and the day's first эфир. That one day is the
 * reason; on any other day a month without a past entry is a failure.
 */
export function noPastYetReason(
  entries: readonly PillEntry[],
  today: string,
  month: string,
): string | null {
  if (entries.some((entry) => pillClassOf(entry, today) === "past"))
    return null;
  if (today !== `${month}-01`) return null;
  return `${today} is the month's first day and none of its эфиры has ended yet`;
}

/**
 * #4630 — the overflow day's entries as the day feed lists them, read at
 * `now`: a past day lives wholly in «Прошедшие»; on today and later the
 * entries not ended are in «Будущие» and today's ended ones in «Прошедшие»
 * (004 «Amendment — 2026-10-05», the feed splits by lifecycle state; the seed
 * marks a grid event ended when it started before the seed instant).
 *
 * An event cancelled from `published` (004 EARS-21) is in «Будущие» only
 * while its start is in the future and never in «Прошедшие». The shared stage
 * stand keeps such events its drives leave; once one's start has passed the
 * feed no longer promises it (the API drops it at the air-window cutoff,
 * `now − 6 h`, `listingWhere`), while the month grid and the day agenda keep
 * it. A start after `now` read here was ahead when the page rendered too.
 */
export function overflowDayFeeds<E extends PillEntry>(
  entries: readonly E[],
  day: string,
  today: string,
  now: Date,
): { upcoming: E[]; past: E[] } {
  if (day < today)
    return { upcoming: [], past: entries.filter((e) => !isCancelled(e)) };
  const startAhead = (entry: E) => Date.parse(entry.startsAt) > now.getTime();
  return {
    upcoming: entries.filter(
      (entry) => !isEnded(entry) && (!isCancelled(entry) || startAhead(entry)),
    ),
    past: entries.filter(isEnded),
  };
}
