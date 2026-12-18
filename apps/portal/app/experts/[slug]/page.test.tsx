import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 031 V-3 (#4827) — the Academy expert page: the read that decides between the
 * page, the site's 404 and the error page; the metadata; and the two sections,
 * each with its own failure. The real status is pinned in the Playwright tier.
 */

const NOT_FOUND = "NEXT_HTTP_ERROR_FALLBACK;404";
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error(NOT_FOUND);
  },
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("next/headers", () => ({
  headers: async () =>
    new Headers({
      host: "academy.example",
      "x-forwarded-proto": "https",
    }),
}));

const { default: ExpertPage, generateMetadata } = await import("./page");
const { expertJsonLd } = await import("./expert-metadata");
const { ExpertClosing } = await import("./expert-closing");
const { ExpertProjectsSection } = await import("./expert-projects-section");
const { ExpertBroadcastsSection } =
  await import("@ds/events-storefront/expert-broadcasts");
const { broadcastsProps } = await import("./expert-broadcasts-props");
const { retryBroadcasts, retryProjects } =
  await import("./retry-section-actions");

const ORIGIN = new URL("https://academy.example");
const expert = {
  id: "00000000-0000-4000-8000-000000000001",
  slug: "anna",
  name: "Анна Соколова",
  professionalRole: "Хирург",
  credentials: "к.м.н.",
  affiliation: "",
  photoUrl: "https://cdn.example/signed.jpg",
  bio: "Пишет </script><b>",
  initials: "АС",
};
const project = (n: number) => ({
  id: `00000000-0000-4000-8000-00000000001${n}`,
  slug: `project-${n}`,
  title: `Проект ${n}`,
  description: null,
  coverUrl: null,
  stage: "running",
  primaryPartner: null,
  role: n === 1 ? "curator" : "member",
  outputs: n === 1 ? ["Школа"] : [],
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });
const fetchMock = vi.fn<(url: string) => Promise<Response>>();
const props = {
  params: Promise.resolve({ slug: "anna" }),
  searchParams: Promise.resolve({}),
};

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("DOCTOR_PUBLIC_ORIGIN", "https://doctor.example");
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("the expert read", () => {
  it("031 EARS-1: when the person is not public, system shall answer the site's 404, in the page and in its metadata", async () => {
    fetchMock.mockImplementation(async () => json({}, 404));
    await expect(ExpertPage(props)).rejects.toThrow(NOT_FOUND);
    await expect(generateMetadata(props)).rejects.toThrow(NOT_FOUND);
  });

  it("031 EARS-8: when the person cannot be read, system shall fail into the error page, never a 404", async () => {
    fetchMock.mockImplementation(async () => json({}, 503));
    await expect(ExpertPage(props)).rejects.toThrow("expert read failed: 503");
  });
});

describe("metadata", () => {
  it("031 EARS-10: when the page is served, system shall name the person by filled-in fields only and without the photo", async () => {
    fetchMock.mockImplementation(async () => json(expert));
    const metadata = await generateMetadata(props);
    expect(metadata).toEqual({
      title: "Анна Соколова",
      description: "Хирург",
      alternates: { canonical: "https://academy.example/experts/anna" },
      openGraph: {
        type: "profile",
        url: "https://academy.example/experts/anna",
        title: "Анна Соколова",
        description: "Хирург",
      },
    });
  });

  it("031 EARS-10: when only a name is known, system shall leave the description out", async () => {
    fetchMock.mockImplementation(async () =>
      json({ ...expert, professionalRole: "", credentials: "", bio: "" }),
    );
    expect(await generateMetadata(props)).not.toHaveProperty("description");
  });

  it("031 EARS-10: when the structured data holds typed text, system shall escape it and leave out the photo and empty fields", () => {
    const text = expertJsonLd(expert, ORIGIN);
    expect(text).not.toContain("<");
    expect(text).not.toContain("signed.jpg");
    expect(JSON.parse(text)).toEqual({
      "@context": "https://schema.org",
      "@type": "Person",
      name: "Анна Соколова",
      url: "https://academy.example/experts/anna",
      jobTitle: "Хирург",
      description: "Пишет </script><b>",
    });
  });
});

describe("the closing block", () => {
  const LONG = "Другие эксперты Академии, их эфиры и проекты.";
  const SHORT = "Другие эксперты Академии и их эфиры.";
  const list = (project: object[]) =>
    json({ data: [], total: 9, listTotal: 9, facets: { project } });

  it.each([
    [
      "a public project has a published expert",
      () => list([{ value: "orto", label: "Ортобиология", count: 1 }]),
      LONG,
    ],
    ["no public project has one", () => list([]), SHORT],
    ["that cannot be read", () => json({}, 500), SHORT],
  ])(
    "031 EARS-9: when %s, system shall offer «Все эксперты» and name projects only if there are some",
    async (_, read, text) => {
      fetchMock.mockImplementation(async () => read());
      render(await ExpertClosing());
      expect(fetchMock.mock.lastCall?.[0]).toContain("/experts?limit=1");
      expect(screen.getByText(text)).toBeTruthy();
      expect(
        screen.getByRole("link", { name: "Все эксперты" }).getAttribute("href"),
      ).toBe("/experts");
    },
  );
});

describe("the projects section", () => {
  const retry = () => retryProjects("anna");

  it("031 EARS-7: when the projects take several pages of the read, system shall show every one of them", async () => {
    fetchMock.mockImplementation(async (url) =>
      url.includes("cursor=next")
        ? json({
            data: [project(2)],
            pagination: { nextCursor: null, hasMore: false },
          })
        : json({
            data: [project(1)],
            pagination: { nextCursor: "next", hasMore: true },
          }),
    );
    render(await ExpertProjectsSection({ slug: "anna", retry }));
    expect(
      screen.getByRole("heading", {
        name: "Участие в проектах — роль в каждом своя",
      }),
    ).toBeTruthy();
    expect(screen.getAllByRole("link")).toHaveLength(2);
  });

  it("031 EARS-7: when there is no public project, system shall draw no section", async () => {
    fetchMock.mockImplementation(async () =>
      json({ data: [], pagination: { nextCursor: null, hasMore: false } }),
    );
    expect(await ExpertProjectsSection({ slug: "anna", retry })).toBeNull();
  });

  it("031 EARS-8: when the projects cannot be read, system shall say so and read that section again by «Повторить»", async () => {
    fetchMock.mockImplementation(async () => json({}, 500));
    render(await ExpertProjectsSection({ slug: "anna", retry }));
    expect(screen.getByRole("alert").textContent).toContain(
      "Не удалось загрузить участие в проектах",
    );
    fetchMock.mockImplementation(async () =>
      json({
        data: [project(1)],
        pagination: { nextCursor: null, hasMore: false },
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Повторить" }));
    await waitFor(() =>
      expect(screen.getByRole("link", { name: "Проект 1" })).toBeTruthy(),
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(fetchMock.mock.lastCall?.[0]).toContain("/experts/anna/projects");
    // The pressed button is gone: focus is on the section, named by its heading.
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("group", { name: "Участие в проектах" }),
      ),
    );
    // jsdom reports the selection of that focus on a timer of its own.
    await new Promise((done) => setTimeout(done, 0));
  });

  it("031 EARS-8, EARS-19: when «Повторить» finds no project, system shall announce it and keep focus in the section's place", async () => {
    fetchMock.mockImplementation(async () => json({}, 500));
    render(await ExpertProjectsSection({ slug: "anna", retry }));
    fetchMock.mockImplementation(async () =>
      json({ data: [], pagination: { nextCursor: null, hasMore: false } }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Повторить" }));
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe("Проектов нет"),
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("status"));
    await new Promise((done) => setTimeout(done, 0));
  });
});

describe("the broadcasts section", () => {
  it("031 EARS-8: when the broadcasts cannot be read, system shall say so and never look empty", async () => {
    fetchMock.mockImplementation(async () => json({}, 500));
    render(
      await ExpertBroadcastsSection({
        ...broadcastsProps({ slug: "anna", raw: {} }),
        retry: async () => null,
      }),
    );
    expect(screen.getByRole("heading", { name: "Эфиры" })).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain(
      "Не удалось загрузить эфиры",
    );
  });

  it("031 EARS-6: when the address states a length, system shall read that many past broadcasts", async () => {
    fetchMock.mockImplementation(async () =>
      json({ live: [], upcoming: [], past: { data: [], total: 0 } }),
    );
    const section = async (raw: Record<string, string>) =>
      ExpertBroadcastsSection({
        ...broadcastsProps({ slug: "anna", raw }),
        retry: async () => null,
      });
    render(await section({}));
    expect(fetchMock.mock.lastCall?.[0]).toContain("broadcasts?limit=5");
    expect(document.body.textContent).toBe("");
    await section({ count: "15" });
    expect(fetchMock.mock.lastCall?.[0]).toContain("broadcasts?limit=15");
  });

  it("031 EARS-8, EARS-19: when «Повторить» finds no broadcast, system shall announce it and keep focus in the section's place", async () => {
    fetchMock.mockImplementation(async () => json({}, 500));
    render(
      await ExpertBroadcastsSection({
        ...broadcastsProps({ slug: "anna", raw: {} }),
        retry: () => retryBroadcasts("anna", {}),
      }),
    );
    fetchMock.mockImplementation(async () =>
      json({ live: [], upcoming: [], past: { data: [], total: 0 } }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Повторить" }));
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe("Эфиров нет"),
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("status"));
    await new Promise((done) => setTimeout(done, 0));
  });
});
