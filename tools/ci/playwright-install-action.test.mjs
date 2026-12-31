import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { parse } from "yaml";

import { PART_NAMES } from "../staging/suite-parts.mjs";

/**
 * `.github/actions/playwright-install` (#4765) — the one way a workflow installs
 * Playwright browsers with their system packages. `--with-deps` runs `apt-get update`
 * over every apt source of the runner image, so a 403 from packages.microsoft.com, which
 * Playwright needs nothing from, failed the job; the action removes that source first.
 */
const GITHUB = fileURLToPath(new URL("../../.github/", import.meta.url));
const WORKFLOWS = path.join(GITHUB, "workflows");
const ACTION = "./.github/actions/playwright-install";

const jobs = readdirSync(WORKFLOWS)
  .filter((file) => /\.ya?ml$/.test(file))
  .flatMap((file) =>
    Object.entries(
      parse(readFileSync(path.join(WORKFLOWS, file), "utf8")).jobs ?? {},
    ).map(([name, job]) => ({
      where: `${file} ${name}`,
      steps: job.steps ?? [],
    })),
  );

const readAction = () =>
  parse(
    readFileSync(
      path.join(GITHUB, "actions/playwright-install/action.yml"),
      "utf8",
    ),
  );

describe("4765: workflows install Playwright browsers through the shared action", () => {
  it("no workflow step installs Playwright system packages directly", () => {
    for (const { where, steps } of jobs) {
      for (const step of steps) {
        const run = String(step.run ?? "").replace(/\\\r?\n/g, " ");
        assert.doesNotMatch(
          run,
          /playwright\s+(?:install-deps|install\b[^\n]*--with-deps)/,
          `${where}: use ${ACTION}`,
        );
      }
    }
  });

  it("every call runs after the checkout and the dependency install, with its package and browsers", () => {
    const calls = [];
    for (const { where, steps } of jobs) {
      steps.forEach((step, at) => {
        if (step.uses !== ACTION) return;
        const before = steps.slice(0, at);
        assert.ok(
          before.some((s) => String(s.uses).startsWith("actions/checkout@")),
          `${where}: a local action needs the checkout first`,
        );
        assert.ok(
          before.some((s) => String(s.run).includes("pnpm install")),
          `${where}: the Playwright CLI comes from pnpm install`,
        );
        calls.push(`${where}: ${step.with.package} ${step.with.browsers}`);
      });
    }
    assert.deepEqual(calls.sort(), [
      "ci.yml admin-e2e: @ds/admin chromium",
      "ci.yml playwright-axe-doctor: @ds/doctor chromium",
      "ci.yml playwright-axe-login: @ds/login chromium",
      "ci.yml playwright-axe-portal: @ds/portal chromium",
      "ci.yml playwright-axe: @ds/showcase chromium",
      "material-pages.yml material-pages: @ds/e2e chromium",
      "public-feed-entry.yml public-feed-entry: @ds/e2e chromium",
      ...PART_NAMES.flatMap((part) => [
        `stage.yml slot-suite-${part}: @ds/e2e chromium chrome`,
        `stage.yml slot-suite-${part}-again: @ds/e2e chromium chrome`,
        `stage.yml slot-suite-${part}-third: @ds/e2e chromium chrome`,
        `stage.yml suite-${part}: @ds/e2e chromium chrome`,
        `stage.yml suite-${part}-again: @ds/e2e chromium chrome`,
        `stage.yml suite-${part}-third: @ds/e2e chromium chrome`,
      ]),
    ].sort());
  });
});

/**
 * Runs the action's steps in order, as the runner does, over a scratch
 * `sources.list.d`; `sudo` and `pnpm` are shell functions, the latter records its call.
 */
function runAction({ sources, browsers = "chromium", installExit = 0 }) {
  const root = mkdtempSync(path.join(tmpdir(), "playwright-install-"));
  try {
    const dir = path.join(root, "sources.list.d");
    mkdirSync(dir);
    for (const [name, text] of Object.entries(sources))
      writeFileSync(path.join(dir, name), text);
    const stubs = [
      'sudo() { "$@"; }',
      `pnpm() { echo "pnpm $*"; return ${installExit}; }`,
    ].join("\n");
    let stdout = "";
    let status = 0;
    for (const step of readAction().runs.steps) {
      const script = step.run.replaceAll(
        "/etc/apt/sources.list.d",
        "sources.list.d",
      );
      const r = spawnSync(
        "bash",
        [
          "--noprofile",
          "--norc",
          "-e",
          "-o",
          "pipefail",
          "-c",
          `${stubs}\n${script}`,
        ],
        {
          cwd: root,
          encoding: "utf8",
          env: { ...process.env, PACKAGE: "@ds/e2e", BROWSERS: browsers },
        },
      );
      stdout += r.stdout;
      status = r.status;
      if (status !== 0) break;
    }
    return { status, stdout, left: readdirSync(dir).sort() };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const UBUNTU = "Types: deb\nURIs: mirror+file:/etc/apt/apt-mirrors.txt\n";
const GOOGLE = "deb https://dl.google.com/linux/chrome/deb/ stable main\n";

describe("4765: the playwright-install action", () => {
  it("takes its inputs through env and has no retry or ignored failure", () => {
    const { inputs, runs } = readAction();
    assert.equal(inputs.package.required, true);
    assert.equal(inputs.browsers.required, true);
    assert.equal(runs.using, "composite");
    for (const step of runs.steps) {
      assert.equal(step.shell, "bash");
      assert.equal(step["continue-on-error"], undefined);
      assert.doesNotMatch(step.run, /\$\{\{|\|\||\bretry\b/);
    }
    assert.deepEqual(runs.steps.at(-1).env, {
      PACKAGE: "${{ inputs.package }}",
      BROWSERS: "${{ inputs.browsers }}",
    });
  });

  it("removes the Microsoft source in either apt format, keeps the others, then installs", () => {
    const r = runAction({
      browsers: "chromium chrome",
      sources: {
        "microsoft-prod.list":
          "deb [arch=amd64] https://packages.microsoft.com/ubuntu/24.04/prod noble main\n",
        "microsoft-prod.sources":
          "Types: deb\nURIs: https://packages.microsoft.com/ubuntu/24.04/prod\n",
        "google-chrome.list": GOOGLE,
        "ubuntu.sources": UBUNTU,
      },
    });
    assert.equal(r.status, 0);
    assert.deepEqual(r.left, ["google-chrome.list", "ubuntu.sources"]);
    assert.match(
      r.stdout,
      /^pnpm --filter @ds\/e2e exec playwright install --with-deps chromium chrome$/m,
    );
  });

  it("installs on an image that carries no Microsoft source", () => {
    const r = runAction({ sources: { "ubuntu.sources": UBUNTU } });
    assert.equal(r.status, 0);
    assert.deepEqual(r.left, ["ubuntu.sources"]);
    assert.match(r.stdout, /--with-deps chromium$/m);
  });

  it("fails when the install fails", () => {
    const r = runAction({
      sources: { "ubuntu.sources": UBUNTU },
      installExit: 100,
    });
    assert.equal(r.status, 100);
  });
});
