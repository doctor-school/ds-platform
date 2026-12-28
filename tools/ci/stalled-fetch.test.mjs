import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parse } from "yaml";

/**
 * #5085 — git has no time limit on a silent connection, and actions/checkout retries
 * only a fetch that fails. Both variables are needed: git ignores one alone.
 */
for (const file of ["ci.yml", "pr-body-guards.yml"])
  test(`#5085: ${file} makes a stalled git fetch fail`, () => {
    const { env } = parse(
      readFileSync(
        new URL(`../../.github/workflows/${file}`, import.meta.url),
        "utf8",
      ),
    );
    for (const name of ["GIT_HTTP_LOW_SPEED_LIMIT", "GIT_HTTP_LOW_SPEED_TIME"])
      assert.ok(Number(env[name]) > 0, `${name} is ${env[name]}`);
  });
