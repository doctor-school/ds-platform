import {
  type CopyEventRequest,
  MSK_LOCAL_DATETIME,
  mskLocalToInstant,
} from "@ds/schemas";
import type { TaxonomyHttpError } from "@/providers/data-provider";

/**
 * 007 EARS-22 (#4432) — the `CopyEvent` request the «Копировать» form sends.
 *
 * The operator enters the copy's start as a МСК date and time (the same
 * `datetime-local` wall-clock the event form takes); the route takes ONE
 * instant, so the conversion is the shared `mskLocalToInstant`. A plain copy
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
  startsAtMsk: string,
  replacement?: { asReplacement: boolean; sourceVersion: number },
): {
  url: string;
  method: "post";
  values: CopyEventRequest;
  meta?: { version: number };
} | null {
  if (!MSK_LOCAL_DATETIME.test(startsAtMsk)) return null;
  const startsAt = mskLocalToInstant(startsAtMsk).toISOString();
  const url = `/v1/admin/events/${sourceId}/copy`;
  if (replacement?.asReplacement) {
    return {
      url,
      method: "post",
      values: { startsAt, asReplacement: true },
      meta: { version: replacement.sourceVersion },
    };
  }
  return { url, method: "post", values: { startsAt } };
}

/**
 * The RU catalog key of a refused copy. A 400 here can only come from the
 * source's own data — its kind was retired or no longer allows its format —
 * because the form itself only sends a valid start; a 404 is a source that is
 * gone; a 412 is a cancelled source that changed since the page was read (a
 * replacement copy only); anything else is the generic failure.
 */
export function eventCopyErrorKey(error: unknown): string {
  const status = (error as TaxonomyHttpError | undefined)?.statusCode;
  if (status === 400) return "events.copy.errors.invalidSource";
  if (status === 404) return "events.copy.errors.notFound";
  // 007 EARS-23 — a replacement copy is conditional on the source's version.
  if (status === 412) return "events.copy.errors.stale";
  return "events.copy.errors.failed";
}
