---
title: "do-hotfix-pr"
description: "Orchestration skill: drive a code-level bugfix end-to-end. No feature-spec required."
name: do-hotfix-pr
mode: inline
---

# do-hotfix-pr

**Execution contract:** Read [portable agent discipline](../../agent-discipline.md) before first use; map tools/models to the active harness and preserve its authorization, context and memory rules.

**Kind:** orchestration · **Mode:** inline.

> **Cannot proceed without** — `run-iteration-end-checklist` PASS verdict, `request-mode-a-review` APPROVE verdict, `surface-decision-debt` invocation (output may be `[]`). Same artifact-gated discipline as `do-feature-iteration`; the only flow difference is that EARS authoring + ADR re-reading are skipped by default.

## Input

- GitHub Issue `#N` with `bug` label and a reproducer or failing test attached. The Issue body states **observed facts** (exact failing request, logs, error body); any cause is an explicitly-labelled **UNCONFIRMED hypothesis** until reproduced — never present an unproven root cause as the diagnosis (#949 precedent).
- Branch name `fix/<N>-<slug>`.

## Procedure

0. **Stage-A precondition (before implementation).** For a rendered surface run `build-ui-from-design-system` research/adoption and owner design gate before the fix. Verify existing approval and its exact scope; new or changed look/behavior requires the recorded owner decision. Missing required design capability blocks UI implementation. Stage B remains required before merge. One capability — one package: its owner is the row in `apps/docs/content/specs/product/two-site-ia/capability-ownership.md`; a host adds only a route file + host-config fields (ADR-0013 §A1).
1. **Failing test first** for a behaviour fix — reproduce the bug in a Vitest test (or, for CI/infra hotfixes, in the smallest possible artifact that demonstrates the failure — e.g., a workflow-syntax check). A Ship-tier fix (`.claude/rules/change-tiers.md`) adds no test for copy, exactly one for a value substitution, never one pinning wording; it updates existing tests that quote the old text.
   - **A key user action broken in a browser** (an owner or production report): the failing test is a real-stack browser test — a Gherkin binding in `packages/e2e` or a live-tier spec (`tools/staging/live-tiers.mjs`) — that reproduces the break on a staging slot (`pnpm stage:slot up pr-<N>`, `pnpm e2e:stage pr-<N>`) and fails before the fix; a Vitest test may join it, never replace it. If the action is not yet in the key-journey register (regression-contour tech spec §6.7, `apps/docs/content/specs/tech/2026-09-08-staging-previews-and-regression-contour-en.md`), the fix PR adds its row, naming that test; if its row is PARTIAL or NONE, the fix PR turns it FULL and closes the gap Issue.
2. **Fix** — minimum code change that turns the failing test green.
3. **UI verification gate (if the fix touches any rendered surface).** If the change touches a user-facing UI surface (`apps/portal/**`, `apps/promo/**`, `apps/admin/**`, `packages/design-system/**`) — even a "one-line" tweak like a radius, color, label, or copy string — you MUST, before the review step:
   1. Verify the pre-implementation **`build-ui-from-design-system` registry-research gate** ([../build-ui-from-design-system/SKILL.md](../build-ui-from-design-system/SKILL.md)) — reuse the existing valid adoption decision/source; research the approved toolbox only for an uncovered element class, and **record the adoption decision** (`adopted <block> from <registry>` or `bespoke — <why the search came up empty>`) as a `registry-research:` line in the PR body. This is enforced by the `registry-research` CI gate (#251) and by AGENTS.md §6.
   2. **Live-verify** the fix in the actual running UI (a visible fix; an invisible UI fix is proven by green CI e2e + before/after captures, environment-sensitive logic on the PR slot by the agent — `.claude/rules/change-tiers.md` → Stage-B and stands) — bring up the dev-stand and drive the journey in a browser (Playwright) per [`.claude/rules/dev-stand.md`](../../../../../.claude/rules/dev-stand.md) and AGENTS.md §6 ("Verify UI live before done"). `run-iteration-end-checklist` + Mode-a are necessary but **not** sufficient — they never prove the rendered result.
   3. Do **not** ship a user-facing dev placeholder (e.g. a "set this env var" note) — render the real thing or nothing. Enforced by the `no-stub` CI gate (#251).

   These steps are the §6 Hard rules _invoked at the point of UI work_, not merely co-resident in the constitution. Skip this gate only when the diff touches no rendered surface (pure backend / CI / tooling fix).

4. **`run-iteration-end-checklist`** — record applicable evidence inline; dispatch only when independent verification/context savings justify it. Unaffected items are `N/A` with reasons; reuse valid results. Required Mode-a review stays independent.
5. **`surface-decision-debt`** (inline) — required invocation.
6. `git push` + `gh pr create` (label `bug`, `Closes #N`, `author:*`; include the `registry-research:` line from step 3 if it applied).
7. **`request-mode-a-review`** (dispatch) — verdict-gated for a Show/Ask fix; a verified `Change-tier: ship` fix skips it (the merge gate re-proves the tier).
8. **`respond-to-review`** (inline) — loop until APPROVE + green CI (Ship: green CI).
9. **`write-iteration-summary`** (inline).
10. **`merge-when-green`** (inline).
11. **`report-task-outcome`** (inline) — the owner-facing closeout report. Read [../report-task-outcome/SKILL.md](../report-task-outcome/SKILL.md) at report time and write the report in its fixed shape: product-first lines, PR / migration / EARS identifiers only in trailing parentheses or the collapsed technical appendix.

### Polish lane (behavior-preserving fix to an already-approved design)

For a **behavior-preserving copy/layout/polish** fix to a design the product owner has **already approved** — typically a one-line adjustment from owner Stage-B feedback (an overflow, a spacing nudge, a copy string) — run a **proportionate** path, not the full new-surface pipeline:

- **No separate Issue** when an epic or a Stage-B gate Issue already tracks the surface — reference it in the PR body instead (`polish for #<gate>`).
- **MAY reuse** an existing session worktree + already-running stand when the branch base matches the fix — no fresh worktree/stand spin-up.
- **Live-verify ONLY the touched surface/state** (the changed element at the affected breakpoint/theme) — not the full field-kind × surface × breakpoint matrix.
- **Still mandatory:** the PR and green CI; the `request-mode-a-review` Mode-a review unless the polish qualifies as Ship (`.claude/rules/change-tiers.md` — then the lead authors it inline, Stage-B is the owner's chat decision, and no live-verify or ui-parity evidence is needed). The UI pre-flight gate (step 3) applies as written; only the _scope_ of live-verify narrows.

Driver: on 2026-07-06 the owner pushed back on cost after a one-line overflow fix ran the full new-feature pipeline (fresh Issue + fresh stand + full matrix) for an already-approved surface.

Skipped vs `do-feature-iteration`:

- `read-relevant-adrs` is **not** invoked by default. If the bug touches an architectural boundary (e.g., the fix changes an HTTP contract or a DB constraint), explicitly invoke it and cite the relevant ADR section in the PR description.
- `author-ears-spec` and `open-ears-issues` are not part of this flow.

## Output

- PR merged, Issue `#N` closed (reopened when acceptance still needs production: [run-task-lifecycle](../run-task-lifecycle/SKILL.md) step 7.1), iteration summary published.

## Failure mode

- Fixing the symptom without a failing test that demonstrates the bug — TDD violation, hotfix without reproducer.
- Skipping a discipline gate — same as `do-feature-iteration`.
- **Shipping a UI fix without the pre-flight gate (step 3)** — tokenizing a value but never running registry-research or live-verify (or, for an invisible change, green CI e2e + before/after captures). This is the exact gap #251 closes: a "one-line" radius fix is still a UI change.

## Related skills

- [../build-ui-from-design-system/SKILL.md](../build-ui-from-design-system/SKILL.md)
- [../run-iteration-end-checklist/SKILL.md](../run-iteration-end-checklist/SKILL.md)
- [../request-mode-a-review/SKILL.md](../request-mode-a-review/SKILL.md)
- [../respond-to-review/SKILL.md](../respond-to-review/SKILL.md)
- [../surface-decision-debt/SKILL.md](../surface-decision-debt/SKILL.md)
- [../merge-when-green/SKILL.md](../merge-when-green/SKILL.md)
- [../report-task-outcome/SKILL.md](../report-task-outcome/SKILL.md)
