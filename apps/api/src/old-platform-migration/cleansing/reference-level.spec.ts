import { normalizeSettlementQuery } from "@ds/schemas";
import { describe, expect, it } from "vitest";

import {
  EXACT_CONFIDENCE,
  NORMALISED_KEY_CONFIDENCE,
  ONLY_CITY_CONFIDENCE,
  SIMILARITY_THRESHOLD,
  decideMedOrganisation,
  decidePosition,
  decideReference,
  decideSettlement,
  domainKey,
  listDictionary,
  pickByRegion,
  planRow,
  positionValue,
  medOrganisationByRegion,
  splitList,
  type CrosswalkFields,
} from "./reference-level.js";

/**
 * #4604 ADR-0016 design §2.20 — the reference level: the normalised key per
 * domain, the match decision against a reference book, the thresholds, and
 * the write plan that never overwrites a reviewer's decision. Every value is
 * synthetic.
 */
const town = (id: string, title: string, regionTitle = "Тестовая область") => ({
  id,
  title,
  regionTitle,
});

describe("#4604 cleansing — reference level", () => {
  it("#4604 list cells: with no dictionary, split on commas outside quotes, items trimmed, empty items dropped", () => {
    expect(splitList("Кардиология, Терапия ,, Педиатрия")).toEqual({
      items: ["Кардиология", "Терапия", "Педиатрия"],
      dictionaryItems: 0,
    });
    expect(splitList('ГБУЗ "ГКБ №1, филиал", «Клиника, 2»').items).toEqual([
      'ГБУЗ "ГКБ №1, филиал"',
      "«Клиника, 2»",
    ]);
    expect(splitList("  ").items).toEqual([]);
    expect(splitList("Клиника, филиал 2", listDictionary([])).items).toEqual([
      "Клиника",
      "филиал 2",
    ]);
  });

  const comma = listDictionary([
    "Клиника, филиал 2",
    "Клиника Тестова, отделение 3, корпус Б",
    "Клиника Тестова, отделение 3",
    "Терапия",
  ]);

  it("#4604 list cells: a cell that is exactly one known comma-bearing title is one value (matched on the value-rule form)", () => {
    expect(splitList("Клиника, филиал 2", comma)).toEqual({
      items: ["Клиника, филиал 2"],
      dictionaryItems: 1,
    });
    expect(splitList("  клиника ,филиал  2 ", comma)).toEqual({
      items: ["клиника ,филиал  2"],
      dictionaryItems: 1,
    });
  });

  it("#4604 list cells: a known comma-bearing title among other items stays whole, the rest is comma-split; the longest title wins", () => {
    expect(splitList("Терапия, Клиника, филиал 2, Педиатрия", comma)).toEqual({
      items: ["Терапия", "Клиника, филиал 2", "Педиатрия"],
      dictionaryItems: 1,
    });
    expect(
      splitList(
        "Клиника Тестова, отделение 3, корпус Б, Клиника Тестова, отделение 3",
        comma,
      ),
    ).toEqual({
      items: [
        "Клиника Тестова, отделение 3, корпус Б",
        "Клиника Тестова, отделение 3",
      ],
      dictionaryItems: 2,
    });
  });

  it("#4604 list cells: a known title is taken only as whole items — never inside a longer item", () => {
    expect(splitList("Клиника, филиал 25, Терапия", comma)).toEqual({
      items: ["Клиника", "филиал 25", "Терапия"],
      dictionaryItems: 0,
    });
    expect(splitList("Новая Клиника, филиал 2", comma)).toEqual({
      items: ["Новая Клиника", "филиал 2"],
      dictionaryItems: 0,
    });
  });

  it("#4604 settlement key: settlement types, «г.» and abbreviations stripped or expanded; folded like settlements.search_title; a region after the comma is a hint", () => {
    expect(domainKey("settlement", " г. Королёв ").key).toBe("королев");
    expect(domainKey("settlement", "г.Москва").key).toBe("москва");
    expect(domainKey("settlement", "Москва г").key).toBe("москва");
    expect(domainKey("settlement", "пос. Новый").key).toBe("новый");
    expect(domainKey("settlement", "СПб").key).toBe("санкт-петербург");
    expect(domainKey("settlement", "Санкт Петербург").key).toBe(
      "санкт-петербург",
    );
    expect(domainKey("settlement", "мск").key).toBe("москва");
    expect(domainKey("settlement", "Ст. Оскол").key).toBe("ст. оскол");
    const hinted = domainKey("settlement", "Кировск, Мурманская обл.");
    expect(hinted.key).toBe("кировск");
    expect(hinted.regionHint).toBe("мурманская обл.");
    expect(domainKey("settlement", "нет").key).toBe("");
  });

  it("#4789 settlement key: abbreviations are read before and after the type word; a village type is never expanded into a city", () => {
    for (const [source, key] of [
      ["С.-Петербург", "санкт-петербург"],
      ["С.Петербург", "санкт-петербург"],
      ["г. С.-Петербург", "санкт-петербург"],
      ["Петербург", "санкт-петербург"],
      ["г. Петербург", "санкт-петербург"],
      ["Н Новгород", "нижний новгород"],
      ["г. Н.Новгород", "нижний новгород"],
      ["В.Новгород", "великий новгород"],
      ["В. Новгород", "великий новгород"],
      ["г. В Новгород", "великий новгород"],
    ] as const)
      expect(domainKey("settlement", source), source).toMatchObject({
        key,
        notCity: false,
      });
    expect(domainKey("settlement", "дер. Петербург")).toMatchObject({
      key: "петербург",
      notCity: true,
    });
  });

  it("#4789 settlement key: spaces around a hyphen or a dash are dropped; a hyphenated title keeps its key", () => {
    for (const source of [
      "Санкт-Петербург",
      "Санкт - Петербург",
      "Санкт- Петербург",
      "Санкт -Петербург",
      "Санкт – Петербург",
      "г. Санкт – Петербург",
      "С. - Петербург",
    ])
      expect(domainKey("settlement", source).key, source).toBe(
        "санкт-петербург",
      );
    for (const title of ["Ростов-на-Дону", "Орехово-Зуево"])
      expect(domainKey("settlement", title).key).toBe(
        normalizeSettlementQuery(title),
      );
  });

  it("#4789 settlement key: a trailing parenthesis is the region hint, like the text after a comma", () => {
    for (const [source, key, regionHint] of [
      [
        "Нижний Новгород (Нижегородская обл.)",
        "нижний новгород",
        "нижегородская обл.",
      ],
      [
        "г. Кировск (Мурманская обл., Россия)",
        "кировск",
        "мурманская обл., россия",
      ],
      [
        "Кировск (Мурманская обл.), Россия",
        "кировск",
        "мурманская обл., россия",
      ],
      ["Кировск, Мурманская обл.", "кировск", "мурманская обл."],
      ["Кировск ()", "кировск", ""],
    ] as const)
      expect(domainKey("settlement", source), source).toMatchObject({
        key,
        regionHint,
      });
  });

  it("#4789 settlement key: the settlement's own name, a street, a house, a postcode and a district are no region hint and no settlement type", () => {
    for (const [source, regionHint] of [
      ["Кировск, Кировск", ""],
      ["Кировск, г. Кировск, Кировск", ""],
      ["Кировск (Кировск)", ""],
      ["Наро Фоминск, Наро Фоминск", ""],
      ["СПб, Санкт-Петербург", ""],
      ["Кировск, ул. Малая Садовая д.10а, 600000", ""],
      ["Кировск, ул Садовая, д 72, кв. 5", ""],
      ["Кировск, Сосновский район", ""],
      ["Кировск, Сосновский р-н, Мурманская обл.", "мурманская обл."],
      ["Кировск (Северо-Западный федеральный округ)", ""],
      ["Зеленогорск, СПб", "санкт-петербург"],
    ] as const)
      expect(domainKey("settlement", source), source).toMatchObject({
        regionHint,
        notCity: false,
      });
    for (const source of ["Кировск, д. Кировск", "Кировск, с. Сосновка"])
      expect(domainKey("settlement", source).notCity, source).toBe(true);
  });

  it("#4604 specialty key: the «врач» prefix and case dropped, ё folded", () => {
    expect(domainKey("specialty", "Врач-Кардиолог").key).toBe("кардиолог");
    expect(domainKey("specialty", "врач  терапевт").key).toBe("терапевт");
    expect(domainKey("specialty", "Акушерство и гинекология").key).toBe(
      "акушерство и гинекология",
    );
  });

  const orgKey = (source: string) => domainKey("med-organisation", source).key;

  it("#4607 med-organisation key: the legal form stays, so a bare word never meets the company of that name", () => {
    expect(orgKey("ООО «Сервье»")).toBe("ооо сервье");
    expect(orgKey("Сервье")).toBe("сервье");
    expect(orgKey("ООО Москва")).not.toBe(orgKey("Москва"));
  });

  it("#4607 med-organisation key: quotes, «№», «им.», punctuation, case, ё and spacing are folded", () => {
    const key = "гбуз гкб 1 им тестова";
    for (const spelling of [
      "ГБУЗ «ГКБ № 1 им. Тёстова»",
      'гбуз "гкб №1 им.Тестова"',
      "ГБУЗ 'ГКБ№1 ИМ.ТЕСТОВА'",
      "ГБУЗ  „ГКБ N 1“, им Тестова",
      "ГБУЗ ГКБ-1 им. Тестова.",
    ])
      expect(orgKey(spelling), spelling).toBe(key);
    expect(orgKey("ГБУЗ ГКБ им. С.П. Тестова")).toBe(
      orgKey("ГБУЗ ГКБ им.С. П.Тестова"),
    );
    // «+» tells two companies apart.
    expect(orgKey("ООО «Здоровье+»")).not.toBe(orgKey("ООО «Здоровье»"));
  });

  it("#4607 med-organisation placeholders are service junk: «Нет», «-», «.», «ИП» alone, empty quotes", () => {
    for (const junk of [
      "Нет",
      "-",
      ".",
      "«»",
      '""',
      "«Нет»",
      "нет.",
      "ИП",
      "«ИП»",
      "ип.",
    ]) {
      const k = domainKey("med-organisation", junk);
      expect(k.key, junk).toBe("");
      expect(
        k.traces.some((t) => t.reason === "service-junk"),
        junk,
      ).toBe(true);
    }
    expect(orgKey("ИП Тестов")).toBe("ип тестов");
    // Another domain keeps its own junk list.
    expect(domainKey("association", "ИП").key).not.toBe("");
  });

  it("#4604 association and position keys: legal forms (association) and punctuation removed", () => {
    expect(domainKey("association", "РОО «Общество тестологов»").key).toBe(
      "общество тестологов",
    );
    expect(domainKey("position", "Зав. отделением").key).toBe("зав отделением");
  });

  it("#4604 every key records the rules that changed it", () => {
    const k = domainKey("settlement", " г. Мoсква ");
    const changed = k.traces
      .filter((t) => t.result !== t.source)
      .map((t) => t.rule);
    expect(changed).toEqual(
      expect.arrayContaining([
        "whitespace",
        "look-alike",
        "case",
        "settlement-forms",
      ]),
    );
  });

  it("#4604 thresholds are named constants: exact 1, normalised key 0.95, similarity settlement 0.6 / specialty 0.4", () => {
    expect(EXACT_CONFIDENCE).toBe(1);
    expect(NORMALISED_KEY_CONFIDENCE).toBe(0.95);
    expect(SIMILARITY_THRESHOLD).toEqual({ settlement: 0.6, specialty: 0.4 });
  });

  it("#4604 one reference row for the key: auto-applied — exact (confidence 1) when the source equals the title, else normalised-key (0.95)", () => {
    expect(
      decideReference("Тестоград", [town("t1", "Тестоград")], null, 0.6),
    ).toEqual({
      targetId: "t1",
      targetValue: null,
      method: "exact",
      confidence: EXACT_CONFIDENCE,
      reviewStatus: "auto-applied",
      outcome: "exact",
    });
    expect(
      decideReference("г. тестоград", [town("t1", "Тестоград")], null, 0.6),
    ).toMatchObject({
      targetId: "t1",
      method: "normalised-key",
      confidence: NORMALISED_KEY_CONFIDENCE,
      reviewStatus: "auto-applied",
    });
  });

  it("#4604 ambiguity: several reference rows for one key are never auto-applied — queued with no target", () => {
    expect(
      decideReference(
        "Тестоград",
        [town("t1", "Тестоград"), town("t2", "Тестоград", "Другая область")],
        { candidate: town("t1", "Тестоград"), score: 1 },
        0.6,
      ),
    ).toEqual({
      targetId: null,
      targetValue: null,
      method: null,
      confidence: null,
      reviewStatus: "queued",
      outcome: "ambiguous",
    });
  });

  it("#4604 region hint: narrows namesakes to the one in the hinted region; a hint that names none leaves them all and contradicts the book", () => {
    const both = [
      town("k1", "Кировск", "Мурманская область"),
      town("k2", "Кировск", "Ленинградская область"),
    ];
    const pick = (hint: string) => {
      const { candidates, contradicted } = pickByRegion(both, hint);
      return [candidates.map((c) => c.id), contradicted];
    };
    expect(pick("мурманская обл.")).toEqual([["k1"], false]);
    expect(pick("ленинградской обл")).toEqual([["k2"], false]);
    expect(pick("тверская обл")).toEqual([["k1", "k2"], true]);
    expect(pick("")).toEqual([["k1", "k2"], false]);
    expect(pick("обл.")).toEqual([["k1", "k2"], false]);
  });

  describe("#4789 settlement namesakes", () => {
    const place = (
      id: string,
      title: string,
      kind: string,
      region: string,
    ) => ({
      ...town(id, title, region),
      kind,
    });
    const moscow = [
      place("v1", "Москва", "д", "Тверская область"),
      place("city", "Москва", "г", "Москва"),
      place("v2", "Москва", "с", "Кировская область"),
      place("v3", "Москва", "д", "Тверская область"),
    ];
    const donetsk = [
      place("d1", "Донецк", "г", "Донецкая Народная Республика"),
      place("d2", "Донецк", "г", "Ростовская область"),
      place("d3", "Донецк", "х", "Ростовская область"),
      place("d4", "Донецк", "с", "Тверская область"),
      place("d5", "Донецк", "п", "Тверская область"),
    ];
    const decide = (source: string, book: typeof moscow) =>
      decideSettlement(
        source,
        domainKey("settlement", source),
        book,
        null,
        0.6,
      );
    const ambiguous = {
      targetId: null,
      targetValue: null,
      method: null,
      confidence: null,
      reviewStatus: "queued",
      outcome: "ambiguous",
    };
    const contradicted = { ...ambiguous, outcome: "contradicted" };

    it("#4789: the only city among the namesakes is taken, with its own outcome and a confidence below a single match", () => {
      for (const source of [
        "Москва",
        "г. Москва",
        "город Москва",
        "Москва г",
        "мск",
      ])
        expect(decide(source, moscow), source).toEqual({
          targetId: "city",
          targetValue: null,
          method: "normalised-key",
          confidence: ONLY_CITY_CONFIDENCE,
          reviewStatus: "auto-applied",
          outcome: "only-city",
        });
      expect(ONLY_CITY_CONFIDENCE).toBeLessThan(NORMALISED_KEY_CONFIDENCE);
    });

    it("#4789: several cities or none stay queued", () => {
      expect(decide("Донецк", donetsk)).toEqual(ambiguous);
      expect(decide("Донецк", donetsk.slice(3))).toEqual(ambiguous);
    });

    it("#4789: a region hint narrows first, then the city rule runs on what is left", () => {
      expect(decide("Донецк, Ростовская обл.", donetsk)).toMatchObject({
        targetId: "d2",
        outcome: "only-city",
      });
      expect(decide("Донецк (Ростовская обл.)", donetsk)).toMatchObject({
        targetId: "d2",
        outcome: "only-city",
      });
      expect(decide("Донецк, Тверская обл.", donetsk)).toEqual(ambiguous);
      expect(decide("Москва, Кировская обл.", moscow)).toMatchObject({
        targetId: "v2",
        outcome: "normalised-key",
      });
    });

    it("#4789: a region hint no namesake is in contradicts the book — queued, never the city", () => {
      expect(decide("Москва, Омская обл.", moscow)).toEqual(contradicted);
      expect(decide("Москва (Омская обл.)", moscow)).toEqual(contradicted);
    });

    it("#4789: a hint word is matched from the start of a region's word, a short one only as a whole word", () => {
      const yartsevo = [
        place("y1", "Ярцево", "г", "Смоленская область"),
        place("y2", "Ярцево", "д", "Московская область"),
        place("y3", "Ярцево", "д", "Тверская область"),
      ];
      const kedrovy = [
        place("k1", "Кедровый", "г", "Томская область"),
        place("k2", "Кедровый", "п", "Омская область"),
      ];
      for (const [source, book, id] of [
        ["Ярцево, МО", yartsevo, "y2"],
        ["Ярцево (МО)", yartsevo, "y2"],
        ["Ярцево, Смоленской обл.", yartsevo, "y1"],
        ["Кедровый, Омская обл.", kedrovy, "k2"],
      ] as const)
        expect(decide(source, [...book]), source).toMatchObject({
          targetId: id,
          reviewStatus: "auto-applied",
        });
      for (const [source, region] of [
        ["Тестово, МО", "Смоленская область"],
        ["Тестово, Омская обл.", "Томская область"],
        ["Тестово, СК", "Омская область"],
        ["Тестово, ЛО", "Вологодская область"],
        ["Тестово, ст.", "Омская область"],
        ["Тестово, Республика Алтай", "Алтайский край"],
        ["Тестово, Саха", "Сахалинская область"],
        ["Тестово, Сахалин", "Республика Саха (Якутия)"],
        ["Тестово, Ненецкий АО", "Ямало-Ненецкий автономный округ"],
        ["Тестово, Москва", "Московская область"],
        ["Тестово, Ленина 5", "Ленинградская область"],
      ] as const) {
        const one = place("t1", "Тестово", "г", region);
        const other = place("t2", "Тестово", "д", "Псковская область");
        expect(decide(source, [one]), source).toEqual(contradicted);
        expect(decide(source, [one, other]), source).toEqual(contradicted);
      }
    });

    it("#4789: a single match is queued too when the region or the type contradicts it", () => {
      const village = [place("m1", "Малиново", "д", "Тестовая область")];
      const city = [place("r1", "Рощино", "г", "Тестовая область")];
      for (const [source, book] of [
        ["Малиново, Беларусь", village],
        ["Малиново (Беларусь)", village],
        ["Рощино (дер.)", city],
        ["Рощино, дер.", city],
        ["с. Рощино", city],
      ] as const)
        expect(decide(source, [...book]), source).toEqual(contradicted);
      for (const source of ["д. Малиново", "Малиново (дер.)"])
        expect(decide(source, village), source).toMatchObject({
          targetId: "m1",
          outcome: "normalised-key",
        });
    });

    it("#4789: a hint that says nothing about the region costs no link", () => {
      const single = [place("c1", "Кировск", "г", "Тестовая область")];
      const several = [
        ...single,
        place("c2", "Кировск", "д", "Пробная область"),
      ];
      for (const hint of [
        "Россия",
        "РФ",
        "Российская Федерация",
        "Кировск",
        "г. Кировск",
        "ул. Садовая, д. 5",
        "600000",
      ])
        for (const source of [`Кировск, ${hint}`, `Кировск (${hint})`]) {
          expect(decide(source, single), source).toMatchObject({
            targetId: "c1",
            outcome: "normalised-key",
          });
          expect(decide(source, several), source).toMatchObject({
            targetId: "c1",
            outcome: "only-city",
          });
        }
    });

    it("#4789: a source that spells a city is queued when no match is a city", () => {
      const village = place("t1", "Тестово", "д", "Тестовая область");
      const city = place("t2", "Тестово", "г", "Пробная область");
      for (const source of [
        "г. Тестово",
        "г Тестово",
        "город Тестово",
        "Тестово г",
        "Тестово г.",
        "Тестово город",
        "Тестово (г)",
        "Тестово, г. Тестово",
      ]) {
        expect(decide(source, [village]), source).toEqual(contradicted);
        expect(
          decide(source, [village, { ...village, id: "t3" }]),
          source,
        ).toEqual(contradicted);
        expect(decide(source, [village, city]), source).toMatchObject({
          targetId: "t2",
        });
        expect(decide(source, [city]), source).toMatchObject({
          targetId: "t2",
        });
      }
      expect(decide("г. Тестово, Тестовая обл.", [village, city])).toEqual(
        contradicted,
      );
      expect(decide("Тестово, г. Пробный", [village])).toEqual(contradicted);
      expect(decide("Тестово", [village])).toMatchObject({ targetId: "t1" });
    });

    it("#4789: a name whose known city is outside the book is applied only when the region confirms it", () => {
      const region = "Тестовая область";
      for (const name of [
        ...["Минск", "Ташкент", "Алма-Ата", "Алматы", "Караганда"],
        ...["Самарканд", "Актау", "Темиртау", "Степногорск"],
        ...["Новгород", "Климовск", "Свердловск"],
      ]) {
        const village = place("n1", name, "д", region);
        const city = place("n2", name, "г", region);
        for (const source of [name, `${name}, Россия`, `${name}, ${name}`]) {
          expect(decide(source, [village]), source).toEqual(ambiguous);
          expect(decide(source, [city]), source).toEqual(ambiguous);
          expect(decide(source, [village, city]), source).toEqual(ambiguous);
        }
        expect(decide(`${name}, Тестовая обл.`, [city]), name).toMatchObject({
          targetId: "n2",
        });
      }
      expect(
        decide("Нижний Новгород", [
          place("n3", "Нижний Новгород", "г", region),
        ]),
      ).toMatchObject({ targetId: "n3" });
    });

    it("#4789: a district the book cannot confirm blocks the only city, not a lone match", () => {
      const city = place("a1", "Михайловка", "г", "Тестовая область");
      const village = place("a2", "Михайловка", "с", "Пробная область");
      for (const source of [
        "Михайловка, Кугарчинский район",
        "Михайловка (Кугарчинский р-н)",
        "Михайловка, р-н Кугарчинский",
      ]) {
        expect(decide(source, [city, village]), source).toEqual(ambiguous);
        expect(decide(source, [village]), source).toMatchObject({
          targetId: "a2",
        });
      }
      expect(
        decide("Михайловка, Кугарчинский район, Пробная обл.", [city, village]),
      ).toMatchObject({ targetId: "a2" });
    });

    it("#4789: with no row for the key the hint changes nothing: the similar title is queued", () => {
      const candidate = town("s1", "Тестоград");
      expect(
        decideSettlement(
          "Тестогрд, Беларусь",
          domainKey("settlement", "Тестогрд, Беларусь"),
          [],
          { candidate, score: 0.7 },
          0.6,
        ),
      ).toMatchObject({ targetId: "s1", outcome: "similarity" });
    });

    it("#4789: a source that spells another settlement type is never the city", () => {
      for (const source of [
        "с. Москва",
        "дер. Москва",
        "пгт Москва",
        "р.п. Москва",
        "посёлок Москва",
        "Москва, дер.",
        "Москва, с.",
        "Москва (дер.)",
      ])
        expect(decide(source, moscow), source).toEqual(ambiguous);
    });
  });

  for (const [domain, threshold] of Object.entries(SIMILARITY_THRESHOLD)) {
    it(`#4604 ${domain} similarity threshold ${threshold}: at and above → queued with the candidate as target (method similarity); below → queued with no target`, () => {
      const candidate = town("s1", "Тестоград");
      for (const score of [threshold, Math.min(1, threshold + 0.001)])
        expect(
          decideReference("Тестогрд", [], { candidate, score }, threshold),
        ).toEqual({
          targetId: "s1",
          targetValue: null,
          method: "similarity",
          confidence: Math.round(score * 1000) / 1000,
          reviewStatus: "queued",
          outcome: "similarity",
        });
      expect(
        decideReference(
          "Тестогрд",
          [],
          { candidate, score: threshold - 0.001 },
          threshold,
        ),
      ).toMatchObject({
        targetId: null,
        method: null,
        reviewStatus: "queued",
        outcome: "unmatched",
      });
    });
  }

  it("#4604 no candidate at all: queued, empty target", () => {
    expect(decideReference("Щуквырдск", [], null, 0.6)).toMatchObject({
      targetId: null,
      reviewStatus: "queued",
      outcome: "unmatched",
    });
  });

  it("#4604 position, the domain with no reference book → the normalised value, auto-applied", () => {
    expect(decidePosition("Главный врач")).toEqual({
      targetId: null,
      targetValue: "Главный врач",
      method: "normalised-key",
      confidence: NORMALISED_KEY_CONFIDENCE,
      reviewStatus: "auto-applied",
      outcome: "normalised-value",
    });
  });

  describe("#4860 a workplace list is split only where its commas separate organisations", () => {
    const book = new Set(["ооо альфа", "гбуз бета", "гуз центр а б"]);
    const split = (cell: string) =>
      splitList(cell, undefined, (text) =>
        book.has(domainKey("med-organisation", text).key),
      ).items;

    it("#4860 a title that is one organisation of the book stays whole", () => {
      expect(split("ГУЗ Центр А, Б")).toEqual(["ГУЗ Центр А, Б"]);
      expect(split("ГУЗ Центр А,Б")).toEqual(["ГУЗ Центр А,Б"]);
    });

    it("#4860 parts of which one is an organisation of the book are items", () => {
      expect(split('ООО "Альфа", Гамма')).toEqual(['ООО "Альфа"', "Гамма"]);
      expect(split("Гамма,ГБУЗ Бета")).toEqual(["Гамма", "ГБУЗ Бета"]);
    });

    it("#4860 with no part in the book the commas belong to the title", () => {
      expect(split("Гамма, филиал 2, г. Тестов")).toEqual([
        "Гамма, филиал 2, г. Тестов",
      ]);
      expect(split("ООО,,Гамма,,")).toEqual(["ООО,,Гамма,,"]);
    });

    it("#4860 a comma with a space on both sides is the separator of the source: it always splits", () => {
      expect(split("Гамма , Дельта, филиал 2 , ГУЗ Центр А, Б")).toEqual([
        "Гамма",
        "Дельта, филиал 2",
        "ГУЗ Центр А, Б",
      ]);
    });
  });

  describe("#4860 medical organisation by the person's region", () => {
    const org = (
      id: string,
      regionId: string | null,
      over: { inn?: string | null; retired?: boolean } = {},
    ) => ({
      id,
      title: id,
      shortTitle: null,
      inn: over.inn === undefined ? id : over.inn,
      retired: over.retired ?? false,
      regionId,
      settlementId: regionId === null ? null : `town-${id}`,
    });
    const found = (source: string, ...orgs: ReturnType<typeof org>[]) => [
      ...medOrganisationByRegion(
        domainKey("med-organisation", source).key,
        orgs,
      ),
    ];
    const pick = (source: string, ...orgs: ReturnType<typeof org>[]) =>
      Object.fromEntries(
        found(source, ...orgs).map(([region, { id }]) => [region, id]),
      );

    it("#4860 a company is meant only in its own town, a state institution in the whole region", () => {
      expect(found("ООО Альфа", org("a", "r1"))).toEqual([
        ["r1", { id: "a", onlyIn: "town-a" }],
      ]);
      expect(found("СОКБ", org("a", "r1"))).toEqual([
        ["r1", { id: "a", onlyIn: "town-a" }],
      ]);
      expect(found("ГБУЗ ОКБ", org("a", "r1"))).toEqual([
        ["r1", { id: "a", onlyIn: null }],
      ]);
    });

    it("#4860 an open namesake of unknown region makes a company ambiguous when its INN may be of the same region; a state institution stays", () => {
      const here = org("a", "r1", { inn: "7700000001" });
      const lost = (inn: string | null) => org("b", null, { inn });
      expect(pick("ООО Альфа", here, lost("7700000002"))).toEqual({});
      expect(pick("ООО Альфа", here, lost(null))).toEqual({});
      // Registered in another region, or the same company.
      expect(pick("ООО Альфа", here, lost("6600000002"))).toEqual({ r1: "a" });
      expect(pick("ООО Альфа", here, lost("7700000001"))).toEqual({ r1: "a" });
      expect(pick("ГБУЗ ОКБ", here, lost("7700000002"))).toEqual({ r1: "a" });
    });

    it("#4860 one open organisation of the name in a region is the one of that region, however general the name", () => {
      expect(pick("ГБУЗ ОКБ", org("a", "r1"))).toEqual({ r1: "a" });
      expect(pick("ГБУЗ ОКБ", org("a", "r1"), org("b", "r2"))).toEqual({
        r1: "a",
        r2: "b",
      });
      expect(pick("ФГБУ Поликлиника 2", org("a", "r1"))).toEqual({ r1: "a" });
    });

    it("#4860 several in a region give none there; a closed one and one with no region give none", () => {
      expect(
        pick(
          "ГБУЗ ОКБ",
          org("a", "r1"),
          org("b", "r1"),
          org("c", "r2", { retired: true }),
          org("d", null),
          org("e", "r3"),
        ),
      ).toEqual({ r3: "e" });
    });

    it("#4860 a closed namesake of another INN in the region: a state organisation was registered anew, a company may be the one meant", () => {
      const closed = org("b", "r1", { retired: true });
      expect(pick("ГБУЗ ОКБ", org("a", "r1"), closed)).toEqual({ r1: "a" });
      expect(pick("ООО Альфа", org("a", "r1"), closed)).toEqual({});
      expect(
        pick(
          "ООО Альфа",
          org("a", "r1"),
          org("b", "r1", { retired: true, inn: "a" }),
        ),
      ).toEqual({ r1: "a" });
    });

    it.each([
      "ООО Доктор",
      'ООО "Ваш доктор"',
      "ООО МЦ Здоровье",
      "ООО Медцентр",
      "ООО Клиника №1",
      "ООО СМ",
      "АО ММЦ",
      "ООО Доктор Вен",
      "Поликлиника",
      "БСМП",
    ])(
      "#4860 «%s», a company's or a formless name of general words or up to three letters, gives none",
      (name) => {
        expect(pick(name, org("a", "r1"))).toEqual({});
      },
    );

    it.each(["ООО Альфа", "ООО ССМЦ", "ООО МЦ Ласточка", "СОКБ"])(
      "#4860 «%s» has a name of its own",
      (name) => {
        expect(pick(name, org("a", "r1"))).toEqual({ r1: "a" });
      },
    );
  });

  describe("#4607 medical organisation", () => {
    const decide = (
      source: string,
      ...titles: readonly {
        title: string;
        shortTitle?: string;
        inn?: string;
        retired?: boolean;
      }[]
    ) =>
      decideMedOrganisation(
        source,
        domainKey("med-organisation", source).key,
        titles.map((t, i) => ({
          id: `org-${i}`,
          title: t.title,
          shortTitle: t.shortTitle ?? null,
          inn: t.inn ?? null,
          retired: t.retired ?? false,
          regionId: null,
          settlementId: null,
        })),
      );
    const empty = {
      targetId: null,
      targetValue: null,
      method: null,
      confidence: null,
      reviewStatus: "queued",
    };

    it("#4607 one organisation of the key → auto-applied: exact for its short or full name as written, else normalised-key", () => {
      const org = {
        title: 'ОБЩЕСТВО С ОГРАНИЧЕННОЙ ОТВЕТСТВЕННОСТЬЮ "КВАЗИКЛИНИКА"',
        shortTitle: 'ООО "КВАЗИКЛИНИКА"',
      };
      for (const source of [org.title, org.shortTitle])
        expect(decide(source, org)).toEqual({
          targetId: "org-0",
          targetValue: null,
          method: "exact",
          confidence: EXACT_CONFIDENCE,
          reviewStatus: "auto-applied",
          outcome: "exact",
        });
      expect(decide("ооо «Квазиклиника»", org)).toEqual({
        targetId: "org-0",
        targetValue: null,
        method: "normalised-key",
        confidence: NORMALISED_KEY_CONFIDENCE,
        reviewStatus: "auto-applied",
        outcome: "normalised-key",
      });
    });

    it("#4607 several organisations of the key → ambiguous; none → unmatched; both queued with no target", () => {
      const org = { title: "ООО Квазиклиника" };
      expect(decide("ООО Квазиклиника", org, org)).toEqual({
        ...empty,
        outcome: "ambiguous",
      });
      expect(decide("ООО Квазиклиника")).toEqual({
        ...empty,
        outcome: "unmatched",
      });
    });

    it("#4607 a closed namesake with another INN makes the name ambiguous; the same INN is one organisation registered again", () => {
      const open = { title: "ООО Квазиклиника", inn: "7700000001" };
      const closed = { ...open, retired: true };
      expect(
        decide("ООО Квазиклиника", open, { ...closed, inn: "6600000001" }),
      ).toEqual({ ...empty, outcome: "ambiguous" });
      expect(decide("ООО Квазиклиника", closed, open)).toMatchObject({
        targetId: "org-1",
        outcome: "exact",
      });
      expect(decide("ООО Квазиклиника", closed)).toEqual({
        ...empty,
        outcome: "unmatched",
      });
    });

    it("#4607 the initials of a place say nothing beside a regional, municipal or absent legal form", () => {
      for (const source of [
        "ГБУЗ ДОКБ",
        "ГБУЗ ГДБ № 1",
        "ГБУЗ КБСМП",
        "ГУЗ ГКБСМП № 25",
        "БУЗ ВО «ВОКБ № 1»",
        "ГБУЗ МООД",
        "ГБУЗ «ПККБ № 1»",
        "ГАУЗ СО «СОКБ № 1»",
        "БУЗ ВО ВГКБСМП № 1",
        "МБУЗ ЦРБ РО",
        "НОКЦ",
        "Медико-санитарная часть",
        "ГБУЗ «Медико-санитарная часть № 5»",
      ])
        expect(decide(source, { title: source }).outcome, source).toBe(
          "too-generic",
        );
    });

    it("#4607 an abbreviation is the own name beside a federal or private legal form; a short surname, a town or «ДЗМ» is a name beside any", () => {
      for (const source of [
        "ФГБУ РНЦРР",
        "ФГБОУ ВО ПИМУ Минздрава России",
        "ООО «МИБС»",
        "АО «ТХМ»",
        "ЧУЗ «КБС»",
        "ГБУЗ ГКБ № 15 ДЗМ",
        "ГБУЗ «ГКБ им. Т.Т. Юрина»",
        "ГБУЗ РБ ГКБ № 8 г. Уфа",
        "ГБУЗ «Тестовская ЦРБ»",
      ])
        expect(decide(source, { title: source }).outcome, source).toBe("exact");
      // «АО» beside a regional form is a region, not a joint-stock company.
      expect(
        decide("ГБУЗ АО «АМОКБ»", { title: "ГБУЗ АО «АМОКБ»" }).outcome,
      ).toBe("too-generic");
    });

    it("#4607 an abbreviation of a medical university or its former academy that fits several cities stays queued beside a federal form, unless something else names the one", () => {
      for (const name of [
        ...["АГМУ", "ВГМУ", "КГМУ", "ОГМУ", "СГМУ", "ТГМУ"],
        ...["ВГМА", "ИГМА", "КГМА", "ОГМА", "СГМА", "ТГМА"],
      ])
        for (const source of [
          `ФГБОУ ВО ${name}`,
          `ФГБОУ ВО «${name}» Минздрава России`,
          `ФГБОУ ВО ${name} Минздрава России`,
        ])
          expect(decide(source, { title: source }).outcome, source).toBe(
            "too-generic",
          );
      for (const source of ["ФГБОУ ВО ПИМУ", "ФГБОУ ВО СГМУ им. Т.Т. Юрина"])
        expect(decide(source, { title: source }).outcome, source).toBe("exact");
    });

    it("#4607 a unique name that says nothing is queued: legal forms, generic words, abbreviations, numbers and regions only", () => {
      for (const source of [
        "БСМП",
        "ЦРБ",
        "ОГАУЗ Областная больница",
        "ГБУЗ «Городская поликлиника № 5»",
        "ГБУЗ ГКБ №1",
        "ГБУЗ МО ЦРБ",
        "ООО Медицинский центр",
        "Неврологическая клиника",
        "Детская стоматологическая поликлиника",
        "Частная практика",
        "Общество с ограниченной ответственностью «Клиника»",
        "Государственное бюджетное учреждение здравоохранения «Городская больница»",
        "ООО",
        "12",
      ])
        expect(decide(source, { title: source }), source).toEqual({
          ...empty,
          outcome: "too-generic",
        });
    });

    it("#4607 a single word with no legal form is queued, a number beside it does not help", () => {
      for (const source of ["Москва", "Сервье", "Травмпункт", "Квазимед-2"])
        expect(decide(source, { title: source }).outcome, source).toBe(
          "too-generic",
        );
      for (const source of [
        "ООО Сервье",
        "ГБУЗ ГКБ № 1 им. Тестова",
        "Квазиградская областная больница",
        "ИП Тестов И.И.",
      ])
        expect(decide(source, { title: source }).outcome, source).toBe("exact");
    });
  });

  it("#4604 position value: the most frequent cleansed spelling of the group, ties by code-unit order, first letter upper-cased", () => {
    expect(
      positionValue(
        new Map([
          ["главный врач", 5],
          ["Главный врач", 3],
        ]),
      ),
    ).toBe("Главный врач");
    expect(
      positionValue(
        new Map([
          ["врач МРТ", 2],
          ["Врач мрт", 2],
        ]),
      ),
    ).toBe("Врач мрт");
  });

  it("#4604 write plan: absent → insert; same fields → unchanged; different → update; a confirmed or rejected row is never overwritten", () => {
    const desired: CrosswalkFields = {
      normalisedKey: "тестоград",
      targetId: "t1",
      targetValue: null,
      method: "exact",
      confidence: 1,
      reviewStatus: "auto-applied",
    };
    expect(planRow(undefined, desired)).toBe("insert");
    expect(planRow({ ...desired }, desired)).toBe("unchanged");
    expect(planRow({ ...desired, targetId: null }, desired)).toBe("update");
    expect(
      planRow(
        { ...desired, confidence: 0.95, method: "normalised-key" },
        desired,
      ),
    ).toBe("update");
    for (const reviewStatus of ["confirmed", "rejected"] as const)
      expect(
        planRow({ ...desired, targetId: "other", reviewStatus }, desired),
      ).toBe("kept-reviewed");
  });
});
