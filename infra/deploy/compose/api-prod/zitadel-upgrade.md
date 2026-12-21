# Zitadel 4.17.3 → 4.22.1: upgrade and recovery

Issue: [#4898](https://github.com/doctor-school/ds-platform/issues/4898).
**The merge of the production pin is the production upgrade**: with `AUTO_DEPLOY` on, a
green `main` ships itself. So that PR is merged only on the owner's word, given for this
upgrade.

| Where          | Core and Login pin | Home of the pin                                                       |
| -------------- | ------------------ | --------------------------------------------------------------------- |
| Dev stand      | 4.22.1             | `infra/dev-stand/compose.core.yml`, `.env.example`                    |
| CI (core only) | 4.22.1             | `.github/workflows/ci.yml`, `.github/workflows/public-feed-entry.yml` |
| Stage          | 4.22.1             | `infra/deploy/compose/stg-infra/compose.yml`                          |
| Production     | 4.22.1             | `infra/deploy/compose/api-prod/compose.yml`                           |

A pin in git is not a running container. Production runs 4.17.3 until the release that
carries the pin; the dev stand and stage change only when somebody recreates `idp` and
`idp-login` there (stage: done 2026-12-18). The images are the unmodified upstream
[4.22.1 release](https://github.com/zitadel/zitadel/releases/tag/v4.22.1), core and
Login always together. An `IDP_LOGIN_IMAGE` set on a stand overrides its Login pin, so
check it before the upgrade.

Manifest digests of the `v4.22.1` tags (ghcr.io, read 2026-12-18):

- Core: `sha256:51439038cac3dfeaf866581875ef38152538cc9068f66eed8066581f303cb228`
- Login: `sha256:a2a4cf615afddd950d775678c3dcde034f627ffecbfe325f8c9659972703e209`

Below, **[observed]** means seen running in a rehearsal (last section) or on stage;
**[source]** means read in the Zitadel source at `v4.22.1`; **[inferred]** means concluded
and not observed running; **[unconfirmed]** marks a command that has not been run in this
form: check it before using it.

## Why this upgrade

4.17.3 gives an event the start time of its transaction as its position. When two
transactions overlap and the first to start commits last, the users projection skips
its event: the account exists and is never listed (#4894). Upstream fixed this in two
parts, and **one upgrade switches on only the first**:

1. **The position is the clock time of the write** (setup step 81 [source]). It is
   active from the first start of 4.22.1. With only this part on, forced overlaps no
   longer lost an account [observed].
2. **The projection resumes by sort key instead of position plus offset.** The
   repeatable step `projection_cursor_finalize` switches it on only when the recorded
   Zitadel version **changes** [source]. The first run of 4.22.1 just records its
   version, so this part starts with the next version bump. The step has no entry in
   `cmd/setup/steps.yaml` [source], so an environment variable does not force it
   [inferred].

The upgrade brings no lost account back. The projection is not rebuilt, and rows that
are missing stay missing [observed].

## What must be true before

1. **`ds-bootstrap` holds `IAM_LOGIN_CLIENT`.** 4.22.1 always checks the `session.link`
   permission when a session is linked to an auth request, and by default only this
   role has it [source]. With `IAM_OWNER` alone the link answers 403 and every storefront
   sign-in fails, on 4.17.3 as well as on 4.22.1 [observed].
2. **The login policy allows username and password** (`allowUsernamePassword: true`, on
   the instance and on any organization policy). 4.22.1 checks it on every password
   check, and a refusal looks like a wrong password in our API [source].
3. **The WAL archive restores.** The way back is a point-in-time restore of pgBackRest
   (Recovery, step 4), so no dump is taken by hand: the release takes an incremental
   backup before it swaps, and WAL covers the time from there to the swap. Require a
   recent green `rehearse-restore` drill (`infra/deploy/RECOVERY.md` §3).
4. **ds-data-prod has room** for a copy of the whole cluster, the dump and a second
   `zitadel` database: at least the headroom of `RECOVERY.md` §3.2 step 2 plus the size
   of `zitadel`. About 67 GB was free on 2026-12-21.

**Production sets no cookie secret for the Login.** Without
`ZITADEL_SESSION_COOKIE_SECRET` the Login derives its cookie key from its PAT, which is
already a root-provisioned 0400 file. `/ui/v2/login/ready` answers 200 and a hosted
sign-in works that way [observed]. The warning `ZITADEL_SESSION_COOKIE_SECRET is not set`
at its start is expected. Changing the PAT signs people out of the hosted Login. Upstream
calls this fallback deprecated and will remove it: once a version requires the secret, it
goes into its own root:root 0600 file under `/etc/ds-platform`, loaded by `env_file` on
`zitadel-login` only, never into the compose `.env`, which every release rewrites without
keeping it root-only. Stage and dev keep their `IDP_LOGIN_SESSION_COOKIE_SECRET`.

Production held 1 and 2 on 2026-12-21: the IdP converge of the 05:33Z release logged
`IAM_LOGIN_CLIENT already granted to ds-bootstrap` and
`login-policy sweep: allowUsernamePassword=true`. The converge runs in every release,
against the old core and before the swap, so the upgrade release re-reads both. The lines
are in Loki under `{host="api-prod",source="journald"}`.

## When to ship

At a quiet hour, with no live broadcast on, on the owner's word at the merge. Ask in the
same message for the word «стоп релизы» in case the recovery is needed (Recovery, step 1).
Merge nothing else until the checks below are done.

The release runs: pgBackRest backup → pull → boot check → IdP converge → our migrations →
`docker compose up -d`, which starts 4.22.1 and its setup → verify → smoke → bake
(`tools/deploy/prod.mjs`). A failure from the migrations on dispatches the automatic
rollback. **That rollback does not bring 4.17.3 back**: it ships no compose file, so
Zitadel stays on 4.22.1 and only our own images return.

## During the upgrade: sign-in is down

`start-from-init` runs all setup steps before the core serves a request [source], and
production runs one core container. So **all sign-in, registration and token refresh are
down for the whole setup**, not for a restart.

Measured on stage, 2026-12-18, with a `zitadel` database of 10 GB and about 145,000
accounts, far larger than production's:

| What                               | Result                                                                           |
| ---------------------------------- | -------------------------------------------------------------------------------- |
| Core start with setup              | 53 s                                                                             |
| Whole sign-in outage               | 8 min, about 5 of them a check of the dump by hand, which production has no more |
| `unmatched_by_type` in the log     | `map[user_grant:1]`, no `usernames`: no account was lost                         |
| Accounts before and after          | equal                                                                            |
| `--check-accounts` (2026-12-21)    | 46,343 imported accounts checked, 0 missing                                      |
| Full stage suite (2026-12-21)      | green; the four main IdP calls as fast as on 4.17.3 or faster on average         |
| Console and hosted Login (browser) | wrong password refused, right password opens the Console                         |

Compose calls the core unhealthy after about three minutes (60 s start period, then 12
checks 10 s apart), and Login waits for a healthy core. An `up` can therefore report a
failure while setup still runs [inferred]. Read the core's log before acting on it, and
do not stop a running setup.

### Known change: a password sign-in right after account creation

On 4.22.1 a password sign-in by e-mail within the first seconds of an account's life can
answer 404 `QUERY-Dfbg2`, which our API reports as a wrong password. On stage (n = 20)
the first try worked 2 times; it took 1.13 s at the median and 1.79 s at worst
[observed]; 2.7 s was the worst in the rehearsal. The cause: the look-up of a session's
user by login name triggers the users projection in 4.17.3 and no longer does in 4.22.1
(`session.go:277` [source]). It passes by itself.

One person can meet it: somebody who registers, leaves the code step and submits the
password form within about 1–3 s sees "wrong password", and a retry works. The normal
registration does not: the person enters a mailed code in between, and that mail goes to
the address just entered, without waiting for the user list [inferred].

## After the release

1. **The setup log.** On the monitoring box (how to query:
   `apps/docs/content/operations/prod-incident-response.md` → Loki), from the start of
   the swap [unconfirmed; the lines themselves are observed]:

   ```logql
   {container="ds-api-prod-zitadel-1"} |~ "initialization started|unique constraint owners backfill complete"
   ```

   Write both lines on #4898. The time of the first `initialization started` line with
   `version=v4.22.1` is the restore target of the recovery. In the second,
   `unmatched_by_type=map[usernames:N]` gives N, the number of accounts to repair («After
   the upgrade: repair lost accounts»); no `usernames` means none. On stage the one
   `user_grant` was harmless: it belonged to a removed account.

2. **Sign-in.** A password sign-in of an account that existed before, on both
   storefronts; a wrong password is refused; an e-mail code and an SMS code arrive and
   work; a session survives a token refresh.
3. **Operators.** `https://id.doctor.school/ui/v2/login/ready` answers 200 (`/healthy`
   answers 200 even when the configuration is broken [source]), the
   Console opens after a sign-in, and `/ui/v2/login/register` still refuses registration.
4. **From now on no SHA that pins 4.17.3 is released**, a hotfix branch cut before the
   upgrade included: it would start the old core on the migrated database [not tested].

## After the upgrade: repair lost accounts before the next version bump

**Order: this upgrade → the repair → any later Zitadel version.** N from the setup log
equalled the number of lost accounts in both rehearsal runs (2 and 79) [observed]. The
log gives the count, not the accounts. Settle all N before the next bump.

On each environment that holds imported accounts, run the import with `--check-accounts`
after this upgrade and before the next bump; stage is done
(`apps/api/src/old-platform-migration/people/README.md` → «Accounts the IdP made and
does not list»).

Why the order matters:

- Step 79 writes an owner onto each reserved username by joining the users projection.
  A lost account is not in that projection, so its username keeps no owner [source].
- On the first run deletes still release a username by its key [source], and deleting a
  lost account and creating it again with the same address works [observed]. The
  **second** version that runs, or
  `ZITADEL_BACKFILLUNIQUECONSTRAINTOWNERS_FORCEFINALIZE=true`, makes deletes release by
  owner only [source].
- The repair deletes the lost user and creates it again with the same address. After
  that switch the delete would leave the address reserved, the create would answer 409,
  and the address would stay blocked [inferred].

Never set that variable before the repair is done. `--check-accounts` covers only the
accounts the import owns. If it finds fewer than N, the rest were lost elsewhere, for
example from an ordinary registration: each needs its own look-up by id and must be
repaired before the next bump as well.

## Recovery: the state before the upgrade, in a new database

Setup migrates the `zitadel` database. Going back to the 4.17.3 image does **not** undo
that, and neither does an application rollback (`deploy-prod.yml` `mode=rollback`,
`pnpm deploy:prod --rollback`). Restoring the whole cluster would rewind `ds_prod` too.

So the state just before the swap is restored into a throw-away copy, only `zitadel` is
dumped from it, and the dump goes into a **new database, `zitadel_r1`, in the same
cluster**. 4.17.3 is pointed at that name. What this gives:

- Accounts made between the release's backup and the swap are kept: WAL carries them
  [observed].
- The migrated `zitadel` database is not touched [observed], so diagnosis can go on and
  step 3 can read it.
- `/etc/ds-platform/zitadel.env` does not change: host, port, passwords and masterkey stay.
  The recovery bundle stays valid.
- The role `ds` exists already, and the cluster's pgBackRest backup covers the new
  database, being a backup of the whole cluster [inferred].

Box steps run under the `breakglass` key, which the owner holds
(`infra/deploy/RECOVERY.md` → «Who runs it»). On ds-api-prod compose commands run in
`/home/deploy/ds-platform/infra/deploy/compose/api-prod`; the services are `zitadel`
(core), `zitadel-login` (hosted Login) and `api`.

### 1. Stop releases

Every release, redeploy and rollback runs `docker compose up -d` over the whole stack
(`tools/deploy/prod.mjs`). A release and a redeploy first replace the compose file on
the box with the one of the SHA they ship. If that SHA pins 4.22.1, they start it on the
restored database and migrate it again. A rollback ships no compose file: it starts what
the file on the box pins.

1. On the owner's «стоп релизы»: `gh variable set AUTO_DEPLOY --body off`. The
   word is asked for together with the one for the upgrade.
2. The switch does not stop a release already dispatched:
   `gh run list --workflow deploy-prod.yml --limit 5`. Cancel an unfinished
   `Deploy prod release auto …` run only if its `deploy` job has not reached
   `Start the release driver` (`gh run view <run-id> --json status,jobs`). Past that
   step let it finish, its automatic rollback included (skill `run-prod-deploy` §4a).
3. Wait out what an operator started too: every queued or running `deploy-prod.yml` run
   in any mode, every unfinished `Box secret api …` run
   (`gh run list --workflow data-secret.yml --limit 5`), and a break-glass
   `pnpm deploy:prod` on a workstation, which no run list shows: ask the other sessions.
   A step on the box can outlive its run, so finish on ds-api-prod with
   `sudo ds-release check prod`: it names a step that still runs. Go to step 2 only when
   nothing is left.
4. **The ban.** Until step 7.3 is met nobody dispatches `deploy-prod.yml` in any mode or
   `data-secret.yml` with `box=api`, and nobody runs break-glass `pnpm deploy:prod`,
   with or without `--rollback`. The only exception is the release of step 7.2. The ban
   includes the redeploy that a red health probe normally allows without a fresh word:
   tell the other sessions.

### 2. Stop the writers

On ds-api-prod: `sudo docker compose stop api zitadel-login zitadel`. Both storefronts
and the admin app lose their API until step 6. Stop a running account import as well. If
sign-in still works and only something else is wrong, do step 4 first and stop the writers
after it: the copy does not need them stopped.

### 3. Decide about accounts made after the swap

The restore loses everything the IdP recorded after the swap: new accounts, changed
passwords, e-mails and phones, confirmations, role grants, sessions, and what
`provision.sh` changed. Accounts deleted or blocked since then come back. An account made
after the swap cannot sign in afterwards [observed].

List them in the migrated database, on ds-data-prod, with the restore target of step 4
[unconfirmed; the rehearsal read the same table]:

```bash
sudo docker exec -i ds-data-prod-postgres-1 psql -U ds -d zitadel -v ON_ERROR_STOP=1 <<'SQL'
-- accounts created after the swap
SELECT aggregate_id, created_at FROM eventstore.events2
 WHERE aggregate_type = 'user'
   AND event_type IN ('user.human.added', 'user.human.selfregistered')
   AND created_at >= '<restore target>' ORDER BY created_at;
-- every other change to an account
SELECT event_type, count(DISTINCT aggregate_id) FROM eventstore.events2
 WHERE aggregate_type = 'user' AND created_at >= '<restore target>'
 GROUP BY event_type ORDER BY event_type;
SQL
```

Keep the list on the box. `aggregate_id` is `users.zitadel_sub` in `ds_prod`, where the
rows of these accounts stay. Two things then happen by themselves once `api` runs:

- The daily full sweep closes every active `users` row whose account the IdP does not
  list (`apps/api/src/auth/reconcile.service.ts`). It can start soon after `api` does, if
  the last one is overdue.
- The old row keeps the e-mail, so the person cannot simply register again: the new
  account collides with it and registration answers an error
  (`apps/api/src/auth/auth.service.ts`).

**The owner decides** whether to restore with this loss, and what happens to each listed
account and its `users` row. Record the decision; do not go on without it.

### 4. Restore into a new database

On ds-data-prod. The copy is the throw-away restore of `infra/deploy/RECOVERY.md` §3.2,
which the prod drill runs regularly (`infra/deploy/bin/rehearse-migration.py`), with a
time target added. **The target** is the time of the first `initialization started` line
with `version=v4.22.1` («After the release», item 1): the new core writes nothing before
it [observed]. Do not take the container's `StartedAt`: a restart moves it. Write the
target as `2026-12-21 08:17:59.510+00`. PostgreSQL refuses the log's own form with `T`
and `Z`, and the copy does not start [observed].

1. The settings [unconfirmed in this form; the drill filters the live file the same way]:

   ```bash
   sudo install -d -m 700 /run/ds-recovery
   sudo sh -c 'umask 077; grep "^PGBACKREST_" /etc/ds-platform/data.env > /run/ds-recovery/restore.env'
   ```

2. `RECOVERY.md` §3.2 from its variables to step 5. Step 3 (`check`) is required here: it
   archives the WAL segment that holds the target. In step 4 replace `--type=default` by
   [unconfirmed in this form]:

   ```bash
   --type=time --target='<restore target>' --target-action=promote
   ```

3. Check the copy before using it [the queries are observed, the names unconfirmed]. The
   log says `recovery stopping before commit`, recovery is over (`f`), and the 4.22.1
   setup is absent (`0`):

   ```bash
   sudo docker logs ds-recovery-pg 2>&1 | grep -E 'recovery stopping|archive recovery complete'
   sudo docker exec ds-recovery-pg psql -U ds -d zitadel -At -c 'SELECT pg_is_in_recovery()' \
     -c "SELECT count(*) FROM eventstore.events2 WHERE payload::text LIKE '%79_backfill%'" \
     -c 'SELECT count(*), max(created_at) FROM eventstore.events2'
   ```

4. Dump `zitadel` and restore it under the new name. The same commands worked in the
   rehearsal with its own container names [observed]; here [unconfirmed]:

   ```bash
   DUMP=/run/ds-recovery/zitadel.dump   # tmpfs; use "$SCRATCH" if it does not fit
   sudo sh -c "umask 077; docker exec ds-recovery-pg pg_dump -U ds -Fc zitadel > $DUMP"
   PG='sudo docker exec -i ds-data-prod-postgres-1'
   $PG psql -U ds -d postgres -v ON_ERROR_STOP=1 -c 'CREATE DATABASE zitadel_r1 TEMPLATE template0'
   $PG psql -U ds -d postgres -v ON_ERROR_STOP=1 -c 'REVOKE CONNECT ON DATABASE zitadel_r1 FROM PUBLIC'
   sudo cat "$DUMP" | $PG pg_restore -U ds --exit-on-error -d zitadel_r1
   $PG psql -U ds -d zitadel_r1 -At -c 'SELECT count(*), max(created_at) FROM eventstore.events2'
   ```

   The last line equals the one of the copy. The `REVOKE` repeats for the new name what
   `pg-boundary/agent-ro-boundary.sql` does for `zitadel`: the dump does not carry it.

5. Remove the dump, then the copy and the settings: `sudo rm -f "$DUMP"` and
   `RECOVERY.md` §3.4.

### 5. Start 4.17.3 on the restored database

On ds-api-prod [observed in the rehearsal with core and Login; unconfirmed on the box]:

1. In the deployed `compose.yml` set both images back to `v4.17.3` (services `zitadel` and
   `zitadel-login`) and `ZITADEL_DATABASE_POSTGRES_DATABASE: zitadel_r1`. Never start the
   old core on the migrated database [not tested].
2. **Read the name twice.** With a name that does not exist Zitadel creates an empty
   database, sets up a new instance in it and reports itself ready [observed]. Then no
   account exists there, and the sweep of `api` could close the `users` rows. The name must be in
   `SELECT datname FROM pg_database` on ds-data-prod.
3. `sudo docker compose up -d --force-recreate zitadel zitadel-login`, then
   `sudo docker compose ps`.

### 6. Check, then let traffic back

With `api` still stopped, check that a retained operator signs in to the Console through
the hosted Login and that the Console's list of users is not empty. Apply the decision of
step 3 to the `users` rows: once `api` runs, its sweep may act on them first. Then
`sudo docker compose up -d api` and check a retained account's password sign-in,
an e-mail and an SMS code, and token refresh. Right after a version change the first
password attempt can fail; retry before calling it a fault.

### 7. Return the pin and the name on `main`, then allow releases

1. Land one PR. With `AUTO_DEPLOY` off the merge releases nothing. It holds:
   - `infra/deploy/compose/api-prod/compose.yml`: both images `v4.17.3` and
     `ZITADEL_DATABASE_POSTGRES_DATABASE: zitadel_r1`;
   - `pg-boundary/agent-ro-boundary.sql`: the `REVOKE` / `GRANT` for `zitadel_r1` as well;
   - the reads of `pnpm prod:case` (`READ_CASE_PY` in `infra/deploy/bin/ds-deploy-entrypoint`):
     `zitadel_r1`. Until then they show the abandoned database;
   - the lasting rule below, in the skill `run-prod-deploy` and in
     `apps/docs/content/operations/prod-incident-response.md`, where a session reads how
     to redeploy.
2. Check the pin and the name of that commit (command below), then on the owner's word
   release it by hand:
   `gh workflow run deploy-prod.yml --ref main -f mode=release -f sha=<sha> -f owner_quote="<the owner's words>"`.
   If contact with the run is lost, run `sudo ds-release check prod` on ds-api-prod before
   repeating it: the release may still be going on there.
3. The ban of step 1 ends when all of this holds: in that run
   (`gh run view <run-id> --json jobs`) `deploy` and `bake` succeeded and
   `auto-rollback` was skipped; `/v1/health` answers that SHA as `version`;
   `sudo docker compose images zitadel zitadel-login` shows 4.17.3 [unconfirmed]; and a
   retained account signs in. `bake` alone proves nothing: the job is also green when it
   found production red. Then, on the owner's «включай релизы»:
   `gh variable set AUTO_DEPLOY --body on`.

Keep the migrated `zitadel` database until the cause is understood. Dropping it destroys
data and needs the owner's word.

#### The lasting rule: the pin AND the database name of a SHA

**Never release, redeploy or roll back to a SHA that pins 4.22.1 or names the database
`zitadel`.** That is every SHA up to, but not including, the return of step 7.1, and any
hotfix branch cut from one. It holds for `deploy-prod.yml`, for break-glass
`pnpm deploy:prod`, for a redeploy on a red health probe, and for the release of the live
SHA when a box is rebuilt (`infra/deploy/RECOVERY.md`). It ends only when a new upgrade
replaces this recovery.

Read both before acting, on any SHA:

```bash
git fetch origin
git show <sha>:infra/deploy/compose/api-prod/compose.yml | grep -E 'image: ghcr.io/zitadel|POSTGRES_DATABASE:'
```

Both images must say `v4.17.3` and the database `zitadel_r1`. No output or an error is a
refusal, not a pass.

#### If the release of step 7.2 fails

What the code does to Zitadel [read in the code, not observed]:

- **It failed before the swap.** Nothing is rolled back and no container on ds-api-prod
  changed. The compose file on the box is the one from step 5 or the new one; both pin
  4.17.3 and name `zitadel_r1`.
- **It failed after the swap, or its bake went red.** The workflow dispatches a rollback
  to the SHA that was live before, which pins 4.22.1. The rollback ships no compose file
  and runs `up -d` on the one the failed release left, which pins 4.17.3
  on `zitadel_r1` (`rollback` in `tools/deploy/prod.mjs`). So **Zitadel stays on 4.17.3 on
  the restored database**; only our own images go back.
- **The workflow only notifies** (for example, a migration in the range is not marked
  safe). The containers stay as the failed release left them, Zitadel on 4.17.3.

After such a rollback the live SHA pins 4.22.1, and the usual answer to a red probe, a
redeploy of the live SHA, would ship that pin and start it. So:

1. Let the rollback run finish; do not cancel it. The ban of step 1 stays. Tell the other
   sessions that the live SHA must not be redeployed.
2. On ds-api-prod check that the box file still pins 4.17.3 and names `zitadel_r1`
   (`grep -E 'image: ghcr.io/zitadel|POSTGRES_DATABASE:' compose.yml`) and
   that both containers run it (`sudo docker compose ps`).
3. If `api` has to be started again, do it from that file and for `api` only:
   `sudo docker compose up -d --no-deps --force-recreate api` [unconfirmed].
4. Go forward only: fix the cause on `main`, check the pin and the name of the new
   commit, run `sudo ds-release check prod`, and repeat from 7.2. If the
   cause was outside the code, release the same SHA again.

### Stage has no way back

Its dump of 4.17.3 was deleted on 2026-12-21, after the checks above. Before the next
version bump take a dump there first: stage has no pgBackRest archive to restore from.

## Rehearsal evidence

### The upgrade

2026-12-18, isolated containers, PostgreSQL 17.10, synthetic accounts, 4.17.3 → 4.22.1 →
restored 4.17.3
([full result](https://github.com/doctor-school/ds-platform/issues/4898#issuecomment-7833540624)).
All observed:

| Check                   | Result                                                                                                                                    |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| The defect on 4.17.3    | 2 of 2 overlaps with the delay before the lock lost the account; 400 creates with a random delay there lost 78                            |
| The same on 4.22.1      | 5 of 5 such overlaps listed; 1,200 such creates lost 0                                                                                    |
| Delay after the insert  | no loss on either version: 1 of 1 listed on 4.17.3, 3 of 3 on 4.22.1                                                                      |
| Upgrade                 | 412 listed accounts kept; served after 2.4 s on an 18 MB database                                                                         |
| Sign-in on 4.22.1       | password, wrong password, e-mail code, token exchange and refresh pass, with the role above; the delay after creation is described above  |
| Lost before the upgrade | still missing after it; delete and create again repaired both, by direct calls and not by `--check-accounts`                              |
| Way back                | dump restored in 4.8 s into an empty PostgreSQL 17; core 4.17.3 serves, 3 of 3 retained accounts sign in, token exchange and refresh pass |

### The recovery as written above

2026-12-21, isolated containers, PostgreSQL 17.10, synthetic accounts, one cluster with a
second database beside `zitadel`. The point-in-time copy was made with `pg_basebackup` and
a WAL archive in place of pgBackRest, whose own restore the prod drill proves. All observed:

| Step                                                        | Result                                                                                                                                                                                  |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 4.17.3 with accounts, base backup                           | 60 accounts before the backup, 25 after it                                                                                                                                              |
| Upgrade to 4.22.1, core and Login                           | ready in 2.3 s; old accounts sign in; one account made after the swap                                                                                                                   |
| Copy at the first 4.22.1 log line                           | recovery stops before the first setup write; 1,162 events, as many as just before the swap                                                                                              |
| Dump → `zitadel_r1`, same cluster                           | restored in 2.9 s; same event count; a role without the grant cannot connect                                                                                                            |
| 4.17.3 core and Login on it                                 | ready in 2.3 s; accounts from before and after the base backup sign in; a wrong password is refused; a new account can be made and signs in; the account made after the swap is unknown |
| Login 4.22.1 without a cookie secret (second run, same day) | `/ready` 200, one warning at start; in a browser a wrong password is refused, the right one opens the Console                                                                           |
| Hosted Login 4.17.3 in a browser                            | wrong password refused; right password opens the Console                                                                                                                                |
| The migrated `zitadel` and the rest                         | event count and last position unchanged; the other database unchanged                                                                                                                   |
| A database name that does not exist                         | 4.17.3 creates it empty, with no accounts, and reports ready                                                                                                                            |

**Not covered:** the `pgbackrest restore --type=time` command itself, the box commands
marked [unconfirmed], codes by e-mail and SMS after the way back, restore time at
production size, and the state after the next version change, when the second part of the
fix switches on.
