import { describe, expect, it } from "vitest";
import {
  InMemoryReconcileStateStore,
  RedisReconcileStateStore,
  type ReconcileStateRedis,
} from "./reconcile-state.store.js";

/** `ZADD key GT` / `ZSCORE` as Redis answers them. */
function sortedSets(): ReconcileStateRedis {
  const sets = new Map<string, number>();
  return {
    zadd: (key, _gt, ...args) => {
      for (let i = 0; i < args.length; i += 2) {
        const at = `${key} ${args[i + 1]}`;
        const score = Number(args[i]);
        sets.set(at, Math.max(sets.get(at) ?? score, score));
      }
      return Promise.resolve(0);
    },
    zscore: (key, member) => {
      const score = sets.get(`${key} ${member}`);
      return Promise.resolve(score === undefined ? null : String(score));
    },
  };
}

describe.each([
  ["in memory", () => new InMemoryReconcileStateStore()],
  ["in Redis", () => new RedisReconcileStateStore(sortedSets())],
])("003 EARS-19: the account sync state %s", (_name, create) => {
  it("003 EARS-19: is empty at first, then moves each moment forward only", async () => {
    const store = create();
    expect(await store.read()).toEqual({});
    await store.advance({ bookmark: 1_765_756_800_123 });
    expect(await store.read()).toEqual({ bookmark: 1_765_756_800_123 });
    await store.advance({ bookmark: 1_765_756_800_000, sweptAt: 5 });
    expect(await store.read()).toEqual({
      bookmark: 1_765_756_800_123,
      sweptAt: 5,
    });
    await store.advance({});
    expect((await store.read()).sweptAt).toBe(5);
  });
});
