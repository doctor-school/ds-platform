# Zitadel 4.17.3 → 4.22.1: upgrade and recovery

Issue: [#4898](https://github.com/doctor-school/ds-platform/issues/4898).
**The merge of the production pin is the production upgrade**: with `AUTO_DEPLOY` on, a
green `main` ships itself. The owner's go covers the merge and its release
([#4898](https://github.com/doctor-school/ds-platform/issues/4898#issuecomment-7913683261)).
The lead handles a failure without asking again, except for the loss of accounts in
«Recovery».

Something is wrong now: «If the release fails», then «Recovery». Every step here runs
through Actions or a read that needs no box key.

**[observed]** means seen running: on production, on stage or in a rehearsal
([upgrade](https://github.com/doctor-school/ds-platform/issues/4898#issuecomment-7833540624),
[recovery](https://github.com/doctor-school/ds-platform/issues/4898#issuecomment-7906860955)).
**[source]** means read in code: Zitadel's at `v4.22.1`, or ours. **[inferred]** means
concluded and not seen running.

## Before the release

1. **`ds-bootstrap` holds `IAM_LOGIN_CLIENT`.** 4.22.1 always checks the `session.link`
   permission when a session is linked to an auth request, and by default only this role
   has it [source]. Without it every storefront sign-in fails with 403 [observed].
2. **The login policy allows username and password** (`allowUsernamePassword: true`, on the
   instance and on any organization policy). 4.22.1 checks it on every password check, and
   a refusal looks like a wrong password in our API [source].
3. **A recent `rehearse-restore` drill is green** (`infra/deploy/RECOVERY.md` §3). The way
   back is a point-in-time restore, so no dump is taken by hand.

Production has held 1 and 2 since 2026-12-21 [observed]. The converge checks both in every
release, but it now runs **after** the new core has started, so it cannot stop the upgrade.

Merge at a quiet hour with no live broadcast.

## What the release does, and what is down

pgBackRest backup → pull → boot check → edge config check → **phase `idp-core`: the core
alone starts 4.22.1, runs its setup, and the release waits until it is healthy** → phase
`idp`: the converge → our migrations → `docker compose up -d` (the app images and the
hosted Login) → verify → smoke → bake.

Every release takes this order (`DEPLOY_PLAN` in `tools/deploy/prod.mjs`); an unchanged,
healthy core makes `idp-core` a no-op. A redeploy skips `idp-core`, the converge and the
migrations.

Setup finishes before the core serves a request [source], and production runs one core
container. While it is not serving:

| What                                                                 | State                                                                                                             |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Containers of the storefronts, the admin app and the API             | keep running on the previous release [observed with a model of this compose file, Compose 2.29, 2.40, 5.8]        |
| Somebody signed in on that storefront                                | keeps working: the API reads the session from its own store (`apps/api/src/auth/session/session-auth.hook.ts:52`) |
| **A signed-out visitor who opens a storefront page**                 | **gets a gateway error on `id.doctor.school` instead of the page**, see below [source]                            |
| Admin app                                                            | pages open; changes marked `revalidate: "live"` answer 503 `IDP_REVALIDATION_UNAVAILABLE` [source]                |
| Sign-in, registration, e-mail and SMS codes, password reset, Console | down                                                                                                              |
| A call of `POST /v1/auth/refresh`                                    | **ends that session**, see below                                                                                  |

Stage needed 53 s for this start, on a database far larger than production's; no account was
lost [observed].

**Signed-out visitors.** Both storefronts send the page load of a signed-out visitor
through a silent check on `id.doctor.school`
(`packages/auth-flow/src/server/silent-check.ts`), and Caddy answers with a gateway error
while the core is down. Search crawlers, a guest checked in the last 10 minutes and a second
try within 60 s still get the page, so a storefront probe can stay green. The error page
does not reload itself; once the core is healthy, opening the address again works [source].

**Token refresh signs out.** When the IdP does not answer, the API deletes the session
(`apps/api/src/sign-in-host/storefront-oidc.idp.ts`). Only the browser tests call that
route, so nobody should be signed out by the upgrade [inferred].

The release stops after about three minutes of an unhealthy core. A core that keeps
crashing can take the full 600 s. Setup may still be running then [inferred].

## If the release fails

Read the failed phase first: `gh run view <run-id>`, then the output of the failed step:

```bash
gh workflow run prod-observe.yml --ref main -f verb=release-journal -f sha=<sha>
pnpm prod:read <run-id>
```

The core's own log is in Loki, `{container="ds-api-prod-zitadel-1"}`, from the start of the
release (`apps/docs/content/operations/prod-incident-response.md` → Loki). No read shows the
state of a container; these two logs stand in for it.

**The way forward is to release the same SHA again**, or a fixed `main`: the skill
`run-prod-deploy` §2, by hand, with the owner's go above as `owner_quote`. It also closes an
attempt that a dead release left open; `zitadel-restore.yml` `action=status` does not.

**Until a release with 4.22.1 is green, two things are forbidden:**

- **A redeploy of the live SHA** once 4.22.1 has started. That SHA still pins 4.17.3 and
  would start the old core on the migrated database [not tested]. This holds for a red
  health probe too.
- **`data-secret.yml` with `box=api`.** It recreates the whole stack from the compose file on
  the box, which pins 4.22.1 from the phase `ship` on.

| Failed phase                    | What runs                                                                   | What to do                                                                                                                                                                             |
| ------------------------------- | --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| before `idp-core`               | 4.17.3 and the previous app                                                 | Fix and release again. If that is not soon, redeploy the live SHA: it puts the 4.17.3 compose file back                                                                                |
| `idp-core`                      | the previous app; the core is not healthy, so the table above still applies | Core log: setup still runs → wait until the log shows the core serving, then release the same SHA (Compose refuses at once a core still marked unhealthy). The core fails → «Recovery» |
| `idp`, or `migrate` before swap | 4.22.1 and the previous app                                                 | Go forward: fix on `main` and release                                                                                                                                                  |
| after the swap, or a red bake   | 4.22.1; the automatic rollback puts the previous app back, **not** Zitadel  | Go forward. A rollback ships no compose file                                                                                                                                           |

A failure in `idp-core` or `idp` dispatches no rollback: nothing was swapped. After a failure
in `migrate` one is dispatched, and the box refuses it when the previous SHA still runs
[inferred].

## After the release

1. **The setup log**, in Loki from the start of the release:

   ```logql
   {container="ds-api-prod-zitadel-1"} |~ "initialization started|unique constraint owners backfill complete"
   ```

   Write both lines on #4898. The time of the first `initialization started` line with
   `version=v4.22.1` is the restore target of the recovery. In the second,
   `unmatched_by_type=map[usernames:N]` gives N, the number of accounts to repair («After
   the upgrade: repair lost accounts»); no `usernames` means none.

2. **Sign-in.** On both storefronts an account that existed before signs in with its
   password, and a wrong password is refused. An e-mail code and an SMS code arrive and work.
   A session survives a token refresh.
3. **Operators.** `https://id.doctor.school/ui/v2/login/ready` answers 200 (`/healthy` does so
   even when the configuration is broken [source]), the Console opens after a sign-in, and
   `/ui/v2/login/register` still refuses registration.
4. **From now on no SHA that pins 4.17.3 is released or redeployed**, a hotfix branch cut
   before the upgrade included.

## Recovery: the state before the upgrade, in a new database

Setup migrates the database `zitadel`. Neither the 4.17.3 image nor an application rollback
undoes that. So the state just before the first start of 4.22.1 goes into a **new database,
`zitadel_r<N>`, in the same cluster**, and one release points 4.17.3 at it. `ds_prod` and the
migrated `zitadel` are never written.

**Rehearsed on production on 2026-12-22 [observed]:** the restore into `zitadel_r1` took
2 min 11 s and passed all its checks
([run](https://github.com/doctor-school/ds-platform/actions/runs/50950533811)), the read of
step 2 worked ([run](https://github.com/doctor-school/ds-platform/actions/runs/50950951903)),
and the database was dropped
([run](https://github.com/doctor-school/ds-platform/actions/runs/50951274795)), so number 1 is
free. **Not rehearsed there:** no Zitadel was started on the restored database. That was
done only in the rehearsal outside production.

### 1. The target

The time of the first `initialization started` line with `version=v4.22.1` («After the
release», item 1), in UTC, as `2026-12-21T08:17:59.510Z`. The new core writes nothing before
it [observed]. A container start time is no substitute: a restart moves it.

### 2. What is lost, and the owner's decision

Lost is everything the IdP recorded after the target: new accounts, changed passwords,
e-mails and phones, confirmations, role grants and sessions. Accounts deleted or blocked since
then come back.

- **How many.** The read `idp-accounts-since` counts created and changed accounts
  (command: `infra/deploy/RECOVERY.md` §3.8).
- **Which new ones.** `pnpm prod:sql`:

  ```sql
  SELECT id, created_at, deactivated_at FROM agent_ro.users
   WHERE created_at >= '<target>' ORDER BY created_at
  ```

  `created_at` is the time of our row, not of the account, so the list can hold an older
  account whose row came later. The view has no `zitadel_sub`: compare the list with the
  count above.

- **One person:** `pnpm prod:case person-exists`, by that id, e-mail or phone.

`ds_prod` is not rewound, so the row, consents, registrations and points of a lost account
stay. The person cannot sign in and cannot register again with the same e-mail, because the
old row holds it (`apps/api/src/auth/auth.service.ts`) [source].

**The owner decides** whether to restore with this loss and what happens to these accounts.
Record the decision on #4898 before step 3. Its words are the `owner_quote` of step 3. The
IdP keeps recording until step 4, so read the counts again just before that merge.

**`api` keeps running, and its sweep then follows the restored IdP** [source:
`apps/api/src/auth/reconcile.service.ts`, `user-mirror.service.ts`]. The next full sweep after
step 4 (daily, from 03:00 Moscow time) does two things in `ds_prod`:

- **It closes the rows of lost accounts**: `users.deactivated_at` is set. This is undone when an
  active account with the same id exists again.
- **It overwrites changed contacts.** For an active account the e-mail, the phone and both
  verified flags become what the restored IdP holds. A phone confirmed after the target goes
  back to the old number or is cleared, and `ds_prod` no longer holds the new one. The new value
  then remains only in the migrated `zitadel`, and in the backups while they are kept.

How many accounts changed is known before the decision: `changed` of `idp-accounts-since`.
Which rows were overwritten is read **after** the first full sweep that follows step 4: the
query above with `updated_at >= '<time the release of step 4 started>'`. Every row the sync
writes gets a new `updated_at`, so none is missed; the list can also hold rows changed for
another reason. Do not take this list before step 4: confirming a phone does not move
`updated_at` (`apps/api/src/auth/phone/phone-mirror.ts`), so it would miss those people. Until
these contacts are repaired the migrated `zitadel` is not dropped.

The sweep writes only after its reads of the IdP succeed. While the core is down, or against a
database without our instance, they fail, so it cannot close everybody [the refusal by a
foreign instance is inferred].

### 3. Restore

`zitadel-restore.yml` with `action=restore`, the live SHA, `number=1` and the target; command,
refusals and a dead job: `infra/deploy/RECOVERY.md` §3.8. If a release died with its attempt
open, close that attempt first by releasing its SHA again. That starts 4.22.1 once more, and it
may fail again: this is expected, the failed release closes its attempt. The restore itself
leaves the site as it is.

### 4. One PR returns the pin and the name

It holds:

- `infra/deploy/compose/api-prod/compose.yml`: both images `v4.17.3` and
  `ZITADEL_DATABASE_POSTGRES_DATABASE: zitadel_r1`. Compare the name with the title of the
  restore run. Under a name that does not exist Zitadel creates an empty instance and reports
  itself ready [observed]; the converge then fails before the swap [inferred];
- `READ_CASE_PY` in `infra/deploy/bin/ds-deploy-entrypoint`: `zitadel_r1`, or `pnpm prod:case`
  reads the abandoned database;
- `infra/deploy/RECOVERY.md` §3.3: `zitadel_r1` in the list of databases and in the PASS rule;
- the lasting rule below, in place of the Zitadel rule in the skill `run-prod-deploy` and in
  `apps/docs/content/operations/prod-incident-response.md` §5.

`agent-ro-boundary.sql` already covers every `zitadel_r<N>`. The PR is merged and released like
any other. `idp-core` starts 4.17.3 on the restored database before the converge, so the
release works with the old core down.

**If this release fails, only go forward:** fix it on `main` and release. Never redeploy the
live SHA: it names the migrated database. A rollback leaves Zitadel as the box's compose file
has it. `data-secret.yml` with `box=api` waits until the release is green.

### 5. Check

The checks of «After the release», items 2 and 3, with an account from before the upgrade.
Right after a version change the first password attempt can fail; retry before calling it a
fault. Then carry out the owner's decision about the lost accounts and the changed contacts.

Keep the migrated `zitadel` until the cause is understood and the changed contacts are repaired. Dropping it destroys data and
needs the owner's word; `action=drop` removes only a `zitadel_r<N>`.

### The lasting rule: the pin AND the database name of a SHA

**After a recovery never release, redeploy or roll back to a SHA that pins 4.22.1 or names the
database `zitadel`**: every SHA before the PR of step 4, and any hotfix branch cut from one.
It holds for `deploy-prod.yml`, for break-glass and for a rebuilt box, until a new upgrade
replaces this recovery. Read both before acting:

```bash
git fetch origin
git show <sha>:infra/deploy/compose/api-prod/compose.yml | grep -E 'image: ghcr.io/zitadel|POSTGRES_DATABASE:'
```

Both images must say `v4.17.3` and the database `zitadel_r1`. No output or an error is a
refusal, not a pass.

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

## Background

### Why this upgrade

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

### A password sign-in right after account creation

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

### No cookie secret for the production Login

Without `ZITADEL_SESSION_COOKIE_SECRET` the Login derives its cookie key from its PAT,
which is already a root-provisioned 0400 file. `/ui/v2/login/ready` answers 200 and a
hosted sign-in works that way [observed]. The warning
`ZITADEL_SESSION_COOKIE_SECRET is not set` at its start is expected. Changing the PAT signs
people out of the hosted Login. Upstream calls this fallback deprecated and will remove it:
once a version requires the secret, it goes into its own root:root 0600 file under
`/etc/ds-platform`, loaded by `env_file` on `zitadel-login` only, never into the compose
`.env`, which every release rewrites without keeping it root-only. Stage and dev keep their
`IDP_LOGIN_SESSION_COOKIE_SECRET`.

### Where the version is pinned

Core and hosted Login always together, unmodified upstream
[4.22.1](https://github.com/zitadel/zitadel/releases/tag/v4.22.1); the digests are in the
description of [PR #4929](https://github.com/doctor-school/ds-platform/pull/4929).

- Dev stand: `infra/dev-stand/compose.core.yml`, `.env.example`. An `IDP_LOGIN_IMAGE` set on
  a stand overrides its Login pin.
- CI, core only: `.github/workflows/ci.yml`, `.github/workflows/public-feed-entry.yml`.
- Stage: `infra/deploy/compose/stg-infra/compose.yml`, running since 2026-12-18.
- Production: `infra/deploy/compose/api-prod/compose.yml`.

A pin in git is not a running container: the dev stand and stage change only when somebody
recreates `idp` and `idp-login` there.

### Stage has no way back

Its dump of 4.17.3 was deleted on 2026-12-21, after the checks. Before the next version
bump take a dump there first: stage has no pgBackRest archive to restore from.

### Not covered by a rehearsal

Zitadel on a database restored on production, codes by e-mail and SMS after the way back, and
the state after the next version change, when the second part of the fix switches on.
