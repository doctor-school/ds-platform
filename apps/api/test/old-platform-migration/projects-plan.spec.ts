import { describe, expect, it } from "vitest";

import { ImportRefusal } from "../../src/old-platform-migration/import-run.js";
import { partnershipOf } from "../../src/old-platform-migration/projects/partnership-level.js";
import {
  planProjects,
  type DsState,
} from "../../src/old-platform-migration/projects/projects-plan.js";
import { projectsReport } from "../../src/old-platform-migration/projects/projects-report.js";
import type { RawProjects } from "../../src/old-platform-migration/projects/project-records.js";
import {
  CHANGED_AT,
  CREATED_AT,
  directualProject,
  ds,
  dsLink,
  dsProject,
  held,
  id,
  LATER,
  LATER_AT,
  LEVELS,
  old,
  organisation,
  partner,
  partnerLink,
  project,
  rawProjects,
} from "./projects-fixtures.js";

/** #4612 — the pure plan of the old partners and projects; every value is made up. */
const plan = (raw: Partial<RawProjects>, state: Partial<DsState> = {}) =>
  planProjects(old(raw), ds(state));
const report = (raw: Partial<RawProjects>, state: Partial<DsState> = {}) => {
  const p = plan(raw, state);
  return projectsReport(p, false, (t) => t.held?.id ?? null);
};
/** The plan without the records it was made from: they stand in the order of the raw rows. */
const planned = (raw: Partial<RawProjects>) => ({ ...plan(raw), old: null });
const total = (counts: Record<string, number | readonly unknown[]>) =>
  Object.values(counts).reduce<number>(
    (sum, n) => sum + (typeof n === "number" ? n : n.length),
    0,
  );
const carried = (over: Partial<DsState["carried"]>) => ({
  ...ds().carried,
  ...over,
});

describe("#4612 old partners → organisations", () => {
  it("a partner becomes a draft with the investor role, its texts and its source dates", () => {
    const { organisations } = plan({
      partners: [
        partner("p", "  Компания\u00a0 «Ромашка» ", {
          description: " Описание\nв две строки ",
          website: " http://Example.test/a ",
        }),
      ],
    });
    expect(organisations).toMatchObject([
      {
        held: null,
        addInvestor: true,
        values: {
          title: "Компания «Ромашка»",
          description: "Описание\nв две строки",
          websiteUrl: "https://Example.test/a",
        },
        createdAt: CREATED_AT,
        updatedAt: CHANGED_AT,
      },
    ]);
  });

  it("a website that is no URL and a description over 1000 characters stay raw and are named", () => {
    const r = report({
      partners: [
        partner("a", "А", { website: "example.test" }),
        partner("b", "Б", { description: "я".repeat(1001) }),
        partner("c", "В", { description: "я".repeat(1000), website: "нет" }),
      ],
    });
    expect(r.partners).toMatchObject({
      created: 3,
      websitesNotUrl: [id("a"), id("c")],
      descriptionsTooLong: [id("b")],
    });
  });

  it("two titles that differ only in case are one organisation with two crosswalk rows; the newer row gives a field, the older fills its gaps", () => {
    const raw = {
      partners: [
        partner("old", "РОМАШКА", {
          description: "Старое",
          website: "https://a.test",
        }),
        partner("new", "Ромашка", {
          description: "Новое",
          "Modified Date": LATER,
        }),
      ],
    };
    const { organisations } = plan(raw);
    expect(organisations).toHaveLength(1);
    expect(organisations[0]).toMatchObject({
      values: {
        title: "Ромашка",
        description: "Новое",
        websiteUrl: "https://a.test",
      },
      createdAt: CREATED_AT,
      updatedAt: LATER_AT,
    });
    expect(organisations[0]!.traces.map((t) => t.id).sort()).toEqual(
      [id("new"), id("old")].sort(),
    );
    expect(planned({ partners: [...raw.partners].reverse() })).toEqual(
      planned(raw),
    );
    expect(report(raw).partners).toMatchObject({
      read: 2,
      created: 1,
      sameTitle: 1,
    });
  });

  it("ё and е part two partner titles: only case is folded", () => {
    expect(
      plan({ partners: [partner("a", "Приём"), partner("b", "Прием")] })
        .organisations,
    ).toHaveLength(2);
  });

  it("a published organisation with the title is reused: its texts stay, it gets the investor role if it has none", () => {
    const raw = {
      partners: [
        partner("p", "РОМАШКА", {
          description: "Старое",
          website: "https://a.test",
        }),
      ],
    };
    const p = plan(raw, {
      organisations: [
        organisation("o", " Ромашка ", {
          status: "published",
          made: false,
          investor: false,
        }),
      ],
    });
    expect(p.organisations).toMatchObject([
      { held: { id: "o" }, patch: {}, addInvestor: true },
    ]);
    expect(
      plan(raw, {
        organisations: [
          organisation("o", "ромашка", { status: "published", made: false }),
        ],
      }).organisations[0],
    ).toMatchObject({ patch: {}, addInvestor: false });
  });

  it("a draft with the title is reused and only its empty texts are filled", () => {
    const p = plan(
      {
        partners: [
          partner("p", "Ромашка", {
            description: "Старое",
            website: "https://a.test",
          }),
        ],
      },
      {
        organisations: [
          organisation("o", "ромашка", { made: false, description: "Своё" }),
        ],
      },
    );
    expect(p.organisations[0]!.patch).toEqual({ websiteUrl: "https://a.test" });
  });

  it("of several organisations with the title the published one is taken, then a draft; a retired one is reused before a double is made, and is not touched", () => {
    const raw = {
      partners: [partner("p", "Ромашка", { description: "Текст" })],
    };
    const retired = organisation("r", "Ромашка", {
      status: "retired",
      investor: false,
    });
    const draft = organisation("d", "Ромашка");
    const published = organisation("p", "Ромашка", { status: "published" });
    const taken = (...organisations: (typeof draft)[]) =>
      plan(raw, { organisations }).organisations[0]!.held?.id;
    expect(taken(retired, draft, published)).toBe("p");
    expect(taken(retired, draft)).toBe("d");
    expect(plan(raw, { organisations: [retired] }).organisations).toMatchObject(
      [{ held: { id: "r" }, patch: {}, addInvestor: false }],
    );
  });

  it("a new partner with the title of a carried one goes to its organisation, also after an editor renamed it", () => {
    const p = plan(
      { partners: [partner("a", "Ромашка"), partner("b", "РОМАШКА")] },
      {
        organisations: [
          organisation("o", "Новое имя", { edited: new Set(["title"]) }),
        ],
        carried: carried({
          organisations: held({ "bubble:partners:a": "o" }),
        }),
      },
    );
    expect(p.organisations).toMatchObject([
      {
        held: { id: "o" },
        patch: {},
        addInvestor: false,
        traces: [{ id: id("b") }],
      },
    ]);
  });

  it("a partner without a title or with one over 160 characters is not carried and is named", () => {
    const r = report({
      partners: [
        partner("a", " "),
        partner("b", "я".repeat(161)),
        partner("c", "я".repeat(160)),
      ],
    });
    expect(r.partners).toMatchObject({
      read: 3,
      created: 1,
      notCarried: { "title-missing": [id("a")], "title-too-long": [id("b")] },
    });
  });
});

/** #5331 — one company under two old titles; the titles are the ones of the list. */
describe("#5331 the old partners of one company → one organisation", () => {
  const side = { "Modified Date": LATER };
  const both = [
    partner("s", "Stryker", { description: "Своё" }),
    partner("m", "Stryker_материалы", {
      description: "Чужое",
      website: "https://viewer.test",
      ...side,
    }),
  ];
  const organisationCarried = (rows: Record<string, string>) =>
    carried({ organisations: held(rows) });

  it("the two titles of every entry make one organisation with a crosswalk row for each, and the title that stays", () => {
    for (const [stays, other] of [
      ["Верваг Фарма", "Верваг"],
      ["Sun Pharma", "Сан фарма"],
      ["Stryker", "Stryker_материалы"],
    ] as const) {
      const raw = {
        partners: [partner("a", other, side), partner("b", stays)],
      };
      const { organisations } = plan(raw);
      expect(organisations).toMatchObject([
        { held: null, addInvestor: true, values: { title: stays } },
      ]);
      expect(organisations[0]!.traces).toHaveLength(2);
      expect(report(raw).partners).toMatchObject({
        read: 2,
        created: 1,
        sameTitle: 1,
        similarTitles: [],
        joined: { partners: 1, twoOrganisations: [] },
      });
      expect(planned({ partners: [...raw.partners].reverse() })).toEqual(
        planned(raw),
      );
      // Case does not part two titles here either, and the spelling is the list's.
      expect(
        plan({ partners: [partner("a", other.toUpperCase())] }).organisations,
      ).toMatchObject([{ values: { title: stays } }]);
    }
  });

  it("the row whose own title stays gives every field first, whatever the dates; the other only fills its gaps", () => {
    expect(plan({ partners: both }).organisations).toMatchObject([
      {
        values: {
          title: "Stryker",
          description: "Своё",
          websiteUrl: "https://viewer.test",
        },
        updatedAt: CHANGED_AT,
      },
    ]);
    const own = { ...both[0]!, website: "https://own.test" };
    expect(
      plan({ partners: [both[1]!, own] }).organisations[0]!.values.websiteUrl,
    ).toBe("https://own.test");
  });

  it("a later change of the other row brings nothing the title that stays has", () => {
    const p = plan(
      { partners: both },
      {
        organisations: [
          organisation("o", "Stryker", {
            description: "Своё",
            websiteUrl: "https://viewer.test",
          }),
        ],
        carried: organisationCarried({
          "bubble:partners:s": "o",
          "bubble:partners:m": "o",
        }),
      },
    );
    expect(p.touched.organisations.map((t) => t.id)).toEqual([id("m")]);
    expect(p).toMatchObject({ organisations: [], kept: [] });
  });

  it("no title outside the list is joined, however like one of it", () => {
    expect(
      plan({
        partners: [
          partner("a", "Stryker"),
          partner("b", "Stryker материалы"),
          partner("c", "Верваг Фарм"),
          partner("d", "Верваг Фарма"),
        ],
      }).organisations,
    ).toHaveLength(4);
  });

  it("«NIZHPHARM» reuses the published «Нижфарм» and changes no text of it; without it the organisation is made under that title", () => {
    const raw = {
      partners: [partner("n", "NIZHPHARM", { description: "Старое" })],
    };
    const published = organisation("o", "Нижфарм", {
      status: "published",
      made: false,
      investor: false,
    });
    const state = { organisations: [published] };
    expect(plan(raw, state).organisations).toMatchObject([
      { held: { id: "o" }, patch: {}, addInvestor: true },
    ]);
    expect(report(raw, state)).toMatchObject({
      partners: {
        reused: 1,
        reusedOrganisations: ["o"],
        joined: { partners: 1, twoOrganisations: [] },
      },
      writes: { organisations: 0, organisationsChanged: 0 },
    });
    expect(plan(raw).organisations).toMatchObject([
      { held: null, values: { title: "Нижфарм", description: "Старое" } },
    ]);
  });

  it("a published organisation carried from «NIZHPHARM» keeps its title, also when its row changes, and is no pair", () => {
    for (const over of [{}, side]) {
      const state = {
        organisations: [
          organisation("o", "NIZHPHARM", { status: "published" }),
        ],
        carried: organisationCarried({ "bubble:partners:n": "o" }),
      };
      const raw = { partners: [partner("n", "NIZHPHARM", over)] };
      expect(plan(raw, state)).toMatchObject({ organisations: [], kept: [] });
      expect(report(raw, state).partners).toMatchObject({
        carried: 1,
        similarTitles: [],
        joined: { partners: 0, twoOrganisations: [] },
      });
    }
  });

  it("an entry whose partners stand on two organisations is named by its key and nothing is merged", () => {
    const state = {
      organisations: [
        organisation("one", "Stryker", { description: "Своё" }),
        organisation("two", "Stryker_материалы", { description: "Чужое" }),
      ],
      carried: organisationCarried({
        "bubble:partners:s": "one",
        "bubble:partners:m": "two",
      }),
    };
    const r = report(
      {
        partners: [both[0]!, partner("m", "Stryker_материалы")],
        partnerTypes: [],
      },
      state,
    );
    expect(r.partners.joined).toMatchObject({
      partners: 0,
      twoOrganisations: [{ entry: "company-3", organisations: ["one", "two"] }],
    });
    expect(r.writes).toMatchObject({
      organisations: 0,
      organisationsChanged: 0,
      crosswalk: 0,
    });
  });

  it("a partner that comes later joins the organisation its entry already has", () => {
    const r = report(
      { partners: both, partnerTypes: [] },
      {
        organisations: [organisation("one", "Stryker_материалы")],
        carried: organisationCarried({ "bubble:partners:m": "one" }),
      },
    );
    expect(r.partners).toMatchObject({
      carried: 1,
      sameTitle: 1,
      joined: { partners: 1, twoOrganisations: [] },
    });
    expect(r.writes).toMatchObject({ organisations: 0, crosswalk: 1 });
  });

  it("an entry and a title that met no old partner are named by their keys; the report holds no title", () => {
    const r = report({ partners: [both[0]!, partner("v", "Верваг Фарма")] });
    expect(r.partners.joined.notMet).toEqual([
      "company-1/1",
      "company-2",
      "company-3/2",
      "company-4",
    ]);
    expect(JSON.stringify(r)).not.toMatch(/stryker|верваг|pharm|фарм/i);
  });

  it("both titles on one project give one link; the row with a level wins, and of two labels the one of the title that stays, in either order", () => {
    const linksOf = (own: string, other: string, reverse: boolean) => {
      const rows = [
        partnerLink("l1", "Stryker", own),
        partnerLink("l2", "Stryker_материалы", other, side),
      ];
      const listed = reverse ? [id("l2"), id("l1")] : [id("l1"), id("l2")];
      return plan({
        partners: both,
        projects: [project("ab", "Проект", { partners: listed.join(",") })],
        partnerLinks: rows,
      }).links;
    };
    for (const reverse of [false, true]) {
      const labels = linksOf("Партнер проекта", "Материалы Stryker", reverse);
      expect(labels).toMatchObject([
        { values: { note: "Партнер проекта" }, isPrimary: true },
      ]);
      expect(labels[0]!.traces).toHaveLength(2);
      expect(
        linksOf("Партнер проекта", "Генеральный партнер", reverse),
      ).toMatchObject([
        { values: { partnershipLevelId: "l-general", note: null } },
      ]);
    }
  });

  /** Two rows an earlier run led to one link of «Stryker»; only the given ones changed since. */
  const laterLinks = (
    links: RawProjects["partnerLinks"],
    seen: Record<string, Date>,
    over: Partial<DsState> = {},
  ) =>
    plan(
      {
        partners: [...both, partner("q", "Лютик")],
        projects: [
          project("ab", "Проект", { partners: `${id("l1")},${id("l2")}` }),
        ],
        partnerLinks: links,
      },
      {
        organisations: [
          organisation("o", "Stryker"),
          organisation("q", "Лютик"),
        ],
        projects: [dsProject("j", "Проект")],
        links: [dsLink("x", "j", "o", { note: "Партнер проекта" })],
        carried: carried({
          organisations: held({
            "bubble:partners:s": "o",
            "bubble:partners:m": "o",
            "bubble:partners:q": "q",
          }),
          projects: held({ "bubble:projects:ab": "j" }),
          links: new Map(
            Object.entries(seen).flatMap(([name, date]) => [
              ...held({ [`bubble:partners_projects:${name}`]: "x" }, date),
            ]),
          ),
        }),
        ...over,
      },
    );

  it("a later change of the other row alone writes nothing to the link", () => {
    const p = laterLinks(
      [
        partnerLink("l1", "Stryker", "Партнер проекта"),
        partnerLink("l2", "Stryker_материалы", "Материалы Stryker", side),
      ],
      { l1: CHANGED_AT, l2: CHANGED_AT },
    );
    expect(p.touched.links.map((l) => l.id)).toEqual([id("l2")]);
    expect(p).toMatchObject({ links: [], kept: [] });
  });

  it("a row that names another partner since gives the link neither its level nor its note", () => {
    const moved = partnerLink("l2", "Лютик", "Генеральный партнер", side);
    const own = partnerLink("l1", "Stryker", "Новая подпись", side);
    // An earlier run saw the move; now the own row has a new label.
    const later = laterLinks([own, moved], { l1: CHANGED_AT, l2: LATER_AT });
    expect(later.links.map((l) => l.patch)).toEqual([
      { note: "Новая подпись" },
    ]);
    expect(later.kept).toEqual([]);
    // The run that sees the move names it, also when this run makes the new partner.
    for (const over of [
      {},
      { organisations: [organisation("o", "Stryker")] },
    ]) {
      const p = laterLinks(
        [partnerLink("l1", "Stryker", "Партнер проекта"), moved],
        { l1: CHANGED_AT, l2: CHANGED_AT },
        "organisations" in over
          ? {
              ...over,
              carried: carried({
                organisations: held({
                  "bubble:partners:s": "o",
                  "bubble:partners:m": "o",
                }),
                projects: held({ "bubble:projects:ab": "j" }),
                links: held({
                  "bubble:partners_projects:l1": "x",
                  "bubble:partners_projects:l2": "x",
                }),
              }),
            }
          : {},
      );
      expect(p.links).toEqual([]);
      expect(p.kept).toEqual([
        {
          target: "project_organisations",
          id: "x",
          fields: ["organisationId"],
        },
      ]);
    }
  });

  it("a later change of the rows of one link leaves it the note of the title that stays, in either order", () => {
    for (const order of [
      ["l1", "l2"],
      ["l2", "l1"],
    ]) {
      const p = plan(
        {
          partners: both,
          projects: [
            project("ab", "Проект", { partners: order.map(id).join(",") }),
          ],
          partnerLinks: [
            partnerLink("l1", "Stryker", "Новая подпись", side),
            partnerLink("l2", "Stryker_материалы", "Материалы Stryker", side),
          ],
        },
        {
          organisations: [organisation("o", "Stryker")],
          projects: [dsProject("j", "Проект")],
          links: [dsLink("x", "j", "o", { note: "Партнер проекта" })],
          carried: carried({
            organisations: held({
              "bubble:partners:s": "o",
              "bubble:partners:m": "o",
            }),
            projects: held({ "bubble:projects:ab": "j" }),
            links: held({
              "bubble:partners_projects:l1": "x",
              "bubble:partners_projects:l2": "x",
            }),
          }),
        },
      );
      expect(p.links.map((l) => l.patch)).toEqual([{ note: "Новая подпись" }]);
    }
  });
});

describe("#4612 old projects → projects", () => {
  it("a project becomes a draft: stage by the archive flag, address by the code, the short text where there is no long one", () => {
    const { projects } = plan({
      projects: [
        project("ab", "Проект А", {
          archive: "да",
          desc: "Полный",
          short_desc: "Краткий",
        }),
        project("cd", "Проект Б", { short_desc: "Краткий" }),
        project("ef", "Проект В"),
      ],
    });
    expect(projects.map((p) => [p.slugText, p.values]).sort()).toEqual([
      [
        "legacy-ab",
        { title: "Проект А", description: "Полный", stage: "completed" },
      ],
      [
        "legacy-cd",
        { title: "Проект Б", description: "Краткий", stage: "running" },
      ],
      ["legacy-ef", { title: "Проект В", description: null, stage: "running" }],
    ]);
    expect(projects[0]).toMatchObject({
      createdAt: CREATED_AT,
      updatedAt: CHANGED_AT,
    });
  });

  it("repeated titles give one row per project, and the report lists the groups", () => {
    const r = report(
      {
        projects: [
          project("ab", "Школа"),
          project("cd", "ШКОЛА"),
          project("ef", "Другой"),
        ],
        directualProjects: [directualProject("d", "школа")],
      },
      {
        projects: [dsProject("p", "Школа")],
        carried: carried({ projects: held({ "bubble:projects:ab": "p" }) }),
      },
    );
    expect(r.projects.repeatedTitles).toEqual([
      [
        { source: id("ab"), project: "p" },
        { source: id("cd"), project: null },
        { source: id("d"), project: null },
      ],
    ]);
    expect(r.writes.projects).toBe(3);
  });

  it("Bubble's row wins over its Directual mirror; a project only Directual has is dated by its id and named by it", () => {
    const raw = {
      projects: [project("ab", "Из Bubble")],
      directualProjects: [
        directualProject("ab", "Зеркало"),
        directualProject("only", "Только Directual", { desc: "Текст" }),
        directualProject("draft", ""),
      ],
    };
    const { projects } = plan(raw);
    expect(projects).toHaveLength(2);
    expect(
      projects.find((p) => p.traces[0]!.system === "directual"),
    ).toMatchObject({
      slugText: `legacy-${id("only")}`,
      values: {
        title: "Только Directual",
        description: "Текст",
        stage: "running",
      },
      createdAt: CREATED_AT,
      updatedAt: CREATED_AT,
      traces: [
        { entity: "project", modifiedAt: new Date("2023-06-07T10:00:00Z") },
      ],
    });
    expect(report(raw).projects).toMatchObject({
      bubble: { read: 1, created: 1 },
      directual: {
        read: 3,
        mirrored: 1,
        created: 1,
        notCarried: { "title-missing": [id("draft")] },
      },
    });
  });

  it("a title over 160 characters is not carried; a description over 2000 is left out and named", () => {
    const r = report({
      projects: [
        project("ab", "я".repeat(161)),
        project("cd", "Проект", { desc: "я".repeat(2001) }),
      ],
    });
    expect(r.projects).toMatchObject({
      bubble: {
        read: 2,
        created: 1,
        notCarried: { "title-too-long": [id("ab")] },
      },
      descriptionsTooLong: [id("cd")],
    });
  });
});

describe("#4612 partners of projects → project_organisations", () => {
  const partners = [partner("p1", "Ромашка"), partner("p2", "Лютик")];
  const linked = (links: ReturnType<typeof partnerLink>[], over = {}) => ({
    partners,
    projects: [
      project("ab", "Проект", {
        partners: links.map((l) => l["unique id"]).join(" , "),
      }),
    ],
    partnerLinks: links,
    ...over,
  });

  it("each listed row is a link with its level; the first is the primary one; a label outside the list goes to the note", () => {
    const { links } = plan(
      linked([
        partnerLink("l1", "ромашка", "Генеральный партнер"),
        partnerLink("l2", "Лютик", "Партнер проекта"),
      ]),
    );
    expect(links).toMatchObject([
      {
        held: null,
        isPrimary: true,
        values: { partnershipLevelId: "l-general", note: null },
        createdAt: CREATED_AT,
        updatedAt: CHANGED_AT,
      },
      {
        isPrimary: false,
        values: { partnershipLevelId: null, note: "Партнер проекта" },
      },
    ]);
  });

  it("a row that is not confirmed gives no link, and the next one is then the primary", () => {
    const raw = linked([
      partnerLink("l1", "Ромашка", "не подтвержен"),
      partnerLink("l2", "Лютик"),
    ]);
    expect(plan(raw).links).toMatchObject([
      { isPrimary: true, traces: [{ id: id("l2") }] },
    ]);
    expect(report(raw).links.notCarried["not-confirmed"]).toEqual([
      { project: id("ab"), link: id("l1") },
    ]);
  });

  it("two rows of one organisation on one project are one link with two crosswalk rows, and the level is not lost", () => {
    const raw = linked([
      partnerLink("l1", "Ромашка"),
      partnerLink("l2", "РОМАШКА", "Партнер отдельной передачи"),
    ]);
    const { links } = plan(raw);
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({
      values: { partnershipLevelId: "l-single" },
      traces: [{ id: id("l1") }, { id: id("l2") }],
    });
    expect(report(raw).links).toMatchObject({
      listed: 2,
      created: 1,
      sameLink: 1,
    });
  });

  it("a link an editor made is reused as it is, a retired one too", () => {
    for (const status of ["active", "retired"] as const) {
      const p = plan(
        linked([partnerLink("l1", "Ромашка", "Генеральный партнер")]),
        {
          organisations: [organisation("o", "Ромашка")],
          projects: [dsProject("p", "Проект")],
          links: [dsLink("x", "p", "o", { status, made: false })],
          carried: carried({ projects: held({ "bubble:projects:ab": "p" }) }),
        },
      );
      expect(p.links).toMatchObject([
        { held: { id: "x" }, patch: {}, traces: [{ id: id("l1") }] },
      ]);
    }
  });

  it("a new link of a project that has links already is not the primary one", () => {
    const p = plan(linked([partnerLink("l1", "Ромашка")]), {
      organisations: [organisation("other", "Другая")],
      projects: [dsProject("p", "Проект")],
      links: [dsLink("x", "p", "other")],
      carried: carried({ projects: held({ "bubble:projects:ab": "p" }) }),
    });
    expect(p.links).toMatchObject([{ held: null, isPrimary: false }]);
  });

  it("a link that cannot be made is named with its reason, and the sums close", () => {
    const many = Array.from({ length: 9 }, (_, i) => `Партнёр ${i}`);
    const raw = {
      partners: [
        ...many.map((t, i) => partner(`p${i}`, t)),
        partner("long", "я".repeat(161)),
      ],
      projects: [
        project("ok", "Проект", {
          partners: ["gone", "nobody", "long", "retired", "norole", "good"]
            .map((n) => id(n))
            .join(","),
        }),
        project("tw", "Второй", { partners: id("good") }),
        project("re", "Снятый", { partners: id("onretired") }),
        project("no", " ", { partners: id("onmissing") }),
      ],
      partnerLinks: [
        partnerLink("nobody", "Никто"),
        partnerLink("long", "я".repeat(161)),
        partnerLink("retired", many[0]!),
        partnerLink("norole", many[1]!),
        partnerLink("good", many[2]!),
        partnerLink("onretired", many[2]!),
        partnerLink("onmissing", many[2]!),
        partnerLink("removed", many[3]!, "", { project: "Проект" }),
        partnerLink("event", many[3]!),
      ],
    };
    const r = report(raw, {
      organisations: [
        organisation("o0", many[0]!, { status: "retired" }),
        organisation("o1", many[1]!, { investor: false }),
      ],
      projects: [dsProject("r", "Снятый", { status: "retired" })],
      carried: carried({
        organisations: held({
          "bubble:partners:p0": "o0",
          "bubble:partners:p1": "o1",
        }),
        projects: held({ "bubble:projects:re": "r" }),
      }),
    });
    const at = (p: string, link: string) => [
      { project: id(p), link: id(link) },
    ];
    expect(r.links.notCarried).toEqual({
      "link-missing": at("ok", "gone"),
      "listed-twice": at("tw", "good"),
      "project-not-carried": at("no", "onmissing"),
      "project-retired": at("re", "onretired"),
      "not-confirmed": [],
      "partner-unknown": at("ok", "nobody"),
      "partner-not-carried": at("ok", "long"),
      "organisation-retired": at("ok", "retired"),
      "role-not-held": at("ok", "norole"),
      "label-too-long": [],
    });
    expect(r.links.created).toBe(1);
    expect(
      r.links.created +
        r.links.sameLink +
        r.links.reused +
        r.links.carried +
        total(r.links.notCarried),
    ).toBe(r.links.listed);
    expect(r.partnerLinkRows.bubble).toEqual({
      read: 9,
      listedByProjects: 7,
      noLongerListed: [],
      removedFromProjects: [id("removed")],
      ofEvents: 1,
    });
  });

  it("a Directual-only project finds its partner by id and its level by the id of the type", () => {
    const { links } = plan({
      partners,
      directualProjects: [
        directualProject("d", "Только Directual", { partners: id("dl") }),
      ],
      directualPartnerLinks: [
        { id: id("dl"), partner: id("p2"), type: id("type0") },
      ],
    });
    expect(links).toMatchObject([
      {
        ends: { organisation: { values: { title: "Лютик" } } },
        values: { partnershipLevelId: "l-strategic" },
        traces: [{ system: "directual", entity: "partners_projects" }],
      },
    ]);
  });
});

describe("#4612 a later run", () => {
  const raw = (over = {}) => ({
    partners: [partner("p", "Ромашка", { description: "Новое", ...over })],
    projects: [
      project("ab", "Проект", {
        desc: "Новое",
        archive: "да",
        partners: id("l"),
        ...over,
      }),
    ],
    partnerLinks: [partnerLink("l", "Ромашка", "Генеральный партнер", over)],
    partnerTypes: [],
  });
  const state = (over: {
    organisation?: object;
    project?: object;
    link?: object;
  }): Partial<DsState> => ({
    organisations: [
      organisation("o", "Ромашка", {
        description: "Старое",
        ...over.organisation,
      }),
    ],
    projects: [
      dsProject("j", "Проект", { description: "Старое", ...over.project }),
    ],
    links: [dsLink("x", "j", "o", { note: "Старое", ...over.link })],
    carried: {
      organisations: held({ "bubble:partners:p": "o" }),
      projects: held({ "bubble:projects:ab": "j" }),
      links: held({ "bubble:partners_projects:l": "x" }),
      levels: new Map(),
    },
  });
  const changes = (p: ReturnType<typeof planProjects>) =>
    [...p.organisations, ...p.projects, ...p.links].map((t) => t.patch);

  it("the same source changes nothing, whatever an editor did", () => {
    const p = plan(raw(), state({}));
    expect(changes(p)).toEqual([]);
    expect(Object.values(p.touched).flat()).toEqual([]);
    expect(projectsReport(p, false, () => null).writes).toMatchObject({
      organisations: 0,
      projects: 0,
      links: 0,
      crosswalk: 0,
      crosswalkTouched: 0,
    });
  });

  it("a changed source changes the fields of a draft nobody edited", () => {
    const p = plan(raw({ "Modified Date": LATER }), state({}));
    expect(changes(p)).toEqual([
      { description: "Новое" },
      { description: "Новое", stage: "completed" },
      { partnershipLevelId: "l-general", note: null },
    ]);
    expect(Object.values(p.touched).flat()).toHaveLength(3);
    expect(p.kept).toEqual([]);
  });

  it("a link row that names another partner now keeps its link, and an editor is told", () => {
    const later = raw({ "Modified Date": LATER });
    const p = plan(
      {
        ...later,
        partners: [...later.partners, partner("q", "Лютик")],
        partnerLinks: [
          partnerLink("l", "Лютик", "", { "Modified Date": LATER }),
        ],
      },
      {
        ...state({ link: { note: null } }),
        organisations: [
          organisation("o", "Ромашка", { description: "Новое" }),
          organisation("o2", "Лютик"),
        ],
      },
    );
    expect(p.links).toEqual([]);
    expect(p.kept).toEqual([
      { target: "project_organisations", id: "x", fields: ["organisationId"] },
    ]);
  });

  it("a changed source does not overwrite an edited field, a published or retired row, nor a row the import did not make; each is named", () => {
    const later = raw({ "Modified Date": LATER });
    const edited = plan(
      later,
      state({
        organisation: { edited: new Set(["description"]) },
        project: { edited: new Set(["description"]) },
        link: { edited: new Set(["note"]) },
      }),
    );
    expect(changes(edited)).toEqual([
      { stage: "completed" },
      { partnershipLevelId: "l-general" },
    ]);
    expect(edited.kept).toEqual([
      { target: "organisations", id: "o", fields: ["description"] },
      { target: "projects", id: "j", fields: ["description"] },
      { target: "project_organisations", id: "x", fields: ["note"] },
    ]);
    for (const over of [
      { status: "published" },
      { made: false },
      { status: "retired" },
    ])
      expect(
        changes(
          plan(
            later,
            state({
              organisation: over,
              project: over,
              link: "status" in over ? { status: "retired" } : over,
            }),
          ),
        ),
      ).toEqual([]);
  });
});

describe("#4612 what the report names and refuses", () => {
  const raw = {
    partners: [partner("p", "Ромашка")],
    projects: [project("ab", "Проект", { partners: id("l") })],
    partnerLinks: [partnerLink("l", "Ромашка")],
    directualProjects: [directualProject("ab", "Зеркало")],
  };
  const linkedState = (link: object = {}): Partial<DsState> => ({
    organisations: [organisation("o", "Ромашка")],
    projects: [dsProject("j", "Проект"), dsProject("k", "Другой")],
    links: [dsLink("x", "j", "o", link)],
    carried: carried({
      organisations: held({ "bubble:partners:p": "o" }),
      projects: held({ "bubble:projects:ab": "j" }),
      links: held({ "bubble:partners_projects:l": "x" }),
    }),
  });

  it("a sum that does not close stops the run: a record without an outcome, or without its crosswalk row", () => {
    const p = plan(raw);
    const reported = (over: object) => () =>
      projectsReport({ ...p, ...over }, true, () => null);
    expect(reported({})).not.toThrow();
    for (const [over, name] of [
      [{ partnerOutcomes: new Map() }, "partners"],
      [{ projectOutcomes: new Map() }, "projects.bubble"],
      [{ linkOutcomes: [] }, "links"],
      [{ typeOutcomes: new Map() }, "partnerTypes"],
      [{ projects: [] }, "writes.crosswalk"],
    ] as const) {
      expect(reported(over)).toThrow(ImportRefusal);
      expect(reported(over)).toThrow(
        new RegExp(`the counts do not add up: .*${name.replace(".", "\\.")}`),
      );
    }
    // `read` is the number of raw rows, whatever the records say.
    expect(reported({ old: { ...p.old, partners: [] } })).not.toThrow();
    expect(
      reported({
        old: { ...p.old, rows: { ...p.old.rows, directualProjects: 2 } },
      }),
    ).toThrow(/projects\.directual/);
  });

  it("a carried link whose label became «не подтвержен» stays and is named, on every run until an editor retires it", () => {
    const now = {
      ...raw,
      partnerLinks: [partnerLink("l", "Ромашка", "не подтвержен")],
    };
    const p = plan(now, linkedState());
    expect(p.links).toEqual([]);
    expect(p.kept).toEqual([
      { target: "project_organisations", id: "x", fields: ["not-confirmed"] },
    ]);
    expect(plan(now, linkedState({ status: "retired" })).kept).toEqual([]);
  });

  it("a carried link its project no longer lists is named under its own heading and is no row of an event", () => {
    const now = { ...raw, projects: [project("ab", "Проект")] };
    const rows = report(now, linkedState()).partnerLinkRows;
    expect(rows.bubble).toEqual({
      read: 1,
      listedByProjects: 0,
      noLongerListed: [{ source: id("l"), link: "x" }],
      removedFromProjects: [],
      ofEvents: 0,
    });
  });

  it("a carried link another project lists now keeps its project, and an editor is told", () => {
    const p = plan(
      {
        ...raw,
        projects: [
          project("ab", "Проект"),
          project("cd", "Другой", { partners: id("l") }),
        ],
      },
      {
        ...linkedState(),
        carried: carried({
          ...linkedState().carried,
          projects: held({
            "bubble:projects:ab": "j",
            "bubble:projects:cd": "k",
          }),
        }),
      },
    );
    expect(p.kept).toEqual([
      { target: "project_organisations", id: "x", fields: ["projectId"] },
    ]);
  });

  it("organisations whose titles differ only in quotes, spaces or ё/е are listed, not merged", () => {
    const partners = [
      partner("a", 'ООО "Ромашка"'),
      partner("b", "Приём"),
      partner("c", "Прием"),
      partner("d", "Другая"),
      partner("e", "ДРУГАЯ"),
    ];
    const state = (status: "published" | "retired") => ({
      organisations: [
        organisation("o", "ООО «Рома шка»", { status, made: false }),
        organisation("p", "«Пара»", { made: false }),
        organisation("q", "Пара", { made: false }),
      ],
    });
    const r = report({ partners }, state("published"));
    expect(r.partners.created).toBe(4);
    expect(r.partners.similarTitles).toEqual([
      [
        { organisation: null, sources: [id("a")] },
        { organisation: "o", sources: [] },
      ],
      [
        { organisation: null, sources: [id("b")] },
        { organisation: null, sources: [id("c")] },
      ],
    ]);
    // An editor who retired the double has answered.
    expect(
      report({ partners }, state("retired")).partners.similarTitles,
    ).toHaveLength(1);
  });

  it("an old project whose title a DS project already has is listed, not merged", () => {
    const state = {
      projects: [
        dsProject("own", "Проёкт «А»", { made: false }),
        dsProject("gone", "Проект А", { made: false, status: "retired" }),
        dsProject("j", "Проект Б"),
      ],
      carried: carried({ projects: held({ "bubble:projects:cd": "j" }) }),
    };
    const r = report(
      {
        projects: [
          project("ab", "Проект А"),
          project("cd", "Проект Б"),
          project("ef", "Проект В"),
        ],
      },
      state,
    );
    expect(r.projects.bubble.created).toBe(2);
    expect(r.projects.titlesInDs).toEqual([
      { source: id("ab"), project: null, inDs: ["own"] },
    ]);
  });

  it("a partner matched to a retired organisation is not among the reused ones", () => {
    const r = report(
      { partners: [partner("a", "Снятая"), partner("b", "Живая")] },
      {
        organisations: [
          organisation("r", "Снятая", { status: "retired" }),
          organisation("o", "Живая"),
        ],
      },
    );
    expect(r.partners).toMatchObject({
      read: 2,
      reused: 1,
      reusedOrganisations: ["o"],
      reusedRetired: 1,
      retiredOrganisations: ["r"],
    });
  });
});

describe("#4612 partnership levels", () => {
  it("the old labels find their level whatever the case and ё/е; the rest is a label", () => {
    const of = partnershipOf(LEVELS);
    const level = (label: string) => {
      const p = of(label);
      return p.kind === "level" ? p.level.slug : p.kind;
    };
    expect(
      [
        "Партнер мероприятия",
        "партнёр  Мероприятия ",
        "Партнер отдельной передачи",
        "Стратегический партнер",
        "Генеральный партнер",
        "Партнер проекта",
        "",
        "не подтвержен",
      ].map(level),
    ).toEqual([
      "event",
      "event",
      "single-broadcast",
      "strategic",
      "general",
      "label",
      "empty",
      "not-confirmed",
    ]);
  });

  it("the type rows of the levels get crosswalk rows, the rest are named", () => {
    const r = report(
      {},
      {
        carried: carried({
          levels: held({ "bubble:partnertypes:type1": "l-general" }),
        }),
      },
    );
    expect(r.partnerTypes).toEqual({
      read: 6,
      traced: 3,
      carried: 1,
      notLevels: [id("type4"), id("type5")],
    });
  });
});

describe("#4612 refusals", () => {
  const refused = (raw: Partial<RawProjects>) => () => old(raw);
  it("an unknown archive flag, a repeated id and rows of two zones refuse the run without a value", () => {
    expect(
      refused({ projects: [project("ab", "Секрет", { archive: "может" })] }),
    ).toThrow(ImportRefusal);
    expect(
      refused({ projects: [project("ab", "Секрет", { archive: "может" })] }),
    ).toThrow(
      /^1 row\(s\) of raw_bubble\.projects have an unknown archive flag$/,
    );
    expect(
      refused({ partners: [partner("a", "Один"), partner("a", "Два")] }),
    ).toThrow(/repeated id in raw_bubble\.partners/);
    expect(
      refused({
        partnerLinks: [
          partnerLink("a", "Один"),
          partnerLink("b", "Два", "", {
            "Creation Date": "Mar 28, 2023 5:47 pm",
          }),
        ],
      }),
    ).toThrow(/time zone of the raw_bubble\.partners_projects export/);
  });
  it("the result does not depend on the order of the raw rows", () => {
    const raw = rawProjects({
      partners: [
        partner("a", "Один"),
        partner("b", "ОДИН"),
        partner("c", "Два"),
      ],
      projects: [
        project("ab", "Проект", { partners: `${id("l1")},${id("l2")}` }),
        project("cd", "Проект"),
      ],
      partnerLinks: [partnerLink("l1", "Два"), partnerLink("l2", "Один")],
    });
    const reversed = Object.fromEntries(
      Object.entries(raw).map(([k, rows]) => [k, [...rows].reverse()]),
    );
    expect(planned(reversed)).toEqual(planned(raw));
  });
});
