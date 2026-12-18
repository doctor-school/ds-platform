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

Below, **[source]** means read in the Zitadel source at `v4.22.1`; **[inferred]** means
concluded from it and not observed running.

## Why this upgrade

4.17.3 gives an event the start time of its transaction as its position. When two
transactions overlap and the first to start commits last, the users projection skips
its event: the account exists and is never listed (#4894). Upstream fixed this in two
parts, and **one upgrade switches on only the first**:

1. **The position is the clock time of the write** (setup step 81 [source]). It is
   active from the first start of 4.22.1. A push takes a shared lock first and the
   projector waits for running writers, so this alone closes the overlap of #4894
   [inferred].
2. **The projection resumes by sort key instead of position plus offset.** The
   repeatable step `projection_cursor_finalize` switches it on only when the recorded
   Zitadel version **changes** [source]. The first run of 4.22.1 just records its
   version, so this part starts with the next version bump. The step has no entry in
   `cmd/setup/steps.yaml` [source], so an environment variable does not force it
   [inferred].

The upgrade brings no lost account back. The projection is not rebuilt, and rows that
are missing stay missing.

## What must be true before

1. **`ds-bootstrap` holds `IAM_LOGIN_CLIENT`.** 4.22.1 always checks the `session.link`
   permission when a session is linked to an auth request, and by default only this
   role has it; `IAM_OWNER` does not [source]. Without it every storefront sign-in
   fails. Read the live role with `POST /admin/v1/members/_search`. Do not infer it
   from a past `provision.sh` run: its step 5 only warns when the user is not found.
2. **The login policy allows username and password** (`allowUsernamePassword: true`, on
   the instance and on any organization policy). 4.22.1 checks it on every password
   check, and a refusal looks like a wrong password in our API [source].
3. **A dump of the `zitadel` database exists and is readable**, taken with IdP writes
   stopped or with the data-loss window accepted. With it are kept the matching
   masterkey, database credentials, Login PAT, mounted configuration and the 4.17.3
   images. Record its checksum and capture time.
4. **A recovery destination is named**: a new empty instance of the same Postgres major
   with the required roles and enough space.
5. **The Login has its own cookie secret**, at least 32 characters
   (`openssl rand -base64 32`). On stage and dev it is `IDP_LOGIN_SESSION_COOKIE_SECRET`;
   production has no home for it yet. A shorter value breaks every hosted login while
   `/ui/v2/login/healthy` still answers 200; only `/ui/v2/login/ready` reports it
   [source]. With no value Login derives the key from its PAT and logs a warning.
6. **The release window covers a full sign-in outage** (next section).

Keep secrets and database bytes out of Git and public evidence.

## During the upgrade: sign-in is down

`start-from-init` runs all setup steps before the core serves a request [source], and
each environment runs one core container. So **all sign-in, registration and token
refresh are down for the whole setup**, not for a restart.

- The largest work is the owner backfill of `unique_constraints` with its index (steps
  78 and 79) and the new indexes on the users projection (76 and 80). It grows with the
  number of accounts. The rehearsal below supplies the measured time.
- Compose calls the core unhealthy after about three minutes (60 s start period, then
  12 checks 10 s apart), and Login waits for a healthy core. An `up` can therefore
  report a failure while setup still runs [inferred]. Read the core's log before acting
  on it, and do not stop a running setup.
- Right after the start, a sign-in by login name no longer triggers the users
  projection [source]. An account created a moment earlier can briefly read as a wrong
  password.

Then check discovery, a password sign-in of a retained account, a storefront sign-in
end to end, an e-mail and an SMS code, token refresh, the operator Console, and
`/ui/v2/login/ready`. Check too that the hosted `/ui/v2/login/register` still refuses
registration.

## After the upgrade: repair lost accounts before the next version bump

**Order: this upgrade → the repair → any later Zitadel version.** On each environment
that holds imported accounts, run the import with `--check-accounts` after this upgrade
and before the next bump
(`apps/api/src/old-platform-migration/people/README.md` → «Accounts the IdP made and
does not list»).

Why the order matters:

- Step 79 writes an owner onto each reserved username by joining the users projection.
  A lost account is not in that projection, so its username keeps no owner [source].
- On the first run deletes still release a username by its key. The **second** version
  that runs, or `ZITADEL_BACKFILLUNIQUECONSTRAINTOWNERS_FORCEFINALIZE=true`, makes
  deletes release by owner only [source].
- The repair deletes the lost user and creates it again with the same address. After
  that switch the delete would leave the address reserved, the create would answer 409,
  and the address would stay blocked [inferred].

Never set that variable before the repair is done. `--check-accounts` covers only the
accounts the import owns; an account lost from an ordinary registration needs its own
look-up by id and must be repaired before the next bump as well.

## Recovery: restore the dump

Setup migrates the database. Going back to the 4.17.3 image does **not** undo that, and
neither does an application rollback (`deploy-prod.yml` `mode=rollback`,
`pnpm deploy:prod --rollback`). A whole-cluster pgBackRest recovery would also rewind
the other databases of the cluster, so it is not an IdP-only rollback.

1. Stop IdP writers. Keep the upgraded database for diagnosis.
2. Restore the dump taken before the upgrade (`pg_dump --create`) into the **new empty**
   instance of the same Postgres major with `psql -v ON_ERROR_STOP=1`. Never restore
   over a shared cluster.
3. Point core **and** Login 4.17.3 at the restored database, with the matching
   masterkey, PAT and configuration. Never run the old core against the migrated
   database.
4. Check discovery, a retained account's password and session, e-mail and SMS codes,
   token issue and refresh, and the hosted Login before traffic returns.
5. Decide explicitly what happens to accounts and changes made after the dump.

This procedure was proven on 2026-09-10 on synthetic data: PostgreSQL 17, 4.15.0
upgraded to 4.17.3 and restored to 4.15.0, after which the old core authenticated the
retained accounts and the repository's `ZitadelIdpClient` passed its 12 checks
([PR #2169](https://github.com/doctor-school/ds-platform/pull/2169)). Two observations
from it still help:

- Right after the upgrade discovery answered while the first password attempt failed;
  the same credentials passed later. The cause was not confirmed. Retry before calling
  it a regression.
- `/healthy` answered 200 while the Login page showed `LOGIN ERROR`, because of a wrong
  request host. Look at the page itself.

## Rehearsal evidence for 4.22.1

<!-- REHEARSAL-EVIDENCE: the lead fills this section. Until then nothing below is proven. -->

**Pending.** Nothing has been run yet. To be recorded here:

- [ ] 4.17.3 → 4.22.1 → restored 4.17.3: date, Postgres version, account count, result.
- [ ] Setup duration, which is the sign-in outage, and the account count it was
      measured on.
- [ ] Checks after the upgrade and after the restore.
- [ ] Stage: running digests, role and login policy read before, sign-in journeys and
      operator Console after.
- [ ] Stage: result of `--check-accounts` after the upgrade.
