# Zitadel 4.17.3 → 4.22.1: upgrade and recovery

Issue: [#4898](https://github.com/doctor-school/ds-platform/issues/4898).
**This document authorizes no production cutover.** The production pin is a separate
change and needs the owner's word.

| Where          | Core and Login pin | Home of the pin                                                       |
| -------------- | ------------------ | --------------------------------------------------------------------- |
| Dev stand      | 4.22.1             | `infra/dev-stand/compose.core.yml`, `.env.example`                    |
| CI (core only) | 4.22.1             | `.github/workflows/ci.yml`, `.github/workflows/public-feed-entry.yml` |
| Stage          | 4.22.1             | `infra/deploy/compose/stg-infra/compose.yml`                          |
| Production     | 4.17.3             | `infra/deploy/compose/api-prod/compose.yml`                           |

A pin in git is not a running container: stage and the dev stand change only when
somebody recreates `idp` and `idp-login` there. The images are the unmodified upstream
[4.22.1 release](https://github.com/zitadel/zitadel/releases/tag/v4.22.1), core and
Login always together. An `IDP_LOGIN_IMAGE` set on a stand overrides its Login pin, so
check it before the upgrade.

Manifest digests of the `v4.22.1` tags (ghcr.io, read 2026-12-18):

- Core: `sha256:51439038cac3dfeaf866581875ef38152538cc9068f66eed8066581f303cb228`
- Login: `sha256:a2a4cf615afddd950d775678c3dcde034f627ffecbfe325f8c9659972703e209`

Below, **[observed]** means seen running in the rehearsal (last section); **[source]**
means read in the Zitadel source at `v4.22.1`; **[inferred]** means concluded and not
observed running.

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
   sign-in fails, on 4.17.3 as well as on 4.22.1 [observed]. Read the live role with
   `POST /admin/v1/members/_search`. Do not infer it from a past `provision.sh` run: its
   step 5 only warns when the user is not found.
2. **The login policy allows username and password** (`allowUsernamePassword: true`, on
   the instance and on any organization policy). 4.22.1 checks it on every password
   check, and a refusal looks like a wrong password in our API [source].
3. **A dump of the `zitadel` database exists and is readable**, taken with IdP writes
   stopped or with the data-loss window accepted. With it are kept the matching
   masterkey, database credentials, Login PAT, mounted configuration and the 4.17.3
   images. Record its checksum and start time (commands: Recovery, step 4).
4. **A recovery destination is named**: a new empty instance of the same Postgres major
   with the required roles and enough space.
5. **The Login has its own cookie secret**, at least 32 characters
   (`openssl rand -base64 32`). On stage and dev it is `IDP_LOGIN_SESSION_COOKIE_SECRET`;
   production has no home for it yet. A shorter value breaks every hosted login while
   `/ui/v2/login/healthy` still answers 200. `/ui/v2/login/ready` answers 503, and the
   Login logs `ZITADEL_SESSION_COOKIE_SECRET is invalid` as an error when it starts
   [source]. With no value Login derives the key from its PAT and logs a warning.
6. **The release window covers a full sign-in outage** (next section), with its length
   measured on stage first.

Keep secrets and database bytes out of Git and public evidence.

## During the upgrade: sign-in is down

`start-from-init` runs all setup steps before the core serves a request [source], and
each environment runs one core container. So **all sign-in, registration and token
refresh are down for the whole setup**, not for a restart.

- The largest work is the owner backfill of `unique_constraints` with its index (steps
  78 and 79) and the new indexes on the users projection (76 and 80). It grows with the
  number of accounts. Measure it on stage before production; the rehearsal database was
  too small to tell.
- Compose calls the core unhealthy after about three minutes (60 s start period, then
  12 checks 10 s apart), and Login waits for a healthy core. An `up` can therefore
  report a failure while setup still runs [inferred]. Read the core's log before acting
  on it, and do not stop a running setup.
- **Save the core's setup log** and read `unmatched_by_type=map[usernames:N]` in it
  (step 79). N is the number of accounts to repair (next section).

Then check discovery, a password sign-in of a retained account, a storefront sign-in
end to end, an e-mail and an SMS code, token refresh, the operator Console, and
`/ui/v2/login/ready`. Check too that the hosted `/ui/v2/login/register` still refuses
registration.

### Known change: a password sign-in right after account creation

On 4.22.1, for about 1 s after an account is created (at worst 2.7 s), a password
sign-in by e-mail can answer 404 `QUERY-Dfbg2`, which our API reports as a wrong
password; 4.17.3 did not do this [observed]. The likely cause is that a sign-in by login
name no longer triggers the users projection [inferred]. It passes by itself: retry
before calling it a fault.

Our registration is not expected to meet it [inferred]: the person enters a mailed code
in between. That mail does not wait for the user list: it goes to the address just
entered, with the code from the create answer or, failing that, one requested by the new
user's id. The delay on a large, loaded database is not measured yet.

## After the upgrade: repair lost accounts before the next version bump

**Order: this upgrade → the repair → any later Zitadel version.** N from the setup log
equalled the number of lost accounts in both rehearsal runs (2 and 79) [observed]. The
log gives the count, not the accounts. Settle all N before the next bump.

On each environment that holds imported accounts, run the import with `--check-accounts`
after this upgrade and before the next bump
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

## Recovery: restore the dump

Setup migrates the database. Going back to the 4.17.3 image does **not** undo that, and
neither does an application rollback (`deploy-prod.yml` `mode=rollback`,
`pnpm deploy:prod --rollback`). A whole-cluster pgBackRest recovery would also rewind
the other databases of the cluster, so it is not an IdP-only rollback.

The steps are for production, in the order they are done. Box steps run under the
`breakglass` key, which the owner holds (`infra/deploy/RECOVERY.md` → «Who runs it»).
On ds-api-prod compose commands run in
`/home/deploy/ds-platform/infra/deploy/compose/api-prod`; the services are `zitadel`
(core), `zitadel-login` (hosted Login) and `api`. **[unconfirmed]** marks a command that
has not been run in this form: check it before using it.

### 1. Stop releases

Every release, redeploy and rollback runs `docker compose up -d` over the whole stack
(`tools/deploy/prod.mjs`), and a release puts the compose file of `main` back first.
While `main` pins 4.22.1, any of them can start it on the restored database and migrate
it again.

1. On the owner's «стоп релизы»: `gh variable set AUTO_DEPLOY --body off`. Ask for this
   word together with the word for the upgrade, so that an outage does not wait for it.
2. The switch does not stop a release already dispatched:
   `gh run list --workflow deploy-prod.yml --limit 5`. Cancel an unfinished
   `Deploy prod release auto …` run only if its `deploy` job has not reached
   `Start the release driver` (`gh run view <run-id> --json status,jobs`). Past that
   step let it finish, its automatic rollback included (skill `run-prod-deploy` §4a).
3. Until step 7 nobody dispatches `deploy-prod.yml` in any mode or `data-secret.yml`
   with `box=api`. This includes the redeploy that a red health probe normally allows
   without a fresh word: tell the other sessions.

### 2. Stop the writers

On ds-api-prod: `sudo docker compose stop api zitadel-login zitadel`. Both storefronts
and the admin app lose their API until step 6. Stop a running account import as well.
Keep the upgraded database: steps 3 and any diagnosis read it.

### 3. Decide about accounts made after the dump, before restoring

The restore loses everything the IdP recorded after the dump: new accounts, changed
passwords, e-mails and phones, confirmations, role grants, sessions, and what
`provision.sh` changed. Accounts deleted or blocked since then come back.

List them in the upgraded database, on ds-data-prod, with the dump's start time
[unconfirmed; the rehearsal read the same table]:

```bash
sudo docker exec -i ds-data-prod-postgres-1 psql -U ds -d zitadel -v ON_ERROR_STOP=1 <<'SQL'
-- accounts created after the dump
SELECT aggregate_id, created_at FROM eventstore.events2
 WHERE aggregate_type = 'user'
   AND event_type IN ('user.human.added', 'user.human.selfregistered')
   AND created_at >= '<dump start, UTC>' ORDER BY created_at;
-- every other change to an account
SELECT event_type, count(DISTINCT aggregate_id) FROM eventstore.events2
 WHERE aggregate_type = 'user' AND created_at >= '<dump start, UTC>'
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

### 4. Restore into the new empty instance

Never restore over the shared cluster. The dump does not carry roles: `ds` and every
other role it grants to must exist in the new instance first [inferred]. The commands
below worked in the rehearsal with its own container names [observed]; the production
destination is not named yet, so `<recovery-postgres>` is [unconfirmed].

```bash
# taken before the upgrade, on ds-data-prod (container name there: unconfirmed for this use)
umask 077; sudo docker exec ds-data-prod-postgres-1 pg_dump -U ds --create zitadel > zitadel-before.sql
sha256sum zitadel-before.sql
# the restore
sudo docker exec -i <recovery-postgres> psql -q -v ON_ERROR_STOP=1 -U ds -d postgres < zitadel-before.sql
```

### 5. Start 4.17.3 on the restored database

On ds-api-prod [unconfirmed as a whole; the rehearsal started the 4.17.3 core, **not its
Login**]:

1. In `/etc/ds-platform/zitadel.env` set `ZITADEL_DATABASE_POSTGRES_HOST` to the new
   instance. Leave the masterkey as it is; the password must be that of its `ds` role.
   The port is fixed at 5432 in `compose.yml`, so an instance on another port needs that
   line changed too, here and in step 7.
2. In the deployed `compose.yml` set both images back to `v4.17.3`: services `zitadel`
   and `zitadel-login`. Never start the old core on the migrated database [inferred: not
   tested].
3. `sudo docker compose up -d --force-recreate zitadel zitadel-login`, then
   `sudo docker compose ps`.

### 6. Check, then let traffic back

With `api` still stopped, check discovery and the hosted Login page, and apply the
decision of step 3 to the `users` rows: once `api` runs, its sweep may act on them first.
Then `sudo docker compose up -d api` and check a retained account's password sign-in, an
e-mail and an SMS code, and token refresh.

### 7. Return the old pin on `main`, then allow releases

1. Land a PR that sets `zitadel` and `zitadel-login` in
   `infra/deploy/compose/api-prod/compose.yml` back to `v4.17.3` (and the port, if
   changed). With `AUTO_DEPLOY` off the merge releases nothing.
2. On the owner's word release that commit by hand:
   `gh workflow run deploy-prod.yml --ref main -f mode=release -f sha=<sha> -f owner_quote="<the owner's words>"`.
3. Releases may go on again when all of this holds: that release succeeded;
   `sudo docker compose images zitadel zitadel-login` shows 4.17.3 [unconfirmed]; and a
   retained account signs in. Then, on the owner's «включай релизы»:
   `gh variable set AUTO_DEPLOY --body on`.

The new instance is outside the pgBackRest backup of ds-data-prod, and reads of the
`zitadel` database there show the abandoned copy [inferred]. Arrange a backup of the new
instance at once.

**Stage.** `AUTO_DEPLOY` does not start `idp` there; an operator's `docker compose up -d`
from the box checkout does. Services are `idp` and `idp-login`, every compose command
needs the `stage.env` wrapper (`infra/deploy/compose/stg-infra/README.md` → «Bring-up
order»), and the writers are also the `api` containers of the running slots. Put the old
pin back in the box checkout before the next `up -d`, and on `main` before that checkout
is updated.

### What is known about this path

The restore and the return to core 4.17.3 worked in the rehearsal below [observed]; the
4.17.3 Login was not started there. Two observations from the earlier 4.15.0 → 4.17.3
rehearsal ([PR #2169](https://github.com/doctor-school/ds-platform/pull/2169)) still
help:

- Right after the upgrade discovery answered while the first password attempt failed;
  the same credentials passed later. The cause was not confirmed. Retry before calling
  it a regression.
- `/healthy` answered 200 while the Login page showed `LOGIN ERROR`, because of a wrong
  request host. Look at the page itself.

## Rehearsal evidence for 4.22.1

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

**Not covered:** setup time at stage size, the hosted Login in a browser, SMS, and the
state after the next version change, when the second part of the fix switches on.

Still to record from stage, before production:

- [ ] Setup duration, which is the sign-in outage, with the account count and database
      size it was measured on, and N from the setup log.
- [ ] Length of the delay after account creation.
- [ ] Hosted Login in a browser, and an SMS code.
- [ ] Stage: running digests, role and login policy read before, sign-in journeys and
      operator Console after.
- [ ] Stage: result of `--check-accounts` after the upgrade.
