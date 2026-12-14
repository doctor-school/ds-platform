import { parseBubbleDate } from "../cleansing/source-dates.js";

/** 043 EARS-7 — the values of the `old_platform_consent_source` enum. */
export type OldPlatformConsentSource = "form-checkbox" | "no-evidence";

/**
 * The bulk load: [2023-08-13 00:00, 2023-08-15 00:00) Europe/Moscow, as UTC
 * (Moscow is a fixed UTC+3 since 2014). Bubble dates are read as UTC.
 */
const BULK_FROM = Date.UTC(2023, 7, 12, 21, 0, 0);
const BULK_TO = Date.UTC(2023, 7, 14, 21, 0, 0);

/** A person's Bubble row, or null for a row of another base. */
export interface ConsentMember {
  readonly bubbleRow: Readonly<Record<string, string>> | null;
}

const inBulkWindow = (dates: readonly number[]) =>
  dates.length > 0 && dates.every((t) => t >= BULK_FROM && t < BULK_TO);

/**
 * 043 EARS-7 (043-design §5) — the consent source of one imported person.
 *
 * Only the Bubble `Creation Date` counts: a `WebUser` row is a copy made by
 * the Directual intake scenarios, so a `WebUser` link or date proves no
 * checkbox, and a `WebUser`-only person is `form-checkbox`.
 *
 * Merged person (the members folded under one key): `no-evidence` iff at least
 * one member Bubble row carries a parsed `Creation Date` AND every such date
 * is in the bulk window; otherwise `form-checkbox` — a form registration
 * on any of the person's Bubble rows proves the checkbox. A member Bubble row
 * with no parsed date neither makes nor breaks the bulk source.
 */
export function consentSource(
  members: readonly ConsentMember[],
): OldPlatformConsentSource {
  const dates = members.flatMap((m) => {
    const d = parseBubbleDate(m.bubbleRow?.["Creation Date"] ?? "");
    return d === null ? [] : [d.getTime()];
  });
  return inBulkWindow(dates) ? "no-evidence" : "form-checkbox";
}

/** One source record of a person, as the consent rule reads it. */
export interface ConsentRecord {
  readonly system: string;
  readonly createdAt: Date | null;
}

/**
 * The consent source of a person made from source records (#4490): the Bubble
 * rule above, and — ADR-0016 design §2.1 `old_platform_people` — `no-evidence`
 * for a person the 2024 intake alone brought in.
 */
export function personConsentSource(
  records: readonly ConsentRecord[],
): OldPlatformConsentSource {
  if (records.every((r) => r.system === "intake-2024")) return "no-evidence";
  const bubble = records.flatMap((r) =>
    r.system === "bubble" && r.createdAt !== null
      ? [r.createdAt.getTime()]
      : [],
  );
  return inBulkWindow(bubble) ? "no-evidence" : "form-checkbox";
}
