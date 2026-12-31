---
title: "merge-when-green"
description: "Procedural skill (inline): merge the PR via the single mandatory command, after positive review and green CI."
name: merge-when-green
mode: inline
---

# merge-when-green

**Execution contract:** Read [portable agent discipline](../../agent-discipline.md) before first use; map tools/models to the active harness and preserve its authorization, context and memory rules.

**Kind:** procedural · **Mode:** inline. It runs on the lead's machine: a cloud session stops at its open PR (`.claude/rules/cloud-sessions.md`) and never merges.

How each command works, its flags and exit codes: the header of its script (`tools/gh/{merge-gate,land-freshness,pr-land,merge-when-green}.mjs`, `tools/lint/pr-preflight.mjs`). This skill holds the order, the limits and what to do on a refusal.

## Input

- PR number `<N>`.
- The latest review verdict is `APPROVE`: Mode (a) from `request-mode-a-review`, Mode (b) from Codex, or a human's Mode (c). An **absent** verdict is excused only for a verified Ship or Show PR or a sanctioned exemption (Step 1). A posted `REQUEST_CHANGES` stops the merge at every tier, though the gate does not check it on those three paths.
- CI green.

A positive Mode (a) or Mode (b) verdict + green CI is sufficient; **human-merge is not required** (ADR-0007 §2.4, §2.10). A Mode (c) review remains a single human decision.

## Procedure

**Step 0 — before ANY CI wait.**

1. Resolve the task's owner-review obligation and its latest verdict, a promised stand for a test-only PR included: a PR-level exemption does not erase it. Follow the retain-until-verdict and cleanup procedure of [design-approval](../build-ui-from-design-system/design-approval.md).
2. Leave the implementation worktree and tear down any registered worktree that holds the PR branch (Step 2.0): the gate refuses otherwise.
3. Check for a conflict: `gh pr view <N> --json mergeStateStatus -q .mergeStateStatus`. **`DIRTY` = conflict with the base: GitHub cannot build the merge ref, so CI will never start on this head.** Do not wait for checks (#606). Rebase, resolve, `git push --force-with-lease`, then go to Step 1 on the new head. `BEHIND` is no signal here (Step 1a).

When sequential PRs touch the same module, rebase the trailing one **immediately after** the leading one merges.

**Step 1 — confirm CI green via the deterministic merge gate.** The `main` ruleset requires only a green `ci`: zero approving reviews, no up-to-date branch, and admins can bypass it (repo-conventions → _Branch protection_). Everything else is this gate's job, and it is the **single sanctioned mechanical form** (#836):

```bash
pnpm merge:gate <N>   # [--timeout <sec>] [--interval <sec>] [--reg-timeout <sec>] [--mode-a-exempt "<reason>"]
```

- Exit `0` = `GREEN` → Step 1a. Do not proceed on anything else.
- Exit `1` = `RED` → do **not** merge; investigate the named cause.
- Exit `2` = `TIMEOUT`, still pending → re-run, or inspect the stuck job.
- Exit `3` = wrong argument (an Issue number, a closed or merged PR) or a failed `gh` call.
- Exit `4` = run from a worktree, or a registered worktree holds the PR branch → Step 2.0.

**What it reads for CI.** Only the check-runs of the PR's exact **head SHA**, by their `status` / `conclusion` fields, never by name. Of runs with the same name the newest counts. RED: any newest run that ended neither `success` nor `skipped` (a cancelled one included); **zero registered runs**, once the registration window (180 s by default) has passed; a latest workflow attempt that ended in `startup_failure` or registered no checks; a required `ci` that is not `success` from the latest attempt: missing, `skipped`, bound to no workflow run or from an earlier attempt (#3264); a head that moved during the poll.

**The verdict (#992).** The gate requires a **head-SHA-pinned Mode (a) APPROVE**: the latest review by an owner, member or collaborator whose body has the `## Mode (a) Review` header and a `VERDICT:` line must be `APPROVE`, with a native `commit_id` equal to the current head. A missing verdict, a latest `REQUEST_CHANGES` or an APPROVE on an older head is RED: re-dispatch the review.

- **A rework invalidates the verdict; a pure rebase does not (#1865).** When the head moved, the gate accepts the pinned APPROVE if `git range-diff origin/main <approved-sha> <head-sha>` shows every commit `=`, and prints `APPROVE at <old12> accepted for <head12>: pure rebase, N/N commits =` as the audit record. It fails closed on a `!`/`<`/`>` row, no comparable rows, a merge commit above `origin/main` («Update branch» makes one), a missing object or a git failure.
- **The one exception: a PR on `ui-parity: N/A (no render delta)` or `ui-parity: N/A (copy-only)`.** The `ui-parity` CI guard (BLOCK) keeps that certification pinned to the head, so after any rebase it needs a fresh delta-only (re-review mode) verdict.
- **Ship (#2584).** `Change-tier: ship — <reason>`, re-proven on the file listing of the merge head, prints `Mode (a) not required — Change-tier ship verified (…)`: green CI is enough.
- **Show (#2808).** Re-proven the same way, it prints `Pre-merge Mode (a) not required — Change-tier show verified (…)` and merges on green CI. After the merge the lead dispatches `request-mode-a-review` on the merged PR (post-merge mode, findings → follow-up Issues; `pnpm bootstrap` lists the PRs that still owe it). **A Show PR that touches render-capable UI needs the review before the merge**, with the canvas-parity lines or the N/A certification: this gate does not ask for it, the `ui-parity-review` guard of Step 1b does.
- A declaration that does not verify prints `Change-tier <tier> NOT verified …`, and the head-pinned APPROVE is required.
- **`--mode-a-exempt "<reason>"`** is only for the sanctioned classes: pure docs, test-only, generated regeneration, dev tooling that gates nothing, the Version-Packages bot PR. Which files qualify: `request-mode-a-review` → Scope. The gate checks the paths, not the reason, and refuses among others every skill change (`apps/docs/content/skills/`, `.claude/skills/`) and every test or fixture under `tools/{lint,gh,ci,hooks,deploy}/`, except a `*.md` file of `tools/{lint,gh,ci,hooks}/`, which passes with the recorded, head-pinned verification lines. The reason is printed as the audit record; `pr:preflight <N> --pre-merge`, `pr:land` and `merge:when-green` forward the flag.
- **Public note (#4679).** On every path, ship, show and exempt included, a `## Public note (RU)` other than `none` still needs a head-pinned (or pure-rebase-carried) APPROVE whose `public-note: PASS sha256:` line matches the note and the shots now.

**Waiting — the `gh` token is SHARED.** All concurrent sessions and their subagents spend one budget of 5000 requests an hour. ANY wait on a check or workflow, one in a subagent included, is a bounded **FOREGROUND** poll with a deadline of about the average CI time + 2 min and a terminal `GREEN`/`RED`/`TIMEOUT` line: `pnpm merge:gate <N>` for a PR's checks, `pnpm run:wait <run-id>` for a workflow run (it ends in `SUCCESS`/`FAIL`/`TIMEOUT`). Under Claude a foreground command lives at most 600 s: `--timeout 540`, re-run on exit `2` (CLAUDE.md → Runtime and context). Banned: hand-rolled poll loops, `gh run view` loops, `gh pr checks --watch`, repeated `gh project item-list --limit 2000` dumps, «wait for the notification». The older `pnpm ci:wait` is no substitute: it checks neither the head SHA, the registration, the worktree nor the verdict. Where a raw read is unavoidable, take the STATE field of `gh pr checks <N> --json name,state`, never a `grep` over the output (job names contain «pending»).

**Step 1a — base freshness (parallel sessions).** Green CI proves the branch only **against the base it last built on**. Do not read `mergeStateStatus` for this: without a required up-to-date branch GitHub never reports `BEHIND`, and a stale branch reads `CLEAN`/`UNSTABLE`. Run `pnpm land:freshness <N>` as its own statement and capture its native exit code at once (`$?` in Bash, `$LASTEXITCODE` in PowerShell):

| Exit           | Verdict       | Meaning                                                                                 | Do                                                             |
| -------------- | ------------- | --------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `0`            | `fresh`       | the head contains `origin/main`                                                         | Step 1b / Step 2                                               |
| `1`            | `merge-as-is` | stale, but MERGEABLE and `main` changed none of the PR's files                          | same, no rebase: the squash applies the diff on current `main` |
| `2`            | `rebase`      | CONFLICTING, or `main` changed the same files (listed; the `pnpm-lock.yaml` case, #218) | rebase before the merge                                        |
| `3`, any other | `error`       | a failed call, or `mergeable` still `UNKNOWN`                                           | **STOP**; never read it as stale                               |

The gate never refuses because `main` advanced past the tested head: CI on push to `main` is the safety net for a semantic conflict between two disjoint landings.

**The rebase.** Only after a `rebase` verdict, and **without ever moving the primary tree's HEAD**. The `ds-lander` does the clean case itself, after the Step 2.0 teardown, checking each exit code:

1. `git worktree add --detach .claude/worktrees/land-<N> origin/<branch>`, rebase there onto `origin/main`.
2. Push `HEAD:<branch>` with `--force-with-lease`.
3. Remove that throwaway worktree on **every** exit path.

A conflict (abort the rebase) or a rejected lease goes back to the lead as `BLOCKED`: resolving it is an implementation decision, not a tail step.

After the rebase:

- The new head needs its own terminal GREEN / exit `0`, from the main tree, and a freshness answer of `fresh` or `merge-as-is`. A RED gate or a second `rebase` answer now is a STOP, never a second rebase.
- The APPROVE survives a clean rebase: the lander must **not** ask for a re-review, except on the two `ui-parity: N/A` routes above.
- Re-read the latest Stage-B evidence for the new head. The `stage-b` guard carries a GO only over a pure rebase or a PR delta (net of `main`) of non-runtime files alone (tests, changesets, `.github/ui-evidence/**`, docs, `.feature`) and prints the carried files; a runtime file needs a fresh verdict.

**Step 1b — the pre-merge sweep.** When the user will see or experience a difference, the product owner confirms it before the merge by the route of the change tier (`.claude/rules/change-tiers.md` → Stage-B and stands: Ship chat decision, Show PR captures, Ask live slot). An unanswered Stage-B question BLOCKS the merge (AGENTS.md §6).

```bash
pnpm pr:preflight <N> --pre-merge
```

It runs the create-time guards, then `stage-b` (#692), the merge gate, and after a GREEN `stage-b` again and `ui-parity-review`. Exit `0` → Step 2. Any other exit → do **NOT** merge. `stage-b` passes when:

- the PR has no render surface and no runtime file in a Stage-check class: nothing to confirm;
- it has none, but changes a Stage-check class (auth/session, IdP, email/SMS code, captcha): the agent's `Stage-check: PASS` is recorded with its head and time (`change-tiers.md` → Stage-B and stands, item 2);
- it is user-facing: `Stage-B: GO`, `Stage-B: batched at #<gate>` (a child PR under an epic's batched Stage-B Issue) or `Stage-B: N/A (no visual surface) — lead-certified` is recorded with the fields of [design-approval](../build-ui-from-design-system/design-approval.md).

The guard reads records in the PR body, in PR comments and in comments of the Issues that the body closes by keyword (`Refs` is not read), comments only by an owner, member or collaborator.

No record: get the owner's verdict by the tier's route and record it first. A review that already answered `REQUEST_CHANGES` for the missing record then needs a re-review (`request-mode-a-review` → Dispatch).

`pnpm pr:land` runs this whole sweep as its first stage, so before it Steps 1 and 1b are only an earlier look; some points no command checks, for example a posted `REQUEST_CHANGES` on a Ship, Show or exempt PR (Input) or the promised owner stand of a test-only PR (Step 0). `pnpm merge:when-green` runs the merge gate alone: before it Step 1b is mandatory.

**Step 2 — close out from the MAIN tree via the single entry point.** Only with Step 1a at `fresh` or `merge-as-is`, and with Steps 1 and 1b green (`pr:land` proves these two itself):

**2.0 — return to the main tree FIRST.** Inside a worktree, return by yourself with a plain `cd` to the main tree before the merge command (canon: repo-conventions → Closeout). Then `git worktree list --porcelain`: if a registered worktree still holds the PR branch, run `pnpm worktree:teardown <M> --keep-branch`, where `<M>` is the Issue from `Closes #M` or, with no closing line, the number in the branch name. `--keep-branch`, because the branch must survive until the merge. This is an ordered step, not a preference: the gate refuses a held branch, and `pr:land` tears a worktree down only after the merge. A PR written in a cloud session usually has no local worktree (a local rework may have made one): nothing listed, nothing to tear down.

**2.1 — the command: `pnpm pr:land <N>` (#1026).**

```bash
pnpm pr:land <N>   # sweep of Step 1b → squash-merge → main-sync → PR's board row → board Done → worktree teardown → re-sweep
```

**The sanctioned runner is the `ds-lander` subagent**, dispatched from the main tree with the PR number: 2.0, then Step 1a, then this command in the FOREGROUND (its bounded poll is the wait; in the background the terminal line is lost). Under Claude start `pr:land` only after `merge:gate` is GREEN: its sweep and a CI wait together pass the 600 s limit. It returns a ≤7-line `teardown-pre/gate/merged/main-sync/board/teardown/resweep` report. The lead runs `pnpm pr:land` by hand only to resolve a reason the lander returned (`BLOCKED`, a non-zero stage).

The first failed stage (`main-sync` excepted) stops the tail and prints its name and a one-line remedy. Go by the **stage name and the printed lines**, not by the exit code alone:

- **Exit `4` before any stage** — you are in a worktree: Step 2.0.
- **`gate`** — nothing was merged. The exit is `1` for a RED, a TIMEOUT, a branch held by a worktree and any failed guard of the sweep alike. Read the `FAIL` rows under `summary:`, then the lines of that guard (the merge gate can be GREEN while `stage-b` or `ui-parity-review` failed); resolve it, run `pr:land` again. The merge is never retried past a non-green gate.
- **`merge`** — first look whether the merge landed (Step 2a, item 1). `MERGED` → Step 2a; else re-run `pr:land`, the gate re-confirms.
- **`main-sync: FAIL <reason>`** (index lock, tracked changes, not on `main`, non-ff) — the other stages still run, then the exit is non-zero. Clear the cause, then `git pull --ff-only origin main` in the main tree; never delete a lock while a git process runs.
- **`board-done`, `teardown`, `re-sweep`** — the merge has landed: finish by hand per the printed remedy. Exit `4` at `teardown` = uncommitted changes in the worktree, listed: save them before anything else.

A PR that closes no Issue gets `board-done: SKIP`. A failed removal of the PR's own board row and a red `stage-suite` on `main` are warnings only.

**2.2 — `pnpm merge:when-green <N>` — only when the tail is intentionally completed separately.** Run Step 1b first. The command runs the merge gate as its **own statement** and spawns `gh pr merge <N> --squash --delete-branch` **only** on exit `0`; any other gate exit is passed on and nothing is merged. It stops at the merge: the PR's own board row, board Done, worktree teardown, `git pull --ff-only origin main` in the main tree and the re-sweep (`gh pr list`, `git ls-remote --heads origin`: bot branches can appear after a merge) are then yours by hand.

**Do NOT hand-chain the gate into the merge**: neither `pnpm merge:gate <N> && gh pr merge …` nor, worse, a **piped** form (`pnpm merge:gate <N> | tail && gh pr merge …`). A pipe returns the exit status of `tail`, so a RED gate blocks nothing (#928).

**2.3 — raw `gh pr merge <N> --squash --delete-branch` is the exception, never the default.** It is sanctioned only for the Version-Packages bot branch (with `--admin`; its own gate: repo-conventions → _Version-Packages release PR_) and for manual recovery after a partially failed tail. Run it **on its own statement**, from the main tree, never downstream of a piped gate.

**Do not add `--auto`.** Auto-merge would merge on `ci` alone: the verdict, the head re-pin and the base freshness are invisible to it, and the tail never runs. `--squash` keeps the history linear, `--delete-branch` removes the head branch (ADR-0008 §2.6).

**Step 2a — RECOVERY: the remote merge landed but local cleanup failed (canonical home — repo-conventions → _Branches_ points here).** `--delete-branch` run from inside a worktree **errors on its local cleanup** (`fatal: 'main' is already used by worktree at <primary>`), while **the remote squash-merge still succeeds**. Recover from the MAIN tree:

1. Confirm the merge landed: `gh pr view <N> --json state,mergedAt` → `state:MERGED`, `mergedAt` set.
2. Verify that the **remote** branch is gone: `git ls-remote --heads origin <branch>` is empty.
3. Clean the **local** branch: `git fetch origin --prune`, then `git branch -D <branch>` (after a squash it is no ancestor of `main`, so `-d` refuses). While a worktree still holds the branch git refuses `-D` too: do item 4 first, then this one: the teardown keeps a squash-merged branch.
4. Tear the worktree down: `pnpm worktree:teardown <N> --branch <branch>`. Here `<N>` is the worktree's **bare slug**, usually the Issue number (e.g. `598`), never a backslashed Windows path (Git Bash mangles it, exit `3`). Then **assert it is gone**: `git worktree list` no longer shows it. The merge is not complete until this passes: a surviving worktree reads as unfinished work to later sessions.
5. Finish the rest of the tail as in 2.2.

**Tear any slot down — the owner's after the verdict.** After every landing, not only a recovery:

- The agent's own environment-sensitive slot goes down once its check and its `Slot-suite:` line (`change-tiers.md` → Stage-B and stands, item 4) are recorded.
- The owner's Stage-B slot lives until the acceptance verdict, not until the merge: while the owner is still reviewing it STAYS UP. An active findings loop keeps it too.
- Verdict in and the `Slot-suite:` line recorded → `pnpm stage:slot down pr-<N>`, then confirm with `pnpm stage:slot status` that it is gone. No timer does it for you; `pnpm bootstrap` (`## Stage slots`) flags a slot without a current request.
- A DEFERRED verdict (acceptance parked behind a prerequisite) is not a pending one: take the slot down now and record «re-raise after X» in the PR. The re-raise ships a NEW Stage-B request comment on the head that will be walked; the same applies when the rework happens in another session.
- A `localhost` URL handed over under the declared box-unreachable fallback dies with the worktree. After the teardown boot it again from the up-to-date `main` tree, as the compiled production build (design-approval → «Serve the configured production build»), and leave it up until the review concludes. Never hand over a dead `localhost`.

**Committing from a fresh worktree (all task kinds).** Run `pnpm install` in that worktree before the first commit, for docs, config and IaC too. Never skip hooks or borrow the main tree's formatter or dependencies to avoid it; `--no-verify` stays exceptional, with a recorded reason. The install builds no workspace dependencies: before a test, build or serve that needs them run `pnpm --filter "<app>^..." build` in the same worktree.

**Before the first edit in a worktree (#359).** `EnterWorktree` or `git worktree add` moves the cwd but does NOT redirect **absolute** paths: an edit to an absolute MAIN-tree path lands in the **shared main tree**, and a green seen there proves nothing. Use **worktree-relative** or **`.claude/worktrees/<N>/…`** paths, check that one resolves under the worktree before editing, and run tests and builds **from** the worktree. If edits leaked into main: copy them into the worktree, then `git restore` the tracked files and delete the new untracked ones in main, only after `git status` / `git diff` show that the diff is exclusively yours.

## Output

- PR merged into `main`, head branch deleted.
- The tail complete: main tree in sync, board Done, worktree gone, re-sweep read.

## Failure mode

- Any other merge command (`--merge` instead of `--squash`, omitting `--delete-branch`, adding `--auto` in Phase 0, or `git push origin main` directly) is a process violation per ADR-0008 §2.6 (interim process-level merge contract).
- Invoking this skill while the latest review verdict is `REQUEST_CHANGES`, or absent without one of the three excuses under Input — process violation per `request-mode-a-review`'s `Cannot proceed without` clause.
