---
title: "repair-flaky-test"
description: "Orchestration skill: the weekly scheduled cloud session repairs one flaky test and stops at one open PR; a local lead reviews and lands it."
name: repair-flaky-test
mode: inline
---

# repair-flaky-test

**Execution contract:** Read [portable agent discipline](../../agent-discipline.md) before first use; map tools/models to the active harness and preserve its authorization, context and memory rules.

**Kind:** orchestration · **Mode:** inline. The cloud session reads «Procedure», the local lead reads «Review and landing». Claim, checkout, REST calls, checks and the PR follow `.claude/rules/cloud-sessions.md` → Inside a cloud session.

At most one PR a week, for one test. A run with no PR is a valid result; a guessed fix is not.

## Procedure

1. **Stop at once, without a PR, when an earlier weekly repair PR is still open.** Any output here means stop, and the final message names that PR:

   ```bash
   gh api 'repos/doctor-school/ds-platform/pulls?state=open&per_page=100' --jq '.[] | select(.head.repo.full_name == "doctor-school/ds-platform" and (.head.ref | endswith("-weekly-repair"))) | "#\(.number) \(.title)"'
   ```

2. **List the candidates:** open Issues about a flaky test (drop the hits that are not about one test, such as the Issue of this procedure) and open flake lines of the debt ledger:

   ```bash
   for w in flake flaky intermittent; do gh api -X GET search/issues -f q="repo:doctor-school/ds-platform is:issue is:open in:title $w" -f per_page=100 --jq '.items[] | "#\(.number) \(.title)"'; done | sort -u
   grep -nE '^- \[ \].*([Ff]lak|[Ii]ntermittent)' DEBT.md
   ```

3. **Take one** that is unclaimed, whose test and fix fit a cloud VM (no production, staging or real credential), and that recurred most often or most recently. Check that the test still exists on `main` and that no merged PR has fixed it; the clone may be shallow, so ask GitHub, not `git log`: `gh api -X GET search/issues -f q='repo:doctor-school/ds-platform is:pr is:merged <test file name>'` and `gh api -X GET repos/doctor-school/ds-platform/commits -f path=<test file>`. Claim it on its Issue. A `DEBT.md` line without an Issue gets one first: `POST repos/doctor-school/ds-platform/issues` with the fields of repo-conventions → Issue conventions (`type`, `labels[]`, `milestone`, `assignees[]`).
4. **Prove the cause before fixing it:** a reproduction that fails reliably because of that cause — a forced order or delay, a starved CPU (`taskset -c 0 …` beside a busy loop on the same core), a measured time against the limit. Keep its command and output for the PR. A guess is not a cause, and neither is a failure that merely came back.
5. **Fix the mechanism.** Not allowed: a larger timeout, a retry, a skip, a removed or weakened assertion, a removed test. If the product code is at fault, fix that. If the fix would change approved behaviour or needs an owner decision, record it on the Issue with the evidence and stop.
6. **Prove the fix:** the same reproduction passes, and the test passes in repeated runs, for example `for i in $(seq 20); do pnpm --filter <package> exec vitest run <file> || break; done`. The PR gives the number of runs and the times before and after.
7. **Cause not proven:** write what was tried on the Issue as a stop-state comment, first line `Claim released: <why>`, and go back to step 3 for one more candidate. After the second one, stop.
8. **Open the PR** from `<prefix>/<N>-weekly-repair`, not as a draft: cause, reproduction before and after, runs and times. It closes the flaky-test Issue (`Closes #<N>`) and marks its `DEBT.md` line, if there is one, `[x]` with `(→ #<N>)`. Stop there.

**Final message.** The PR; or, when there was nothing to fix or nothing was proven, that there is no PR and why. Both ways it lists the candidates looked at.

## Review and landing

The PR belongs to the local lead sessions, not to the owner. `pnpm bootstrap` shows it in `## Warnings` as `weekly repair PR`. The local lead that sees the row takes it after its own task and before it names the next one:

1. Comment on the PR that you take it; leave it alone if another session already did, or if the branch is in a fork (the weekly session pushes to this repository).
2. Read the diff for the not-allowed list of step 5 and the body for the proof of steps 4 and 6, whatever the change tier is. A test-only Ship PR needs no Mode (a), but it does need this reading.
3. The review its tier requires, green CI, `pnpm pr:land <PR>`. Findings go to the PR as cloud-sessions.md → Rework says.

## Schedule

Weekly, Monday 01:00 UTC (`0 1 * * 1`), an Opus model. The local lead creates and changes the scheduled task with the `RemoteTrigger` tool. Its whole prompt is this pointer, so the procedure changes only in this file:

```text
Weekly flaky-test repair in doctor-school/ds-platform. You run in a Claude cloud session. Read first: .claude/rules/cloud-sessions.md → Inside a cloud session, AGENTS.md, CLAUDE.md, apps/docs/content/agent-discipline.md. Then follow apps/docs/content/skills/repair-flaky-test/SKILL.md → Procedure: it picks the task and says when to stop. Do not merge or deploy. End with a short report in Russian.
```
