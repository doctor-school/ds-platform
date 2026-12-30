// tools/ci/candidate-scope.test.mjs — whether a commit of `main` needs images and a stage
// run (#5178, release-cycle spec §10.12 item 3). `node --test` (pnpm test:tools).

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { ghVia } from "../deploy/lib/github-release-facts.mjs";
import {
  INERT,
  changedFiles,
  ciOf,
  decideScope,
  isInert,
  scopeOfFiles,
} from "./candidate-scope.mjs";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const SCRIPT = join(REPO, "tools/ci/candidate-scope.mjs");
const DOC = "apps/docs/content/adr/0001-x.md";
const sha = (n) => String(n).padStart(40, "0");

/** A linear main sha(1) … sha(head); `states` maps a number to its `stage-suite`. */
function fakeGh(states, { head = 50, fail } = {}) {
  const read = [];
  const gh = ghVia(async (_cmd, args) => {
    const path = args[1];
    if (fail?.(path)) throw new Error("HTTP 502");
    const status = path.match(/commits\/(\w+)\/status/);
    if (status) {
      read.push(Number(status[1]));
      return `${states[Number(status[1])] ?? ""}\n`;
    }
    const start = Number(path.match(/commits\?sha=(\d+)&/)[1]);
    assert.ok(start <= head);
    let out = "";
    for (let n = start; n > 0 && n > start - 100; n--)
      out += `${JSON.stringify({ sha: sha(n), parents: n > 1 ? [sha(n - 1)] : [] })}\n`;
    return out;
  });
  return { gh, read };
}
const decide = (states, files, over = {}) => {
  const ranges = [];
  return decideScope({
    repo: "o/r",
    sha: sha(50),
    gh: fakeGh(states, over).gh,
    readCi: async () => ({ state: "green", red: [], pending: [] }),
    diff: async (base, commit) => {
      ranges.push([Number(base), Number(commit)]);
      if (files instanceof Error) throw files;
      return files;
    },
    ...over,
  }).then((scope) => ({ ...scope, ranges }));
};

describe("candidate scope — the base", () => {
  it("is the newest green ancestor: red, cancelled, replaced and pending commits stay in the range", async () => {
    const scope = await decide(
      {
        49: "failure",
        48: "error",
        47: "pending",
        45: "success",
        40: "success",
      },
      [DOC],
    );
    assert.deepEqual(scope.ranges, [[45, 50]]);
    assert.equal(scope.needed, false);
    assert.match(scope.line, /^No images, no stage suite: none of the 1 files/);
  });

  it("a red candidate with a product change forces the full run of the docs commit after it", async () => {
    const scope = await decide({ 49: "failure", 48: "success" }, [
      DOC,
      "apps/api/src/main.ts",
    ]);
    assert.deepEqual(scope.ranges, [[48, 50]]);
    assert.equal(scope.needed, true);
    assert.match(scope.line, /apps\/api\/src\/main\.ts/);
  });

  it("is never the commit itself, whatever an earlier attempt left on it", async () => {
    const scope = await decide({ 50: "success", 44: "success" }, [DOC]);
    assert.deepEqual(scope.ranges, [[44, 50]]);
  });
});

describe("candidate scope — the CI of the base", () => {
  it("A has a green suite and a red CI, B repairs it in listed files only: B runs in full, and no older base is tried", async () => {
    const asked = [];
    const scope = await decide(
      { 49: "success", 40: "success" },
      ["tools/lint/ears-test-lint.ts", "tools/ci/affected-areas.test.mjs"],
      {
        readCi: async (base) => {
          asked.push(Number(base));
          return { state: Number(base) === 49 ? "red" : "green" };
        },
      },
    );
    assert.deepEqual(asked, [49]);
    assert.deepEqual(scope.ranges, [[49, 50]]);
    assert.equal(scope.needed, true);
  });

  // A release needs the stage suite and the CI of one commit. A commit that repairs the
  // CI of a candidate has to become the candidate itself, or the change waits unseen.
  for (const state of ["red", "pending", "empty", undefined])
    it(`${state}: the commit after it is a full run`, async () => {
      const asked = [];
      const scope = await decide({ 49: "failure", 48: "success" }, [DOC], {
        readCi: async (base) => {
          asked.push(Number(base));
          return { state, red: ["core=failure"], pending: [] };
        },
      });
      assert.deepEqual(asked, [48]);
      assert.equal(scope.needed, true);
      assert.match(scope.line, /^Full run: the CI of the candidate/);
    });

  it("unread: the full run", async () => {
    const scope = await decide({ 49: "success" }, [DOC], {
      readCi: async () => {
        throw new Error("HTTP 502");
      },
    });
    assert.equal(scope.needed, true);
  });

  it("is judged as the release judges it: a red `core` is red, the red of a workflow that is no CI is not", () => {
    const board = (rows) => () => ({
      checkRuns: rows.map(([name, conclusion], i) => ({
        name,
        status: "completed",
        conclusion,
        check_suite_id: i,
      })),
      workflowRuns: rows.map(([, conclusion, path], i) => ({
        id: i,
        name: path,
        path: `.github/workflows/${path}`,
        event: "push",
        status: "completed",
        conclusion,
        check_suite_id: i,
      })),
    });
    const candidate = "main-candidate.yml";
    const verdict = (rows) => ciOf("o/r", sha(1), board(rows)).state;
    assert.equal(verdict([["ci / core", "failure", candidate]]), "red");
    assert.equal(
      verdict([
        ["ci / core", "success", candidate],
        ["audit", "failure", "pnpm-audit.yml"],
      ]),
      "green",
    );
    assert.equal(verdict([]), "empty");
  });
});

describe("candidate scope — every doubt is the full run", () => {
  const cases = {
    "no green ancestor": [{}, [DOC]],
    "the history cannot be read": [
      { 49: "success" },
      [DOC],
      { fail: (p) => p.includes("commits?sha=") },
    ],
    "a status cannot be read": [
      { 48: "success" },
      [DOC],
      { fail: (p) => p.includes(`commits/${sha(49)}/status`) },
    ],
    "git fails": [{ 49: "success" }, new Error("fatal: bad object")],
    "an empty list": [{ 49: "success" }, []],
    "no list": [{ 49: "success" }, undefined],
    "not a full SHA": [{ 49: "success" }, [DOC], { sha: "main" }],
    "a hand re-run": [{ 49: "success" }, [DOC], { attempt: 2 }],
    "no answer in time": [
      { 49: "success" },
      [DOC],
      { diff: () => new Promise(() => {}), timeoutMs: 20 },
    ],
  };
  for (const [name, args] of Object.entries(cases))
    it(name, async () => {
      const scope = await decide(...args);
      assert.equal(scope.needed, true);
      assert.match(scope.line, /^Full run/);
    });

  it("as a program: no gh, no env or a bad SHA still ends green with needed=true and one summary line", () => {
    const dir = mkdtempSync(join(tmpdir(), "scope-"));
    try {
      for (const env of [
        {},
        { SHA: "x" },
        { SHA: sha(1), GITHUB_REPOSITORY: "o/r" },
      ]) {
        const out = join(dir, "out");
        const summary = join(dir, "summary");
        writeFileSync(out, "");
        writeFileSync(summary, "");
        const run = spawnSync(process.execPath, [SCRIPT], {
          cwd: dir,
          encoding: "utf8",
          env: {
            PATH: dir,
            GITHUB_OUTPUT: out,
            GITHUB_STEP_SUMMARY: summary,
            ...env,
          },
        });
        assert.equal(run.status, 0, run.stderr);
        assert.equal(readFileSync(out, "utf8"), "needed=true\n");
        assert.match(readFileSync(summary, "utf8"), /^Full run[^\n]*\n$/);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("candidate scope — the files of a range", () => {
  const dir = mkdtempSync(join(tmpdir(), "scope-git-"));
  after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync("git", args, {
      cwd: dir,
      encoding: "utf8",
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "t",
        GIT_AUTHOR_EMAIL: "t@example.com",
        GIT_COMMITTER_NAME: "t",
        GIT_COMMITTER_EMAIL: "t@example.com",
        GIT_CONFIG_GLOBAL: "/dev/null",
      },
    }).trim();
  const commit = (message) => {
    git("add", "-A");
    git("commit", "-qm", message);
    return git("rev-parse", "HEAD");
  };
  git("init", "-q");
  // Renames on, as a person's or a runner's config may have them.
  git("config", "diff.renames", "copies");
  execFileSync(
    "mkdir",
    ["-p", "apps/api/src", "apps/docs/content/adr", "infra"],
    { cwd: dir },
  );
  const body = "one line\n".repeat(50);
  writeFileSync(join(dir, "apps/api/src/notes.md"), body);
  writeFileSync(join(dir, "infra/gone.sh"), "x\n");
  const base = commit("base");

  it("a rename out of a production path shows both sides and forces the full run", async () => {
    git("mv", "apps/api/src/notes.md", DOC);
    const head = commit("rename");
    const files = await changedFiles(base, head, { cwd: dir });
    assert.deepEqual(files.sort(), ["apps/api/src/notes.md", DOC]);
    assert.equal(scopeOfFiles(files).needed, true);
  });

  it("a deleted file and an unusual name are in the list as they are", async () => {
    const from = git("rev-parse", "HEAD");
    git("rm", "-q", "infra/gone.sh");
    writeFileSync(join(dir, "имя\nx.md"), "x");
    const files = await changedFiles(from, commit("delete"), { cwd: dir });
    assert.deepEqual(files.sort(), ["infra/gone.sh", "имя\nx.md"]);
  });

  it("an unknown commit throws", async () => {
    await assert.rejects(changedFiles(base, sha(7), { cwd: dir }));
  });
});

describe("candidate scope — the allowlist", () => {
  const tracked = execFileSync("git", ["ls-files", "-z"], {
    cwd: REPO,
    encoding: "utf8",
    maxBuffer: 1 << 26,
  })
    .split("\0")
    .filter(Boolean);
  const read = (file) => readFileSync(join(REPO, file), "utf8");

  it("one file outside the list forces the full run and is named; the rest cannot hide it", () => {
    const scope = scopeOfFiles([DOC, "AGENTS.md", "brand-new/file.txt"]);
    assert.deepEqual(scope, { needed: true, forcing: ["brand-new/file.txt"] });
    assert.deepEqual(scopeOfFiles([DOC, "AGENTS.md"]), {
      needed: false,
      forcing: [],
    });
  });

  it("what reaches production or the suite is not in the list", () => {
    for (const path of [
      // The suite and the run itself.
      "packages/e2e/README.md",
      "packages/e2e/lib/hosts.ts",
      "tools/staging/README.md",
      "tools/staging/slot.mjs",
      "apps/portal/e2e/room.spec.ts",
      "apps/doctor/playwright.room.config.ts",
      "apps/docs/content/specs/features/004-event-page-listing/004-scenarios.feature",
      "apps/docs/content/specs/tech/2026-09-08-key-journey-tests.json",
      "apps/docs/content/specs/features/014-event-recordings/014-design.md",
      "design-source/doctor-feed.dc.html",
      "design-source/manifest.json",
      ".github/CODEOWNERS",
      ".github/actions/checkout-tree/action.yml",
      ".github/workflows/main-candidate.yml",
      ".github/workflows/runtime-images.yml",
      ".github/workflows/stage.yml",
      ".github/workflows/ci.yml",
      "tools/ci/candidate-scope.mjs",
      "tools/ci/affected-areas.mjs",
      "tools/scripts/image-readiness.mjs",
      "tools/lint/audit-coverage-lint.ts",
      "tools/team-chat/telegram-send.mjs",
      // Production, its releases and their boxes.
      "tools/deploy/README.md",
      "tools/deploy/prod.mjs",
      "tools/release/cut-release.mjs",
      "tools/ci/post-product-note.mjs",
      "tools/public-notes/release-post.mjs",
      ".github/release.yml",
      ".github/workflows/deploy-prod.yml",
      ".github/workflows/auto-deploy.yml",
      ".github/workflows/release-digest.yml",
      "infra/deploy/README.md",
      "infra/deploy/compose/api-prod/compose.yml",
      "infra/dev-stand/sms-aero-adapter/server.mjs",
      "infra/dev-stand/sms-sink/server.mjs",
      "infra/dev-stand/idp/provision.sh",
      "infra/dev-stand/postgres/init.sql",
      "infra/dev-stand/cerbos/config.yaml",
      // Every build.
      "package.json",
      "pnpm-lock.yaml",
      "turbo.json",
      ".dockerignore",
      ".gitattributes",
      ".gitignore",
      "tools/lint/guard-tests/package.json",
      "tools/gh/package.json",
      ".changeset/config.json",
      "packages/legal-content/documents/privacy-policy.md",
      "packages/glossary/src/ids.ts",
      "packages/db/README.md",
      "apps/portal/lib/x.test.ts",
      "apps/docs/package.json",
      // Nobody has looked at it.
      "docs/new.md",
      "tools/brand-new/x.mjs",
      "infra/dev-stand/brand-new.sh",
      ".github/workflows/brand-new.yml",
    ])
      assert.equal(isInert(path), false, path);
  });

  it("every entry gives its reason and names a real file", () => {
    for (const { why, paths, except = [] } of INERT) {
      assert.ok(why.length > 10);
      for (const entry of [...paths, ...except])
        assert.ok(
          tracked.some((f) =>
            entry instanceof RegExp ? entry.test(f) : f === entry,
          ),
          `${entry} matches no tracked file`,
        );
    }
  });

  // The proof behind the list, repeated on every change: what the image builds, the
  // releases, the boxes and the stage suite read, import or run, followed from file to
  // file. A path in their text that is an inert file is a finding. It cannot see a path
  // put together at run time from variables, or one that only a data file names.
  const TEST =
    /\.(?:test|spec|e2e-spec)\.[cm]?[jt]sx?$|(?:^|\/)(?:test|__tests__)\//;
  const TEXT =
    /\.(?:[cm]?[jt]sx?|json|ya?ml|sh|py|css|sql|conf|toml)$|Dockerfile|Caddyfile|\/bin\//;
  const isRoot = (f) =>
    !isInert(f) &&
    TEXT.test(f) &&
    (/^(?:packages|infra)\/|^tools\/(?:staging|deploy|release|public-notes)\/|^\.github\/actions\/|^turbo\.json$/.test(
      f,
    ) ||
      /^apps\/(?:api|portal|admin|doctor|login)\//.test(f) ||
      (/^\.github\/workflows\//.test(f) && f !== ".github/workflows/ci.yml")) &&
    (!TEST.test(f) || /\/e2e\/|^packages\/e2e\//.test(f)) &&
    // No package depends on it.
    !f.startsWith("packages/llm-utils/") &&
    // Unit tests of the suite's own library.
    !/^packages\/e2e\/.*\.test\.ts$/.test(f);
  /** A path in a text that names a document and reads nothing. */
  const MENTIONS = [
    // The two files that hold the lists.
    [/^tools\/ci\/(?:candidate-scope|affected-areas)\.mjs$/, /./],
    // The text of an Issue, the reason of a skipped test, a constant, a string.
    [/^tools\/staging\/unstable-issues\.mjs$/, /-contour-en\.md$/],
    [/^tools\/staging\/live-tiers\.mjs$/, /^DEBT\.md$/],
    [/^tools\/deploy\/ci-gate\.mjs$/, /^\.github\/workflows\//],
    [
      /^apps\/api\/src\/authz\/authz\.matrix\.ts$/,
      /^tools\/lint\/endpoint-authz-lint\.ts$/,
    ],
    [
      /^packages\/auth-flow\/src\/host-config\.ts$/,
      /^apps\/docs\/content\/specs\//,
    ],
    [
      /^packages\/storefront-shell\/src\/config\.ts$/,
      /^apps\/docs\/content\/specs\//,
    ],
    [
      /^packages\/e2e\/lib\/canvas-structure-allowlist\.json$/,
      /^apps\/docs\/content\/specs\//,
    ],
  ];
  const withoutComments = (text, from) =>
    text.replace(
      /\.[cm]?[jt]sx?$/.test(from)
        ? /^\s*(?:\/\/|\*|\/\*|\{\/\*).*$/gm
        : /^\s*(?:\/\/|\*|\/\*|--|#(?!!)).*$/gm,
      "",
    );
  const files = new Set(tracked);
  const scripts = JSON.parse(read("package.json")).scripts;
  function references(raw, from) {
    let text = withoutComments(raw, from);
    if (/^\.github\/workflows\//.test(from))
      for (const [, name] of text.matchAll(/\bpnpm (?:run )?([\w:-]+)/g))
        text += `\n${scripts[name] ?? ""}`;
    text += `\n${text.replace(/["'`]\s*,\s*["'`]/g, "/")}`;
    const found = new Set();
    const dir = posix.dirname(from);
    const pkg = from.match(/^(?:apps|packages)\/[^/]+/)?.[0] ?? dir;
    for (const [token] of text.matchAll(
      /[\w.@()[\]+-]+(?:\/[\w.@()[\]+-]+)*/g,
    )) {
      if (!/[./]/.test(token)) continue;
      for (const at of /^\.{1,2}\//.test(token)
        ? [
            posix.join(dir, token),
            posix.join(pkg, token),
            token.replace(/^(?:\.{1,2}\/)+/, ""),
          ]
        : [token, posix.join(dir, token)])
        for (const ext of ["", ".ts", ".mjs", "/index.ts"])
          if (files.has(at.replace(ext ? /\.js$/ : /$^/, "") + ext))
            found.add(at.replace(ext ? /\.js$/ : /$^/, "") + ext);
    }
    return found;
  }
  const known = new Map();
  /** `edited` adds a line to one file. */
  function usesOf(from, edited) {
    if (from === edited?.from)
      return references(`${read(from)}\n${edited.line}\n`, from);
    if (!known.has(from)) known.set(from, references(read(from), from));
    return known.get(from);
  }
  function inertUses(edited) {
    const seen = new Set(tracked.filter(isRoot));
    const findings = [];
    for (const from of seen) {
      for (const file of usesOf(from, edited)) {
        if (isInert(file)) {
          if (!MENTIONS.some(([f, t]) => f.test(from) && t.test(file)))
            findings.push(`${from} uses ${file}`);
        } else if (
          /^(?:tools|infra)\//.test(file) &&
          TEXT.test(file) &&
          !TEST.test(file)
        ) {
          seen.add(file);
        }
      }
    }
    return findings;
  }
  it("nothing an image build, a release, a box or the stage suite uses is in the list", () => {
    assert.deepEqual(inertUses(), []);
  });

  it("a new use of a listed file is found", () => {
    for (const [from, line, file] of [
      [
        "tools/deploy/prod.mjs",
        'import "../gh/run-wait.mjs";',
        "tools/gh/run-wait.mjs",
      ],
      [
        "tools/staging/slot.mjs",
        'join(ROOT, "tools", "dev", "run.mjs")',
        "tools/dev/run.mjs",
      ],
      ["apps/api/Dockerfile", "COPY AGENTS.md ./", "AGENTS.md"],
      [
        "infra/deploy/compose/stg-infra/compose.yml",
        "      - ../../../dev-stand/idp/Caddyfile:/etc/caddy/Caddyfile:ro",
        "infra/dev-stand/idp/Caddyfile",
      ],
      [
        ".github/workflows/deploy-prod.yml",
        "      - run: pnpm run:wait 1",
        "tools/gh/run-wait.mjs",
      ],
      // Through a file the deploy tooling imports.
      [
        "tools/ci/post-product-note.mjs",
        'import "../gh/run-wait.mjs";',
        "tools/gh/run-wait.mjs",
      ],
    ]) {
      const findings = inertUses({ from, line });
      assert.ok(
        findings.includes(`${from} uses ${file}`),
        `${from}: ${findings}`,
      );
    }
  });
});
