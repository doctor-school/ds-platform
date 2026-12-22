import { describe, expect, it } from "vitest";

import {
  COMMON_GIVEN_MIN_PEOPLE,
  nameEvidence,
  nameOrder,
  nameShift,
  SURNAME_MIN_RATIO,
} from "../../src/old-platform-migration/cleansing/name-order.js";
import type { FullName } from "../../src/old-platform-migration/cleansing/value-rules.js";
import { planPeople } from "../../src/old-platform-migration/people/people-plan.js";
import { responseEntries } from "../../src/old-platform-migration/people/response-entries.js";
import {
  birthDateCell,
  contactList,
  genderCell,
  ofAgeAt,
  socialCells,
  Tally,
} from "../../src/old-platform-migration/people/source-fields.js";
import {
  buildSourceRecords,
  PeopleRefusal,
  type SourceRecord,
} from "../../src/old-platform-migration/people/source-records.js";
import { listDictionary } from "../../src/old-platform-migration/cleansing/reference-level.js";
import { bubbleId, links, rawPeople } from "./people-fixtures.js";

const name = (surname: string, given: string, patronymic = ""): FullName => ({
  surname,
  given,
  patronymic,
});
/** Every name is another person's. */
const evidenceOf = (names: readonly FullName[]) =>
  nameEvidence(names.map((n, i) => ({ person: `p${i}`, name: n })));
const times = <T>(n: number, v: (i: number) => T) =>
  Array.from({ length: n }, (_, i) => v(i));
const byId = (records: readonly SourceRecord[], id: string) =>
  records.find((r) => r.id === id);

describe("#4490 value rule name-order", () => {
  const common = times(COMMON_GIVEN_MIN_PEOPLE, (i) =>
    name(`Тестов${i}`, "Алёна"),
  );

  it("#4490: a surname that is a common given name beside a rare given name is turned round; the patronymic stays; ё and case do not matter", () => {
    const t = nameOrder(
      name("АЛЕНА", "Пробникова", "Тестовна"),
      evidenceOf(common),
    );
    expect(t).toMatchObject({
      rule: "name-order",
      result: name("Пробникова", "АЛЕНА", "Тестовна"),
    });
  });

  it("#4490: a given-name token that stands as a given name in at most two people is rare; 19 times is contrary evidence and the record stays as written", () => {
    const swapped = name("Алёна", "Пробникова");
    const seen = (n: number) =>
      evidenceOf([
        ...times(25, (i) => name(`Тестов${i}`, "Алёна")),
        ...times(n, () => swapped),
      ]);
    // The ratio of 5 holds at 3 swapped records: 25 ≥ 5 × 3.
    expect(nameOrder(swapped, seen(2)).result).toEqual(
      name("Пробникова", "Алёна"),
    );
    expect(nameOrder(swapped, seen(3)).result).toBe(swapped);
    const correct = name("Давид", "Снежана");
    const review = evidenceOf([
      ...times(25, (i) => name(`Тестов${i}`, "Давид")),
      ...times(18, (i) => name(`Пробова${i}`, "Снежана")),
      correct,
    ]);
    expect(nameOrder(correct, review).result).toBe(correct);
  });

  it("#4490: a given-name token that stands as a surname at least 5 times more often is a surname, however many people typed the same swapped pair; those pairs are no evidence", () => {
    const swapped = name("Алёна", "Пробникова", "Тестовна");
    const seen = (asSurname: number) =>
      evidenceOf([
        ...times(25, (i) => name(`Тестов${i}`, "Алёна")),
        ...times(asSurname, (i) => name("Пробникова", `Имя${i}`)),
        ...times(3, () => swapped),
      ]);
    expect(nameOrder(swapped, seen(3)).result).toEqual(
      name("Пробникова", "Алёна", "Тестовна"),
    );
    // Mostly a given name: the pair is not set aside, and nothing is turned.
    expect(nameOrder(swapped, seen(2)).result).toBe(swapped);
    // Five people carry it as the given name beside a real surname.
    const given = (asSurname: number) =>
      evidenceOf([
        ...times(25, (i) => name(`Тестов${i}`, "Алёна")),
        ...times(asSurname, (i) => name("Пробникова", `Имя${i}`)),
        ...times(5, (i) => name(`Тестов${i}`, "Пробникова")),
      ]);
    expect(nameOrder(swapped, given(SURNAME_MIN_RATIO * 5 - 1)).result).toBe(
      swapped,
    );
    expect(nameOrder(swapped, given(SURNAME_MIN_RATIO * 5)).result).toEqual(
      name("Пробникова", "Алёна", "Тестовна"),
    );
    // The other token must still be a common given name.
    const rare = name("Редкое", "Пробникова");
    expect(nameOrder(rare, seen(40)).result).toBe(rare);
  });

  it("#4858: the swapped records themselves are no evidence against the given name — ten of them against twenty right ones are all turned round", () => {
    const swapped = times(10, (i) => name("Алёна", `Пробникова${i}`));
    const evidence = evidenceOf([...common, ...swapped]);
    for (const s of swapped)
      expect(nameOrder(s, evidence).result).toEqual(name(s.given, "Алёна"));
  });

  it("#4490: weak evidence leaves the name as written — too few people, a token as often a surname, two common given names, an empty part", () => {
    const swapped = name("Алёна", "Пробникова");
    expect(nameOrder(swapped, evidenceOf(common.slice(1))).result).toBe(
      swapped,
    );
    const alsoSurname = [...common, ...times(5, () => name("Алёна", "Тест"))];
    expect(nameOrder(swapped, evidenceOf(alsoSurname)).result).toBe(swapped);
    const two = [
      ...common,
      ...times(COMMON_GIVEN_MIN_PEOPLE, (i) => name(`Пробов${i}`, "Лука")),
    ];
    const tie = name("Алёна", "Лука");
    expect(nameOrder(tie, evidenceOf(two)).result).toBe(tie);
    // «Given Patronymic» with the surname lost: no surname to put in its place.
    const lost = name("Алёна", "Тестовна");
    expect(nameOrder(lost, evidenceOf(common)).result).toBe(lost);
    const single = name("Алёна", "");
    expect(nameOrder(single, evidenceOf(common)).result).toBe(single);
  });
});

describe("#4895 value rule name-shift", () => {
  const evidence = evidenceOf(
    times(COMMON_GIVEN_MIN_PEOPLE, (i) => name(`Тестов${i}`, "Алёна")),
  );
  const shifted = (n: FullName) => nameShift(n, evidence).result;

  it("#4895: a common given name in the surname and a patronymic in the given name go back one field; what stood in the patronymic is the surname", () => {
    expect(shifted(name("Алёна", "Тестовна"))).toEqual(
      name("", "Алёна", "Тестовна"),
    );
    expect(
      nameShift(name("АЛЕНА", "Тестовна", "Пробникова"), evidence),
    ).toEqual({
      rule: "name-shift",
      source: "АЛЕНА | Тестовна | Пробникова",
      result: name("Пробникова", "АЛЕНА", "Тестовна"),
    });
  });

  it("#4895: two patronymics, a surname that is no common given name, and a given name that is no patronymic or more than one stay as written", () => {
    for (const n of [
      name("Алёна", "Тестовна", "Пробовна"),
      name("Пробникова", "Тестовна"),
      name("Алёна", "Пробникова"),
      name("Алёна", "Мария Тестовна"),
      name("", "Алёна", "Тестовна"),
    ])
      expect(shifted(n)).toBe(n);
  });

  it("#4895: a man's patronymic beside a woman's given name is her surname: the two are exchanged, not shifted; the input tells the gender", () => {
    const carried = (patronymics: readonly string[]) =>
      evidenceOf([
        ...times(COMMON_GIVEN_MIN_PEOPLE, (i) => name(`Тестов${i}`, "Алёна")),
        ...patronymics.map((p, i) => name(`Пробов${i}`, "Алёна", p)),
      ]);
    const hers = times(5, () => "Тестовна");
    const both = (n: FullName, evidence: ReturnType<typeof evidenceOf>) =>
      [nameOrder, nameShift].map((rule) => rule(n, evidence).result);
    const typed = name("Алёна", "Пробкович");
    expect(both(typed, carried(hers))[0]).toEqual(name("Пробкович", "Алёна"));
    // Too few say so, or both genders carry the name: not known.
    for (const weak of [hers.slice(1), [...hers, "Тестович", "Пробович"]])
      expect(both(typed, carried(weak))).toEqual([
        typed,
        name("", "Алёна", "Пробкович"),
      ]);
    // Her own patronymic goes back as before.
    expect(both(name("Алёна", "Тестовна"), carried(hers))[1]).toEqual(
      name("", "Алёна", "Тестовна"),
    );
    // With a third part, which is the surname is not known.
    for (const third of ["Пробникова", "Пробовна"]) {
      const n = name("Алёна", "Пробкович", third);
      expect(both(n, carried(hers))).toEqual([n, n]);
    }
  });

  it("#4895: a word with a man's ending that at least 3 people carry as a surname and hardly anybody as a patronymic is the surname; an exchanged record is no such carrier", () => {
    const turned = (word: string, ...others: FullName[]) =>
      nameOrder(
        name("Лука", word),
        evidenceOf([
          ...times(COMMON_GIVEN_MIN_PEOPLE, (i) => name(`Тестов${i}`, "Лука")),
          ...others,
        ]),
      ).result;
    const carriers = (n: number, word = "Пробкович") =>
      times(n, () => name(word, "Фома", "Тестович"));
    const patronymic = name("Тестов", "Фома", "Пробкович");
    const surname = name("Пробкович", "Лука");
    const asWritten = name("Лука", "Пробкович");
    expect(turned("Пробкович", ...carriers(3))).toEqual(surname);
    // Too few carriers say nothing, even with no patronymic against them.
    expect(turned("Пробкович", ...carriers(2))).toEqual(asWritten);
    expect(turned("Пробкович", ...carriers(4), patronymic)).toEqual(asWritten);
    expect(
      turned("Пробкович", ...carriers(SURNAME_MIN_RATIO), patronymic),
    ).toEqual(surname);
    expect(
      turned("Пробкович", ...times(3, () => name("Пробкович", "Фома", "Тест"))),
    ).toEqual(asWritten);
    // A woman's ending is no surname, however many records say so.
    expect(turned("Пробовна", ...carriers(9, "Пробовна"))).toEqual(
      name("Лука", "Пробовна"),
    );
  });

  it("#4895: the rule runs over the whole input and is counted", () => {
    const { records, tally } = buildSourceRecords(
      rawPeople({
        allUsers: [
          ...times(COMMON_GIVEN_MIN_PEOPLE, (i) => ({
            id: `a${i}`,
            surname: `Тестов${i}`,
            name: "Алёна",
          })),
          { id: "b1", surname: "Алёна", name: "Тестовна" },
        ],
      }),
      links(),
    );
    expect(byId(records, "intake-2024:all_users:b1")?.name).toEqual(
      name("", "Алёна", "Тестовна"),
    );
    expect(tally.corrections.get("name-shift")).toBe(1);
  });

  it("#4895: a shifted name with no surname found is matched as written — two records of one person stay one person, with the parts put right", () => {
    const { records } = buildSourceRecords(
      rawPeople({
        allUsers: [
          ...times(COMMON_GIVEN_MIN_PEOPLE, (i) => ({
            id: `a${i}`,
            surname: `Тестов${i}`,
            name: "Алёна",
          })),
          ...["b1", "b2"].map((id) => ({
            id,
            email: `${id}@example.test`,
            phone: "+79000004895",
            surname: "Алёна",
            name: "Тестовна",
          })),
        ],
      }),
      links(),
    );
    const { persons } = planPeople({
      records,
      accounts: [],
      crosswalk: new Map(),
    });
    expect(
      persons
        .filter((p) => p.records[0]!.sourceId.startsWith("b"))
        .map((p) => [p.records.length, p.name]),
    ).toEqual([[2, name("", "Алёна", "Тестовна")]]);
  });
});

describe("#4490 source cells", () => {
  it("#4490: a birth date is a Bubble date, an ISO instant or a bare date; an impossible year or day is unparsed", () => {
    const t = new Tally();
    const bubble = { offsetMinutes: 420 };
    expect(birthDateCell("Jan 5, 1980 4:00 am", bubble, t)).toBe("1980-01-05");
    const iso = (cell: string) => birthDateCell(cell, "directual", t);
    expect(iso("1980-01-05T00:00:00.000Z")).toBe("1980-01-05");
    expect(iso("1980-01-05")).toBe("1980-01-05");
    expect(iso("")).toBeNull();
    expect(t.unparsed.size).toBe(0);
    for (const bad of [
      "+019800-01-05T00:00:00.000Z",
      "-001980-01-05T00:00:00.000Z",
      "0198-01-05",
      "1980-02-30",
      "весной",
    ])
      expect(iso(bad), bad).toBeNull();
    expect(t.unparsed.get("birth-date")).toBe(5);
  });

  it("#4859: a birth instant is the day of the person's own midnight, in any zone, winter and summer, in both bases", () => {
    const t = new Tally();
    for (const [instant, text, day] of [
      // Moscow, winter and summer.
      ["1980-01-04T21:00:00.000Z", "Jan 5, 1980 4:00 am", "1980-01-05"],
      ["1983-07-04T20:00:00.000Z", "Jul 5, 1983 3:00 am", "1983-07-05"],
      // Vladivostok.
      ["1980-01-04T14:00:00.000Z", "Jan 4, 1980 9:00 pm", "1980-01-05"],
      ["1983-07-04T13:00:00.000Z", "Jul 4, 1983 8:00 pm", "1983-07-05"],
      // Kaliningrad.
      ["1995-01-04T22:00:00.000Z", "Jan 5, 1995 5:00 am", "1995-01-05"],
      ["1995-07-04T21:00:00.000Z", "Jul 5, 1995 4:00 am", "1995-07-05"],
      // Kamchatka; the last day of a year.
      ["1979-12-31T12:00:00.000Z", "Dec 31, 1979 7:00 pm", "1980-01-01"],
    ] as const) {
      expect(birthDateCell(instant, "directual", t), instant).toBe(day);
      expect(birthDateCell(text, { offsetMinutes: 420 }, t), text).toBe(day);
    }
  });

  it("#4859: 1970-01-01 is an empty value, not a birth date", () => {
    const t = new Tally();
    for (const v of [
      "1970-01-01",
      "1970-01-01T00:00:00.000Z",
      "1969-12-31T21:00:00.000Z",
    ])
      expect(birthDateCell(v, "directual", t), v).toBeNull();
    expect(birthDateCell("1970-01-02", "directual", t)).toBe("1970-01-02");
    expect(t.unparsed.get("birth-date")).toBe(3);
  });

  it("#4859: of age at the registration — from the 16th birthday, by the Moscow day", () => {
    expect(ofAgeAt("2005-05-10", new Date("2021-05-09T20:59:00Z"))).toBe(false);
    expect(ofAgeAt("2005-05-10", new Date("2021-05-09T21:00:00Z"))).toBe(true);
    expect(ofAgeAt("2023-08-01", new Date("2023-08-13T10:00:00Z"))).toBe(false);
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
      emails: [{ value: "p@x.example", main: false }],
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
            "unique id": bubbleId("b1"),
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
        id: `bubble:users:${bubbleId("b1")}`,
        email: "one@x.example",
        phone: "+79160000102",
        extraEmails: ["two@x.example", "card@x.example"],
        extraPhones: ["+79160000203"],
        name: name("Пробников", "Иван"),
        gender: "male",
        settlement: { text: "Тестоград", id: "set-1" },
        specialtyIds: ["sp-1", "sp-2"],
        unmatchedSpecialties: ["Неизвестная"],
        createdAt: new Date("2023-03-28T08:47:00Z"),
        modifiedAt: new Date("2024-03-28T08:47:00Z"),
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
        bubbleUsers: [{ "unique id": "b1" }],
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
    expect(byId(records, "directual:webuser:w1")).toMatchObject({
      blocked: false,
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

  it("#4490: a WebUser bubble_id is a key only when that Bubble row exists — two rows holding «null» share no key and are counted; isBlocked is kept on the record", () => {
    const { records, tally, blockedRows } = buildSourceRecords(
      rawPeople({
        bubbleUsers: [{ "unique id": "b1" }],
        webUsers: [
          { id: "w1", bubble_id: "null" },
          { id: "w2", bubble_id: "null", isBlocked: "true" },
          { id: "w3", bubble_id: " b1 " },
          { id: "w4", bubble_id: "" },
        ],
      }),
      links(),
    );
    expect(
      records
        .filter((r) => r.entity === "directual:webuser")
        .map((r) => [r.oldIds, r.blocked]),
    ).toEqual([
      [["directual:webuser:w1"], false],
      [["directual:webuser:w2"], true],
      [["directual:webuser:w3", "bubble:users:b1"], false],
      [["directual:webuser:w4"], false],
    ]);
    expect(tally.unparsed.get("bubble-id")).toBe(2);
    expect(blockedRows).toBe(1);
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
        allUsers: [{ id: "a9" }],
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
          ...["x5", "x6", "x7"].map((id) => ({
            id,
            ids: "100",
            all_user_link: "a9",
            emails: '[{"value":"linked@x.example"}]',
          })),
        ],
      }),
      links(),
    );
    expect(byId(records, "intake-2024:loose_users:l1")).toMatchObject({
      email: "new@x.example",
      extraEmails: ["known@x.example"],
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

  it("#4859: the registration date is the earliest of the row's own and its payload's — by all_user_link, else ids of all_users, else ids of loose_users; the epoch and an empty field give none", () => {
    const own = "Thu Jan 25 10:00:00 UTC 2024";
    const x = (id: string, over: Record<string, string>) => ({
      id,
      "@dateCreated": own,
      ...over,
    });
    const at = (day: string) => `${day}T12:00:00.000+03:00`;
    const { records, tally } = buildSourceRecords(
      rawPeople({
        allUsers: ["a1", "a2", "a3", "a4"].map((id) => ({
          id,
          "@dateCreated": own,
        })),
        looseUsers: [{ id: "l1", ids: "100", "@dateCreated_2": own }],
        exchange: [
          x("x1", {
            all_user_link: "a1",
            ids: "a2",
            "body.created_at": at("2022-03-01"),
          }),
          x("x2", { ids: "a1", "body.created_at": at("2021-11-18") }),
          x("x3", { ids: "a3", "body.created_at": at("2025-01-01") }),
          x("x4", {
            ids: "a4",
            "body.created_at": "1970-01-01T03:00:00.000+03:00",
          }),
          x("x5", { ids: "100", "body.created_at": at("2023-05-05") }),
          x("x6", {
            ids: "7",
            emails: '[{"value":"own@x.example"}]',
            "body.created_at": at("2022-02-02"),
          }),
          x("x7", { ids: "a4", "body.created_at": "" }),
        ],
      }),
      links(),
    );
    const intake = new Date("2024-01-25T10:00:00Z");
    expect(records.map((r) => [r.sourceId, r.createdAt])).toEqual([
      ["a1", new Date("2021-11-18T09:00:00Z")],
      ["a2", intake],
      ["a3", intake],
      ["a4", intake],
      ["x6", new Date("2022-02-02T09:00:00Z")],
      ["l1", new Date("2023-05-05T09:00:00Z")],
    ]);
    expect(tally.unparsed.get("payload-date")).toBe(1);
  });

  it("#4859: the dates of Bubble users are read in the zone their ids prove; another zone in one row refuses the run", () => {
    const row = (name: string, over: Record<string, string> = {}) => ({
      "unique id": bubbleId(name),
      "Creation Date": "Mar 28, 2023 3:47 pm",
      "Modified Date": "Mar 28, 2024 3:47 pm",
      ...over,
    });
    const build = (...bubbleUsers: Record<string, string>[]) =>
      buildSourceRecords(rawPeople({ bubbleUsers }), links()).records;
    expect(build(row("b1"))[0]).toMatchObject({
      createdAt: new Date("2023-03-28T08:47:00Z"),
      modifiedAt: new Date("2024-03-28T08:47:00Z"),
    });
    expect(() =>
      build(row("b1"), row("b2", { "Creation Date": "Mar 28, 2023 11:47 am" })),
    ).toThrow(PeopleRefusal);
  });

  it("#4859: a birth date under age at the record's own registration is empty and counted", () => {
    const { records, tally } = buildSourceRecords(
      rawPeople({
        allUsers: ["2023-12-31", "2008-01-26", "2008-01-25"].map(
          (birthday, i) => ({
            id: `a${i}`,
            birthday,
            "@dateCreated": "Thu Jan 25 10:00:00 UTC 2024",
          }),
        ),
      }),
      links(),
    );
    expect(records.map((r) => r.birthDate)).toEqual([null, null, "2008-01-25"]);
    expect(tally.unparsed.get("birth-date-under-age")).toBe(2);
  });

  it("#4490: the primary e-mail is the person's own main address — marked main, else the only one, else fail_mail; several with no main give none, are kept as contacts and counted", () => {
    const list = (...v: [string, boolean?][]) =>
      JSON.stringify(v.map(([value, is_main]) => ({ value, is_main })));
    const loose: [string, string, string][] = [
      ["l1", "", list(["office@x.example"], ["own1@x.example", true])],
      ["l2", "", list(["ONLY@x.example"], ["only@x.example"], ["broken"])],
      ["l3", "f3@x.example", list(["a@x.example"], ["b@x.example"])],
      ["l4", "", list(["a@x.example"], ["b@x.example"])],
      ["l5", "f5@x.example", list(["own5@x.example", true])],
      ["l6", "", list(["a@x.example", true], ["b@x.example", true])],
      ["l7", "", list(["broken", true], ["b@x.example"])],
    ];
    const { records, tally } = buildSourceRecords(
      rawPeople({
        bubbleUsers: [
          {
            "unique id": "p",
            email: "p@x.example",
            add_emails: "office@x.example",
          },
        ],
        allUsers: [
          {
            id: "a1",
            email: "own@x.example",
            add_emails: list(["office@x.example", true]),
          },
          { id: "a2", add_emails: list(["office@x.example", true]) },
        ],
        looseUsers: loose.map(([id, fail_mail]) => ({
          id,
          ids: id,
          fail_mail,
        })),
        exchange: [
          ...loose.map(([id, , emails]) => ({
            id: `x-${id}`,
            ids: id,
            emails,
          })),
          {
            id: "e1",
            ids: "1",
            emails: list(["e1@x.example"], ["e1-own@x.example", true]),
          },
          {
            id: "e2",
            ids: "2",
            emails: list(["e2@x.example"], ["e2-b@x.example"]),
          },
        ],
        response: [
          {
            id: "r1",
            response: JSON.stringify([
              { fullName: "Пробов Лев c@x.example d@x.example" },
              { fullName: "Пробов Лев c@x.example", email: "d@x.example" },
            ]),
          },
        ],
      }),
      links(),
    );
    expect(
      Object.fromEntries(
        records
          .filter((r) => r.system === "intake-2024")
          .map((r) => [
            r.sourceId,
            [r.email, r.invalidEmail, ...r.extraEmails],
          ]),
      ),
    ).toEqual({
      a1: ["own@x.example", false, "office@x.example"],
      a2: ["", false, "office@x.example"],
      l1: ["own1@x.example", false, "office@x.example"],
      l2: ["only@x.example", false],
      l3: ["f3@x.example", false, "a@x.example", "b@x.example"],
      l4: ["", false, "a@x.example", "b@x.example"],
      l5: ["own5@x.example", false, "f5@x.example"],
      l6: ["", false, "a@x.example", "b@x.example"],
      l7: ["", true, "b@x.example"],
      e1: ["e1-own@x.example", false, "e1@x.example"],
      e2: ["", false, "e2@x.example", "e2-b@x.example"],
      "r1#1": ["", false, "c@x.example", "d@x.example"],
      "r1#2": ["d@x.example", false, "c@x.example"],
    });
    // l4, l6, e2, r1#1 — l3 has an address of its own in fail_mail.
    expect(tally.unparsed.get("main-email")).toBe(4);
  });

  it("#4490: two people whose payloads both list a third person's address are not merged", () => {
    const payload = (own: string) =>
      JSON.stringify([
        { value: own, is_main: true },
        { value: "office@x.example" },
      ]);
    const { records } = buildSourceRecords(
      rawPeople({
        bubbleUsers: [
          {
            "unique id": "p",
            email: "p@x.example",
            add_emails: "office@x.example",
          },
        ],
        looseUsers: [
          {
            id: "l1",
            ids: "1",
            fail_mail: "89160000102",
            lastName: "Пробов",
            firstName: "Лев",
          },
          {
            id: "l2",
            ids: "2",
            fail_mail: "89160000203",
            lastName: "Тестова",
            firstName: "Анна",
          },
        ],
        exchange: [
          { id: "x1", ids: "1", emails: payload("own1@x.example") },
          { id: "x2", ids: "2", emails: payload("own2@x.example") },
        ],
      }),
      links(),
    );
    const plan = planPeople({ records, accounts: [], crosswalk: new Map() });
    expect(
      plan.persons.map((p) => [p.records.length, p.target.kind, p.email]),
    ).toEqual([
      [1, "create", "p@x.example"],
      [1, "create", "own1@x.example"],
      [1, "create", "own2@x.example"],
    ]);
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

  it("#4490: name-order counts people, not records — one person swapped in three bases is turned round in all three, one swapped in one base and right in another ends right in both, in any input order", () => {
    const crowd = times(COMMON_GIVEN_MIN_PEOPLE, (i) => ({
      "unique id": `c${i}`,
      lastName: `Тестов${i}`,
      firstName: "Анна",
    }));
    const raw = rawPeople({
      bubbleUsers: [
        ...crowd,
        { "unique id": "s", lastName: "Анна", firstName: "Пробникова" },
        { "unique id": "r", lastName: "Анна", firstName: "Тестова" },
      ],
      webUsers: [
        {
          id: "s",
          bubble_id: "s",
          email: "s@x.example",
          lastName: "Анна",
          firstName: "Пробникова",
        },
        { id: "r", bubble_id: "r", lastName: "Тестова", firstName: "Анна" },
      ],
      // Tied by the e-mail of the WebUser row only.
      allUsers: [
        { id: "s", email: "S@x.example", surname: "Анна", name: "Пробникова" },
      ],
    });
    const { records, tally } = buildSourceRecords(raw, links());
    for (const id of [
      "bubble:users:s",
      "directual:webuser:s",
      "intake-2024:all_users:s",
    ])
      expect(byId(records, id)!.name).toEqual(name("Пробникова", "Анна"));
    for (const id of ["bubble:users:r", "directual:webuser:r"])
      expect(byId(records, id)!.name).toEqual(name("Тестова", "Анна"));
    expect(tally.corrections.get("name-order")).toBe(4);
    const reversed = buildSourceRecords(
      {
        ...raw,
        bubbleUsers: [...raw.bubbleUsers].reverse(),
        webUsers: [...raw.webUsers].reverse(),
      },
      links(),
    );
    expect(reversed.records).toEqual(records);
  });

  it("#4490: one person in many records does not make a given name common, and untied records of three people make a token a given name", () => {
    const tied = times(COMMON_GIVEN_MIN_PEOPLE, (i) => ({
      id: `t${i}`,
      email: "one@x.example",
      surname: "Тестова",
      name: "Анна",
    }));
    const swapped = { id: "s", surname: "Анна", name: "Пробникова" };
    const one = buildSourceRecords(
      rawPeople({ allUsers: [...tied, swapped] }),
      links(),
    );
    expect(one.tally.corrections.get("name-order")).toBeUndefined();
    const three = buildSourceRecords(
      rawPeople({
        allUsers: [
          ...tied.map((r, i) => ({ ...r, email: `p${i}@x.example` })),
          ...["s1", "s2", "s3"].map((id) => ({ ...swapped, id })),
        ],
      }),
      links(),
    );
    expect(three.tally.corrections.get("name-order")).toBeUndefined();
  });

  it("#4490: a payload whose main address is somebody's ADDITIONAL address is a person of its own; naming a primary address of another base it is none", () => {
    const { records, payloadRows } = buildSourceRecords(
      rawPeople({
        allUsers: [
          {
            id: "a1",
            email: "holder@x.example",
            add_emails: "own@x.example",
            name: "Анна",
          },
        ],
        exchange: [
          {
            id: "x1",
            ids: "1",
            emails: '[{"value":"own@x.example","is_main":true}]',
            first_name: "Анна",
            family_name: "Пробникова",
          },
          { id: "x2", ids: "2", emails: '[{"value":"holder@x.example"}]' },
        ],
      }),
      links(),
    );
    expect(payloadRows["known-email"]).toBe(1);
    expect(
      byId(records, "intake-2024:exchange_datawebhookdata:x1")?.email,
    ).toBe("own@x.example");
    const plan = planPeople({ records, accounts: [], crosswalk: new Map() });
    expect(plan.persons.map((p) => p.target.kind)).toEqual([
      "create",
      "create",
    ]);
  });

  it("#4490: a row the source marks deleted gives no name evidence and ties no records", () => {
    const { tally } = buildSourceRecords(
      rawPeople({
        webUsers: times(COMMON_GIVEN_MIN_PEOPLE, (i) => ({
          id: `w${i}`,
          lastName: `Тестов${i}`,
          firstName: "Анна",
          delete: "true",
        })),
        bubbleUsers: [
          { "unique id": "swapped", lastName: "Анна", firstName: "Пробникова" },
        ],
      }),
      links(),
    );
    expect(tally.corrections.get("name-order")).toBeUndefined();
  });

  it("#4490: name-order runs over the whole input and is counted", () => {
    const { records, tally } = buildSourceRecords(
      rawPeople({
        bubbleUsers: [
          ...times(COMMON_GIVEN_MIN_PEOPLE, (i) => ({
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

describe("#4607 workplaces of a source record", () => {
  const known = links({}, {}, [], {
    positions: new Map([
      ["врач", "Врач"],
      ["Врач", "Врач"],
      ["Заведующий", "Заведующий"],
      ["Главный врач, хирург", "Главный врач, хирург"],
      ["Бывшая", null],
    ]),
    positionTitles: listDictionary(["Главный врач, хирург"]),
    medOrganisationTitles: listDictionary(["Больница 1, корпус 2"]),
  });
  const bubble = (work_places: string, positions: string) =>
    buildSourceRecords(
      rawPeople({
        bubbleUsers: [{ "unique id": "b1", work_places, positions }],
      }),
      known,
    ).records[0]!.workplaces;

  it("#4607 §2.1: workplaces and positions pair in source order — fewer, as many and more positions than workplaces", () => {
    expect(bubble("Клиника Альфа , Клиника Бета", "врач")).toEqual([
      { text: "Клиника Альфа", position: "Врач" },
      { text: "Клиника Бета", position: null },
    ]);
    expect(bubble("Клиника Альфа , Клиника Бета", "врач, Заведующий")).toEqual([
      { text: "Клиника Альфа", position: "Врач" },
      { text: "Клиника Бета", position: "Заведующий" },
    ]);
    expect(bubble("Клиника Альфа", "врач, Заведующий")).toEqual([
      { text: "Клиника Альфа", position: "Врач" },
      { text: null, position: "Заведующий" },
    ]);
    expect(bubble("", "врач")).toEqual([{ text: null, position: "Врач" }]);
    expect(bubble("", "")).toEqual([]);
  });

  it("#4607 §2.20: pairing comes before junk is dropped — a junk workplace leaves its position alone, a junk or rejected position is empty", () => {
    expect(bubble("Нет , Клиника Бета", "врач, Заведующий")).toEqual([
      { text: null, position: "Врач" },
      { text: "Клиника Бета", position: "Заведующий" },
    ]);
    expect(bubble("ИП , - , Клиника Бета", "-, Нет, Бывшая")).toEqual([
      { text: "Клиника Бета", position: null },
    ]);
  });

  it("#4607: a list is split as the cleansing step splits it, the title stays as written, a pair repeated in one record is kept once", () => {
    expect(
      bubble(
        "ГБУЗ «Клиника  Альфа» , Больница 1, корпус 2 , гбуз Клиника Альфа",
        "врач, Главный врач, хирург, Врач",
      ),
    ).toEqual([
      { text: "ГБУЗ «Клиника  Альфа»", position: "Врач" },
      { text: "Больница 1, корпус 2", position: "Главный врач, хирург" },
    ]);
    // Another position at the same workplace is another pair.
    expect(
      bubble("Клиника Альфа , Клиника Альфа", "врач, Заведующий"),
    ).toHaveLength(2);
  });

  it("#4860: a workplace title with commas is one workplace beside one position, unless a part of it is an organisation of the book", () => {
    const at = (work_places: string) =>
      buildSourceRecords(
        rawPeople({
          webUsers: [{ id: "w1", work_places }],
          allUsers: [{ id: "a1", work_places_kate: work_places }],
        }),
        { ...known, inMedOrganisationBook: (text) => text.trim() === "Альфа" },
      ).records.map((r) => r.workplaces.map((w) => w.text));
    expect(at("Гамма, филиал 3")).toEqual([
      ["Гамма, филиал 3"],
      ["Гамма, филиал 3"],
    ]);
    expect(at("Гамма, Альфа")).toEqual([
      ["Гамма", "Альфа"],
      ["Гамма", "Альфа"],
    ]);
  });

  it("#4607: a row that adds nothing is dropped — a workplace that also stands with a position, a position another row holds; the first workplace stays first", () => {
    const alpha = { text: "Клиника Альфа", position: "Врач" };
    expect(bubble("Клиника Альфа , Клиника Альфа", "врач")).toEqual([alpha]);
    expect(bubble("Клиника Альфа", "врач, Врач")).toEqual([alpha]);
    // The position-only row comes first.
    expect(bubble("Нет , Клиника Альфа", "врач, врач")).toEqual([alpha]);
    // The row with the position takes the place of the one without.
    expect(
      bubble("Клиника Альфа , Клиника Бета , Клиника Альфа", "Нет, Нет, врач"),
    ).toEqual([alpha, { text: "Клиника Бета", position: null }]);
    // Two workplaces with one position, and one workplace with two, all stay.
    expect(bubble("Клиника Альфа , Клиника Бета", "врач, врач")).toEqual([
      alpha,
      { text: "Клиника Бета", position: "Врач" },
    ]);
    expect(
      bubble(
        "Клиника Альфа , Клиника Альфа , Клиника Альфа",
        "врач, Нет, Заведующий",
      ),
    ).toEqual([alpha, { text: "Клиника Альфа", position: "Заведующий" }]);
    // An undecided position is one: it still holds the list back.
    expect(bubble("Клиника Альфа , Клиника Альфа", "Нет, Тестолог")).toEqual([
      { text: "Клиника Альфа", position: null, undecided: true },
    ]);
  });

  it("#4895: titles that differ by a space inside are one workplace of the person; the first spelling stays", () => {
    expect(
      bubble("Клиника Альфа Бета , Клиника АльфаБета", "врач, врач"),
    ).toEqual([{ text: "Клиника Альфа Бета", position: "Врач" }]);
  });

  it("#4895: of two such spellings the one the organisation book holds stays, with the position of the other", () => {
    expect(
      buildSourceRecords(
        rawPeople({
          bubbleUsers: [
            {
              "unique id": "b1",
              work_places: "Клиника Альфа Бета , Клиника АльфаБета",
              positions: "врач",
            },
          ],
        }),
        {
          ...known,
          inMedOrganisationBook: (text) => text.trim() === "Клиника АльфаБета",
        },
      ).records[0]!.workplaces,
    ).toEqual([{ text: "Клиника АльфаБета", position: "Врач" }]);
  });

  it("#4607: an empty item of a positions cell keeps its place, in Bubble and in all_users; a comma inside a known title is no item", () => {
    const expected = [
      { text: "Клиника Альфа", position: null },
      { text: "Клиника Бета", position: "Главный врач, хирург" },
    ];
    const cells = {
      work_places: "Клиника Альфа , Клиника Бета",
      positions: ", Главный врач, хирург",
    };
    expect(bubble(cells.work_places, cells.positions)).toEqual(expected);
    const { records } = buildSourceRecords(
      rawPeople({ allUsers: [{ id: "a1", ...cells }] }),
      known,
    );
    expect(records[0]!.workplaces).toEqual(expected);
    expect(bubble("Клиника Альфа", "врач, ,")).toEqual([
      { text: "Клиника Альфа", position: "Врач" },
    ]);
  });

  it("#4607: a real position the crosswalk does not hold is marked undecided", () => {
    expect(bubble("Клиника Альфа", "Тестолог")).toEqual([
      { text: "Клиника Альфа", position: null, undecided: true },
    ]);
  });

  it("#4607: WebUser positions are ids, a lost id keeps its place in the order; all_users reads work_places_kate only where work_places is empty", () => {
    const { records, tally } = buildSourceRecords(
      rawPeople({
        webUsers: [
          {
            id: "w1",
            work_places: "Клиника Альфа , Клиника Бета",
            positions: "gone,p1",
          },
        ],
        positions: [{ id: "p1", title: "врач" }],
        allUsers: [
          { id: "a1", work_places: " ", work_places_kate: "Клиника Гамма" },
          {
            id: "a2",
            work_places: "Клиника Альфа",
            work_places_kate: "Клиника Гамма",
            positions: "врач",
          },
        ],
      }),
      known,
    );
    expect(byId(records, "directual:webuser:w1")!.workplaces).toEqual([
      { text: "Клиника Альфа", position: null },
      { text: "Клиника Бета", position: "Врач" },
    ]);
    expect(tally.unparsed.get("position-id")).toBe(1);
    expect(byId(records, "intake-2024:all_users:a1")!.workplaces).toEqual([
      { text: "Клиника Гамма", position: null },
    ]);
    expect(byId(records, "intake-2024:all_users:a2")!.workplaces).toEqual([
      { text: "Клиника Альфа", position: "Врач" },
    ]);
  });
});

describe("#4608 association marks of a source record", () => {
  const known = links({}, {}, [], {
    associationTitles: listDictionary(["Общество Альфа, Бета и Гамма"]),
  });

  it("#4608 §2.4: Bubble and all_users hold titles — a known title with a comma is one mark, junk is none, titles of one key are one mark and the first spelling stays", () => {
    const associations =
      "РОО «Общество  Дельта», 12, общество дельта, Общество Альфа, Бета и Гамма, ";
    const { records } = buildSourceRecords(
      rawPeople({
        bubbleUsers: [
          { "unique id": "b1", associations },
          { "unique id": "b2", associations: "12, -" },
          { "unique id": "b3" },
        ],
        allUsers: [{ id: "a1", associations }],
      }),
      known,
    );
    const marks = ["РОО «Общество  Дельта»", "Общество Альфа, Бета и Гамма"];
    expect(byId(records, "bubble:users:b1")!.associations).toEqual(marks);
    expect(byId(records, "intake-2024:all_users:a1")!.associations).toEqual(
      marks,
    );
    expect(byId(records, "bubble:users:b2")!.associations).toEqual([]);
    expect(byId(records, "bubble:users:b3")!.associations).toEqual([]);
  });

  it("#4608 §2.4: WebUser holds ids — titles in source order, an empty title is skipped, a lost id is counted", () => {
    const { records, tally } = buildSourceRecords(
      rawPeople({
        webUsers: [{ id: "w1", associations: "s2,s3,gone,s1" }],
        associations: [
          { id: "s1", title: "Общество Альфа, Бета и Гамма" },
          { id: "s2", title: "Общество Дельта" },
          { id: "s3", title: "" },
        ],
      }),
      known,
    );
    expect(records[0]!.associations).toEqual([
      "Общество Дельта",
      "Общество Альфа, Бета и Гамма",
    ]);
    expect(tally.unparsed.get("association-id")).toBe(1);
  });
});
