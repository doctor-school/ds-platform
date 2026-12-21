// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { StepScreen } from "./step-screen";
import { FACTS, caseBody, contentStep, stepPath, stubFacts } from "./__tests__/content-steps";
import { CONFIG, bodiesOf } from "./__tests__/fixtures";

// 024 EARS-16 — the clinical case of `design-source/doctor-lesson.dc.html`.

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

afterEach(() => vi.unstubAllGlobals());

type Fact = { kind: string; eventId: string; data: Record<string, string> };
const button = (name: string) => screen.getByRole("button", { name });
const STORED = /Ответ сохранён/;

function open(s: ReturnType<typeof contentStep>) {
  return render(<StepScreen courseSlug="kardio" config={CONFIG} lesson={s.lesson} stepId={s.id} step={s.step} />);
}

it("024 EARS-16: the server render ships the case buttons disabled, so a press before hydration waits for its handler", async () => {
  const { renderToString } = await import("react-dom/server");
  // Opens on screen 2: on the first one «Предыдущий экран» is disabled anyway.
  const s = contentStep(caseBody(1));
  const html = renderToString(
    <StepScreen courseSlug="kardio" config={CONFIG} lesson={s.lesson} stepId={s.id} step={s.step} />,
  );
  const buttons = [...new DOMParser().parseFromString(html, "text/html").querySelectorAll("button")];
  const names = ["Предыдущий экран", "Следующий экран"];
  for (const name of names) expect(buttons.find((b) => b.textContent === name)!.disabled, name).toBe(true);
  stubFacts({ now: null });
  open(s);
  for (const name of names) expect(button(name)).toBeEnabled();
});

describe("clinical case step (024 EARS-16)", () => {
  it("024 EARS-16: the case goes on only after the answer is stored, and its end is reported", async () => {
    const body = caseBody();
    const fetchFn = stubFacts({ now: null });
    open(contentStep(body));
    const sent = () => bodiesOf(fetchFn, FACTS) as Fact[];

    expect(screen.getByRole("group", { name: "Экран 1 из 4" })).toBeInTheDocument();
    expect(button("Предыдущий экран")).toBeDisabled();
    expect(button("Следующий экран")).toBeDisabled();
    fireEvent.click(button("Первый вариант"));
    expect(screen.queryByText(STORED)).toBeNull();
    expect(await screen.findByText("Ответ сохранён. Разбор ответа — на следующем экране случая.")).toBeInTheDocument();
    expect(button("Первый вариант")).toHaveAttribute("aria-pressed", "true");

    // The first answer stands: another row neither changes nor sends anything.
    fireEvent.click(button("Второй вариант"));
    expect(button("Второй вариант")).toHaveAttribute("aria-pressed", "false");
    expect(sent()).toHaveLength(1);

    fireEvent.click(button("Следующий экран"));
    expect(screen.getByRole("group", { name: "Экран 2 из 4" })).toHaveFocus();
    expect(screen.getByText("Разбор осмотра.")).toBeInTheDocument();
    fireEvent.click(button("Следующий экран"));
    fireEvent.click(button("Второй вариант"));
    await screen.findByText(STORED);
    fireEvent.click(button("Следующий экран"));
    fireEvent.click(button("Завершить случай"));
    expect(await screen.findByText("Случай завершён.")).toBeInTheDocument();
    expect(sent().map((f) => [f.kind, f.data])).toEqual([
      ["case-answered", { stageId: body.stages[0]!.stageId, optionId: body.stages[0]!.question!.options[0]!.optionId }],
      ["case-answered", { stageId: body.stages[2]!.stageId, optionId: body.stages[2]!.question!.options[1]!.optionId }],
      ["case-end", {}],
    ]);

    fireEvent.click(button("Читать случай с начала"));
    expect(screen.getByRole("group", { name: "Экран 1 из 4" })).toHaveFocus();
    expect(button("Первый вариант")).toHaveAttribute("aria-pressed", "true");
  });

  it("024 EARS-16: a lost answer is never called stored; the retry sends the same answer", async () => {
    const down: { now: number | null } = { now: 503 };
    const fetchFn = stubFacts(down);
    open(contentStep(caseBody()));
    fireEvent.click(button("Первый вариант"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Ответ не отправился");
    expect(screen.queryByText(STORED)).toBeNull();
    expect(button("Следующий экран")).toBeDisabled();
    fireEvent.click(button("Второй вариант"));
    expect(bodiesOf(fetchFn, FACTS)).toHaveLength(1);

    down.now = null;
    fireEvent.click(button("Отправить ещё раз"));
    expect(await screen.findByText(STORED)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    const [first, second] = bodiesOf(fetchFn, FACTS) as Fact[];
    expect(second!.eventId).toBe(first!.eventId);
    expect(second!.data).toEqual(first!.data);
  });

  it("024 EARS-16: a lost answer is still named as one on the screens before it", async () => {
    stubFacts({ now: 503 });
    open(contentStep(caseBody(1)));
    fireEvent.click(button("Следующий экран"));
    fireEvent.click(button("Первый вариант"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Ответ не отправился");
    for (const screenNo of [2, 1]) {
      fireEvent.click(button("Предыдущий экран"));
      expect(screen.getByRole("group", { name: `Экран ${screenNo} из 4` })).toBeInTheDocument();
      expect(screen.getByRole("alert")).toHaveTextContent("Ответ не отправился");
      expect(screen.getByRole("alert")).not.toHaveTextContent("завершить случай");
    }
  });

  it("024 EARS-16: a lost end of the case is shown and resent", async () => {
    const down: { now: number | null } = { now: 0 };
    stubFacts(down);
    open(contentStep(caseBody(2)));
    fireEvent.click(button("Завершить случай"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Не удалось завершить случай");
    expect(screen.queryByText("Случай завершён.")).toBeNull();
    down.now = null;
    fireEvent.click(button("Отправить ещё раз"));
    expect(await screen.findByText("Случай завершён.")).toBeInTheDocument();
  });

  it("024 EARS-16: coming back opens the screen after the last answered one; a finished case opens at the start", () => {
    stubFacts({ now: null });
    const first = open(contentStep(caseBody(1)));
    expect(screen.getByRole("group", { name: "Экран 2 из 4" })).toBeInTheDocument();
    fireEvent.click(button("Предыдущий экран"));
    expect(button("Второй вариант")).toHaveAttribute("aria-pressed", "true");
    expect(button("Следующий экран")).toBeEnabled();
    first.unmount();
    const none = open(contentStep(caseBody(0)));
    expect(screen.getByRole("group", { name: "Экран 1 из 4" })).toBeInTheDocument();
    none.unmount();
    open(contentStep(caseBody(2, true)));
    expect(screen.getByRole("group", { name: "Экран 1 из 4" })).toBeInTheDocument();
    for (let i = 0; i < 3; i++) fireEvent.click(button("Следующий экран"));
    expect(screen.getByText("Случай завершён.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Завершить случай" })).toBeNull();
  });

  it("024 EARS-16: the screen shows the answer the server holds when another tab answered first", async () => {
    const body = caseBody();
    const s = contentStep(body);
    const [a, b] = body.stages[0]!.question!.options;
    const held = {
      ...body,
      stages: body.stages.map((x, i) => (i === 0 ? { ...x, question: { ...x.question!, answerOptionId: b!.optionId } } : x)),
    };
    stubFacts({ now: null }, { [stepPath(s.id)]: { ...s.step, body: held } });
    open(s);
    fireEvent.click(button(a!.label));
    await waitFor(() => expect(button(b!.label)).toHaveAttribute("aria-pressed", "true"));
    expect(button(a!.label)).toHaveAttribute("aria-pressed", "false");
  });
});
