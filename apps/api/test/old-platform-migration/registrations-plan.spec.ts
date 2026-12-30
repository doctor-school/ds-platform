import { describe, expect, it } from "vitest";

import { ImportRefusal } from "../../src/old-platform-migration/import-run.js";
import { buildRegistrations } from "../../src/old-platform-migration/registrations/registration-records.js";
import {
  planRegistrations,
  type RegistrationsPlan,
} from "../../src/old-platform-migration/registrations/registrations-plan.js";
import { registrationsReport } from "../../src/old-platform-migration/registrations/registrations-report.js";
import {
  beats,
  bubbleKey,
  carried,
  directualRegistration,
  dsEvent,
  dsOutcome,
  dsRegistration,
  oldEvent,
  plan,
  raw,
  registration,
  report,
  state,
} from "./registrations-fixtures.js";
import { bubbleId } from "./people-fixtures.js";
import {
  CHANGED_AT,
  CREATED_AT,
  id,
  LATER,
  LATER_AT,
} from "./projects-fixtures.js";

/** #4491 — the old registrations → registrations with outcomes, pure; every value is made up. */
const outcomes = (p: RegistrationsPlan) =>
  Object.fromEntries(
    p.targets.map((t) => [`${t.accountId} ${t.event.id}`, t.outcome]),
  );
const rowOutcomes = (p: RegistrationsPlan) =>
  Object.fromEntries([...p.outcomes].map(([r, o]) => [r.id, o]));
const ONE = "one@x.example";

describe("#4491 old registrations: the outcome of one row", () => {
  it.each([
    ["Зарегистрирован", "", { attended: false, completed: false }],
    ["Зарегистрирован", "нет", { attended: false, completed: false }],
    ["Зарегистрирован", "да", { attended: true, completed: false }],
    ["Присутствовал", "", { attended: true, completed: false }],
    ["Прошел", "нет", { attended: true, completed: true }],
  ])("#4491: «%s» with the hall mark «%s»", (status, inHall, expected) => {
    const p = plan({
      registrations: [
        registration("r", ONE, "a", {
          статус: status,
          offlinePresence: inHall,
        }),
      ],
    });
    expect(outcomes(p)).toEqual({
      "acc-1 ds-a": { ...expected, minutes: null },
    });
    expect(p.newRegistrations).toMatchObject([{ registeredAt: CREATED_AT }]);
  });

  it("#4491: minutes stay as they are, an empty cell is no 0, and what is no whole number is named", () => {
    const rows = (["", "0", "95", "5000", "12,5", "99999999999"] as const).map(
      (time, i) => registration(`r${i}`, ONE, `e${i}`, { time }),
    );
    const names = rows.map((_, i) => `e${i}`);
    const r = [
      { registrations: rows, events: names.map((n) => oldEvent(n)) },
      {
        events: names.map((n) => dsEvent(n)),
        carried: {
          events: new Map(
            names.map((n) => carried(`bubble:events:${id(n)}`, n)),
          ),
          registrations: new Map(),
        },
      },
    ] as const;
    expect(plan(...r).targets.map((t) => t.outcome.minutes)).toEqual([
      null,
      0,
      95,
      5000,
      null,
      null,
    ]);
    expect(report(...r)).toMatchObject({
      source: { minutesUnread: [id("r4"), id("r5")] },
      registrations: { minutes: { empty: 3, zero: 1, some: 2 } },
      minutes: { overEventLength: 1, overDay: [id("r3")] },
    });
  });

  it("#4491: an unknown status or mark refuses the run and shows no value", () => {
    const refusal = (over: Record<string, string>) => () =>
      buildRegistrations(
        raw({ registrations: [registration("r", ONE, "a", over)] }),
      );
    expect(refusal({ статус: "Иное" })).toThrow(
      new ImportRefusal(
        "1 row(s) of raw_bubble.user_events have an unknown status",
      ),
    );
    expect(refusal({ статус: "" })).toThrow(ImportRefusal);
    expect(refusal({ offlinePresence: "иногда" })).toThrow(
      new ImportRefusal(
        "1 row(s) of raw_bubble.user_events have an unknown offlinePresence flag",
      ),
    );
  });
});

describe("#4491 old registrations: the person and the event", () => {
  it("#4491: Bubble names a person by address or id, `emailUser` only stands in for an empty `user`, and an address leads on when the old user has no account", () => {
    const p = plan({
      registrations: [
        registration("address", ONE, "a"),
        registration("id", "u2", "a"),
        registration("email-user", "", "b", { emailUser: ONE }),
        registration("not-second", "nobody@x.example", "b", { emailUser: ONE }),
        registration("contact", "contact@x.example", "a"),
        // The id of a user without an account leads to the address of that user.
        registration("contact-id", "u-new", "b"),
        registration("shared", "shared@x.example", "a"),
        registration("gone", "gone@x.example", "a"),
        registration("closed", "three@x.example", "a"),
        registration("no-user", id("nobody"), "a"),
        registration("nobody", "", "a"),
      ],
    });
    expect(
      Object.fromEntries(
        [...p.accountOf].map(([r, a]) => [
          r.id,
          a.accountId === null ? a.reason : `${a.accountId} ${a.via}`,
        ]),
      ),
    ).toEqual({
      [id("address")]: "acc-1 source",
      [id("id")]: "acc-2 source",
      [id("email-user")]: "acc-1 source",
      [id("not-second")]: "account-unknown",
      [id("contact")]: "acc-3 contact",
      [id("contact-id")]: "acc-3 contact",
      [id("shared")]: "address-shared",
      [id("gone")]: "account-erased",
      [id("closed")]: "account-erased",
      [id("no-user")]: "account-unknown",
      [id("nobody")]: "person-empty",
    });
    expect(p.newRegistrations).toHaveLength(5);
  });

  it("#4491: a row only Directual has goes by its own user; a mirror is not carried twice and fills only the event", () => {
    const over = {
      registrations: [
        registration("m", ONE, ""),
        registration("n", "", "a", { статус: "Присутствовал" }),
      ],
      directualRegistrations: [
        directualRegistration(id("m"), "w2", "b", { status: "Прошел" }),
        directualRegistration(id("n"), "w2", "a"),
        directualRegistration("own", "w2", "d", {
          status: "Присутствовал",
          offlinePresence: "false",
          time: "7",
        }),
        directualRegistration("lost", "w9", "a"),
      ],
    };
    expect(outcomes(plan(over))).toEqual({
      "acc-1 ds-b": { attended: false, completed: false, minutes: null },
      "acc-2 ds-b": { attended: true, completed: false, minutes: 7 },
    });
    expect(report(over)).toMatchObject({
      rows: {
        bubble: { read: 2, created: 1, notCarried: { "person-empty": 1 } },
        directual: {
          read: 4,
          created: 1,
          mirrored: 2,
          notCarried: { "account-unknown": 1 },
        },
      },
      source: {
        read: 4,
        eventsFromDirectual: 1,
        personsOnlyInDirectual: 1,
        withoutAccount: { registered: 1, attended: 1, completed: 0 },
        withEventAndAccount: 2,
      },
    });
  });

  it("#4491: a row of Directual is dated by its own column, or by the instant in the id when the copy came later", () => {
    const at = (name: string, over = {}) =>
      buildRegistrations(
        raw({
          directualRegistrations: [
            directualRegistration(name, "w1", "a", over),
          ],
        }),
      ).registrations[0]!;
    const copied = new Date("2024-06-05T09:00:00Z");
    expect(at("own")).toMatchObject({
      registeredAt: copied,
      dateFromId: false,
    });
    expect(at(id("copied"))).toMatchObject({
      registeredAt: CREATED_AT,
      dateFromId: true,
    });
    // A clock that ran ahead: nobody copies a row before it is made.
    expect(at(bubbleId("ahead", "2030-01-01T00:00:00Z"))).toMatchObject({
      registeredAt: copied,
      dateFromId: false,
    });
  });

  it("#4491: a row of Directual whose id and own date differ by more than a day is named, whichever is earlier", () => {
    const copied = "Wed Jun 05 09:00:00 UTC 2024";
    const rows = (
      [
        ["day", "2024-06-04T09:00:00Z"],
        ["behind", "2024-06-04T08:59:00Z"],
        ["ahead", "2024-06-06T09:01:00Z"],
      ] as const
    ).map(([name, made]) =>
      directualRegistration(bubbleId(name, made), "w1", "a", {
        "@dateCreated": copied,
      }),
    );
    expect(report({ directualRegistrations: rows }).source).toMatchObject({
      datesFromId: 2,
      datesFarApart: [rows[1]!.id, rows[2]!.id],
    });
  });

  it("#4491: no event, an event that was not carried and one retired in DS give no registration, each under its reason", () => {
    const over = {
      registrations: [
        registration("none", ONE, ""),
        registration("lost", ONE, "x"),
        registration("retired", ONE, "a"),
        // The event is said first.
        registration("both", "", ""),
      ],
    };
    const ds = {
      events: [dsEvent("ds-a", { retired: true }), dsEvent("ds-b")],
    };
    expect(rowOutcomes(plan(over, ds))).toEqual({
      [id("none")]: "event-empty",
      [id("lost")]: "event-not-carried",
      [id("retired")]: "event-retired",
      [id("both")]: "event-empty",
    });
    expect(report(over, ds).writes).toMatchObject({ registrations: 0 });
  });

  it("#4491: the run refuses while the events or the people are not carried", () => {
    const over = {
      registrations: [registration("r", ONE, "a")],
      directualRegistrations: [directualRegistration("d", "w1", "a")],
    };
    expect(() =>
      plan({ ...over, events: [oldEvent("a"), oldEvent("late")] }),
    ).toThrow(
      new ImportRefusal(
        "1 old event(s) are not carried yet: run old-platform:events first",
      ),
    );
    // Without a title the events import carries none.
    expect(() =>
      plan({ ...over, events: [oldEvent("late", { title: "" })] }),
    ).not.toThrow();
    for (const system of ["bubble", "directual"] as const)
      expect(() =>
        plan(over, { oldUsers: { bubble: 3, directual: 2, [system]: 0 } }),
      ).toThrow(
        new ImportRefusal(
          `no old user of ${system} is carried yet: run old-platform:people first`,
        ),
      );
  });
});

describe("#4491 old registrations: several rows of one person and event", () => {
  const over = {
    registrations: [
      registration("late", ONE, "a", {
        "unique id": bubbleId("late", "2024-05-01T05:30:00Z"),
        "Creation Date": LATER,
        статус: "Прошел",
        time: "10",
      }),
      registration("first", ONE, "a", { time: "40" }),
      registration("same-time", "", "a", { emailUser: ONE }),
    ],
  };
  it("#4491: the earliest row is the registration, the outcome is that of all, and every row leads to it", () => {
    const p = plan(over);
    expect(p.newRegistrations).toHaveLength(1);
    expect(p.newRegistrations[0]).toMatchObject({
      registeredAt: CREATED_AT,
      outcome: { attended: true, completed: true, minutes: 40 },
    });
    expect(p.traces).toHaveLength(3);
    expect(new Set(p.traces.map((t) => t.target)).size).toBe(1);
    expect(Object.values(rowOutcomes(p)).sort()).toEqual([
      "created",
      "repeat",
      "repeat",
    ]);
    expect(registrationsReport(p, false)).toMatchObject({
      rows: { bubble: { read: 3, created: 1, repeats: 2 } },
      registrations: { total: 1, people: 1, events: 1 },
      repeats: {
        registrations: 1,
        rows: 2,
        attendedLater: 1,
        completedLater: 1,
        moreMinutesLater: 0,
      },
      writes: { registrations: 1, outcomes: 1, crosswalk: 3 },
    });
  });
  it("#4491: the order of the rows changes nothing", () => {
    const names = (p: RegistrationsPlan) => p.targets[0]!.rows.map((r) => r.id);
    expect(
      names(plan({ registrations: [...over.registrations].reverse() })),
    ).toEqual(names(plan(over)));
  });
  it("#4491: a pair without any readable date is not carried, and one dated row is enough", () => {
    const undated = (name: string) =>
      directualRegistration(name, "w1", "a", { "@dateCreated": "" });
    expect(
      rowOutcomes(plan({ directualRegistrations: [undated("x")] })),
    ).toEqual({ x: "date-unreadable" });
    expect(
      rowOutcomes(
        plan({
          directualRegistrations: [
            undated("x"),
            directualRegistration("y", "w1", "a"),
          ],
        }),
      ),
    ).toEqual({ x: "repeat", y: "created" });
  });
});

describe("#4491 old registrations: a registration DS has, and a later run", () => {
  const over = {
    registrations: [
      registration("r", ONE, "a", { статус: "Присутствовал", time: "30" }),
    ],
  };
  const held = dsRegistration("reg", "acc-1", "ds-a");
  const after = {
    events: state().carried.events,
    registrations: new Map([carried(bubbleKey("r"), "reg")]),
  };
  const agreed = { attended: true, minutes: 30 };
  const NOTHING = {
    registrations: 0,
    registrationsChanged: 0,
    outcomes: 0,
    outcomesChanged: 0,
    crosswalk: 0,
    crosswalkTouched: 0,
  };

  it("#4491: a registration made in DS is used as it is and gets an outcome only when it has none", () => {
    const own = { ...held, made: false, registeredAt: LATER_AT };
    expect(report(over, { registrations: [own] })).toMatchObject({
      rows: { bubble: { inDs: 1 } },
      kept: [],
      writes: { ...NOTHING, outcomes: 1, crosswalk: 1 },
    });
    const computed = dsOutcome("reg", { made: false, basis: "computed" });
    expect(
      report(over, { registrations: [own], outcomes: [computed] }),
    ).toMatchObject({
      registrations: { basis: { computed: 1, migrated: 0 } },
      kept: [
        {
          table: "participation_outcomes",
          id: "reg",
          fields: ["attended", "minutes"],
        },
      ],
      writes: { ...NOTHING, crosswalk: 1 },
    });
  });

  it("#4491: the same input again writes nothing; a change of the source is followed, by a repeat that is new too", () => {
    const ds = { registrations: [held], carried: after };
    expect(
      report(over, { ...ds, outcomes: [dsOutcome("reg", agreed)] }),
    ).toMatchObject({
      rows: { bubble: { carried: 1 } },
      kept: [],
      writes: NOTHING,
    });
    const p = plan(
      {
        registrations: [
          ...over.registrations,
          registration("new", ONE, "a", {
            "unique id": bubbleId("new", "2023-03-27T08:47:00Z"),
            "Creation Date": "Mar 27, 2023 3:47 pm",
            статус: "Прошел",
          }),
        ],
      },
      { ...ds, outcomes: [dsOutcome("reg", agreed)] },
    );
    expect(p.registrationChanges).toEqual([
      { id: "reg", registeredAt: new Date("2023-03-27T08:47:00Z") },
    ]);
    expect(p.outcomeChanges).toEqual([
      { id: "o-reg", attended: true, completed: true, minutes: 30 },
    ]);
    expect(rowOutcomes(p)).toMatchObject({ [id("r")]: "carried" });
    expect(Object.values(rowOutcomes(p))).toContain("repeat");
  });

  it("#4491: what somebody changed stays, and `kept` names it", () => {
    const moved = { ...held, registeredAt: LATER_AT };
    const by = (field: string) => new Set([field]);
    for (const outcome of [
      dsOutcome("reg", { basis: "corrected-manually", edited: by("basis") }),
      dsOutcome("reg", { basis: "corrected-manually" }),
      dsOutcome("reg", { edited: by("minutes") }),
    ])
      expect(
        report(over, {
          registrations: [{ ...moved, edited: by("registeredAt") }],
          outcomes: [outcome],
          carried: after,
        }),
      ).toMatchObject({
        kept: [
          { table: "registrations", id: "reg", fields: ["registeredAt"] },
          {
            table: "participation_outcomes",
            id: "reg",
            fields: ["attended", "minutes"],
          },
        ],
        writes: NOTHING,
      });
  });

  it("#4491: a retired registration is neither changed nor made again, and gets no outcome", () => {
    const retired = { ...held, retired: true, registeredAt: LATER_AT };
    const none = { basis: { none: 1, migrated: 0 } };
    expect(
      report(over, { registrations: [retired], carried: after }),
    ).toMatchObject({ registrations: none, kept: [], writes: NOTHING });
    expect(report(over, { registrations: [retired] })).toMatchObject({
      registrations: none,
      writes: { ...NOTHING, crosswalk: 1 },
    });
  });

  it("#4491: a carried row that names another event now stays with its registration and is named; one that names nobody stays too", () => {
    const ds = {
      registrations: [held],
      outcomes: [dsOutcome("reg", agreed)],
      carried: after,
    };
    const now = (user: string, event: string) => ({
      registrations: [
        registration("r", user, event, { статус: "Присутствовал", time: "30" }),
      ],
    });
    expect(report(now(ONE, "b"), ds)).toMatchObject({
      moved: [id("r")],
      writes: NOTHING,
    });
    expect(report(now("", ""), ds)).toMatchObject({
      rows: { bubble: { carried: 1 } },
      moved: [],
      writes: NOTHING,
    });
  });

  it("#4491: a carried repeat that a newer export no longer has takes nothing away, and `kept` names what would have fallen", () => {
    const lost = {
      registrations: [{ ...held, registeredAt: new Date("2023-01-01Z") }],
      carried: {
        ...after,
        registrations: new Map([
          ...after.registrations,
          carried(bubbleKey("lost"), "reg"),
        ]),
      },
    };
    const best = { attended: true, completed: true, minutes: 50 };
    expect(
      report(over, { ...lost, outcomes: [dsOutcome("reg", best)] }),
    ).toMatchObject({
      kept: [
        { table: "registrations", id: "reg", fields: ["registeredAt"] },
        {
          table: "participation_outcomes",
          id: "reg",
          fields: ["completed", "minutes"],
        },
      ],
      writes: NOTHING,
    });
    // The rows that are left can still add to it.
    expect(
      plan(over, {
        ...lost,
        outcomes: [dsOutcome("reg", { minutes: 50 })],
      }).outcomeChanges,
    ).toEqual([{ id: "o-reg", attended: true, completed: false, minutes: 50 }]);
    // While every row is there the source may lower it.
    expect(
      plan(over, {
        registrations: [held],
        carried: after,
        outcomes: [dsOutcome("reg", best)],
      }).outcomeChanges,
    ).toEqual([{ id: "o-reg", ...agreed, completed: false }]);
  });

  it("#4491: a source date that moved touches the crosswalk row alone", () => {
    const old = new Map([
      carried(bubbleKey("r"), "reg", new Date(CHANGED_AT.getTime() - 1)),
    ]);
    expect(
      report(over, {
        registrations: [held],
        outcomes: [dsOutcome("reg", agreed)],
        carried: { ...after, registrations: old },
      }).writes,
    ).toEqual({ ...NOTHING, crosswalkTouched: 1 });
  });
});

describe("#4491 old registrations: the presence log", () => {
  it("#4491: it is counted against the verdicts and changes no outcome", () => {
    const over = {
      registrations: [
        registration("r1", ONE, "a", { time: "30" }),
        registration("r2", "u2", "a", { статус: "Присутствовал", time: "50" }),
        registration("r3", ONE, "b", { статус: "Прошел", time: "60" }),
        registration("r4", "contact@x.example", "a"),
      ],
      beats: [
        beats("u-new", "a", 9),
        beats("u1", "a", 40),
        beats("u2", "a", 50),
        beats("u1", "x", 5),
        beats("u9", "a", 5),
        beats("u2", "b", 5),
      ],
    };
    expect(outcomes(plan(over))).toEqual(
      outcomes(plan({ ...over, beats: [] })),
    );
    expect(report(over).beats).toEqual({
      read: 114,
      pairs: {
        "with-registration": 3,
        "account-unknown": 1,
        "event-unknown": 1,
        "no-registration": 1,
      },
      withBeats: {
        registered: { same: 0, beatsMore: 1, minutesMore: 0, minutesEmpty: 1 },
        attended: { same: 1, beatsMore: 0, minutesMore: 0, minutesEmpty: 0 },
        completed: { same: 0, beatsMore: 0, minutesMore: 0, minutesEmpty: 0 },
      },
      withoutBeats: { registered: 0, attended: 0, completed: 1 },
    });
  });
  it("#4491: an event outside the time of the log is not missing its beats", () => {
    const over = {
      registrations: [registration("r", ONE, "b")],
      beats: [beats("u2", "a", 5)],
    };
    const early = {
      events: [dsEvent("ds-a"), dsEvent("ds-b", { startsAt: CREATED_AT })],
    };
    expect(report(over, early).beats.withoutBeats.registered).toBe(0);
    expect(report(over).beats.withoutBeats.registered).toBe(1);
  });
});

describe("#4491 old registrations: the report", () => {
  const over = {
    registrations: [
      registration("r1", ONE, "a"),
      registration("r2", "u2", "b"),
      registration("r3", "nobody@x.example", "a"),
    ],
  };
  it("#4491: it holds no address", () => {
    expect(JSON.stringify(report(over))).not.toContain("@");
  });
  it("#4491: a sum that does not close refuses the run", () => {
    const p = planRegistrations(buildRegistrations(raw(over)), state());
    const rows = { ...p.old.rows, bubble: 4 };
    expect(() =>
      registrationsReport({ ...p, old: { ...p.old, rows } }, false),
    ).toThrow(new ImportRefusal("the counts do not add up: rows.bubble"));
  });
});
