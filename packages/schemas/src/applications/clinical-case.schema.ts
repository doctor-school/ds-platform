import { z } from "zod";

import { E164 } from "../auth/auth.schema.js";
import { normaliseContactPhone } from "../congress/contact-phone.js";
import { normaliseNameAnswer } from "../congress/name-answer.js";

/**
 * 033 EARS-26…EARS-29 — the `clinical_case` kind of the application queue: the
 * one-step form of the expert landing (033-design «The clinical-case intake»).
 *
 * The form carries its own contacts and the intake creates (or finds) the
 * account behind them. The typed contacts are part of the PAYLOAD — they are
 * what the applicant sent, while `contact` stays the no-account kinds' column —
 * and never change the account.
 */
export const CLINICAL_CASE_NAME_MAX = 200;
export const CLINICAL_CASE_EMAIL_MAX = 254;
export const CLINICAL_CASE_PHONE_MAX = 32;
export const CLINICAL_CASE_SPECIALTY_OTHER_MAX = 120;
export const CLINICAL_CASE_TEXT_MAX = 2000;

/**
 * Text Postgres can store: no NUL character and no lone surrogate. `jsonb`
 * refuses both, and the query that fails on them would fail with the form's
 * values in its parameters.
 */
const storable = (text: string) =>
  !text.includes("\0") && !/\p{Surrogate}/u.test(text);
const storableForm = { message: "must not carry a NUL or a lone surrogate" };

/** A name, bounded as typed and again once normalised (the 044 EARS-33 rule). */
const nameField = () =>
  z
    .string()
    .trim()
    .min(1)
    .max(CLINICAL_CASE_NAME_MAX)
    .refine(storable, storableForm)
    .transform(normaliseNameAnswer)
    .pipe(z.string().min(1).max(CLINICAL_CASE_NAME_MAX));

const clinicalCaseShape = {
  surname: nameField(),
  firstName: nameField(),
  email: z.email().max(CLINICAL_CASE_EMAIL_MAX),
  /** Kept as typed; refused unless it normalises to an E.164 number. */
  contactPhone: z
    .string()
    .trim()
    .min(1)
    .max(CLINICAL_CASE_PHONE_MAX)
    .refine(storable, storableForm)
    .refine((typed) => E164.test(normaliseContactPhone(typed)), {
      message: "contactPhone must normalise to an E.164 phone number",
    }),
  /** FK-by-value to `specialties_minzdrav.code`; checked by the api. */
  specialtyCode: z
    .string()
    .min(1)
    .max(128)
    .refine(storable, storableForm)
    .optional(),
  /** The «Другое» text. */
  specialtyOther: z
    .string()
    .trim()
    .min(1)
    .max(CLINICAL_CASE_SPECIALTY_OTHER_MAX)
    .refine(storable, storableForm)
    .optional(),
  /** «Коротко о случае» — health-adjacent free text: never logged or mailed. */
  caseText: z
    .string()
    .trim()
    .min(1)
    .max(CLINICAL_CASE_TEXT_MAX)
    .refine(storable, storableForm),
};

const exactlyOneSpecialty = (p: {
  specialtyCode?: string | undefined;
  specialtyOther?: string | undefined;
}) => (p.specialtyCode === undefined) !== (p.specialtyOther === undefined);
const exactlyOneSpecialtyForm = {
  message: "carry exactly one of a specialty code and the «Другое» text",
  path: ["specialtyCode"],
};

/** The stored `payload` of a `clinical_case` row. */
export const ClinicalCasePayloadSchema = z
  .object(clinicalCaseShape)
  .strict()
  .refine(exactlyOneSpecialty, exactlyOneSpecialtyForm);
export type ClinicalCasePayload = z.infer<typeof ClinicalCasePayloadSchema>;

/**
 * EARS-26 — `POST /v1/public/applications/clinical-case` body. The consent is
 * a precondition (`true` or a `400`); its version is stamped by the server and
 * is not a field of this contract. `captchaToken` is the body fallback of the
 * `x-smartcaptcha-token` header, as in the 044 intake.
 */
export const ClinicalCaseIntakeSchema = z
  .object({
    ...clinicalCaseShape,
    personalDataConsent: z.literal(true),
    captchaToken: z.string().optional(),
  })
  .strict()
  .refine(exactlyOneSpecialty, exactlyOneSpecialtyForm);
export type ClinicalCaseIntake = z.infer<typeof ClinicalCaseIntakeSchema>;

/**
 * EARS-27 — the one success answer, the same for a new account, an existing
 * one and a replay. `handoff` is the 003 EARS-44 sign-in reference: opaque
 * random bytes, minted fresh for every accepted submission.
 */
export const ClinicalCaseIntakeResultSchema = z
  .object({ status: z.literal("accepted"), handoff: z.string().min(1) })
  .strict();
export type ClinicalCaseIntakeResult = z.infer<
  typeof ClinicalCaseIntakeResultSchema
>;
