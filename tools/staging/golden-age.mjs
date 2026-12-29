#!/usr/bin/env node
// tools/staging/golden-age.mjs — Issue #5168.
//
// Refuses a stage suite over golden data that are too old. The dataset is written around
// the instant of its seed (packages/db/src/seed/golden/now.ts), and a re-run of the suite
// job alone (`gh run rerun <run> --failed`) does not seed again.
//
//   ssh … "status stage-main <sha>" | node tools/staging/golden-age.mjs --sha <sha> --run <run id>
//
// The age is counted from the START of the `seed` step in the box's own release record
// (ds-release): the box writes it when it seeds, and no re-run of a GitHub job can move it.
// Exit 0 = fresh, 1 = too old or unknown (one `::error::` line, and the step summary).

import { appendFileSync, readFileSync } from "node:fs";
import { parseArgs } from "node:util";

import { isMain } from "../deploy/lib/is-main.mjs";

/**
 * At the START of the suite. The tightest window of the dataset is a live room: it starts
 * up to 45 min before the seed and leaves «Будущие» 6 h after its start (004 EARS-7), so
 * 5 h 15 min after the seed; the suite job itself may take 2 h.
 */
export const GOLDEN_AGE_LIMIT_MS = 2 * 60 * 60_000;

/** The box and the runner keep their own clocks. */
const CLOCK_SKEW_MS = 5 * 60_000;

/** The converge job as GitHub names it in a Main candidate run. */
export const CONVERGE_JOB = "stage / converge";

const duration = (ms) => {
  const minutes = Math.floor(ms / 60_000);
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
};

/**
 * @param {{ text: string, sha: string, now?: Date }} input `text`: the answer to `status stage-main <sha>`
 * @returns {{ ok: true, ageMs: number, seededAt: string } | { ok: false, reason: string }}
 */
export function goldenAgeVerdict({ text, sha, now = new Date() }) {
  const unknown = (why) => ({
    ok: false,
    reason: `the age of the golden data is unknown: ${why}`,
  });
  let release;
  try {
    release = JSON.parse(text)?.release;
  } catch {
    return unknown("the stage box gave no readable status");
  }
  if (!release || release.sha !== sha)
    return unknown("the stage box has no release record of this commit");
  // `superseded`: the slot has moved to another commit since.
  if (release.state !== "succeeded")
    return unknown(
      "the release of this commit on the stage box is not closed as succeeded",
    );
  const seed = release.steps?.find?.((step) => step?.name === "seed");
  if (!seed || seed.rc !== 0 || !seed.endedAt)
    return unknown("its release record holds no finished seed step");
  const ageMs = now.getTime() - Date.parse(seed.startedAt);
  if (Number.isNaN(ageMs))
    return unknown("its seed step has no readable start time");
  if (ageMs < -CLOCK_SKEW_MS)
    return unknown("its seed step starts in the future");
  if (ageMs > GOLDEN_AGE_LIMIT_MS)
    return {
      ok: false,
      reason:
        `the golden data are ${duration(ageMs)} old (seeded ${seed.startedAt}), ` +
        `over the limit of ${duration(GOLDEN_AGE_LIMIT_MS)}`,
    };
  return { ok: true, ageMs, seededAt: seed.startedAt };
}

/**
 * Re-running the converge job re-runs the jobs that need it, the suite included, and
 * nothing else of the run. Each attempt gives the job a new id, hence the lookup.
 */
export function repeatCommand(runId) {
  return (
    `gh run rerun --job "$(gh run view ${runId} --json jobs ` +
    `--jq '.jobs[] | select(.name == "${CONVERGE_JOB}") | .databaseId')"`
  );
}

function main() {
  const { values } = parseArgs({
    options: { sha: { type: "string" }, run: { type: "string" } },
  });
  if (!values.sha || !/^\d+$/.test(values.run ?? "")) {
    console.error(
      "usage: golden-age.mjs --sha <sha> --run <run id>  < status JSON",
    );
    process.exit(2);
  }
  const verdict = goldenAgeVerdict({
    text: readFileSync(0, "utf8"),
    sha: values.sha,
  });
  if (verdict.ok) {
    console.log(
      `golden data: ${duration(Math.max(0, verdict.ageMs))} old, seeded ${verdict.seededAt}`,
    );
    return;
  }
  const message =
    `Suite not run: ${verdict.reason}. Once this run has ended, repeat the converge ` +
    `(it seeds again) and the suite together: ${repeatCommand(values.run)}`;
  console.log(`::error::${message}`);
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `- ${message}\n`);
  process.exitCode = 1;
}

if (isMain(import.meta.url)) main();
