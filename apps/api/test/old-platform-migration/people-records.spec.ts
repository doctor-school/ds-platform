import { describe, expect, it } from "vitest";

import {
  COMMON_GIVEN_MIN_RECORDS,
  nameEvidence,
  nameOrder,
} from "../../src/old-platform-migration/cleansing/name-order.js";
import type { FullName } from "../../src/old-platform-migration/cleansing/value-rules.js";
import { responseEntries } from "../../src/old-platform-migration/people/response-entries.js";
import {
  birthDateCell,
  contactList,
  genderCell,
  socialCells,
  Tally,
} from "../../src/old-platform-migration/people/source-fields.js";
import {
  buildSourceRecords,
  PeopleRefusal,
  type SourceRecord,
} from "../../src/old-platform-migration/people/source-records.js";
import { links, rawPeople } from "./people-fixtures.js";

const name = (surname: string, given: string, patronymic = ""): FullName => ({
  surname,
  given,
  patronymic,
});
const times = <T>(n: number, v: (i: number) => T) =>
  Array.from({ length: n }, (_, i) => v(i));
const byId = (records: readonly SourceRecord[], id: string) =>
  records.find((r) => r.id === id);

describe("#4490 value rule name-order", () => {
  const common = times(COMMON_GIVEN_MIN_RECORDS, (i) =>
    name(`Тестов${i}`, "Алёна"),
  );

  it("#4490: a surname that is a common given name beside a rare given name is turned round; the patronymic stays; ё and case do not matter", () => {
    const t = nameOrder(
      name("АЛЕНА", "Пробникова", "Тестовна"),
      nameEvidence(common),
    );
    expect(t).toMatchObject({
      rule: "name-order",
      result: name("Пробникова", "АЛЕНА", "Тестовна"),
    });
  });

  it("#4490: weak evidence leaves the name as written — too few records, a token as often a surname, two common given names, an empty part", () => {
    const swapped = name("Алёна", "Пробникова");
    expect(nameOrder(swapped, nameEvidence(common.slice(1))).result).toBe(
      swapped,
    );
    const alsoSurname = [...common, ...times(5, () => name("Алёна", "Тест"))];
    expect(nameOrder(swapped, nameEvidence(alsoSurname)).result).toBe(swapped);
    const two = [
      ...common,
      ...times(COMMON_GIVEN_MIN_RECORDS, (i) => name(`Пробов${i}`, "Лука")),
    ];
    const tie = name("Алёна", "Лука");
    expect(nameOrder(tie, nameEvidence(two)).result).toBe(tie);
    const single = name("Алёна", "");
    expect(nameOrder(single, nameEvidence(common)).result).toBe(single);
  });
});

describe("#4490 source cells", () => {
  it("#4490: a birth date is the Moscow calendar day of a Bubble date or an ISO instant, a bare date as is; an impossible year or day is unparsed", () => {
    const t = new Tally();
    expect(birthDateCell("Jan 4, 1980 9:00 pm", t)).toBe("1980-01-05");
    expect(birthDateCell("1980-01-04T21:00:00.000Z", t)).toBe("1980-01-05");
    expect(birthDateCell("1980-01-05T00:00:00.000Z", t)).toBe("1980-01-05");
    expect(birthDateCell("1980-01-05", t)).toBe("1980-01-05");
    expect(birthDateCell("", t)).toBeNull();
    expect(t.unparsed.size).toBe(0);
    for (const bad of [
      "+019800-01-05T00:00:00.000Z",
      "-001980-01-05T00:00:00.000Z",
      "0198-01-05",
      "1980-02-30",
      "весной",
    ])
      expect(birthDateCell(bad, t), bad).toBeNull();
    expect(t.unparsed.get("birth-date")).toBe(5);
  });

  it("#4490: both spellings of a gender map to the enum, anything else is unset and counted", () => {
    const t = new Tally();
    expect(["Женщина", "female"].map((v) => genderCell(v, t))).toEqual([
      "female",
      "female",
    ]);
    expect(["Мужчина", "male"].map((v) => genderCell(v, t))).toEqual([
      "male",
      "male",
    ]);
    expect(genderCell("constructor", t)).toBeNull();
    expect(t.unparsed.get("gender")).toBe(1);
  });

  it("#4490: social links — a URL stays, a Telegram @handle and an Instagram handle become URLs, anything else is unset", () => {
    const t = new Tally();
    const none = { telegram: "", instagram: "", youtube: "", website: "" };
    expect(
      socialCells(
        {
          telegram: "@synthetic_doc",
          instagram: "synthetic.doc",
          youtube: "https://video.example/c/1",
          website: "javascript:alert(1)",
        },
        t,
      ),
    ).toEqual({
      telegram: "https://t.me/synthetic_doc",
      instagram: "https://www.instagram.com/synthetic.doc",
      youtube: "https://video.example/c/1",
    });
    expect(socialCells({ ...none, telegram: "bare words" }, t)).toEqual({});
    expect(Object.fromEntries(t.unparsed)).toEqual({
      "social-telegram": 1,
      "social-website": 1,
    });
  });

  it("#4490: a contact list is read from `{}`, the JSON list with the main entry first, and a comma list", () => {
    expect(contactList("{}")).toEqual([]);
    expect(
      contactList(
        '[{"title":"","value":"b@x.example","is_main":null},{"title":"primary","value":"a@x.example","is_main":true}]',
      ),
    ).toEqual(["a@x.example", "b@x.example"]);
    expect(contactList("a@x.example , b@x.example")).toEqual([
      "a@x.example",
      "b@x.example",
    ]);
  });

  it("#4490: a response entry — the e-mail inside the full name is taken out of it; a test marker is a word of its own", () => {
    const [a, b, c] = responseEntries(
      JSON.stringify([
        {
          fullName: "Пробников Тест-Иван Ильич p@x.example",
          phone: "89160000102",
        },
        { last_name: "Testova", name: "Анна", email: "q@x.example" },
        { lastName: "Пробов", firstName: "test1" },
      ]),
    )!;
    expect(a).toMatchObject({
      name: { surname: "Пробников", patronymic: "Ильич" },
      emails: ["p@x.example"],
      phones: ["89160000102"],
    });
    expect(b).toMatchObject({
      name: { surname: "Testova", given: "Анна" },
      test: false,
    });
    expect(c!.test).toBe(true);
    expect(responseEntries("not a list")).toBeNull();
    expect(responseEntries('{"a":1}')).toBeNull();
  });
});

describe("#4490 source records", () => {
  it("#4490: a Bubble user — cleansed fields, additional contacts with the supplier card's, the settlement text with its own link, linked specialties in order", () => {
    const { records, tally, supplierCardsUnresolved } = buildSourceRecords(
      rawPeople({
        bubbleUsers: [
          {
            "unique id": "b1",
            email: " One@X.example ",
            phone: "8 916 000-01-02",
            add_emails: "two@x.example, broken",
            add_phones: "",
            lastName: " пробников",
            firstName: "Иван",
            middleName: "",
            gender: "Мужчина",
            city: "Тестоград",
            city_text: "Другой",
            specialties: "Тестология, пробная, Пробология, Неизвестная",
            "Creation Date": "Mar 28, 2023 3:47 pm",
            "Modified Date": "Mar 28, 2024 3:47 pm",
          },
        ],
        speakers: [{ "unique id": "s1", user: "one@x.example" }],
        supplierCards: [
          { supplier: "s1", email: "card@x.example", phone: "89160000203" },
          { supplier: "", email: "lost@x.example", phone: "" },
        ],
      }),
      links(
        { Тестоград: "set-1", Другой: "set-2" },
        { "Тестология, пробная": "sp-1", Пробология: "sp-2" },
        ["Тестология, пробная"],
      ),
    );
    expect(records).toEqual([
      expect.objectContaining({
        id: "bubble:users:b1",
        email: "one@x.example",
        phone: "+79160000102",
        extraEmails: ["two@x.example", "card@x.example"],
        extraPhones: ["+79160000203"],
        name: name("Пробников", "Иван"),
        gender: "male",
        settlement: { text: "Тестоград", id: "set-1" },
        specialtyIds: ["sp-1", "sp-2"],
        unmatchedSpecialties: ["Неизвестная"],
        createdAt: new Date("2023-03-28T15:47:00Z"),
        modifiedAt: new Date("2024-03-28T15:47:00Z"),
      }),
    ]);
    expect(supplierCardsUnresolved).toBe(1);
    expect(tally.unparsed.get("additional-email")).toBe(1);
    expect(tally.corrections.get("phone-e164")).toBe(2);
    expect(tally.corrections.get("full-name")).toBe(1);
  });

  it("#4490: a WebUser row resolves its id cells, carries the Bubble id as a key and its dates from the `_2` columns", () => {
    const { records } = buildSourceRecords(
      rawPeople({
        webUsers: [
          {
            id: "w1",
            bubble_id: "b1",
            city: "c1",
            specialties: "t1,t2",
            add_emails: "e1",
            add_phones: "p1",
            delete: "true",
            "@dateCreated_2": "Tue May 28 11:30:21 UTC 2024",
            "@dateChanged_2": "Wed May 29 11:30:21 UTC 2024",
          },
        ],
        cities: [{ id: "c1", fullName: "Тестоград" }],
        specialities: [
          { id: "t1", title: "Тестология" },
          { id: "t2", title: "Пробология" },
        ],
        additionalEmails: [{ id: "e1", email: "extra@x.example" }],
        additionalPhones: [{ id: "p1", phone: "89160000304" }],
      }),
      links({ Тестоград: "set-1" }, { Тестология: "sp-1", Пробология: "sp-2" }),
    );
    expect(records[0]).toMatchObject({
      oldIds: ["directual:webuser:w1", "bubble:users:b1"],
      settlement: { text: "Тестоград", id: "set-1" },
      specialtyIds: ["sp-1", "sp-2"],
      extraEmails: ["extra@x.example"],
      extraPhones: ["+79160000304"],
      createdAt: new Date("2024-05-28T11:30:21Z"),
      modifiedAt: new Date("2024-05-29T11:30:21Z"),
      deleted: true,
    });
  });

  it("#4490: an all_users row carries its unique_id as a Bubble key only when that Bubble row exists", () => {
    const { records } = buildSourceRecords(
      rawPeople({
        bubbleUsers: [{ "unique id": "b1" }],
        allUsers: [
          { id: "a1", unique_id: "b1" },
          { id: "a2", unique_id: "gone" },
        ],
      }),
      links(),
    );
    expect(byId(records, "intake-2024:all_users:a1")!.oldIds).toContain(
      "bubble:users:b1",
    );
    expect(byId(records, "intake-2024:all_users:a2")!.oldIds).toEqual([
      "intake-2024:all_users:a2",
    ]);
  });

  it("#4490: the intake payload — a loose_users row reads its phone from fail_mail and its e-mail from the payload of the same ids; only an unlinked row with unknown addresses is a person of its own", () => {
    const { records, payloadRows, rowsRead } = buildSourceRecords(
      rawPeople({
        newUsers: [{ id: "n1", email: "known@x.example" }],
        looseUsers: [
          {
            id: "l1",
            ids: "100",
            fail_mail: "89160000102",
            lastName: "Пробов",
          },
          { id: "l2", ids: "101", fail_mail: "l2@x.example", phone: "" },
        ],
        exchange: [
          {
            id: "x1",
            ids: "100",
            emails:
              '[{"value":"new@x.example","is_main":true},{"value":"known@x.example"}]',
          },
          { id: "x2", ids: "7", emails: '[{"value":"known@x.example"}]' },
          { id: "x3", ids: "8", emails: "{}" },
          {
            id: "x4",
            ids: "9",
            emails: '[{"value":"own@x.example"}]',
            phones: '["89160000304","89160000405"]',
            family_name: "Пробникова",
            first_name: "Анна",
            sex: "Женщина",
          },
        ],
        exchangeLinked: 3,
      }),
      links(),
    );
    expect(byId(records, "intake-2024:loose_users:l1")).toMatchObject({
      email: "known@x.example",
      extraEmails: ["new@x.example"],
      phone: "+79160000102",
    });
    expect(byId(records, "intake-2024:loose_users:l2")).toMatchObject({
      email: "l2@x.example",
      phone: "",
    });
    expect(
      records
        .filter((r) => r.entity === "intake-2024:exchange_datawebhookdata")
        .map((r) => [r.sourceId, r.email, r.phone, r.extraPhones]),
    ).toEqual([["x4", "own@x.example", "+79160000304", ["+79160000405"]]]);
    expect(payloadRows).toEqual({
      "linked-to-all-users": 3,
      "loose-users-payload": 1,
      "known-email": 1,
      "no-email": 1,
    });
    expect(rowsRead["intake-2024:exchange_datawebhookdata"]).toBe(7);
  });

  it("#4490: response entries are records by position; a cell that is no list, a repeated and an empty source id are refused without a value", () => {
    const entries = JSON.stringify([
      { fullName: "Пробов Иван", email: "a@x.example" },
      { fullName: "Пробова Анна", email: "b@x.example" },
    ]);
    const { records, rowsRead } = buildSourceRecords(
      rawPeople({ response: [{ id: "r1", response: entries }] }),
      links(),
    );
    expect(records.map((r) => r.id)).toEqual([
      "intake-2024:response:r1#1",
      "intake-2024:response:r1#2",
    ]);
    expect(rowsRead["intake-2024:response"]).toBe(2);
    for (const raw of [
      rawPeople({ response: [{ id: "r1", response: "secret value" }] }),
      rawPeople({ newUsers: [{ id: "n" }, { id: "n" }] }),
      rawPeople({ newUsers: [{ id: "" }] }),
    ]) {
      expect(() => buildSourceRecords(raw, links())).toThrow(PeopleRefusal);
      expect(() => buildSourceRecords(raw, links())).not.toThrow(/secret/);
    }
  });

  it("#4490: name-order runs over the whole input and is counted", () => {
    const { records, tally } = buildSourceRecords(
      rawPeople({
        bubbleUsers: [
          ...times(COMMON_GIVEN_MIN_RECORDS, (i) => ({
            "unique id": `c${i}`,
            lastName: `Тестов${i}`,
            firstName: "Анна",
          })),
          { "unique id": "swapped", lastName: "Анна", firstName: "Пробникова" },
        ],
      }),
      links(),
    );
    expect(byId(records, "bubble:users:swapped")!.name).toEqual(
      name("Пробникова", "Анна"),
    );
    expect(tally.corrections.get("name-order")).toBe(1);
  });
});
