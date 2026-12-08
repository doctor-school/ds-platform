// tools/deploy/lib/prod-read.mjs — the runner side and the operator side of the prod
// read path (Issue #3646; spec
// apps/docs/content/specs/tech/2026-10-16-release-pipeline-off-workstation-en.md §4
// «Prod read results leave only encrypted.», §5 «Prod read verbs.», §10 «Owner
// action: the read key»).
//
// Runner side (`.github/workflows/prod-observe.yml`): the inputs' shape, the
// `capabilities` check and the status lines. Node builtins only — the job installs
// nothing. Operator side (`pnpm prod:read`, `prod:schema-drift`, `prod:read-key`,
// `prod:read-result-key`): every external command goes through the injected `run`,
// so the tests stub `gh` and keep the real `openssl`.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

export const READ_VERBS = [
  "schema",
  "observe",
  // #4330: one named person-scoped read of PROD_CASES, and its certificate (spec §5
  // «Prod read verbs.» → `case <name>`, `case-recipient`).
  "case",
  "case-recipient",
  // #4401: one free read-only SELECT over the schema agent_ro (spec A1 «Verb contract»).
  "sql",
  "rehearse",
  "rehearse-restore",
  "rehearsal-status",
  "release-journal",
  // #4144: both prod boxes' host state (spec §5 «Prod read verbs.» → `host-state`).
  "host-state",
  // #4413: repo2's tunnel drop drill (spec §5 «Prod read verbs.» → `repo2-tunnel-drill`).
  "repo2-tunnel-drill",
];
/** #3648: the verbs whose answer carries a rehearsal state word. */
export const REHEARSAL_VERBS = [
  "rehearse",
  "rehearse-restore",
  "rehearsal-status",
];
// The fixed failure reasons of a read (exit 1): ds-read-entrypoint READ_REASONS.
export const READ_REASONS = [
  "a release step is running",
  "a rehearsal is running",
  "the read-only transaction check failed",
  "the read timed out",
  "insufficient headroom (disk)",
  "insufficient headroom (memory)",
  "copy behind prod",
  "copy exited before promotion",
  "copy did not promote in time",
  "archive check failed",
  "the offsite repo is off",
  "the repo2 tunnel is down",
  "repo2 is not reachable",
  "a repo2 backup is running",
  "the restore failed",
  "the copy did not start",
  "the read failed",
];
export const BOX_TAG = "ds-read-entrypoint";
export const MAX_PARAMS_BYTES = 4096;
export const MAX_REASON = 160;
export const NAME_RE = /^[a-z][a-z0-9-]{0,39}$/;
export const SHA_RE = /^[0-9a-f]{40}$/;
export const RUN_ID_RE = /^[0-9]{1,20}$/;
/** #3648: the state words of `rehearse` / `rehearsal-status`, the one plaintext a
 * rehearsal prints (ds-read-entrypoint REHEARSAL_STATE_RE). */
export const REHEARSAL_STATES = [
  "started",
  "running",
  "no pending migrations",
  "succeeded",
  "failed",
  "absent",
];
/** #4413: the repositories `rehearse-restore` reads — 1 (the default) or an offsite repo alone. */
export const RESTORE_REPOS = ["1", "2", "3"];
/** #4413: the verdict words of `repo2-tunnel-drill`, its one plaintext (ds-read-entrypoint DRILL_VERDICT_RE). */
export const DRILL_VERDICTS = ["PASS", "FAIL"];
/** The rehearsal's runtime cap (spec «Durable unit.» RuntimeMaxSec=900): the poll's bound. */
export const REHEARSAL_POLL_CAP_SEC = 900;

export const ENVIRONMENT = "production-read";
export const READ_KEY_SECRET = "PROD_READ_SSH_KEY";
export const READ_PUBKEY_PATH = "infra/deploy/keys/prod-read.pub";
export const RECIPIENT_CERT_PATH = "infra/deploy/keys/prod-read-recipient.pem";
/** #4330: the case-reference certificate `pnpm prod:case` encrypts a person reference to. */
export const CASE_CERT_PATH = "infra/deploy/keys/prod-case-box.pem";
export const WORKFLOW = "prod-observe.yml";
/** The ciphertext cap of a `case` reference (ds-read-entrypoint MAX_CASE_CIPHERTEXT_BYTES). */
export const MAX_CASE_CIPHERTEXT_BYTES = 4096;
/** #4401: the ciphertext cap of a `sql` query (ds-read-entrypoint MAX_SQL_CIPHERTEXT_BYTES). */
export const MAX_SQL_CIPHERTEXT_BYTES = 8192;
/** #4401: the query text cap of `sql` (the data entrypoint's READ_SQL_PY MAX_QUERY_BYTES). */
export const MAX_SQL_QUERY_BYTES = 4096;
/** The reference patterns of `case` (ds-read-entrypoint CASE_REFERENCE_PY, pinned by the test). */
export const CASE_REF_PATTERNS = Object.freeze({
  email: /^[a-z0-9._%+-]{1,64}@[a-z0-9-]{1,63}(?:\.[a-z0-9-]{1,63})+$/,
  phone: /^\+[0-9]{8,15}$/,
  uuid: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
});
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
/** Under the operator's home: the result private key and the decrypted answers. */
export const RESULT_KEY_PATH = [".ds-platform", "prod-read-result.key"];
export const RESULT_DIR_PATH = [".ds-platform", "prod-read"];
export const artifactName = (runId) => `prod-read-${runId}`;

/**
 * The runner-side shape check of the dispatch inputs. The box checks every field
 * again; this keeps a malformed dispatch from ever reaching the key.
 * @returns {{ok: true, command: string, stdin: string|null} | {ok: false, error: string}}
 */
export function checkInputs({ verb = "", name = "", params = "", sha = "", runId = "", repo = "" }) {
  const fail = (error) => ({ ok: false, error });
  if (!READ_VERBS.includes(verb))
    return fail(`verb must be one of ${READ_VERBS.join(", ")}`);
  // #4413: only `rehearse-restore` takes a repository; empty is repo1.
  if (repo !== "" && verb !== "rehearse-restore") return fail(`${verb} takes no repo`);
  if (repo !== "" && !RESTORE_REPOS.includes(repo))
    return fail(`repo must be one of ${RESTORE_REPOS.join(", ")}`);
  // #4330: `case` takes the base64 CMS ciphertext of the person reference — never the
  // reference — and names the run for the box's ds-read-case journal line.
  if (verb === "case") {
    if (!NAME_RE.test(name))
      return fail("case needs a name matching [a-z][a-z0-9-]{0,39}");
    if (sha !== "") return fail("case takes no sha");
    if (!RUN_ID_RE.test(runId)) return fail("case needs the run id (GITHUB_RUN_ID)");
    const text = params.trim();
    if (!BASE64_RE.test(text) || text.length % 4 !== 0)
      return fail("case params must be the base64 ciphertext of pnpm prod:case");
    const der = Buffer.from(text, "base64");
    if (der.length > MAX_CASE_CIPHERTEXT_BYTES)
      return fail(`the case ciphertext exceeds ${MAX_CASE_CIPHERTEXT_BYTES} bytes`);
    if (!isCiphertext(der)) return fail("case params is not a DER CMS ciphertext");
    return { ok: true, command: `case ${name} ${runId}`, stdin: der };
  }
  // #4401: `sql` takes the base64 CMS ciphertext of {"query"} — never the query — and
  // names the run for the box's ds-read-sql journal line and the connection.
  if (verb === "sql") {
    if (name !== "") return fail("sql takes no name");
    if (sha !== "") return fail("sql takes no sha");
    if (!RUN_ID_RE.test(runId)) return fail("sql needs the run id (GITHUB_RUN_ID)");
    const text = params.trim();
    if (!BASE64_RE.test(text) || text.length % 4 !== 0)
      return fail("sql params must be the base64 ciphertext of pnpm prod:sql");
    const der = Buffer.from(text, "base64");
    if (der.length > MAX_SQL_CIPHERTEXT_BYTES)
      return fail(`the sql ciphertext exceeds ${MAX_SQL_CIPHERTEXT_BYTES} bytes`);
    if (!isCiphertext(der)) return fail("sql params is not a DER CMS ciphertext");
    return { ok: true, command: `sql ${runId}`, stdin: der };
  }
  const text = params.trim() === "" ? "{}" : params;
  if (Buffer.byteLength(text, "utf8") > MAX_PARAMS_BYTES)
    return fail(`params exceeds ${MAX_PARAMS_BYTES} bytes`);
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return fail("params is not JSON");
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed))
    return fail("params is not one JSON object");
  const empty = Object.keys(parsed).length === 0;
  if (verb === "observe") {
    if (!NAME_RE.test(name))
      return fail("observe needs a name matching [a-z][a-z0-9-]{0,39}");
    if (sha !== "") return fail("observe takes no sha");
    return {
      ok: true,
      command: `observe ${name}`,
      stdin: JSON.stringify(parsed),
    };
  }
  if (name !== "") return fail(`${verb} takes no name`);
  if (!empty) return fail(`${verb} takes no params`);
  if (verb === "schema" || verb === "host-state" || verb === "case-recipient" || verb === "repo2-tunnel-drill") {
    if (sha !== "") return fail(`${verb} takes no sha`);
    return { ok: true, command: verb, stdin: null };
  }
  if (!SHA_RE.test(sha)) return fail(`${verb} needs the full 40-hex sha`);
  return { ok: true, command: `${verb} ${sha}${repo ? ` ${repo}` : ""}`, stdin: null };
}

/** `capabilities` (plaintext, verbs only) must name the dispatched verb. */
export function checkCapabilities(text, verb) {
  let caps;
  try {
    caps = JSON.parse(text);
  } catch {
    return { ok: false, error: "capabilities did not answer JSON" };
  }
  if (
    caps?.role !== "prod" ||
    caps?.mode !== "read" ||
    !Array.isArray(caps?.verbs)
  ) {
    return { ok: false, error: "capabilities is not the prod read entrypoint" };
  }
  if (!caps.verbs.includes(verb)) {
    return {
      ok: false,
      error: `the box does not serve ${verb} (it serves: ${caps.verbs.filter((v) => /^[a-z-]{1,40}$/.test(v)).join(", ")})`,
    };
  }
  return { ok: true };
}

/** The text with every control character dropped: C0, DEL and C1 (U+009B is a one-byte CSI). */
export function printable(text) {
  return [...String(text)]
    .filter((ch) => {
      const c = ch.charCodeAt(0);
      return c > 0x1f && (c < 0x7f || c > 0x9f);
    })
    .join("");
}

/** One line, control characters stripped, at most MAX_REASON characters. */
export function bound(text) {
  return printable(text).slice(0, MAX_REASON);
}

/**
 * The failure reason the public log may carry: for exit 1 only a fixed reason of
 * READ_REASONS; for 2 / 3 the entrypoint's own fixed line; nothing else of stderr.
 */
export function failureReason(rc, stderr) {
  const prefix = `${BOX_TAG}: `;
  const own = String(stderr)
    .split(/\r?\n/)
    .filter((l) => l.startsWith(prefix))
    .map((l) => l.slice(prefix.length));
  const last = own.at(-1);
  if (rc === 1) return READ_REASONS.includes(last) ? last : "the read failed";
  if ((rc === 2 || rc === 3) && last !== undefined) return bound(last);
  return `exited ${rc} without a reason`;
}

/**
 * The state word of a rehearsal answer: the last `ds-read-entrypoint: state <word>`
 * line of stderr when the word is one of REHEARSAL_STATES, else null.
 */
export function stateWord(stderr) {
  const prefix = `${BOX_TAG}: state `;
  const last = String(stderr)
    .split(/\r?\n/)
    .filter((l) => l.startsWith(prefix))
    .map((l) => l.slice(prefix.length))
    .at(-1);
  return REHEARSAL_STATES.includes(last) ? last : null;
}

/**
 * #4413: the verdict word of a `repo2-tunnel-drill` answer: the last
 * `ds-read-entrypoint: verdict <word>` line of stderr when it is one of DRILL_VERDICTS, else null.
 */
export function verdictWord(stderr) {
  const prefix = `${BOX_TAG}: verdict `;
  const last = String(stderr)
    .split(/\r?\n/)
    .filter((l) => l.startsWith(prefix))
    .map((l) => l.slice(prefix.length))
    .at(-1);
  return DRILL_VERDICTS.includes(last) ? last : null;
}

/** A DER CMS answer starts with a SEQUENCE; plaintext JSON never does. */
export function isCiphertext(buf) {
  return Buffer.isBuffer(buf) && buf.length > 0 && buf[0] === 0x30;
}

/**
 * The status line of one read (spec §4): verb, exit code, ciphertext size and
 * sha256, and for a failure the fixed reason. `upload` says the ciphertext may go.
 */
export function statusLine({ verb, rc, cms, stderr }) {
  // #4330: `case-recipient` answers a public certificate in plaintext; the log prints it
  // (the lead commits it), nothing is uploaded.
  if (verb === "case-recipient") {
    const cert = rc === 0 ? caseRecipient(cms) : null;
    if (cert)
      return {
        upload: false,
        failed: false,
        certificate: cert.pem,
        line: `prod-observe: verb=case-recipient rc=0 sha256-fingerprint=${cert.fingerprint}`,
      };
    return {
      upload: false,
      failed: true,
      line: `prod-observe: verb=case-recipient rc=${rc} reason=${rc === 0 ? "the answer is not one certificate and its fingerprint" : failureReason(rc, stderr)}`,
    };
  }
  const rehearsal = REHEARSAL_VERBS.includes(verb);
  const state = rehearsal ? stateWord(stderr) : null;
  // #4413: a drill whose verdict is FAIL fails the job; its timeline is uploaded either way.
  const drill = verb === "repo2-tunnel-drill";
  const verdict = drill ? verdictWord(stderr) : null;
  if (rc === 0 && isCiphertext(cms) && drill && verdict !== null) {
    const sum = createHash("sha256").update(cms).digest("hex");
    return {
      upload: true,
      failed: verdict !== "PASS",
      line: `prod-observe: verb=${verb} rc=0 verdict=${verdict} bytes=${cms.length} sha256=${sum}`,
    };
  }
  if (rc === 0 && isCiphertext(cms) && !drill && (!rehearsal || state !== null)) {
    const sum = createHash("sha256").update(cms).digest("hex");
    // #3648: a rehearsal still `running` after the poll's cap is not an answer, and a
    // `failed` one fails the job: green from prod-observe.yml means a green rehearsal.
    // Either way the report is uploaded.
    const done = !rehearsal || !["started", "running"].includes(state);
    return {
      upload: true,
      failed: !done || state === "failed",
      line: `prod-observe: verb=${verb} rc=0${state ? ` state=${state.replaceAll(" ", "-")}` : ""} bytes=${cms.length} sha256=${sum}`,
    };
  }
  const reason =
    rc !== 0
      ? failureReason(rc, stderr)
      : isCiphertext(cms)
        ? drill
          ? "the answer carries no drill verdict"
          : "the answer carries no rehearsal state"
        : "the answer is not CMS ciphertext";
  return {
    upload: false,
    failed: true,
    line: `prod-observe: verb=${verb} rc=${rc} reason=${reason}`,
  };
}

const CERT_ANSWER_RE =
  /^(-----BEGIN CERTIFICATE-----\n(?:[A-Za-z0-9+/=]{1,76}\n){1,80}-----END CERTIFICATE-----\n)sha256 Fingerprint=((?:[0-9A-F]{2}:){31}[0-9A-F]{2})\n?$/i;

/** #4330: the `case-recipient` answer — {pem, fingerprint} — or null for anything else. */
export function caseRecipient(buf) {
  if (!Buffer.isBuffer(buf) || buf.length === 0 || buf.length > 8192) return null;
  const m = buf.toString("utf8").replace(/\r\n/g, "\n").match(CERT_ANSWER_RE);
  return m ? { pem: m[1], fingerprint: m[2].toUpperCase() } : null;
}

/**
 * #4330: `pnpm prod:case` normalises the reference — trimmed and lower-cased, then a
 * lower-case email, an E.164 phone or a user UUID — or throws (exit 2 before any
 * dispatch). The value is never part of the error.
 */
export function caseReference(ref) {
  const value = String(ref ?? "").trim().toLowerCase();
  if (!Object.values(CASE_REF_PATTERNS).some((re) => re.test(value)) || value.length > 254)
    throw new ReadError(
      "usage: pnpm prod:case <name>, the reference on the prompt or stdin (a lower-case email, an E.164 phone +<8-15 digits> or a user UUID)",
    );
  return value;
}

/**
 * #4342: the person reference of `pnpm prod:case`, read as the first line of the prompt
 * or of stdin — never argv, so it stays out of the shell history. The prompt goes to
 * stderr and only on a terminal.
 * @returns {Promise<string>} the line, untrimmed ("" when stdin is empty)
 */
export async function readCaseReference(input = process.stdin, output = process.stderr) {
  if (input.isTTY) output.write("reference (an email, an E.164 phone or a user UUID): ");
  const lines = createInterface({ input, terminal: false, crlfDelay: Infinity });
  try {
    for await (const line of lines) return line;
    return "";
  } finally {
    lines.close();
  }
}

/**
 * #4330: the operator's view of a decrypted `case` answer: a header, then one line per
 * row. Printed on the operator's terminal only, never in a job log.
 * @returns {string[]}
 */
export function caseLines(answer) {
  if (answer?.verb !== "case" || !Array.isArray(answer.rows)) return [];
  const rows = answer.rows;
  const lines = [
    `case ${printable(answer.name)} taken ${printable(answer.takenAt)}: ${answer.found ? `found, ${rows.length} row(s)` : "no person matches the reference"}`,
  ];
  for (const row of rows)
    lines.push(
      `  ${Object.entries(row ?? {})
        .map(([k, v]) => `${printable(k)}=${v === null ? "-" : printable(v)}`)
        .join(" ")}`,
    );
  return lines;
}

/**
 * #4401: the query of `pnpm prod:sql`: trimmed, non-empty, at most 4 KiB of UTF-8 — or
 * throws (exit 2 before any dispatch). Its shapes are the boxes' to check.
 */
export function sqlQuery(text) {
  const value = String(text ?? "").trim();
  if (value === "" || Buffer.byteLength(value, "utf8") > MAX_SQL_QUERY_BYTES)
    throw new ReadError(
      `usage: pnpm prod:sql [<file>] — one SELECT over the schema agent_ro, at most ${MAX_SQL_QUERY_BYTES} bytes, from the file, the prompt or stdin (never argv)`,
    );
  return value;
}

/**
 * #4401: the query text of `pnpm prod:sql`, from a file or the whole of stdin (on a
 * terminal: a prompt, ended by EOF) — never argv, so it stays out of the shell history.
 * @returns {Promise<string>}
 */
export async function readSqlQuery({ file = null, input = process.stdin, output = process.stderr } = {}) {
  if (file !== null) return readFileSync(file, "utf8");
  if (input.isTTY) output.write("query (one SELECT over agent_ro; end with Ctrl-D): ");
  const chunks = [];
  for await (const chunk of input) {
    chunks.push(Buffer.from(chunk));
    if (chunks.reduce((n, c) => n + c.length, 0) > MAX_SQL_QUERY_BYTES * 4) break;
  }
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * #4401: the operator's view of a decrypted `sql` answer: a header, the column line,
 * then one tab-separated line per row. The operator's terminal only, never a job log.
 * @returns {string[]}
 */
const SQL_OUTCOMES = new Set(["refused", "timed-out", "failed"]);

/** #4401: whether a decrypted sql answer carries rows (outcome `answered`). */
export function sqlAnswered(answer) {
  return answer?.verb === "sql" && (answer.outcome ?? "answered") === "answered";
}

export function sqlLines(answer) {
  if (answer?.verb !== "sql" || !Array.isArray(answer.columns) || !Array.isArray(answer.rows)) return [];
  // A database-side outcome travels inside the encrypted answer only (spec §4).
  if (SQL_OUTCOMES.has(answer.outcome))
    return [
      `sql taken ${printable(answer.takenAt)}: ${answer.outcome} — ${printable(answer.reason)}${answer.sqlstate && !String(answer.reason).includes(answer.sqlstate) ? ` (SQLSTATE ${printable(answer.sqlstate)})` : ""} in ${answer.elapsedMs} ms`,
    ];
  const cell = (v) => (v === null ? "-" : printable(typeof v === "object" ? JSON.stringify(v) : v));
  return [
    `sql taken ${printable(answer.takenAt)}: ${answer.rowCount} row(s) in ${answer.elapsedMs} ms${answer.truncated ? " — TRUNCATED (1000 rows or 1 MiB)" : ""}`,
    answer.columns.map((c) => `${printable(c?.name)}:${printable(c?.type)}`).join("\t"),
    ...answer.rows.map((row) => (Array.isArray(row) ? row.map(cell).join("\t") : "")),
  ];
}

function defaultRun(cmd, args, { input, cwd } = {}) {
  const r = spawnSync(cmd, args, { input, cwd, maxBuffer: 64 * 1024 * 1024 });
  return {
    status: r.error ? 127 : r.status,
    stdout: r.stdout ?? Buffer.alloc(0),
    stderr: r.error ? String(r.error.message) : String(r.stderr ?? ""),
  };
}

class ReadError extends Error {}

function must(r, what) {
  if (r.status !== 0)
    throw new ReadError(
      `${what} failed (exit ${r.status}): ${bound(r.stderr.trim().split("\n").at(-1) ?? "")}`,
    );
  return r;
}

/**
 * `pnpm prod:read <run-id>`: download the run's `prod-read-<run-id>` artifact,
 * decrypt it with the result key into `~/.ds-platform/prod-read/<run-id>.json`
 * (0600). The plaintext never touches disk elsewhere.
 * @returns {{path: string, answer: object}}
 */
export function readRun({ runId, home, repoRoot, run = defaultRun }) {
  if (!RUN_ID_RE.test(String(runId)))
    throw new ReadError(
      "usage: pnpm prod:read <run-id> (the numeric Actions run id)",
    );
  const key = join(home, ...RESULT_KEY_PATH);
  if (!existsSync(key))
    throw new ReadError(
      `the result key ${key} is missing (pnpm prod:read-result-key)`,
    );
  const cert = join(repoRoot, RECIPIENT_CERT_PATH);
  const work = mkdtempSync(join(tmpdir(), "prod-read-"));
  try {
    must(
      run(
        "gh",
        [
          "run",
          "download",
          String(runId),
          "-n",
          artifactName(runId),
          "-D",
          work,
        ],
        { cwd: repoRoot },
      ),
      "gh run download",
    );
    const cms = join(work, "result.cms");
    if (!existsSync(cms))
      throw new ReadError(
        `the artifact ${artifactName(runId)} carries no result.cms`,
      );
    const args = [
      "cms",
      "-decrypt",
      "-binary",
      "-inform",
      "DER",
      "-in",
      cms,
      "-inkey",
      key,
    ];
    if (existsSync(cert)) args.push("-recip", cert);
    const plain = must(run("openssl", args), "openssl cms -decrypt").stdout;
    let answer;
    try {
      answer = JSON.parse(plain.toString("utf8"));
    } catch {
      throw new ReadError("the decrypted answer is not JSON");
    }
    if (answer === null || typeof answer !== "object")
      throw new ReadError("the decrypted answer is not one JSON object");
    const dir = join(home, ...RESULT_DIR_PATH);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const path = join(dir, `${runId}.json`);
    writeFileSync(path, plain, { mode: 0o600 });
    chmodSync(path, 0o600);
    return { path, answer };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/**
 * #4067: the operator's view of a decrypted `release-journal` answer — the failure note,
 * then each unit's journal tail under its name, control characters dropped. Printed on
 * the operator's terminal only, never in a job log.
 * @returns {string[]}
 */
export function releaseJournalLines(answer) {
  if (answer?.verb !== "release-journal" || !Array.isArray(answer.units))
    throw new ReadError("the answer is not a release-journal answer");
  const out = [`release ${answer.sha} journal, taken ${answer.takenAt ?? "?"}`];
  const f = answer.failure;
  out.push(
    f && typeof f === "object"
      ? `failure: phase ${f.phase ?? "none"} — ${f.reason ?? "no reason"}`
      : "failure: no note recorded",
  );
  for (const unit of answer.units) {
    const lines = Array.isArray(unit?.lines) ? unit.lines : [];
    // #4280: a unit the read could not reach (the data-secret unit over the hop) carries
    // one fixed reason, so it never prints as an empty journal
    const head =
      typeof unit?.reason === "string"
        ? `not read — ${unit.reason}`
        : `${lines.length} lines${unit?.truncated ? ", the tail only" : ""}`;
    out.push("", `== ${unit?.unit} (${head})`, ...lines);
  }
  // every box-sourced text passes one filter: an escape sequence never reaches the terminal
  return out.map(printable);
}

/**
 * #4144: the closed field list of a `host-state` answer (spec §5 «Prod read verbs.»).
 * Every object carries exactly these keys; a probe that failed is `{error}` in its
 * place. ds-read-entrypoint holds the data box's half to the same list.
 */
export const HOST_STATE_FIELDS = Object.freeze({
  answer: ["verb", "takenAt", "api", "data"],
  box: {
    api: ["role", "takenAt", "uptime", "resolver", "selfHostname", "disk"],
    data: [
      "role",
      "takenAt",
      "uptime",
      "resolver",
      "selfHostname",
      "disk",
      "archiver",
      "pgbackrest",
      "offsite",
      "cronJobs",
      "lockExtend",
    ],
  },
  unreachable: ["reachable", "reason"],
  uptime: ["seconds"],
  resolver: ["nameservers", "upstream", "probeName", "probeResolves"],
  selfHostname: ["hostname", "getentResolves", "inEtcHosts"],
  disk: { api: ["root"], data: ["root", "postgresData"] },
  volume: ["mount", "bytesTotal", "bytesUsed", "bytesFree", "inodesTotal", "inodesUsed", "inodesFree"],
  archiver: ["archivedCount", "failedCount", "lastArchivedTime", "lastFailedTime", "lastFailedWal"],
  pgbackrest: ["version"],
  // #4280: `offsite` is a list of these, one per offsite repo with an endpoint (an
  // endpoint that is not an https host[:port]: state `endpoint-unparsed`, host null).
  offsiteRepo: ["repo", "host", "state", "http"],
  // #4568: the pgbackrest sidecar's cron jobs — each log's mtime (`absent` /
  // `not-a-file` when there is none) and lock-extend.py's last ≤ 6 summary lines.
  cronJobs: ["cronLog", "offsitePushLog", "lockExtendLog"],
  lockExtend: ["modified", "lines"],
});

/** #4568: each cron job of the pgbackrest sidecar by its log, in crontab order. */
const CRON_JOB_NAMES = Object.freeze({
  cronLog: "backup (cron.log)",
  offsitePushLog: "offsite WAL push (offsite-push.log)",
  lockExtendLog: "lock-extend (lock-extend.log)",
});
const logWritten = (v) =>
  v === "absent" ? "absent — the job never wrote its log" : v === "not-a-file" ? "not-a-file — not read" : `log last written ${v}`;

const sameKeys = (o, keys) =>
  o !== null &&
  typeof o === "object" &&
  !Array.isArray(o) &&
  Object.keys(o).length === keys.length &&
  keys.every((k) => Object.hasOwn(o, k));
const isError = (o) => sameKeys(o, ["error"]) && typeof o.error === "string";

function checkHostState(answer) {
  const F = HOST_STATE_FIELDS;
  const bad = () => {
    throw new ReadError("the answer is not a host-state answer: unlisted or missing field");
  };
  const probe = (value, keys) => isError(value) || sameKeys(value, keys) || bad();
  if (!sameKeys(answer, F.answer)) bad();
  for (const role of ["api", "data"]) {
    const box = answer[role];
    if (sameKeys(box, F.unreachable) && box.reachable === false) continue;
    if (!sameKeys(box, F.box[role]) || box.role !== role) bad();
    for (const field of ["uptime", "resolver", "selfHostname", "archiver", "pgbackrest", "cronJobs", "lockExtend"])
      if (field in box) probe(box[field], F[field]);
    if (role === "data" && !isError(box.lockExtend) && !Array.isArray(box.lockExtend.lines)) bad();
    if (!isError(box.disk)) {
      probe(box.disk, F.disk[role]);
      for (const v of Object.values(box.disk)) probe(v, F.volume);
    }
    if (role === "data" && !isError(box.offsite)) {
      if (!Array.isArray(box.offsite)) bad();
      for (const r of box.offsite) if (!sameKeys(r, F.offsiteRepo)) bad();
    }
  }
}

const yesNo = (b) => (b === true ? "yes" : b === false ? "NO" : "?");
const errOr = (v, f) => (isError(v) ? `error — ${v.error}` : f(v));
const gib = (n) => `${(Number(n) / 1024 ** 3).toFixed(1)} GiB`;
const volumeLine = (v) =>
  errOr(
    v,
    (x) =>
      `${gib(x.bytesUsed)} used of ${gib(x.bytesTotal)} (${x.bytesTotal ? Math.round((100 * x.bytesUsed) / x.bytesTotal) : 0}%), ` +
      `${gib(x.bytesFree)} free; inodes ${x.inodesUsed} used of ${x.inodesTotal}, ${x.inodesFree} free (mount ${x.mount})`,
  );

/**
 * #4144: the operator's view of a decrypted `host-state` answer — one line per probe
 * and box, control characters dropped; an unlisted field rejects the whole answer.
 * Printed on the operator's terminal only, never in a job log.
 * @returns {string[]}
 */
export function hostStateLines(answer) {
  if (answer?.verb !== "host-state") throw new ReadError("the answer is not a host-state answer");
  checkHostState(answer);
  const out = [`host state, taken ${answer.takenAt}`];
  for (const [role, name] of [["api", "ds-api-prod"], ["data", "ds-data-prod"]]) {
    const b = answer[role];
    out.push("");
    if (b.reachable === false) {
      out.push(`== ${name}: not read — ${b.reason}`);
      continue;
    }
    out.push(`== ${name} (taken ${b.takenAt})`);
    out.push(
      `uptime: ${errOr(b.uptime, (u) => `${u.seconds} s (${Math.floor(u.seconds / 86400)} d ${Math.floor((u.seconds % 86400) / 3600)} h)`)}`,
    );
    out.push(
      `resolver: ${errOr(b.resolver, (r) => {
        const list = (v) => errOr(v, (l) => (v === null ? "none" : l.join(", ") || "none"));
        return `nameservers ${list(r.nameservers)}; upstream ${list(r.upstream)}; ${r.probeName} resolves: ${yesNo(r.probeResolves)}`;
      })}`,
    );
    out.push(
      `self-hostname: ${errOr(b.selfHostname, (h) => `${h.hostname}; getent: ${yesNo(h.getentResolves)}; /etc/hosts: ${yesNo(h.inEtcHosts)}`)}`,
    );
    if (isError(b.disk)) out.push(`disk: error — ${b.disk.error}`);
    else {
      out.push(`disk /: ${volumeLine(b.disk.root)}`);
      if (role === "data") out.push(`disk postgres data: ${volumeLine(b.disk.postgresData)}`);
    }
    if (role === "data") {
      out.push(
        `pg_stat_archiver: ${errOr(
          b.archiver,
          (a) =>
            `archived ${a.archivedCount}, last ${a.lastArchivedTime ?? "never"}; failed ${a.failedCount}, last ${a.lastFailedTime ?? "never"}` +
            (a.lastFailedWal ? ` (${a.lastFailedWal})` : ""),
        )}`,
      );
      out.push(`pgbackrest: ${errOr(b.pgbackrest, (v) => v.version)}`);
      if (isError(b.offsite)) out.push(`offsite: error — ${b.offsite.error}`);
      else if (b.offsite.length === 0) out.push("offsite: no repo endpoint set");
      else
        for (const r of b.offsite)
          out.push(
            r.state === "endpoint-unparsed"
              ? `offsite repo${r.repo}: endpoint-unparsed (not an https host[:port])`
              : `offsite repo${r.repo} ${r.host}: ${r.state} http=${r.http ?? "-"}`,
          );
      if (isError(b.cronJobs)) out.push(`cron jobs: error — ${b.cronJobs.error}`);
      else for (const [k, name] of Object.entries(CRON_JOB_NAMES)) out.push(`cron job ${name}: ${logWritten(b.cronJobs[k])}`);
      const le = b.lockExtend;
      if (isError(le)) out.push(`lock-extend: error — ${le.error}`);
      else if (le.lines.length === 0) out.push(`lock-extend: no summary line (log ${le.modified})`);
      else
        out.push(
          `lock-extend: last ${le.lines.length} summary lines (log modified ${le.modified})`,
          ...le.lines.map((l) => `lock-extend:   ${l}`),
        );
    }
  }
  // every box-sourced text passes one filter: an escape sequence never reaches the terminal
  return out.map(printable);
}

/**
 * #4413: the operator's view of a decrypted `repo2-tunnel-drill` answer — the timeline
 * (drop, first unreachable, tunnel.sh's reconnect line, reachable again), the archiver's
 * failed count before and after, and the verdict.
 * @returns {string[]}
 */
export function tunnelDrillLines(answer) {
  if (answer?.verb !== "repo2-tunnel-drill") throw new ReadError("the answer is not a repo2-tunnel-drill answer");
  const t = answer.timeline ?? {};
  const out = [
    `repo2 tunnel drill, taken ${answer.takenAt ?? "?"} (bound ${answer.boundSec ?? "?"} s, ssh clients killed ${answer.killed ?? "?"})`,
    `drop:              ${t.drop ?? "-"}`,
    `first unreachable: ${t.firstUnreachable ? `${t.firstUnreachable.at} (${t.firstUnreachable.state})` : "-"}`,
    `reconnect line:    ${t.reconnect ? `${t.reconnect.at} ${t.reconnect.line}` : "-"}`,
    `reachable again:   ${t.reachable ?? "-"}`,
    `pg_stat_archiver failed_count: before ${answer.archiver?.failedBefore ?? "-"}, after ${answer.archiver?.failedAfter ?? "-"}`,
    `verdict: ${answer.verdict ?? "?"}${answer.reason ? ` — ${answer.reason}` : ""}`,
  ];
  return out.map(printable);
}

/** An already-decrypted answer of the run, or a fresh `readRun`. */
export function answerOf({ runId, home, repoRoot, run = defaultRun }) {
  if (RUN_ID_RE.test(String(runId))) {
    const path = join(home, ...RESULT_DIR_PATH, `${runId}.json`);
    if (existsSync(path)) {
      try {
        return { path, answer: JSON.parse(readFileSync(path, "utf8")) };
      } catch {
        throw new ReadError(`${path} is not JSON`);
      }
    }
  }
  return readRun({ runId, home, repoRoot, run });
}

/**
 * #4330 `pnpm prod:case <name>`: normalise the reference (`readCaseReference`), CMS-encrypt
 * `{"ref"}` to the committed case-reference certificate (openssl reads it on stdin: the
 * reference is never on a command line, in a file or in a log), dispatch prod-observe.yml
 * with `verb=case`, wait for the run that dispatch answers (#4342: bound by the dispatch's
 * own run URL, never by time — a concurrent dispatch is never picked), then decrypt its
 * answer as `pnpm prod:read`.
 * @returns {{runId: string, path: string, answer: object}}
 */
export function prodCase({
  name,
  ref,
  home,
  repoRoot,
  run = defaultRun,
}) {
  if (!NAME_RE.test(String(name ?? "")))
    throw new ReadError("usage: pnpm prod:case <name> (name: a PROD_CASES entry)");
  const value = caseReference(ref);
  const cert = join(repoRoot, CASE_CERT_PATH);
  if (!existsSync(cert))
    throw new ReadError(
      `${CASE_CERT_PATH} is not committed yet: after the release that installs \`case\`, dispatch ` +
        `\`gh workflow run ${WORKFLOW} --ref main -f verb=case-recipient\` and commit the printed certificate in a PR`,
    );
  const der = must(
    run("openssl", ["cms", "-encrypt", "-binary", "-aes-256-gcm", "-outform", "DER", cert], {
      input: Buffer.from(JSON.stringify({ ref: value }), "utf8"),
    }),
    "openssl cms -encrypt",
  ).stdout;
  if (!isCiphertext(der) || der.length > MAX_CASE_CIPHERTEXT_BYTES)
    throw new ReadError("openssl did not produce a case ciphertext within 4096 bytes");
  return dispatchRead({ inputs: ["-f", "verb=case", "-f", `name=${name}`, "-f", `params=${der.toString("base64")}`],
    home, repoRoot, run });
}

/**
 * Dispatch prod-observe.yml with `inputs`, wait for the run that dispatch answers (#4342:
 * bound by the dispatch's own run URL, never by time — a concurrent dispatch is never
 * picked), then decrypt its answer as `pnpm prod:read`.
 */
function dispatchRead({ inputs, home, repoRoot, run }) {
  const dispatched = must(
    run("gh", ["workflow", "run", WORKFLOW, "--ref", "main", ...inputs], { cwd: repoRoot }),
    "gh workflow run",
  );
  const answered = `${dispatched.stdout ?? ""} ${dispatched.stderr ?? ""}`;
  const runId = answered.match(/\/actions\/runs\/([0-9]{1,20})\b/)?.[1] ?? null;
  if (runId === null || !RUN_ID_RE.test(runId))
    throw new ReadError(
      `gh workflow run did not answer the run it created (a gh that reports the dispatched run prints its URL); find it with ` +
        `\`gh run list --workflow ${WORKFLOW}\` and read it with \`pnpm prod:read <run-id>\``,
    );
  must(run("gh", ["run", "watch", runId, "--exit-status", "--interval", "5"], { cwd: repoRoot }),
    `the ${WORKFLOW} run ${runId}`);
  return { runId, ...readRun({ runId, home, repoRoot, run }) };
}

/**
 * #4401 `pnpm prod:sql [<file>]`: check the query (`sqlQuery`), CMS-encrypt `{"query"}`
 * to the committed case-reference certificate (openssl reads it on stdin: the query is
 * never on a command line or in a public input), dispatch prod-observe.yml with
 * `verb=sql`, wait for that run, then decrypt its answer as `pnpm prod:read`.
 * @returns {{runId: string, path: string, answer: object}}
 */
export function prodSql({ query, home, repoRoot, run = defaultRun }) {
  const text = sqlQuery(query);
  const cert = join(repoRoot, CASE_CERT_PATH);
  if (!existsSync(cert))
    throw new ReadError(
      `${CASE_CERT_PATH} is not committed yet: dispatch \`gh workflow run ${WORKFLOW} --ref main -f verb=case-recipient\` and commit the printed certificate in a PR`,
    );
  const der = must(
    run("openssl", ["cms", "-encrypt", "-binary", "-aes-256-gcm", "-outform", "DER", cert], {
      input: Buffer.from(JSON.stringify({ query: text }), "utf8"),
    }),
    "openssl cms -encrypt",
  ).stdout;
  if (!isCiphertext(der) || der.length > MAX_SQL_CIPHERTEXT_BYTES)
    throw new ReadError(`openssl did not produce a sql ciphertext within ${MAX_SQL_CIPHERTEXT_BYTES} bytes`);
  return dispatchRead({ inputs: ["-f", "verb=sql", "-f", `params=${der.toString("base64")}`], home, repoRoot, run });
}

const PUBKEY_RE = /^ssh-ed25519 [A-Za-z0-9+/]+={0,2}( [A-Za-z0-9@._-]+)?$/;

/**
 * `pnpm prod:read-key` (the owner's terminal, spec §10): a fresh ed25519 pair in a
 * temporary directory, the private half into `PROD_READ_SSH_KEY` of Environment
 * `production-read`, the public half into `infra/deploy/keys/prod-read.pub`, the
 * directory deleted. The private half never leaves the directory except into gh.
 */
export function readKey({ repoRoot, run = defaultRun }) {
  const work = mkdtempSync(join(tmpdir(), "prod-read-key-"));
  try {
    const keyFile = join(work, "prod-read");
    must(
      run("ssh-keygen", [
        "-q",
        "-t",
        "ed25519",
        "-N",
        "",
        "-C",
        "gha-prod-read",
        "-f",
        keyFile,
      ]),
      "ssh-keygen",
    );
    const pub = readFileSync(`${keyFile}.pub`, "utf8").trim();
    if (!PUBKEY_RE.test(pub))
      throw new ReadError("ssh-keygen wrote an unexpected public key line");
    must(
      run("gh", ["secret", "set", READ_KEY_SECRET, "--env", ENVIRONMENT], {
        input: readFileSync(keyFile),
        cwd: repoRoot,
      }),
      `gh secret set ${READ_KEY_SECRET}`,
    );
    const dest = join(repoRoot, READ_PUBKEY_PATH);
    mkdirSync(join(repoRoot, "infra/deploy/keys"), { recursive: true });
    writeFileSync(dest, `${pub}\n`);
    return { pubkeyPath: dest };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/**
 * `pnpm prod:read-result-key [--rotate]` (the lead, spec §10): the RSA-4096 result
 * key pair. The private half goes 0600 to `~/.ds-platform/prod-read-result.key`
 * (refused over an existing one without `--rotate`), the self-signed certificate to
 * `infra/deploy/keys/prod-read-recipient.pem`, which the release installs.
 * @returns {{keyPath: string, certPath: string, fingerprint: string}}
 */
export function resultKey({
  repoRoot,
  home,
  rotate = false,
  run = defaultRun,
}) {
  const keyPath = join(home, ...RESULT_KEY_PATH);
  if (existsSync(keyPath) && !rotate)
    throw new ReadError(`${keyPath} exists; pass --rotate to replace it`);
  const work = mkdtempSync(join(tmpdir(), "prod-read-result-"));
  try {
    const k = join(work, "key.pem");
    const c = join(work, "cert.pem");
    must(
      run("openssl", [
        "req",
        "-x509",
        "-newkey",
        "rsa:4096",
        "-nodes",
        "-sha256",
        "-days",
        "3650",
        "-subj",
        "/CN=ds-prod-read-result",
        "-keyout",
        k,
        "-out",
        c,
      ]),
      "openssl req",
    );
    const fp = must(
      run("openssl", ["x509", "-in", c, "-noout", "-fingerprint", "-sha256"]),
      "openssl x509",
    )
      .stdout.toString("utf8")
      .trim();
    mkdirSync(join(home, ".ds-platform"), { recursive: true, mode: 0o700 });
    writeFileSync(keyPath, readFileSync(k), { mode: 0o600 });
    chmodSync(keyPath, 0o600);
    const certPath = join(repoRoot, RECIPIENT_CERT_PATH);
    mkdirSync(join(repoRoot, "infra/deploy/keys"), { recursive: true });
    writeFileSync(certPath, readFileSync(c));
    return {
      keyPath,
      certPath,
      fingerprint: fp.replace(/^.*Fingerprint=/i, ""),
    };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

export { ReadError };
