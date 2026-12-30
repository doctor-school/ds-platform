// @vitest-environment jsdom
import type { ReactElement, ReactNode } from "react";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { adaptDoctorEventsFeed, adaptPublicEventListing } from "../adapters";
import type { EventsStorefrontHostConfig } from "../host-config";
import type { EventsFeedCard, EventsFeedPage } from "../model/feed";

/**
 * #1485 — 017 EARS-9: the home's nearest events ARE the events page's feed
 * block (019 EARS-3/EARS-9), capped. The capped block renders the first N
 * cards of the same read in the same form, its one link resolves to the full
 * listing, and a failed capped block's «Повторить» stays capped.
 */
const mocks = vi.hoisted(() => ({
  fetchEventsFeed: vi.fn(),
  fetchMyEvents: vi.fn(),
  fetchSpecialtyChoices: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/headers", () => ({
  headers: async () =>
    new Headers({
      cookie: "__Host-ds_session=s; __Host-ds_specialty=neurology",
      "x-forwarded-for": "10.0.0.1",
    }),
}));
vi.mock("../server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../server")>()),
  fetchEventsFeed: mocks.fetchEventsFeed,
  fetchMyEvents: mocks.fetchMyEvents,
  fetchSpecialtyChoices: mocks.fetchSpecialtyChoices,
}));

import {
  type EventsBlockRetryAction,
  type EventsBlockRetryInput,
  renderEventsBlock,
} from "./events-block-retry";
import { EventsFeed, NearestEventsTitle } from "./events-feed";
import { FeedSection } from "./feed-sections";
import { NearestEventsSection } from "./nearest-events";

const DOCTOR: EventsStorefrontHostConfig = {
  filterSet: "doctor",
  contentSet: {
    feedPath: "/v1/storefront/doctor/events",
    tenseParam: "tense",
    relayCookie: "__Host-ds_specialty",
    livePath: "/v1/storefront/doctor/events/live",
    myEventsPath: "/v1/storefront/doctor/me/events",
    monthPath: "/v1/storefront/doctor/events/month",
    countsPath: "/v1/storefront/doctor/events/month-counts",
    adapt: adaptDoctorEventsFeed,
  },
  headerCopy: { title: "События", subline: "События" },
  routes: {
    listing: "/events",
    eventPage: "/events",
    login: "/login",
    accountEvents: "/account/events",
  },
};

function card(n: number): EventsFeedCard {
  return {
    id: `e-${n}`,
    slug: `e-${n}`,
    startsAt: `2026-10-${10 + n}T16:00:00.000Z`,
    format: "online",
    venueTimeZone: null,
    kindTitle: "Вебинар",
    title: `Разбор ${n}`,
    school: "Школа",
    speakers: [],
    state: "upcoming",
    signUpCount: 4,
    recording: null,
  };
}

const PAGE: EventsFeedPage = {
  facetOptions: {},
  matching: 7,
  cards: [1, 2, 3, 4, 5].map(card),
  today: "2026-10-08",
  horizon: {
    from: "2026-10-08",
    to: "2026-10-22",
    nextCount: 20,
    nextFrom: null,
  },
  remaining: 2,
  nextBatch: 2,
};

const REQUEST = {
  cookie: "",
  userAgent: "",
  acceptLanguage: "",
  forwardedFor: "10.0.0.1",
};
const NONE = Promise.resolve([]);

function hostAction(): EventsBlockRetryAction & ReturnType<typeof vi.fn> {
  const action = vi.fn(
    async (input: EventsBlockRetryInput): Promise<ReactNode> =>
      renderEventsBlock(DOCTOR, action, input),
  );
  return action as never;
}

function shownTitles(): string[] {
  return within(screen.getByTestId("events-feed"))
    .getAllByRole("heading")
    .map((heading) => heading.textContent ?? "")
    .filter((text) => text.startsWith("Разбор"));
}

afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  mocks.fetchMyEvents.mockResolvedValue({ authenticated: false });
  mocks.fetchEventsFeed.mockResolvedValue({ ok: true, value: PAGE });
  mocks.fetchSpecialtyChoices.mockResolvedValue([]);
});

describe("the feed block with a cap (017 EARS-9, #1485)", () => {
  it("017 EARS-9: a capped feed renders the first N cards of the read and one «Все события» link to the full listing", async () => {
    render(
      <>
        {await FeedSection({
          config: DOCTOR,
          query: {},
          feed: Promise.resolve({ ok: true as const, value: PAGE }),
          mine: Promise.resolve({ ok: true as const, value: null }),
          specialties: NONE,
          kinds: NONE,
          request: REQUEST,
          retry: hostAction(),
          limit: 3,
        })}
      </>,
    );
    expect(shownTitles()).toEqual(["Разбор 1", "Разбор 2", "Разбор 3"]);
    const more = screen.getByTestId("events-feed-show-more");
    expect(more).toHaveTextContent("Все события");
    expect(more).toHaveAttribute("href", "/events");
  });

  it("004 EARS-21: a capped block skips the cancelled card and fills its cap from the events that run, while the uncapped feed keeps it in its slot marked «Отменено» (004)", async () => {
    const withCancelled: EventsFeedPage = {
      ...PAGE,
      cards: PAGE.cards.map((c, i) =>
        i === 0 ? { ...c, state: "cancelled" as const } : c,
      ),
    };
    const section = async (limit?: number) =>
      FeedSection({
        config: DOCTOR,
        query: {},
        feed: Promise.resolve({ ok: true as const, value: withCancelled }),
        mine: Promise.resolve({ ok: true as const, value: null }),
        specialties: NONE,
        kinds: NONE,
        request: REQUEST,
        retry: hostAction(),
        ...(limit === undefined ? {} : { limit }),
      });
    const capped = render(<>{await section(3)}</>);
    expect(shownTitles()).toEqual(["Разбор 2", "Разбор 3", "Разбор 4"]);
    expect(screen.queryByText("Отменено")).toBeNull();
    capped.unmount();

    render(<>{await section()}</>);
    expect(shownTitles()[0]).toBe("Разбор 1");
    const feed = screen.getByTestId("events-feed");
    const marked = feed.querySelector("[data-webinar-card][data-cancelled]");
    expect(marked).not.toBeNull();
    expect(within(marked as HTMLElement).getByRole("status")).toHaveTextContent(
      "Отменено",
    );
    expect(
      within(marked as HTMLElement).getByRole("link", { name: "Разбор 1" }),
    ).toHaveAttribute("href", "/events/e-1");
  });

  it("017 EARS-9: without a cap the same read renders every card and the forward «Показать ещё» (019 EARS-3)", async () => {
    render(
      <>
        {await FeedSection({
          config: DOCTOR,
          query: {},
          feed: Promise.resolve({ ok: true as const, value: PAGE }),
          mine: Promise.resolve({ ok: true as const, value: null }),
          specialties: NONE,
          kinds: NONE,
          request: REQUEST,
          retry: hostAction(),
        })}
      </>,
    );
    expect(shownTitles()).toHaveLength(5);
    expect(screen.getByTestId("events-feed-show-more")).not.toHaveTextContent(
      "Все события",
    );
  });

  it("017 EARS-9: a failed capped feed's «Повторить» re-runs the feed read and the recovered block stays capped", async () => {
    const action = hostAction();
    render(
      <>
        {await FeedSection({
          config: DOCTOR,
          query: {},
          feed: Promise.resolve({ ok: false as const }),
          mine: Promise.resolve({ ok: true as const, value: null }),
          specialties: NONE,
          kinds: NONE,
          request: REQUEST,
          retry: action,
          limit: 3,
        })}
      </>,
    );
    const error = screen.getByTestId("events-feed-error");
    await userEvent.click(
      within(error).getByRole("button", { name: "Повторить" }),
    );
    await screen.findByTestId("events-feed");
    expect(action).toHaveBeenCalledWith({
      block: "feed",
      raw: {},
      registeredSlugs: [],
      limit: 3,
    });
    expect(shownTitles()).toHaveLength(3);
    expect(screen.getByTestId("events-feed-show-more")).toHaveTextContent(
      "Все события",
    );
  });
});

/** Each host names its block with its own noun: the doctor home «события», the Academy home «эфиры» (#4411). */
const DOCTOR_HEADING = (
  <h2 data-testid="home-heading">
    <NearestEventsTitle upcoming="Ближайшие события" past="Последние события" />
  </h2>
);
const ACADEMY_HEADING = (
  <h2 data-testid="home-heading">
    <NearestEventsTitle upcoming="Ближайшие эфиры" past="Последние эфиры" />
  </h2>
);

function pastCard(n: number): EventsFeedCard {
  return {
    ...card(n),
    id: `p-${n}`,
    slug: `p-${n}`,
    startsAt: `2026-11-${20 - n}T16:00:00.000Z`,
    state: "past",
    title: `Разбор прошедший ${n}`,
  };
}

const EMPTY: EventsFeedPage = {
  ...PAGE,
  matching: 0,
  cards: [],
  remaining: 0,
  nextBatch: 0,
};
const PAST: EventsFeedPage = {
  ...PAGE,
  matching: 5,
  cards: [1, 2, 3, 4, 5].map(pastCard),
};

/** The home mount rendered as the server streams it: the boundary's block, awaited. */
async function renderHomeBlock(action = hostAction()) {
  const mount = (await EventsFeed({
    config: DOCTOR,
    limit: 3,
    retry: action,
    heading: DOCTOR_HEADING,
  })) as ReactElement<{ fallback: ReactElement; children: ReactElement }>;
  const block = mount.props.children as ReactElement<
    Parameters<typeof NearestEventsSection>[0]
  >;
  expect(block.type).toBe(NearestEventsSection);
  render(<>{await NearestEventsSection(block.props)}</>);
  return mount;
}

function readsByTense(answers: { upcoming: unknown; past?: unknown }): void {
  mocks.fetchEventsFeed.mockImplementation(
    async (_config: unknown, raw: Record<string, unknown>) =>
      raw.tense === "past" ? answers.past : answers.upcoming,
  );
}

describe("EventsFeed — the capped feed block a home mounts (017 EARS-9)", () => {
  it("017 EARS-9: the home reads the upcoming feed with no facet and the relayed request, and renders it capped under its upcoming heading", async () => {
    // The mount is a Suspense boundary over the feed block: jsdom cannot
    // stream an async server child, so the test renders the fallback and the
    // block it suspends on, each as the server would.
    const mount = (await EventsFeed({
      config: DOCTOR,
      limit: 3,
      retry: hostAction(),
      heading: DOCTOR_HEADING,
    })) as ReactElement<{ fallback: ReactElement; children: ReactElement }>;
    expect(mocks.fetchEventsFeed).toHaveBeenCalledWith(
      DOCTOR,
      {},
      {
        cookie: "__Host-ds_session=s; __Host-ds_specialty=neurology",
        userAgent: "",
        acceptLanguage: "",
        forwardedFor: "10.0.0.1",
      },
    );
    render(mount.props.fallback);
    expect(screen.getByTestId("events-feed-skeleton")).toBeInTheDocument();
    expect(screen.getByTestId("home-heading")).toHaveTextContent(
      "Ближайшие события",
    );
    cleanup();
    const block = mount.props.children as ReactElement<
      Parameters<typeof NearestEventsSection>[0]
    >;
    expect(block.type).toBe(NearestEventsSection);
    expect(block.props.limit).toBe(3);
    render(<>{await NearestEventsSection(block.props)}</>);
    expect(shownTitles()).toHaveLength(3);
    expect(screen.getByTestId("home-heading")).toHaveTextContent(
      "Ближайшие события",
    );
    // Upcoming events are there: no past read.
    expect(mocks.fetchEventsFeed).toHaveBeenCalledTimes(1);
  });

  it("017 EARS-9: with nothing upcoming the home shows the latest ended events, newest first and capped, under «Последние события»", async () => {
    readsByTense({
      upcoming: { ok: true, value: EMPTY },
      past: { ok: true, value: PAST },
    });
    await renderHomeBlock();
    expect(mocks.fetchEventsFeed).toHaveBeenLastCalledWith(
      DOCTOR,
      { tense: "past" },
      expect.anything(),
    );
    expect(shownTitles()).toEqual([
      "Разбор прошедший 1",
      "Разбор прошедший 2",
      "Разбор прошедший 3",
    ]);
    expect(screen.getByTestId("home-heading")).toHaveTextContent(
      "Последние события",
    );
    const more = screen.getByTestId("events-feed-show-more");
    expect(more).toHaveTextContent("Все события");
    expect(more).toHaveAttribute("href", "/events");
  });

  it("004 EARS-21: when every upcoming event of the read is cancelled the home falls back to the latest ended events under «Последние события» (017 EARS-9)", async () => {
    readsByTense({
      upcoming: {
        ok: true,
        value: {
          ...PAGE,
          matching: 2,
          cards: [1, 2].map((n) => ({
            ...card(n),
            state: "cancelled" as const,
          })),
          remaining: 0,
          nextBatch: 0,
        },
      },
      past: { ok: true, value: PAST },
    });
    await renderHomeBlock();
    expect(mocks.fetchEventsFeed).toHaveBeenLastCalledWith(
      DOCTOR,
      { tense: "past" },
      expect.anything(),
    );
    expect(shownTitles()).toEqual([
      "Разбор прошедший 1",
      "Разбор прошедший 2",
      "Разбор прошедший 3",
    ]);
    expect(screen.getByTestId("home-heading")).toHaveTextContent(
      "Последние события",
    );
  });

  it("017 EARS-9: with neither upcoming nor ended events the home shows the empty state under its upcoming heading", async () => {
    readsByTense({
      upcoming: { ok: true, value: EMPTY },
      past: { ok: true, value: EMPTY },
    });
    await renderHomeBlock();
    expect(screen.queryByTestId("events-feed-error")).toBeNull();
    expect(screen.getByTestId("events-feed-empty")).toBeInTheDocument();
    expect(screen.queryByText(/Разбор/)).toBeNull();
    expect(screen.getByTestId("home-heading")).toHaveTextContent(
      "Ближайшие события",
    );
  });

  it("017 EARS-9: a failed upcoming read shows the error state with «Повторить» and reads no past events", async () => {
    readsByTense({ upcoming: { ok: false }, past: { ok: true, value: PAST } });
    await renderHomeBlock();
    expect(screen.getByTestId("events-feed-error")).toBeInTheDocument();
    expect(mocks.fetchEventsFeed).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/Разбор прошедший/)).toBeNull();
  });

  it("017 EARS-9: a failed past read shows the error state, not the empty one", async () => {
    readsByTense({ upcoming: { ok: true, value: EMPTY }, past: { ok: false } });
    await renderHomeBlock();
    expect(screen.getByTestId("events-feed-error")).toBeInTheDocument();
  });

  it("017 EARS-9: «Повторить» re-runs the nearest reads; a block recovered into ended events renames the heading «Последние события» and stays capped", async () => {
    readsByTense({ upcoming: { ok: false } });
    const action = hostAction();
    await renderHomeBlock(action);
    expect(screen.getByTestId("home-heading")).toHaveTextContent(
      "Ближайшие события",
    );
    readsByTense({
      upcoming: { ok: true, value: EMPTY },
      past: { ok: true, value: PAST },
    });
    await userEvent.click(
      within(screen.getByTestId("events-feed-error")).getByRole("button", {
        name: "Повторить",
      }),
    );
    await screen.findByTestId("events-feed");
    expect(action).toHaveBeenCalledWith({
      block: "feed",
      raw: {},
      registeredSlugs: [],
      limit: 3,
      nearest: true,
    });
    expect(shownTitles()).toHaveLength(3);
    expect(await screen.findByText("Последние события")).toBeInTheDocument();
  });
});

describe("EventsFeed on a school page (023 EARS-15, #4022)", () => {
  const CLUBS = ["00000000-0000-4000-a000-000000000001"];
  /** What the read was filtered by, call by call. */
  const filters = () => mocks.fetchEventsFeed.mock.calls.map((c) => [c[1], c[4]]);
  async function renderSchoolBlock(clubs: string[], retry = hostAction()) {
    const mount = (await EventsFeed({
      config: DOCTOR,
      limit: 4,
      retry,
      clubs,
      heading: <h2>Вебинары-разборы</h2>,
    })) as ReactElement<{ children: ReactElement }>;
    const block = mount.props.children as ReactElement<
      Parameters<typeof NearestEventsSection>[0]
    >;
    render(<>{await NearestEventsSection(block.props)}</>);
    return retry;
  }

  it("023 EARS-15: the ended events in place of absent upcoming ones are read under the same club filter", async () => {
    readsByTense({
      upcoming: { ok: true, value: EMPTY },
      past: { ok: true, value: PAST },
    });
    await renderSchoolBlock(CLUBS);
    expect(filters()).toEqual([
      [{}, CLUBS],
      [{ tense: "past" }, CLUBS],
    ]);
    expect(shownTitles()).toHaveLength(4);
    expect(screen.getByRole("heading", { name: "Вебинары-разборы" })).toBeInTheDocument();
  });

  it("023 EARS-15: a school without clubs reads with an empty list, never with no filter, and shows the empty state", async () => {
    readsByTense({
      upcoming: { ok: true, value: EMPTY },
      past: { ok: true, value: EMPTY },
    });
    await renderSchoolBlock([]);
    expect(filters()).toEqual([
      [{}, []],
      [{ tense: "past" }, []],
    ]);
    expect(screen.getByTestId("events-feed-empty")).toBeInTheDocument();
  });

  it.each([[CLUBS], [[]]])(
    "023 EARS-15: «Повторить» keeps the filter %j and the cap",
    async (clubs) => {
      readsByTense({ upcoming: { ok: false } });
      const action = await renderSchoolBlock(clubs);
      readsByTense({
        upcoming: { ok: true, value: EMPTY },
        past: { ok: true, value: PAST },
      });
      mocks.fetchEventsFeed.mockClear();
      await userEvent.click(screen.getByRole("button", { name: "Повторить" }));
      await screen.findByTestId("events-feed");
      expect(action).toHaveBeenCalledWith(
        expect.objectContaining({ limit: 4, nearest: true, clubs }),
      );
      expect(filters()).toEqual([
        [{}, clubs],
        [{ tense: "past" }, clubs],
      ]);
      expect(shownTitles()).toHaveLength(4);
    },
  );
});

const ACADEMY: EventsStorefrontHostConfig = {
  filterSet: "academy",
  contentSet: {
    feedPath: "/v1/public/events",
    tenseParam: "timeframe",
    livePath: "/v1/public/events/live",
    myEventsPath: "/v1/me/events",
    monthPath: "/v1/public/events",
    countsPath: "/v1/public/events/month-counts",
    adapt: adaptPublicEventListing,
  },
  headerCopy: { title: "Расписание эфиров", subline: "Эфиры" },
  copy: { eventNoun: { one: "эфир", few: "эфира", many: "эфиров" } },
  routes: {
    listing: "/webinars",
    eventPage: "/webinars",
    login: "/login",
    accountEvents: "/account/events",
  },
};

describe("EventsFeed on the Academy home (029 EARS-7, #4411)", () => {
  it("029 EARS-7: with no upcoming эфир the Academy home shows the latest three ended эфиры, newest first, under «Последние эфиры» with «Все события» to /webinars", async () => {
    readsByTense({
      upcoming: { ok: true, value: EMPTY },
      past: { ok: true, value: PAST },
    });
    const mount = (await EventsFeed({
      config: ACADEMY,
      limit: 3,
      retry: hostAction(),
      heading: ACADEMY_HEADING,
    })) as ReactElement<{ children: ReactElement }>;
    const block = mount.props.children as ReactElement<
      Parameters<typeof NearestEventsSection>[0]
    >;
    render(<>{await NearestEventsSection(block.props)}</>);
    expect(mocks.fetchEventsFeed).toHaveBeenLastCalledWith(
      ACADEMY,
      { tense: "past" },
      expect.anything(),
    );
    expect(shownTitles()).toEqual([
      "Разбор прошедший 1",
      "Разбор прошедший 2",
      "Разбор прошедший 3",
    ]);
    expect(screen.getByTestId("home-heading")).toHaveTextContent(
      "Последние эфиры",
    );
    expect(screen.getByTestId("events-feed-show-more")).toHaveAttribute(
      "href",
      "/webinars",
    );
  });
});
