import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

/**
 * #4646 — every prod log line reaches Loki. Alloy ships each prod container's
 * stdout/stderr and the host journal to Loki (runbook prod-incident-response.md §4
 * «Loki»); a line a prod process writes only to a file under /var/log never gets
 * there, and reading it needed the break-glass key plus a per-file read verb.
 *
 *   1. The tree scan: no prod crontab or box script under infra/deploy/compose/**,
 *      infra/deploy/bin/** or a prod cloud-init redirects output (`>`, `>>`, `&>`,
 *      `tee`) to a file under /var/log, except the named targets below.
 *   2. cron-log.sh, the pgbackrest sidecar's cron wrapper: a job's stdout reaches
 *      PID 1's stdout and its stderr PID 1's stderr, every line prefixed with the job
 *      name, and the job's exit status is kept.
 */

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const DEPLOY = join(REPO_ROOT, "infra", "deploy");
const SCANNED_DIRS = [join(DEPLOY, "compose"), join(DEPLOY, "bin")];
// Prod boxes only: stage-1.yaml is the staging box.
const SCANNED_FILES = [
  join(DEPLOY, "cloud-init", "api-prod.yaml"),
  join(DEPLOY, "cloud-init", "data-prod.yaml"),
];
const CRON_LOG = join(DEPLOY, "compose", "data-prod", "pgbackrest", "cron-log.sh");
const CRONTAB = join(DEPLOY, "compose", "data-prod", "pgbackrest", "crontab");

/** Targets under /var/log a prod file may still write, each with its reason. */
export const ALLOWED_VAR_LOG_TARGETS: ReadonlyArray<{ prefix: string; reason: string }> = [
  {
    prefix: "/var/log/pgbackrest/offsite-spool/",
    reason:
      "spool DATA, not a log: the archive_command's WAL segments and gap markers that " +
      "wal-offsite-push.sh, backup.sh and pgbackrest-offsite-proof.sh read back",
  },
  {
    prefix: "/var/log/cloud-init-output.log",
    reason:
      "first boot only: cloud-init's own output before Docker and Alloy exist on the box; " +
      "a running box never writes it",
  },
];

// A redirect or a tee whose target is a literal path under /var/log.
const REDIRECT_RE = /(?:&>>?|\d?>>?\|?)\s*["']?(\/var\/log\/[^\s"';|&)]*)/g;
const TEE_RE = /\btee\b(?:\s+-[a-zA-Z-]+)*\s+["']?(\/var\/log\/[^\s"';|&)]*)/g;

export type FileLogHit = { file: string; line: number; target: string; text: string };

/** Every redirect or tee to a not-allowed file under /var/log in `text`. */
export function findFileLogs(file: string, text: string): FileLogHit[] {
  const hits: FileLogHit[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const code = raw.replace(/^\s*#.*$/, "");
    for (const re of [REDIRECT_RE, TEE_RE]) {
      for (const m of code.matchAll(re)) {
        const target = m[1];
        if (ALLOWED_VAR_LOG_TARGETS.some((a) => target.startsWith(a.prefix))) continue;
        hits.push({ file, line: i + 1, target, text: raw.trim() });
      }
    }
  });
  return hits;
}

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return walk(path);
    return /\.(md|png|jpe?g|svg|ico)$/i.test(name) ? [] : [path];
  });
}

function scannedFiles() {
  return [...SCANNED_DIRS.flatMap(walk), ...SCANNED_FILES.filter(existsSync)];
}

function findPosixShell() {
  if (process.platform !== "win32") return existsSync("/bin/bash") ? "/bin/bash" : "/bin/sh";
  const gitExecPath = execFileSync("git", ["--exec-path"], { encoding: "utf8" }).trim();
  const gitRoot = resolve(gitExecPath, "..", "..", "..");
  const shell = [join(gitRoot, "bin", "bash.exe"), join(gitRoot, "usr", "bin", "bash.exe")].find(
    existsSync,
  );
  if (!shell) throw new Error(`Git Bash not found below git --exec-path: ${gitExecPath}`);
  return shell;
}

const POSIX_SHELL = findPosixShell();
const toPosixPath = (path: string) =>
  process.platform !== "win32"
    ? path
    : execFileSync(POSIX_SHELL, ["-c", 'cygpath -u "$1"', "prod-file-logs-test", path], {
        encoding: "utf8",
      }).trim();

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("#4646 every prod log line reaches Loki — no file-only logs", () => {
  it("no prod crontab or box script redirects output to a file under /var/log", () => {
    const hits = scannedFiles().flatMap((file) =>
      findFileLogs(relative(REPO_ROOT, file).replaceAll("\\", "/"), readFileSync(file, "utf8")),
    );
    expect(hits.map((h) => `${h.file}:${h.line} → ${h.target}: ${h.text}`)).toEqual([]);
  });

  it("the scan catches every redirect form and skips the allowed targets and comments", () => {
    const text = [
      "* * * * * /usr/local/bin/job.sh >> /var/log/pgbackrest/cron.log 2>&1",
      "job 2>/var/log/x/err.log",
      'job &> "/var/log/x/all.log"',
      "job 2>&1 | tee -a /var/log/x/tee.log >/proc/1/fd/1",
      "exec >>/var/log/x/exec.log",
      "# job >> /var/log/x/commented.log",
      'cp seg > "/var/log/pgbackrest/offsite-spool/repo2/seg"',
      "job >/proc/1/fd/1 2>/proc/1/fd/2",
      "ls /var/log/pgbackrest",
    ].join("\n");
    expect(findFileLogs("f", text).map((h) => [h.line, h.target])).toEqual([
      [1, "/var/log/pgbackrest/cron.log"],
      [2, "/var/log/x/err.log"],
      [3, "/var/log/x/all.log"],
      [4, "/var/log/x/tee.log"],
      [5, "/var/log/x/exec.log"],
    ]);
  });

  it("every allowed target names its reason", () => {
    for (const a of ALLOWED_VAR_LOG_TARGETS) {
      expect(a.prefix.startsWith("/var/log/")).toBe(true);
      expect(a.reason.length).toBeGreaterThan(20);
    }
  });

  it("every sidecar cron job runs through cron-log.sh under its own job name", () => {
    const jobs = readFileSync(CRONTAB, "utf8")
      .split(/\r?\n/)
      .filter((l) => l.trim() && !l.trim().startsWith("#"));
    expect(jobs.length).toBeGreaterThan(0);
    for (const job of jobs) {
      expect(job).toMatch(
        /^(?:\S+\s+){5}\/usr\/local\/bin\/cron-log\.sh (?:pgbackrest-backup|offsite-push|lock-extend) \/usr\/local\/bin\/\S+(?: [a-z0-9 ]+)?$/,
      );
    }
  });

  function runCronLog(job: string, script: string) {
    const root = mkdtempSync(join(tmpdir(), "ds-cron-log-"));
    roots.push(root);
    const wrapper = join(root, "cron-log.sh");
    copyFileSync(CRON_LOG, wrapper);
    chmodSync(wrapper, 0o755);
    const cmd = join(root, "job.sh");
    writeFileSync(cmd, `#!/usr/bin/env bash\n${script}\n`, "utf8");
    chmodSync(cmd, 0o755);
    const out = join(root, "out");
    const err = join(root, "err");
    writeFileSync(out, "");
    writeFileSync(err, "");
    const result = spawnSync(POSIX_SHELL, [toPosixPath(wrapper), job, toPosixPath(cmd)], {
      env: {
        ...process.env,
        DS_CRON_LOG_STDOUT: toPosixPath(out),
        DS_CRON_LOG_STDERR: toPosixPath(err),
      },
      encoding: "utf8",
    });
    return {
      result,
      out: readFileSync(out, "utf8"),
      err: readFileSync(err, "utf8"),
    };
  }

  it("cron-log.sh sends stdout and stderr to PID 1's, each line prefixed with the job name", () => {
    const { result, out, err } = runCronLog(
      "offsite-push",
      'echo "repo2: pushed 3 segment(s)"; echo "WARN: slow" >&2; printf "no newline"',
    );
    expect(result.error).toBeUndefined();
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toBe("");
    expect(out).toBe("offsite-push: repo2: pushed 3 segment(s)\noffsite-push: no newline\n");
    expect(err).toBe("offsite-push: WARN: slow\n");
  });

  it("cron-log.sh keeps a line already prefixed with the job name as it is", () => {
    const { out } = runCronLog("lock-extend", 'echo "lock-extend: repo=2 off"; echo "PROBLEM x"');
    expect(out).toBe("lock-extend: repo=2 off\nlock-extend: PROBLEM x\n");
  });

  it("cron-log.sh exits with the job's status and is silent when the job prints nothing", () => {
    const { result, out, err } = runCronLog("pgbackrest-backup", "exit 3");
    expect(result.status).toBe(3);
    expect(out).toBe("");
    expect(err).toBe("");
  });
});
