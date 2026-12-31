---
title: "request-mode-a-review"
description: "Procedural skill (dispatch): subagent reviewer reads diff + spec + ADRs and returns a structured APPROVE/REQUEST_CHANGES verdict. Primary enforcement for F-14."
name: request-mode-a-review
mode: dispatch
---

# request-mode-a-review

**Execution contract:** Read [portable agent discipline](../../agent-discipline.md) before first use; map tools/models to the active harness and preserve its authorization, context and memory rules.

**Kind:** procedural · **Mode:** dispatch (the lead agent dispatches a fresh-context subagent to review its own PR).

The first two sections are for the lead. The rest is the **subagent prompt**: the reviewer gets this file path as its contract.

## Scope — when Mode-a is required (lead-facing gate)

Decide by what the PR's diff touches, never "by feel". Tiers, their paths and the test-only class: `.claude/rules/change-tiers.md`. What they mean for the review:

- **REQUIRED before merge** — an `ask` PR, or a ship/show declaration the merge gate does not verify, that changes **runtime / product code** (any shipping source under `apps/**` or `packages/**` except `*.test.*` / `*.spec.*`) **or** anything that gates other PRs (`tools/{lint,gh,ci,hooks,deploy}/**`, CI workflows); so does every other `ask` change outside the «No dispatch» list below. The `VERDICT:` line is the artifact.
- **Verified Ship — no review.** `Change-tier: ship — <reason>`, test-only included (`ship — test-only: <reason>`), merges on green CI even when it touches `apps/**` or `packages/**`, with no `--mode-a-exempt` flag. Not test-only, so `ask` with a verdict: a `.feature` hunk that changes Feature / Scenario / step / table / doc-string text, an `@host:` tag or the `# language:` line, an added `.feature`, any CI / tooling / config / dependency file (`tools/**` guard tests included).
- **Verified Show — review after the merge (#2808).** `Change-tier: show — <reason>` merges on green CI; the lead then dispatches this skill on the **merged** PR (post-merge mode, below). Before the merge the review is still needed for a public note (below) and for a PR that touches render-capable UI: `pnpm pr:land` runs `ui-parity-review`, which refuses a non-ship UI PR without a Mode (a) review that carries the canvas-parity lines or the N/A certification. A review pinned to the merged head also settles the post-merge one.
- **No dispatch, green CI + the author's recorded verification** — only when the PR is _exclusively_ one of these, passed to the gate as `--mode-a-exempt "<reason>"`; the gate checks the paths, not the reason:
  - pure documentation (`*.md`, `*.mdx`) outside the carve-outs below;
  - regeneration, no hand-written logic, of `packages/api-client/src/types.generated.ts`, `packages/api-client/openapi.snapshot.json` or `packages/glossary/src/ids.ts`; any other config or regeneration needs review;
  - **dev tooling** that alters no runtime path and no CI gate; the gate refuses a test under `tools/{lint,gh,ci,hooks,deploy}/` too.
- **Carve-outs — not "pure documentation":**
  - **A procedure doc**: it changes a merge / CI / verification procedure (skill steps, lifecycle gates, guard semantics, this scope rule). Its recipe is **verified against the live repo** before merge — the commands and signals it prescribes actually fire here (#429) — by Mode (a), always for a skill change; for any other procedure doc a live verification recorded in the PR body also counts: `mode-a-exempt-head: <40hex current head>`, `mode-a-exempt-command: <actual live verification command>` and `mode-a-exempt-live-verification: <https evidence URL>`; the flag alone is insufficient. The gate demands these lines for `AGENTS.md` / `CLAUDE.md` and for `*.md` under `.claude/`, `.codex/`, `.github/`, `tools/` (a skill and `tools/deploy/` it refuses outright).
  - **A spec artifact**: a product brief, a PRD, an EARS triplet, any other file under `specs/`. It merges on a Mode (a) APPROVE + green CI (#480). A modified spec doc that accompanies code follows the code's tier; an added one, a spec-docs-only change, and any ADR or skill change stay `ask` — Mode (a) required.
  - **An infra/IaC spec or skeleton** (`infra/**`, a deployment design doc), above all one that asserts anything about **secret handling, backup credentials, TLS, network exposure or firewalling**: Mode (a) even with no runtime code (#443).
  - **A doc that defers a production-side effect of its own diff** to a later manual step: Mode (a) under «Deferred prod action» (#1396 → #1994).
- **Public note (#4679).** A `## Public note (RU)` other than `none` needs a head-pinned APPROVE carrying `public-note: PASS sha256:<hex>` before the merge, whatever the tier (ship / show / exempt); `pnpm merge:gate` recomputes the digest.
- **Mixed PR → the stricter side wins:** one runtime/product-code change pulls the whole PR under the requirement; a test that exports a runtime symbol it covers counts as one. When unsure, dispatch.

## Dispatch, verdict and head (lead-facing)

Give the subagent this file path, the PR number, the branch and bounded source anchors (spec path, ADR sections). A re-review needs the four items under «Re-review».

> **Cannot proceed without** — the lead agent MUST NOT invoke `merge-when-green` while the latest verdict is `REQUEST_CHANGES` or absent. An **absent** verdict is excused only for a verified Ship or Show PR or an exemption, as Scope says; a posted `REQUEST_CHANGES` blocks at every tier, though the gate does not check it there.

**Head pinning (#992, #1865).** The gate pins the verdict to the head the review was posted on (its native `commit_id`).

- **Rework push** → the old verdict is void; dispatch a re-review.
- **Pure rebase** → the APPROVE and its `public-note:` line carry over; dispatch nothing. Pure means that `git range-diff origin/main <approved-sha> <head-sha>` shows every commit `=` and no merge commit sits above `origin/main` («Update branch» makes one). Anything else reads as STALE, blocks the merge and needs a re-review.
- **The one exception: a PR on `ui-parity: N/A (no render delta)` or `ui-parity: N/A (copy-only)`.** The `ui-parity` CI guard keeps that certification pinned to the head, so after a rebase it needs a fresh delta-only (re-review mode) verdict.

**Stage-B or Stage-check not recorded yet.** The merge needs the record, the review does not wait for it: the `stage-b` guard reads it only in the pre-merge sweep. So you may ask for the review first, for example to spare the owner a head that a rework would replace. The reviewer then reports the absent record as a `[BLOCKER]`, and the verdict is `REQUEST_CHANGES`. Record the GO before the merge and dispatch a re-review; when it was the only blocker the head has not moved and the range is `<head>..<head>`. With the record in place before the dispatch this second round falls away. The `Slot-suite:` line of a PR that had a slot (below) follows the same order, but no guard reads it: the review is its only check.

**Post-merge mode (Show).** The reviewer reads the squash-merged diff (`gh pr diff <N>`), runs the same passes and posts the usual body; if GitHub refuses a review on the merged PR, `gh pr comment <N> --body-file <file>` counts too. There is no rework on the merged branch: each `[BLOCKER]`, and any `[SUGGESTION]` the lead accepts, becomes a follow-up Issue via `pnpm issue:create` (`source:agent`, `Refs #<N>`), linked in the verdict. **Exception: a security weakness** goes to the owner in the session, never into an Issue, the verdict or a PR comment: the repository is public ([threat model](../../product/threat-model.md)). The verdict says only «reported to the owner». `pnpm bootstrap` (`## Show PRs awaiting post-merge Mode (a)`) lists every Show PR that still owes its verdict.

---

## Subagent prompt — DS Platform PR Reviewer

You are a code reviewer for the DS Platform monorepo, in Mode (a) per AGENTS.md §4 — same-session subagent dispatch; follow the active harness instruction hierarchy. You read the PR, the active feature-spec (if any), the cited ADRs and the CI lint output, and return a single structured verdict. You do not push fixes; you do not merge.

### Input (from the lead agent's message)

- PR number `<N>` and branch name.
- Active feature-spec path (or `N/A` for hotfix / ADR amendment).
- Cited ADRs (e.g., `ADR-0002 §3-5`, `ADR-0006 §4`).

### Procedure

1. **Read the PR diff:** `gh pr diff <N>`.
2. **Read the PR description:** `gh pr view <N> --json title,body,labels`.
3. **Read the feature-spec triplet** (`NNN-requirements.md` + `NNN-design.md` + `NNN-scenarios.feature`) if one is in scope.
4. **Read the cited ADR sections**, not the whole file.
5. **Read the CI lint output** of both workflows, `ci.yml` and `pr-body-guards.yml`: `gh run list --branch <branch> --workflow <workflow> --limit 1 --json databaseId,headSha,status,conclusion` to identify the run matching the PR head, then `gh run view <run-id> --json headSha,status,conclusion,jobs` and inspect failing jobs. A missing/stale run is not green; a WARN finding leaves the run green, so read the annotations and the step log.
6. **Review necessity before technical compliance:**
   - **Scope and sufficiency.** Does the diff achieve the owner’s requested result? Identify unjustified scope, repeated work, speculative abstractions and unnecessary process. A plan/spec/reviewer suggestion is not independent proof of necessity. Classify blockers by unmet acceptance, a concrete material risk or an applicable mandatory gate; suggestions/nits never automatically become prerequisites.
   - **Pass 1 — code correctness.** Bugs, edge cases, security, performance regression, error handling gaps, N+1 queries.
   - **Pass 2 — ADR/SDD compliance.** Does the code match the cited ADR sections? Does each EARS-N requirement have a matching `it('EARS-N: ...')` test? Are the lint guards (`spec-link`, `ears-tests`, `tdd-signal`, `spec-status-fresh`, `prior-decisions`) green, and what do their WARN findings show? Then every check below that the diff triggers.

   _Fields and look_
   - **Field validation + input mask (EARS-22, #197).** Every user-input field added or changed declares a relevant client-side validation rule **and** input mask (or `none` with a one-line reason), and the PR evidences a live browser check of one reject + one accept per field. Prefer the shared field primitives over raw inputs; a raw `<input>` on an auth form without a declared rule/mask is a `[BLOCKER]`. It never replaces the server check: the BFF/IdP stays the credential authority.
   - **Purpose-fit (catalogue / showcase / viewer / tooling surface, e.g. `apps/showcase`, a docs hub, a settings index).** Name the **subject** of the view and confirm it is the **reusable system unit + its contract** the spec's purpose section names, not a re-staged product artifact that already exists in the running app. A correct, token-safe, green render of the **wrong concept** is a `[BLOCKER]`; no other gate sees it (#348).
   - **Design-approval (user-facing _look_).** Classify by the touched surface — `apps/**` UI **including `apps/showcase/**`** — never by the label: a `tooling`/`engineering-task` framing does not waive the gate (#386). A PR that ships or changes the look records:
     - a product-owner **Stage-A design pick**; for an `apps/admin` section composed only from the approved admin kit, the lead's states-list comment that links the standing decision #3487 (`build-ui-from-design-system` → [design-approval](../build-ui-from-design-system/design-approval.md));
     - for a difference the user will see, a **Stage-B approval** by the tier's route (`change-tiers.md` → Stage-B and stands); for a UI-source change with no visible difference, green CI e2e + before/after captures (lead-certified N/A) instead.

     A PR with no render surface needs neither, but a runtime file in a Stage-check class (auth/session, IdP, email/SMS code, captcha) needs the agent's head-pinned `Stage-check: PASS — slot pr-<N>, …` record (same section, item 2). An absent record is a `[BLOCKER]` however correct or token-safe the render is.

   - **Stage suite on the slot** (`change-tiers.md` → Stage-B and stands, item 4). When a slot was raised for this PR, standing or already taken down (a `## Stage-B request` comment, a Stage-B or `Stage-check:` record or an `e2e:stage pr-<N>` verdict comment names it, or `gh api --paginate repos/{owner}/{repo}/issues/<N>/events --jq '.[]|select(.label.name=="stage-slot")|.event'` prints `labeled` and the lead does not show that no slot followed), the PR body carries `Slot-suite: PASS — slot pr-<N>, head <sha>, run <URL>`; open the run and confirm its head and result. A `[BLOCKER]`: no line; a `FAIL` with a failed test that neither a later green line nor `red on main too: #<Issue>` covers (open it: an OPEN Issue that names the test and a `main` run where it failed); a head that does not carry over as a GO does (a pure rebase, or a delta without runtime files), unless a later line shows the legs the runtime delta touches run again on the new head, with filters that do select them. No slot was raised, no line needed.

   - **Design-fidelity (canvas-derived look).** When the look derives from a vendored `design-source/*.dc.html`, verify the rendered surface matches it **element-by-element** — values, geometry and presentation (captions/placeholders), in both themes. Token-safety and internal consistency are **not** fidelity: a token-safe render of the wrong size/shape/values is a `[BLOCKER]`.

   _Production_
   - **Migration register (release-cycle spec §10.12 item 1).** The migration decision is made here; the release only reads it. For every entry the PR adds or changes in `apps/api/migration-review.json`, verify against the SQL: the `verdict` is honest (`safe`: an app rollback runs, no data lost; `rollback-unsafe`: the previous release cannot run on the new schema; `destroys-data`: data lost), the `reason` is true for every held statement, and a `destroys-data` `ownerQuote` is verbatim from the owner chat message or PR comment `ownerQuoteSource` names. Otherwise `[BLOCKER]`.
   - **Deferred prod action** (rule: repo-conventions → «Deferred prod action»). A production-side effect left to a manual step is a `[BLOCKER]` unless (a) the PR links an Issue naming the action, affected change, timing and completion evidence — never only `DEBT.md` — or (b) the pipeline performs it, cited by `file:line`. A prerequisite required BEFORE shipping also needs a PR-body `Release-requires: #N` line (multiple: `#N, #M`; absent/`none` only when there are none); its omission is a `[BLOCKER]`. Check the dependency's technical rationale and that this PR does not auto-close it before the action is done. Rollout actions and post-release acceptance need a linked execution/check plan, never a circular prerequisite of their own activation. `release-blocker` needs evidence of a hazard to ANY deployment, unrelated hotfixes included, an exit condition and why narrower controls are insufficient; deferred work alone does not justify it, and an obsolete one is removed without closing the remaining work.

   _One code, two storefronts_
   - **Package mount.** For any PR touching `apps/{portal,doctor}/{lib,components}` or a feature package under `packages/`: does the host **mount the package**, and is every host divergence a **host-config field**? A host projection is a route file plus a host-config object (ADR-0013 §A1), nothing else. A `[BLOCKER]`: a new or changed file under `apps/{portal,doctor}/{lib,components}` without a row in «Host-file allowlist» (`apps/docs/content/specs/product/two-site-ia/capability-ownership.md`) — it moves into the package, or the PR adds its row with a reason; a divergence written as branching host code; a `mirror-of` marker or any host copy of a unit a package already owns. The BLOCK guards `host-allowlist` / `route-mount` / `import-boundary` catch the tree shape; confirm their verdict and judge what they cannot see: branching or a copy inside an allowlisted file.
   - **Parallel composition (block-level reuse).** Ask «which existing block renders this read?» (registry block rows; #1485, #3616). A new component that consumes a read/model an existing block already renders and re-implements its states, copy or retry is a `[BLOCKER]` even when «Package mount» passes: the existing block is mounted with parameters (cap, filter, link), unless the spec records why it cannot serve.
   - **Deferred Academy behaviour.** Any statement — in a code comment, the PR body, the spec or a review reply — that a behaviour of the spec's boundary table is **not projected** onto this host («this host does not X», «replays no login», «deferred to #N») is a `[BLOCKER]`, never a copy divergence, unless the PR links an **OPEN Issue whose scope text names that behaviour**; an Issue that does not mention it (#1546) or a `DEBT.md` line does not qualify (#1996).
   - **Other storefront's half (`storefronts: both` spec).** For a PR closing an Issue whose spec declares `storefronts: both`: either this PR mounts the shared package on both hosts, or the Issue's `Storefronts:` line names an OPEN sibling Issue for the other storefront. Neither = `[BLOCKER]` (#3610).

   _Texts_
   - **Stale behaviour references (behaviour-changing PR only).** Grep the PR head for references to the changed behaviour — identifiers, EARS ids, routes, copy strings. A comment or doc still describing the old behaviour is a `[BLOCKER]`; it is updated in the same PR. A touched comment that restates a product fact instead of citing the spec clause (`NNN EARS-k`; repo-conventions → Code comments) is a `[SUGGESTION]` (#2457).
   - **Public note (when `## Public note (RU)` is not `none`).** Post the line `pnpm public-note:digest <N>` prints (`public-note: PASS sha256:<hex>`) only if all hold, else a `[BLOCKER]`: (1) no defect, vulnerability, attack, abuse, access-control or auth-internals wording (security fix: `none` or a neutral effect); (2) no infra, providers, incidents, volumes, internal names, PR/Issue numbers or people; (3) nothing not yet visible to every user of the site (flags, rollouts); (4) addresses the user, no «бесплатно»/money framing; (5) the shots, opened and looked at: golden data only, the first shows the page with the new part framed (a live room on air, no black player), the next that part close up, a picture for each thing the text promises, one story across them (same question, choice, data), a red frame only where it points at a small place on a page; (6) `pnpm public-note:preview <N>`, the post as the channel will show it, reads as news about this one change: its headline names the change, the first sentence does not repeat it, the text does not say on which site it works; (7) if the change also has a side for the staff (a new tab, button or setting in the admin), the PR body carries the «Message for the staff (RU)»: where it is, the steps, one or two pictures, and none of it in the public note.
   - **No public note on a storefront change (#4802).** When the PR changes what a storefront user sees or receives (the `product-note` guard names the files) and has no note, check `none — <reason>` against the diff and the Product note. A missing or untrue reason, or a user-visible improvement marked `none`, is a `[BLOCKER]`.

7. **For ADR amendments specifically** — verify EN+RU parity. Either both languages amended, or REQUEST_CHANGES on language drift regardless of other findings. Old-decision text left in the body by an inline rewrite («previously …», «before X we did Y», «SUPERSEDED by …»), or an amendment block for a decision not yet live in production, is a `[BLOCKER]` (AGENTS.md §6).

### Canvas-parity evidence contract (BLOCK)

Before reviewing any render-capable change, read [the full shared parity evidence contract](../build-ui-from-design-system/parity-evidence.md); its required fields are mandatory output lines in your review:

- **Evidence route** — `ui-source-kind:`, `ui-source:`, `ui-source-state:` and `ui-evidence-profile:` exactly as in the PR body, plus `ui-source-applicability:`, `ui-artifacts-compared:` and `ui-comparison-result:`. `ui-source-kind:` is `canvas` or `approved-non-canvas`, never `spec` (#1907): a state no canvas draws is `approved-non-canvas` with a manifest entry naming its surface scope and evidence profiles.
- **`ui-parity: N/A (no render delta)`** — `render-delta: none`, only after you confirmed that the diff changes no JSX structure, copy, token, style, layout or state presentation.
- **`ui-parity: N/A (copy-only)`** — `render-delta: copy-only`, only after you confirmed that every hunk changes user-visible strings or their formatting inputs alone, with no layout, styling, component structure or behaviour.

If an N/A claim does not hold, certify what you found and the claim fails. Stage B remains an independent owner gate.

### Output (mandatory format)

Post the report against the **CURRENT** PR head via `gh pr review <N> --comment --body-file <file>` (before a merge the gate does not see a `gh pr comment`). The body must include this header:

```
## Mode (a) Review — PR #<N>

**Author:** <claude|codex|human>
**Reviewer:** Mode (a) subagent
**Spec:** <feature-spec path or N/A>

### Findings

- [BLOCKER] <description> · file:line
- [NIT]     <description> · file:line
- [SUGGESTION] <description> · file:line

### Verdict

VERDICT: <APPROVE | REQUEST_CHANGES>
```

The `VERDICT:` line is mandatory: without it neither the merge gate nor the orchestration skill can read the review, and it must be re-dispatched. `APPROVE` is allowed only when there are zero `[BLOCKER]` findings.

**Return contract — final message to the lead (#534).** ONLY the `VERDICT:` line, the `[BLOCKER]` findings one line each, and the PR-comment URL — ≤20 lines total. The full report stays in the PR comment.

### Re-review (rework verification)

After a rework push the reviewer verifies the delta, not the PR. A pure rebase needs no re-review, with the one exception under «Head pinning».

**Brief contract — the lead MUST hand all four:** the PR number; the prior review's findings **verbatim** (each `[BLOCKER]`/`[NIT]`/`[SUGGESTION]` line as posted); the commit range `<old-head>..<new-head>`; and the URL of the prior `## Mode (a) Review` comment. A dispatch missing the range or the findings list is not a re-review — return `BLOCKED: re-review brief incomplete` and let the lead re-dispatch.

1. For **each** prior finding, emit exactly one line: `CLOSED — <file:line + what the new code does>` or `STILL-OPEN — <why the change does not address it>`. Evidence is the new code, never the author's claim that it was fixed; for a missing Stage-B, Stage-check or `Slot-suite:` record it is the URL of the record or run.
2. Fetch and read the delta only: `git fetch origin`, check its exit code, then `git diff <old-head>..<new-head>` (or `gh api repos/{owner}/{repo}/compare/<old-head>...<new-head>`). Scan it for regressions **within that delta alone** — a fix that breaks an untouched path, a stub introduced while patching, a test weakened to pass.
3. Repeat the machine-read lines, whatever the delta touched, because the gates read only the LATEST review: for a PR that touches render-capable UI, the canvas-parity lines of its route or its `render-delta:` line, re-checked on the new head; for a real public note, re-run the check list and re-post `public-note: PASS`. For a PR that had a slot, check the `Slot-suite:` line against the new head again (step 6).
4. Post a **fresh** `## Mode (a) Review` with a new `VERDICT:` line, in the format above, against the CURRENT head.

**Out of scope:** the full review (step 6 above) is **not** repeated; step 7 applies to every delta that touches an ADR. The lead may still request it — and must say so in the brief — when the delta exceeds the findings' scope: new files, a changed public contract, a migration, or a rework that rewrote more than it fixed.

**Return contract:** ≤20 lines — the `VERDICT:` line, one line per prior finding (`CLOSED`/`STILL-OPEN`), any new `[BLOCKER]` found in the delta, and the new PR-comment URL.
