import { describe, expect, it } from "vitest";
import { similarOrganisationsUrl } from "./organisation-similar";

/** 032 EARS-10 — what the create form asks the duplicate hint about. */
const url = (query: string) => `/v1/admin/organisations/similar?${query}`;

describe("the question of the duplicate hint (032 EARS-10)", () => {
  it("EARS-10: a title and a website are asked together, trimmed", () => {
    expect(
      similarOrganisationsUrl({
        title: " Pharma ",
        websiteUrl: " https://a.example ",
      }),
    ).toBe(url("title=Pharma&websiteUrl=https%3A%2F%2Fa.example"));
  });

  it("EARS-10: a value the form would refuse is left out", () => {
    expect(
      similarOrganisationsUrl({ title: "Pharma", websiteUrl: "a.example" }),
    ).toBe(url("title=Pharma"));
    expect(
      similarOrganisationsUrl({
        title: "x".repeat(161),
        websiteUrl: "https://a.example",
      }),
    ).toBe(url("websiteUrl=https%3A%2F%2Fa.example"));
  });

  it("EARS-10: with nothing valid to compare nothing is asked", () => {
    expect(similarOrganisationsUrl({ title: "  ", websiteUrl: "" })).toBeNull();
    expect(
      similarOrganisationsUrl({ title: "", websiteUrl: "http://a.example" }),
    ).toBeNull();
  });
});
