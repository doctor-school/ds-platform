import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  OrganisationEventCounts,
  PublicOrganisationListItem,
} from "@ds/schemas";

/**
 * 032 V-13, V-20 (portal half, #5007) — the partners catalogue under its
 * settings: what the page reads for a guest and for a signed-in visitor, what
 * stands around the list in each of its states, and the metadata. The list's own
 * behaviour is proved in `@ds/listing`.
 */
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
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

const { default: PartnersPage, generateMetadata } = await import("./page");
const { default: PartnersLoading } = await import("./loading");

const LEAD =
  "Компании, клиники и образовательные организации, с которыми работает Doctor.School.";
const partner = (
  n: number,
  projectCount: number,
): PublicOrganisationListItem => ({
  slug: `partner-${n}`,
  title: `Партнёр ${n}`,
  logoUrl: null,
  roles: ["Инвестор"],
  description: null,
  projectCount,
});
const LIST = "/v1/public/organisations";
const COUNTS = "/v1/organisations/event-counts";
const SESSION = "/v1/auth/session";
const answer = (over: object = {}) => ({
  data: [partner(1, 3), partner(2, 0)],
  total: 62,
  listTotal: 62,
  facets: { role: [{ value: "investor", label: "Инвестор", count: 40 }] },
  ...over,
});

let answers: Record<string, [status: number, body?: unknown]>;
let asked: { url: URL; init: RequestInit | undefined }[];
const paths = () => asked.map(({ url }) => url.pathname);
beforeEach(() => {
  cookie = "";
  asked = [];
  answers = {
    [LIST]: [200, answer()],
    [COUNTS]: [
      200,
      {
        counts: [
          { slug: "partner-1", eventCount: 2 },
          { slug: "partner-40", eventCount: 7 },
        ],
      } satisfies OrganisationEventCounts,
    ],
    [SESSION]: [
      200,
      {
        sub: "00000000-0000-4000-8000-000000000009",
        roles: ["doctor_guest"],
        mfa: false,
      },
    ],
  };
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    asked.push({ url, init });
    const [status, body] = answers[url.pathname] ?? [404];
    return new Response(JSON.stringify(body ?? {}), { status });
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const open = async (query: Record<string, string | string[]> = {}) =>
  render(await PartnersPage({ searchParams: Promise.resolve(query) }));
const signIn = () => {
  cookie = "__Host-ds_session=sid";
};
const card = (n: number, counts = "") =>
  screen.getByRole("link", {
    name: `Партнёр ${n} Инвестор${counts ? ` ${counts}` : ""}`,
  });
const invite = () => screen.queryByText("Здесь может быть ваша организация");
const markup = (container: HTMLElement) =>
  container.innerHTML.replace(/_r_[0-9a-z]+_/g, "");

describe("032 the partners catalogue", () => {
  it("032 EARS-21, EARS-22: when the catalogue opens, system shall show the lead without a number, the count line and cards that each open a partner's page", async () => {
    await open();
    const title = screen.getByRole("heading", {
      level: 1,
      name: "С кем мы работаем",
    });
    const header = title.closest(".bg-hero")!;
    expect(header).toHaveTextContent(LEAD);
    expect(header.textContent).not.toMatch(/\d/);
    expect(screen.getByTestId("list-count")).toHaveTextContent(
      "Всего: 62 партнёра · показаны первые 2",
    );
    expect(card(1, "3 проекта")).toHaveAttribute("href", "/partners/partner-1");
    expect(card(1, "3 проекта")).toHaveTextContent(/3 проекта$/);
    expect(card(2)).toHaveTextContent(/^П2Партнёр 2 Инвестор$/);
    expect(asked[0]!.url.search).toBe("?limit=24");
  });

  it("032 EARS-22: when the list is searched and filtered, system shall read it so", async () => {
    answers[LIST] = [200, answer({ total: 3 })];
    await open({ q: "мед", role: ["investor"], count: "48" });
    const { searchParams } = asked.find(
      ({ url }) => url.pathname === LIST,
    )!.url;
    expect(searchParams.get("q")).toBe("мед");
    expect(searchParams.getAll("role")).toEqual(["investor"]);
    expect(searchParams.get("limit")).toBe("48");
    expect(screen.getByTestId("list-count")).toHaveTextContent(
      "Найдено: 3 партнёра",
    );
    const bar = within(screen.getByTestId("list-bar"));
    expect(bar.getByLabelText("Название")).toHaveAttribute(
      "placeholder",
      "Поиск по названию",
    );
    expect(bar.getByRole("combobox", { name: "Роль" })).toBeTruthy();
  });

  it("032 EARS-29: a guest causes the public read alone and is told nothing about events", async () => {
    const { container } = await open();
    expect(paths()).toEqual([LIST]);
    expect(container.innerHTML).not.toMatch(
      /мероприят|eventCount|event-counts|войд/i,
    );
  });

  it("032 EARS-32: a signed-in visitor sees the number of events beside the projects, unless it is zero, from one private read", async () => {
    signIn();
    await open({ count: "48", q: "партнёр" });
    expect(card(1, "3 проекта · 2 мероприятия")).toHaveTextContent(
      /3 проекта · 2 мероприятия$/,
    );
    expect(card(2)).not.toHaveTextContent(/мероприят/);
    const reads = asked.filter(({ url }) => url.pathname === COUNTS);
    expect(reads).toHaveLength(1);
    expect(reads[0]!.init).toMatchObject({
      cache: "no-store",
      headers: { cookie: expect.stringContaining("sid") as unknown },
    });
  });

  for (const [what, refuse] of [
    ["has ended", { [SESSION]: [401] }],
    ["cannot be confirmed", { [SESSION]: [500] }],
    ["is refused by the event numbers", { [COUNTS]: [401] }],
    ["lacks the role", { [COUNTS]: [403] }],
  ] as [string, Record<string, [number]>][]) {
    it(`032 EARS-29: a session that ${what} gets exactly the catalogue of a guest`, async () => {
      const guest = markup((await open()).container);
      cleanup();
      signIn();
      Object.assign(answers, refuse);
      expect(markup((await open()).container)).toBe(guest);
    });
  }

  it("032 EARS-32: when the event numbers cannot be read, the catalogue works without them", async () => {
    signIn();
    for (const broken of [[500], [200, { counts: "many" }]] as [
      number,
      unknown?,
    ][]) {
      answers[COUNTS] = broken;
      await open();
      expect(card(1, "3 проекта")).toHaveTextContent(/3 проекта$/);
      expect(screen.queryByRole("alert")).toBeNull();
      expect(invite()).toBeTruthy();
      cleanup();
    }
  });

  it("032 EARS-23: when nothing matches, system shall say what was looked for and keep the way to /investors", async () => {
    answers[LIST] = [200, answer({ data: [], total: 0 })];
    for (const [query, title, hint] of [
      [
        { q: "Фармкомм" },
        "Партнёра «Фармкомм» в каталоге нет",
        "Проверьте написание или введите только часть названия.",
      ],
      [
        { role: "investor" },
        "Партнёров с такой ролью нет",
        "Уберите часть фильтров — возможно, у организации другая роль.",
      ],
      [
        { q: "Фармкомм", role: "investor" },
        "Никого не нашли",
        "Уберите часть фильтров — возможно, у организации другая роль.",
      ],
    ] as [Record<string, string>, string, string][]) {
      await open(query);
      expect(screen.getByText(title)).toBeTruthy();
      expect(screen.getByText(hint)).toBeTruthy();
      expect(invite()).toBeTruthy();
      expect(
        screen.getByRole("link", { name: "Стать инвестором" }),
      ).toHaveAttribute("href", "/investors");
      cleanup();
    }
  });

  it("032 EARS-23: when the list cannot be read, system shall say so and keep the plate", async () => {
    answers[LIST] = [500];
    await open();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Не удалось загрузить партнёров",
    );
    expect(screen.getByRole("button", { name: "Повторить" })).toBeTruthy();
    expect(invite()).toBeTruthy();
  });

  it("032 EARS-23: when there is no public organisation, system shall show one invitation in place of the list, the search and the plate", async () => {
    answers[LIST] = [
      200,
      answer({ data: [], total: 0, listTotal: 0, facets: { role: [] } }),
    ];
    await open();
    expect(screen.getByText("Здесь появятся партнёры Академии")).toBeTruthy();
    expect(
      screen.getAllByRole("link", { name: "Стать инвестором" }),
    ).toHaveLength(1);
    expect(invite()).toBeNull();
    expect(screen.queryByTestId("list-bar")).toBeNull();
  });

  it("032 EARS-23: while the first load lasts, system shall draw the header and card shapes without the plate", () => {
    render(<PartnersLoading />);
    expect(screen.getByText(LEAD)).toBeTruthy();
    expect(
      screen.getByRole("status", { name: "Загружаем партнёров" }),
    ).toBeTruthy();
    expect(invite()).toBeNull();
  });

  it("032 EARS-20: when the catalogue is served, system shall give a guest and a signed-in visitor the same title, description, address and Open Graph data", async () => {
    const url = "https://academy.example/partners";
    const about = { title: "Партнёры", description: LEAD };
    const expected = {
      ...about,
      alternates: { canonical: url },
      openGraph: { type: "website", url, ...about },
    };
    expect(await generateMetadata()).toEqual(expected);
    signIn();
    expect(await generateMetadata()).toEqual(expected);
  });
});
