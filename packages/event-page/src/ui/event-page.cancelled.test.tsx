import { cleanup, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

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

vi.mock("@ds/events-storefront/server", () => reads);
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
  partners: [],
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

beforeEach(() => {
  vi.clearAllMocks();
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

  it("EARS-30: the hero marks the event «Отменено» with no countdown", async () => {
    await mount(DOCTOR, CANCELLED);
    expect(screen.getByTestId("event-page-hero")).toHaveTextContent("Отменено");
    expect(screen.getByTestId("event-page-hero")).not.toHaveTextContent(
      /через \d/u,
    );
  });
});
