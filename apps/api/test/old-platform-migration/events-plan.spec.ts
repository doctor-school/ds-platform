import {
  AttachRecordingRequestSchema,
  UpdateEventRequestSchema,
} from "@ds/schemas";
import { describe, expect, it } from "vitest";

import {
  oldRecording,
  oldVenue,
} from "../../src/old-platform-migration/events/event-records.js";
import {
  oldLength,
  planEvents,
  type DsState,
} from "../../src/old-platform-migration/events/events-plan.js";
import { eventsReport } from "../../src/old-platform-migration/events/events-report.js";
import {
  directualEvent,
  ds,
  dsEvent,
  dsOrganisationLink,
  dsRecording,
  event,
  HEX,
  KINDS,
  lists,
  old,
  organisation,
  project,
  RUTUBE,
  RUTUBE_VIDEO,
  START_AT,
  tables,
  YOUTUBE,
} from "./events-fixtures.js";
import {
  directualProject,
  held,
  id,
  LATER,
  LATER_AT,
  partner,
  partnerLink,
  project as projectRow,
  TYPES,
} from "./projects-fixtures.js";

type Raw = NonNullable<Parameters<typeof old>[0]>;
type State = NonNullable<Parameters<typeof ds>[0]>;
type Projects = Partial<Raw["projects"]>;
const raw = (over: Omit<Raw, "projects"> & { projects?: Projects }) =>
  old(over as Raw);
const run = (
  over: Parameters<typeof raw>[0],
  state: State = {},
  known = tables(),
) => {
  const plan = planEvents(raw(over), ds(state), known);
  return { plan, report: eventsReport(plan, true) };
};
/** One Bubble event and what the plan makes of it. */
const one = (
  cells: Record<string, string> = {},
  state?: State,
  known = tables(),
) => {
  const { plan, report } = run(
    { events: [event("a", "Эфир", cells)] },
    state,
    known,
  );
  return { plan, report, made: plan.events[0]! };
};

describe("#4612 the values of an old event", () => {
  it.each([
    [YOUTUBE, { provider: "youtube", embedRef: YOUTUBE }],
    [RUTUBE, { provider: "rutube", embedRef: HEX }],
    [`https://rutube.ru/video/${HEX}/`, { provider: "rutube", embedRef: HEX }],
    [
      `https://rutube.ru/video/private/${HEX}/?p=k`,
      { refused: "private-link", provider: "rutube", embedRef: HEX },
    ],
    ["Название записи", { refused: "not-a-link" }],
    [`https://example.test/${HEX}`, { refused: "not-a-link" }],
    ["", null],
  ])("#4612: the recording cell «%s»", (text, expected) => {
    expect(oldRecording(text)).toEqual(expected);
  });

  it.each([
    ["Пермь", "ул. Лесная, 1", "Пермь, ул. Лесная, 1"],
    ["Пермь", "г. ПЕРМЬ, ул. Лесная, 1", "г. ПЕРМЬ, ул. Лесная, 1"],
    ["Пермь", "ул. Пермьская, 1", "Пермь, ул. Пермьская, 1"],
    ["Орёл", "Орел, ул. Лесная", "Орел, ул. Лесная"],
    ["Пермь", "", "Пермь"],
    ["", "ул. Лесная, 1", "ул. Лесная, 1"],
    ["", "", ""],
  ])("#4612: the city «%s» and the address «%s»", (city, address, venue) => {
    expect(oldVenue(city, address)).toBe(venue);
  });

  const at = (text: string) => new Date(text);
  it.each([
    ["the duration", { duration: 75 }, 5400, 75, "duration"],
    [
      "the end minus the start",
      { endsAt: at("2025-10-07T15:00:00Z") },
      5400,
      90,
      "same-day",
    ],
    [
      "a whole day",
      { endsAt: at("2025-10-08T13:30:00Z") },
      60,
      1440,
      "same-day",
    ],
    [
      "several days, by the clock",
      { endsAt: at("2025-10-09T21:30:00Z") },
      60,
      480,
      "several-days",
    ],
    [
      "several whole days, so the recording",
      { endsAt: at("2025-10-09T13:30:00Z") },
      5430,
      91,
      "recording",
    ],
    ["the end at the start, so the recording", {}, 6991, 117, "recording"],
    ["a recording of seconds", {}, 15, 1, "recording"],
    [
      "the end before the start",
      { endsAt: at("2025-10-07T12:00:00Z") },
      null,
      90,
      "usual",
    ],
    ["nothing, online", { endsAt: null }, null, 90, "usual"],
    [
      "nothing, in person",
      { endsAt: null, format: "offline" as const },
      null,
      480,
      "usual",
    ],
  ])("#4612: the length is %s", (_, over, recording, minutes, source) => {
    const e = {
      duration: null,
      startsAt: START_AT,
      endsAt: START_AT,
      format: "online" as const,
      ...over,
    };
    expect(oldLength(e, recording)).toEqual({ minutes, source });
  });

  it("#4612: a start of the table wins over the exported one", () => {
    const { made, report } = one(
      {},
      {},
      tables({}, { a: "2025-10-07T09:00:00+07:00" }),
    );
    expect(made.values.startsAt).toEqual(new Date("2025-10-07T02:00:00Z"));
    expect(report.bySource.starts).toEqual({ asExported: 0, fromTable: 1 });
  });

  it("#4612: every new row passes the contracts an editor saves it with", () => {
    const { plan } = run(
      {
        events: [
          event("a", "  Два   пробела ", {
            desc: "Текст",
            city: "Пермь",
            report_videos: RUTUBE,
          }),
          event("b", "Очень старое", {
            start_date: "Jan 1, 1970 7:00 am",
            duration: "",
          }),
        ],
        directualEvents: [
          directualEvent("d", "Лекция", {
            start_date: "2025-10-07T13:30:45.123Z",
          }),
        ],
      },
      {},
      tables({ a: [3600, true, RUTUBE_VIDEO] }),
    );
    expect(plan.events).toHaveLength(3);
    for (const t of plan.events) {
      const { startsAt, kindId: _, ...values } = t.values;
      expect(startsAt.getTime() % 60_000).toBe(0);
      expect(UpdateEventRequestSchema.parse(values)).toEqual(values);
    }
    expect(plan.events.map((t) => t.values.title)).toContain("Два пробела");
    for (const {
      values: { status: __, ...r },
    } of plan.recordings)
      expect(
        AttachRecordingRequestSchema.parse({ kind: "edited", ...r }),
      ).toMatchObject(r);
  });

  it("#4612: a length nobody can use and a city nobody can resolve are named", () => {
    const { plan, report } = run({
      events: [
        event("a", "Один", { duration: "2000" }),
        event("b", "Два", { duration: "", end_date: "скоро" }),
        event("c", "Три", { duration: "0" }),
        event("e", "Конец раньше", { end_date: "Oct 7, 2025 8:29 pm" }),
      ],
      directualEvents: [
        directualEvent("d", "Лекция", {
          city: "1699999999999x123",
          address: "ул. Лесная",
        }),
      ],
    });
    expect(report.events).toMatchObject({
      lengthsUnread: [id("a"), id("b"), id("e")],
      citiesUnknown: [id("d")],
      citiesNotLinked: 0,
    });
    expect(plan.events.at(-1)!.values.venue).toBe("ул. Лесная");
  });

  it("#4612: a text DS cannot hold stays raw and is named", () => {
    const { made, report } = one({
      desc: "я".repeat(20_001),
      address: "я".repeat(301),
    });
    expect(made.values).toMatchObject({ description: "", venue: null });
    expect(report.events).toMatchObject({
      descriptionsTooLong: [id("a")],
      venuesTooLong: [id("a")],
    });
  });
});

describe("#4612 which old events are carried", () => {
  const twin = { title: "Повтор" };
  it("#4612: Bubble wins over its mirror; a repeat, a draft nobody joined, a row without a title or from 1970 are no events", () => {
    const { plan, report } = run({
      events: [
        event("a", "Эфир"),
        event("r", twin.title),
        event("n", "", {}),
        event("x", "Без даты", { start_date: "" }),
      ],
      directualEvents: [
        directualEvent("a", "Зеркало"),
        directualEvent("copy", "ПОВТОР"),
        directualEvent("draft", "Черновик", { draft: "true" }),
        directualEvent("joined", "Черновик с записью", { draft: "true" }),
        directualEvent("empty", ""),
        directualEvent("old", "Начало времён", {
          start_date: "1970-01-01T00:00:00.000Z",
        }),
        directualEvent("own", "Лекция"),
      ],
      registeredEvents: [id("joined")],
    });
    expect(report.events.bubble).toEqual({
      read: 4,
      created: 2,
      carried: 0,
      notCarried: { "title-missing": [id("n")], "start-unreadable": [id("x")] },
    });
    expect(report.events.directual).toEqual({
      read: 7,
      created: 2,
      carried: 0,
      mirrored: 1,
      repeats: [id("copy")],
      notCarried: {
        "title-missing": [id("empty")],
        "unused-draft": [id("draft")],
        "start-1970": [id("old")],
      },
    });
    const copy = plan.eventTraces.find((t) => t.record.id === id("copy"))!;
    expect(copy.event.record.id).toBe(id("r"));
    expect(plan.events.map((t) => t.slug)).toContain(
      `legacy-${id("own").toLowerCase()}`,
    );
  });

  it("#4612: a title that repeats two events of Bubble is an event of its own", () => {
    const { report } = run({
      events: [event("a", twin.title), event("b", twin.title)],
      directualEvents: [directualEvent("copy", twin.title)],
    });
    expect(report.events.directual).toMatchObject({ created: 1, repeats: [] });
  });

  it("#4612: a taken page address gets the next number and is named", () => {
    const { made, report } = one(
      {},
      { events: [dsEvent("own", { slug: "legacy-a" })] },
    );
    expect(made.slug).toBe("legacy-a-2");
    expect(report.events.slugsNumbered).toEqual([id("a")]);
  });

  it("#4612: two old events of one code get two addresses", () => {
    const { plan } = run({
      events: [event("a", "Один"), event("b", "Два", { Slug: "a" })],
    });
    expect(plan.events.map((t) => t.slug)).toEqual(["legacy-a", "legacy-a-2"]);
  });

  it("#4612: an event of DS's own with the title and the start is named, not reused", () => {
    const { report } = one({}, { events: [dsEvent("own", { slug: "own" })] });
    expect(report.writes.events).toBe(1);
    expect(report.events.sameInDs).toEqual([
      { source: id("a"), inDs: ["own"] },
    ]);
  });
});

describe("#4612 the archive", () => {
  const video = { report_videos: YOUTUBE };
  it.each([
    ["plays", video, { a: [3600, true] }, "in_archive", "published", undefined],
    [
      "does not play",
      video,
      { a: [3600, false] },
      "hidden",
      "draft",
      "recording-does-not-play",
    ],
    [
      "is not in the table",
      video,
      {},
      "hidden",
      "draft",
      "recording-not-checked",
    ],
    [
      "plays, but the event has no archive flag",
      { ...video, archive: "нет" },
      { a: [3600, true] },
      "hidden",
      "published",
      "not-archived",
    ],
    [
      "plays, but the event starts in 1970",
      { ...video, start_date: "Jan 1, 1970 7:00 am" },
      { a: [3600, true] },
      "hidden",
      "published",
      "start-1970",
    ],
    ["does not exist", {}, {}, "hidden", undefined, "no-recording"],
    [
      "opens with a key only",
      { report_videos: `https://rutube.ru/video/private/${HEX}/?p=k` },
      { a: [3600, true] },
      "hidden",
      undefined,
      "no-recording",
    ],
  ])("#4612: the recording %s", (_, cells, known, state, status, because) => {
    const { made, plan } = one(
      cells as Record<string, string>,
      {},
      tables(known as never),
    );
    expect(made.state).toBe(state);
    expect(plan.recordings[0]?.values.status).toBe(status);
    expect([...plan.hidden.values()][0]).toBe(because);
  });

  it("#4612: a line that measured another video says nothing of this one", () => {
    const { plan, made, report } = one(
      video,
      {},
      tables({ a: [3600, true, RUTUBE_VIDEO] }),
    );
    expect(plan.recordings[0]!.values).toMatchObject({
      status: "draft",
      durationSec: null,
    });
    expect(made.state).toBe("hidden");
    expect(report.bySource.hidden["recording-not-checked"]).toEqual([id("a")]);
  });

  it("#4612: the length of a video with a key is taken only when it is the measured one", () => {
    const link = `https://rutube.ru/video/private/${HEX}/?p=k`;
    const cells = { report_videos: link, duration: "" };
    const lengths = (video?: string) =>
      one(cells, {}, tables({ a: [3600, true, video] })).made.values
        .durationMin;
    expect(lengths(RUTUBE_VIDEO)).toBe(60);
    expect(lengths()).toBe(90);
  });

  it("#4612: a recording was first public at the end of its event", () => {
    const { plan } = one(video, {}, tables({ a: [3600, true] }));
    expect(plan.recordings[0]).toMatchObject({
      values: { provider: "youtube", embedRef: YOUTUBE, durationSec: 3600 },
      publishedAt: new Date("2025-10-07T15:30:00Z"),
    });
  });

  it("#4612: Directual fills an empty cell of Bubble; its own events stay hidden", () => {
    const { plan, report } = run(
      {
        events: [
          event("a", "Эфир"),
          event("b", "Второй", { report_videos: YOUTUBE }),
        ],
        directualEvents: [
          directualEvent("a", "Эфир", { report_videos: RUTUBE }),
          directualEvent("b", "Второй", { report_videos: RUTUBE }),
          directualEvent("d", "Лекция", { archive: "true" }),
        ],
      },
      {},
      tables({ a: [3600, true, RUTUBE_VIDEO], b: [3600, true] }),
    );
    expect(plan.recordings.map((r) => r.values.provider)).toEqual([
      "rutube",
      "youtube",
    ]);
    expect(report.recordings).toMatchObject({
      fromDirectual: 1,
      bubble: { listed: 2, created: 2 },
    });
    expect(report.bySource).toMatchObject({
      inArchive: 2,
      hidden: { "only-in-directual": 1 },
    });
  });
});

describe("#4612 kinds and formats", () => {
  const kindOf = (cells: Record<string, string>, state?: State) => {
    const { made, plan, report } = one(cells, state);
    return {
      slug: made.kind.slug,
      format: made.values.participationFormat,
      fresh: plan.newKinds.map((k) => k.title),
      replaced: report.events.kindsReplaced.length,
    };
  };
  it.each([
    ["Онлайн", "Вебинар", "vebinar", "online", [], 0],
    ["Онлайн", "", "vebinar", "online", [], 0],
    ["Офлайн", "Конгресс", "kongress", "offline", [], 0],
    ["Офлайн", "Клуб", "vstrecha-kluba", "offline", [], 0],
    ["Онлайн", "Клубы", "vstrecha-kluba", "online", [], 0],
    [
      "Офлайн",
      "Практическая школа",
      "prakticheskaya-shkola",
      "offline",
      ["Практическая школа"],
      0,
    ],
    [
      "Онлайн",
      "Образовательная школа",
      "obrazovatelnaya-shkola",
      "online",
      ["Образовательная школа"],
      0,
    ],
    ["Офлайн", "Слет", "slet", "offline", ["Слёт"], 0],
    ["Онлайн", "Конгресс", "vebinar", "online", [], 1],
    [
      "Офлайн",
      "Вебинар",
      "prakticheskaya-shkola",
      "offline",
      ["Практическая школа"],
      1,
    ],
  ])(
    "#4612: «%s» and «%s»",
    (format, offline_format_types, slug, stored, fresh, replaced) => {
      expect(kindOf({ format, offline_format_types })).toEqual({
        slug,
        format: stored,
        fresh,
        replaced,
      });
    },
  );

  it("#4612: a kind an editor made under the title is used; one that is not published refuses the run", () => {
    const own = {
      ...KINDS[2]!,
      id: "own",
      slug: "shkola",
      title: "Практическая Школа",
    };
    const cells = {
      format: "Офлайн",
      offline_format_types: "Практическая школа",
    };
    expect(one(cells, { kinds: [...KINDS, own] }).made.values.kindId).toBe(
      "own",
    );
    expect(() =>
      one(cells, { kinds: [...KINDS, { ...own, status: "retired" }] }),
    ).toThrow(/«prakticheskaya-shkola» is retired/);
  });

  it.each([
    ["format", "Гибрид"],
    ["offline_format_types", "Поход"],
    ["archive", "возможно"],
  ])(
    "#4612: an unknown %s refuses the run without showing it",
    (column, value) => {
      expect(() => one({ [column]: value })).toThrow(
        /1 row\(s\) of raw_bubble\.events have an unknown/,
      );
      expect(() => one({ [column]: value })).not.toThrow(new RegExp(value));
    },
  );
});

/** A state in which the projects import has carried the rows of `projects`. */
const after = (projects: Projects, over: State = {}): State => {
  const entries = (
    entity: string,
    rows: readonly Record<string, string>[],
    key: string,
    system = "bubble",
  ) =>
    rows.map(
      (r) =>
        [
          `${system}:${entity}:${r[key]!.split("x").slice(1).join("x")}`,
          `${entity[0]}-${r[key]!.split("x").slice(1).join("x")}`,
        ] as const,
    );
  const partners = entries("partners", projects.partners ?? [], "unique id");
  const own = [
    ...entries("projects", projects.projects ?? [], "unique id"),
    ...entries("project", projects.directualProjects ?? [], "id", "directual"),
  ];
  return {
    organisations: partners.map(([, key]) => organisation(key)),
    projects: own.map(([, key], i) =>
      project(
        key,
        [...(projects.projects ?? []), ...(projects.directualProjects ?? [])][
          i
        ]!["title"]!,
      ),
    ),
    ...over,
    carried: {
      organisations: held(Object.fromEntries(partners)),
      projects: held(Object.fromEntries(own)),
      ...over.carried,
    },
  };
};

describe("#4612 the projects of an event", () => {
  const projects = {
    projects: [projectRow("p1", "Школа"), projectRow("p2", "Клуб")],
    directualProjects: [directualProject("p3", "Лекторий")],
  };
  it("#4612: the run refuses while old partners or projects are not carried", () => {
    const partners = [partner("o", "Ромашка"), partner("nameless", "")];
    expect(() => run({ projects: { ...projects, partners } })).toThrow(
      /1 old partner.*3 old project.*old-platform:projects/,
    );
  });
  it("#4612: the run refuses while no old specialty is matched", () => {
    expect(() => one({}, { specialties: new Map() })).toThrow(
      /old-platform:cleanse/,
    );
  });

  it("#4612: a link per project; the school is the title of the project, of several the one the event names, of none Doctor.School", () => {
    const { plan, report } = run(
      {
        projects,
        events: [
          event("a", "Один"),
          event("b", "Два", { project: "КЛУБ" }),
          event("c", "Ноль"),
        ],
        directualEvents: [directualEvent("d", "Лекция", { project: id("p3") })],
        projectEvents: [lists("p1", "a", "b", "gone"), lists("p2", "b")],
      },
      after(projects),
    );
    expect(
      plan.projectLinks.map((l) => [l.event.record.id, l.projectId]),
    ).toEqual([
      [id("a"), "p-p1"],
      [id("b"), "p-p1"],
      [id("b"), "p-p2"],
      [id("d"), "p-p3"],
    ]);
    expect(
      Object.fromEntries(
        plan.events.map((t) => [t.record.id, t.values.school]),
      ),
    ).toEqual({
      [id("a")]: "Школа",
      [id("b")]: "Клуб",
      [id("c")]: "Doctor.School",
      [id("d")]: "Лекторий",
    });
    expect(report.projects.bubble).toEqual({
      listed: 4,
      created: 3,
      sameLink: 0,
      carried: 0,
      notCarried: {
        "event-not-carried": [{ event: id("gone"), entry: id("p1") }],
      },
    });
    expect(report.projects.directual).toMatchObject({ listed: 1, created: 1 });
    expect(report.bySource.projects).toEqual({ none: 1, one: 2, several: 1 });
  });

  it("#4612: a retired project gets no link; one the event names that is not in raw is named", () => {
    const state = after(projects);
    const { report } = run(
      {
        projects,
        events: [event("a", "Один")],
        directualEvents: [
          directualEvent("d", "Лекция", { project: id("lost") }),
        ],
        projectEvents: [lists("p1", "a")],
      },
      {
        ...state,
        projects: state.projects!.map((p) => ({
          ...p,
          retired: p.id === "p-p1",
        })),
      },
    );
    expect(report.projects.bubble.notCarried).toEqual({
      "project-retired": [{ event: id("a"), entry: id("p1") }],
    });
    expect(report.projects.directual.notCarried).toEqual({
      "project-not-carried": [{ event: id("d"), entry: id("lost") }],
    });
  });
});

describe("#4612 the partners and associations of an event", () => {
  const partners = [
    partner("o1", "Ромашка"),
    partner("o2", "Лютик"),
    partner("o3", "Пион"),
  ];
  const list = (...names: string[]) => names.map(id).join(" , ");
  const linkOf = (plan: ReturnType<typeof run>["plan"]) =>
    plan.organisationLinks.map((l) => [
      l.event.record.id,
      l.organisationId,
      l.role,
      l.partnershipLevelId,
      l.note,
      l.isPrimary,
    ]);

  it("#4612: a link per partner in the order of the list, the first is primary; a row two events list gives a link to each", () => {
    const projects = {
      partners,
      partnerLinks: [
        partnerLink("l1", "ЛЮТИК", "Генеральный партнер"),
        partnerLink("l2", "Ромашка", "Партнер проекта"),
        partnerLink("l3", "Пион", "не подтвержен"),
        partnerLink("l4", "Нет такого"),
        partnerLink("l5", "Пион"),
        partnerLink("l6", "Пион"),
        partnerLink("l7", "Пион", "", { project: "Школа" }),
      ],
    };
    const { plan, report } = run(
      {
        projects,
        events: [
          event("a", "Один", {
            partners: list("l3", "l1", "l2", "l4", "lost"),
          }),
          event("b", "Два", { partners: list("l1") }),
        ],
        partnerLinkEvents: [
          { "unique id": id("l1"), event: "Два" },
          { "unique id": id("l5"), event: "Один" },
        ],
      },
      after(projects),
    );
    expect(linkOf(plan)).toEqual([
      [id("a"), "p-o2", "investor", "l-general", null, true],
      [id("a"), "p-o1", "investor", null, "Партнер проекта", false],
      [id("b"), "p-o2", "investor", "l-general", null, true],
    ]);
    expect(report.partners).toMatchObject({
      bubble: {
        listed: 6,
        created: 3,
        notCarried: {
          "not-confirmed": [{ event: id("a"), entry: id("l3") }],
          "partner-unknown": [{ event: id("a"), entry: id("l4") }],
          "link-missing": [{ event: id("a"), entry: id("lost") }],
        },
      },
      partnership: { level: 2, label: 1, empty: 0 },
    });
    expect(report.partnerLinkRows).toEqual({
      read: 7,
      sharedByEvents: 1,
      listedByEvents: 4,
      listedByProjects: 0,
      removedFromEvents: [id("l5")],
      removedFromProjects: [id("l7")],
      namingNothing: [id("l6")],
    });
    // The crosswalk row of the shared one is the link of the event it names.
    const shared = plan.linkTraces.find((t) => t.record.id === id("l1"))!;
    expect(shared.link).toBe(plan.organisationLinks[2]);
    expect(plan.linkTraces).toHaveLength(2);
  });

  it("#4612: two partners that are one organisation, and an association that is a partner too, give one link", () => {
    const projects = {
      partners,
      partnerLinks: [
        partnerLink("l1", "Ромашка"),
        partnerLink("l2", "Лютик", "Стратегический партнер"),
      ],
    };
    const state = after(projects, {
      organisations: [
        organisation("one", "investor", "professional-association"),
      ],
      associations: new Map([["Общество", "one"]]),
    });
    const { plan, report } = run(
      {
        projects,
        events: [
          event("a", "Один", {
            partners: list("l1", "l2"),
            associations: "Общество",
          }),
        ],
      },
      {
        ...state,
        carried: {
          ...state.carried,
          organisations: held({
            "bubble:partners:o1": "one",
            "bubble:partners:o2": "one",
            "bubble:partners:o3": "one",
          }),
        },
      },
    );
    expect(linkOf(plan)).toEqual([
      [id("a"), "one", "investor", "l-strategic", null, true],
    ]);
    expect(report.partners.bubble).toMatchObject({ created: 1, sameLink: 1 });
    expect(report.associations.bubble).toMatchObject({
      listed: 1,
      sameLink: 1,
    });
    expect(plan.linkTraces.map((t) => t.link)).toEqual([
      plan.organisationLinks[0],
      plan.organisationLinks[0],
    ]);
  });

  it("#5331: both titles of one company on one event give one link with the note of the title that stays, in either order of the list", () => {
    const projects = {
      partners: [
        partner("o1", "Stryker"),
        partner("o2", "Stryker_материалы", { "Modified Date": LATER }),
      ],
      partnerLinks: [
        partnerLink("l1", "Stryker", "Партнер проекта"),
        partnerLink("l2", "Stryker_материалы", "Материалы Stryker"),
      ],
    };
    const state = after(projects, { organisations: [organisation("one")] });
    for (const order of [
      ["l1", "l2"],
      ["l2", "l1"],
    ]) {
      const { plan, report } = run(
        {
          projects,
          events: [event("a", "Один", { partners: list(...order) })],
        },
        {
          ...state,
          carried: {
            ...state.carried,
            organisations: held({
              "bubble:partners:o1": "one",
              "bubble:partners:o2": "one",
            }),
          },
        },
      );
      expect(linkOf(plan)).toEqual([
        [id("a"), "one", "investor", null, "Партнер проекта", true],
      ]);
      expect(report.partners.bubble).toMatchObject({ created: 1, sameLink: 1 });
      expect(plan.linkTraces).toHaveLength(2);
    }
  });

  it("#4612: an association has its own role and is never the primary one; one that waits for a reviewer is named by its place", () => {
    const { plan, report } = run(
      {
        associations: [{ id: "1", title: "Общество, секция" }],
        events: [
          event("a", "Один", {
            associations: "Общество, секция , АНО «Союз» , Кружок",
          }),
        ],
      },
      {
        organisations: [
          organisation("x", "professional-association"),
          organisation("y", "professional-association"),
        ],
        associations: new Map([
          ["Общество, секция", "x"],
          ["Кружок", null],
        ]),
        associationKeys: new Map([["союз", "y"]]),
      },
    );
    expect(linkOf(plan)).toEqual([
      [id("a"), "x", "professional-association", null, null, false],
      [id("a"), "y", "professional-association", null, null, false],
    ]);
    expect(report.associations.bubble).toEqual({
      listed: 3,
      created: 2,
      sameLink: 0,
      carried: 0,
      notCarried: { "not-matched": [{ event: id("a"), entry: "3" }] },
    });
  });

  it("#4612: a retired organisation and one without the role get no link", () => {
    const projects = {
      partners,
      partnerLinks: [partnerLink("l1", "Ромашка"), partnerLink("l2", "Лютик")],
    };
    const { plan, report } = run(
      {
        projects,
        events: [event("a", "Один", { partners: list("l1", "l2") })],
      },
      after(projects, {
        organisations: [
          { ...organisation("p-o1"), retired: true },
          organisation("p-o2", "clinical-base"),
          organisation("p-o3"),
        ],
      }),
    );
    expect(plan.organisationLinks).toEqual([]);
    expect(report.partners.bubble.notCarried).toEqual({
      "organisation-retired": [{ event: id("a"), entry: id("l1") }],
      "role-not-held": [{ event: id("a"), entry: id("l2") }],
    });
  });

  it("#4612: a row a project list has used keeps its crosswalk row", () => {
    const projects = { partners, partnerLinks: [partnerLink("l1", "Ромашка")] };
    const state = after(projects);
    const { plan } = run(
      { projects, events: [event("a", "Один", { partners: list("l1") })] },
      {
        ...state,
        carried: {
          ...state.carried,
          projectOrganisations: held({ "bubble:partners_projects:l1": "pl" }),
        },
      },
    );
    expect(plan.organisationLinks).toHaveLength(1);
    expect(plan.linkTraces).toEqual([]);
  });

  it("#4612: an event only Directual has finds its partner by the id, in a row only Directual has", () => {
    const projects = {
      partners,
      directualPartnerLinks: [
        {
          id: id("l9"),
          partner: id("o2"),
          type: TYPES[1]!["unique id"],
          "@dateChanged": "",
        },
      ],
    };
    const { plan } = run(
      {
        projects,
        directualEvents: [
          directualEvent("d", "Лекция", { partners: id("l9") }),
        ],
      },
      after(projects),
    );
    expect(linkOf(plan)).toEqual([
      [id("d"), "p-o2", "investor", "l-general", null, true],
    ]);
  });
});

describe("#4612 the specialties of an event", () => {
  it("#4612: the main ones first, each once; the first matched is primary; the rest is named by its place", () => {
    const { plan, report } = run({
      specialities: [{ id: "7", title: "Терапия" }],
      events: [
        event("a", "Один", {
          main_specialties: "Другое , Терапия , Терапевт",
          other_specialties: "Кардиология",
        }),
      ],
      directualEvents: [
        directualEvent("d", "Лекция", {
          main_specialties: "7",
          other_specialties: "8",
        }),
      ],
    });
    expect(
      plan.specialtyLinks.map((l) => [
        l.event.record.id,
        l.specialtyId,
        l.isPrimary,
        l.position,
      ]),
    ).toEqual([
      [id("a"), "s-therapy", true, 0],
      [id("a"), "s-cardio", false, 1],
      [id("d"), "s-therapy", true, 0],
    ]);
    expect(report.specialties).toMatchObject({
      bubble: {
        listed: 4,
        created: 2,
        sameLink: 1,
        notCarried: { "not-matched": [{ event: id("a"), entry: "1" }] },
      },
      directual: {
        listed: 2,
        created: 1,
        notCarried: { "not-matched": [{ event: id("d"), entry: "2" }] },
      },
      eventsWithout: [],
    });
  });
  it("#4612: a title with a comma is one title", () => {
    const title = "Акушерство, гинекология";
    const plan = planEvents(
      old(
        {
          events: [
            event("a", "Один", { main_specialties: `Терапия , ${title}` }),
          ],
        },
        [title],
      ),
      ds({ specialties: new Map([[title, "s-g"]]) }),
      tables(),
    );
    expect(plan.specialtyLinks.map((l) => l.specialtyId)).toEqual(["s-g"]);
  });
});

describe("#4612 a later run", () => {
  const partners = [partner("o1", "Ромашка"), partner("o2", "Лютик")];
  const projects = {
    partners,
    partnerLinks: [partnerLink("l1", "Ромашка", "Генеральный партнер")],
  };
  const cells = {
    report_videos: YOUTUBE,
    partners: id("l1"),
    main_specialties: "Терапия",
  };
  const known = tables({ a: [3600, true] });
  /** What a first run left of the event «a». */
  const ran = (over: Partial<DsState> = {}): State => {
    const base = after(projects);
    return {
      ...base,
      events: [dsEvent("e", { state: "in_archive" })],
      recordings: [dsRecording("r", "e")],
      organisationLinks: [
        dsOrganisationLink("ol", "e", "p-o1", {
          partnershipLevelId: "l-general",
        }),
      ],
      specialtyLinks: [
        {
          id: "sl",
          eventId: "e",
          specialtyId: "s-therapy",
          isPrimary: true,
          position: 0,
          active: true,
          made: true,
          edited: new Set(),
        },
      ],
      ...over,
      carried: {
        ...base.carried,
        events: held({ "bubble:events:a": "e" }),
        eventOrganisations: held({ "bubble:partners_projects:l1": "ol" }),
      },
    };
  };
  const again = (
    over: Record<string, string>,
    state = ran(),
    t = known,
    more: Projects = {},
  ) =>
    run(
      {
        projects: { ...projects, ...more },
        events: [event("a", "Эфир", { ...cells, ...over })],
      },
      state,
      t,
    );
  const changed = { "Modified Date": LATER };

  it("#4612: the same input changes nothing", () => {
    const { report } = again({});
    expect(new Set(Object.values(report.writes))).toEqual(new Set([0]));
    expect(report).toMatchObject({
      kept: [],
      noLongerNamed: [],
      events: { bubble: { carried: 1 } },
      partners: { bubble: { carried: 1 } },
    });
  });

  it("#4612: a changed source changes the fields nobody edited; an edited one is named once", () => {
    const state = ran({
      events: [
        dsEvent("e", {
          state: "in_archive",
          title: "Правка",
          edited: new Set(["title"]),
        }),
      ],
    });
    const next = { title: "Из источника", desc: "Новый текст", duration: "90" };
    const { plan, report } = again({ ...next, ...changed }, state);
    expect(plan.events[0]!.patch).toEqual({
      description: "Новый текст",
      durationMin: 90,
    });
    expect(report.kept).toEqual([
      { target: "events", id: "e", fields: ["title"] },
    ]);
    expect(plan.touched.events[0]!.modifiedAt).toEqual(LATER_AT);
    // Without a new source date the texts are not looked at.
    expect(again({ title: "Другое" }, state).report).toMatchObject({
      kept: [],
      writes: { eventsChanged: 0 },
    });
  });

  it("#4612: a state an editor set stays; the flag of the source moves the others", () => {
    const flag = { archive: "нет", ...changed };
    expect(again(flag).plan.events[0]!.patch).toEqual({ state: "hidden" });
    const edited = ran({
      events: [
        dsEvent("e", { state: "in_archive", edited: new Set(["state"]) }),
      ],
    });
    expect(again(flag, edited).plan.events).toEqual([]);
    expect(again(flag, edited).report.kept).toEqual([
      { target: "events", id: "e", fields: ["state"] },
    ]);
  });

  it("#4612: a video the table now says plays is published and opens its event; one that stopped goes back", () => {
    const draft = ran({
      events: [dsEvent("e")],
      recordings: [
        dsRecording("r", "e", { status: "draft", firstPublishedAt: null }),
      ],
    });
    const { plan } = again({}, draft);
    expect(plan.recordings[0]!.patch).toEqual({ status: "published" });
    expect(plan.events[0]!.patch).toEqual({ state: "in_archive" });
    const back = again({}, ran(), tables({ a: [3600, false] })).plan;
    expect(back.recordings[0]!.patch).toEqual({ status: "draft" });
    expect(back.events[0]!.patch).toEqual({ state: "hidden" });
  });

  it("#4612: a recording an editor changed, retired or replaced stays as it is, and so does its event", () => {
    const by = (over: Parameters<typeof dsRecording>[2]) =>
      ran({ recordings: [dsRecording("r", "e", over)] });
    const edited = again(
      { report_videos: RUTUBE, ...changed },
      by({ embedRef: "zzzzzzzzzzz", edited: new Set(["embedRef"]) }),
    );
    expect(edited.plan.recordings).toEqual([]);
    expect(edited.report.kept).toEqual([
      {
        target: "event_recordings",
        id: "r",
        fields: ["embedRef"],
      },
    ]);
    const retired = again(
      {},
      by({ status: "retired", active: false, edited: new Set(["status"]) }),
    );
    expect(retired.plan.recordings).toEqual([]);
    expect(retired.plan.events).toEqual([]);
    const own = again(
      {},
      ran({ recordings: [dsRecording("x", "e", { made: false })] }),
    );
    expect(own.report.recordings.bubble.notCarried).toEqual({
      "place-taken": [{ event: id("a"), entry: id("a") }],
    });
  });

  it("#4612: a level of a changed row changes; a removed partner, a new partner of the row and a withdrawn one are named, not written", () => {
    const row = (partnerTitle: string, type: string) => ({
      partnerLinks: [partnerLink("l1", partnerTitle, type, changed)],
    });
    const level = again(
      {},
      ran(),
      known,
      row("Ромашка", "Стратегический партнер"),
    );
    expect(level.plan.organisationLinkChanges.map((c) => c.patch)).toEqual([
      { partnershipLevelId: "l-strategic" },
    ]);
    const named = (fields: string[]) => [
      { target: "event_organisations", id: "ol", fields },
    ];
    const other = again({}, ran(), known, row("Лютик", "Генеральный партнер"));
    expect(other.plan.organisationLinks).toEqual([]);
    expect(other.report.kept).toEqual(named(["organisationId"]));
    expect(
      again({}, ran(), known, row("Ромашка", "не подтвержен")).report.kept,
    ).toEqual(named(["not-confirmed"]));
    const gone = again({ partners: "", main_specialties: "Кардиология" });
    expect(gone.report.noLongerNamed).toEqual([
      { target: "event_organisations", link: "ol" },
      { target: "event_specialties", link: "sl" },
    ]);
  });

  it("#4612: a link a reviewer's decision or a new list adds comes with the next run, after the ones there are", () => {
    const { plan } = again(
      {
        main_specialties: "Терапия , Кардиология",
        partners: `${id("l1")} , ${id("l2")}`,
      },
      ran(),
      known,
      {
        partnerLinks: [...projects.partnerLinks, partnerLink("l2", "Лютик")],
      },
    );
    expect(plan.specialtyLinks).toMatchObject([
      { specialtyId: "s-cardio", isPrimary: false, position: 1 },
    ]);
    expect(plan.organisationLinks).toMatchObject([
      { organisationId: "p-o2", isPrimary: false },
    ]);
  });

  it("#4612: a retired event gets nothing; an event given to experts gets no specialty", () => {
    const retired = again(
      { title: "Новое", ...changed },
      ran({
        events: [dsEvent("e", { retired: true })],
        specialtyLinks: [],
        recordings: [],
        organisationLinks: [],
      }),
    );
    expect(retired.report.writes).toMatchObject({
      eventsChanged: 0,
      specialtyLinks: 0,
      recordings: 0,
      organisationLinks: 0,
    });
    expect(retired.report.specialties.bubble.notCarried).toHaveProperty(
      "event-retired",
    );
    const experts = again(
      {},
      ran({
        events: [dsEvent("e", { state: "in_archive", audience: "experts" })],
        specialtyLinks: [],
      }),
    );
    expect(experts.report.specialties.bubble.notCarried).toHaveProperty(
      "audience-changed",
    );
  });

  it("#4612: an editor's start and length stay, and are not named while the source is as it was", () => {
    const { report } = again(
      {},
      ran({
        events: [
          dsEvent("e", {
            state: "in_archive",
            durationMin: 45,
            edited: new Set(["durationMin"]),
          }),
        ],
      }),
    );
    expect(report).toMatchObject({ kept: [], writes: { eventsChanged: 0 } });
  });

  it("#4612: a project that no longer lists the event is named; a link of an event raw does not hold is not", () => {
    const link = (key: string, eventId: string) => ({
      id: key,
      eventId,
      projectId: "p",
      active: true,
      made: true,
      edited: new Set<string>(),
    });
    const { report } = again(
      {},
      ran({ projectLinks: [link("pl", "e"), link("other", "elsewhere")] }),
    );
    expect(report.noLongerNamed).toEqual([
      { target: "event_projects", link: "pl" },
    ]);
  });

  it("#4612: a video put in the place of the measured one is not checked: it leaves the archive without a length", () => {
    const { plan, report } = again({ report_videos: RUTUBE, ...changed });
    expect(plan.recordings[0]!.patch).toEqual({
      provider: "rutube",
      embedRef: HEX,
      durationSec: null,
      status: "draft",
    });
    expect(plan.events[0]!.patch).toEqual({ state: "hidden" });
    expect(report.bySource.hidden["recording-not-checked"]).toEqual([id("a")]);
  });

  it("#4612: a recording an editor published keeps its video when the source replaces it", () => {
    const { plan, report } = again(
      { report_videos: RUTUBE, ...changed },
      ran({
        recordings: [dsRecording("r", "e", { edited: new Set(["status"]) })],
      }),
    );
    expect(plan.recordings).toEqual([]);
    expect(plan.events).toEqual([]);
    expect(report.kept).toEqual([
      { target: "event_recordings", id: "r", fields: ["status", "embedRef"] },
    ]);
  });

  it("#4612: an editor's own published recording keeps the event in the archive", () => {
    const { plan } = again(
      { report_videos: "", ...changed },
      ran({
        recordings: [
          dsRecording("r", "e", { status: "draft" }),
          dsRecording("own", "e", { kind: "raw", made: false }),
        ],
      }),
    );
    expect(plan.events).toEqual([]);
  });

  it("#4612: a source that lost its link is named, and the recording stays", () => {
    const { plan, report } = again({ report_videos: "", ...changed });
    expect(plan.recordings).toEqual([]);
    expect(report.kept).toEqual([
      { target: "event_recordings", id: "r", fields: ["embedRef"] },
    ]);
  });

  it("#4612: a measured length of an event stays while its stored recording stays", () => {
    const measured = (over: Parameters<typeof dsRecording>[2] = {}) =>
      ran({
        events: [dsEvent("e", { state: "in_archive", durationMin: 60 })],
        recordings: [dsRecording("r", "e", over)],
      });
    const none = { duration: "", ...changed };
    // The source lost the link, and an editor published another state of it.
    for (const [cells, state] of [
      [{ report_videos: "" }, measured()],
      [{ report_videos: RUTUBE }, measured({ edited: new Set(["status"]) })],
    ] as const) {
      const { plan, report } = again({ ...none, ...cells }, state);
      expect(plan.recordings).toEqual([]);
      expect(plan.events).toEqual([]);
      expect(report.bySource.lengths).toMatchObject({
        recording: 1,
        usual: [],
      });
    }
    // The recording goes: its length goes with it.
    expect(
      again({ ...none, report_videos: RUTUBE }, measured()).plan.events[0]!
        .patch,
    ).toEqual({ state: "hidden", durationMin: 90 });
    // Nobody measured the stored one.
    expect(
      again({ ...none, report_videos: "" }, measured({ durationSec: null }))
        .plan.events[0]!.patch,
    ).toEqual({ durationMin: 90 });
  });

  it("#4612: the length is that of the stored recording, not of a video the event does not show", () => {
    const { plan } = again(
      { duration: "", report_videos: RUTUBE, ...changed },
      ran({
        events: [dsEvent("e", { state: "in_archive", durationMin: 60 })],
        recordings: [
          dsRecording("r", "e", {
            embedRef: "zzzzzzzzzzz",
            edited: new Set(["embedRef"]),
          }),
        ],
      }),
      tables({ a: [7200, true, RUTUBE_VIDEO] }),
    );
    expect(plan.events).toEqual([]);
  });

  it("#4612: another video that stays without a length leaves the length of the event alone", () => {
    const { plan, report } = again(
      { duration: "", report_videos: RUTUBE, ...changed },
      ran({
        events: [dsEvent("e", { state: "in_archive", durationMin: 60 })],
        recordings: [
          dsRecording("r", "e", {
            embedRef: "zzzzzzzzzzz",
            durationSec: null,
            edited: new Set(["embedRef", "durationSec"]),
          }),
        ],
      }),
      tables({ a: [7200, true, RUTUBE_VIDEO] }),
    );
    expect(plan.events).toEqual([]);
    expect(report.bySource.lengths.recording).toBe(0);
  });

  it("#4612: a new video does not keep the length an editor gave the old one", () => {
    const edited = () =>
      ran({
        recordings: [
          dsRecording("r", "e", {
            durationSec: 1234,
            edited: new Set(["durationSec"]),
          }),
        ],
      });
    const { plan, report } = again(
      { report_videos: RUTUBE, ...changed },
      edited(),
      tables({ a: [5400, true, RUTUBE_VIDEO] }),
    );
    expect(plan.recordings[0]!.patch).toEqual({
      provider: "rutube",
      embedRef: HEX,
      durationSec: 5400,
    });
    expect(report.kept).toEqual([]);
    // The same video keeps it.
    const same = again(changed, edited());
    expect(same.plan.recordings).toEqual([]);
    expect(same.report.kept).toEqual([
      { target: "event_recordings", id: "r", fields: ["durationSec"] },
    ]);
  });

  it("#4612: a level an editor set stays and is named", () => {
    const edited = ran({
      organisationLinks: [
        dsOrganisationLink("ol", "e", "p-o1", {
          partnershipLevelId: "l-event",
          edited: new Set(["partnershipLevelId"]),
        }),
      ],
    });
    const { plan, report } = again({}, edited, known, {
      partnerLinks: [
        partnerLink("l1", "Ромашка", "Генеральный партнер", changed),
      ],
    });
    expect(plan.organisationLinkChanges).toEqual([]);
    expect(report.kept).toEqual([
      {
        target: "event_organisations",
        id: "ol",
        fields: ["partnershipLevelId"],
      },
    ]);
  });

  it("#4612: links an editor made are not named as lost", () => {
    const { report } = again(
      {},
      ran({
        organisationLinks: [
          dsOrganisationLink("ol", "e", "p-o1", {
            partnershipLevelId: "l-general",
          }),
          dsOrganisationLink("own", "e", "p-o2", { made: false }),
        ],
        specialtyLinks: [
          {
            id: "own",
            eventId: "e",
            specialtyId: "s-cardio",
            isPrimary: true,
            position: 0,
            active: true,
            made: false,
            edited: new Set(),
          },
        ],
        projectLinks: [
          {
            id: "own",
            eventId: "e",
            projectId: "p-p1",
            active: true,
            made: false,
            edited: new Set(),
          },
        ],
      }),
    );
    expect(report.noLongerNamed).toEqual([]);
  });

  it("#4612: a stored project link is not made again", () => {
    const stored = {
      id: "pl",
      eventId: "e",
      projectId: "p-p1",
      active: true,
      made: true,
      edited: new Set<string>(),
    };
    const only = { projects: [projectRow("p1", "Школа")] };
    const state = after(only, {
      events: [dsEvent("e")],
      projectLinks: [stored],
    });
    const { report } = run(
      {
        projects: only,
        events: [event("a", "Эфир")],
        projectEvents: [lists("p1", "a")],
      },
      {
        ...state,
        carried: { ...state.carried, events: held({ "bubble:events:a": "e" }) },
      },
    );
    expect(report.projects.bubble).toMatchObject({ created: 0, carried: 1 });
    expect(report.noLongerNamed).toEqual([]);
  });

  it("#4612: an event Bubble deleted after it was carried is not made again from its mirror", () => {
    const { plan, report } = run(
      { directualEvents: [directualEvent("a", "Эфир")] },
      {
        events: [dsEvent("e")],
        carried: { events: held({ "bubble:events:a": "e" }) },
      },
    );
    expect(plan.events).toEqual([]);
    expect(report.events.directual.notCarried).toEqual({
      "gone-from-bubble": [id("a")],
    });
  });

  it("#4612: a carried repeat stays one when the event it repeats leaves the export", () => {
    const { plan, report } = run(
      {
        directualEvents: [
          directualEvent("copy", "Эфир", {
            duration: "45",
            "@dateChanged": "Fri Jun 07 10:00:00 UTC 2024",
          }),
        ],
      },
      {
        events: [dsEvent("e", { state: "in_archive" })],
        carried: {
          events: held({ "bubble:events:a": "e", "directual:event:copy": "e" }),
        },
      },
    );
    expect(plan.events).toEqual([]);
    expect(report.bySource.events).toBe(0);
  });

  it("#4612: a carried repeat stays one when Bubble renames the event it repeats", () => {
    const { plan, report } = run(
      {
        events: [event("a", "Новое имя", { "Modified Date": LATER })],
        directualEvents: [directualEvent("copy", "Эфир", { duration: "45" })],
      },
      {
        events: [dsEvent("e")],
        carried: {
          events: held({ "bubble:events:a": "e", "directual:event:copy": "e" }),
        },
      },
    );
    expect(plan.events.map((t) => t.patch)).toEqual([{ title: "Новое имя" }]);
    expect(report.bySource.events).toBe(1);
  });

  it("#4612: a corrected start of the table reaches the event without a new source date", () => {
    const t = {
      ...known,
      starts: tables({}, { a: "2025-10-07T09:00:00+07:00" }).starts,
    };
    expect(again({}, ran(), t).plan.events[0]!.patch).toEqual({
      startsAt: new Date("2025-10-07T02:00:00Z"),
    });
  });
});

it("#4612: the plan does not depend on the order of the raw rows", () => {
  const partners = [partner("o1", "Ромашка"), partner("o2", "Лютик")];
  const projects = {
    partners,
    projects: [projectRow("p1", "Школа"), projectRow("p2", "Школа")],
    partnerLinks: [partnerLink("l1", "Ромашка"), partnerLink("l2", "Лютик")],
  };
  const rows = {
    events: ["a", "b", "c"].map((n) =>
      event(n, `Эфир ${n}`, {
        partners: `${id("l2")} , ${id("l1")}`,
        project: "Школа",
      }),
    ),
    projectEvents: [lists("p2", "a", "b"), lists("p1", "b", "a")],
    directualEvents: [
      directualEvent("d", "Эфир a"),
      directualEvent("e", "Лекция"),
    ],
  };
  const flip = <T extends object>(o: T) =>
    Object.fromEntries(
      Object.entries(o).map(([k, v]) => [k, [...(v as unknown[])].reverse()]),
    ) as T;
  const shape = (r: ReturnType<typeof run>) => ({
    report: r.report,
    events: r.plan.events.map((t) => [t.record.id, t.values, t.slug]),
    links: r.plan.organisationLinks.map((l) => [
      l.event.record.id,
      l.organisationId,
      l.isPrimary,
    ]),
    traces: r.plan.linkTraces.map((t) => [
      t.record.id,
      "event" in t.link && t.link.event.record.id,
    ]),
  });
  expect(
    shape(run({ ...flip(rows), projects: flip(projects) }, after(projects))),
  ).toEqual(shape(run({ ...rows, projects }, after(projects))));
});
