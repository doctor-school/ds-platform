---
title: "DS Platform — Release Cycle & Deterministic Context Freshness — Design [EN]"
description: "Establish a mature merge→release→deploy cycle (git tag + GitHub Release + GitHub Deployment record) and make a session's model of production reality DERIVED from that cycle at SessionStart via gh + a health probe, never hand-authored prose and never an in-repo dynamic file. Root-cause fix for #927: the lead groomed the backlog three times on a prod model three releases stale because 'what is shipped / current phase' lived as rot-prone text in AGENTS.md §1 and agent memory. Direction A (full cycle) approved by owner 2026-07-15; revised after an adversarial spec review (GO-WITH-CHANGES). §10 (2026-07-16, #996) closes the release-INITIATION gap: a changeset-less product/app-only wave got no release; the deploy-trigger policy is now the D+B hybrid and the agent-run deploy initiates the release at the deployed SHA (release == what shipped) — an AGENTIC step, not a human operator's. §10.12 (2026-12-10, #4645) moves the policy to continuous deployment of every green main, with an interim release-word rule until its guardrails land."
slug: release-cycle-context-freshness
status: Draft
lang: en
---

> **EN (this)** — tech-spec, EN-only (RU split is for product feature-specs only).

# DS Platform — Release Cycle & Deterministic Context Freshness — Design

**Date:** 2026-07-15 · **Revised:** 2026-07-16 (#996 — see §10)
**Status:** Draft — design locked in brainstorm 2026-07-15 (owner picked Direction A), then revised after an adversarial spec review that returned **GO-WITH-CHANGES** (two blockers fixed here: the L1 trigger, and the committed manifest → now record-in-GitHub only). **§10 (2026-07-16, #996)** is an amendment layered on top of the as-built #927 cycle (now CLOSED, shipped): it settles the **deploy-trigger policy** (the crux left unaddressed here) and moves release **initiation** from the Version-Packages merge to the agent-run deploy (Option A). §10 explicitly supersedes the release-initiation clauses of §0, §D2 and §3 (each carries a forward pointer); the record cycle (§D3/§D4), tag format (§D6), and topology (ADR-0012) are unchanged.
**Type:** Process + tooling design. Establishes a release/deploy record cycle and rewires session-context assembly to derive from it. Not an ADR (it does not re-decide deploy topology — ADR-0012 stands); it adds the release-record + context-derivation layer on top.
**Tracker:** GitHub #927 (root — rescoped from "flag stale §1" to "derive context from a real release cycle"). Child issues per §7 wave plan.
**Applies (not inherits):** ADR-0012 (deploy topology — 2-VPS docker-compose), the pre-pilot deploy-slice design (2026-07-02), AGENTS.md §1–§6.

---

## 0. Purpose and non-purpose

**Purpose.** Two coupled outcomes:

1. **A mature release cycle** — every merge to `main` flows through a deterministic `merge → version → tag + GitHub Release → deploy → Deployment record` chain, so "what shipped, when" and "what is deployed to prod, at which SHA" are **queryable machine-readable artifacts in GitHub**, not tribal knowledge or a one-shot chat message.
2. **Session context derived from that cycle** — at SessionStart the bootstrap **derives** the project's production reality (latest release, deployed SHA + date, merged-not-deployed delta) from the GitHub Release/Deployment records + a live health probe, and surfaces it. The always-on prose (AGENTS.md §1, agent memory) **stops asserting dynamic scope/phase** and instead points at the derived source.

**Root cause being fixed.** Session `5fbaaa9c` (2026-07-15) groomed the backlog three times on a "003-auth-only / pre-pilot / зачаточный DS" model that was three releases stale, because that model was hand-written prose in `AGENTS.md §1` + memory `reference_prod_deploy_reality`. Prose describing a **moving target** rots between owner corrections. Per Anthropic's own guidance (_Effective context engineering for AI agents_), dynamic state must be **fetched/generated just-in-time**, not baked into prompts/memory; Claude Code's `/doctor` actively strips from CLAUDE.md anything derivable from the environment. "What is in prod" is exactly that.

**Design invariant (from the review): no dynamic state lands anywhere static.** Not in prose, and not in a committed file either. The moving-target record lives ONLY in GitHub's canonical trackers (Releases, Deployments) + the live app (`/v1/health`). A session reads them at start; nothing to hand-maintain, nothing to rot.

**Non-purpose (explicitly out).** No change to the deploy **topology** (ADR-0012 stands: 2-VPS docker-compose; delivery at the time of this spec was `git archive` over SSH with no registry — superseded by `2026-10-16-release-pipeline-off-workstation-en.md`). No switch to a different deploy target. No npm publishing (packages remain `access: restricted`). No move off changesets for per-package changelogs. No CI-triggered automatic prod deploy — deploy stays an explicit, gated action; this original scope adds the **record + the un-skippable nudge**, not auto-shipping. **(§10 amendment, #996):** that action is **agentic, not a human operator's** — the agent dispatches the release under the deploy-trigger policy (§10.2). §10.12 (#4645) moves that policy to continuous deployment of every green `main` (model A), switched on once its guardrails land; until then the owner's word in chat triggers each release.

## 1. Current state (audited 2026-07-15)

- **Versioning:** changesets, `access: restricted`, all packages `private:true`. `release.yml` (push→main) runs `changesets/action`, maintaining the "Version Packages" bot PR; on its merge `changeset publish` runs but is a **no-op** (nothing published) → the action's `published` output is **always false** and it **never creates a git tag or GitHub Release**.
- **Tags / Releases:** **none exist** (`git tag`, `gh release list` both empty).
- **CHANGELOGs:** per-package `apps/*/CHANGELOG.md`, `packages/*/CHANGELOG.md` — version + PR/SHA + one-line scope, **no dates**.
- **Deploy:** `pnpm deploy:prod` (`tools/deploy/prod.mjs`) — manual local command. Preflight hard-requires a **clean tree** and ships **`origin/main`'s SHA** over SSH (tolerating `HEAD != origin/main`), tagging containers `ds-api:<sha>` etc. No CI trigger, no cron. The only durable deploy record today is the running container image tag (read back via SSH `docker inspect`) and the live `GET /v1/health → {version:<sha>}`.
- **Release notes:** `tools/deploy/release-notes.mjs` (#868) renders a Mattermost digest of `prevSha..newSha` product PRs — but was invoked only from the local `deploy:prod` path (operator workstation, not CI), where `secrets.MATTERMOST_WEBHOOK_URL` is absent, so it had **never actually fired**, and its output was **webhook-only, never persisted** (D3/D3a below resolve both).
- **gh token:** local token carries `repo` scope (covers `repo_deployment`); creating GitHub Deployments needs no extra auth.
- **Prose drift set:** `AGENTS.md §1` (enumerates surfaces + "no pre-pilot"); memory `reference_prod_deploy_reality`, `MEMORY.md` line, `project_infra_deploy_prepilot_recon`, `feedback_phase0_merge_gate_manual`. (Memory files that narrate pre-pilot **history** are NOT rewritten — only §1's live-scope assertion is; see D5.)
- **Bootstrap:** `tools/agent-bootstrap.ts` (SessionStart hook `pnpm bootstrap`) surfaces git/Issues/PR/spec state + a STALE-MAIN banner via the `main-sync.ts` seam; already fully network-dependent (every Issue/PR line is a live `gh` call) and hard-ruled never-throw/exit-0. Carries **zero** release/deploy-scope signal — the #927 gap.

## 2. Design decisions (technical forks resolved — post-review)

**D1 — Release granularity: repo-level release train, not per-package npm releases.** Private, deployed product, no npm consumers. Per-package changeset CHANGELOGs stay as the changelog mechanism, but the **release** a session/deploy reasons about is a single whole-repo cut: one tag + one GitHub Release per release. "What is deployed" is one app tree at one SHA, not N independently-versioned packages.

**D2 — Tag + GitHub Release trigger = the version-bump commit, NOT changesets-action outputs.** _(Review blocker 1.)_ Because every package is private/restricted, `changeset publish` is inert: `published` is always false and `hasChangesets` is false on every changeset-less push — neither is a usable "Version Packages just merged" signal. Instead, the L1 job triggers when the commit pushed to `main` **is the Version-Packages merge**, detected by the squash-commit subject beginning `Version Packages` (changesets' default PR/commit title; the repo squash-merges) — with a `package.json` version-delta check as a secondary guard. It then cuts one repo-level git tag + a GitHub Release with **GitHub auto-generated notes** (categorised via a new `.github/release.yml`, which does not exist yet and W3 creates). GitHub stamps the Release date + immutable tag — fixing "no dates" for free. Auto-notes diff "since the previous release," so the **first** release needs a baseline (W0).

> **Superseded by §10.5 (#996, 2026-07-16) for the _initiator_.** The Version-Packages-merge **trigger** described here does not reliably fire for a **changeset-less** product/app-only wave (no changeset → no `Version Packages` commit → no cut), so such a wave never initiates a release (#994 was the surfacing case). §10.5 moves release **initiation** to the agent-run `deploy:prod` (Option A): the deploy cuts `release-YYYY.MM.DD-n` at the **deployed** SHA (release == what shipped), reusing this section's tag-id + `--generate-notes` machinery. The `release-YYYY.MM.DD-n` **format** (§D6), the auto-notes categories (`.github/release.yml`), and `cut-release.mjs`'s pure seams are unchanged; only _what triggers the cut, and at which SHA_ changes.

**D3 — Deploy record lives in GitHub, not in the repo.** _(Review blocker 2 — the committed manifest is dropped.)_ On a successful `deploy:prod`, the tool creates a GitHub **Deployment** (`environment: production`, `ref = deployed sha`) + a `deployment_status` (`success`, `log_url` = health URL, `description` = the release-notes summary), and **persists the Mattermost release-notes payload into that Deployment** (as the description/body). There is **no committed `deployed.json`**: committing from a deploy that ships `origin/main` would push to `main` outside the PR/CI convention, is undefined when run from a maintenance branch, and creates a self-referential "+1 ahead of deployed SHA" delta. GitHub is already the canonical moving-target store and the bootstrap is already network-dependent, so an in-repo mirror buys ~nothing and costs those hazards.

**D3a — the Mattermost chat digest is fired from CI off that `success` status, not from `deploy:prod` (#968), and is anchored on the previous RELEASE TAG (#975).** The aggregated digest (#868) is a DEPLOY event, and `deploy:prod` ships from the operator workstation, not CI, where `secrets.MATTERMOST_WEBHOOK_URL` does not exist — so it had never fired (the interim `.env.local` fallback, #950, was a crutch that duplicated the secret onto the operator box and silently skipped when absent; it is retired). The `deployment_status: success` the deploy records (D3) is exactly the trigger: `.github/workflows/release-digest.yml` fires on it for `environment: production` (plus a manual `workflow_dispatch` with an optional `sha` input — empty resolves to the current prod deployed SHA, else HEAD — to re-fire a missed digest), and posts via the ONE `release-notes.mjs` render+POST seam (`tools/ci/post-release-digest.mjs`) — where the webhook secret already lives. The **prev-sha** is the commit of the latest `release-*` tag that is a **strict ancestor** of the deployed sha (a tag AT the sha is excluded), ordered by the tag's `release-YYYY.MM.DD-<n>` date + same-day ordinal (`git tag --list 'release-*' --merged`); with **no prior release tag** the baseline is the repo-root first commit, so the range is the full history — matching the GitHub Release's own `--generate-notes` "since the previous release" (D2). Anchoring on the previous _Deployment_ instead (the pre-#975 design) made the **inaugural** digest empty: the prior deploy already carried all product work, so the deploy-to-deploy delta was tooling-only and the digest wrongly read "no user-facing changes" while the Release notes listed the whole history. A digest a release announces must describe **that release**, the same range as its Release notes. The deploy RECORDS; CI POSTS. Webhook is CI-secret-only; `--dry-run` renders offline. Non-fatal: a post failure WARNs, never fails the workflow.

**D4 — Context derivation (layer 3, the rescoped #927).** `tools/agent-bootstrap.ts` gains a **`## Project reality`** section, derived (never authored) from three live sources with graceful degradation:

- **What's deployed** — the latest `production` GitHub Deployment (`gh api`), cross-checked against **`GET /v1/health → {version:sha}`** (the running container = ground truth). Deployment = recorded intent; health = reality. If they disagree, or the Deployment is missing while health has a SHA, the section flags it loudly.
- **What shipped** — the latest GitHub Release (tag + date). For the **cumulative scope** (what the product _spans_, the thing that actually went stale — not just what last changed), the section points at `gh release list` / the Releases page as the authoritative shipped-history, rather than trying to auto-enumerate surfaces from a single delta.
- **The gap** — the merged-but-not-deployed delta: `git log <deployedSha>..origin/main` product-PR count, so a session sees "N product changes merged, NOT yet on prod" (the #904 blind spot made visible, and the un-skippable "deploy me" nudge).

It follows the `main-sync.ts` pattern exactly: an I/O **probe** seam (`gh`/`git`/health) → a **pure classifier** `evaluateProjectReality` (no I/O) → **message formatters**, unit-tested with fabricated probes. Path handling reuses the existing normalizers (`isSharedMainTree`, `encodeProjectSlug`).

**D5 — Purge the live-scope assertion from `AGENTS.md §1`; a single positive-invariant guard.** _(Review shrank this.)_ §1 loses its enumerated surface list + phase claim and keeps only the **stable rule**: "production is live; never tell the owner 'no production'; the authoritative deployed scope is the derived `## Project reality` bootstrap section + GitHub Releases/Deployments — never inferred from these docs." The guard-test asserts the **positive invariant** (that pointer sentence is present in §1) rather than blocklisting an open-ended set of stale phrasings, and is scoped to `AGENTS.md §1` only. It does **not** scan memory files (they legitimately narrate pre-pilot history). Memory `feedback_no_dynamic_release_state_in_prose` records the rule for authors.

**D6 — Release-train id.** Tags use `release-YYYY.MM.DD-<n>` (date + same-day ordinal), monotonic, human-legible, decoupled from per-package semver (which continues under changesets). The GitHub Release title mirrors the tag. The production GitHub Deployment references the release tag it shipped (in its `description`/payload).

## 3. Architecture — the three layers

> **§10.7 (#996) revises this diagram's initiation edge.** Under the §10.5 amendment the repo-level release is cut by the **agent-run `deploy:prod`** at the deployed SHA — not by the `Version Packages` merge — and "human runs `pnpm deploy:prod`" below becomes "**agent** runs `pnpm deploy:prod`" under the D+B trigger policy (§10.2). The three-layer decomposition (L1/L2/L3) is otherwise unchanged; L1 relocates from the merge event to the deploy pipeline. See §10.7 for the revised flow.

```
 merge PR ──► release.yml (changesets/action) maintains "Version Packages" PR
                 ▼
   merge "Version Packages" PR  (squash subject "Version Packages…")
                 └─► [L1] release.yml job: cut tag release-YYYY.MM.DD-n
                          + GitHub Release (auto-notes since prev release)
                 ▼
   human runs `pnpm deploy:prod`  (unchanged topology; ships origin/main)
                 │  on success (all non-fatal to the deploy):
                 ├─► [L2] gh: create GitHub Deployment(production, sha) + status(success)
                 └─► [L2] persist release-notes payload INTO the Deployment (+ Mattermost)
                 ▼
   next SessionStart ──► `pnpm bootstrap`
                 └─► [L3] ## Project reality  (derived via gh + health; never prose/file):
                          latest release tag+date · deployed sha (Deployment ⋈ health) ·
                          merged-not-deployed delta · reconcile flag on mismatch
```

**Unit boundaries (each independently testable):**

- `L1` — a job in `release.yml` + a small `tools/release/cut-release.mjs` (pure tag-id/next-ordinal assembly seam + `gh release create` I/O) + a new `.github/release.yml` (auto-notes categories).
- `L2` — additions to `tools/deploy/prod.mjs` + a new `tools/deploy/deployment-record.mjs` (pure `buildDeploymentPayload()` + `gh api` Deployment I/O seam). No repo write.
- `L3` — a new `tools/project-reality.ts` (probe → `evaluateProjectReality` pure classifier → formatters), wired into `agent-bootstrap.ts`; mirrors `main-sync.ts`.
- `D5` — §1 edit + one positive-invariant guard-test.

## 4. Data flow & contracts

- **GitHub Deployment (the record):** `POST /repos/{o}/{r}/deployments` `{ ref:<sha>, environment:"production", auto_merge:false, required_contexts:[] }` → `POST …/deployments/{id}/statuses` `{ state:"success", log_url:<healthUrl>, description:<release-notes summary incl. releaseTag> }`. Queryable by any session via `gh api "…/deployments?environment=production&per_page=1"`.
- **`## Project reality` bootstrap section** (example):
  ```
  ## Project reality (derived from GitHub Releases/Deployments + /v1/health — never edit docs to state this)
  - Latest release: release-2026.07.15-1 (2026-07-15)
  - Deployed to prod: b9d81e6 (2026-07-15) — health ✓ matches Deployment record
  - Merged since deploy: 3 product PR(s) NOT yet on prod — run `pnpm deploy:prod` to ship.
  - Full shipped scope: see `gh release list` (cumulative), not this line.
  ```
- **Reconcile flag** fires — a loud, non-crashing banner — when: the production Deployment is missing but health reports a SHA ("deployed but unrecorded — the record cycle was skipped"); Deployment SHA ≠ health SHA ("record disagrees with reality"); or neither source is reachable ("prod-reality could not be derived — check GitHub Releases/Deployments before stating scope"). Bootstrap hard-rule: always exit 0.

## 5. Error handling

Every new seam obeys the bootstrap/main-sync hard rule: **never throw, always degrade to a printable banner + exit 0.** L3 degradation order: GitHub Deployment (via `gh`) → `/v1/health` (ground truth) → GitHub Release only → a "reality-source unavailable" banner. `deploy:prod`'s new record steps are **non-fatal** to the deploy itself (a deploy that shipped but failed to record must **warn**, not roll back) — mirroring how `release-notes.mjs` is already non-fatal. The L1 job failing to cut a tag must not break `release.yml`'s existing version-PR maintenance.

## 6. Testing

Vitest, `tools/lint/guard-tests/*.spec.ts` (convention: `*.spec.ts`). Each layer's **pure** seam is unit-tested with fabricated inputs — no git/FS/network — exactly as `main-sync.spec.ts` drives `evaluateMainSync`:

- `evaluateProjectReality` — deployed⋈health agree / disagree / Deployment-missing-but-health-present / all-unreachable / merged-not-deployed-delta; platform-agnostic paths.
- `buildDeploymentPayload` — payload shape from (sha, releaseTag, notes summary); ISO stamp shape.
- `cut-release` — tag-id format `release-YYYY.MM.DD-n`, same-day ordinal increment off the existing tag list.
- Guard-test (D5) — asserts `AGENTS.md §1` contains the positive pointer-sentence invariant (not a blocklist).

Integration smoke of the `gh`/SSH/health seams is manual (owner-run), consistent with deploy tooling today.

## 7. Wave plan (decomposition — single critical path; each wave its own child issue under #927, its own PR(s), Mode-a review, CI-green merge)

- **W0 · Baseline (unblocks everything; tiny, mostly one-time).** Freeze the `release-YYYY.MM.DD-<n>` tag format; cut a **baseline GitHub Release + tag** on the current `origin/main` head; probe `/v1/health` for the currently-deployed SHA and register a **baseline `production` GitHub Deployment** for it. Rationale: L1 auto-notes need a previous release to diff against, and L3 needs a record to read — without a baseline the first `## Project reality` is empty. No app-code touch.
- **W1 · L3 context derivation + §1 purge + guard (the recurrence-killer; #927 core).** `tools/project-reality.ts` + `evaluateProjectReality` tests + bootstrap wiring; D5 §1 edit + the positive-invariant guard-test; write memory `feedback_no_dynamic_release_state_in_prose` (already done this session). Depends on **W0** (reads its baseline). Delivers the owner-visible fix first.
- **W2 · L2 deploy record (makes it self-sustaining going forward).** `tools/deploy/deployment-record.mjs` + `buildDeploymentPayload` tests + wire into `prod.mjs`; persist release-notes into the Deployment. Touch-set `tools/deploy/*` — disjoint from W1; parallelisable after W0.
- **W3 · L1 tag + GitHub Release automation.** `release.yml` job (version-bump-commit trigger) + `tools/release/cut-release.mjs` + `.github/release.yml`. Touch-set `.github/` + `tools/release/*` — disjoint from W1/W2; parallelisable.
- **W4 · docs + skills.** `/wrap` deploy checkpoint, a new `/deploy` runbook skill, `AGENTS.md §2` versioning note, `tools/deploy/README.md`. **Sequenced after W1** (both edit `AGENTS.md` — W1 §1, W4 §2 — so serialise to avoid a conflict).

Dependency edges: `W1 blocked_by W0`; `W4 blocked_by W1`; `W2`, `W3` blocked_by nothing but land the sustaining automation (run after/alongside W0→W1). No orphan issues; all children of #927.

## 8. Acceptance criteria (rolls up the original #927 AC, corrected)

- [ ] A session's `pnpm bootstrap` prints a `## Project reality` section derived from the GitHub production Deployment + `/v1/health` + latest Release — no hand-authored scope prose, no committed dynamic file.
- [ ] `AGENTS.md §1` no longer enumerates live deploy scope/phase; it points at the derived section; a guard-test asserts that pointer invariant.
- [ ] `deploy:prod` records each successful deploy as a GitHub Deployment + status, with the release-notes payload persisted into it (not chat-only).
- [ ] Merging the "Version Packages" PR cuts a git tag + GitHub Release with dated auto-generated notes (triggered by the version-bump commit, not changesets-action `published`).
- [ ] The bootstrap surfaces the merged-but-not-deployed delta and flags a Deployment-vs-health mismatch (the #904 blind spot made visible).
- [ ] A baseline release + baseline production Deployment exist so the first derived `## Project reality` is non-empty.
- [ ] Every new seam has a pure-classifier unit test with platform-agnostic paths; nothing throws at SessionStart.
- [ ] Memory `feedback_no_dynamic_release_state_in_prose` documents the "no dynamic state in prose (or committed files)" rule.

## 9. Open questions / deferred

- **Auto-deploy-on-merge:** deferred. Once the record cycle exists, a gated auto-deploy is a small follow-up — tracked separately, not in this spec. **(Update, #996):** the _trigger_ question is now answered — **not** auto-on-merge (model A, still rejected), but **D+B**: the agent _initiates_ the deploy on a releasable-unit signal, under a standing owner authorization with a circuit-breaker (§10.2). **(Update, #4645):** continuous deployment of every green `main` is now the policy (§10.12), switched on once its migration guard, automatic rollback and `AUTO_DEPLOY` kill switch land.
- **Surface inventory:** if a session ever needs a precise "what does the product span" beyond `gh release list`, deriving it from the deployed app's route/nav manifest is a future option — out of scope here; the cumulative Releases list is the interim answer.

---

## 10. Release initiation & deploy-trigger policy (amendment — #996, 2026-07-16)

> **This section is an amendment layered on the as-built #927 cycle** (§1–§9, shipped and CLOSED: #939/#942/#943/#944/#968/#975). It supersedes only the release-**initiation** and deploy-**trigger** clauses called out by the forward pointers in §0, §D2, §3. Everything else — the GitHub Deployment record (§D3), the `## Project reality` derivation (§D4), the Mattermost digest anchoring (§D3a), the `release-YYYY.MM.DD-n` tag format (§D6), and the deploy **topology** (ADR-0012) — is unchanged. **Tracker:** #996. **§10.12 (#4645, 2026-12-10)** amends §10.2–§10.4 and §10.7: continuous deployment of every green `main`, with an interim release-word rule.

### 10.1 The gap this closes (verified 2026-07-16)

The #927 cycle records and derives correctly, but it never answered **what triggers a prod deploy**, and its release **initiator** silently skips a whole class of waves:

- **Release notes are not the hole.** `cut-release.mjs` uses GitHub `--generate-notes`, which sweeps **all** merged PRs in the range (app-only included). Notes are complete whenever a release is cut.
- **The trigger is the hole.** `release.yml`'s `tag-release` job fires only `if: startsWith(head_commit.message, 'Version Packages')` (§D2) — a commit the changesets bot produces **only if ≥1 changeset exists**, and `cut-release.mjs`'s secondary guard additionally requires a `package.json` version delta. A **product/app-only wave with no changeset** (apps are `private:true` but **versioned** and **not** in changeset `ignore`, so they _can_ carry changesets — they just often don't) therefore **never initiates a release**. It is only swept into the _next_ release when some unrelated changeset-bearing PR triggers a cut.
- **Evidence.** PR #994 (portal app-shell, 008) merged `d565767` to `main` with **no changeset** → no `release-*` of its own; it reaches prod only via the deploy `Deployment` record + Mattermost digest, never a GitHub Release. Changeset authoring is an **unenforced convention** (`AGENTS.md §2`), so nothing caught it. As of 2026-07-16 prod (`447c3c5`) is behind `main` (`d565767`), and #994 sits **unreleased + undeployed**.
- **The agentic-ownership defect.** Several docs frame release-cutting + deploy as a **human "operator"** step (`repo-conventions.md`, `run-prod-deploy/SKILL.md`, `AGENTS.md`, this spec's §0/§3). Per owner (2026-07-16) that is itself part of the bug: cutting tags/notes/Releases **and** deploying is the **agent's** responsibility, with the human as a circuit-breaker, not the operator.

> **Do not "fix" the symptom by rushing #994 into a release/deploy.** The fix is the model below (owner directive 2026-07-16). #994's pending-deploy delta stays deferred until the §10.5 trigger lands.

### 10.2 Deploy-trigger policy — D + B hybrid, moving to continuous deployment (owner-decided 2026-07-16, verbatim "Да, фиксируй D+B"; continuous deployment 2026-12-10, §10.12)

This is the **north star**, upstream of the tag-cut mechanism (§10.5). A live platform with real users cannot deploy "из пустоты" — there must be a defined rollout policy. The 2026-07-16 policy was a hybrid of two candidate models (the full candidate set — A continuous / B owner-commanded / C cadence-train / D releasable-unit — is recorded in #996). §10.12 (#4645) moves it to A — every green `main` ships — behind three guardrails, with the interim word rule below until they land:

- **D (feature completion) — the proposal (interim).** The agent proposes a production release when a feature is done: it reports the feature, the owner's word releases it — one proposal per feature, never one per PR. The merged-not-deployed delta the bootstrap surfaces (§D4, `## Project reality`) is information about what the next release ships. The agent prepares, dispatches and verifies the release; nobody else runs a step.
- **B (owner circuit-breaker) — the trigger (interim).** Until auto-deploy is switched on (§10.12, #4651), a production release is triggered by the owner's word in chat. The agent dispatches the release workflow `deploy-prod.yml` with that word verbatim as `owner_quote`, and the quote is recorded in the release's GitHub Deployment (release-pipeline spec `2026-10-16-release-pipeline-off-workstation-en.md` §3 item 3). Under continuous deployment the trigger is a green `main` and the record cites §10.12 instead. A rollback is not a release: when a release visibly broke production the agent rolls it off with `deploy-prod.yml` `mode=rollback` and a `reason`, without an owner word, and reports to the owner at once (owner decision 2026-10-22); a database restore still needs the owner's word. Nor is an incident redeploy: when a prod health probe is red the agent recreates the live SHA with `mode=redeploy` without a fresh owner word, quoting the standing authorization in `owner_quote`, and reports the cause to the owner (owner decision 2026-10-28, «redeploy разрешаю»); an env-change redeploy still needs the owner's word.

**What the word covers (owner decisions 2026-11-17, #4109, and 2026-12-10, #4645).** The word has a position in time, not a duration or a scope to re-judge: it ships the **green release candidate at dispatch time** — the `pnpm release:lane` candidate (the newest `main` SHA with `stage-suite` success that registry retention keeps) — which is everything merged before the word and during the preparation. The target is never `main`'s head: under parallel merges the `stage-main` concurrency group replaces an older pending `stage.yml` run with a newer one, so intermediate SHAs never get a `stage-suite` status. When the candidate advanced between the word and the dispatch, the agent dispatches the newer candidate with the same `owner_quote` and names the PRs merged after the word in the post-release report — no class re-judgement, no re-ask. Any session that holds the word dispatches; none waits for another session to ask, and a peer's merge after the word does not void it. With no green candidate or a failed gate (§10.4) the release holds, the agent reports the failing gate, and the release ships on the same word when the hold clears. The word does not cover the break-glass exceptions or a non-expand migration (§10.12).

**The unit of a deploy is the whole `deployedSha..<target>` delta, not just the trigger** (target = the `pnpm release:lane` candidate). A release ships one SHA of `main` with everything merged before it (§1), so every PR in `deployedSha..<target>` ships together and the mechanical gates (§10.4) apply to the **entire range**. Readiness is therefore decided at merge — Mode (a), Stage-B, `Release-requires` (§10.3): a half-ready PR is not merged, because the next release ships it. Corollary: keep `main` continuously shippable.

**Uncertainty is resolved before merge.** A risk question (§10.3) is answered by review, Stage-B and bounded authorized investigation before the PR merges; a release never re-judges it. A failed gate holds the release; the release path has no gate bypass (break-glass exceptions: §10.4, §10.11).

### 10.3 Merge-time risk review (the former change-class taxonomy)

Until #4645 this table classed the whole deploy range as standing-auth or escalate and decided what a release proposal stated. A release no longer re-judges its range (§10.2, §10.12): each risk is checked before its PR merges, where the right-hand column says, and only the mechanical holds of §10.4 stop a release.

| Signal in a PR                                                                                                                  | Where it is checked before merge                                                                                                                                                             |
| ------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **App/UI-only**, behavioural or visual, no DB migration                                                                         | Stage-B GO by change tier (`.claude/rules/change-tiers.md`); a batched gate holds the release (§10.10). An app rollback (`mode=rollback`) reverts it with no DB concern.                     |
| **Additive backend** with an **expand-only, backward-compatible migration** (new nullable column / table / index)               | Mode (a) confirms expand-only (prior app code still runs on the new schema); the release's migration rehearsal and pre-migrate pgbackrest checkpoint (deploy step 4) anchor a restore.       |
| **Docs / content / tooling** that only affects build-time or non-prod surfaces                                                  | CI.                                                                                                                                                                                          |
| **Contracting / destructive / data-backfill migration** (dropped or renamed column, type narrowing, non-reversible data change) | Mode (a), the owner's word for that migration (§10.12; migration guard #4649) and the contract-migration gate (`run-prod-deploy` checklist item 4). An app rollback would need a DB restore. |
| **Auth / payment / medical-record / PII-touching** runtime flows                                                                | Ask tier with Mode (a) before merge; a real-stack test of the key journey (AGENTS.md §6, regression coverage).                                                                               |
| **Breaking API / SDK-consumer** change (removed/renamed export, changed signature or field semantics)                           | Mode (a); a `major` changeset (repo-conventions → Bump letter).                                                                                                                              |
| **Infra / topology / deploy-tooling / secret / config** change, or the **data-prod** plane beyond an additive migration         | Ask tier with Mode (a); a precondition that must hold before shipping is `Release-requires: #N` (§10.10).                                                                                    |
| A PR **not yet Stage-B GO**                                                                                                     | Not merged, or merged as `Stage-B: batched at #<gate>`, which the release gate holds until the gate closes (§10.10).                                                                         |

The former "first deploy after a long gap" row is gone: under continuous deployment the delta stays small, and an accumulated range is held only by its mechanical gates.

### 10.4 Release-readiness checklist (the holds every release passes)

Every release — dispatched on the owner's word in the interim, automatic under continuous deployment (§10.12) — passes this checklist over the **whole deploy range** (`deployedSha..<target>`, target = the `pnpm release:lane` candidate). It reuses and is anchored on the **`deploy-checklist`** skill (`engineering:deploy-checklist`); this is the release-cycle-specific instantiation:

1. **Range enumerated** — the merged-not-deployed product PRs are listed (bootstrap `## Project reality` delta + `git log <deployedSha>..<target>`), and the post-release report names them.
2. **All Stage-B GO** — every `user-facing` PR in the range records `Stage-B: GO` (or `Stage-B: N/A (no visual surface) — lead-certified`). A missing verdict = **hold** (such a PR should not have merged — §10.3).
3. **CI green at the deploy SHA** — `gh api …/commits/<sha>/check-runs` green for the target SHA (the release pre-flight hard-requires this; the checklist confirms it before the dispatch).
4. **Migrations safe** — every migration in the range is **expand/contract** (backward-compatible); a contracting/destructive/backfill migration ships only on the owner's word for that migration (§10.12; migration guard #4649). The pre-migrate pgbackrest `incr` checkpoint the release takes is the restore anchor.
5. **Rollback ready** — the rollback mode of `deploy-prod.yml` reaches the previous release (a target among the latest 3 `release-*` Releases, its recorded images pulled again by digest) and the DB is untouched by an app rollback (guaranteed by step 4's expand/contract).
6. **Target on `main`** — the target is a full SHA contained in `main`; the release workflow ships exactly that commit's codeload tree and runs the record code of `main`, so no workstation checkout takes part (the release pre-flight refuses any other SHA).
7. **No live broadcast in progress (эфир gate).** The `<60s` container recreation of a `docker compose up -d` deploy (ADR-0012 §Consequences — no built-in rolling update; blue-green is a pilot trigger, not yet automated) interrupts in-flight API calls and any `api → Centrifugo` publishing during the window — a viewer inside a live webinar room can see a stall/reconnect. So a deploy **must not run while a webinar broadcast is live**, regardless of content — this is a **timing** gate (even an app-only change waits). Concretely: the session checks for an active room/broadcast before shipping (query the webinar/room live-state, e.g. Centrifugo presence or the room service's "live" flag); if one is live, the deploy **holds** until it ends, or — for a non-urgent change — binds to the ADR-0012 §5 maintenance window (02:00–06:00 MSK). An **urgent** fix that must ship mid-broadcast is a break-glass exception: surface "эфир live — ship X now anyway? (viewers may blip)"; the release workflow has no override, so it ships only through break-glass `pnpm deploy:prod --allow-live-broadcast` on the owner's explicit go. (Detection wiring — shipped by T2, §10.8: `pnpm deploy:check-live`, a read-only probe of the public upcoming-broadcasts listing (`GET /v1/public/events`, any item with `state: "live"`), wired into the release pre-flight as a fail-closed hold — `LIVE`/`UNKNOWN` both refuse.)

8. **Release gate clear (§10.10).** No OPEN global `release-blocker` Issue, no OPEN prerequisite declared by a selected PR's `Release-requires: #N, #M`, and no selected PR's OPEN batched Stage-B gate. Enforced mechanically by the release pre-flight (`tools/deploy/release-gate.mjs`, #1662/#2187), fail-closed on UNKNOWN; the release workflow has no bypass, and the only one is break-glass `pnpm deploy:prod --release-gate-exempt "<reason>"` on the owner's explicit go, loudly printed, never a convenience.

9. **Stage `main` suite green on the target SHA.** Environment-level risk (prod build, real IdP, real-shaped data) is covered once per release on the shared stage `main` slot (staging tech spec C7). For a target from `main`, Actions runs it: `stage.yml` converges the `main` slot on every `main` push, runs the full `e2e:stage main --expect-sha <sha>` and posts the `stage-suite` commit status on the SHA; the release pre-flight requires that status `success`, and a missing, pending or red status refuses (release-pipeline spec `2026-10-16-release-pipeline-off-workstation-en.md` §3 item 3). A `--ref` hotfix target (break-glass, §10.11) is no `main` push, so `pnpm deploy:prod` runs the check itself (`tools/deploy/stage-main-check.mjs`, #2701): it converges the `main` slot to the target with `stage:slot up main --ref <sha>` and runs the full `e2e:stage main --expect-sha <sha>` from a clean detached checkout of that SHA, with `E2E_GREP` cleared and `CI=1` (forbid-only). A slot that does not serve the target, a narrowed run or a red suite refuses the deploy, fail-closed; that run writes nothing to GitHub — the deploy log is the record. The only bypass is the same owner-approved `--release-gate-exempt "<reason>"` as item 8.

A release ships when 1–9 pass — on the owner's word in the interim (§10.2 B), automatically under continuous deployment (§10.12); a failed item holds it until it clears, never a question. A failed gate holds the dependent deployment, not useful authorized diagnosis/preparation. The owner's release word does not waive failed CI, live-broadcast holds or destructive-action gates: any supported exception is break-glass and needs the owner's explicit go for that exception. Answer status/clarification questions and continue; they do not cancel the release. When useful authorized work is exhausted, explicitly wait for the exact decision/event needed. Completion requires the requested deployment and verification evidence, not a merge or report.

### 10.5 Release-cut mechanism — **Option A** (the agent-run deploy initiates the release)

**Confirmed: Option A.** The release itself is the release **initiator**: the release workflow `deploy-prod.yml` (and its break-glass twin `pnpm deploy:prod`). On a successful deploy it cuts **one** repo-level release at the **deployed SHA**:

- **What is cut.** `release-YYYY.MM.DD-n` (§D6 format, unchanged) with GitHub `--generate-notes` diffed **since the previous `release-*` tag** — reusing `cut-release.mjs`'s `nextReleaseTag` + its create seam (`gh api -i` to `releases/generate-notes` and `releases`, so a refused call leaves its status, request id and accepted permissions). **Release == what shipped**: the tag sits exactly at the SHA now live on prod.
- **Where it hooks.** In the workflow's record step (`tools/deploy/release-runner.mjs record`; on break-glass, the same step of `tools/deploy/prod.mjs`), **before `recordDeployment`**. Cutting the release first means the subsequent GitHub Deployment record (§D3) references the **freshly-cut** tag: the record takes the cut's own result (the new tag, the tag already at the SHA on a redeploy, or untagged when the cut failed), never the repository's newest tag, which would name a _stale_ release of another SHA. Order: **deploy succeeds → cut release at deployed SHA → record Deployment(refs new tag, carrying the owner quote) → the workflow calls the Mattermost digest** (`release-digest.yml` `workflow_call`: a record written with `GITHUB_TOKEN` starts no `deployment_status` run).
- **Guard change (drop the version-delta gate for this path).** `cut-release.mjs:102-110` skips unless the HEAD commit bumps a `package.json` `version`. A changeset-less wave has **no** version delta, so this guard is exactly what suppresses its release — it must **not** gate the deploy-initiated cut. It is replaced, for this path, by a **non-empty-range guard**: cut **only if the deployed SHA is a strict descendant of the latest `release-*` tag** — i.e. the git range **`latestReleaseSha..deployedSha`** (commits reachable from the deployed SHA but not from the latest release tag) is **non-empty**. (Note the order: `A..B` is "in B, not in A"; a normal forward deploy has new commits _after_ the last release, so the last-release tag is `A` and the deployed SHA is `B`. `git rev-list --count latestReleaseSha..deployedSha > 0`, equivalently `git merge-base --is-ancestor latestReleaseSha deployedSha` AND the two SHAs differ.) A redeploy of an already-released SHA (the two SHAs are equal → empty range), or a deploy with nothing new since the last release, **skips green** (no empty release). `nextReleaseTag`'s same-day ordinal handles multiple releases per day.
- **Target the deployed SHA, not a checkout's HEAD.** The cut passes the **deployed** SHA (the SHA the release fixed at pre-flight) as `--target`, so the tag lands on what shipped whatever checkout runs the cut.
- **Retire the Version-Packages-merge trigger for the repo-level release.** With the deploy as the sole initiator, `release.yml`'s `tag-release` job (§D2) would otherwise cut a **second**, _ahead-of-prod_ release at merge time — two releases for overlapping ranges, and a "latest release" that is not what's deployed. So the `tag-release` **trigger is retired** (the job is removed or its `if:` gutted). The changesets **`release` job stays** — it maintains per-package `version` bumps + `CHANGELOG.md` (the §D1 changelog mechanism); only the repo-level **release cut** moves to deploy time. Per-package changesets remain the changelog SSOT; the repo-level release binds to the deploy.
- **Digest compatibility (unchanged).** The CI Mattermost digest (§D3a, #975) anchors `prev-sha` on the previous `release-*` tag that is a **strict ancestor** of the deployed SHA — it **excludes** a tag _at_ the deployed SHA. Cutting the release _before_ the Deployment record therefore leaves the digest's range identical to the Release's own `--generate-notes` range: both "since the previous release". No change to `post-release-digest.mjs` is required by Option A.

**Rejected alternatives (per #996, restated for the record):**

- **B — a standalone `release:cut` command the agent must remember.** Rejected: same forget-to-run failure mode as the unenforced changeset. Initiation must ride on an action the agent already takes (the deploy), not a separate ceremony.
- **C alone — an "app-changeset" CI guard as the initiator.** Rejected as the _initiator_: the empty-changeset trick still trips `cut-release.mjs:105`'s version-delta guard, and a guard cannot _cut_ a release. A soft CI guard nudging a changeset / `## Product note (RU)` on user-facing app PRs is retained **only** as complementary **CHANGELOG hygiene** (§10.8, optional), never the release trigger.

### 10.6 Agentic ownership — no human "operator"

Cutting tags/notes/GitHub Releases **and** deploying is the **agent's** job (owner, emphatic, 2026-07-16). The agent prepares the release, proposes it, dispatches `deploy-prod.yml`, polls it and verifies the result; the release, the cut, the Deployment record and the digest run in Actions. The owner's word in chat is the trigger (§10.2 B), not an operator step: the owner runs nothing. The workstation command `pnpm deploy:prod` is break-glass only, run under the owner's offline `breakglass` key (hotfix `--ref`, `--rollback`, the gate exceptions). **ADR-0012 is left as-is** — its "operator" hits are the _tool-choice_ sense (who picks Coolify vs Dokploy), not a release-deploy actor claim (confirmed by read, 2026-07-16); and it is live-in-prod topology, amended only via an ADR-revision if ever.

### 10.7 Revised flow (supersedes §3's initiation edge)

```
 merge PR ──► release.yml (changesets/action) maintains "Version Packages" PR
                 └─► on its merge: per-package version bump + CHANGELOG.md   (changelog SSOT — §D1, KEPT)
                     (the tag-release job's repo-level cut is RETIRED — §10.5)
                 ▼
 merge PR ── readiness decided here: Mode (a), Stage-B, Release-requires (§10.3)
                 ▼
 green main (stage-suite success) ──► release-readiness holds (§10.4) wait, never ask
                 │
                 ├─ continuous deployment (§10.12, AUTO_DEPLOY on) ─► `deploy-prod.yml` dispatched; the record cites §10.12
                 └─ interim: feature done → report → owner's word ─► agent dispatches `deploy-prod.yml -f sha=… -f owner_quote=…`
                 │  (sha = the `pnpm release:lane` candidate at dispatch; no re-ask — §10.2)
                 │  (ADR-0012 topology unchanged; the box-side release driver runs every box step)
                 │  after a terminal status:
                 ├─► [L1'] on success: cut release-YYYY.MM.DD-n at the DEPLOYED sha (--generate-notes since prev release-*)
                 ├─► [L2]  gh: ONE Deployment(production, sha) + status (success | failure | error)  ⟵ refs the fresh tag, carries the quote
                 └─► [L2]  release-notes payload INTO the Deployment; on success the workflow calls the digest
 broke prod ──► `deploy-prod.yml -f mode=rollback -f sha=… -f reason=…` (no owner word; automatic on red smoke/health once #4650 lands) ──► reports to the owner
                 ▼
 next SessionStart ──► `pnpm bootstrap` ──► [L3] ## Project reality (latest release == deployed sha; delta = what the next release ships)
```

The three testable units are unchanged in shape (§3); **L1 relocates** from a `release.yml` job on the merge event to a step of the release (`release-runner.mjs record`), and its guard changes from version-delta to non-empty-range (§10.5).

### 10.8 Tooling decomposition (the #996 issues — opened blocked_by this spec on `main`)

Each is a `tooling` Issue, full fields, `blocked_by` this spec landing on `main` (the spec is the contract they implement). Single critical path:

- **T1 · Option-A release-cut on deploy (core).** `prod.mjs`: add the cut step before `recordDeployment`, targeting the deployed SHA. `cut-release.mjs`: add a deploy-initiated entry that takes an explicit `targetSha` and swaps the version-delta guard for the non-empty-range guard (keep the pure `nextReleaseTag`/`parseReleaseTag` seams + their unit tests). `release.yml`: retire the `tag-release` trigger. **Atomically** carries the §10.6 _mechanism_ doc edits (`repo-conventions.md`, `AGENTS.md §2`, `run-prod-deploy/SKILL.md`, `tools/deploy/README.md` release-record table). Pure-seam unit tests (non-empty-range guard; target-SHA plumbing) per §6.
- **T2 · D+B trigger operationalisation.** Encode the release-readiness checklist (§10.4) + change-class taxonomy (§10.3) into the `run-prod-deploy` skill and/or the `deploy-checklist` skill so a session executes them deterministically; wire the bootstrap `## Project reality` delta as the explicit D-trigger detection signal (surface "releasable unit ready — standing-auth | escalate" rather than a passive cue); and wire the **live-эфир detection** for §10.4 item 7 (query the webinar/room live-state — Centrifugo presence or the room service "live" flag — and hold/escalate a deploy while a broadcast is live). Doc/skill + a read-only live-state probe; no prod-code risk. Shipped (#1000): the §10.4 checklist is a runnable procedure in `run-prod-deploy`, the bootstrap delta line rendered a derived `standing-auth | escalate` verdict (`classifyDeployRange`; removed by §10.12, #4645 — the delta is information only), and `pnpm deploy:check-live` (wired into the deploy pre-flight) is the live-эфир probe.
- **T3 · (optional) CHANGELOG-hygiene CI guard.** A **soft** guard nudging a changeset / `## Product note (RU)` on user-facing app PRs — complementary hygiene, **explicitly not** the release initiator (§10.5). Lowest priority; may be declined.

### 10.9 Acceptance criteria (#996 revision)

- [ ] The revised spec defines a **deploy-trigger policy** (D+B) and a **defined release initiator for product/app-only waves** (Option A), settled, not open.
- [ ] The **change-class taxonomy** (standing-auth vs escalate) and the **release-readiness checklist** are documented and conservative (default-escalate). _Since §10.12 (#4645) the taxonomy is merge-time risk review, not a release gate._
- [ ] Once T1 ships: a product feature merged to `main` deterministically lands in a `release-*` GitHub Release with notes **at the deployed SHA**, as an **agentic** deploy step — no reliance on remembering a changeset, no human-operator step, no ahead-of-prod double release.
- [ ] All "operator / manual / human" release-deploy **framings** are corrected to agentic ownership (spec session); the **mechanism** description rides atomically with T1.
- [ ] Memory + instructions reconciled to the D+B / Option-A model.

### 10.10 `main` stays deployable — the revert norm and the release-blocker gate (#1662)

§10.2 states the corollary "keep `main` continuously shippable" but never said what happens when it stops being shippable. This is that rule.

**`main` is deployable by default.** The unit of a deploy is the whole `deployedSha..<target>` range (§10.2), so ONE broken merged PR holds every other merged PR out of prod. Therefore:

- **A merged PR discovered broken ahead of its fix is REVERTED from `main`.** The revert is the default response, not the fallback — it restores the invariant immediately and costs nothing but a re-land. `gh pr revert` is not used: open a normal revert PR (`git revert <squash-sha>`), which follows the normal rules — Conventional-Commit title, `Closes`/`Part of` the defect Issue, Mode-a review, green CI, a changeset when the reverted change was user-facing, and Stage-B when the revert itself changes a visual surface. The re-land then comes back as its own PR with the fix.
- **A scoped prerequisite instead, when a revert is disproportionate.** Link the fix Issue through `Release-requires: #N` in the offending PR body and record why a revert is disproportionate. Only releases containing that PR wait. Keep the Issue open until the prerequisite is evidenced complete, never auto-close it merely because the repository-side half merged.
- **Global `release-blocker` only for an evidenced hazard to ANY deployment**, including unrelated hotfixes. Record the universal risk, why revert/scoped prerequisites cannot protect it, and the exit condition. Deferred production work, unexplained CI flakes and incomplete post-release acceptance alone do not qualify. Reassess before each release and when evidence changes: remove an obsolete label with an evidence comment, keeping unfinished work OPEN. The label is not task priority and never substitutes for fixing/reverting.
- **The choice is recorded, never implicit.** The defect Issue records the rationale for revert, scoped prerequisite or global hold.

**Mechanically enforced at deploy time.** The release pre-flight (`tools/deploy/release-gate.mjs`, checklist item §10.4-8; `deploy-prod.yml` and break-glass `pnpm deploy:prod` alike) HOLDS the deploy while any signal stands:

1. any OPEN Issue carrying `release-blocker` — the failure names Issue number + title;
2. any merged-but-not-yet-deployed PR carrying `Stage-B: batched at #<gate>` for a still-OPEN gate Issue — the failure names PR → gate pairs. The marker is read from the **same accepted-source set the merge guard enforces** (`tools/lint/stage-b-lint.ts`): the **PR body OR a comment on any Issue the body links with a `Closes #N` keyword**. Reading only the body would let a PR that legitimately merged on a linked-Issue record ship un-live-verified — the gate would print "clear" on exactly the case it exists to catch. The batched-Stage-B carve-out (AGENTS.md §6) defers the owner's live verdict for **merging**; it never granted a deferral for **shipping to prod**, and this gate is what makes that distinction real rather than a convention. A slice that is **dark on prod** — its surface becomes reachable only through a later PR #M — records `Stage-B-dark-until: #M` (one PR number, same line tolerance) beside its batched marker; the record is its author's certification that the slice alone makes no visible prod difference. It is read from the PR body or a `Closes`-linked Issue comment, but because it removes a hold on a public repository, a comment counts only when its author is `OWNER`, `MEMBER` or `COLLABORATOR`; any other author's marker is ignored and the pair holds. Its pair holds only while #M is merged and reachable at the target (inside the release range, or already deployed); #M open, closed unmerged or merged after the target clears the pair, and the output reports it as «dark until #M — not in this release». The reaching PR #M carries its own `Stage-B:` record (a GO, `pending`, or `batched at #<gate>`), so acceptance still gates the release that makes the surface visible, while parallel work is not held behind an unfinished slice. A malformed or conflicting marker, an unresolvable #M, or a #M whose body carries no `Stage-B:` line holds. A PR without the marker holds as above.

3. any OPEN prerequisite referenced by `Release-requires: #123, #456` in a PR body from the selected deployment range. Multiple lines are unioned and deduplicated per PR; absent/`Release-requires: none` means no prerequisites. HTML template comments are ignored. Invalid declarations, unreadable PR/Issue evidence and unknown Issue states fail closed. Output names PR → prerequisite pairs. A prerequisite attached to a PR outside this range cannot stop this deployment.

**Deferred action classification (#2187, owner correction 2026-09-11).** Every deferred production action remains tracked by an Issue naming the affected change, action, timing and completion evidence. Only conditions required BEFORE shipping use `Release-requires`. Rollout actions and post-release acceptance stay linked in prose with an execution/check plan, never circular preconditions of their own activation; pipeline-owned actions cite `file:line`. Review blocks missing tracking or omitted real prerequisites. This replaces the blanket “deferred action → global label” interpretation introduced after #1396/#1994 without losing action tracking.

The selected delta is `<live deployed>..<target>` (normally the `pnpm release:lane` candidate, or the chosen hotfix SHA), with PR numbers extracted from squash commit subjects by the existing shared release-notes helper. Cherry-picked squash subjects retain their PR number; unrelated main PRs are outside a hotfix's range. The basis comes from `GET /v1/health → {version}`, falling back to the latest `production` GitHub Deployment record. Health is ground truth: a break-glass app-only rollback (`pnpm deploy:prod --rollback`) records no Deployment, so a record-only basis may be too narrow. Falling back therefore marks the basis DEGRADED, an UNKNOWN which HOLDS.

The gate is **fail-closed** like the эфир hold (§10.4 item 7): a `gh` failure (including an unreadable linked Issue — an accepted marker source that could not be checked), a degraded delta basis, or no deployed SHA at all to anchor the delta, HOLDS. Every `gh`/`git` call is bounded (15 s per call, 8 s for the health probe) so a hung call degrades to that hold instead of stalling the pre-flight. The release workflow has no bypass. The single bypass is break-glass: the explicit `pnpm deploy:prod --release-gate-exempt "<reason>"` flag (mandatory non-empty reason, validated at start-up and loudly printed as the audit record, mirroring `--mode-a-exempt`) — an owner-approved decision, never a silent auto-detection.

### 10.11 Hotfix deploy (#1881)

§10.10 keeps `main` deployable by default through reverts, scoped prerequisites and a global hold only for universal hazards. When prod needs one already-merged fix without everything else merged since, this section narrows the release unit from `deployedSha..<target>` (§10.2) to a selected hotfix. Prerequisites of unrelated PRs are outside that unit; valid global holds remain.

**The rule.** `pnpm deploy:prod --ref <sha>` ships exactly `<sha>` instead of `origin/main`. It is break-glass: it runs from the workstation under the owner's offline `breakglass` key, on the owner's word, since the release workflow ships only SHAs on `main`. `<sha>` is the head of a `hotfix/<N>-<slug>` branch cut FROM the SHA running in production, carrying cherry-picks of already-merged squash commits and nothing else. The branch is deleted once the deploy is recorded. This is a narrowing of the deploy range, never a widening of what is deployable.

**Pre-flight invariants** (`tools/deploy/hotfix-ref.mjs` — pure verdicts, unit-tested; wiring in `tools/deploy/prod.mjs`). All fail-closed, all before any ship step:

1. `--ref` takes a commit SHA, not a branch name or tag, and never combines with `--rollback`. Both are usage errors raised before the clean-tree, fetch and CI probes — the same fail-fast contract `--release-gate-exempt` validates under.
2. The target resolves after `git fetch origin` AND is reachable from an `origin/*` branch. A commit that exists only locally must never reach prod.
3. The target is a STRICT descendant of the LIVE deployed SHA (`GET /v1/health → {version}`, the §10.10 ground-truth basis). Rewinding prod is a rollback (`deploy-prod.yml` `mode=rollback`).
4. Every commit in `deployed..target` has an equivalent commit on `origin/main` (native `git cherry` equivalence, or exactly one canonical `cherry-pick -x` receipt naming a single-parent source on `origin/main`, whose clean Git three-way replay onto the target parent produces exactly the target tree; merge commits, conflicts, extra edits, malformed/ambiguous receipts and Git errors refuse). This is the invariant that keeps "production runs reviewed, merged code" true — a hotfix may only re-order what has already passed review and CI, never introduce it.
5. Green CI for the target SHA, the live-эфир hold (§10.4 item 7) and the release gate (§10.10) run unchanged. The release gate needs no special casing: its basis is already the LIVE deployed SHA, so its range IS `deployed..target`.

The CI run for a hotfix branch is raised with `gh workflow run ci.yml --ref hotfix/<N>-<slug>` — the existing `workflow_dispatch` trigger takes the same non-PR path as `push: main`. No workflow change is needed, and no hotfix ships on `--skip-ci-check` as a matter of routine.

**Release-cut rule.** A deploy still cuts one `release-*` tag at the deployed SHA (§10.5), but the base tag can no longer be "the newest tag by tag order": a hotfix release sits off `main`, so the NEXT ordinary `origin/main` deploy would find a newest tag that is not its ancestor and cut nothing. The base is therefore the newest `release-*` tag that IS an ANCESTOR of the target (`tools/release/cut-release.mjs` → `pickBaseReleaseTag`), which gives the hotfix release the deployed release as its base and the next main release the last main-ancestor release as its base. Release notes range from that base tag (`--notes-start-tag`). The empty-range / redeploy guard is unchanged. A hotfix cut is MARKED — the Release title carries `— Hotfix` and the notes name the cherry-picked PRs — because such a release deliberately does not contain everything on `main` at cut time, and an unmarked one would misrepresent shipped scope.

**Downstream consequence.** With prod on an off-main SHA, the `## Project reality` merged-not-deployed delta cannot range from the deployed SHA to `origin/main` — that range crosses a fork point. It is anchored on `git merge-base origin/main <deployedSha>` instead, and the rendered line says so («deployed SHA is a hotfix off main; delta anchored on merge-base <sha>»), so the count is never read as an exact missing-PR list without the caveat (`tools/project-reality.ts`, step 4).

**What stays forbidden.** Deploying an arbitrary branch; deploying a feature preview; deploying any commit not already merged to `main`; and using `--ref` to route around a `release-blocker` (the gate runs in this mode too). The hotfix path exists because the release unit is coarse, not because review is optional.

### 10.12 Continuous deployment (amendment — #4645, 2026-12-10)

> **Amendment to the live §10 policy.** It replaces the per-release owner word (§10.2 B), the re-judgement in «What the word covers» (§10.2), the change-class taxonomy as a release gate (§10.3, now merge-time review) and the class branches of the flow (§10.7); those sections are edited to match. Unchanged: the release cut and record (§10.5), the revert norm and release gate (§10.10), the hotfix path (§10.11), rollback and incident redeploy (§10.2).

**Why (evidence).** Between 2026-11-16 and 2026-12-09 production took 27 releases, each needing its own owner word; 2026-12-01 took three. On 2026-11-17 and 2026-11-25 the owner had to repeat a word already given. The re-asks had three causes: (1) «What the word covers» re-judged the range at dispatch and re-asked on a rise to escalate; (2) the bootstrap classifier marked escalate any range touching `apps/api/`, `packages/db/`, `infra/`, `.github/workflows/`, `tools/deploy/` or anything outside a narrow allowlist — almost every range; (3) sessions waited for another session to ask (2026-11-18, 2026-11-24, 2026-11-30). A precedent sweep of the same window: every hold that mattered was mechanical (release gate — batched Stage-B, `Release-requires` —, postgres-verify, CI); one save was timing-only (#4516, migration 0085 reverted 3.7 h after merge — the case the migration guard below makes mechanical); the real production breaks (#3273, #3660, #3585) all passed the word. The word added latency, not safety.

**Owner decisions (2026-12-10, chat, verbatim).** (a) «Если я так сказал, значит, надо выпустить релиз… У него нет никакой длительности, у него есть чёткая позиция во времени… Мы доделали фичу, ты делаешь отчёт, я говорю окей, выкладываем. Всё, что попало до этого момента, тоже должно выйти в прод.» (b) After the research and the precedent sweep, on continuous deployment of every green `main`: «ИДём».

**The policy.** Every green `main` — the `pnpm release:lane` candidate, a `main` SHA with `stage-suite` success — ships automatically through the unchanged `deploy-prod.yml` pre-flight. A hold (CI or `stage-suite` red; the release gate — `release-blocker`, batched Stage-B, `Release-requires`; a live broadcast; missing or pruned images; a contract-migration precondition) waits, and the release ships when the hold clears — never a question to the owner. Readiness is decided at merge — Mode (a), Stage-B, `Release-requires` (§10.3): not ready → not merged. The automatic GitHub Deployment record cites this policy (§10.12, #4645) instead of an owner quote. Rollback (`mode=rollback`) and incident redeploy (`mode=redeploy`) are unchanged.

**What the owner keeps.** The Stage-B GO; the word for a non-expand (contracting, destructive or backfill) migration; «стоп релизы» / «включай релизы» (the kill switch below); the break-glass exceptions (§10.4 items 7–9, §10.11).

**Guardrails required before switch-on.** Continuous deployment stays off until all three are merged:

1. **Migration guard (#4649).** The release pre-flight classifies every migration file the range `<deployed>..<target>` adds; any statement that is not expand-only (the allowlist and the hold list: `run-prod-deploy` checklist item 4), and any edited or deleted already-shipped migration file, holds the release with the file and statement named. Uncertain → hold. Only a manual release dispatch whose `owner_quote` — the owner's word verbatim — names the migration file releases it; an automatic release carries no quote and so never does.
2. **Automatic rollback (#4650).** A release that fails after its swap (a red post-deploy smoke or post-swap verify), or whose `/v1/health` turns red within a 10-minute bake window after its success, dispatches `mode=rollback` to the SHA live before it, with a reason naming the failed probe, and notifies the owner in Mattermost. A pre-swap failure leaves production untouched and rolls nothing back. A range carrying a migration holds the rollback and notifies instead — the app rollback after a non-expand migration is the owner's call — and so does an unknown outcome or previous SHA; until the migration guard (#4649) classifies a migration expand-only, every migration holds. A rollback run triggers nothing, so a failed automatic rollback only notifies. The path is rehearsed by the workflow's decide → dispatch → notice steps run against a stubbed history in the deploy-workflow tests.
3. **Kill switch and trigger (#4651).** The `AUTO_DEPLOY` repository variable: while it is on, `stage-suite` success on `main` dispatches `deploy-prod.yml`; «стоп релизы» turns it off, «включай релизы» on.

**Interim rule (effective on the merge of #4645, until #4651 switches auto-deploy on).** «го в прод» ships the green `pnpm release:lane` candidate at dispatch — everything merged before the word and during the preparation (§10.2 «What the word covers»). No duration, no class re-judgement, no re-ask. Holds wait, and the release ships on the same word when they clear. Any session holding the word dispatches; it never waits for another session to ask. The agent proposes a release after a feature is done (report → word), not per PR. The owner's word remains for the break-glass exceptions and a non-expand migration: the lead names such a migration's file in the report that precedes the word, and the migration guard (item 1) holds one the dispatched word does not name until the owner's word on that migration — a migration decision, not a re-ask of the release word.
