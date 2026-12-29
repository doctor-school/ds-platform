import { describe, expect, it } from "vitest";
import {
  addEventSpecialty,
  type EventSpecialtyRows,
  makeEventSpecialtyPrimary,
  moveEventSpecialty,
  removeEventSpecialty,
} from "./event-specialty-rows";

const row = (specialtyId: string, isPrimary = false) => ({
  specialtyId,
  name: specialtyId,
  isPrimary,
});
const shape = (rows: EventSpecialtyRows | null) =>
  rows?.map((r) => `${r.specialtyId}${r.isPrimary ? "*" : ""}`).join(" ");
const abc = [row("a", true), row("b"), row("c")];

describe("the «Специальности» rows of the event form (#2612)", () => {
  it("007 EARS-1: the first chosen specialty is the primary, the next ones go last", () => {
    const one = addEventSpecialty([], { id: "a", name: "a" });
    expect(shape(one)).toBe("a*");
    expect(shape(addEventSpecialty(one!, { id: "b", name: "b" }))).toBe("a* b");
  });

  it("007 EARS-1: a specialty already chosen is refused", () => {
    expect(addEventSpecialty(abc, { id: "b", name: "b" })).toBeNull();
  });

  it("007 EARS-1: the primary mark moves to one row and follows it", () => {
    const primary = makeEventSpecialtyPrimary(abc, "c");
    expect(shape(primary)).toBe("a b c*");
    expect(shape(moveEventSpecialty(primary, 2, "up"))).toBe("a c* b");
  });

  it("007 EARS-1: removing the primary passes the mark to the first row left", () => {
    expect(shape(removeEventSpecialty(abc, "a"))).toBe("b* c");
    expect(shape(removeEventSpecialty(abc, "b"))).toBe("a* c");
    expect(shape(removeEventSpecialty([row("a", true)], "a"))).toBe("");
  });
});
