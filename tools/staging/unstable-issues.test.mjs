import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  kindLabelError,
  reuseFieldError,
  sourceLabelError,
  storefrontsFieldError,
  trackLabelError,
} from "../gh/create-issue.mjs";
import {
  ISSUE_LABELS,
  issueTitle,
  reportUnstable,
  runMarker,
  testMarker,
  UNSTABLE_MARKER,
} from "./unstable-issues.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const RUN = { repo: "o/r", sha: "a".repeat(40), runId: "901", server: "https://github.com", assignee: "lead" };
const TEST = {
  leg: "live/doctor/room",
  part: "content",
  project: "chromium",
  file: "e2e/room.spec.ts",
  title: ["EARS-1", "the names stay readable"],
};
const BOT = { user: { login: "github-actions[bot]", type: "Bot" }, author_association: "CONTRIBUTOR" };
const MEMBER = { user: { login: "lead", type: "User" }, author_association: "MEMBER" };
const OUTSIDER = { user: { login: "someone", type: "User" }, author_association: "NONE" };
const issue = (number, over = {}) => ({ number, state: "open", body: `x\n${testMarker(TEST)}\n`, ...BOT, ...over });

/** GitHub's REST answers for the calls the job makes; `writes` holds what it posted. */
function fakeGitHub(issues = [], comments = {}) {
  const writes = [];
  const reads = [];
  const page = (rows, url) => rows.slice((Number(url.searchParams.get("page")) - 1) * 100).slice(0, 100);
  const api = (method, route, body) => {
    const url = new URL(route, "https://api.example.test/");
    if (method === "POST") {
      writes.push({ route: url.pathname, body });
      return { number: 5000 + writes.length };
    }
    reads.push(route);
    if (url.pathname === "/repos/o/r/issues") return page(issues, url);
    if (url.pathname === "/repos/o/r/milestones")
      return page([{ number: 3, title: "Другая" }, { number: 11, title: "Platform ops & hardening" }], url);
    const of = /^\/repos\/o\/r\/issues\/(\d+)\/comments$/.exec(url.pathname);
    if (of) return page(comments[of[1]] ?? [], url);
    throw new Error(`unexpected ${method} ${route}`);
  };
  return { api, writes, reads };
}
const report = (tests, gh, run = RUN) => reportUnstable({ tests, run, api: gh.api, log: () => {} });

describe("5158: an Issue for a test that passed on its second try", () => {
  it("first time: opens one Issue with every field the conventions ask for", () => {
    const gh = fakeGitHub();
    assert.equal(report([TEST], gh), 0);
    assert.equal(gh.writes.length, 1);
    const [{ route, body }] = gh.writes;
    assert.equal(route, "/repos/o/r/issues");
    assert.equal(body.title, "flaky stage test: the names stay readable (e2e/room.spec.ts)");
    assert.deepEqual(body.labels, ["bug", "source:agent", "track:platform"]);
    assert.equal(body.milestone, 11);
    assert.equal(body.type, "Bug");
    assert.deepEqual(body.assignees, ["lead"]);
    const args = ["--title", body.title, ...body.labels.flatMap((l) => ["--label", l])];
    for (const check of [sourceLabelError, kindLabelError, trackLabelError]) assert.equal(check(args), null);
    for (const check of [reuseFieldError, storefrontsFieldError]) assert.equal(check(args, body.body), null);
    assert.ok(body.body.includes(testMarker(TEST)) && body.body.includes(runMarker("901")));
    assert.match(body.body, /https:\/\/github\.com\/o\/r\/actions\/runs\/901/);
    assert.match(body.body, /\[chromium\] e2e\/room\.spec\.ts > EARS-1 > the names stay readable/);
  });

  it("a repeat adds one comment with the run, and none when that run is on record already", () => {
    const gh = fakeGitHub([issue(70)]);
    report([TEST], gh);
    assert.deepEqual(gh.writes.map((w) => w.route), ["/repos/o/r/issues/70/comments"]);
    assert.match(gh.writes[0].body.body, /runs\/901/);
    const said = fakeGitHub([issue(70)], { 70: [{ ...BOT, body: gh.writes[0].body.body }] });
    report([TEST], said);
    assert.equal(said.writes.length, 0, "the job was re-run");
    const opened = fakeGitHub([issue(70, { body: `${testMarker(TEST)}${runMarker("901")}` })]);
    report([TEST], opened);
    assert.equal(opened.writes.length, 0);
  });

  it("closed before: a new Issue names the last one; the closed one gets nothing", () => {
    const gh = fakeGitHub([issue(60, { state: "closed" }), issue(65, { state: "closed" })]);
    report([TEST], gh);
    assert.deepEqual(gh.writes.map((w) => w.route), ["/repos/o/r/issues"]);
    assert.match(gh.writes[0].body.body, /#65/);
  });

  it("a marker by an outsider counts neither as an Issue nor as a recorded run", () => {
    const gh = fakeGitHub([issue(80, OUTSIDER), issue(81, { user: BOT.user, author_association: "NONE" })]);
    report([TEST], gh);
    assert.deepEqual(gh.writes.map((w) => w.route), ["/repos/o/r/issues/81/comments"], "the bot by its login");
    const alone = fakeGitHub([issue(80, OUTSIDER), issue(79, { ...OUTSIDER, state: "closed" })]);
    report([TEST], alone);
    assert.deepEqual(alone.writes.map((w) => w.route), ["/repos/o/r/issues"]);
    assert.doesNotMatch(alone.writes[0].body.body, /#79|#80/);
    const comment = fakeGitHub([issue(70)], { 70: [{ ...OUTSIDER, body: runMarker("901") }] });
    report([TEST], comment);
    assert.equal(comment.writes.length, 1);
    const fake = { user: { login: "github-actions[bot]", type: "User" }, author_association: "NONE" };
    const forged = fakeGitHub([issue(82, fake)]);
    report([TEST], forged);
    assert.deepEqual(forged.writes.map((w) => w.route), ["/repos/o/r/issues"]);
  });

  it("an Issue a member took over still counts; a pull request with the marker does not", () => {
    const gh = fakeGitHub([issue(90, { pull_request: {} }), issue(91, MEMBER)]);
    report([TEST], gh);
    assert.deepEqual(gh.writes.map((w) => w.route), ["/repos/o/r/issues/91/comments"]);
  });

  it("finds the Issue beyond the first page, and tells two tests apart", () => {
    const others = Array.from({ length: 150 }, (_, n) => issue(n + 100, { body: "another" }));
    const gh = fakeGitHub([...others, issue(70)]);
    const second = { ...TEST, title: ["EARS-1", "another test"] };
    report([TEST, second], gh);
    assert.deepEqual(gh.writes.map((w) => w.route), ["/repos/o/r/issues/70/comments", "/repos/o/r/issues"]);
    assert.notEqual(testMarker(TEST), testMarker(second));
    assert.notEqual(testMarker(TEST), testMarker({ ...TEST, leg: "suite" }));
    assert.equal(testMarker(TEST), testMarker({ ...TEST, part: "staff" }), "a moved test keeps its Issue");
  });

  it("one refused Issue does not stop the next, and the exit says so", () => {
    const gh = fakeGitHub();
    let posts = 0;
    const api = (method, ...rest) => {
      if (method === "POST" && (posts += 1) === 1) throw new Error("HTTP 422");
      return gh.api(method, ...rest);
    };
    const lines = [];
    const tests = [TEST, { ...TEST, title: ["b"] }];
    assert.equal(reportUnstable({ tests, run: RUN, api, log: (l) => lines.push(l) }), 1);
    assert.equal(gh.writes.length, 1);
    assert.match(lines.join("\n"), /HTTP 422/);
  });

  it("a title is data: no mention, no marker of another test, no URL, a length GitHub takes", () => {
    const evil = { ...TEST, title: [`@lead ${testMarker(TEST)} \`x\` https://h.example/?t=1 ${"я".repeat(400)}`] };
    const gh = fakeGitHub();
    report([evil], gh);
    const { title, body } = gh.writes[0].body;
    assert.ok(title.length <= 256, String(title.length));
    assert.match(title, /^flaky stage test: /);
    assert.ok(!body.includes(testMarker(TEST)));
    assert.doesNotMatch(body + title, /@lead|h\.example/);
    assert.equal(issueTitle(TEST), issueTitle({ ...TEST, leg: "suite" }));
  });

  it("the weekly repair finds and trusts such an Issue, and no outsider's with the same marker", () => {
    const skill = readFileSync(path.join(ROOT, "apps/docs/content/skills/repair-flaky-test/SKILL.md"), "utf8");
    const filter = /in:title \$w" -f per_page=100 --jq '([^']+)'/.exec(skill)[1];
    const list = (items) =>
      spawnSync("jq", ["-r", filter], { input: JSON.stringify({ items }), encoding: "utf8" }).stdout.trim();
    const gh = fakeGitHub();
    report([TEST], gh);
    const { title, body } = gh.writes[0].body;
    assert.match(title, /flaky/i);
    assert.equal(list([{ number: 1, title, body, ...BOT }]), `#1 ${title}`);
    assert.equal(list([{ number: 1, title, body, ...OUTSIDER }]), "");
    assert.equal(list([{ number: 1, title, body: "Nightly", ...BOT }]), "", "another Issue of the bot");
    assert.equal(list([{ number: 1, title, body: null, ...MEMBER }]), `#1 ${title}`);
    assert.ok(skill.includes(UNSTABLE_MARKER));
  });

  // Windows would start the real `gh.exe`, not this script without an extension.
  it("the command talks to `gh` alone, with the body on stdin", { skip: process.platform === "win32" }, () => {
    const dir = mkdtempSync(path.join(tmpdir(), "unstable-"));
    writeFileSync(
      path.join(dir, "gh"),
      `#!/usr/bin/env bash
echo "$*" >> "${dir}/calls"
case "$*" in
  *POST*) cat > "${dir}/body"; echo '{"number": 7}' ;;
  *milestones*) echo '[{"number": 11, "title": "Platform ops & hardening"}]' ;;
  *) echo '[]' ;;
esac
`,
      { mode: 0o755 },
    );
    const run = (tests) =>
      spawnSync(process.execPath, ["tools/staging/unstable-issues.mjs"], {
        cwd: ROOT,
        encoding: "utf8",
        env: {
          ...process.env,
          PATH: `${dir}${path.delimiter}${process.env.PATH}`,
          UNSTABLE: tests,
          GITHUB_REPOSITORY: "o/r",
          GITHUB_RUN_ID: "901",
          GITHUB_SERVER_URL: "https://github.com",
          SHA: "a".repeat(40),
        },
      });
    const r = run(JSON.stringify([TEST]));
    assert.equal(r.status, 0, r.stderr);
    const sent = JSON.parse(readFileSync(path.join(dir, "body"), "utf8"));
    assert.deepEqual(sent.labels, [...ISSUE_LABELS]);
    assert.equal(sent.assignees.length, 1, "the owner of the repository's CODEOWNERS");
    assert.match(readFileSync(path.join(dir, "calls"), "utf8"), /api --method POST repos\/o\/r\/issues --input -/);
    assert.notEqual(run("no json").status, 0);
  });
});
