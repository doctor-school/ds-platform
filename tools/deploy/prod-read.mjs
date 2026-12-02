#!/usr/bin/env node
// tools/deploy/prod-read.mjs — the prod read path's commands (Issue #3646; spec
// apps/docs/content/specs/tech/2026-10-16-release-pipeline-off-workstation-en.md §5
// «Prod read verbs.» → «Workflow `prod-observe.yml`.», «Local commands.»; §10).
//
// Operator (workstation):
//   pnpm prod:read <run-id>               download + decrypt one run's artifact (a
//                                         release-journal (#4067), host-state (#4144) or
//                                         repo2-tunnel-drill (#4413) answer is also printed)
//   pnpm prod:case <name>                a support case read (#4330): the person reference
//                                         on the prompt or stdin (#4342: never argv), encrypt
//                                         it, dispatch, wait, decrypt, print
//   pnpm prod:sql [<file>]               a free read-only SELECT over agent_ro (#4401; spec
//                                         A1): the query from the file, the prompt or stdin
//                                         (never argv), encrypt it, dispatch, wait, decrypt, print
//   pnpm prod:schema-drift <run-id>       drift of a `schema` answer or a rehearsal report's
//                                         catalogueAfter vs the tree (exit 0 / 1 drift / 2 usage)
//   pnpm prod:read-key                    the owner's step: the read ssh key pair
//   pnpm prod:read-result-key [--rotate]  the lead's step: the result key pair
// Runner (prod-observe.yml, node builtins only):
//   node tools/deploy/prod-read.mjs check-inputs <stdin-file>       env VERB NAME PARAMS SHA REPO
//   node tools/deploy/prod-read.mjs check-capabilities <verb>       stdin the capabilities answer
//   node tools/deploy/prod-read.mjs status <verb> <rc> <cms> <stderr>
//   node tools/deploy/prod-read.mjs state <stderr>                  a rehearsal's state word (#3648)

import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import {
  answerOf,
  caseLines,
  checkCapabilities,
  checkInputs,
  hostStateLines,
  prodCase,
  prodSql,
  readSqlQuery,
  sqlAnswered,
  sqlLines,
  readCaseReference,
  readKey,
  ReadError,
  readRun,
  releaseJournalLines,
  resultKey,
  stateWord,
  statusLine,
  tunnelDrillLines,
} from "./lib/prod-read.mjs";
import {
  catalogueDrift,
  handWrittenIndexes,
  migrationDrift,
  newestSnapshot,
} from "./lib/schema-drift.mjs";

const repoRoot = () =>
  execFileSync("git", ["rev-parse", "--show-toplevel"], {
    encoding: "utf8",
  }).trim();
const home = () => process.env.DS_PROD_READ_HOME || homedir();

function output(key, value) {
  if (process.env.GITHUB_OUTPUT)
    appendFileSync(process.env.GITHUB_OUTPUT, `${key}=${value}\n`);
}

/**
 * `schema-drift`: (a) migrations and (b) catalogue of a decrypted `schema` answer;
 * of a rehearsal report (#3648) its `catalogueAfter` only — the catalogue the
 * migrations of `<sha>` produced on the copy, against the checked-out tree's snapshot
 * (check out `<sha>` first); a report has no applied-migrations list.
 */
export function schemaDrift({ answer, root }) {
  const report = answer?.verb === "rehearse";
  if (answer?.verb !== "schema" && !report)
    throw new ReadError("the answer is not a schema answer or a rehearsal report");
  if (report && (answer.catalogueAfter === null || typeof answer.catalogueAfter !== "object"))
    throw new ReadError(
      `the rehearsal report carries no catalogueAfter (state ${answer.state}, pending ${answer.pending})`,
    );
  const meta = join(root, "apps/api/drizzle/meta");
  const journal = JSON.parse(readFileSync(join(meta, "_journal.json"), "utf8"));
  const name = newestSnapshot(readdirSync(meta));
  if (!name) throw new ReadError(`no *_snapshot.json in ${meta}`);
  const snapshot = JSON.parse(readFileSync(join(meta, name), "utf8"));
  const readSql = (tag) => {
    const p = join(root, "apps/api/drizzle", `${tag}.sql`);
    return existsSync(p) ? readFileSync(p, "utf8") : null;
  };
  return {
    snapshot: name,
    migrations: report ? [] : migrationDrift(journal, readSql, answer.migrations),
    catalogue: catalogueDrift(snapshot, report ? answer.catalogueAfter : answer.catalogue, {
      handWrittenIndexes: handWrittenIndexes(journal, readSql),
    }),
  };
}

function main(argv) {
  const [cmd, ...rest] = argv;
  switch (cmd) {
    case "read": {
      if (rest.length !== 1)
        throw new ReadError("usage: pnpm prod:read <run-id>");
      const { path, answer } = readRun({
        runId: rest[0],
        home: home(),
        repoRoot: repoRoot(),
      });
      console.log(
        `prod:read: ${answer.verb ?? "answer"} of run ${rest[0]} decrypted to ${path}`,
      );
      // #4067: a release's journal is read here, on the operator's terminal.
      if (answer.verb === "release-journal")
        for (const line of releaseJournalLines(answer)) console.log(line);
      // #4144: both boxes' host state, likewise.
      if (answer.verb === "host-state")
        for (const line of hostStateLines(answer)) console.log(line);
      // #4413: the tunnel drill's timeline and verdict, likewise.
      if (answer.verb === "repo2-tunnel-drill")
        for (const line of tunnelDrillLines(answer)) console.log(line);
      // #4330: a support case answer, likewise.
      if (answer.verb === "case") for (const line of caseLines(answer)) console.log(line);
      // #4401: a sql answer, likewise.
      if (answer.verb === "sql") {
        for (const line of sqlLines(answer)) console.log(line);
        return sqlAnswered(answer) ? 0 : 1;
      }
      return 0;
    }
    case "sql": {
      // #4401: the query comes from a file, the prompt or stdin, never argv (shell history).
      if (rest.length > 1)
        throw new ReadError("usage: pnpm prod:sql [<file>] — the query from the file, the prompt or stdin, never argv");
      return readSqlQuery({ file: rest[0] ?? null }).then((query) => {
        const { runId, path, answer } = prodSql({ query, home: home(), repoRoot: repoRoot() });
        console.log(`prod:sql: run ${runId} decrypted to ${path}`);
        for (const line of sqlLines(answer)) console.log(line);
        return sqlAnswered(answer) ? 0 : 1;
      });
    }
    case "case": {
      // #4342: the reference is read from the prompt or stdin, never argv (shell history).
      if (rest.length !== 1)
        throw new ReadError("usage: pnpm prod:case <name> — the reference on the prompt or stdin, never argv");
      return readCaseReference().then((ref) => {
        const { runId, path, answer } = prodCase({
          name: rest[0],
          ref,
          home: home(),
          repoRoot: repoRoot(),
        });
        console.log(`prod:case: ${rest[0]} of run ${runId} decrypted to ${path}`);
        for (const line of caseLines(answer)) console.log(line);
        return 0;
      });
    }
    case "schema-drift": {
      if (rest.length !== 1)
        throw new ReadError("usage: pnpm prod:schema-drift <run-id>");
      const root = repoRoot();
      const { path, answer } = answerOf({
        runId: rest[0],
        home: home(),
        repoRoot: root,
      });
      const d = schemaDrift({ answer, root });
      const lines = [...d.migrations, ...d.catalogue];
      console.log(
        answer.verb === "rehearse"
          ? `prod:schema-drift: ${path} (rehearsal of ${answer.sha}, catalogueAfter) against ${d.snapshot}`
          : `prod:schema-drift: ${path} (taken ${answer.takenAt ?? "?"}) against ${d.snapshot} and the journal`,
      );
      for (const l of lines) console.log(`  ${l}`);
      console.log(
        lines.length === 0
          ? "prod:schema-drift: no drift"
          : `prod:schema-drift: ${lines.length} drift line(s)`,
      );
      return lines.length === 0 ? 0 : 1;
    }
    case "read-key": {
      if (rest.length !== 0) throw new ReadError("usage: pnpm prod:read-key");
      const { pubkeyPath } = readKey({ repoRoot: repoRoot() });
      console.log(
        `prod:read-key: PROD_READ_SSH_KEY set in Environment production-read; public half at ${pubkeyPath}`,
      );
      console.log(
        "prod:read-key: open a PR with that file; the next prod release installs the read line",
      );
      return 0;
    }
    case "result-key": {
      const rotate = rest.length === 1 && rest[0] === "--rotate";
      if (rest.length > 1 || (rest.length === 1 && !rotate))
        throw new ReadError("usage: pnpm prod:read-result-key [--rotate]");
      const { keyPath, certPath, fingerprint } = resultKey({
        repoRoot: repoRoot(),
        home: home(),
        rotate,
      });
      console.log(
        `prod:read-result-key: private key ${keyPath} (0600), certificate ${certPath}`,
      );
      console.log(`prod:read-result-key: certificate SHA-256 ${fingerprint}`);
      return 0;
    }
    case "check-inputs": {
      const env = process.env;
      const r = checkInputs({
        verb: env.VERB ?? "",
        name: env.NAME ?? "",
        params: env.PARAMS ?? "",
        sha: env.SHA ?? "",
        runId: env.GITHUB_RUN_ID ?? "",
        repo: env.REPO ?? "",
      });
      if (!r.ok) {
        console.log(`::error::prod-observe: bad inputs: ${r.error}`);
        return 2;
      }
      if (rest[0]) writeFileSync(rest[0], r.stdin ?? "");
      output("command", r.command);
      console.log(`prod-observe: inputs ok: ${r.command.split(" ")[0]}`);
      return 0;
    }
    case "check-capabilities": {
      const r = checkCapabilities(readFileSync(0, "utf8"), rest[0]);
      if (!r.ok) {
        console.log(`::error::prod-observe: ${r.error}`);
        return 1;
      }
      console.log(`prod-observe: capabilities names ${rest[0]}`);
      return 0;
    }
    case "status": {
      const [verb, rc, cmsFile, stderrFile] = rest;
      const cms = existsSync(cmsFile) ? readFileSync(cmsFile) : null;
      const stderr = existsSync(stderrFile)
        ? readFileSync(stderrFile, "utf8")
        : "";
      const { upload, failed, line, certificate } = statusLine({
        verb,
        rc: Number(rc),
        cms,
        stderr,
      });
      console.log(failed ? `::error::${line}` : line);
      // #4330: the public case-reference certificate, for the lead to commit.
      if (certificate) process.stdout.write(certificate);
      if (process.env.GITHUB_STEP_SUMMARY)
        appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`);
      output("upload", String(upload));
      return failed ? 1 : 0;
    }
    case "state": {
      // The poll's view of one rehearsal answer: its state word, or `none`.
      const [stderrFile] = rest;
      const stderr = existsSync(stderrFile) ? readFileSync(stderrFile, "utf8") : "";
      console.log((stateWord(stderr) ?? "none").replaceAll(" ", "-"));
      return 0;
    }
    default:
      throw new ReadError(
        "usage: prod-read.mjs read|case|sql|schema-drift|read-key|result-key|check-inputs|check-capabilities|status|state",
      );
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const failed = (e) => {
    const usage = e instanceof ReadError && /^usage:/.test(e.message);
    console.error(`prod-read: ${e.message}`);
    process.exitCode = usage || process.argv[2] === "schema-drift" ? 2 : 1;
  };
  try {
    // `case` and `sql` answer a promise: they read the prompt or stdin (#4342, #4401).
    Promise.resolve(main(process.argv.slice(2))).then((code) => {
      process.exitCode = code;
    }, failed);
  } catch (e) {
    failed(e);
  }
}
