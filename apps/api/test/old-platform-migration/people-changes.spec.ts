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
  type Known,
  type Trace,
  type AssociationRow,
  type WorkplaceRow,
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
const knows = (
  traces: ReadonlyMap<string, Trace> = new Map(),
  over: Partial<Known> = {},
): Known => ({
  traces,
  medOrganisations: new Map(),
  associations: new Map(),
  settlementRegions: new Map(),
  ...over,
});
const none = knows();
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
      workplaceAdded: 0,
      workplaceAddedLinked: 0,
      workplaceLink: 0,
      workplaceRelinked: 0,
      workplaceUnlinked: 0,
      workplacePosition: 0,
      workplacePositionOnly: 0,
      membershipAdded: 0,
      membershipAddedLinked: 0,
      membershipLink: 0,
      membershipRelinked: 0,
      membershipUnlinked: 0,
      oldPlatformPerson: 1,
      oldRegisteredAt: 0,
      crosswalkAdded: 1,
      crosswalkUpdated: 0,
    });
    const traces = new Map([
      [full.id, { userId: "u1", modifiedAt: full.modifiedAt }],
    ]);
    expect(isEmpty(changesOf(p, applied(empty, p, c), knows(traces)))).toBe(
      true,
    );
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
        knows(new Map([[full.id, { userId, modifiedAt }]])),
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

describe("#4607 workplaces of an account", () => {
  const ALPHA = { id: "org-a", regionId: "reg-1" };
  const region = new Map([
    ["set-1", "reg-1"],
    ["set-2", "reg-2"],
  ]);
  const crosswalk = (
    organisations: Record<
      string,
      | { id: string; regionId: string | null }
      | {
          byRegion: ReadonlyMap<string, { id: string; onlyIn: string | null }>;
        }
      | null
    >,
  ) =>
    knows(new Map([[full.id, { userId: "u1", modifiedAt: full.modifiedAt }]]), {
      medOrganisations: new Map(Object.entries(organisations)),
      settlementRegions: region,
    });
  const works = (
    workplaces: (typeof full)["workplaces"],
    over: Partial<typeof full> = {},
  ) => person({ ...full, workplaces, ...over });
  const row = (over: Partial<WorkplaceRow> = {}): WorkplaceRow => ({
    id: "wp-1",
    medOrganisationId: null,
    sourceText: "Альфа",
    source: "migration",
    active: true,
    ...over,
  });
  const listed = works([
    { text: null, position: "Доцент" },
    { text: "Альфа", position: "Врач" },
    { text: "Бета", position: null },
  ]);

  it("#4607 §2.1: an account with no row gets the whole list — the first workplace is primary, a row with a position only never is nor is it matched; the second set is empty", () => {
    const known = crosswalk({ Альфа: ALPHA });
    const c = changesOf(listed, empty, known);
    expect(c.workplaces).toEqual([
      {
        sourceText: null,
        position: "Доцент",
        medOrganisationId: null,
        isPrimary: false,
      },
      {
        sourceText: "Альфа",
        position: "Врач",
        medOrganisationId: "org-a",
        isPrimary: true,
      },
      {
        sourceText: "Бета",
        position: null,
        medOrganisationId: null,
        isPrimary: false,
      },
    ]);
    expect(writesOf(c)).toMatchObject({
      workplaceAdded: 3,
      workplaceAddedLinked: 1,
      workplacePosition: 1,
      workplacePositionOnly: 1,
      workplaceLink: 0,
    });
    const after = applied(empty, listed, c);
    expect(isEmpty(changesOf(listed, after, known))).toBe(true);
  });

  it("#4607: an account with any row — a doctor's or a retired one — gets no new one", () => {
    for (const held of [
      row({ source: "doctor", sourceText: null, medOrganisationId: "org-x" }),
      row({ active: false }),
    ]) {
      const c = changesOf(
        listed,
        { ...empty, workplaces: [held] },
        crosswalk({ Альфа: ALPHA }),
      );
      expect(c.workplaces).toEqual([]);
      expect(c.workplaceLinks).toEqual([]);
    }
  });

  it("#4607 §2.20: the link of a stored row follows the crosswalk — added, replaced, cleared; a text the crosswalk does not hold clears nothing", () => {
    const links = (
      held: WorkplaceRow,
      organisations: Parameters<typeof crosswalk>[0],
    ) => {
      const c = changesOf(
        works([]),
        { ...empty, workplaces: [held] },
        crosswalk(organisations),
      );
      const w = writesOf(c);
      return [
        c.workplaceLinks.map((l) => l.medOrganisationId),
        [w.workplaceLink, w.workplaceRelinked, w.workplaceUnlinked],
      ];
    };
    const linked = row({ medOrganisationId: "org-a" });
    expect(links(row(), { Альфа: ALPHA })).toEqual([["org-a"], [1, 0, 0]]);
    expect(links(linked, { Альфа: { id: "org-b", regionId: null } })).toEqual([
      ["org-b"],
      [0, 1, 0],
    ]);
    expect(links(linked, { Альфа: null })).toEqual([[null], [0, 0, 1]]);
    for (const [held, organisations] of [
      [linked, { Альфа: ALPHA }],
      [linked, {}],
      [row(), { Альфа: null }],
      [row({ sourceText: null }), { Альфа: ALPHA }],
      [row({ source: "doctor" }), { Альфа: ALPHA }],
      [{ ...linked, source: "doctor" as const }, { Альфа: null }],
      [{ ...linked, active: false }, { Альфа: null }],
    ] as const)
      expect(links(held, organisations)).toEqual([[], [0, 0, 0]]);
  });

  it("#4607 §2.20: an organisation of another region than the doctor's settlement is refused, new row and stored one; the same region or an unknown one is not", () => {
    const at = (regionId: string | null, who = listed, a = empty) =>
      changesOf(who, a, crosswalk({ Альфа: { id: "org-a", regionId } }));
    const alpha = (c: ReturnType<typeof at>) => [
      c.workplaces.find((w) => w.sourceText === "Альфа")!.medOrganisationId,
      c.workplaceLinksRefused,
    ];
    // The settlement this very set writes: `set-1` of `reg-1`.
    expect(alpha(at("reg-1"))).toEqual(["org-a", 0]);
    expect(alpha(at("reg-2"))).toEqual([null, 1]);
    expect(alpha(at(null))).toEqual(["org-a", 0]);
    const homeless = works(listed.workplaces, { settlement: null });
    expect(alpha(at("reg-2", homeless))).toEqual(["org-a", 0]);
    // The account's own settlement comes before the planned one.
    const own = {
      ...empty,
      settlementId: "set-2",
      settlementRegionId: "reg-2",
    };
    expect(alpha(at("reg-2", listed, own))).toEqual(["org-a", 0]);
    expect(alpha(at("reg-1", listed, own))).toEqual([null, 1]);

    const stored = {
      ...own,
      workplaces: [row({ medOrganisationId: "org-a" })],
    };
    const c = at("reg-1", listed, stored);
    expect(c.workplaceLinks).toEqual([
      { row: stored.workplaces[0], medOrganisationId: null },
    ]);
    expect(c.workplaceLinksRefused).toBe(1);
    // Counted the same when nothing is left to change.
    const again = at("reg-1", listed, applied(stored, listed, c));
    expect(again.workplaceLinks).toEqual([]);
    expect(again.workplaceLinksRefused).toBe(1);
  });

  it("#4860 §2.20: a name the crosswalk leaves queued is linked by the doctor's region — new row and stored one; in another region or with none known it is not", () => {
    const known = crosswalk({
      Альфа: {
        byRegion: new Map([["reg-1", { id: "org-a", onlyIn: null }]]),
      },
    });
    const alpha = (c: ReturnType<typeof changesOf>) =>
      c.workplaces.find((w) => w.sourceText === "Альфа")!.medOrganisationId;
    // The settlement this very set writes: `set-1` of `reg-1`.
    const c = changesOf(listed, empty, known);
    expect(alpha(c)).toBe("org-a");
    expect(isEmpty(changesOf(listed, applied(empty, listed, c), known))).toBe(
      true,
    );
    const elsewhere = {
      ...empty,
      settlementId: "set-2",
      settlementRegionId: "reg-2",
    };
    const away = changesOf(listed, elsewhere, known);
    expect([alpha(away), away.workplaceLinksRefused]).toEqual([null, 0]);
    const homeless = works(listed.workplaces, { settlement: null });
    expect(alpha(changesOf(homeless, empty, known))).toBeNull();

    const stored = (over: Partial<WorkplaceRow>) =>
      changesOf(
        listed,
        { ...empty, workplaces: [row(over)] },
        known,
      ).workplaceLinks.map((l) => l.medOrganisationId);
    expect(stored({})).toEqual(["org-a"]);
    expect(stored({ medOrganisationId: "org-a" })).toEqual([]);
    expect(stored({ source: "doctor" })).toEqual([]);
  });

  it("#4860 §2.20: a company is linked only for a doctor of its own town — by the settlement this set writes and by the stored one", () => {
    const linked = (onlyIn: string, a: AccountState, p = listed) =>
      changesOf(
        p,
        a,
        crosswalk({
          Альфа: { byRegion: new Map([["reg-1", { id: "org-a", onlyIn }]]) },
        }),
      ).workplaces.find((w) => w.sourceText === "Альфа")!.medOrganisationId;
    expect(linked("set-1", empty)).toBe("org-a");
    expect(linked("set-9", empty)).toBeNull();
    const chosen = {
      ...empty,
      settlementId: "set-9",
      settlementRegionId: "reg-1",
    };
    expect(linked("set-9", chosen)).toBe("org-a");
    expect(linked("set-1", chosen)).toBeNull();
  });

  it("#4607: a position the crosswalk does not hold keeps the whole list back; an account that has a row waits for nothing", () => {
    const undecided = works([
      { text: "Альфа", position: "Врач" },
      { text: "Бета", position: null, undecided: true },
    ]);
    const c = changesOf(undecided, empty, crosswalk({ Альфа: ALPHA }));
    expect(c.workplaces).toEqual([]);
    expect(c.workplacesHeld).toBe(true);
    const c2 = changesOf(
      undecided,
      { ...empty, workplaces: [row()] },
      crosswalk({}),
    );
    expect(c2.workplacesHeld).toBe(false);
  });
});

describe("#4608 association marks of an account", () => {
  const crosswalk = (associations: Record<string, string | null>) =>
    knows(new Map([[full.id, { userId: "u1", modifiedAt: full.modifiedAt }]]), {
      associations: new Map(Object.entries(associations)),
    });
  const marked = (...associations: string[]) =>
    person({ ...full, associations });
  const row = (over: Partial<AssociationRow> = {}): AssociationRow => ({
    id: "m-1",
    organisationId: null,
    sourceText: "Альфа",
    source: "migration",
    active: true,
    ...over,
  });
  /** The set over the stored rows, whatever their order; the set after it is empty and counts the same. */
  const over = (
    rows: readonly AssociationRow[],
    associations: Record<string, string | null>,
    who = marked(),
  ) => {
    const results = [rows, [...rows].reverse()].map((associationRows) => {
      const account = { ...empty, associations: associationRows };
      const known = crosswalk(associations);
      const c = changesOf(who, account, known);
      const after = applied(account, who, c);
      const again = changesOf(who, after, known);
      expect([again.associations, again.associationLinks]).toEqual([[], []]);
      expect(again.associationLinksTaken).toBe(c.associationLinksTaken);
      const w = writesOf(c);
      return {
        added: c.associations,
        links: Object.fromEntries(
          c.associationLinks.map((l) => [l.row.id, l.organisationId]),
        ),
        counts: [w.membershipLink, w.membershipRelinked, w.membershipUnlinked],
        taken: c.associationLinksTaken,
      };
    });
    expect(results[1]).toEqual(results[0]);
    return results[0]!;
  };
  const nothing = { added: [], links: {}, counts: [0, 0, 0], taken: 0 };

  it("#4608 §2.4: an account with no row gets the whole list, unmatched marks with their text alone; the second set is empty", () => {
    const who = marked("Бета", "Альфа", "Гамма");
    const known = crosswalk({ Альфа: "org-a", Гамма: null });
    const c = changesOf(who, empty, known);
    expect(c.associations).toEqual([
      { sourceText: "Бета", organisationId: null },
      { sourceText: "Альфа", organisationId: "org-a" },
      { sourceText: "Гамма", organisationId: null },
    ]);
    expect(writesOf(c)).toMatchObject({
      membershipAdded: 3,
      membershipAddedLinked: 1,
      membershipLink: 0,
    });
    const after = applied(empty, who, c);
    expect(isEmpty(changesOf(who, after, known))).toBe(true);
    // Another old person of the same account finds the list written.
    expect(changesOf(marked("Дельта"), after, known).associations).toEqual([]);
    expect(
      changesOf(who, { ...empty, closed: true }, known).associations,
    ).toEqual([]);
  });

  it("#4608 §2.4: a mark of a new list whose organisation an earlier mark takes is written with its text alone and counted on every run; a corrected match links it", () => {
    // The order of the list decides, not the text.
    const who = marked("Бета", "Альфа", "Гамма");
    const same = crosswalk({ Альфа: "org-a", Бета: "org-a", Гамма: null });
    const c = changesOf(who, empty, same);
    expect(c.associations).toEqual([
      { sourceText: "Бета", organisationId: "org-a" },
      { sourceText: "Альфа", organisationId: null },
      { sourceText: "Гамма", organisationId: null },
    ]);
    expect(c.associationLinksTaken).toBe(1);
    expect(writesOf(c)).toMatchObject({
      membershipAdded: 3,
      membershipAddedLinked: 1,
    });

    const after = applied(empty, who, c);
    const again = changesOf(who, after, same);
    expect(isEmpty(again)).toBe(true);
    expect(again.associationLinksTaken).toBe(1);

    const corrected = changesOf(
      who,
      after,
      crosswalk({ Альфа: "org-b", Бета: "org-a", Гамма: null }),
    );
    expect(
      corrected.associationLinks.map((l) => [
        l.row.sourceText,
        l.organisationId,
      ]),
    ).toEqual([["Альфа", "org-b"]]);
    expect(corrected.associationLinksTaken).toBe(0);
  });

  it("#4608: an account with any association-member row — a doctor's, an organisation's or a revoked one — gets no new one", () => {
    for (const held of [
      row({ source: "doctor", sourceText: null, organisationId: "org-x" }),
      row({ source: "organisation", organisationId: "org-x" }),
      row({ active: false }),
    ])
      expect(over([held], { Бета: "org-b" }, marked("Бета"))).toEqual(nothing);
  });

  it("#4608 §2.20: the link of a stored row follows the crosswalk — added, replaced, cleared; a text the crosswalk does not hold clears nothing; other rows stay", () => {
    const linked = row({ organisationId: "org-a" });
    expect(over([row()], { Альфа: "org-a" })).toMatchObject({
      links: { "m-1": "org-a" },
      counts: [1, 0, 0],
    });
    expect(over([linked], { Альфа: "org-b" })).toMatchObject({
      links: { "m-1": "org-b" },
      counts: [0, 1, 0],
    });
    expect(over([linked], { Альфа: null })).toMatchObject({
      links: { "m-1": null },
      counts: [0, 0, 1],
    });
    for (const [held, associations] of [
      [linked, { Альфа: "org-a" }],
      [linked, {}],
      [row(), { Альфа: null }],
      [row({ source: "doctor" }), { Альфа: "org-a" }],
      [{ ...linked, source: "organisation" as const }, { Альфа: null }],
      [{ ...linked, active: false }, { Альфа: "org-b" }],
    ] as const)
      expect(over([held], associations)).toEqual(nothing);
  });

  it("#4608 §2.4: an organisation another active row holds is not linked twice — whoever holds it keeps it, the other row stands with its text and is counted on every run", () => {
    const beta = (more: Partial<AssociationRow> = {}) =>
      row({ id: "m-2", sourceText: "Бета", ...more });
    const both = { Альфа: "org-a", Бета: "org-a" };
    // The doctor's own row; a revoked one holds nothing.
    const own = row({
      id: "d-1",
      source: "doctor",
      sourceText: null,
      organisationId: "org-a",
    });
    expect(over([own, beta()], both)).toEqual({ ...nothing, taken: 1 });
    expect(over([{ ...own, active: false }, beta()], both)).toMatchObject({
      links: { "m-2": "org-a" },
      taken: 0,
    });
    // A row whose text the crosswalk does not hold keeps its link.
    expect(
      over([row({ organisationId: "org-a" }), beta()], { Бета: "org-a" }),
    ).toEqual({ ...nothing, taken: 1 });
    // The one that holds it wins over the first by text.
    expect(over([row(), beta({ organisationId: "org-a" })], both)).toEqual({
      ...nothing,
      taken: 1,
    });
    // Nobody holds it: the first by text, whatever the order of the rows.
    expect(over([row(), beta()], both)).toEqual({
      added: [],
      links: { "m-1": "org-a" },
      counts: [1, 0, 0],
      taken: 1,
    });
    // A link the crosswalk no longer gives is cleared all the same.
    expect(over([own, beta({ organisationId: "org-b" })], both)).toEqual({
      added: [],
      links: { "m-2": null },
      counts: [0, 0, 1],
      taken: 1,
    });
  });

  it("#4608: two rows exchange organisations; a row takes the one another row leaves", () => {
    const rows = [
      row({ organisationId: "org-a" }),
      row({ id: "m-2", sourceText: "Бета", organisationId: "org-b" }),
    ];
    expect(over(rows, { Альфа: "org-b", Бета: "org-a" })).toEqual({
      added: [],
      links: { "m-1": "org-b", "m-2": "org-a" },
      counts: [0, 2, 0],
      taken: 0,
    });
    expect(over(rows, { Альфа: "org-b", Бета: null })).toEqual({
      added: [],
      links: { "m-1": "org-b", "m-2": null },
      counts: [0, 1, 1],
      taken: 0,
    });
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
