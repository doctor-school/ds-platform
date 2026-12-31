/**
 * The hold on slot `main` (#4259): one run owns the slot at a time — either the
 * automatic converge plus its suite, or an operator `e2e:stage main` run.
 *
 * The automatic side is already serialised by Actions itself: it is the stage part of a
 * Main candidate run (`main-candidate.yml` calls `stage.yml`, #5127), in the `stage-main`
 * concurrency group. Its converge job and the parts of its suite (#5178) hold the slot
 * together from the moment the converge is queued until the last part ends; the images before them and the CI
 * beside them do not. That run is the holder; nothing on the box duplicates it.
 *
 * The operator side has no Actions run, so an operator run records its hold on the box
 * (`SLOT_HOLD_PATH`, root-owned, written as root over the operator's ssh). It
 * names the holder and the moment it was taken, and carries `until` — the stale bound
 * after which a crashed holder no longer owns the slot.
 *
 *   - `e2e:stage main` from a workstation refuses (exit 3) while another operator's
 *     hold is live, takes its own hold, then refuses while the stage part of a Main
 *     candidate run is live (and drops its hold); it drops the hold when it ends.
 *   - The converge (`slot.mjs up|sync|reset main`, the release driver's unit included)
 *     refuses while an operator hold is live, naming it.
 *
 * The hold is taken BEFORE the Actions read, so the race closes: a stage part that
 * starts after the read finds the hold when its converge starts.
 *
 * Everything here is pure (the decision, the record, the shell text), so
 * `slot-hold.test.mjs` pins it on a machine with no box.
 */

import { randomBytes } from "node:crypto";

import { CANDIDATE_WORKFLOW } from "../deploy/lib/registry.mjs";
import { MACHINES, PART_LIMIT_MINUTES, PART_NAMES, PART_QUEUE_MINUTES } from "./suite-parts.mjs";

/** The hold record on the stage box; `/var/lib/ds-platform` already holds the e2e reports. */
export const SLOT_HOLD_DIR = "/var/lib/ds-platform/slot-holds";
export const SLOT_HOLD_PATH = `${SLOT_HOLD_DIR}/main.json`;

/**
 * The stale bound of an operator hold: a full workstation run of the suite, its axe
 * and live-tier legs measured at under an hour (#4096: 45 min for the suite alone);
 * twice that is margin. A holder that crashed without dropping its hold stops
 * blocking converges once this has passed.
 */
export const OPERATOR_HOLD_MS = 2 * 60 * 60 * 1000;

/**
 * The stale bound of a live stage part, from its newest job's start: its converge job's
 * `timeout-minutes: 55`, the wait of a suite part for a machine and its time limit, plus
 * 15 minutes for the verdict job. GitHub ends a job at its limit, so a run
 * still reported live past this is GitHub's own wedge, not a converge.
 */
export const ACTIONS_RUN_HOLD_MS = (55 + PART_QUEUE_MINUTES + PART_LIMIT_MINUTES + 15) * 60 * 1000;

/**
 * The exit of a run that does not get the slot (held, or the hold / `gh` unreadable):
 * apart from e2e:stage's 1 (a leg failed) and 2 (the slot does not serve the target or
 * the run was narrowed), so a caller such as tools/deploy/stage-main-check.mjs names
 * the right cause.
 */
export const HOLD_REFUSED_EXIT = 3;

/** The release driver's bound on a failure note's reason (FAILURE_REASON_MAX). */
const FAILURE_REASON_MAX = 160;

/** The `gh run list` fields `actionsRunHold` reads. */
const CANDIDATE_RUN_FIELDS = "databaseId,status,createdAt,displayTitle,url";

const HOLDER_RE = /^[\w .:@()/#+-]{1,160}$/;
const HOLD_ID_RE = /^[0-9a-f]{8}$/;

/** The holder name of an operator run: who, from where, which process. */
export function operatorHolder({ user, host, pid }) {
  const clean = (s) => String(s ?? "").replace(/[^\w.-]/g, "") || "unknown";
  return `operator ${clean(user)}@${clean(host)} e2e:stage main (pid ${Number(pid) || 0})`;
}

/**
 * The record an operator run writes: holder, an opaque hold id, since, until
 * (ISO-8601 UTC). The holder (`<user>@<host>`) stays on the box and the operator's
 * terminal; anything the public Actions log shows names the hold by its `id` only.
 */
export function holdRecord({ holder, now, boundMs = OPERATOR_HOLD_MS, id = randomBytes(4).toString("hex") }) {
  if (!HOLDER_RE.test(holder)) throw new Error(`bad slot holder: ${JSON.stringify(holder)}`);
  if (!HOLD_ID_RE.test(id)) throw new Error(`bad slot hold id: ${JSON.stringify(id)}`);
  return {
    slot: "main",
    holder,
    id,
    since: new Date(now).toISOString(),
    until: new Date(now + boundMs).toISOString(),
  };
}

/**
 * The record read back from the box: `null` when there is none (empty text),
 * `{ unreadable: true }` when the file holds anything that is not a record.
 */
export function parseHold(text) {
  if (text === undefined || text === null || String(text).trim() === "") return null;
  try {
    const doc = JSON.parse(text);
    const since = Date.parse(doc?.since);
    const until = Date.parse(doc?.until);
    if (
      doc?.slot !== "main" ||
      typeof doc.holder !== "string" ||
      !HOLDER_RE.test(doc.holder) ||
      typeof doc.id !== "string" ||
      !HOLD_ID_RE.test(doc.id) ||
      Number.isNaN(since) ||
      Number.isNaN(until)
    ) {
      return { unreadable: true };
    }
    return { holder: doc.holder, id: doc.id, since: doc.since, until: doc.until };
  } catch {
    return { unreadable: true };
  }
}

/**
 * The decision for a run that wants slot `main`, given the hold on record.
 *
 *   proceed — no hold, or the hold is `self`'s own;
 *   refuse  — another holder's hold is live; `reason` names it and since when;
 *   reclaim — the hold is past its `until` (a crashed holder) or unreadable; the
 *             caller takes the slot and `reason` says whose hold it overrode.
 */
export function slotHoldDecision({ hold, now, self }) {
  if (hold === null || hold === undefined) return { action: "proceed" };
  if (hold.unreadable) {
    return { action: "reclaim", reason: `the hold record ${SLOT_HOLD_PATH} is unreadable` };
  }
  if (self !== undefined && hold.holder === self) return { action: "proceed" };
  if (now >= Date.parse(hold.until)) {
    return {
      action: "reclaim",
      reason: `the hold of ${hold.holder} since ${hold.since} went stale at ${hold.until}`,
    };
  }
  return {
    action: "refuse",
    holder: hold.holder,
    id: hold.id,
    since: hold.since,
    reason: `slot main is held by ${hold.holder} since ${hold.since} (stale after ${hold.until})`,
  };
}

const LIVE_RUN_STATUSES = new Set(["queued", "in_progress", "waiting", "pending", "requested"]);

/** Whether a run can hold the slot at all: its jobs are read only then. */
const isLiveRun = (run) => LIVE_RUN_STATUSES.has(run?.status);

const STAGE_PART = "stage / ";

/**
 * When the live stage part of a Main candidate run started (ms), or `null` when the part
 * has not begun or is over. Between the converge and the suite no job of it runs and the
 * slot is still held, so it ends with the LAST part of its suite, or with a converge that
 * did not succeed. A job that ended green may have handed its work over, for want of a path
 * to the box (#5284) or by its region (#5291): then the next of MACHINES does it, and
 * GitHub lists that one as skipped otherwise.
 * The start is its newest job's: a re-run lists the converge of an earlier
 * attempt, and the run itself may have waited for hours. An unreadable one falls back to
 * the run's creation.
 */
function stagePartStart(run) {
  const part = (run.jobs ?? []).filter((j) => String(j?.name).startsWith(STAGE_PART));
  if (part.length === 0) return null;
  const job = (name) => part.find((j) => j.name === `${STAGE_PART}${name}`);
  const converge = job("converge");
  const ended = (name) => {
    for (const machine of MACHINES) {
      const suite = job(`suite-${name}${machine}`);
      if (suite?.status !== "completed") return false;
      if (suite.conclusion !== "success") return true;
    }
    return true;
  };
  const over = PART_NAMES.some((name) => job(`suite-${name}`))
    ? PART_NAMES.every(ended)
    : converge?.status === "completed" && converge.conclusion !== "success";
  if (over) return null;
  const starts = part.map((j) => Date.parse(j.startedAt)).filter((t) => !Number.isNaN(t));
  return starts.length > 0 ? Math.max(...starts) : Date.parse(run.createdAt);
}

/**
 * The automatic side as a hold: the Main candidate run whose stage part is live. `runs`
 * carry their `jobs` (a PR-slot `stage.yml` run holds `pr-<N>` and is not among them).
 * Returns the hold-shaped record `slotHoldDecision` reads, or `null`. A part older than
 * `ACTIONS_RUN_HOLD_MS` is past every job limit: its record is already stale.
 */
export function actionsRunHold(runs) {
  const live = (runs ?? [])
    .filter(isLiveRun)
    .map((run) => ({ run, start: stagePartStart(run) }))
    .filter(({ start }) => start !== null && !Number.isNaN(start))
    .sort((a, b) => a.start - b.start);
  if (live.length === 0) return null;
  const { run, start } = live[0];
  return {
    holder: `Actions run ${run.databaseId} (${run.displayTitle}, ${run.status}) ${run.url}`,
    since: new Date(start).toISOString(),
    until: new Date(start + ACTIONS_RUN_HOLD_MS).toISOString(),
  };
}

/**
 * The runs `actionsRunHold` judges, a live one with its jobs, or `undefined` when a read
 * failed: whether the slot is held is then unknown. `gh(argv)` → `{status, stdout}`.
 */
export function readCandidateRuns(gh) {
  try {
    const read = (argv) => {
      const out = gh(["gh", "run", ...argv]);
      if (out.status !== 0) throw new Error(`gh run ${argv[0]} exited ${out.status}`);
      return JSON.parse(out.stdout);
    };
    return read([
      "list", "--workflow", CANDIDATE_WORKFLOW, "--limit", "20", "--json", CANDIDATE_RUN_FIELDS,
    ]).map((run) =>
      isLiveRun(run) ? { ...run, ...read(["view", String(run.databaseId), "--json", "jobs"]) } : run,
    );
  } catch {
    return undefined;
  }
}

/** The refusal line of a run that does not get the slot, with the way out. */
export function holdRefusal(decision, who) {
  return (
    `${who} refuses: ${decision.reason}. One run owns slot main at a time (#4259); ` +
    "wait for the holder to finish, or — if it crashed — for its stale bound."
  );
}

// --- the box (shell text only; the callers run it over their own transport) -------

/** Prints the record, or nothing when there is none. */
export function readHoldScript() {
  return `if sudo test -f ${SLOT_HOLD_PATH}; then sudo cat ${SLOT_HOLD_PATH}; fi`;
}

const b64 = (text) => Buffer.from(text, "utf8").toString("base64");
const recordText = (record) => `${JSON.stringify(record)}\n`;
// `$(…)` strips trailing newlines on both sides, so a record compares equal to the
// trimmed text a read returned.
const decoded = (text) => `"$(printf '%s' '${b64(text)}' | base64 -d)"`;

/**
 * The take, as ROOT (`remoteBash({ asRoot: true })`): create-if-absent, never an
 * overwrite. The record is written to a temp file and HARD-LINKED onto the hold path —
 * `ln` fails when the path exists, so of two takes inside one round-trip exactly one
 * wins. Prints `taken`, or `held` and the record that stands (`parseTakeResult`).
 */
export function takeHoldScript(record, dir = SLOT_HOLD_DIR) {
  return [
    "set -eu",
    `install -d -m 0755 ${dir}`,
    `tmp=$(mktemp ${dir}/.main.XXXXXX)`,
    `printf '%s' '${b64(recordText(record))}' | base64 -d > "$tmp"`,
    'chmod 0644 "$tmp"',
    `if ln -- "$tmp" ${dir}/main.json 2>/dev/null; then rm -f -- "$tmp"; echo taken; ` +
      `else rm -f -- "$tmp"; echo held; cat ${dir}/main.json 2>/dev/null || true; fi`,
  ].join("\n");
}

/**
 * The reclaim of a stale hold, as ROOT — a separate, explicit step: the record is
 * renamed aside (one rename wins), and only when it is still exactly `staleText`, the
 * record the caller decided was stale, is it dropped and `record` taken as above.
 * Anything else (another reclaimer's fresh hold) is linked back and reported `held`.
 */
export function reclaimHoldScript(staleText, record, dir = SLOT_HOLD_DIR) {
  return [
    "set -eu",
    `install -d -m 0755 ${dir}`,
    `aside=${dir}/.stale.$$`,
    `if mv -T -- ${dir}/main.json "$aside" 2>/dev/null; then`,
    `  if [ "$(cat "$aside")" = ${decoded(staleText)} ]; then rm -f -- "$aside"; ` +
      `else ln -- "$aside" ${dir}/main.json 2>/dev/null || true; rm -f -- "$aside"; ` +
      `echo held; cat ${dir}/main.json 2>/dev/null || true; exit 0; fi`,
    "fi",
    takeHoldScript(record, dir).split("\n").slice(2).join("\n"),
  ].join("\n");
}

/** Drops the record only while it is still `record` — never another holder's hold. As ROOT. */
export function clearHoldScript(record, dir = SLOT_HOLD_DIR) {
  return [
    "set -eu",
    `aside=${dir}/.clear.$$`,
    `if mv -T -- ${dir}/main.json "$aside" 2>/dev/null; then`,
    `  if [ "$(cat "$aside")" != ${decoded(recordText(record))} ]; then ln -- "$aside" ${dir}/main.json 2>/dev/null || true; fi`,
    '  rm -f -- "$aside"',
    "fi",
  ].join("\n");
}

/** `{ taken: true }`, or `{ taken: false, held: <the record text that stands> }`. */
export function parseTakeResult(out) {
  const [first, ...rest] = String(out ?? "").trim().split(/\r?\n/);
  if (first === "taken") return { taken: true };
  if (first === "held") return { taken: false, held: rest.join("\n") };
  throw new Error(`the slot hold take gave an unexpected answer: ${JSON.stringify(first)}`);
}

/**
 * The converge side (`slot.mjs up|sync|reset main`): the record read from the box,
 * decided with no `self` (a converge never holds the record itself — its hold is its
 * Main candidate run). `{ refusal }` names the live operator holder; `{ note }` names a
 * stale one the converge overrides; `{}` when the slot is free.
 */
export function convergeHoldCheck({ text, now, command }) {
  const decision = slotHoldDecision({ hold: parseHold(text), now });
  if (decision.action === "refuse") {
    return {
      refusal: holdRefusal(decision, `slot ${command} main`),
      // The release driver records it for `status stage-main`; stage.yml prints it in
      // the converge step and its summary — the PUBLIC Actions log, so the note names the
      // hold by its opaque id, never the operator's `<user>@<host>` (the box journal has it).
      failureNote: {
        phase: "slot-hold",
        reason: `slot main is held by an operator e2e:stage main run (hold ${decision.id}) since ${decision.since}`.slice(
          0,
          FAILURE_REASON_MAX,
        ),
      },
    };
  }
  if (decision.action === "reclaim") return { note: `# ${decision.reason}; the converge proceeds` };
  return {};
}
