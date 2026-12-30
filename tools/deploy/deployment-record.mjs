#!/usr/bin/env node
// tools/deploy/deployment-record.mjs — record a prod release as a GitHub
// Deployment(production, sha) + a deployment_status (Issue #942, W2/L2 of #927):
// `success` from `deploy:prod`; `success` or `failure` with the owner's quote from
// the release workflow (#3158).
//
// Spec: apps/docs/content/specs/tech/2026-07-15-release-cycle-context-freshness-design-en.md
//       §2 (D3 — the deploy record lives in GitHub, not the repo), §3 (L2 unit
//       boundary), §4 (Deployment wire contract), §5 (error handling — non-fatal).
//
// Why this exists: before #942 the only durable prod-deploy record was the running
// container image tag (read back over SSH) + the live `GET /v1/health → {version}`.
// L3 (`tools/project-reality.ts`) reads a GitHub production Deployment at
// SessionStart to derive "what is deployed". This tool WRITES that record: it
// persists the aggregated release-notes text INTO the Deployment `payload` (spec
// §D3 "persist the release-notes payload into the Deployment"), so the deploy
// record and the Mattermost digest share one source of truth (#847).
//
// Two seams, mirroring release-notes.mjs:
//   - `buildDeploymentPayload(...)` — PURE, deterministic, no I/O, no `Date.now()`
//     (the caller injects `nowIso`). Assembles the two `gh api` request bodies.
//   - `createDeploymentRecord(...)` — the I/O seam. NON-FATAL by contract: it
//     never throws to the caller (the deploy has already succeeded when it runs),
//     returning `{ ok, deploymentId?, error? }`. Mirrors the never-throw posture
//     of release-notes.mjs — a record hiccup must never turn a good deploy red.

import { spawnSync } from "node:child_process";

import { envFooter } from "../ci/post-product-note.mjs";
import { isMain } from "./lib/is-main.mjs";
import { composeDigest } from "./release-notes.mjs";

const SHORT = 12;
// GitHub caps a Deployment/deployment_status `description` at 140 chars.
const GH_DESCRIPTION_MAX = 140;
const DEPLOYMENT_STATES = new Set(["success", "failure", "error"]);

/** Strip 4-byte Unicode (astral-plane code points > U+FFFF — emoji, etc.) from a
 *  string. GitHub's `deployment_status.description` / `deployment.description`
 *  columns are legacy 3-byte `utf8` and reject 4-byte chars with a 422 (the digest
 *  first line `## 🚀 Релиз на PROD` tripped this — Issue #949). BMP chars (incl.
 *  Cyrillic) survive; only surrogate-pair code points are dropped. Applied to the
 *  descriptions only — `payload.notes` (a JSON blob column) keeps the emoji. */
function stripAstral(value) {
  return [...String(value ?? "")]
    .filter((c) => c.codePointAt(0) <= 0xffff)
    .join("");
}

/** Truncate to `max` chars, appending a single-char ellipsis when it overflows so
 *  the result is always ≤ `max`. */
function truncate(value, max) {
  const s = String(value ?? "");
  if (s.length <= max) return s;
  return `${s.slice(0, max - 1)}…`;
}

/** The first non-empty (trimmed) line of a block of text, or `""`. */
function firstNonEmptyLine(text) {
  for (const line of String(text ?? "").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed) return trimmed;
  }
  return "";
}

/**
 * Whether a production Deployment ever succeeded, from its full status list
 * (`deployments/<id>/statuses`). GitHub turns an earlier successful production
 * Deployment `inactive` once a newer one succeeds, so a success a later release
 * made `inactive` still counts; a record holding only `error` or `failure` does not.
 *
 * @param {{state?: string}[] | null | undefined} statuses
 */
export function deploymentEverSucceeded(statuses) {
  return (statuses ?? []).some((s) => s?.state === "success");
}

/**
 * The payload of a Deployment as GitHub returns it (an object or its JSON text); an
 * empty object when there is none. A release record has no `kind`; a rollback or
 * redeploy record names it.
 *
 * @param {{payload?: object | string | null}} deployment
 * @returns {{kind?: string, reason?: string, from?: string | null}}
 */
export function deploymentPayload({ payload }) {
  if (typeof payload !== "string") return payload ?? {};
  try {
    return JSON.parse(payload) ?? {};
  } catch {
    return {};
  }
}

/**
 * Assemble the two `gh api` request bodies for recording a deploy — PURE, no I/O.
 *
 * The `deployment` body creates the GitHub Deployment (recorded intent); its
 * `payload` persists the release-notes text + release tag + deploy timestamp so a
 * later session can read the exact shipped digest from GitHub (spec §D3/§4). The
 * `status` body marks it `success`, points `log_url` at the live health endpoint,
 * and summarises the digest in its (≤140-char) description.
 *
 * @param {object}      args
 * @param {string}      args.sha         deployed commit SHA (Deployment `ref`).
 * @param {string|null} args.releaseTag  release tag shipped, or null (untagged).
 * @param {string|null} args.notesText   aggregated release-notes digest, or null/"".
 * @param {string}      args.healthUrl   prod health URL (the status `log_url`).
 * @param {string}      args.nowIso      caller-injected ISO deploy timestamp.
 * @param {"success"|"failure"|"error"} [args.state] the release outcome (#3158: the
 *   release workflow records a failed release too; #3179: `error` when the runner
 *   lost contact with the driver and the verdict is unknown).
 * @param {string|null} [args.ownerQuote] the owner's word that authorised the
 *   release (#3158), in the description and the payload.
 * @param {{reason: string, from?: string|null, unknownReason?: string|null,
 *   recovered?: boolean}|null} [args.rollback] a rollback
 *   record (#2987, spec 2026-10-16-release-pipeline-off-workstation §3 item 3
 *   «Rollback mode»): described `rollback to <sha12> — <reason>`, its payload
 *   carries the reason, the rolled-off SHA and the owner's word that released a held
 *   migration (#5088) instead of release notes.
 * @param {boolean} [args.redeploy] a redeploy record (#3354, same spec §3 item 3
 *   «Redeploy mode»): the live SHA run again, described `redeploy @ <sha12> —
 *   «<quote>»`, no release tag and no notes (it ships no new code).
 * @param {{phase: string|null, reason: string|null}|null} [args.failure] a failed
 *   release's or redeploy's note from `status prod <sha>` (#3439): its status
 *   description names the phase and the one-line reason; the payload keeps both.
 */
export function buildDeploymentPayload({
  sha,
  releaseTag,
  notesText,
  healthUrl,
  nowIso,
  state = "success",
  ownerQuote = null,
  rollback = null,
  redeploy = false,
  failure = null,
}) {
  if (!DEPLOYMENT_STATES.has(state)) {
    throw new Error(
      `deployment record state must be success|failure|error, got: ${state}`,
    );
  }
  const shortSha = typeof sha === "string" ? sha.slice(0, SHORT) : "";
  if (rollback) return buildRollbackPayload({ sha, shortSha, healthUrl, nowIso, state, ownerQuote, rollback });
  const failedAt = state === "failure" ? failureSuffix(failure) : "";
  if (redeploy) return buildRedeployPayload({ sha, shortSha, healthUrl, nowIso, state, ownerQuote, failedAt, failure });
  const tagLabel = releaseTag ?? "(untagged)";
  const notes = notesText ?? "";
  const failed = state === "failure";
  // `error` is GitHub's «could not determine» state, distinct from `failure`: the
  // runner lost contact with the driver (#3179), which keeps running on the box.
  const unknown = state === "error";
  const statusSummary = failed
    ? `release failed @ ${shortSha}${failedAt}`
    : unknown
      ? `verdict unknown @ ${shortSha}: lost contact; re-dispatch the SHA to record it`
      : firstNonEmptyLine(notes) || `release ${tagLabel}`;
  const quote = ownerQuote ? String(ownerQuote) : null;
  const prefix = failed ? "failed " : unknown ? "unknown " : "";
  const intent = `${prefix}release ${tagLabel} @ ${shortSha}`;

  return {
    deployment: {
      ref: sha,
      environment: "production",
      auto_merge: false,
      required_contexts: [],
      description: truncate(
        stripAstral(quote ? `${intent} — «${quote}»` : intent),
        GH_DESCRIPTION_MAX,
      ),
      payload: {
        releaseTag: releaseTag ?? null,
        notes,
        deployedAt: nowIso,
        state,
        ownerQuote: quote,
        ...(state === "failure" && failure ? { failure } : {}),
      },
    },
    status: {
      state,
      log_url: healthUrl,
      environment: "production",
      description: truncate(stripAstral(statusSummary), GH_DESCRIPTION_MAX),
    },
  };
}

// #3439: ` in <phase>: <reason>` of a failure note, or nothing without one.
function failureSuffix(failure) {
  if (!failure) return "";
  const where = failure.phase ? ` in ${failure.phase}` : "";
  const why = failure.reason ? `: ${failure.reason}` : "";
  return `${where}${why}`;
}

// Why an `error` rollback record has no verdict (#3219): the runner lost contact, the
// poll timed out while the unit kept running, or the start call was lost and the
// box showed no rollback of this run within the poll's 6-min grace.
const ROLLBACK_UNKNOWN = Object.freeze({
  "lost-contact": (s) => `rollback verdict unknown @ ${s}: lost contact with the driver`,
  timeout: (s) =>
    `rollback verdict unknown @ ${s}: not finished within 30 min, the unit keeps running on the box`,
  "not-started": (s) =>
    `rollback verdict unknown @ ${s}: the start call was lost and no rollback of this run appeared within 6 min`,
});

function buildRollbackPayload({ sha, shortSha, healthUrl, nowIso, state, ownerQuote, rollback }) {
  const reason = String(rollback.reason ?? "");
  const unknown = ROLLBACK_UNKNOWN[rollback.unknownReason] ?? ROLLBACK_UNKNOWN["lost-contact"];
  const statusSummary =
    state === "failure"
      ? `rollback failed @ ${shortSha}`
      : state === "error"
        ? unknown(shortSha)
        : rollback.recovered
          ? `rollback to ${shortSha} (verdict recovered by a re-run)`
          : `rollback to ${shortSha}`;
  return {
    deployment: {
      ref: sha,
      environment: "production",
      auto_merge: false,
      required_contexts: [],
      description: truncate(
        stripAstral(`rollback to ${shortSha} — ${reason}`),
        GH_DESCRIPTION_MAX,
      ),
      payload: {
        kind: "rollback",
        releaseTag: null,
        notes: "",
        deployedAt: nowIso,
        state,
        ownerQuote: ownerQuote ? String(ownerQuote) : null,
        reason,
        from: rollback.from ?? null,
      },
    },
    status: {
      state,
      log_url: healthUrl,
      environment: "production",
      description: truncate(stripAstral(statusSummary), GH_DESCRIPTION_MAX),
    },
  };
}

function buildRedeployPayload({ sha, shortSha, healthUrl, nowIso, state, ownerQuote, failedAt, failure }) {
  const quote = ownerQuote ? String(ownerQuote) : null;
  const prefix = state === "failure" ? "failed " : state === "error" ? "unknown " : "";
  const intent = `${prefix}redeploy @ ${shortSha}`;
  const statusSummary =
    state === "failure"
      ? `redeploy failed @ ${shortSha}${failedAt}`
      : state === "error"
        ? `redeploy verdict unknown @ ${shortSha}: lost contact with the driver`
        : `redeploy @ ${shortSha}`;
  return {
    deployment: {
      ref: sha,
      environment: "production",
      auto_merge: false,
      required_contexts: [],
      description: truncate(
        stripAstral(quote ? `${intent} — «${quote}»` : intent),
        GH_DESCRIPTION_MAX,
      ),
      payload: {
        kind: "redeploy",
        releaseTag: null,
        notes: "",
        deployedAt: nowIso,
        state,
        ownerQuote: quote,
        ...(state === "failure" && failure ? { failure } : {}),
      },
    },
    status: {
      state,
      log_url: healthUrl,
      environment: "production",
      description: truncate(stripAstral(statusSummary), GH_DESCRIPTION_MAX),
    },
  };
}

/** POST a JSON body to a `gh api` path via stdin (safest for the nested `payload`).
 *  Returns `{ ok, data? , error? }` — never throws. */
function ghApiPost(path, body, cwd) {
  const r = spawnSync("gh", ["api", "-X", "POST", path, "--input", "-"], {
    input: JSON.stringify(body),
    encoding: "utf8",
    cwd,
  });
  if (r.status !== 0) {
    // `gh api` writes the JSON error body (which names the offending field, e.g.
    // "description doesn't accept 4-byte Unicode") to STDOUT, and a short summary
    // ("Validation Failed (HTTP 422)") to STDERR. Surface BOTH so a future
    // validation failure is self-diagnosing (#949 — the stdout body was dropped,
    // hiding the field). Bounded to keep the non-fatal warning one line.
    const stderr1 = (r.stderr || "").trim().split(/\r?\n/)[0] ?? "";
    const stdoutBody = (r.stdout || "").trim().replace(/\s+/g, " ");
    const detail = [stderr1, stdoutBody]
      .filter(Boolean)
      .join(" | ")
      .slice(0, 300);
    return { ok: false, error: `gh api ${path} exited ${r.status}: ${detail}` };
  }
  try {
    return { ok: true, data: JSON.parse(r.stdout || "null") };
  } catch {
    return { ok: false, error: `gh api ${path}: response was not valid JSON` };
  }
}

/**
 * Create the GitHub Deployment + its status for a released SHA. NON-FATAL: it
 * catches everything and returns a result struct rather than throwing — the deploy
 * has already succeeded by the time this runs (spec §5).
 *
 * @returns {{ ok: boolean, deploymentId?: number, error?: string }}
 */
export function createDeploymentRecord({
  sha,
  releaseTag,
  notesText,
  healthUrl,
  state = "success",
  ownerQuote = null,
  rollback = null,
  redeploy = false,
  failure = null,
  cwd = process.cwd(),
}) {
  try {
    const nowIso = new Date().toISOString();
    const { deployment, status } = buildDeploymentPayload({
      sha,
      releaseTag,
      notesText,
      healthUrl,
      nowIso,
      state,
      ownerQuote,
      rollback,
      redeploy,
      failure,
    });

    const created = ghApiPost(
      "repos/{owner}/{repo}/deployments",
      deployment,
      cwd,
    );
    if (!created.ok) return { ok: false, error: created.error };

    const deploymentId =
      created.data && typeof created.data.id === "number"
        ? created.data.id
        : null;
    if (deploymentId === null) {
      return {
        ok: false,
        error: `deployment create returned no numeric id: ${JSON.stringify(
          created.data,
        ).slice(0, 200)}`,
      };
    }

    const marked = ghApiPost(
      `repos/{owner}/{repo}/deployments/${deploymentId}/statuses`,
      status,
      cwd,
    );
    if (!marked.ok) return { ok: false, deploymentId, error: marked.error };

    return { ok: true, deploymentId };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * The newest `release-*` tag pointing AT `sha` on GitHub, or null — never the
 * repository's newest tag, which may sit on another SHA (#3656). The cut creates
 * its tag server-side through the Releases API, so the tags are fetched from
 * origin right before the lookup: the local clone alone would miss it. A failed
 * fetch or lookup records untagged; it never throws.
 */
export function releaseTagAtSha(
  sha,
  {
    cwd = process.cwd(),
    log = (line) => console.log(line),
    exec = (cmd, args) => spawnSync(cmd, args, { encoding: "utf8", cwd }),
  } = {},
) {
  const untagged = (step, r) => {
    log(
      `  ⚠ could not ${step} for the release tag at ${String(sha).slice(0, SHORT)} (recording untagged): ${(r?.stderr || r?.error?.message || "").trim()}`,
    );
    return null;
  };
  const fetched = exec("git", ["fetch", "--tags", "--force", "origin"]);
  if (fetched?.status !== 0) return untagged("fetch the tags", fetched);
  const r = exec("git", [
    "tag",
    "--points-at",
    sha,
    "--list",
    "release-*",
    "--sort=-v:refname",
  ]);
  if (r?.status !== 0) return untagged("list the tags", r);
  return (r.stdout || "").split(/\r?\n/).find(Boolean) ?? null;
}

/**
 * Record a release as a GitHub Deployment(production, sha) + status, persisting
 * the release-notes digest over `prevSha..sha` into the payload — the ONE
 * composeDigest seam (#847). Shared by `deploy:prod` (success only) and the
 * release workflow's runner (#3158: success and failure, with the owner quote).
 * A failed release attributes no release tag: none was cut for it. A success
 * records `releaseTag` — the cut's own result (null when the cut failed, #3656);
 * left undefined, the tag pointing AT `sha` on GitHub (fetched, then looked up).
 *
 * NON-FATAL by contract: every failure only logs, the result says what happened.
 *
 * @returns {Promise<{ ok: boolean, deploymentId?: number, error?: string }>}
 */
export async function recordDeployment({
  prevSha,
  sha,
  state = "success",
  releaseTag: givenReleaseTag,
  ownerQuote = null,
  healthUrl,
  failure = null,
  cwd = process.cwd(),
  log = (line) => console.log(line),
  deps = {},
}) {
  const releaseTagAt =
    deps.releaseTagAt ?? ((s) => releaseTagAtSha(s, { cwd, log }));
  const compose = deps.composeDigest ?? composeDigest;
  const create = deps.createDeploymentRecord ?? createDeploymentRecord;
  try {
    let releaseTag = null;
    if (state === "success") {
      if (givenReleaseTag !== undefined) {
        releaseTag = givenReleaseTag;
      } else {
        try {
          releaseTag = releaseTagAt(sha);
        } catch (e) {
          log(
            `  ⚠ could not resolve the release tag (recording untagged): ${e.message}`,
          );
        }
      }
    }

    // Only computable with a real range; a first deploy / same-SHA redeploy has
    // no range and records empty notes (spec: notesText may be null/"").
    let notesText = "";
    if (prevSha && prevSha !== sha) {
      try {
        const digest = await compose({
          prevSha,
          newSha: sha,
          footer: envFooter("prod"),
          cwd,
        });
        if (digest) notesText = digest.text;
      } catch (e) {
        log(
          `  ⚠ could not compose release notes for the Deployment record: ${e.message}`,
        );
      }
    }

    const res = create({
      sha,
      releaseTag,
      notesText,
      healthUrl,
      state,
      ownerQuote,
      failure,
      cwd,
    });
    if (res.ok)
      log(`  ✓ GitHub Deployment recorded (#${res.deploymentId}, ${state})`);
    else log(`  ⚠ could not record the GitHub Deployment: ${res.error}`);
    return res;
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    log(`  ⚠ deployment-record step failed: ${error}`);
    return { ok: false, error };
  }
}

// Run only as the entry point — keep the pure seam importable without any gh I/O,
// the same guard release-notes.mjs uses. Invoked directly (no args wired yet), it
// is a no-op that documents the seam; `prod.mjs` imports and calls the seams.
if (isMain(import.meta.url)) {
  process.stdout.write(
    "[deployment-record] this module exposes buildDeploymentPayload / " +
      "createDeploymentRecord / recordDeployment as importable seams; it is " +
      "wired into deploy:prod (tools/deploy/prod.mjs) and the release workflow's " +
      "runner (tools/deploy/release-runner.mjs), not run standalone.\n",
  );
}
