import { cleanup, render, screen, within } from "@testing-library/react";
import type { PublicProjectCatalogItem, PublicProjectScale } from "@ds/schemas";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 030 V-9, 050 EARS-20 (#4824) — the projects catalogue under its settings:
 * what the page reads, what stands around the list in each of its states, and
 * the metadata. The list's own behaviour is proved in `@ds/listing`.
 */
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("next/headers", () => ({
  headers: async () =>
    new Headers({ host: "academy.example", "x-forwarded-proto": "https" }),
}));

const { default: ProjectsPage, generateMetadata } = await import("./page");
const { default: ProjectsLoading } = await import("./loading");

const LEAD =
  "У каждого проекта — своя команда экспертов, программа эфиров и партнёр индустрии.";
const LIST = "/v1/public/projects";
const SCALE = "/v1/public/projects/scale";

const project = (
  slug: string,
  over: Partial<PublicProjectCatalogItem> = {},
): PublicProjectCatalogItem => ({
  slug,
  title: `Проект ${slug}`,
  description: "Описание проекта.",
  coverUrl: null,
  stage: "running",
  stageNote: null,
  outputs: ["Школа"],
  investor: null,
  ...over,
});
const scale: PublicProjectScale = {
  projects: 62,
  partners: 2,
  broadcasts: 24,
  firstBroadcastYear: 2024,
};
const answer = (over: object = {}) => ({
  data: [
    project("a", {
      investor: { slug: "sanofarm", title: "Санофарм", logoUrl: null },
    }),
    project("b", { stage: "soon", stageNote: "готовится" }),
    project("c", { stage: "completed" }),
  ],
  total: 62,
  listTotal: 62,
  facets: {
    stage: [
      { value: "running", label: "running", count: 50 },
      { value: "soon", label: "soon", count: 7 },
      { value: "completed", label: "completed", count: 5 },
    ],
    output: [{ value: "shkola", label: "Школа", count: 40 }],
  },
  ...over,
});

let answers: Record<string, [status: number, body?: unknown]>;
let asked: URL[];
beforeEach(() => {
  asked = [];
  answers = { [LIST]: [200, answer()], [SCALE]: [200, scale] };
  vi.stubGlobal("fetch", async (input: string) => {
    const url = new URL(input);
    asked.push(url);
    const [status, body] = answers[url.pathname] ?? [404];
    return new Response(JSON.stringify(body ?? {}), { status });
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const open = async (query: Record<string, string | string[]> = {}) =>
  render(await ProjectsPage({ searchParams: Promise.resolve(query) }));
const text = (node: Element | null) =>
  (node?.textContent ?? "").replace(/\s+/g, " ").trim();
const scaleLine = () => document.querySelector("[data-projects-scale]");
const plate = () =>
  document.querySelector<HTMLElement>("[data-projects-plate]");

describe("030 the projects catalogue", () => {
  it("030 EARS-10, 050 EARS-20: when the catalogue opens, system shall show the header with the scale line, the first cards in the order of the read and the closing invitation", async () => {
    const { container } = await open();
    expect(asked.map((url) => url.pathname + url.search).sort()).toEqual([
      SCALE,
      `${LIST}?limit=12`,
    ]);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Проекты платформы",
    );
    expect(screen.getByText(LEAD)).toBeTruthy();
    expect(text(scaleLine())).toBe(
      "62 проекта · 2 партнёра24 эфира с 2024 года",
    );
    expect(screen.getByTestId("list-count")).toHaveTextContent(
      "Всего: 62 проекта · показаны первые 3",
    );
    expect(
      [...container.querySelectorAll("[data-project-card-link]")].map((a) =>
        a.getAttribute("href"),
      ),
    ).toEqual(["/projects/a", "/projects/b", "/projects/c"]);
    expect(screen.getByRole("link", { name: "Санофарм" })).toHaveAttribute(
      "href",
      "/partners/sanofarm",
    );
    expect(screen.getByRole("link", { name: "Показать ещё" })).toHaveAttribute(
      "href",
      "/projects?count=24",
    );
    const invitation = within(plate()!);
    expect(invitation.getByRole("heading", { level: 2 })).toHaveTextContent(
      "Не нашли нужное направление?",
    );
    expect(
      invitation.getByRole("link", { name: "Предложить проект" }),
    ).toHaveAttribute("href", "/apply");
    expect(
      invitation.getByRole("link", { name: "Стать партнёром" }),
    ).toHaveAttribute("href", "/investors");
    expect(container.querySelector("main")).toBeNull();
  });

  it("050 EARS-20: when the list is searched and filtered, system shall read it so and offer both facets", async () => {
    answers[LIST] = [200, answer({ total: 3 })];
    await open({
      q: "сустав",
      stage: "running",
      output: "shkola",
      count: "24",
    });
    const { searchParams } = asked.find(({ pathname }) => pathname === LIST)!;
    expect([...searchParams]).toEqual(
      expect.arrayContaining([
        ["q", "сустав"],
        ["stage", "running"],
        ["output", "shkola"],
        ["limit", "24"],
      ]),
    );
    expect(screen.getByTestId("list-count")).toHaveTextContent(
      "Найдено: 3 проекта",
    );
    const bar = within(screen.getByTestId("list-bar"));
    expect(bar.getByLabelText("Проект")).toHaveAttribute(
      "placeholder",
      "Поиск по названию и описанию",
    );
    const stages = within(bar.getByRole("group", { name: "Стадия" }));
    expect(
      stages.getAllByRole("button").map((chip) => chip.textContent),
    ).toEqual(["Проект идёт", "Скоро", "Завершён"]);
    expect(stages.getByRole("button", { name: "Проект идёт" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(bar.getByRole("combobox", { name: "Результат" })).toBeTruthy();
    // The scale counts all public projects, whatever is searched for.
    expect(text(scaleLine())).toContain("62 проекта");
  });

  it("030 EARS-10: when there is no broadcast, system shall leave its part of the scale line out, and without the scale read the whole line", async () => {
    answers[SCALE] = [
      200,
      { ...scale, broadcasts: 0, firstBroadcastYear: null },
    ];
    await open();
    expect(text(scaleLine())).toBe("62 проекта · 2 партнёра");
    cleanup();
    answers[SCALE] = [500];
    await open();
    expect(scaleLine()).toBeNull();
    expect(screen.getByTestId("list-count")).toBeTruthy();
  });

  it("050 EARS-14: when nothing matches, system shall say what was looked for and keep the scale line and the invitation", async () => {
    answers[LIST] = [200, answer({ data: [], total: 0 })];
    const fewer =
      "Уберите часть фильтров — возможно, проект на другой стадии или с другим результатом.";
    for (const [query, title, hint] of [
      [
        { q: "гомеопатия" },
        "Проекта «гомеопатия» в каталоге нет",
        "Проверьте написание или введите одно слово из названия или описания.",
      ],
      [{ stage: "soon" }, "Таких проектов нет", fewer],
      [{ q: "гомеопатия", output: "shkola" }, "Ничего не нашли", fewer],
    ] as [Record<string, string>, string, string][]) {
      await open(query);
      expect(screen.getByText(title)).toBeTruthy();
      expect(screen.getByText(hint)).toBeTruthy();
      expect(scaleLine()).toBeTruthy();
      expect(plate()).toBeTruthy();
      cleanup();
    }
  });

  it("030 EARS-10, 050 EARS-15: when the list cannot be read, system shall say so with «Повторить», without the scale line, and keep the invitation", async () => {
    answers[LIST] = [503];
    await open();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Не удалось загрузить проектыПроверьте соединение и попробуйте ещё раз.",
    );
    expect(screen.getByRole("button", { name: "Повторить" })).toBeTruthy();
    expect(scaleLine()).toBeNull();
    expect(plate()).toBeTruthy();
  });

  it("030 EARS-10: when there is no public project, system shall say that projects are being prepared, without a search and the scale line, and keep the invitation", async () => {
    answers[LIST] = [
      200,
      answer({
        data: [],
        total: 0,
        listTotal: 0,
        facets: { stage: [], output: [] },
      }),
    ];
    await open();
    expect(screen.getByText("Проекты готовятся")).toBeTruthy();
    expect(screen.queryByTestId("list-bar")).toBeNull();
    expect(scaleLine()).toBeNull();
    expect(plate()).toBeTruthy();
  });

  it("030 EARS-10: while the first load lasts, system shall draw the header and card shapes without the invitation", () => {
    const { container } = render(<ProjectsLoading />);
    expect(screen.getByText(LEAD)).toBeTruthy();
    expect(
      screen.getByRole("status", { name: "Загружаем проекты" }),
    ).toHaveAttribute("aria-busy", "true");
    expect(
      container.querySelectorAll("[data-project-card-skeleton]"),
    ).toHaveLength(6);
    expect(plate()).toBeNull();
    expect(scaleLine()).toBeNull();
  });

  it("050 EARS-11: when the catalogue is served, system shall give the address of the page without the state of the list", async () => {
    const url = "https://academy.example/projects";
    const about = {
      title: "Проекты — Академия Doctor.School",
      description: LEAD,
    };
    expect(await generateMetadata()).toEqual({
      ...about,
      alternates: { canonical: url },
      openGraph: { type: "website", url, ...about },
    });
  });
});
