#!/usr/bin/env node
// tools/staging/golden-age.mjs — Issue #5168.
//
// Refuses a stage suite over golden data that are too old. The dataset is written around
// the instant of its seed (packages/db/src/seed/golden/now.ts), and a re-run of a part of
// the suite alone (`gh run rerun <run> --failed`) does not seed again. The check is made
// once for all parts; its outputs `start-by` (epoch seconds) and `repeat` let each part
// refuse a start that is too late for the data (#5178).
//
//   ssh … "status stage-main <sha>" | node tools/staging/golden-age.mjs --sha <sha> --run <run id>
//
// The age is counted from the START of the `seed` step in the box's own release record
// (ds-release): the box writes it when it seeds, and no re-run of a GitHub job can move it.
// Exit 0 = fresh, 1 = too old or unknown (one `::error::` line, and the step summary).

import { appendFileSync, readFileSync } from "node:fs";
import { parseArgs } from "node:util";

import { isMain } from "../deploy/lib/is-main.mjs";
import { PART_LIMIT_MINUTES, PART_QUEUE_MINUTES } from "./suite-parts.mjs";

/**
 * How long the dataset holds after its seed. The tightest window is a live room: it starts
 * up to 45 min before the seed and leaves «Будущие» 6 h after its start (004 EARS-7).
 */
export const GOLDEN_WINDOW_MS = (6 * 60 - 45) * 60_000;

/** The latest START of a part: one that runs up to its job's limit still ends in the window. */
export const GOLDEN_START_LIMIT_MS = GOLDEN_WINDOW_MS - PART_LIMIT_MINUTES * 60_000;

/**
 * The age at the check, which is made once, before any part (#5178): a part may then wait
 * for a machine for PART_QUEUE_MINUTES. One that waited longer, or that is re-run alone,
 * meets `startBy` and refuses.
 */
export const GOLDEN_AGE_LIMIT_MS = GOLDEN_START_LIMIT_MS - PART_QUEUE_MINUTES * 60_000;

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
 * @returns {{ ok: true, ageMs: number, seededAt: string, startBy: number } | { ok: false, superseded?: true, reason: string }}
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
  if (release.state === "superseded")
    return {
      ok: false,
      superseded: true,
      reason: "this commit is superseded: a newer commit holds stage main",
    };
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
  const startBy = Math.floor((Date.parse(seed.startedAt) + GOLDEN_START_LIMIT_MS) / 1000);
  return { ok: true, ageMs, seededAt: seed.startedAt, startBy };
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

/** No command for a superseded commit: a repeated converge would put stage back on it. */
export function refusalMessage({ reason, superseded }, runId) {
  if (superseded)
    return `Suite not run: ${reason}, and the newer Main candidate run decides.`;
  return (
    `Suite not run: ${reason}. Once this run has ended, and only if no newer Main ` +
    `candidate run waits or runs (the re-run would replace it), repeat the converge ` +
    `(it seeds again) and the suite together: ${repeatCommand(runId)}`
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
    if (process.env.GITHUB_OUTPUT)
      appendFileSync(
        process.env.GITHUB_OUTPUT,
        `start-by=${verdict.startBy}\nrepeat=${repeatCommand(values.run)}\n`,
      );
    return;
  }
  const message = refusalMessage(verdict, values.run);
  console.log(`::error::${message}`);
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `- ${message}\n`);
  process.exitCode = 1;
}

if (isMain(import.meta.url)) main();
