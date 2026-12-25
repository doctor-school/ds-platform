# `@ds/lint-guard-tests` — exit-code harness for the AI-discipline lint guards

Each spec spawns the **real** `tools/lint/*.ts` guard as a subprocess (via
`pnpm exec tsx`) and asserts its exit code (`0` pass / `1` fail) plus a stable
substring of the message. No mock of the guard — the production code path runs.
Runs in CI inside the `unit` job (`turbo run test`); instruction-only edits select
this suite in `core`, and `pnpm test:tools` through `tools/ci/discipline-changes.mjs`,
without selecting product builds or browser jobs. Ordinary prose stays cheap.

Guard rollout severity is shared by local preflight and both CI workflows in
`tools/lint/guard-policy.mjs`: finding exit 1 is WARN for the recorded WARN set;
other guards and execution errors fail. Parity tests reject a divergent CI roster.
Stage-B fixture `artifact-<comment-or-review-id>.json` supplies exact URL-backed
owner quote/report bodies. The live merge path rereads Stage-B after CI finishes;
relay provenance identifies a session/message and does not authenticate identity.

Harness entry points live in [`run-guard.ts`](./run-guard.ts): `runGuard`,
`caseDir`, `ghDir`.

## Test seams

A guard can only be driven deterministically if its inputs are injectable. The
guards expose four seams, each inert in production (the env var is unset, so the
guard resolves real paths / spawns real `gh` exactly as before):

| Seam env var          | Replaces                                   | Used by                                                                                                                                                                                                                                                                                                       |
| --------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `LINT_FIXTURE_ROOT`   | the repo root the guard scans (FS)         | interaction-states, form-error, form-rhythm, ears-naming, ears-test, no-stub, no-hardcoded-path, asset-format, spec-link, instruction-budget, events-drift, glossary-mdx, glossary-roundtrip, frontmatter-yaml, migration-index, external-anchor, db-drift, tsc-version, retained-data, assert-no-skipped-e2e |
| `LINT_GH_FIXTURE_DIR` | `gh pr/issue view` (canned JSON)           | registry-research, spec-link                                                                                                                                                                                                                                                                                  |
| `LINT_MEMORY_FILE`    | the derived `~/.claude/.../MEMORY.md` path | instruction-budget                                                                                                                                                                                                                                                                                            |
| _(args)_              | CLI flags (`runGuard(..., { extraArgs })`) | —                                                                                                                                                                                                                                                                                                             |

`LINT_FIXTURE_ROOT` is set to the case dir automatically by `runGuard`; the rest
are passed per case via `runGuard(guard, caseDir, { env })`.

## Fixture layout

```
fixtures/<guard>/<case>/                 ← LINT_FIXTURE_ROOT (FS-scan guards)
fixtures/<guard>/<case>/gh/              ← LINT_GH_FIXTURE_DIR  (ghDir helper)
   pr-view-<n>.json                      ←   gh pr view <n> --json …
   issue-view-<n>.json                   ←   gh issue view <n> --json …
fixtures/<guard>/<case>/memory/MEMORY.md ← LINT_MEMORY_FILE (instruction-budget)
```

Each guard's spec ships a **green** case and one **red case per failure branch**,
plus skip cases (non-PR event, no-UI-touch, no-feature-label) where the guard has
an early exit-0 path. Red cases isolate a single failing input (the others kept
valid) so the asserted message maps to one branch.

## Coverage

Covered here (FS / gh / memory seams): `interaction-states`, `form-error`,
`form-rhythm`, `ears-naming`, `ears-test`, `no-stub`, `no-hardcoded-path`,
`asset-format`, `registry-research`, `spec-link`, `instruction-budget`,
`module-readme`, `tdd-signal`, `spec-status`, `prior-decisions`, `events-drift`,
`glossary-mdx`, `glossary-roundtrip`, `frontmatter-yaml`, `migration-index`,
`external-anchor`, `db-drift`, `tsc-version`, `retained-data`,
`host-config-parity`.

`host-config-parity` (#2443) imports the two storefronts' real host configs and
the package product-difference manifests from `LINT_FIXTURE_ROOT` at their repo
paths, and reads each owning spec's «Differences between storefronts» table. Two
rules hold only for a product-difference field whose values DIFFER between the
hosts: its row must be present on the BASE branch (no PR approves a new
difference) AND on the HEAD tree, and the host values must match any literal the
HEAD row leads with (a value swap of an approved difference lands in one PR); equal
values need no row and ignore any row, so adding or removing a difference never
deadlocks. Its fixture cases stand the base read in with a `base/` dir via
`HOST_CONFIG_PARITY_BASE_DIR` (a case without one has no table on base) and hold
the head spec at its repo path in the case tree, which is how the «row only on
the head tree» and «row removed on head» RED cases are expressed without a git
history.

`assert-no-skipped-e2e` (#1595) is the odd one out: it lives at
`tools/ci/assert-no-skipped-e2e.ts`, not under `tools/lint`, and is spawned with
the relative guard path `../ci/assert-no-skipped-e2e.ts`. It reads the vitest
JSON report the `api-e2e` job now emits and fails the job when an IDP-gated e2e
suite skipped, when a required `IDP_*`/`DATABASE_URL` variable is missing, or
when no api e2e test executed at all. Its fixture cases ship both the report
(`vitest-api.json`) and the `apps/api/test/**` spec sources the guard reads to
decide whether a skip is explained by a service the tier does not provision.

`no-hardcoded-path` (#936) is an FS-scan guard over committed `tools/**/*.{mjs,ts}`
runtime code for machine-specific absolute path literals (drive-letter `C:/…`,
home `/home/<user>/…` · `/Users/<user>/…`, the repo-root literal) — the PR #933
`renderBrief()` leak class. The sanctioned pattern is deriving the root via
`git rev-parse --show-toplevel` (no literal, so it never matches); comments are
stripped before matching, and the guard-tests harness + `*.spec.ts` are out of
scope (they carry fake paths as test data). Ships a red case (a hardcoded
repo-root literal → exit 1) and two green cases (a git-derived root, a pure
non-path string literal).

`retained-data` (#1404, slice C of #1278) is an FS-scan guard for the retained-row
lifecycle: application-owned Postgres data is retained LOGICALLY (soft-delete /
status transition), so a NEW `onDelete: "cascade"` FK in `packages/db/src/schema/**`
or a NEW physical delete in `apps/api/src|scripts/**` (a Drizzle `db`/`tx.delete(`
— single-line or multi-line continuation — or a raw `DELETE FROM`/`TRUNCATE`/
`DROP TABLE`) is red. In-memory container deletes (`map.delete`) never match; test
teardown and `apps/api/drizzle/**` are a named allowlist; a line may carry
`// retained-data-ok: <reason>`. The baseline (`tools/lint/retained-data-baseline.json`,
read from the fixture root too) is SHRINK-ONLY — a per-file count, exact in both
directions, so a removed occurrence must update it in the same PR. Ships red cases
(new cascade, new physical delete, stale baseline) and green cases (baselined,
container delete, suppression).

`external-anchor` (#867) is an FS-scan guard over user-facing surfaces
(`apps/portal`, `apps/admin`, `packages/design-system/src`; tests/stories
excluded) enforcing that every EXTERNAL-DOCUMENT `<a>` carries `target="_blank"`
AND a `rel` containing `noreferrer`/`noopener` — the #864/#865 surface-parity
drift (the program-PDF affordance shipped without them on the public page while
the admin surface had them). External = a literal `http(s)://…` (or other
`scheme://`) href OR an expression whose trailing identifier ends in `Url`/`Uri`
(`href={programPdfUrl}`). EXEMPT: relative/root/hash literals, a Next `<Link>`,
a non-`*Url` route prop (`href={href}` — not guessed), and the non-browsing
schemes `mailto:`/`tel:`/`sms:`. A string/comment-aware pre-pass means a `<a>`
inside a string literal or a comment is never treated as a tag, and an
`href="https://…"` is not truncated at the `//`. **False-positive policy:** a
deliberate same-tab external anchor carries `// external-anchor-ok: <reason>`
(reason required) on a spanned line. Ships a red case (the pre-#865 `*Url` anchor
with neither attribute → exit 1) and three green cases (compliant multi-line +
literal-external anchors; in-app `<a>`/`<Link>`/relative/`mailto:` + a
string-literal anchor; a suppressed same-tab anchor).

`migration-index` (#799) is an FS-scan guard against the parallel-branch Drizzle
migration-index collision (two branches generate the same next `NNNN`; on merge
one sibling's journal entry / snapshot is dropped). In fixture mode the
origin/main base journal is read from `<case>/origin-main/_journal.json`
(fixture-only file — git is never spawned against a fixture tree); in
production it comes from `git show origin/main:apps/api/drizzle/meta/_journal.json`
with a shallow-checkout fetch fallback, and an unobtainable base is a SKIP,
never a false red.

`db-drift` (#1236) is the ADR-0006 §7 "DB drift" row: a schema edit shipped
without its generated migration types a column no database has — invisible to
typecheck/unit/e2e (all run against the same stale chain), visible only as a prod
runtime error. It runs as a BLOCK step of the `guards-block` batch. Two checks:
schema-coverage (every `packages/db/src/schema/*.ts` declaring a `pgTable(` must
appear in the hand-maintained `schema:` array of `packages/db/drizzle.config.ts`
— an unlisted new table is invisible to drizzle-kit, so its drift would pass the
diff green) and regenerate-and-assert-clean (`drizzle-kit generate` from CWD
`apps/api`, then a before/after porcelain set difference over `apps/api/drizzle`;
pre-existing local dirt is excluded so a developer mid-migration is never
false-red). Both subprocess boundaries are fixture-backed under
`LINT_FIXTURE_ROOT` — `<case>/generate.json` for the `generate` outcome,
`<case>/git-status/{before,after}.txt` for the porcelain — so all branches run
without git or drizzle-kit. Ships three green cases (in-sync; a non-table helper
file exempt from the config list; pre-existing dirt ignored), three reds
(unlisted table file, drift detected, `generate` killed by the timeout on its
interactive rename-vs-drop prompt — which must fail CLOSED), and the two SKIPs
(no config, no committed migration dir).

`frontmatter-yaml` (#597) is a FS-scan guard that parses every
`apps/docs/content/**/*.{md,mdx}` frontmatter block with **gray-matter**
(js-yaml under the hood — faithful for the malformed-frontmatter class
`docs-build` fails on) and fails with a `<file>:<line>` message on a
malformed block — the #596 class, where an unquoted `: ` inside a list entry
parses as a nested mapping and breaks the docs build. It runs in the
`pnpm pr:preflight` static family (on by default in PR-number mode since #633;
also via standalone `--static`) as the LOCAL pre-push mirror of the `docs-build`
CI job (no dedicated CI job of its own).

The last three grew real behaviour in #448 (they were exit-0 stubs, baseline
hard-red in the `ci` needs-list per #440). All three are FS-scan
(`LINT_FIXTURE_ROOT`): `events-drift` diffs `@OutboxEmit` call-sites against
`specs/**/events.md`; `glossary-roundtrip` diffs the glossary source id set
against the generated `packages/glossary/(src/)?ids.ts`; `glossary-mdx` resolves
`[[term-id]]` directives against the glossary source. Each ships a green case,
an empty/evaluated-emptiness case (events-drift, glossary-roundtrip) or scoping
cases (glossary-mdx cross-ref + code-span masking), the new-term opt-out
(glossary-mdx), and one red-per-branch. The glossary pair shares
[`lib/glossary.ts`](../lib/glossary.ts) (the canonical-id source reader).

The four #438 guards grew real behaviour then (they were exit-0 stubs). `module-readme`
is an FS-scan (`LINT_FIXTURE_ROOT`) with a `LINT_MODULE_README_ALLOW` env seam for
the grandfather-allowlist branch; `tdd-signal` / `spec-status` / `prior-decisions`
are PR-event-gated — their changed-file / label / status inputs come from the
`LINT_GH_FIXTURE_DIR` `gh pr view` seam, and their spec/tree reads from
`LINT_FIXTURE_ROOT`. Each ships green + one red-per-branch + skip cases.

The EARS pair is the bidirectional EARS↔test contract (#316): `ears-test`
(coverage + orphan; a pure WARN nudge, so its cases assert the stdout warning
text rather than an exit code) and `ears-naming` (format hygiene; exit-code
cases for a malformed `EARS-…` prefix).

**Also here (direct import, not a lint guard):**
`agent-bootstrap-concurrency.spec.ts` + `task-worktree.spec.ts` unit-cover the
parallel-session detector (#359): the pure `liveParallelSessions()` (mtime
window, self-exclusion, shared-main-tree breakdown), `isSharedMainTree()`,
`encodeProjectSlug()` and `compactWorktreeLine()` (#1700) of
[`tools/agent-bootstrap.ts`](../../agent-bootstrap.ts),
plus the slug/prefix/path derivation of
[`tools/dev/task-worktree.mjs`](../../dev/task-worktree.mjs) (`pnpm
task:worktree`). Same entry-point-guard discipline — the import fires no
`git`/`gh` subprocess.

`screenshot-path-guard.spec.ts` covers the #1169 PreToolUse hook
[`tools/hooks/screenshot-path-guard.mjs`](../../hooks/screenshot-path-guard.mjs).
Playwright MCP resolves a caller-supplied `filename` against its own cwd — the repo
root — and then accepts it only if it lands in the repo tree or in
`<cwd>/.playwright-mcp` (playwright-core 0.0.78 `checkFile`/`outputDir`). So the hook
blocks writes that land in a GUARDED TREE but OUTSIDE its git-ignored
`.playwright-mcp/` — the cwd, its worktree root when cwd is below it, and the shared
main tree (see `guardedRoots()` below). That is the class that left 18 stray PNGs
(5.8 MB) at the repo root by 2026-08-03, from 73 bare-filename calls in the session
transcripts.
Crucially it must NOT steer callers out of the tree — the server refuses that with
`File access denied` — so the refusal text points INTO `.playwright-mcp/`, and the
spec asserts the message does **not** name an out-of-tree scratch dir.

Two live-server facts shape the refusal text, both asserted by the spec: the target
name must be FLAT (`.playwright-mcp/<task>-<name>.png`) because a caller-supplied
filename is never mkdir'd — `workspaceFile()` only resolves + access-checks and
`_writeFile()` writes straight through, so a nested path is `ENOENT` unless the dir
already exists; only the omitted-filename branch (`outputFile()`) calls `mkdir`
recursive. And `guardedRoots()` protects the worktree root and the SHARED main tree as
well as cwd when the session runs at or below `<main>/.claude/worktrees/<N>`, so a
`../../../shot.png` escape out of the worktree is blocked rather than falling into
the allow branch.

Both halves are asserted: the pure seams by direct import (`isScreenshotTool` — any
MCP server id, so a re-install cannot disarm it; `browser_pdf_save` at predicate,
decision, and spawned-process levels; case-folding `normPath`/`isPathInside`;
`decideScreenshotBlock`; `blockMessage`) and the process contract by spawning the hook
with a real PreToolUse payload. The blocked cases include an ABSOLUTE in-tree path and
a `..` traversal that climbs back into the tree — shapes a naive "absolute is fine"
rule would let through; the allowed cases
(the output dir relative and absolute, an out-of-tree path, an omitted `filename`, an
unrelated tool) assert exit 0 with EMPTY stderr. The blocked cases assert exit 2, so
an inert hook cannot pass the protection by accident. Fail-open on unparseable stdin,
and a no-`cwd` payload falls back to the shape rule without rendering empty roots in
its refusal.

`worktree-teardown.spec.ts` unit-covers the pure helpers of
[`tools/dev/worktree-teardown.mjs`](../../dev/worktree-teardown.mjs) (`pnpm
worktree:teardown`): `resolveWorktreePath()` (#598 — a bare name resolves
against the primary tree's `.claude/worktrees/<name>`), the fail-loud
`classifyTeardownTarget()` (#603), the pre-purge sweep selectors (#616), and
the purge-failure holder escalation (#810 — `classifyHolders()` evidence
matching by cwd/exe-path/cmdline + descendant expansion, the
`DEV_TOOLING_IMAGES` kill allowlist vs FOREIGN holders, protected-PID
shielding). All process rows, `root`, and `exists` are injected so no `git`
subprocess, real filesystem, or live process table is touched.

**`endpoint-authz` is covered in `apps/api`, not here.** It boots Nest (needs
`@nestjs/*`, runs in the `api-e2e` job), so the Nest-boot strategy lives where
the dependency does:

- `apps/api/src/authz/authz.discovery.spec.ts` — `collectAuthzRows()` over a
  fixture Nest module: green (well-classified routes, no violation), red-missing
  (unclassified handler → violation), red-invalid (present-but-broken `@Authz`
  on the validity path).
- `apps/api/src/authz/authz.matrix.spec.ts` — the pure `validateRow()` /
  `renderMatrix()` / `assembleEndpoint()` logic (every §6.2 / §3.1 branch).

Together these assert the gate's scan + validity behaviour against a real boot;
the thin `endpoint-authz-lint.ts` CLI shell (argv / drift / `--generate`) is I/O
glue over that tested logic.

**No stub guards remain.** `events-drift` and the glossary pair (`glossary-mdx`,
`glossary-roundtrip`) grew real behaviour in #448 (they were exit-0 stubs) and are
covered above; `ears-test` grew its coverage + orphan behaviour in #316; and
`tdd-signal` / `spec-status` / `prior-decisions` / `module-readme` grew theirs in
#438. Every guard that runs now asserts at least one exit-code branch here.

`tsc-version` (#1258) is the one-compiler guard for the api's build. nest-cli's
`TypeScriptBinaryLoader` resolves `require.resolve("typescript", { paths: [cwd, ...] })`
cwd-FIRST, and `nest build` runs with cwd = `apps/api`, which pins `typescript`
itself — so the prod artifact was always emitted by the workspace compiler, and the
`typescript@5.9.3` vendored inside `@nestjs/cli` was installed but never loaded. The
guard models THAT resolution rather than nested-copy proximity: red on
`build-compiler-mismatch` (the compiler resolved cwd-first from `apps/api` differs
from the root's), `missing-build-pin` (`apps/api` declares no `typescript`, so its
build compiler would be inherited by accident — the real re-divergence vector, and
one a version comparison alone cannot see), or `pin-divergence` (a workspace manifest
on a different range). A merely-present vendored copy is reported as INFO and is
never a finding; the `green` fixture carries one deliberately. Fixture trees use
`node_modules__fixture/` rather than `node_modules/` — a real `node_modules/` inside
the repo is git-ignored and could never be committed as a fixture; the guard swaps
the directory name only under `LINT_FIXTURE_ROOT`. Cases: green (correct resolution

- a stale vendored copy), red-build-compiler, red-missing-build-pin,
  red-pin-divergence, skip-not-installed (nothing installed ⇒ SKIP, never a false red).
