import { describe, expect, it } from "vitest";

import {
  ACADEMY_EVENTS_STOREFRONT,
  ACADEMY_EVENT_PAGE,
  ACADEMY_EXPERT_PAGE,
  ACADEMY_ROOM_PAGE,
} from "./events-storefront.host-config";
import { ACADEMY_ROOM_ROUTES } from "./room-config";

// Wave-3 gate §4.4 — the Academy's event-page host config is data only: the
// public read path, the routes `academy.doctor.school` serves and the one copy
// word the page varies by host. No relay cookie (the Academy read is public).
describe("020 EARS-18 ACADEMY_EVENT_PAGE — the Academy's event-page host values", () => {
  it("EARS-18: reads the public event page and states the Academy routes and breadcrumb", () => {
    expect(ACADEMY_EVENT_PAGE).toEqual({
      contentSet: { pagePath: "/v1/public/events" },
      routes: {
        listing: "/webinars",
        eventPage: "/webinars",
        login: "/login",
        register: "/register",
      },
      copy: { breadcrumb: "Эфиры" },
      partnerPages: true,
    });
  });

  it("EARS-18: carries no function-valued field (closed adapter list §4.5 is empty)", () => {
    const values = JSON.stringify(ACADEMY_EVENT_PAGE, (_k, v: unknown) =>
      typeof v === "function" ? "<fn>" : v,
    );
    expect(values).not.toContain("<fn>");
  });
});

// Wave-4 gate D9 / rows 22, 24 — the Academy's live-room host config: the
// values the room route table and the brand-home label are built from. The
// table they produce is pinned in `app/webinars/[slug]/room/page.test.tsx`.
describe("006 EARS-6 ACADEMY_ROOM_PAGE — the Academy's live-room host values", () => {
  it("EARS-6: states the Academy room, event-page, brand-home and login routes, the brand-home label and the public event read", () => {
    expect(ACADEMY_ROOM_PAGE).toEqual({
      routes: {
        room: "/webinars/:slug/room",
        eventPage: "/webinars/:slug",
        brandHome: "/webinars",
        login: "/login",
        accountEvents: "/account/events",
      },
      copy: { brandHome: "На страницу эфиров" },
      eventRead: { pagePath: "/v1/public/events" },
    });
  });

  it("EARS-6: the room template is the one the room-return codec reads", () => {
    expect(ACADEMY_ROOM_PAGE.routes.room).toBe(ACADEMY_ROOM_ROUTES.room);
  });

  it("EARS-7: the end card's «Мои события» link is the Academy's own «Мои события» route", () => {
    expect(ACADEMY_ROOM_PAGE.routes.accountEvents).toBe(
      ACADEMY_EVENTS_STOREFRONT.routes.accountEvents,
    );
  });

  it("EARS-6: carries no function-valued field (the closed adapter list is empty)", () => {
    const values = JSON.stringify(ACADEMY_ROOM_PAGE, (_k, v: unknown) =>
      typeof v === "function" ? "<fn>" : v,
    );
    expect(values).not.toContain("<fn>");
  });
});

describe("019 EARS-3 ACADEMY_EVENTS_STOREFRONT — the Academy's feed reads forward no session (#2885)", () => {
  it("EARS-3: names neither a relay cookie nor session forwarding", () => {
    expect(ACADEMY_EVENTS_STOREFRONT.contentSet).not.toHaveProperty(
      "relayCookie",
    );
    expect(ACADEMY_EVENTS_STOREFRONT.contentSet).not.toHaveProperty(
      "forwardSession",
    );
  });
});

describe("031 ACADEMY_EXPERT_PAGE — the expert page's host config (#3614)", () => {
  it("031 EARS-5, EARS-7, EARS-9: the Academy states its catalogue, projects and own events, and sends doctors' events to doctor.school", () => {
    expect(ACADEMY_EXPERT_PAGE).toEqual({
      routes: {
        expertPage: "/experts",
        catalogue: "/experts",
        eventPage: { doctors: { sibling: "/events" }, experts: "/webinars" },
        projectPage: "/projects",
      },
    });
  });
});
