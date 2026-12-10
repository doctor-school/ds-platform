#!/usr/bin/env tsx
/**
 * canvas-provenance — BLOCK guard (Issue #2389, ADR-0007 §2.6, ADR-0013).
 *
 * Every vendored canvas `design-source/**\/*.dc.html` (archive
 * included) must carry an entry in `design-source/manifest.json` whose sha256
 * equals the file bytes, and every entry must name a file that exists. The one
 * writer of that manifest is `pnpm design:vendor` (tools/design/vendor-canvas.mjs),
 * run on the bytes of an `Artifact read` of the Design board's
 * `project/<file>`; this guard is its `--check`.
 *
 * The same verdict carries the #2221 control-state checks on every non-archive
 * canvas (tools/design/canvas-states.mjs): no untagged `<a>`/`<button>`, no
 * off-token `style-hover`/`style-focus` (both over the shrink-only legacy
 * baseline `design-source/states-baseline.json`), a ds-states block equal
 * to the tokens.css-generated text, and no designer control (#4468). Every failure names `file:line` or file.
 *
 * Honest limit: the guard proves «manifest and bytes agree and the vendoring
 * was an explicit recorded act»; it cannot prove the bytes came from the
 * Design board without network. What makes a code-side canvas edit impossible to
 * merge inside a UI PR is ui-parity's co-edit BLOCK (a canvas and render-capable
 * UI never share a PR) together with its base-ref canvas read.
 *
 * Static tree scan — no PR context; runs in `pnpm pr:preflight --static`, in
 * PR-number preflight, and as a plain step of the CI `guards-block` job.
 * Seam: `LINT_FIXTURE_ROOT` points the scan at a fixture tree.
 */
import {
  MANIFEST_REL,
  checkCanvases,
  listCanvases,
  repoRoot,
} from "../design/vendor-canvas.mjs";

const TAG = "[canvas-provenance]";
const root = repoRoot();
const verdict = checkCanvases(root);
if (!verdict.ok) {
  for (const problem of verdict.problems)
    process.stderr.write(`${TAG} ${problem}\n`);
  process.stderr.write(
    `${TAG} canvas changes happen on the Design board (https://claude.ai/artifact/ES95BBrwtBLCDtEZAB3YES) → \`Artifact read\` of project/<file> → \`pnpm design:vendor\` in a design-source-only vendoring PR (AGENTS.md §6, #2389).\n`,
  );
  process.exit(1);
}
process.stdout.write(
  `${TAG} ${listCanvases(root).length} vendored canvases match ${MANIFEST_REL}\n`,
);
