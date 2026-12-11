#!/usr/bin/env tsx
/**
 * tools/lint/migration-review-lint.ts — the migration decision is made at merge
 * (#4704; release-cycle spec §10.12 item 1, STATIC_GUARDS family, BLOCK).
 *
 * Every `apps/api/drizzle/*.sql` the branch adds against its merge base with
 * `origin/main` is classified by the release guard's classifier
 * (`tools/deploy/migration-guard.mjs`). A migration it holds needs a valid entry in
 * the register `apps/api/migration-review.json` — `verdict` safe | rollback-unsafe |
 * destroys-data, a real `reason`, and for destroys-data the owner's verbatim
 * `ownerQuote` + `ownerQuoteSource` — reviewed in Mode (a) with the PR. The release
 * pre-flight and the automatic rollback only read that register at the SHA they
 * ship, so the release never asks the owner about a migration.
 *
 * Fails (exit 1): a held migration without an entry; an invalid entry anywhere in
 * the register (a placeholder or a reason under 20 characters included); an entry
 * naming no migration file at `HEAD`; a modified or deleted migration file; a merge
 * base git cannot compute. Warns (exit 0): an entry for an added migration the classifier passes.
 *
 * Reads committed state only (`HEAD` and the merge base) — what CI and the release
 * judge; commit before running it locally.
 *
 * Seams: `LINT_FIXTURE_ROOT` = the git repository to judge (a fixture repo in
 * tests); `LINT_DIFF_BASE` = the base ref (default `origin/main`).
 *
 * Run: `pnpm lint:migration-review`.
 */
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  migrationChanges,
  migrationFilesAt,
  readRegisterAt,
  reviewPrMigrations,
} from "../deploy/migration-guard.mjs";

const TAG = "[migration-review]";
const REPO_ROOT = process.env.LINT_FIXTURE_ROOT
  ? resolve(process.env.LINT_FIXTURE_ROOT)
  : resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const BASE_REF = process.env.LINT_DIFF_BASE ?? "origin/main";

function git(args: string[]): string {
  const r = spawnSync("git", args, {
    cwd: REPO_ROOT,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (r.status !== 0) {
    throw new Error(
      `git ${args.join(" ")} exited ${r.status}: ${(r.stderr ?? "").trim().split("\n")[0]}`,
    );
  }
  return r.stdout;
}

async function main(): Promise<number> {
  let base: string;
  try {
    base = git(["merge-base", BASE_REF, "HEAD"]).trim();
  } catch (e) {
    console.error(
      `${TAG} FAIL — cannot compute the merge base with ${BASE_REF} (${(e as Error).message}); fetch it (\`git fetch origin main\`) and re-run`,
    );
    return 1;
  }
  let errors: string[];
  let warnings: string[];
  let count: number;
  try {
    const changes = migrationChanges({ basis: base, target: "HEAD", git });
    count = changes.length;
    ({ errors, warnings } = await reviewPrMigrations({
      changes,
      register: readRegisterAt({ sha: "HEAD", git }),
      migrationFiles: migrationFilesAt({ sha: "HEAD", git }),
    }));
  } catch (e) {
    console.error(`${TAG} FAIL — ${(e as Error).message}`);
    return 1;
  }
  for (const w of warnings) console.log(`${TAG} WARN ${w}`);
  if (errors.length > 0) {
    for (const err of errors) console.error(`${TAG} FAIL ${err}`);
    console.error(
      `${TAG} ${errors.length} problem(s). The migration decision is made at merge: the reviewer checks each register entry (verdict honest, reason true, a destroys-data quote verbatim from the owner).`,
    );
    return 1;
  }
  console.log(
    `${TAG} OK — ${count} migration file(s) changed vs ${BASE_REF} (${base.slice(0, 12)}); every held one carries a valid register entry`,
  );
  return 0;
}

process.exitCode = await main();
