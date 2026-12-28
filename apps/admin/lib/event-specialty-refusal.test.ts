import { describe, expect, it } from "vitest";
import { eventSpecialtyRefusal } from "./event-specialty-refusal";

const refused = (issues: unknown) =>
  eventSpecialtyRefusal({ message: "", statusCode: 400, issues });

describe("the server's refusal of a specialty choice (#2612)", () => {
  it("007 EARS-1: names the form field and the reason", () => {
    expect(
      refused([{ path: ["specialtyLinks"], params: { reason: "unknown" } }]),
    ).toEqual({ field: "specialtyLinks", reason: "unknown" });
    expect(
      refused([
        { path: ["title"] },
        {
          path: ["specialtyLinks", 1, "specialtyId"],
          params: { reason: "duplicate" },
        },
      ]),
    ).toEqual({ field: "specialtyLinks", reason: "duplicate" });
    expect(
      refused([{ path: ["specialties"], params: { reason: "audience" } }]),
    ).toEqual({ field: "specialtiesText", reason: "audience" });
  });

  it("007 EARS-1: any other refusal is not a specialty one", () => {
    expect(refused([{ path: ["kindId"] }])).toBeNull();
    expect(
      refused([{ path: ["specialtyLinks"], params: { reason: "later" } }]),
    ).toBeNull();
    expect(eventSpecialtyRefusal({ statusCode: 500 })).toBeNull();
    expect(eventSpecialtyRefusal(null)).toBeNull();
  });
});
