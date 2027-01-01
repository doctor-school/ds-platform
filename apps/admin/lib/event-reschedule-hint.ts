import type { EventAdminDetail } from "@ds/schemas";
import {
  startMoment,
  type StoredEventTime,
  type TypedStart,
} from "@/lib/event-time";

/**
 * 007 EARS-19, EARS-28 — whether the edit form states under the date field that
 * the registrants will get a letter about the new time: only for a `published`
 * event whose typed start names another moment than the stored one, whatever
 * changed it — the hours, the city, the zone or the format. A `draft`, `live` or
 * `ended` start change sends no letter, so it shows nothing.
 */
export function showsRescheduleHint(
  detail:
    | (Omit<StoredEventTime, "durationMin"> & Pick<EventAdminDetail, "state">)
    | undefined,
  fields: TypedStart,
): boolean {
  if (!detail || detail.state !== "published") return false;
  const next = startMoment(fields, detail);
  return (
    next !== null && next.getTime() !== new Date(detail.startsAt).getTime()
  );
}
