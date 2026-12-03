import type { oldPlatformConsentSource } from "@ds/db";

import type { JoinedPerson } from "./join.js";
import { parseBubbleDate } from "./source-dates.js";

/**
 * 043 EARS-7 — the values of the `old_platform_consent_source` enum. This
 * import writes only `form-registrant` / `bulk-2023` ({@link consentSource});
 * `intake-2024` is written by the 2024-intake transform (#4505) and is read
 * back here when such a person is met again.
 */
export type OldPlatformConsentSource =
  (typeof oldPlatformConsentSource.enumValues)[number];

/**
 * The bulk load: [2023-08-13 00:00, 2023-08-15 00:00) Europe/Moscow, as UTC
 * (Moscow is a fixed UTC+3 since 2014). Bubble dates are read as UTC.
 */
const BULK_FROM = Date.UTC(2023, 7, 12, 21, 0, 0);
const BULK_TO = Date.UTC(2023, 7, 14, 21, 0, 0);

/**
 * 043 EARS-7 (043-design §5) — the consent source of one imported person.
 *
 * Only the Bubble `Creation Date` counts: a `WebUser` row is a copy made by
 * the Directual intake scenarios, so a `WebUser` link or date proves no
 * checkbox, and a `WebUser`-only person is `form-registrant`.
 *
 * Merged person (the members folded under one key): `bulk-2023` iff at least
 * one member Bubble row carries a parsed `Creation Date` AND every such date
 * is in the bulk window; otherwise `form-registrant` — a form registration
 * on any of the person's Bubble rows proves the checkbox. A member Bubble row
 * with no parsed date neither makes nor breaks the bulk source.
 */
export function consentSource(
  members: readonly Pick<JoinedPerson, "bubbleRow">[],
): Exclude<OldPlatformConsentSource, "intake-2024"> {
  const dates = members.flatMap((m) => {
    const d = parseBubbleDate(m.bubbleRow?.["Creation Date"] ?? "");
    return d === null ? [] : [d.getTime()];
  });
  return dates.length > 0 && dates.every((t) => t >= BULK_FROM && t < BULK_TO)
    ? "bulk-2023"
    : "form-registrant";
}
