import { describe, expect, it } from "vitest";

import {
  planPeople,
  type PeoplePlan,
  type PlanInput,
} from "../../src/old-platform-migration/people/people-plan.js";
import { accountPairs } from "../../src/old-platform-migration/people/people-pairs.js";
import { peopleReport } from "../../src/old-platform-migration/people/people-report.js";
import { Tally } from "../../src/old-platform-migration/people/source-fields.js";
import {
  PAYLOAD_REASONS,
  PeopleRefusal,
  PERSON_ENTITIES,
  type SourceRecord,
  type SourceRecords,
} from "../../src/old-platform-migration/people/source-records.js";
import { account, record } from "./people-fixtures.js";

const B = "bubble:users";
const W = "directual:webuser";
const A = "intake-2024:all_users";
const R = "intake-2024:response";
const person = (surname: string, given = "Анна", patronymic = "") => ({
  surname,
  given,
  patronymic,
});
const on = (day: string) => new Date(`${day}T00:00:00Z`);

const plan = (
  records: readonly SourceRecord[],
  over: Partial<PlanInput> = {},
) => planPeople({ records, accounts: [], crosswalk: new Map(), ...over });
const targets = (p: PeoplePlan) =>
  p.persons.map((x) => [
    x.records.map((r) => r.sourceId).join("+"),
    x.target.kind === "skip" ? x.target.reason : x.target.kind,
  ]);

/** The source side of a report whose rows read are `records` (or `rows`). */
function source(
  records: readonly SourceRecord[],
  rows: Partial<SourceRecords["rowsRead"]> = {},
): SourceRecords {
  return {
    records,
    rowsRead: {
      ...(Object.fromEntries(
        PERSON_ENTITIES.map((e) => [
          e,
          records.filter((r) => r.entity === e).length,
        ]),
      ) as SourceRecords["rowsRead"]),
      ...rows,
    },
    payloadRows: Object.fromEntries(
      PAYLOAD_REASONS.map((r) => [r, 0]),
    ) as SourceRecords["payloadRows"],
    tally: new Tally(),
    blockedRows: 0,
    supplierCardsUnresolved: 0,
    payloadNamesNotTaken: 0,
  };
}

describe("#4490 person plan — grouping and targets", () => {
  it("#4490: the records of one person make one plan; additional contacts are no matching key", () => {
    const p = plan([
      record(B, "b1", { email: "one@x.example" }),
      record(W, "w1", { oldIds: ["bubble:users:b1"], email: "two@x.example" }),
      record(A, "a1", { email: "one@x.example" }),
      record(B, "b2", {
        email: "other@x.example",
        extraEmails: ["one@x.example"],
      }),
    ]);
    expect(targets(p)).toEqual([
      ["b1+w1+a1", "create"],
      ["b2", "create"],
    ]);
  });

  it("#4490: two live accounts sharing a phone are never merged, and a record with that phone joins neither", () => {
    const p = plan(
      [
        record(B, "b1", {
          email: "p@x.example",
          phone: "+79160304050",
          name: person("Пробова"),
        }),
      ],
      {
        accounts: [
          account("u1", {
            email: "a@x.example",
            phone: "+79160304050",
            phoneVerified: true,
            displayName: "Пробова Анна",
          }),
          account("u2", {
            email: "b@x.example",
            phone: "+79160304050",
            phoneVerified: true,
            displayName: "Пробова Анна",
          }),
        ],
      },
    );
    expect(p.liveAccounts).toBe(2);
    expect(p.match.groups).toEqual([]);
    expect(p.match.pairs.every((x) => x.decision === "queued")).toBe(true);
    expect(targets(p)).toEqual([["b1", "create"]]);
  });

  it("#4490: a live account is joined only on a contact verified at the IdP; an unverified holder of the address leaves the person email-held", () => {
    const records = [record(B, "b1", { email: "a@x.example" })];
    const verified = account("u1", {
      email: "A@x.example",
      emailVerified: true,
    });
    const joined = plan(records, { accounts: [verified] });
    expect(joined.persons[0]).toMatchObject({
      target: { kind: "existing", userId: "u1" },
      email: "A@x.example",
      contacts: [],
    });
    expect(
      targets(
        plan(records, { accounts: [{ ...verified, emailVerified: false }] }),
      ),
    ).toEqual([["b1", "email-held"]]);
  });

  it("#4490: a row this import created earlier is no candidate — its person resolves to it; once its e-mail is verified it is live and still the target", () => {
    const records = [
      record(B, "b1", { email: "a@x.example" }),
      record(A, "a1", { email: "a@x.example" }),
    ];
    const crosswalk = new Map([["bubble:users:b1", "u1"]]);
    const created = account("u1", { email: "a@x.example" });
    const rerun = plan(records, { accounts: [created], crosswalk });
    expect(rerun.liveAccounts).toBe(0);
    expect(rerun.persons).toHaveLength(1);
    expect(rerun.persons[0]!.target).toEqual({
      kind: "existing",
      userId: "u1",
    });
    const signedIn = plan(records, {
      accounts: [{ ...created, emailVerified: true }],
      crosswalk,
    });
    expect(signedIn.liveAccounts).toBe(1);
    expect(signedIn.persons[0]!.target).toEqual({
      kind: "existing",
      userId: "u1",
    });
    expect(signedIn.severalTargets).toBe(0);
  });

  it("#4490: an unclaimed account that holds a person's main address is that person's unfinished account, once; one that holds nobody's stays live", () => {
    const p = plan(
      [
        record(B, "b1", { email: "a@x.example", birthDate: "1970-01-05" }),
        record(A, "a1", { email: "a@x.example", birthDate: "1980-01-05" }),
      ],
      {
        accounts: [
          account("u1", { email: "A@x.example", unclaimed: true }),
          account("u2", { email: "other@x.example", unclaimed: true }),
        ],
      },
    );
    expect(p.liveAccounts).toBe(1);
    expect(p.persons.map((x) => x.target)).toEqual([
      { kind: "existing", userId: "u1" },
      { kind: "skip", reason: "email-held" },
    ]);
  });

  it("#4859: a birth date under age at the person's earliest registration is empty, and another source fills the gap", () => {
    const early = new Date("2021-11-18T09:00:00Z");
    const late = new Date("2024-01-25T10:00:00Z");
    // Of age at its own registration, but not at the person's first one.
    const young = record(B, "b1", {
      email: "a@x.example",
      birthDate: "2007-01-05",
      createdAt: late,
    });
    const other = (birthDate: string | null) =>
      record(A, "a1", {
        oldIds: ["bubble:users:b1"],
        email: "a@x.example",
        birthDate,
        createdAt: early,
      });
    const [filled] = plan([young, other("1980-01-05")]).persons;
    expect(filled).toMatchObject({
      birthDate: "1980-01-05",
      registeredAt: early,
    });
    expect(plan([young, other(null)]).persons[0]!.birthDate).toBeNull();
    expect(plan([young]).persons[0]!.birthDate).toBe("2007-01-05");
  });

  it("#4859: in one minute the Bubble name beats a WebUser name that only adds a patronymic; an agreeing or exchanged name still gives it", () => {
    const won = (
      bubble: ReturnType<typeof person>,
      web: ReturnType<typeof person>,
      time = "15:40",
    ) =>
      plan([
        record(B, "b1", {
          name: bubble,
          modifiedAt: new Date("2022-08-02T10:15:00Z"),
        }),
        record(W, "w1", {
          oldIds: ["bubble:users:b1"],
          name: web,
          modifiedAt: new Date(`2022-08-02T10:${time}Z`),
        }),
      ]).persons[0]!.name;
    const own = person("Пробова", "Анна");
    const full = person("Пробова", "Анна", "Тестовна");
    expect(won(own, person("Анна", "Пробова", "Тестовна"))).toEqual(full);
    expect(won(own, full)).toEqual(full);
    expect(won(own, person("Иная", "Инна", "Тестовна"))).toEqual(own);
    // A name with no surname is less complete, and the next minute is newer.
    expect(won(person("", "Инна"), full)).toEqual(full);
    expect(won(own, person("Иная", "Инна"), "16:00")).toEqual(
      person("Иная", "Инна"),
    );
  });

  it("#4859: a record with an empty field never beats a filled one, though its source comes first and its time is the same or newer", () => {
    const filled = {
      name: { surname: "Пробова", given: "Анна", patronymic: "" },
      phone: "+79160304050",
      birthDate: "1980-01-05",
      gender: "female",
      settlement: { text: "Тестоград", id: null },
      specialtyIds: ["sp-1"],
      workplaces: [{ text: "Клиника", position: null }],
      associations: ["Общество"],
    } as const;
    const at = new Date("2022-08-02T10:15:30Z");
    for (const modifiedAt of [at, new Date("2023-01-01T00:00:00Z")]) {
      const [p] = plan([
        record(B, "b1", { email: "a@x.example", modifiedAt }),
        record(W, "w1", {
          ...filled,
          oldIds: ["bubble:users:b1"],
          modifiedAt: at,
        }),
      ]).persons;
      const { phone, ...fields } = filled;
      expect(p).toMatchObject({ ...fields, email: "a@x.example" });
      expect(p!.contacts).toContainEqual({
        kind: "phone",
        value: phone,
        isPrimary: true,
      });
    }
  });

  it("#4490: a pair rejected in the register or undone in the merge log is not joined again by its source records", () => {
    const records = [
      record(B, "b1", { email: "a@x.example" }),
      record(A, "a1", { email: "a@x.example" }),
    ];
    const over = {
      accounts: [
        account("u1", { email: "a@x.example" }),
        account("u2", { email: "b@x.example" }),
      ],
      crosswalk: new Map([
        ["bubble:users:b1", "u1"],
        ["intake-2024:all_users:a1", "u2"],
      ]),
    };
    expect(plan(records, over).severalTargets).toBe(1);
    for (const held of [
      { rejectedPairs: [{ a: "u1", b: "u2" }] },
      {
        undoneMerges: [
          {
            survivorId: "u1",
            mergedId: "u2",
            rule: "same-email" as const,
            confidence: 1,
          },
        ],
      },
    ]) {
      const p = plan(records, { ...over, ...held });
      expect(p.persons).toHaveLength(2);
      expect(p.severalTargets).toBe(0);
    }
  });
});

describe("#4490 person plan — skip reasons", () => {
  it("#4490: phone-only, no-identifier and invalid-email — an additional address is no sign-in e-mail", () => {
    const p = plan([
      record(A, "a1", { phone: "+79160304050", extraEmails: ["x@x.example"] }),
      record(A, "a2", { name: person("Пробова") }),
      record(A, "a3", { invalidEmail: true, phone: "+79160304051" }),
    ]);
    expect(targets(p)).toEqual([
      ["a1", "phone-only"],
      ["a2", "no-identifier"],
      ["a3", "invalid-email"],
    ]);
  });

  it("#4490: test-record — a marked response entry known to no base; the same entry joined to a real record is that person", () => {
    const p = plan([
      record(R, "r#1", { email: "t@x.example", test: true }),
      record(R, "r#2", { email: "real@x.example", test: true }),
      record(R, "r#3", { email: "fresh@x.example" }),
      record(B, "b1", { email: "real@x.example" }),
    ]);
    expect(targets(p)).toEqual([
      ["b1+r#2", "create"],
      ["r#1", "test-record"],
      ["r#3", "create"],
    ]);
  });

  it("#4490: source-deleted — the row creates nothing and gives nothing to another record of the person", () => {
    const p = plan([
      record(B, "b1", { email: "a@x.example" }),
      record(W, "w1", {
        oldIds: ["bubble:users:b1"],
        email: "a@x.example",
        phone: "+79160304050",
        deleted: true,
      }),
    ]);
    expect(targets(p)).toEqual([
      ["b1", "create"],
      ["w1", "source-deleted"],
    ]);
    expect(p.persons[0]!.contacts).toEqual([]);
  });

  it("#4490: email-held — one address and two birth dates are two people: the better source gets the account; another free address is counted", () => {
    const p = plan([
      record(A, "a1", { email: "a@x.example", birthDate: "1980-01-05" }),
      record(B, "b1", {
        email: "a@x.example",
        birthDate: "1970-01-05",
        modifiedAt: on("2024-02-01"),
      }),
      record(W, "w1", {
        oldIds: ["bubble:users:b1"],
        email: "free@x.example",
        modifiedAt: on("2024-01-01"),
      }),
    ]);
    expect(targets(p)).toEqual([
      ["b1+w1", "create"],
      ["a1", "email-held"],
    ]);
    expect(p.heldWithFreeEmail).toBe(0);
    const held = plan(
      [
        record(B, "b1", { email: "a@x.example", modifiedAt: on("2024-02-01") }),
        record(W, "w1", {
          oldIds: ["bubble:users:b1"],
          email: "free@x.example",
        }),
      ],
      { accounts: [account("u1", { email: "a@x.example", active: false })] },
    );
    expect(targets(held)).toEqual([["b1+w1", "email-held"]]);
    expect(held.heldWithFreeEmail).toBe(1);
  });
});

describe("#4490 person plan — the empty parts of the winning name", () => {
  // The first name is the newest record's, so it wins; the rest rank in order.
  const named = (...names: ReturnType<typeof person>[]) =>
    plan(
      names.map((name, i) =>
        record(B, `b${i}`, {
          oldIds: ["bubble:users:same"],
          email: "a@x.example",
          name,
          modifiedAt: on(`2024-01-${20 - i}`),
        }),
      ),
    ).persons[0]!;

  it("#4490 §2.20: a patronymic comes from the next record with the same surname and given name, ё and case aside", () => {
    expect(
      named(
        person("Пробова", "Алёна"),
        person("Тестова", "Алёна", "Петровна"),
        person("ПРОБОВА", "Алена", "Ильинична"),
        person("Пробова", "Алёна", "Львовна"),
      ),
    ).toMatchObject({
      name: person("Пробова", "Алёна", "Ильинична"),
      nameFilled: ["patronymic"],
      nameLeftEmpty: [],
    });
  });

  it("#4490 §2.20: a missing surname or given name comes from a record whose other name part agrees, then the patronymic follows the filled name", () => {
    expect(
      named(person("", "Анна"), person("Пробова", "Анна", "Ильинична")),
    ).toMatchObject({
      name: person("Пробова", "Анна", "Ильинична"),
      nameFilled: ["surname", "patronymic"],
    });
    expect(
      named(person("Пробова", ""), person("Пробова", "Анна")),
    ).toMatchObject({ name: person("Пробова", "Анна"), nameFilled: ["given"] });
    // The patronymics differ: another name.
    expect(
      named(
        person("", "Анна", "Львовна"),
        person("Пробова", "Анна", "Ильинична"),
      ),
    ).toMatchObject({
      name: person("", "Анна", "Львовна"),
      nameLeftEmpty: ["surname"],
    });
  });

  it("#4490 §2.20: parts of disagreeing names are never combined; a part left empty beside such a value is counted", () => {
    expect(
      named(
        person("Пробова-Тестова", "Анна"),
        person("Пробова", "Анна", "Ильинична"),
      ),
    ).toMatchObject({
      name: person("Пробова-Тестова", "Анна"),
      nameFilled: [],
      nameLeftEmpty: ["patronymic"],
    });
    expect(
      named(person("", "Анна"), person("Пробова", "", "Ильинична")),
    ).toMatchObject({
      name: person("", "Анна"),
      nameFilled: [],
      nameLeftEmpty: ["surname", "patronymic"],
    });
    expect(named(person("Пробова"), person("Тестова"))).toMatchObject({
      nameFilled: [],
      nameLeftEmpty: [],
    });
  });

  it("#4490 §2.20: a name that differs only by the order of surname and given name gives its patronymic and nothing else", () => {
    expect(
      named(
        person("Пробова", "Алёна"),
        person("АЛЕНА", "Пробова", "Ильинична"),
      ),
    ).toMatchObject({
      name: person("Пробова", "Алёна", "Ильинична"),
      nameFilled: ["patronymic"],
    });
    expect(
      named(person("", "Алёна"), person("Алёна", "Пробова", "Ильинична")),
    ).toMatchObject({
      name: person("", "Алёна"),
      nameFilled: [],
      nameLeftEmpty: ["surname", "patronymic"],
    });
  });
});

describe("#4490 person plan — values", () => {
  const b = record(B, "b1", {
    email: "old@x.example",
    phone: "+79160304050",
    extraEmails: ["extra@x.example"],
    name: person("Пробова", "Анна", "Ильинична"),
    gender: "female",
    settlement: { text: "Тестоград", id: "set-1" },
    social: { telegram: "https://t.me/old", website: "https://old.example" },
    specialtyIds: ["sp-1", "sp-2"],
    unmatchedSpecialties: ["Неизвестная"],
    createdAt: on("2023-08-13"),
    modifiedAt: on("2024-01-01"),
  });
  const w = record(W, "w1", {
    oldIds: ["bubble:users:b1"],
    email: "new@x.example",
    phone: "+79160304051",
    extraPhones: ["+79160304050", "+79160304052"],
    name: person("Пробова-Тестова"),
    birthDate: "1980-01-05",
    settlement: { text: "Пробный край", id: null },
    social: { telegram: "https://t.me/new" },
    specialtyIds: ["sp-3", "sp-1"],
    unmatchedSpecialties: ["Неизвестная"],
    createdAt: on("2024-05-28"),
    modifiedAt: on("2024-06-01"),
  });

  it("#4490 §2.20: the newer value wins each field, an empty one never does; the settlement text and link go together; losing e-mails and phones are contacts", () => {
    const p = plan([b, w]).persons;
    expect(p).toHaveLength(1);
    expect(p[0]).toMatchObject({
      target: { kind: "create" },
      email: "new@x.example",
      name: person("Пробова-Тестова"),
      birthDate: "1980-01-05",
      gender: "female",
      settlement: { text: "Пробный край", id: null },
      social: { telegram: "https://t.me/new", website: "https://old.example" },
      specialtyIds: ["sp-3", "sp-1", "sp-2"],
      unmatchedSpecialties: ["Неизвестная"],
      registeredAt: on("2023-08-13"),
      consentSource: "no-evidence",
    });
    expect(p[0]!.contacts).toEqual([
      { kind: "email", value: "extra@x.example", isPrimary: false },
      { kind: "email", value: "old@x.example", isPrimary: false },
      { kind: "phone", value: "+79160304050", isPrimary: false },
      { kind: "phone", value: "+79160304051", isPrimary: true },
      { kind: "phone", value: "+79160304052", isPrimary: false },
    ]);
  });

  it("#4490 ADR-0016 §2.1: the consent source — no-evidence for the bulk load and for a person of the 2024 intake alone, form-checkbox otherwise", () => {
    const of = (...records: SourceRecord[]) =>
      plan(records).persons[0]!.consentSource;
    const email = "a@x.example";
    expect(of(record(A, "a1", { email }))).toBe("no-evidence");
    expect(of(record(W, "w1", { email }), record(A, "a1", { email }))).toBe(
      "form-checkbox",
    );
    expect(of(record(B, "b1", { email, createdAt: on("2022-01-01") }))).toBe(
      "form-checkbox",
    );
  });

  it("#4490: the input order does not change the plan", () => {
    const records = [
      b,
      w,
      record(A, "a1", { email: "old@x.example", birthDate: "1981-01-05" }),
      record(A, "a2", { email: "old@x.example" }),
      record(A, "a3", { phone: "+79160304050", name: person("Пробова") }),
    ];
    const accounts = [
      account("u1", { email: "extra@x.example", emailVerified: true }),
      account("u2", { email: "z@x.example", displayName: "Пробова Анна" }),
    ];
    const first = plan(records, { accounts });
    const second = plan([...records].reverse(), {
      accounts: [...accounts].reverse(),
    });
    expect(second).toEqual(first);
  });
});

describe("#4608 person plan — association marks", () => {
  it("#4608 §2.20: the list is one unit of the winning record, never united; a record with no mark never wins", () => {
    const email = "a@x.example";
    const of = (...records: SourceRecord[]) =>
      plan(records).persons[0]!.associations;
    const b = record(B, "b1", {
      email,
      modifiedAt: on("2024-01-01"),
      associations: ["Альфа", "Бета"],
    });
    const w = (associations: string[]) =>
      record(W, "w1", { email, modifiedAt: on("2024-06-01"), associations });
    expect(of(b, w(["Гамма"]))).toEqual(["Гамма"]);
    expect(of(b, w([]))).toEqual(["Альфа", "Бета"]);
    expect(of(w([]))).toEqual([]);
  });
});

describe("#4607 person plan — workplaces", () => {
  const email = "a@x.example";
  const at = (text: string | null, position: string | null = null) => ({
    text,
    position,
  });
  const of = (...records: SourceRecord[]) =>
    plan(records).persons[0]!.workplaces;
  const old = { email, modifiedAt: on("2024-01-01") };
  const newer = { email, modifiedAt: on("2024-06-01") };

  it("#4607 §2.20: the list with its own positions is one unit of the winning record; lists are never united", () => {
    expect(
      of(
        record(B, "b1", {
          ...old,
          workplaces: [at("Альфа", "Врач"), at("Бета")],
        }),
        record(W, "w1", { ...newer, workplaces: [at("Гамма", "Хирург")] }),
      ),
    ).toEqual([at("Гамма", "Хирург")]);
  });

  it("#4607 §2.20: a newer record with positions alone does not win over one with a workplace", () => {
    const b = record(B, "b1", {
      ...old,
      workplaces: [at("Альфа", "Врач"), at(null, "Доцент")],
    });
    const w = record(W, "w1", { ...newer, workplaces: [at(null, "Хирург")] });
    expect(of(b, w)).toEqual([at("Альфа", "Врач"), at(null, "Доцент")]);
  });

  it("#4607 §2.20: a winner with no position takes another record's positions as rows with no workplace", () => {
    expect(
      of(
        record(B, "b1", {
          ...old,
          workplaces: [
            at("Альфа", "Врач"),
            at("Бета", "Врач"),
            at(null, "Доцент"),
          ],
        }),
        record(W, "w1", { ...newer, workplaces: [at("Гамма"), at("Дельта")] }),
      ),
    ).toEqual([
      at("Гамма"),
      at("Дельта"),
      at(null, "Врач"),
      at(null, "Доцент"),
    ]);
  });

  it("#4607 §2.20: another record's position held at two workplaces and alone is added once", () => {
    expect(
      of(
        record(B, "b1", {
          ...old,
          workplaces: [
            at(null, "Врач"),
            at("Альфа", "Врач"),
            at("Бета", "Врач"),
          ],
        }),
        record(W, "w1", { ...newer, workplaces: [at("Гамма")] }),
      ),
    ).toEqual([at("Гамма"), at(null, "Врач")]);
  });

  it("#4607 §2.20: with no workplace anywhere the winning record's positions stand alone", () => {
    expect(
      of(
        record(B, "b1", { ...old, workplaces: [at(null, "Врач")] }),
        record(W, "w1", { ...newer, workplaces: [at(null, "Хирург")] }),
      ),
    ).toEqual([at(null, "Хирург")]);
    expect(of(record(B, "b1", old))).toEqual([]);
  });
});

describe("#4490 people report", () => {
  const records = [
    record(B, "b1", {
      email: "a@x.example",
      settlement: { text: "Тестоград", id: "set-1" },
      specialtyIds: ["sp-1", "sp-2"],
    }),
    record(A, "a1", {
      email: "b@x.example",
      phone: "+79160304050",
      settlement: { text: "Пробный край", id: null },
      unmatchedSpecialties: ["Неизвестная"],
    }),
    record(A, "a2", { phone: "+79160304051" }),
  ];

  it("#4490: every row read is placed — created, existing or skipped — and the counts cover the carried persons only", () => {
    const r = peopleReport(source(records), plan(records), true);
    expect(r.entities[A]).toEqual({
      rowsRead: 2,
      notPersons: 0,
      ofCreated: 1,
      ofExisting: 0,
      ofSkipped: 1,
    });
    expect(r.persons).toMatchObject({
      total: 3,
      create: 2,
      existing: 0,
      skipped: { "phone-only": 1, "email-held": 0 },
    });
    expect(r.settlements).toEqual({ linked: 1, textOnly: 1, none: 0 });
    expect(r.contacts).toEqual({
      email: { primary: 0, additional: 0 },
      phone: { primary: 1, additional: 0 },
    });
    expect(r.specialties).toEqual({ primary: 1, additional: 1, unmatched: 1 });
    expect(r.consentSources).toEqual({ "form-checkbox": 1, "no-evidence": 1 });
  });

  it("#4490: the report counts the filled and the left-empty name parts, the phone-only persons with a further valid e-mail and the blocked persons", () => {
    const rows = [
      record(B, "b1", {
        email: "a@x.example",
        name: person("Пробова"),
        modifiedAt: on("2024-02-01"),
      }),
      record(W, "w1", {
        oldIds: ["bubble:users:b1"],
        name: person("Пробова", "Анна", "Ильинична"),
        blocked: true,
      }),
      record(B, "b2", {
        email: "b@x.example",
        name: person("Тестова"),
        modifiedAt: on("2024-02-01"),
      }),
      record(W, "w2", {
        oldIds: ["bubble:users:b2"],
        name: person("Другая", "Анна", "Львовна"),
      }),
      record(A, "a1", {
        phone: "+79160304050",
        extraEmails: ["free@x.example"],
      }),
      record(A, "a2", { phone: "+79160304051" }),
      record(A, "a3", { extraEmails: ["more@x.example"] }),
    ];
    const p = plan(rows);
    expect(p.persons.map((x) => x.blocked)).toEqual([
      true,
      false,
      false,
      false,
      false,
    ]);
    const r = peopleReport(source(rows), p, true);
    expect(r.nameParts).toEqual({
      filled: { surname: 0, given: 0, patronymic: 1 },
      leftEmpty: { surname: 0, given: 0, patronymic: 1 },
    });
    expect(r.persons.skipped["phone-only"]).toBe(2);
    expect(r.persons.phoneOnlyWithExtraEmail).toBe(1);
    expect(r.persons.blocked).toBe(1);
  });

  it("#4490: the report counts the no-identifier persons that hold several addresses with none marked main", () => {
    const rows = [
      record(A, "a1", { extraEmails: ["a@x.example", "b@x.example"] }),
      record(A, "a2", { extraEmails: ["c@x.example"] }),
      record(A, "a3"),
    ];
    const r = peopleReport(source(rows), plan(rows), true);
    expect(r.persons.skipped["no-identifier"]).toBe(3);
    expect(r.persons.noIdentifierSeveralEmails).toBe(1);
  });

  it("#4490: every record id is placed exactly once — one lost and another placed twice keeps the totals and still fails the run", () => {
    const good = plan(records);
    const [b1, a1, a2] = good.persons;
    expect(a1!.records[0]!.sourceId).toBe("a1");
    for (const persons of [
      [b1!, a1!, a1!],
      [b1!, a1!, { ...a2!, records: [record(A, "stranger")] }],
    ])
      expect(() =>
        peopleReport(source(records), { ...good, persons }, true),
      ).toThrow(/^intake-2024:all_users: 2 record ids/);
  });

  it("#4490: a row that is neither fails the run", () => {
    expect(() =>
      peopleReport(source(records, { [A]: 3 }), plan(records), true),
    ).toThrow(PeopleRefusal);
  });
});

describe("#4861 person plan — duplicates the matcher does not join", () => {
  it("#4861: with no primary phone anywhere the first additional one of the best record is the primary", () => {
    const phones = (records: readonly SourceRecord[]) =>
      plan(records).persons[0]!.contacts.filter((c) => c.kind === "phone");
    const extra = [
      record(A, "a1", { email: "a@x.example", extraPhones: ["+79160000001"] }),
      record(B, "b1", {
        email: "a@x.example",
        extraPhones: ["+79160000003", "+79160000002"],
      }),
    ];
    expect(phones(extra)).toEqual([
      { kind: "phone", value: "+79160000001", isPrimary: false },
      { kind: "phone", value: "+79160000002", isPrimary: false },
      { kind: "phone", value: "+79160000003", isPrimary: true },
    ]);
    expect(
      phones([
        ...extra,
        record(W, "w1", { email: "a@x.example", phone: "+79160000004" }),
      ]).filter((c) => c.isPrimary),
    ).toEqual([{ kind: "phone", value: "+79160000004", isPrimary: true }]);
  });

  const extraOf = (p: PeoplePlan) =>
    p.additionalEmailPairs.map((x) => [x.a, x.b, x.held, x.decision]);

  it("#4895: a phone whose last ten digits are a +7 number of the person, behind an 8 or no country code, is that number, and is primary as it was; a foreign number and one with no +7 number stay", () => {
    const phones = (phone: string, ...extraPhones: string[]) =>
      plan([
        record(B, "b1", { email: "a@example.test", phone, extraPhones }),
      ]).persons[0]!.contacts.map((c) => [c.value, c.isPrimary]);
    expect(phones("+89000004895", "+79000004895")).toEqual([
      ["+79000004895", true],
    ]);
    expect(phones("+79000004896", "+79000004895", "+9000004895")).toEqual([
      ["+79000004895", false],
      ["+79000004896", true],
    ]);
    expect(phones("+89000004895", "+79000004896")).toEqual([
      ["+79000004896", false],
      ["+89000004895", true],
    ]);
    // A complete number of another country is no other spelling of a +7 one.
    expect(phones("+998930004895", "+78930004895")).toEqual([
      ["+78930004895", false],
      ["+998930004895", true],
    ]);
  });

  it("#4861: an additional e-mail that is another person's sign-in e-mail is a queued pair, whatever the names say, and joins nobody", () => {
    const p = plan([
      record(B, "b1", { email: "one@x.example", name: person("Пробова") }),
      record(B, "b2", {
        email: "two@x.example",
        name: person("Другова"),
        extraEmails: ["one@x.example"],
      }),
      // The address may stand in the intake payload, and in both directions.
      record(A, "a3", {
        email: "three@x.example",
        payloads: [
          record(A, "p3", {
            extraEmails: ["two@x.example", "nobody@x.example"],
          }),
        ],
      }),
      record(B, "b4", { email: "four@x.example" }),
    ]);
    expect(targets(p).map(([, t]) => t)).toEqual(Array(4).fill("create"));
    expect(extraOf(p)).toEqual([
      ["bubble:users:b1", "bubble:users:b2", "additional-email", "queued"],
      [
        "bubble:users:b2",
        "intake-2024:all_users:a3",
        "additional-email",
        "queued",
      ],
    ]);
    expect(p.match.pairs).toEqual([]);
  });

  it("#4861: an additional e-mail of the person's own, of a person with no account and of a rejected pair makes no pair; an account outside the plan does", () => {
    const records = [
      record(B, "b1", {
        email: "one@x.example",
        extraEmails: ["own@x.example", "live@x.example"],
      }),
      record(A, "a1", { email: "own@x.example", oldIds: ["bubble:users:b1"] }),
      record(B, "b2", {
        phone: "+79160000001",
        extraEmails: ["one@x.example"],
      }),
    ];
    const over = {
      accounts: [
        account("u1", { email: "one@x.example" }),
        account("u2", { email: "live@x.example" }),
      ],
      crosswalk: new Map([["bubble:users:b1", "u1"]]),
    };
    expect(extraOf(plan(records, over))).toEqual([
      ["bubble:users:b1", "ds:users:u2", "additional-email", "queued"],
    ]);
    expect(
      extraOf(
        plan(records, { ...over, rejectedPairs: [{ a: "u1", b: "u2" }] }),
      ),
    ).toEqual([]);
  });

  it("#4861: one pair of accounts however many reasons it has; the stronger one names it", () => {
    const name = person("Пробова", "Анна", "Ильинична");
    const p = plan([
      record(B, "b1", { email: "one@x.example", phone: "+79160304050", name }),
      record(B, "b2", {
        email: "two@x.example",
        phone: "+79160304050",
        name: person("Пробова", "Анна", "Львовна"),
        extraEmails: ["one@x.example"],
      }),
    ]);
    const { pairs, repeated } = accountPairs(
      [...p.match.pairs, ...p.additionalEmailPairs],
      [],
      (id) => id,
      () => false,
    );
    expect(pairs.map((x) => x.held)).toEqual(["phone-name-conflict"]);
    expect(repeated).toBe(1);
  });

  it("#4861: a person resolved to two accounts is one plan per account — each gets the fields of its own records, a new record goes to the first; the two are a pair, and the next run says the same", () => {
    const records = [
      record(B, "b1", { email: "a@x.example", birthDate: "1980-01-02" }),
      record(W, "w1", { email: "a@x.example", gender: "female" }),
      record(A, "a1", {
        email: "a@x.example",
        settlement: { text: "Энск", id: "s1" },
      }),
    ];
    const accounts = [
      account("u1", { email: "a@x.example" }),
      account("u2", { email: "b@x.example" }),
    ];
    const crosswalk = new Map([
      ["bubble:users:b1", "u1"],
      ["intake-2024:all_users:a1", "u2"],
    ]);
    const first = plan(records, { accounts, crosswalk });
    expect(
      first.persons.map((p) => [
        p.target,
        p.records.map((r) => r.sourceId),
        p.birthDate,
        p.gender,
        p.settlement?.id ?? null,
      ]),
    ).toEqual([
      [
        { kind: "existing", userId: "u1" },
        ["b1", "w1"],
        "1980-01-02",
        "female",
        null,
      ],
      [{ kind: "existing", userId: "u2" }, ["a1"], null, null, "s1"],
    ]);
    expect(first.accountsApart).toEqual([["u1", "u2"]]);
    expect(first.severalTargets).toBe(1);
    expect(first.sharedTargets).toBe(0);
    crosswalk.set("directual:webuser:w1", "u1");
    const again = plan(records, { accounts, crosswalk });
    expect(again.persons).toEqual(first.persons);
    expect(again.accountsApart).toEqual(first.accountsApart);
  });

  it("#4861: a live account that meets a person moved to another account is only paired with it", () => {
    const p = plan(
      [record(B, "b1", { email: "a@x.example", gender: "male" })],
      {
        accounts: [
          account("u1", { email: "a@x.example", emailVerified: true }),
          account("u2", { email: "b@x.example" }),
        ],
        crosswalk: new Map([["bubble:users:b1", "u2"]]),
      },
    );
    expect(p.persons.map((x) => x.target)).toEqual([
      { kind: "existing", userId: "u2" },
    ]);
    expect(p.accountsApart).toEqual([["u1", "u2"]]);
  });
});
