/**
 * tools/lint/lib/capability-map.ts — the functional map (`packages/capabilities`)
 * as the pull-request guards read it (051 EARS-10).
 *
 * That a cited source file exists is asked only of the records a pull request adds
 * or changes. Asked of all records, two pull requests, each green alone, could break
 * `main` for everybody; the nightly report finds that case (051 EARS-12).
 */
import { execa } from "execa";
import { existsSync, readFileSync } from "node:fs";
import { basename, resolve } from "node:path";

import { touchedPaths } from "./diff";

const CONTENT_DIR = "packages/capabilities/content/";

interface MapRecord {
  id: string;
  source?: { code?: string[] };
}

function isTopicFile(path: string): boolean {
  return (
    path.startsWith(CONTENT_DIR) &&
    path.endsWith(".json") &&
    basename(path) !== "topics.json"
  );
}

/** The file as it was where the branch left the base; `[]` when it is new. */
async function recordsBefore(root: string, path: string): Promise<MapRecord[]> {
  const base = process.env.LINT_DIFF_BASE ?? "origin/main";
  const fork = await execa("git", ["merge-base", base, "HEAD"], { cwd: root });
  const listed = await execa(
    "git",
    ["ls-tree", "--name-only", fork.stdout, "--", path],
    { cwd: root },
  );
  if (!listed.stdout) return [];
  const { stdout } = await execa("git", ["show", `${fork.stdout}:${path}`], {
    cwd: root,
  });
  return JSON.parse(stdout) as MapRecord[];
}

/** The records this pull request adds or changes. Throws when it cannot tell. */
async function changedRecords(root: string): Promise<MapRecord[]> {
  if (!existsSync(resolve(root, CONTENT_DIR))) return [];
  const touched = await touchedPaths(root);
  if (!touched)
    throw new Error(
      `cannot compare with ${process.env.LINT_DIFF_BASE ?? "origin/main"} to find the changed records of the functional map`,
    );
  const changed: MapRecord[] = [];
  for (const path of [...touched].filter(isTopicFile)) {
    const before = new Set(
      (await recordsBefore(root, path)).map((record) => JSON.stringify(record)),
    );
    const after = JSON.parse(
      readFileSync(resolve(root, path), "utf8"),
    ) as MapRecord[];
    changed.push(...after.filter((r) => !before.has(JSON.stringify(r))));
  }
  return changed;
}

/** One line per source file that a changed record cites and the repository lacks. */
export async function lostSourceFiles(root: string): Promise<string[]> {
  return (await changedRecords(root)).flatMap(({ id, source }) =>
    (source?.code ?? [])
      .filter((path) => !existsSync(resolve(root, path)))
      .map((path) => `${id} cites ${path}`),
  );
}
