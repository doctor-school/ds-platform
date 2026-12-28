import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { parse } from "yaml";

/**
 * #5085 — git has no time limit on a silent connection, and actions/checkout retries
 * only a fetch that fails. Both variables are needed: git ignores one alone.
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
  test(`#5085: ${file} makes a stalled git fetch fail`, () => {
    for (const name of ["GIT_HTTP_LOW_SPEED_LIMIT", "GIT_HTTP_LOW_SPEED_TIME"])
      assert.ok(Number(env?.[name]) > 0, `${name} is ${env?.[name]}`);
  });
