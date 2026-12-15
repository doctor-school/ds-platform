// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { REPORT_RETRY_FIRST_MS, REPORT_RETRY_MAX_MS } from "./position-reporter";
import { tookFacts } from "./step-facts";
import { StepScreen } from "./step-screen";
import { FACTS, cardsBody, contentStep, stepPath, stubFacts } from "./__tests__/content-steps";
import { CONFIG, bodiesOf, coursePath } from "./__tests__/fixtures";
import { buildPathView } from "./path-view";

// 024 EARS-16 — the card step of `design-source/doctor-lesson.dc.html`.

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

afterEach(() => vi.unstubAllGlobals());

const NEXT = { name: "Следующая карточка" };
const PREV = { name: "Предыдущая карточка" };
type Fact = { kind: string; eventId: string; data: { cardId: string } };

it("024 EARS-16: the server render ships the card buttons disabled, so a press before hydration waits for its handler", async () => {
  const { renderToString } = await import("react-dom/server");
  const s = contentStep(cardsBody(3, 1));
  const html = renderToString(
    <StepScreen courseSlug="kardio" config={CONFIG} lesson={s.lesson} stepId={s.id} step={s.step} />,
  );
  const buttons = [...new DOMParser().parseFromString(html, "text/html").querySelectorAll("button")];
  for (const { name } of [NEXT, PREV]) expect(buttons.find((b) => b.textContent === name)!.disabled).toBe(true);
  stubFacts({ now: null });
  open(s);
  for (const b of [NEXT, PREV]) expect(screen.getByRole("button", b)).toBeEnabled();
});

function open(s: ReturnType<typeof contentStep>) {
  return render(<StepScreen courseSlug="kardio" config={CONFIG} lesson={s.lesson} stepId={s.id} step={s.step} />);
}

describe("metas of the three step types (024 EARS-16)", () => {
  it("024 EARS-16: the kicker and the path name the cards of a card step and the length of the other two", () => {
    stubFacts({ now: null });
    const s = contentStep(cardsBody(6, 6));
    open(s);
    expect(screen.getByText("Шаг 1 из 2 · Микрообучение · 6 карточек · 8 минут")).toBeInTheDocument();

    const path = coursePath();
    const lesson = path.modules[0]!.lessons[0]!;
    const own = { ...lesson.steps[0]!, durationMin: 8 };
    lesson.steps = [
      { ...own, type: "microlearning", cardCount: 6 },
      { ...own, type: "clinical-case" },
      { ...own, type: "podcast" },
    ];
    path.modules = [{ ...path.modules[0]!, lessons: [lesson] }];
    const kickers = buildPathView(path)
      .sections.flatMap((s) => s.nodes)
      .filter((n) => n.kind === "step")
      .map((n) => n.kicker);
    expect(kickers).toEqual(["Микрообучение · 6 карточек · 8 минут", "Клинический случай · 8 минут", "Подкаст · 8 минут"]);
  });
});

describe("card step (024 EARS-16)", () => {
  it("024 EARS-16: one card at a time, each shown card is reported once, the ends are disabled", async () => {
    const body = cardsBody(3);
    const fetchFn = stubFacts({ now: null });
    open(contentStep(body));
    const sent = () => (bodiesOf(fetchFn, FACTS) as Fact[]).map((f) => f.data.cardId);

    expect(screen.getByRole("group", { name: /Карточка 1 из 3.*Тезис 1/ })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Схема связок колена" })).toBeInTheDocument();
    expect(screen.queryByText("Тезис 2")).toBeNull();
    expect(screen.getByRole("button", PREV)).toBeDisabled();
    await waitFor(() => expect(sent()).toEqual([body.cards[0]!.cardId]));

    fireEvent.click(screen.getByRole("button", NEXT));
    const second = screen.getByRole("group", { name: /Карточка 2 из 3.*Тезис 2/ });
    expect(second).toHaveFocus();
    expect(second.querySelector("img")).toBeNull();
    fireEvent.click(screen.getByRole("button", NEXT));
    expect(screen.getByRole("button", NEXT)).toBeDisabled();
    fireEvent.click(screen.getByRole("button", PREV));
    await waitFor(() => expect(sent()).toEqual(body.cards.map((c) => c.cardId)));
    expect(screen.getByText(/3 карточки/)).toBeInTheDocument();
  });

  it("024 EARS-16: coming back opens the first card not yet viewed; a viewed step opens at the first", () => {
    stubFacts({ now: null });
    const { unmount } = open(contentStep(cardsBody(4, 2)));
    expect(screen.getByRole("group", { name: /Карточка 3 из 4/ })).toBeInTheDocument();
    unmount();
    open(contentStep(cardsBody(4, 4)));
    expect(screen.getByRole("group", { name: /Карточка 1 из 4/ })).toBeInTheDocument();
  });

  it("024 EARS-16: a lost report is shown and resent under its own event id; the doctor moves on meanwhile", async () => {
    const body = cardsBody(2);
    const down: { now: number | null } = { now: 0 };
    const fetchFn = stubFacts(down);
    open(contentStep(body));
    expect(await screen.findByRole("alert")).toHaveTextContent("Не удалось отметить");
    fireEvent.click(screen.getByRole("button", NEXT));
    await waitFor(() => expect(bodiesOf(fetchFn, FACTS)).toHaveLength(2));

    await screen.findByRole("button", { name: "Отправить ещё раз" });
    down.now = null;
    fireEvent.click(screen.getByRole("button", { name: "Отправить ещё раз" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    const facts = bodiesOf(fetchFn, FACTS) as Fact[];
    for (const c of body.cards) {
      const own = facts.filter((f) => f.data.cardId === c.cardId);
      expect(own.length).toBeGreaterThan(1);
      expect(new Set(own.map((f) => f.eventId)).size).toBe(1);
    }
  });

  it("024 EARS-16: a refused report offers the page again, not an endless retry", async () => {
    stubFacts({ now: 422 });
    open(contentStep(cardsBody(2)));
    expect(await screen.findByRole("button", { name: "Обновить страницу" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Отправить ещё раз" })).toBeNull();
    // The cause is not known, so none is named.
    expect(screen.getByRole("alert")).toHaveTextContent("Отметка не принята. Обновите страницу.");
  });

  it("024 EARS-16: a card the staff took out of the step is refused as a changed step", async () => {
    stubFacts({ now: null }, {}, () => new Response(JSON.stringify({ errorCode: "VALIDATION_FAILED" }), { status: 400 }));
    open(contentStep(cardsBody(2)));
    expect(await screen.findByRole("alert")).toHaveTextContent("Отметка не принята: шаг изменился. Обновите страницу.");
    expect(screen.getByRole("button", { name: "Обновить страницу" })).toBeInTheDocument();
  });

  it("024 EARS-16: a status re-read keeps the doctor on the card on screen", async () => {
    const body = cardsBody(3);
    const s = contentStep(body);
    const after = { ...s.step, nextStepId: null, body: { ...body, cards: body.cards.map((c) => ({ ...c, viewed: true })) } };
    stubFacts(
      { now: null },
      { [stepPath(s.id)]: after, [`GET /v1/learning/lessons/${s.lesson.lesson.id}`]: s.lesson },
      (f) => ({
        outcome: "recorded",
        changed: f.data["cardId"] === body.cards[1]!.cardId ? [{ itemKind: "step", itemId: s.id, status: "done" }] : [],
        progress: null,
      }),
    );
    open(s);
    fireEvent.click(screen.getByRole("button", NEXT));
    await screen.findByRole("link", { name: "К пути курса" });
    expect(screen.getByRole("group", { name: /Карточка 2 из 3/ })).toBeInTheDocument();
  });

  it("024 EARS-16: browser back may restore an old read — a step that took a fact is read again", async () => {
    const body = cardsBody(3);
    const s = contentStep(body);
    stubFacts(
      { now: null },
      {
        [stepPath(s.id)]: { ...s.step, body: { ...body, cards: body.cards.map((c, i) => ({ ...c, viewed: i < 2 })) } },
        [`GET /v1/learning/lessons/${s.lesson.lesson.id}`]: s.lesson,
      },
    );
    const { unmount } = open(s);
    await waitFor(() => expect(tookFacts(s.id)).toBe(true));
    unmount();
    open(s);
    expect(await screen.findByRole("group", { name: /Карточка 3 из 3/ })).toBeInTheDocument();
  });

  it("024 EARS-16: an illustration whose signed URL ran out is read again", async () => {
    const body = cardsBody(1);
    const s = contentStep(body);
    const fresh = { ...body, cards: [{ ...body.cards[0]!, image: { url: "https://media.test/card.webp?sig=2", alt: "Схема связок колена" } }] };
    stubFacts({ now: null }, { [stepPath(s.id)]: { ...s.step, body: fresh } });
    open(s);
    fireEvent.error(screen.getByRole("img", { name: "Схема связок колена" }));
    await waitFor(() =>
      expect(screen.getByRole("img", { name: "Схема связок колена" })).toHaveAttribute("src", "https://media.test/card.webp?sig=2"),
    );
  });

  it("024 EARS-16: illustrations come back after a failed read of them, with a growing pause between the reads", async () => {
    const body = cardsBody(1);
    const s = contentStep(body);
    const fresh = { ...body, cards: [{ ...body.cards[0]!, image: { url: "https://media.test/card.webp?sig=2", alt: "Схема связок колена" } }] };
    let up = false;
    const fetchFn = stubFacts({ now: null }, {
      [stepPath(s.id)]: () => {
        if (!up) throw new TypeError("Failed to fetch");
        return { ...s.step, body: fresh };
      },
    });
    const reads = () => fetchFn.mock.calls.filter(([url]) => stepPath(s.id).endsWith(` ${url}`)).length;
    const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
    const image = () => screen.getByRole("img", { name: "Схема связок колена" });
    vi.useFakeTimers();
    try {
      const { unmount } = open(s);
      fireEvent.error(image());
      // A second error while a read is due asks for nothing more.
      await pass(REPORT_RETRY_FIRST_MS - 1);
      fireEvent.error(image());
      expect(reads()).toBe(1);
      await pass(1);
      expect(reads()).toBe(2);
      await pass(REPORT_RETRY_FIRST_MS);
      expect(reads()).toBe(2);
      up = true;
      await pass(REPORT_RETRY_FIRST_MS);
      expect(reads()).toBe(3);
      expect(image()).toHaveAttribute("src", "https://media.test/card.webp?sig=2");
      // A fresh address that fails too is not read again by itself.
      fireEvent.error(image());
      await pass(REPORT_RETRY_MAX_MS * 2);
      expect(reads()).toBe(3);

      fireEvent.load(image());
      up = false;
      fireEvent.error(image());
      await pass(0);
      expect(reads()).toBe(4);
      unmount();
      await pass(REPORT_RETRY_MAX_MS * 2);
      expect(reads()).toBe(4);
    } finally {
      vi.useRealTimers();
    }
  });
});
