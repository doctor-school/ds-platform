import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 030 EARS-14 / EARS-15 / EARS-16 / EARS-21 (#3507) — the Academy project page
 * `/projects/{slug}`. The server page reads `GET /v1/public/projects/{slug}`
 * (EARS-13): a `404` aborts with `notFound()` (the Academy not-found page; the
 * real status is pinned in the Playwright tier), any other failure throws into
 * the segment's `error.tsx`. The «Результаты» block reads
 * `/v1/public/projects/{slug}/results` on its own in the browser, so its
 * failure and «Повторить» touch that block alone.
 */

const NOT_FOUND = "NEXT_HTTP_ERROR_FALLBACK;404";
const refresh = vi.fn();
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error(NOT_FOUND);
  },
  useRouter: () => ({ refresh }),
}));

const { default: ProjectPage, generateMetadata } = await import("./page");
const { default: ProjectError } = await import("./error");

const project = {
  slug: "ortobiologiya",
  title: "Ортобиология",
  description: "Регенеративная медицина в ортопедии.",
  coverUrl: null,
  stage: "running",
  stageNote: null,
  curatorName: "Страхов М. А.",
  resultCount: 2,
  expertCount: 5,
  sinceYear: 2024,
  organisations: [
    {
      slug: "ortella",
      title: "Ортелла Биотех",
      logoUrl: null,
      roleTitle: "Инвестор проекта",
      note: null,
      isInvestor: true,
    },
  ],
  investorPlaceOpen: false,
  soughtExpert: "эксперта по регенеративной медицине",
};

const results = {
  data: [
    {
      kindTitle: "Школа",
      title: "Школа ортобиологии",
      description: null,
      storefrontUrl: "https://doctor.school/schools/ortobiologiya",
    },
    {
      kindTitle: "Клуб",
      title: "Клуб ортобиологии",
      description: null,
      storefrontUrl: null,
    },
  ],
};

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  refresh.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const params = (slug: string) => ({ params: Promise.resolve({ slug }) });
const answer = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

/** Answers the project read and the block's results read by path. */
function route(resultsAnswers: Array<() => Response | Promise<Response>>) {
  fetchMock.mockImplementation((url: string) => {
    if (url.endsWith("/results")) {
      const next = resultsAnswers.shift();
      return Promise.resolve(next ? next() : answer(200, results));
    }
    return Promise.resolve(answer(200, project));
  });
}

describe("030 Academy project page", () => {
  it("030 EARS-14: renders the hero over the public project read and the results over their own read", async () => {
    route([() => answer(200, results)]);
    render(await ProjectPage(params("ortobiologiya")));

    expect(fetchMock.mock.calls[0]![0]).toMatch(
      /\/v1\/public\/projects\/ortobiologiya$/,
    );
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Ортобиология",
    );
    expect(screen.getByRole("link", { name: "Проекты" })).toHaveAttribute(
      "href",
      "/projects",
    );
    expect(
      screen.getByText("2 результата · 5 экспертов · с 2024 года"),
    ).toBeInTheDocument();
    // The block's own loading state first, then its cards.
    expect(
      screen.getByRole("status", { name: "Загружаем результаты проекта" }),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole("link", { name: /Школа ортобиологии/ }),
    ).toHaveAttribute("href", "https://doctor.school/schools/ortobiologiya");
    expect(
      fetchMock.mock.calls.some(
        ([url]) => url === "/v1/public/projects/ortobiologiya/results",
      ),
    ).toBe(true);
  });

  it("030 EARS-14: a failed results read shows the block error and «Повторить» reloads the block alone", async () => {
    route([() => answer(503, {}), () => answer(200, results)]);
    render(await ProjectPage(params("ortobiologiya")));

    const block = screen.getByRole("region", { name: "Результаты проекта" });
    expect(
      await within(block).findByText("Не удалось загрузить результаты проекта"),
    ).toBeInTheDocument();
    // The rest of the page keeps working.
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Ортобиология",
    );
    const projectReads = fetchMock.mock.calls.length;
    fireEvent.click(within(block).getByRole("button", { name: "Повторить" }));
    expect(
      await within(block).findByText("Школа ортобиологии"),
    ).toBeInTheDocument();
    expect(fetchMock.mock.calls.length).toBe(projectReads + 1);
    expect(fetchMock.mock.calls.at(-1)![0]).toBe(
      "/v1/public/projects/ortobiologiya/results",
    );
    expect(refresh).not.toHaveBeenCalled();
  });

  it("030 EARS-14: a «Скоро» project's results are «в плане» with no link", async () => {
    fetchMock.mockImplementation((url: string) =>
      Promise.resolve(
        url.endsWith("/results")
          ? answer(200, results)
          : answer(200, { ...project, stage: "soon", stageNote: "идёт набор" }),
      ),
    );
    render(await ProjectPage(params("ortobiologiya")));
    const block = screen.getByRole("region", { name: "Результаты проекта" });
    await waitFor(() =>
      expect(within(block).getAllByText("в плане")).toHaveLength(2),
    );
    expect(within(block).queryAllByRole("link")).toHaveLength(0);
  });

  it("030 EARS-15, EARS-16, EARS-21: the organisations and «Войти в проект» blocks render from the same read", async () => {
    route([]);
    render(await ProjectPage(params("ortobiologiya")));
    expect(
      screen.getByRole("heading", { level: 2, name: "Организации в проекте" }),
    ).toBeInTheDocument();
    // 032 EARS-24 — the name leads to the partner page.
    expect(
      screen.getByRole("link", { name: "Ортелла Биотех" }),
    ).toHaveAttribute("href", "/partners/ortella");
    expect(
      screen.getByText("Проект ищет эксперта по регенеративной медицине."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Зайти как эксперт — подать заявку" }),
    ).toHaveAttribute("href", "/apply");
    expect(
      screen.getByRole("link", { name: "Обсудить проект" }),
    ).toHaveAttribute("href", "/investors");
    await screen.findByText("Школа ортобиологии");
  });

  it("030 EARS-14: the project's title is the document title", async () => {
    route([]);
    const metadata = await generateMetadata(params("ortobiologiya"));
    expect(metadata.title).toBe("Ортобиология — Академия Doctor.School");
  });

  it("030 EARS-14: a non-public or unknown project (the read's 404) is the Academy not-found page", async () => {
    fetchMock.mockResolvedValue(answer(404, { status: 404 }));
    await expect(ProjectPage(params("chernovik"))).rejects.toThrow(NOT_FOUND);
  });

  it("030 EARS-14: a failed project read throws into the error state, whose «Повторить» re-runs the read", async () => {
    fetchMock.mockResolvedValue(answer(503, {}));
    await expect(ProjectPage(params("ortobiologiya"))).rejects.toThrow(
      /project read failed/,
    );
    const reset = vi.fn();
    render(<ProjectError error={new Error("x")} reset={reset} />);
    expect(screen.getByText("Не удалось загрузить проект")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Повторить" }));
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(reset).toHaveBeenCalledTimes(1);
  });
});
