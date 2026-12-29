/**
 * tools/lint/lib/issue-lookup.ts — what a `#<n>` in a spec or a debt list names:
 * an Issue and its state, a pull request, nothing, or unknown because GitHub did
 * not answer. Shared by `scenario-coverage-lint.ts` (`@quarantine(#N)`) and
 * `scenario-proof-lint.ts` (a tracked debt line). Test seam:
 * `LINT_GH_FIXTURE_DIR` with `issue-view-<n>.json` (the answer) or
 * `issue-view-<n>.error` (gh's stderr).
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { execa } from "execa";

export type IssueLookup =
  | { kind: "issue"; state: string }
  | { kind: "pull" }
  | { kind: "missing" }
  | { kind: "unavailable"; reason: string };

/** `gh`'s answer for a number that is neither an Issue nor a pull request. */
const GH_NOT_FOUND_RE = /Could not resolve to an? (?:issue|pull request)/i;

/**
 * What a `#<n>` names. `gh issue view` also answers for a pull
 * request (same number space), so the URL decides: `/issues/` is an Issue,
 * `/pull/` is not. A failed call is "missing" only on gh's not-found answer;
 * anything else (no binary, no auth, network) means the lookup did not run.
 */
export async function lookupIssue(
  n: number,
  cwd: string,
): Promise<IssueLookup> {
  const classify = (raw: string): IssueLookup => {
    let data: { state?: unknown; url?: unknown };
    try {
      data = JSON.parse(raw) as typeof data;
    } catch {
      return { kind: "unavailable", reason: "unparsable gh answer" };
    }
    const url = typeof data.url === "string" ? data.url : "";
    if (/\/pull\/\d+$/.test(url)) return { kind: "pull" };
    if (!/\/issues\/\d+$/.test(url) || typeof data.state !== "string") {
      return {
        kind: "unavailable",
        reason: "gh answer has no Issue url/state",
      };
    }
    return { kind: "issue", state: data.state.toUpperCase() };
  };
  const failed = (stderr: string): IssueLookup =>
    GH_NOT_FOUND_RE.test(stderr)
      ? { kind: "missing" }
      : {
          kind: "unavailable",
          reason: stderr.trim().split("\n")[0] || "gh failed",
        };
  const fixtureDir = process.env.LINT_GH_FIXTURE_DIR;
  if (fixtureDir) {
    const answer = resolve(fixtureDir, `issue-view-${n}.json`);
    const error = resolve(fixtureDir, `issue-view-${n}.error`);
    if (existsSync(answer)) return classify(readFileSync(answer, "utf8"));
    if (existsSync(error)) return failed(readFileSync(error, "utf8"));
    return { kind: "unavailable", reason: `no gh fixture for #${n}` };
  }
  try {
    const res = await execa(
      "gh",
      ["issue", "view", String(n), "--json", "state,url"],
      { cwd, reject: false },
    );
    if (res.failed && res.exitCode === undefined) {
      return {
        kind: "unavailable",
        reason: (res.shortMessage ?? "gh did not run").split("\n")[0],
      };
    }
    return res.exitCode === 0
      ? classify(String(res.stdout))
      : failed(String(res.stderr));
  } catch (e) {
    return {
      kind: "unavailable",
      reason: (e as Error).message.split("\n")[0] ?? "gh did not run",
    };
  }
}
