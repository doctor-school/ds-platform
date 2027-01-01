#!/usr/bin/env node
/**
 * The one verdict of a stage suite that ran in parts (#5178).
 *
 *   PART_<NAME>=<job result> REPORT_<NAME>=<job output> [REFUSED_<NAME>=<reason>]
 *     [UNREACHABLE_<NAME>=true] [PART_<NAME>_AGAIN=… REPORT_<NAME>_AGAIN=… …] [PART_<NAME>_THIRD=… …] …
 *   node tools/staging/suite-verdict.mjs --out <file> [--expect-sha <sha>] [--grep <re>] [--project <name>]
 *
 * Green only when EVERY part of `suite-parts.mjs` ran, on one commit, and passed. A part
 * that is missing, cancelled, out of time or without a report makes the whole red and is
 * named. The key journeys (§6.7) are judged over the reports of all parts together, so a
 * citation of another part never reads as missing.
 *
 * A part whose machine got no answer from the stage before its first test (#5284), or did
 * not ask it because of its region (#5291), ended green and empty, and its `-again` job ran
 * it on another machine, or handed it to the `-third` one (#5306): the job that ran it is the
 * only one read. `UNREACHABLE_<NAME>` never counts as a pass.
 *
 * A part that lost the stage in the middle of its tests (#5306) is red with that as its
 * reason; what it had run until then still counts.
 *
 * A test that passed on its second try (§6.5) is a passed one, and named.
 *
 * Writes `{ ok, description, block, tally, unstable }` to `--out` and prints the block; the exit is
 * 0 whenever it was written. The workflow posts it: `description` is the `stage-suite`
 * status, `block` and `tally` the comment on a PR, `unstable` the tests that passed on their
 * second try, for `unstable-issues.mjs`.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";

import { isMain } from "../deploy/lib/is-main.mjs";
import {
  compactTally,
  KEY_JOURNEYS_PATH,
  grepSelection,
  keyJourneyTests,
  keyJourneyVerdict,
  renderVerdictBlock,
  reportTally,
  STATUS_DESCRIPTION_MAX,
  suiteStatusDescription,
  summarizeReport,
} from "./e2e-stage.mjs";
import { decodePartResult, MACHINES, PART_NAMES, SPLIT_LEGS } from "./suite-parts.mjs";

const NOT_RUN = "not run";
const LOST = "lost the stage during its tests";
const UNREACHABLE = "stage unreachable from the third machine";

/** Why a part gives no verdict, or null when it gave one. */
function partProblem({ result, data, refused, unreachable }, sha) {
  if (refused) return refused;
  if (unreachable) return UNREACHABLE;
  if (result === undefined || result === "" || result === "skipped") return NOT_RUN;
  if (result === "cancelled") return "cancelled";
  if (data?.refusal) return "refused";
  if (!data || !Array.isArray(data.legs) || data.legs.length === 0) return "no report";
  if (sha !== undefined && data.sha !== sha) return "another commit";
  if (data.lost === true) return LOST;
  const green = [...data.legs, ...(data.live ?? [])].every((leg) => leg.ok === true);
  return green && result !== "success" ? `job ${result}` : null;
}

/** The status when no part gave a report: one reason, or each part's. */
function notRunDescription(problems) {
  const [reason, ...others] = new Set(problems.map(({ why }) => why));
  if (others.length === 0) return `suite not run: ${reason}`;
  const named = `suite not run: ${problems.map(({ name, why }) => `${name} (${why})`).join(", ")}`;
  if (named.length <= STATUS_DESCRIPTION_MAX) return named;
  // Each reason once, with its parts.
  const parts = Map.groupBy(problems, ({ why }) => why);
  const grouped = [...parts].map(([why, all]) => `${why} (${all.map(({ name }) => name).join(", ")})`);
  // GitHub refuses a longer status, and the suite would stay without one.
  for (let shown = grouped.length; shown > 0; shown -= 1) {
    const rest = grouped.length - shown;
    const text = `suite not run: ${grouped.slice(0, shown).join(", ")}${rest > 0 ? ` +${rest} more` : ""}`;
    if (text.length <= STATUS_DESCRIPTION_MAX) return text;
  }
  return `suite not run: ${problems.length} parts, each for a reason of its own`;
}

/**
 * @param {{ parts: Record<string, { result?: string, data?: object, refused?: string, unreachable?: boolean }>,
 *   citations?: object[], sha?: string, grep?: string,
 *   project?: string }} input
 *   `sha`: the commit every part must have run on; `citations` only for the release check.
 */
export function mergeParts({ parts, citations, sha, grep, project }) {
  const seen = PART_NAMES.map((name) => ({ name, ...(parts[name] ?? {}) }));
  const expected = sha ?? seen.find((p) => p.data?.sha)?.data.sha;
  const problems = seen.flatMap((p) => {
    const why = partProblem(p, expected);
    return why === null ? [] : [{ name: p.name, why, refusal: p.data?.refusal }];
  });
  const ran = seen.filter((p) => Array.isArray(p.data?.legs));

  // One report per leg: a split leg has its tests in several parts.
  const reports = new Map();
  for (const { data } of ran)
    for (const [leg, report] of Object.entries(data.reports ?? {})) {
      const suites = [...(reports.get(leg)?.suites ?? []), ...(report?.suites ?? [])];
      reports.set(leg, { suites });
    }

  const tag = (name, part) => (SPLIT_LEGS[name] ? `${name} [${part}]` : name);
  const legs = ran.flatMap((p) => p.data.legs.map((leg) => ({ ...leg, name: tag(leg.name, p.name) })));
  const live = ran.flatMap((p) =>
    (p.data.live ?? []).map((leg) => ({ ...leg, name: tag(leg.name, p.name) })),
  );
  legs.push(...problems.map(({ name, why }) => ({ name: `part ${name} (${why})`, ok: false })));

  const isLost = (name) => problems.some((p) => p.name === name && p.why === LOST);
  // A leg that was cut off with its part ended in no way of its own.
  const whole = ran.filter((p) => !isLost(p.name));
  const union = (key) => [...new Set(whole.flatMap((p) => p.data.verdict?.[key] ?? []))];
  const verdict = {
    parts: problems.filter((p) => !isLost(p.name)).map(({ name, why }) => `${name} (${why})`),
    lost: problems.filter((p) => isLost(p.name)).map(({ name }) => name),
    died: union("died"),
    exited: union("exited"),
    axeBlocking: union("axeBlocking"),
    keyJourneyRows: [],
    suiteExited: whole.some((p) => p.data.verdict?.suiteExited === true),
    providers: ran.flatMap((p) => p.data.verdict?.providers ?? []),
    unstable: ran.flatMap((p) =>
      (p.data.verdict?.unstable ?? []).map((test) => ({ ...test, part: p.name })),
    ),
  };
  let journeyFailures = [];
  if (citations !== undefined) {
    const required = keyJourneyVerdict(citations, reports);
    legs.push(required);
    // The rows a missing part owes follow from the part; the status names the cause.
    if (problems.length === 0) verdict.keyJourneyRows = required.rows;
    journeyFailures = required.failures;
  }
  const summary = summarizeReport(reports.get("suite"));
  // A filter may leave a part empty, never all of them.
  if (grep || project) {
    const chosen = grepSelection({ grep, summary, live });
    legs.push(grep ? chosen : { ...chosen, name: `project ${project}` });
  }

  const liveNames = [...reports.keys()].filter((leg) => leg !== "suite");
  const first = ran[0]?.data;
  const tally = { passed: 0, failed: 0, flaky: 0, skipped: 0, failing: [] };
  for (const [leg, report] of reports) {
    const one = reportTally(report);
    for (const key of ["passed", "failed", "flaky", "skipped"]) tally[key] += one[key];
    tally.failing.push(...one.failing.map((title) => `${leg}: ${title}`));
  }
  // An axe leg hands over no report, only its tests that needed the second try.
  tally.secondTry = verdict.unstable.length;
  const notRun = [
    ...new Map(ran.flatMap((p) => p.data.notRun ?? []).map((t) => [t.title, t])).values(),
  ];
  return {
    ok: problems.length === 0 && [...legs, ...live].every((leg) => leg.ok === true),
    description:
      ran.length === 0
        ? notRunDescription(problems)
        : suiteStatusDescription({
            suite: reports.get("suite"),
            live: liveNames.map((name) => ({ name, report: reports.get(name) })),
            verdict,
          }),
    block: renderVerdictBlock({
      slot: first?.slot ?? "?",
      healthUrl: first?.healthUrl ?? "?",
      sha: expected,
      summary,
      legs,
      live,
      axeNote: first?.axeNote ?? "?",
      reportDir: "one per part",
      preflightReason: problems.find((p) => p.refusal)?.refusal,
      notRun,
      unstable: verdict.unstable,
    }),
    tally: ran.length > 0 ? compactTally(tally) : undefined,
    unstable: verdict.unstable,
    journeyFailures,
  };
}

/** The parts as the workflow hands them over; one variable per job and kind. */
export function partsFromEnv(env) {
  const jobOf = (name, machine) => {
    const key = `${name}${machine}`.toUpperCase().replace("-", "_");
    return {
      result: env[`PART_${key}`],
      data: decodePartResult(env[`REPORT_${key}`]),
      refused: env[`REFUSED_${key}`] || undefined,
      unreachable: env[`UNREACHABLE_${key}`] === "true",
    };
  };
  return Object.fromEntries(
    PART_NAMES.map((name) => {
      const jobs = MACHINES.map((machine) => jobOf(name, machine));
      const last = jobs.pop();
      // The condition of the next job in stage.yml. One that ended otherwise is judged by its end.
      const ran = jobs.find((job) => !(job.result === "success" && job.unreachable));
      return [name, ran ? { ...ran, unreachable: false } : last];
    }),
  );
}

function main() {
  const { values } = parseArgs({
    options: {
      out: { type: "string" },
      "expect-sha": { type: "string" },
      grep: { type: "string" },
      project: { type: "string" },
    },
  });
  if (!values.out) throw new Error("usage: suite-verdict.mjs --out <file> [--expect-sha <sha>] [--grep <re>] [--project <name>]");
  const sha = values["expect-sha"];
  const merged = mergeParts({
    parts: partsFromEnv(process.env),
    citations: sha ? keyJourneyTests(JSON.parse(readFileSync(KEY_JOURNEYS_PATH, "utf8"))) : undefined,
    sha,
    grep: values.grep || undefined,
    project: values.project || undefined,
  });
  for (const failure of merged.journeyFailures) console.log(`key journey FAIL: ${failure}`);
  console.log(merged.block);
  console.log(merged.description);
  writeFileSync(values.out, JSON.stringify(merged));
}

if (isMain(import.meta.url)) main();
