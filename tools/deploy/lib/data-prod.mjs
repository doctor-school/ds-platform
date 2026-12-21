// tools/deploy/lib/data-prod.mjs — the one way a prod run reaches ds-data-prod
// (Issue #3313; tech spec 2026-10-16-release-pipeline-off-workstation-en.md §4, §5
// «Data-prod verbs.»).
//
// ds-data-prod serves only the data verbs of `infra/deploy/bin/ds-deploy-entrypoint`.
// The hop key of the release driver on ds-api-prod sits behind the forced command
// `sudo -n /usr/local/bin/ds-deploy-entrypoint`, so the verb travels as the ssh
// command itself; the `breakglass` login of the workstation path has a shell and
// runs the same verb through `sudo -n`. A payload is one JSON object or the tree
// archive on stdin — never a script.

import { spawn } from "node:child_process";
import { createReadStream } from "node:fs";

import {
  DS_DEPLOY_ENTRYPOINT_BIN,
  HARDEN_SSH_BIN,
  boxSpawnArgs,
} from "./remote.mjs";

/** The verbs the entrypoint serves on the data box; pinned equal to its DATA_VERBS. */
export const DATA_VERBS = [
  "capabilities",
  "postgres-probe",
  "postgres-checkpoint",
  "ship",
  "install",
  "data-env",
  "data-up",
  "backup",
  "backup-info",
  "rollback-floor",
  "finish",
  "check",
  "supersede",
  "converge",
];

/**
 * The data verbs of the prod read path (#3646; spec §5 «Data verbs of the read
 * path»): served on the data box beside DATA_VERBS (the entrypoint's DATA_VERBS is
 * both lists, pinned), reached by ds-read-entrypoint on ds-api-prod — and, of them, the
 * release calls only RELEASE_GATE_VERBS, after it installed them. Its `capabilities`
 * probe does not require them: a box whose entrypoint predates them still takes the
 * release that installs them.
 */
export const DATA_READ_VERBS = [
  "read-schema",
  // #3647: one named aggregate read of PROD_OBSERVATIONS (spec §5 «Prod read verbs.» → `observe <name>`).
  "read-observe",
  // #4330: one named person-scoped read of PROD_CASES (spec §5 «Prod read verbs.» → `case <name>`).
  "read-case",
  // #4401: one free read-only SELECT over the schema agent_ro (spec A1 «Verb contract» → `sql`).
  "read-sql",
  // #3648: the migration rehearsal (spec §5 «Migration rehearsal.»).
  "rehearse",
  "rehearse-restore",
  "rehearsal-status",
  // #3662: the key custody (spec §5 «Prod read verbs.» → recovery-bundle / recovery-check).
  "recovery-bundle",
  "recovery-check",
  "recovery-put",
  "recovery-latest",
  // #4144: the data box's half of `host-state` (spec §5 «Data verbs of the read path»).
  "read-host-state",
  // #4280: the data-secret unit's journal, ds-data-prod's part of `release-journal`.
  "read-secret-journal",
  // #4413: repo2's tunnel drop drill (spec §5 «Prod read verbs.» → `repo2-tunnel-drill`).
  "repo2-tunnel-drill",
];

/**
 * The data-box secret rotation (#4068; spec §5 «Data-prod verbs.» → secret-apply):
 * served on the data box beside DATA_VERBS (the entrypoint's DATA_VERBS ends with them,
 * pinned), reached by ds-api-prod's `data-secret-*` relay only, never by a release, so
 * the `capabilities` probe does not require them.
 */
export const DATA_SECRET_VERBS = Object.freeze([
  "secret-recipient",
  "secret-apply",
  // #4287: the public half of repo2's tunnel key, relayed as `data-repo2-tunnel-key prod`.
  "repo2-tunnel-key",
]);

/**
 * The read-path verbs the release itself calls: its `rehearse` phase (#3648; spec §5
 * «Migration rehearsal.» → «Release gate.»). They run after this release's own install
 * and converge of ds-data-prod, so the `capabilities` probe still does not require them.
 */
export const RELEASE_GATE_VERBS = Object.freeze(["rehearse", "rehearsal-status"]);

// The entrypoint's own COMMAND_RE / COMMAND_MAX: what it admits as a request.
/**
 * #4089: the certified PostgreSQL artifact verb (spec §5 «Data-prod verbs.» →
 * postgres-load): served on the data box after DATA_SECRET_VERBS (pinned), called by a
 * release whose data input changed, before its guard. A box whose entrypoint predates it
 * takes the release that installs it (that release changes no data input), so the
 * `capabilities` probe does not require it.
 */
export const POSTGRES_ARTIFACT_VERBS = Object.freeze(["postgres-load"]);

/**
 * #4932: a past state of the IdP's database in a new database (spec §5 «Data-prod
 * verbs.» → zitadel-restore): served after POSTGRES_ARTIFACT_VERBS (pinned), reached by
 * ds-api-prod's `data-zitadel-*` relay only, never by a release.
 */
export const ZITADEL_VERBS = Object.freeze(["zitadel-restore", "zitadel-restore-status", "zitadel-drop"]);

const REQUEST_RE = /^[a-z0-9-]+( [a-z0-9-]+)*$/;
const REQUEST_MAX = 200;

/**
 * The ssh command of one data-prod request. `forced`: the request itself, which the
 * forced command hands the entrypoint as SSH_ORIGINAL_COMMAND. `sudo`: the same
 * request through `sudo -n` from a shell login. The request passed REQUEST_RE, so
 * it holds no quote and no shell metacharacter.
 */
export function dataVerbCommand(request, form) {
  if (request.length > REQUEST_MAX || !REQUEST_RE.test(request)) {
    throw new Error(`not a data-prod request: ${JSON.stringify(request)}`);
  }
  const verb = request.split(" ")[0];
  if (
    verb !== "status" &&
    !DATA_VERBS.includes(verb) &&
    !RELEASE_GATE_VERBS.includes(verb) &&
    !POSTGRES_ARTIFACT_VERBS.includes(verb)
  ) {
    throw new Error(`ds-data-prod serves no ${verb} verb`);
  }
  if (form === "forced") return request;
  if (form === "sudo")
    return `sudo -n env SSH_ORIGINAL_COMMAND='${request}' ${DS_DEPLOY_ENTRYPOINT_BIN}`;
  throw new Error(`unknown data-prod command form ${JSON.stringify(form)}`);
}

/** True when `stdout` is the data box's `capabilities` answer naming every verb. */
export function servesDataVerbs(stdout) {
  try {
    const answer = JSON.parse(String(stdout).trim());
    return (
      answer?.role === "data" &&
      DATA_VERBS.every((v) => answer.verbs?.includes(v))
    );
  } catch {
    return false;
  }
}

/**
 * The exit status of a data verb the box refused (ds-release's and the entrypoint's
 * `refuse`): the box answered «no». ssh itself fails with 255, the entrypoint's
 * usage rejection exits 2 — a caller that must tell a refusal from an unreachable box
 * (#4097) reads the error's `exitCode`, never its prose.
 */
export const DATA_REFUSED_EXIT = 3;

/** The longest detail a failed box command's error carries, in UTF-8 bytes (#4139). */
export const BOX_ERROR_DETAIL_MAX_BYTES = 500;
const BOX_ERROR_DETAIL_LINES = 5;
// sudo's warning when the box cannot resolve its own hostname; it precedes the real error.
const SUDO_RESOLVER_WARNING = /^sudo: unable to resolve host /;

/**
 * The detail of a failed box command (#4139): its stderr lines with control characters
 * dropped, minus sudo's resolver warnings, the last BOX_ERROR_DETAIL_LINES non-empty
 * ones joined with ` | `, bounded to BOX_ERROR_DETAIL_MAX_BYTES (the head is cut, with
 * a leading `…`, so the last line — the error — stays). A stderr with nothing else
 * gives its first line, control characters dropped.
 */
export function boxErrorDetail(stderr) {
  const cleaned = String(stderr ?? "")
    .trim()
    .split(/\r?\n/)
    // eslint-disable-next-line no-control-regex -- the control characters are what is dropped
    .map((line) => line.replace(/[\u0000-\u001f\u007f]/g, "").trim());
  const lines = cleaned.filter((line) => line && !SUDO_RESOLVER_WARNING.test(line));
  if (lines.length === 0) return cleaned[0];
  const detail = lines.slice(-BOX_ERROR_DETAIL_LINES).join(" | ");
  if (Buffer.byteLength(detail, "utf8") <= BOX_ERROR_DETAIL_MAX_BYTES) return detail;
  const chars = Array.from(detail);
  let bytes = Buffer.byteLength("…", "utf8");
  let start = chars.length;
  while (start > 0) {
    const size = Buffer.byteLength(chars[start - 1], "utf8");
    if (bytes + size > BOX_ERROR_DETAIL_MAX_BYTES) break;
    bytes += size;
    start -= 1;
  }
  return `…${chars.slice(start).join("")}`;
}

/**
 * Run one ssh command on `host`, stdin = `input` (a string/Buffer) or the file
 * `inputFile`. Resolves to stdout; `stream` forwards the box's output live instead.
 * Rejects on a non-zero exit with `boxErrorDetail` of its stderr; the error's
 * `exitCode` is that exit status.
 */
export function runBoxCommand(
  host,
  remoteCommand,
  {
    input = "",
    inputFile,
    stream = false,
    sshOptions = [],
    label = "data-prod",
    spawnImpl = spawn,
  } = {},
) {
  return new Promise((resolve, reject) => {
    const child = spawnImpl(...boxSpawnArgs(host, remoteCommand, sshOptions), {
      stdio: ["pipe", stream ? "inherit" : "pipe", stream ? "inherit" : "pipe"],
    });
    let out = "";
    let err = "";
    child.stdout?.on("data", (d) => (out += d));
    child.stderr?.on("data", (d) => (err += d));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) return resolve(out.trim());
      const detail = boxErrorDetail(err);
      reject(
        Object.assign(
          new Error(
            `${label} on ${host} exited ${code}${detail ? `: ${detail}` : ""}`,
          ),
          { exitCode: code },
        ),
      );
    });
    child.stdin.on("error", () => {}); // a refused request closes stdin early; the exit code tells
    if (inputFile) createReadStream(inputFile).pipe(child.stdin);
    else child.stdin.end(input);
  });
}

/**
 * The data-prod client of one run, in the one command form its login takes (spec §5
 * «Data-prod verbs.» «Transport.»): `forced` for the hop key of the `--local` run,
 * whose forced command is the only thing it reaches; `sudo` for the `breakglass`
 * shell login of the workstation path. The form is asked `capabilities` once, on
 * first use; a form that does not answer refuses the run — the other form is never
 * tried, so a hop whose forced command stopped answering is not served through sudo.
 */
export function createDataProdClient({
  host,
  form,
  run = runBoxCommand,
  log = (line) => console.log(line),
}) {
  if (form !== "forced" && form !== "sudo")
    throw new Error(`unknown data-prod command form ${JSON.stringify(form)}`);
  const through = form === "forced" ? "the forced command" : "sudo -n";
  let answered = false;
  let unreachable = null; // set by a converge after which the forced command does not answer
  // `sshOptions`: a caller's per-call ssh options (a ConnectTimeout, #4097) reach the
  // probe its first call makes too.
  const ask = async (sshOptions = []) => {
    try {
      return servesDataVerbs(
        await run(host, dataVerbCommand("capabilities", form), {
          label: "capabilities",
          sshOptions,
        }),
      );
    } catch {
      return false;
    }
  };
  const client = {
    get host() {
      return host;
    },
    /** The command form, once `capabilities` answered through it. */
    async ready({ sshOptions } = {}) {
      if (unreachable) throw unreachable;
      if (answered) return form;
      answered = await ask(sshOptions);
      if (!answered)
        throw new Error(`${host} serves no data-prod verbs through ${through}`);
      return form;
    },
    /** The ssh command of `words`, once the form answered. */
    async command(words, options) {
      return dataVerbCommand(words.join(" "), await client.ready(options));
    },
    /** The ssh command of `words` if the form already answered, else null (sync callers). */
    knownCommand(words) {
      return answered ? dataVerbCommand(words.join(" "), form) : null;
    },
    /**
     * The release's own converge of ds-data-prod (#3320; spec §5 «Data-prod verbs.»
     * «Converge.»), after the data `install` and before any data-prod state change,
     * through the hop's forced command only. The box proves it, every release: the
     * `converge <sha>` verb runs the installed root-owned harden-ssh.sh --role data
     * --from-release (idempotent, `nothing to change` once done). The forced command
     * answering is no proof: a converge that stopped after the hop line went behind it
     * leaves deploy's other rights in place, and only the next run of harden-ssh.sh
     * finishes them. The run goes on only when the verb exited 0 and the forced command
     * still answers.
     */
    async converge(sha) {
      if (form !== "forced")
        throw new Error(
          `${host}: only the hop's forced command converges ds-data-prod`,
        );
      await client.ready();
      log(
        `  ↻ ${host}: converge ${sha.slice(0, 12)}: ${HARDEN_SSH_BIN} --role data --from-release, through ${through}`,
      );
      try {
        await client.call(["converge", sha], { stream: true });
      } catch (error) {
        // Re-probe, so the run's `finish … failed` still lands when the box answers.
        answered = await ask();
        if (!answered)
          unreachable = new Error(
            `${host}: the forced command does not answer after the failed converge`,
          );
        throw error;
      }
      answered = await ask();
      if (!answered) {
        unreachable = new Error(
          `${host}: the forced command does not answer after the converge`,
        );
        throw unreachable;
      }
      log(
        `  ✓ ${host}: converged: capabilities answers through the forced command`,
      );
    },
    /** Run one verb; `options` as runBoxCommand's. */
    async call(words, options = {}) {
      return run(host, await client.command(words, options), {
        label: words[0],
        ...options,
      });
    },
  };
  return client;
}
