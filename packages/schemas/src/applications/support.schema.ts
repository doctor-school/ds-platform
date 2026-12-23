import { z } from "zod";

import { storable, storableForm } from "./storable-text.js";

/**
 * 033 EARS-31 — the `support` kind of the application queue: the support
 * requests of the old platform (ADR-0016 design §2.22). No form of this
 * platform writes it, so there is no intake contract here, only the stored
 * payload and contact.
 *
 * The contact is what the person typed into a free-text field. It is not
 * checked as an address or a phone number: a mistyped one is still the only
 * way the request names its sender. The caps are above the longest stored
 * values (message 666, subject 30, contact 150 characters).
 */
export const SUPPORT_NUMBER_MAX = 64;
export const SUPPORT_SUBJECT_MAX = 200;
export const SUPPORT_MESSAGE_MAX = 4000;
export const SUPPORT_CONTACT_VALUE_MAX = 320;

const text = (max: number) =>
  z.string().trim().min(1).max(max).refine(storable, storableForm);

/** The stored `payload` of a `support` row. */
export const SupportRequestPayloadSchema = z.strictObject({
  /** The request's number in the old platform. */
  number: text(SUPPORT_NUMBER_MAX).optional(),
  subject: text(SUPPORT_SUBJECT_MAX).optional(),
  message: text(SUPPORT_MESSAGE_MAX),
});
export type SupportRequestPayload = z.infer<typeof SupportRequestPayloadSchema>;

/** The stored `contact` of a `support` row: at least one value, as typed. */
export const SupportRequestContactSchema = z
  .strictObject({
    name: text(SUPPORT_CONTACT_VALUE_MAX).optional(),
    email: text(SUPPORT_CONTACT_VALUE_MAX).optional(),
    phone: text(SUPPORT_CONTACT_VALUE_MAX).optional(),
  })
  .refine(
    (c) =>
      c.name !== undefined || c.email !== undefined || c.phone !== undefined,
    { message: "carry at least one of name, email and phone" },
  );
export type SupportRequestContact = z.infer<typeof SupportRequestContactSchema>;
