// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { StepScreen } from "./step-screen";
import { FACTS, type BodyOf, cardsBody, caseBody, contentStep, freshId, stubFacts } from "./__tests__/content-steps";
import { CONFIG, bodiesOf, readerChanged, videoStep } from "./__tests__/fixtures";

// 024 EARS-10 — another person signed in since the step was read: the server
// refuses the report, and the screen sends nothing more and offers the reload.
// The podcast's own answer to it is in `podcast-step.test.tsx`.

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const player = vi.hoisted(() => ({ onClock: undefined as ((sec: number) => void) | undefined }));
vi.mock("@ds/event-page/recording-player", () => ({
  PAUSE_SETTLE_MS: 1_000,
  RecordingPlayer: ({ onClock }: { onClock?: (sec: number) => void }) => {
    player.onClock = onClock;
    return <div>плеер</div>;
  },
}));

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

type Fact = { kind: string; reader?: string };
const RELOAD = { name: "Обновить страницу" };
/** Longer than every pause between two retries. */
const LONG = 10 * 60_000;
const pass = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));
const clock = async (sec: number) => {
  act(() => player.onClock!(sec));
  await pass();
};

function open(s: ReturnType<typeof contentStep>, reply: () => unknown = readerChanged, down: { now: number | null } = { now: null }) {
  const fetchFn = stubFacts(down, {}, reply);
  render(
    <StepScreen courseSlug="kardio" config={CONFIG} lesson={s.lesson} stepId={s.id} step={s.step} />,
  );
  return () => bodiesOf(fetchFn, FACTS) as Fact[];
}

const part = () => ({
  partId: freshId(),
  provider: "rutube" as const,
  embedRef: "0123456789abcdef0123456789abcdef",
  durationSec: 120,
  positionSec: 0,
  watchedPercent: 0,
  drmAuthToken: null,
});
const seriesBody = (): BodyOf<"interactive-series"> => ({
  type: "interactive-series",
  intro: part(),
  choice: { heading: "Кто прав?", prompt: "Выберите подход." },
  options: ["Первый", "Второй"].map((approach) => ({
    ...part(),
    approach,
    chosen: false,
    expert: { id: freshId(), name: `${approach} Эксперт`, photo: null },
  })),
  firstChosenPartId: null,
  done: false,
});

describe("another person has signed in (024 EARS-10)", () => {
  it("024 EARS-10: a video step names its reader with every position and stops reporting once it is refused", async () => {
    const facts = open(contentStep(videoStep().body));
    fireEvent.click(screen.getByRole("button", { name: "Смотреть видео" }));
    await clock(11);
    expect(facts()).toEqual([expect.objectContaining({ kind: "position", reader: "reader-a" })]);
    expect(screen.getByRole("button", RELOAD)).toBeInTheDocument();
    await clock(30);
    await clock(120);
    await pass(LONG);
    expect(facts()).toHaveLength(1);
  });

  it("024 EARS-10: a series does so too, for its position and for the choice", async () => {
    const facts = open(contentStep(seriesBody()));
    fireEvent.click(screen.getByRole("button", { name: "Смотреть серию" }));
    await clock(11);
    expect(facts()).toEqual([expect.objectContaining({ kind: "position", reader: "reader-a" })]);
    expect(screen.getByRole("button", RELOAD)).toBeInTheDocument();
    await clock(120);
    fireEvent.click(
      within(screen.getByRole("group", { name: "Кто прав?" })).getByRole("button", { name: /Первый Эксперт/ }),
    );
    await pass(LONG);
    expect(facts()).toHaveLength(1);
  });

  it("024 EARS-10: a refused choice of a series offers the reload and is not sent again", async () => {
    let refuse = false;
    const facts = open(contentStep(seriesBody()), () =>
      refuse ? readerChanged() : { outcome: "recorded", changed: [], progress: null },
    );
    fireEvent.click(screen.getByRole("button", { name: "Смотреть серию" }));
    await clock(120);
    refuse = true;
    const pick = () =>
      fireEvent.click(
        within(screen.getByRole("group", { name: "Кто прав?" })).getByRole("button", { name: /Первый Эксперт/ }),
      );
    pick();
    await pass();
    expect(facts().at(-1)).toMatchObject({ kind: "branch-chosen", reader: "reader-a" });
    const sent = facts().length;
    expect(screen.getByRole("button", RELOAD)).toBeInTheDocument();
    pick();
    await pass(LONG);
    expect(facts()).toHaveLength(sent);
  });

  it("024 EARS-10: a download offers the reload and does not read «Открыт»", async () => {
    const facts = open(
      contentStep({ type: "download", mediaUrl: "https://media.test/a.pdf", fileName: "a.pdf", fileSizeBytes: 10, opened: false }),
    );
    fireEvent.click(screen.getByRole("link", { name: "Скачать" }));
    await pass();
    expect(facts()).toEqual([expect.objectContaining({ kind: "opened", reader: "reader-a" })]);
    expect(screen.getByRole("button", RELOAD)).toBeInTheDocument();
  });

  it("024 EARS-10: cards drop the reports still waiting for a retry", async () => {
    const down: { now: number | null } = { now: 503 };
    const facts = open(contentStep(cardsBody(3)), readerChanged, down);
    await pass();
    expect(screen.getByRole("button", { name: "Отправить ещё раз" })).toBeInTheDocument();
    down.now = null;
    fireEvent.click(screen.getByRole("button", { name: "Следующая карточка" }));
    await pass();
    expect(facts().map((f) => f.reader)).toEqual(["reader-a", "reader-a"]);
    expect(screen.queryByRole("button", { name: "Отправить ещё раз" })).toBeNull();
    expect(screen.getByRole("button", RELOAD)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Следующая карточка" }));
    await pass(LONG);
    expect(facts()).toHaveLength(2);
  });

  it("024 EARS-10: a case answer is not called stored and offers the reload", async () => {
    const facts = open(contentStep(caseBody()));
    fireEvent.click(screen.getByRole("button", { name: "Первый вариант" }));
    await pass();
    expect(facts()).toEqual([expect.objectContaining({ kind: "case-answered", reader: "reader-a" })]);
    expect(screen.getByRole("button", RELOAD)).toBeInTheDocument();
    expect(screen.queryByText(/Ответ сохранён/)).toBeNull();
  });
});
