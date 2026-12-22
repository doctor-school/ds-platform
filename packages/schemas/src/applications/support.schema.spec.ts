import { describe, expect, it } from "vitest";

import {
  AdminApplicationDetailSchema,
  APPLICATION_KINDS,
  SUPPORT_CONTACT_VALUE_MAX,
  SUPPORT_MESSAGE_MAX,
  SUPPORT_SUBJECT_MAX,
  SupportRequestContactSchema,
  SupportRequestPayloadSchema,
} from "./index.js";

/**
 * 033 EARS-31 — the `support` kind (#4613): what the two forms of the old
 * platform stored. Every value here is invented.
 */
describe("033 — the support kind's contract", () => {
  it("EARS-31: `support` is a kind of the queue", () => {
    expect(APPLICATION_KINDS).toContain("support");
  });

  it("EARS-31: the payload takes a message with a number, a message with a subject, and a message alone, trimmed", () => {
    for (const payload of [
      { number: "1042", message: "Не приходит письмо для входа" },
      { subject: "Сертификат", message: "Не открывается сертификат" },
      { message: "Как сменить почту?" },
    ])
      expect(SupportRequestPayloadSchema.parse(payload)).toEqual(payload);
    expect(
      SupportRequestPayloadSchema.parse({ message: "  Вопрос\nпро вход \n" }),
    ).toEqual({ message: "Вопрос\nпро вход" });
  });

  it("EARS-31: an empty or absent message, an empty optional field, a value over its cap, text Postgres cannot store and an unknown key are refused", () => {
    const message = "Вопрос";
    for (const bad of [
      {},
      { message: "   " },
      { number: "1042" },
      { message, number: "" },
      { message, subject: " " },
      { message, subject: "т".repeat(SUPPORT_SUBJECT_MAX + 1) },
      { message: "т".repeat(SUPPORT_MESSAGE_MAX + 1) },
      { message: "нуль\0" },
      { message, theme: "Сертификат" },
      { erased: true },
    ])
      expect(
        SupportRequestPayloadSchema.safeParse(bad).success,
        JSON.stringify(bad).slice(0, 80),
      ).toBe(false);
  });

  it("EARS-31: the contact takes any one of name, email and phone, as typed", () => {
    for (const contact of [
      { name: "Мария", email: "maria@ds.test", phone: "8 900 000 00 00" },
      { email: "maria@ds.test" },
      { phone: "900-00-00, после шести" },
      { name: "Мария" },
      // Free text of the old forms: an address or a number is not checked.
      { email: "maria собака ds.test" },
    ])
      expect(SupportRequestContactSchema.parse(contact)).toEqual(contact);
  });

  it("EARS-31: an empty contact, an empty value, a value over its cap and an unknown key are refused", () => {
    for (const bad of [
      {},
      { name: "  " },
      { email: "" },
      { phone: "0".repeat(SUPPORT_CONTACT_VALUE_MAX + 1) },
      { email: "maria@ds.test", telegram: "@maria" },
    ])
      expect(
        SupportRequestContactSchema.safeParse(bad).success,
        JSON.stringify(bad).slice(0, 80),
      ).toBe(false);
  });

  it("EARS-31: the admin detail carries no consent for the kind; a consent, when present, is whole", () => {
    const { consent } = AdminApplicationDetailSchema.shape;
    expect(consent.parse(null)).toBeNull();
    expect(consent.safeParse(undefined).success).toBe(false);
    expect(
      consent.safeParse({ purpose: null, versionTag: null, capturedAt: null })
        .success,
    ).toBe(false);
  });
});
