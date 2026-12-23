import type {
  AdminApplicationField,
  ApplicationKind,
  AuthorApplicationPayload,
  ClinicalCasePayload,
  InvestorRequestContact,
  InvestorRequestPayload,
  PartnershipRequestContact,
  PartnershipRequestPayload,
  SupportRequestContact,
  SupportRequestPayload,
} from "@ds/schemas";

/**
 * 033 EARS-14 — how the admin detail shows what an applicant sent: each
 * field with its label, in the form's order, values in their RU form. One
 * entry per closed `ApplicationKind` (`satisfies` below), so a new kind —
 * 034's investor — cannot reach the admin without saying how it reads.
 */
export interface ApplicationAdminView {
  /** The payload's fields; `specialtyName` is the resolved Минздрав name. */
  fields: (
    payload: never,
    resolved: { specialtyName: string | null },
  ) => AdminApplicationField[];
  /**
   * The contact as sent; `[]` for a kind that stores none. The detail shows it
   * as the applicant, or after the payload when an account stands behind the row.
   */
  contactFields: (contact: never) => AdminApplicationField[];
  /** The list's applicant column for a no-account kind (EARS-13). */
  contactName: (contact: never) => string | null;
}

const AUTHOR_FORMAT_LABEL: Record<AuthorApplicationPayload["format"], string> =
  {
    course_series: "Курс-сериал",
    single_lesson: "Отдельный урок",
    podcast: "Подкаст",
    talk: "Выступление",
  };

/** The specialty row of a kind that asks for one: the resolved name or «Другое». */
function specialtyField(
  payload: {
    specialtyCode?: string | undefined;
    specialtyOther?: string | undefined;
  },
  resolved: { specialtyName: string | null },
): AdminApplicationField[] {
  const value =
    payload.specialtyCode !== undefined
      ? (resolved.specialtyName ?? payload.specialtyCode)
      : payload.specialtyOther !== undefined
        ? `Другое: ${payload.specialtyOther}`
        : undefined;
  return value === undefined
    ? []
    : [{ key: "specialty", label: "Специальность", value }];
}

function authorFields(
  payload: AuthorApplicationPayload,
  resolved: { specialtyName: string | null },
): AdminApplicationField[] {
  const out: AdminApplicationField[] = [
    { key: "topic", label: "Тема", value: payload.topic },
    {
      key: "format",
      label: "Формат",
      value: AUTHOR_FORMAT_LABEL[payload.format] ?? payload.format,
    },
  ];
  out.push(...specialtyField(payload, resolved));
  if (payload.about !== undefined && payload.about.length > 0)
    out.push({ key: "about", label: "О себе", value: payload.about });
  return out;
}

/** A partnership request's fields, with the retired Academy home form's labels. */
function partnershipFields(
  payload: PartnershipRequestPayload,
): AdminApplicationField[] {
  const out: AdminApplicationField[] = [
    { key: "name", label: "Имя", value: payload.name },
  ];
  if (payload.companyOrClinic !== undefined)
    out.push({
      key: "companyOrClinic",
      label: "Компания или клиника",
      value: payload.companyOrClinic,
    });
  out.push({ key: "role", label: "Роль", value: payload.role });
  return out;
}

function partnershipContactFields(
  contact: PartnershipRequestContact,
): AdminApplicationField[] {
  return [
    {
      key: "emailOrTelegram",
      label: "Email или Telegram",
      value: contact.emailOrTelegram,
    },
  ];
}

/** 034 EARS-10 — the «Инвесторам» form's task, with the form's label. */
function investorFields(
  payload: InvestorRequestPayload,
): AdminApplicationField[] {
  return payload.task === undefined
    ? []
    : [{ key: "task", label: "Задача", value: payload.task }];
}

/** 034 EARS-10 — the investor contact as sent, optional fields only when sent. */
function investorContactFields(
  contact: InvestorRequestContact,
): AdminApplicationField[] {
  const out: AdminApplicationField[] = [
    { key: "organisation", label: "Организация", value: contact.organisation },
    { key: "fullName", label: "ФИО", value: contact.fullName },
  ];
  if (contact.role !== undefined)
    out.push({ key: "role", label: "Роль в организации", value: contact.role });
  out.push({ key: "email", label: "Рабочая почта", value: contact.email });
  if (contact.phone !== undefined)
    out.push({ key: "phone", label: "Телефон", value: contact.phone });
  return out;
}

/**
 * EARS-30 — the clinical case with the contacts typed in the form. They may
 * differ from the account's, which the detail shows beside them as the
 * applicant, so each label says where the value comes from.
 */
function clinicalCaseFields(
  payload: ClinicalCasePayload,
  resolved: { specialtyName: string | null },
): AdminApplicationField[] {
  return [
    { key: "surname", label: "Фамилия в заявке", value: payload.surname },
    { key: "firstName", label: "Имя в заявке", value: payload.firstName },
    { key: "email", label: "Почта в заявке", value: payload.email },
    {
      key: "contactPhone",
      label: "Телефон в заявке",
      value: payload.contactPhone,
    },
    ...specialtyField(payload, resolved),
    { key: "caseText", label: "Коротко о случае", value: payload.caseText },
  ];
}

/** EARS-31 — a support request of the old platform. */
function supportFields(
  payload: SupportRequestPayload,
): AdminApplicationField[] {
  const out: AdminApplicationField[] = [];
  if (payload.number !== undefined)
    out.push({
      key: "number",
      label: "Номер обращения",
      value: payload.number,
    });
  if (payload.subject !== undefined)
    out.push({ key: "subject", label: "Тема", value: payload.subject });
  out.push({
    key: "message",
    label: "Текст обращения",
    value: payload.message,
  });
  return out;
}

/**
 * EARS-31 — the contact as typed. It may stand beside a live account and
 * differ from it, so each label says where the value comes from.
 */
function supportContactFields(
  contact: SupportRequestContact,
): AdminApplicationField[] {
  const out: AdminApplicationField[] = [];
  if (contact.name !== undefined)
    out.push({ key: "name", label: "Имя в обращении", value: contact.name });
  if (contact.email !== undefined)
    out.push({
      key: "email",
      label: "Почта в обращении",
      value: contact.email,
    });
  if (contact.phone !== undefined)
    out.push({
      key: "phone",
      label: "Телефон в обращении",
      value: contact.phone,
    });
  return out;
}

export const APPLICATION_ADMIN_VIEWS = {
  author: {
    fields: authorFields as ApplicationAdminView["fields"],
    contactFields: () => [],
    contactName: () => null,
  },
  partnership: {
    fields: partnershipFields as ApplicationAdminView["fields"],
    contactFields:
      partnershipContactFields as ApplicationAdminView["contactFields"],
    contactName: ((contact: PartnershipRequestContact) =>
      contact.emailOrTelegram) as ApplicationAdminView["contactName"],
  },
  investor: {
    fields: investorFields as ApplicationAdminView["fields"],
    contactFields:
      investorContactFields as ApplicationAdminView["contactFields"],
    contactName: ((contact: InvestorRequestContact) =>
      contact.fullName) as ApplicationAdminView["contactName"],
  },
  clinical_case: {
    fields: clinicalCaseFields as ApplicationAdminView["fields"],
    contactFields: () => [],
    contactName: () => null,
  },
  support: {
    fields: supportFields as ApplicationAdminView["fields"],
    contactFields:
      supportContactFields as ApplicationAdminView["contactFields"],
    contactName: ((contact: SupportRequestContact) =>
      contact.name ??
      contact.email ??
      contact.phone ??
      null) as ApplicationAdminView["contactName"],
  },
} satisfies Record<ApplicationKind, ApplicationAdminView>;

export function adminViewOf(kind: string): ApplicationAdminView | undefined {
  return (APPLICATION_ADMIN_VIEWS as Record<string, ApplicationAdminView>)[
    kind
  ];
}
