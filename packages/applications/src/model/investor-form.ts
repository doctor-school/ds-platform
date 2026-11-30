import {
  ApplicationProblemCodes,
  type ApplicationRefusal,
  INVESTOR_EMAIL_MAX,
  INVESTOR_FULL_NAME_MAX,
  INVESTOR_ORGANISATION_MAX,
  INVESTOR_PHONE_MAX,
  INVESTOR_REQUEST_CONSENT_VERSION_TAG,
  INVESTOR_ROLE_MAX,
  INVESTOR_TASK_MAX,
  InvestorRequestContactSchema,
  type InvestorRequestIntake,
} from "@ds/schemas";

import { investorsCopy } from "../investors-copy";

/** 034 EARS-3 — the «Обсудить проект» form as the representative typed it. */
export interface InvestorFormValues {
  organisation: string;
  fullName: string;
  role: string;
  email: string;
  phone: string;
  task: string;
  consent: boolean;
}

/** The form fields in page order — the first invalid one takes focus (EARS-5). */
export const INVESTOR_FORM_FIELDS = [
  "organisation",
  "fullName",
  "role",
  "email",
  "phone",
  "task",
  "consent",
] as const;
export type InvestorFormField = (typeof INVESTOR_FORM_FIELDS)[number];

export type InvestorFormErrors = Partial<Record<InvestorFormField, string>>;

export type InvestorFormInvalid = {
  ok: false;
  errors: InvestorFormErrors;
  firstInvalid: InvestorFormField;
};
export type InvestorFormCheck =
  { ok: true; body: InvestorRequestIntake } | InvestorFormInvalid;

export function emptyInvestorForm(): InvestorFormValues {
  return {
    organisation: "",
    fullName: "",
    role: "",
    email: "",
    phone: "",
    task: "",
    consent: false,
  };
}

function invalid(errors: InvestorFormErrors): InvestorFormInvalid | null {
  const firstInvalid = INVESTOR_FORM_FIELDS.find(
    (f) => errors[f] !== undefined,
  );
  return firstInvalid ? { ok: false, errors, firstInvalid } : null;
}

/** The intake's own work-email rule, so the page and the api agree (EARS-3). */
const workEmail = InvestorRequestContactSchema.shape.email;

/**
 * 034 EARS-3, EARS-5 — check the form before anything is sent, with the
 * intake's bounds (`@ds/schemas`). Every failing field gets its own message;
 * the values are never touched, so the page keeps what was typed. A valid form
 * becomes the intake body — trimmed, an empty optional field left out — with
 * the ticked consent and the current version tag (EARS-4).
 */
export function validateInvestorForm(
  values: InvestorFormValues,
): InvestorFormCheck {
  const e = investorsCopy.errors;
  const errors: InvestorFormErrors = {};
  const v = {
    organisation: values.organisation.trim(),
    fullName: values.fullName.trim(),
    role: values.role.trim(),
    email: values.email.trim(),
    phone: values.phone.trim(),
    task: values.task.trim(),
  };
  const bounded = (
    field: Exclude<InvestorFormField, "email" | "consent">,
    max: number,
    required: boolean,
  ) => {
    if (required && v[field].length === 0) errors[field] = e.required;
    else if (v[field].length > max) errors[field] = e.tooLong(max);
  };

  bounded("organisation", INVESTOR_ORGANISATION_MAX, true);
  bounded("fullName", INVESTOR_FULL_NAME_MAX, true);
  bounded("role", INVESTOR_ROLE_MAX, false);
  if (v.email.length === 0) errors.email = e.required;
  else if (v.email.length > INVESTOR_EMAIL_MAX)
    errors.email = e.tooLong(INVESTOR_EMAIL_MAX);
  else if (!workEmail.safeParse(v.email).success)
    errors.email = e.emailMalformed;
  bounded("phone", INVESTOR_PHONE_MAX, false);
  bounded("task", INVESTOR_TASK_MAX, false);
  if (!values.consent) errors.consent = e.consentRequired;

  const refused = invalid(errors);
  if (refused) return refused;
  return {
    ok: true,
    body: {
      contact: {
        organisation: v.organisation,
        fullName: v.fullName,
        ...(v.role ? { role: v.role } : {}),
        email: v.email,
        ...(v.phone ? { phone: v.phone } : {}),
      },
      payload: v.task ? { task: v.task } : {},
      consent: {
        accepted: true,
        versionTag: INVESTOR_REQUEST_CONSENT_VERSION_TAG,
      },
    },
  };
}

/** A body path of the intake → the form field it came from. */
const FIELD_OF_PATH: Record<string, InvestorFormField> = {
  "contact.organisation": "organisation",
  "contact.fullName": "fullName",
  "contact.role": "role",
  "contact.email": "email",
  "contact.phone": "phone",
  "payload.task": "task",
  consent: "consent",
  "consent.accepted": "consent",
  "consent.versionTag": "consent",
};

/**
 * 034 EARS-5 — a `400`'s field errors on the same fields with the same
 * first-invalid rule: the intake's own problems (a stale consent version) and
 * the body-validation issues by path. `null` when the refusal names no field
 * of the form.
 */
export function fieldErrorsFromInvestorRefusal(refusal: {
  problems: ApplicationRefusal["problems"];
  issues: ReadonlyArray<ReadonlyArray<string | number>>;
}): InvestorFormInvalid | null {
  const e = investorsCopy.errors;
  const errors: InvestorFormErrors = {};
  for (const p of refusal.problems)
    if (p.code === ApplicationProblemCodes.consentVersionStale)
      errors.consent = e.consentStale;
  for (const path of refusal.issues) {
    const field = FIELD_OF_PATH[path.join(".")];
    if (!field || errors[field]) continue;
    errors[field] =
      field === "email"
        ? e.emailMalformed
        : field === "consent"
          ? e.consentRequired
          : e.invalid;
  }
  return invalid(errors);
}
