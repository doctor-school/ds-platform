import { describe, expect, it } from "vitest";

import {
  DOCTOR_EVENTS_STOREFRONT,
  DOCTOR_EVENT_PAGE,
  DOCTOR_EXPERT_PAGE,
  DOCTOR_ROOM_PAGE,
} from "./events-storefront.host-config";
import { DOCTOR_ROOM_RETURN_ROUTES } from "./room-config";

// Wave-4 gate D9 / rows 22, 24 — the doctor storefront's live-room host config:
// the values the room route table and the brand-home label are built from. The
// table they produce is pinned in `app/(room)/events/[slug]/room/page.test.tsx`.
describe("006 EARS-6 DOCTOR_ROOM_PAGE — the doctor storefront's live-room host values", () => {
  it("EARS-6: states the doctor room, event-page, brand-home and login routes, the brand-home label and the public event read", () => {
    expect(DOCTOR_ROOM_PAGE).toEqual({
      routes: {
        room: "/events/:slug/room",
        eventPage: "/events/:slug",
        brandHome: "/",
        login: "/login",
        accountEvents: "/account/events",
      },
      copy: { brandHome: "На главную" },
      eventRead: {
        pagePath: "/v1/storefront/doctor/events",
        relayCookie: "__Host-ds_specialty",
      },
    });
  });

  it("EARS-6: the room template is the one the room-return codec reads", () => {
    expect(DOCTOR_ROOM_PAGE.routes.room).toBe(DOCTOR_ROOM_RETURN_ROUTES.room);
  });

  it("EARS-7: the end card's «Мои события» link is the storefront's own «Мои события» route", () => {
    expect(DOCTOR_ROOM_PAGE.routes.accountEvents).toBe(
      DOCTOR_EVENTS_STOREFRONT.routes.accountEvents,
    );
  });

  it("EARS-2: the room's event context is the same read the doctor event page makes", () => {
    expect(DOCTOR_ROOM_PAGE.eventRead).toBe(DOCTOR_EVENT_PAGE.contentSet);
  });

  it("EARS-6: carries no function-valued field (the closed adapter list is empty)", () => {
    const values = JSON.stringify(DOCTOR_ROOM_PAGE, (_k, v: unknown) =>
      typeof v === "function" ? "<fn>" : v,
    );
    expect(values).not.toContain("<fn>");
  });
});

describe("032 EARS-34 DOCTOR_EVENT_PAGE — doctor.school has no partner pages (#5009)", () => {
  it("032 EARS-34: states that a partner's name on the event page leads nowhere", () => {
    expect(DOCTOR_EVENT_PAGE.partnerPages).toBe(false);
  });
});

describe("019 EARS-3 DOCTOR_EVENTS_STOREFRONT — the doctor host forwards the session on its feed reads (#2885)", () => {
  it("EARS-3: relays the remembered-specialty cookie and switches session forwarding on", () => {
    expect(DOCTOR_EVENTS_STOREFRONT.contentSet).toMatchObject({
      relayCookie: "__Host-ds_specialty",
      forwardSession: true,
    });
  });
});

describe("031 DOCTOR_EXPERT_PAGE — the expert page's host config (#3614)", () => {
  it("031 EARS-5, EARS-7, EARS-9: the doctor host states its own events, sends experts' events and projects to the Academy, and has no catalogue", () => {
    expect(DOCTOR_EXPERT_PAGE).toEqual({
      routes: {
        expertPage: "/experts",
        eventPage: { doctors: "/events", experts: { sibling: "/webinars" } },
        projectPage: { sibling: "/projects" },
      },
    });
  });
});
