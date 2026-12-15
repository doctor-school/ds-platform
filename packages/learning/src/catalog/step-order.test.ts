import { describe, expect, it } from "vitest";
import { nextWalkedStep, walkedSteps } from "./step-order.js";

const s = (id: string, companion?: boolean) => ({ id, companion });
const ids = (steps: readonly { id: string }[]) => steps.map((x) => x.id);

describe("024 EARS-16 — the first and the next step", () => {
  it("024 EARS-16: the companion is passed over wherever it stands", () => {
    expect(ids(walkedSteps([s("pod", true), s("a"), s("b")]))).toEqual(["a", "b"]);
    expect(ids(walkedSteps([s("a"), s("pod", true), s("b")]))).toEqual(["a", "b"]);
  });

  it("024 EARS-16: a companion that is all the lesson has is its step; an empty lesson has none", () => {
    expect(ids(walkedSteps([s("pod", true)]))).toEqual(["pod"]);
    expect(walkedSteps([])).toEqual([]);
  });

  it("024 EARS-16: «next» crosses lessons, from a companion too, and stops at a lone companion", () => {
    const lessons = [[s("a"), s("pod1", true), s("b")], [], [s("pod2", true)], [s("pod3", true), s("c")]];
    const next = (id: string) => nextWalkedStep(lessons, id)?.id ?? null;
    expect(next("a")).toBe("b");
    expect(next("pod1")).toBe("b");
    expect(next("b")).toBe("pod2");
    expect(next("pod2")).toBe("c");
    expect(next("c")).toBeNull();
    expect(next("unknown")).toBeNull();
  });
});
