import type { z } from "zod";
import {
  type ApplicationKind,
  AUTHOR_APPLICATION_CONSENT_DOCUMENT_SLUG,
  AUTHOR_APPLICATION_PERSONAL_DATA_PURPOSE,
  type AuthorApplicationPayload,
  AuthorApplicationPayloadSchema,
  type ClinicalCasePayload,
  ClinicalCasePayloadSchema,
  INVESTOR_REQUEST_CONSENT_PURPOSE,
  INVESTOR_REQUEST_CONSENT_VERSION_TAG,
  type InvestorRequestContact,
  InvestorRequestContactSchema,
  type InvestorRequestPayload,
  InvestorRequestPayloadSchema,
  PARTNERSHIP_CONSENT_PURPOSE,
  PARTNERSHIP_CONSENT_VERSION_TAG,
  type PartnershipRequestContact,
  PartnershipRequestContactSchema,
  type PartnershipRequestPayload,
  PartnershipRequestPayloadSchema,
  type SupportRequestContact,
  SupportRequestContactSchema,
  type SupportRequestPayload,
  SupportRequestPayloadSchema,
} from "@ds/schemas";

/**
 * 033-design «Request kinds (the 034 seam)» — one entry per closed
 * `ApplicationKind`. A new kind (034's investor) extends the enum in
 * `@ds/schemas`, adds its entry here and widens `applications_kind_check`;
 * the queue's storage, erasure and audit work unchanged, `retention` says
 * whether the daily purge reaches the kind, and the notifications slice (#4029)
 * resolves the receipt recipient from `receiptTo`.
 */
interface ApplicationKindBase<P, C> {
  /** The stored payload's schema (the erasure tombstone aside). */
  payloadSchema: z.ZodType<P>;
  /** The no-account kinds' contact schema; `null` for an account kind. */
  contactSchema: z.ZodType | null;
  /** The admin list's subject line (topic, or company / name). */
  subjectLine: (payload: P, contact: C) => string;
  /**
   * `timed`: the daily purge expires an open row after a year without a status
   * change and erases a closed one after a year (EARS-23, EARS-20).
   * `account-life`: neither step reaches the row; it stays until an erasure on
   * request or the erasure of its account (EARS-32).
   */
  retention: "timed" | "account-life";
  /** The admin label of the kind (EARS-13). */
  label: string;
  /** The text the admin «Вид» filter offers the kind by (034 EARS-10). */
  filterLabel: string;
}

/** A kind a form of this platform files. */
interface IntakeKind {
  /** `me`: a signed-in intake under `/v1/me`; `public`: one with no session. */
  intake: "me" | "public";
  consentPurpose: string;
  /**
   * The `@ds/legal-content` document the consent version is stamped from, or
   * `null` for a kind whose consent is a fixed tick with a fixed version tag
   * ({@link consentVersionTag}).
   */
  consentDocumentSlug: string | null;
  /** The fixed consent version tag of a kind with no consent document. */
  consentVersionTag: string | null;
  /** Who gets «Заявка получена» (EARS-12); `null` = `not_applicable`. */
  receiptTo: "account-email" | "contact-email" | null;
}

/** A kind no form files: no route, no consent and no receipt (EARS-31). */
interface NoIntakeKind {
  intake: null;
  consentPurpose: null;
  consentDocumentSlug: null;
  consentVersionTag: null;
  receiptTo: null;
}

export type ApplicationKindDefinition<
  P = unknown,
  C = unknown,
> = ApplicationKindBase<P, C> & (IntakeKind | NoIntakeKind);

export const APPLICATION_KIND_TABLE = {
  author: {
    payloadSchema: AuthorApplicationPayloadSchema,
    contactSchema: null,
    subjectLine: (payload) => payload.topic,
    intake: "me",
    retention: "timed",
    consentPurpose: AUTHOR_APPLICATION_PERSONAL_DATA_PURPOSE,
    consentDocumentSlug: AUTHOR_APPLICATION_CONSENT_DOCUMENT_SLUG,
    consentVersionTag: null,
    receiptTo: "account-email",
    label: "Автор",
    filterLabel: "Автор",
  } satisfies ApplicationKindDefinition<AuthorApplicationPayload>,
  partnership: {
    payloadSchema: PartnershipRequestPayloadSchema,
    contactSchema: PartnershipRequestContactSchema,
    subjectLine: (payload) => payload.companyOrClinic ?? payload.name,
    intake: "public",
    retention: "timed",
    consentPurpose: PARTNERSHIP_CONSENT_PURPOSE,
    consentDocumentSlug: null,
    consentVersionTag: PARTNERSHIP_CONSENT_VERSION_TAG,
    // No partnership request promises a letter (033-design «Lead decisions» 20).
    receiptTo: null,
    label: "Партнёрство",
    filterLabel: "Партнёрство",
  } satisfies ApplicationKindDefinition<
    PartnershipRequestPayload,
    PartnershipRequestContact
  >,
  investor: {
    payloadSchema: InvestorRequestPayloadSchema,
    contactSchema: InvestorRequestContactSchema,
    subjectLine: (_payload, contact) => contact.organisation,
    intake: "public",
    retention: "timed",
    consentPurpose: INVESTOR_REQUEST_CONSENT_PURPOSE,
    consentDocumentSlug: null,
    consentVersionTag: INVESTOR_REQUEST_CONSENT_VERSION_TAG,
    // 034 EARS-9: «Заявка получена» to the request's work email.
    receiptTo: "contact-email",
    label: "Инвестор",
    filterLabel: "Инвесторы",
  } satisfies ApplicationKindDefinition<
    InvestorRequestPayload,
    InvestorRequestContact
  >,
  clinical_case: {
    payloadSchema: ClinicalCasePayloadSchema,
    // The typed contacts are payload fields: an account stands behind the row.
    contactSchema: null,
    // The typed name, never a piece of the case text.
    subjectLine: (payload) => `${payload.surname} ${payload.firstName}`,
    intake: "public",
    retention: "timed",
    // EARS-29: the same purpose and document as the author application.
    consentPurpose: AUTHOR_APPLICATION_PERSONAL_DATA_PURPOSE,
    consentDocumentSlug: AUTHOR_APPLICATION_CONSENT_DOCUMENT_SLUG,
    consentVersionTag: null,
    receiptTo: "account-email",
    label: "Клинический случай",
    filterLabel: "Клинический случай",
  } satisfies ApplicationKindDefinition<ClinicalCasePayload>,
  support: {
    payloadSchema: SupportRequestPayloadSchema,
    contactSchema: SupportRequestContactSchema,
    // Never a piece of the message.
    subjectLine: (payload) =>
      payload.subject ??
      (payload.number === undefined
        ? "Обращение в поддержку"
        : `Обращение № ${payload.number}`),
    intake: null,
    retention: "account-life",
    consentPurpose: null,
    consentDocumentSlug: null,
    consentVersionTag: null,
    receiptTo: null,
    label: "Обращение в поддержку",
    filterLabel: "Поддержка",
  } satisfies ApplicationKindDefinition<
    SupportRequestPayload,
    SupportRequestContact
  >,
} satisfies Record<ApplicationKind, object>;

/** The kinds the two yearly steps of the daily purge reach (EARS-20, EARS-23). */
export const TIMED_RETENTION_KINDS = (
  Object.keys(APPLICATION_KIND_TABLE) as ApplicationKind[]
).filter((kind) => APPLICATION_KIND_TABLE[kind].retention === "timed");
