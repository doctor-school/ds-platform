// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DoctorEventCard, LearningCoursePath, LearningLessonEvent } from "@ds/schemas";

import { CoursePath } from "./course-path";
import { buildPathView, sectionCurves, snakeGeometry } from "./path-view";
import { StepScreen } from "./step-screen";
import { CONFIG, ID, coursePath, lessonEvent, lessonRead, stubFetch, stubMatchMedia, videoStep } from "./__tests__/fixtures";

// 024 EARS-64 (#4880) — a required event on the course path, on the step screen
// and in the document block, per `doctor-course.dc.html` and `doctor-lesson.dc.html`.

type Standing = Partial<Pick<LearningLessonEvent, "attendance" | "awaitingReplacement" | "hasSubstitute">>;
const PASSED = { state: "recorded", recording: undefined } as Partial<DoctorEventCard>;

const required = (standing: Standing = {}, card: Partial<DoctorEventCard> = {}): LearningLessonEvent => ({
  ...lessonEvent(card),
  participation: "required",
  attendance: "not-recorded",
  ...standing,
});

function pathWith(events: LearningLessonEvent[], over: Partial<LearningCoursePath> = {}): LearningCoursePath {
  const p = coursePath(over);
  p.modules[0]!.lessons[1]!.events = events;
  return p;
}

const [MUST, MET, MISSED] = ["Участие обязательно", "✓ Вы участвовали", "Участие не отмечено"] as const;
const MARKS = [MUST, MET, MISSED];
const NOTE = {
  must: "Без участия курс не завершится. Урок можно пройти и без него.",
  met: "Участие в событии засчитано для завершения курса.",
  missed: "Курс завершится после участия. Урок можно пройти и без него.",
  awaiting: "Вместо отменённого события назначат другое. Урок можно пройти и без него.",
};
const PATH_NOTE = { missed: "Курс завершится после участия.", awaiting: "Вместо него назначат другое событие." };

interface Case {
  name: string;
  event: LearningLessonEvent;
  signedIn?: boolean;
  mark: string | null;
  cancelled?: boolean;
  pathNote?: string;
  note: string | null;
}
const CANCELLED = { state: "cancelled" } as const;
const CASES: Case[] = [
  { name: "ahead", event: required(), mark: MUST, note: NOTE.must },
  { name: "on air", event: required({}, { state: "live" }), mark: MUST, note: NOTE.must },
  { name: "ahead, a guest", event: required(), signedIn: false, mark: MUST, note: NOTE.must },
  { name: "passed, a guest", event: required({}, PASSED), signedIn: false, mark: MUST, note: NOTE.must },
  { name: "passed with a substitute, a guest", event: required({ hasSubstitute: true }, PASSED), signedIn: false, mark: null, note: null },
  { name: "met", event: required({ attendance: "recorded" }, PASSED), mark: MET, note: NOTE.met },
  { name: "met by hand while still ahead", event: required({ attendance: "recorded" }), mark: MET, note: NOTE.met },
  { name: "missed", event: required({}, PASSED), mark: MISSED, pathNote: PATH_NOTE.missed, note: NOTE.missed },
  { name: "missed, with a substitute", event: required({ hasSubstitute: true }, PASSED), mark: MISSED, pathNote: PATH_NOTE.missed, note: NOTE.missed },
  { name: "cancelled, nothing instead yet", event: required({ awaitingReplacement: true }, CANCELLED), cancelled: true, mark: MUST, pathNote: PATH_NOTE.awaiting, note: NOTE.awaiting },
  { name: "cancelled, replaced", event: required({ awaitingReplacement: false }, CANCELLED), cancelled: true, mark: MUST, note: NOTE.must },
  { name: "cancelled, with a substitute", event: required({ hasSubstitute: true }, CANCELLED), cancelled: true, mark: null, note: null },
  { name: "cancelled and met", event: required({ attendance: "recorded" }, CANCELLED), cancelled: true, mark: null, note: NOTE.met },
  { name: "met by another event", event: required({ attendance: "met-by-other", hasSubstitute: true }, PASSED), mark: null, note: null },
  { name: "ahead, met by another event", event: required({ attendance: "met-by-other" }), mark: null, note: null },
];

beforeEach(() => {
  stubMatchMedia(false);
  stubFetch({});
});
afterEach(() => vi.unstubAllGlobals());

const showPath = (path: LearningCoursePath) =>
  render(<CoursePath courseSlug="kardio" config={CONFIG} initial={path} />);
const rows = () => [...document.querySelectorAll<HTMLElement>("[data-course-event]")];

describe("024 EARS-64 — a required event on the path", () => {
  it.each(CASES)("024 EARS-64: $name — the mark, the note and the same words in the link's name", (c) => {
    showPath(pathWith([c.event], { signedIn: c.signedIn ?? true }));
    const row = within(rows()[0]!);
    const name = row.getByRole("link").getAttribute("aria-label")!;
    for (const mark of MARKS) {
      expect(row.queryByText(mark) !== null, mark).toBe(mark === c.mark);
      expect(name.includes(mark.replace("✓ ", "")), mark).toBe(mark === c.mark);
    }
    for (const note of Object.values(PATH_NOTE)) {
      expect(row.queryByText(note) !== null, note).toBe(note === c.pathNote);
      expect(name.includes(note.slice(0, -1)), note).toBe(note === c.pathNote);
    }
    expect(row.queryByText("Отменено") !== null).toBe(c.cancelled ?? false);
    expect(name).not.toMatch(/\.\./);
  });

  it("024 EARS-64: the leaf of an attended event takes the colours of a done step, a live one the live ones, a missed one is dim", () => {
    showPath(
      pathWith([
        required({ attendance: "recorded" }, { ...PASSED, slug: "a" }),
        required({}, { state: "live", slug: "b" }),
        required({}, { ...PASSED, slug: "c" }),
      ]),
    );
    const [done, live, missed] = rows().map((r) => r.querySelector("a[aria-hidden] > span")!);
    expect(done).toHaveClass("border-primary-action");
    expect(done!.firstElementChild).toHaveClass("bg-primary-action", "text-primary-foreground");
    expect(live!.firstElementChild).toHaveClass("bg-live");
    expect(missed).toHaveClass("border-faint");
    expect(missed!.firstElementChild).toHaveClass("bg-muted");
  });

  it("024 EARS-64: an optional event has no mark and no note, whatever its state", () => {
    showPath(pathWith([lessonEvent(PASSED), lessonEvent({ slug: "x", state: "cancelled" })]));
    for (const row of rows())
      expect(row).not.toHaveTextContent(/обязательн|участвовали|не отмечено|назначат|завершится/);
  });

  it("024 EARS-64: a required event is a node on the line, alternating sides with the steps; an optional one stays the branch", () => {
    const g = snakeGeometry(false);
    const nodes = buildPathView(pathWith([required(), lessonEvent({ slug: "opt" })])).sections[0]!.nodes;
    expect(nodes.map((n) => n.place).slice(0, 4)).toEqual([0, 1, 2, 4]);
    expect(nodes[2]!.events.map((e) => e.place)).toEqual([3, null]);
    const c = sectionCurves(nodes, g, null, null);
    // Three steps of 96 px, then the event's row of 160: its middle, on the left side of the axis.
    expect(c.locked).toContain(`${g.axis - g.offset} 368`);
    // One branch only, to the optional event below it.
    expect(c.branch).toBe("M 96 516 L 148 516 ");
  });

  it("024 EARS-64: the mark does not change the colour of the line between steps", () => {
    const curves = (e: LearningLessonEvent[]) =>
      sectionCurves(buildPathView(pathWith(e)).sections[0]!.nodes, snakeGeometry(false), null, null);
    expect(curves([required({ attendance: "recorded" }, PASSED)])).toEqual(curves([required({}, PASSED)]));
    const count = (d: string) => (d.match(/M/g) ?? []).length;
    const [plain, met] = [curves([]), curves([required({ attendance: "recorded" }, PASSED)])];
    expect([count(met.done), count(met.open), count(met.locked)]).toEqual([
      count(plain.done),
      count(plain.open),
      count(plain.locked) + 1,
    ]);
  });

  it("024 EARS-64: a left-side event has its label on the left on a desktop and on the free right side on a phone, a right-side one the other way round", () => {
    showPath(pathWith([required({}, { slug: "l" }), required({}, { slug: "r" })]));
    const [left, right] = rows().map((r) => r.lastElementChild!);
    expect(left).toHaveClass("text-left", "lg:text-right");
    expect(right).toHaveClass("text-right", "lg:text-left");
  });
});

describe("024 EARS-64 — a required event on a step screen", () => {
  it.each(CASES)("024 EARS-64: $name — the mark and the sentence above the card", (c) => {
    render(
      <StepScreen
        courseSlug="kardio"
        config={CONFIG}
        lesson={lessonRead({ events: [c.event], signedIn: c.signedIn ?? true })}
        stepId={ID.s2}
        step={videoStep()}
        registeredSlugs={[]}
      />,
    );
    const block = document.querySelector<HTMLElement>("[data-lesson-event]")!;
    for (const mark of MARKS) expect(within(block).queryByText(mark) !== null, mark).toBe(mark === c.mark);
    for (const note of Object.values(NOTE)) expect(within(block).queryByText(note) !== null, note).toBe(note === c.note);
    expect(block).not.toHaveTextContent("Участие по желанию");
    expect(within(block).getAllByRole("link").length).toBeGreaterThan(0);
  });
});

describe("024 EARS-64 — the document block of a course that waits for a required event", () => {
  const TEXT = "Все уроки пройдены. Курс завершится после участия в";

  it.each([
    [1, `${TEXT} обязательном событии — тогда документ станет доступен.`],
    [2, `${TEXT} обязательных событиях — тогда документ станет доступен.`],
  ])("024 EARS-64: %i left — says what the document waits for", (requiredEventsLeft, text) => {
    showPath(pathWith([required({}, PASSED)], { requiredEventsLeft, current: null }));
    const block = screen.getByRole("region", { name: "Документ по итогам" });
    expect(within(block).getByText(text)).toBeInTheDocument();
  });

  it("024 EARS-64: with every lesson done there is no next lesson to continue and none is named", () => {
    showPath(pathWith([required()], { requiredEventsLeft: 1, current: null }));
    expect(screen.queryByRole("link", { name: /Продолжить|Начать курс/ })).toBeNull();
    expect(document.body).not.toHaveTextContent(/null|undefined|NaN/);
  });

  it("024 EARS-64: a course that leads to no document says only what it waits for", () => {
    showPath(pathWith([required({}, PASSED)], { requiredEventsLeft: 1, current: null, document: null }));
    expect(screen.getByText(`${TEXT} обязательном событии.`)).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/документ станет/);
    expect(screen.queryByRole("region", { name: "Документ по итогам" })).toBeNull();
  });

  it("024 EARS-64: no block while lessons are left or nothing required is missing", () => {
    showPath(pathWith([required()]));
    expect(document.body).not.toHaveTextContent(TEXT);
  });
});
