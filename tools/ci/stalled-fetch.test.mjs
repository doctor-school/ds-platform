import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { parse } from "yaml";

/**
 * #5085, #5149 — git has no time limit on a slow download, and actions/checkout retries
 * only a fetch that fails. Both variables are needed: git ignores one alone.
 *
 * The bounds: a download that held a job until its limit averaged below 370 000 B/s
 * (654 MB not finished in 1798 s), so a limit under 500 000 can let it through; a time
 * over 60 s makes three tries too long.
 *
 * Only direct uses count: a local action (`uses: ./…`) needs a checkout before it, and
 * a called workflow does not get the caller's env, so it is checked as its own file.
 */
const dir = new URL("../../.github/workflows/", import.meta.url);
const checkingOut = readdirSync(dir)
  .filter((file) => /\.ya?ml$/.test(file))
  .map((file) => [file, parse(readFileSync(new URL(file, dir), "utf8"))])
  .filter(([, { jobs }]) =>
    Object.values(jobs).some(({ steps = [] }) =>
      steps.some(({ uses }) => uses?.startsWith("actions/checkout@")),
    ),
  );

test("#5085: there are workflows that check the code out", () => {
  assert.notEqual(checkingOut.length, 0);
});

for (const [file, { env }] of checkingOut)
  test(`#5149: ${file} makes a slow git fetch fail`, () => {
    const limit = env?.GIT_HTTP_LOW_SPEED_LIMIT;
    const time = env?.GIT_HTTP_LOW_SPEED_TIME;
    assert.ok(Number(limit) >= 500_000, `GIT_HTTP_LOW_SPEED_LIMIT is ${limit}`);
    assert.ok(
      Number(time) > 0 && Number(time) <= 60,
      `GIT_HTTP_LOW_SPEED_TIME is ${time}`,
    );
  });
