import { describe, expect, it } from "vitest";

import {
  EXACT_CONFIDENCE,
  NORMALISED_KEY_CONFIDENCE,
  SIMILARITY_THRESHOLD,
  decideNoReferenceBook,
  decideReference,
  domainKey,
  listDictionary,
  pickByRegion,
  planRow,
  positionValue,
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

  it("#4604 specialty key: the «врач» prefix and case dropped, ё folded", () => {
    expect(domainKey("specialty", "Врач-Кардиолог").key).toBe("кардиолог");
    expect(domainKey("specialty", "врач  терапевт").key).toBe("терапевт");
    expect(domainKey("specialty", "Акушерство и гинекология").key).toBe(
      "акушерство и гинекология",
    );
  });

  it("#4604 med-organisation key: legal-form words, quotes, «№» and punctuation removed; equal organisations group together", () => {
    const a = domainKey("med-organisation", "ГБУЗ «ГКБ № 1 им. Тестова»").key;
    const b = domainKey("med-organisation", "гкб №1 им Тестова").key;
    const c = domainKey("med-organisation", 'ФГБОУ ВО "ГКБ 1 им. Тестова"').key;
    expect(a).toBe("гкб 1 им тестова");
    expect(b).toBe(a);
    expect(c).toBe(a);
    expect(domainKey("med-organisation", "ООО Клиника во дворе").key).toBe(
      "клиника во дворе",
    );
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

  it("#4604 region hint: narrows namesakes to the one in the hinted region; a hint that names none leaves them all", () => {
    const both = [
      town("k1", "Кировск", "Мурманская область"),
      town("k2", "Кировск", "Ленинградская область"),
    ];
    expect(pickByRegion(both, "мурманская обл.").map((c) => c.id)).toEqual([
      "k1",
    ]);
    expect(pickByRegion(both, "ленинградской обл").map((c) => c.id)).toEqual([
      "k2",
    ]);
    expect(pickByRegion(both, "тверская обл").map((c) => c.id)).toEqual([
      "k1",
      "k2",
    ]);
    expect(pickByRegion(both, "").map((c) => c.id)).toEqual(["k1", "k2"]);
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

  it("#4604 domains with no reference book: position → the normalised value, auto-applied; med-organisation and association → queued, empty target", () => {
    expect(decideNoReferenceBook("position", "Главный врач")).toEqual({
      targetId: null,
      targetValue: "Главный врач",
      method: "normalised-key",
      confidence: NORMALISED_KEY_CONFIDENCE,
      reviewStatus: "auto-applied",
      outcome: "normalised-value",
    });
    for (const domain of ["med-organisation", "association"] as const)
      expect(decideNoReferenceBook(domain, "x")).toEqual({
        targetId: null,
        targetValue: null,
        method: null,
        confidence: null,
        reviewStatus: "queued",
        outcome: "no-reference-book",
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
