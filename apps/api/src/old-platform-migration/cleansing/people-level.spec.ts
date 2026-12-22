import { describe, expect, it } from "vitest";

import {
  FULL_NAME_BIRTH_DATE_THRESHOLD,
  PLACEHOLDER_NAME_MAX_HOLDERS,
  matchCounts,
  FULL_NAME_SETTLEMENT_SPECIALTY_THRESHOLD,
  PHONE_SURNAME_THRESHOLD,
  SOURCE_PRIORITY,
  matchPeople,
  personSurvivorship,
  survive,
  type FieldValue,
  type PersonCandidate,
  type PeopleRule,
  type PersonPair,
} from "./people-level.js";

/**
 * #4604 ADR-0016 design §2.20 «The cleansing step», people level — the pure
 * matcher (exact keys, probable rules with their thresholds, the never-auto
 * rules, transitive groups) and survivorship. Every value is synthetic.
 */

const NAME = { surname: "Квазитестов", given: "Пробий", patronymic: "" };

function cand(
  id: string,
  over: Partial<PersonCandidate> = {},
): PersonCandidate {
  return {
    id,
    oldIds: [],
    emails: [],
    phones: [],
    name: null,
    birthDate: null,
    gender: null,
    settlementId: null,
    specialtyIds: [],
    source: "bubble",
    modifiedAt: null,
    hasIdpSubject: false,
    verifiedEmails: [],
    verifiedPhones: [],
    confirmed: [],
    ...over,
  };
}

function pairOf(pairs: readonly PersonPair[], a: string, b: string) {
  return pairs.find((p) => p.a === a && p.b === b);
}

describe("#4604 people: exact keys", () => {
  it("#4604 people: the same old id is an auto pair with confidence 1", () => {
    const m = matchPeople([
      cand("p1", { oldIds: ["bubble:users:1"] }),
      cand("p2", { oldIds: ["bubble:users:1"], source: "directual" }),
    ]);
    expect(m.pairs).toEqual([
      {
        a: "p1",
        b: "p2",
        rule: "same-old-id",
        confidence: 1,
        decision: "auto",
      },
    ]);
  });

  it("#4604 people: the same normalised e-mail is an auto pair with confidence 1 (the key folds case)", () => {
    const m = matchPeople([
      cand("p1", { emails: ["doc@example.test"] }),
      cand("p2", { emails: ["Doc@Example.test"] }),
    ]);
    expect(pairOf(m.pairs, "p1", "p2")).toMatchObject({
      rule: "same-email",
      confidence: 1,
      decision: "auto",
    });
  });

  it("#4604 people: rows that share nothing are no pair", () => {
    const m = matchPeople([
      cand("p1", { emails: ["a@example.test"], name: NAME }),
      cand("p2", {
        emails: ["b@example.test"],
        name: { ...NAME, surname: "Другов" },
      }),
    ]);
    expect(m.pairs).toEqual([]);
    expect(m.groups).toEqual([]);
  });
});

describe("#4604 people: probable rules and their thresholds", () => {
  const PHONE = "+79000004604";

  it(`#4604 people: phone + surname — at the threshold (${PHONE_SURNAME_THRESHOLD}, given name equal) → auto`, () => {
    const m = matchPeople([
      cand("p1", { phones: [PHONE], name: NAME }),
      cand("p2", { phones: [PHONE], name: { ...NAME, given: "ПРОБИЙ" } }),
    ]);
    expect(pairOf(m.pairs, "p1", "p2")).toEqual({
      a: "p1",
      b: "p2",
      rule: "phone-surname",
      confidence: PHONE_SURNAME_THRESHOLD,
      decision: "auto",
    });
  });

  it("#4604 people: phone + surname — above the threshold (patronymic equal too) → auto", () => {
    const n = { ...NAME, patronymic: "Тестович" };
    const m = matchPeople([
      cand("p1", { phones: [PHONE], name: n }),
      cand("p2", { phones: [PHONE], name: n }),
    ]);
    const p = pairOf(m.pairs, "p1", "p2")!;
    expect(p.rule).toBe("phone-surname");
    expect(p.decision).toBe("auto");
    expect(p.confidence).toBeGreaterThan(PHONE_SURNAME_THRESHOLD);
  });

  it("#4604 people: phone + surname — below the threshold (one given name missing) → not a pair", () => {
    const m = matchPeople([
      cand("p1", { phones: [PHONE], name: NAME }),
      cand("p2", { phones: [PHONE], name: { ...NAME, given: "" } }),
    ]);
    expect(m.pairs).toEqual([]);
  });

  it(`#4604 people: full name + birth date — at the threshold (${FULL_NAME_BIRTH_DATE_THRESHOLD}, one patronymic missing) → auto`, () => {
    const m = matchPeople([
      cand("p1", { name: NAME, birthDate: "1980-01-02" }),
      cand("p2", {
        name: { ...NAME, surname: "квазитёстов", patronymic: "Тестович" },
        birthDate: "1980-01-02",
      }),
    ]);
    expect(pairOf(m.pairs, "p1", "p2")).toMatchObject({
      rule: "full-name-birth-date",
      confidence: FULL_NAME_BIRTH_DATE_THRESHOLD,
      decision: "auto",
    });
  });

  it("#4604 people: full name + birth date — above the threshold (patronymic equal) → auto", () => {
    const n = { ...NAME, patronymic: "Тестович" };
    const m = matchPeople([
      cand("p1", { name: n, birthDate: "1980-01-02" }),
      cand("p2", { name: n, birthDate: "1980-01-02" }),
    ]);
    const p = pairOf(m.pairs, "p1", "p2")!;
    expect(p).toMatchObject({ rule: "full-name-birth-date", decision: "auto" });
    expect(p.confidence).toBeGreaterThan(FULL_NAME_BIRTH_DATE_THRESHOLD);
  });

  it("#4604 people: full name + birth date — below the threshold (patronymics differ) → not a pair", () => {
    const m = matchPeople([
      cand("p1", {
        name: { ...NAME, patronymic: "Тестович" },
        birthDate: "1980-01-02",
      }),
      cand("p2", {
        name: { ...NAME, patronymic: "Пробович" },
        birthDate: "1980-01-02",
      }),
    ]);
    expect(m.pairs).toEqual([]);
  });

  it(`#4604 people: full name + settlement + specialty — at the threshold (${FULL_NAME_SETTLEMENT_SPECIALTY_THRESHOLD}, patronymic equal, one shared specialty) → auto`, () => {
    const n = { ...NAME, patronymic: "Тестович" };
    const m = matchPeople([
      cand("p1", { name: n, settlementId: "s1", specialtyIds: ["k1", "k2"] }),
      cand("p2", { name: n, settlementId: "s1", specialtyIds: ["k1"] }),
    ]);
    expect(pairOf(m.pairs, "p1", "p2")).toMatchObject({
      rule: "full-name-settlement-specialty",
      confidence: FULL_NAME_SETTLEMENT_SPECIALTY_THRESHOLD,
      decision: "auto",
    });
  });

  it("#4604 people: full name + settlement + specialty — above the threshold (same specialty set) → auto", () => {
    const n = { ...NAME, patronymic: "Тестович" };
    const m = matchPeople([
      cand("p1", { name: n, settlementId: "s1", specialtyIds: ["k1"] }),
      cand("p2", { name: n, settlementId: "s1", specialtyIds: ["k1"] }),
    ]);
    const p = pairOf(m.pairs, "p1", "p2")!;
    expect(p).toMatchObject({
      rule: "full-name-settlement-specialty",
      decision: "auto",
    });
    expect(p.confidence).toBeGreaterThan(
      FULL_NAME_SETTLEMENT_SPECIALTY_THRESHOLD,
    );
  });

  it("#4604 people: full name + settlement + specialty — below the threshold (no patronymic on either side) → not a pair", () => {
    const m = matchPeople([
      cand("p1", { name: NAME, settlementId: "s1", specialtyIds: ["k1"] }),
      cand("p2", { name: NAME, settlementId: "s1", specialtyIds: ["k1"] }),
    ]);
    expect(m.pairs).toEqual([]);
  });
});

describe("#4604 people: never auto", () => {
  const PHONE = "+79000004604";
  const FULL = { ...NAME, patronymic: "Тестович" };

  it("#4604 people: a phone held by more than two people never auto-merges, even at a score above the threshold", () => {
    const m = matchPeople([
      cand("p1", { phones: [PHONE], name: FULL }),
      cand("p2", { phones: [PHONE], name: FULL }),
      cand("p3", { phones: [PHONE], name: { ...FULL, given: "Другий" } }),
      cand("p4", { phones: [PHONE], name: { ...FULL, given: "Третий" } }),
    ]);
    expect(pairOf(m.pairs, "p1", "p2")).toMatchObject({
      rule: "phone-surname",
      decision: "queued",
      held: "shared-phone",
    });
    expect(pairOf(m.pairs, "p1", "p2")!.confidence).toBeGreaterThan(
      PHONE_SURNAME_THRESHOLD,
    );
    expect(m.groups).toEqual([]);
  });

  it("#4604 people: a phone held by rows of two different surnames never auto-merges; one held by exactly two rows of one surname is not shared", () => {
    const shared = matchPeople([
      cand("p1", { phones: [PHONE], name: FULL }),
      cand("p2", { phones: [PHONE], name: FULL }),
      cand("p3", { phones: [PHONE], name: { ...FULL, surname: "Иномейцев" } }),
    ]);
    expect(pairOf(shared.pairs, "p1", "p2")).toMatchObject({
      decision: "queued",
      held: "shared-phone",
    });
    const own = matchPeople([
      cand("p1", { phones: [PHONE], name: FULL }),
      cand("p2", { phones: [PHONE], name: FULL }),
    ]);
    expect(pairOf(own.pairs, "p1", "p2")).toMatchObject({ decision: "auto" });
  });

  it("#4604 people: a shared phone does not hold back an exact key of the same pair", () => {
    const m = matchPeople([
      cand("p1", { phones: [PHONE], name: FULL, emails: ["x@example.test"] }),
      cand("p2", { phones: [PHONE], name: FULL, emails: ["x@example.test"] }),
      cand("p3", { phones: [PHONE], name: FULL }),
    ]);
    expect(pairOf(m.pairs, "p1", "p2")).toMatchObject({
      rule: "same-email",
      decision: "auto",
    });
  });

  it("#4604 people: a bare full name (no second attribute equal) is no pair at all — it is not evidence", () => {
    const m = matchPeople([
      cand("p1", { name: FULL, birthDate: "1980-01-02" }),
      cand("p2", { name: FULL, settlementId: "s9" }),
    ]);
    expect(m.pairs).toEqual([]);
    expect(m.groups).toEqual([]);
  });

  it("#4604 people: two rows that both have an IdP subject never auto-merge, even on an exact key", () => {
    const m = matchPeople([
      cand("p1", { emails: ["x@example.test"], hasIdpSubject: true }),
      cand("p2", { emails: ["x@example.test"], hasIdpSubject: true }),
    ]);
    expect(m.pairs).toEqual([
      {
        a: "p1",
        b: "p2",
        rule: "same-email",
        confidence: 1,
        decision: "queued",
        held: "two-idp-subjects",
      },
    ]);
    expect(m.groups).toEqual([]);
  });
});

describe("#4604 people: a live account is joined automatically only on a verified contact", () => {
  const PHONE = "+79000004604";
  const FULL = { ...NAME, patronymic: "Тестович" };
  const live = (over: Partial<PersonCandidate>) =>
    cand("p1", { hasIdpSubject: true, ...over });

  it("#4604 people: same-email into an IdP row — the e-mail verified on that row → auto; not verified → queued (unverified-identifier)", () => {
    const verified = matchPeople([
      live({ emails: ["x@example.test"], verifiedEmails: ["X@example.test"] }),
      cand("p2", { emails: ["x@example.test"] }),
    ]);
    expect(pairOf(verified.pairs, "p1", "p2")).toMatchObject({
      rule: "same-email",
      decision: "auto",
    });
    const unverified = matchPeople([
      live({
        emails: ["x@example.test", "y@example.test"],
        verifiedEmails: ["y@example.test"],
      }),
      cand("p2", { emails: ["x@example.test"] }),
    ]);
    expect(pairOf(unverified.pairs, "p1", "p2")).toMatchObject({
      rule: "same-email",
      decision: "queued",
      held: "unverified-identifier",
    });
    expect(unverified.groups).toEqual([]);
  });

  it("#4604 people: phone-surname into an IdP row — the phone verified on that row → auto; not verified → queued (unverified-identifier)", () => {
    const verified = matchPeople([
      live({ phones: [PHONE], name: FULL, verifiedPhones: [PHONE] }),
      cand("p2", { phones: [PHONE], name: FULL }),
    ]);
    expect(pairOf(verified.pairs, "p1", "p2")).toMatchObject({
      rule: "phone-surname",
      decision: "auto",
    });
    const unverified = matchPeople([
      live({ phones: [PHONE], name: FULL }),
      cand("p2", { phones: [PHONE], name: FULL, verifiedPhones: [PHONE] }),
    ]);
    expect(pairOf(unverified.pairs, "p1", "p2")).toMatchObject({
      rule: "phone-surname",
      decision: "queued",
      held: "unverified-identifier",
    });
  });

  it("#4604 people: same-old-id and the name rules into an IdP row are never auto (unverified-identifier), whatever is verified", () => {
    const cases: [PeopleRule, Partial<PersonCandidate>][] = [
      ["same-old-id", { oldIds: ["k:1"] }],
      ["full-name-birth-date", { name: FULL, birthDate: "1980-01-02" }],
      [
        "full-name-settlement-specialty",
        { name: FULL, settlementId: "s1", specialtyIds: ["k1"] },
      ],
    ];
    for (const [rule, attrs] of cases) {
      const m = matchPeople([
        live({
          ...attrs,
          emails: ["a@example.test"],
          verifiedEmails: ["a@example.test"],
        }),
        cand("p2", attrs),
      ]);
      expect(pairOf(m.pairs, "p1", "p2")).toMatchObject({
        rule,
        decision: "queued",
        held: "unverified-identifier",
      });
      expect(m.groups).toEqual([]);
    }
  });

  it("#4604 people: the rule does not touch a pair where neither row has an IdP subject", () => {
    const m = matchPeople([
      cand("p1", { oldIds: ["k:1"] }),
      cand("p2", { oldIds: ["k:1"] }),
    ]);
    expect(pairOf(m.pairs, "p1", "p2")).toMatchObject({ decision: "auto" });
  });
});

describe("#4604 people: groups and the survivor", () => {
  it("#4604 people: the side with an IdP subject is the survivor; the merged side never has one", () => {
    const m = matchPeople([
      cand("p1", { emails: ["x@example.test"], source: "bubble" }),
      cand("p2", {
        emails: ["x@example.test"],
        source: "intake-2024",
        hasIdpSubject: true,
        verifiedEmails: ["x@example.test"],
      }),
    ]);
    expect(m.groups).toEqual([
      {
        survivorId: "p2",
        merges: [{ mergedId: "p1", rule: "same-email", confidence: 1 }],
      },
    ]);
  });

  it("#4604 people: with no IdP subject the survivor is the row of the higher-priority source, then the newer, then the smaller id", () => {
    const at = (d: string) => new Date(`${d}T00:00:00Z`);
    const m = matchPeople([
      cand("a1", {
        oldIds: ["k:1"],
        source: "directual",
        modifiedAt: at("2024-01-01"),
      }),
      cand("a2", {
        oldIds: ["k:1"],
        source: "bubble",
        modifiedAt: at("2020-01-01"),
      }),
      cand("b1", { oldIds: ["k:2"], modifiedAt: at("2020-01-01") }),
      cand("b2", { oldIds: ["k:2"], modifiedAt: at("2024-01-01") }),
      cand("c1", { oldIds: ["k:3"] }),
      cand("c2", { oldIds: ["k:3"] }),
    ]);
    expect(m.groups.map((g) => g.survivorId)).toEqual(["a2", "b2", "c1"]);
    expect(SOURCE_PRIORITY.slice(0, 3)).toEqual([
      "bubble",
      "directual",
      "intake-2024",
    ]);
  });

  it("#4604 people: transitive auto pairs form one group, each merged row carrying the rule that brought it in", () => {
    const m = matchPeople([
      cand("p1", { emails: ["x@example.test"], oldIds: ["k:1"] }),
      cand("p2", { emails: ["x@example.test"] }),
      cand("p3", { oldIds: ["k:1"] }),
    ]);
    expect(m.groups).toEqual([
      {
        survivorId: "p1",
        merges: [
          { mergedId: "p2", rule: "same-email", confidence: 1 },
          { mergedId: "p3", rule: "same-old-id", confidence: 1 },
        ],
      },
    ]);
  });

  it("#4604 people: an auto pair that would put a queued-only relation into one group stays queued (group-conflict)", () => {
    const FULL = { ...NAME, patronymic: "Тестович" };
    const PHONE = "+79000004604";
    // p1–p2 on a phone of three people (queued); p1–p3 and p3–p2 exact
    // e-mails would join them transitively.
    const m = matchPeople([
      cand("p1", { name: FULL, phones: [PHONE], emails: ["a@example.test"] }),
      cand("p2", { name: FULL, phones: [PHONE], emails: ["b@example.test"] }),
      cand("p3", { emails: ["a@example.test", "b@example.test"] }),
      cand("p4", { name: { ...FULL, given: "Другий" }, phones: [PHONE] }),
      cand("p5", { name: { ...FULL, given: "Третий" }, phones: [PHONE] }),
    ]);
    expect(pairOf(m.pairs, "p1", "p2")).toMatchObject({
      decision: "queued",
      held: "shared-phone",
    });
    expect(pairOf(m.pairs, "p1", "p3")).toMatchObject({ decision: "auto" });
    expect(pairOf(m.pairs, "p2", "p3")).toMatchObject({
      rule: "same-email",
      decision: "queued",
      held: "group-conflict",
    });
    expect(m.groups).toEqual([
      {
        survivorId: "p1",
        merges: [{ mergedId: "p3", rule: "same-email", confidence: 1 }],
      },
    ]);
  });

  it("#4604 people: two IdP rows are never joined through a third row", () => {
    const m = matchPeople([
      cand("p1", {
        emails: ["a@example.test"],
        hasIdpSubject: true,
        verifiedEmails: ["a@example.test"],
      }),
      cand("p2", {
        emails: ["b@example.test"],
        hasIdpSubject: true,
        verifiedEmails: ["b@example.test"],
      }),
      cand("p3", { emails: ["a@example.test", "b@example.test"] }),
    ]);
    expect(m.groups).toHaveLength(1);
    expect(m.groups[0]!.survivorId).toBe("p1");
    expect(pairOf(m.pairs, "p2", "p3")).toMatchObject({
      decision: "queued",
      held: "group-conflict",
    });
  });

  it("#4604 people: the output is identical for any order of the input", () => {
    const at = (d: string) => new Date(`${d}T00:00:00Z`);
    const FULL = { ...NAME, patronymic: "Тестович" };
    const input = [
      cand("p1", { name: FULL, emails: ["a@example.test"], phones: ["+7900"] }),
      cand("p2", { name: FULL, emails: ["b@example.test"], phones: ["+7900"] }),
      cand("p3", { emails: ["a@example.test", "b@example.test"] }),
      cand("p4", { name: FULL, birthDate: "1980-01-02", source: "directual" }),
      cand("p5", {
        name: FULL,
        birthDate: "1980-01-02",
        modifiedAt: at("2022-02-02"),
      }),
      cand("p6", { oldIds: ["k:1"], hasIdpSubject: true }),
      cand("p7", { oldIds: ["k:1"] }),
    ];
    const expected = matchPeople(input);
    let seed = 4604;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 20; i++) {
      const shuffled = [...input].sort(() => rnd() - 0.5);
      expect(matchPeople(shuffled)).toEqual(expected);
    }
    expect(expected.pairs.length).toBeGreaterThan(3);
  });
});

describe("#4604 people: a live account takes in only rows with their own verified pair to it", () => {
  const FULL = { ...NAME, patronymic: "Тестович" };
  const live = cand("p1", {
    emails: ["e1@example.test"],
    hasIdpSubject: true,
    verifiedEmails: ["e1@example.test"],
  });
  // p1 = L (live, verified e1, no name); p2 = X (e1 + name + birth date);
  // p3 = Y (e2 + the same name + birth date) — L and Y never match.
  const x = cand("p2", {
    emails: ["e1@example.test"],
    name: FULL,
    birthDate: "1980-01-02",
  });
  const y = cand("p3", {
    emails: ["e2@example.test"],
    name: FULL,
    birthDate: "1980-01-02",
  });

  it("#4604 people: L–X verified, X–Y by name + birth date → only X joins L; L–Y is queued (indirect-to-live-account) and X–Y is not merged", () => {
    const m = matchPeople([live, x, y]);
    expect(m.groups).toEqual([
      {
        survivorId: "p1",
        merges: [{ mergedId: "p2", rule: "same-email", confidence: 1 }],
      },
    ]);
    expect(pairOf(m.pairs, "p1", "p2")).toMatchObject({ decision: "auto" });
    expect(pairOf(m.pairs, "p1", "p3")).toEqual({
      a: "p1",
      b: "p3",
      rule: "full-name-birth-date",
      confidence: 0.95,
      decision: "queued",
      held: "indirect-to-live-account",
    });
    expect(pairOf(m.pairs, "p2", "p3")).toMatchObject({
      rule: "full-name-birth-date",
      decision: "queued",
      held: "indirect-to-live-account",
    });
  });

  it("#4604 people: the rows held back from a live account form their own group when they still have auto pairs among themselves", () => {
    const z = cand("p4", { emails: ["e2@example.test"], source: "directual" });
    const m = matchPeople([live, x, y, z]);
    expect(m.groups).toEqual([
      {
        survivorId: "p1",
        merges: [{ mergedId: "p2", rule: "same-email", confidence: 1 }],
      },
      {
        survivorId: "p3",
        merges: [{ mergedId: "p4", rule: "same-email", confidence: 1 }],
      },
    ]);
    // Z's relation to L carries the weakest link of its best path (X–Y).
    expect(pairOf(m.pairs, "p1", "p4")).toMatchObject({
      rule: "full-name-birth-date",
      confidence: 0.95,
      decision: "queued",
      held: "indirect-to-live-account",
    });
    expect(pairOf(m.pairs, "p3", "p4")).toMatchObject({ decision: "auto" });
  });

  it("#4604 people: a chain where every row has its own verified pair with the live account merges whole, each row on its direct pair", () => {
    const PHONE = "+79000004604";
    const m = matchPeople([
      cand("p1", {
        emails: ["e1@example.test"],
        phones: [PHONE],
        name: FULL,
        hasIdpSubject: true,
        verifiedEmails: ["e1@example.test"],
        verifiedPhones: [PHONE],
      }),
      cand("p2", {
        emails: ["e1@example.test"],
        name: FULL,
        birthDate: "1980-01-02",
      }),
      cand("p3", { phones: [PHONE], name: FULL, birthDate: "1980-01-02" }),
    ]);
    expect(m.groups).toEqual([
      {
        survivorId: "p1",
        merges: [
          { mergedId: "p2", rule: "same-email", confidence: 1 },
          { mergedId: "p3", rule: "phone-surname", confidence: 0.95 },
        ],
      },
    ]);
    expect(m.pairs.every((p) => p.held !== "indirect-to-live-account")).toBe(
      true,
    );
  });

  it("#4604 people: the split is identical for any order of the input", () => {
    const input = [
      live,
      x,
      y,
      cand("p4", { emails: ["e2@example.test"], source: "directual" }),
      cand("p5", { oldIds: ["k:5"] }),
      cand("p6", { oldIds: ["k:5"] }),
    ];
    const expected = matchPeople(input);
    let seed = 4490;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 20; i++)
      expect(matchPeople([...input].sort(() => rnd() - 0.5))).toEqual(expected);
    expect(expected.groups).toHaveLength(3);
  });
});

describe("#4604 people: an undone merge is never auto-merged again", () => {
  it("#4604 people: a pair with an undone merge (either direction) is queued (undone-merge), keeping its own rule", () => {
    const input = [
      cand("p1", { oldIds: ["k:1"] }),
      cand("p2", { oldIds: ["k:1"] }),
    ];
    for (const [survivorId, mergedId] of [
      ["p1", "p2"],
      ["p2", "p1"],
    ] as const) {
      const m = matchPeople(input, {
        undoneMerges: [
          { survivorId, mergedId, rule: "same-old-id", confidence: 1 },
        ],
      });
      expect(m.pairs).toEqual([
        {
          a: "p1",
          b: "p2",
          rule: "same-old-id",
          confidence: 1,
          decision: "queued",
          held: "undone-merge",
        },
      ]);
      expect(m.groups).toEqual([]);
    }
  });

  it("#4604 people: an undone merge of two rows that are no pair this run is still queued and blocks their transitive join", () => {
    // p1–p3 and p2–p3 are exact e-mails; p1–p2 match on nothing, but a
    // reviewer undid their merge.
    const m = matchPeople(
      [
        cand("p1", { emails: ["a@example.test"] }),
        cand("p2", { emails: ["b@example.test"] }),
        cand("p3", { emails: ["a@example.test", "b@example.test"] }),
      ],
      {
        undoneMerges: [
          {
            survivorId: "p1",
            mergedId: "p2",
            rule: "same-email",
            confidence: 1,
          },
        ],
      },
    );
    expect(pairOf(m.pairs, "p1", "p2")).toMatchObject({
      decision: "queued",
      held: "undone-merge",
    });
    expect(m.groups).toHaveLength(1);
    expect(pairOf(m.pairs, "p2", "p3")).toMatchObject({
      held: "group-conflict",
    });
  });

  it("#4604 people: undone merges of rows outside the candidates are ignored", () => {
    const m = matchPeople([cand("p1", { oldIds: ["k:1"] })], {
      undoneMerges: [
        {
          survivorId: "p1",
          mergedId: "zz",
          rule: "same-old-id",
          confidence: 1,
        },
      ],
    });
    expect(m.pairs).toEqual([]);
  });
});

describe("#4604 people: survivorship", () => {
  const at = (d: string) => new Date(`${d}T00:00:00Z`);
  const v = (
    value: string,
    over: Partial<FieldValue<string>> = {},
  ): FieldValue<string> => ({
    value,
    confirmed: false,
    modifiedAt: null,
    source: "bubble",
    rowId: "r1",
    ...over,
  });
  const opts = {
    key: (s: string) => s,
    completeness: (s: string) => s.length,
    isEmpty: (s: string) => s === "",
  };

  it("#4604 people: a confirmed value beats a newer one; the loser is returned, not dropped", () => {
    const r = survive(
      [
        v("old", { confirmed: true, modifiedAt: at("2020-01-01") }),
        v("new", { modifiedAt: at("2024-01-01"), rowId: "r2" }),
      ],
      opts,
    );
    expect(r.winner?.value).toBe("old");
    expect(r.losers.map((l) => l.value)).toEqual(["new"]);
  });

  it("#4604 people: a newer value beats a more complete one", () => {
    const r = survive(
      [
        v("long-value", { modifiedAt: at("2020-01-01") }),
        v("short", { modifiedAt: at("2024-01-01"), rowId: "r2" }),
      ],
      opts,
    );
    expect(r.winner?.value).toBe("short");
  });

  it("#4604 people: at the same time a more complete value wins; then the source priority breaks the tie", () => {
    expect(
      survive([v("ab"), v("abc", { rowId: "r2" })], opts).winner?.value,
    ).toBe("abc");
    expect(
      survive(
        [
          v("xyz", { source: "intake-2024" }),
          v("abc", { source: "directual", rowId: "r2" }),
          v("def", { source: "getcourse", rowId: "r3" }),
        ],
        opts,
      ).winner?.value,
    ).toBe("abc");
  });

  it("#4859: times of one minute give no order between sources — the source priority decides; inside one source the second does", () => {
    const time = (s: string) => new Date(`2022-08-02T10:${s}Z`);
    const bubble = v("bubble", { modifiedAt: time("15:00") });
    const web = (value: string, s: string, rowId: string) =>
      v(value, { source: "directual", modifiedAt: time(s), rowId });
    const won = (...values: FieldValue<string>[]) =>
      survive(values, { ...opts, completeness: () => 0 }).winner?.value;
    expect(won(web("web", "15:59", "r2"), bubble)).toBe("bubble");
    expect(won(web("web", "16:00", "r2"), bubble)).toBe("web");
    expect(won(web("a", "15:10", "r2"), web("b", "15:40", "r3"))).toBe("b");
    // One order whatever the input order is, across a minute border too.
    const three = [bubble, web("a", "15:59", "r2"), web("b", "16:01", "r3")];
    for (const [i, j, k] of [
      [0, 1, 2],
      [1, 2, 0],
      [2, 0, 1],
      [2, 1, 0],
    ] as const)
      expect(won(three[i]!, three[j]!, three[k]!)).toBe("b");
  });

  it("#4604 people: empty values never win and equal values are one loser", () => {
    const r = survive(
      [v(""), v("abc", { rowId: "r2" }), v("ab", { rowId: "r3" }), v("ab")],
      opts,
    );
    expect(r.winner?.value).toBe("abc");
    expect(r.losers.map((l) => l.value)).toEqual(["ab"]);
  });

  it("#4604 people: per person field — a confirmed e-mail of the older row wins, the newer row's phone wins, the fuller name wins", () => {
    const r = personSurvivorship([
      cand("p1", {
        emails: ["old@example.test"],
        phones: ["+79000000001"],
        name: { ...NAME, patronymic: "Тестович" },
        modifiedAt: at("2020-01-01"),
        confirmed: ["email"],
      }),
      cand("p2", {
        emails: ["new@example.test"],
        phones: ["+79000000002"],
        name: NAME,
        modifiedAt: at("2020-01-01"),
        source: "directual",
      }),
      cand("p3", {
        phones: ["+79000000003"],
        modifiedAt: at("2024-01-01"),
        source: "intake-2024",
      }),
    ]);
    expect(r.email.winner?.value).toBe("old@example.test");
    expect(r.email.losers.map((l) => l.value)).toEqual(["new@example.test"]);
    expect(r.phone.winner?.value).toBe("+79000000003");
    expect(r.phone.losers.map((l) => l.value)).toEqual([
      "+79000000001",
      "+79000000002",
    ]);
    expect(r.name.winner?.value).toEqual({ ...NAME, patronymic: "Тестович" });
  });

  it("#4895: a name of a patronymic alone never wins over one with a surname or a given name, however new; alone it is still the name", () => {
    const alone = { surname: "", given: "", patronymic: "Пробович" };
    const newest = cand("p9", {
      name: alone,
      modifiedAt: at("2024-01-01"),
      confirmed: ["name"],
    });
    const won = (name: typeof NAME) =>
      personSurvivorship([
        cand("p1", { name, modifiedAt: at("2020-01-01") }),
        newest,
      ]).name;
    for (const name of [
      NAME,
      { ...NAME, given: "" },
      { ...NAME, surname: "" },
    ]) {
      expect(won(name).winner?.value).toEqual(name);
      expect(won(name).losers.map((l) => l.value)).toEqual([alone]);
    }
    expect(personSurvivorship([newest]).name.winner?.value).toEqual(alone);
  });
});

describe("#4604 people: tightened rules (owner decision 2026-12-10)", () => {
  const PHONE = "+79000004604";
  const FULL = { ...NAME, patronymic: "Тестович" };
  const SWAPPED = { ...FULL, surname: FULL.given, given: FULL.surname };

  it(`#4604 people: a full name carried by more than ${PLACEHOLDER_NAME_MAX_HOLDERS} candidates is a placeholder — it makes no pair and is counted`, () => {
    const many = Array.from(
      { length: PLACEHOLDER_NAME_MAX_HOLDERS + 1 },
      (_, i) =>
        cand(`p${String(i).padStart(4, "0")}`, {
          // every second holder has the parts swapped: one placeholder all the same
          name: i % 2 === 0 ? FULL : SWAPPED,
          birthDate: "1980-01-02",
          phones: i < 2 ? [PHONE] : [],
        }),
    );
    const m = matchPeople(many);
    expect(m.pairs).toEqual([]);
    expect(m.placeholderNameRows).toBe(PLACEHOLDER_NAME_MAX_HOLDERS + 1);
    expect(matchCounts(many.length, m).placeholderNameRows).toBe(
      PLACEHOLDER_NAME_MAX_HOLDERS + 1,
    );
    // At the limit the name is still a name.
    const atLimit = matchPeople(many.slice(0, PLACEHOLDER_NAME_MAX_HOLDERS));
    expect(atLimit.placeholderNameRows).toBe(0);
    expect(pairOf(atLimit.pairs, "p0000", "p0002")).toMatchObject({
      rule: "full-name-birth-date",
      decision: "auto",
    });
  });

  it("#4604 people: surname and given name swapped on one phone count as an equal name — phone-surname at the exact-name score", () => {
    const exact = matchPeople([
      cand("p1", { phones: [PHONE], name: FULL }),
      cand("p2", { phones: [PHONE], name: FULL }),
    ]);
    const swapped = matchPeople([
      cand("p1", { phones: [PHONE], name: FULL }),
      cand("p2", { phones: [PHONE], name: SWAPPED }),
    ]);
    expect(pairOf(swapped.pairs, "p1", "p2")).toEqual(
      pairOf(exact.pairs, "p1", "p2"),
    );
    expect(pairOf(swapped.pairs, "p1", "p2")).toMatchObject({
      rule: "phone-surname",
      decision: "auto",
    });
  });

  it("#4604 people: a swapped name counts for the full-name rules too", () => {
    const m = matchPeople([
      cand("p1", { name: FULL, birthDate: "1980-01-02" }),
      cand("p2", { name: SWAPPED, birthDate: "1980-01-02" }),
    ]);
    expect(pairOf(m.pairs, "p1", "p2")).toMatchObject({
      rule: "full-name-birth-date",
      confidence: 0.95,
      decision: "auto",
    });
  });

  it("#4604 people: a swap never turns a never-auto reason into auto (shared phone, unverified identifier)", () => {
    const shared = matchPeople([
      cand("p1", { phones: [PHONE], name: FULL }),
      cand("p2", { phones: [PHONE], name: SWAPPED }),
      cand("p3", { phones: [PHONE], name: { ...FULL, given: "Другий" } }),
      cand("p4", { phones: [PHONE], name: { ...FULL, given: "Третий" } }),
    ]);
    expect(pairOf(shared.pairs, "p1", "p2")).toMatchObject({
      decision: "queued",
      held: "shared-phone",
    });
    const live = matchPeople([
      cand("p1", { phones: [PHONE], name: FULL, hasIdpSubject: true }),
      cand("p2", { phones: [PHONE], name: SWAPPED }),
    ]);
    expect(pairOf(live.pairs, "p1", "p2")).toMatchObject({
      decision: "queued",
      held: "unverified-identifier",
    });
  });

  it("#4604 people: two different known birth dates are provably different people — no pair whatever else matches, counted distinct", () => {
    const m = matchPeople([
      cand("p1", {
        emails: ["x@example.test"],
        phones: [PHONE],
        name: FULL,
        birthDate: "1980-01-02",
      }),
      cand("p2", {
        emails: ["x@example.test"],
        name: FULL,
        birthDate: "1981-03-04",
      }),
    ]);
    expect(m.pairs).toEqual([]);
    expect(m.groups).toEqual([]);
    expect(m.distinct).toBe(1);
    expect(matchCounts(2, m).distinct).toBe(1);
    // One birth date missing is no evidence either way.
    const oneMissing = matchPeople([
      cand("p1", { emails: ["x@example.test"], birthDate: "1980-01-02" }),
      cand("p2", { emails: ["x@example.test"] }),
    ]);
    expect(pairOf(oneMissing.pairs, "p1", "p2")).toMatchObject({
      rule: "same-email",
      decision: "auto",
    });
    expect(oneMissing.distinct).toBe(0);
  });

  it("#4604 people: the same old id is one source record — differing birth dates do not split it", () => {
    const m = matchPeople([
      cand("p1", { oldIds: ["bubble:users:1"], birthDate: "1980-01-02" }),
      cand("p2", {
        oldIds: ["bubble:users:1"],
        birthDate: "1981-03-04",
        source: "directual",
      }),
    ]);
    expect(pairOf(m.pairs, "p1", "p2")).toMatchObject({
      rule: "same-old-id",
      decision: "auto",
    });
    expect(m.distinct).toBe(0);
  });

  /**
   * The bridge: 1 and 2 carry two different birth dates; 4 (no birth date)
   * shares an e-mail with each; 3 makes the phone shared. The union must not
   * put 1 and 2 into one group through 4: the weaker join is queued.
   */
  const bridge = () => [
    cand("p1", {
      name: FULL,
      birthDate: "1980-01-01",
      emails: ["a@example.test"],
      phones: [PHONE],
    }),
    cand("p2", {
      name: FULL,
      birthDate: "1990-05-05",
      emails: ["b@example.test"],
      phones: [PHONE],
    }),
    cand("p3", {
      name: { surname: "Петротестов", given: "Пётр", patronymic: "" },
      phones: [PHONE],
    }),
    cand("p4", { name: FULL, emails: ["a@example.test", "b@example.test"] }),
  ];

  it("#4604 people: no auto group ever holds two different known birth dates — a bridge row's second join is queued (group-conflict)", () => {
    const m = matchPeople(bridge());
    const groupOf = (id: string) =>
      m.groups.find(
        (g) => g.survivorId === id || g.merges.some((x) => x.mergedId === id),
      );
    expect(groupOf("p1")).toBeDefined();
    expect(groupOf("p1")).not.toBe(groupOf("p2"));
    expect(m.groups).toEqual([
      {
        survivorId: "p1",
        merges: [{ mergedId: "p4", rule: "same-email", confidence: 1 }],
      },
    ]);
    expect(pairOf(m.pairs, "p2", "p4")).toMatchObject({
      rule: "same-email",
      decision: "queued",
      held: "group-conflict",
    });
    // One phone and one full name: the two birth dates are for a person to judge.
    expect(pairOf(m.pairs, "p1", "p2")).toMatchObject({
      decision: "queued",
      held: "phone-name-conflict",
    });
    expect(m.distinct).toBe(0);
  });

  it("#4604 people: the birth-date bridge result is identical for any order of the input", () => {
    const rows = bridge();
    const expected = matchPeople(rows);
    for (const order of [
      [3, 2, 1, 0],
      [1, 3, 0, 2],
      [2, 0, 3, 1],
      [3, 0, 1, 2],
    ])
      expect(matchPeople(order.map((i) => rows[i]!))).toEqual(expected);
  });

  it("#4604 people: rows tied by the same old id stay one record in a group even with two birth dates", () => {
    const m = matchPeople([
      cand("p1", { oldIds: ["bubble:users:1"], birthDate: "1980-01-02" }),
      cand("p2", {
        oldIds: ["bubble:users:1"],
        birthDate: "1981-03-04",
        emails: ["a@example.test"],
        source: "directual",
      }),
      cand("p3", { emails: ["a@example.test"], source: "intake-2024" }),
    ]);
    expect(m.groups).toEqual([
      {
        survivorId: "p1",
        merges: [
          { mergedId: "p2", rule: "same-old-id", confidence: 1 },
          { mergedId: "p3", rule: "same-email", confidence: 1 },
        ],
      },
    ]);
  });

  it("#4604 people: a placeholder phone is no matching key — no pair, no shared-phone hold, counted — and stays the person's phone", () => {
    const BEAUTIFUL = "+79129129129";
    const rows = [
      cand("p1", { phones: [BEAUTIFUL], name: FULL }),
      cand("p2", { phones: [BEAUTIFUL], name: FULL }),
      cand("p3", { phones: [BEAUTIFUL, PHONE], name: FULL }),
      cand("p4", { phones: [PHONE], name: FULL }),
    ];
    const m = matchPeople(rows);
    expect(pairOf(m.pairs, "p1", "p2")).toBeUndefined();
    expect(pairOf(m.pairs, "p1", "p3")).toBeUndefined();
    // The placeholder does not make p3's real phone shared: p3–p4 stays auto.
    expect(pairOf(m.pairs, "p3", "p4")).toMatchObject({
      rule: "phone-surname",
      decision: "auto",
    });
    expect(m.placeholderPhoneRows).toBe(3);
    expect(matchCounts(rows.length, m).placeholderPhoneRows).toBe(3);
    // The stored value is untouched: the one holder keeps the number.
    expect(personSurvivorship([rows[0]!]).phone.winner?.value).toBe(BEAUTIFUL);
  });

  it("#4604 people: a placeholder name is blank for matching only — the stored name survives", () => {
    const rows = Array.from(
      { length: PLACEHOLDER_NAME_MAX_HOLDERS + 1 },
      (_, i) => cand(`p${String(i).padStart(4, "0")}`, { name: FULL }),
    );
    expect(matchPeople(rows).placeholderNameRows).toBe(rows.length);
    expect(personSurvivorship([rows[0]!]).name.winner?.value).toEqual(FULL);
  });
});

describe("#4604 people: a rejected register pair is never queued again and never merged", () => {
  it("#4604 people: the rejected pair leaves the output and still blocks a transitive join", () => {
    const m = matchPeople(
      [
        cand("p1", { emails: ["a@example.test"] }),
        cand("p2", { emails: ["a@example.test", "b@example.test"] }),
        cand("p3", { emails: ["b@example.test"] }),
      ],
      { rejectedPairs: [{ a: "p2", b: "p1" }] },
    );
    expect(pairOf(m.pairs, "p1", "p2")).toBeUndefined();
    expect(pairOf(m.pairs, "p2", "p3")).toMatchObject({ decision: "auto" });
    expect(
      m.groups.every((g) => !g.merges.some((x) => x.mergedId === "p1")),
    ).toBe(true);
    expect(m.groups.some((g) => g.survivorId === "p1")).toBe(false);
  });
});

describe("#4490 people: a shared phone counts people, not source records", () => {
  const PHONE = "+79000004490";
  const phone = { phones: [PHONE], name: NAME };
  const bubble = cand("b1", { ...phone, oldIds: ["bubble:users:1"] });
  const web = cand("d1", {
    ...phone,
    oldIds: ["bubble:users:1"],
    emails: ["doc@example.test"],
    source: "directual",
  });
  const allUsers = cand("i1", {
    ...phone,
    emails: ["Doc@example.test"],
    source: "intake-2024",
  });
  const loose = cand("l1", { ...phone, source: "intake-2024" });
  const grouped = (m: ReturnType<typeof matchPeople>) =>
    m.groups.map((g) =>
      [g.survivorId, ...g.merges.map((x) => x.mergedId)].sort(),
    );
  const heldAs = (m: ReturnType<typeof matchPeople>, a: string, b: string) =>
    pairOf(m.pairs, a, b)?.held;

  it("#4490 people: one person in three bases plus a loose row with the same phone and name → one group, in any input order", () => {
    const rows = [bubble, web, allUsers, loose];
    const m = matchPeople(rows);
    expect(grouped(m)).toEqual([["b1", "d1", "i1", "l1"]]);
    expect(m.pairs.filter((p) => p.decision === "queued")).toEqual([]);
    for (const order of [
      [...rows].reverse(),
      [loose, bubble, allUsers, web],
      [allUsers, loose, web, bubble],
    ])
      expect(matchPeople(order)).toEqual(m);
  });

  it("#4490 people: three different people on one phone stay held", () => {
    const m = matchPeople([
      bubble,
      web,
      cand("x1", { ...phone, name: { ...NAME, given: "Анна" } }),
      cand("x2", { ...phone, name: { ...NAME, given: "Анна" } }),
      cand("y1", { ...phone, name: { ...NAME, given: "Пётр" } }),
    ]);
    expect(grouped(m)).toEqual([["b1", "d1"]]);
    expect(heldAs(m, "x1", "x2")).toBe("shared-phone");
  });

  it("#4490 people: two people of two surnames on one phone stay held, however many records the first one has", () => {
    const m = matchPeople([
      bubble,
      { ...web, name: { ...NAME, surname: "Иначев" } },
      loose,
    ]);
    expect(grouped(m)).toEqual([["b1", "d1"]]);
    expect(heldAs(m, "b1", "l1")).toBe("shared-phone");
  });

  it("#4490 people: one person whose own records carry two surnames is not two people on the phone", () => {
    const m = matchPeople([
      bubble,
      { ...web, name: { ...NAME, surname: "Иначев" } },
      { ...allUsers, name: NAME },
    ]);
    expect(grouped(m)).toEqual([["b1", "d1", "i1"]]);
  });

  it("#4490 people: records of one e-mail held apart by different birth dates — directly or over a bridge row — are separate holders", () => {
    const e = { ...phone, emails: ["doc@example.test"] };
    const first = cand("p1", { ...e, birthDate: "1970-01-05" });
    const second = cand("p2", { ...e, birthDate: "1980-01-05" });
    const bridge = cand("p3", { emails: ["doc@example.test"] });
    for (const rows of [
      [first, second, loose],
      [first, second, bridge, loose],
    ]) {
      const m = matchPeople(rows);
      expect(heldAs(m, "l1", "p1")).toBe("shared-phone");
      expect(heldAs(m, "l1", "p2")).toBe("shared-phone");
    }
  });

  it("#4490 people: records a reviewer rejected, or whose merge was undone, are separate holders", () => {
    const rows = [bubble, web, loose];
    expect(grouped(matchPeople(rows))).toEqual([["b1", "d1", "l1"]]);
    const rejected = matchPeople(rows, {
      rejectedPairs: [{ a: "d1", b: "b1" }],
    });
    const undone = matchPeople(rows, {
      undoneMerges: [
        {
          survivorId: "b1",
          mergedId: "d1",
          rule: "same-old-id",
          confidence: 1,
        },
      ],
    });
    for (const m of [rejected, undone]) {
      expect(m.groups).toEqual([]);
      expect(heldAs(m, "b1", "l1")).toBe("shared-phone");
      expect(heldAs(m, "d1", "l1")).toBe("shared-phone");
    }
  });

  it("#4490 people: a live account keeps the record count — its verified phone on three records joins nobody", () => {
    const live = cand("a1", {
      ...phone,
      hasIdpSubject: true,
      verifiedPhones: [PHONE],
    });
    const m = matchPeople([live, bubble, web]);
    expect(heldAs(m, "a1", "b1")).toBe("shared-phone");
    expect(heldAs(m, "a1", "d1")).toBe("shared-phone");
    expect(grouped(m)).toEqual([["b1", "d1"]]);
  });

  it("#4490 people: a live account is one holder with a record only on an e-mail verified on it", () => {
    const account = (verified: boolean) =>
      cand("a1", {
        ...phone,
        emails: ["doc@example.test"],
        hasIdpSubject: true,
        verifiedEmails: verified ? ["doc@example.test"] : [],
      });
    // Not verified: the record is queued against the account.
    const open = matchPeople([
      account(false),
      allUsers,
      loose,
      cand("z1", { ...phone, name: { ...NAME, given: "Пётр" } }),
      cand("z2", { ...phone, name: { ...NAME, given: "Павел" } }),
    ]);
    expect(heldAs(open, "i1", "l1")).toBe("shared-phone");
    expect(heldAs(open, "a1", "i1")).toBe("unverified-identifier");
    // Verified: the record joins the account, the loose row still does not.
    const joined = matchPeople([account(true), allUsers, loose]);
    expect(grouped(joined)).toEqual([["a1", "i1"]]);
    expect(heldAs(joined, "a1", "l1")).toBe("shared-phone");
  });
});

describe("#4490 people: the per-row pair index changes no result", () => {
  it("#4490 people: on a dense mixed input every merged row carries the pair a full scan of the auto pairs finds", () => {
    // A fixed linear congruential sequence: the same input on every run.
    let seed = 4490;
    const roll = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const rows = Array.from({ length: 400 }, (_, i) => {
      const live = roll(8) === 0;
      const emails = roll(3) === 0 ? [] : [`m${roll(150)}@example.test`];
      const phones = roll(2) === 0 ? [] : [`+7900123${4000 + roll(150)}`];
      return cand(`r${String(i).padStart(3, "0")}`, {
        oldIds: roll(3) === 0 ? [`bubble:users:${roll(80)}`] : [],
        emails,
        phones,
        name: { ...NAME, surname: `Квазитестов${roll(60)}` },
        birthDate: roll(4) === 0 ? `19${70 + roll(3)}-01-05` : null,
        hasIdpSubject: live,
        verifiedEmails: live && roll(2) === 0 ? emails : [],
        verifiedPhones: live && roll(2) === 0 ? phones : [],
      });
    });
    const m = matchPeople(rows);
    const liveIds = new Set(
      rows.filter((r) => r.hasIdpSubject).map((r) => r.id),
    );
    const rules: readonly PeopleRule[] = [
      "same-old-id",
      "same-email",
      "phone-surname",
      "full-name-birth-date",
      "full-name-settlement-specialty",
    ];
    const auto = m.pairs.filter((p) => p.decision === "auto");
    for (const g of m.groups) {
      const inside = new Set([
        g.survivorId,
        ...g.merges.map((x) => x.mergedId),
      ]);
      for (const merge of g.merges) {
        const strongest = auto
          .filter(
            (p) =>
              inside.has(p.a) &&
              inside.has(p.b) &&
              (p.a === merge.mergedId || p.b === merge.mergedId) &&
              (!liveIds.has(g.survivorId) ||
                p.a === g.survivorId ||
                p.b === g.survivorId),
          )
          .sort(
            (p, q) =>
              q.confidence - p.confidence ||
              rules.indexOf(p.rule) - rules.indexOf(q.rule),
          )[0]!;
        expect(merge).toEqual({
          mergedId: merge.mergedId,
          rule: strongest.rule,
          confidence: strongest.confidence,
        });
      }
    }
    // The input does exercise both kinds of group.
    const ofLive = m.groups.filter((g) => liveIds.has(g.survivorId));
    expect(ofLive.length).toBeGreaterThan(5);
    expect(m.groups.length - ofLive.length).toBeGreaterThan(20);
    expect(m.groups.some((g) => g.merges.length > 2)).toBe(true);
  });
});

describe("#4861 people: the holders of a phone who carry one full name are one holder", () => {
  const PHONE = "+79000004861";
  const row = (id: string, over: Partial<PersonCandidate> = {}) =>
    cand(id, {
      phones: [PHONE],
      name: NAME,
      emails: [`${id}@example.test`],
      ...over,
    });
  const groups = (m: ReturnType<typeof matchPeople>) =>
    m.groups.map((g) =>
      [g.survivorId, ...g.merges.map((x) => x.mergedId)].sort(),
    );
  const held = (m: ReturnType<typeof matchPeople>) =>
    m.pairs.map((p) => `${p.a}-${p.b}:${p.held ?? "auto"}`);
  const patronymic = (v: string) => ({ name: { ...NAME, patronymic: v } });

  it("#4861 people: three accounts of one name on one phone, each tied to another by one more field, are one person, the name exchanged in one of them", () => {
    const m = matchPeople([
      row("a", { birthDate: "1980-01-01" }),
      row("b", { ...patronymic("Ильич"), birthDate: "1980-01-01" }),
      row("c", {
        name: {
          surname: NAME.given,
          given: NAME.surname,
          patronymic: "Ильич",
        },
      }),
    ]);
    expect(groups(m)).toEqual([["a", "b", "c"]]);
  });

  it("#4861 people: a patronymic or birth date in common joins two of them; the third, with nothing beside the phone and the name, is queued", () => {
    for (const same of [patronymic("Ильич"), { birthDate: "1980-01-01" }]) {
      const m = matchPeople([row("a", same), row("b", same), row("c")]);
      expect(groups(m)).toEqual([["a", "b"]]);
      expect(held(m)).toContain("a-c:shared-phone");
      expect(held(m)).toContain("b-c:shared-phone");
    }
  });

  it("#4861 people: a settlement or a specialty in common joins nobody on a shared phone, relatives may share both", () => {
    for (const same of [
      { settlementId: "settlement-1" },
      { specialtyIds: ["specialty-1"] },
    ]) {
      const m = matchPeople([row("a", same), row("b", same), row("c")]);
      expect(groups(m)).toEqual([]);
      expect(held(m)).toContain("a-b:shared-phone");
    }
  });

  it("#4861 people: the field in common may stand on a record of the holder that does not have the phone", () => {
    const m = matchPeople([
      row("a", { emails: ["one@example.test"] }),
      row("a2", {
        emails: ["one@example.test"],
        phones: [],
        birthDate: "1980-01-01",
      }),
      row("b", { birthDate: "1980-01-01" }),
      row("c"),
    ]);
    expect(groups(m)).toEqual([["a", "a2", "b"]]);
  });

  it("#4861 people: two patronymics, birth dates or genders among the holders of one name keep each a holder of its own", () => {
    for (const [one, two] of [
      [patronymic("Ильич"), patronymic("Львович")],
      [{ birthDate: "1980-01-01" }, { birthDate: "1981-01-01" }],
      [{ gender: "male" as const }, { gender: "female" as const }],
    ]) {
      const m = matchPeople([row("a", one), row("b", two), row("c")]);
      expect(groups(m)).toEqual([]);
      expect(held(m)).toContain("a-c:shared-phone");
      expect(held(m)).toContain("b-c:shared-phone");
    }
  });

  it("#4861 people: what contradicts may stand on a record of the holder that does not have the phone", () => {
    const m = matchPeople([
      row("a", { emails: ["one@example.test"] }),
      row("a2", {
        emails: ["one@example.test"],
        phones: [],
        birthDate: "1980-01-01",
      }),
      row("b", { birthDate: "1981-01-01" }),
      row("c"),
    ]);
    expect(groups(m)).toEqual([["a", "a2"]]);
    expect(held(m)).toContain("a-c:shared-phone");
  });

  it("#4861 people: two relatives of one full name on a family's phone, with no patronymic or birth date, stay apart and are queued", () => {
    const m = matchPeople([
      row("grandfather"),
      row("grandson"),
      row("mother", { name: { ...NAME, given: "Анна" } }),
    ]);
    expect(groups(m)).toEqual([]);
    expect(held(m)).toEqual(["grandfather-grandson:shared-phone"]);
  });

  it("#4861 people: a family on one phone stays separate people, and their phone stays shared", () => {
    const m = matchPeople([
      row("husband"),
      row("son", { name: { ...NAME, given: "Пётр" } }),
      row("wife", {
        name: { surname: "Квазитестова", given: "Анна", patronymic: "" },
      }),
      row("wife2", {
        name: { surname: "Квазитестова", given: "Анна", patronymic: "" },
      }),
    ]);
    expect(groups(m)).toEqual([]);
    expect(held(m)).toEqual(["wife-wife2:shared-phone"]);
  });

  it("#4861 people: for a pair with a live account every row still counts", () => {
    const m = matchPeople([
      row("a", {
        hasIdpSubject: true,
        source: "external",
        verifiedPhones: [PHONE],
      }),
      row("b", patronymic("Ильич")),
      row("c", patronymic("Ильич")),
    ]);
    expect(held(m)).toEqual([
      "a-b:shared-phone",
      "a-c:shared-phone",
      "b-c:auto",
    ]);
  });
});

describe("#4861 people: one phone and one full name with a contradiction", () => {
  const PHONE = "+79000004862";
  const row = (id: string, over: Partial<PersonCandidate> = {}) =>
    cand(id, { phones: [PHONE], name: NAME, ...over });
  const patronymic = (v: string) => ({ name: { ...NAME, patronymic: v } });

  it("#4861 people: different patronymics or birth dates are a queued pair with its own reason, never an automatic one", () => {
    for (const [one, two, confidence] of [
      [patronymic("Ильич"), patronymic("Львович"), 0.7],
      [{ birthDate: "1980-01-01" }, { birthDate: "1981-01-01" }, 0.7],
      [
        { ...patronymic("Ильич"), birthDate: "1980-01-01" },
        { ...patronymic("Ильич"), birthDate: "1981-01-01" },
        0.75,
      ],
      [
        { ...patronymic("Ильич"), birthDate: "1980-01-01" },
        { ...patronymic("Львович"), birthDate: "1981-01-01" },
        0.5,
      ],
    ] as const) {
      const m = matchPeople([row("a", one), row("b", two)]);
      expect(m.groups).toEqual([]);
      expect(m.distinct).toBe(0);
      expect(m.pairs).toEqual([
        {
          a: "a",
          b: "b",
          rule: "phone-surname",
          confidence,
          decision: "queued",
          held: "phone-name-conflict",
        },
      ]);
    }
  });

  it("#4861 people: the two are not joined through a third record by a probable rule", () => {
    const m = matchPeople([
      row("a", { ...patronymic("Ильич"), birthDate: "1980-01-01" }),
      row("b", patronymic("Львович")),
      cand("c", { name: NAME, birthDate: "1980-01-01", phones: [PHONE] }),
    ]);
    expect(m.groups).toHaveLength(1);
    expect(m.groups[0]!.merges).toHaveLength(1);
  });

  it("#4861 people: records the exact keys prove one person stay one, two spellings of the patronymic or not", () => {
    const m = matchPeople([
      row("a", { ...patronymic("Ильич"), oldIds: ["bubble:users:1"] }),
      cand("b", { oldIds: ["bubble:users:1"], emails: ["one@example.test"] }),
      row("c", { ...patronymic("Илич"), emails: ["one@example.test"] }),
    ]);
    expect(m.groups).toHaveLength(1);
    expect(m.groups[0]!.merges).toHaveLength(2);
    expect(m.pairs.every((p) => p.decision === "auto")).toBe(true);
  });
});
