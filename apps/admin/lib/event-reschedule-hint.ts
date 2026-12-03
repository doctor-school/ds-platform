import type { EventAdminDetail } from "@ds/schemas";
import { instantToMskInput } from "@/lib/msk";

/**
 * 007 EARS-19 — whether the edit form states under the date field that the
 * registrants will get a letter about the new date: only for a `published`
 * event whose start field holds a МСК value other than the stored instant. A
 * `draft`, `live` or `ended` start change sends no letter (EARS-19), so it
 * shows nothing; returning the field to the stored value hides the hint again.
 */
export function showsRescheduleHint(
  detail: Pick<EventAdminDetail, "state" | "startsAt"> | undefined,
  startsAtMsk: string,
): boolean {
  if (!detail || detail.state !== "published" || !startsAtMsk) return false;
  // A datetime-local value is minute-precision `YYYY-MM-DDTHH:mm`.
  return startsAtMsk.slice(0, 16) !== instantToMskInput(detail.startsAt);
}
