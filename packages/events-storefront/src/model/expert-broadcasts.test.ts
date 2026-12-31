import { describe, expect, it } from "vitest";

import { adaptExpertBroadcasts } from "../adapters";
import { FEED_COPY } from "../copy/feed-copy";
import {
  type ExpertBroadcastsPage,
  expertBroadcastGroups,
} from "./expert-broadcasts";

// 031 V-3 (#4827) — the broadcasts of one expert on the shared event card.

const EVENT_PAGES = {
  doctors: "https://doctor.example/events",
  experts: "/webinars",
};

function dto(id: number, patch: Record<string, unknown> = {}) {
  return {
    id: `00000000-0000-4000-8000-00000000000${id}`,
    slug: `event-${id}`,
    title: `Эфир ${id}`,
    school: "Школа",
    startsAt: "2026-11-26T16:00:00.000Z",
    format: "online",
    venueCity: null,
    venueTimeZone: null,
    kind: {
      id: "00000000-0000-4000-8000-0000000000aa",
      slug: "webinar",
      title: "Эфир",
    },
    speakers: [{ name: "Анна Соколова" }],
    specialties: ["Ортопедия"],
    state: "published",
    signUpCount: 12,
    audience: "experts",
    ...patch,
  };
}
/** `montage` is a published cut to play, `preparing` nothing yet (014-design §4). */
const recording = (state: "montage" | "preparing") => ({
  state,
  primaryKind: state === "montage" ? ("edited" as const) : null,
  secondaryKind: null,
  posterUrl: null,
  expectedBy: null,
  durationSec: state === "montage" ? 74 * 60 : null,
});

function page(patch: Partial<ExpertBroadcastsPage> = {}): ExpertBroadcastsPage {
  return { live: [], upcoming: [], past: [], pastTotal: 0, ...patch };
}
const groupsOf = (value: ExpertBroadcastsPage) =>
  expertBroadcastGroups(value, {
    viewerZone: "Europe/Moscow",
    eventPages: EVENT_PAGES,
    copy: FEED_COPY,
  });

const card = (
  id: string,
  patch: Partial<ExpertBroadcastsPage["live"][number]> = {},
): ExpertBroadcastsPage["live"][number] => ({
  id,
  slug: id,
  title: id,
  school: "Школа",
  startsAt: "2026-11-26T16:00:00.000Z",
  format: "online",
  venueTimeZone: null,
  kindTitle: "Эфир",
  speakers: ["Анна Соколова"],
  state: "upcoming",
  signUpCount: 3,
  recording: null,
  audience: "experts",
  ...patch,
});

describe("expertBroadcastGroups", () => {
  it("031 EARS-4: when the expert has running, upcoming and past broadcasts, system shall group them in this order, each group only with a broadcast", () => {
    const groups = groupsOf(
      page({
        live: [card("live", { state: "live" })],
        upcoming: [card("next"), card("off", { state: "cancelled" })],
        past: [card("old", { state: "past" })],
      }),
    );
    expect(groups.map((g) => [g.label, g.items.map((i) => i.id)])).toEqual([
      ["Сейчас", ["live"]],
      ["Предстоящие", ["next", "off"]],
      ["Прошедшие", ["old"]],
    ]);
    expect(groups[0]?.items[0]?.live).toBe(true);
    expect(groups[1]?.items[1]).toMatchObject({
      cancelled: true,
      cancelledLabel: "Отменено",
    });
    expect(groupsOf(page({ past: [card("old")] })).map((g) => g.label)).toEqual(
      ["Прошедшие"],
    );
    expect(groupsOf(page())).toEqual([]);
  });

  it("019 EARS-2: when a broadcast is held in person, system shall give its card the format mark with the city", () => {
    const [group] = groupsOf(
      page({
        past: [
          card("old", { state: "past", format: "offline", city: "Казань" }),
        ],
      }),
    );
    expect(group?.items[0]).toMatchObject({
      format: "offline",
      formatLabel: "Очно",
      city: "Казань",
    });
  });

  it("031 EARS-4: when a broadcast is for doctors, system shall mark it «Для врачей» and no other", () => {
    const [group] = groupsOf(
      page({
        upcoming: [
          card("d", { audience: "doctors", specialties: ["Ортопедия"] }),
          card("e", { specialties: ["Ортопедия"] }),
        ],
      }),
    );
    expect(group?.items.map((i) => i.specialties)).toEqual([
      ["Для врачей", "Ортопедия"],
      ["Ортопедия"],
    ]);
  });

  it("031 EARS-4: when a past broadcast has nothing to play, system shall carry neither a recording line nor a button", () => {
    const [group] = groupsOf(
      page({
        past: [
          card("with", {
            state: "past",
            startsAt: "2026-11-27T16:00:00.000Z",
            recording: recording("montage"),
          }),
          card("without", { state: "past" }),
          card("soon", {
            state: "past",
            recording: recording("preparing"),
          }),
        ],
      }),
    );
    const [withRecording, ...others] = group?.items ?? [];
    expect(withRecording?.recordingLabel).toContain("Запись");
    expect(withRecording?.ctaLabel).toBe("Смотреть запись");
    for (const item of others) {
      expect(item.recordingLabel).toBeUndefined();
      expect(item.ctaLabel).toBeUndefined();
    }
  });

  it("031 EARS-4: when broadcasts of different years stand in one list, system shall write the year of each", () => {
    const groups = groupsOf(
      page({
        upcoming: [card("next", { startsAt: "2027-01-21T16:00:00.000Z" })],
        past: [card("old", { state: "past" })],
      }),
    );
    expect(groups.map((g) => g.items[0]?.dateLabel)).toEqual([
      "21 января 2027 · чт",
      "26 ноября 2026 · чт",
    ]);
  });

  it("031 EARS-5: when a broadcast is opened, system shall lead to the site of its audience", () => {
    const [group] = groupsOf(
      page({
        past: [card("e", { state: "past", audience: "doctors" }), card("d")],
      }),
    );
    expect(group?.items.map((i) => i.href)).toEqual([
      "https://doctor.example/events/e",
      "/webinars/d",
    ]);
  });
});

describe("adaptExpertBroadcasts", () => {
  it("031 EARS-3: when the read answers, system shall map its three groups, the audience and the past total", () => {
    const read = adaptExpertBroadcasts({
      live: [dto(1, { state: "live" })],
      upcoming: [dto(2, { state: "cancelled", audience: "doctors" })],
      past: {
        data: [dto(3, { state: "ended", recording: recording("preparing") })],
        total: 12,
      },
    });
    expect(read.live[0]).toMatchObject({ state: "live", audience: "experts" });
    expect(read.upcoming[0]).toMatchObject({
      state: "cancelled",
      audience: "doctors",
    });
    expect(read.past[0]).toMatchObject({ state: "past", signUpCount: 12 });
    expect(read.pastTotal).toBe(12);
  });
});
