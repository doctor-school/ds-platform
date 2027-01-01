import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { renderToReadableStream } from "react-dom/server.browser";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExpertPastBroadcast } from "@ds/schemas";

import type { ExpertPageHostConfig } from "../host-config";
import type { ExpertSectionRetryAction } from "./expert-page";

/**
 * 031 V-3 (#4827, #3614) — the expert page both sites mount: the read that
 * decides between the page, the site's 404 and the error page; the metadata; the
 * two sections, each with its own failure; and what differs by site. The real
 * status is pinned in the Playwright tier.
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

const { ExpertPage, expertPageMetadata, renderExpertSection } =
  await import("./expert-page");
const { expertJsonLd } = await import("../model/expert-metadata");
const { ExpertClosing } = await import("./expert-closing");
const { ExpertProjectsSection } = await import("./expert-projects-section");
const { ExpertBroadcastsSection } = await import("./expert-broadcasts");

const ACADEMY = {
  routes: {
    expertPage: "/experts",
    catalogue: "/experts",
    eventPage: { doctors: { sibling: "/events" }, experts: "/webinars" },
    projectPage: "/projects",
  },
} satisfies ExpertPageHostConfig;
const DOCTOR = {
  routes: {
    expertPage: "/experts",
    eventPage: { doctors: "/events", experts: { sibling: "/webinars" } },
    projectPage: { sibling: "/projects" },
  },
} satisfies ExpertPageHostConfig;

/** What a host's route file and its server action give the package. */
const hostOf = (config: ExpertPageHostConfig) => {
  const siblingOrigin =
    config === ACADEMY ? "https://doctor.example" : "https://academy.example";
  const retry: ExpertSectionRetryAction = (input) =>
    renderExpertSection({ config, siblingOrigin, retry }, input);
  return { config, siblingOrigin, retry };
};
const { retry } = hostOf(ACADEMY);

const ADDRESS = "https://academy.example/experts/anna";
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
  ...hostOf(ACADEMY),
  params: Promise.resolve({ slug: "anna" }),
  searchParams: Promise.resolve({}),
};

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the expert read", () => {
  it("031 EARS-1: when the person is not public, system shall answer the site's 404, in the page and in its metadata", async () => {
    fetchMock.mockImplementation(async () => json({}, 404));
    await expect(ExpertPage(props)).rejects.toThrow(NOT_FOUND);
    await expect(expertPageMetadata(ACADEMY, props.params)).rejects.toThrow(
      NOT_FOUND,
    );
  });

  it("031 EARS-8: when the person cannot be read, system shall fail into the error page, never a 404", async () => {
    fetchMock.mockImplementation(async () => json({}, 503));
    await expect(ExpertPage(props)).rejects.toThrow("expert read failed: 503");
  });
});

describe("metadata", () => {
  it("031 EARS-10: when the page is served, system shall name the person by filled-in fields only and without the photo", async () => {
    fetchMock.mockImplementation(async () => json(expert));
    const metadata = await expertPageMetadata(ACADEMY, props.params);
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
    expect(await expertPageMetadata(ACADEMY, props.params)).not.toHaveProperty(
      "description",
    );
  });

  it("031 EARS-10: when the structured data holds typed text, system shall escape it and leave out the photo and empty fields", () => {
    const text = expertJsonLd(expert, ADDRESS);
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
      render(await ExpertClosing({ catalogue: "/experts" }));
      expect(fetchMock.mock.lastCall?.[0]).toContain("/experts?limit=1");
      expect(screen.getByText(text)).toBeTruthy();
      expect(
        screen.getByRole("link", { name: "Все эксперты" }).getAttribute("href"),
      ).toBe("/experts");
    },
  );
});

describe("the projects section", () => {
  const section = {
    slug: "anna",
    projectPage: "/projects",
    retry: () => retry({ section: "projects", slug: "anna" }),
  };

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
    render(await ExpertProjectsSection(section));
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
    expect(await ExpertProjectsSection(section)).toBeNull();
  });

  it("031 EARS-8: when the projects cannot be read, system shall say so and read that section again by «Повторить»", async () => {
    fetchMock.mockImplementation(async () => json({}, 500));
    render(await ExpertProjectsSection(section));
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
      expect(
        screen.getByRole("link", { name: "Проект Проект 1 Куратор школа" }),
      ).toBeTruthy(),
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
    render(await ExpertProjectsSection(section));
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
  const section = {
    slug: "anna",
    path: "/experts/anna",
    raw: {},
    eventPages: {
      doctors: "https://doctor.example/events",
      experts: "/webinars",
    },
    retry: async () => null,
  };

  it("031 EARS-8: when the broadcasts cannot be read, system shall say so and never look empty", async () => {
    fetchMock.mockImplementation(async () => json({}, 500));
    render(await ExpertBroadcastsSection(section));
    expect(screen.getByRole("heading", { name: "Эфиры" })).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain(
      "Не удалось загрузить эфиры",
    );
  });

  it("031 EARS-6: when the address states a length, system shall read that many past broadcasts", async () => {
    fetchMock.mockImplementation(async () =>
      json({ live: [], upcoming: [], past: { data: [], total: 0 } }),
    );
    render(await ExpertBroadcastsSection(section));
    expect(fetchMock.mock.lastCall?.[0]).toContain("broadcasts?limit=5");
    expect(document.body.textContent).toBe("");
    await ExpertBroadcastsSection({ ...section, raw: { count: "15" } });
    expect(fetchMock.mock.lastCall?.[0]).toContain("broadcasts?limit=15");
  });

  it("031 EARS-8, EARS-19: when «Повторить» finds no broadcast, system shall announce it and keep focus in the section's place", async () => {
    fetchMock.mockImplementation(async () => json({}, 500));
    render(
      await ExpertBroadcastsSection({
        ...section,
        retry: () => retry({ section: "broadcasts", slug: "anna", raw: {} }),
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

describe("the page on each site", () => {
  const uuid = (n: number) => `00000000-0000-4000-8000-0000000000${n}`;
  const card = (
    slug: string,
    audience: ExpertPastBroadcast["audience"],
  ): ExpertPastBroadcast => ({
    id: uuid(audience === "doctors" ? 22 : 21),
    slug,
    title: `Эфир ${slug}`,
    school: "Doctor.School",
    startsAt: "2026-09-07T10:00:00.000Z",
    specialties: [],
    speakers: [],
    state: "ended",
    kind: { id: uuid(99), slug: "efir", title: "Эфир" },
    format: "online",
    venueCity: null,
    venueTimeZone: null,
    signUpCount: null,
    recording: {
      state: "preparing",
      primaryKind: null,
      secondaryKind: null,
      posterUrl: null,
      expectedBy: null,
      durationSec: null,
    },
    audience,
  });
  /** The reads of a person with a broadcast for each audience and one project. */
  const answer = async (url: string) => {
    if (url.includes("/broadcasts"))
      return json({
        live: [],
        upcoming: [],
        past: {
          data: [card("d", "doctors"), card("e", "experts")],
          total: 2,
        },
      });
    if (url.includes("/projects"))
      return json({
        data: [project(1)],
        pagination: { nextCursor: null, hasMore: false },
      });
    if (url.includes("/experts?"))
      return json({
        data: [],
        total: 9,
        listTotal: 9,
        facets: { project: [] },
      });
    return json(expert);
  };
  /** The whole page as the server sends it, its sections included. */
  const served = async (config: ExpertPageHostConfig) => {
    const stream = await renderToReadableStream(
      await ExpertPage({ ...props, ...hostOf(config) }),
    );
    await stream.allReady;
    const page = new DOMParser().parseFromString(
      await new Response(stream).text(),
      "text/html",
    );
    const hrefs = [...page.querySelectorAll("a")].map((a) =>
      a.getAttribute("href"),
    );
    return { page, hrefs: [...new Set(hrefs)] };
  };

  it("031 EARS-5, EARS-7, EARS-9: on the Academy, system shall open its own events, projects and catalogue there and a broadcast for doctors on doctor.school", async () => {
    fetchMock.mockImplementation(answer);
    const { page, hrefs } = await served(ACADEMY);
    expect(hrefs).toEqual([
      "/experts",
      "https://doctor.example/events/d",
      "/webinars/e",
      "/projects/project-1",
    ]);
    expect(page.body.textContent).toContain("Кто ещё стоит за Doctor.School");
  });

  it("031 EARS-5, EARS-7, EARS-9: on doctor.school, system shall open a broadcast for doctors there, any other and a project on the Academy, and offer no catalogue", async () => {
    fetchMock.mockImplementation(answer);
    const { page, hrefs } = await served(DOCTOR);
    expect(hrefs).toEqual([
      "/events/d",
      "https://academy.example/webinars/e",
      "https://academy.example/projects/project-1",
    ]);
    expect(page.querySelector("h1")?.textContent).toBe("Анна Соколова");
    expect(page.querySelector("nav")).toBeNull();
    expect(page.body.textContent).not.toContain(
      "Кто ещё стоит за Doctor.School",
    );
    expect(fetchMock.mock.calls.flat().join()).not.toContain("/experts?");
  });

  it("031 EARS-8: when a section is read again on doctor.school, system shall keep the links of that site and refuse an input it does not know", async () => {
    fetchMock.mockImplementation(answer);
    const { retry: again } = hostOf(DOCTOR);
    render(await again({ section: "projects", slug: "anna" }));
    expect(
      screen
        .getByRole("link", { name: "Проект Проект 1 Куратор школа" })
        .getAttribute("href"),
    ).toBe("https://academy.example/projects/project-1");
    await expect(again({ section: "projects", slug: "" })).rejects.toThrow();
    await expect(
      again({ section: "other", slug: "anna" } as never),
    ).rejects.toThrow();
  });
});
