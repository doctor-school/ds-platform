import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { parse } from "yaml";

import { PART_LIMIT_MINUTES, PART_QUEUE_MINUTES } from "./suite-parts.mjs";
import {
  GOLDEN_AGE_LIMIT_MS,
  GOLDEN_START_LIMIT_MS,
  goldenAgeVerdict,
  refusalMessage,
  repeatCommand,
} from "./golden-age.mjs";

const SHA = "0123456789abcdef0123456789abcdef01234567";
const HOUR = 60 * 60_000;
const SEEDED = "2026-12-28T20:14:00Z";
const at = (ms) => new Date(Date.parse(SEEDED) + ms);

const seed = {
  name: "seed",
  startedAt: SEEDED,
  endedAt: "2026-12-28T20:15:10Z",
  rc: 0,
};
const status = (release = {}) =>
  JSON.stringify({
    release: {
      sha: SHA,
      state: "succeeded",
      steps: [{ name: "migrate" }, seed],
      ...release,
    },
    unitAlive: null,
    driver: { active: "inactive", rc: 0 },
  });
const verdict = (text, now = at(HOUR)) =>
  goldenAgeVerdict({ text, sha: SHA, now });

describe("5168: the age of the golden data", () => {
  it("is fresh up to the limit, counted from the start of the box's seed step", () => {
    for (const age of [0, 45 * 60_000, GOLDEN_AGE_LIMIT_MS])
      assert.deepEqual(verdict(status(), at(age)), {
        ok: true,
        ageMs: age,
        seededAt: SEEDED,
        startBy: (Date.parse(SEEDED) + GOLDEN_START_LIMIT_MS) / 1000,
      });
  });

  it("is too old past the limit, and the reason names the age, the seed time and the limit", () => {
    const { ok, reason } = verdict(status(), at(5 * HOUR + 53 * 60_000));
    assert.equal(ok, false);
    assert.equal(
      reason,
      `the golden data are 5 h 53 min old (seeded ${SEEDED}), over the limit of 2 h 30 min`,
    );
    assert.equal(verdict(status(), at(GOLDEN_AGE_LIMIT_MS + 1000)).ok, false);
  });

  it("5178: a part that starts as late as allowed ends before a live room leaves the listing", () => {
    // still-to-come.ts AIR_WINDOW_MS, volume.ts LIVE_OFFSETS_MIN.
    const window = 6 * HOUR - 45 * 60_000;
    const { jobs } = parse(
      readFileSync(new URL("../../.github/workflows/stage.yml", import.meta.url), "utf8"),
    );
    const parts = Object.entries(jobs).filter(([name]) => name.startsWith("suite-"));
    assert.ok(parts.length > 1);
    for (const [name, job] of parts) {
      assert.equal(job["timeout-minutes"], PART_LIMIT_MINUTES, name);
      assert.ok(GOLDEN_START_LIMIT_MS + job["timeout-minutes"] * 60_000 <= window, name);
    }
    // The one check leaves every part the longest wait for a machine that was seen (80 min).
    assert.equal(GOLDEN_AGE_LIMIT_MS + PART_QUEUE_MINUTES * 60_000, GOLDEN_START_LIMIT_MS);
    assert.ok(PART_QUEUE_MINUTES > 80 && GOLDEN_AGE_LIMIT_MS > HOUR);
  });

  for (const [what, text, now] of [
    ["no answer", ""],
    ["an answer that is not JSON", "ds-deploy-entrypoint: refused"],
    ["no release record", JSON.stringify({ release: null })],
    ["another commit's record", status({ sha: "b".repeat(40) })],
    ["a release that is not closed as succeeded", status({ state: "running" })],
    ["no seed step", status({ steps: [{ name: "migrate" }] })],
    ["a seed step that failed", status({ steps: [{ ...seed, rc: 1 }] })],
    [
      "a seed step still running",
      status({ steps: [{ ...seed, endedAt: null, rc: null }] }),
    ],
    [
      "an unreadable time",
      status({ steps: [{ ...seed, startedAt: "yesterday" }] }),
    ],
    ["a time in the future", status(), at(-10 * 60_000)],
  ])
    it(`is unknown, and refused, on ${what}`, () => {
      const v = verdict(text, now);
      assert.equal(v.ok, false);
      assert.match(v.reason, /^the age of the golden data is unknown: /);
    });

  it("a few seconds between the two clocks are no future time", () => {
    assert.equal(verdict(status(), at(-20_000)).ok, true);
  });

  it("the repeat command finds the converge job of the run by its name", () => {
    assert.equal(
      repeatCommand("52354113204"),
      `gh run rerun --job "$(gh run view 52354113204 --json jobs --jq '.jobs[] | select(.name == "stage / converge") | .databaseId')"`,
    );
  });

  it("a commit superseded on the slot gets no command: a repeat would put stage back on it", () => {
    const message = refusalMessage(
      verdict(status({ state: "superseded" })),
      "52354113204",
    );
    assert.match(message, /superseded: a newer commit holds stage main/);
    assert.match(message, /the newer Main candidate run decides/);
    assert.doesNotMatch(message, /gh run|repeat/);
  });

  it("old data and an unknown age get the command with its condition", () => {
    for (const refused of [verdict(status(), at(3 * HOUR)), verdict("")]) {
      const message = refusalMessage(refused, "52354113204");
      assert.ok(message.endsWith(repeatCommand("52354113204")), message);
      assert.match(
        message,
        /only if no newer Main candidate run waits or runs \(the re-run would replace it\)/,
      );
    }
  });
});
