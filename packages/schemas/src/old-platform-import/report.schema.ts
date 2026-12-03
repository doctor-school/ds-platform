import { z } from "zod";

/**
 * 043 — the report contract of the old-platform import (043-design §7): the
 * one JSON line the `old-platform:import` CLI prints at the end of a run, the
 * operator's machine-readable contract. Counts and reason codes only — the
 * schema is strict, so no key can carry a person-bound value.
 */

/** The export files a run reads (043 EARS-1); each has a `read` counter. */
export const OLD_PLATFORM_IMPORT_SOURCES = [
  "bubbleUsers",
  "webUsers",
  "additionalEmails",
  "additionalPhones",
  "bubbleSpecialties",
  "directualSpecialities",
] as const;
export type OldPlatformImportSource =
  (typeof OLD_PLATFORM_IMPORT_SOURCES)[number];

/** Why a stopped run stopped (EARS-14); never a driver's message. */
export const OLD_PLATFORM_IMPORT_ABORT_REASONS = [
  "idp-unavailable",
  "db-unavailable",
] as const;

const count = z.number().int().nonnegative();

const ReadCountsSchema = z.strictObject(
  Object.fromEntries(OLD_PLATFORM_IMPORT_SOURCES.map((s) => [s, count])) as {
    [K in OldPlatformImportSource]: typeof count;
  },
);

export const OldPlatformImportReportSchema = z.strictObject({
  dryRun: z.boolean(),
  read: ReadCountsSchema,
  joined: z.strictObject({
    byBubbleId: count,
    byEmail: count,
    webUserOnly: count,
  }),
  union: count,
  merged: z.strictObject({ webUserRows: count, byKey: count }),
  skipped: z.strictObject({
    "no-email": count,
    "invalid-email": count,
    "write-failed": count,
  }),
  created: count,
  updated: count,
  unchanged: count,
  consentSource: z.strictObject({
    "form-registrant": count,
    "bulk-2023": count,
    "intake-2024": count,
  }),
  /** Per field of the 043-design §4 field map (EARS-8). */
  fields: z.record(
    z.string().regex(/^[a-zA-Z]+$/),
    z.strictObject({ stored: count, unparsed: count }),
  ),
  phone: z.strictObject({ stored: count, "phone-unparsed": count }),
  specialty: z.strictObject({
    primary: count,
    additional: count,
    "specialty-unmapped": count,
  }),
  photo: z.strictObject({ stored: count, "photo-unavailable": count }),
  contacts: z.strictObject({ email: count, phone: count }),
  aborted: z.enum(OLD_PLATFORM_IMPORT_ABORT_REASONS).nullable(),
});
export type OldPlatformImportReport = z.infer<
  typeof OldPlatformImportReportSchema
>;

/** A report with every counter at zero — the start state of a run. */
export function emptyOldPlatformImportReport(opts: {
  dryRun: boolean;
}): OldPlatformImportReport {
  return {
    dryRun: opts.dryRun,
    read: Object.fromEntries(
      OLD_PLATFORM_IMPORT_SOURCES.map((s) => [s, 0]),
    ) as OldPlatformImportReport["read"],
    joined: { byBubbleId: 0, byEmail: 0, webUserOnly: 0 },
    union: 0,
    merged: { webUserRows: 0, byKey: 0 },
    skipped: { "no-email": 0, "invalid-email": 0, "write-failed": 0 },
    created: 0,
    updated: 0,
    unchanged: 0,
    consentSource: { "form-registrant": 0, "bulk-2023": 0, "intake-2024": 0 },
    fields: {},
    phone: { stored: 0, "phone-unparsed": 0 },
    specialty: { primary: 0, additional: 0, "specialty-unmapped": 0 },
    photo: { stored: 0, "photo-unavailable": 0 },
    contacts: { email: 0, phone: 0 },
    aborted: null,
  };
}
