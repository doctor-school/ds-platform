import { describe, expect, it } from "vitest";
import {
  APPLICATION_KINDS,
  ClinicalCaseIntakeSchema,
  ClinicalCasePayloadSchema,
} from "../index.js";

/**
 * 033 EARS-26 — the body of `POST /v1/public/applications/clinical-case`
 * (#4816) and the payload it stores.
 */
const payload = {
  surname: "Иванова",
  firstName: "Мария",
  email: "maria@ds.test",
  contactPhone: "8 (900) 123-45-67",
  specialtyCode: "ort",
  caseText: "Стойкая боль",
};
const body = { ...payload, personalDataConsent: true };
const accepts = (over: Record<string, unknown>) =>
  ClinicalCaseIntakeSchema.safeParse({ ...body, ...over }).success;

describe("033 clinical-case schemas", () => {
  it("EARS-26: the kind exists; the body normalises the names, trims the case and keeps the phone as typed", () => {
    expect(APPLICATION_KINDS).toContain("clinical_case");
    expect(
      ClinicalCaseIntakeSchema.parse({
        ...body,
        surname: " иванова ",
        firstName: "мАРИЯ",
        caseText: " Стойкая боль ",
      }),
    ).toEqual(body);
    expect(ClinicalCasePayloadSchema.parse(payload)).toEqual(payload);
  });

  it("EARS-26: exactly one of the specialty code and the «Другое» text", () => {
    expect(accepts({ specialtyOther: "Нутрициология" })).toBe(false);
    expect(accepts({ specialtyCode: undefined })).toBe(false);
    expect(
      accepts({ specialtyCode: undefined, specialtyOther: "Нутрициология" }),
    ).toBe(true);
  });

  it("EARS-26: bounds, the phone, the consent and unknown keys", () => {
    expect(accepts({ caseText: "с".repeat(2000) })).toBe(true);
    for (const over of [
      { caseText: "с".repeat(2001) },
      { caseText: "  " },
      { surname: "" },
      { email: "maria@" },
      { contactPhone: "12" },
      { personalDataConsent: false },
      { personalDataConsent: undefined },
      { consentVersion: "forged" },
    ])
      expect(accepts(over), JSON.stringify(over)).toBe(false);
  });

  it("EARS-26: text jsonb cannot store is refused; a surrogate pair is text", () => {
    expect(accepts({ caseText: "Случай 🦴" })).toBe(true);
    for (const bad of ["\0", "\ud800"])
      for (const over of [
        { surname: `Ива${bad}нова` },
        { firstName: `Ма${bad}рия` },
        { contactPhone: `+7 900${bad} 123-45-67` },
        { specialtyCode: `o${bad}rt` },
        { specialtyCode: undefined, specialtyOther: `Нут${bad}рициология` },
        { caseText: `Боль${bad}.` },
      ])
        expect(accepts(over), JSON.stringify(over)).toBe(false);
  });
});
