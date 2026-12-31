import { fireEvent, render, screen, within } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EventPageView, ParticipationCta } from "@ds/schemas";

import type { EventPageHostConfig } from "../host-config";

const {
  fetchPublicEventPage,
  fetchParticipationCta,
  fetchEventRegistrationState,
  fetchEventPlayback,
  headers,
  refresh,
  viewerZone,
} = vi.hoisted(() => ({
  fetchPublicEventPage: vi.fn(),
  fetchParticipationCta: vi.fn(),
  fetchEventRegistrationState: vi.fn(),
  fetchEventPlayback: vi.fn(),
  headers: vi.fn(),
  refresh: vi.fn(),
  viewerZone: { current: "Europe/Moscow" },
}));

vi.mock("@ds/events-storefront/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@ds/events-storefront/server")>()),
  fetchPublicEventPage,
  fetchParticipationCta,
  fetchEventRegistrationState,
}));
vi.mock("@ds/events-storefront/ui", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@ds/events-storefront/ui")>()),
  useViewerZone: () => viewerZone.current,
}));
vi.mock("../server/event-playback", () => ({ fetchEventPlayback }));
vi.mock("next/headers", () => ({ headers }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  useRouter: () => ({ refresh }),
}));

const { EventPage } = await import("./event-page");
const { EventPageError } = await import("./event-page-error");
const { EventPageSkeleton } = await import("./event-page-skeleton");
const { ViewerZoneTime } = await import("./viewer-zone-time");

/** The two hosts' values, restated (a package cannot import an app module). */
const HOSTS = {
  academy: {
    contentSet: { pagePath: "/v1/public/events" },
    routes: {
      listing: "/webinars",
      eventPage: "/webinars",
      login: "/login",
      register: "/register",
    },
    copy: { breadcrumb: "Эфиры" },
    partnerPages: true,
  },
  doctor: {
    contentSet: {
      pagePath: "/v1/storefront/doctor/events",
      relayCookie: "__Host-ds_specialty",
    },
    routes: {
      listing: "/events",
      eventPage: "/events",
      login: "/login",
      register: "/register",
    },
    copy: { breadcrumb: "События" },
    partnerPages: false,
  },
} satisfies Record<string, EventPageHostConfig>;

const ENDED: EventPageView = {
  id: "11111111-1111-4111-8111-111111111111",
  slug: "prp-gonartroz",
  title: "PRP при гонартрозе",
  school: "Школа ортобиологии",
  startsAt: "2026-08-28T16:00:00.000Z",
  durationMin: 90,
  nmo: false,
  pulCost: 0,
  description: "Разбор клинического случая.",
  speakers: [],
  specialties: [],
  state: "ended",
  recording: {
    state: "montage",
    primaryKind: "edited",
    secondaryKind: null,
    posterUrl: null,
    expectedBy: null,
    durationSec: 5400,
  },
  format: "online",
  venueCity: null,
  venueTimeZone: null,
  seatsLeft: null,
  signUps: null,
  viewers: null,
  cancellation: null,
  links: { speakerPages: [] },
};

const UNAVAILABLE: ParticipationCta = {
  action: "unavailable",
  label: "Участие недоступно",
  href: null,
  reason: null,
  presenceCount: null,
};

const GUEST = new Headers({ "user-agent": "vitest" });
const SIGNED_IN = new Headers({
  cookie: "__Host-ds_session=abc",
  "user-agent": "vitest",
});

const LOGO = "https://storage.example/logo.svg?X-Amz-Signature=1";

/** The api behind the page's own signed-in partners read (#4985). */
const partnersApi = vi.fn<typeof fetch>();
vi.stubGlobal("fetch", partnersApi);

const renderPage = async (config: EventPageHostConfig) =>
  renderToStaticMarkup(
    await EventPage({
      config,
      params: Promise.resolve({ slug: ENDED.slug }),
      searchParams: Promise.resolve({}),
    }),
  );

// A date of 2026 is one of the current year whatever year the suite runs in
// (#5214): only the clock is fixed, the timers stay real.
beforeEach(() => {
  vi.useFakeTimers({
    toFake: ["Date"],
    now: new Date("2026-08-23T09:00:00.000Z"),
  });
});
afterEach(() => vi.useRealTimers());

beforeEach(() => {
  vi.clearAllMocks();
  viewerZone.current = "Europe/Moscow";
  document.body.replaceChildren();
  fetchPublicEventPage.mockResolvedValue(ENDED);
  fetchParticipationCta.mockResolvedValue(UNAVAILABLE);
  fetchEventRegistrationState.mockResolvedValue(null);
  headers.mockResolvedValue(GUEST);
  partnersApi.mockReset();
});

describe.each(Object.entries(HOSTS))(
  "wave-3 PR 3.2 convergences on the %s mount",
  (_host, config) => {
    it("020 EARS-17 (#4985): a guest's HTML carries no «Партнёры» block, no mark and no partner name, and the partners read is never issued", async () => {
      // The api would name them: only the skipped read keeps the guest without.
      partnersApi.mockResolvedValue(
        Response.json({
          partners: [
            { label: "Партнёр А", slug: "partner-a", logoUrl: LOGO },
            { label: "Партнёр Б", slug: null, logoUrl: null },
          ],
        }),
      );
      const html = await renderPage(config);
      expect(html).toContain(ENDED.title);
      expect(html).not.toContain('data-testid="event-partners"');
      expect(html).not.toContain("Партнёрский материал");
      expect(html).not.toMatch(/Партнёр [АБВГ]/u);
      expect(html).not.toMatch(/\/partners|partner-a/u);
      expect(partnersApi).not.toHaveBeenCalled();
    });

    it("020 EARS-17 (#4985): a failed, refused or empty partners read leaves the signed-in page whole and without the block", async () => {
      headers.mockResolvedValue(SIGNED_IN);
      for (const answer of [
        () => Promise.reject(new TypeError("fetch failed")),
        () => Promise.resolve(new Response("{}", { status: 401 })),
        () => Promise.resolve(new Response("oops", { status: 200 })),
        () => Promise.resolve(Response.json({ partners: [] })),
      ]) {
        partnersApi.mockImplementationOnce(answer);
        const html = await renderPage(config);
        expect(html).toContain(ENDED.title);
        expect(html).not.toContain('data-testid="event-partners"');
        expect(html).not.toMatch(/Партнёр [АБВГ]/u);
      }
      expect(partnersApi).toHaveBeenCalledTimes(4);
    });

    it.each([
      ["never answers", () => new Promise<Response>(() => undefined)],
      [
        "answers 200 and then never finishes the body",
        () => Promise.resolve(new Response(new ReadableStream())),
      ],
    ])(
      "020 EARS-17 (#4985): a partners read that %s costs the signed-in page the block after 10 s, never the page",
      async (_case, answer) => {
        headers.mockResolvedValue(SIGNED_IN);
        // As the real `fetch`: an abort ends the call and a body still arriving.
        partnersApi.mockImplementationOnce(async (_url, init) => {
          const aborted = new Promise<never>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () =>
              reject(init.signal?.reason as Error),
            );
          });
          aborted.catch(() => undefined);
          const res = await Promise.race([answer(), aborted]);
          const json = res.json.bind(res);
          res.json = () => Promise.race([json(), aborted]);
          return res;
        });
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        try {
          let html: string | undefined;
          const page = renderPage(config).then((out) => (html = out));
          await vi.advanceTimersByTimeAsync(9_999);
          expect(html).toBeUndefined();
          await vi.advanceTimersByTimeAsync(1);
          expect(html).toBeDefined();
          await page;
          expect(html).toContain(ENDED.title);
          expect(html).not.toContain('data-testid="event-partners"');
        } finally {
          vi.useRealTimers();
        }
      },
    );

    it("EARS-17: a signed-in user gets the «Партнёры» block with the mark and the partners of the signed-in read, last in the main column, and nothing about who pays (EARS-19)", async () => {
      headers.mockResolvedValue(SIGNED_IN);
      partnersApi.mockResolvedValue(
        Response.json({
          partners: [
            { label: "Партнёр В", slug: null, logoUrl: LOGO },
            { label: "Партнёр Г", slug: null, logoUrl: null },
          ],
        }),
      );
      document.body.innerHTML = await renderPage(config);
      const [url, init] = partnersApi.mock.calls[0]!;
      expect(String(url)).toMatch(/\/v1\/events\/prp-gonartroz\/partners$/u);
      expect(init?.cache).toBe("no-store");
      expect(new Headers(init?.headers).get("cookie")).toBe(
        "__Host-ds_session=abc",
      );
      const block = screen.getByRole("region", { name: "Партнёры" });
      expect(block).toBe(
        screen.getByTestId("event-page-open-part").lastElementChild,
      );
      expect(block).toHaveTextContent("Партнёрский материал");
      expect(within(block).getAllByRole("listitem")).toHaveLength(2);
      expect(
        within(block).getByRole("img", { name: "Партнёр В" }),
      ).toHaveAttribute("src", LOGO);
      expect(within(block).getByText("Партнёр Г")).toBeInTheDocument();
      expect(document.body.innerHTML).not.toMatch(
        /оплачивает|финансир|Спонсор/u,
      );
    });

    it("EARS-17: one partner is headed «Партнёр»", async () => {
      headers.mockResolvedValue(SIGNED_IN);
      partnersApi.mockResolvedValue(
        Response.json({
          partners: [{ label: "Партнёр В", slug: null, logoUrl: null }],
        }),
      );
      document.body.innerHTML = await renderPage(config);
      expect(
        screen.getByRole("heading", { level: 2, name: "Партнёр" }),
      ).toBeInTheDocument();
    });

    it("020 EARS-10: the guest gate's sub-line reads «Вход — по почте, две минуты.» on both hosts and carries no «бесплатн» (gate row 44, H3)", async () => {
      // The gate is asserted as its own subtree.
      document.body.innerHTML = await renderPage(config);
      const gate = screen.getByTestId("recording-gate");
      expect(gate).toHaveTextContent("Вход — по почте, две минуты.");
      expect(gate.textContent).not.toMatch(/бесплатн/iu);
    });

    it("020 EARS-2: the server renders the hero time in МСК on both hosts (gate row 30, D9, Amendment 2026-10-02)", async () => {
      const html = await renderPage(config);
      expect(html).toContain("28 августа, 19:00 (МСК) · 90 минут");
    });
  },
);

describe("032 EARS-34 (#5009), 020 EARS-17 (#4310): where a partner's tile leads", () => {
  /** The links of the block as a signed-in visitor of `config` gets them. */
  const linksOf = async (config: EventPageHostConfig) => {
    headers.mockResolvedValue(SIGNED_IN);
    partnersApi.mockResolvedValue(
      Response.json({
        partners: [
          { label: "Партнёр В", slug: "partner-v", logoUrl: LOGO },
          { label: "Партнёр Г", slug: null, logoUrl: LOGO },
          { label: "Партнёр Д", slug: "partner-d", logoUrl: null },
        ],
      }),
    );
    document.body.innerHTML = await renderPage(config);
    const block = within(screen.getByTestId("event-partners"));
    // The partners and their order are the same everywhere.
    expect(
      block
        .getAllByRole("listitem")
        .map((li) => li.querySelector("img")?.alt ?? li.textContent),
    ).toEqual(["Партнёр В", "Партнёр Г", "Партнёр Д"]);
    return block.queryAllByRole("link");
  };

  it("EARS-17: on the Academy the tile of a partner with a page is a link to it, named by the partner, and any other tile is not (032 EARS-34)", async () => {
    const links = await linksOf(HOSTS.academy);
    expect(links.map((a) => a.getAttribute("href"))).toEqual([
      "/partners/partner-v",
      "/partners/partner-d",
    ]);
    expect(links[0]).toHaveAccessibleName("Партнёр В");
    expect(links[1]).toHaveAccessibleName("Партнёр Д");
  });

  it("EARS-17: on doctor.school no tile is a link and the HTML holds no partner address (032 EARS-34)", async () => {
    expect(await linksOf(HOSTS.doctor)).toEqual([]);
    expect(document.body.innerHTML).not.toMatch(/\/partners\/|partner-[vd]/u);
  });
});

describe("020 Amendment 2026-10-02 (gate row 30, D9): the client island re-formats the time", () => {
  it("EARS-2: an online event's hero time reads in the viewer's zone with its label; an in-person event without a city stays МСК (gate row 30, D9)", () => {
    viewerZone.current = "Asia/Yekaterinburg";
    const { rerender } = render(
      <ViewerZoneTime moment={ENDED} part="dateLine" now={new Date()} />,
    );
    expect(
      screen.getByText("28 августа, 21:00 (МСК+2) · 90 минут"),
    ).toBeInTheDocument();
    rerender(
      <ViewerZoneTime
        moment={{ ...ENDED, format: "hybrid" }}
        part="weekdayLabel"
        now={new Date()}
      />,
    );
    expect(screen.getByText("пятница · МСК+2")).toBeInTheDocument();
    rerender(
      <ViewerZoneTime
        moment={{ ...ENDED, format: "offline" }}
        part="dateLine"
        now={new Date()}
      />,
    );
    expect(
      screen.getByText("28 августа, 19:00 (МСК) · 90 минут"),
    ).toBeInTheDocument();
  });
});

describe("020 EARS-19 (gate rows 28–29, D8): the segment's error and loading states", () => {
  it("EARS-19: a failing read renders the canvas error with «Повторить», and the retry re-renders the segment (gate row 28, D8)", () => {
    const reset = vi.fn();
    render(<EventPageError reset={reset} />);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Не получилось загрузить событие",
    );
    // One text true for every read failure (timeout, 5xx, network), the feed's
    // error body — owner + lead 2026-10-19; the canvas text was a timeout placeholder.
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Сервер не ответил. Проверьте соединение и попробуйте снова.",
    );
    // Canvas `pageState: ошибка`: the card sits under the poster band.
    expect(screen.getByTestId("event-page-state-frame")).toContainElement(
      screen.getByRole("alert"),
    );
    fireEvent.click(screen.getByRole("button", { name: "Повторить" }));
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it("EARS-19: the route segment's loading state is the canvas skeleton (gate row 29, D8)", () => {
    render(<EventPageSkeleton />);
    const region = screen.getByRole("status");
    expect(region).toHaveAttribute("aria-busy", "true");
    expect(region).toHaveTextContent("Загружаем событие");
    expect(
      region.querySelectorAll('[aria-hidden="true"]').length,
    ).toBeGreaterThanOrEqual(8);
  });
});

describe.each(Object.entries(HOSTS))(
  "020 EARS-18 (gate §3.6, #1775 clause 4): no event-page link targets an admin host — %s mount",
  (_host, config) => {
    /** The public origins the read itself carries (program PDF, community). */
    const PUBLIC = [
      "https://storage.doctor.school/programs/prp.pdf",
      "https://t.me/doctorschool",
    ];
    const LINKED: EventPageView = {
      ...ENDED,
      state: "published",
      programPdfUrl: PUBLIC[0],
      links: {
        school: { label: "Школа ортобиологии", href: "/schools/ortho" },
        speakerPages: [],
        communityHref: PUBLIC[1],
      },
    };
    const REGISTER: ParticipationCta = {
      action: "register",
      label: "Записаться",
      href: `${config.routes.eventPage}/${ENDED.slug}`,
      reason: null,
      presenceCount: null,
    };

    it.each([
      ["ended, guest", ENDED, UNAVAILABLE],
      ["upcoming with every link, guest", LINKED, REGISTER],
    ] as const)(
      "EARS-18: %s — every href is same-host or a public origin of the read, never an admin host",
      async (_state, view, cta) => {
        fetchPublicEventPage.mockResolvedValue(view);
        fetchParticipationCta.mockResolvedValue(cta);
        const html = await renderPage(config);
        const hrefs = [...html.matchAll(/href="([^"]*)"/g)].map((m) =>
          m[1]!.replace(/&amp;/g, "&"),
        );
        expect(hrefs.length).toBeGreaterThan(0);
        for (const href of hrefs) {
          const url = new URL(href, "https://host.invalid");
          expect(url.hostname, href).not.toMatch(/(^|\.)admin\./u);
          expect(url.pathname, href).not.toMatch(/^\/admin(\/|$)/u);
          if (url.origin !== "https://host.invalid") {
            expect(PUBLIC, href).toContain(href);
          }
        }
      },
    );
  },
);
