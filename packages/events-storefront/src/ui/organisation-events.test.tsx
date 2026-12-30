import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExpertBroadcasts, ExpertPastBroadcast } from "@ds/schemas";

const cookie = "__Host-ds_session=sid";
vi.mock("next/headers", () => ({
  headers: async () =>
    new Headers({
      cookie,
      "user-agent": "probe",
      "accept-language": "ru-RU",
      "x-forwarded-for": "203.0.113.7",
    }),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

import {
  OrganisationEventsSection,
  readOrganisationEvents,
  retryOrganisationEvents,
} from "./organisation-events";

/**
 * 032 EARS-18, EARS-29, EARS-30 (#5006) — the section «Мероприятия» of a partner
 * page over its signed-in read.
 */

const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const past = (n: number): ExpertPastBroadcast => ({
  id: uuid(n),
  slug: `event-${n}`,
  title: `Мероприятие ${n}`,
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
  audience: n % 2 ? "doctors" : "experts",
});
const page = (count: number, total = count): ExpertBroadcasts => ({
  live: [],
  upcoming: [],
  past: { data: Array.from({ length: count }, (_, n) => past(n + 1)), total },
});

const fetchMock = vi.fn<typeof fetch>();
const answer = (status: number, body: unknown = {}) =>
  fetchMock.mockImplementation(
    async () => new Response(JSON.stringify(body), { status }),
  );
const read = (raw = {}) => readOrganisationEvents({ slug: "ortella", raw });
const host = {
  slug: "ortella",
  path: "/partners/ortella",
  raw: {},
  eventPages: {
    doctors: "https://doctor.example/events",
    experts: "/events",
  },
  retry: async () => null,
};

beforeEach(() => vi.stubGlobal("fetch", fetchMock));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the events of a partner", () => {
  it("032 EARS-30: the read forwards the session and the client, 5 past events first or the length of its own key", async () => {
    answer(200, page(1));
    await read({ count: "40", projects: "18" });
    await read({ events: "15" });
    const [first, second] = fetchMock.mock.calls;
    expect(first![0]).toMatch(/\/v1\/organisations\/ortella\/events\?limit=5$/);
    expect(second![0]).toMatch(/\?limit=15$/);
    expect(first![1]).toMatchObject({
      cache: "no-store",
      headers: { cookie, "x-forwarded-for": "203.0.113.7" },
    });
  });

  for (const status of [401, 403]) {
    it(`032 EARS-29: a ${status} makes the visitor a guest, on the first read and on a retry`, async () => {
      answer(status);
      expect(await read()).toBe("guest");
      expect(await retryOrganisationEvents({ ...host, guest: "гость" })).toBe(
        "гость",
      );
    });
  }

  it("032 EARS-18: a failure, a foreign answer and a read over its limit are a failed section, never an empty one", async () => {
    answer(500);
    expect(await read()).toEqual({ ok: false });
    answer(200, { live: [] });
    expect(await read()).toEqual({ ok: false });
    const limit = vi
      .spyOn(AbortSignal, "timeout")
      .mockReturnValue(AbortSignal.abort());
    fetchMock.mockImplementation(async (_url, init) => {
      init?.signal?.throwIfAborted();
      return new Response("{}");
    });
    expect(await read()).toEqual({ ok: false });
    expect(limit).toHaveBeenCalledWith(10_000);

    render(<OrganisationEventsSection {...host} read={{ ok: false }} />);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Не удалось загрузить мероприятия",
    );
  });

  it("032 EARS-30: the past events stand under their group with the note and the button", async () => {
    answer(200, page(5, 12));
    const got = await read();
    if (got === "guest") throw new Error("not a guest");
    render(<OrganisationEventsSection {...host} read={got} />);
    expect(screen.getByRole("region", { name: "Мероприятия" })).toBeVisible();
    expect(screen.getByText("Прошедшие")).toBeVisible();
    expect(screen.queryByText("Предстоящие")).toBeNull();
    expect(screen.getByText("Показаны 5 из 12")).toBeVisible();
    expect(screen.getAllByText("Для врачей")).toHaveLength(3);
    const links = screen
      .getAllByRole("link")
      .map((link) => link.getAttribute("href"));
    expect(links).toContain("https://doctor.example/events/event-1");
    expect(links).toContain("/events/event-2");
  });

  it("032 EARS-30: without an event the section is not drawn", async () => {
    answer(200, page(0));
    const got = await read();
    if (got === "guest") throw new Error("not a guest");
    const { container } = render(
      <OrganisationEventsSection {...host} read={got} />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
