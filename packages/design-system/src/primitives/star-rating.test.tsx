import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { StarRating, StarScore } from "./star-rating";

afterEach(cleanup);

const view = (
  props: { value: number | null } & Partial<
    React.ComponentProps<typeof StarRating>
  >,
) => {
  const onPick = vi.fn();
  render(
    <StarRating
      onPick={onPick}
      label="Оценка урока"
      starLabel={(n) => `Оценка ${n} из 5`}
      {...props}
    />,
  );
  return onPick;
};
const star = (n: number) =>
  screen.getByRole("button", { name: `Оценка ${n} из 5` });
const filled = () =>
  [1, 2, 3, 4, 5].filter(
    (n) => star(n).querySelector("svg")!.getAttribute("fill") !== "none",
  );

describe("StarScore (#4021, canvas doctor-school.dc.html)", () => {
  it("023 EARS-18: a given rating is one image with its stars filled, and nothing to press", () => {
    render(<StarScore value={4} label="Ваша оценка: 4 из 5" />);
    const score = screen.getByRole("img", { name: "Ваша оценка: 4 из 5" });
    expect(score.querySelectorAll('svg[fill="currentColor"]')).toHaveLength(4);
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("StarRating (#4013, canvas doctor-lesson.dc.html «Как вам урок?»)", () => {
  it("024 EARS-23: the stars up to the picked one are filled, and only the picked one is pressed", () => {
    view({ value: 3 });
    expect(screen.getByRole("group", { name: "Оценка урока" })).toBeTruthy();
    expect(filled()).toEqual([1, 2, 3]);
    expect(
      [1, 2, 3, 4, 5].map((n) => star(n).getAttribute("aria-pressed")),
    ).toEqual(["false", "false", "true", "false", "false"]);
  });

  it("024 EARS-23: nothing is filled or pressed before a pick; a press reports its star", () => {
    const onPick = view({ value: null });
    expect(filled()).toEqual([]);
    fireEvent.click(star(4));
    expect(onPick.mock.calls).toEqual([[4]]);
  });

  it("024 EARS-23: while a pick is saved the group says it is busy and the stars still answer", () => {
    const onPick = view({ value: 4, busy: true });
    expect(screen.getByRole("group", { name: "Оценка урока" })).toHaveAttribute(
      "aria-busy",
      "true",
    );
    fireEvent.click(star(2));
    expect(onPick.mock.calls).toEqual([[2]]);
    expect(star(2)).not.toHaveAttribute("aria-disabled");
    expect(star(2)).not.toBeDisabled();
  });

  it("024 EARS-23: disabled stars are native disabled buttons", () => {
    view({ value: null, disabled: true });
    expect(star(1)).toBeDisabled();
  });

  it("023 EARS-18: a missing pick frames every star in the danger tone and names its error", () => {
    view({ value: null, invalid: true, describedBy: "stars-error" });
    expect(screen.getByRole("group").getAttribute("aria-describedby")).toBe(
      "stars-error",
    );
    for (const n of [1, 2, 3, 4, 5])
      expect(star(n).className).toContain("border-destructive-text");
  });
});
