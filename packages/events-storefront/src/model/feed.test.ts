import type { RawQueryRecord } from "@ds/schemas";
import { describe, expect, it } from "vitest";

import { FEED_COPY } from "../copy/feed-copy";
import {
  type EventsFeedCard,
  type WidenRead,
  buildFeedItems,
  MAX_WIDEN_READS,
  emptyFeedState,
  feedReadsEmpty,
  liveStripView,
  myEventsCut,
  pageTodayOf,
  showMoreLabel,
} from "./feed";

const ROUTES = { eventPage: "/events" };

function card(patch: Partial<EventsFeedCard> = {}): EventsFeedCard {
  return {
    id: "e-1",
    slug: "slug-1",
    startsAt: "2026-10-20T16:00:00.000Z",
    format: "online",
    venueTimeZone: null,
    kindTitle: "Вебинар",
    title: "Сердечная недостаточность",
    school: "Школа кардиологии",
    speakers: ["Иванов И. И."],
    state: "upcoming",
    signUpCount: 47,
    recording: null,
    ...patch,
  };
}

function build(
  cards: readonly EventsFeedCard[],
  patch: Partial<Parameters<typeof buildFeedItems>[1]> = {},
) {
  return buildFeedItems(cards, {
    tense: "upcoming",
    viewerZone: "Europe/Moscow",
    registeredSlugs: new Set(),
    routes: ROUTES,
    copy: FEED_COPY,
    ...patch,
  });
}

describe("buildFeedItems — the one card projection of both hosts", () => {
  it("019 EARS-17: names the kind and the format as two labels, a long kind title included", () => {
    const long =
      "Междисциплинарная клинико-практическая конференция с разбором";
    const [item] = build([card({ kindTitle: long, format: "hybrid" })]);
    expect(item?.kindLabel).toBe(long);
    expect(item?.formatLabel).toBe("Очно и онлайн");
  });

  it("019 EARS-2: each card carries its format mark — the format, its word and the city inside it", () => {
    const [offline, online, hybrid] = build([
      card({ id: "a", format: "offline", city: "Казань" }),
      card({ id: "b", format: "online" }),
      card({ id: "c", format: "hybrid" }),
    ]);
    expect(offline).toMatchObject({
      format: "offline",
      formatLabel: "Очно",
      city: "Казань",
    });
    expect(online).toMatchObject({ format: "online", formatLabel: "Онлайн" });
    expect(hybrid).toMatchObject({
      format: "hybrid",
      formatLabel: "Очно и онлайн",
    });
    expect(hybrid?.city).toBeUndefined();
  });

  it("NEW: pulCost 0 ⇒ no cost line and no «бесплатно»; 250 ⇒ «250 Pul»", () => {
    const [free, paid] = build([
      card({ id: "a", pulCost: 0 }),
      card({ id: "b", pulCost: 250 }),
    ]);
    expect(free?.pulCost).toBeUndefined();
    expect(free?.pulCostLabel).toBeUndefined();
    expect(JSON.stringify(free)).not.toContain("бесплатно");
    expect(paid?.pulCost).toBe(250);
    expect(paid?.pulCostLabel).toBe("250 Pul");
  });

  it("NEW: the card renders «Коллег записались: N» on upcoming and live cards, none on a past card", () => {
    // The live card leads the day (004 EARS-12).
    const [live, upcoming] = build([
      card({ id: "a", signUpCount: 128 }),
      card({ id: "b", state: "live", signUpCount: 3 }),
    ]);
    expect(upcoming?.signUpCount).toBe(128);
    expect(upcoming?.signUpLabel).toBe("Коллег записались");
    expect(live?.signUpCount).toBe(3);
    const [past] = build([card({ state: "past", signUpCount: 9 })], {
      tense: "past",
    });
    expect(past?.signUpCount).toBeUndefined();
    expect(past?.signUpLabel).toBeUndefined();
  });

  it("019 EARS-19: a hidden registrant count (`null`) hands the card no count and no label — no «0», no empty line", () => {
    const [upcoming, live] = build([
      card({ id: "a", signUpCount: null }),
      card({ id: "b", state: "live", signUpCount: null }),
    ]);
    for (const item of [upcoming, live]) {
      expect(item?.signUpCount).toBeUndefined();
      expect(item?.signUpLabel).toBeUndefined();
    }
  });

  it("NEW: absent nmo / city / seats ⇒ no chip; seatsLeft 0 ⇒ «мест не осталось»", () => {
    const [bare, full] = build([
      card({ id: "a" }),
      card({ id: "b", nmo: true, city: "Казань", seatsLeft: 0 }),
    ]);
    expect(bare?.nmoLabel).toBeUndefined();
    expect(bare?.city).toBeUndefined();
    expect(bare?.seatsLeft).toBeUndefined();
    expect(full?.nmoLabel).toBe("НМО");
    expect(full?.city).toBe("Казань");
    expect(full?.seatsLeft).toBe(0);
    expect(full?.soldOutLabel).toBe("мест не осталось");
  });

  it("NEW: an upcoming card on either host is one labelled link to its event page and renders no action", () => {
    const [item] = build([card()]);
    expect(item?.href).toBe("/events/slug-1");
    expect(item?.ctaHref).toBeUndefined();
    expect(item?.ctaLabel).toBeUndefined();
  });

  it("NEW: a live event's card reads «В эфире» on both hosts", () => {
    const [item] = build([card({ state: "live" })]);
    expect(item?.live).toBe(true);
    expect(item?.liveLabel).toBe("В эфире");
  });

  it("NEW: a registered viewer sees «Вы записаны» on exactly the registered card", () => {
    const items = build([card({ id: "a", slug: "mine" }), card({ id: "b" })], {
      registeredSlugs: new Set(["mine"]),
    });
    expect(items[0]?.registered).toBe(true);
    expect(items[0]?.registeredLabel).toBe("Вы записаны");
    expect(items[1]?.registered).toBe(false);
  });

  it("NEW: the past card offers «Смотреть запись» and lists no materials", () => {
    const [item] = build(
      [
        card({
          state: "past",
          recording: {
            state: "montage",
            primaryKind: "edited",
            secondaryKind: null,
            posterUrl: null,
            expectedBy: null,
            durationSec: null,
          } as EventsFeedCard["recording"],
        }),
      ],
      { tense: "past" },
    );
    expect(item?.variant).toBe("past");
    expect(item?.ctaLabel).toBe("Смотреть запись");
    expect(item?.ctaHref).toBe("/events/slug-1");
    expect(JSON.stringify(item)).not.toMatch(/материал/i);
  });

  it("NEW: the past card's recording line follows the canvas — «Запись · <duration>» for a published cut, «Без записи» otherwise (rows 10, 31)", () => {
    const published = (durationSec: number | null) =>
      ({
        state: "montage",
        primaryKind: "edited",
        secondaryKind: null,
        posterUrl: null,
        expectedBy: null,
        durationSec,
      }) as EventsFeedCard["recording"];
    // One start for all: the newest-first list is the reverse of the id order.
    const [offline, preparing, none, unknown, padded, long, short] = build(
      [
        card({ id: "a", state: "past", recording: published(54 * 60) }),
        card({ id: "b", state: "past", recording: published(72 * 60) }),
        card({ id: "c", state: "past", recording: published(65 * 60 + 10) }),
        card({ id: "d", state: "past", recording: published(null) }),
        card({ id: "e", state: "past", recording: null }),
        card({
          id: "f",
          state: "past",
          recording: {
            state: "preparing",
            primaryKind: null,
            secondaryKind: null,
            posterUrl: null,
            expectedBy: "2026-10-20",
            durationSec: null,
          } as EventsFeedCard["recording"],
        }),
        card({ id: "g", state: "past", format: "offline", recording: null }),
      ],
      { tense: "past" },
    );
    expect(short?.recordingLabel).toBe("Запись · 54 мин");
    expect(short?.ctaLabel).toBe("Смотреть запись");
    expect(long?.recordingLabel).toBe("Запись · 1 ч 12 мин");
    expect(padded?.recordingLabel).toBe("Запись · 1 ч 05 мин");
    expect(unknown?.recordingLabel).toBe("Запись");
    expect(unknown?.ctaLabel).toBe("Смотреть запись");
    for (const item of [none, preparing, offline]) {
      expect(item?.recordingLabel).toBe("Без записи");
      expect(item?.ctaLabel).toBeUndefined();
      expect(item?.ctaHref).toBeUndefined();
    }
    // The canvas has no «готовится» state on a feed card.
    expect(JSON.stringify([none, preparing, offline])).not.toMatch(/готовится/);
  });

  it("NEW: the past card renders no discussion link or control", () => {
    const [item] = build([card({ state: "past" })], { tense: "past" });
    expect(JSON.stringify(item)).not.toMatch(/обсужд/i);
  });

  it("NEW: past items group under «<month> <year>» newest first", () => {
    const items = build(
      [
        card({
          id: "sep",
          state: "past",
          startsAt: "2026-09-10T10:00:00.000Z",
        }),
        card({
          id: "aug",
          state: "past",
          startsAt: "2026-08-05T10:00:00.000Z",
        }),
      ],
      { tense: "past" },
    );
    expect(items.map((i) => i.groupLabel)).toEqual([
      "Сентябрь 2026",
      "Август 2026",
    ]);
    expect(items.map((i) => i.groupKey)).toEqual(["2026-09", "2026-08"]);
  });

  it("004 EARS-12: the day heading and the date of every card carry the year, whatever year it is", () => {
    const [near, far] = build([
      card({ id: "near", startsAt: "2026-10-20T16:00:00.000Z" }),
      card({ id: "far", startsAt: "2027-01-21T16:00:00.000Z" }),
    ]);
    expect([near?.groupLabel, near?.dateLabel]).toEqual([
      "20 октября 2026, вторник",
      "20 октября 2026 · вт",
    ]);
    expect([far?.groupLabel, far?.dateLabel]).toEqual([
      "21 января 2027, четверг",
      "21 января 2027 · чт",
    ]);
    const [past] = build(
      [card({ state: "past", startsAt: "2021-09-28T16:00:00.000Z" })],
      { tense: "past" },
    );
    expect(past?.dateLabel).toBe("28 сентября 2021 · вт");
  });

  it("NEW: an online event at 23:30 МСК groups under the next day for a МСК+2 viewer; an in-person event without a city keeps its Moscow day", () => {
    const at = "2026-10-20T20:30:00.000Z"; // 23:30 МСК, 01:30 МСК+2 next day
    const [offline, online] = build(
      [
        card({ id: "on", startsAt: at, format: "online" }),
        card({ id: "off", startsAt: at, format: "offline" }),
      ],
      { viewerZone: "Asia/Yekaterinburg" },
    );
    expect(online?.groupKey).toBe("2026-10-21");
    expect(online?.time).toBe("01:30");
    expect(online?.tzLabel).toBe("МСК+2");
    expect(offline?.groupKey).toBe("2026-10-20");
    expect(offline?.time).toBe("23:30");
    expect(offline?.tzLabel).toBe("МСК");
  });

  it("NEW: hybrid with a venue zone ⇒ «На площадке HH:MM <zone>»; without ⇒ no line", () => {
    const [withZone, without] = build([
      card({ id: "a", format: "hybrid", venueZone: "Asia/Yekaterinburg" }),
      card({ id: "b", format: "hybrid" }),
    ]);
    expect(withZone?.venueTimeLabel).toBe("На площадке 21:00 МСК+2");
    expect(without?.venueTimeLabel).toBeUndefined();
  });
});

describe("showMoreLabel", () => {
  it("NEW: «Показать ещё» names the next step and what is left after this screen — one label for both tenses (#2768, #2884)", () => {
    // N is the api's `nextBatch` — the events the next step adds, the last
    // step the remainder — and M the api's `remaining`.
    expect(showMoreLabel(10, 25, FEED_COPY)).toBe(
      "Показать ещё 10 (осталось 25)",
    );
    expect(showMoreLabel(5, 5, FEED_COPY)).toBe("Показать ещё 5 (осталось 5)");
    expect(showMoreLabel(0, 0, FEED_COPY)).toBe("Показать ещё");
  });

  it("EARS-3: N is exactly what the step adds — 10 out of 184, never the 10th event's whole day; 11 remaining are one last step (#2908)", () => {
    expect(showMoreLabel(10, 184, FEED_COPY)).toBe(
      "Показать ещё 10 (осталось 184)",
    );
    expect(showMoreLabel(11, 11, FEED_COPY)).toBe(
      "Показать ещё 11 (осталось 11)",
    );
  });
});

describe("liveStripView — 019 EARS-6 «Идёт сейчас»", () => {
  const strip = (n: number, registered = false) => ({
    eventId: `ev-${n}`,
    slug: `live-${n}`,
    title: `Эфир ${n}`,
    school: "Школа",
    href: registered ? `/events/live-${n}/room` : `/events/live-${n}`,
    endsAt: "2026-10-20T17:00:00.000Z",
    startsAt: "2026-07-16T16:00:00.000Z",
    format: "online" as const,
    venueTimeZone: null,
    presenceCount: 12,
    viewerIsRegistered: registered,
  });

  it("NEW: 3 live ⇒ 2 strips + «Ещё 1 в эфире →»", () => {
    const view = liveStripView([strip(1), strip(2), strip(3)], {
      viewerZone: "Europe/Moscow",
      routes: ROUTES,
      copy: FEED_COPY,
    });
    expect(view.strips).toHaveLength(2);
    expect(view.strips.map((s) => s.title)).toEqual(["Эфир 1", "Эфир 2"]);
    expect(view.moreLabel).toBe("Ещё 1 в эфире →");
  });

  it("the strip paints the server's href; it never decides it", () => {
    const view = liveStripView([strip(1, true), strip(2)], {
      viewerZone: "Europe/Moscow",
      routes: ROUTES,
      copy: FEED_COPY,
    });
    expect(view.strips[0]?.actionHref).toBe("/events/live-1/room");
    expect(view.strips[0]?.actionLabel).toBe("Войти в комнату эфира");
    expect(view.strips[1]?.actionHref).toBe("/events/live-2");
    expect(view.strips[1]?.actionLabel).toBe("Открыть страницу события");
    expect(view.strips[0]?.titleHref).toBe("/events/live-1");
    expect(view.strips[0]?.liveLabel).toBe("Идёт сейчас");
    expect(view.strips[0]?.meta).toBe("12 в комнате · Школа · до 20:00 МСК");
    expect(view.moreLabel).toBeNull();
  });

  it("019 EARS-30: a withheld count (null) leaves no count segment — no «null», no «0», no empty slot", () => {
    const view = liveStripView([{ ...strip(1), presenceCount: null }], {
      viewerZone: "Europe/Moscow",
      routes: ROUTES,
      copy: FEED_COPY,
    });
    expect(view.strips[0]?.meta).toBe("Школа · до 20:00 МСК");
  });

  it("019 EARS-30: a zero count is left out exactly as a withheld one; one is the first count shown", () => {
    const meta = (presenceCount: number) =>
      liveStripView([{ ...strip(1), presenceCount }], {
        viewerZone: "Europe/Moscow",
        routes: ROUTES,
        copy: FEED_COPY,
      }).strips[0]?.meta;
    expect(meta(0)).toBe("Школа · до 20:00 МСК");
    expect(meta(1)).toBe("1 в комнате · Школа · до 20:00 МСК");
  });
});

describe("myEventsCut — 019 EARS-11", () => {
  const row = (n: number, startsAt: string, state = "upcoming") => ({
    eventId: `00000000-0000-4000-8000-00000000000${n}`,
    slug: `mine-${n}`,
    title: `Моё ${n}`,
    school: "Школа",
    startsAt,
    state,
    recording: null,
    participationFormat: "online" as const,
    roomHref: null,
  });

  it("NEW: 4 registrations ⇒ 3 rows nearest first, live excluded; 0 ⇒ no block", () => {
    const rows = myEventsCut(
      [
        row(4, "2026-10-25T10:00:00.000Z"),
        row(1, "2026-10-21T10:00:00.000Z"),
        row(9, "2026-10-20T10:00:00.000Z", "live"),
        row(3, "2026-10-23T10:00:00.000Z"),
        row(2, "2026-10-22T10:00:00.000Z"),
      ] as never,
      { viewerZone: "Europe/Moscow", routes: ROUTES, copy: FEED_COPY },
    );
    expect(rows.map((r) => r.title)).toEqual(["Моё 1", "Моё 2", "Моё 3"]);
    // 004 EARS-12 — a row's date carries its year.
    for (const row of rows)
      expect(row.school).toMatch(/^\d{1,2} \p{L}+ 2026, \p{L}{2} · Школа$/u);
    expect(rows[0]?.href).toBe("/events/mine-1");
    expect(rows[0]?.time).toBe("13:00 МСК");
    expect(
      myEventsCut([], {
        viewerZone: "Europe/Moscow",
        routes: ROUTES,
        copy: FEED_COPY,
      }),
    ).toEqual([]);
  });

  it("020 EARS-31: a cancelled registration is skipped — the cut is a teaser (004 «Teasers skip it»)", () => {
    const rows = myEventsCut(
      [
        row(1, "2026-10-21T10:00:00.000Z", "cancelled"),
        row(2, "2026-10-22T10:00:00.000Z"),
        row(3, "2026-10-23T10:00:00.000Z"),
        row(4, "2026-10-24T10:00:00.000Z"),
      ] as never,
      { viewerZone: "Europe/Moscow", routes: ROUTES, copy: FEED_COPY },
    );
    expect(rows.map((r) => r.title)).toEqual(["Моё 2", "Моё 3", "Моё 4"]);
  });

  it("019 EARS-2: each row carries its format mark — online included", () => {
    const rows = myEventsCut(
      [
        {
          ...row(1, "2026-10-21T10:00:00.000Z"),
          participationFormat: "offline",
        },
        {
          ...row(2, "2026-10-22T10:00:00.000Z"),
          participationFormat: "hybrid",
        },
        row(3, "2026-10-23T10:00:00.000Z"),
      ] as never,
      { viewerZone: "Europe/Moscow", routes: ROUTES, copy: FEED_COPY },
    );
    expect(rows.map((r) => r.formatMark)).toEqual([
      { format: "offline", label: "Очно" },
      { format: "hybrid", label: "Очно и онлайн" },
      { format: "online", label: "Онлайн" },
    ]);
  });
});

describe("emptyFeedState — 019 EARS-9, LD-9", () => {
  const EVENTS = { one: "событие", few: "события", many: "событий" };
  const EFIRS = { one: "эфир", few: "эфира", many: "эфиров" };
  const DOCTOR_EMPTY = {
    listing: "/events",
    noun: EVENTS,
    copy: FEED_COPY,
    filterSet: "doctor",
  } as const;
  const ACADEMY_EMPTY = {
    listing: "/webinars",
    noun: EFIRS,
    copy: FEED_COPY,
    filterSet: "academy",
  } as const;
  /**
   * A widen read answering `counts[i]` for the i-th asked removal; `null` =
   * failed; an object is the whole read (its LD-9 fall-back signal included).
   */
  function reads(...counts: (number | null | WidenRead)[]) {
    const asked: RawQueryRecord[] = [];
    const matching = async (
      without: RawQueryRecord,
    ): Promise<WidenRead | null> => {
      asked.push(without);
      const count = counts[asked.length - 1];
      if (count === undefined) return { matching: 0 };
      return typeof count === "number" ? { matching: count } : count;
    };
    return { asked, matching };
  }

  it("EARS-9: a facet-emptied feed names the first facet whose removal finds events, with the count, and links its removal", async () => {
    const { asked, matching } = reads(3);
    const state = await emptyFeedState(
      { tense: "upcoming", format: ["offline"], city: ["Казань"] },
      { ...DOCTOR_EMPTY, matching },
    );
    expect(state.title).toBe("Нет событий по фильтру «Формат: Очно»");
    expect(state.description).toBe("Без этого фильтра найдётся 3 события.");
    expect(state.widen?.label).toBe("Убрать фильтр «Формат: Очно»");
    expect(state.widen?.href).toBe(
      "/events?city=%D0%9A%D0%B0%D0%B7%D0%B0%D0%BD%D1%8C",
    );
    // The tense rides with every widen read; the read stops at the first hit.
    expect(asked).toEqual([
      { tense: "upcoming", format: undefined, city: ["Казань"] },
    ]);
  });

  it("EARS-9: a facet-emptied state carries «Сбросить фильтры» beside the widening — the page without the host's facets, tense and view kept (canvas emptyOf)", async () => {
    const state = await emptyFeedState(
      {
        tense: "past",
        view: "month",
        month: "2026-11",
        kind: ["lecture"],
        nmo: "true",
      },
      {
        ...DOCTOR_EMPTY,
        kinds: [{ slug: "lecture", title: "Лекция" }],
        matching: reads(4).matching,
      },
    );
    expect(state.widen?.label).toBe("Убрать фильтр «Вид события: Лекция»");
    expect(state.reset).toEqual({
      label: "Сбросить фильтры",
      href: "/events?view=month&month=2026-11&tense=past",
    });
  });

  it("EARS-9: a facet whose removal still finds nothing is passed over for the next one (#2786)", async () => {
    const { asked, matching } = reads(0, 21);
    const state = await emptyFeedState(
      { tense: "past", project: ["golden-school"], topic: ["genetics"] },
      {
        ...ACADEMY_EMPTY,
        titles: {
          project: [
            { slug: "golden-school", title: "Золотая школа", count: 0 },
          ],
          topic: [{ slug: "genetics", title: "Генетика", count: 0 }],
        },
        matching,
      },
    );
    // Canvas order: the topic chip comes first on the Academy (`facetChips`).
    expect(asked).toEqual([
      { tense: "past", project: ["golden-school"], topic: undefined },
      { tense: "past", project: undefined, topic: ["genetics"] },
    ]);
    expect(state.title).toBe("Нет эфиров по фильтру «Проект: Золотая школа»");
    expect(state.description).toBe("Без этого фильтра найдётся 21 эфир.");
    expect(state.widen).toEqual({
      label: "Убрать фильтр «Проект: Золотая школа»",
      href: "/webinars?tense=past&topic=genetics",
    });
  });

  it("EARS-9: when no single removal finds events, the state says so, offers no widening and keeps «Сбросить фильтры» (#2786)", async () => {
    const { matching } = reads(0, 0);
    const state = await emptyFeedState(
      { kind: ["lecture"], nmo: "true" },
      { ...DOCTOR_EMPTY, matching },
    );
    expect(state).toEqual({
      title: "По выбранным фильтрам событий нет",
      description: "Сбросьте фильтры, чтобы увидеть всю ленту.",
      widen: null,
      reset: { label: "Сбросить фильтры", href: "/events" },
    });
  });

  it("EARS-9: under the LD-9 fall-back an empty explicit «Моя и смежные» is a facet the visitor set — the state offers «Сбросить фильтры»", async () => {
    const { matching } = reads();
    const state = await emptyFeedState(
      { specialty: "mine-and-adjacent" },
      { ...DOCTOR_EMPTY, matching, defaultScopeEmpty: true },
    );
    expect(state.reset).toEqual({ label: "Сбросить фильтры", href: "/events" });
  });

  it("EARS-9: a failed widen read counts nothing for its facet — the next facet is asked (#2786)", async () => {
    const { matching } = reads(null, 5);
    const state = await emptyFeedState(
      { format: ["offline"], city: ["Казань"] },
      { ...DOCTOR_EMPTY, matching },
    );
    expect(state.title).toBe("Нет событий по фильтру «Город: Казань»");
    expect(state.description).toBe("Без этого фильтра найдётся 5 событий.");
  });

  it("EARS-9: a picked specialty with no match offers «Показать смежные специальности» with the adjacent count", async () => {
    const { asked, matching } = reads(2);
    const state = await emptyFeedState(
      { specialty: ["cardiology"], format: ["offline"] },
      { ...DOCTOR_EMPTY, matching },
    );
    expect(asked).toEqual([{ specialty: undefined, format: ["offline"] }]);
    expect(state.description).toBe(
      "В вашей и смежных специальностях найдётся 2 события.",
    );
    expect(state.widen?.label).toBe("Показать смежные специальности");
    expect(state.widen?.href).toBe("/events?format=offline");
  });

  it("EARS-9: when dropping the picked specialty falls back to every specialty (LD-9), no adjacent-areas offer — the next applied facet is weakened", async () => {
    const { asked, matching } = reads(
      { matching: 40, defaultScopeEmpty: true },
      3,
    );
    const state = await emptyFeedState(
      { specialty: ["osteopathy"], format: ["offline"] },
      { ...DOCTOR_EMPTY, matching },
    );
    expect(asked).toEqual([
      { specialty: undefined, format: ["offline"] },
      { specialty: ["osteopathy"], format: undefined },
    ]);
    expect(state.title).toBe("Нет событий по фильтру «Формат: Очно»");
    expect(state.description).toBe("Без этого фильтра найдётся 3 события.");
    expect(state.widen).toEqual({
      label: "Убрать фильтр «Формат: Очно»",
      href: "/events?specialty=osteopathy",
    });
    expect(JSON.stringify(state)).not.toMatch(/смежн/);
  });

  it("EARS-9: a picked specialty is named «Специальность: <name>» by the first picked specialty (canvas facetChips)", async () => {
    const names: Record<string, string> = {
      neurology: "Неврология",
      cardiology: "Кардиология",
    };
    const state = await emptyFeedState(
      { specialty: ["neurology", "cardiology"] },
      {
        ...DOCTOR_EMPTY,
        specialtyName: (code) => names[code],
        matching: reads(7).matching,
      },
    );
    expect(state.title).toBe(
      "Нет событий по фильтру «Специальность: Неврология»",
    );
  });

  it("EARS-9: a picked specialty the specialty book does not name is named by its code", async () => {
    const state = await emptyFeedState(
      { specialty: ["x-unknown"] },
      { ...DOCTOR_EMPTY, matching: reads(1).matching },
    );
    expect(state.title).toBe(
      "Нет событий по фильтру «Специальность: x-unknown»",
    );
  });

  it("EARS-9: an Academy topic chip comes first and offers «Показать все темы»", async () => {
    const { matching } = reads(4);
    const state = await emptyFeedState(
      { project: ["orto"], topic: ["metrics"] },
      {
        ...ACADEMY_EMPTY,
        titles: {
          topic: [
            { slug: "metrics", title: "Медико-биологические науки", count: 0 },
          ],
        },
        matching,
      },
    );
    expect(state.title).toBe(
      "Нет эфиров по фильтру «Тема: Медико-биологические науки»",
    );
    expect(state.widen).toEqual({
      label: "Показать все темы",
      href: "/webinars?project=orto",
    });
  });

  it("EARS-9: only the host's own facet keys are widen candidates — a crafted foreign key makes no chip and no read (#2786)", async () => {
    const { asked, matching } = reads(6);
    const state = await emptyFeedState(
      {
        format: ["offline"],
        kind: ["lecture"],
        city: ["Казань"],
        nmo: "true",
        q: "x",
        expert: ["ivanov"],
      },
      { ...ACADEMY_EMPTY, matching },
    );
    expect(asked).toEqual([
      {
        format: ["offline"],
        kind: ["lecture"],
        city: ["Казань"],
        nmo: "true",
        q: "x",
        expert: undefined,
      },
    ]);
    expect(state.title).toBe("Нет эфиров по фильтру «Эксперт: ivanov»");
  });

  it("EARS-9: an Academy page whose only facet is a foreign key reads the plain empty feed (#2786)", async () => {
    const { asked, matching } = reads();
    const state = await emptyFeedState(
      { format: ["offline"] },
      { ...ACADEMY_EMPTY, matching },
    );
    expect(state).toEqual({
      title: "Эфиров нет",
      description: "",
      widen: null,
      reset: null,
    });
    expect(asked).toEqual([]);
  });

  it("EARS-9: a facet with several values selected is passed over without a read — dropping one value cannot widen (#2786)", async () => {
    const { asked, matching } = reads(0, 0);
    const state = await emptyFeedState(
      { format: ["offline", "online"], kind: ["lecture"] },
      { ...DOCTOR_EMPTY, matching },
    );
    expect(asked).toEqual([{ format: ["offline", "online"], kind: undefined }]);
    expect(state.title).toBe("По выбранным фильтрам событий нет");
    expect(state.widen).toBeNull();
  });

  it("EARS-9: a crafted URL with many facets makes at most MAX_WIDEN_READS widen reads, then offers no widening (#2786)", async () => {
    const { asked, matching } = reads(0, 0, 0, 0, 9, 9, 9);
    const state = await emptyFeedState(
      {
        specialty: ["cardiology"],
        format: ["offline"],
        kind: ["lecture"],
        city: ["Казань"],
        nmo: "true",
        q: "x",
      },
      { ...DOCTOR_EMPTY, matching },
    );
    expect(MAX_WIDEN_READS).toBe(4);
    expect(asked).toHaveLength(MAX_WIDEN_READS);
    expect(state.title).toBe("По выбранным фильтрам событий нет");
    expect(state.widen).toBeNull();
  });

  it("NEW: a kind chip names the kind by its title", async () => {
    const state = await emptyFeedState(
      { kind: ["lecture"] },
      {
        ...DOCTOR_EMPTY,
        titles: { kind: [{ slug: "lecture", title: "Лекция", count: 0 }] },
        matching: reads(1).matching,
      },
    );
    expect(state.title).toBe("Нет событий по фильтру «Вид события: Лекция»");
  });

  it("EARS-7: an applied kind the read does not offer (a retired kind with no event in this reading) is named by the kind dictionary, never by its raw slug", async () => {
    const state = await emptyFeedState(
      { kind: ["vebinar"] },
      {
        ...DOCTOR_EMPTY,
        titles: {},
        kinds: [{ slug: "vebinar", title: "Вебинар" }],
        matching: reads(2).matching,
      },
    );
    expect(state.title).toBe("Нет событий по фильтру «Вид события: Вебинар»");
    expect(state.widen?.label).toBe("Убрать фильтр «Вид события: Вебинар»");
  });

  it("EARS-9: no facet ⇒ the plain empty feed, no action, no widen read", async () => {
    const { asked, matching } = reads();
    const state = await emptyFeedState({}, { ...ACADEMY_EMPTY, matching });
    expect(state.title).toBe("Эфиров нет");
    expect(state.widen).toBeNull();
    expect(state.reset).toBeNull();
    expect(asked).toEqual([]);
  });
});

describe("the page's one today (wave-2 gate §4.3 D10)", () => {
  const page = {
    today: "2026-10-07",
    cards: [],
    horizon: {
      from: "2026-10-05",
      to: "2026-11-02",
      nextCount: null,
      nextFrom: null,
    },
    remaining: 0,
    nextBatch: 0,
    facetOptions: {},
    matching: 0,
  };

  it("D10: the page takes the api's today from the feed read — not the extent, not the clock", () => {
    const clock = new Date("2026-12-31T12:00:00.000Z");
    expect(pageTodayOf({ ok: true, value: page }, clock)).toBe("2026-10-07");
  });

  it("D10: only a failed feed read falls back to the МСК day of the page clock", () => {
    // 22:30 UTC on 7 Oct is 01:30 МСК on 8 Oct.
    expect(
      pageTodayOf({ ok: false }, new Date("2026-10-07T22:30:00.000Z")),
    ).toBe("2026-10-08");
  });
});

describe("feedReadsEmpty — no empty state while matches lie beyond (#1973)", () => {
  it("an extent with no cards and nothing beyond is empty", () => {
    expect(feedReadsEmpty({ cards: [], remaining: 0 })).toBe(true);
  });

  it("an extent with no cards but matches beyond is NOT empty — «Показать ещё» leads to them", () => {
    expect(feedReadsEmpty({ cards: [], remaining: 8 })).toBe(false);
  });

  it("an extent holding cards is never empty", () => {
    expect(feedReadsEmpty({ cards: [card()], remaining: 0 })).toBe(false);
  });
});

describe("in-person events in the time of their city (004 EARS-12, #2547)", () => {
  const zones = ["Europe/Moscow", "Asia/Vladivostok", "America/New_York"];
  const inPerson = (
    id: string,
    startsAt: string,
    venueTimeZone: string | null,
    patch: Partial<EventsFeedCard> = {},
  ) =>
    card({
      id,
      slug: id,
      startsAt,
      format: "offline",
      venueTimeZone,
      ...patch,
    });
  const itemsOf = (
    cards: readonly EventsFeedCard[],
    viewerZone: string,
    tense: "upcoming" | "past" = "upcoming",
  ) =>
    buildFeedItems(cards, {
      tense,
      viewerZone,
      registeredSlugs: new Set(),
      routes: { eventPage: "/events" },
      copy: FEED_COPY,
    });

  it.each(zones)(
    "004 EARS-12: the card reads 10:00 МСК+7 on the city's day for a viewer in %s, and names the city",
    (zone) => {
      expect(
        itemsOf(
          [
            inPerson("vvo", "2027-04-23T00:00:00.000Z", "Asia/Vladivostok", {
              city: "Владивосток",
            }),
          ],
          zone,
        )[0],
      ).toMatchObject({
        time: "10:00",
        tzLabel: "МСК+7",
        groupKey: "2027-04-23",
        city: "Владивосток",
      });
    },
  );

  it("004 EARS-12: a day is ordered live first, then by the time shown; the past list is the reverse", () => {
    const novosibirsk = inPerson(
      "nsk",
      "2027-04-24T05:30:00.000Z",
      "Asia/Novosibirsk",
    );
    const moscow = inPerson("msk", "2027-04-24T07:00:00.000Z", "Europe/Moscow");
    const live = inPerson("live", "2027-04-24T15:00:00.000Z", null, {
      state: "live",
    });
    const ids = (tense: "upcoming" | "past", cards: EventsFeedCard[]) =>
      itemsOf(cards, "Europe/Moscow", tense).map((item) => item.id);
    expect(ids("upcoming", [novosibirsk, moscow, live])).toEqual([
      "live",
      "msk",
      "nsk",
    ]);
    expect(ids("past", [moscow, novosibirsk])).toEqual(["nsk", "msk"]);
  });

  it("004 EARS-12: the strip names the end in the zone of the city with the label of the start", () => {
    const meta = (viewerZone: string) =>
      liveStripView(
        [
          {
            eventId: "e",
            slug: "berlin",
            title: "Берлин",
            school: "Школа",
            href: "/events/berlin",
            // Berlin's clocks go forward between the start and the end.
            startsAt: "2027-03-27T22:00:00.000Z",
            endsAt: "2027-03-28T07:00:00.000Z",
            format: "offline",
            venueTimeZone: "Europe/Berlin",
            presenceCount: null,
            viewerIsRegistered: false,
          },
        ],
        { viewerZone, routes: { eventPage: "/events" }, copy: FEED_COPY },
      ).strips[0]!.meta;
    for (const zone of zones) expect(meta(zone)).toContain("09:00 МСК−2");
  });
});
