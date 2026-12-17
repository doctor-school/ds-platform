---
title: "do-feature-iteration"
description: "Orchestration skill: drive one EARS-handler iteration end-to-end against an existing feature-spec. Replaces ADR-0007 §2.4 orchestrated iteration cycle as the procedural source of truth."
name: do-feature-iteration
mode: inline
---

# do-feature-iteration

**Execution contract:** Read [portable agent discipline](../../agent-discipline.md) before first use; map tools/models to the active harness and preserve its authorization, context and memory rules.

**Kind:** orchestration · **Mode:** inline. Choose one author or useful delegation per portable discipline; the implementation has no mutation-count dispatch quota. Required independent review remains separate.

> **Cannot proceed without** — the artifacts produced by `run-iteration-end-checklist` (PASS verdict), `request-mode-a-review` (APPROVE verdict), and `surface-decision-debt` (list, may be `[]`). The lead agent does not advance past these gates without the artifact in hand. ADR-0007 §2.4 codifies this as the verdict-gated iteration cycle (G11 findings F-14 review-forgotten and F-15 decorative-checklist).

## Input

- GitHub Issue `#N` with `feature:NNN-<slug>` label and `kind:ears-handler` label.
- Feature-spec path `apps/docs/content/specs/features/NNN-<slug>/`.
- Branch name `feat/<N>-<slug>` (or resumable branch already in flight).
- One PR may close **several** EARS Issues when they form one user action on the launch journey (e.g. 020 #1766+#1768+#1769+#1770); each keeps its own `it('EARS-N: …')` tests and its own `Closes #N` line.

## Procedure

Respect dependencies and mandatory gates; reuse still-applicable evidence instead of repeating completed steps. Related implementation/doc corrections may share a PR per repo-conventions; independent work need not serialize behind unrelated checks.

1. **`read-relevant-adrs`** (inline) — load ADRs cited in `NNN-requirements.md` "Prior decisions" plus any architecturally adjacent ADRs. Cite them in the first user-facing reply. One capability — one package: its owner is the row in `apps/docs/content/specs/product/two-site-ia/capability-ownership.md`; a host adds only a route file + host-config fields (ADR-0013 §A1).
2. **`verify-base-ci-green`** (inline) — `gh run list --branch main --limit 1`. If red, note in PR description that baseline was already red.
   2a. **Stage-A precondition (before implementation).** For any rendered surface, run `build-ui-from-design-system` research/adoption and design-approval gate now. Verify the original owner-approved layout/behavior and source artifacts, or obtain the required choice before UI code. Record the adoption decision; missing design capability is a prerequisite. Stage B follows live verification and must clear before merge.
3. **RED** — write one failing Vitest test per EARS-N. Naming: `it('EARS-N: when <trigger>, system shall <behavior>')`. Flat numbering per ADR-0006 §4; nest to `N.M` only when one handler carries multiple shall-clauses.
4. **GREEN** — minimum code to pass the failing test.
5. **REFACTOR** — clean up while staying green.
   5a. **UI verification gate (if this handler touches any rendered surface).** If the iteration touches a user-facing UI surface (`apps/portal/**`, `apps/promo/**`, `apps/admin/**`, `packages/design-system/**`), then before the checklist + review you MUST:
   1. Verify the pre-implementation **`build-ui-from-design-system` registry-research gate** ([../build-ui-from-design-system/SKILL.md](../build-ui-from-design-system/SKILL.md)) — adopt before bespoke, and record the adoption decision as a `registry-research:` line in the PR body (`adopted <block> from <registry>` or `bespoke — <why empty>`). Enforced by the `registry-research` CI gate (#251) + AGENTS.md §6.
   2. **Live-verify** in the actual running UI — drive **affected journeys, fields and dependent states** in a browser (Playwright) on the dev-stand per [`.claude/rules/dev-stand.md`](../../../../../.claude/rules/dev-stand.md) and AGENTS.md §6, watching rendered error language + timing. Use compact evidence and delegate large browser payloads only when useful; the lead holds any Stage-B stand the change tier requires (`.claude/rules/change-tiers.md` → Stage-B and stands; portable agent discipline). No user-facing dev placeholders (enforced by the `no-stub` CI gate, #251). Two rows this check keeps missing (owner Stage-B 2026-07-08, PRs #673/#674): **(a) click affected CTAs in relevant lifecycle states of the entity** (e.g. event upcoming/live/ended) — a CTA must never dead-end in a 404/no-op; a not-yet-built target is a graceful, tracked front door (its Issue named in the PR), never a broken link; **(b) drive reject/accept paths of affected fields** — a field whose value has no constraint in `packages/schemas` fails this check (tighten the SSOT schema first, then the form picks it up). An owner-facing Stage-B handoff, where the tier routes one, follows the **mandatory handoff checklist** in [`build-ui-from-design-system` §Stage B](../build-ui-from-design-system/SKILL.md) (aux-service URLs from `.env.local`, "changed on purpose" list, variant questions).
      2a. **Env set for a live-stand spec tier comes from the spec's own docblock.** A dev-stand-gated Playwright file declares its FULL required env set in the `ENV SET` docblock at its head and enforces it through `apps/portal/e2e/support/live-stand-env.ts` (bare env → inert skip; partial env → loud failure naming the missing variable) — read that docblock, never reconstruct the export list from memory or from an older brief (#1871).

   3. **Run applicable `playwright-axe` checks locally before opening the PR** — it is a BLOCK CI gate (AGENTS.md §5), and a breakpoints×themes live-verify does NOT cover contrast. Settled token fact it keeps re-catching: text on `bg-card` uses card-safe AA tokens (`text-primary-action`, blue.700 — the #270 precedent), never `text-primary` (blue.500, AA only on the pale `tint` surface). An axe `.exclude()` names the narrowest leaf (`[data-testid]`), never a container band such as `main` or `.bg-header`, which silently hides anything later placed inside it (#713, PR #747). Precedent: PR #619's card kicker re-broke #270 and cost a full Mode-a rework round (#621).

   If this feature came through `do-product-discovery`, build the **approved mockup** referenced in `NNN-product.md` — the _screen-composition_ Stage A is pre-satisfied there (ADR-0014 §5); any element class not yet in the constitution still runs its own element-class Stage A. This gate is then composition + adoption + live-verify, not a fresh layout decision.

   This makes the §6 UI Hard rules _fire from the executing procedure_, not just sit in the constitution. Skip only for a genuinely backend-only handler (`surface: backend-only`).

6. **`run-iteration-end-checklist`** — record applicable evidence inline; delegate only when independent verification/context savings justify it. If `BLOCKED on #X`, resolve the failure and verify the affected item. Do not merge past a BLOCKED verdict.
7. **`surface-decision-debt`** (inline) — required invocation; output may be `[]` but the invocation itself is required.
8. `git push` + `gh pr create` with the PR template filled (kind label **and the `feature:NNN-<slug>` label**, `Closes #N`, `author:*`). Without the feature label, `pr:preflight`'s `spec-status-fresh` passes **vacuously** (no linked spec to check — the #606 hole; fail-loud guard tracked in #608); the label goes on at PR creation, not as a lead post-hoc fix.
9. **`request-mode-a-review`** (dispatch) — verdict-gated. If `REQUEST_CHANGES`, route to `respond-to-review`. Re-dispatch until APPROVE.
10. **`respond-to-review`** (inline) — fix or reject-with-rationale per finding. Loop with step 9 until APPROVE + green CI.
11. **`write-iteration-summary`** (inline) — Issue comment with file paths, decisions taken, decision-debt items, links.
12. **`merge-when-green`** (inline) — invoke the canonical skill; prefer `pnpm pr:land <N>` for its full merge → Done → teardown → re-sweep tail. Per ADR-0007 §2.4 + §2.10, a positive Mode (a) verdict + green CI is sufficient; human-merge is not required.
13. **`report-task-outcome`** (inline) — the owner-facing closeout report. Read [../report-task-outcome/SKILL.md](../report-task-outcome/SKILL.md) at report time and write the report in its fixed shape: product-first lines, PR / migration / EARS identifiers only in trailing parentheses or the collapsed technical appendix.

## Output

- PR merged into `main`, branch deleted.
- Issue `#N` closed (auto-close via `Closes #N`) — reopened when acceptance still needs production ([run-task-lifecycle](../run-task-lifecycle/SKILL.md) step 7.1).
- Iteration summary comment URL recorded in the PR description.
- Any decision-debt items routed per the AGENTS.md §6 significance threshold — above-threshold as follow-up Issues (`decision-debt` + one `source:*` label), below-threshold as `DEBT.md` lines.

## Failure mode

- Skipping any of the three discipline gates (`run-iteration-end-checklist`, `request-mode-a-review`, `surface-decision-debt`) — process violation. This is the F-14 / F-15 / F-19 / F-21 pattern documented in G11 findings; the gate-artifact contract exists specifically to prevent silent skip.
- Bypassing `merge-when-green` / `pnpm pr:land`, or adding Phase-0 `--auto` — process violation per ADR-0008 §2.6 and the canonical merge skill.

## Related skills

- [../build-ui-from-design-system/SKILL.md](../build-ui-from-design-system/SKILL.md)
- [../read-relevant-adrs/SKILL.md](../read-relevant-adrs/SKILL.md)
- [../verify-base-ci-green/SKILL.md](../verify-base-ci-green/SKILL.md)
- [../run-iteration-end-checklist/SKILL.md](../run-iteration-end-checklist/SKILL.md)
- [../request-mode-a-review/SKILL.md](../request-mode-a-review/SKILL.md)
- [../respond-to-review/SKILL.md](../respond-to-review/SKILL.md)
- [../surface-decision-debt/SKILL.md](../surface-decision-debt/SKILL.md)
- [../write-iteration-summary/SKILL.md](../write-iteration-summary/SKILL.md)
- [../merge-when-green/SKILL.md](../merge-when-green/SKILL.md)
- [../report-task-outcome/SKILL.md](../report-task-outcome/SKILL.md)
