import { describe, expect, it } from "vitest";
import { SearchQueueFullError, SearchSlots } from "./search-slots.js";

// #4790 — the cap on reference-book searches holding a connection at once.

/** A search the test finishes by hand. */
function heldSearch() {
  let finish!: () => void;
  let fail!: (e: Error) => void;
  const held = new Promise<void>((resolve, reject) => {
    finish = resolve;
    fail = reject;
  });
  return { held, finish, fail };
}
const tick = () => new Promise((r) => setImmediate(r));

describe("SearchSlots", () => {
  const withPool = (max: number) => new SearchSlots({ options: { max } });

  /** Starts `count` held searches and records the order they begin in. */
  function start(slots: SearchSlots, count: number) {
    const started: number[] = [];
    const searches = Array.from({ length: count }, (_, i) => {
      const search = heldSearch();
      const done = slots.run(async () => {
        started.push(i);
        await search.held;
        return i;
      });
      done.catch(() => {});
      return { ...search, done };
    });
    return { started, searches };
  }

  it("runs 4 at once and the waiting ones in the order they came", async () => {
    const { started, searches } = start(withPool(10), 7);
    await tick();
    expect(started).toEqual([0, 1, 2, 3]);
    searches[2]!.finish();
    await tick();
    expect(started).toEqual([0, 1, 2, 3, 4]);
    for (const s of searches) s.finish();
    expect(await Promise.all(searches.map((s) => s.done))).toEqual([
      0, 1, 2, 3, 4, 5, 6,
    ]);
    expect(started).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it("refuses a search once 40 wait, and takes one again when there is room", async () => {
    const slots = withPool(10);
    const { searches } = start(slots, 44);
    await expect(slots.run(async () => 0)).rejects.toBeInstanceOf(
      SearchQueueFullError,
    );
    searches[0]!.finish();
    await tick();
    const late = slots.run(async () => "late");
    for (const s of searches) s.finish();
    expect(await late).toBe("late");
  });

  it("gives the slot back when a search fails", async () => {
    const { started, searches } = start(withPool(10), 5);
    searches[0]!.fail(new Error("statement timeout"));
    await expect(searches[0]!.done).rejects.toThrow("statement timeout");
    await tick();
    expect(started).toEqual([0, 1, 2, 3, 4]);
    for (const s of searches) s.finish();
  });

  it.each([
    [10, 4],
    [5, 4],
    [4, 3],
    [2, 1],
    // A pool of one has no connection to spare; the searches still work.
    [1, 1],
  ])("with a pool of %i runs at most %i", async (max, cap) => {
    const { started, searches } = start(withPool(max), 10);
    await tick();
    expect(started).toHaveLength(cap);
    for (const s of searches) s.finish();
  });
});
