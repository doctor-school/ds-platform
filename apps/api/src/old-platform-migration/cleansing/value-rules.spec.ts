import { describe, expect, it } from "vitest";

import {
  bubbleExport,
  parseBubbleDate,
  parsePayloadDate,
} from "./source-dates.js";
import {
  SERVICE_JUNK,
  caseFold,
  cleanseText,
  comparisonKey,
  email,
  fullName,
  fullNameFields,
  isPlaceholderPhone,
  lookAlikes,
  phone,
  quotesDashes,
  serviceJunk,
  sourceDate,
  whitespace,
  yoFold,
  nameJunk,
} from "./value-rules.js";

/**
 * #4604 ADR-0016 design §2.20 — the value level of the cleansing step. Every
 * rule is pure and returns its trace: source value, rule id, result. Every
 * value here is synthetic.
 */
describe("#4604 cleansing — value rules", () => {
  it("#4604 whitespace: trims, collapses runs, turns NBSP / tabs / newlines into one space and drops zero-width characters", () => {
    expect(whitespace("  Новая\u00a0\u00a0 Ладога\t\n")).toEqual({
      rule: "whitespace",
      source: "  Новая\u00a0\u00a0 Ладога\t\n",
      result: "Новая Ладога",
    });
    expect(whitespace("Пе\u200bрмь").result).toBe("Пермь");
    expect(whitespace("Пермь").result).toBe("Пермь");
  });

  it("#4604 quotes-dashes: every double-quote kind becomes \", every single-quote kind ', every dash kind -", () => {
    expect(quotesDashes("«Клиника» „Здоровье“ — 1 – 2 − 3").result).toBe(
      '"Клиника" "Здоровье" - 1 - 2 - 3',
    );
    expect(quotesDashes("О’Нил").result).toBe("О'Нил");
    expect(quotesDashes("без изменений").result).toBe("без изменений");
  });

  it("#4604 look-alike: Latin look-alikes in a Cyrillic word become Cyrillic, Cyrillic look-alikes in a Latin word become Latin; a mixed word with no look-alike reading stays", () => {
    // «Мoсква» with a Latin o; «Kaзань» with a Latin K.
    expect(lookAlikes("Мoсква").result).toBe("Москва");
    expect(lookAlikes("Kaзань").result).toBe("Казань");
    // «Mоscow» with a Cyrillic о.
    expect(lookAlikes("Mоscow").result).toBe("Moscow");
    // A pure word of either script is untouched.
    expect(lookAlikes("Москва Moscow").result).toBe("Москва Moscow");
    // «Жz»: z has no Cyrillic look-alike and Ж no Latin one — no reading.
    expect(lookAlikes("Жz").result).toBe("Жz");
  });

  it("#4604 case and yo: the comparison key is lower-cased with ё folded to е; the display value keeps both", () => {
    expect(caseFold("КОРОЛЁВ").result).toBe("королёв");
    expect(yoFold("королёв").result).toBe("королев");
    expect(yoFold("ЁЛКИ").result).toBe("ЕЛКИ");
    const key = comparisonKey("Королёв");
    expect(key.value).toBe("королев");
    expect(key.traces.map((t) => t.rule)).toEqual(["case", "yo"]);
  });

  it("#4604 service-junk: every value of the junk list and a value with no letter or digit become empty with the reason; a real value stays", () => {
    for (const junk of SERVICE_JUNK) {
      const t = serviceJunk(junk.toUpperCase());
      expect(t.result, junk).toBe("");
      expect(t.reason).toBe("service-junk");
    }
    expect(SERVICE_JUNK).toEqual(
      expect.arrayContaining(["null", "-", "—", "нет", "test", "0"]),
    );
    expect(serviceJunk("...").result).toBe("");
    expect(serviceJunk("Нетешино").result).toBe("Нетешино");
    expect(serviceJunk("10").result).toBe("10");
  });

  it("#4604 cleanseText: runs whitespace → quotes-dashes → look-alike → service-junk and keeps every trace", () => {
    const r = cleanseText("  «Мoсква» ");
    expect(r.value).toBe('"Москва"');
    expect(r.traces.map((t) => t.rule)).toEqual([
      "whitespace",
      "quotes-dashes",
      "look-alike",
      "service-junk",
    ]);
    expect(cleanseText(" — ").value).toBe("");
  });

  it("#4604 email: trimmed and lower-cased; empty and invalid addresses become empty with the reason", () => {
    expect(email("  Person.One@Example.TEST ")).toEqual({
      rule: "email",
      source: "  Person.One@Example.TEST ",
      result: "person.one@example.test",
    });
    expect(email("   ")).toMatchObject({ result: "", reason: "empty" });
    expect(email("not-an-address")).toMatchObject({
      result: "",
      reason: "invalid",
    });
  });

  it("#4604 phone: RU numbers in every common shape become +7XXXXXXXXXX", () => {
    for (const v of [
      "8 (912) 345-67-89",
      "+7 912 345 67 89",
      "79123456789",
      "9123456789",
      "8-912-345-67-89",
      "007 912 345 67 89",
    ])
      expect(phone(v).result, v).toBe("+79123456789");
  });

  it("#4604 phone: an explicit foreign number keeps its country; unparseable values become empty with the reason", () => {
    expect(phone("+375 29 123-45-67").result).toBe("+375291234567");
    for (const v of [
      "12345",
      "+7 912 345",
      "8 912 345 67 89 00",
      "телефон",
      "+0 123 456 789",
      "+1234567890123456",
    ]) {
      const t = phone(v);
      expect(t.result, v).toBe("");
      expect(t.reason, v).toBe("unparseable");
    }
    expect(phone(" ")).toMatchObject({ result: "", reason: "empty" });
  });

  it("#4861 phone: a Russian number behind a `+` with no country code is one +7 number, where no country can have it", () => {
    for (const [v, e164] of [
      ["+8 912 345-67-89", "+79123456789"],
      ["+8 342 345-67-89", "+73423456789"],
      ["+8 841 245-67-89", "+78412456789"],
      ["+912 345 67 89", "+79123456789"],
      ["+999 345 67 89", "+79993456789"],
    ])
      expect(phone(v!).result, v).toBe(e164);
    // A country has the code, or the length proves nothing: as written.
    for (const v of [
      "+84951234567",
      "+81312345678",
      "+82212345678",
      "+86123456789",
      "+88012345678",
      "+88122345678",
      "+88622345678",
      "+85212345678",
      "+80012345678",
      "+87012345678",
      "+919123456789",
      "+9601234567",
      "+9611234567",
      "+9771234567",
      "+9512345678",
      "+8912345678",
    ])
      expect(phone(v).result, v).toBe(v);
  });

  it("#4861 phone: twelve digits that open with a neighbouring country's code are an international number without its `+`", () => {
    for (const code of ["375", "380", "381", "995", "996", "998"])
      expect(phone(`${code} 29 123-45-67`).result, code).toBe(
        `+${code}291234567`,
      );
    for (const v of ["374291234567", "999291234567", "37529123456"])
      expect(phone(v).result, v).toBe("");
  });

  it("#4604 phone: a placeholder number keeps its E.164 value (it may be one person's real number) and is recognised by isPlaceholderPhone", () => {
    for (const [v, e164] of [
      // ≤ 2 distinct digits in the significant (last ten) digits
      ["+7 999 999-99-99", "+79999999999"],
      ["8 (900) 900-90-09", "+79009009009"],
      ["+7 (988) 888-88-88", "+79888888888"],
      // a block of ≤ 3 digits repeated
      ["+7 912 912 91 29", "+79129129129"],
      // a consecutive ascending / descending run
      ["+7 901 234-56-78", "+79012345678"],
      ["9876543210", "+79876543210"],
      // a foreign placeholder: the last ten digits are one digit
      ["+380 000 000 000", "+380000000000"],
    ] as const) {
      const t = phone(v);
      expect(t.result, v).toBe(e164);
      expect(t.reason, v).toBeUndefined();
      expect(isPlaceholderPhone(e164.slice(1)), v).toBe(true);
    }
    for (const v of ["79123456789", "79000004604", "375291234567"])
      expect(isPlaceholderPhone(v), v).toBe(false);
  });

  it("#4604 full-name: one string — surname given patronymic, given patronymic surname, surname given; case restored per hyphenated part", () => {
    expect(fullName("иванова-петрова АННА сергеевна").result).toEqual({
      surname: "Иванова-Петрова",
      given: "Анна",
      patronymic: "Сергеевна",
    });
    expect(fullName("Анна Сергеевна Иванова").result).toEqual({
      surname: "Иванова",
      given: "Анна",
      patronymic: "Сергеевна",
    });
    expect(fullName("Иванов Пётр").result).toEqual({
      surname: "Иванов",
      given: "Пётр",
      patronymic: "",
    });
    expect(fullName("Пётр Ильич").result).toEqual({
      surname: "",
      given: "Пётр",
      patronymic: "Ильич",
    });
    expect(fullName("Мамедов Эльчин Гусейн оглы").result).toEqual({
      surname: "Мамедов",
      given: "Эльчин",
      patronymic: "Гусейн оглы",
    });
  });

  it("#4604 full-name: an empty, junk or over-long string is not parsed and carries the reason", () => {
    expect(fullName("  ")).toMatchObject({ result: null, reason: "empty" });
    expect(fullName("test")).toMatchObject({ result: null, reason: "empty" });
    expect(fullName("Один Два Три Четыре Пять")).toMatchObject({
      result: null,
      reason: "unparsed",
    });
  });

  it("#4604 full-name: split fields are cleansed, and a given-name field carrying the patronymic is split", () => {
    expect(
      fullNameFields({
        surname: " ИВАНОВ ",
        given: "пётр ильич",
        patronymic: "",
      }).result,
    ).toEqual({ surname: "Иванов", given: "Пётр", patronymic: "Ильич" });
    expect(
      fullNameFields({ surname: "МакДональд", given: "Анна", patronymic: "-" })
        .result,
    ).toEqual({ surname: "МакДональд", given: "Анна", patronymic: "" });
  });

  it("#4604 source-date: Bubble and Directual system dates are read in their own formats; anything else is no date with the reason", () => {
    const seven = { offsetMinutes: 420 };
    expect(sourceDate(seven, "Aug 13, 2023 3:05 pm").result).toEqual(
      new Date("2023-08-13T08:05:00.000Z"),
    );
    expect(
      sourceDate("directual", "Sun Aug 13 15:05:00 UTC 2023").result,
    ).toEqual(new Date("2023-08-13T15:05:00.000Z"));
    for (const [source, value] of [
      [seven, "2023-08-13"],
      [{ offsetMinutes: null }, "Aug 13, 2023 3:05 pm"],
    ] as const)
      expect(sourceDate(source, value)).toMatchObject({
        result: null,
        reason: "unparseable",
      });
  });
});

class Refused extends Error {}

describe("#4859 the zone of a Bubble export", () => {
  /** «Aug 13, 2023 3:05 pm» at +07. */
  const INSTANT = Date.parse("2023-08-13T08:05:41.123Z");
  const row = (text: string, at = INSTANT, id = `${at}x1`) => ({
    "unique id": id,
    "Creation Date": text,
  });
  const zone = (...rows: Record<string, string>[]) =>
    bubbleExport("raw_bubble.users", rows, Refused);

  it("#4859: the Creation Date text against the instant in the id gives the zone, whatever it is; a minute between the two is no other zone", () => {
    const plus7 = zone(
      row("Aug 13, 2023 3:05 pm"),
      row("Aug 13, 2023 3:06 pm"),
      row("Aug 13, 2023 3:04 pm"),
      { "unique id": "no date" },
    );
    expect(plus7).toEqual({ offsetMinutes: 420, otherOffsetRows: 0 });
    expect(parseBubbleDate("Aug 13, 2023 3:05 pm", plus7)).toEqual(
      new Date("2023-08-13T08:05:00.000Z"),
    );
    expect(zone(row("Aug 13, 2023 8:05 am"))).toMatchObject({
      offsetMinutes: 0,
    });
    expect(zone(row("Aug 13, 2023 3:05 am"))).toMatchObject({
      offsetMinutes: -300,
    });
    expect(zone(row("Aug 13, 2023 1:35 pm"))).toMatchObject({
      offsetMinutes: 330,
    });
  });

  it("#4859: rows of two zones, an id with no instant or an unreadable date refuse the run with counts only; an export with no dated row has no zone", () => {
    expect(() =>
      zone(row("Aug 13, 2023 3:05 pm"), row("Aug 13, 2023 11:05 am")),
    ).toThrow(/420 min on 1 row\(s\), 180 min on 1 row\(s\)/);
    for (const bad of [
      row("Aug 13, 2023 3:05 pm", INSTANT, "secret"),
      row("2023-08-13 secret"),
    ]) {
      expect(() => zone(row("Aug 13, 2023 3:05 pm"), bad)).toThrow(Refused);
      expect(() => zone(bad)).toThrow(/no offset; 1 dated row/);
      expect(() => zone(bad)).not.toThrow(/secret/);
    }
    expect(zone()).toMatchObject({ offsetMinutes: null });
    expect(zone({ "unique id": "b1" })).toMatchObject({ offsetMinutes: null });
  });

  describe("#4613 ids made on the sender's device", () => {
    const TEXT = "Aug 13, 2023 3:05 pm";
    const HOUR = 60 * 60_000;
    /** `ok` rows at +420 min, then one row per clock error of a device. */
    const table = (ok: number, ...errors: number[]) => [
      ...Array.from({ length: ok }, () => row(TEXT)),
      ...errors.map((e) => row(TEXT, INSTANT + e)),
    ];
    const deviceZone = (rows: Record<string, string>[]) =>
      bubbleExport("raw_bubble.support_questions", rows, Refused, {
        idsFromDevice: true,
      });
    const FAST = HOUR / 4;
    const SLOW = -120 * HOUR;

    it("#4613: the zone at least 95% of 20 or more dated rows give is the zone, and the other rows are counted", () => {
      expect(deviceZone(table(121, FAST, FAST, FAST, SLOW))).toEqual({
        offsetMinutes: 420,
        otherOffsetRows: 4,
      });
      expect(deviceZone(table(19, SLOW))).toMatchObject({ otherOffsetRows: 1 });
      expect(deviceZone(table(3))).toEqual({
        offsetMinutes: 420,
        otherOffsetRows: 0,
      });
    });

    it("#4613: below 95%, a deviation among fewer than 20 dated rows and a dated row that cannot be read refuse the run", () => {
      expect(() => deviceZone(table(37, FAST, SLOW))).toThrow(
        /420 min on 37 row\(s\), 405 min on 1 row\(s\), 7620 min on 1 row\(s\)/,
      );
      expect(() =>
        deviceZone([...table(18, FAST), { "unique id": "no date" }]),
      ).toThrow(Refused);
      for (const bad of [
        row(TEXT, INSTANT, "secret"),
        row("2023-08-13 secret"),
      ])
        expect(() => deviceZone([...table(121), bad])).toThrow(/; 1 dated row/);
    });

    it("#4613: without the option one deviating row refuses the run", () => {
      expect(() => zone(...table(124, FAST))).toThrow(Refused);
    });
  });

  it("#4859: a payload date is an ISO instant with its offset; the epoch is no date", () => {
    expect(parsePayloadDate("2021-11-18T13:00:00.000+03:00")).toEqual(
      new Date("2021-11-18T10:00:00.000Z"),
    );
    expect(parsePayloadDate("1970-01-01T03:00:00.000+03:00")).toBeNull();
    expect(parsePayloadDate("2021-11-18")).toBeNull();
  });
});

describe("#4854 value rule name-junk", () => {
  it("#4854: the old platform's placeholder, a field label and a value with no letter are no name part", () => {
    for (const part of ["surname", "given", "patronymic"] as const)
      for (const v of [
        "No_name",
        "NO_LASTNAME",
        "Имя",
        "Фамилия",
        "Name",
        "Пользователь",
        "12345",
        "8 916",
      ])
        expect(nameJunk(v, part)).toEqual({
          rule: "name-junk",
          source: v,
          result: "",
          reason: "name-junk",
        });
  });

  it("#4854: an e-mail address or a URL is no name part, alone or beside a word", () => {
    for (const part of ["surname", "given", "patronymic"] as const)
      for (const v of [
        "Test@X.example",
        "Анна test@x.example",
        "https://x.example/a",
        "www.x.example",
        "probe.ru",
        "probe.com/a",
      ])
        expect(nameJunk(v, part).result).toBe("");
    for (const v of ["И.О.", "Dr.Probe", "А.Comova"])
      expect(nameJunk(v, "given").result).toBe(v);
  });

  it("#4854: «Врач» and «Доктор» are no given name as the whole value only; a surname, a longer value and an initial stay", () => {
    expect(nameJunk("Врач", "given").result).toBe("");
    expect(nameJunk("доктор", "given").result).toBe("");
    for (const [v, part] of [
      ["Доктор", "surname"],
      ["Анна Врач", "given"],
      ["Врачева", "surname"],
      ["Именова", "surname"],
      ["И", "given"],
      ["И.", "given"],
    ] as const)
      expect(nameJunk(v, part).result).toBe(v);
  });
});
