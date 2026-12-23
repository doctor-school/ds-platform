import { describe, expect, it } from "vitest";

import { adminViewOf } from "./applications.admin-view.js";

/**
 * 033 EARS-13, EARS-14 — the `partnership` kind (#4032) reads in the admin
 * «Заявки» like every kind: its form's fields with the form's labels, the
 * no-account contact as sent, and that contact as the list's applicant.
 */
describe("033 — the partnership kind's admin view", () => {
  const view = adminViewOf("partnership");
  const resolved = { specialtyName: null };

  it("EARS-14: the detail lists the partnership form's fields with its labels, the company only when sent", () => {
    expect(view).toBeDefined();
    expect(
      view!.fields(
        {
          name: "Ирина",
          companyOrClinic: "Клиника «Здоровье»",
          role: "Партнёр",
        } as never,
        resolved,
      ),
    ).toEqual([
      { key: "name", label: "Имя", value: "Ирина" },
      {
        key: "companyOrClinic",
        label: "Компания или клиника",
        value: "Клиника «Здоровье»",
      },
      { key: "role", label: "Роль", value: "Партнёр" },
    ]);
    expect(
      view!.fields({ name: "Ирина", role: "Эксперт" } as never, resolved),
    ).toEqual([
      { key: "name", label: "Имя", value: "Ирина" },
      { key: "role", label: "Роль", value: "Эксперт" },
    ]);
  });

  it("EARS-14: the detail shows the no-account contact as sent", () => {
    expect(
      view!.contactFields({ emailOrTelegram: "@irina_partner" } as never),
    ).toEqual([
      {
        key: "emailOrTelegram",
        label: "Email или Telegram",
        value: "@irina_partner",
      },
    ]);
  });

  it("EARS-13: the list's applicant column is the contact the guest left", () => {
    expect(
      view!.contactName({ emailOrTelegram: "name@company.ru" } as never),
    ).toBe("name@company.ru");
  });
});

/**
 * 033 EARS-30 — the `clinical_case` kind (#4816): what the doctor typed, the
 * specialty resolved to its name; its applicant is the account, not a contact.
 */
describe("033 — the clinical-case kind's admin view", () => {
  const view = adminViewOf("clinical_case");
  const payload = {
    surname: "Иванова",
    firstName: "Мария",
    email: "maria@ds.test",
    contactPhone: "+7 900 123-45-67",
    caseText: "Стойкая боль после эндопротезирования",
  };

  it("EARS-30: the detail lists the typed contacts, the specialty and the case", () => {
    expect(
      view!.fields({ ...payload, specialtyCode: "ort" } as never, {
        specialtyName: "Ортопедия",
      }),
    ).toEqual([
      { key: "surname", label: "Фамилия в заявке", value: "Иванова" },
      { key: "firstName", label: "Имя в заявке", value: "Мария" },
      { key: "email", label: "Почта в заявке", value: "maria@ds.test" },
      {
        key: "contactPhone",
        label: "Телефон в заявке",
        value: "+7 900 123-45-67",
      },
      { key: "specialty", label: "Специальность", value: "Ортопедия" },
      {
        key: "caseText",
        label: "Коротко о случае",
        value: "Стойкая боль после эндопротезирования",
      },
    ]);
    expect(
      view!
        .fields({ ...payload, specialtyOther: "Нутрициология" } as never, {
          specialtyName: null,
        })
        .find((f) => f.key === "specialty")?.value,
    ).toContain("Нутрициология");
  });
});

/**
 * 033 EARS-31 — the `support` kind (#4613): a request of the old platform with
 * the contact as typed. The labels say where a contact comes from, because the
 * detail may show a live account beside it.
 */
describe("033 — the support kind's admin view", () => {
  const view = adminViewOf("support");
  const resolved = { specialtyName: null };

  it("EARS-31: the detail lists number, subject and message in that order, optional ones only when present", () => {
    expect(
      view!.fields(
        { message: "Вопрос", subject: "Сертификат", number: "1042" } as never,
        resolved,
      ),
    ).toEqual([
      { key: "number", label: "Номер обращения", value: "1042" },
      { key: "subject", label: "Тема", value: "Сертификат" },
      { key: "message", label: "Текст обращения", value: "Вопрос" },
    ]);
    expect(view!.fields({ message: "Вопрос" } as never, resolved)).toEqual([
      { key: "message", label: "Текст обращения", value: "Вопрос" },
    ]);
  });

  it("EARS-31: the contact is shown as typed, and the list names the requester by name, else email, else phone", () => {
    expect(
      view!.contactFields({
        phone: "900-00-00",
        email: "maria@ds.test",
        name: "Мария",
      } as never),
    ).toEqual([
      { key: "name", label: "Имя в обращении", value: "Мария" },
      { key: "email", label: "Почта в обращении", value: "maria@ds.test" },
      { key: "phone", label: "Телефон в обращении", value: "900-00-00" },
    ]);
    const name = (contact: object) => view!.contactName(contact as never);
    expect(name({ name: "Мария", email: "m@ds.test", phone: "1" })).toBe(
      "Мария",
    );
    expect(name({ email: "m@ds.test", phone: "1" })).toBe("m@ds.test");
    expect(name({ phone: "1" })).toBe("1");
  });
});

/**
 * 034 EARS-10 — the `investor` kind (#4236) reads in the admin «Заявки» like
 * every kind: the «Инвесторам» form's fields with its labels, the optional ones
 * only when sent, and the full name as the list's applicant.
 */
describe("034 — the investor kind's admin view", () => {
  const view = adminViewOf("investor");
  const resolved = { specialtyName: null };

  it("EARS-10: the detail lists organisation, full name, role, work email, phone and task with the form's labels, optional fields only when sent", () => {
    expect(view).toBeDefined();
    expect(
      view!.contactFields({
        organisation: "ООО «Партнёр А»",
        fullName: "Анна Петрова",
        role: "Директор",
        email: "anna@partner-a.test",
        phone: "+7 900 000-00-00",
      } as never),
    ).toEqual([
      { key: "organisation", label: "Организация", value: "ООО «Партнёр А»" },
      { key: "fullName", label: "ФИО", value: "Анна Петрова" },
      { key: "role", label: "Роль в организации", value: "Директор" },
      { key: "email", label: "Рабочая почта", value: "anna@partner-a.test" },
      { key: "phone", label: "Телефон", value: "+7 900 000-00-00" },
    ]);
    expect(
      view!.contactFields({
        organisation: "ООО «Партнёр А»",
        fullName: "Анна Петрова",
        email: "anna@partner-a.test",
      } as never),
    ).toHaveLength(3);
    expect(view!.fields({ task: "Обсудить школу" } as never, resolved)).toEqual(
      [{ key: "task", label: "Задача", value: "Обсудить школу" }],
    );
    expect(view!.fields({} as never, resolved)).toEqual([]);
    expect(view!.contactName({ fullName: "Анна Петрова" } as never)).toBe(
      "Анна Петрова",
    );
  });
});
