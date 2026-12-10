import { describe, expect, it } from "vitest";

import { INVESTOR_REQUEST_CONSENT_VERSION_TAG } from "@ds/schemas";

import { investorsCopy } from "../investors-copy";
import {
  emptyInvestorForm,
  fieldErrorsFromInvestorRefusal,
  type InvestorFormValues,
  validateInvestorForm,
} from "./investor-form";

const filled = (
  over: Partial<InvestorFormValues> = {},
): InvestorFormValues => ({
  ...emptyInvestorForm(),
  organisation: "  ООО «Партнёр А» ",
  fullName: "Иванова Анна Сергеевна",
  email: "a.ivanova@partner-a.ru",
  consent: true,
  ...over,
});

const e = investorsCopy.errors;

describe("034 investor form model", () => {
  it("EARS-3: a valid form becomes the intake body — trimmed, empty optional fields as absent values, stamped with the current consent version", () => {
    const check = validateInvestorForm(filled({ role: "  ", task: "Курс" }));
    expect(check).toEqual({
      ok: true,
      body: {
        contact: {
          organisation: "ООО «Партнёр А»",
          fullName: "Иванова Анна Сергеевна",
          email: "a.ivanova@partner-a.ru",
        },
        payload: { task: "Курс" },
        consent: {
          accepted: true,
          versionTag: INVESTOR_REQUEST_CONSENT_VERSION_TAG,
        },
      },
    });
  });

  it("EARS-5: an empty required field, a malformed work email and an unticked consent are each reported, the first invalid field named", () => {
    const check = validateInvestorForm({
      ...emptyInvestorForm(),
      fullName: "Иванова",
      email: "a.ivanova@partner",
    });
    expect(check).toEqual({
      ok: false,
      errors: {
        organisation: e.required,
        email: e.emailMalformed,
        consent: e.consentRequired,
      },
      firstInvalid: "organisation",
    });
  });

  it("EARS-5: a value out of bounds is reported on its field", () => {
    const check = validateInvestorForm(
      filled({
        role: "р".repeat(121),
        email: `${"a".repeat(64)}@${"b".repeat(186)}.test`,
        phone: "1".repeat(33),
        task: "т".repeat(2001),
      }),
    );
    expect(check.ok).toBe(false);
    if (check.ok) return;
    expect(check.errors).toEqual({
      role: e.tooLong(120),
      email: e.tooLong(254),
      phone: e.tooLong(32),
      task: e.tooLong(2000),
    });
    expect(check.firstInvalid).toBe("role");
  });

  it("EARS-5: a server refusal with field errors lands on the same fields — a stale consent and the body issues by path", () => {
    expect(
      fieldErrorsFromInvestorRefusal({
        problems: [{ code: "CONSENT_VERSION_NOT_CURRENT", field: "consent" }],
        issues: [],
      }),
    ).toEqual({
      ok: false,
      errors: { consent: e.consentStale },
      firstInvalid: "consent",
    });
    expect(
      fieldErrorsFromInvestorRefusal({
        problems: [],
        issues: [
          ["contact", "email"],
          ["contact", "organisation"],
        ],
      }),
    ).toEqual({
      ok: false,
      errors: { email: e.emailMalformed, organisation: e.invalid },
      firstInvalid: "organisation",
    });
    expect(
      fieldErrorsFromInvestorRefusal({ problems: [], issues: [["other"]] }),
    ).toBeNull();
  });
});
