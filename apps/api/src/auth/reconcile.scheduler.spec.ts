import { Logger } from "@nestjs/common";
import { DrizzleQueryError } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SchedulerRegistry } from "@nestjs/schedule";
import { ReconcileScheduler } from "./reconcile.scheduler.js";
import type { ReconcileService } from "./reconcile.service.js";

/**
 * Minimal Map-backed `SchedulerRegistry` double — the scheduler only uses
 * `addInterval` / `deleteInterval` / `getIntervals`. A real `SchedulerRegistry`
 * is built by `ScheduleModule.forRoot()` at boot; the unit isolates the
 * scheduler's own logic (period source, registration, overlap, fail-soft) from
 * Nest's registry internals (which the e2e boot exercises).
 */
function fakeRegistry(): SchedulerRegistry {
  const intervals = new Map<string, unknown>();
  return {
    addInterval: (name: string, id: unknown) => {
      if (intervals.has(name)) throw new Error(`duplicate interval ${name}`);
      intervals.set(name, id);
    },
    deleteInterval: (name: string) => {
      const id = intervals.get(name);
      if (id !== undefined) clearInterval(id as ReturnType<typeof setInterval>);
      intervals.delete(name);
    },
    getIntervals: () => [...intervals.keys()],
  } as unknown as SchedulerRegistry;
}

const DONE = { reconciled: 0, deactivated: 0 };

function setup(over: Partial<ReconcileService> = {}, intervalMs = 60_000) {
  const service = {
    followChanges: vi.fn(() => Promise.resolve(DONE)),
    isSweepDue: vi.fn(() => Promise.resolve(true)),
    sweep: vi.fn(() => Promise.resolve(DONE)),
    ...over,
  };
  const registry = fakeRegistry();
  const scheduler = new ReconcileScheduler(
    service as unknown as ReconcileService,
    intervalMs,
    registry,
  );
  return { service, registry, scheduler };
}

/** A pass held in flight until `release` is called. */
function held() {
  let release!: () => void;
  const pass = vi.fn(
    () =>
      new Promise<typeof DONE>((resolve) => {
        release = () => resolve(DONE);
      }),
  );
  return { pass, release: () => release() };
}

describe("ReconcileScheduler — the account-sync tick (#119, #4777)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("003 EARS-19: ticks at the configured period once started, until the module is destroyed", async () => {
    vi.useFakeTimers();
    const { service, scheduler } = setup({}, 1_000);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(service.followChanges).not.toHaveBeenCalled();
    scheduler.start();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(service.followChanges).toHaveBeenCalledTimes(2);
    scheduler.onModuleDestroy();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(service.followChanges).toHaveBeenCalledTimes(2);
  });

  it("003 EARS-19: a zero interval disables the background sync", () => {
    const { registry, scheduler } = setup({}, 0);
    scheduler.start();
    expect(registry.getIntervals()).toEqual([]);
  });

  it("003 EARS-19: sweeps only when the daily sweep is due", async () => {
    const { service, scheduler } = setup({
      isSweepDue: vi.fn(() => Promise.resolve(false)),
    });
    await scheduler.runOnce();
    expect(service.followChanges).toHaveBeenCalledTimes(1);
    expect(service.sweep).not.toHaveBeenCalled();
  });

  it("003 EARS-19: the change pass keeps running while a full sweep is in flight, and neither overlaps itself", async () => {
    const sweep = held();
    const { service, scheduler } = setup({ sweep: sweep.pass });
    const first = scheduler.runOnce();
    await new Promise((resolve) => setImmediate(resolve));
    await scheduler.runOnce();
    await scheduler.runOnce();
    expect(service.followChanges).toHaveBeenCalledTimes(3);
    expect(sweep.pass).toHaveBeenCalledTimes(1);
    sweep.release();
    await first;

    const follow = held();
    const other = setup({ followChanges: follow.pass });
    const pending = other.scheduler.runOnce();
    await other.scheduler.runOnce();
    expect(follow.pass).toHaveBeenCalledTimes(1);
    follow.release();
    await pending;
  });

  it("003 EARS-19: a failed sweep is tried again after a delay, not on every tick", async () => {
    vi.useFakeTimers();
    const { service, scheduler } = setup({
      sweep: vi.fn(() => Promise.reject(new Error("listUsers boom"))),
    });
    await scheduler.runOnce();
    vi.advanceTimersByTime(60_000);
    await scheduler.runOnce();
    expect(service.sweep).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(30 * 60_000);
    await scheduler.runOnce();
    expect(service.sweep).toHaveBeenCalledTimes(2);
  });

  it("003 EARS-19: a failed change pass is swallowed and the next tick tries again", async () => {
    const { service, scheduler } = setup({
      followChanges: vi.fn(() => Promise.reject(new Error("boom"))),
    });
    await expect(scheduler.runOnce()).resolves.toBeUndefined();
    await expect(scheduler.runOnce()).resolves.toBeUndefined();
    expect(service.followChanges).toHaveBeenCalledTimes(2);
  });

  it("003 EARS-19: the log line of a failed pass holds no email or phone", async () => {
    const error = vi
      .spyOn(Logger.prototype, "error")
      .mockImplementation(() => undefined);
    const email = "ivan.petrov@example.ru";
    const phone = "+79161234567";
    const failed = () =>
      Promise.reject(
        new DrizzleQueryError(
          'insert into "users" values ($1, $2)',
          [email, phone],
          Object.assign(new Error(`Key (email)=(${email}) exists`), {
            code: "23505",
            constraint: "users_email_unique",
          }),
        ),
      );
    const { scheduler } = setup({ followChanges: failed, sweep: failed });
    await scheduler.runOnce();
    const logged = error.mock.calls.flat().map(String);
    error.mockRestore();
    expect(logged).toHaveLength(2);
    for (const line of logged) {
      expect(line).toContain("23505 users_email_unique");
      expect(line).not.toContain(email);
      expect(line).not.toContain(phone);
    }
  });
});
