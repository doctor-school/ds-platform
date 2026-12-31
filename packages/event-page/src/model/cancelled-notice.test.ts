import { describe, expect, it } from "vitest";

import type { EventPageView } from "@ds/schemas";

import { cancelledNotice } from "./cancelled-notice";

// 020 EARS-30 (#4436) — the cancelled render's facts, projected once from the
// public read's `cancellation` field for both storefront hosts.
const CANCELLED: EventPageView = {
  id: "11111111-1111-4111-8111-111111111111",
  slug: "prp-2026",
  title: "PRP при гонартрозе",
  school: "Школа ортобиологии",
  // 28 августа 2026, 19:00 МСК (a Friday).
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
  format: "online",
  seatsLeft: null,
  signUps: { total: 37, sameSpecialty: 33, adjacentSpecialties: 4 },
  viewers: null,
  cancellation: {
    publicText: "Лектор заболел. Эфир проведём в другой день.",
    replacement: {
      slug: "prp-2026-10",
      title: "PRP при гонартрозе",
      // 2 октября 2026, 19:00 МСК (a Friday).
      startsAt: "2026-10-02T16:00:00.000Z",
      format: "offline",
      venueTimeZone: null,
    },
  },
  links: { speakerPages: [] },
};

describe("020 EARS-30 cancelledNotice — the cancelled render's facts", () => {
  it("EARS-30: when the event is cancelled, the notice states that it will not take place, with the words around the page's time island", () => {
    const notice = cancelledNotice(CANCELLED, "/events");
    expect(notice).not.toBeNull();
    expect(notice?.stateLabel).toBe("Отменено");
    // Every time is the page's viewer-zone island (#4560); the notice carries
    // only the words around it.
    expect(notice?.scheduled).toEqual({
      desktop: "было назначено",
      mobile: "было",
      on: "на",
    });
    expect(notice?.title).toBe("Событие отменено");
    expect(notice?.body).toEqual({
      before: "Оно не состоится",
      after: ". Всем, кто записался, мы отправили письмо.",
    });
  });

  it("EARS-30: when the operator gave a public text, the notice carries it under «Сообщение организаторов»", () => {
    expect(cancelledNotice(CANCELLED, "/events")?.publicText).toEqual({
      label: "Сообщение организаторов",
      text: "Лектор заболел. Эфир проведём в другой день.",
    });
  });

  it("EARS-30: when there is no public text (null or blank), the notice carries no text line", () => {
    for (const publicText of [null, "", "   \n"]) {
      const view = {
        ...CANCELLED,
        cancellation: { publicText, replacement: null },
      } satisfies EventPageView;
      expect(cancelledNotice(view, "/events")?.publicText).toBeNull();
    }
  });

  it("EARS-30: when the read carries a public replacement, the «перенесено →» link stays on the host's event route with its title, start instant and own format", () => {
    expect(cancelledNotice(CANCELLED, "/webinars")?.replacement).toEqual({
      eyebrow: "Перенесено",
      href: "/webinars/prp-2026-10",
      title: "PRP при гонартрозе",
      moment: {
        startsAt: "2026-10-02T16:00:00.000Z",
        format: "offline",
        venueTimeZone: null,
      },
    });
    expect(cancelledNotice(CANCELLED, "/events")?.replacement?.href).toBe(
      "/events/prp-2026-10",
    );
  });

  it("EARS-30: when the read carries no replacement (none marked, or not public), nothing is linked", () => {
    const view = {
      ...CANCELLED,
      cancellation: { publicText: null, replacement: null },
    } satisfies EventPageView;
    expect(cancelledNotice(view, "/events")?.replacement).toBeNull();
  });

  it("EARS-30: a replacement slug is encoded into the host route", () => {
    const view = {
      ...CANCELLED,
      cancellation: {
        publicText: null,
        replacement: {
          ...CANCELLED.cancellation!.replacement!,
          slug: "a b/c",
        },
      },
    } satisfies EventPageView;
    expect(cancelledNotice(view, "/events")?.replacement?.href).toBe(
      "/events/a%20b%2Fc",
    );
  });

  it("EARS-30: every state other than cancelled has no cancelled render", () => {
    for (const state of ["published", "live", "ended", "hidden"] as const) {
      expect(
        cancelledNotice({ ...CANCELLED, state, cancellation: null }, "/events"),
      ).toBeNull();
    }
  });
});
