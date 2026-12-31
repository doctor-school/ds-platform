import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { type ReactNode, isValidElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  ExpertPastBroadcast,
  PublicExpertListItem,
  PublicOrganisation,
  PublicProjectCatalogItem,
} from "@ds/schemas";

/**
 * 032 V-13, V-20 (portal half, #5006) — the Academy partner page: which reads a
 * guest and a signed-in visitor cause, what an ended session gets, the sections
 * and the metadata. The raw HTML and the real status are pinned in the
 * Playwright tier.
 */

const NOT_FOUND = "NEXT_HTTP_ERROR_FALLBACK;404";
const refresh = vi.fn();
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error(NOT_FOUND);
  },
  useRouter: () => ({ refresh, push: vi.fn(), replace: vi.fn() }),
}));
let cookie = "";
vi.mock("next/headers", () => ({
  headers: async () =>
    new Headers({
      host: "academy.example",
      "x-forwarded-proto": "https",
      ...(cookie ? { cookie } : {}),
    }),
}));

const { default: PartnerPage, generateMetadata } = await import("./page");
const { partnerJsonLd } = await import("./partner-metadata");
const { retryEvents, retryAllExperts, retryProjects } =
  await import("./retry-section-actions");

const ORIGIN = new URL("https://academy.example");
const partner = {
  slug: "ortella",
  title: "Ортелла Биотех",
  logoUrl: "https://cdn.example/signed.png",
  roles: ["Инвестор", "Клиническая площадка"],
  description: "Пишет </script><b>",
} satisfies PublicOrganisation;
const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const project = {
  slug: "school",
  title: "Школа кардиологии",
  description: "",
  coverUrl: null,
  stage: "running",
  stageNote: null,
  outputs: [],
  investor: { slug: "ortella", title: "Ортелла Биотех", logoUrl: null },
} satisfies PublicProjectCatalogItem;
const person = (n: number, name: string): PublicExpertListItem => ({
  id: uuid(n),
  slug: `person-${n}`,
  name,
  professionalRole: "",
  credentials: "",
  affiliation: "",
  photoUrl: null,
  initials: "ПГ",
  firstProject: { slug: "school", title: "Школа кардиологии" },
});
const event = {
  id: uuid(7),
  slug: "secret-event",
  title: "Тайное мероприятие",
  school: "Doctor.School",
  startsAt: "2026-09-07T10:00:00.000Z",
  specialties: [],
  speakers: [{ name: "Анна Петрова" }],
  state: "ended",
  kind: { id: uuid(8), slug: "efir", title: "Эфир" },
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
  audience: "doctors",
} satisfies ExpertPastBroadcast;

const PUBLIC = "/v1/public/organisations/ortella";
const SIGNED_IN = "/v1/organisations/ortella";
type Answer = [status: number, body?: unknown];
let answers: Record<string, Answer>;
/** Reads that never answer: only their own time limit ends them. */
let hanging: string[] = [];
const asked: string[] = [];

beforeEach(() => {
  cookie = "";
  vi.stubEnv("DOCTOR_PUBLIC_ORIGIN", "https://doctor.example");
  refresh.mockReset();
  asked.length = 0;
  hanging = [];
  answers = {
    [PUBLIC]: [200, partner],
    [`${PUBLIC}/projects`]: [200, { data: [project], total: 1 }],
    [`${PUBLIC}/experts`]: [200, { data: [person(5, "Пётр Гущин")], total: 1 }],
    [`${SIGNED_IN}/events`]: [
      200,
      { live: [], upcoming: [], past: { data: [event], total: 1 } },
    ],
    [`${SIGNED_IN}/experts`]: [
      200,
      { data: [person(5, "Пётр Гущин"), person(6, "Анна Петрова")], total: 2 },
    ],
    "/v1/auth/session": [
      200,
      { sub: uuid(9), roles: ["doctor_guest"], mfa: false },
    ],
  };
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    asked.push(url.pathname + url.search);
    if (hanging.includes(url.pathname)) {
      return new Promise((_, refuse) => {
        const stop = () => refuse(new Error("timed out"));
        if (init?.signal?.aborted) stop();
        else init?.signal?.addEventListener("abort", stop);
      });
    }
    const [status, body] = answers[url.pathname] ?? [404];
    return new Response(JSON.stringify(body ?? {}), { status });
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/** The tree with every async server component answered, as the server sends it. */
async function settled(node: ReactNode): Promise<ReactNode> {
  if (Array.isArray(node)) {
    return Promise.all(node.map((child) => settled(child as ReactNode)));
  }
  if (!isValidElement<{ children?: ReactNode }>(node)) return node;
  if (
    typeof node.type === "function" &&
    node.type.constructor.name === "AsyncFunction"
  ) {
    return settled(
      await (node.type as (props: unknown) => Promise<ReactNode>)(node.props),
    );
  }
  if (node.props.children === undefined) return node;
  const { cloneElement } = await import("react");
  const children = await settled(node.props.children);
  return Array.isArray(children)
    ? cloneElement(node, {}, ...(children as ReactNode[]))
    : cloneElement(node, {}, children);
}
const open = async (searchParams: Record<string, string> = {}) =>
  render(
    await settled(
      await PartnerPage({
        params: Promise.resolve({ slug: "ortella" }),
        searchParams: Promise.resolve(searchParams),
      }),
    ),
  );
const sections = () =>
  screen.queryAllByRole("region").map((node) => {
    const id = node.getAttribute("aria-labelledby")!;
    return document.getElementById(id)!.textContent;
  });
/** The markup without the ids React numbers through the whole file. */
const markup = (container: HTMLElement) =>
  container.innerHTML.replace(/_r_[0-9a-z]+_/g, "");
const signIn = () => {
  cookie = "__Host-ds_session=sid";
};

describe("the partner page", () => {
  it("032 EARS-29: a guest causes the public reads alone and sees no event, no expert of one and no word about them", async () => {
    const { container } = await open({ events: "15", projects: "18" });
    expect(sections()).toEqual(["Проекты", "Эксперты проектов"]);
    expect(asked.filter((path) => !path.startsWith(PUBLIC))).toEqual([]);
    expect(asked).toContain(`${PUBLIC}/projects?limit=18`);
    expect(container.innerHTML).not.toMatch(
      /мероприят|эфир|events=|secret-event|войд|Петрова|Тайное/i,
    );
  });

  it("032 EARS-30, EARS-31: a signed-in visitor sees the events after the projects and the experts of both", async () => {
    signIn();
    await open();
    expect(sections()).toEqual([
      "Проекты",
      "Мероприятия",
      "Эксперты проектов и мероприятий",
    ]);
    expect(screen.getByText("Тайное мероприятие")).toBeVisible();
    expect(screen.getAllByText("Для врачей").length).toBeGreaterThan(0);
    expect(screen.getByRole("link", { name: "Анна Петрова" })).toHaveAttribute(
      "href",
      "/experts/person-6",
    );
    expect(asked.some((path) => path.startsWith(`${PUBLIC}/experts`))).toBe(
      false,
    );
  });

  for (const [what, refuse] of [
    ["has ended", { "/v1/auth/session": [401] }],
    ["cannot be confirmed", { "/v1/auth/session": [500] }],
    ["is refused by the events", { [`${SIGNED_IN}/events`]: [401] }],
    [
      "lacks the role",
      { [`${SIGNED_IN}/events`]: [403], [`${SIGNED_IN}/experts`]: [403] },
    ],
    [
      "is refused by one read while the other fails",
      { [`${SIGNED_IN}/events`]: [500], [`${SIGNED_IN}/experts`]: [401] },
    ],
  ] as [string, Record<string, Answer>][]) {
    it(`032 EARS-29: a session that ${what} gets exactly the page of a guest`, async () => {
      const guest = markup((await open({ events: "15" })).container);
      // The compared page is a filled one, not two pages of failures.
      expect(screen.queryByRole("alert")).toBeNull();
      expect(screen.getByText("Школа кардиологии")).toBeVisible();
      expect(screen.getByRole("link", { name: "Пётр Гущин" })).toBeVisible();
      cleanup();
      signIn();
      Object.assign(answers, refuse);
      const { container } = await open({ events: "15" });
      expect(markup(container)).toBe(guest);
    });
  }

  it("032 EARS-16, EARS-17, EARS-31: without projects and experts the page is the header and the closing block", async () => {
    Object.assign(answers, {
      [`${PUBLIC}/projects`]: [200, { data: [], total: 0 }],
      [`${PUBLIC}/experts`]: [200, { data: [], total: 0 }],
    });
    await open();
    expect(sections()).toEqual([]);
    expect(
      screen.getByRole("link", { name: "Стать инвестором" }),
    ).toHaveAttribute("href", "/investors");
  });

  it("032 EARS-19: the page leads to the catalogue by the breadcrumb above the name and by «Все партнёры» in the closing block", async () => {
    await open();
    const trail = screen.getByRole("navigation", { name: "Навигация" });
    expect(
      within(trail).getByRole("link", { name: "Партнёры" }),
    ).toHaveAttribute("href", "/partners");
    const plate = screen
      .getByText("Здесь может быть ваша организация")
      .closest<HTMLElement>("[data-action-plate]")!;
    expect(
      within(plate)
        .getAllByRole("link")
        .map((link) => [link.textContent, link.getAttribute("href")]),
    ).toEqual([
      ["Все партнёры", "/partners"],
      ["Стать инвестором", "/investors"],
    ]);
  });

  it("032 EARS-17: the project card leads to the project and names no partner", async () => {
    await open();
    const section = screen.getByRole("region", { name: "Проекты" });
    expect(section.querySelector("a")).toHaveAttribute(
      "href",
      "/projects/school",
    );
    expect(section).not.toHaveTextContent("Ортелла");
  });

  it("032 EARS-18: a failed section says so, keeps the others and comes back alone", async () => {
    const good = answers[`${PUBLIC}/projects`]!;
    answers[`${PUBLIC}/projects`] = [500];
    await open();
    expect(sections()).toEqual(["Проекты", "Эксперты проектов"]);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Не удалось загрузить проекты",
    );
    answers[`${PUBLIC}/projects`] = good;
    fireEvent.click(screen.getByRole("button", { name: "Повторить" }));
    await waitFor(() =>
      expect(screen.getByText("Школа кардиологии")).toBeVisible(),
    );
    expect(screen.queryByRole("alert")).toBeNull();
    await waitFor(() =>
      expect(screen.getByRole("group", { name: "Проекты" })).toHaveFocus(),
    );
    // jsdom reports the selection of that focus on a timer of its own.
    await new Promise((done) => setTimeout(done, 0));
  });

  for (const [name, title] of [
    ["events", "Не удалось загрузить мероприятия"],
    ["experts", "Не удалось загрузить экспертов"],
  ] as const) {
    it(`032 EARS-18: the page waits for the signed-in ${name} 10 seconds at most, then says that they failed`, async () => {
      signIn();
      hanging = [`${SIGNED_IN}/${name}`];
      const limits = vi
        .spyOn(AbortSignal, "timeout")
        .mockImplementation(() => AbortSignal.abort());
      await open();
      expect(new Set(limits.mock.calls.flat())).toEqual(new Set([10_000]));
      expect(screen.getByRole("alert")).toHaveTextContent(title);
      expect(screen.getByRole("button", { name: "Повторить" })).toBeVisible();
      expect(screen.getByText("Школа кардиологии")).toBeVisible();
    });
  }

  it("032 EARS-18: failed events of a signed-in visitor say so", async () => {
    signIn();
    answers[`${SIGNED_IN}/events`] = [500];
    await open();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Не удалось загрузить мероприятия",
    );
  });

  for (const [name, retry] of [
    ["events", retryEvents],
    ["experts", retryAllExperts],
  ] as const) {
    it(`032 EARS-29: «Повторить» of the ${name} after the session has ended opens the page of a guest`, async () => {
      signIn();
      answers[`${SIGNED_IN}/${name}`] = [401];
      const { container } = render(<>{await retry("ortella", {})}</>);
      expect(container).toBeEmptyDOMElement();
      expect(refresh).toHaveBeenCalledTimes(1);
    });
  }

  describe.each([
    ["is absent", "", 200],
    ["has ended", "__Host-ds_session=sid", 401],
    ["cannot be confirmed", "__Host-ds_session=sid", 500],
  ] as const)("while the session %s", (_state, sent, confirmed) => {
    const enter = () => {
      cookie = sent;
      answers["/v1/auth/session"] = [confirmed];
    };
    const signedInReads = () =>
      asked.filter((path) => path.startsWith(`${SIGNED_IN}/`));

    for (const [failure, breakReads] of [
      [
        "fail with 500",
        () => {
          answers[`${SIGNED_IN}/events`] = [500];
          answers[`${SIGNED_IN}/experts`] = [500];
        },
      ],
      [
        "do not answer in time",
        () => {
          hanging = [`${SIGNED_IN}/events`, `${SIGNED_IN}/experts`];
          vi.spyOn(AbortSignal, "timeout").mockImplementation(() =>
            AbortSignal.abort(),
          );
        },
      ],
    ] as const) {
      for (const query of [{}, { events: "15", experts: "20" }] as Record<
        string,
        string
      >[]) {
        it(`032 EARS-29: the page (${JSON.stringify(query)}) is a guest's when the signed-in reads ${failure}`, async () => {
          const guest = markup((await open(query)).container);
          expect(screen.queryByRole("alert")).toBeNull();
          cleanup();
          enter();
          breakReads();
          expect(markup((await open(query)).container)).toBe(guest);
          expect(signedInReads()).toEqual([]);
        });
      }

      for (const [name, retry] of [
        ["events", retryEvents],
        ["experts", retryAllExperts],
      ] as const) {
        it(`032 EARS-29: «Повторить» of the ${name} opens the page of a guest when the signed-in reads ${failure}`, async () => {
          enter();
          breakReads();
          const { container } = render(<>{await retry("ortella", {})}</>);
          expect(container).toBeEmptyDOMElement();
          expect(refresh).toHaveBeenCalledTimes(1);
          expect(signedInReads()).toEqual([]);
        });
      }
    }
  });

  for (const [name, retry, title] of [
    ["events", retryEvents, "Не удалось загрузить мероприятия"],
    ["experts", retryAllExperts, "Не удалось загрузить экспертов"],
  ] as const) {
    it(`032 EARS-18: «Повторить» of the ${name} that fails again for a valid session keeps the failed section`, async () => {
      signIn();
      answers[`${SIGNED_IN}/${name}`] = [500];
      render(<>{await retry("ortella", {})}</>);
      expect(screen.getByRole("alert")).toHaveTextContent(title);
      expect(screen.getByRole("button", { name: "Повторить" })).toBeVisible();
      expect(refresh).not.toHaveBeenCalled();
    });
  }

  it("032 EARS-18: a retry refuses an address that is no slug", async () => {
    await expect(retryProjects("", {})).rejects.toThrow();
  });

  it("032 EARS-15: an organisation that may not be shown is the 404 of the site, a failed read is not", async () => {
    answers[PUBLIC] = [404];
    await expect(open()).rejects.toThrow(NOT_FOUND);
    answers[PUBLIC] = [500];
    await expect(open()).rejects.toThrow(/500/);
  });

  it("032 EARS-20: the metadata hold the filled fields only, without the logo, the lengths and any event", async () => {
    const read = () =>
      generateMetadata({ params: Promise.resolve({ slug: "ortella" }) });
    const url = "https://academy.example/partners/ortella";
    const about = { title: partner.title, description: partner.description };
    signIn();
    expect(await read()).toEqual({
      ...about,
      alternates: { canonical: url },
      openGraph: { type: "website", url, ...about },
    });
    answers[PUBLIC] = [200, { ...partner, description: null }];
    expect(await read()).toMatchObject({
      description: "Инвестор, Клиническая площадка",
    });
    answers[PUBLIC] = [200, { ...partner, description: " ", roles: [] }];
    expect(await read()).not.toHaveProperty("description");
    answers[PUBLIC] = [404];
    await expect(read()).rejects.toThrow(NOT_FOUND);
  });

  it("032 EARS-20: the structured data name the organisation, its text escaped", () => {
    const text = partnerJsonLd(partner);
    expect(text).not.toContain("<");
    expect(JSON.parse(text)).toEqual({
      "@context": "https://schema.org",
      "@type": "Organization",
      name: partner.title,
      description: partner.description,
    });
    expect(
      JSON.parse(partnerJsonLd({ ...partner, description: null })),
    ).not.toHaveProperty("description");
    expect(text).not.toContain(ORIGIN.host);
  });
});
