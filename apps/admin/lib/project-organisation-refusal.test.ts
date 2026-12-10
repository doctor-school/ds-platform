import { describe, expect, it } from "vitest";

import { projectOrganisationRefusal } from "@/lib/project-organisation-refusal";

const create = { action: "create" as const, askedInvestor: false };
const edit = { action: "edit" as const, askedInvestor: false };

describe("030 «Организации» refusals", () => {
  it("030 EARS-4: when the role is not one the organisation holds, system shall mark the role field", () => {
    expect(
      projectOrganisationRefusal(
        {
          statusCode: 400,
          errorCode: "VALIDATION_FAILED",
          fieldErrors: [{ path: "roleId", message: "x" }],
        },
        create,
      ),
    ).toEqual({ field: "role", key: "projectPartners.errors.roleNotHeld" });
  });

  it("030 EARS-4: when the note is longer than 160 characters, system shall mark the note field", () => {
    expect(
      projectOrganisationRefusal(
        {
          statusCode: 400,
          errorCode: "VALIDATION_FAILED",
          fieldErrors: [{ path: "note", message: "x" }],
        },
        edit,
      ),
    ).toEqual({ field: "note", key: "projectPartners.errors.noteTooLong" });
  });

  it("030 EARS-4: when the organisation was retired meanwhile, system shall mark the organisation field on a create", () => {
    const notFound = { statusCode: 404, errorCode: "RESOURCE_NOT_FOUND" };
    expect(projectOrganisationRefusal(notFound, create)).toEqual({
      field: "organisation",
      key: "projectPartners.errors.organisationGone",
    });
    // An edit names no organisation: a 404 there is the link itself.
    expect(projectOrganisationRefusal(notFound, edit)).toEqual({
      field: null,
      key: "projectPartners.errors.notFound",
      stale: false,
    });
  });

  it("030 EARS-4: when a second «Инвестор проекта» is asked for, system shall mark the investor field; otherwise a 409 is the duplicate pair", () => {
    const conflict = { statusCode: 409, errorCode: "RELATIONSHIP_CONFLICT" };
    expect(
      projectOrganisationRefusal(conflict, { ...create, askedInvestor: true }),
    ).toEqual({
      field: "investor",
      key: "projectPartners.errors.investorTaken",
    });
    expect(projectOrganisationRefusal(conflict, create)).toEqual({
      field: null,
      key: "projectPartners.errors.duplicatePair",
      stale: false,
    });
  });

  it("030 EARS-4: when the edit is stale, system shall ask for a reload rather than a retry", () => {
    expect(
      projectOrganisationRefusal(
        { statusCode: 412, errorCode: "PRECONDITION_FAILED" },
        edit,
      ),
    ).toEqual({
      field: null,
      key: "projectPartners.errors.editStale",
      stale: true,
    });
  });

  it("030 EARS-4: when no field owns the failure, system shall fall back to the action's sentence", () => {
    expect(projectOrganisationRefusal({ statusCode: 500 }, create)).toEqual({
      field: null,
      key: "projectPartners.errors.linkFailed",
      stale: false,
    });
    expect(projectOrganisationRefusal(undefined, edit)).toEqual({
      field: null,
      key: "projectPartners.errors.editFailed",
      stale: false,
    });
  });
});
