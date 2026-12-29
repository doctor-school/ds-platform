import { test } from "@playwright/test";

import { resolveGoldenDoctor, type GoldenDoctor } from "./golden.js";

/**
 * #5178 — the first pool account of this run. Parts of the stage suite run at the same
 * time against one slot, so each has accounts of its own
 * (`tools/staging/suite-parts.mjs`); a run of the whole suite starts at 0.
 */
export function goldenAccountOffset(
  env: Readonly<Record<string, string | undefined>> = process.env,
): number {
  const offset = Number(env.E2E_GOLDEN_ACCOUNT_OFFSET ?? 0);
  if (!Number.isInteger(offset) || offset < 0)
    throw new Error(
      `E2E_GOLDEN_ACCOUNT_OFFSET=${env.E2E_GOLDEN_ACCOUNT_OFFSET} — expected a non-negative integer.`,
    );
  return offset;
}

/** The pool account of worker `worker`: never one of another part of the suite. */
export function goldenAccountIndex(
  worker: number,
  env: Readonly<Record<string, string | undefined>> = process.env,
): number {
  const own = env.E2E_GOLDEN_ACCOUNT_COUNT;
  if (own !== undefined && !(worker < Number(own)))
    throw new Error(
      `worker ${worker} needs a golden account, and this part of the stage suite has ${own} golden accounts ` +
        `(tools/staging/suite-parts.mjs). Move the test to a part with one per worker.`,
    );
  return goldenAccountOffset(env) + worker;
}

/**
 * #2805 — the golden doctor THIS Playwright worker signs in as.
 *
 * The suite runs on parallel workers (`playwright.config.ts`), and each worker
 * owns one account of the golden worker pool, picked by `parallelIndex` — the
 * 0..workers-1 slot a worker keeps for its whole life, reused by its replacement
 * after a failure. Every step and walk that names a golden doctor resolves it
 * here, never through a bare `resolveGoldenDoctor(seed)`, so two workers can
 * never sign in as, log out of, or arm a reset on the same account.
 *
 * Callable only inside a running test (`test.info()` throws elsewhere) — the
 * pure resolver stays in `golden.ts` for unit tests.
 */
export function resolveWorkerGoldenDoctor(seedName: string): GoldenDoctor {
  return resolveGoldenDoctor(
    seedName,
    goldenAccountIndex(test.info().parallelIndex),
  );
}
