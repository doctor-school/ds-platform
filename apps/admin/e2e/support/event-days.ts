import { instantToMskDay } from "@ds/schemas";

/** One day box of the roster: its date and the two texts the box carries. */
export interface EventDay {
  day: string;
  short: string;
  label: string;
}

const HOUR_MS = 60 * 60 * 1000;

function eventDay(day: string): EventDay {
  const [, month, date] = day.split("-");
  const short = `${date}.${month}`;
  const long = new Intl.DateTimeFormat("ru-RU", {
    timeZone: "UTC",
    day: "numeric",
    month: "long",
  }).format(new Date(`${day}T00:00:00Z`));
  return { day, short, label: `${short} — присутствие ${long}` };
}

/**
 * 044 EARS-34 — the schedule of an ordinary event held on two Moscow days: from
 * noon a week ahead for 24 hours, and the days its roster must offer.
 */
export function twoDayEvent(): {
  startsAtMsk: string;
  durationMin: number;
  days: [EventDay, EventDay];
} {
  const start = Date.now() + 7 * 24 * HOUR_MS;
  const first = instantToMskDay(new Date(start));
  const second = instantToMskDay(new Date(start + 24 * HOUR_MS));
  return {
    startsAtMsk: `${first}T12:00`,
    durationMin: 24 * 60,
    days: [eventDay(first), eventDay(second)],
  };
}
