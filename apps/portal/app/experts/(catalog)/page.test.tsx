import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 031 V-3, V-5 (#4828) — the experts catalogue under its settings: what the page
 * reads, what stands around the list in each of its states, and the metadata.
 * The list's own behaviour is proved in `@ds/listing`.
 */
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("next/headers", () => ({
  headers: async () =>
    new Headers({ host: "academy.example", "x-forwarded-proto": "https" }),
}));

const { default: ExpertsPage, generateMetadata } = await import("./page");
const { default: ExpertsLoading } = await import("./loading");

const expert = (n: number, project: string | null = null) => ({
  id: `00000000-0000-4000-8000-0000000000${10 + n}`,
  slug: `expert-${n}`,
  name: `Эксперт ${n}`,
  professionalRole: "Хирург",
  credentials: "Хирург",
  affiliation: "",
  photoUrl: null,
  initials: "ЭН",
  firstProject: project ? { slug: "orto", title: project } : null,
});
const PROJECTS = [{ value: "orto", label: "Ортобиология", count: 5 }];
const answer = (over: object = {}) => ({
  data: [expert(1, "Ортобиология"), expert(2)],
  total: 62,
  listTotal: 62,
  facets: { project: PROJECTS },
  ...over,
});

const fetchMock = vi.fn<(url: string) => Promise<Response>>();
const give = (body: object, status = 200) =>
  fetchMock.mockImplementation(
    async () => new Response(JSON.stringify(body), { status }),
  );
const open = async (query: Record<string, string | string[]> = {}) =>
  render(await ExpertsPage({ searchParams: Promise.resolve(query) }));
const invite = () => screen.queryByText("Здесь может быть ваше имя");

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("031 the experts catalogue", () => {
  it("031 EARS-11: when the catalogue opens, system shall show the number of all published experts and cards that each open a person's page", async () => {
    give(answer());
    await open();
    expect(
      screen.getByRole("heading", { level: 1, name: /Кто стоит за/ }),
    ).toBeTruthy();
    expect(screen.getByText("62 эксперта")).toBeTruthy();
    const card = screen.getByRole("link", {
      name: "Эксперт 1 Хирург Проект «Ортобиология»",
    });
    expect(card.getAttribute("href")).toBe("/experts/expert-1");
    expect(card.textContent).toContain("Проект «Ортобиология»");
    // The role and the equal credentials are one line.
    expect(card.textContent?.match(/Хирург/g)).toHaveLength(1);
    expect(fetchMock.mock.lastCall?.[0]).toMatch(
      /\/v1\/public\/experts\?limit=24$/,
    );
  });

  it("031 EARS-11, EARS-12: when the list is searched and filtered, system shall read it so and keep the header's number", async () => {
    give(answer({ total: 5 }));
    await open({ q: "петр", project: ["orto"], count: "48" });
    const read = new URL(fetchMock.mock.lastCall![0]).searchParams;
    expect(read.get("q")).toBe("петр");
    expect(read.getAll("project")).toEqual(["orto"]);
    expect(read.get("limit")).toBe("48");
    expect(screen.getByText("62 эксперта")).toBeTruthy();
    expect(screen.getByTestId("list-count").textContent).toContain(
      "Найдено: 5 экспертов",
    );
  });

  it("031 EARS-12: when no public project has an expert, system shall show the search and no field «Проект»", async () => {
    give(answer({ facets: { project: [] } }));
    await open();
    const bar = within(screen.getByTestId("list-bar"));
    expect(bar.getByLabelText("Имя")).toBeTruthy();
    expect(bar.queryByRole("combobox")).toBeNull();
  });

  it("031 EARS-14: when nobody matches, system shall say so by the search and keep the invitation to /apply", async () => {
    give(answer({ data: [], total: 0 }));
    await open({ q: "Иваноо" });
    expect(screen.getByText("Эксперта «Иваноо» в каталоге нет")).toBeTruthy();
    expect(invite()).not.toBeNull();
    expect(
      screen.getByRole("link", { name: "Присоединиться" }).getAttribute("href"),
    ).toBe("/apply");
  });

  it("031 EARS-14: when the list cannot be read, system shall say so, keep the invitation and state no number", async () => {
    give({}, 500);
    const { container } = await open();
    expect(screen.getByRole("alert").textContent).toContain(
      "Не удалось загрузить экспертов",
    );
    expect(screen.getByRole("button", { name: "Повторить" })).toBeTruthy();
    expect(invite()).not.toBeNull();
    expect(container.querySelector("[data-experts-total]")).toBeNull();
  });

  it("031 EARS-14: when nobody is published, system shall invite the first experts in place of the list, the search and the invitation", async () => {
    give(answer({ data: [], total: 0, listTotal: 0, facets: { project: [] } }));
    await open();
    expect(
      screen.getByText("Сообщество Академии только собирается"),
    ).toBeTruthy();
    expect(
      screen.getAllByRole("link", { name: "Присоединиться" }),
    ).toHaveLength(1);
    expect(invite()).toBeNull();
    expect(screen.queryByTestId("list-bar")).toBeNull();
    expect(screen.queryByText("0 экспертов")).toBeNull();
  });

  it("031 EARS-14: while the first load lasts, system shall draw the header and card shapes without the invitation", () => {
    render(<ExpertsLoading />);
    expect(
      screen.getByRole("status", { name: "Загружаем экспертов" }),
    ).toBeTruthy();
    expect(invite()).toBeNull();
  });

  it("031 EARS-10: when the catalogue is served, system shall give it its own title, description, address and Open Graph data", async () => {
    const description =
      "Люди, которых вы могли не знать по имени, но результат их работы видели все. Здесь они открыто делятся опытом.";
    expect(await generateMetadata()).toEqual({
      title: "Эксперты",
      description,
      alternates: { canonical: "https://academy.example/experts" },
      openGraph: {
        type: "website",
        url: "https://academy.example/experts",
        title: "Эксперты",
        description,
      },
    });
  });
});
