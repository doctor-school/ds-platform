import { describe, expect, it } from "vitest";

import { speakersReport } from "../../src/old-platform-migration/speakers/speakers-report.js";
import {
  planSpeakers,
  type AccountRow,
  type ExpertRow,
  type PlanInput,
} from "../../src/old-platform-migration/speakers/speakers-plan.js";
import type { Speaker } from "../../src/old-platform-migration/speakers/speaker-records.js";

/** #4611 — old speakers + the experts in DS → the plan. Every person is made up. */
const name = (full: string) => {
  const [surname = "", given = "", patronymic = ""] = full.split(" ");
  return { surname, given, patronymic };
};
const speaker = (
  id: string,
  full: string,
  bubbleUser: string | null = null,
  over: Partial<Speaker> = {},
): Speaker => ({
  id,
  name: name(full),
  problem: null,
  credentials: "",
  hasUser: bubbleUser !== null,
  bubbleUser,
  createdAt: null,
  modifiedAt: null,
  ...over,
});
const expert = (
  id: string,
  full: string | null,
  accountId: string | null = null,
  over: Partial<ExpertRow> = {},
): ExpertRow => {
  const n = full === null ? null : name(full);
  return {
    id,
    familyName: n?.surname ?? null,
    givenName: n?.given ?? null,
    patronymic: n?.patronymic || null,
    credentials: null,
    status: "draft",
    version: 1,
    accountId,
    ...over,
  };
};
const account = (
  id: string,
  full = "Пробников Иван",
  open = true,
): AccountRow => {
  const n = name(full);
  return { id, surname: n.surname, given: n.given, open };
};

interface Case {
  speakers: Speaker[];
  experts?: ExpertRow[];
  accounts?: Record<string, AccountRow>;
  carried?: Record<string, string>;
  linkedBefore?: string[];
}
const input = (c: Case): PlanInput => ({
  speakers: c.speakers,
  experts: c.experts ?? [],
  accounts: new Map(Object.entries(c.accounts ?? {})),
  carried: new Map(
    Object.entries(c.carried ?? {}).map(([s, expertId]) => [
      s,
      { expertId, modifiedAt: null },
    ]),
  ),
  linkedBefore: new Set(c.linkedBefore ?? []),
});

/** The plan in short: expert (or the new expert's name) ← speakers, its link; pairs; reasons. */
function short(i: PlanInput) {
  const plan = planSpeakers(i);
  const label = (n: number) => {
    const t = plan.targets[n]!;
    return (
      t.expert?.id ??
      `+${[t.name!.surname, t.name!.given, t.name!.patronymic].join(" ").trim()}`
    );
  };
  return {
    // A side of a pair with nothing to write is left out.
    targets: plan.targets
      .map((t, n) => [label(n), t.traces.map((x) => x.id).join(), t.link])
      .filter(([, traces, link]) => traces !== "" || link !== null)
      .sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1)),
    pairs: plan.pairs
      .map((p) => [...[label(p.a), label(p.b)].sort(), p.held].join(" | "))
      .sort(),
    links: Object.fromEntries(
      plan.outcomes.map((o) => [o.speaker, o.reason ?? o.state]),
    ),
  };
}
/** The result does not depend on the order of any input. */
const run = (c: Case) => {
  const straight = short(input(c));
  const turned = short(
    input({
      ...c,
      speakers: [...c.speakers].reverse(),
      experts: [...(c.experts ?? [])].reverse(),
    }),
  );
  expect(turned).toEqual(straight);
  const r = speakersReport(
    { speakers: c.speakers.length },
    planSpeakers(input(c)),
    true,
  );
  const sum = (o: Record<string, number>) =>
    Object.values(o).reduce((a, b) => a + b, 0);
  const s = r.speakers;
  expect(s.created + s.reused + s.carried + sum(s.notCarried)).toBe(s.read);
  const l = r.links;
  expect(
    l.confirmed + sum(l.conflicts) + sum(l.withoutAccount) + l.notCarried,
  ).toBe(s.read);
  return straight;
};

const FULL = "Пробников Иван Тестович";

describe("#4611 speakers plan", () => {
  it("#4611: a new speaker becomes a draft linked to the account; no account — no link, with the reason", () => {
    expect(
      run({
        speakers: [
          speaker("s1", FULL, "u1"),
          speaker("s2", "Образцова Анна Тестовна"),
          speaker("s3", "Макетов Пётр Тестович", "u3"),
          speaker("s4", "Моделев Олег Тестович", "u4"),
          speaker("s5", "Шаблонов Глеб Тестович", null, { hasUser: true }),
        ],
        accounts: {
          u1: account("a1"),
          u4: account("a4", "Моделев Олег", false),
        },
      }),
    ).toEqual({
      targets: [
        ["+Макетов Пётр Тестович", "s3", null],
        ["+Моделев Олег Тестович", "s4", null],
        ["+Образцова Анна Тестовна", "s2", null],
        ["+Пробников Иван Тестович", "s1", "a1"],
        ["+Шаблонов Глеб Тестович", "s5", null],
      ],
      pairs: [],
      links: {
        s1: "linked",
        s2: "no-user",
        s3: "no-account",
        s4: "account-closed",
        s5: "user-not-found",
      },
    });
  });

  it("#4611: a speaker with no usable name is not carried", () => {
    expect(
      run({
        speakers: [
          speaker("s1", "", "u1", { name: null, problem: "name-incomplete" }),
        ],
        accounts: { u1: account("a1") },
      }),
    ).toEqual({
      targets: [],
      pairs: [],
      links: { s1: "name-incomplete" },
    });
  });

  it("#4611: the expert linked to the account is reused, whatever part of the name is missing or exchanged", () => {
    for (const held of [FULL, "Пробников Иван", "Иван Пробников", null])
      expect(
        run({
          speakers: [speaker("s1", FULL, "u1")],
          accounts: { u1: account("a1") },
          experts: [expert("e1", held, "a1"), expert("e2", FULL)],
        }),
      ).toMatchObject({
        targets: [["e1", "s1", null]],
        pairs: [],
        links: { s1: "confirmed" },
      });
  });

  it("#4611: the only expert of the same full name is reused and linked; ё and case do not matter", () => {
    expect(
      run({
        speakers: [speaker("s1", "Тестов Пётр Образцович", "u1")],
        accounts: { u1: account("a1", "Тестов Пётр") },
        experts: [expert("e1", "ТЕСТОВ Петр Образцович")],
      }),
    ).toMatchObject({
      targets: [["e1", "s1", "a1"]],
      pairs: [],
      links: { s1: "linked" },
    });
  });

  it("#4611: a patronymic missing on one side or on both is no proof — a draft and a pair", () => {
    for (const [mine, held] of [
      [FULL, "Пробников Иван"],
      ["Пробников Иван", FULL],
      ["Пробников Иван", "Пробников Иван"],
    ] as const)
      expect(
        run({ speakers: [speaker("s1", mine)], experts: [expert("e1", held)] }),
      ).toMatchObject({
        targets: [[`+${mine}`, "s1", null]],
        pairs: [`+${mine} | e1 | patronymic-missing`],
      });
    expect(
      run({
        speakers: [speaker("s1", FULL)],
        experts: [expert("e1", "Пробников Иван Образцович")],
      }).pairs,
    ).toEqual([]);
  });

  it("#4611: several experts of one full name — a draft and a pair with each; a retired one is no rival of an active one", () => {
    expect(
      run({
        speakers: [speaker("s1", FULL)],
        experts: [expert("e1", FULL), expert("e2", FULL)],
      }),
    ).toMatchObject({
      targets: [[`+${FULL}`, "s1", null]],
      pairs: [
        `+${FULL} | e1 | several-of-one-name`,
        `+${FULL} | e2 | several-of-one-name`,
      ],
    });
    expect(
      run({
        speakers: [speaker("s1", FULL)],
        experts: [
          expert("e1", FULL, null, { status: "retired" }),
          expert("e2", FULL),
        ],
      }).targets,
    ).toEqual([["e2", "s1", null]]);
  });

  it("#4611: an expert of the same name linked to another account is somebody else — a draft and a pair", () => {
    expect(
      run({
        speakers: [speaker("s1", FULL, "u1")],
        accounts: { u1: account("a1") },
        experts: [expert("e1", FULL, "a9")],
      }),
    ).toEqual({
      targets: [[`+${FULL}`, "s1", "a1"]],
      pairs: [`+${FULL} | e1 | another-account`],
      links: { s1: "linked" },
    });
  });

  it("#4611: a retired expert is reused and never linked", () => {
    expect(
      run({
        speakers: [speaker("s1", FULL, "u1")],
        accounts: { u1: account("a1") },
        experts: [expert("e1", FULL, null, { status: "retired" })],
      }),
    ).toEqual({
      targets: [["e1", "s1", null]],
      pairs: [],
      links: { s1: "expert-retired" },
    });
  });

  it("#4611: surname and given name exchanged against the account — the account's order", () => {
    expect(
      run({
        speakers: [speaker("s1", "Иван Пробников Тестович", "u1")],
        accounts: { u1: account("a1") },
      }).targets,
    ).toEqual([[`+${FULL}`, "s1", "a1"]]);
  });

  it("#4611: another surname on the account — no link; an account with no surname contradicts nothing", () => {
    expect(
      run({
        speakers: [
          speaker("s1", FULL, "u1"),
          speaker("s2", "Макетов Пётр Тестович", "u2"),
        ],
        accounts: {
          u1: account("a1", "Другов Иван"),
          u2: { id: "a2", surname: "", given: "", open: true },
        },
      }),
    ).toMatchObject({
      targets: [
        ["+Макетов Пётр Тестович", "s2", "a2"],
        [`+${FULL}`, "s1", null],
      ],
      links: { s1: "surname-differs", s2: "linked" },
    });
  });

  it("#4611: the account is linked to an expert of another name — no link and a pair", () => {
    expect(
      run({
        speakers: [speaker("s1", FULL, "u1")],
        accounts: { u1: account("a1") },
        experts: [expert("e1", "Макетов Пётр Тестович", "a1")],
      }),
    ).toEqual({
      targets: [[`+${FULL}`, "s1", null]],
      pairs: [`+${FULL} | e1 | one-account`],
      links: { s1: "account-linked-elsewhere" },
    });
  });

  it("#4611: two speakers of one account and one name are one expert; the fuller name stays", () => {
    expect(
      run({
        speakers: [
          speaker("s1", "Пробников Иван", "u1"),
          speaker("s2", "Иван Пробников Тестович", "u1"),
        ],
        accounts: { u1: account("a1") },
      }),
    ).toEqual({
      targets: [[`+${FULL}`, "s1,s2", "a1"]],
      pairs: [],
      links: { s1: "linked", s2: "linked" },
    });
  });

  it("#4611: two speakers of one account and different names are two experts, one pair, no link — on a re-run too", () => {
    const speakers = [
      speaker("s1", FULL, "u1"),
      speaker("s2", "Макетова Анна Тестовна", "u1"),
    ];
    const accounts = { u1: account("a1") };
    expect(run({ speakers, accounts })).toEqual({
      targets: [
        ["+Макетова Анна Тестовна", "s2", null],
        [`+${FULL}`, "s1", null],
      ],
      pairs: [`+Макетова Анна Тестовна | +${FULL} | one-account`],
      links: { s1: "account-shared", s2: "account-shared" },
    });
    expect(
      run({
        speakers,
        accounts,
        experts: [expert("e1", FULL), expert("e2", "Макетова Анна Тестовна")],
        carried: { s1: "e1", s2: "e2" },
      }),
    ).toEqual({
      targets: [],
      pairs: ["e1 | e2 | one-account"],
      links: { s1: "account-shared", s2: "account-shared" },
    });
  });

  it("#4611: two speakers of one full name — one expert unless their old users differ", () => {
    const accounts = { u1: account("a1"), u2: account("a2") };
    expect(
      run({
        speakers: [speaker("s1", FULL, "u1"), speaker("s2", FULL)],
        accounts,
      }).targets,
    ).toEqual([[`+${FULL}`, "s1,s2", "a1"]]);
    const apart = run({
      speakers: [
        speaker("s1", FULL, "u1"),
        speaker("s2", FULL, "u2"),
        speaker("s3", FULL),
      ],
      accounts,
    });
    expect(apart.targets).toHaveLength(3);
    expect(apart.pairs).toHaveLength(3);
    // Neither takes the one expert of their name: nothing says whose it is.
    expect(
      run({
        speakers: [speaker("s1", FULL, "u1"), speaker("s2", FULL, "u2")],
        accounts,
        experts: [expert("e1", FULL)],
      }).targets,
    ).toEqual([
      [`+${FULL}`, "s1", "a1"],
      [`+${FULL}`, "s2", "a2"],
    ]);
    // The same when one of them was carried by an earlier run.
    expect(
      run({
        speakers: [speaker("s1", FULL, "u1"), speaker("s2", FULL, "u2")],
        accounts: { u2: account("a2") },
        experts: [expert("e1", FULL)],
        carried: { s1: "e1" },
      }).targets,
    ).toEqual([[`+${FULL}`, "s2", "a2"]]);
  });

  it("#4611: an editor's link is kept: set, changed or cleared", () => {
    const c = (accountId: string | null, linkedBefore: string[]) =>
      run({
        speakers: [speaker("s1", FULL, "u1")],
        accounts: { u1: account("a1") },
        experts: [expert("e1", FULL, accountId)],
        carried: { s1: "e1" },
        linkedBefore,
      });
    for (const [accountId, state] of [
      ["a1", "confirmed"],
      ["a9", "expert-linked-elsewhere"],
      [null, "link-cleared"],
    ] as const)
      expect(c(accountId, ["e1"])).toEqual({
        targets: [],
        pairs: [],
        links: { s1: state },
      });
  });

  it("#4611: a carried expert is linked once the account appears; two accounts of one expert link none", () => {
    const speakers = [speaker("s1", FULL, "u1"), speaker("s2", FULL, "u2")];
    const base = {
      speakers,
      experts: [expert("e1", FULL)],
      carried: { s1: "e1", s2: "e1" },
    };
    expect(run(base).targets).toEqual([]);
    expect(run({ ...base, accounts: { u1: account("a1") } })).toMatchObject({
      targets: [["e1", "", "a1"]],
      links: { s1: "linked", s2: "no-account" },
    });
    expect(
      run({ ...base, accounts: { u1: account("a1"), u2: account("a2") } }),
    ).toMatchObject({
      targets: [],
      links: { s1: "several-accounts", s2: "several-accounts" },
    });
  });

  it("#4611: a reused draft gets its empty fields, once; a published card and a filled field keep their text", () => {
    const fills = (over: Partial<ExpertRow>, carried = {}) =>
      planSpeakers(
        input({
          speakers: [speaker("s1", FULL, "u1", { credentials: "д.т.н." })],
          accounts: { u1: account("a1") },
          experts: [expert("e1", "Пробников Иван", "a1", over)],
          carried,
        }),
      ).targets.map((t) => t.fill);
    expect(fills({})).toEqual([
      { patronymic: "Тестович", credentials: "д.т.н." },
    ]);
    expect(fills({ credentials: "к.т.н.", patronymic: "Тестович" })).toEqual([
      {},
    ]);
    expect(fills({ status: "published" })).toEqual([{}]);
    expect(fills({ status: "retired" })).toEqual([{}]);
    expect(fills({}, { s1: "e1" })).toEqual([]);
  });

  it("#4611: the regalia over the limit are counted, not cut; the newest speaker's are taken", () => {
    const day = (n: number) => new Date(Date.UTC(2024, 0, n));
    const plan = planSpeakers(
      input({
        speakers: [
          speaker("s1", FULL, "u1", {
            credentials: "старые",
            createdAt: day(1),
            modifiedAt: day(5),
          }),
          speaker("s2", FULL, "u1", {
            credentials: "новые",
            createdAt: day(2),
            modifiedAt: day(9),
          }),
          speaker("s3", "Макетов Пётр Тестович", null, {
            credentials: "я".repeat(501),
          }),
        ],
        accounts: { u1: account("a1") },
      }),
    );
    expect(plan.credentialsTooLong).toBe(1);
    expect(
      plan.targets.map((t) => [t.credentials, t.createdAt, t.updatedAt]),
    ).toEqual(
      expect.arrayContaining([
        ["новые", day(1), day(9)],
        [null, null, null],
      ]),
    );
  });

  const TURNED = "Иван Пробников Тестович";
  const published = { status: "published" } as const;

  it("#4611: an expert of the same full name is reused in the title's order and in the account's", () => {
    for (const [title, held, own] of [
      [FULL, FULL, "Иван Пробников"],
      [FULL, TURNED, "Иван Пробников"],
      [TURNED, FULL, "Пробников Иван"],
      [TURNED, TURNED, "Пробников Иван"],
    ] as const)
      expect(
        run({
          speakers: [speaker("s1", title, "u1")],
          accounts: { u1: account("a1", own) },
          experts: [expert("e1", held, null, published)],
        }),
      ).toEqual({
        targets: [["e1", "s1", "a1"]],
        pairs: [],
        links: { s1: "linked" },
      });
  });

  it("#4611: an exchanged name no account confirms is no proof — a draft and a pair, a retired expert included", () => {
    const nameless: AccountRow = { ...account("a1"), surname: "", given: "" };
    for (const [own, link] of [
      [null, null],
      [nameless, "a1"],
      // The account speaks for the title's order, not for the expert's.
      [account("a1", "Иван Пробников"), "a1"],
    ] as const)
      for (const status of ["published", "retired"] as const)
        expect(
          run({
            speakers: [speaker("s1", TURNED, own === null ? null : "u1")],
            accounts: own === null ? {} : { u1: own },
            experts: [expert("e1", FULL, null, { status })],
          }),
        ).toMatchObject({
          targets: [[`+${TURNED}`, "s1", link]],
          pairs: [`+${TURNED} | e1 | name-exchanged`],
        });
    expect(
      run({
        speakers: [speaker("s1", "Иван Пробников")],
        experts: [expert("e1", FULL)],
      }).pairs,
    ).toEqual(["+Иван Пробников | e1 | name-exchanged"]);
    expect(
      run({
        speakers: [speaker("s1", TURNED)],
        experts: [expert("e1", "Пробников Иван Образцович")],
      }).pairs,
    ).toEqual([]);
  });

  it("#4611: an expert of the same name in the title's order but on another account — a draft and a pair", () => {
    expect(
      run({
        speakers: [speaker("s1", FULL, "u1")],
        accounts: { u1: account("a1", "Иван Пробников") },
        experts: [expert("e1", FULL, "a9")],
      }),
    ).toEqual({
      targets: [[`+${TURNED}`, "s1", "a1"]],
      pairs: [`+${TURNED} | e1 | another-account`],
      links: { s1: "linked" },
    });
    // The account confirms the order, the patronymic is what is missing.
    expect(
      run({
        speakers: [speaker("s1", FULL, "u1")],
        accounts: { u1: account("a1", "Иван Пробников") },
        experts: [expert("e1", "Пробников Иван")],
      }).pairs,
    ).toEqual([`+${TURNED} | e1 | patronymic-missing`]);
  });

  it("#4611: two speakers of exchanged names are one expert only when the account confirms the exchange — on a later export too", () => {
    const confirmed = {
      speakers: [speaker("s1", FULL, "u1"), speaker("s2", FULL)],
      accounts: { u1: account("a1", "Иван Пробников") },
    };
    expect(run(confirmed)).toMatchObject({
      targets: [[`+${TURNED}`, "s1,s2", "a1"]],
      pairs: [],
    });
    expect(
      run({
        ...confirmed,
        experts: [expert("e1", TURNED, "a1")],
        carried: { s1: "e1" },
      }),
    ).toMatchObject({ targets: [["e1", "s2", null]], pairs: [] });
    // Nobody confirms it: no account, or an account that keeps the other's order.
    for (const user of [null, "u1"])
      expect(
        run({
          speakers: [speaker("s1", FULL, user), speaker("s2", TURNED)],
          accounts: { u1: account("a1") },
        }),
      ).toMatchObject({
        targets: [
          [`+${TURNED}`, "s2", null],
          [`+${FULL}`, "s1", user === null ? null : "a1"],
        ],
        pairs: [`+${TURNED} | +${FULL} | name-exchanged`],
      });
  });

  it("#4611: two speakers of one account with different patronymics do not both join its expert", () => {
    const OTHER = "Пробников Иван Образцович";
    const two = {
      speakers: [speaker("s1", FULL, "u1"), speaker("s2", OTHER, "u1")],
      accounts: { u1: account("a1") },
    };
    // Nothing says whose the expert is.
    for (const held of ["Пробников Иван", null])
      expect(run({ ...two, experts: [expert("e1", held, "a1")] })).toEqual({
        targets: [
          [`+${OTHER}`, "s2", null],
          [`+${FULL}`, "s1", null],
        ],
        pairs: [
          `+${OTHER} | +${FULL} | one-account`,
          `+${OTHER} | e1 | ${held === null ? "one-account" : "patronymic-missing"}`,
          `+${FULL} | e1 | ${held === null ? "one-account" : "patronymic-missing"}`,
        ],
        links: {
          s1: "account-linked-elsewhere",
          s2: "account-linked-elsewhere",
        },
      });
    // The patronymic says it, or an earlier run did.
    for (const c of [
      { experts: [expert("e1", FULL, "a1")] },
      {
        experts: [expert("e1", "Пробников Иван", "a1", published)],
        carried: { s1: "e1" },
      },
    ])
      expect(run({ ...two, ...c })).toMatchObject({
        targets: expect.arrayContaining([[`+${OTHER}`, "s2", null]]),
        links: { s1: "confirmed", s2: "account-linked-elsewhere" },
      });
    // A third one without a patronymic is neither's for sure.
    expect(
      run({
        ...two,
        speakers: [...two.speakers, speaker("s3", "Пробников Иван", "u1")],
        experts: [expert("e1", FULL, "a1")],
      }).links,
    ).toEqual({
      s1: "confirmed",
      s2: "account-linked-elsewhere",
      s3: "account-linked-elsewhere",
    });
  });

  it("#4611: a field an editor emptied stays empty when a later export adds a speaker of that expert", () => {
    const plan = (speakers: Speaker[]) =>
      planSpeakers(
        input({
          speakers,
          accounts: { u1: account("a1") },
          experts: [expert("e1", "Пробников Иван", "a1")],
          carried: { s1: "e1" },
        }),
      );
    const s2 = speaker("s2", FULL, "u1", { credentials: "д.т.н." });
    // The first speaker may be gone from the export.
    for (const speakers of [[speaker("s1", FULL, "u1"), s2], [s2]])
      expect(
        plan(speakers).targets.map((t) => [t.traces.length, t.fill]),
      ).toEqual([[1, {}]]);
    expect(
      plan([{ ...s2, credentials: "я".repeat(501) }]).credentialsTooLong,
    ).toBe(0);
  });

  it("#4611: another given name on the account — linked, counted and listed for a check, on a re-run too", () => {
    const report = (
      given: string,
      over: Partial<Case> = {},
      surname = "Пробников",
    ) => {
      const c = {
        speakers: [speaker("s1", FULL, "u1")],
        accounts: { u1: { id: "a1", surname, given, open: true } },
        ...over,
      };
      run(c);
      return speakersReport({ speakers: 1 }, planSpeakers(input(c)), true);
    };
    const first = report("Анна");
    expect(first.links).toMatchObject({
      confirmed: 1,
      toCheck: { "given-name-differs": 1 },
    });
    expect(first.writes.links).toBe(1);
    expect(first.linksToCheck).toEqual([
      { reason: "given-name-differs", expertId: null, accountId: "a1" },
    ]);
    const again = report("Анна", {
      experts: [expert("e1", FULL, "a1")],
      carried: { s1: "e1" },
    });
    expect(again.writes.links).toBe(0);
    expect(again.linksToCheck).toEqual([
      { reason: "given-name-differs", expertId: "e1", accountId: "a1" },
    ]);
    for (const given of ["иван", "И.", "И. Т.", "И", "", "Иван Тестович"])
      expect(report(given).linksToCheck).toEqual([]);
    expect(report("Пробников", {}, "Иван").linksToCheck).toEqual([]);
    expect(report("П.").linksToCheck).toHaveLength(1);
  });

  it("#4611: the source date of a carried speaker moves its crosswalk row", () => {
    const at = new Date(Date.UTC(2024, 4, 1));
    const i = input({
      speakers: [speaker("s1", FULL, null, { modifiedAt: at })],
      experts: [expert("e1", FULL)],
      carried: { s1: "e1" },
    });
    expect(planSpeakers(i).touched).toEqual([{ id: "s1", modifiedAt: at }]);
    expect(
      planSpeakers({
        ...i,
        carried: new Map([["s1", { expertId: "e1", modifiedAt: at }]]),
      }).touched,
    ).toEqual([]);
  });
});
