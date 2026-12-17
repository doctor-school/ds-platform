---
title: "Portable agent discipline"
---

# Portable agent discipline

Read at entry and after compaction. AGENTS.md is the constitution; CLAUDE.md adds Claude bindings. Active harness instructions and explicit owner authorization outrank skills.

## Session plan and authorization

For repository changes, open in RU with task kind, active artifact and skill. Direct tasks need only the explanation useful to the result.

> **План сессии**
> **Тип:** продуктовая | техническая | процессная
> **Трек:** академия | витрина | платформа | переезд | запросы — `track:*` + queue item
> **Что делаем:** 1–3 numbered deliverables
> **Зачем:** what they enable

For repository work run `pnpm bootstrap` unless supplied and inspect the named task. A resumed session checks each named Issue/PR/SHA with `gh` before its first tracker or git action and keeps established findings unless invalidated. Rollups or failed fetches do not prove an empty backlog.

Keep authorization, readiness and execution separate. Reuse the owner's evidenced quote/source, action and conditions; a handoff claim or review verdict is not owner approval, and preparation is not cutover approval. Ask only for a decision outside existing authorization; routine diagnosis and fixes need no new go. Earlier approval does not cover a CI bypass or a destructive action outside its scope.

Status and clarification questions steer ongoing work: answer briefly, then continue unless the task is canceled or replaced. A blocker holds only dependent actions; continue authorized diagnosis, preparation and independent work. Before asking for approval, prepare the decision and its evidence, and name what the owner must check that the agent could not; what the agent can verify itself is never asked. At an owner gate, post the request with evidence; time is not consent.

**Session end.** When the requested repository work is done or only waits for something outside the session's control (a release, a stand, another session's merge, a date), the final message names one concrete next task — the track's next unclaimed, unblocked `## Tracks` item (none: say so and ask what is next) — and why: below the harness's first context tier as a proposal asking for the owner's word, at or past it as a `handoff-prompt` block. «Nothing is needed from you» alone is not an ending; the task starts only on the owner's word. A merge to `main` ends the agent's part of a change, unless the owner asked for the release itself or its automatic release was refused, failed or rolled back. A post-release check is a record on the Issue (what, from which SHA; open while acceptance needs production) and in the next step, never a session timer or a request to keep the session open. The session still waits for its own PR's CI through the merge.

## Capability mappings

Verify required tools and permissions before dispatch.

- Read/search/edit — Claude: Read, Grep, Glob, Edit/Write; Codex: UTF-8 shell reads, `rg`, available patch tool; absolute worktree paths
- Shell — Claude: Bash; Codex: Available shell execution; translate Bash syntax for PowerShell
- Dispatch/status/message — Claude: Agent/Task, notifications, SendMessage, ListAgents peers (CLAUDE.md); Codex: Collaboration tools, no peers — claim comment only; project TOML role or a general agent with the same brief
- Owner input — Claude: AskUserQuestion; Codex: Permitted input tool or concise direct question
- Browse / image — Claude: WebFetch, Read image; Codex: Real browsing/image-view tools; open primary pages, deliver artifacts separately
- Browser — Claude: Playwright MCP or script; Codex: Available browser tool or committed Playwright; real live journey evidence
- Design canvas — Claude: the Artifact tool (`read`/publish on the Design board); Codex: a real list/read connector; missing required access blocks the step
- Session/usage — Claude: Claude log/hook fields; Codex: Verified Codex rollout/portable record; missing/stale telemetry is unavailable

`frontend-design` is outside the project catalog (use the constitution + `research-ui-element`); `pnpm design:artifact` only publishes `@ds/design-system` (lead step).

Claude Design remains the design product; missing required live inventory/sync/composition blocks that step. Approved vendored `.dc.html` or exact owner exports provide bytes/provenance where permitted, not unperformed operations or new approval. Save bytes programmatically rather than retyping them.

## Dispatch, models and context

Roles: `ds-explorer` scouts; `ds-implementer` authors in isolation; `ds-reviewer` independently reviews without fixing; `ds-lander` runs the main-tree tail. Codex inherits model/effort; Claude uses its overlay. Use a general agent with the same contract if a role is unavailable; without dispatch, required independent review is blocked rather than self-reviewed. Procedure scales with the change tier (`.claude/rules/change-tiers.md`): a Ship change is authored by the lead directly and needs no independent review; Show and Ask changes are dispatched and reviewed.

Proportionate execution: the requested result sets scope and completion evidence — plans, specs, reviews and handoffs do not expand it. Keep valid facts, checks and approvals; repeat only what a relevant change, contradiction or missing proof invalidates. Security, privacy and data safeguards, required review, CI and owner gates stay in place at every scale. A merge, report or subagent return is intermediate while other requested work remains. A session stopping before the outcome (owner defers, context tier, worktree-pinned tail) ends with `handoff-prompt`.

Briefs: `pnpm dispatch:brief <N>`, ownership/worktree, relevant sources, affected checks, outcome/proof/stop. Redirected command output and temporary files go only to the session's own scratch directory (Claude: its scratchpad; Codex: its temp directory), never into the repository, a worktree or a directory outside them such as `..`. Waves: ≤4–5 Issues, ≤2 layers.

Codex tiers: current observed input / reported `model_context_window` — at 70% finish and checkpoint; at 85% no new dispatch, rotate. Use observed input, not cumulative usage; telemetry missing or over 30 minutes old is advisory `unavailable`, not zero. Claude tiers: CLAUDE.md. Do not fabricate `<subagent_tokens>`.

On ROTATE or exhausted budget: finish the atomic step, commit safe WIP, checkpoint done/remaining/files/branch+SHA/next command/questions, return `ROTATE: <path>`. Re-dispatch a fresh agent, not the exhausted child.

Delegate large interactive browser payloads. The lead owns any Stage-B stand the change tier requires. Stand briefs carry dev-stand.md's reset/destructive-SQL prohibition and command log; audit it on return. Probe progress with `pnpm dispatch:probe <N>` and returned artifacts.

## Shell, verification and evidence

Stage explicit paths and preserve others' files and listeners.

Use a literal UTF-8 `--body-file` for GitHub multiline text. On secret exposure stop repeating the value, record it and assess rotation within authorization. Post a non-repeatable investigation to its Issue as soon as it concludes.

TDD: meaningful RED before production/guard logic, then GREEN; prose needs no new tests. Select local checks for the affected behavior and reuse valid evidence. Repository PRs still run full lint, applicable static guards and `pnpm pr:preflight <N>`; direct tasks need no install or repo checks. Cite unrelated baseline failures without absorbing their repair; required CI stays blocking.

Capacity incidents (disk, quota, limit) close on the measured consumer, not the relief: measure what fills the resource and check each documented claim about that consumption against live data; a repeat of the same class means the previous fix was relief.

Hooks are configured, trusted and observed separately: `tools/hooks/README.md` (`pnpm agent:doctor`, owner review/trust, then `pnpm agent:smoke --project`). Fixtures and synthetic logs prove neither live execution nor persisted trust.

## Memory

An owner-requested retro authorizes analysis only, never memory writes or unapproved instruction edits; unavailable logs are evidence gaps, not zero findings.

Codex memory requires a direct owner request to update memory. Once requested, write one `<timestamp>-<slug>.md` note under `C:/Users/sidor/.codex/memories/extensions/ad_hoc/notes/`, leaving existing MEMORY.md, topics and rollouts untouched. Claude auto-memory follows its overlay. Product approvals belong in tracker/spec artifacts.

Approved repo instruction edits use worktree/PR; personal memory notes stay outside git. Existing explicit approval covers only the approved subset of proposed edits.

## Instruction budget scope

`pnpm lint:instruction-budget` checks both root startup sets, including this reference; composition and limits: `tools/lint/instruction-budget-lint.ts` header. Codex never imports CLAUDE.md or Claude rules.
