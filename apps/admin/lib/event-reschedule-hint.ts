import type { EventAdminDetail } from "@ds/schemas";
import {
  startFieldValue,
  typedInstant,
  type TypedStart,
  typingZone,
} from "@/lib/event-time";

/**
 * 007 EARS-19, EARS-28 — whether the edit form states under the date field that
 * the registrants will get a letter about the new date: only for a `published`
 * event whose typed start names another moment than the stored one, whatever
 * changed it — the hours, the city, the zone or the format. A `draft`, `live` or
 * `ended` start change sends no letter, so it shows nothing.
 */
export function showsRescheduleHint(
  detail:
    | Pick<
        EventAdminDetail,
        "state" | "startsAt" | "participationFormat" | "venueTimeZone"
      >
    | undefined,
  fields: TypedStart,
): boolean {
  if (!detail || detail.state !== "published") return false;
  // The untouched hours in the untouched zone keep the stored instant, which
  // the wall clock cannot always name (the second of two repeated hours).
  const untouched =
    fields.startsAt.slice(0, 16) === startFieldValue(detail) &&
    typingZone(fields) ===
      typingZone({
        participationFormat: detail.participationFormat,
        venueTimeZone: detail.venueTimeZone ?? "",
      });
  if (untouched) return false;
  const next = typedInstant(fields);
  return (
    next !== null && next.getTime() !== new Date(detail.startsAt).getTime()
  );
}
