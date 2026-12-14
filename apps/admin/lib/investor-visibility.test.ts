import { describe, expect, it } from "vitest";
import { investorShownOnProjectPage } from "./investor-visibility";

const project = { status: "published", resultCount: 1 } as const;
const organisation = { status: "published", publicNameVisible: true } as const;

describe("030 EARS-15 — the investor the public project page shows", () => {
  it("030 EARS-15: a public project names a published organisation whose name is shown", () => {
    expect(investorShownOnProjectPage(project, organisation)).toBe(true);
  });

  it("030 EARS-15: not shown when the page or the name is not public, or a detail is missing", () => {
    expect(
      investorShownOnProjectPage({ ...project, status: "draft" }, organisation),
    ).toBe(false);
    expect(
      investorShownOnProjectPage({ ...project, resultCount: 0 }, organisation),
    ).toBe(false);
    expect(
      investorShownOnProjectPage(project, { ...organisation, status: "draft" }),
    ).toBe(false);
    expect(
      investorShownOnProjectPage(project, {
        ...organisation,
        publicNameVisible: false,
      }),
    ).toBe(false);
    expect(investorShownOnProjectPage(undefined, organisation)).toBe(false);
    expect(investorShownOnProjectPage(project, undefined)).toBe(false);
  });
});
