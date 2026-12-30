import { describe, expect, it } from "vitest";

import {
  bubbleUser,
  day,
  directualPerson,
  directualRow,
  DIRECTUAL_LATER,
  dsEvent,
  expert,
  file,
  list,
  oldEvent,
  oldPerson,
  ours,
  programmeFile,
  recording,
  run,
  section,
  speaker,
  talk,
  type RawOver,
  type StateOver,
} from "./programmes-fixtures.js";
import { held, id, LATER, LATER_AT } from "./projects-fixtures.js";

const at = (iso: string) => new Date(iso);
const editedBy = (...fields: string[]) => ({ edited: new Set(fields) });
const changed = { "Modified Date": LATER };
const zero = (writes: object) =>
  expect(new Set(Object.values(writes))).toEqual(new Set([0]));

/** Two carried events of Bubble, «a» and «b», with experts of three speakers. */
const base = (over: StateOver = {}): StateOver => ({
  events: [dsEvent("ea"), dsEvent("eb")],
  ...over,
  people: {
    experts: [expert("x1"), expert("x2"), expert("x3")],
    expertOfSpeaker: new Map([
      [id("s1"), "x1"],
      [id("s2"), "x2"],
      [id("s3"), "x3"],
    ]),
    ...over.people,
  },
  carried: {
    events: held({ "bubble:events:a": "ea", "bubble:events:b": "eb" }),
    ...over.carried,
  },
});
const person = (name: string, who: string, over: Record<string, string> = {}) =>
  oldPerson(name, { event: id("a"), "speaker (suppler)": id(who), ...over });

describe("#4612 what has to be carried before", () => {
  it("#4612: an event of Bubble that is not carried refuses the run; one DS cannot hold does not", () => {
    expect(() =>
      run({ events: [oldEvent("a"), oldEvent("z")] }, base()),
    ).toThrow(
      "1 old event(s) are not carried yet: run old-platform:events first",
    );
    const { report } = run(
      {
        events: [
          oldEvent("a"),
          oldEvent("y", { title: "" }),
          oldEvent("z", { start_date: "скоро" }),
        ],
      },
      base(),
    );
    zero(report.writes);
  });

  it("#4612: no carried speaker, or no stored file, refuses the run too", () => {
    expect(() =>
      run(
        { speakers: { speakers: [speaker("s1")] } },
        { carried: { speakers: new Map() } },
      ),
    ).toThrow("run old-platform:speakers first");
    expect(() =>
      run({ events: [oldEvent("a", { place_image: "//cdn.test/p" })] }, base()),
    ).toThrow("run old-platform:files first");
  });
});

describe("#4612 the people of events", () => {
  it("#4612: the list of the event gives the order, then the rows it does not name by age; a repeat is one link", () => {
    const raw: RawOver = {
      events: [oldEvent("a", { speakers: list("p3", "gone", "p1") })],
      people: [
        person("p1", "s1", { role: "Модератор, Председатель" }),
        person("p2", "s2"),
        person("p3", "s3"),
        person("p4", "s3", { role: "Модератор" }),
      ],
    };
    const { plan, report } = run(raw, base());
    expect(
      plan.people.map(({ expertId, position, programRole, role }) => [
        expertId,
        position,
        programRole,
        role,
      ]),
    ).toEqual([
      ["x3", 0, "speaker", null],
      ["x1", 1, "moderator", "Председатель"],
      ["x2", 2, "speaker", null],
    ]);
    expect(report.people.bubble).toEqual({
      read: 4,
      ofEvents: { created: 3, sameLink: 1, carried: 0 },
      ofProjects: { created: 0, sameLink: 0, carried: 0 },
      notCarried: {},
    });
    expect(report.listedMissing).toEqual([
      { list: "people", owner: id("a"), entry: "2" },
    ]);
    // The repeat leads to the link of the first row.
    const traces = new Map(
      plan.traces.eventExperts.map((t) => [t.record.id, t.targetId]),
    );
    expect(traces.size).toBe(4);
    expect(traces.get(id("p4"))).toBe(traces.get(id("p3")));
    // The order of the raw rows says nothing.
    const turned = run(
      { ...raw, people: [...raw.people!].reverse() },
      base(),
    ).plan;
    expect(turned.people).toEqual(plan.people);
  });

  it("#4612: a new link goes after the ones DS has; a retired place is free", () => {
    const link = (
      key: string,
      expertId: string,
      position: number,
      active = true,
    ) => ({
      ...ours,
      made: false,
      id: key,
      eventId: "ea",
      expertId,
      position,
      programRole: "speaker" as const,
      role: null,
      active,
    });
    const { plan } = run(
      { events: [oldEvent("a")], people: [person("p1", "s1")] },
      base({ eventExperts: [link("l", "x2", 4), link("r", "x3", 9, false)] }),
    );
    expect(plan.people.map((l) => l.position)).toEqual([5]);
  });

  it("#4612: every row that gives no link has its reason", () => {
    const { report } = run(
      {
        events: [oldEvent("a"), oldEvent("b")],
        people: [
          person("nobody", "s1", { "speaker (suppler)": "" }),
          person("lost", "unknown"),
          person("retired", "s1", { event: id("b") }),
          person("nothing", "s1", { event: "" }),
          person("removed", "s3"),
          person("elsewhere", "s1", { event: id("z") }),
        ],
        directualPeople: [
          directualPerson("nobody"),
          directualPerson("d1", { event: id("r"), user: "a@example.test" }),
          directualPerson("d2", { event: id("a"), user: "a@example.test" }),
          directualPerson("d3", { event: id("a") }),
        ],
      },
      base({
        events: [dsEvent("ea"), dsEvent("eb", { retired: true })],
        people: {
          experts: [
            expert("x1"),
            expert("x2"),
            expert("x3", { removed: true }),
          ],
          accounts: { "a@example.test": "acc" },
        },
        carried: {
          events: held({
            "bubble:events:a": "ea",
            "bubble:events:b": "eb",
            "directual:event:r": "ea",
          }),
        },
      }),
    );
    expect(report.people).toMatchObject({
      bubble: {
        read: 6,
        notCarried: {
          "no-person": [id("nobody")],
          "speaker-not-carried": [id("lost")],
          "event-retired": [id("retired")],
          "names-nothing": [id("nothing")],
          "expert-removed": [id("removed")],
          "event-not-carried": [id("elsewhere")],
        },
      },
      directual: {
        read: 4,
        mirrored: 1,
        notCarried: {
          "event-repeats": [id("d1")],
          "no-speaker-card": [id("d2")],
          "no-person": [id("d3")],
        },
      },
    });
    zero(report.writes);
  });

  it("#4612: a person only Directual names is found by the e-mail or the id of the account", () => {
    const { plan } = run(
      {
        events: [oldEvent("a")],
        speakers: {
          speakers: [speaker("s1", "U1@example.test"), speaker("s2", id("u2"))],
          bubbleUsers: [bubbleUser("u1"), bubbleUser("u2")],
        },
        webUserEmails: [
          { id: "w2", bubble_id: id("u2"), email: "other@example.test" },
          { id: "w3", bubble_id: "", email: "u3@example.test" },
        ],
        directualPeople: [
          directualPerson("d1", { event: id("a"), user: "u1@EXAMPLE.test" }),
          directualPerson("d2", { event: id("a"), user: "w2" }),
          directualPerson("d3", { event: id("a"), user: "u3@example.test" }),
        ],
      },
      base({
        people: {
          experts: [
            expert("x1"),
            expert("x2"),
            expert("x3", { accountId: "acc3" }),
          ],
          accounts: { w3: "acc3" },
        },
      }),
    );
    expect(plan.people.map((l) => l.expertId)).toEqual(["x1", "x2", "x3"]);
  });

  it("#4612: a label nobody knows and a caption that is too long are named", () => {
    const { report } = run(
      {
        events: [oldEvent("a")],
        people: [
          person("p1", "s1", { role: "Гость" }),
          person("p2", "s2", { role: `Преподаватель ${"я".repeat(80)}` }),
        ],
      },
      base(),
    );
    expect(report.people).toMatchObject({
      labelsUnknown: [id("p1")],
      captionsTooLong: [id("p2")],
    });
  });
});

describe("#4612 the people of projects", () => {
  const LEAD = "Научный руководитель проекта";
  const projects = (over: StateOver = {}) =>
    base({
      projects: [
        { id: "pr1", status: "draft" },
        { id: "pr2", status: "draft" },
      ],
      ...over,
      carried: {
        projects: held({
          "bubble:projects:j1": "pr1",
          "directual:project:j2": "pr2",
        }),
        ...over.carried,
      },
    });
  const j1 = (over: Record<string, string> = {}) => ({
    ...oldPerson("j1"),
    title: "Школа",
    ...over,
  });
  const row = (name: string, who: string, over: Record<string, string> = {}) =>
    oldPerson(name, {
      project: "Школа",
      "speaker (suppler)": id(who),
      ...over,
    });

  it("#4612: the project is the one that lists the row; a title two projects have finds none", () => {
    const { plan, report } = run(
      {
        projects: [
          j1({ speakers: list("p1", "p3") }),
          { ...j1(), "unique id": id("j3") },
        ],
        people: [
          row("p1", "s1", { role: LEAD }),
          row("p3", "s3", { role: "Куратор школы" }),
          row("p4", "s3"),
        ],
      },
      projects(),
    );
    expect(plan.projectPeople.map((l) => [l.expertId, l.role])).toEqual([
      ["x1", "curator"],
      ["x3", "member"],
    ]);
    expect(report.people.bubble).toMatchObject({
      ofProjects: { created: 2 },
      notCarried: { "project-unknown": [id("p4")] },
    });
  });

  const derived = (over: StateOver = {}) =>
    run(
      {
        events: [oldEvent("a")],
        projects: [j1({ speakers: list("p3") })],
        people: [
          person("p1", "s1", { role: LEAD }),
          {
            ...person("p2", "s2", {
              role: "Куратор школы",
              "Creation Date": "Mar 29, 2023 3:47 pm",
            }),
            "unique id": `${Date.UTC(2023, 2, 29, 8, 47)}xp2`,
          },
          row("p3", "s3", { role: LEAD }),
        ],
      },
      projects({
        eventProjects: [{ eventId: "ea", projectId: "pr1" }],
        ...over,
      }),
    );
  it("#4612: a curator's label on a person of an event reaches the project of the event; one curator, the latest", () => {
    const { plan, report } = derived();
    expect(plan.projectPeople.map((l) => [l.expertId, l.role])).toEqual([
      ["x3", "member"],
      ["x1", "member"],
      ["x2", "curator"],
    ]);
    expect(report.people.curators).toEqual({
      listed: 2,
      created: 2,
      sameLink: 0,
      carried: 0,
      notCarried: {},
    });
    // Only the row of the project has its crosswalk row there.
    expect(plan.traces.projectExperts.map((t) => t.record.id)).toEqual([
      id("p3"),
    ]);
  });

  const link = (
    key: string,
    expertId: string,
    role: "curator" | "member",
    over = {},
  ) => ({
    ...ours,
    id: key,
    projectId: "pr1",
    expertId,
    role,
    ...over,
  });
  it("#4612: a curator an editor chose stays, and so does the one of a public project", () => {
    for (const over of [
      { projectExperts: [link("c", "own", "curator", { made: false })] },
      {
        projects: [{ id: "pr1", status: "published" as const }],
        projectExperts: [link("c", "x1", "curator")],
      },
    ]) {
      const { plan } = derived(over);
      expect(plan.projectPeopleChanges).toEqual([]);
      expect(new Set(plan.projectPeople.map((l) => l.role))).toEqual(
        new Set(["member"]),
      );
    }
  });

  it("#4612: a later curator takes the place of the one an earlier run set; a role an editor changed stays", () => {
    const links = [link("l1", "x1", "curator"), link("l3", "x3", "member")];
    expect(derived({ projectExperts: links }).plan).toMatchObject({
      projectPeopleChanges: [{ id: "l1", patch: { role: "member" } }],
      projectPeople: [{ expertId: "x2", role: "curator" }],
    });
    const edited = [
      link("l1", "x1", "member"),
      link("l2", "x2", "member", editedBy("role")),
      link("l3", "x3", "member", { active: false }),
    ];
    const { report } = derived({ projectExperts: edited });
    zero({ ...report.writes, eventExperts: 0, crosswalk: 0 });
  });

  it("#4612: the curator stays when the stored row of a later one cannot take the role", () => {
    for (const over of [{ made: false }, { active: false }, editedBy("role")]) {
      const { plan } = derived({
        projectExperts: [
          link("l1", "x1", "curator"),
          link("l2", "x2", "member", over),
          link("l3", "x3", "member"),
        ],
      });
      expect(plan.projectPeopleChanges).toEqual([]);
    }
  });

  it("#4612: a role change names its project, so that the project is locked", () => {
    const { plan } = derived({
      projectExperts: [link("l1", "x1", "curator")],
    });
    expect(plan.projectPeopleChanges).toEqual([
      { id: "l1", eventId: null, projectId: "pr1", patch: { role: "member" } },
    ]);
  });

  it("#4612: a curator's label without a project of the event is counted", () => {
    expect(
      derived({ eventProjects: [] }).report.people.curators.notCarried,
    ).toEqual({
      "no-project": [
        { owner: id("p1"), entry: "" },
        { owner: expect.stringContaining("xp2"), entry: "" },
      ],
    });
  });

  it("#4612: a row that moved between an event and a project keeps its one link and is named", () => {
    const toProject = run(
      {
        events: [oldEvent("a")],
        projects: [j1({ speakers: list("p1") })],
        people: [row("p1", "s1", changed)],
      },
      projects({
        eventExperts: [
          {
            ...ours,
            id: "l1",
            eventId: "ea",
            expertId: "x1",
            position: 0,
            programRole: "speaker",
            role: null,
          },
        ],
        carried: {
          eventExperts: held({ "bubble:event_people:p1": "l1" }),
        },
      }),
    ).report;
    expect(toProject).toMatchObject({
      kept: [{ target: "event_experts", id: "l1", fields: ["eventId"] }],
      noLongerNamed: [],
      writes: { projectExperts: 0, crosswalk: 0 },
      people: { bubble: { ofProjects: { carried: 1 } } },
    });
    const toEvent = run(
      {
        events: [oldEvent("a")],
        projects: [j1()],
        people: [person("p1", "s1", { role: LEAD, ...changed })],
      },
      projects({
        eventProjects: [{ eventId: "ea", projectId: "pr1" }],
        projectExperts: [link("m1", "x1", "member")],
        carried: {
          projectExperts: held({ "bubble:event_people:p1": "m1" }),
        },
      }),
    ).report;
    expect(toEvent).toMatchObject({
      kept: [{ target: "project_experts", id: "m1", fields: ["projectId"] }],
      noLongerNamed: [],
      writes: { eventExperts: 0, crosswalk: 0 },
      people: { bubble: { ofEvents: { carried: 1 } } },
    });
  });

  it("#4612: a person whom another list took is named on every run, though the row did not change", () => {
    const { report } = run(
      {
        projects: [
          j1(),
          { ...j1({ title: "Другая" }), "unique id": id("j2") },
        ].map((p, i) => (i === 1 ? { ...p, speakers: list("p1") } : p)),
        people: [row("p1", "s1")],
      },
      projects({
        projectExperts: [link("m1", "x1", "member")],
        carried: {
          projects: held({
            "bubble:projects:j1": "pr1",
            "bubble:projects:j2": "pr2",
          }),
          projectExperts: held({ "bubble:event_people:p1": "m1" }),
        },
      }),
    );
    zero(report.writes);
    expect(report.kept).toEqual([
      { target: "project_experts", id: "m1", fields: ["projectId"] },
    ]);
  });

  it("#4612: a curator an earlier run set and an editor confirmed stays", () => {
    const { plan } = derived({
      projectExperts: [link("l1", "x1", "curator", editedBy("role"))],
    });
    expect(plan.projectPeopleChanges).toEqual([]);
    expect(plan.projectPeople.map((l) => l.role)).toEqual(["member", "member"]);
  });

  it("#4612: a person an editor took from the event does not curate its project", () => {
    const { plan } = derived({
      eventExperts: [
        {
          ...ours,
          id: "e2",
          eventId: "ea",
          expertId: "x2",
          position: 0,
          programRole: "speaker",
          role: null,
          active: false,
        },
      ],
    });
    expect(plan.projectPeople.map((l) => [l.expertId, l.role])).toEqual([
      ["x3", "member"],
      ["x1", "curator"],
    ]);
  });

  it("#4612: a retired project and a retired expert take no new person", () => {
    const { report } = derived({
      projects: [{ id: "pr1", status: "retired" }],
    });
    expect(report.people.bubble.notCarried["project-retired"]).toEqual([
      id("p3"),
    ]);
    expect(report.people.curators.notCarried["project-retired"]).toHaveLength(
      2,
    );
    const retired = derived({
      people: {
        experts: [expert("x1"), expert("x2"), expert("x3", { retired: true })],
      },
    });
    expect(retired.report.people.bubble.notCarried["expert-retired"]).toEqual([
      id("p3"),
    ]);
  });

  it("#4612: a row only Directual has names its project by the id", () => {
    const { plan, report } = run(
      {
        directualProjects: [{ id: id("j2"), "@dateChanged": "" }],
        directualPeople: [
          directualPerson("d1", { project: id("j2"), user: "w" }),
          directualPerson("d2", { project: id("j9"), user: "w" }),
        ],
        webUserEmails: [{ id: "w", bubble_id: "", email: "" }],
      },
      projects({
        people: {
          experts: [expert("x1", { accountId: "acc" })],
          accounts: { w: "acc" },
        },
      }),
    );
    expect(plan.projectPeople).toMatchObject([
      { projectId: "pr2", expertId: "x1", role: "member" },
    ]);
    expect(report.people.directual).toMatchObject({
      ofProjects: { created: 1 },
      notCarried: { "project-unknown": [id("d2")] },
    });
  });
});

/** Midnight in Moscow in the zone of the export. */
const DAY = "Oct 7, 2025 4:00 am";
const programme = (over: RawOver = {}): RawOver => ({
  events: [oldEvent("a", { time_blocks: list("d1") })],
  days: [day("d1", DAY, "s1", "s2")],
  sections: [
    section("s1", {
      itemNumber: "2",
      date: "Jan 1, 0001 2:00 pm",
      programs: list("t1", "t2"),
    }),
    section("s2", { itemNumber: "1", date: "Jan 1, 0001 12:30 pm" }),
  ],
  talks: [
    talk("t1", { start: "Jan 1, 2024 2:00 pm", end: "Jan 1, 2024 2:20 pm" }),
    talk("t2", { start: "Jan 1, 2024 2:20 pm" }),
  ],
  ...over,
});

describe("#4612 a programme", () => {
  it("#4612: days, sections and talks in their order, in Moscow time", () => {
    const { plan, report } = run(programme(), base());
    expect(plan.days).toEqual([
      { id: "new1", parentId: "ea", position: 0, date: "2025-10-07" },
    ]);
    expect(
      plan.sections.map((s) => [s.title, s.position, s.startsAt.toISOString()]),
    ).toEqual([
      ["Секция s2", 0, "2025-10-07T05:30:00.000Z"],
      ["Секция s1", 1, "2025-10-07T07:00:00.000Z"],
    ]);
    expect(plan.talks).toMatchObject([
      {
        topic: "Тема t1",
        position: 0,
        startsAt: at("2025-10-07T07:00:00Z"),
        endsAt: at("2025-10-07T07:20:00Z"),
        organisationId: null,
      },
      { topic: "Тема t2", position: 1, endsAt: null },
    ]);
    expect(report.programme).toMatchObject({
      days: { bubble: { read: 1, created: 1, notCarried: {} } },
      sections: { bubble: { read: 2, created: 2, notCarried: {} } },
      talks: { bubble: { read: 2, created: 2, notCarried: {} } },
      moved: [],
      startsTaken: [],
    });
    expect(report.writes).toMatchObject({ crosswalk: 5 });
    expect(plan.eventIds).toEqual(["ea"]);
  });

  it("#4612: the clock is local time at the place of the event", () => {
    // 05:30 in Moscow is 08:30 there; the event starts at the same instant.
    const { plan, report } = run(
      programme(),
      base({
        events: [dsEvent("ea", { startsAt: at("2025-10-07T01:30:00Z") })],
      }),
      { a: 7 * 60 },
    );
    expect(plan.sections[0]!.startsAt).toEqual(at("2025-10-07T01:30:00Z"));
    expect(plan.talks[0]!.startsAt).toEqual(at("2025-10-07T03:00:00Z"));
    expect(report.programme.moved).toEqual([]);
  });

  const threeDays = (startsAt: string, offset?: number) =>
    run(
      programme({
        events: [oldEvent("a", { time_blocks: list("d2", "d1") })],
        days: [
          day("d1", "Oct 4, 2024 4:00 am", "s1"),
          day("d2", "Oct 6, 2024 4:00 am", "s2"),
        ],
      }),
      base({ events: [dsEvent("ea", { startsAt: at(startsAt) })] }),
      offset === undefined ? {} : { a: offset },
    );
  it("#4612: a programme that misses the day of the event moves to it whole, and the report names both dates", () => {
    const { plan, report } = threeDays("2025-10-07T13:30:00Z");
    expect(plan.days.map((d) => [d.position, d.date])).toEqual([
      [0, "2025-10-09"],
      [1, "2025-10-07"],
    ]);
    expect(plan.sections.map((s) => s.startsAt.toISOString())).toEqual([
      "2025-10-09T05:30:00.000Z",
      "2025-10-07T07:00:00.000Z",
    ]);
    expect(report.programme.moved).toEqual([
      { event: id("a"), from: "2024-10-04", to: "2025-10-07" },
    ]);
  });

  it("#4612: any day on the start of the event keeps the dates; the start is the day at the place", () => {
    expect(threeDays("2024-10-06T05:30:00Z").report.programme.moved).toEqual(
      [],
    );
    // 20:00 UTC on the 3rd is the 4th at +07 and still the 3rd in Moscow.
    const late = "2024-10-03T20:00:00Z";
    expect(threeDays(late, 420).report.programme.moved).toEqual([]);
    expect(threeDays(late).report.programme.moved).toHaveLength(1);
  });

  it("#4612: a section without a time takes the one of its first talk, else of the event", () => {
    const { plan, report } = run(
      programme({
        sections: [
          section("s1", { programs: list("t1", "t2") }),
          section("s2", { itemNumber: "3" }),
        ],
        talks: [talk("t1", { start: "" }), talk("t2")],
      }),
      base({
        events: [dsEvent("ea", { startsAt: at("2025-10-07T01:30:00Z") })],
      }),
      { a: 420 },
    );
    expect(plan.sections.map((s) => s.startsAt.toISOString())).toEqual([
      "2025-10-07T02:00:00.000Z",
      "2025-10-07T01:30:00.000Z",
    ]);
    expect(report.programme.startsTaken).toEqual([
      { section: id("s1"), from: "first-talk" },
      { section: id("s2"), from: "event" },
    ]);
    expect(report.programme.talks.bubble.notCarried).toEqual({
      "start-unreadable": [id("t1")],
    });
  });

  it("#4612: every row that is not carried has its reason, and so has what hangs under it", () => {
    const { report } = run(
      programme({
        events: [
          oldEvent("a", { time_blocks: list("d1", "d3", "gone") }),
          oldEvent("b", { time_blocks: list("d4") }),
        ],
        days: [
          day("d1", DAY, "s1", "s2", "s3", "nobody"),
          day("d3", "", "s4"),
          day("d4", DAY),
          day("d5", DAY),
        ],
        sections: [
          section("s1", { programs: list("t1", "t2", "t3", "t4", "none") }),
          section("s2", { title: "" }),
          section("s3", { title: "я".repeat(1001) }),
          section("s4", { programs: list("t5"), moderators: "m@example.test" }),
          section("s5"),
        ],
        talks: [
          talk("t1", { theme: "", start: "" }),
          talk("t2", { theme: "" }),
          talk("t3", { theme: "я".repeat(1001) }),
          talk("t4", { end: "Jan 1, 2024 12:59 pm", partners: "Никто" }),
          talk("t5", { speakers: "m@example.test" }),
          talk("t6"),
        ],
        directualSections: [
          directualRow("s1", {}),
          directualRow("s9", { programs: list("t9") }),
        ],
        directualTalks: [directualRow("t9", { theme: "Тема" })],
      }),
      base({ events: [dsEvent("ea"), dsEvent("eb", { retired: true })] }),
    );
    expect(report.programme).toMatchObject({
      days: {
        bubble: {
          read: 4,
          created: 1,
          notCarried: {
            "date-unreadable": [id("d3")],
            "event-retired": [id("d4")],
            "listed-nowhere": [id("d5")],
          },
        },
      },
      sections: {
        bubble: {
          read: 5,
          created: 1,
          notCarried: {
            "title-missing": [id("s2")],
            "title-too-long": [id("s3")],
            "parent-not-carried": [id("s4")],
            "listed-nowhere": [id("s5")],
          },
        },
        directual: { read: 2, mirrored: 1, onlyThere: 1 },
      },
      talks: {
        bubble: {
          read: 6,
          created: 1,
          notCarried: {
            empty: [id("t1")],
            "title-missing": [id("t2")],
            "title-too-long": [id("t3")],
            "parent-not-carried": [id("t5")],
            "listed-nowhere": [id("t6")],
          },
        },
        directual: { read: 1, notCarried: { "listed-nowhere": [id("t9")] } },
      },
      moderators: {
        listed: 1,
        notCarried: { "parent-not-carried": [{ owner: id("s4"), entry: "1" }] },
      },
      speakers: {
        listed: 1,
        notCarried: { "parent-not-carried": [{ owner: id("t5"), entry: "1" }] },
      },
      endsLeftOut: [id("t4")],
      partnersUnknown: [id("t4")],
    });
    expect(report.listedMissing).toEqual([
      { list: "days", owner: id("a"), entry: "3" },
      { list: "sections", owner: id("d1"), entry: "4" },
      { list: "talks", owner: id("s1"), entry: "5" },
    ]);
  });

  it("#4612: an event only Directual has takes its day and talks there and its section from Bubble", () => {
    const { plan, report } = run(
      programme({
        events: [oldEvent("a")],
        directualEvents: [
          directualRow("a", { time_blocks: list("d1") }),
          directualRow("c", { time_blocks: list("dd") }),
          directualRow("r", { time_blocks: list("dr") }),
        ],
        days: [],
        directualDays: [
          directualRow("dd", {
            date: "2025-10-06T21:00:00Z",
            blocks: id("s1"),
          }),
          directualRow("dr", { date: "2025-10-06T21:00:00Z" }),
        ],
        sections: [section("s1")],
        talks: [],
        directualSections: [directualRow("s1", { programs: list("u1") })],
        directualTalks: [
          directualRow("u1", {
            theme: " Тема ",
            start: "0000-12-30T06:00:00.000Z",
            partners: id("o1"),
            speakers: "x@example.test",
          }),
        ],
        partners: [{ "unique id": id("o1"), title: "Ромашка" }],
      }),
      base({
        events: [dsEvent("ea"), dsEvent("ec")],
        people: {
          experts: [expert("x1", { accountId: "acc" })],
          accounts: { "x@example.test": "acc" },
        },
        carried: {
          events: held({
            "bubble:events:a": "ea",
            "directual:event:c": "ec",
            "directual:event:r": "ea",
          }),
          organisations: held({ "bubble:partners:o1": "org" }),
        },
      }),
    );
    expect(plan.days).toMatchObject([{ parentId: "ec", date: "2025-10-07" }]);
    // The section has no time: that of its first talk.
    expect(plan.sections).toMatchObject([
      { startsAt: at("2025-10-07T06:00:00Z") },
    ]);
    expect(plan.talks).toMatchObject([
      {
        topic: "Тема",
        startsAt: at("2025-10-07T06:00:00Z"),
        organisationId: "org",
      },
    ]);
    expect(plan.speakers).toMatchObject([{ expertId: "x1", position: 0 }]);
    expect(
      plan.traces.talks.map((t) => [t.record.system, t.record.entity]),
    ).toEqual([["directual", "program"]]);
    expect(report.programme.days.directual).toMatchObject({
      created: 1,
      notCarried: { "event-repeats": [id("dr")] },
    });
    expect(report.onlyInMirror).toEqual([
      { event: id("a"), cells: ["time_blocks"] },
    ]);
  });

  it("#4612: a talk's partner is found by its title without case", () => {
    const { plan } = run(
      programme({
        talks: [talk("t1", { partners: "РОМАШКА" }), talk("t2")],
        partners: [{ "unique id": id("o1"), title: "Ромашка" }],
      }),
      base({
        carried: { organisations: held({ "bubble:partners:o1": "org" }) },
      }),
    );
    expect(plan.talks.map((t) => t.organisationId)).toEqual(["org", null]);
  });
});

describe("#4612 the people of a programme", () => {
  const people = (over: StateOver["people"] = {}): StateOver =>
    base({
      people: {
        experts: [
          expert("x1"),
          expert("x2", { accountId: "acc2" }),
          expert("same", { familyName: "Сёмина", givenName: "Анна" }),
        ],
        accounts: {
          [id("u1")]: "acc1",
          [id("u2")]: "acc2",
          [id("u3")]: "acc3",
        },
        names: new Map([
          [
            "acc3",
            { surname: "Семина", firstName: "Анна", patronymic: "Олеговна" },
          ],
        ]),
        ...over,
      },
    });
  const raw = (over: RawOver = {}): RawOver =>
    programme({
      sections: [
        section("s1", {
          programs: list("t1", "t2"),
          moderators: "U1@example.test , u3@example.test , u1@example.test",
        }),
      ],
      talks: [
        talk("t1", { userSpeakers: list("p2", "none", "p1") }),
        talk("t2", { speakers: "u3@example.test , nobody@example.test" }),
      ],
      people: [person("p1", "s1"), person("p2", "s2")],
      speakers: {
        speakers: [speaker("s1", "u1@example.test")],
        bubbleUsers: ["u1", "u2", "u3"].map(bubbleUser),
      },
      ...over,
    });

  it("#4612: a person without a speaker card gets one draft linked to the account", () => {
    const { plan, report } = run(raw(), people());
    const [draft] = plan.drafts;
    expect(plan.drafts).toEqual([
      {
        id: draft!.id,
        accountId: "acc3",
        familyName: "Семина",
        givenName: "Анна",
        patronymic: "Олеговна",
        namesakes: ["same"],
      },
    ]);
    expect(plan.moderators.map((m) => [m.expertId, m.position])).toEqual([
      ["x1", 0],
      [draft!.id, 1],
    ]);
    expect(plan.speakers.map((m) => [m.expertId, m.position])).toEqual([
      ["x2", 0],
      ["x1", 1],
      [draft!.id, 0],
    ]);
    expect(report.draftExperts).toEqual([
      { account: "acc3", namesakes: ["same"] },
    ]);
    expect(report.programme.moderators).toMatchObject({
      listed: 3,
      created: 2,
      sameLink: 1,
    });
    expect(report.programme.speakers).toMatchObject({
      listed: 5,
      created: 3,
      notCarried: {
        "row-missing": [{ owner: id("t1"), entry: "2" }],
        "account-unknown": [{ owner: id("t2"), entry: "2" }],
      },
    });
  });

  it("#4612: a role only Directual has uses the draft of the programme, so a second run finds nothing new", () => {
    const { plan } = run(
      raw({
        directualPeople: [
          directualPerson("d", { event: id("a"), user: "u3@example.test" }),
        ],
      }),
      people(),
    );
    expect(plan.people.map((l) => l.expertId)).toContain(plan.drafts[0]!.id);
  });

  it("#4612: a later run finds the draft through the account, also after an editor took the account away", () => {
    for (const over of [
      { experts: [expert("x1"), expert("dr", { accountId: "acc3" })] },
      {
        experts: [expert("x1"), expert("dr")],
        draftOf: new Map([["acc3", "dr"]]),
      },
    ]) {
      const { plan } = run(raw(), people(over));
      expect(plan.drafts).toEqual([]);
      expect(plan.moderators.map((m) => m.expertId)).toEqual(["x1", "dr"]);
    }
  });

  it("#4612: an account without a name, a closed one and one with several cards give no draft", () => {
    const { report } = run(
      raw({
        speakers: {
          speakers: [
            speaker("s1", "u1@example.test"),
            speaker("s2", "u1@example.test"),
          ],
          bubbleUsers: ["u1", "u2", "u3"].map(bubbleUser),
        },
        sections: [
          section("s1", {
            moderators:
              "u1@example.test , u2@example.test , u3@example.test , left@example.test",
          }),
        ],
        talks: [],
      }),
      people({
        experts: [
          expert("x1"),
          expert("x2"),
          expert("gone", { accountId: "acc2", removed: true }),
        ],
        names: new Map([
          ["acc3", { surname: "Семина", firstName: " ", patronymic: null }],
        ]),
        accounts: {
          [id("u1")]: "acc1",
          [id("u2")]: "acc2",
          [id("u3")]: "acc3",
          "left@example.test": { accountId: null, reason: "account-erased" },
        },
      }),
    );
    expect(report.programme.moderators.notCarried).toEqual({
      "several-experts": [{ owner: id("s1"), entry: "1" }],
      "expert-removed": [{ owner: id("s1"), entry: "2" }],
      "account-without-name": [{ owner: id("s1"), entry: "3" }],
      "account-erased": [{ owner: id("s1"), entry: "4" }],
    });
    expect(report.draftExperts).toEqual([]);
  });

  it("#4612: the closed account of an old user leads to nobody else who has the address now", () => {
    const { report } = run(
      raw({ talks: [] }),
      people({
        accounts: {
          [id("u1")]: "acc1",
          [id("u3")]: { accountId: null, reason: "account-erased" },
          "u3@example.test": "acc2",
        },
      }),
    );
    expect(report.programme.moderators.notCarried).toEqual({
      "account-erased": [{ owner: id("s1"), entry: "2" }],
    });
  });

  it("#4612: Directual fills the speakers of a talk Bubble leaves empty, and only then", () => {
    const mirror = directualRow("t1", { speakers: "u2@example.test" });
    const only = (cells: Record<string, string>) =>
      run(
        raw({ talks: [talk("t1", cells)], directualTalks: [mirror] }),
        people(),
      ).plan.speakers.map((s) => s.expertId);
    expect(only({})).toEqual(["x2"]);
    expect(only({ speakers: "u1@example.test" })).toEqual(["x1"]);
  });
});

describe("#4612 programme files, photos and posters", () => {
  const files = new Map([
    ["https://cdn.test/f1.pdf", file("f1", "application/pdf")],
    ["https://cdn.test/f2.pdf", file("f2", "application/pdf")],
    ["https://cdn.test/f3.pdf", file("f3", "application/pdf")],
    ["https://cdn.test/copy.pdf", file("f1", "application/pdf")],
    ["https://cdn.test/p.webp", file("w1", "image/webp")],
    ["https://cdn.test/h.heic", file("h1", "image/heic")],
    ["https://cdn.test/gone", { fileId: "g", held: null }],
  ]);
  const links = (plan: ReturnType<typeof run>["plan"]) =>
    plan.programmeFiles.map((l) => [l.eventId, l.fileId, l.position]);

  it("#4612: the rows in their order, then another file of the older cell; one content is one link", () => {
    const { plan, report } = run(
      {
        events: [
          oldEvent("a", {
            eventProgramFiless: list("r2", "r1", "rc"),
            program_file: "//cdn.test/f3.pdf , //cdn.test/f1.pdf",
          }),
          oldEvent("b", { program_file: "//cdn.test/f1.pdf" }),
        ],
        files: [
          programmeFile("r1", { event: id("a"), file: "//cdn.test/f1.pdf" }),
          programmeFile("r2", {
            event: id("a"),
            file: "//cdn.test/f2.pdf",
            order: "2",
          }),
          programmeFile("rc", { file: "//cdn.test/copy.pdf", order: "3" }),
        ],
      },
      base({ files }),
    );
    expect(links(plan)).toEqual([
      ["ea", "f1", 1],
      ["ea", "f2", 2],
      ["ea", "f3", 3],
      ["eb", "f1", 1],
    ]);
    expect(report.files).toMatchObject({
      rows: { listed: 3, created: 2, sameLink: 1 },
      olderCell: { listed: 3, created: 2, sameLink: 1 },
    });
    expect(plan.traces.programmeFiles).toHaveLength(3);
  });

  it("#4612: a picture serves as a programme file and is named; any other type and a missing file are not linked", () => {
    const { plan, report } = run(
      {
        events: [oldEvent("a")],
        files: [
          programmeFile("r1", { event: id("a"), file: "//cdn.test/p.webp" }),
          programmeFile("r2", { event: id("a"), file: "//cdn.test/h.heic" }),
          programmeFile("r3", { event: id("a"), file: "//cdn.test/none" }),
          programmeFile("r4", { event: id("a"), file: "//cdn.test/gone" }),
          programmeFile("r5", { event: id("a"), file: "" }),
          programmeFile("r6"),
        ],
      },
      base({ files }),
    );
    expect(links(plan)).toEqual([["ea", "w1", 1]]);
    expect(report.files.pictures).toEqual([id("a")]);
    expect(report.files.rows.notCarried).toEqual(
      Object.fromEntries(
        [
          ["names-nothing", "r6"],
          ["no-address", "r5"],
          ["file-missing", "r3"],
          ["file-gone", "r4"],
          ["not-a-programme", "r2"],
        ].map(([reason, name]) => [reason, [{ owner: id(name!), entry: "1" }]]),
      ),
    );
  });

  it("#4612: every photo is linked, HEIC too, in the order of the list; a poster only as webp", () => {
    const cells = {
      report_photos:
        "//cdn.test/p.webp , //cdn.test/h.heic , //cdn.test/f1.pdf",
      place_image: "//cdn.test/p.webp",
    };
    const state = base({
      files,
      events: [dsEvent("ea"), dsEvent("eb")],
      recordings: [recording("ra", "ea"), recording("rb", "eb")],
    });
    const { plan, report } = run(
      {
        events: [
          oldEvent("a", cells),
          oldEvent("b", { place_image: "//cdn.test/h.heic" }),
        ],
      },
      state,
    );
    expect(plan.photos.map((l) => [l.fileId, l.position])).toEqual([
      ["w1", 1],
      ["h1", 2],
    ]);
    expect(plan.posters).toEqual([
      { recordingId: "ra", eventId: "ea", fileId: "w1" },
    ]);
    expect(report.photos).toMatchObject({
      listed: 3,
      created: 2,
      notCarried: { "not-a-picture": [{ owner: id("a"), entry: "3" }] },
    });
    expect(report.posters).toMatchObject({
      listed: 2,
      created: 1,
      notCarried: { "not-a-picture": [{ owner: id("b"), entry: "1" }] },
    });
  });

  it.each([
    [
      "no recording of the import",
      [recording("r", "ea", { made: false })],
      "no-recording",
    ],
    [
      "a retired recording",
      [recording("r", "ea", { active: false })],
      "no-recording",
    ],
    [
      "a typed address",
      [recording("r", "ea", { posterRef: "https://x.test" })],
      "own-poster",
    ],
    [
      "another file",
      [recording("r", "ea", { posterFileId: "w9" })],
      "own-poster",
    ],
    [
      "a poster an editor removed",
      [recording("r", "ea", { hadPoster: true })],
      "taken-away",
    ],
  ])("#4612: no poster over %s", (_, recordings, reason) => {
    const { plan, report } = run(
      { events: [oldEvent("a", { place_image: "//cdn.test/p.webp" })] },
      base({ files, recordings }),
    );
    expect(plan.posters).toEqual([]);
    expect(report.posters.notCarried).toEqual({
      [reason]: [{ owner: id("a"), entry: "1" }],
    });
  });

  it("#4612: the older cell of a file an editor replaced adds nothing", () => {
    const { report } = run(
      {
        events: [oldEvent("a", { program_file: "//cdn.test/f1.pdf" })],
        files: [
          programmeFile("r1", { event: id("a"), file: "//cdn.test/f1.pdf" }),
        ],
      },
      base({
        files,
        programmeFiles: [
          { id: "l1", eventId: "ea", fileId: "own", position: 1 },
        ],
        carried: {
          programmeFiles: held({ "bubble:eventprogramfiles:r1": "l1" }),
        },
      }),
    );
    zero(report.writes);
    expect(report.files.olderCell).toMatchObject({ sameLink: 1 });
  });

  it("#4612: a link that an editor took away or replaced is not made again", () => {
    const raw: RawOver = {
      events: [
        oldEvent("a", {
          program_file: "//cdn.test/f3.pdf",
          report_photos: "//cdn.test/p.webp",
        }),
      ],
      files: [
        programmeFile("r1", { event: id("a"), file: "//cdn.test/f1.pdf" }),
        programmeFile("r2", { event: id("a"), file: "//cdn.test/f2.pdf" }),
      ],
    };
    const { report } = run(
      raw,
      base({
        files,
        programmeFiles: [
          { id: "l1", eventId: "ea", fileId: "own", position: 1 },
        ],
        madeFileLinks: {
          programmeFiles: new Set(["ea f1", "ea f2", "ea f3"]),
          photos: new Set(["ea w1"]),
        },
        carried: {
          programmeFiles: held({
            "bubble:eventprogramfiles:r1": "l1",
            "bubble:eventprogramfiles:r2": "l2",
          }),
        },
      }),
    );
    zero(report.writes);
    expect(report.files.rows).toMatchObject({
      carried: 1,
      notCarried: { "taken-away": [{ owner: id("r2"), entry: "1" }] },
    });
    expect(report.files.olderCell.notCarried).toHaveProperty("taken-away");
    expect(report.photos.notCarried).toHaveProperty("taken-away");
  });
});

describe("#4612 a later run of the programmes", () => {
  const raw = (
    cells: {
      talk?: object;
      section?: object;
      day?: object;
      person?: object;
    } = {},
  ): RawOver => ({
    events: [oldEvent("a", { time_blocks: list("d1"), speakers: list("p1") })],
    people: [person("p1", "s1", { ...cells.person })],
    days: [{ ...day("d1", DAY, "s1"), ...cells.day }],
    sections: [
      section("s1", {
        date: "Jan 1, 0001 2:00 pm",
        programs: list("t1"),
        moderators: "x@example.test",
        ...cells.section,
      }),
    ],
    talks: [talk("t1", { start: "Jan 1, 2024 2:00 pm", ...cells.talk })],
  });
  const stored = (over: StateOver = {}): StateOver =>
    base({
      eventExperts: [
        {
          ...ours,
          id: "l1",
          eventId: "ea",
          expertId: "x1",
          position: 0,
          programRole: "speaker",
          role: null,
        },
      ],
      days: [
        { ...ours, id: "D", parentId: "ea", position: 0, date: "2025-10-07" },
      ],
      sections: [
        {
          ...ours,
          id: "S",
          parentId: "D",
          position: 0,
          startsAt: at("2025-10-07T07:00:00Z"),
          title: "Секция s1",
        },
      ],
      talks: [
        {
          ...ours,
          id: "T",
          parentId: "S",
          position: 0,
          startsAt: at("2025-10-07T07:00:00Z"),
          endsAt: null,
          topic: "Тема t1",
          organisationId: null,
        },
      ],
      moderators: [
        { ...ours, id: "M", parentId: "S", position: 0, expertId: "x2" },
      ],
      ...over,
      people: {
        experts: [
          expert("x1"),
          expert("x2", { accountId: "acc" }),
          expert("x3"),
        ],
        accounts: { "x@example.test": "acc" },
      },
      carried: {
        eventExperts: held({ "bubble:event_people:p1": "l1" }),
        days: held({ "bubble:time_blocks:d1": "D" }),
        sections: held({ "bubble:blocks:s1": "S" }),
        talks: held({ "bubble:programms:t1": "T" }),
        events: held({ "bubble:events:a": "ea" }),
      },
    });
  const first = <T>(rows: readonly T[] | undefined, over: object) =>
    rows!.map((r) => ({ ...r, ...over }));

  it("#4612: the same input writes nothing", () => {
    const { report } = run(raw(), stored());
    zero(report.writes);
    expect(report).toMatchObject({ kept: [], noLongerNamed: [] });
  });

  it("#4612: a changed source changes the rows nobody edited", () => {
    const { plan, report } = run(
      raw({
        person: { role: "Модератор", ...changed },
        section: { title: "Новая", ...changed },
        talk: { theme: "Новая тема", start: "Jan 1, 2024 3:00 pm", ...changed },
      }),
      stored(),
    );
    expect(plan.peopleChanges).toEqual([
      { id: "l1", eventId: "ea", patch: { programRole: "moderator" } },
    ]);
    expect(plan.sectionChanges).toEqual([
      { id: "S", eventId: "ea", patch: { title: "Новая" } },
    ]);
    expect(plan.talkChanges).toEqual([
      {
        id: "T",
        eventId: "ea",
        patch: { topic: "Новая тема", startsAt: at("2025-10-07T08:00:00Z") },
      },
    ]);
    expect(report.writes).toMatchObject({ crosswalk: 0, crosswalkTouched: 3 });
    expect(plan.touched.talks[0]!.modifiedAt).toEqual(LATER_AT);
  });

  it("#4612: what an editor changed stays and is named in the run that sees the change", () => {
    const base = stored();
    const edited = stored({
      eventExperts: first(base.eventExperts, {
        role: "Гость",
        ...editedBy("role"),
      }),
      talks: first(base.talks, { topic: "Правка", ...editedBy("topic") }),
    });
    const { report } = run(raw({ person: changed, talk: changed }), edited);
    expect(report.kept).toEqual([
      { target: "programme_talks", id: "T", fields: ["topic"] },
      { target: "event_experts", id: "l1", fields: ["role"] },
    ]);
    expect(report.writes).toMatchObject({
      eventExpertsChanged: 0,
      talksChanged: 0,
    });
    expect(run(raw(), edited).report.kept).toEqual([]);
  });

  it("#4612: a retired row is not made again, and nothing is added under it", () => {
    const base = stored();
    const retired = { active: false };
    const { report } = run(
      {
        ...raw({ section: { programs: list("t1", "t2") } }),
        talks: [talk("t1", { start: "Jan 1, 2024 2:00 pm" }), talk("t2")],
      },
      stored({
        eventExperts: first(base.eventExperts, retired),
        sections: first(base.sections, retired),
        moderators: first(base.moderators, retired),
      }),
    );
    zero(report.writes);
    // The active talk under it is still in the source.
    expect(report.noLongerNamed).toEqual([]);
    expect(report.programme.talks.bubble.notCarried).toEqual({
      "parent-retired": [id("t2")],
    });
  });

  it("#4612: nothing is added to a retired day, and a day an editor moved gives its sections the date", () => {
    const base = stored();
    const more = {
      ...raw(),
      days: [day("d1", DAY, "s1", "s2")],
      sections: [
        ...raw().sections!,
        section("s2", { date: "Jan 1, 0001 2:00 pm" }),
      ],
    };
    const retired = run(
      more,
      stored({ days: first(base.days, { active: false }) }),
    );
    zero(retired.report.writes);
    expect(retired.report.programme.sections.bubble.notCarried).toEqual({
      "parent-retired": [id("s2")],
    });
    const moved = run(
      more,
      stored({
        days: first(base.days, { date: "2025-10-08", ...editedBy("date") }),
      }),
    );
    expect(moved.plan.sections).toMatchObject([
      { startsAt: at("2025-10-08T07:00:00Z") },
    ]);
  });

  it("#4612: what an editor added is not named as lost", () => {
    const base = stored();
    const own = { made: false };
    const { report } = run(
      raw(),
      stored({
        eventExperts: [
          ...base.eventExperts!,
          {
            ...base.eventExperts![0]!,
            id: "own",
            expertId: "x3",
            position: 1,
            ...own,
          },
        ],
        talks: [
          ...base.talks!,
          { ...base.talks![0]!, id: "own", position: 1, ...own },
        ],
      }),
    );
    expect(report.noLongerNamed).toEqual([]);
  });

  it("#4612: a partner or an end that can no longer be read clears nothing, unless the end would lie before the start", () => {
    const base = stored();
    const held = stored({
      talks: first(base.talks, {
        endsAt: at("2025-10-07T07:30:00Z"),
        organisationId: "org",
      }),
    });
    const unread = { partners: "Никто", end: "скоро", ...changed };
    expect(run(raw({ talk: unread }), held).plan.talkChanges).toEqual([]);
    expect(
      run(raw({ talk: { ...unread, start: "Jan 1, 2024 3:00 pm" } }), held).plan
        .talkChanges[0]!.patch,
    ).toEqual({ startsAt: at("2025-10-07T08:00:00Z"), endsAt: null });
    // An empty cell does clear them.
    expect(
      run(raw({ talk: changed }), held).plan.talkChanges[0]!.patch,
    ).toEqual({ endsAt: null, organisationId: null });
    // The end of an editor stands, so the start cannot pass it.
    const { plan, report } = run(
      raw({ talk: { start: "Jan 1, 2024 3:00 pm", ...changed } }),
      stored({
        talks: first(base.talks, {
          endsAt: at("2025-10-07T07:30:00Z"),
          ...editedBy("endsAt"),
        }),
      }),
    );
    expect(plan.talkChanges).toEqual([]);
    expect(report.kept).toContainEqual({
      target: "programme_talks",
      id: "T",
      fields: ["startsAt"],
    });
  });

  it("#4612: a person whom the list of another event took is named, though the row did not change", () => {
    const state = stored({ events: [dsEvent("ea"), dsEvent("eb")] });
    const { report } = run(
      {
        ...raw(),
        events: [
          oldEvent("a", { time_blocks: list("d1") }),
          oldEvent("b", { speakers: list("p1") }),
        ],
        people: [person("p1", "s1", { event: "" })],
      },
      {
        ...state,
        carried: {
          ...state.carried,
          events: held({ "bubble:events:a": "ea", "bubble:events:b": "eb" }),
        },
      },
    );
    zero(report.writes);
    expect(report.kept).toEqual([
      { target: "event_experts", id: "l1", fields: ["eventId"] },
    ]);
  });

  it("#4612: a start an editor moved past the end of the source keeps the stored end, on every run", () => {
    const base = stored();
    for (const endsAt of [at("2025-10-07T10:00:00Z"), null]) {
      const { plan, report } = run(
        raw({ talk: { end: "Jan 1, 2024 2:30 pm" } }),
        stored({
          talks: first(base.talks, {
            startsAt: at("2025-10-07T09:00:00Z"),
            endsAt,
            ...editedBy("startsAt"),
          }),
        }),
      );
      expect(plan.talkChanges).toEqual([]);
      expect(report.kept).toEqual([
        { target: "programme_talks", id: "T", fields: ["endsAt"] },
      ]);
    }
  });

  it.each([
    [
      "a day without a date",
      { day: { date: "" } },
      "programme_days",
      "D",
      "date",
    ],
    [
      "a section without a title",
      { section: { title: "" } },
      "programme_sections",
      "S",
      "title",
    ],
    [
      "a talk without a topic",
      { talk: { theme: "" } },
      "programme_talks",
      "T",
      "topic",
    ],
    [
      "a talk without a start",
      { talk: { start: "" } },
      "programme_talks",
      "T",
      "startsAt",
    ],
  ])(
    "#4612: %s stays as it is with all below it, takes nothing new, and is named once",
    (_, cells, target, key, field) => {
      const [level] = Object.keys(cells) as (keyof typeof cells)[];
      const input = (extra: object) => ({
        ...raw({
          section: {
            programs: list("t1", "t2"),
            ...(cells as { section?: object }).section,
          },
          ...(level === "section"
            ? {}
            : {
                [level!]: {
                  ...(cells as Record<string, object>)[level!],
                  ...extra,
                },
              }),
        }),
      });
      const build = (extra: object): RawOver => {
        const r = input(extra);
        const s = level === "section" ? extra : {};
        return {
          ...r,
          sections: r.sections!.map((x) => ({ ...x, ...s })),
          talks: level === "talk" ? r.talks! : [...r.talks!, talk("t2")],
        };
      };
      const { report } = run(build(changed), stored());
      zero({ ...report.writes, crosswalkTouched: 0 });
      expect(report.kept).toEqual([{ target, id: key, fields: [field] }]);
      expect(report.noLongerNamed).toEqual([]);
      if (level !== "talk")
        expect(report.programme.talks.bubble.notCarried).toEqual({
          "parent-not-carried": [id("t2")],
        });
      const again = run(build({}), stored()).report;
      zero(again.writes);
      expect(again.kept).toEqual([]);
    },
  );

  it("#4612: a day, a section or a talk that moved to another parent stays, is named, and changes nothing below", () => {
    const base = stored();
    const two = {
      ...raw(),
      events: [oldEvent("a"), oldEvent("b", { time_blocks: list("d1") })],
      people: [],
    };
    const both = stored({
      events: [
        dsEvent("ea"),
        dsEvent("eb", { startsAt: at("2026-01-01T07:00:00Z") }),
      ],
      eventExperts: [],
    });
    const day2 = run(two, {
      ...both,
      carried: {
        ...both.carried,
        eventExperts: new Map(),
        events: held({ "bubble:events:a": "ea", "bubble:events:b": "eb" }),
      },
    }).report;
    expect(day2.kept).toEqual([
      { target: "programme_days", id: "D", fields: ["parentId"] },
    ]);
    zero(day2.writes);
    expect(day2).toMatchObject({
      noLongerNamed: [],
      programme: { moved: [] },
    });
    const talk2 = run(
      raw(),
      stored({ talks: first(base.talks, { parentId: "S2" }) }),
    ).report;
    expect(talk2.kept).toEqual([
      { target: "programme_talks", id: "T", fields: ["parentId"] },
    ]);
    zero(talk2.writes);
    expect(talk2.noLongerNamed).toEqual([]);
  });

  it("#4612: a stored moderator whose account was closed since is not named as lost", () => {
    const state = stored();
    const { report } = run(raw(), {
      ...state,
      people: {
        ...state.people,
        accounts: {
          "x@example.test": { accountId: null, reason: "account-erased" },
        },
      },
    });
    zero(report.writes);
    expect(report.programme.moderators.notCarried).toHaveProperty(
      "account-erased",
    );
    expect(report.noLongerNamed).toEqual([]);
  });

  it("#4612: a new row goes after the stored ones, and a row the source lost is named", () => {
    const { plan, report } = run(
      {
        ...raw({
          section: { programs: list("t2"), moderators: "", ...changed },
        }),
        people: [person("p2", "s3")],
        talks: [talk("t1"), talk("t2")],
      },
      stored(),
    );
    expect(plan.talks).toMatchObject([{ topic: "Тема t2", position: 1 }]);
    expect(plan.people).toMatchObject([{ expertId: "x3", position: 1 }]);
    expect(report.noLongerNamed).toEqual([
      { target: "programme_talks", link: "T" },
      { target: "programme_section_moderators", link: "M" },
      { target: "event_experts", link: "l1" },
    ]);
  });

  it("#4612: the programme follows an event that moved", () => {
    const { plan, report } = run(
      raw(),
      stored({
        events: [dsEvent("ea", { startsAt: at("2025-11-01T13:30:00Z") })],
      }),
    );
    expect(plan.dayChanges).toEqual([
      { id: "D", eventId: "ea", patch: { date: "2025-11-01" } },
    ]);
    expect(plan.talkChanges[0]!.patch).toEqual({
      startsAt: at("2025-11-01T07:00:00Z"),
    });
    expect(report.programme.moved).toHaveLength(1);
  });

  it("#4612: a row whose person changed in the source keeps its link and is named", () => {
    const { report } = run(
      raw({ person: { "speaker (suppler)": id("s3"), ...changed } }),
      stored(),
    );
    zero({ ...report.writes, crosswalkTouched: 0 });
    expect(report.kept).toEqual([
      { target: "event_experts", id: "l1", fields: ["expertId"] },
    ]);
  });

  it("#4612: a source date of Directual moves its crosswalk row", () => {
    const { report } = run(
      {
        ...raw(),
        directualPeople: [
          {
            ...directualPerson("d", { event: id("a"), user: "x@example.test" }),
            "@dateChanged": DIRECTUAL_LATER,
          },
        ],
      },
      {
        ...stored(),
        eventExperts: [
          ...stored().eventExperts!,
          {
            ...stored().eventExperts![0]!,
            id: "l2",
            expertId: "x2",
            position: 1,
          },
        ],
        carried: {
          ...stored().carried,
          eventExperts: held({
            "bubble:event_people:p1": "l1",
            "directual:event_people:d": "l2",
          }),
        },
      },
    );
    expect(report.writes).toMatchObject({
      crosswalkTouched: 1,
      eventExperts: 0,
    });
  });
});
