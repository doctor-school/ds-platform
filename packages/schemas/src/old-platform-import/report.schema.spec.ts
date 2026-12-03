import { describe, expect, it } from "vitest";
import {
  OLD_PLATFORM_IMPORT_SOURCES,
  OldPlatformImportReportSchema,
  emptyOldPlatformImportReport,
} from "../index.js";

/**
 * 043 EARS-1 — the report contract of the old-platform import: the one JSON
 * line the `old-platform:import` CLI prints (043-design §7). Counts only.
 */
describe("043 old-platform import report schema", () => {
  it("EARS-1: the empty report of a dry run parses and carries every counter group of the design at zero", () => {
    const report = emptyOldPlatformImportReport({ dryRun: true });
    const parsed = OldPlatformImportReportSchema.parse(report);
    expect(parsed.dryRun).toBe(true);
    expect(parsed.read).toEqual({
      bubbleUsers: 0,
      webUsers: 0,
      additionalEmails: 0,
      additionalPhones: 0,
      bubbleSpecialties: 0,
      directualSpecialities: 0,
    });
    expect(parsed.joined).toEqual({
      byBubbleId: 0,
      byEmail: 0,
      webUserOnly: 0,
    });
    expect(parsed.merged).toEqual({ webUserRows: 0, byKey: 0 });
    expect(parsed.skipped).toEqual({
      "no-email": 0,
      "invalid-email": 0,
      "write-failed": 0,
    });
    expect(parsed.consentSource).toEqual({
      "form-registrant": 0,
      "bulk-2023": 0,
      "intake-2024": 0,
    });
    expect(parsed.phone).toEqual({ stored: 0, "phone-unparsed": 0 });
    expect(parsed.specialty).toEqual({
      primary: 0,
      additional: 0,
      "specialty-unmapped": 0,
    });
    expect(parsed.photo).toEqual({ stored: 0, "photo-unavailable": 0 });
    expect(parsed.contacts).toEqual({ email: 0, phone: 0 });
    expect(parsed.fields).toEqual({});
    expect(parsed.aborted).toBeNull();
  });

  it("EARS-1: every source the reader requires has a `read` counter", () => {
    const report = emptyOldPlatformImportReport({ dryRun: false });
    expect(Object.keys(report.read).sort()).toEqual(
      [...OLD_PLATFORM_IMPORT_SOURCES].sort(),
    );
  });

  it("EARS-1: the contract refuses a negative or fractional count, an unknown key and a free-text abort reason", () => {
    const ok = emptyOldPlatformImportReport({ dryRun: false });
    expect(
      OldPlatformImportReportSchema.safeParse({ ...ok, created: -1 }).success,
    ).toBe(false);
    expect(
      OldPlatformImportReportSchema.safeParse({ ...ok, updated: 1.5 }).success,
    ).toBe(false);
    expect(
      OldPlatformImportReportSchema.safeParse({ ...ok, email: "a@b.test" })
        .success,
    ).toBe(false);
    expect(
      OldPlatformImportReportSchema.safeParse({ ...ok, aborted: "boom" })
        .success,
    ).toBe(false);
    expect(
      OldPlatformImportReportSchema.safeParse({
        ...ok,
        aborted: "db-unavailable",
      }).success,
    ).toBe(true);
  });
});
