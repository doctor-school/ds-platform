import { render, screen, cleanup, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { WebinarCard } from "./webinar-card";

afterEach(cleanup);

/**
 * Neo-brutalist webinar listing card (004 EARS-8, source
 * `design-source/unit-event-card.dc.html`). The reusable listing UNIT: a
 * time-plate + content grid that carries the `UpcomingBroadcastCard` choose-set
 * (date + time МСК, school kicker, title, specialty chips, speakers) and links
 * the whole card to its event page. Off-scale canvas geometry (196px time
 * column, 56px time) lives here in the design-system SoT, not in app code
 * (the arbitrary-value + rhythm gates are app-scoped). jsdom pins the content
 * contract + the block-link + the live signal.
 */

const BASE = {
  href: "/webinars/ahilles-plastika",
  time: "19:00",
  tzLabel: "МСК",
  dateLabel: "16 июля · ср",
  school: "Школа травматологии и ортопедии",
  title: "Пластика ахиллова сухожилия: разбор клинических случаев",
  specialties: ["Травматология", "Ортопедия"],
  speakers: [{ name: "Анна Соколова" }, { name: "Михаил Верещагин" }],
};

describe("WebinarCard — content set (EARS-8)", () => {
  it("EARS-8: carries the full choose-set — time+МСК, date, school, title, specialties, speakers", () => {
    render(<WebinarCard {...BASE} />);
    expect(screen.getByText("19:00")).toBeInTheDocument();
    expect(screen.getByText("МСК")).toBeInTheDocument();
    expect(screen.getByText("16 июля · ср")).toBeInTheDocument();
    expect(screen.getByText(BASE.school)).toBeInTheDocument();
    expect(screen.getByText(BASE.title)).toBeInTheDocument();
    // Both specialties render as chips.
    expect(screen.getByText("Травматология")).toBeInTheDocument();
    expect(screen.getByText("Ортопедия")).toBeInTheDocument();
    // Both speakers render by name.
    expect(screen.getByText("Анна Соколова")).toBeInTheDocument();
    expect(screen.getByText("Михаил Верещагин")).toBeInTheDocument();
  });

  it("EARS-8: the whole card is a single link to the event page", () => {
    render(<WebinarCard {...BASE} />);
    const link = screen.getByRole("link");
    expect(link).toHaveAttribute("href", BASE.href);
    // The title is the accessible label of that (stretched) link, and the whole
    // card is the affordance (the link's `::after` overlays the card).
    expect(within(link).getByText(BASE.title)).toBeInTheDocument();
  });

  it("EARS-8: renders no specialty chip row when there are no specialties", () => {
    const { container } = render(<WebinarCard {...BASE} specialties={[]} />);
    // The two seed chips are gone; the title still renders.
    expect(screen.queryByText("Травматология")).toBeNull();
    expect(screen.getByText(BASE.title)).toBeInTheDocument();
    expect(container.querySelector("a")).not.toBeNull();
  });
});

describe("WebinarCard — geometry + tokens (EARS-14)", () => {
  it("EARS-14: the desktop split is the 196px time-plate grid on a bordered, raised card", () => {
    const { container } = render(<WebinarCard {...BASE} />);
    // The geometry lives on the card ROOT container (the canvas `div`, not the
    // stretched title link) — the card is no longer a whole-card anchor.
    const root = container.firstElementChild as HTMLElement;
    // 196px time column + 1fr content, only at the layout (>900px) breakpoint.
    expect(root.className).toContain("layout:grid-cols-[196px_1fr]");
    // 2px structural border + the 6px elevation cast, token-only.
    expect(root.className).toContain("layout:border-2");
    expect(root.className).toContain("layout:shadow-lg");
    expect(root.className).toContain("bg-card");
  });

  it("EARS-14: the time plate uses the tint surface and the 56px display time token", () => {
    render(<WebinarCard {...BASE} />);
    const time = screen.getByText("19:00");
    // 56px desktop time = text-4xl token (40px mobile = text-3xl).
    expect(time.className).toContain("text-4xl");
    expect(time.className).toContain("tabular-nums");
  });
});

describe("004 EARS-8 WebinarCard — registered variant (canvas `registered`)", () => {
  it("EARS-8: the registered variant surfaces the «Вы записаны» marker — success-hued ✓ + AA ink label", () => {
    render(<WebinarCard {...BASE} registered registeredLabel="Вы записаны" />);
    const marker = screen.getByText("Вы записаны");
    expect(marker).toBeInTheDocument();
    // The #270 AA remap: the LABEL is card-safe ink (canvas green.500 is 3.68:1
    // on the light card — sub-AA); only the decorative ✓ keeps the success hue.
    expect(marker.className).toContain("text-foreground");
    const glyph = marker.querySelector("[aria-hidden]");
    expect(glyph?.className).toContain("text-success");
    // An at-a-glance state signal, not decoration — mirrors the live signal.
    expect(marker.getAttribute("role")).toBe("status");
  });

  it("EARS-8: an unregistered card carries no registered marker", () => {
    render(<WebinarCard {...BASE} registeredLabel="Вы записаны" />);
    expect(screen.queryByText("Вы записаны")).toBeNull();
  });

  it("EARS-8: the marker never renders without its catalog label (no hardcoded copy)", () => {
    const { container } = render(<WebinarCard {...BASE} registered />);
    // No label prop → no marker element at all (copy comes from the catalog,
    // EARS-13 — the component ships no user-facing string of its own).
    expect(container.querySelector("[data-registered-marker]")).toBeNull();
  });
});

describe("WebinarCard — live variant (EARS-9)", () => {
  it("EARS-9: the live variant surfaces the «В эфире» signal", () => {
    render(<WebinarCard {...BASE} live liveLabel="В эфире" />);
    // The live label appears (desktop sticker / mobile inline tag share the copy).
    expect(screen.getAllByText("В эфире").length).toBeGreaterThan(0);
  });

  it("EARS-9: a scheduled card shows no live signal", () => {
    render(<WebinarCard {...BASE} liveLabel="В эфире" />);
    expect(screen.queryByText("В эфире")).toBeNull();
  });
});

describe("020 EARS-31 / 004 EARS-21 WebinarCard — cancelled mark (canvas unit-event-card-cancel)", () => {
  it("EARS-31: a cancelled card carries the badge inside the time plate, the struck time and the muted card together", () => {
    const { container } = render(
      <WebinarCard {...BASE} cancelled cancelledLabel="Отменено" />,
    );
    const card = container.firstElementChild as HTMLElement;
    expect(card).toHaveAttribute("data-cancelled");
    // One badge, inside the time plate on every width — never a sticker
    // poking above the card edge (the owner-flagged clipping defect).
    const badges = screen.getAllByText("Отменено");
    expect(badges).toHaveLength(1);
    const plate = card.querySelector("[data-time-plate]") as HTMLElement;
    expect(plate.contains(badges[0]!)).toBe(true);
    expect(badges[0]!.className).not.toMatch(/layout:hidden|-top-/);
    expect(badges[0]!.className).toContain("bg-foreground");
    expect(badges[0]!.className).toContain("text-background");
    // Struck time.
    expect(screen.getByText("19:00").className).toContain("line-through");
    // Muted card: the past plate and a muted title.
    expect(plate.className).toContain("bg-muted");
    expect(screen.getByRole("link", { name: BASE.title }).className).toContain(
      "text-muted-foreground",
    );
  });

  it("EARS-31: a cancelled card renders no live signal, CTA, sign-up proof, registered marker, cost or seats", () => {
    render(
      <WebinarCard
        {...BASE}
        cancelled
        cancelledLabel="Отменено"
        live
        liveLabel="В эфире"
        ctaHref="/webinars/ahilles-plastika/room"
        ctaLabel="Войти в эфир"
        signUpCount={12}
        signUpLabel="записались"
        registered
        registeredLabel="Вы записаны"
        pulCost={5}
        pulCostLabel="5 Pul"
        seatsLeft={3}
        seatsLeftLabel="3 места"
      />,
    );
    for (const text of [
      "В эфире",
      "Войти в эфир",
      "Вы записаны",
      "5 Pul",
      "3 места",
    ]) {
      expect(screen.queryByText(text)).toBeNull();
    }
    expect(screen.queryByText(/записались/)).toBeNull();
    // The title stays the one link, to the cancelled page.
    expect(screen.getAllByRole("link")).toHaveLength(1);
  });

  it("EARS-31: the cancelled mark never renders without its catalog label (no hardcoded copy)", () => {
    const { container } = render(<WebinarCard {...BASE} cancelled />);
    expect(container.querySelector("[data-cancelled-badge]")).toBeNull();
  });
});

describe("014 EARS-11 WebinarCard — archive variant", () => {
  it("EARS-11: the past canvas variant is muted and exposes an explicit recording CTA", () => {
    const { container } = render(
      <WebinarCard
        {...BASE}
        variant="past"
        recordingLabel="Запись готовится"
        ctaHref={BASE.href}
        ctaLabel="Смотреть запись ↗"
      />,
    );

    // Muted through full-strength muted tokens on the time plate — never a
    // whole-card opacity, which drops the plate ink below WCAG AA (#2565).
    const card = container.firstElementChild as HTMLElement;
    expect(card.className).not.toMatch(/\bopacity-/);
    const plate = card.querySelector("[data-time-plate]") as HTMLElement;
    expect(plate.className).toContain("bg-muted");
    expect(plate.className).not.toContain("bg-tint");
    for (const ink of plate.querySelectorAll(
      "[class*='text-tint-foreground']",
    )) {
      throw new Error(`past plate still carries tint ink: ${ink.className}`);
    }
    expect(screen.getByText("Запись готовится").className).toContain(
      "text-muted-foreground",
    );
    expect(screen.getByText("Запись готовится")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Смотреть запись ↗" }),
    ).toHaveAttribute("href", BASE.href);
  });
});

/**
 * 006 EARS-6 — the «мои события» room-entry front door on the listing card. On a
 * registered + `live` event the card hosts a secondary room-entry CTA («Войти в
 * эфир», routing to `/webinars/:slug/room`) ALONGSIDE the whole-card link to the
 * event page. The canvas (`unit-event-card.dc.html`) never nests that CTA inside the
 * card link — the card root is a container, the title is a stretched link, and the
 * CTA is a sibling — so the affordance is added without an anchor nested in an
 * anchor (an invalid, a11y-hostile structure). The CTA copy is caller-injected
 * (catalog-sourced, EARS-10) — the primitive ships no user-facing string.
 */
describe("006 EARS-6 WebinarCard — room-entry CTA slot (no nested anchor)", () => {
  const LIVE = { ...BASE, live: true, liveLabel: "В эфире" } as const;
  const ROOM = "/webinars/ahilles-plastika/room";

  it("EARS-6: renders the room-entry CTA linking to the room when ctaHref + ctaLabel are given", () => {
    render(<WebinarCard {...LIVE} ctaHref={ROOM} ctaLabel="Войти в эфир" />);
    const cta = screen.getByRole("link", { name: "Войти в эфир" });
    expect(cta).toHaveAttribute("href", ROOM);
  });

  it("EARS-6: the room CTA is a SIBLING of the event-page link — never an anchor nested inside another anchor", () => {
    const { container } = render(
      <WebinarCard {...LIVE} ctaHref={ROOM} ctaLabel="Войти в эфир" />,
    );
    // No anchor anywhere in the card is a descendant of another anchor.
    for (const anchor of Array.from(container.querySelectorAll("a"))) {
      expect(anchor.parentElement?.closest("a")).toBeNull();
    }
  });

  it("EARS-6: with a CTA the card exposes exactly two links — the event page and the room — both reachable", () => {
    render(<WebinarCard {...LIVE} ctaHref={ROOM} ctaLabel="Войти в эфир" />);
    const hrefs = screen
      .getAllByRole("link")
      .map((l) => l.getAttribute("href"));
    expect(hrefs).toHaveLength(2);
    expect(hrefs).toContain(BASE.href); // the stretched card link → event page
    expect(hrefs).toContain(ROOM); // the room-entry CTA
  });

  it("EARS-6: renders no CTA without its catalog label (no dead control, no hardcoded copy)", () => {
    render(<WebinarCard {...LIVE} ctaHref={ROOM} />);
    // Only the card's own event-page link — no CTA element without its label.
    expect(screen.getAllByRole("link")).toHaveLength(1);
  });

  it("EARS-6: a card given no ctaHref stays a single link (back-compat listing card)", () => {
    render(<WebinarCard {...BASE} />);
    expect(screen.getAllByRole("link")).toHaveLength(1);
  });
});

/**
 * 019 EARS-2 — the shared card widened to the full doctor-feed format
 * vocabulary. This is the spec's Verification row 2: the route-independent
 * shared-card proof (all five formats distinguishable, sign-up count in every
 * state, offline city and seats, a zero cost rendering no cost chip, no rouble
 * string). Route mounting and screen-local tree checks belong to #1516.
 */
const FORMAT_KICKERS = [
  "Вебинар",
  "Разбор",
  "Doctor Club",
  "Подкаст",
  "Конгресс",
] as const;

const FEED = {
  ...BASE,
  kindLabel: "Вебинар",
  format: "online" as const,
  formatLabel: "Онлайн",
  nmoLabel: "НМО · 2 ЗЕТ",
  pulCost: 120,
  pulCostLabel: "120 Pul",
  signUpCount: 128,
  signUpLabel: "Коллег записались",
};

describe("019 EARS-2 WebinarCard — the five formats", () => {
  it("019 EARS-2.1: each of the five formats reads from the time-plate kicker, per the canvas card contract", () => {
    const kickers = new Set<string>();

    for (const kicker of FORMAT_KICKERS) {
      const { container } = render(
        <WebinarCard {...FEED} kindLabel={kicker} />,
      );
      const el = container.querySelector("[data-event-format-kicker]");
      expect(el, `no kicker rendered for «${kicker}»`).not.toBeNull();
      expect(el!.textContent).toBe(kicker);
      // The participation format is its own mark (#4803), never part of the kind kicker.
      expect(el!.querySelector("[data-event-format-mark]")).toBeNull();
      kickers.add(el!.textContent!);
      cleanup();
    }

    expect(kickers.size).toBe(5);
  });

  it("019 EARS-2.2: the format kicker never renders without its catalog label (no hardcoded copy)", () => {
    const { container } = render(<WebinarCard {...BASE} />);
    expect(container.querySelector("[data-event-format-kicker]")).toBeNull();
  });

  it("019 EARS-2.3: НМО renders as a chip only — never as the card's heading", () => {
    const { container } = render(<WebinarCard {...FEED} />);
    const chip = screen.getByText("НМО · 2 ЗЕТ");
    expect(chip.getAttribute("data-event-nmo")).toBe("");
    // It lives in the ONE chip row — not in a badge row of its own.
    expect(chip.closest("[data-event-chips]")).not.toBeNull();
    expect(container.querySelector("[data-nmo-badge]")).toBeNull();
    // The card's only heading is its title link, and it says nothing about НМО.
    expect(screen.getByRole("heading").textContent).toBe(BASE.title);
  });
});

describe("019 EARS-2 WebinarCard — cost, sign-ups, offline city and seats", () => {
  it("019 EARS-2.4: a zero Pul cost renders no cost chip and no rouble string", () => {
    const { container } = render(<WebinarCard {...FEED} pulCost={0} />);
    expect(screen.queryByText("120 Pul")).toBeNull();
    expect(container.querySelector("[data-event-cost]")).toBeNull();
    expect(container.textContent).not.toMatch(/₽|руб/i);
  });

  it("019 EARS-2.5: a priced event reads in Pul and never in roubles", () => {
    const { container } = render(<WebinarCard {...FEED} />);
    expect(screen.getByText("120 Pul")).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/₽|руб/i);
  });

  it("019 EARS-2.6: the sign-up count renders in EVERY card state", () => {
    const states = [
      { name: "normal", props: {} },
      { name: "live", props: { live: true, liveLabel: "В эфире" } },
      {
        name: "registered",
        props: { registered: true, registeredLabel: "Вы записаны" },
      },
      {
        name: "sold out",
        props: { seatsLeft: 0, soldOutLabel: "мест не осталось" },
      },
      {
        name: "past with a recording",
        props: {
          variant: "past" as const,
          recordingLabel: "Есть запись",
          ctaHref: BASE.href,
          ctaLabel: "Смотреть запись ↗",
        },
      },
    ];

    for (const state of states) {
      const { container } = render(<WebinarCard {...FEED} {...state.props} />);
      const count = container.querySelector("[data-signup-count]");
      expect(
        count,
        `sign-up count missing in the «${state.name}» state`,
      ).not.toBeNull();
      expect(count!.textContent).toContain("128");
      cleanup();
    }
  });

  it("019 EARS-2.6: the sign-up chip reads the label first and the count after a colon (#2617)", () => {
    const { container } = render(<WebinarCard {...FEED} />);
    const count = container.querySelector("[data-signup-count]");
    expect(count!.textContent).toBe(
      `${FEED.signUpLabel}:\u00a0${FEED.signUpCount}`,
    );
  });

  it("019 EARS-2.6: without a label the sign-up chip is the bare count", () => {
    const { signUpLabel: _label, ...unlabelled } = FEED;
    const { container } = render(<WebinarCard {...unlabelled} />);
    const count = container.querySelector("[data-signup-count]");
    expect(count!.textContent).toBe(String(FEED.signUpCount));
  });

  it("019 EARS-2.7: an offline event carries its city and its remaining seats", () => {
    const { container } = render(
      <WebinarCard
        {...FEED}
        kindLabel="Doctor Club"
        format="offline"
        formatLabel="Очно"
        city="Казань"
        seatsLeft={12}
        seatsLeftLabel="мест осталось"
      />,
    );
    // 019 EARS-2 (Amendment 2026-12-17) — the city stands inside the format
    // mark («Очно · Казань»); there is no separate city chip any more.
    const mark = container.querySelector("[data-event-format-mark]");
    expect(mark?.textContent).toBe("Очно · Казань");
    const venue = container.querySelector("[data-event-city]");
    expect(venue?.getAttribute("data-event-city")).toBe("Казань");
    expect(venue?.closest("[data-event-format-mark]")).toBe(mark);
    expect(
      container.querySelector("[data-event-chips]")?.textContent,
    ).not.toContain("Казань");
    expect(
      container.querySelector("[data-event-seats]")?.textContent,
    ).toContain("12");
  });

  it("019 EARS-2.8: a hybrid congress spanning dates still carries its city and seats", () => {
    const { container } = render(
      <WebinarCard
        {...FEED}
        kindLabel="Конгресс"
        format="hybrid"
        formatLabel="Очно и онлайн"
        // The date SPAN rides the time-plate sub-label (canvas «14–15 ноября»).
        dateLabel="14–15 ноября"
        city="Москва"
        seatsLeft={40}
        seatsLeftLabel="мест осталось"
      />,
    );
    expect(screen.getByText("14–15 ноября")).toBeInTheDocument();
    expect(
      container.querySelector("[data-event-format-kicker]")?.textContent,
    ).toBe("Конгресс");
    expect(
      container.querySelector("[data-event-format-mark]")?.textContent,
    ).toBe("Очно и онлайн · Москва");
    expect(
      container.querySelector("[data-event-seats]")?.textContent,
    ).toContain("40");
  });

  it("019 EARS-2: the format mark keeps the canvas spacing — framed 2px above and 10px below, online 6px below", () => {
    const spacing = (format: "online" | "offline" | "hybrid") => {
      const { container, unmount } = render(
        <WebinarCard {...FEED} format={format} formatLabel="Формат" />,
      );
      const cls = container
        .querySelector("[data-event-format-mark]")!
        .className.split(/\s+/)
        .filter((c) => /^m[tb]-/.test(c))
        .sort();
      unmount();
      return cls;
    };
    expect(spacing("offline")).toEqual(["mb-2.5", "mt-0.5"]);
    expect(spacing("hybrid")).toEqual(["mb-2.5", "mt-0.5"]);
    expect(spacing("online")).toEqual(["mb-1.5"]);
  });

  it("019 EARS-2.9: zero remaining seats reads «мест не осталось» in the chip row, with no seat count", () => {
    const { container } = render(
      <WebinarCard
        {...FEED}
        kindLabel="Doctor Club"
        format="offline"
        formatLabel="Очно"
        city="Казань"
        seatsLeft={0}
        seatsLeftLabel="мест осталось"
        soldOutLabel="мест не осталось"
      />,
    );
    const chip = screen.getByText("мест не осталось");
    expect(chip.getAttribute("data-sold-out")).toBe("");
    // It is a chip in the ONE row, not a standalone announced element.
    expect(chip.closest("[data-event-chips]")).not.toBeNull();
    expect(chip.getAttribute("role")).toBeNull();
    expect(container.querySelector("[data-event-seats]")).toBeNull();
    // A sold-out event stays readable — its event-page link is untouched.
    expect(screen.getByRole("link")).toHaveAttribute("href", BASE.href);
  });

  it("019 EARS-2.10: no rendered string states who finances the event", () => {
    const { container } = render(
      <WebinarCard
        {...FEED}
        kindLabel="Doctor Club"
        format="offline"
        formatLabel="Очно"
        city="Казань"
        seatsLeft={5}
        seatsLeftLabel="мест осталось"
        registered
        registeredLabel="Вы записаны"
      />,
    );
    expect(container.textContent).not.toMatch(
      /спонсор|при поддержке|финанс|партнёр|партнер|инвестор/i,
    );
  });
});

/**
 * 004 EARS-12 (Amendment 2026-10-02) — a hybrid event shows its time in the
 * viewer's zone like an online one, and additionally states the start in the
 * VENUE's local time, labelled with the venue zone. The approved events-feed
 * canvas (#2076) draws that line under the date on the time plate; the card
 * gives it its own slot instead of borrowing the recording line, which belongs
 * to past events only.
 */
describe("004 EARS-12 WebinarCard — hybrid venue-local time slot", () => {
  const VENUE = "На площадке 16:00 GMT+7";

  it("004 EARS-12.1: a hybrid card renders the venue-local time in its own slot under the date", () => {
    const { container } = render(
      <WebinarCard {...BASE} tzLabel="GMT+3" venueTimeLabel={VENUE} />,
    );
    const slot = container.querySelector("[data-event-venue-time]");
    expect(slot).not.toBeNull();
    expect(slot!.textContent).toBe(VENUE);
    // Its own slot: not the recording line, and it sits after the date line.
    expect(container.querySelector("[data-event-recording]")).toBeNull();
    const date = screen.getByText(BASE.dateLabel);
    expect(
      date.compareDocumentPosition(slot!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("004 EARS-12.2: with no venue-local time the slot does not render (online / offline events)", () => {
    const { container } = render(<WebinarCard {...BASE} />);
    expect(container.querySelector("[data-event-venue-time]")).toBeNull();
  });

  it("004 EARS-12.3: a past hybrid card keeps the venue line alongside its recording line", () => {
    const { container } = render(
      <WebinarCard
        {...BASE}
        variant="past"
        venueTimeLabel={VENUE}
        recordingLabel="Запись · 90 мин"
      />,
    );
    expect(
      container.querySelector("[data-event-venue-time]")!.textContent,
    ).toBe(VENUE);
    expect(container.querySelector("[data-event-recording]")!.textContent).toBe(
      "Запись · 90 мин",
    );
  });

  it("004 EARS-12.4: the recording line renders for past events only", () => {
    const { container } = render(
      <WebinarCard {...BASE} recordingLabel="Есть запись" />,
    );
    expect(container.querySelector("[data-event-recording]")).toBeNull();
    expect(screen.queryByText("Есть запись")).toBeNull();
  });
});

/**
 * 019 EARS-2 / EARS-17 (LD-12) — the event KIND (an editor-managed dictionary
 * title) and the participation FORMAT (online / offline / hybrid) are two
 * separate axes, so the card takes them as two props and renders them as two
 * parts of the time-plate label row («Мастер-класс · гибрид» on the canvas).
 */
describe("019 EARS-2 WebinarCard — the kind kicker and the format mark", () => {
  it("019 EARS-2.11: the format is its own mark under the time, above the kind kicker, which no longer carries it", () => {
    const { container } = render(
      <WebinarCard
        {...BASE}
        kindLabel="Мастер-класс"
        format="hybrid"
        formatLabel="Очно и онлайн"
      />,
    );
    const row = container.querySelector("[data-event-format-kicker]");
    expect(row!.textContent).toBe("Мастер-класс");
    const mark = container.querySelector("[data-event-format-mark]");
    expect(mark!.getAttribute("data-event-format-mark")).toBe("plate");
    expect(mark!.getAttribute("data-format")).toBe("hybrid");
    expect(mark!.querySelector("[data-event-format-label]")!.textContent).toBe(
      "Очно и онлайн",
    );
    expect(
      mark!.compareDocumentPosition(row!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(mark!.closest("[data-time-plate]")).not.toBeNull();
  });

  it("019 EARS-2.12: a kind without a format renders the kind alone, with no mark", () => {
    const { container } = render(
      <WebinarCard {...BASE} kindLabel="Конгресс" />,
    );
    const row = container.querySelector("[data-event-format-kicker]");
    expect(row!.textContent).toBe("Конгресс");
    expect(container.querySelector("[data-event-format-mark]")).toBeNull();
  });

  it("019 EARS-2.13: a format without its catalog word renders no mark (no hardcoded copy)", () => {
    const { container } = render(<WebinarCard {...BASE} format="offline" />);
    expect(container.querySelector("[data-event-format-mark]")).toBeNull();
  });

  it("019 EARS-2.14: a long kind title wraps inside the time plate instead of overflowing it", () => {
    const longKind =
      "Межрегиональная научно-практическая конференция с международным участием";
    const { container } = render(
      <WebinarCard
        {...BASE}
        kindLabel={longKind}
        format="offline"
        formatLabel="Очно"
      />,
    );
    const row = container.querySelector("[data-event-format-kicker]");
    expect(row!.textContent).toBe(longKind);
    expect(row!.className).toContain("break-words");
  });

  it("019 EARS-2: the online mark takes the kind kicker's ink, muted on past and cancelled cards", () => {
    for (const extra of [
      {},
      { variant: "past" as const },
      { cancelled: true, cancelledLabel: "Отменено" },
    ]) {
      const { container } = render(
        <WebinarCard
          {...BASE}
          {...extra}
          kindLabel="Вебинар"
          format="online"
          formatLabel="Онлайн"
        />,
      );
      const ink = (el: Element | null) =>
        el!.className
          .split(/\s+/)
          .filter((c) => /^text-(tint|muted)-foreground$/.test(c));
      const kicker = ink(container.querySelector("[data-event-format-kicker]"));
      expect(kicker).toHaveLength(1);
      expect(ink(container.querySelector("[data-event-format-mark]"))).toEqual(
        kicker,
      );
      cleanup();
    }
  });

  it("019 EARS-2: past and cancelled cards keep the same mark in muted ink", () => {
    for (const extra of [
      { variant: "past" as const },
      { cancelled: true, cancelledLabel: "Отменено" },
    ]) {
      const { container } = render(
        <WebinarCard
          {...BASE}
          {...extra}
          format="offline"
          formatLabel="Очно"
          city="Казань"
        />,
      );
      const mark = container.querySelector("[data-event-format-mark]")!;
      expect(mark.textContent).toBe("Очно · Казань");
      expect(mark.className).toContain("text-muted-foreground");
      cleanup();
    }
  });
});

describe("031 EARS-19 WebinarCard — one tab stop per card", () => {
  const past = {
    ...BASE,
    variant: "past" as const,
    ctaHref: BASE.href,
    ctaLabel: "Смотреть запись",
  };
  const tabStops = () =>
    screen.getAllByRole("link").filter((link) => link.tabIndex >= 0);

  it("031 EARS-19: with singleTabStop the button to the card's own page leaves the tab order and stays a link", () => {
    render(<WebinarCard {...past} singleTabStop />);
    expect(screen.getByRole("link", { name: "Смотреть запись" }).tabIndex).toBe(
      -1,
    );
    expect(tabStops()).toEqual([
      screen.getByRole("link", { name: BASE.title }),
    ]);
  });

  it("031 EARS-19: a button to another address keeps its tab stop, and so does every card without the option", () => {
    const { unmount } = render(
      <WebinarCard {...past} ctaHref="/webinars/x/room" singleTabStop />,
    );
    expect(tabStops()).toHaveLength(2);
    unmount();
    render(<WebinarCard {...past} />);
    expect(tabStops()).toHaveLength(2);
  });
});
