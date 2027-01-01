# `tools/deploy/` — prod deploy tooling (DSO-126/127/128/129)

Idempotent, one-command production deploy for the always-on Timeweb environment
(api-prod public + data-prod private). Formalises the on-box runbook in
[`infra/deploy/README.md`](../../infra/deploy/README.md) §5–§10 — that README is
the operational SSOT; this directory is the executable form of its steady-state
steps. A production release runs in **Actions** (`deploy-prod.yml`, below): every
green `main` ships through it by itself (continuous deployment; while `AUTO_DEPLOY` is
off the agent dispatches it on the owner's word in chat), and the box-side release driver
on ds-api-prod runs `prod.mjs --local` (release-pipeline tech spec
[`2026-10-16-release-pipeline-off-workstation-en.md`](../../apps/docs/content/specs/tech/2026-10-16-release-pipeline-off-workstation-en.md);
release policy: release-cycle spec §10.2 and §10.12). The
workstation command `pnpm deploy:prod` is **break-glass** only, run as `breakglass`
under the owner's offline key (hotfix `--ref`, `--rollback`, the gate exceptions);
**first-time provisioning** (Terraform, DNS, secrets, Zitadel first-boot
bootstrap) is a one-time human setup, out of the steady-state loop.

| File                       | `pnpm` alias                                                              | Role                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| -------------------------- | ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `prod.mjs`                 | `deploy:prod`                                                             | The release pipeline: run box-local by the release driver (`--local`, the Actions path), or from the workstation as break-glass (`--ref`, `--rollback <sha>`, the gate exceptions).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `smoke-prod.mjs`           | `deploy:smoke`                                                            | Live prod HTTP + TLS smoke; also called by `prod.mjs` post-`up -d`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `release-notes.mjs`        | `deploy:release-notes`                                                    | Aggregated PROD release note to Mattermost (#868); render+POST seam fired from CI on `deployment_status: success` (`release-digest.yml`, #968).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `live-broadcast-check.mjs` | `deploy:check-live`                                                       | Read-only live-эфир probe (`GET /v1/public/events`, spec §10.4 item 7): `CLEAR` exit 0 / `LIVE`+`UNKNOWN` exit 1 (fail-closed); also a `prod.mjs` pre-flight hold.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `deploy-probe.mjs`         | `deploy:probe`                                                            | One-line box-reality probe (#905): health SHA + running api/portal/admin images/status over ssh; the STALLED watchdog message routes here.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `rollback-floor.mjs`       | —                                                                         | Rollback compatibility-floor guard (012 EARS-24, #1607): refuses a `--rollback` target that predates migration 0036 once prod has applied it (see below).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `auto-rollback.mjs`        | —                                                                         | The release run's automatic rollback (#4650): the 10-min `/v1/health` bake after a success, repeated on a second machine when the first got no answer (#5267), the rollback-or-notify decision after a failed release or red bake, and the owner's Mattermost notice (see Automatic rollback below).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `auto-deploy.mjs`          | —                                                                         | The continuous-deployment trigger (#4651, #4761), run by `auto-deploy.yml` while `AUTO_DEPLOY` is `on`: releases the lane candidate, waits or holds with one notice; also the notice of a refused automatic release (see Continuous deployment trigger below).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `idp-policy.mjs`           | —                                                                         | Pure seams for the pipeline-owned IdP provision converge (#1997): the password-complexity read-back verdict and the `@ds/schemas` `PASSWORD_MIN_LENGTH` extraction consumed by `prod.mjs` (see step 5c).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `release-gate.mjs`         | —                                                                         | Release-blocker + open-batched-Stage-B pre-flight hold (#1662): probe + pure verdict consumed by `prod.mjs` (see below).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `migration-guard.mjs`      | —                                                                         | Release pre-flight check `migrations` (#4649, release-cycle spec §10.12 item 1): parses every migration the `<deployed>..<target>` range adds with the PostgreSQL 17 parser (`@libpg-query/parser`, a root devDependency loaded by dynamic import, so only `preflight`, the automatic `decide` and a rollback over a migration need the root-only install `deploy-prod.yml` runs — for a rollback it continues on error: an app-only range needs no parser, a migration without it reads «не прочитана» and holds) and classifies its AST against an allowlist (spec §10.12 item 1); a statement off the allowlist is contracting — it destroys data, an app rollback cannot run against it, or the guard cannot prove otherwise (a drop or `CASCADE`, a rename, column type change, `DROP DEFAULT`, `ADD COLUMN … NOT NULL` without a `DEFAULT` on an existing table, `DELETE`/`TRUNCATE`, an `UPDATE` of a pre-existing column or any `UPDATE` / `DELETE` in a function body, a trigger on an existing table unless it is `AFTER` with a vetted function of this migration that cannot refuse the write (no `RAISE EXCEPTION` / `ASSERT`, itself or in a function of the migration it calls), a replaced trigger function that raises / asserts (also through such a call) / returns `NULL` or `OLD` / assigns `NEW`, `SET NOT NULL` (or a `PRIMARY KEY`) on a column the migration added without a `DEFAULT`, an `ADD CONSTRAINT` that names no column (`USING INDEX`, `CHECK (false)`), a `DROP INDEX` of an index the migration did not create, a `DROP CONSTRAINT` of a name neither `_fk` nor `_check` nor added by the migration nor re-added under that name on the same table as a `CHECK` / `FOREIGN KEY`, `REVOKE`, a `pg_*` role grant or a `SUPERUSER`-class role, pg_partman retention, a non-built-in function call, dynamic SQL, an edited shipped file, unparseable SQL); the test is whether the previous release's writes fail deterministically — narrowing an existing column (`ADD CONSTRAINT`, `SET NOT NULL`) passes — `SET NOT NULL` passes on a column the previous release already writes; on a column this migration added, only with a `DEFAULT` — because the migration rehearsal replays it on a restored copy of production, so violating live rows fail the release before the swap — and holds unless the migration register `apps/api/migration-review.json` committed at the target carries a valid entry for the file (#4704: `verdict` safe / rollback-unsafe / destroys-data + `reason`; destroys-data also `ownerQuote` + `ownerQuoteSource`), decided in review of the PR that adds it; an edited or deleted shipped file always holds, and no `owner_quote` releases a migration (skill `run-prod-deploy` checklist item 4). Also exports `reviewPrMigrations`, the core of the BLOCK guard `tools/lint/migration-review-lint.ts` (`pnpm lint:migration-review`). Consumed by `release-runner.mjs preflight`, `auto-rollback.mjs decide` and the guard. |
| `stage-main-check.mjs`     | —                                                                         | Stage `main` check (#2701): the last pre-flight step of a `--ref` hotfix — converge the stage `main` slot to the target and run the full stage suite from a clean checkout of it (see below). A `main` target reads the `stage-suite` status instead.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `registry-retention.mjs`   | —                                                                         | Container-registry retention (#3110), run only by `registry-retention.yml`: keeps the last 3 releases, the latest production deployment, the newest 3 `main` images, the newest green-`stage-suite` `main` commit (#3240; not found ⇒ deletes nothing), every newer `main` commit whose `stage-suite` is pending and the commit of every waiting or running Main candidate run (#3752, #5127; an unreadable `head_sha` ⇒ deletes nothing, #4508), the target of every queued or running `deploy-prod.yml` run (#3654; an unreadable target ⇒ deletes nothing), the open hotfix and PR heads, deletes the rest (`infra/deploy/README.md` → Container registry).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `release-lane.mjs`         | `pnpm release:lane`                                                       | Read-only release lane (#3561): live production SHA, the release candidate (newest `main` SHA with a green `stage-suite` — the walk retention keeps, `lib/registry-retention.mjs`), the Main candidate runs under way and waiting, the hotfix and PR image builds (`runtime-images.yml`) and the `deploy-prod.yml` queue (a pending deploy means a new dispatch would cancel it). The release target for `run-prod-deploy`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `data-secret.mjs`          | `prod:data-secret`, `prod:api-secret`                                     | The box secret rotation: ds-data-prod's `data.env` (#4068; release pipeline spec §5 «Data-prod verbs.» → `secret-apply`) and, with `--box api` (`prod:api-secret`, #4153; §5 «Api-prod secret verbs.»), ds-api-prod's `api.env` / compose `.env`. The live prod SHA as its argument and `NAME=value` lines of the box's allowlist on stdin (on the api box `NAME=<generate>` for a value the box generates) → the base64 CMS ciphertext (one use: SHA-bound, nonce, 6 h) to the committed `infra/deploy/keys/data-secret-recipient.pem` / `api-secret-recipient.pem`, the input of `data-secret.yml`; the plaintext never touches disk. Also the workflow's runner-side `verdict` of the unit. Runbooks: `infra/deploy/README.md` → «Rotating the box's pgBackRest S3 key», «Changing an api.env or compose .env line».                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `prod-read.mjs`            | `prod:read`, `prod:schema-drift`, `prod:read-key`, `prod:read-result-key` | The prod read path (#3646; release pipeline spec §5 «Prod read verbs.»): decrypt one `prod-observe.yml` run's ciphertext artifact into `~/.ds-platform/prod-read/<run-id>.json`; the drift of a `schema` answer against the journal and the newest drizzle snapshot (exit 0 / 1 drift / 2 usage); the owner's read-key step; the lead's result-key step. Also the workflow's runner-side input, `capabilities` and status-line checks.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |

## Release from Actions (`deploy-prod.yml`, #3158)

The normal production release runs in Actions, never from a workstation (spec
`apps/docs/content/specs/tech/2026-10-16-release-pipeline-off-workstation-en.md`
§3 item 3, §5 «Prod release driver.»). While `AUTO_DEPLOY` is on, the trigger dispatches it (Continuous deployment trigger below); while it is off, the agent
dispatches it on the owner's word in chat, with that word verbatim; the word ships
the green `pnpm release:lane` candidate at dispatch, with no re-ask (release-cycle
spec §10.2):

```bash
gh workflow run deploy-prod.yml --ref main -f sha=<40-hex sha on main> -f owner_quote="<the owner's words>"
```

| Job         | What it does                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `preflight` | refuses an empty / whitespace-only `owner_quote` first; then `node tools/deploy/release-runner.mjs preflight --sha <sha>`: SHA in `main` · `stage-suite` status success · CI green · release gate · migrations non-contracting or carrying a valid entry in the register committed at the SHA (`migration-guard.mjs`, #4649, #4704) · live-broadcast gate · recorded `images-<sha>.json` exists · the registry serves its digests |
| `deploy`    | Environment `production` (`deployment: false`): `ssh deploy@<api-prod> "release prod <sha>" < images-<sha>.json`, polls `status prod <sha>` (status lines only), then `release-runner.mjs record`: release cut on success + the ONE Deployment record (success or failure, with the quote)                                                                                                                                        |
| `digest`    | on a newly recorded success only (`recorded=new`): calls `release-digest.yml` (`workflow_call`) with `MATTERMOST_WEBHOOK_URL` passed                                                                                                                                                                                                                                                                                              |

- **Same gates as the workstation path, no escape hatch.** The checks are the
  modules `pnpm deploy:prod` uses (`ci-gate.mjs`, `release-gate.mjs`,
  `live-broadcast-check.mjs`, `lib/registry.mjs`); `stage-suite` (set by
  `stage.yml`) replaces the operator's stage `main` check, as it does on the
  workstation path for a `main` target. `--skip-ci-check`,
  `--release-gate-exempt`, `--allow-live-broadcast`, `--skip-rehearsal` and `--ref` exist only on
  `pnpm deploy:prod` (break-glass); the rollback runs here in rollback mode
  (below), and `pnpm deploy:prod --rollback` stays its break-glass twin. The CI check drops the
  check-runs of the workflows in `NON_CI_WORKFLOW_PATHS` (`ci-gate.mjs`) by workflow
  path. These include `deploy-prod.yml` (an earlier failed attempt),
  the changesets `release.yml`, `registry-retention.yml` (#3684), the box reads
  `recovery-custody.yml` (#3662) and `prod-observe.yml`, the box operation
  `data-secret.yml` and `zitadel-restore.yml`, the announcements `release-digest.yml` and
  `release-public-post.yml`, `auto-deploy.yml` (#4761), and the independent dependency
  audit `pnpm-audit.yml` (#3374). Every other repo workflow keeps gating, above all
  `main-candidate.yml`: the images, the full CI, the two originals workflows
  (`public-feed-entry.yml`, `material-pages.yml`) and the stage suite of the commit are
  jobs of one run, attached to the commit they test (#5127, #5178). The originals have no run
  of their own on a push, so a red one is a red job of that run. Images and stage that the run
  skipped (#5178) count as passed here; after a failed image CI and originals are skipped
  too, and the image's own red holds the commit. The `stage-suite` status on
  that commit is required apart from it. Check-runs of a run started by `workflow_run`
  are dropped, by that event: they attach to the `main` head of their moment, so they
  can be another commit's red (#4761; the stage runs from before #5127).
  A gating run that has not ended, or was cancelled before any job started, has no
  check-run: it counts by its own state, as pending or red (#4761). So does a re-run that
  was replaced while it waited, although its first attempt's successes are still listed.
- **The registry still serves the target's images (#3654).** Every pre-flight
  (release, rollback, redeploy) ends with `registry-images`: each digest of
  `images-<sha>.json` must be what the registry serves under `<image>:<sha>`, one
  manifest — the box driver's own check, read with the pull-only
  `REGISTRY_PULL_TOKEN` (the job joins Environment `build` with `deployment: false`
  for that secret alone). A target retention pruned is refused before any box step:
  `pre-flight refused (registry-images): the registry no longer serves the recorded
images of <sha12>: admin, portal (…)`. Pick a SHA whose images the registry
  still serves (`pnpm release:lane`). A run's title ends with its target SHA
  (`run-name`), so retention keeps the images of a queued or running release.
- **One release at a time.** `concurrency: deploy-prod`, never cancelled — its own
  group, not the changesets workflow's `release`. A re-dispatch of the same SHA
  reattaches to the running driver unit (`attached`) or reports
  `already-succeeded`; to run a succeeded release of the live SHA again (an env
  file changed on the box) dispatch redeploy mode (below). The stage `main` driver never
  gives that answer: a finished converge runs again and seeds the golden data again (#5168).
- **Status line (#3439).** Each poll prints
  `status: driver=<active> rc=<rc> step=<step> state=<state>` from
  `release-runner.mjs release-status`. `step` is the last step ds-release recorded,
  which is not where a red smoke (a plain child process) or an early refusal (no
  step yet, `step=-`) stopped, so a failed run adds
  `phase=<plan phase> reason=<one line>`: prod.mjs's `die()` writes the phase its
  plan walker is in and a reason to the file the driver unit hands it
  (`DS_RELEASE_FAILURE_FILE`). A red smoke's reason names its failing probe
  labels. The unit records the note root-only as
  `/var/lib/ds-platform/release-driver/<sha>.failure`, and `unit-state` reports it
  as `driver.failure`. A failed download records `phase=download`, an exit without
  a note `exited <rc> without a failure note`. Both sides bound the note to a strict
  phase id and one control-free line of at most 160 characters. The reason is an
  allow-list: only a refusal prod.mjs authors, a `die(…, { authored: true })` whose
  first line interpolates no Error message, stderr or box output (a
  `prod-local.test.mjs` source check holds every such call to that), or a refusal
  the PostgreSQL guard raises (`postgres-guard.mjs` `postgresGuardRefusal`: only the
  guard's own `fail` marks one, keyed to its exact text; a `postgres-guard.test.mjs`
  source check holds every guard message to fixed text), gives its first line. Every
  other failure (the `main().catch` catch-all, a wrapped child-process error — the
  probe's `PostgreSQL evidence unavailable: …` included — a JSON.parse or network
  error) reads `unexpected error — see the box journal`, with its phase still named;
  the full message and the journal stay on the box, and `prod-observe.yml`
  `release-journal` reads them with no break-glass key (below). The failure
  Deployment record's status description reads
  `release failed @ <sha12> in <phase>: <reason>` (redeploy alike), and its payload
  keeps the note as `failure`. A new attempt drops the earlier note.
- **Record.** `deployment-record.mjs` `recordDeployment` writes the Deployment
  with `GITHUB_TOKEN`; the driver's `previousSha` is the basis of the
  Deployment-record notes. Events of `GITHUB_TOKEN` start no workflow, which is
  why the digest is called explicitly. A record that could not be written fails
  the job (`::error::`).
- **Lost contact.** When ssh to ds-api-prod fails four times in a row or the
  release does not finish within 60 min, the poll sets the verdict `unknown`
  before failing the job, and the record step writes the Deployment status
  `error` (GitHub's «could not determine», distinct from `failure`): the driver
  unit keeps running on the box. A re-dispatch of the same SHA records the
  verdict — it reattaches (`attached`) or answers `already-succeeded`. Before a
  success is recorded the runner reads the production Deployments: when the
  newest one carrying a `success` status is this SHA's, it prints
  `↷ already recorded` and writes nothing twice — no cut, no second record, no
  digest (`recorded=existing`); when the SHA holds only the `error` record it records
  the success, cuts and posts the digest as usual. An older success of the SHA
  does not count (#4694): re-releasing a SHA a rollback rolled off, or one a
  newer release superseded, records anew, bakes and posts its digest, so the
  newest success names what the box runs.
- **Secrets.** `PROD_SSH_KEY` + `PROD_SSH_KNOWN_HOSTS` live in Environment
  `production` (deployment branches `main`, no required reviewer) and reach only
  the `deploy` job, `data-secret.yml`'s one `data-secret` job (#4068, its
  `box=api` verbs #4153) and `zitadel-restore.yml`'s one job (#4932), pinned by
  `tools/ci/deploy-prod-workflow.test.mjs`.

### Redeploy mode (#3354)

An allowlisted line of `api.env` or the compose `.env` (a rotated key, the captcha
toggle, an IdP re-provision, a new integration's token) changes through
`data-secret.yml` with `box=api` (`infra/deploy/README.md` → «Changing an api.env or
compose .env line», #4153), whose unit recreates the stack itself — no redeploy
after it. When an env file on the box changed any other way (a name off that list,
edited under the break-glass key), the containers must be recreated at the SHA
production already runs. On the owner's word:

```bash
gh workflow run deploy-prod.yml --ref main -f mode=redeploy -f sha=<live sha> -f owner_quote="<owner word>"
```

Incident recovery uses the same mode: when a prod health probe is red, the
agent redeploys the live SHA without a fresh word, under the owner's standing
authorization (2026-10-28, «redeploy разрешаю»), with
`owner_quote="redeploy разрешаю (standing authorization 2026-10-28) — incident: <probe> red since <UTC>"`,
and reports the cause afterwards — runbook
`apps/docs/content/operations/prod-incident-response.md`.

- **Pre-flight** (`release-runner.mjs redeploy-preflight`): the `owner_quote` is
  not blank (env only, as in a release); the SHA has a production Deployment with
  a `success` status (it really was released); its `images-<sha>.json` is
  recorded. No stage-suite, CI, release-gate or live-broadcast check: the SHA
  passed them when it was released.
- **Deploy.** `ssh deploy@<api-prod> "redeploy prod <sha>" < images-<sha>.json`
  and the release's own poll of `status prod <sha>` (status lines only). The box
  driver runs the release's checks (role, manifest, on-main, registry digests,
  lock, rollback unit, lease) and refuses unless `<sha>` is the live prod SHA (the
  running `ds-api-prod-api-1`'s image tag): a newer SHA is a `release`, an older
  one a `rollback`, and the refusal names that mode. Where a release answers
  `already-succeeded`, a redeploy resets the finished unit and starts
  `ds-prod-<sha12>-driver` again — `_redeploy` runs the SHA's own
  `prod.mjs --local --redeploy` — and `ds-release` opens a fresh attempt (the
  closed, succeeded one is archived). The redeploy recreates the app tier only
  and follows the rollback's rule for box tooling and ds-data-prod (tech spec §5
  «Two trees» (a)): it **skips** `postgres-verify`, `install` (no `ds-release` /
  entrypoint / release-driver install, `installed-tree` stays the newest forward
  release's, no ds-data-prod converge), `rehearse` (it applies no migration),
  `data-prod-env`, `data-prod-up` (so
  neither the persistence plane nor GlitchTip is recreated), `backup`, `idp-core` (the start of the IdP core alone), the IdP converge and the migrate
  (`REDEPLOY_SKIPPED_STEPS` in `prod.mjs`), and ships the api-prod tree only. Its swap still
  starts the Zitadel version and database that SHA's compose file names, so check the
  **Zitadel pin rule** first (`apps/docs/content/operations/prod-incident-response.md` §5). It **runs** the test-token
  refusal, the runtime-env check (#1468), the previous-SHA read, the ds-data-prod
  live-unit check (#4097, below), the runtime config backup, the api-prod ship,
  `pull`, boot verify, the edge config validate, the swap,
  runtime configs, `verify-running-sha`, `prune`, smoke and `finish` (ds-api-prod
  only). The swap is the durable step `recreate`,
  `docker compose up -d --force-recreate` with no migrate: Compose recreates on
  `up -d` only for a changed configuration or image, and its documentation does
  not count an `env_file`'s contents
  ([docker compose up](https://docs.docker.com/reference/cli/docker/compose/up/)).
  A redeploy while that unit runs attaches (`attached`) — and that running unit
  may be the SHA's _release_ run, which swaps with the bare `up -d` (no
  `--force-recreate`); the workflow still writes a redeploy record for it. The
  driver re-reads the live SHA under its lock, so a rollback that ended in
  between refuses the redeploy.
- **Beside a data-box secret rotation** (#4097). Before its first state change a
  redeploy, like a release, runs the read-only `check` data verb on ds-data-prod
  (`ds-release check prod`, lock-free). The box answering that a `ds-prod-*` unit
  runs — a `data-secret.yml` rotation recreating postgres + pgbackrest — exits 3
  (`DATA_REFUSED_EXIT` in `lib/data-prod.mjs`) and refuses the redeploy with
  `refused on <data-prod>: … is still running`; re-run it after the unit ends. Any
  other failure (ssh down, the forced command not answering; each ssh connect of
  the redeploy's check is bounded by `ConnectTimeout=15`) does not block an
  incident redeploy, which never touches the data box: it goes on with
  `⚠ <data-prod> could not run the live-unit check (<reason>)` in its log. A
  release refuses on either.
- **After a terminal status.** No release cut and no digest (no new code).
  `redeploy-record` writes a new Deployment record of every run —
  `redeploy @ <sha12> — «<quote>»`, payload `kind: redeploy` — even though the
  SHA's release record exists; lost contact records `error`, as a release does.
- **Fallback.** Break-glass `pnpm deploy:prod` re-ships the live SHA when Actions
  or the box driver is unavailable.

### Rollback mode (#2987)

When a release visibly broke production (failed post-deploy smoke, site or login
down) the agent rolls it off without an owner word (spec §3 item 3 «Rollback
mode», §9, §10 owner decision 2026-10-22) and reports to the owner at once:

```bash
gh workflow run deploy-prod.yml --ref main -f mode=rollback -f sha=<target sha> -f reason="<why>"
```

- **Pre-flight** (`release-runner.mjs rollback-preflight`): the `reason` is not
  blank (it reaches steps only through `env:`); the SHA is the target of one of
  the latest 3 `release-*` Releases (by date and sequence; drafts skipped); it is
  strictly behind the live SHA (the newest production Deployment with a `success`
  status; compare `<live>...<sha>` = `behind`) or that live SHA itself — the last
  successful release under a release that failed after its swap, which the box,
  comparing with its RUNNING SHA, admits as `behind` (#4650); the migrations check
  below passes; its `images-<sha>.json` is recorded. No stage-suite, release-gate or live-broadcast check. The box repeats
  the ancestry and release checks as the boundary and runs the migration floor.
- **Migrations (#5088).** An app rollback leaves the database as it is, so the check
  asks whether the target can run on every migration production may have applied since
  the target was first released. It takes each SHA in the production Deployment records
  newer than the target's oldest one, whatever their state, and the SHA each rollback
  record names as rolled off (a release that failed past its swap, or was rolled off
  since, left its migrations behind while the recorded live SHA is an older one), and
  judges each range `<target>..<SHA>` by the automatic rollback's rule
  (`classifiedMigrationsViaGit`, below). A `safe` entry is judged against the release
  live when the migration first shipped (the newest `success` record then), so it passes
  only that target; one farther back holds on it, with the entry's reason. A held migration, or a range that cannot be
  read, refuses with the file and the verdict or cause. The way through is the owner's
  word: dispatch again with `-f owner_quote="<the words, verbatim>"`. It releases this
  check alone, the line says so, and the record's payload keeps it; the trigger's policy
  quote is no such word. `rollback-migrations` runs first and looks only for migration
  files: without one no parser is installed; with one a failed or hung install (limits of
  2 and 4 min) leaves the migration unread, which holds. Not seen: a release that wrote
  no Deployment record, such as a break-glass release that failed: compare `<target>..<its SHA>` by hand. The
  classifier's own «additive» is also judged against the previous release. From a checkout,
  read-only, the line `migrations` of:
  `REASON=check node tools/deploy/release-runner.mjs rollback-preflight --sha <sha>`
  (its last check needs a token only CI has and fails here).
- **Deploy.** `ssh deploy@<api-prod> "rollback prod <sha>" < images-<sha>.json`,
  then polls `rollback-status prod <sha>` (30 min, status lines only). The verdict
  (`release-runner.mjs rollback-verdict`) reads the `-rollback` unit state as well
  as the record: a dead, failed or absent unit is succeeded only with rc 0 and a
  `succeeded` record, so a unit that died with its record still `running` is a
  failure. The unit itself records `succeeded` only when `prod.mjs --local
--rollback` (which ends in the post-swap verify-running-sha) exits 0 AND the
  running api carries the target; an exit 0 that left another SHA running is
  `failed` (#4721). Lost contact (ssh down four times in a row) or the time-out (the unit
  keeps running on the box) is `unknown` → an `error` record that names which of
  the two it was (#3219).
- **A dropped start call.** An ssh drop (rc 255) during `rollback prod <sha>`
  continues into the poll: the call may or may not have reached the box. The poll
  then counts only a record that ended after this run's start call
  (`rollback-verdict --since`); no such record with no running unit is a start
  still in flight for 24 polls (6 min: the driver's GitHub and registry checks
  before the record take up to about 4.6 min), then `unknown` `not-started` — the start
  call was lost and no rollback of this run was seen within the grace (the box
  may still have refused it, or never received it). An earlier attempt's
  `succeeded` record while `rollback-status` names the target as the live SHA
  is not `not-started` but a recovered success (an earlier run lost contact and
  this re-run lost its start call too).
- **Re-run after lost contact.** Re-dispatch the same SHA and reason. When the
  first run's rollback succeeded, the target is live and the driver answers
  `already-succeeded` (its `-rollback` unit finished rc 0 and its record says
  `succeeded`) without the lock, a new record or a unit run; the poll reads that
  record and writes the `success` record once, its status saying the verdict was
  recovered by a re-run. Any other state of a live target stays refused.
- **After a terminal status.** No release cut, no digest. `rollback-record` writes
  the ONE Deployment record (`success` / `failure` / `error`) described
  `rollback to <sha12> — <reason>`, with the reason, the rolled-off SHA and
  the owner's word, if one was given, in its payload; `rollback-notice` posts «откат прода на <sha12>: <reason>» and the
  outcome to Mattermost through `release-notes.mjs` `postToMattermost` (lost
  contact, the time-out and a lost start with no rollback seen read differently).
- **Runtime configs (#3274).** The rollback puts the target's `Caddyfile` and
  `centrifugo/config.json` (from the fetched target tree; the break-glass
  `--rollback` reads them with `git show <sha>:<path>`) into the live compose
  dir after keeping the running ones, validates them like a release before its
  `up -d` (invalid → the running configs go back on disk, nothing is rolled
  back), and applies them after the `up -d` with the same restore on failure.
  A rollback that dies between installing the target's configs and the `up -d`
  (the supersede or the `up -d` failing) puts the running configs back on disk,
  then compares the running mounts with them and reports the result: a service
  the `up -d` already (re)started serves the target's config and is named for a
  restart onto the restored file. When that restore itself fails, the target's
  configs stay on disk: the report names which service serves them and which still
  serves the running ones, and says to put the running configs back from
  `/var/lib/ds-platform/runtime-config/previous/` before any restart.
- **Break-glass stays on the workstation.** `pnpm deploy:prod --rollback`, the
  hotfix `--ref`, `--skip-ci-check`, `--allow-live-broadcast`,
  `--release-gate-exempt` and `--skip-rehearsal` are not on this path. The workstation
  `--rollback` has no migrations check, only the migration floor.

## Break-glass: `pnpm deploy:prod`

The workstation path, for what the release workflow deliberately does not do: a
hotfix `--ref`, a workstation `--rollback`, and the gate exceptions. It runs only
on the owner's word, under the owner's offline `breakglass` key: it connects to
ds-api-prod as `breakglass@ds-api-prod` (`deploy` there is the CI user, forced
command only), and to data-prod through that alias's ProxyJump as `breakglass` too
(`deploy` there holds only the hop key behind its forced command; SSH aliases, below). The pipeline below is the same one the release driver runs
box-local (`--local`); the workstation run adds the operator pre-flight (clean
checkout, the PC stage check of a `--ref`), the release cut and the Deployment
record.

```bash
pnpm deploy:prod                    # release origin/main (default)
pnpm deploy:prod --ref <sha>        # HOTFIX: ship exactly <sha>, not all of main (#1881)
pnpm deploy:prod --rollback <sha>   # app-only rollback to a prior SHA-tagged image
pnpm deploy:prod --skip-ci-check    # escape hatch (loud warning)
pnpm deploy:prod --allow-live-broadcast  # эфир-hold escape hatch (owner-approved urgent ship only)
pnpm deploy:prod --release-gate-exempt "<reason>"  # release-gate + stage-gate escape hatch (reason mandatory, printed)
pnpm deploy:prod --skip-rehearsal "<reason>"  # migration-rehearsal escape hatch (owner's explicit go only; reason mandatory, printed)
```

Pipeline, fail-closed, stops at the first red step and prints a rollback pointer:

1. **Pre-flight (DSO-126)** — **stage `main` check prerequisites** first, `--ref`
   only (#2806 — below) · clean working tree · `HEAD == origin/main` · **green
   CI** for that SHA (latest check-run per name via
   `gh api …/commits/<sha>/check-runs`, restricted to suites of repo-owned
   `.github/workflows/*` runs — GitHub-injected `dynamic/*` workflows such as
   Dependabot Updates are dropped by workflow `path`, never by name, and
   `workflow_run` runs by their event (they attach to another commit, #4761); unknown
   provenance still blocks — see `ci-gate.mjs`, #2077) · **no live broadcast**
   (`live-broadcast-check.mjs`, fail-closed — #1000, spec §10.4 item 7; the
   `--rollback` path skips this hold) · **release gate** (`release-gate.mjs`,
   #1662 — below) · **recorded images** (#2981 — below) · **stage gate**
   (#3198, release-pipeline spec §3 item 3): a `main` target's `stage-suite`
   commit status, posted by the stage part of its Main candidate run, must be `success` — missing,
   pending or red refuses. Red means a test that failed twice in that run (staging spec
   §6.5, #5158), more than 10 failed tests in one part, or a part or a leg that did not
   run. The status is read through `readStageSuiteProblem`
   (`release-runner.mjs`, the release workflow's own check), so the PC needs no
   stage credentials. A `--ref` target is no `main` push, so Actions never runs
   the suite for it: it keeps the **stage `main` check** (`stage-main-check.mjs`,
   #2701 — below). Refuses otherwise. Fixes
   the deployed commit to `origin/main`'s SHA — or, under `--ref <sha>`, to
   that commit (below).
   **Recorded images (#2981).** Before anything touches a box, the operator's
   `gh` resolves the run that recorded the target SHA's images and reads its
   `images-<sha>.json` manifest (`lib/registry.mjs`, shared with the stage
   slots): the SHA's `main-candidate.yml` run, by the success of its images part
   alone — a red or running CI or stage of that run neither hides nor vouches for
   them (#5127) — or the `runtime-images.yml` run of a hotfix, a dispatch or a `main`
   commit from before #5127. A release accepts only a release build: a
   `push`/dispatch run on `main` (manifest `ref: "main"`) or on the `--ref` target's
   `hotfix/<N>-<slug>` branch (manifest `ref: "hotfix/<N>-<slug>"`), six
   release-namespace digest references (five for a target that predates `login`) (never `pr/`) for exactly that SHA. No run, a run still in progress, a failed run, an expired
   artifact or a bad manifest refuses with its cause — there is no build
   fallback and no flag to build. The same step checks (read-only,
   `sudo test -s`) that api-prod holds the pull token
   `/etc/ds-platform/registry-pull-token`, and refuses with the provisioning
   pointer if it does not. A `pr/<N>` manifest never reaches production.
   **Runtime env (#1468)** — phase `runtime-env`, after `test-token` and
   `service-set` and before `runtime-config-backup` (the first state change), in a
   release and a redeploy alike. It reads the runtime-env contract
   (`packages/schemas/src/runtime-env/runtime-env-contract.json`) from the shipped
   SHA's own tree, takes every unconditional entry plus each `when: { image }`
   entry whose image the release ships (`SIGN_IN_RECORD_KEY` with `ds-login`), and
   probes `/etc/ds-platform/api.env` over ssh: per name the last assignment is
   `absent`, `empty`, `placeholder` (a `<…>` template value) or `ok` — names and
   states only, never a value. Anything but `ok`, an unreadable file or unrecognised
   probe output refuses with the failing names and «Nothing was changed». Recovery:
   `infra/deploy/README.md` → «Runtime env refusal».
2. **Ship** — `git archive <sha>` streamed over SSH to both boxes (compose files
   and configs; no deploy key). Streams are piped in-process → Windows-safe.
   Right before it, the **runtime config backup (#3274)** keeps the `Caddyfile`
   and `centrifugo/config.json` the running caddy / centrifugo serve (read through
   `docker exec cat`; a container that cannot be read falls back to its file on
   disk) in `/var/lib/ds-platform/runtime-config/previous/` (root 0700/0600),
   outside the tree the ship replaces. The backup records the SHA it was taken for:
   a re-entered run of that SHA keeps it, so a re-run never overwrites it with
   already-shipped bytes; the next SHA retakes it (a rollback records its own
   `rollback-<sha>` key).
3. **data-prod** — PostgreSQL guard before shipping and before persistence-plane
   mutations, then immutable inspected server/sidecar images with
   `up -d --no-build --pull never --wait`. Redis retains its normal `up` path.
4. **Checkpoint (DSO-129)** — pgbackrest **pre-migrate `incr` backup** (the same
   `backup.sh` cron runs) **before** `migrate`, so a restore anchor exists at the
   pre-migrate state. Pairs with the **expand/contract** prod migration rule
   (README) so an app rollback never needs a DB rollback.
5. **api-prod** — **pull** (#2981: nothing is built on the box; one `next build`
   beside live production on the swapless 8 GB box stalled the site for ~17 min
   on 2026-09-18, #2283): the box logs in with the pull token read from its
   root-only file inside its own shell, pulls each of the six recorded digests
   (five for a target that predates `login`), tags it **`ds-api:<sha>` /
   `ds-api-migrate:<sha>` / `ds-portal:<sha>` / `ds-admin:<sha>` /
   `ds-doctor:<sha>` / `ds-login:<sha>`** and logs out (trap + explicit); a tag
   that already carries its recorded digest is reused. Every tag's RepoDigests
   must then contain its manifest digest, or the deploy stops →
   **pre-swap boot verify (#1410)** → **phase `idp-core`**:
   `up -d --wait zitadel`, the IdP core alone (#4898: a new core migrates its own
   database first, and the running containers stay up meanwhile, though signed-out
   visitors, sign-in and admin changes need the core —
   `infra/deploy/compose/api-prod/zitadel-upgrade.md`; one that does not turn healthy
   within 600 s fails the release here, before the converge; an unchanged healthy core is
   a no-op) → **phase `idp`: convergence/readback (#2149)** → `migrate` (`compose run`, no `--build`: the migrate image is the recorded
   `api-migrate` digest of the same SHA) → the api alone, until healthy (#5030) → `up -d`. The compose
   (`infra/deploy/compose/api-prod/compose.yml`) has no `build:` and tags every
   `ds-*` image `${DEPLOY_SHA:?}` from the `DEPLOY_SHA` `.env` the script writes
   beside `compose.yml` (DSO-127) — a compose call without it is an error, never
   a build.
   Then compare the shipped `Caddyfile` and `centrifugo/config.json` with the
   files visible through the running containers and **restart only consumers
   whose bind mount is stale**. Both mounts are compared again after apply, so
   a mismatch fails the deploy instead of requiring a manual SSH step (#1175).
   The mechanism is `lib/runtime-config.mjs`, parameterized by its target; the
   stage `main` converge drives the same one for the stg-infra edge (#2920,
   `infra/deploy/compose/stg-infra/README.md` → Edge config apply).
   A failed apply (restart or post-restart compare) puts the backed-up configs
   back, restarts caddy + centrifugo onto them, compares again and fails the
   release with that restore result (#3274).
   5a. **Pre-swap boot verify (#1410)** — between `pull` and `migrate`/`up -d`, the
   freshly pulled **`ds-portal:<sha>`, `ds-admin:<sha>` and `ds-doctor:<sha>`**
   (#1723) are each started as a
   throwaway detached container (`ds-bootcheck-<svc>`, no published port, no
   compose network, always removed) with the SAME `env_file` production uses, and
   must answer **non-5xx on `/`** from inside the container within 2 min — the
   same probe shape as the compose healthcheck. A non-booting image **aborts the
   deploy while the OLD containers are still up and serving**, and before the DB
   is migrated. This is the gap #1407 fell through: `next` 16.3.1 built cleanly,
   the containers swapped, and the public surface 502'd on a crash-loop until a
   human rolled back. The **api is deliberately not probed here** — it needs
   Postgres/Redis/Zitadel on the compose network, so a detached one-shot would go
   red for reasons unrelated to the image; it keeps its compose healthcheck plus
   step 6. CI's static twin is the `standalone-boot` job
   (`tools/ci/standalone-boot-check.mjs`), which boots the same standalone entry
   on every PR.
   5b. **Pre-swap edge config validate (#3274)** — right after the boot verify,
   before IdP, `migrate` and `up -d`: `caddy validate` of the shipped
   `Caddyfile` and `api-proxy/Caddyfile` on the caddy image the shipped `compose.yml` pins (the command of
   `tools/ci/validate-caddyfiles.sh`, no published port), and the shipped
   `centrifugo/config.json` must parse as a JSON object (a JSON parse, not
   `centrifugo checkconfig`: its secrets come from the env file). Invalid →
   the backed-up configs go back on disk, so the tree matches what still runs,
   and the deploy stops: nothing was swapped, prod still serves the previous config.
   5c. **IdP provision converge + read-back (#1997/#2149)** — after `idp-core`, before migration
   and application replacement, while the previous application is serving, the pipeline runs
   `infra/dev-stand/idp/provision.sh` on api-prod with the `infra/deploy/README.md`
   step 9 environment (`api.env` sourced as root inside `sudo bash -c`; the script
   is idempotent read-before-write, so an unchanged script is a no-op that prints
   `already` / `no changes` per step). It then READS THE POLICY BACK on-box —
   `GET /admin/v1/policies/password/complexity` with the bootstrap PAT, which never
   leaves the box — and asserts `minLength` equals `@ds/schemas`
   `PASSWORD_MIN_LENGTH` **at the deployed SHA** (read via
   `git show <sha>:packages/schemas/src/auth/auth.schema.ts`, never a literal) with
   every character-class flag `false` — and because Zitadel's grpc-gateway/protojson
   surface omits proto3 defaults, an ABSENT flag reads as `false`, the same
   defaulting `provision.sh` step 8.sexies uses. It then reads back the code
   secret generators (`GET /admin/v1/secretgenerators/<type>`, step 8.septies,
   #2555/#2636) against the shape the TARGET commit's own `provision.sh`
   converges — `git show <sha>:infra/dev-stand/idp/provision.sh`. A target with
   `EMAILED_CODE_LENGTH` converges all four generators whose codes reach a user
   (`SECRET_GENERATOR_TYPE_VERIFY_EMAIL_CODE`, `…_PASSWORD_RESET_CODE`,
   `…_OTP_EMAIL`, `…_OTP_SMS`) to digits only; a pre-#2636 target with only
   `LOGIN_OTP_CODE_LENGTH` converges the `…_OTP_EMAIL` / `…_OTP_SMS` pair to upper
   letters + digits. The length must equal `@ds/schemas` `VERIFY_CODE_LENGTH` at
   the same SHA; the deploy asserts that length, the target's alphabet and an
   expiry present on every generator. The verify-email, password-reset and
   `…_OTP_EMAIL` expiries must also equal the lifetimes the code emails state —
   `VERIFY_EMAIL_CODE_LIFETIME_SECONDS`, `PASSWORD_RESET_CODE_LIFETIME_SECONDS`,
   `LOGIN_EMAIL_CODE_LIFETIME_SECONDS` in `apps/api/src/mailer/code-emails.ts` at
   the same SHA, which also render the email copy (#2814); `provision.sh` keeps
   the live expiry, so a drifted lifetime fails here. A target whose `provision.sh` has neither
   constant (a `--ref` hotfix to a commit before step 8.septies) never converges
   the generators, so the deploy prints the line
   `skipped: target provision.sh does not converge the code generators` and
   checks nothing there. The provisioner also compares SMTP
   public metadata (stable ID, description, host, TLS, sender and username) and
   reads back the active identity. HTTP success does not prove projection convergence.
   A failed converge, an unreadable read-back or a mismatch FAILS before the
   application is swapped. IdP writes are forward-only and may already have taken
   effect; an app-only rollback does not restore them. Closes the #1994 class: a converge step that lands in code and
   never reaches the instance (18 days of 422 registrations). The pure decision
   table lives in `idp-policy.mjs`; `--rollback` re-runs NO provisioning — converge
   steps are forward-only.
6. **Truthful-success verify** — the script polls `docker inspect` on-box until
   the RUNNING api + portal + admin + doctor containers carry exactly
   `ds-*:<sha>` **and** report
   healthy (≤ 4 min); otherwise the deploy is FAILED, never "OK". (Added after
   the DSO-127 rework: a stdin-swallowed `bash -s` script silently skipped
   `build`/`up -d` while the deploy still printed success — all remote scripts
   now drain stdin fully before executing.)
7. **Retention (DSO-127)** — keeps the last **3** SHA-tagged images per repo
   (`ds-api`, `ds-api-migrate`, `ds-portal`, `ds-admin`, `ds-doctor`, `ds-login`),
   never the tag a container was created from — an image unchanged across SHAs
   keeps its old CreatedAt, and untagging the live SHA would make the next
   recreate (redeploy, `api-secret-apply`) pull (#4383) — and drops
   the registry digest references (`<registry>/<image>@sha256:…`) a pull left
   behind once no kept tag shares their image — on the containerd image store
   they are records of their own and would keep pruned content on disk.
8. **Smoke (DSO-128)** — `smoke-prod.mjs --expect-sha <sha>`; the health probe
   requires `version` to be **present and equal** to the deployed SHA (an absent
   version is a FAIL — it means the expected build is not what's live).
9. **GitHub Deployment record (#942)** — after a successful deploy, record a
   `Deployment(production, sha)` + `success` status, persisting the release-notes
   digest into the Deployment payload. **Non-fatal**: it runs only once the deploy
   has already succeeded, so a `gh` failure prints a warning and the deploy exit
   code stays 0. The **Mattermost digest itself is no longer posted here** — the
   `success` status fires the `release-digest.yml` CI workflow, which posts it (see
   below, #968).

**Durable box steps (#2982).** Right after the ship, both boxes install
`/usr/local/bin/ds-release` from the shipped tree — together with
`/usr/local/bin/ds-deploy-entrypoint`, the forced command of the CI keys (#2984,
`infra/deploy/README.md` → SSH access model), by the same install step on the forward
run, the `--rollback` and every slot run — and the long box steps — data-prod
`up`, the pgbackrest pre-migrate `backup`, api-prod `pull`, `idp-core`
(the IdP core alone), `migrate`
(migrate → up -d) and the retention `prune` — each run as their own transient systemd unit
`ds-prod-<sha12>-<step>` instead of a streamed ssh command, so killing the operator
session no longer kills the step. The deploy starts (or attaches to) the unit, then polls
`sudo ds-release status prod <sha>` every 10 s and prints one status line per poll; the
full step log stays in the box's journal (`sudo journalctl -u ds-prod-<sha12>-<step>`;
ds-api-prod's failed steps also through `prod-observe.yml` `release-journal`, #4067).
Each box keeps its status file `/var/lib/ds-platform/release/prod/<sha>.json` (tech spec
2026-10-16 release pipeline §5) and takes its env lock `/run/ds-platform/ds-prod.lock` in
a root-owned 0755 directory, never the world-writable `/run/lock` (#3297); the release
driver locks `ds-release-driver-<env>.lock` there too when it runs as root (ds-api-prod),
in its own `/run/lock/ds-platform-deploy` as `deploy` on ds-stage-1. A lock directory that
is a symlink, foreign-owned or group/other-writable, or a lock file that cannot be opened,
is refused (exit 3) naming the path and its owner. The release stays open from the first
box step until it is closed after the smoke; any failure exit closes it as `failed`. Recorded verdicts
answer only within that open attempt: a re-run of the same SHA whose run never closed it
(the operator session died) returns each recorded verdict — backup and migrate are never
repeated — or reattaches to a step still running, and a step recorded as `failed` re-runs
only under `pnpm deploy:prod --retry-failed`. A closed attempt is archived
(`<sha>.<startedAt>.json`) and the next deploy of that SHA runs every step again; a deploy
of a new SHA marks the previous one `superseded`. While a release is open, a deploy of
another SHA is refused and names the open SHA; if a failed run could not close it (the box
was unreachable), close it by hand: `ssh ds-api-prod 'sudo ds-release finish prod <sha>
failed'` and, on ds-data-prod, its `finish` verb: `ssh ds-data-prod "sudo -n env
SSH_ORIGINAL_COMMAND='finish <sha> failed' /usr/local/bin/ds-deploy-entrypoint"`.
`--rollback` ships no tree, so it first installs `/usr/local/bin/ds-release` on ds-api-prod
from the operator checkout's `infra/deploy/bin/ds-release` (streamed over ssh,
sha256-checked); ds-data-prod keeps the entrypoint and `ds-release` its last release installed. It takes no lease, but it refuses,
naming the unit, while any `ds-prod-*` step unit still runs on either box
(`ds-release check prod`), and its `up -d` runs through `ds-release supersede prod`, under
the env lock, marking the recorded attempts `superseded` — so deploying the rolled-off SHA
again runs every step. The IdP converge, the boot and running-SHA verifies, runtime
configs and the smoke are unchanged.

**Stall detector (#905).** Every ssh channel carries keepalive flags
(`ServerAliveInterval=15` / `ServerAliveCountMax=4`), so a half-open TCP
connection (NAT flush, VPN flap) dies loudly in ~60s instead of hanging the
deploy forever. On top of that, every streamed remote step (`sshScript`) runs
under a per-step **no-output watchdog**: **5 min** for build-class steps
(the IdP converge), **2 min** for everything else. The durable steps above are
not streamed and so carry no watchdog: their poll tolerates six failed reads in a row,
then stops waiting — the unit keeps running and a re-run reattaches. Output flowing resets the timer — a normal long pull is
untouched. A step whose channel goes quiet past its budget is killed and the
deploy exits non-zero with a loud
`STALLED: <step> — no output for <N>m; remote work MAY have completed.` line.
A stall proves only the LOCAL channel went silent — the remote docker work may
have finished — so before any re-run or rollback, check box reality:

```bash
pnpm deploy:probe   # → LIVE health=<sha> api=ds-api:<sha>(Up_…_(healthy)) portal=… admin=…
```

One machine-parseable line: `LIVE` (health endpoint + ssh both answered),
`DEGRADED` (one answered; the dead source prints `health=UNREACHABLE` /
`containers=UNREACHABLE`), `UNREACHABLE` (neither). Bounded timeouts (10s
fetch, 30s ssh) — the probe itself can never hang; exit 0 for every verdict
(the exit code reflects whether the probe ran, not box health). Hand fallback:
`curl -fsS https://api.doctor.school/v1/health ; ssh ds-api-prod docker ps`.

The **previous prod SHA** the Deployment-record digest ranges from is read from the
running `ds-api-prod-api-1` container's image tag (`ds-api:<sha>`) **before** the
pull/up swap — the deploy record is the running image itself, no separate state
file. (The CI digest resolves its own prev-sha from the production Deployments —
see "Release digest → Mattermost" below, #5266.)

The **deployed SHA is queryable over HTTP**: `GET /v1/health` → `{"version":…}`
(from the api's `DEPLOY_SHA` env). `--rollback` `up -d`s a prior image tag with
**no** build / migrate / DB change. The tag is normally still on the box
(retention keeps 3); a target older than that is pulled from **its** recorded
`main`/`hotfix/*` manifest exactly as a deploy pulls (same token check, digest proof and
logout), and a target without one refuses with that cause.

### Automatic rollback (#4650)

Under continuous deployment a release may run with no session present (release-cycle
spec §10.12 item 2), so a release run of `deploy-prod.yml` rolls itself off:

- **`bake`** — after a newly recorded success, `auto-rollback.mjs bake` polls
  `/v1/health` every 30 s for 10 min; three probes in a row that are not 200 +
  `status: ok` + the released `version` end it: `red` when at least one of them got an
  answer, `unreachable` when none did (no connection, a time-out, a reply that broke off).
- **`bake-again`** (#5267) — only after `unreachable`: the same steps with a full window
  on another machine, because a machine that lost its path cannot tell it from a dead
  service. `green` → the release stands, with a `::warning::` and a job summary of what
  both machines saw. `red` → an unhealthy answer, or no answer from the first probe on
  unless both machines are known to be in one region (an unread region counts as
  different). `unconfirmed` → no answer in the region of the first machine, or after a
  healthy answer. Both jobs end green with their verdict.
- **`auto-rollback`** — runs when the release ended `failed` or `unknown`, or the bake
  is red or did not complete, or it was `unreachable` and `bake-again` did not end green.
  `unconfirmed`, and a second job that failed, was cancelled or never ran, notify only:
  «релиз … не подтверждён, проверьте прод». `auto-rollback.mjs decide` reads the poll's phase and
  reason: a failure in `migrate`, `runtime-configs`, `verify-running-sha`, `prune` or
  `smoke` (the swapped containers serve, unverified) or a red bake dispatches this
  workflow in rollback mode to the poll's `previousSha`, the reason naming the failed
  phase and probe (`автооткат: релиз <sha12> красный на шаге smoke — …`); a pre-swap
  failure runs nothing (prod untouched). The decision classifies every
  `apps/api/drizzle/*.sql` of the range `previousSha..sha` with the #4649 classifier
  on its content at `sha` (#4651 item (d); the job installs `@libpg-query/parser`
  root-only, as the pre-flight does), together with the migration register
  `apps/api/migration-review.json` at `sha` (#4704): an additive range rolls back,
  and so does a held migration whose entry is `safe`. It notifies instead when a
  held migration's entry is `rollback-unsafe` / `destroys-data` or missing, when a
  file is an edited or deleted shipped one, or unreadable (an app rollback over such
  a migration is the owner's call),
  when git cannot list the range, when the previous SHA or the outcome is
  unknown, or when the phase is `finish` (after a green smoke) or unplaced. The owner
  gets the Mattermost notice «автооткат прода …» either way; the dispatched rollback
  then posts its own «откат прода» outcome. Its pre-flight looks further back than this
  decision (Rollback mode → Migrations): refused there, no «откат прода»
  notice follows, and the `refusal-notice` job tells the owner that the rollback did not
  start and why. A `migrate` failure on a range with no
  migration leaves the previous release serving (`migrate` runs before `up -d`), so the box
  refuses the dispatched rollback as `identical` after its «запущен откат». `idp-core` and
  `idp` are pre-swap phases: a failure there dispatches nothing, though whatever needs the
  IdP stays down while its core is not healthy (#4898).
- **No loop.** Only a release run reaches these jobs; a rollback run dispatches
  nothing, so a failed automatic rollback ends with its own notice. The dispatched
  run waits in the `deploy-prod` concurrency group until the release run ends.
- **Rehearsal.** `tools/ci/deploy-prod-workflow.test.mjs` («4650») runs the workflow's
  decide → dispatch → notice steps as written against a throwaway git history and a
  stubbed `gh` (red smoke, red bake, additive rollback, contracting hold, pre-swap
  failure);
  `tools/deploy/auto-rollback.test.mjs` covers the decision, the bake window and the
  health probe.
- **Live rehearsal (`rehearse_rollback`, #4694).** The workflow input
  `rehearse_rollback=true` makes `auto-rollback.mjs bake --rehearse true` return
  `red` / `rehearsal (rehearse_rollback)` with no probe; `decide --rehearse true`
  then rolls back with a reason starting `репетиция автоотката:`, and the notice
  says «репетиция автоотката прода». Everything else is the real path. The input
  reaches steps through `env:` only. The first pre-flight step refuses it outside
  `mode=release`; `release-runner.mjs preflight` (`$REHEARSE_ROLLBACK`) adds a
  `rehearsal` check after `migrations` that refuses a range with any migration
  file (the files `migrationChanges` lists) and the trigger's `POLICY_QUOTE`. Procedure:
  release-cycle spec §10.12 item 2; it passed on 2026-12-14 (#4651).

### Continuous deployment trigger (`auto-deploy.mjs`, #4651)

The workflow `auto-deploy.yml` (release-cycle spec §10.12 item 3) decides only while
the repository variable `AUTO_DEPLOY` is `on` — the kill switch, set by the lead with
`gh variable set AUTO_DEPLOY --body on|off` on the owner's «включай релизы» / «стоп
релизы». A release waits for the commit's Main candidate run (its images, full CI,
originals and stage suite, #5127, #5178), the other CI-gating workflows and the release before it, in any
order, so the end of each wakes the workflow (#4761):

- `workflow_run` of every workflow `ci-gate.mjs` counts as CI: pushed, scheduled,
  dispatched on `main` or re-run, whatever its conclusion. The end of a run replaced
  while it waited wakes it too; its commit is no candidate, so nothing is announced. A new workflow that can attach to a `main` commit joins this list or `NON_CI_WORKFLOW_PATHS`:
  `tools/ci/auto-deploy-workflow.test.mjs` fails until it does;
- `workflow_dispatch` from `wake-auto-deploy`, the last job of every
  `deploy-prod.yml` release run, refused and failed ones included (GitHub starts no
  `workflow_run` for a run `GITHUB_TOKEN` dispatched). A rollback or a redeploy wakes
  nothing. By hand, with no input: decide now.

Decisions run one at a time (`concurrency` with `queue: max`; filtered runs get a group
of their own). Its path is in `NON_CI_WORKFLOW_PATHS`: its runs attach to the `main`
head. `auto-deploy.mjs decide` reads, from the GitHub API only, the current
`release:lane` candidate, that candidate's CI verdict (`ci-gate.mjs`, as the
pre-flight) and then, once CI has settled, the `deploy-prod.yml` runs, with the jobs of the release runs it walks:

- no candidate, already live, or its own release under way → nothing; not ahead of
  production → hold;
- CI pending or not reported (re-read for 90 s) → nothing, its end decides again; CI
  red → hold naming the red checks, a cancelled run as cancelled; unreadable → hold;
- **(a)** a rollback or a redeploy queued / pending / waiting / in progress → hold: a
  dispatch would replace a pending one in the concurrency group, and its end wakes
  nothing. Another release under way → nothing, its end decides again;
- **(b)** newest run first: any rollback run (automatic or manual, any outcome), a
  release run whose `auto-rollback` job ran with any outcome but the pre-swap
  «none» (decide green, dispatch and notice skipped), a release run whose driver
  started, or may have, with no recorded outcome, or one whose `bake` or `bake-again`
  did not end → hold, until a later release not
  dispatched by the trigger (no ` auto` in its title `Deploy prod release [auto] <sha>`, which
  `run-name` sets when `owner_quote` is `POLICY_QUOTE`) succeeded with no
  `auto-rollback` of its own — the lead merges the fix or revert and releases it by
  hand, naming the fix PR. Pre-swap failures, pre-flight refusals and redeploys pass, and
  so does a release whose `deploy` job proves that its driver never started: the job
  skipped or never given a runner, the step `Start the release driver` skipped or
  failed, or the step `The box never started the driver` failed. The start step fails
  only when the box refused or no connection to it was made (5 attempts); a call that
  broke off after it had connected passes with `outcome=ssh-lost`, any exit code that
  proves nothing with `outcome=unsettled`, and the poll asks the box: a running unit is
  polled to its verdict, no unit and no release record for 6 min fails `The box never
started the driver`, the rest is `unknown` and holds. Unread steps prove nothing and
  hold. A re-run is judged by all its attempts, newest first: one that left
  production untouched says nothing about those before it, and only an attempt that
  deployed and baked green ends the walk;
- the trigger's own release of the candidate has just failed, or was cancelled, after its
  pre-flight and before its swap → hold, announced once: nothing else reports it;
- a release run of the candidate already exists → nothing, unless a CI or stage run of
  that SHA woke the trigger and ended after it: a refused release is never retried by
  an unrelated event;
- otherwise → `gh workflow run deploy-prod.yml --ref main -f mode=release -f
sha=<candidate> -f owner_quote="$POLICY_QUOTE"` (POLICY_QUOTE cites spec §10.12), then
  `await-run` waits up to 3 min until the run is listed, so the next decision sees it.

The dispatched run checks the switch again (#4740): a decision created before «стоп
релизы» can still read `on`. The first step of the `deploy-prod.yml` pre-flight
refuses a `POLICY_QUOTE` release unless `AUTO_DEPLOY` is `on` — nothing touched, no
hold, no rollback. Which unfinished run the lead cancels: skill `run-prod-deploy` §4a.

A hold exits green. Its notice («автодеплой: …», `auto-deploy.mjs notice`) is posted when
a CI or stage run of the candidate woke the trigger, and for (a) and (b) also when a
release's end did; any other wake-up that meets the same hold stays silent. Unreadable GitHub facts, an unreadable
`stage-suite` on a newer `main` SHA included, hold and always notify. When the
pre-flight refuses the trigger's own release, the `refusal-notice` job of
`deploy-prod.yml` posts one notice with the failed step and its refusal line (silent
when `AUTO_DEPLOY` is off; an operator's release posts none), and so it does for a
refused rollback that the automatic rollback dispatched, whatever the switch (#5088).
The switch-on gate (release-cycle spec §10.12
item 3) was met on 2026-12-14 (#4651).
Tests: `tools/deploy/auto-deploy.test.mjs`, `tools/ci/auto-deploy-workflow.test.mjs`,
`tools/ci/deploy-prod-workflow.test.mjs` («4761»).

### Hotfix deploy (`--ref <sha>`, break-glass)

`pnpm deploy:prod` ships the WHOLE `deployedSha..origin/main` range: one fix
cannot be shipped without everything else merged since. When prod needs a single
already-merged fix and the rest of `main` is not ready, `--ref <sha>` ships
exactly that commit instead (#1881, release-cycle spec §10.11).

**Images come from the hotfix branch's own `runtime-images` run (#2981).** api-prod
builds nothing; `runtime-images.yml` also runs on every push to `hotfix/**`, pushes
the six images under the release namespace (no `pr/` prefix) and records
`images-<sha>.json` with `ref: "hotfix/<N>-<slug>"` (a branch name of any other
shape fails that run). The release pre-flight — and the stage `main` check, which
converges slot `main` to the same target — accepts that manifest for exactly the
target SHA. The manifest proves the images; the `--ref` invariants below still
prove the cherry-pick ancestry, independently.

The target is a `hotfix/<N>-<slug>` branch cut FROM the deployed SHA carrying
cherry-picks of already-merged squash commits — never a feature branch. On top of
the normal pre-flight, `--ref` mode asserts (`tools/deploy/hotfix-ref.mjs`, pure
seams + `hotfix-ref.test.mjs`):

1. **`--ref` takes a SHA**, not a branch name or tag, and never combines with
   `--rollback` — both fail before any network call.
2. **The commit exists on `origin`** — resolvable after `git fetch origin` AND
   reachable from some `origin/*` branch (`git branch -r --contains`). A local-only
   commit can never reach prod.
3. **Strict descendant of the LIVE deployed SHA** (`/v1/health → {version}`, the
   same ground truth the release gate uses — not the Deployment record). Rewinding
   prod is `--rollback`, not `--ref`.
4. **Every commit in `deployed..target` is a cherry-pick of `origin/main`** —
   Native `git cherry` equivalence is the fast path. Otherwise one canonical
   `git cherry-pick -x` receipt must name a single-parent source on `origin/main`.
   Git must cleanly replay it onto the target parent and produce EXACTLY the
   target tree. Conflicts, extra edits, merge commits, missing/ambiguous receipts
   and Git errors refuse. The proof uses `merge-tree --write-tree --merge-base`
   without changing the checkout/index; unsupported Git versions fail closed.
5. Green CI for the target SHA, the live-эфир hold and the release gate run
   unchanged. The release gate's range is already `<live deployed>..<target>`, i.e.
   exactly the hotfix range, because its basis is the LIVE prod SHA.

CI for a hotfix branch comes from `gh workflow run ci.yml --ref hotfix/<N>-<slug>`
(the `workflow_dispatch` trigger takes the same non-PR path as a push to `main`); wait
for that run to go green before deploying. Pushing the branch starts its
`runtime-images` run on its own; wait for it to succeed too (`gh run list
--workflow runtime-images.yml --branch hotfix/<N>-<slug> --limit 1`) — until it
has, the pre-flight refuses with «retry when it completes». Ship/banner lines read
`hotfix @ <sha> (base <deployed>)`, never `origin/main`, and the release is cut
with a `— Hotfix` title plus the cherry-picked PR list.

**The per-service verify set comes from the TARGET tree** (`service-set.mjs`,
#1896). Which SHA-tagged images the deploy boot-probes before the swap
(#1410), asserts running afterwards (`verifyRunningSha`) and smokes is parsed out
of `git show <target>:infra/deploy/compose/api-prod/compose.yml` — the same
compose the on-box `up` consumes — not out of the local checkout (a profiled
one-shot such as `migrate` is not in the set). A hotfix based
on a SHA that predates a service therefore verifies only the services that exist
there: a base older than the `ds-doctor` storefront (#1860) verifies
`api + portal + admin` and skips the doctor smoke probes, instead of demanding a
fourth image that cannot exist at that SHA (the first live `--ref` run died on
exactly that: `doctor=NOSTART`). The derivation is fail-closed — an unreadable,
empty or port-less set dies before any ssh, never "probe nothing". The on-box
shell both gates run is generated by pure functions in `verify-scripts.mjs`
(#1905) and unit-tested over the generated text (`verify-scripts.test.mjs`); the
ssh exec and verdicts stay in `prod.mjs`. Image
retention stays box-wide on purpose: it must reclaim old tags of every repo the
box has ever pulled, including one absent from the hotfix target's compose.

What stays forbidden: deploying an arbitrary branch, a feature preview, or any
commit not yet merged to `main`. `--ref` narrows the range; it does not widen what
is deployable.

One case still needs the full train rather than `--ref`: **removing a service.**
The pre-flight only lets the target be a strict descendant of the live SHA, so a
shrinking service set means the service was deliberately deleted — its container
then survives as a compose orphan while the shipped older Caddyfile stops routing
it, and the derived smoke no longer probes it. The deploy goes green with a public
vhost dark. Ship a service removal on `origin/main`, never as a hotfix.

## Box-local release (`--local`, the prod release driver, #3157)

Tech spec `apps/docs/content/specs/tech/2026-10-16-release-pipeline-off-workstation-en.md`
§5 «Prod release driver». The release workflow does not run `pnpm deploy:prod`: it sends
`release prod <sha>` with the recorded `images-<sha>.json` on stdin to ds-api-prod, whose
release driver (`infra/deploy/bin/release-driver`, see `infra/deploy/README.md` → SSH
access model) checks the manifest and both provenances, takes the `ds-release` lease and
starts the unit `ds-prod-<sha12>-driver`. The unit downloads the codeload tree of exactly
that SHA and runs

```bash
node <tree>/tools/deploy/prod.mjs --local --images-file -   # `-`: the unit's stdin
```

`--local` takes no other flag: a hotfix (`--ref`), `--rollback` and every escape hatch
stay on the operator path above.

- **The same plan.** `deploy()` walks `DEPLOY_PLAN` (`prod.mjs`) with a cursor that
  refuses any other order; `--local` runs every phase of it minus `OPERATOR_ONLY_STEPS`
  — the pre-flight (checkout, `gh`, CI, gates, the stage check), the release cut and the
  Deployment record, which the release workflow runs before and after the box. The smoke
  stays inside the run before `finish`: a red smoke ends the release `failed`.
- **Transport.** api-prod is the box itself (`LOCAL_EXECUTOR`, `lib/remote.mjs`);
  data-prod is `deploy@<data-prod VPC IP>` (`DS_DATA_PROD_VPC_IP`, default `192.168.0.10`)
  with `-i /home/deploy/.ssh/data-prod-hop`, `IdentitiesOnly`, `BatchMode` and
  `StrictHostKeyChecking=yes` (`hopDestination`) — the hop the operator's ProxyJump takes.
  Both reach ds-data-prod only through the data verbs of `ds-deploy-entrypoint`
  (`lib/data-prod.mjs`; spec §5 «Data-prod verbs.», #3313): `postgres-probe`,
  `postgres-checkpoint`, `ship`, `install`, `data-env`, `data-up`, `backup`,
  `backup-info`, `rollback-floor`, `finish`, `check`, `supersede`, `converge`,
  `capabilities`. A
  payload is one JSON object or the tree archive on stdin, checked box-side; no script
  travels. Each run mode takes one command form (`DATA_PROD_FORM`): the `--local` run
  sends the verb as the ssh command, to the forced command of the hop key; the
  workstation path's `breakglass` shell login sends it through `sudo -n`. The client asks
  `capabilities` once per run in that form only; a form that does not answer refuses the
  run (the other form is never tried) — `capabilities` must name every verb.
  **A failed verb's error (#4139)** reads `<label> on <host> exited <rc>: <detail>`, with
  `exitCode` = the exit status (callers key on it, never the prose). The detail
  (`boxErrorDetail`) is the box's stderr minus sudo's `sudo: unable to resolve host …`
  warning, which precedes the real error when the box cannot resolve its own hostname:
  the last 5 non-empty lines joined with a space-padded `|`, control characters
  dropped, at most 500 bytes (a longer one keeps its tail behind a leading `…`); a
  stderr of nothing else gives its first line, control characters dropped. It lands in
  the run's log and the box driver's journal; a failure note's reason stays
  `unexpected error — see the box journal` (#3439), except the rehearse gate's refusal, which maps
  the detail's last line to one of its fixed reasons (`refusalReason`,
  `lib/rehearsal-gate.mjs`) and never carries the box's text.
  **Converge (#3320):** right after its data `install` and before `data-prod-env`, the
  `--local` run converges ds-data-prod itself (`client.converge()`), every release: the
  `converge <sha>` verb, through the forced command, installs the shipped box entrypoints
  and runs the root-owned `harden-ssh.sh --role data --from-release`; the run then asks
  `capabilities` again and goes on only when the verb exited 0 and the forced command
  answers. The forced command answering alone is no proof — a converge stopped after the
  hop rewrite is finished by the next one. A refused or failed converge fails the run
  before any data-prod state change, after a re-probe so `finish … failed` still lands.
  The log shows `↻ ds-data-prod: converge <sha12>: …` then `✓ … converged`; a
  converged box prints `nothing to change`. The workstation path never converges. No owner
  server step is in the path.
  **Migration rehearsal (#3648)** — phase `rehearse`, right after `install`, its
  converges and `data-prod-env` (which only rewrites the compose env `ship` carried from the previous tree — the
  gate's live read is a `docker compose exec`) and before `data-prod-up`, in a release only (a redeploy and a rollback apply
  no migration and rehearse nothing; tech spec §5 «Migration rehearsal.» → «Release gate.»).
  `lib/rehearsal-gate.mjs` builds the target tree's migration archive (`drizzle/<tag>.sql`
  and `drizzle/meta/_journal.json`, the shape `ds-read-entrypoint` sends — on the box from
  the extracted tree, on the workstation from the SHA's blobs), sends it as the stdin of the
  data verb `rehearse <sha>` and polls `rehearsal-status <sha>` every 10 s to a terminal
  report, within the unit's 15-min cap. `no pending migrations` prints
  `rehearsal: no pending migrations` and restores nothing; a `succeeded` report with
  `restoreOnly: false` goes on. A `rehearse-restore` of the same SHA shares the unit and
  the report path, so a restore-only report is never the gate's pass: the gate starts its
  own rehearsal once, and a second restore-only report refuses `a rehearsal is running`.
  Anything else fails the release in phase `rehearse`, before any data-prod container start or data change,
  with the failure note `migration <tag> failed (SQLSTATE <code>)` or one fixed reason
  (`insufficient headroom (disk)`, `copy behind prod`, `the rehearsal did not finish`, …;
  an unlisted one reads `the rehearsal could not run`) — never a message or a row value;
  the report waits on the box. **On a refusal:** read the report with
  `gh workflow run prod-observe.yml --ref main -f verb=rehearsal-status -f sha=<sha>` and
  `pnpm prod:read <run-id>`, fix the migration on `main`, release the fixed SHA. Never
  weaken the gate; `pnpm deploy:prod --skip-rehearsal "<reason>"` only on the owner's
  explicit go (its `⚠ … (this line is the audit record)` line is the record; the Actions
  path has no skip input).
- **No downgrade.** The driver (before it starts the unit) and the run itself (right
  after its previous-SHA read) refuse a SHA that does not descend from the live prod SHA,
  the running `ds-api:<sha>` tag: GitHub `compare <live>...<sha>` must answer `ahead` or
  `identical`. A downgrade is a rollback (`--rollback` and its migration floor); an
  unknown live SHA (no running api) releases from the workstation path.
- **The target from the tree.** The service set, the IdP expectations and the PostgreSQL
  target are read from the extracted tree instead of `git show` (codeload honours
  `export-ignore` as `git archive` does), and the ship tars that tree to both boxes.
- **`previousSha`.** The previous-SHA read also records the running SHA through
  `release-driver record-previous prod <sha> <prev|none>` (the first basis recorded for
  a SHA is kept); `status prod <sha>` reports it as `driver.previousSha`, the
  basis of the Deployment-record notes the runner writes (spec §5).
- **`storageDriver`** (#4100). After `data-prod up` the run reduces the checkpoint's
  `storage driver:` line to one `[a-z0-9-]{1,32}` word (`unavailable` for anything else)
  and records it through `release-driver record-storage-driver prod <sha> <word>`;
  `status prod <sha>` reports it as `driver.storageDriver`, and the deploy job prints it
  once as the status line `data-box storage driver: <word>` — ds-data-prod's store,
  readable in the public Actions log with no break-glass key. Evidence only: a failed
  record is a warning, and a redeploy (no `up`) records none.

The unit's whole output stays in its journal (`journalctl -u ds-prod-<sha12>-driver`);
the runner sees status lines only. The operator reads it with no break-glass key (#4067):
`gh workflow run prod-observe.yml --ref main -f verb=release-journal -f sha=<sha>`, then
`pnpm prod:read <run-id>` prints the driver's journal tail, the tails of ds-api-prod's
failed step units, the SHA's `api-secret` and `data-secret` rotation units (#4280; the
data box's over the hop, as the data verb `read-secret-journal`; a hop that fails answers that
unit as `not read — <reason>`, never as an empty journal) and the failure note
(spec §5 «Prod read verbs.»). The driver's tail is
read by its `release-driver` identifier (`journalctl -u ds-prod-<sha12>-driver -t release-driver`,
#4124): the driver's sudo calls journal an audit line each under `sudo`, and those lines
would otherwise fill the 400-line window and push out the data-prod phases' status lines.

Both prod boxes' host state reads the same way, with no break-glass key and no release
check (#4144): `gh workflow run prod-observe.yml --ref main -f verb=host-state`, then
`pnpm prod:read <run-id>` prints, per box, the resolver (the configured nameservers,
`resolvectl`'s upstream and whether `s3.twcstorage.ru` resolves), the self-hostname
(`hostname`, `getent hosts`, a line in `/etc/hosts`), used/free bytes and inodes of `/`
(and of the Postgres data volume on ds-data-prod) and the uptime; on ds-data-prod also
`pg_stat_archiver` and the `pgbackrest version` line. The answer is a closed field list
(`lib/prod-read.mjs` `HOST_STATE_FIELDS`); an unreachable data box answers a fixed reason
for its half while ds-api-prod's still answers (spec §5 «Prod read verbs.»).
On ds-data-prod it also prints one line per offsite repo with an endpoint (#4280):
`offsite repo<n> <host>: <reachable|tcp-refused|timeout|dns-fail|tls-fail> http=<code|->`,
from one anonymous `curl -q` HTTPS request capped at 8 s; an endpoint that is not an https
`host[:port]` prints `offsite repo<n>: endpoint-unparsed` with no probe and no value. The
endpoint is data.env's `PGBACKREST_REPO<n>_S3_ENDPOINT` (only that name is read). A
committed `repo<n>-s3-endpoint=` line of `pgbackrest.conf` is the fallback, but the
committed conf carries none for repo2/3 today: the data.env line is the live source; no
credential is sent. repo2 at IDrive's endpoint (`s3.ap-southeast-2.idrivee2.com`, #4287)
is probed the way pgBackRest reaches it, through the `repo2-tunnel` container: curl
connects to that container's address on its compose network (`ds-recovery offsite-via`)
and keeps IDrive's name for TLS. While that container is not running the line is
`offsite repo2 s3.ap-southeast-2.idrivee2.com: tunnel-down http=-`, with no direct probe.
The answer check (`ds-read-entrypoint` `OFFSITE_REPO`) admits a null host for
`endpoint-unparsed` only, and refuses one with any other state.

`data-secret.yml` `action=tunnel-key` (#4287) prints the public key of that tunnel's ssh
key and its SHA256 fingerprint (ds-api-prod's relay verb `data-repo2-tunnel-key prod` →
the data verb `repo2-tunnel-key`, which generates the ed25519 pair on its first call and
rebuilds a lost `.pub` from the private key; the private key never leaves ds-data-prod).
The relay host belongs to the BBM side: the
operator hands that key to the relay's owner with `terraform output -raw data_prod_egress_ip`
(`infra/deploy/README.md` → «repo2 through the tunnel»).

## Docker Hub login on the boxes (#2240)

Since #2981 step 5 builds nothing on `api-prod`: our own images come from the
project registry (`ds-platform.registry.twcstorage.ru`, pull token
`/etc/ds-platform/registry-pull-token`, `infra/deploy/README.md` → «Container
registry»). Docker Hub is still where the upstream pins come from — `caddy`,
`centrifugo`, `zitadel`, `node` for the sms-aero adapter, and data-prod's base
images — whenever one of them is bumped. When the boxes built on-box, every deploy
also pulled base images from Docker Hub. Anonymous pulls are capped at **100/h keyed on the source IP**, and
Timeweb hands every tenant the same shared IPv6 /64 (`2a03:6f00:a::`) — the budget is
spent by strangers. `release-2026.09.16-1` died mid-`build` on `429 Too Many Requests`
(also seen on stage-1, 2026-09-15/16/17). `deploy:prod` has no retry for it and should
not have one: the box is simply expected to be logged in.

Both boxes are logged in as the project Docker Hub account, which re-keys the quota to
the account (200/h):

```bash
ssh -t <box> 'sudo docker login -u bbmacademy'   # Read-only PAT, typed at the prompt
```

The token is a Read-only Docker Hub Personal Access Token with no expiry; it lives only
in `/root/.docker/config.json` on each box (docker runs via `sudo`, so the login belongs
to root) and never in this repo, an env file or a chat. Pre-flight check when an
upstream pull dies on 429: `ssh <box> 'sudo docker pull node:24-slim'` must succeed, and a
registry token request with the box's credentials reads `ratelimit-limit: 200;w=3600` /
`docker-ratelimit-source: bbmacademy` instead of the anonymous `100;w=3600`. A recreated
box starts anonymous again — see `infra/deploy/README.md` → «Docker Hub login on every
box». The Docker Hub login and the project-registry pull token are separate
credentials: the first lives in root's docker config for upstream pins, the second
only in its root-only file, used and logged out within each pull.

## PostgreSQL deployment guard (#2141)

Ordinary releases retain the initialized same-major cluster. Before the first
remote write, `prod.mjs` verifies the committed target contract against read-only
SQL, Docker image/mount inspection, both `PG_VERSION`/control files and the active
pgBackRest stanza identity. Unknown or stopped evidence, a different major,
missing PGDATA, changed volume, replacement cluster or inconsistent sidecar
refuses deployment. The check runs again before each guarded step. No environment
override authorizes a major migration; that procedure remains #2101.

Unchanged data inputs and currently running images need no certificate. A first
successful guard adopts the exact inspected running immutable image IDs and
records the accepted input snapshot hash and system identifier in
`~/ds-platform-postgres-state.json`, outside the archive replacement boundary.
This bootstrap is not evidence that the remote Dockerfile built legacy images:
those images carry no historical build-source label. Their actual runtime and
pending configuration paths must pass the guard, and activation reuses their
exact IDs without building or pulling. Any later input change needs certification.
The record advances only after the target images start and pass read-back. An
interrupted tree shipment therefore cannot be mistaken for a completed image
update on re-entry. An interrupted/stopped or drifted cluster fails closed;
diagnose it through read-only evidence and resume the reviewed operation. Do not
delete or hand-edit the record to clear a refusal.

Changed data build/configuration requires a generated same-major artifact
certificate. The source hash (v2, #3419) covers the image/cluster inputs only: the
committed data compose with the runtime-only service keys `logging`, `restart`,
`depends_on` and `ports` and the healthcheck timing fields removed
(`RUNTIME_ONLY_SERVICE_KEYS` / `RUNTIME_ONLY_HEALTHCHECK_KEYS`, each justified there;
the healthcheck `test` command and any other key stay hashed, so an unknown one fails safe), in one
canonical JSON form, plus the bytes of every file in its postgres/pgbackrest build
contexts. A log bound or restart policy therefore moves no hash; an image, command,
volume, environment or build-context change does. The box probe computes the same v2
when no record exists yet (`postgres-hash-migration.test.mjs` pins both
implementations to one value). `postgres-source-pin.test.mjs` pins the accepted
hash, so a changed input is a deliberate change of its PR (#3418). The
certificate and the image source label carry the v2 hash.

Records written before v2 hold the v1 hash (the raw bytes of the same files) and no
`hashVersion`. ds-data-prod records `hashVersion: 2` (release-2026.10.29-1, #3475), so
a v1 record never counts as unchanged and keeps the certificate requirement. The guard
probes once with the target's v2; a failure names the hash asked (`postgres-probe
asked with the target v2 <hash>…: PostgreSQL evidence unavailable: …`). The checkpoint
after `data-up` writes the target's v2 with `hashVersion: 2`. With no prod ssh the
release journal is where the record is read: preparation prints the probed record once
(`↳ ds-data-prod: postgres record hashVersion 2, asked with the target v2`, or
`postgres record v1 (no hashVersion), asked with the target v2`), and the checkpoint
after `data-up` echoes the box's own answer for the record it wrote
(`↳ ds-data-prod: record: hashVersion 2` / `record: v1 (no hashVersion)`) beside its
`log bound` lines.

### Certifying and shipping a changed data input (#4089)

A changed data input ships through Actions like any release, with no break-glass
key and no workstation-held artifact:

1. **Certify.** Merging the change (a push to `main` touching the data compose, a
   postgres/pgbackrest build context or this tooling) runs
   `.github/workflows/postgres-artifact.yml`; `gh workflow run postgres-artifact.yml
--ref main` runs it again (the artifact expires after 90 days). The GitHub-hosted
   runner is the build host, as for every image (release-pipeline spec §3 item 1: no box
   builds an image). The runner keeps Docker 29's default containerd image store, the
   store ds-data-prod runs (`overlayfs`, #4104), and the workflow refuses any other: an
   image id there is the digest of its image target (the entry of the archive's
   `index.json`), not the config digest the classic overlay2 store would give, so only
   that store measures the ids ds-data-prod reports after `docker load`.
   `postgres-artifact-prepare.mjs --local` builds only the committed
   contexts on the runner's Docker, labels the images, executes their real PostgreSQL
   version, UID/GID and pgBackRest version commands without a cluster, checks image
   PGDATA and matching ownership, exports the exact built images and refuses an archive
   whose `index.json` image targets are not the certified ids (the ids `docker load`
   yields on ds-data-prod). The run then does what ds-data-prod's `postgres-load` does:
   it runs that verb's archive check on the real archive, removes the certified images,
   `docker load`s the archive and inspects both certified ids. The run artifact `postgres-artifact-<sourceHash>` is the release
   evidence: `certificate.json`, `audit.jsonl` (every command), `prepare.log` and
   `images.tar`. The workflow needs no secret; the repository is public, and so is the
   artifact — commands, image ids, versions and public packages, no credential, host
   name or personal datum. A pull_request run certifies too (3-day retention), as a
   check only.
2. **Deliver.** `deploy-prod.yml`'s pre-flight compares the target's source hash with
   the live SHA's (`postgres-artifact-release.mjs`). Equal: nothing is delivered and the
   release runs as before. Different: it takes the newest successful push/dispatch run of
   `postgres-artifact.yml` on `main` whose commit is the release target or an ancestor
   of it (`git merge-base --is-ancestor` on the full checkout) and whose artifact carries
   that hash and is not expired — a pull_request run, another branch (a hotfix included:
   the Actions release has no hotfix ref), a run outside the target's history, another
   workflow, a failed run or no qualifying run is a refusal before any box step, naming
   the dispatch to run. The deploy job downloads exactly that artifact by the id the
   pre-flight checked (`artifact-ids:`, never by name), prints its API digest beside the
   sha256 sums of the two files, and hands ds-api-prod `certificate.json`, then
   `images.tar`, through its forced command `postgres-artifact prod <sha> certificate|images`
   (refused while a release step runs; kept root:deploy 0750 under
   `/var/lib/ds-platform/postgres-artifact/<sha>/`, one SHA at a time, removed by
   `ds-release finish prod <sha> succeeded`; a failed release keeps it for the re-run). A
   re-run of the deploy job while this SHA's driver unit still runs (`status prod <sha>`
   answers `driver.active` `active`/`activating`, e.g. after the 60-min poll limit)
   delivers nothing and the start answers `attached`.
3. **Load and guard.** The release driver (`prod.mjs --local`) finds that delivery for
   its own SHA in `postgres-verify`, re-checks that the archive holds exactly the
   certified untagged ids, streams it to ds-data-prod's
   `postgres-load <sha> <postgres-id> <pgbackrest-id>` verb (bare hex ids) and runs the
   guard with that certificate. The
   box reads the archive in place before loading it and refuses (exit 3) one with a
   member that docker could read differently (anything but a plain POSIX ustar header with an all-NUL
   prefix, a link, a name
   out of normal form or given twice), or that is not exactly a containerd-store
   `docker image save` (measured on Docker 29.4.2, #4104): only the directories `blobs`
   and `blobs/sha256`, `blobs/sha256/<hex>` blobs, `index.json`, `manifest.json` and
   `oci-layout` (a `repositories` file is refused); `index.json` listing exactly those two
   ids as entries of exactly `{mediaType, digest, size}` (no name, no platform), each
   one's blob present and of its size and digest; `manifest.json` listing two untagged
   images whose config blobs are present (the images are saved by id, and a name would
   retarget it on the box); after `docker load` it checks that both ids are present. No container starts and the upload is removed.
   Everything after is the ordinary guarded release: `data-env` records the certified
   ids, `data-up` recreates postgres + pgbackrest on them, the checkpoint advances the
   record. On every release that checkpoint also prints one
   `↳ ds-data-prod: storage driver: <driver>` line (evidence only, `unavailable — <reason>`
   on a docker error): the certified ids are containerd-store (`overlayfs`) image-target
   digests, and a box on another store fails closed at the post-load inspect. The deploy
   job's log carries the same value as `data-box storage driver: <word>` (#4100,
   `storageDriver` above).

The Actions path adds evidence, never acceptance: the guard alone decides, with the same
checks as the break-glass path — a missing, stale (other source hash) or foreign
certificate, or an inspected image whose id, major, PGDATA or source label differs,
refuses (`postgres-guard.test.mjs`). `postgres-source-pin.test.mjs` pins the accepted
hash so the change stays deliberate: the pin moves in the PR that changes the input.
A release that installs this tooling changes no data input, so the box verbs it relies
on are installed before the first release that needs them.

### Break-glass fallback

When Actions cannot run, the same preparation runs from a workstation against an
explicitly selected Docker host over ssh, and the certificate ships with the owner's
break-glass key:

```bash
node tools/deploy/postgres-artifact-prepare.mjs --host <approved-build-host> --ref <commit> --output <certificate.json> --export <images.tar> --audit-log <commands.jsonl>
node tools/deploy/postgres-artifact-check.mjs --ref <commit> --certificate <certificate.json> --audit-log <commands.jsonl>
pnpm deploy:prod --postgres-artifacts <certificate.json>
```

The exported images must already be on ds-data-prod (a `docker load` of the archive);
a missing image is a refusal, never an implicit pull or rebuild. The build host must run
Docker's containerd image store, as ds-data-prod does: the preparation refuses the
archive of any other store, whose ids ds-data-prod would not report (#4104). Preserve the
certificate with the exported image archive. Omit `--certificate` for read-only
validation of the unchanged deployment. The check command uses the normal
`DS_DATA_PROD_SSH`/SSH alias, reaches ds-data-prod only through its `postgres-probe`
verb and never calls deploy, build, init, stanza-create or SQL writes.

On either path: preparation is a separate, audited build operation, not permission to
mutate production. Image IDs, source labels, declared major, measured version and
PGDATA must all match. The preparation images use the `org.doctor-school.task=2141`
label (the Actions runner removes them at the end of its run; on an ssh build host
remove only those owned image IDs when their retention is no longer needed). Probe
containers use `--rm`, no network, read-only roots and no live mounts. The deploy
writes an image-ID-only compose overlay after the guard, disabling PostgreSQL
build/pull at activation; this prevents an uninspected on-box rebuild from replacing a
verified artifact. Certificates are evidence generated from approved code/build access,
not a signature or a replacement for release authorization. Arbitrary alternate
entrypoints, external data volumes and unknown build contracts fail closed.

The data compose is JSON in a `.yml` path (#3157): Compose reads JSON as YAML, and
the guard parses it with `JSON.parse`, so the box-local release from a bare tree
needs no npm parser.

## The app-only rollback boundary (`--rollback`, #1896)

A rollback ships **no tree**: it re-points `DEPLOY_SHA` and restarts, so
`docker compose up -d` runs against the compose the LAST DEPLOY left on the box —
newer than the rollback target. A service the target predates is still declared
there as `ds-<svc>:${DEPLOY_SHA:?}`, and no image of it exists for the rollback
SHA (no recorded digest serves it), so a «ROLLBACK OK» would be untrue for that
surface.
So `rollback()` derives two sets — the target's compose (`git show`) and the compose
file **on the box** (`cat …/api-prod/compose.yml` over one read-only ssh channel —
the very file `up -d` consumes) — and refuses before any state change when the box
declares a service the target lacks, naming it (`rollbackBoundaryVerdict`). The
live set is deliberately NOT read from `/v1/health`: an emergency rollback runs
exactly when the api is down, so the guard must not depend on it. An unreadable
box compose is a refusal too. Crossing a service-introduction boundary backwards
is a forward fix or a `--ref` deploy of a tree that actually declares the wanted
state, never an app-only rollback.

## Rollback compatibility floor (`rollback-floor.mjs`, 012 EARS-24 / #1607)

`--rollback` swaps the app image while the database stays where it is. That is
safe only while the older image can still read what the newer one wrote. The
speaker cutover breaks that symmetry once and for all: migration
`0036_speaker_cutover.sql` DROPS `event_speakers`, so a pre-cutover image reads a
table that no longer exists and **some prior SHAs stop being valid rollback
targets permanently**.

The floor is keyed on that migration, on both sides of the comparison — the
earlier design keyed it on a database singleton (`speaker_migration_cutover`)
that the same migration drops, so that SSOT cannot survive its own cutover:

- **prod side** — `public.event_speakers` is ABSENT ⇔ 0036 has been applied
  (one read-only `to_regclass` probe on data-prod);
- **target side** — the rollback target's tree carries
  `apps/api/drizzle/0036_speaker_cutover.sql` ⇔ its image knows the post-cutover
  schema (`git cat-file -e <sha>:<path>`, resolved at deploy time — no constant
  to update by hand).

No release-tag ranking is involved: an untagged but post-cutover target is judged
on the property that actually matters. The guard is the **first step inside
`rollback()`**, before the image-presence probe and before any `.env` rewrite or
`up -d`. Nothing on the box is touched until it returns.

It **fails closed** — every refusal aborts the rollback with its code:

| Code                      | Meaning                                                                                                                 |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `FLOOR_UNREADABLE`        | The prod probe could not answer whether `event_speakers` still exists. An unknown state is never treated as "no floor". |
| `TARGET_STATE_UNRESOLVED` | The target commit could not be inspected locally, so it cannot be proven at or above the floor.                         |
| `TARGET_BELOW_FLOOR`      | The target's tree has no migration 0036. Roll **forward** instead; this rollback cannot be made safe.                   |

Two cases are allowed, each named in the verdict: `cutover-not-applied` (prod
still has `event_speakers` — the floor does not exist there yet) and
`at-or-above-floor`.

`rollback-floor.test.mjs` (`node --test`, run by `pnpm test:tools`) covers the
whole decision table against injected readers — no ssh, psql or provider calls.

## Release gate (`release-gate.mjs`, #1662)

`main` is deployable **by default** (release-cycle spec §10): a merged PR found
broken ahead of its fix is REVERTED from `main`; when a revert is
disproportionate, the fix Issue is a scoped prerequisite of that PR. Reserve
`release-blocker` for evidenced hazards to ANY deployment, including unrelated
hotfixes. Record the universal risk, why narrower controls are insufficient,
and the exit condition. Reassess before each release and after new evidence;
remove an obsolete global label with an evidence comment, keeping unfinished
work open. Deferred work or a CI flake alone does not justify a global hold.
The pre-flight turns that norm into a machine check and **holds the deploy** while any
signal stands:

1. **`release-blocker`** — any OPEN Issue carrying the label holds every deploy.
   The failure names each blocking Issue number + title.
   (`gh issue list --label release-blocker --state open`.)
2. **Open batched Stage-B gate** — a **merged-but-not-yet-deployed** PR carrying
   `Stage-B: batched at #<gate>` (the AGENTS.md §6 batched carve-out) has by
   construction NOT been live-verified by the product owner; shipping it would
   consume a deferral granted only for _merging_. The failure names each
   **PR → gate** pair. The marker is read from the **same accepted-source set
   the merge guard enforces** (`tools/lint/stage-b-lint.ts`): the **PR body OR a
   comment on any Issue the body links with a `Closes #N` keyword** — a
   body-only read would print "clear" for a PR that legitimately merged on a
   linked-Issue record. The merged-undeployed delta is enumerated the way the
   `## Project reality` bootstrap section does it (`tools/project-reality.ts`
   step 4): basis = the **live** deployed SHA (`GET /v1/health → {version}`,
   ground truth) falling back to the latest `production` GitHub Deployment SHA
   (recorded intent) — `healthSha ?? deploymentSha`, the same rule as step 4 —
   range `<basis>..origin/main`, PR numbers via the shared `extractPrNumbers`
   seam of `release-notes.mjs`, never a bespoke re-implementation. Health first
   matters: an app-only `--rollback` records no Deployment, so a
   Deployment-only basis can be NEWER than what runs and would narrow the range
   past undeployed PRs.

   **Dark-on-prod slices (#3233).** A sliced feature can merge a slice whose
   surface is reachable on prod only through a later PR #M (an app nothing
   routes to yet, a refactor into a shared package). Its author records
   `Stage-B-dark-until: #M` (exactly one PR number) next to the batched
   marker, with the same line tolerance; the record IS the author's
   certification that the slice alone makes no visible prod difference. It is
   read from the PR body or from a comment on a `Closes`-linked Issue — but,
   because it removes a hold and the repository is public, a comment counts
   only when its `authorAssociation` is `OWNER`, `MEMBER` or `COLLABORATOR`
   (any other author's marker is ignored and the pair holds). Such a pair
   holds only while #M is merged and reachable at the target — inside this
   release range, or (an authoring error the gate still catches) already
   deployed. #M open, closed unmerged or merged after the target clears the
   pair, and the gate output lists it as
   `not holding: PR #<n> → gate #<g> …: dark until #M — not in this release`.
   A malformed value, two different numbers for one PR, a #M that cannot be
   resolved, or a #M whose body has no `Stage-B:` line at all HOLDS. The
   reaching PR #M carries its own `Stage-B:` record (a GO, `pending`, or
   `batched at #<gate>`), so the release that makes the surface visible is
   still held until it is accepted. A PR without the
   marker holds exactly as above. This keeps one unfinished sliced feature
   from holding every parallel session's release.

3. **Selected release prerequisites** — PR-body `Release-requires: #123, #456`
   lines name Issues that must be CLOSED before that PR ships. The gate checks
   only PRs in `<live deployed>..<selected target>` (including cherry-picked
   squash PR numbers in a hotfix); an unrelated open prerequisite holds nothing.
   Multiple lines are unioned/deduplicated per PR. Omit the marker or use
   `Release-requires: none` when none exist; template HTML comments are ignored.
   Invalid declarations, unreadable PRs/Issues and unknown Issue states hold
   closed. The failure names **PR → prerequisite** pairs.

Every deferred production action still needs a linked Issue with affected change,
timing, execution/check plan and completion evidence. Use `Release-requires`
only for conditions needed BEFORE shipping: do not auto-close an unfinished
prerequisite in the same PR. Rollout actions and post-release acceptance are
linked in prose, never circular preconditions of their own activation. If the
pipeline owns the action, cite its `file:line`. Review rejects missing tracking
and omitted real prerequisites; it does not assign the global label by default.

**Fail-closed**, like the эфир probe: an UNKNOWN HOLDS rather than waving the
deploy through — a `gh` call errored (including an unreadable linked Issue, i.e.
an accepted marker source that could not be checked), the delta basis fell back
to the Deployment record because the live health probe failed (a DEGRADED
basis), or there is no deployed SHA at all to anchor the delta. Every `gh`/`git`
call is bounded at 15 s (the health probe at 8 s), so a hung call degrades to
that hold instead of stalling the pre-flight with no output. The **only** bypass
is explicit and loudly printed — never a silent auto-detection, mirroring
`--mode-a-exempt` in `tools/gh/merge-gate.mjs`:

```bash
pnpm deploy:prod --release-gate-exempt "owner go — the fix ships in this very range"
```

A bare `--release-gate-exempt` (or one followed by another flag) is a usage
error, not an exemption — caught at start-up, before any probe runs. The printed
line IS the audit record.

Unit cover: `tools/lint/guard-tests/release-gate.spec.ts` (pure flag parser,
marker parser, evaluator and formatters over fabricated probes — no subprocess).

## Stage `main` check (`stage-main-check.mjs`, #2701)

Environment-level risk — the production build, the real IdP, real-shaped data —
is covered once per release on the shared stage `main` slot (staging tech spec
C7, release-cycle spec §10.4 item 9). For a target from `main`, Actions covers it
(the stage part of its Main candidate run, the `stage-suite` status the pre-flight reads — above). A `--ref`
hotfix target is no `main` push, so the deploy runs the check **itself**, as the
last pre-flight step:

1. `git worktree add --detach <tmp>/tree <target>` under the OS temp dir — a
   clean checkout of exactly the target SHA, so the scenarios executed are the
   ones the target carries, never the operator's working tree — then
   `pnpm install --frozen-lockfile` in it.
2. `node tools/staging/slot.mjs up main --ref <target>` from that checkout — the
   ordinary converge (`tools/staging/README.md`), which itself asserts the slot's
   public `/v1/health` serves the target.
3. `node tools/staging/e2e-stage.mjs main --expect-sha <target>` — the full
   suite, the axe legs and every storefront live-tier leg (#3191), with the second try of a
   failed test (staging spec §6.5); it opens no Issue for one, the verdict names it. `--expect-sha`
   re-asserts the served SHA before any scenario runs and refuses `--project` /
   `--grep` / `--no-axe` / `--no-live`, an inherited `E2E_GREP` and a
   missing `CI` (Playwright `forbidOnly`); the deploy's child env clears
   `E2E_GREP` and sets `CI=1`.
4. `git worktree remove --force` the checkout, pass or fail.

Any failure refuses the deploy, fail-closed; nothing is written to GitHub — the
stand is operated by hand (#2202) and the deploy log is the record.

**Prerequisites on the operator's machine** (#2806), `--ref` only — probed as the FIRST
pre-flight step, before the clean-tree check and long before the checkout, so a
missing one refuses the deploy in seconds and names itself:

- `STAGE_BASIC_AUTH_PASS` exported — the stand's basic-auth plaintext (the box
  holds only its bcrypt hash; same refusal text as `stage:slot`).
- ssh to the stage box (`ds-stage-1`, or `DS_STAGE_SSH`) — one `ssh … true`
  with `ConnectTimeout=5` / `BatchMode=yes` (the `slot-probe.mjs` options),
  bounded at 15 s wall-clock.

Both are reported together when both are missing. One more prerequisite is not
probed: **Google Chrome** installed on the workstation. The `live/doctor/learning`
leg plays the 024 V-27 key journey (D16) in Chrome with its Widevine CDM
(`tools/staging/README.md`, the V-27 paragraph); without Chrome, the journey's
precondition test fails the check. The only bypass — of the
check and its prerequisites alike, and of the `stage-suite` read — is the
owner-approved `--release-gate-exempt "<reason>"`, printed as the audit record.
Unit cover: `tools/deploy/stage-main-check.test.mjs` (every spawn and the ssh
probe injected), the release-check cases in `tools/staging/e2e-stage.test.mjs`,
and `tools/deploy/prod-stage-gate.test.mjs` (which target takes which check, the
status read injected).

## `pnpm deploy:smoke`

Probes the public origins end to end over real TLS: `api.doctor.school`
`/v1/health` (+ optional `--expect-sha` assertion) & `/v1/ready` (every check
ok — postgres, pgvector, objectStorage; a 503 names each failing check, so a
storage outage reads apart from a DB outage),
`academy.doctor.school/`, the Academy sign-in entries `/login` and `/verify` (a cold
top-level navigation answers `303` to `id.doctor.school/oauth/v2/authorize` with the
storefront's `redirect_uri`, any other GET a bodyless `204`; the authorize URL then gets
one cookie-less GET, not followed, that must answer the IdP's redirect into the sign-in
host `login.doctor.school/login` (Zitadel's hosted `/ui/v2/login/…` for a target that
ships no sign-in host) — an unregistered client or `redirect_uri` draws an error and fails
the probe), `admin.doctor.school/`, `new.doctor.school/` (the
doctor storefront, #1723), `id.doctor.school/ui/v2/login/loginname` (the login entry —
the bare `/ui/v2/login` 404s per Caddy's sub-path routing), and cert
validity/expiry on all five hosts. Exit non-zero on any failure. Hostnames default to the prod
vhosts and are env-overridable (`PROD_API_HOST` / `PROD_PORTAL_HOST` /
`PROD_ADMIN_HOST` / `PROD_DOCTOR_HOST` / `PROD_ID_HOST`) for a staging clone.

The smoke itself runs only inside a release, after the container swap, so its
expectations are pinned before release instead: the pure classifiers are unit-tested in
`tools/lint/guard-tests/smoke-prod-cold.spec.ts`, and
`tools/lint/guard-tests/smoke-prod-entry-contract.spec.ts` drives the real storefront gate
(`storefrontDoorGate` from `@ds/auth-flow/server`) with the smoke's own entry paths and
headers and feeds its answers to the smoke's entry checks. A change to the entry contract
that leaves the smoke behind goes red on its PR (CI `unit` job), not in a prod release
(#3438).

SSH host aliases resolve from `~/.ssh/config`; overridable via `DS_API_PROD_SSH` /
`DS_DATA_PROD_SSH`. The break-glass run connects to ds-api-prod as
`breakglass@ds-api-prod` (`BREAKGLASS_API_PROD`): on ds-api-prod `deploy` is the CI user
with a forced command and no shell, so the operator's offline `breakglass` key is the
only interactive login there. The alias names the address and that key; the `ds-data-prod`
alias jumps through it (`ProxyJump breakglass@ds-api-prod`) and logs in to data-prod as
`breakglass` too: once a release has converged ds-data-prod, `deploy` holds only the hop
key behind the forced command (#3313, #3320). The run calls the same data verbs through
`sudo -n`. This alias is break-glass documentation: the release path needs no alias and
no owner step.

Both prod boxes keep the live tree at the fixed `/home/deploy/ds-platform`
(`PROD_LIVE_TREE`), never a `~`-relative path: the box-local run is root (HOME=/root)
and the break-glass run is `breakglass`, and both address the tree deploy's runs always
used, with `compose/api-prod/.env` carried forward inside it. On ds-api-prod the ship
runs as root (`sudo -n bash -c`, `asRoot`), so its files are root-owned; on data-prod it
is the `ship` verb, whose entrypoint checks every archive path before it extracts.

## Release digest → Mattermost (`release-notes.mjs`, #868 / #968)

```bash
node tools/deploy/release-notes.mjs --prev-sha <sha|none> --new-sha <sha> [--dry-run]
```

Posts ONE aggregated **Russian, product-language** release note to the **same**
`MATTERMOST_WEBHOOK_URL` the per-PR notes use (`tools/ci/post-product-note.mjs`,
#654) — reusing its `extractNote` / `noteIsReal` / `envFooter` seams so the guard,
the per-PR note, and this digest read one source of truth. The note section ends at
the next heading, a thematic break, or the first machine-marker line (`key: …`,
#2489), so a PR's evidence tail never reaches the digest. The digest deliberately
does NOT reuse `labelsAreProductKind`: inclusion here is note-driven (#2241 — see
"Note-driven inclusion" below), while the kind-label gate stays a per-PR-post rule.

**Fired from CI, not from `deploy:prod` (#968).** The digest is a DEPLOY event, and
`deploy:prod` ships from the operator workstation, not CI, where `secrets.MATTERMOST_WEBHOOK_URL` does
not exist — so it never fired locally (the #950 `.env.local` fallback was a crutch,
now retired). Instead, `.github/workflows/release-digest.yml` triggers on
`deployment_status: success` for `environment: production` (the very Deployment the
deploy records, #942); `tools/ci/post-release-digest.mjs` resolves the
`<prev-sha>..<new-sha>` range and spawns this script with the CI secret in env. The
workflow also carries a manual **`workflow_dispatch`** trigger (optional `sha`
input; empty → the current prod deployed SHA, else HEAD) to re-fire a missed
digest. `--dry-run` renders offline for a local sanity check (no webhook needed).

**prev-sha is the previous release that was announced (#5266).**
`resolveReleaseRange` in `post-release-digest.mjs`, the one resolver of the digest and
the public posts, reads the `production` Deployments and nothing else:

- The start is the newest **release** record older than this release's own record that
  ever reached `success`, with another SHA, and that no automatic rollback took off
  production. A success that GitHub later turned `inactive` counts; a record that only
  holds `failure` or `error` does not. Rollback and redeploy records are never the start.
- **Automatic rollback** (its reason starts with «автооткат:» or «репетиция
  автоотката:»): the release it left had a red bake, so its public posts never went
  out. It is passed over, and its changes are named with the next release. This holds
  whatever the status of the rollback record, `error` and `failure` included.
- **Rollback by hand**: it changes nothing. The posts of that release are out by then,
  so the next release starts from it and nothing is sent twice.
- The own record is the newest release record of `new-sha` that ever succeeded, so a
  re-run by hand for an older release gives the range that release had. Without one (a
  dry run before the release) the same rule holds from the newest record on. With no
  such release the start is the repo-root first commit.
- Tags are never used: a release whose tag GitHub refused would be announced twice.
- When the Deployments cannot be read after the retries, or a commit of the range is
  not in the local history, nothing is posted. The digest job prints a warning with
  the command for later: `gh workflow run release-digest.yml -f sha=<sha>`. A commit
  that no branch holds, such as a deleted hotfix branch, is fetched by the workflow's
  partial clone on demand; in a full local clone run `git fetch origin <sha>` first.

The message lists the `## Product note (RU)` section of every PR in the
`<prev-sha>..<new-sha>` range that carries a **REAL** note, carrying the same
**PROD** environment footer (#657); a valid range with no noted PR posts a one-line
«технический релиз».

**Inclusion is note-driven, not label-driven (#2241).** The digest keeps a PR when
`noteIsReal(extractNote(body))` — whatever its kind label. A `refactor` / `tooling`
PR whose author wrote a real Product note IS product-visible by that author's own
declaration (PR #2198 and #2229 shipped the shared header/footer and the unified
login and were silently dropped by the old `feature|bug` gate); a `feature`/`bug`
PR whose note is `none` still stays out. The per-PR poster
(`tools/ci/post-product-note.mjs`) keeps its own `labelsAreProductKind` gate — only
the DIGEST is note-driven.

**The range is computed by PATCH ID, not by ancestry (#2241).**
`git cherry -v <prev-sha> <new-sha>` marks every commit that already has a
patch-equivalent commit in `<prev-sha>` with `-`; only the `+` subjects feed the PR
extraction. This is what keeps a `pnpm deploy:prod --ref <sha>` **hotfix** from
being announced twice: the hotfix branch ships cherry-picks of commits that also
live on `main`, so a plain `prev..new` commit walk re-listed all of them (the
2026-09-16 post repeated nine already-live notes). From the surviving subjects the
rule is unchanged: the **LAST** `(#N)` per subject (the squash-merge number) →
`gh pr view`. Notes are embedded **verbatim** via `JSON.stringify({ text })` — no
shell, no interpolation — so a `$(...)`/backtick in a note cannot execute.

- **`MATTERMOST_WEBHOOK_URL`** — `process.env`-only, injected by the
  `release-digest.yml` workflow step from `secrets.MATTERMOST_WEBHOOK_URL` (#968).
  There is no `.env.local` fallback (the #950 crutch is retired). Unset → log +
  **skip green** (exit 0), same posture as the per-PR delivery.
- **`DELIVERY_ENV`** unknown/unset → **fail loud** (exit 1); the deploy passes
  `DELIVERY_ENV=prod`. For a standalone `--dry-run`, pass `DELIVERY_ENV=prod`.
- **`--dry-run`** — compose and print the `{ text }` to stdout; never POST, no
  webhook required. Before merging a change to the digest code, read one on the real
  next range.
- First deploy (`--prev-sha none`) / redeploy (`prev == new`) / a bad anchor
  (`git cherry` non-zero) → log + **skip green** — never a fabricated all-history
  range, never a broken deploy.

**The public release posts (#4680)**, one per public note, reuse this range (`releasedPrNumbers`) for its
own channel: `deploy-prod.yml` job `public-post` → `release-public-post.yml` →
`tools/public-notes/release-post.mjs`. Commands, kill switch and re-posting:
[`tools/public-notes/README.md`](../public-notes/README.md).

## IdP prod-parity obligation — MFA login policy (011 EARS-8)

**Not a code change and not part of `deploy:prod`.** The admin tier's mandatory
TOTP (spec 011, ADR-0001 §4) needs a _capability_ the IdP provides, and that
capability lives in Zitadel's **instance login policy** — configuration on the
box, not in an image. `infra/dev-stand/idp/provision.sh` step 9 converges it on
the dev stand; **prod Zitadel must carry the identical posture**, or an admin who
can enrol on the stand cannot enrol in prod — a shipped outage that no deploy
step would surface.

The same script is the prod instrument (`infra/deploy/README.md` §5–§10 runs it
against the prod issuer with the prod bootstrap PAT), so parity is applied by
re-running it, never by clicking the Console. What must match:

| Login-policy field               | Required value                        | Why                                                                                                                                                                                                                                                     |
| -------------------------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| second factors                   | must include `SECOND_FACTOR_TYPE_OTP` | The TOTP capability itself. Additive — U2F and anything else already registered stay.                                                                                                                                                                   |
| `mfaInitSkipLifetime`            | `60s`                                 | An MFA-setup skip must not carry into the next login. **Never `0s`** — a zero skip-lifetime means "never prompt for setup at all" in Zitadel.                                                                                                           |
| `secondFactorCheckLifetime`      | `300s`                                | A satisfied factor check must not survive across logins (the Zitadel default of 18 h does).                                                                                                                                                             |
| `multiFactorCheckLifetime`       | `300s`                                | Same, for the multi-factor check (Zitadel default 12 h).                                                                                                                                                                                                |
| `forceMfa` / `forceMfaLocalOnly` | **`false`**                           | Load-bearing. Zitadel login policies are **organisation-scoped**, so the org-wide switch would impose TOTP on every `doctor_guest`. The MFA _mandate_ is our backend's `role → mfa_required` policy (011 EARS-3); the IdP supplies only the capability. |

Verification after a prod (re)provision: the script's own `mfa sweep:` verdict
lines echo all four values from the converged policy. The dev-stand equivalent is
asserted by `apps/api/test/auth/idp-mfa-config.e2e-spec.ts`, which reads the same
fields over the Admin API and fails on any drift.

## Release record cycle

A successful deploy leaves a durable, queryable trail. Every record step is
**non-fatal by contract** — it runs only once the deploy has already succeeded,
so a `gh`/webhook hiccup prints a warning and the deploy exit code stays 0.

| Record                | When                                                                                                    | Source / how                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| --------------------- | ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **GitHub Deployment** | end of a release: `release-runner.mjs record` in `deploy-prod.yml`, or break-glass `deploy:prod` (#942) | `deployment-record.mjs` posts a `Deployment(production, sha)` + its status carrying the release-notes digest (and, on the Actions path, the owner quote); `log_url` = `/v1/health`.                                                                                                                                                                                                                                                                                                                                                                              |
| **Git tag + Release** | release success, before the Deployment record (#996/§10.5)                                              | The release is the release **initiator** (Option A): it cuts `release-YYYY.MM.DD-n` + a GitHub Release with auto-generated notes (since the base release) at the **deployed SHA** via `cut-release.mjs` → `cutDeployRelease`, through `gh api -i` (`releases/generate-notes`, then `releases`). Skipped quietly on a redeploy of an already-released SHA (non-empty-range guard). The `Version Packages` merge no longer cuts a repo-level release — it maintains per-package version + `CHANGELOG.md` only. A **failed cut** (below) does not fail the release. |
| **Mattermost digest** | `deploy-prod.yml` `digest` job; break-glass: CI `deployment_status: success` (#868/#968)                | `release-digest.yml`, called by `deploy-prod.yml` (`workflow_call`) on a newly recorded success, or fired by the break-glass Deployment's `success` status (or a manual `workflow_dispatch`); `tools/ci/post-release-digest.mjs` starts `<prev>` at the previous release that was announced, read from the Deployments (repo-root baseline if none, #5266) and posts via `release-notes.mjs`. Webhook = `secrets.MATTERMOST_WEBHOOK_URL` (CI only).                                                                                                              |

**Release not cut (#3656).** When the cut itself fails — GitHub refuses the
`releases/generate-notes` or `releases` call, `git tag -l` fails, or an
unexpected error — `cutDeployRelease` prints a `::error title=Release not cut::`
annotation (tag, SHA, HTTP status, `X-GitHub-Request-Id`,
`X-Accepted-GitHub-Permissions`, and `X-OAuth-Scopes` when sent) and appends a
«Release not cut» block to the step summary. The release verdict stays the
deploy's (spec §5): the step does not go red for the cut alone. The Deployment
record names the cut's own result, so that SHA is recorded `release (untagged)`,
never under another SHA's newest tag. Consequence: the live SHA is **no rollback
target** (rollback picks among the latest 3 `release-*` Releases) until the next
release cuts. Record the request id in an Issue — it
is what GitHub Support needs to explain a refusal. Legitimate no-cut decisions
(empty range, behind/diverged, redeploy) print no annotation.

**`## Project reality` reads these at SessionStart.** The bootstrap (#939)
derives the latest release (from Releases/tags), the currently deployed SHA (the
latest production **Deployment** ⋈ the live `/v1/health` `version`), and the
**merged-not-deployed** delta (product PRs merged into `main` but not yet
present in the deployed SHA). The delta is information only: the next release
ships it by itself; only while `AUTO_DEPLOY` is off is a release proposed, when a feature
is done (release-cycle spec §10.12), never per merged PR (runbook: skill `run-prod-deploy` / `/deploy`).

**Exit-code hygiene.** `gh workflow run`, `deploy:prod` (and any deploy/merge/migrate command) runs
as its **own statement** — never `pnpm deploy:prod | tee log`: a pipe returns the
pipe's exit code (`tee`'s 0) and masks a non-zero deploy failure. Redirect with
`> log 2>&1` and check `$?` if a transcript is needed. A watchdog `STALLED` exit
is non-zero like any other failure — but it means "channel went quiet", not
"remote work failed": run `pnpm deploy:probe` before deciding re-run vs rollback.
