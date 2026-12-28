import { useState } from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { roomCopyRu } from "../copy/room-copy-ru";
import type { RoomPollState, RoomPollView } from "../model/room-poll";
import { RoomPoll, RoomPollAnnouncer } from "./room-poll";

// 052 EARS-5 / 6 / 8 / 11 — the poll block as a pure view: every state comes in
// props, and the block keeps nothing of its own (it leaves the screen with its tab).

const copy = roomCopyRu({ brandHome: "На главную" });
const text = copy.poll;

const RESULTS = { percents: { a: 46, b: 31, c: 9 }, voters: 143 };

function poll(
  state: RoomPollState,
  over: Partial<Omit<RoomPollView, "state">> = {},
): RoomPollView {
  return {
    id: "poll-1",
    question: "Какой метод вы выбираете?",
    multiple: false,
    options: [
      { id: "a", text: "Открытая пластика" },
      { id: "b", text: "Малоинвазивная пластика" },
      { id: "c", text: "Консервативное лечение" },
    ],
    closesAt: null,
    state,
    ...over,
  };
}

function show(view: RoomPollView, serverOffsetMs = 0) {
  const onSelect = vi.fn();
  const onSubmit = vi.fn();
  const ui = (next: RoomPollView) => (
    <RoomPoll
      poll={next}
      copy={copy}
      serverOffsetMs={serverOffsetMs}
      onSelect={onSelect}
      onSubmit={onSubmit}
    />
  );
  const { rerender, container } = render(ui(view));
  return {
    onSelect,
    onSubmit,
    container,
    rerender: (next: RoomPollView) => rerender(ui(next)),
  };
}

const open = (selected: string[] = []): RoomPollState => ({
  phase: "open",
  selected,
});
const button = () => screen.getByRole("button");

describe("052 RoomPoll — voting", () => {
  it("052 EARS-11: the options are one group named by the question", () => {
    show(poll(open()));
    const group = screen.getByRole("group", {
      name: "Какой метод вы выбираете?",
    });
    expect(within(group).getAllByRole("radio")).toHaveLength(3);
  });

  it("052 EARS-6: one answer takes the place of the other, several answers add up in the order of the options", () => {
    const one = show(poll(open(["a"])));
    fireEvent.click(screen.getByRole("radio", { name: /Консервативное/ }));
    expect(one.onSelect).toHaveBeenLastCalledWith(["c"]);
    one.rerender(poll(open(["c"]), { multiple: true }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Открытая/ }));
    expect(one.onSelect).toHaveBeenLastCalledWith(["a", "c"]);
    fireEvent.click(screen.getByRole("checkbox", { name: /Консервативное/ }));
    expect(one.onSelect).toHaveBeenLastCalledWith([]);
  });

  it("052 EARS-6: nothing goes out without a choice, and the room says beforehand that the answer is final", () => {
    const { rerender, onSubmit } = show(poll(open()));
    expect(button()).toBeDisabled();
    expect(screen.getByText(text.finalNote)).toBeInTheDocument();
    rerender(poll(open(["b"])));
    fireEvent.click(button());
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it.each(["sending", "unconfirmed"] as const)(
    "052 EARS-6: the choice stays marked and cannot change while the vote is %s",
    (phase) => {
      const { onSelect } = show(poll({ phase, selected: ["b"] }));
      const chosen = screen.getByRole("radio", { name: /Малоинвазивная/ });
      expect(chosen).toBeChecked();
      // Not `disabled`: the primitive greys a disabled label out.
      expect(chosen).toBeEnabled();
      expect(chosen).toHaveAttribute("aria-disabled", "true");
      for (const name of [/Открытая/, /Консервативное/]) {
        expect(screen.getByRole("radio", { name })).toBeDisabled();
      }
      fireEvent.click(chosen);
      expect(onSelect).not.toHaveBeenCalled();
    },
  );

  it("052 EARS-6: a locked choice of several answers cannot be unticked", () => {
    const { onSelect } = show(
      poll({ phase: "unconfirmed", selected: ["a", "b"] }, { multiple: true }),
    );
    const chosen = screen.getByRole("checkbox", { name: /Открытая/ });
    fireEvent.click(chosen);
    expect(onSelect).not.toHaveBeenCalled();
    expect(chosen).toBeChecked();
  });

  it("052 EARS-6: a vote on its way cannot be sent twice; an unconfirmed one can be repeated", () => {
    const { rerender, onSubmit } = show(
      poll({ phase: "sending", selected: ["b"] }),
    );
    expect(button()).toHaveAttribute("aria-disabled", "true");
    rerender(poll({ phase: "unconfirmed", selected: ["b"] }));
    expect(screen.getByText(text.unconfirmed)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: text.retry }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("052 EARS-6: while the viewer's own vote is not known, no form and no results", () => {
    show(poll({ phase: "checking" }));
    expect(screen.getByText(text.checking)).toBeInTheDocument();
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.queryByRole("list")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("052 RoomPoll — results", () => {
  const item = (name: RegExp) =>
    screen.getAllByRole("listitem").find((el) => name.test(el.textContent))!;

  it("052 EARS-8: every option with its percent, the own answer marked, the number of voters", () => {
    show(poll({ phase: "voted", own: ["b"], results: RESULTS }));
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    expect(item(/Открытая/)).toHaveTextContent("46%");
    expect(item(/Открытая/)).not.toHaveTextContent(text.ownAnswer);
    expect(item(/Малоинвазивная/)).toHaveTextContent("31%");
    expect(item(/Малоинвазивная/)).toHaveTextContent(text.ownAnswer);
    expect(screen.getByText(copy.pollVoters(143))).toBeInTheDocument();
    expect(screen.getByText(text.accepted)).toBeInTheDocument();
  });

  it("052 EARS-6: another choice refused shows the stored one, and the first answer counts", () => {
    show(poll({ phase: "refused", own: ["a"], results: RESULTS }));
    expect(screen.getByText(text.refused)).toBeInTheDocument();
    expect(item(/Открытая/)).toHaveTextContent(text.ownAnswer);
    expect(screen.queryByRole("radio")).toBeNull();
  });

  it.each([
    { phase: "voted", own: ["a"] },
    { phase: "refused", own: ["a"] },
    { phase: "closed", vote: "counted", own: ["a"] },
    { phase: "closed", vote: "none" },
    { phase: "closed", vote: "refused" },
  ] as const)(
    "052 EARS-8: with the number of voters hidden no number stands beside the percents ($phase $vote)",
    (state) => {
      const { container } = show(
        poll({
          ...state,
          results: { percents: { a: 46, b: 31, c: 9 }, voters: null },
        } as RoomPollState),
      );
      const rest = container.textContent!.replace(/\d+%/g, "");
      expect(rest).not.toMatch(/\d/);
      expect(rest).not.toMatch(/проголосовал/i);
    },
  );

  it("052 EARS-8: percents are explained only where several answers were allowed", () => {
    const state: RoomPollState = {
      phase: "voted",
      own: ["a"],
      results: RESULTS,
    };
    const { rerender } = show(poll(state));
    expect(screen.queryByText(text.percentNote)).toBeNull();
    rerender(poll(state, { multiple: true }));
    expect(screen.getByText(text.percentNote)).toBeInTheDocument();
  });

  it("052 EARS-8: a closed poll nobody answered says so and shows no zeros", () => {
    const { container } = show(
      poll({ phase: "closed", vote: "none", results: null }),
    );
    expect(screen.getByText(text.noAnswers)).toBeInTheDocument();
    expect(screen.queryByText(text.notVoted)).toBeNull();
    expect(screen.queryByRole("list")).toBeNull();
    expect(container.textContent).not.toMatch(/\d/);
  });

  it("052 EARS-6: a closed poll tells a counted vote, no vote and a vote that came too late apart", () => {
    const results = RESULTS;
    const { rerender } = show(
      poll({ phase: "closed", vote: "counted", own: ["a"], results }),
    );
    const said = () =>
      [text.accepted, text.notVoted, text.notCounted].filter(
        (line) => screen.queryByText(line) !== null,
      );
    expect(said()).toEqual([text.accepted]);
    expect(screen.getByText(text.closed)).toBeInTheDocument();
    rerender(poll({ phase: "closed", vote: "none", results }));
    expect(said()).toEqual([text.notVoted]);
    rerender(poll({ phase: "closed", vote: "refused", results }));
    expect(said()).toEqual([text.notCounted]);
  });

  it("052 EARS-6: while the own vote is not known, a closed poll shows its results and says nothing of the vote", () => {
    show(poll({ phase: "closed", vote: "unknown", results: RESULTS }));
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    for (const line of [text.accepted, text.notVoted, text.notCounted]) {
      expect(screen.queryByText(line)).toBeNull();
    }
  });

  it("052 EARS-8: results not known yet are not «nobody answered»", () => {
    show(poll({ phase: "closed", vote: "refused", results: undefined }));
    expect(screen.getByText(text.notCounted)).toBeInTheDocument();
    expect(screen.queryByText(text.noAnswers)).toBeNull();
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("052 EARS-6: a vote not confirmed when the poll closed can be repeated in a poll that says it is closed", () => {
    const { onSubmit } = show(
      poll(
        { phase: "unconfirmed", selected: ["b"], closed: true },
        { closesAt: Date.now() + 9000 },
      ),
    );
    expect(screen.getByText(text.closed)).toBeInTheDocument();
    expect(screen.queryByText(text.live)).toBeNull();
    expect(screen.queryByText(copy.pollTimeLeft("0:09"))).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: text.retry }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });
});

describe("052 RoomPoll — time left", () => {
  const NOW = Date.parse("2026-12-24T16:00:00.000Z");

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const left = (time: string) => copy.pollTimeLeft(time);
  const tick = (ms: number) => act(() => vi.advanceTimersByTime(ms));

  it("052 EARS-5: counts down by the server's time, whatever the device clock says", () => {
    // The device is 10 minutes behind the server.
    show(poll(open(), { closesAt: NOW + 600_000 + 161_000 }), 600_000);
    expect(screen.getByText(left("2:41"))).toBeInTheDocument();
    tick(1000);
    expect(screen.getByText(left("2:40"))).toBeInTheDocument();
  });

  it("052 EARS-5: stops at zero", () => {
    show(poll(open(), { closesAt: NOW + 2000 }));
    tick(60_000);
    expect(screen.getByText(left("0:00"))).toBeInTheDocument();
  });

  it("052 EARS-5: hours are written out for a long poll", () => {
    show(poll(open(), { closesAt: NOW + 3 * 3_600_000 }));
    expect(screen.getByText(left("3:00:00"))).toBeInTheDocument();
  });

  it("052 EARS-5: no time without a limit and none in a closed poll", () => {
    const { container, rerender } = show(poll(open()));
    expect(container.textContent).not.toMatch(/\d:\d\d/);
    rerender(
      poll(
        { phase: "closed", vote: "none", results: null },
        { closesAt: NOW + 60_000 },
      ),
    );
    expect(container.textContent).not.toMatch(/\d:\d\d/);
  });
});

describe("052 RoomPoll — announcements", () => {
  function Live({ view }: { view: RoomPollView | null }) {
    return (
      <>
        <RoomPollAnnouncer poll={view} lateVote={null} copy={copy} />
        {view ? (
          <RoomPoll
            poll={view}
            copy={copy}
            serverOffsetMs={0}
            onSelect={() => {}}
            onSubmit={() => {}}
          />
        ) : null}
      </>
    );
  }
  const said = () => screen.getByRole("status").textContent;

  it("052 EARS-11: one polite region speaks in every state, and none is assertive", () => {
    const { rerender, container } = render(<Live view={null} />);
    const states: RoomPollState[] = [
      open(),
      { phase: "sending", selected: ["a"] },
      { phase: "unconfirmed", selected: ["a"] },
      { phase: "voted", own: ["a"], results: RESULTS },
      { phase: "refused", own: ["a"], results: RESULTS },
      { phase: "checking" },
      { phase: "closed", vote: "refused", results: RESULTS },
      { phase: "closed", vote: "none", results: null },
    ];
    for (const state of states) {
      rerender(<Live view={poll(state)} />);
      const regions = container.querySelectorAll(
        "[aria-live], [role=status], [role=alert], [role=log], output",
      );
      expect(regions).toHaveLength(1);
      expect(regions[0]).toHaveAttribute("aria-live", "polite");
    }
  });

  it("052 EARS-11: says the opening, a failure, the accepted vote and the closing, never a number", () => {
    const { rerender } = render(<Live view={null} />);
    expect(said()).toBe("");
    const heard: (string | null)[] = [];
    const step = (state: RoomPollState) => {
      rerender(<Live view={poll(state, { closesAt: Date.now() + 9000 })} />);
      heard.push(said());
    };
    step(open());
    step(open(["a"]));
    step({ phase: "sending", selected: ["a"] });
    step({ phase: "unconfirmed", selected: ["a"] });
    step({ phase: "sending", selected: ["a"] });
    step({ phase: "voted", own: ["a"], results: RESULTS });
    step({
      phase: "voted",
      own: ["a"],
      results: { percents: { a: 50, b: 30, c: 20 }, voters: 150 },
    });
    step({ phase: "closed", vote: "counted", own: ["a"], results: RESULTS });
    expect(heard).toEqual([
      copy.pollOpened("Какой метод вы выбираете?"),
      copy.pollOpened("Какой метод вы выбираете?"),
      // Emptied, so that a second failure in the same words is spoken again.
      "",
      text.unconfirmed,
      "",
      text.accepted,
      text.accepted,
      text.closed,
    ]);
    expect(heard.join(" ")).not.toMatch(/\d/);
  });

  it("052 EARS-11: an opening again and the next poll are spoken too", () => {
    const closed = poll({ phase: "closed", vote: "none", results: RESULTS });
    const { rerender } = render(<Live view={closed} />);
    // What stood in the room on entry is not news.
    expect(said()).toBe("");
    rerender(<Live view={poll({ phase: "checking" })} />);
    expect(said()).toBe(text.reopened);
    rerender(<Live view={closed} />);
    rerender(
      <Live view={poll(open(), { id: "poll-2", question: "Второй" })} />,
    );
    expect(said()).toBe(copy.pollOpened("Второй"));
  });

  it("052 EARS-7: the room's own repeat lets the closing be heard out, and a second failure is spoken again", () => {
    const own = { selected: ["a"], closed: true } as const;
    const { rerender } = render(
      <Live view={poll({ phase: "unconfirmed", selected: ["a"] })} />,
    );
    rerender(<Live view={poll({ phase: "unconfirmed", ...own })} />);
    expect(said()).toBe(text.closed);
    rerender(<Live view={poll({ phase: "sending", ...own, byRoom: true })} />);
    expect(said()).toBe(text.closed);
    rerender(<Live view={poll({ phase: "unconfirmed", ...own })} />);
    expect(said()).toBe(text.unconfirmed);
    rerender(<Live view={poll({ phase: "sending", ...own })} />);
    expect(said()).toBe("");
  });

  it("052 EARS-6: a refused other choice and a vote that came too late are spoken", () => {
    const sending = poll({ phase: "sending", selected: ["a"] });
    const { rerender } = render(<Live view={sending} />);
    rerender(
      <Live view={poll({ phase: "refused", own: ["b"], results: RESULTS })} />,
    );
    expect(said()).toBe(text.refused);
    rerender(<Live view={sending} />);
    rerender(
      <Live
        view={poll({ phase: "closed", vote: "refused", results: RESULTS })}
      />,
    );
    expect(said()).toBe(text.notCounted);
  });

  it("052 EARS-11: a closing under a vote on its way is spoken, and then what came of the vote", () => {
    const sending = { phase: "sending", selected: ["a"] } as const;
    const results = RESULTS;
    for (const [outcome, words] of [
      [
        { phase: "closed", vote: "counted", own: ["a"], results },
        text.accepted,
      ],
      [{ phase: "closed", vote: "refused", results }, text.notCounted],
      [{ ...sending, phase: "unconfirmed", closed: true }, text.unconfirmed],
    ] as [RoomPollState, string][]) {
      const { rerender, unmount } = render(<Live view={poll(sending)} />);
      rerender(<Live view={poll({ ...sending, closed: true })} />);
      expect(said()).toBe(text.closed);
      rerender(<Live view={poll(outcome)} />);
      expect(said()).toBe(words);
      unmount();
    }
  });

  it("052 EARS-11: learning after the closing whether the viewer has voted is not news", () => {
    const { rerender } = render(<Live view={poll(open())} />);
    for (const vote of ["unknown", "none"] as const) {
      rerender(
        <Live view={poll({ phase: "closed", vote, results: RESULTS })} />,
      );
      expect(said()).toBe(text.closed);
    }
  });
});

it("052 EARS-6: the choice outlives the block, because the block never holds it", () => {
  function Tabs() {
    const [selected, setSelected] = useState<readonly string[]>([]);
    const [shown, setShown] = useState(true);
    return (
      <>
        <button onClick={() => setShown(!shown)}>вкладка</button>
        {shown ? (
          <RoomPoll
            poll={poll({ phase: "open", selected })}
            copy={copy}
            serverOffsetMs={0}
            onSelect={setSelected}
            onSubmit={() => {}}
          />
        ) : null}
      </>
    );
  }
  render(<Tabs />);
  fireEvent.click(screen.getByRole("radio", { name: /Открытая/ }));
  fireEvent.click(screen.getByText("вкладка"));
  fireEvent.click(screen.getByText("вкладка"));
  expect(screen.getByRole("radio", { name: /Открытая/ })).toBeChecked();
});
