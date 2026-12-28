---
title: "verify-base-ci-green"
description: "Procedural skill (inline): check whether the base branch's last CI run was green before pushing."
name: verify-base-ci-green
mode: inline
---

# verify-base-ci-green

**Execution contract:** Read [portable agent discipline](../../agent-discipline.md) before first use; map tools/models to the active harness and preserve its authorization, context and memory rules.

**Kind:** procedural · **Mode:** inline.

## Input

- Base branch name (typically `main`).

## Procedure

1. The full CI of a `main` commit is the `ci` part of its Main candidate run, beside its images and stage suite. List the newest runs, the last one that ended included:

   ```bash
   gh run list --branch main --workflow main-candidate.yml --limit 10 --json databaseId,status,conclusion,headSha
   ```

2. Take the newest run that has a verdict on the CI and read its job `ci / ci`; the run's own conclusion also counts the images and the stage suite, so it can be red with a green CI:

   ```bash
   gh run view <run-id> --json jobs -q '.jobs[] | select(.name == "ci / ci") | .status + " " + .conclusion'
   ```

   Nothing printed → that run has no CI verdict: go to the run before it. Not every commit has one. At most one run is under way and one waits, and a newer push replaces the waiting one, which ends `cancelled` with no job: that is normal, not a failure.

3. Compare its `headSha` with the current base SHA. The same → that is the verdict. Older → report the verdict with its SHA and call the base itself unknown, never green.
4. If `failure`, identify which jobs failed (`gh run view <run-id>` or the workflow logs) and record the baseline-red state.

## Output

- One-line status with the SHA it is about. If `success`, no further action.
- If `failure`, the lead agent adds a disclaimer to the PR description noting that the baseline CI was already red — this disambiguates pre-existing red checks from red checks the PR introduced.

## Failure mode

- Silent push without checking — the G11 finding F-23 pattern. Author-agent reads its own PR's red CI and treats it as an introduced regression, then spends a session "fixing" a baseline failure unrelated to the change.
