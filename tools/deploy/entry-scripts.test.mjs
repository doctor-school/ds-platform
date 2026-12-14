// tools/deploy/entry-scripts.test.mjs — every entry script runs its main() when it is
// invoked through a symlinked tree (#4723).
//
// On ds-api-prod the tree is `/usr/local/lib/ds-platform/tree` → `trees/<sha>`. Node
// resolves a main module's `import.meta.url` through that link and leaves
// `process.argv[1]` as given, so a guard that compares the two skips main() and exits 0
// in silence (#4721). `lib/is-main.mjs` is the one check that resolves both.
//
// Every run below is harmless: a preload refuses each socket and child process, the
// environment is stripped, the cwd is a temp dir, and the arguments are ones the script
// refuses by itself where it has any to refuse.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";

const REPO = join(import.meta.dirname, "../..");
const HELPER = "lib/is-main.mjs";

/** Entry script → what its main() says when run with `args` and `env` (none by default). */
const ENTRIES = {
  "auto-deploy.mjs": { says: /::error::auto-deploy: / },
  "auto-rollback.mjs": { says: /::error::auto-rollback: / },
  "data-secret.mjs": { says: /usage: pnpm prod:data-secret/ },
  "deploy-probe.mjs": { says: /health=UNREACHABLE/ },
  "deployment-record.mjs": { says: /not run standalone/ },
  "live-broadcast-check.mjs": { says: /UNKNOWN \(probe failed/ },
  "pg18-rehearsal.mjs": {
    args: ["!", "r1"],
    says: /usage: .*pg18-rehearsal\.mjs/,
  },
  "postgres-artifact-check.mjs": { says: /Required --ref/ },
  "postgres-artifact-prepare.mjs": { says: /exactly one of --host/ },
  "postgres-artifact-release.mjs": { says: /usage: postgres-artifact-release/ },
  "prod.mjs": {
    args: ["--local", "--rollback", "not-a-sha", "--images-file", "-"],
    says: /full 40-hex/,
  },
  "prod-read.mjs": { says: /usage: prod-read\.mjs/ },
  "recovery-custody.mjs": { says: /usage: recovery-custody\.mjs/ },
  "registry-retention.mjs": { says: /REGISTRY_TOKEN is not set/ },
  "release-lane.mjs": {
    env: { GITHUB_REPOSITORY: "o/r" },
    says: /release:lane: blocked/,
  },
  "release-notes.mjs": { says: /--new-sha must be a git SHA/ },
  "release-runner.mjs": { says: /::error::release-runner: / },
  "smoke-prod.mjs": { says: /prod smoke — api=/ },
};

const modules = ["", "lib"].flatMap((dir) =>
  readdirSync(join(import.meta.dirname, dir))
    .filter((f) => f.endsWith(".mjs") && !f.endsWith(".test.mjs"))
    .map((f) => (dir ? `${dir}/${f}` : f)),
);

const PRELOAD = `
import { createRequire, syncBuiltinESMExports } from "node:module";
const require = createRequire(import.meta.url);
const blocked = () => new Error("blocked: no network or child process in this test");
const childProcess = require("node:child_process");
for (const f of ["exec", "execFile", "execFileSync", "execSync", "fork", "spawn", "spawnSync"])
  childProcess[f] = () => { throw blocked(); };
require("node:net").Socket.prototype.connect = function () {
  process.nextTick(() => this.destroy(blocked()));
  return this;
};
syncBuiltinESMExports();
`;

let base;
let preload;
before(() => {
  base = mkdtempSync(join(tmpdir(), "ds-entry-scripts-"));
  symlinkSync(REPO, join(base, "tree"), "junction");
  mkdirSync(join(base, "cwd"));
  preload = join(base, "block-io.mjs");
  writeFileSync(preload, PRELOAD);
});
after(() => rmSync(base, { recursive: true, force: true }));

/** Run the tools/deploy module of the tree at `root`; resolves { status, output }. */
function runFrom(root, script, { args = [], env = {} } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [
        "--import",
        pathToFileURL(preload).href,
        join(root, "tools/deploy", script),
        ...args,
      ],
      {
        cwd: join(base, "cwd"),
        env: {
          PATH: "",
          HOME: base,
          USERPROFILE: base,
          ...(process.env.SystemRoot && { SystemRoot: process.env.SystemRoot }),
          ...env,
        },
        stdio: ["ignore", "pipe", "pipe"],
        timeout: 60_000,
      },
    );
    let output = "";
    child.stdout.on("data", (d) => (output += d));
    child.stderr.on("data", (d) => (output += d));
    child.on("error", reject);
    child.on("close", (status) => resolve({ status, output }));
  });
}

test(
  "4723: every entry script runs main() through a symlinked tree",
  { concurrency: availableParallelism() },
  async (t) => {
    await Promise.all(
      Object.entries(ENTRIES).map(([script, { says, ...run }]) =>
        t.test(script, async () => {
          const { status, output } = await runFrom(
            join(base, "tree"),
            script,
            run,
          );
          assert.notEqual(
            output.trim(),
            "",
            `main() never ran: a silent exit ${status}`,
          );
          assert.match(output, says);
        }),
      ),
    );
  },
);

// Run by its real path, where every spelling of a main check passes: an entry script
// nobody listed speaks here.
test(
  "4723: a module outside the table is a library — it does nothing when executed",
  { concurrency: availableParallelism() },
  async (t) => {
    await Promise.all(
      modules
        .filter((m) => !Object.hasOwn(ENTRIES, m))
        .map((m) =>
          t.test(m, async () => {
            assert.deepEqual(
              await runFrom(REPO, m),
              { status: 0, output: "" },
              `${m} runs something: add it to ENTRIES`,
            );
          }),
        ),
    );
  },
);

test("4723: lib/is-main.mjs is the only main-module check in tools/deploy", () => {
  assert.deepEqual(
    modules.filter(
      (m) =>
        m !== HELPER &&
        /argv\s*(\[\s*1\s*\]|\.at\(\s*1\s*\))|import\.meta\.main|require\.main/.test(
          readFileSync(join(import.meta.dirname, m), "utf8"),
        ),
    ),
    [],
    `a hand-rolled main check: use isMain(import.meta.url) from ${HELPER}`,
  );
});
