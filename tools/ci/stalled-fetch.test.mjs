import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

/**
 * #5085, #5149 — git has no time limit on a slow download, and actions/checkout retries
 * only a fetch that fails. Both variables are needed: git ignores one alone.
 *
 * The bounds: a download that held a job until its limit averaged below 370 000 B/s
 * (654 MB not finished in 1798 s), so a limit under 500 000 can let it through; a time
 * over 60 s makes three tries too long.
 *
 * Only direct uses count: a local action (`uses: ./…`) needs a checkout before it, and
 * a called workflow does not get the caller's env, so it is checked as its own file.
 */
const dir = new URL("../../.github/workflows/", import.meta.url);
const checkingOut = readdirSync(dir)
  .filter((file) => /\.ya?ml$/.test(file))
  .map((file) => [file, parse(readFileSync(new URL(file, dir), "utf8"))])
  .filter(([, { jobs }]) =>
    Object.values(jobs).some(({ steps = [] }) =>
      steps.some(({ uses }) => uses?.startsWith("actions/checkout@")),
    ),
  );

test("#5085: there are workflows that check the code out", () => {
  assert.notEqual(checkingOut.length, 0);
});

for (const [file, { env }] of checkingOut)
  test(`#5149: ${file} makes a slow git fetch fail`, () => {
    const limit = env?.GIT_HTTP_LOW_SPEED_LIMIT;
    const time = env?.GIT_HTTP_LOW_SPEED_TIME;
    assert.ok(Number(limit) >= 500_000, `GIT_HTTP_LOW_SPEED_LIMIT is ${limit}`);
    assert.ok(
      Number(time) > 0 && Number(time) <= 60,
      `GIT_HTTP_LOW_SPEED_TIME is ${time}`,
    );
  });

/**
 * #5161 — a job downloads no PR screenshots, and every part of its download is repeated
 * when it fails. The first step takes only the local actions, all of them inside the
 * filtered fetch that actions/checkout repeats; the local action downloads the rest.
 */
const ACTION = "./.github/actions/checkout-tree";
const FIRST_STEP = {
  filter: "blob:limit=16k",
  "sparse-checkout": ".github/actions/",
  "sparse-checkout-cone-mode": false,
};
/** Jobs that may take the whole tree: `"<file> <job>": "<reason>"`. */
const WHOLE_TREE = {
  "release.yml release":
    "`changeset version` runs `git log --follow` for every changeset: in a partial clone that is hundreds of downloads",
};

const actionsDir = fileURLToPath(new URL("../actions/", dir));
const checkouts = checkingOut.flatMap(([file, { jobs }]) =>
  Object.entries(jobs).flatMap(([job, { steps = [] }]) =>
    steps.flatMap((step, at) =>
      step.uses?.startsWith("actions/checkout@")
        ? [{ where: `${file} ${job}`, step, next: steps[at + 1] }]
        : [],
    ),
  ),
);

/** Why this checkout is refused, or null. */
function refusal({ step, next }) {
  for (const [key, value] of Object.entries(FIRST_STEP))
    if (step.with?.[key] !== value) return `needs \`${key}: ${value}\``;
  if (next?.uses !== ACTION) return `needs \`uses: ${ACTION}\` right after it`;
  for (const key of ["if", "continue-on-error"])
    if (next[key] !== step[key])
      return `needs the same \`${key}\` in both steps`;
  return null;
}

/** The refused checkouts; an exempt job may hold one plain checkout, not more. */
function refusals(list, exempt) {
  const used = new Set();
  return list.flatMap((c) => {
    const why = refusal(c);
    if (!why) return [];
    if (exempt[c.where] && !used.has(c.where)) {
      used.add(c.where);
      return [];
    }
    return [[c.where, why]];
  });
}

test("5161: every checkout leaves the PR screenshots out", () => {
  assert.deepEqual(refusals(checkouts, WHOLE_TREE), []);
  const known = new Set(checkouts.map(({ where }) => where));
  for (const [where, reason] of Object.entries(WHOLE_TREE)) {
    assert.ok(known.has(where), `stale exception: ${where}`);
    assert.ok(reason.trim(), `${where}: an exception needs its reason`);
  }
});

test("5161: a plain checkout, and one without the second step, are refused", () => {
  const step = { uses: "actions/checkout@x", with: { ...FIRST_STEP } };
  const next = { uses: ACTION };
  assert.equal(refusal({ step, next }), null);
  assert.match(refusal({ step: { uses: step.uses }, next }), /filter/);
  assert.match(refusal({ step, next: { run: "pnpm install" } }), /right after/);
  assert.match(refusal({ step, next: undefined }), /right after/);
  assert.match(
    refusal({ step: { ...step, "continue-on-error": true }, next }),
    /continue-on-error/,
  );
});

/** Every `actions/checkout` of a local action: it would escape the list above. */
const inAction = (action) =>
  (action.runs?.steps ?? []).filter((s) =>
    s.uses?.startsWith("actions/checkout@"),
  );

test("5161: no local action checks the code out", () => {
  const files = readdirSync(actionsDir, { recursive: true }).filter((f) =>
    /action\.ya?ml$/.test(f),
  );
  assert.ok(files.length >= 2);
  for (const file of files)
    assert.deepEqual(
      inAction(parse(readFileSync(path.join(actionsDir, file), "utf8"))),
      [],
      `${file}: a plain checkout`,
    );
  const plain = { uses: "actions/checkout@x" };
  assert.deepEqual(inAction({ runs: { steps: [plain] } }), [plain]);
});

test("5161: an exempt job has its one plain checkout, not a second", () => {
  const plain = { where: "a.yml x", step: { uses: "actions/checkout@x" } };
  const exempt = { "a.yml x": "why" };
  assert.deepEqual(refusals([plain], exempt), []);
  assert.equal(refusals([plain, plain], exempt).length, 1);
});

test("5161: a job that takes an older commit hands it to the action, not to the first step", () => {
  // The workflow of a pull request comes from the merge commit; the head of an older
  // branch may not hold the action.
  for (const { where, step, next } of checkouts) {
    if (!/^(runtime-images|public-feed-entry)\.yml /.test(where)) continue;
    assert.equal(step.with.ref, undefined, where);
    assert.ok(next.with.ref, where);
  }
});

test("5161: every file of the local actions is inside the filtered fetch", () => {
  for (const file of readdirSync(actionsDir, { recursive: true })) {
    const { size } = statSync(path.join(actionsDir, file));
    assert.ok(size < 16 * 1024, `${file}: ${size} bytes`);
  }
});

/**
 * Both steps against a stand-in server: `git` runs for real, `sleep` does not wait, and
 * `git-upload-pack` drops the connection for the first `drops` downloads after the
 * first step.
 */
function checkOut({ drops = 0, older = false, depth = ["--depth=1"] } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "checkout-tree-"));
  const env = {
    PATH: `${root}/bin${path.delimiter}${process.env.PATH}`,
    HOME: root,
    GIT_CONFIG_NOSYSTEM: "1",
    GITHUB_SERVER_URL: "https://github.com",
    TOKEN: "stand-in",
    REF: "",
  };
  const git = (cwd, ...args) =>
    execFileSync("git", args, {
      cwd,
      env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  const origin = path.join(root, "origin");
  const work = path.join(root, "work");
  const write = (file, text) => {
    mkdirSync(path.dirname(path.join(origin, file)), { recursive: true });
    writeFileSync(path.join(origin, file), text);
  };
  const commit = (message) => {
    git(origin, "add", "-A");
    git(
      origin,
      "-c",
      "user.name=t",
      "-c",
      "user.email=t@t",
      "commit",
      "-qm",
      message,
    );
    return git(origin, "rev-parse", "HEAD");
  };
  mkdirSync(path.join(root, "bin"));
  mkdirSync(origin);
  mkdirSync(work);
  git(origin, "init", "-q", "-b", "main");
  git(origin, "config", "uploadpack.allowFilter", "true");
  git(origin, "config", "uploadpack.allowAnySHA1InWant", "true");
  const big = (text) => text.repeat(20_000);
  write("package.json", "{}");
  write(".github/ui-evidence/6/README.md", "an older PR");
  write("src/big.txt", big("old"));
  write("src/gone.txt", big("gone"));
  write(".github/ui-evidence/7/after.png", big("shot"));
  const before = commit("a commit without the action");
  write(".github/actions/checkout-tree/action.yml", "name: stand-in");
  write("src/big.txt", big("new"));
  rmSync(path.join(origin, "src/gone.txt"));
  write(".github/ui-evidence/7/README.md", "[after](./after.png)");
  write(".github/ui-evidence/7/new.png", big("newshot"));
  const head = commit("the workflow's commit");

  const script = (name, text) => {
    writeFileSync(path.join(root, name), `#!/usr/bin/env bash\n${text}\n`);
    chmodSync(path.join(root, name), 0o755);
  };
  script("bin/sleep", `echo "$1" >> "${root}/sleeps"`);
  script(
    "upload-pack",
    `echo x >> "${root}/downloads"\n[ "$(wc -l < "${root}/downloads")" -gt ${drops} ] || exit 1\nexec git-upload-pack "$@"`,
  );

  // What actions/checkout v7.0.1 runs with FIRST_STEP.
  git(work, "init", "-q");
  git(work, "remote", "add", "origin", `file://${origin}`);
  git(
    work,
    "fetch",
    "-q",
    "--no-tags",
    `--filter=${FIRST_STEP.filter}`,
    ...depth,
    "origin",
    `+${head}:refs/remotes/pull/1/merge`,
  );
  git(work, "config", "core.sparseCheckout", "true");
  writeFileSync(
    path.join(work, ".git/info/sparse-checkout"),
    `\n${FIRST_STEP["sparse-checkout"]}\n`,
  );
  // No download may happen here: actions/checkout would not repeat it.
  git(work, "config", "remote.origin.uploadpack", "false");
  git(work, "checkout", "-q", "--force", "refs/remotes/pull/1/merge");
  assert.deepEqual(readdirSync(work).sort(), [".git", ".github"]);
  git(
    work,
    "config",
    "remote.origin.uploadpack",
    path.join(root, "upload-pack"),
  );

  const [step] = parse(
    readFileSync(path.join(actionsDir, "checkout-tree/action.yml"), "utf8"),
  ).runs.steps;
  const r = spawnSync(
    "bash",
    ["--noprofile", "--norc", "-eo", "pipefail", "-c", step.run],
    {
      cwd: work,
      encoding: "utf8",
      env: { ...env, REF: older ? before : "" },
    },
  );
  const lines = (file) =>
    existsSync(path.join(root, file))
      ? readFileSync(path.join(root, file), "utf8").trim().split("\n").length
      : 0;
  return {
    status: r.status,
    out: r.stdout + r.stderr,
    downloads: lines("downloads"),
    sleeps: lines("sleeps"),
    head,
    before,
    git: (...args) => git(work, ...args),
    /** Runs a workflow step in the checkout; returns its GITHUB_OUTPUT. */
    run: (text, extra) => {
      const output = path.join(root, "output");
      writeFileSync(output, "");
      execFileSync("bash", ["-e", "-c", text], {
        cwd: work,
        env: {
          ...env,
          ...extra,
          GITHUB_OUTPUT: output,
          GITHUB_STEP_SUMMARY: "/dev/null",
        },
        stdio: ["ignore", "pipe", "pipe"],
      });
      return readFileSync(output, "utf8");
    },
    has: (file) => existsSync(path.join(work, file)),
    read: (file) => readFileSync(path.join(work, file), "utf8"),
    dispose: () => rmSync(root, { recursive: true, force: true }),
  };
}

const SHOT = ".github/ui-evidence/7/after.png";

test("5161: the job gets every file but the screenshots, which stay in the commit", (t) => {
  const r = checkOut();
  t.after(r.dispose);
  assert.equal(r.status, 0, r.out);
  assert.equal(r.downloads, 1, "one download for all the missing files");
  assert.ok(r.read("src/big.txt").startsWith("new"));
  assert.ok(r.has("package.json"));
  assert.ok(!r.has(".github/ui-evidence"));
  assert.equal(r.git("rev-parse", "HEAD"), r.head);
  assert.equal(r.git("status", "--porcelain"), "");
  assert.equal(r.git("ls-files", SHOT), SHOT);
  // A job that commits (changesets) must not remove them.
  r.git("add", "-A");
  assert.equal(r.git("diff", "--cached", "--name-only"), "");
  assert.ok(r.git("show", `HEAD:${SHOT}`).startsWith("shot"));
});

test("5161: a failed download is tried again; the third failure ends the job", (t) => {
  const twice = checkOut({ drops: 2 });
  t.after(twice.dispose);
  assert.equal(twice.status, 0, twice.out);
  assert.match(
    twice.out,
    /download attempt 1 of 3 failed[\s\S]*attempt 2 of 3 failed/,
  );
  assert.equal(twice.sleeps, 2);
  assert.ok(twice.read("src/big.txt").startsWith("new"));
  assert.equal(twice.git("status", "--porcelain"), "");

  const dead = checkOut({ drops: 99 });
  t.after(dead.dispose);
  assert.equal(dead.status, 1);
  assert.match(dead.out, /::error::the code was not downloaded/);
  assert.equal(dead.downloads, 3, "three attempts, not one per file");
});

test("5161: another commit is checked out, one without the action included, with the same repeat", (t) => {
  const r = checkOut({ older: true, drops: 1 });
  t.after(r.dispose);
  assert.equal(r.status, 0, r.out);
  assert.equal(r.git("rev-parse", "HEAD"), r.before);
  assert.ok(r.read("src/big.txt").startsWith("old"));
  assert.ok(r.has("src/gone.txt"));
  assert.ok(!r.has(".github/ui-evidence"));
  assert.ok(!r.has(".github/actions"));
  assert.equal(r.git("status", "--porcelain"), "");
});

test("5161: the link check gets the evidence text a PR changed, with the captures of its folder", (t) => {
  const r = checkOut({ depth: [] });
  t.after(r.dispose);
  r.git("update-ref", "refs/remotes/origin/main", r.before);
  const { run } = parse(readFileSync(new URL("ci.yml", dir), "utf8")).jobs[
    "guards-block"
  ].steps.find(({ id }) => id === "md-changed");
  const out = r.run(run, { BASE_REF: "main" });
  assert.match(out, /^files=.*\.github\/ui-evidence\/7\/README\.md/m);
  assert.ok(r.has(".github/ui-evidence/7/README.md"));
  assert.ok(r.has(SHOT));
  assert.ok(!r.has(".github/ui-evidence/6"), "no other PR's evidence");
});

/**
 * In a partial clone a comparison that looks for renames downloads every added and
 * deleted file of the range, the screenshots included.
 */
const repo = fileURLToPath(new URL("../../", import.meta.url));
const step = (job, id) =>
  parse(readFileSync(new URL("ci.yml", dir), "utf8")).jobs[job].steps.find(
    (s) => s.id === id,
  ).run;
const tsx = (file) =>
  `"${repo}node_modules/.bin/tsx" "${repo}tools/lint/${file}"`;
const READERS = {
  "ci.yml changes: classify": step("changes", "classify"),
  "discipline-changes": `node "${repo}tools/ci/discipline-changes.mjs"`,
  "scenario-changes": `node "${repo}tools/ci/scenario-changes.mjs"`,
  "spec-deletion": tsx("spec-deletion-lint.ts"),
  "catalog-deletion": tsx("catalog-deletion-lint.ts"),
  "scenario-coverage (lib/diff.ts)": tsx("scenario-coverage-lint.ts"),
};
for (const [name, command] of Object.entries(READERS))
  test(`5161: ${name} compares the PR with its base and downloads no screenshot`, (t) => {
    const r = checkOut({ depth: [] });
    t.after(r.dispose);
    r.run(command, {
      EVENT_NAME: "pull_request",
      GITHUB_EVENT_NAME: "pull_request",
      PR_NUMBER: "1",
      PR_BODY: "",
      BASE_SHA: r.before,
      HEAD_SHA: r.head,
      LINT_DIFF_BASE: r.before,
      LINT_FIXTURE_ROOT: r.git("rev-parse", "--show-toplevel"),
    });
    const missing = r.git("rev-list", "--objects", "--missing=print", "HEAD");
    const shot = r.git("rev-parse", "HEAD:.github/ui-evidence/7/new.png");
    assert.ok(
      missing.split("\n").includes(`?${shot}`),
      "the screenshot was downloaded",
    );
  });
