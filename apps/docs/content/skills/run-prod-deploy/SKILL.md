---
title: "run-prod-deploy"
description: "Procedural skill (inline): every green `main` ships to production by itself; what to do when it does not: holds, release by hand, verify, rollback, redeploy, stop, break-glass."
name: run-prod-deploy
mode: inline
---

# run-prod-deploy

**Execution contract:** Read [portable agent discipline](../../agent-discipline.md) before first use; map tools/models to the active harness and preserve its authorization, context and memory rules. **Kind:** procedural · **Mode:** inline. **`/deploy`** means: read this skill and execute it.

**Every green `main` ships by itself.** While the variable `AUTO_DEPLOY` is `on`, `auto-deploy.yml` dispatches `deploy-prod.yml` for the current release candidate. Readiness is decided at merge (Mode (a), Stage-B, `Release-requires`): not ready → not merged; merged → nothing more to do. You act when a release was refused, failed or rolled back, production is broken, the switch is off, or the owner asks. The owner runs nothing.

Inside: `tools/deploy/README.md` (tooling), `infra/deploy/README.md` (boxes), [release-cycle spec](../../specs/tech/2026-07-15-release-cycle-context-freshness-design-en.md) §10 («spec»: policy), [release-pipeline spec](../../specs/tech/2026-10-16-release-pipeline-off-workstation-en.md).

## Is a merged change live, and if not, why

```bash
curl -s https://api.doctor.school/v1/health | jq -r .version # the live SHA
git fetch origin && git merge-base --is-ancestor <squash SHA> <live SHA> && echo live
pnpm release:lane # candidate, `main` runs, deploy queue
gh run list --workflow main-candidate.yml --limit 5 # red ones too: the lane shows none
gh run list --workflow auto-deploy.yml --limit 5 # decisions; a skipped run decided nothing
gh run view <run-id> --log # why the newest one released nothing
```

A merge gets one `main-candidate.yml` run: images, full CI, stage suite. One runs, one waits; a newer merge replaces the waiting one (`cancelled`, no job). **Do not re-run it** (its commit ships in the next), unless your re-run replaced the newest commit's. A commit that changes nothing production or the suite uses gets only the CI: green run, no `stage-suite`, no release, nothing to do (its summary says why; spec §10.12 item 3). The candidate is the newest `main` SHA with a green `stage-suite`. A release usually starts 1.5–4 hours after the merge. Nothing red and less time gone, or the log waits for CI or a release → do nothing; bootstrap's merged-not-live list is no task. Otherwise, by log or notice:

- **`stage-suite` red, no new candidate** → fix the cause of the red `stage / …` job: `gh run view <run-id> --log-failed`; for `stage / converge` its `::error::` line. `slot-hold: slot main is held by …` = a workstation suite run has the stage: wait for its end (2 h at most), then converge again. A flake or old golden data → converge and suite again (rule below): `gh run rerun --job "$(gh run view <run-id> --json jobs --jq '.jobs[] | select(.name == "stage / converge") | .databaseId')"`. `--failed` repeats only the failed parts of the suite and the verdict, without a new seed.
- **«CI … красный»** → fix on `main`, or re-run a flake: `gh run rerun <run-id> --failed`. **Re-run rule:** the run has ended, no newer Main candidate waits or runs, a `DEBT.md` line (repo-conventions → «CI rerun ≠ free»). The green re-run releases by itself. **«CI … отменён»** → no newer run waits or runs: `gh run rerun <run-id>`.
- **A cancelled Main candidate still open** holds the next one; only its job `ci / ci` is left → `gh run cancel <run-id> --force`.
- **«pre-flight отклонил релиз»** → production is untouched. Clear the gate (Failure modes → `preflight` refuses), then release it again.
- **«не дошёл до замены контейнеров»**: failed or cancelled before the swap → production is untouched. Read the run (Failure modes), fix the cause, release it again.
- **«deploy-prod не закончен»**: a rollback or redeploy is unfinished → let it end; after a redeploy `gh workflow run auto-deploy.yml`.
- **«автодеплой стоит», «автооткат прода …», «откат прода …»** → §4a «After a release went wrong».
- **«не стоит впереди прода»**: production runs a hotfix off `main` → §5 «After a hotfix», once the rest of `main` is ready; `release:lane` says «older than production» → wait for a newer candidate.
- **«CI … не прочитан», «stage-suite … не прочитан», «факты GitHub не прочитаны»** → `gh workflow run auto-deploy.yml` decides again.
- **«не запустился», «прогон deploy-prod не появился»**, no such run → release by hand (§2).
- **Release it again**: nothing retries a SHA that already had a release run, `gh workflow run auto-deploy.yml` included, until a new CI or stage run of it ends. Release it by hand (§2), or let the next candidate carry it.

## What needs the owner's word

Never ask twice for a word, or for one an automatic release does not need. These always need it:

- «включай релизы» and «стоп релизы» (§4a);
- every use of break-glass (§5), the way back after a hotfix included; each gate exception separately, a valid `release-blocker` included;
- a changed production env line, and a redeploy for any reason but a red health probe (§2);
- a database restore; an app rollback held because of a migration (§4);
- before the merge of its PR: a migration that destroys data (item 4; a release never asks about one), a change that signs everybody out (item 9).

**No word needed, report afterwards:** a release by hand while the switch is on (§2); rolling off a release that broke production (§4); an incident redeploy of the live SHA (§2); every `prod-observe.yml` read.

**«го в прод» (or «выпускай», the same word) while the switch is on:** look at the lane. Waiting or under way → say so; it ships by itself. The candidate is live, newer commits are untested → say so; they ship by themselves when green. Held → clear the hold and release by hand with these words as `owner_quote`. The word waives no gate.

**While the switch is off, the word rule:**

- Every release needs the owner's word in chat, verbatim in `owner_quote`, never a paraphrase. Any session holding the word dispatches.
- Propose a release when a feature is done, once per feature, never per PR: candidate SHA, range (PRs), evidence, each held migration's register verdict.
- The word has a position in time, not a duration. It ships the green `pnpm release:lane` candidate at dispatch: everything merged before the word and during preparation. No re-judgement, no re-ask. Wait for no newer SHA. The report names PRs merged after the word.
- No green candidate, a failed gate, or a candidate that is already live: say so and hold. The word stays valid: the first green candidate with everything merged before the word ships on it.

## 1. Release-readiness checklist (spec §10.4)

Every pre-flight checks items 3, 4, 6, 7, 8, 11 and the recorded images. Go through it to clear a hold and BEFORE a release by hand, for the **whole range** `<deployed>..<target>`. A failing item holds the deployment, not diagnosis; never bypass it or re-judge risk: merge review did.

1. **Range enumerated.** `git log --oneline <deployed>..<target>`. The target is the `pnpm release:lane` candidate, never `main`'s head.
2. **All Stage-B GO.** Every `user-facing` PR in the range records `Stage-B: GO`, `batched at #<gate>` or `N/A (no visual surface) — lead-certified` (`gh pr view <N> --json body,comments`). Missing → **hold**.
3. **CI green at the target SHA.** `gh api repos/{owner}/{repo}/commits/<sha>/check-runs`, without the workflows in `NON_CI_WORKFLOW_PATHS` (`tools/deploy/ci-gate.mjs`). A run queued, or cancelled before it started, has no check-run: see `gh run list --commit <sha>` too.
4. **Migrations.** The check `migrations` holds every statement it cannot prove safe for the previous release (allowlist: spec §10.12 item 1). It ships only with a valid entry in `apps/api/migration-review.json` at the target: `verdict` `safe` / `rollback-unsafe` / `destroys-data`, a true `reason`, for `destroys-data` the owner's word verbatim. No entry → the release waits for a PR that lands it; no `owner_quote` replaces it. An edited or deleted shipped file always holds.

   **Contract-migration gate**, for a migration that drops a column or constraint, or stops itself with `RAISE EXCEPTION` on existing rows. Besides the register entry all of these are met, or the release **HOLDS**:
   - **(a) The precondition is read on production right before the dispatch**, not earlier: `gh workflow run prod-observe.yml --ref main -f verb=observe -f name=table-empty -f params='{"table":"<table>"}'`, then `pnpm prod:read <run-id>` prints `{"empty": true}` or `false`. Not `table-rows`: it shows 0 and 1 alike. The table joins the `table-empty` list (`infra/deploy/bin/ds-deploy-entrypoint`) **in an earlier release than the migration**, never in its own PR. Exit 2 (not installed) **HOLDS**. Fallback, also when the workflow is down: a break-glass read on the owner's go (§5): `ssh ds-data-prod "sudo docker exec ds-data-prod-postgres-1 psql -U ds -d ds_prod -Atc 'select count(*) from <table>'"`.
   - **(b) Authoring freeze.** Tell the admin operators not to create or edit the entity until the health check (§3) passes, then **repeat read (a)**: it gates the dispatch.
   - **(c) Restore point.** The release takes a pgbackrest `incr` backup before migrating. Confirm it in the driver's journal (Failure modes); write its label and time into the release record comment. Never `dev:snapshot` on prod.

   **Neither the pre-flight nor the trigger waits for (a) and (b).** So the migration's PR carries `Release-requires: #N`, an Issue for them; merged without it → add it to the PR body before the release starts. Both met → close the Issue and release by hand at once (§2). Not met → never weaken the migration or delete production rows: open the data path the spec requires as its own Issue, then ship.

5. **Rollback ready.** The previous release is one of the latest 3 `release-*` Releases, with recorded images (§4).
6. **Target on `main`:** a full 40-hex SHA.
7. **No live broadcast (эфир gate).** `pnpm deploy:check-live`: only `CLEAR` proceeds, **whatever the content**. Wait for the end or the window 02:00–06:00 MSK, then release it again. Urgent → break-glass `--allow-live-broadcast` (§5).
8. **Release gate clear** (spec §10.10). Each of these holds, also when it cannot be read. Report a hold with SHA, gate and evidence. `--release-gate-exempt "<reason>"` exists only on break-glass, for a gate that cannot be closed yet, on the **owner's explicit go**; never for a satisfied one.
   - an OPEN `release-blocker` Issue (`gh issue list --label release-blocker --state open`). Reassess it each time by repo-conventions → `release-blocker`: remove a label that does not qualify, with an evidence comment, the Issue stays OPEN;
   - an OPEN Issue named by `Release-requires: #N, #M` in a PR of the range. Finish it, never close it just to pass;
   - an OPEN batched Stage-B gate of a PR in the range. The gate reads the Issue's **state, not its comments**: the owner's GO is recorded there → **close the gate Issue, then release it again**. No GO → it holds.
9. **A change that signs everybody out** ships in a quiet window, with the owner's ack recorded on its PR. The release follows the merge by itself: time the merge, or hold it with `Release-requires`.
10. **IdP provisioning** runs in every release: its failure FAILS it, and it is never rolled back (`infra/deploy/README.md` → «Apply order», step 9).
11. **`stage-suite` green on the target SHA.** Missing, pending or red refuses: wait for it or fix its cause.

A go to prepare is no go to release. **Extra preparation** needs a named risk that existing evidence does not cover, and an acceptance condition. If it outgrows the change, take alternatives, cost and a recommendation to the owner first.

## 2. Release by hand

`pnpm release:lane` first: a pending deploy run → wait, a new dispatch would replace it. The target is the green candidate; for a failed or lost release also its SHA.

```bash
gh workflow run deploy-prod.yml --ref main -f sha=<40-hex sha on main> -f owner_quote="<the owner's words, verbatim>"
```

- **`owner_quote`** goes into the Deployment record; empty is refused. The owner gave a word → that word. Switch on and no word → the reason (the fix PR, or the held or failed run) and `release-cycle spec §10.12`; never words the owner did not say. Never copy the trigger's own quote («continuous deployment — …»): the run then counts as automatic and clears no hold.
- **Production runs a hotfix** → the box refuses every release of `main` from here: §5 «After a hotfix».

**Incident recovery is not a release.** A prod health probe is red (a release caused it → §4): diagnose read-only from the monitoring box, then redeploy the live SHA under the owner's standing authorization with exactly this quote; tell the owner the cause afterwards: `gh workflow run deploy-prod.yml --ref main -f mode=redeploy -f sha=<live sha> -f owner_quote="redeploy разрешаю (standing authorization 2026-10-28) — incident: <probe> red since <UTC>"`. Runbook: [prod-incident-response](../../operations/prod-incident-response.md). **Check the Zitadel pin of that SHA first** (command and the way out: its §5). Never release or redeploy a SHA that pins 4.17.3 (production runs 4.22.1); after a Zitadel recovery, never one that pins 4.22.1 or names another Zitadel database.

**A changed prod env line** (ds-api-prod's `api.env`, compose `.env`) needs no release and no break-glass key, only the owner's word, verbatim: `pnpm prod:api-secret` on the workstation, then `data-secret.yml`, no redeploy after it. Commands, names, fallback: `infra/deploy/README.md` → «Changing an api.env or compose .env line»; ds-data-prod's pgBackRest key (`pnpm prod:data-secret`): there → «Rotating the box's pgBackRest S3 key». A file changed any other way needs `-f mode=redeploy -f sha=<live sha>` with the owner's word as `owner_quote`.

## 3. Poll the run, then verify

For a release you dispatched, repair or were asked for: find the run with `gh run list --workflow deploy-prod.yml --limit 1`, wait with `pnpm run:wait <run-id> --timeout 540`, again on exit 2. Then all three:

- **Deployment record** — `gh api repos/{owner}/{repo}/deployments?environment=production\&sha=<sha>` has ONE record with the quote and the new `release-YYYY.MM.DD-n` tag, its latest status `success`.
- **Health** — `/v1/health` reports the deployed SHA.
- **Digest content**, not its HTTP 200 — the `release-digest` log says `delivered … (N product PR(s))`. No «release done» until N>0 **or** the owner knows that zero is intended.

Report the deployed SHA, the evidence and the PRs; only then is it finished. A gate stops it → record what is not live and what it awaits. Where it applies:

- **The release changed box state** (pgBackRest or PostgreSQL image, resolver, cloud-init, converge): `gh workflow run prod-observe.yml --ref main -f verb=host-state`, then `pnpm prod:read <run-id>`.
- **It shipped the LAST open feature of a track-release milestone:** close its gate Issue and the milestone (`gh api -X PATCH repos/doctor-school/ds-platform/milestones/<n> -f state=closed`).

**Lost contact is not a failure.** The run failed, the Deployment status is `error`, the release still runs on the box. Do not roll back on this alone; `pnpm deploy:probe` shows what the boxes run. Release the same SHA again by hand with the same owner's quote (an automatic release: a quote naming the lost run). It attaches to the running release or reads its result.

## 4. Rollback (app-only)

A release visibly broke production (smoke, site or login down): roll it off at once without a word, then tell the owner. First check for an automatic one: `gh run list --workflow deploy-prod.yml --limit 5`.

```bash
git fetch origin --tags && git rev-parse "<release tag>^{commit}" # tags: gh release list --limit 4
gh workflow run deploy-prod.yml --ref main -f mode=rollback -f sha=<target sha> -f reason="<why>"
```

The target is one of the latest 3 `release-*` Releases, behind the live SHA; after a release that failed past its swap, the last successful one. Older → refused: roll forward with a fixed `main`. A rollback waits for no gate or broadcast and undoes neither data nor a Zitadel upgrade. Verify the record and `/v1/health` as in §3. Dispatch at once; **it starts when the bad release's run ends**, health watch included: 11 to 17 minutes after its success, sooner on red health (the watch is cut at 20); up to twice that when a second machine repeats the watch.

- **Refused on `migrations`** → production may carry a migration the target cannot run on: `rollback-unsafe`, `destroys-data`, `safe` but the target is not the release before it, no valid entry, edited, deleted or unreadable. Ask the owner, with that line. On their word repeat the command with `-f owner_quote="<their words, verbatim>"`; it releases this check alone.
- Status `error` (lost contact, time-out, `not-started`) → dispatch the same SHA and reason again.
- A **bad migration**, not app code → database restore (`infra/deploy/README.md` → Rollback), on the owner's word.
- **Automatic rollback.** A release that fails after its swap, or whose health turns red within 10 minutes of its success, rolls itself back: «автооткат прода …». A machine that gets no answer at all does not decide: a second one repeats the watch (`bake-again`). It only notifies («автооткат прода не выполняется») over such a migration, on an unknown outcome or previous SHA, after a green smoke, or when neither machine confirmed the release («не подтверждён»: check `/v1/health` yourself). A failed one is not retried; refused by its pre-flight: «автооткат прода не начался». After any such notice read the rollback run and the records, and decide.

## 4a. Continuous deployment — the `AUTO_DEPLOY` trigger

**Kill switch.** Only on the owner's word; report the change in one line. «включай релизы» → `gh variable set AUTO_DEPLOY --body on`; the next CI, stage or release run that ends decides, or at once `gh workflow run auto-deploy.yml`. A release cancelled or refused at the stop does not start again: release it by hand (§2).

**«стоп релизы»** also covers the release under way:

1. `gh variable set AUTO_DEPLOY --body off`.
2. `gh run list --workflow deploy-prod.yml --limit 5`: find an unfinished `Deploy prod release …`, automatic (`auto`) or by hand.
3. `gh run view <run-id> --json status,jobs`: has its `deploy` job reached the step `Start the release driver`?
4. Not reached → `gh run cancel <run-id>`; production is untouched, no hold follows. Reached → do **not** cancel: the box goes on without the job. Let it finish and report it.
5. From now on the word rule governs; rollback and incident redeploy work as before. A late automatic dispatch refuses itself.

**After a release went wrong** (failed past its swap, red health, unknown outcome) and after **any** rollback run the trigger holds, because `main` may still carry the broken commit. To clear the hold:

1. Merge the fix or the revert, and wait until the `pnpm release:lane` candidate contains it.
2. Release that candidate by hand (§2), `owner_quote` naming the fix PR, after the owner's words if there are any (switch off: they are required).
3. It succeeds with no rollback of its own → automatic releases resume. Nothing else clears the hold. Never re-run an old failed release or rollback: that can bring a cleared hold back. A refusal, a failure before the swap and a redeploy set no hold.

## 5. Break-glass: `pnpm deploy:prod`

Only on the owner's word, under the owner's offline `breakglass` key, for what the workflow does not do: a hotfix `--ref`, the way back to `main` after it, a workstation `--rollback`, and the exceptions `--skip-ci-check`, `--allow-live-broadcast`, `--release-gate-exempt "<reason>"`, `--skip-rehearsal "<reason>"`, each on the owner's explicit go for exactly that. Run it as its own statement from a clean `main` checkout level with `origin/main`. **The trigger does not see a workstation `--rollback`** and would release the next green `main` over it: ask for «стоп релизы» together with the break-glass word, and switch off first (§4a).

**Hotfix (`--ref <sha>`, spec §10.11):** ONE fix ships, the rest of `main` is not ready. The fix lands on `main` first. Its pre-flight runs the stage suite itself (`STAGE_BASIC_AUTH_PASS`, stage ssh: `tools/staging/README.md`).

```bash
curl -s https://api.doctor.school/v1/health | jq -r .version # DEPLOYED
gh pr view <PR#> --json mergeCommit -q .mergeCommit.oid # FIX
git fetch origin --tags && git switch -c hotfix/<N>-<slug> <DEPLOYED>
git cherry-pick -x <FIX> # each fix, oldest first
git push -u origin hotfix/<N>-<slug> && gh workflow run ci.yml --ref hotfix/<N>-<slug>
gh run list --branch hotfix/<N>-<slug> # wait: ci.yml and runtime-images.yml green
pnpm deploy:prod --ref $(git rev-parse origin/hotfix/<N>-<slug>)
git push origin --delete hotfix/<N>-<slug> && git branch -D hotfix/<N>-<slug> # once recorded
```

It refuses a target not cut from the live SHA, or with a commit not on `main`; a release went live meanwhile → cut the branch again. A conflicted cherry-pick means another order: never resolve it by hand. No automatic rollback watches a break-glass release.

**After a hotfix** production is off `main`: the trigger holds, and the box refuses `main` through `deploy-prod.yml` as a downgrade (until #5131 is fixed). Once the rest of `main` is ready, the way back is `pnpm deploy:prod` without `--ref`, on the owner's word: it ships the head of `origin/main` under the same gates. That head has no images because its run skipped them → `gh run rerun <run-id>` of its Main candidate runs everything.

**GitHub Actions is down.** A fix without recorded images cannot ship: only an Actions run builds them. Possible, on the owner's word:

- forward (reads GitHub's API): `pnpm deploy:prod` when the head of `main` has images, green CI and `stage-suite`; else `--ref` with an older `main` SHA that has images and green CI and is ahead of the live one;
- back: `--rollback <sha>`, one of the latest 3 releases. It checks no migrations: first read the line `migrations` of `REASON=check node tools/deploy/release-runner.mjs rollback-preflight --sha <sha>`; refused → show it to the owner. A failed break-glass release is not seen: compare `<sha>..<failed SHA>` by hand.

## `main` stays deployable — revert by default (spec §10.10)

A release ships the whole range. Never leave a known-broken PR on `main` without one of these:

- **Revert it from `main`** — the default: a normal PR with `git revert <squash-sha>`, the defect Issue, Mode (a), green CI, a changeset if user-facing. The fix lands later as its own PR.
- **Or, when a revert is disproportionate,** add `Release-requires: #N` (the fix Issue) to the broken PR's body and record why. Until that Issue closes every release of `main` waits; a PR already live holds nothing. `release-blocker` is for a hazard to any deployment (item 8).

## Failure modes

A failed run names its phase and reason. The full log (for `unexpected error — see the box journal`, a failed `data-secret.yml` apply) takes no break-glass key: `gh workflow run prod-observe.yml --ref main -f verb=release-journal -f sha=<sha>`, then `pnpm prod:read <run-id>`. `not read — <reason>` in it means unread, not empty.

- **`preflight` refuses** — nothing was touched. §1 has the check's item. `recorded images for <sha>: …` → that SHA's image build (`main-candidate.yml` or `runtime-images.yml`) is missing, unfinished, failed or expired: wait or re-run it. `registry-images: …` → pruned: take the current `pnpm release:lane` candidate. Never build on the box.
- **`lacks required runtime variable(s)`** — nothing was changed. Set the line (§2), then release the same SHA again: `infra/deploy/README.md` → «Runtime env refusal».
- **Phase `rehearse`** — the migrations did not pass on a restored copy, or it could not run; production data is untouched. The report names the reason: `gh workflow run prod-observe.yml -f verb=rehearsal-status -f sha=<sha>`, then `pnpm prod:read <run-id>`. Fix the migration on `main`; never weaken the gate. `a rehearsal is running` → wait for it, then release again.
- **`freshly pulled image(s) do NOT boot`** — production is untouched: a build defect, fix it on `main`, no rollback.
- **Phase `idp-core` or `idp`** — nothing was swapped or rolls back, but the IdP core may already run a new version. Fix and release again, the same SHA included; redeploy the live SHA only after the Zitadel pin check (§2). An upgrade: `zitadel-upgrade.md` → «If the release fails».
- **SSH timeout to ds-api-prod, `/v1/health` green** — the box is not down: `infra/deploy/README.md` → «Workstation prerequisites»; in a release §3 «Lost contact».
- **`::error title=Release not cut::` on a green release** — the deploy succeeded, GitHub refused the Release. The live SHA is **no rollback target** until the next release cuts one. Record the annotation's request id in an Issue; never back-date a tag or retry to make it green.
- **A record WARN** is not a failed release: `pnpm deploy:probe`, then the same SHA again by hand.
