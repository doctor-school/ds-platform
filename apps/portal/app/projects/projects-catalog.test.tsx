import { fireEvent, render, screen, within } from "@testing-library/react";
import type { PublicProjectCatalogItem, PublicProjectScale } from "@ds/schemas";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh }),
}));

import ProjectsPage from "./(catalog)/page";
import ProjectsLoading from "./(catalog)/loading";
import { PROJECTS_PAGE_SIZE, ProjectsCatalog } from "./projects-catalog";

// 030 V-9 — the Academy «Все проекты» catalog, built from
// `design-source/academy-projects.dc.html` (030 EARS-10, #3506).

function item(
  slug: string,
  overrides: Partial<PublicProjectCatalogItem> = {},
): PublicProjectCatalogItem {
  return {
    slug,
    title: `Проект ${slug}`,
    description: "Описание проекта.",
    coverUrl: null,
    stage: "running",
    stageNote: null,
    outputs: ["Школа"],
    investor: null,
    ...overrides,
  };
}

const SCALE: PublicProjectScale = {
  projects: 3,
  partners: 2,
  broadcasts: 24,
  firstBroadcastYear: 2024,
};

function items(n: number): PublicProjectCatalogItem[] {
  return Array.from({ length: n }, (_, i) => item(`p-${i}`));
}

function text(node: Element | null): string {
  return (node?.textContent ?? "").replace(/\s+/g, " ").trim();
}

function cardHrefs(container: HTMLElement): (string | null)[] {
  return Array.from(container.querySelectorAll("[data-project-card-link]")).map(
    (a) => a.getAttribute("href"),
  );
}

beforeEach(() => {
  refresh.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("030 V-9 — the «Все проекты» catalog", () => {
  it("EARS-10: renders the header, the scale line, the cards in the read's order and the closing invitation", () => {
    const { container } = render(
      <ProjectsCatalog
        state={{
          kind: "ready",
          items: [
            item("a"),
            item("b", { stage: "soon", stageNote: "готовится" }),
            item("c", { stage: "completed" }),
          ],
          scale: SCALE,
        }}
      />,
    );
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "Проекты платформы",
    );
    const scale = container.querySelector("[data-projects-scale]");
    expect(scale?.firstChild?.textContent).toBe("3 проекта · 2 партнёра");
    expect(scale?.querySelector("br")).not.toBeNull();
    expect(text(scale?.querySelector("span") ?? null)).toBe(
      "24 эфира с 2024 года",
    );
    expect(cardHrefs(container)).toEqual([
      "/projects/a",
      "/projects/b",
      "/projects/c",
    ]);
    const plate = container.querySelector(
      "[data-projects-plate]",
    ) as HTMLElement;
    expect(within(plate).getByRole("heading", { level: 2 }).textContent).toBe(
      "Не нашли нужное направление?",
    );
    expect(
      within(plate)
        .getByRole("link", { name: "Предложить проект" })
        .getAttribute("href"),
    ).toBe("/apply");
    expect(
      within(plate)
        .getByRole("link", { name: "Стать партнёром" })
        .getAttribute("href"),
    ).toBe("/investors");
    expect(text(container).toLowerCase()).not.toContain("бесплатн");
  });

  it("EARS-10: leaves out the broadcasts part when broadcasts is zero", () => {
    const { container } = render(
      <ProjectsCatalog
        state={{
          kind: "ready",
          items: items(3),
          scale: { ...SCALE, broadcasts: 0, firstBroadcastYear: null },
        }}
      />,
    );
    expect(text(container.querySelector("[data-projects-scale]"))).toBe(
      "3 проекта · 2 партнёра",
    );
  });

  it("EARS-10: without a public project says projects are being prepared, with no grid and no scale line, and keeps the invitation", () => {
    const { container } = render(
      <ProjectsCatalog state={{ kind: "ready", items: [], scale: SCALE }} />,
    );
    expect(screen.getByText("Проекты готовятся")).toBeTruthy();
    expect(container.querySelector("[data-projects-grid]")).toBeNull();
    expect(container.querySelector("[data-projects-scale]")).toBeNull();
    expect(container.querySelector("[data-projects-plate]")).not.toBeNull();
  });

  it("EARS-10: when the read fails shows the error state, and «Повторить» re-runs the read", () => {
    const { container } = render(<ProjectsCatalog state={{ kind: "error" }} />);
    expect(screen.getByText("Не удалось загрузить проекты")).toBeTruthy();
    expect(container.querySelector("[data-projects-grid]")).toBeNull();
    expect(container.querySelector("[data-projects-scale]")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Повторить" }));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("EARS-10: shows the first 12 cards and «Показать ещё» reveals the next 12 of the same read", () => {
    const { container } = render(
      <ProjectsCatalog
        state={{ kind: "ready", items: items(26), scale: SCALE }}
      />,
    );
    expect(PROJECTS_PAGE_SIZE).toBe(12);
    expect(cardHrefs(container)).toHaveLength(12);
    fireEvent.click(screen.getByRole("button", { name: "Показать ещё" }));
    expect(cardHrefs(container)).toHaveLength(24);
    fireEvent.click(screen.getByRole("button", { name: "Показать ещё" }));
    expect(cardHrefs(container)).toEqual(
      items(26).map((p) => `/projects/${p.slug}`),
    );
    expect(screen.queryByRole("button", { name: "Показать ещё" })).toBeNull();
  });

  it("EARS-10: the loading state draws placeholder cards and no closing invitation", () => {
    const { container } = render(<ProjectsLoading />);
    const busy = container.querySelector('[aria-busy="true"]');
    expect(busy?.getAttribute("role")).toBe("status");
    expect(
      container.querySelectorAll("[data-project-card-skeleton]").length,
    ).toBeGreaterThan(0);
    expect(container.querySelector("[data-projects-plate]")).toBeNull();
  });
  it("EARS-10: renders no main landmark of its own in any state — the root layout's main holds the page", () => {
    const states = [
      <ProjectsCatalog
        key="ready"
        state={{ kind: "ready", items: items(3), scale: SCALE }}
      />,
      <ProjectsCatalog
        key="empty"
        state={{ kind: "ready", items: [], scale: SCALE }}
      />,
      <ProjectsCatalog key="error" state={{ kind: "error" }} />,
      <ProjectsLoading key="loading" />,
    ];
    for (const node of states) {
      const { container, unmount } = render(node);
      expect(container.querySelector("main")).toBeNull();
      unmount();
    }
  });
});

describe("030 V-9 — the /projects route", () => {
  function json(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  }

  function stub(catalog: "fail" | PublicProjectCatalogItem[]) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/v1/public/projects/scale")) return json(SCALE);
        if (url.endsWith("/v1/public/projects?limit=1000")) {
          return catalog === "fail"
            ? json({}, 503)
            : json({
                data: catalog,
                total: catalog.length,
                listTotal: catalog.length,
                facets: { stage: [], output: [] },
              });
        }
        return json({}, 404);
      }),
    );
  }

  it("EARS-10: renders the catalog read with its scale line", async () => {
    stub(items(3));
    const { container } = render(await ProjectsPage());
    expect(cardHrefs(container)).toHaveLength(3);
    expect(text(container.querySelector("[data-projects-scale]"))).toContain(
      "3 проекта · 2 партнёра",
    );
  });

  it("EARS-10: a failed catalog read renders the error state", async () => {
    stub("fail");
    render(await ProjectsPage());
    expect(screen.getByText("Не удалось загрузить проекты")).toBeTruthy();
  });
});
