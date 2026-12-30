---
title: "surface-decision-debt"
description: "Procedural skill (inline): reflect on the iteration's silent deviations from documented convention and open follow-up items. The list may be empty, but the invocation is required."
name: surface-decision-debt
mode: inline
---

# surface-decision-debt

**Execution contract:** Read [portable agent discipline](../../agent-discipline.md) before first use; map tools/models to the active harness and preserve its authorization, context and memory rules.

**Kind:** procedural · **Mode:** inline.

## Input

- The lead agent's own iteration history — in-context recollection of decisions taken during RED / GREEN / REFACTOR / checklist runs.

## Procedure

1. **Explicit reflection.** Re-read your own session transcript (the current conversation) for moments where you took a decision that:
   - **Deviated from a documented convention** in an ADR or AGENTS.md without amending the convention.
   - **Substituted a generic label / convention** for a project-specific one because the project one wasn't set up (e.g., the `enhancement` for `feature:NNN-<slug>` pattern in G11 finding F-8).
   - **Skipped a checklist item** with a silent N/A that deserves a follow-up (e.g., "deferred the module README because the API surface was still moving").
   - **Deferred a production-side effect of the diff to a later manual step** — the PR body, spec, design or a code comment says the prod half happens later («at the next deploy», «run by the lead», «applied to prod the same way», an ops re-run, an env/secret change, a provider-console step) while the diff itself ships only the repo-side half.
   - **Made an architectural call** that the spec didn't pre-resolve (e.g., chose Vitest config layout pattern that the spec didn't dictate).
2. **For each item, classify it against the significance threshold (AGENTS.md §6)** — a tracker Issue ONLY when the debt (a) blocks / sits on the critical path of a product deliverable, (b) is user-visible or a prod risk (security/data), or (c) must be acted on before the next release — then route:
   - **A security weakness → tell the owner in the session, never an Issue, `DEBT.md`, a PR or the iteration summary**: the repository is public ([threat model](../../product/threat-model.md)). In the list, write only «reported to the owner».
   - **Above threshold → open a follow-up Issue** with label `decision-debt` **and exactly one `source:*` provenance label** (`source:retro` for a ritual-surfaced item; `source:agent` if surfaced mid-execution; `source:owner` only with a quotable owner request) — `pnpm issue:create --label decision-debt --label source:retro --label chore --label track:platform --milestone "Platform ops & hardening" --title "..." --body-file ...` (the wrapper refuses creation without exactly one `source:*` label, exactly one kind label, exactly one `track:*` label, and a milestone; pick the honest kind label and the track release milestone when one fits).
   - **Above threshold, convention should change → open an ADR-revision task** via `do-adr-revision` (if the deviation should retroactively become the convention).
   - **Deferred prod action → ALWAYS a scoped Issue** (plus `decision-debt`, exactly one `source:*`, one kind and one `track:*` label), naming action, affected change, timing and completion evidence. When the reason is a security weakness, the Issue names the action neutrally, and the reason goes only to the owner (first bullet). A prerequisite needed BEFORE shipping is linked in that PR body as `Release-requires: #N` (comma-separated references allowed; absent/`none` means no prerequisites). The deploy gate checks it only when the selected range includes that PR. Rollout actions/post-release acceptance stay linked with an execution/check plan, never circular preconditions of their own activation. Use `release-blocker` ONLY for evidenced hazards to ANY deploy, recording why narrower controls cannot protect it and when the hold ends; remove the label with evidence when that risk ends, keeping unfinished Issues open. Tracking remains mandatory (not a DEBT line): #1396's untracked prod converge diverged for 18 days (#1994).
   - **Below threshold → append ONE line to `DEBT.md`** (repo root, format documented in its header) — in the **same commit or same PR** as the work that surfaced it, never deferred.
   - **Log it in the iteration summary** with rationale (if the deviation is genuinely one-off and not worth tracking further — still a list item, routed nowhere).
3. **Return the list.** Either a list of surfaced items or an explicit empty list `[]` — **each item naming WHERE it was routed** (Issue #N / ADR-revision / `DEBT.md` line / «reported to the owner» / summary-only, per step 2). The two are mutually exclusive: **if the reflection names ANY deviation — even one judged benign or handled in-band — it MUST appear as a list item (at minimum by the last bullet of step 2, the iteration summary); `[]` plus a prose "decision note" is invalid output**, because `[]` asserts nothing was decided silently while the note contradicts it. The list goes into `write-iteration-summary` (or the stop-state / result comment for non-iteration kinds).

## Output

- A list of debt items (may be `[]`), each naming its routing (Issue #N / ADR-revision / `DEBT.md` line / «reported to the owner» / summary-only).
- Any opened Issues / amendment tasks are linked from the iteration summary; any `DEBT.md` lines land in the same commit/PR.

## Failure mode

- **Skipping the skill entirely** — the F-19 / F-21 pattern. The agent moves from REFACTOR straight to push/PR/merge without ever reflecting on what was decided silently. That is the structural reason silent decisions accumulate into debt.
- Producing a list and forgetting to record it in `write-iteration-summary` — surfacing without persistence has the same end-state as not surfacing.
- **Reporting `[]` while narrating a deviation in prose next to it** — the #471 stop-state pattern (an unratified artifact type noted as a "decision note" beside an empty list). The named deviation belongs in the list; the empty list is only for a genuinely deviation-free iteration.
