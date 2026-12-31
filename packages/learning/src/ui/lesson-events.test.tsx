// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LearningCoursePath, LearningLessonEvent } from "@ds/schemas";

import { CoursePath } from "./course-path";
import { buildPathView, sectionCurves, snakeGeometry } from "./path-view";
import { StepScreen } from "./step-screen";
import { CONFIG, ID, coursePath, lessonEvent, lessonRead, stubFetch, stubMatchMedia, videoStep } from "./__tests__/fixtures";

// 024 EARS-59, EARS-60 (#4839) — the events of a lesson on the course path and
// on the step screen, per `doctor-course.dc.html` and `doctor-lesson.dc.html`.

/** The shared course with `events` in the lesson of that 0-based index. */
function pathWith(events: LearningLessonEvent[], lesson = 1, over: Partial<LearningCoursePath> = {}): LearningCoursePath {
  const p = coursePath(over);
  p.modules[0]!.lessons[lesson]!.events = events;
  return p;
}

const recording = { state: "montage", primaryKind: "edited", secondaryKind: null, posterUrl: null, expectedBy: null, durationSec: 5400 };

beforeEach(() => {
  stubMatchMedia(false);
  stubFetch({});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("024 EARS-59 — the events of a lesson on the path", () => {
  const show = (path: LearningCoursePath, registeredSlugs: string[] = []) =>
    render(<CoursePath courseSlug="kardio" config={CONFIG} initial={path} registeredSlugs={registeredSlugs} />);
  const events = () => [...document.querySelectorAll<HTMLElement>("[data-course-event]")];

  it("EARS-59: shows the events after the last step of their lesson, in the staff's order", () => {
    show(pathWith([lessonEvent({ slug: "b", title: "Конгресс" }), lessonEvent({ slug: "a", title: "Семинар врача" })]));
    const rows = [...document.querySelectorAll<HTMLElement>("[data-snake-row]")].map((r) => r.textContent ?? "");
    const at = (text: string) => rows.findIndex((r) => r.includes(text));
    expect(at("Памятка по ЭКГ")).toBeLessThan(at("Конгресс"));
    expect(at("Конгресс")).toBe(at("Семинар врача") - 1);
    expect(at("Семинар врача")).toBeLessThan(at("Итоговый тест"));
  });

  it("EARS-59: an event has its calendar leaf, kicker, title and a link named by them to the event page", () => {
    show(pathWith([lessonEvent({ city: "Москва" })]));
    const [ev] = events();
    expect(ev).toHaveTextContent("сен132025Семинар · Москва · сб, 10:00 МСКОсмотр коленного сустава");
    const link = within(ev!).getByRole("link");
    expect(link).toHaveAccessibleName("Семинар · Москва. Осмотр коленного сустава. 13 сентября 2025, 10:00 МСК");
    expect(link).toHaveAttribute("href", "/events/knee-seminar");
    // The canvas's line height: a tighter one cuts the underline off the third line.
    expect(link.parentElement).toHaveClass("leading-snug");
    const leaf = ev!.querySelector('a[aria-hidden="true"]');
    expect(leaf).toHaveAttribute("href", "/events/knee-seminar");
    expect(leaf).toHaveAttribute("tabindex", "-1");
  });

  it("024 EARS-25: on a phone a title in a right-aligned label is left-aligned by CSS alone, cut or not, so its «…» shows and its lines never move", () => {
    const cut = "Осмотр коленного сустава при острой травме: практический семинар с отработкой тестов Лахмана";
    // jsdom has no layout: this title is cut to its three lines.
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(function (this: HTMLElement) {
      return this.getAttribute("title") === cut ? 80 : 60;
    });
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(() => 60);
    // After the third step, on the right: the label is on the left, right-aligned.
    show(pathWith([lessonEvent({ title: cut }), lessonEvent({ slug: "b", title: "Конгресс" })]));
    for (const row of events()) {
      expect(row.lastElementChild).toHaveClass("text-right", "lg:text-left");
      const title = within(row).getByRole("link").parentElement!;
      expect(title).toHaveClass("max-lg:text-left");
      // Nothing measured in the browser changes it.
      expect(title).not.toHaveClass("lg:text-left");
      expect(title).not.toHaveClass("text-left");
    }
  });

  it("EARS-59: the leaf carries the year of the day it shows, in one colour in every state; only the day of a cancelled event is struck", () => {
    show(
      pathWith([
        lessonEvent({ slug: "a" }),
        lessonEvent({ slug: "b", state: "recorded", recording: undefined }),
        lessonEvent({ slug: "c", state: "cancelled" }),
        // 01:00 МСК on 1 January 2027, still 2026 by UTC.
        lessonEvent({ slug: "d", startsAt: "2026-12-31T22:00:00.000Z" }),
      ]),
    );
    const leaves = events().map((ev) => [...ev.querySelectorAll('a[aria-hidden="true"] > span > span')]);
    expect(leaves.map((leaf) => leaf.map((line) => line.textContent))).toEqual([
      ["сен", "13", "2025"],
      ["сен", "13", "2025"],
      ["сен", "13", "2025"],
      ["янв", "1", "2027"],
    ]);
    for (const [, , year] of leaves) {
      expect(year).toHaveClass("text-muted-foreground");
      expect(year).not.toHaveClass("line-through");
    }
    expect(leaves[2]![1]).toHaveClass("line-through");
  });

  it("024 EARS-25: on a phone the time has a line of its own, so the viewer's zone added after hydration grows no row", () => {
    show(pathWith([lessonEvent({ city: "Москва" })]));
    const time = within(events()[0]!).getByText("сб, 10:00 МСК");
    expect(time.previousElementSibling).toHaveProperty("tagName", "BR");
    expect(time.previousElementSibling).toHaveClass("lg:hidden");
  });

  it("EARS-59: a title takes at most three lines, hyphenated; the link keeps all of it in its tooltip and name", () => {
    const title = "Осмотр коленного сустава при острой травме: практический семинар с отработкой тестов Лахмана";
    show(pathWith([lessonEvent({ title })]));
    const link = within(events()[0]!).getByRole("link");
    expect(link).toHaveClass("line-clamp-3");
    expect(link.parentElement).toHaveClass("hyphens-auto");
    expect(link).toHaveAttribute("title", title);
    expect(link).toHaveAccessibleName(`Семинар. ${title}. 13 сентября 2025, 10:00 МСК`);
  });

  it.each([
    ["live", { state: "live" }, "Идёт сейчас", "Идёт сейчас"],
    ["cancelled", { state: "cancelled" }, "Отменено", "Отменено"],
    ["passed with a recording", { state: "recorded", recording }, "Есть запись", "Есть запись"],
    ["passed without one", { state: "recorded", recording: undefined }, "Прошло · без записи", "Прошло, без записи"],
  ] as const)("EARS-59: an event that is %s says so in words and in the link's name", (_n, card, word, name) => {
    show(pathWith([lessonEvent(card as Parameters<typeof lessonEvent>[0])]));
    expect(within(events()[0]!).getByText(word)).toBeInTheDocument();
    expect(within(events()[0]!).getByRole("link")).toHaveAccessibleName(
      `Семинар. Осмотр коленного сустава. 13 сентября 2025, 10:00 МСК. ${name}`,
    );
  });

  it("EARS-59: marks an event the doctor is registered for, and not a cancelled one", () => {
    show(pathWith([lessonEvent(), lessonEvent({ slug: "off", state: "cancelled" })]), ["knee-seminar", "off"]);
    expect(within(events()[0]!).getByText("✓ Вы записаны")).toBeInTheDocument();
    expect(within(events()[1]!).queryByText("✓ Вы записаны")).toBeNull();
  });

  it("EARS-59: an event beside locked steps carries no lock, and no event is an outline row or the current point", () => {
    show(pathWith([lessonEvent()], 2));
    expect(events()[0]).not.toHaveTextContent(/Закрыт|Откроется|Вы здесь/);
    expect(within(screen.getByRole("complementary")).queryByText(/Осмотр коленного/)).toBeNull();
    expect(screen.getByRole("link", { name: "Продолжить — урок 2" })).toHaveAttribute("href", `#node-${ID.s2}`);
  });

  it("EARS-59: the line passes an optional event and a branch leads to it; the steps keep their sides", () => {
    const nodes = (p: LearningCoursePath) => buildPathView(p).sections[0]!.nodes;
    const g = snakeGeometry(false);
    const plain = sectionCurves(nodes(coursePath()), g, null, null);
    const withEvent = sectionCurves(nodes(pathWith([lessonEvent()])), g, null, null);
    expect(plain.branch).toBe("");
    // Rows 1…3 are steps (96 each), the event's row is 136: its middle is 356.
    expect(withEvent.branch).toBe("M 96 356 L 148 356 ");
    expect(withEvent.locked).toContain("96 356");
    expect(withEvent.height).toBe(plain.height + 136);
    const xs = (d: string) => [...d.matchAll(/, (\d+) [\d.]+ (?=M|$)/g)].map((m) => Number(m[1]));
    expect(xs(withEvent.locked).filter((x) => x !== 96)).toEqual(xs(plain.locked));
  });

  it("EARS-59: the line reaches the event of the very last lesson, also with no node after it", () => {
    const nodes = buildPathView(pathWith([lessonEvent()], 2, { document: null })).sections[0]!.nodes;
    const c = sectionCurves(nodes, snakeGeometry(false), null, null);
    expect(c.branch).not.toBe("");
    expect(c.locked).toMatch(/96 452 $/);
  });
});

describe("024 EARS-60 — the events of a lesson on a step screen", () => {
  const show = (over: Parameters<typeof lessonRead>[0], registeredSlugs: string[] = [], step: ReturnType<typeof videoStep> | null = videoStep()) =>
    render(
      <StepScreen courseSlug="kardio" config={CONFIG} lesson={lessonRead(over)} stepId={ID.s2} step={step} registeredSlugs={registeredSlugs} />,
    );

  it("EARS-60: one event stands under «Событие к уроку» as the feed's card, with the optional sentence above it", () => {
    show({ events: [lessonEvent({ city: "Москва" })] }, ["knee-seminar"]);
    const section = screen.getByRole("region", { name: "Событие к уроку" });
    expect(section).toHaveTextContent("Участие по желанию: в зачёт урока не входит.");
    expect(within(section).getByRole("link", { name: /Осмотр коленного сустава/ })).toHaveAttribute("href", "/events/knee-seminar");
    expect(section).toHaveTextContent("13 сентября 2025 · сб");
    expect(section).toHaveTextContent("Вы записаны");
  });

  it("EARS-60: several events stand in order under «События к уроку», a passed one as the past card", () => {
    show({ events: [lessonEvent({ state: "recorded", recording: undefined }), lessonEvent({ slug: "b", title: "Конгресс" })] });
    const section = screen.getByRole("region", { name: "События к уроку" });
    expect(within(section).getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual([
      "Осмотр коленного сустава",
      "Конгресс",
    ]);
    expect(within(section).getAllByText(/Без записи/).length).toBeGreaterThan(0);
  });

  it("EARS-60/22: a guest and a locked step have the section; a lesson without events has none", () => {
    const guest = show({ signedIn: false, events: [lessonEvent()] }, [], null);
    expect(screen.getByRole("region", { name: "Событие к уроку" })).toBeInTheDocument();
    guest.unmount();
    const steps = lessonRead().steps.map((s) => ({ ...s, state: { status: "locked", reason: { kind: "previous" } } as const }));
    const locked = show({ steps, events: [lessonEvent()] }, [], null);
    expect(screen.getByRole("region", { name: "Событие к уроку" })).toBeInTheDocument();
    locked.unmount();
    show({});
    expect(screen.queryByRole("region", { name: /к уроку/ })).toBeNull();
  });
});
