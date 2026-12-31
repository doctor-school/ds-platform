import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { EventPageView } from "@ds/schemas";

import type { EventPageHostConfig } from "../host-config";

// 020 EARS-30 (#4436) — the cancelled page, as the shared core renders it on
// either host: the notice in place of the participation area, the public text,
// the replacement link on the SAME host, and no participation policy at all.
const reads = vi.hoisted(() => ({
  fetchPublicEventPage: vi.fn(),
  fetchParticipationCta: vi.fn(),
  fetchEventRegistrationState: vi.fn(),
}));
const playback = vi.hoisted(() => ({ fetchEventPlayback: vi.fn() }));
const viewerZone = vi.hoisted(() => ({ current: "Europe/Moscow" }));

vi.mock("@ds/events-storefront/server", () => reads);
vi.mock("@ds/events-storefront/ui", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@ds/events-storefront/ui")>()),
  useViewerZone: () => viewerZone.current,
}));
vi.mock("../server/event-playback", () => playback);
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

const { EventPage } = await import("./event-page");

const DOCTOR = {
  contentSet: { pagePath: "/v1/storefront/doctor/events" },
  routes: {
    listing: "/events",
    eventPage: "/events",
    login: "/login",
    register: "/register",
  },
  copy: { breadcrumb: "События" },
  partnerPages: false,
} satisfies EventPageHostConfig;

const ACADEMY = {
  contentSet: { pagePath: "/v1/events" },
  routes: {
    listing: "/webinars",
    eventPage: "/webinars",
    login: "/login",
    register: "/register",
  },
  copy: { breadcrumb: "Вебинары" },
  partnerPages: true,
} satisfies EventPageHostConfig;

const CANCELLED: EventPageView = {
  id: "11111111-1111-4111-8111-111111111111",
  slug: "prp-2026",
  title: "PRP при гонартрозе",
  school: "Школа ортобиологии",
  startsAt: "2026-08-28T16:00:00.000Z",
  durationMin: 90,
  nmo: true,
  pulCost: 50,
  description: "Разбор клинических случаев.",
  speakers: [],
  specialties: [],
  venueCity: null,
  venueTimeZone: null,
  state: "cancelled",
  recording: {
    state: "preparing",
    primaryKind: null,
    secondaryKind: null,
    posterUrl: null,
    expectedBy: null,
    durationSec: null,
  },
  format: "hybrid",
  seatsLeft: 12,
  signUps: { total: 37, sameSpecialty: 33, adjacentSpecialties: 4 },
  viewers: null,
  cancellation: {
    publicText: "Лектор заболел. Эфир проведём в другой день.",
    replacement: {
      slug: "prp-2026-10",
      title: "PRP при гонартрозе — новая дата",
      startsAt: "2026-10-02T16:00:00.000Z",
      format: "online",
      venueTimeZone: null,
    },
  },
  links: { speakerPages: [] },
};

async function mount(config: EventPageHostConfig, view: EventPageView) {
  reads.fetchPublicEventPage.mockResolvedValue(view);
  render(
    await EventPage({
      config,
      params: Promise.resolve({ slug: view.slug }),
      searchParams: Promise.resolve({}),
    }),
  );
}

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
  cleanup();
});

describe("020 EARS-30 EventPage — the cancelled state", () => {
  it("EARS-30: when a visitor opens a cancelled event, the page shows the notice and the public text in place of the participation area", async () => {
    await mount(DOCTOR, CANCELLED);

    const card = screen.getByTestId("event-cancelled-card");
    expect(card).toHaveTextContent("Событие отменено");
    expect(card).toHaveTextContent(
      "Оно не состоится 28 августа в 19:00 МСК. Всем, кто записался, мы отправили письмо.",
    );
    expect(within(card).getByTestId("event-cancelled-text")).toHaveTextContent(
      "Сообщение организаторов" +
        "Лектор заболел. Эфир проведём в другой день.",
    );
    // The struck start, marked «Отменено».
    expect(within(card).getByTestId("event-cancelled-time")).toHaveTextContent(
      "19:00",
    );
    // The decision set stays readable.
    expect(
      screen.getByRole("heading", { level: 1, name: CANCELLED.title }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("event-about")).toBeInTheDocument();
  });

  it("EARS-30: the cancelled page resolves no participation policy — no CTA, no «Вы записаны», no social proof, no format block, no recording read", async () => {
    // A registered doctor's session must change nothing on the page.
    reads.fetchEventRegistrationState.mockResolvedValue({ registered: true });
    await mount(DOCTOR, CANCELLED);

    expect(reads.fetchParticipationCta).not.toHaveBeenCalled();
    expect(reads.fetchEventRegistrationState).not.toHaveBeenCalled();
    expect(playback.fetchEventPlayback).not.toHaveBeenCalled();
    expect(screen.queryByTestId("event-signup-card")).toBeNull();
    expect(screen.queryByTestId("event-signup-proof")).toBeNull();
    expect(screen.queryByTestId("event-format-block")).toBeNull();
    const body = document.body.textContent ?? "";
    expect(body).not.toMatch(
      /Участвовать|Вы записаны|Уже записал|Pul|календар/u,
    );
  });

  it("EARS-30: the replacement link stays on the host the visitor is on and carries the replacement's title and start", async () => {
    await mount(ACADEMY, CANCELLED);
    const link = screen.getByTestId("event-cancelled-replacement");
    expect(link).toHaveAttribute("href", "/webinars/prp-2026-10");
    expect(link).toHaveTextContent("Перенесено");
    expect(link).toHaveTextContent("PRP при гонартрозе — новая дата");
    expect(link).toHaveTextContent("2 октября, пятница, 19:00 МСК");

    cleanup();
    await mount(DOCTOR, CANCELLED);
    expect(screen.getByTestId("event-cancelled-replacement")).toHaveAttribute(
      "href",
      "/events/prp-2026-10",
    );
  });

  it("EARS-30: with no public text and no public replacement, the notice stands alone", async () => {
    await mount(ACADEMY, {
      ...CANCELLED,
      cancellation: { publicText: null, replacement: null },
    });
    expect(screen.getByTestId("event-cancelled-card")).toHaveTextContent(
      "Событие отменено",
    );
    expect(screen.queryByTestId("event-cancelled-text")).toBeNull();
    expect(screen.queryByTestId("event-cancelled-replacement")).toBeNull();
  });

  // 22:00 МСК on 28 August (a Friday) is 02:00 of 29 August in Krasnoyarsk (МСК+4), so the
  // date and the weekday change with the zone, not only the hour.
  const LATE = "2026-08-28T19:00:00.000Z";
  const LATE_REPLACEMENT = "2026-10-02T19:00:00.000Z";
  const lateView = (
    format: EventPageView["format"],
    replacementFormat: EventPageView["format"],
  ): EventPageView => ({
    ...CANCELLED,
    startsAt: LATE,
    format,
    cancellation: {
      publicText: null,
      replacement: {
        slug: "prp-2026-10",
        title: "PRP при гонартрозе — новая дата",
        startsAt: LATE_REPLACEMENT,
        format: replacementFormat,
        venueTimeZone: null,
      },
    },
  });

  it.each(["online", "hybrid"] as const)(
    "EARS-30: a cancelled %s event states every time in the viewer's zone — the hero, the plate, the sentence and the replacement start (#4560)",
    async (format) => {
      viewerZone.current = "Asia/Krasnoyarsk";
      for (const host of [ACADEMY, DOCTOR]) {
        await mount(host, lateView(format, format));
        expect(screen.getByTestId("event-page-hero")).toHaveTextContent(
          "29 августа, 02:00 (МСК+4)",
        );
        const card = screen.getByTestId("event-cancelled-card");
        expect(
          within(card).getByTestId("event-cancelled-time-value"),
        ).toHaveTextContent(/^02:00$/u);
        expect(
          within(card).getByTestId("event-cancelled-scheduled-desktop"),
        ).toHaveTextContent(/^было назначено на 29 августа$/u);
        expect(card).toHaveTextContent(
          "Оно не состоится 29 августа в 02:00 МСК+4. Всем, кто записался, мы отправили письмо.",
        );
        expect(
          within(card).getByTestId("event-cancelled-replacement"),
        ).toHaveTextContent("3 октября, суббота, 02:00 МСК+4");
        expect(document.body.textContent).not.toMatch(/МСК(?!\+4)/u);
        cleanup();
      }
    },
  );

  it("EARS-30: a cancelled in-person event without a city states every time in МСК for every viewer (#4560)", async () => {
    viewerZone.current = "Asia/Krasnoyarsk";
    await mount(ACADEMY, lateView("offline", "offline"));
    expect(screen.getByTestId("event-page-hero")).toHaveTextContent(
      "28 августа, 22:00 (МСК)",
    );
    const card = screen.getByTestId("event-cancelled-card");
    expect(
      within(card).getByTestId("event-cancelled-time-value"),
    ).toHaveTextContent(/^22:00$/u);
    expect(card).toHaveTextContent("Оно не состоится 28 августа в 22:00 МСК.");
    expect(
      within(card).getByTestId("event-cancelled-replacement"),
    ).toHaveTextContent("2 октября, пятница, 22:00 МСК");
    expect(document.body.textContent).not.toMatch(/МСК[+−]/u);
  });

  it("EARS-30: the replacement start follows the replacement's own format, not the cancelled event's (#4560)", async () => {
    viewerZone.current = "Asia/Krasnoyarsk";
    await mount(ACADEMY, lateView("online", "offline"));
    expect(screen.getByTestId("event-cancelled-card")).toHaveTextContent(
      "Оно не состоится 29 августа в 02:00 МСК+4.",
    );
    expect(screen.getByTestId("event-cancelled-replacement")).toHaveTextContent(
      "2 октября, пятница, 22:00 МСК",
    );
    cleanup();
    await mount(ACADEMY, lateView("offline", "online"));
    expect(screen.getByTestId("event-cancelled-replacement")).toHaveTextContent(
      "3 октября, суббота, 02:00 МСК+4",
    );
  });

  it("EARS-30: the plate's sub-line reads «было назначено на …» on desktop and the short «было на …» on mobile, per the canvas", async () => {
    await mount(DOCTOR, CANCELLED);
    const plate = screen.getByTestId("event-cancelled-time");
    expect(
      within(plate).getByTestId("event-cancelled-scheduled-desktop"),
    ).toHaveTextContent(/^было назначено на 28 августа$/u);
    expect(
      within(plate).getByTestId("event-cancelled-scheduled-mobile"),
    ).toHaveTextContent(/^было на 28 августа$/u);
  });

  it("EARS-30: the hero marks the event «Отменено» with no countdown", async () => {
    await mount(DOCTOR, CANCELLED);
    expect(screen.getByTestId("event-page-hero")).toHaveTextContent("Отменено");
    expect(screen.getByTestId("event-page-hero")).not.toHaveTextContent(
      /через \d/u,
    );
  });

  it("020 EARS-2: a cancelled event of another year states the year of every date — the hero, the plate, the sentence and the replacement start (#5214)", async () => {
    await mount(DOCTOR, {
      ...CANCELLED,
      startsAt: "2025-08-28T16:00:00.000Z",
      cancellation: {
        publicText: null,
        replacement: {
          ...CANCELLED.cancellation!.replacement!,
          startsAt: "2027-02-05T16:00:00.000Z",
        },
      },
    });
    expect(screen.getByTestId("event-page-hero")).toHaveTextContent(
      "28 августа 2025, 19:00 (МСК)",
    );
    const card = screen.getByTestId("event-cancelled-card");
    expect(
      within(card).getByTestId("event-cancelled-scheduled-desktop"),
    ).toHaveTextContent(/^было назначено на 28 августа 2025$/u);
    expect(
      within(card).getByTestId("event-cancelled-scheduled-mobile"),
    ).toHaveTextContent(/^было на 28 августа 2025$/u);
    expect(card).toHaveTextContent(
      "Оно не состоится 28 августа 2025 в 19:00 МСК.",
    );
    expect(
      within(card).getByTestId("event-cancelled-replacement"),
    ).toHaveTextContent("5 февраля 2027, пятница, 19:00 МСК");
  });
});
