import { ServiceUnavailableException } from "@nestjs/common";
import { describe, expect, it } from "vitest";

import { IdpUnavailableError } from "../../src/auth/idp/idp.types.js";
import {
  applied,
  changesOf,
  isEmpty,
  newAccount,
  writesOf,
  type AccountState,
  type Trace,
} from "../../src/old-platform-migration/people/people-changes.js";
import { accountPairs } from "../../src/old-platform-migration/people/people-pairs.js";
import { planPeople } from "../../src/old-platform-migration/people/people-plan.js";
import {
  AccountClaimed,
  failureClass,
  isUnavailable,
} from "../../src/old-platform-migration/people/people-writer.js";
import { record } from "./people-fixtures.js";

const B = "bubble:users";
const A = "intake-2024:all_users";
const on = (day: string) => new Date(`${day}T00:00:00Z`);
const name = (surname: string, given: string, patronymic = "") => ({
  surname,
  given,
  patronymic,
});

const full = record(B, "b1", {
  email: "a@x.example",
  phone: "+79160304050",
  extraEmails: ["extra@x.example"],
  extraPhones: ["+79160304051"],
  name: name("Пробова", "Анна", "Ильинична"),
  birthDate: "1970-01-05",
  gender: "female",
  settlement: { text: "Тестоград", id: "set-1" },
  social: { telegram: "https://t.me/a" },
  specialtyIds: ["sp-1", "sp-2"],
  createdAt: on("2023-01-01"),
  modifiedAt: on("2024-01-01"),
});
const person = (...records: ReturnType<typeof record>[]) =>
  planPeople({ records, accounts: [], crosswalk: new Map() }).persons[0]!;
const p = person(full);
const empty = newAccount("u1", "a@x.example");
const none = new Map<string, Trace>();
const of = (a: Partial<AccountState>, who = p) =>
  changesOf(who, { ...empty, ...a }, none);

describe("#4490 change set of an account", () => {
  it("#4490: an empty account gets every value; the set over its own result is empty", () => {
    const c = of({});
    expect(writesOf(c)).toEqual({
      surname: 1,
      firstName: 1,
      patronymic: 1,
      birthDate: 1,
      gender: 1,
      settlementText: 1,
      settlementLink: 1,
      settlementRelinked: 0,
      settlementUnlinked: 0,
      socialLinks: 1,
      contactEmail: 1,
      contactPhone: 2,
      specialtyPrimary: 1,
      specialtyAdditional: 1,
      oldPlatformPerson: 1,
      oldRegisteredAt: 0,
      crosswalkAdded: 1,
      crosswalkUpdated: 0,
    });
    const traces = new Map([
      [full.id, { userId: "u1", modifiedAt: full.modifiedAt }],
    ]);
    expect(isEmpty(changesOf(p, applied(empty, p, c), traces))).toBe(true);
  });

  it("#4490: a filled field stays — birth date, gender, a social link; another social link is added beside it", () => {
    const c = of({
      birthDate: "1980-02-02",
      gender: "male",
      socialLinks: { website: "https://a.example" },
    });
    expect(c.profile).not.toHaveProperty("birthDate");
    expect(c.profile).not.toHaveProperty("gender");
    expect(c.profile.socialLinks).toEqual({
      website: "https://a.example",
      telegram: "https://t.me/a",
    });
    expect(
      of({ socialLinks: { telegram: "https://t.me/b" } }).profile,
    ).not.toHaveProperty("socialLinks");
  });

  it("#4490: name parts are filled only beside agreeing ones and a display name with the same surname and given name, in either order", () => {
    const names = (a: Partial<AccountState>, who = p) => {
      const { profile, nameConflict } = of(a, who);
      const { surname, firstName, patronymic } = profile;
      return [surname, firstName, patronymic, nameConflict];
    };
    const all = ["Пробова", "Анна", "Ильинична", false];
    const conflict = [undefined, undefined, undefined, true];
    expect(names({ displayName: "анна пробова" })).toEqual(all);
    expect(names({ displayName: "Пробова Анна Ильинична" })).toEqual(all);
    expect(names({ surname: "ПРОБОВА" })).toEqual([
      undefined,
      "Анна",
      "Ильинична",
      false,
    ]);
    expect(names({ displayName: "Пробова Анна Львовна" })).toEqual(conflict);
    expect(names({ displayName: "Доктор" })).toEqual(conflict);
    expect(names({ surname: "Тестова" })).toEqual(conflict);
    expect(
      names({ surname: "Тестова", firstName: "Анна", patronymic: "Львовна" }),
    ).toEqual(conflict);
    const given = person(record(B, "b2", { name: name("", "Анна") }));
    expect(names({ displayName: "Анна" }, given)).toEqual([
      undefined,
      "Анна",
      undefined,
      false,
    ]);
    expect(names({ displayName: "Анна Тестова" }, given)).toEqual(conflict);
    // The account's surname is unknown to the old platform: no agreement.
    expect(names({ surname: "Тестова" }, given)).toEqual(conflict);
    expect(names({ firstName: "Анна", surname: "Тестова" }, given)).toEqual([
      undefined,
      undefined,
      undefined,
      false,
    ]);
  });

  // A patronymic-like word in the given-name field, as three people of the old base typed it.
  const ODD_NAMES = [
    name("Анна", "Абрамович", "Ивановна"),
    name("Иванов", "Петрович", "Иван"),
    name("Мамедов", "Али Вагиф оглы", "Вагиф"),
  ];
  const partsOf = (c: ReturnType<typeof of>) => [
    c.profile.surname,
    c.profile.firstName,
    c.profile.patronymic,
    c.nameConflict,
  ];

  it.each(ODD_NAMES)(
    "#4490: «$surname / $given / $patronymic» does not conflict with the display name made of it",
    (n) => {
      const who = person(record(B, "b3", { name: n }));
      const all = [n.surname, n.given, n.patronymic, false];
      for (const displayName of [
        `${n.surname} ${n.given}`,
        `${n.given} ${n.surname}`,
      ])
        expect(partsOf(of({ displayName }, who))).toEqual(all);
    },
  );

  it("#4490: a patronymic-like surname of a live account is matched as the surname first; a patronymic among the other words still tells another person", () => {
    const who = person(
      record(B, "b4", { name: name("Абрамович", "Анна", "Ивановна") }),
    );
    const all = ["Абрамович", "Анна", "Ивановна", false];
    const conflict = [undefined, undefined, undefined, true];
    expect(partsOf(of({ displayName: "Анна Абрамович" }, who))).toEqual(all);
    expect(
      partsOf(of({ displayName: "Абрамович Анна Ивановна" }, who)),
    ).toEqual(all);
    for (const displayName of [
      "Абрамович Анна Петровна",
      "Анна Петровна Абрамович",
      "Анна Иванова",
      "Вера Абрамович",
    ])
      expect(partsOf(of({ displayName }, who))).toEqual(conflict);
  });

  it("#4490: the settlement is one unit — the link is added later only beside the same text", () => {
    expect(of({ settlementSourceText: "Тестоград" }).profile).toMatchObject({
      settlementId: "set-1",
    });
    expect(
      of({ settlementSourceText: "Тестоград" }).profile,
    ).not.toHaveProperty("settlementSourceText");
    for (const a of [
      { settlementSourceText: "Другой" },
      { settlementId: "set-2" },
    ]) {
      expect(of(a).profile).not.toHaveProperty("settlementId");
      expect(of(a).profile).not.toHaveProperty("settlementSourceText");
    }
  });

  it("#4789: a link made from the same text follows the corrected book; counted apart, and a second set is empty", () => {
    const held = { settlementSourceText: "Тестоград", settlementId: "set-2" };
    const c = of(held);
    expect(c.profile.settlementId).toBe("set-1");
    expect(c.profile).not.toHaveProperty("settlementSourceText");
    expect(writesOf(c)).toMatchObject({
      settlementText: 0,
      settlementLink: 0,
      settlementRelinked: 1,
    });
    const again = of(applied({ ...empty, ...held }, p, c));
    expect(again.profile).not.toHaveProperty("settlementId");
    expect(writesOf(again)).toMatchObject({ settlementRelinked: 0 });
  });

  it("#4789: a link beside another text or none is a later choice and stays; a plan without a link clears nothing", () => {
    const unlinked = person(
      record(B, "b3", { settlement: { text: "Тестоград", id: null } }),
    );
    for (const c of [
      of({ settlementSourceText: "Другой", settlementId: "set-2" }),
      of({ settlementSourceText: null, settlementId: "set-2" }),
      of({ settlementSourceText: "", settlementId: "set-2" }),
      of(
        { settlementSourceText: "Тестоград", settlementId: "set-2" },
        unlinked,
      ),
    ]) {
      expect(c.profile).not.toHaveProperty("settlementId");
      expect(c.profile).not.toHaveProperty("settlementSourceText");
      expect(writesOf(c)).toMatchObject({ settlementRelinked: 0 });
    }
  });

  it("#4789: a person's choice clears the source text: neither a first link nor a corrected one is written over it", () => {
    const chosen = { settlementSourceText: null, settlementId: "set-own" };
    for (const id of ["set-1", "set-2", null]) {
      const c = of(
        chosen,
        person(record(B, "b4", { settlement: { text: "Тестоград", id } })),
      );
      expect(c.profile).not.toHaveProperty("settlementId");
      expect(c.profile).not.toHaveProperty("settlementSourceText");
    }
  });

  it("#4789: a stored link beside the plan's text is reported when the plan has no link for it, and stays", () => {
    const plan = (id: string | null) =>
      person(record(B, "b5", { settlement: { text: "Тестоград", id } }));
    const held = { settlementSourceText: "Тестоград", settlementId: "set-2" };
    const c = of(held, plan(null));
    expect(c.settlementUnsupported).toBe(true);
    expect(c.profile).not.toHaveProperty("settlementId");
    for (const other of [
      of(held, plan("set-1")),
      of({ ...held, settlementId: null }, plan(null)),
      of({ ...held, settlementSourceText: "Другой" }, plan(null)),
      of({ ...held, settlementSourceText: null }, plan(null)),
      of({ ...held, closed: true }, plan(null)),
    ])
      expect(other.settlementUnsupported).toBe(false);
  });

  it("#4789: a link whose text the crosswalk holds as no longer applied is cleared, the text stays; a second set is empty", () => {
    const withdrawn = person(
      record(B, "b6", {
        settlement: { text: "Тестоград", id: null, unapplied: true },
      }),
    );
    const held = { settlementSourceText: "Тестоград", settlementId: "set-2" };
    const c = of(held, withdrawn);
    expect(c.profile.settlementId).toBeNull();
    expect(c.profile).not.toHaveProperty("settlementSourceText");
    expect(c.settlementUnsupported).toBe(false);
    expect(writesOf(c)).toMatchObject({
      settlementText: 0,
      settlementLink: 0,
      settlementRelinked: 0,
      settlementUnlinked: 1,
    });
    expect(isEmpty(c)).toBe(false);
    for (const other of [
      of(applied({ ...empty, ...held }, withdrawn, c), withdrawn),
      of({ ...held, settlementSourceText: "Другой" }, withdrawn),
      of({ ...held, settlementSourceText: null }, withdrawn),
    ]) {
      expect(other.profile).not.toHaveProperty("settlementId");
      expect(writesOf(other)).toMatchObject({ settlementUnlinked: 0 });
    }
  });

  it("#4490: no second primary phone; the account's own e-mail is no contact, the planned one of an account with another e-mail is", () => {
    const c = of({
      email: "Extra@x.example",
      contacts: [{ kind: "phone", value: "+79990000000", isPrimary: true }],
    });
    expect(c.contacts).toEqual([
      { kind: "email", value: "a@x.example", isPrimary: false },
      { kind: "phone", value: "+79160304050", isPrimary: false },
      { kind: "phone", value: "+79160304051", isPrimary: false },
    ]);
  });

  it("#4490: a specialty the account ever held is not added again, and the first is primary only if no primary row ever was", () => {
    expect(
      of({ specialties: [{ specialtyId: "sp-1", role: "additional" }] })
        .specialties,
    ).toEqual([{ specialtyId: "sp-2", role: "additional" }]);
    expect(
      of({ specialties: [{ specialtyId: "sp-9", role: "primary" }] })
        .specialties,
    ).toEqual([
      { specialtyId: "sp-1", role: "additional" },
      { specialtyId: "sp-2", role: "additional" },
    ]);
  });

  it("#4490: old_platform_people keeps its row, only an empty date is filled; a closed account (deactivated or retired) gets nothing", () => {
    expect(of({ moved: { registeredAt: null } }).moved).toBe("date");
    expect(of({ moved: { registeredAt: on("2020-01-01") } }).moved).toBeNull();
    expect(isEmpty(of({ closed: true }))).toBe(true);
  });

  it("#4490: a traced record is updated only by a later source date and never re-pointed", () => {
    const traced = (userId: string, modifiedAt: Date | null) => {
      const c = changesOf(
        p,
        empty,
        new Map([[full.id, { userId, modifiedAt }]]),
      );
      return [c.tracesAdded.length, c.tracesUpdated.length, c.tracedElsewhere];
    };
    expect(traced("u1", on("2024-01-01"))).toEqual([0, 0, []]);
    expect(traced("u1", on("2024-02-01"))).toEqual([0, 0, []]);
    expect(traced("u1", on("2023-12-01"))).toEqual([0, 1, []]);
    expect(traced("u1", null)).toEqual([0, 1, []]);
    expect(traced("u2", null)).toEqual([0, 0, ["u2"]]);
  });
});

describe("#4490 pairs of accounts", () => {
  it("#4490: one row per two accounts, ordered, by the strongest pair; one account, no account and a retired one are only counted", () => {
    const pair = (a: string, b: string, confidence: number) => ({
      a,
      b,
      rule: "phone-surname" as const,
      confidence,
      decision: "queued" as const,
      held: "shared-phone" as const,
    });
    const accounts: Record<string, string> = {
      r1: "u2",
      r2: "u1",
      r3: "u2",
      r5: "gone",
    };
    const found = accountPairs(
      [
        pair("r1", "r2", 0.9),
        pair("r2", "r3", 0.95),
        pair("r1", "r3", 1),
        pair("r1", "r4", 1),
        pair("r1", "r5", 1),
      ],
      [["u3", "u1"]],
      (id) => accounts[id],
      (id) => id === "gone",
    );
    expect(found).toEqual({
      pairs: [
        {
          a: "u1",
          b: "u2",
          rule: "phone-surname",
          confidence: 0.95,
          held: "shared-phone",
        },
        {
          a: "u1",
          b: "u3",
          rule: "same-old-id",
          confidence: 1,
          held: "two-idp-subjects",
        },
      ],
      sameAccount: 1,
      withoutAccount: 2,
      repeated: 1,
    });
  });
});

describe("#4490 failures of a person", () => {
  const wrapped = (code: string) =>
    Object.assign(new Error("params: a@x.example"), {
      cause: Object.assign(new Error("a@x.example"), { code }),
    });

  it("#4490: a failure is named by its class and driver code, never by its message", () => {
    expect(failureClass(wrapped("23505"))).toBe("Error:23505");
    expect(failureClass(new TypeError("a@x.example"))).toBe("TypeError");
    expect(failureClass("a@x.example")).toBe("unknown");
    expect(failureClass(wrapped("a@x.example"))).toBe("Error");
  });

  it("#4490: an unreachable IdP or database is told from a refused person", () => {
    for (const err of [
      new ServiceUnavailableException(),
      new IdpUnavailableError(),
      wrapped("ECONNREFUSED"),
      wrapped("57P01"),
      new TypeError("fetch failed"),
      new Error("zitadel grant project role failed: HTTP 503"),
    ])
      expect(isUnavailable(err)).toBe(true);
    for (const err of [
      new AccountClaimed(),
      wrapped("23505"),
      new Error("zitadel grant project role failed: HTTP 403"),
      record(A, "a1"),
    ])
      expect(isUnavailable(err)).toBe(false);
  });
});
