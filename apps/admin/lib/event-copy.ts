import {
  type CopyEventRequest,
  LocalDateTimeSchema,
  MSK_LOCAL_DATETIME,
  mskLocalToInstant,
} from "@ds/schemas";
import { eventTimeRefusal } from "@/lib/event-time-refusal";
import type { TaxonomyHttpError } from "@/providers/data-provider";

/**
 * 007 EARS-22 (#4432) — the `CopyEvent` request the «Копировать» form sends.
 *
 * The operator enters the copy's start as the date and time the event form takes.
 * For an online or hybrid source that is МСК, and the route takes ONE instant, so
 * the conversion is the shared `mskLocalToInstant`; for an in-person source it is
 * the time of the source's city, which the server converts (007 EARS-26). A plain copy
 * creates a new event rather than changing the source, so it carries no
 * `If-Match` (`meta` is absent) — the data provider's `custom` path adds the
 * fresh `Idempotency-Key` and the CSRF proof. `null` when the start is empty
 * or not a wall-clock value: the form refuses to submit, nothing is sent.
 *
 * 007 EARS-23 (#4433) — with «Это замена отменённого мероприятия» checked the
 * copy also writes the cancelled source's replacement link, so it is
 * conditional on the source version the page rendered: `meta.version` becomes
 * the `If-Match`.
 */
export function eventCopyRequest(
  sourceId: string,
  start: { typed: string; inPerson: boolean },
  replacement?: { asReplacement: boolean; sourceVersion: number },
): {
  url: string;
  method: "post";
  values: CopyEventRequest;
  meta?: { version: number };
} | null {
  if (!MSK_LOCAL_DATETIME.test(start.typed)) return null;
  const value: CopyEventRequest = start.inPerson
    ? { startsAtLocal: LocalDateTimeSchema.parse(start.typed.slice(0, 16)) }
    : { startsAt: mskLocalToInstant(start.typed).toISOString() };
  const url = `/v1/admin/events/${sourceId}/copy`;
  if (replacement?.asReplacement) {
    return {
      url,
      method: "post",
      values: { ...value, asReplacement: true },
      meta: { version: replacement.sourceVersion },
    };
  }
  return { url, method: "post", values: value };
}

/**
 * The RU catalog key of a refused copy. A 400 here can only come from the
 * source's own data — its kind was retired or no longer allows its format —
 * because the form itself only sends a valid start; a 404 is a source that is
 * gone; a 412 is a cancelled source that changed since the page was read (a
 * replacement copy only); anything else is the generic failure.
 */
export function eventCopyErrorKey(error: unknown): string {
  // 007 EARS-28 — the clocks of the city skip the typed time.
  if (eventTimeRefusal(error)?.reason === "skipped")
    return "events.copy.errors.skipped";
  const status = (error as TaxonomyHttpError | undefined)?.statusCode;
  if (status === 400) return "events.copy.errors.invalidSource";
  if (status === 404) return "events.copy.errors.notFound";
  // 007 EARS-23 — a replacement copy is conditional on the source's version.
  if (status === 412) return "events.copy.errors.stale";
  return "events.copy.errors.failed";
}
