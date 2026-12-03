import { getTableConfig } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";

import { AUDIT_PD_COLUMNS } from "../audit.js";
import { doctorSpecialtyRole } from "./doctor-specialties.js";
import { nmoCodes } from "./nmo-codes.js";
import {
  oldPlatformConsentSource,
  oldPlatformPeople,
} from "./old-platform-people.js";
import { legacyAttendanceStatus, registrations } from "./registrations.js";
import {
  userContactKind,
  userContacts,
  userGender,
  userWorkplaces,
  users,
} from "./users.js";

/**
 * The DS slots the old-platform mapping register decided as `model-change`
 * (#4490 profile fields and contacts, #4491 legacy attendance, #4500 НМО codes,
 * #4509 intake provenance). Placement: ADR-0016 design §2.1 / §5. Every slot is
 * nullable or defaulted: only the migration fills it, and a DS-native account
 * or registration never carries it.
 */
function column(table: Parameters<typeof getTableConfig>[0], name: string) {
  return getTableConfig(table).columns.find((c) => c.name === name);
}

function checkNames(table: Parameters<typeof getTableConfig>[0]) {
  return getTableConfig(table).checks.map((c) => c.name);
}

describe("old-platform model: users profile fields (#4490)", () => {
  it("adds the nullable profile columns with their pinned types", () => {
    const expected: Record<string, string> = {
      patronymic: "text",
      gender: "user_gender",
      city: "text",
      positions: "text[]",
      associations: "text[]",
      social_links: "jsonb",
      avatar_key: "text",
    };
    for (const [name, type] of Object.entries(expected)) {
      const c = column(users, name);
      expect(c, name).toBeDefined();
      expect(c?.getSQLType(), name).toBe(type);
      expect(c?.notNull, name).toBe(false);
    }
  });

  it("does not carry a workplaces array — workplaces are rows with their kind", () => {
    expect(column(users, "workplaces")).toBeUndefined();
  });

  it("user_gender has exactly female and male", () => {
    expect(userGender.enumValues).toEqual(["female", "male"]);
  });

  it("the profile columns are masked in the audit ledger as personal data", () => {
    expect(AUDIT_PD_COLUMNS.users).toEqual(
      expect.arrayContaining([
        "patronymic",
        "gender",
        "city",
        "positions",
        "associations",
        "social_links",
        "avatar_key",
      ]),
    );
  });
});

describe("old-platform model: user_workplaces (#4490)", () => {
  const config = getTableConfig(userWorkplaces);

  it("one row per workplace: user, title, nullable kind, source position", () => {
    expect(config.columns.map((c) => c.name).sort()).toEqual([
      "created_at",
      "id",
      "kind",
      "position",
      "title",
      "user_id",
    ]);
    expect(column(userWorkplaces, "title")?.notNull).toBe(true);
    // A title held under both source kinds resolves to no kind.
    expect(column(userWorkplaces, "kind")?.notNull).toBe(false);
  });

  it("references users with restrict and keeps one row per (user, position)", () => {
    const fk = config.foreignKeys[0]?.reference();
    expect(fk?.foreignTable).toBe(users);
    expect(config.foreignKeys[0]?.onDelete).toBe("restrict");
    expect(
      config.uniqueConstraints.map((u) => u.columns.map((c) => c.name)),
    ).toContainEqual(["user_id", "position"]);
  });

  it("the workplace title is masked in the audit ledger", () => {
    expect(AUDIT_PD_COLUMNS.user_workplaces).toEqual(["title"]);
  });
});

describe("old-platform model: user_contacts (#4490)", () => {
  const config = getTableConfig(userContacts);

  it("kind is the email / phone enum", () => {
    expect(userContactKind.enumValues).toEqual(["email", "phone"]);
    expect(column(userContacts, "kind")?.getSQLType()).toBe(
      "user_contact_kind",
    );
    expect(column(userContacts, "kind")?.notNull).toBe(true);
  });

  it("value is required and is_primary defaults to false", () => {
    expect(column(userContacts, "value")?.notNull).toBe(true);
    const primary = column(userContacts, "is_primary");
    expect(primary?.notNull).toBe(true);
    expect(primary?.default).toBe(false);
  });

  it("is unique per (user, kind, value), never across accounts", () => {
    const uniques = config.uniqueConstraints.map((u) =>
      u.columns.map((c) => c.name),
    );
    expect(uniques).toEqual([["user_id", "kind", "value"]]);
    expect(column(userContacts, "value")?.isUnique).toBe(false);
  });

  it("the contact value is masked in the audit ledger", () => {
    expect(AUDIT_PD_COLUMNS.user_contacts).toEqual(["value"]);
  });
});

describe("old-platform model: doctor_specialty_role (#4490)", () => {
  it("carries additional next to primary", () => {
    expect(doctorSpecialtyRole.enumValues).toEqual(["primary", "additional"]);
  });
});

describe("old-platform model: old_platform_people intake provenance (#4509)", () => {
  it("adds intake_table and intake_row_id, both nullable", () => {
    expect(column(oldPlatformPeople, "intake_table")?.notNull).toBe(false);
    expect(column(oldPlatformPeople, "intake_row_id")?.notNull).toBe(false);
  });

  it("checks the intake table and that some old id is present", () => {
    expect(checkNames(oldPlatformPeople)).toEqual(
      expect.arrayContaining([
        "old_platform_people_old_id_present",
        "old_platform_people_intake_pair",
        "old_platform_people_intake_table_check",
      ]),
    );
  });

  it("the old-platform person keys are masked in the audit ledger", () => {
    // Each key names one person on the old platform; `intake_table` (which
    // intake table) and the dates are structure, not PD.
    expect(AUDIT_PD_COLUMNS.old_platform_people).toEqual([
      "webuser_id",
      "bubble_user_id",
      "intake_row_id",
    ]);
  });

  it("consent source carries intake-2024", () => {
    expect(oldPlatformConsentSource.enumValues).toEqual([
      "form-registrant",
      "bulk-2023",
      "intake-2024",
    ]);
  });
});

describe("old-platform model: registrations legacy attendance (#4491)", () => {
  it("legacy_attendance_status is a nullable registered / attended / completed enum", () => {
    expect(legacyAttendanceStatus.enumValues).toEqual([
      "registered",
      "attended",
      "completed",
    ]);
    const c = column(registrations, "legacy_attendance_status");
    expect(c?.getSQLType()).toBe("legacy_attendance_status");
    expect(c?.notNull).toBe(false);
  });

  it("legacy_watched_min is a nullable non-negative integer", () => {
    const c = column(registrations, "legacy_watched_min");
    expect(c?.getSQLType()).toBe("integer");
    expect(c?.notNull).toBe(false);
    expect(checkNames(registrations)).toContain(
      "registrations_legacy_watched_min_non_negative",
    );
  });

  it("the legacy attendance verdict and watched minutes are masked in the audit ledger", () => {
    // A named doctor's attendance and viewing time on one event.
    expect(AUDIT_PD_COLUMNS.registrations).toEqual([
      "answers",
      "legacy_attendance_status",
      "legacy_watched_min",
    ]);
  });
});

describe("old-platform model: nmo_codes (#4500)", () => {
  const config = getTableConfig(nmoCodes);

  it("has the decided columns", () => {
    expect(config.columns.map((c) => c.name).sort()).toEqual([
      "code",
      "created_at",
      "credits",
      "event_id",
      "event_title",
      "id",
      "issued_on",
      "user_id",
    ]);
  });

  it("code is required and unique", () => {
    const code = column(nmoCodes, "code");
    expect(code?.notNull).toBe(true);
    expect(code?.isUnique).toBe(true);
  });

  it("the code and its holder are masked in the audit ledger", () => {
    expect(AUDIT_PD_COLUMNS.nmo_codes).toEqual(["code", "user_id"]);
  });

  it("holder and event are nullable — a pool code not yet issued has no holder", () => {
    expect(column(nmoCodes, "user_id")?.notNull).toBe(false);
    expect(column(nmoCodes, "event_id")?.notNull).toBe(false);
    for (const fk of config.foreignKeys) expect(fk.onDelete).toBe("restrict");
    expect(config.foreignKeys).toHaveLength(2);
  });
});
