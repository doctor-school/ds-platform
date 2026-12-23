import { getTableConfig } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";

import { AUDIT_PD_COLUMNS } from "../audit.js";
import { settlements } from "./addresses.js";
import { doctorSpecialtyRole } from "./doctor-specialties.js";
import {
  doctorWorkplaceMatchStatus,
  doctorWorkplaces,
  doctorWorkplaceSource,
} from "./doctor-workplaces.js";
import { medOrganisations } from "./med-organisations.js";
import {
  memberships,
  membershipRole,
  membershipSource,
} from "./memberships.js";
import { organisations } from "./taxonomy.js";
import {
  userContactKind,
  userContacts,
  userContactSource,
} from "./user-contacts.js";
import { userGender, users } from "./users.js";

// ADR-0016 design §2.1 (#4490) — the person's profile columns, the additional
// contacts and the `additional` specialty role. The rows themselves are proven
// on Postgres in `apps/api/test/db/people-profile.e2e-spec.ts`.

function column(table: Parameters<typeof getTableConfig>[0], name: string) {
  return getTableConfig(table).columns.find((c) => c.name === name);
}

const PROFILE_COLUMNS: Readonly<Record<string, string>> = {
  surname: "text",
  first_name: "text",
  patronymic: "text",
  gender: "user_gender",
  settlement_id: "uuid",
  settlement_source_text: "text",
  social_links: "jsonb",
};

describe("users profile columns (ADR-0016 design §2.1)", () => {
  it("are nullable and carry no default", () => {
    for (const [name, type] of Object.entries(PROFILE_COLUMNS)) {
      const c = column(users, name);
      expect(c?.getSQLType(), name).toBe(type);
      expect(c?.notNull, name).toBe(false);
      expect(c?.hasDefault, name).toBe(false);
    }
    expect(userGender.enumValues).toEqual(["female", "male"]);
  });

  it("settlement_id references settlements with restrict", () => {
    const fks = getTableConfig(users).foreignKeys.filter((fk) =>
      fk.reference().columns.some((c) => c.name === "settlement_id"),
    );
    expect(fks).toHaveLength(1);
    expect(fks[0]!.reference().columns).toHaveLength(1);
    expect(fks[0]!.reference().foreignTable).toBe(settlements);
    expect(fks[0]!.onDelete).toBe("restrict");
  });

  it("are masked in the audit ledger, the birth date included", () => {
    expect(AUDIT_PD_COLUMNS.users).toEqual(
      expect.arrayContaining([...Object.keys(PROFILE_COLUMNS), "birth_date"]),
    );
  });
});

describe("user_contacts (ADR-0016 design §2.1)", () => {
  it("has exactly the canon's columns and vocabularies", () => {
    expect(
      getTableConfig(userContacts)
        .columns.map((c) => c.name)
        .sort(),
    ).toEqual([
      "created_at",
      "id",
      "is_primary",
      "kind",
      "source",
      "user_id",
      "value",
    ]);
    expect(userContactKind.enumValues).toEqual(["email", "phone"]);
    expect(userContactSource.enumValues).toEqual(["migration"]);
    expect(column(userContacts, "is_primary")?.default).toBe(false);
  });

  it("references users with restrict", () => {
    const fk = getTableConfig(userContacts).foreignKeys[0]!;
    expect(fk.reference().foreignTable).toBe(users);
    expect(fk.onDelete).toBe("restrict");
  });

  it("masks the contact value in the audit ledger", () => {
    expect(AUDIT_PD_COLUMNS.user_contacts).toEqual(["value"]);
  });
});

describe("doctor_workplaces (ADR-0016 design §2.1)", () => {
  it("has exactly the canon's columns and vocabularies", () => {
    expect(
      getTableConfig(doctorWorkplaces)
        .columns.map((c) => c.name)
        .sort(),
    ).toEqual([
      "created_at",
      "deleted_at",
      "doctor_id",
      "id",
      "is_primary",
      "match_status",
      "med_organisation_id",
      "position",
      "source",
      "source_text",
      "status",
      "updated_at",
      "valid_from",
      "valid_to",
      "version",
    ]);
    expect(doctorWorkplaceSource.enumValues).toEqual(["doctor", "migration"]);
    expect(doctorWorkplaceMatchStatus.enumValues).toEqual([
      "unmatched",
      "matched",
    ]);
    for (const name of ["med_organisation_id", "source_text", "position"])
      expect(column(doctorWorkplaces, name)?.notNull, name).toBe(false);
  });

  it("references users and med_organisations with restrict", () => {
    const fks = getTableConfig(doctorWorkplaces).foreignKeys;
    expect(fks.map((fk) => fk.reference().foreignTable)).toEqual([
      users,
      medOrganisations,
    ]);
    expect(fks.every((fk) => fk.onDelete === "restrict")).toBe(true);
  });

  it("masks the organisation, the source string and the position in the audit ledger", () => {
    expect(AUDIT_PD_COLUMNS.doctor_workplaces).toEqual([
      "med_organisation_id",
      "source_text",
      "position",
    ]);
  });
});

describe("memberships (ADR-0016 design §2.4)", () => {
  it("has exactly the canon's columns and vocabularies", () => {
    expect(
      getTableConfig(memberships)
        .columns.map((c) => c.name)
        .sort(),
    ).toEqual([
      "created_at",
      "id",
      "organisation_id",
      "person_id",
      "revoked_at",
      "revoked_by",
      "role_in_organisation",
      "source",
      "source_text",
      "updated_at",
      "valid_from",
      "valid_to",
      "version",
    ]);
    expect(membershipRole.enumValues).toEqual([
      "admin",
      "investor-representative",
      "medical-representative",
      "finance",
      "association-member",
    ]);
    expect(membershipSource.enumValues).toEqual([
      "organisation",
      "doctor",
      "migration",
    ]);
  });

  it("references users and organisations with restrict", () => {
    const fks = getTableConfig(memberships).foreignKeys;
    expect(fks.map((fk) => fk.reference().foreignTable)).toEqual([
      users,
      organisations,
      users,
    ]);
    expect(fks.every((fk) => fk.onDelete === "restrict")).toBe(true);
  });

  it("masks the organisation and the source string in the audit ledger", () => {
    expect(AUDIT_PD_COLUMNS.memberships).toEqual([
      "organisation_id",
      "source_text",
    ]);
  });
});

describe("doctor_specialty_role (ADR-0016 design §2.1)", () => {
  it("is primary or additional", () => {
    expect(doctorSpecialtyRole.enumValues).toEqual(["primary", "additional"]);
  });
});
