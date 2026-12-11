import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { runGuard } from "./run-guard";

/**
 * Exit-code harness for `tools/lint/migration-review-lint.ts` (#4704): a branch
 * adding a migration the release classifier holds must carry its reviewed decision
 * in `apps/api/migration-review.json`. Each case builds a throwaway git repository
 * (`LINT_FIXTURE_ROOT`) whose `main` branch is the base (`LINT_DIFF_BASE`).
 */
const GUARD = "migration-review-lint.ts";
const REGISTER = "apps/api/migration-review.json";
const DROP = 'ALTER TABLE "p" DROP COLUMN "x";';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function git(dir: string, ...args: string[]): string {
  const r = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr);
  return r.stdout.trim();
}

function write(dir: string, files: Record<string, string>): void {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
}

/** A repo whose `main` holds `base`, with `branch` committed on top of it. */
function repo(
  base: Record<string, string>,
  branch: Record<string, string>,
  remove: string[] = [],
): string {
  const dir = mkdtempSync(join(tmpdir(), "migration-review-"));
  dirs.push(dir);
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "user.email", "t@example.test");
  git(dir, "config", "user.name", "t");
  git(dir, "config", "commit.gpgsign", "false");
  write(dir, { "a.txt": "1", ...base });
  git(dir, "add", ".");
  git(dir, "commit", "-qm", "base");
  git(dir, "checkout", "-qb", "feature");
  write(dir, branch);
  for (const f of remove) git(dir, "rm", "-q", f);
  git(dir, "add", ".");
  git(dir, "commit", "-qm", "branch", "--allow-empty");
  return dir;
}

const run = (dir: string) =>
  runGuard(GUARD, dir, { env: { LINT_DIFF_BASE: "main" } });

const entry = (e: object) => JSON.stringify({ "0095_drop.sql": e });

describe("migration-review-lint", () => {
  it("green: an additive migration needs no entry", () => {
    const { code, stdout } = run(
      repo(
        {},
        { "apps/api/drizzle/0095_t.sql": 'CREATE TABLE "t" ("id" int);' },
      ),
    );
    expect(code).toBe(0);
    expect(stdout).toContain("[migration-review] OK");
  });

  it("red: a held migration without an entry names file, statement and the remedy", () => {
    const { code, stderr } = run(
      repo({}, { "apps/api/drizzle/0095_drop.sql": DROP }),
    );
    expect(code).toBe(1);
    expect(stderr).toContain("0095_drop.sql");
    expect(stderr).toContain(DROP.replace(";", ""));
    expect(stderr).toMatch(
      /add an entry for 0095_drop\.sql to apps\/api\/migration-review\.json/,
    );
  });

  it("red: a placeholder reason", () => {
    const { code, stderr } = run(
      repo(
        {},
        {
          "apps/api/drizzle/0095_drop.sql": DROP,
          [REGISTER]: entry({ verdict: "safe", reason: "n/a" }),
        },
      ),
    );
    expect(code).toBe(1);
    expect(stderr).toMatch(/0095_drop\.sql: reason «n\/a» is a placeholder/);
  });

  it("red: a reason shorter than 20 characters is a placeholder", () => {
    const { code, stderr } = run(
      repo(
        {},
        {
          "apps/api/drizzle/0095_drop.sql": DROP,
          [REGISTER]: entry({ verdict: "safe", reason: "ok, x is unread" }),
        },
      ),
    );
    expect(code).toBe(1);
    expect(stderr).toMatch(
      /0095_drop\.sql: reason «ok, x is unread» is shorter than 20 characters/,
    );
  });

  it("red: an entry for a migration file that does not exist at HEAD", () => {
    const { code, stderr } = run(
      repo(
        {},
        {
          [REGISTER]: JSON.stringify({
            "0099_future.sql": {
              verdict: "safe",
              reason: "decided before the migration was written",
            },
          }),
        },
      ),
    );
    expect(code).toBe(1);
    expect(stderr).toMatch(
      /0099_future\.sql: no such migration file in apps\/api\/drizzle\//,
    );
  });

  it("red: destroys-data without the owner's quote", () => {
    const { code, stderr } = run(
      repo(
        {},
        {
          "apps/api/drizzle/0095_drop.sql": DROP,
          [REGISTER]: entry({
            verdict: "destroys-data",
            reason: "x goes with its rows",
          }),
        },
      ),
    );
    expect(code).toBe(1);
    expect(stderr).toMatch(/ownerQuote is empty/);
  });

  it("green: a held migration with a valid entry", () => {
    const { code } = run(
      repo(
        {},
        {
          "apps/api/drizzle/0095_drop.sql": DROP,
          [REGISTER]: entry({
            verdict: "destroys-data",
            reason: "x goes with its rows",
            ownerQuote: "удаляй x",
            ownerQuoteSource: "PR #1 comment, 2026-12-11",
          }),
        },
      ),
    );
    expect(code).toBe(0);
  });

  it("red: a modified or deleted shipped migration", () => {
    const base = {
      "apps/api/drizzle/0050_old.sql": 'CREATE TABLE "o" ("id" int);',
    };
    const edited = run(
      repo(base, {
        "apps/api/drizzle/0050_old.sql": 'CREATE TABLE "o" ("id" bigint);',
      }),
    );
    expect(edited.code).toBe(1);
    expect(edited.stderr).toMatch(
      /0050_old\.sql: an already-shipped migration file was modified/,
    );
    const deleted = run(repo(base, {}, ["apps/api/drizzle/0050_old.sql"]));
    expect(deleted.code).toBe(1);
    expect(deleted.stderr).toMatch(
      /0050_old\.sql: an already-shipped migration file was deleted/,
    );
  });

  it("warn only: an entry for a migration the classifier passes", () => {
    const { code, stdout } = run(
      repo(
        {},
        {
          "apps/api/drizzle/0095_drop.sql": 'CREATE TABLE "t" ("id" int);',
          [REGISTER]: entry({
            verdict: "safe",
            reason: "a new table, no app code reads it yet",
          }),
        },
      ),
    );
    expect(code).toBe(0);
    expect(stdout).toMatch(
      /WARN .*0095_drop\.sql: the classifier passes this migration/,
    );
  });

  it("red: no merge base with the base ref (fail closed)", () => {
    const dir = repo({}, {});
    const { code, stderr } = runGuard(GUARD, dir, {
      env: { LINT_DIFF_BASE: "no-such-ref" },
    });
    expect(code).toBe(1);
    expect(stderr).toMatch(/cannot compute the merge base with no-such-ref/);
  });
});
