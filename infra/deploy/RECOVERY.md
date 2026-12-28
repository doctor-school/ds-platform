# Recovery after host loss (#3662)

This runbook keeps the DS production configuration and the backup decryption keys
recoverable when ds-api-prod, ds-data-prod or both are lost. It covers four things:
what must survive (the manifest), how CI keeps the irreplaceable keys outside both
hosts in a bundle only the custodians can open (the recovery bundle), how the bundle is
proven to open the backups (the restore proof), and the full host-loss path.

**Who runs it.** Routine custody runs in CI with no person and no workstation:
Actions `recovery-custody.yml` over the prod read key, whose forced command allows only
fixed verbs (README → «SSH access model (#2984)»). The IdP database returns to a past
moment through Actions too (§3.8). People act in three places only: the
custodian ceremony (§2.1), each custodian's quarterly test decrypt (§2.2) and recovery
after host loss (§2.3, §4); the restore proof (§3) adds one digest comparison by a
custodian to an automated drill. The agent has no shell on prod; every on-host step of
the manual fallback (§3) and the host-loss path (§4) is run **by the owner** over the
`breakglass` key: ds-api-prod as `ssh breakglass@ds-api-prod`, ds-data-prod as
`ssh -J breakglass@ds-api-prod breakglass@192.168.0.10`. This runbook adds no key, no
sudo rule and no sshd change.

**Owner decision in force (2026-11-04).** Encrypted backups may be stored abroad on
the owner's risk. The binding condition is that the decryption keys are **never**
stored at the foreign provider, **never** in the same account as the ciphertext, and
**never** inside the bundle or bucket they unlock. Without the keys the ciphertext is
an unreadable block of files, not personal data.

**Nothing secret leaves custody.** No key value goes into chat, a GitHub Issue or PR,
Git, a CI log or a terminal transcript you share. Evidence is posted as fingerprints
(`sha256`), counts, labels and PASS/PARTIAL/FAIL, never values. This follows the OWASP
[Secrets Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html)
(backup and recovery of secrets, no secrets in logs) and the
[Cryptographic Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Cryptographic_Storage_Cheat_Sheet.html)
(keys stored apart from the data they protect). No new VM, Vault or HSM is introduced.

## 1. Manifest (2026-11-04)

### 1.1 Configuration and version metadata

| Item                                                                         | Where it lives                                                                                                                                                                                      | Secret?                        |
| ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| Live release SHA                                                             | GitHub Deployments (environment `production`) and the `release-*` tag / GitHub Release                                                                                                              | no                             |
| Image manifest of that SHA                                                   | the recorded `images-<sha>.json` (`tools/deploy/README.md`)                                                                                                                                         | no                             |
| Recorded data-prod image IDs + stanza identity                               | `/home/deploy/ds-platform-postgres-state.json` on ds-data-prod, key `images` (`tools/deploy/README.md`); lost with the box, so §3 records its `images` in the report                                | no                             |
| Infrastructure as code                                                       | `infra/deploy/terraform/` (Git); `terraform.tfstate` / `*.tfvars` are owner-local and carry the S3 keys — the BBM collection holds a copy under `Backups/bbm/2026-11-04T02-39-06Z/` (owner-private) | **yes** (tfstate)              |
| First-boot hardening                                                         | `infra/deploy/cloud-init/` (Git)                                                                                                                                                                    | no                             |
| Compose, Caddy, Centrifugo, Postgres and pgBackRest config                   | `infra/deploy/compose/` (Git), incl. `compose/data-prod/pgbackrest/pgbackrest.conf` (`repo1-cipher-type=aes-256-cbc`)                                                                               | no                             |
| Compose `.env` on ds-api-prod (`DEPLOY_SHA`, public `SMARTCAPTCHA_SITE_KEY`) | `~/ds-platform/infra/deploy/compose/api-prod/.env`; `DEPLOY_SHA` is rewritten by every release, the site key is public in the SmartCaptcha console                                                  | no                             |
| Runtime secrets                                                              | `/etc/ds-platform/{api,zitadel}.env` (+ tool-written `api-sign-in.env`, `internal.env`) on ds-api-prod; `/etc/ds-platform/data.env` on ds-data-prod; templates `infra/deploy/*.env.example`         | **yes** → recovery bundle (§2) |

### 1.2 Irreplaceable keys

These bind data that already exists. A new value does not restore access; the old
value must be in custody.

| Key                                | File (host)                 | What breaks without the old value                                                                                                                                                                                                                                                                                                                                                                                                   |
| ---------------------------------- | --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PGBACKREST_REPO1_CIPHER_PASS`     | `data.env` (ds-data-prod)   | The whole pgBackRest repository (every backup and every archived WAL segment, AES-256-CBC per `compose/data-prod/pgbackrest/pgbackrest.conf`) is unreadable: no restore, no PITR. The passphrase cannot be changed after `stanza-create` ([pgBackRest configuration](https://pgbackrest.org/configuration.html), `repo-cipher-pass`).                                                                                               |
| `PGBACKREST_REPO{2,3}_CIPHER_PASS` | `data.env` (ds-data-prod)   | The offsite repo (repo2 IDrive e2, repo3 Onidel; #3670) is unreadable, as above. Each repo has its own pass, generated on the box (`<generate>`, README → «Adding or rotating an offsite pgBackRest repo»): it never exists at that repo's provider or in its account, so its custody is this bundle alone, stored in repo1's bucket and in each offsite bucket (§2 «Automated custody»): a lost Timeweb leaves the offsite copies. |
| `ZITADEL_MASTERKEY`                | `zitadel.env` (ds-api-prod) | Zitadel cannot decrypt the secrets it stores encrypted at rest in its tables of the restored database, so the restored IdP instance does not start usable; rebuilding it means a new instance and every account's sign-in identity lost.                                                                                                                                                                                            |
| `SIGN_IN_RECORD_KEY`               | `api.env` (ds-api-prod)     | The AES-256-GCM records of the sign-in host (ADR-0015 §4) in the restored database cannot be decrypted.                                                                                                                                                                                                                                                                                                                             |
| `AUDIT_IDENTIFIER_PEPPER`          | `api.env` (ds-api-prod)     | New audit-ledger identifiers no longer match the HMACs already in the ledger for the same subject; audit continuity across the restore is broken («keep stable»). Lesson pages open at that moment stop: their progress is refused with `409 LEARNING_READER_CHANGED` and they say that another profile is signed in, though it is the same doctor, until the page is reloaded (024 EARS-10); stored progress is kept.              |

### 1.3 Replaceable credentials

Every other key in the three templates. Each has a reissue path; the bundle still
carries the current values so a restore does not have to reissue them.

| Key(s)                                                                                                                                                   | Reissue path                                                                                                                                                                                                                                                                                                                                                  | Side effect of reissue                                                                                                                |
| -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `ds` DB password: `POSTGRES_PASSWORD` (data.env) = the one in `DATABASE_URL` (api.env) = `ZITADEL_DATABASE_POSTGRES_{USER,ADMIN}_PASSWORD` (zitadel.env) | The restored cluster keeps the old role password, so after a restore either use the bundle value or `ALTER ROLE ds PASSWORD …` inside the cluster and write the same new value into all three files (README → «Apply order» step 6)                                                                                                                           | api and Zitadel restart                                                                                                               |
| `PGBACKREST_REPO1_S3_{BUCKET,ENDPOINT}` (data.env), uploads S3 keys                                                                                      | `terraform output -raw …` (README → «Apply order» step 6, DD-6; `infra/deploy/terraform/outputs.tf`); `PGBACKREST_REPO1_S3_REGION` is the fixed `ru-1`                                                                                                                                                                                                        | none for data; the bucket name must stay the one holding the repo                                                                     |
| `PGBACKREST_REPO1_S3_{KEY,KEY_SECRET}` (data.env)                                                                                                        | a new access key of the restricted S3 user `ds-data-prod-pgbackrest` (README → «Apply order» step 6, «The restricted pgBackRest S3 user»; swap: README → «Rotating the box's pgBackRest S3 key»). The `pgbackrest_s3_*_key` Terraform outputs are the account's main S3 key: they recreate that user or change the bucket configuration and never go on a box | the DB restarts for seconds; re-bundle (§2)                                                                                           |
| `PGBACKREST_REPO{2,3}_S3_{KEY,KEY_SECRET,ENDPOINT}` (data.env)                                                                                           | a new key of the offsite bucket, issued by the provider-side owner in that provider's account and piped into `pnpm prod:data-secret` (README → «Adding or rotating an offsite pgBackRest repo»)                                                                                                                                                               | the DB restarts for seconds; re-bundle (§2)                                                                                           |
| `IDP_SERVICE_TOKEN`                                                                                                                                      | a new PAT of the `ds-bootstrap` machine user (README → Zitadel init step)                                                                                                                                                                                                                                                                                     | none                                                                                                                                  |
| `IDP_CLIENT_ID` / `IDP_CLIENT_SECRET` / `IDP_PROJECT_ID`                                                                                                 | `idp/provision.sh` (README → init step)                                                                                                                                                                                                                                                                                                                       | in-flight OIDC logins restart                                                                                                         |
| `IDP_ACADEMY_CLIENT_KEY` / `IDP_DOCTOR_CLIENT_KEY` / `INTERNAL_API_TOKEN` (`api-sign-in.env`, `internal.env`)                                            | tool-written: the release's pre-swap IdP converge (`provision.sh` step 3.bis.2) re-mints them                                                                                                                                                                                                                                                                 | none beyond the release                                                                                                               |
| `LIFECYCLE_IMPACT_TOKEN_SECRET`                                                                                                                          | `openssl rand -hex 32`                                                                                                                                                                                                                                                                                                                                        | in-flight taxonomy preview tokens are invalid; operators re-confirm                                                                   |
| `CENTRIFUGO_API_KEY` + `CENTRIFUGO_HTTP_API_KEY`; `CENTRIFUGO_TOKEN_HMAC_SECRET` + `CENTRIFUGO_CLIENT_TOKEN_HMAC_SECRET_KEY`                             | `openssl rand -hex 32` each; each pair byte-equal                                                                                                                                                                                                                                                                                                             | rotating the HMAC is a **deliberate session invalidation** of every live realtime connection token; clients reconnect with new tokens |
| `IDP_SMTP_REAL_PASSWORD`                                                                                                                                 | a new app password in the mail provider's console (`smtp-activation.md`)                                                                                                                                                                                                                                                                                      | mail stops until both api and Zitadel (`provision.sh`) have it                                                                        |
| `SMSAERO_EMAIL` / `SMSAERO_API_KEY`                                                                                                                      | the SMS Aero console                                                                                                                                                                                                                                                                                                                                          | none                                                                                                                                  |
| `SMARTCAPTCHA_SERVER_KEY`                                                                                                                                | the SmartCaptcha console (server half; the site half goes in the compose `.env`)                                                                                                                                                                                                                                                                              | none                                                                                                                                  |
| `ACADEMY_LEADS_MATTERMOST_WEBHOOK_URL`                                                                                                                   | a new incoming webhook of the channel «DS Лиды» in Mattermost → Integrations                                                                                                                                                                                                                                                                                  | until it is back, new applications are marked «Команда не уведомлена»; delete the old webhook, it stays valid until then              |
| `SENTRY_DSN`                                                                                                                                             | the GlitchTip project UI (README → «GlitchTip error monitoring»)                                                                                                                                                                                                                                                                                              | none (optional; absent ⇒ no-op)                                                                                                       |

The remaining template entries (`REDIS_URL`, `IDP_ISSUER`, `IDP_REDIRECT_URI`,
origins, delivery modes, `CONGRESS_SIGNUP_*`, `SMSAERO_SIGN`, `CENTRIFUGO_URL`,
`BOT_PROTECTION_ENABLED`, `ZITADEL_DATABASE_POSTGRES_HOST`, …) are configuration,
not secrets; their values are in the templates or derive from the environment.

### 1.4 Gaps (2026-11-11)

- **Bus factor open.** Both custody keys are the owner's; recovery does not yet survive
  the owner's unavailability. It closes when a second custodian (another person,
  another location) is added (§2.1 «Adding a custodian»), tracked in #3953.
- **No separate physical location.** Both identities are reachable from the owner's
  home: key 2 lives on the owner's home file server, not in a separate place (§2.1
  «Current custody»). The second custodian (#3953) closes it.
- **Fresh-host DR drill not run.** §4 (recreate both boxes and restore) has never
  been exercised end to end; it, backup verification, alerts and a quarterly drill
  are #3671.
- **repo1 is one bucket at one provider.** repo1 lives in one Timeweb S3 bucket; the
  provider-level copies are the offsite repos (repo3 Onidel, on since 2026-11-30;
  repo2 IDrive e2, turned on under #4328), and the backup topology is ADR-0003 §2.4
  (data-layer design spec). The bucket itself is immutable for 8 days:
  versioning is `Enabled` and Object Lock is `COMPLIANCE` with a default retention of
  8 days, both irreversible (versioning can never be suspended, the lock can never be
  removed). Its lifecycle rules are `abort-incomplete-multipart` (7 days),
  `noncurrent-versions-2d` (noncurrent versions expire after 2 days, expired delete
  markers are removed) and `recovery-bundle-keep-90d` (prefix `recovery-bundle/`,
  expires after 90 days). A wipe or overwrite therefore leaves the previous versions
  readable for 8 days (§4.1). 8 days is 7 daily fulls plus one: a wipe empties the
  bucket listing, and BBM monitoring (group `s3-backups-ds`) raises
  `PgBackRestFullBackupStale`, `PgBackRestIncrementalBackupStale` or
  `S3BackupProbeFailed-ds` (`sidorovanthon/bbm`
  `infra/monitoring/grafana/provisioning/alerting/rules.yaml`) within about 1–2 hours,
  as read from the rules (not yet fired live). Objects written before the lock
  carry none (`VersionId null`); the backup set is fully protected once daily fulls
  have replaced them, about 7 days after the lock. Versions count toward the billed
  bucket size (about 1.3× the current set). Locked buckets need pgBackRest ≥ 2.55.1,
  version paging ≥ 2.59.2; both data-prod images pin pgBackRest 2.60.0 (#3992).
- **Offsite WAL comes through a spool, not the archive_command (#4298).**
  PostgreSQL's `archive_command` (`postgres/pgbackrest-archive.sh`) pushes each WAL
  segment to repo1 alone, under a config that knows no other repo, and only then
  copies it into one spool per offsite repo that is on
  (`/var/log/pgbackrest/offsite-spool/repoN` on the `pgbackrest_log` volume); the
  copy never fails archiving. The sidecar's `wal-offsite-push.sh` (cron, every
  minute) pushes each spool to its repo with a synchronous `archive-push` under that
  repo's own config and deletes a segment only once it landed. The reason: pgBackRest
  2.60's native multi-repo push stops pushing to every repo after one repo fails
  (pgbackrest/pgbackrest#2926; the fix, #2927, is unreleased and still keeps the
  healthy repo at most one batch ahead), so an offsite outage would have stalled
  repo1 and, at `archive-push-queue-max`, dropped WAL from every repo. Proven by
  `pgbackrest-offsite-proof.yml` (repo1 complete with the offsite repo down, the
  spool's overflow and drain, a PITR restore from the offsite repo alone, and a
  control that reproduces the stall). Offsite RPO, therefore: normally the pusher's
  minute plus the time to fill a segment (`archive_timeout = 300` closes one after
  5 minutes at most, which also bounds repo1's RPO); during an offsite outage, the
  length of the outage, its WAL waiting in the spool; past the spool cap
  (`DS_OFFSITE_SPOOL_MAX`, 512 segments = 8 GiB per repo) the oldest segments are
  dropped and named in `offsite-spool/repoN.gap`, and PITR on that repo then starts
  again only from its next backup (the 04:30 offsite incremental or full), which
  removes the marker. repo1 is never affected.
- **Offsite Object Lock is extended daily (#4281).** The offsite buckets
  (`bbm-ds-pgbackrest`: repo2 IDrive e2 `GOVERNANCE`, repo3 Onidel `COMPLIANCE`, 30
  days each) lock a version only once, at upload, while pgBackRest needs a backup's
  objects longer: time retention (`retention-full`, 35 days) keeps the oldest needed
  weekly full up to 35 + 7 days. An unlocked version is deletable by anyone holding
  the bucket key, which no provider lets us narrow. The sidecar's `lock-extend.py`
  (cron, 05:47 MSK, after the 04:30 offsite backup) therefore lists every version of
  each offsite repo that is on (the `pgbackrest-offsite.sh` rule: all four data.env
  names present) and keeps locked every current version and every noncurrent one
  younger than 44 days (35 + 7 + 2), whatever sits on top of it: a retain-until under
  25 days moves to now + 30 days in the bucket's own mode, never shorter. Older
  noncurrent versions lapse (pgBackRest's expire). A delete marker or a newer version
  over a version younger than 35 days is an anomaly (`young delete markers N` /
  `young overwrites N`, exit 1) — pgBackRest's expire never deletes that young, so
  find who wrote it. Exempt, though still kept locked: the keys pgBackRest rewrites
  in place (`backup.info`, `archive.info`, their `.copy`, a backup's
  `backup.manifest.copy`), the recovery bundle's `latest.json`, BBM's key-onboarding
  self-test objects at the bucket root (`onboard-selftest-*`, `policy-selftest-*`,
  written and deleted to prove a key's rights; a nested lookalike still counts,
  #4586), and pgBackRest's
  clean-up of a backup that never completed (a resumed or aborted backup's files,
  expire's removal of a set missing from `backup.info`): a file under
  `backup/<stanza>/<label>/` whose set had no completed `backup.manifest` (written
  only when a backup ends) before the marker or newer version covered it. A marker
  inside a completed set is an anomaly. 35 and 7 are pinned by a test to
  `pgbackrest.conf` and the crontab. A version without a `VersionId`, one locked in
  the other mode, a refused HEAD/PUT or an unreachable repo is a counted failure and
  exits 1. Each run prints one line per repo, `lock-extend: repo=N mode=… dry_run=…
success=0|1 versions=… extended=… failed=… young_delete_markers=…
young_overwrites=… min_remaining_days=…` (`na` where a repo failed before counting),
  plus any `PROBLEM` lines; cron runs it through `cron-log.sh`, which sends them to the
  container log only (`ds-data-prod-pgbackrest-1`, which Alloy ships to Loki; #4646),
  each repo's line flushed as that repo ends (#4568). That line is the job's freshness
  and health signal; alerting on it is #3671. Read it key-free in Loki on the
  monitoring box (prod-incident-response.md §4 «Loki»):
  `{container="ds-data-prod-pgbackrest-1"} |~ "^lock-extend: "`. A `--dry-run` count,
  which changes nothing, still takes a breakglass session on ds-data-prod:
  `docker exec ds-data-prod-pgbackrest-1 /usr/local/bin/lock-extend.py --dry-run`.

  The measure that it works: every object that must survive keeps at least 20 days
  of lock, i.e. the latest Loki summary line of each repo is dated by a last
  run within the day and shows `success=1 … failed=0 young_delete_markers=0
young_overwrites=0 min_remaining_days=` ≥ 20 (a run leaves ≥ 25; under 20 means it
  has not run for 5 days).

- **User uploads: one nightly offsite copy, one crypt custodian (#4263).**
  `ds-prod-uploads` lives in one Timeweb bucket without versioning or a lock; its
  offsite copy is BBM's nightly encrypted copy at IDrive e2 and Onidel, each locked
  30 days (§3.7). An upload made since the last nightly run is not in it yet, and the
  copy is readable only with the crypt password and salt, whose recovery copy is the
  owner's KeePass alone, verified against the host on 2026-12-08 (bus factor 1,
  #3953).
- **Restore proof runs on the source host.** The automated drill (§3) restores a
  throw-away copy on ds-data-prod itself; a restore onto a different host is the
  fresh-host drill above.
- **The copy needs egress for WAL replay.** A throw-away copy's `restore_command`
  (`pgbackrest archive-get`) reads the S3 repository, so under `--network none`
  recovery ends at the backup's consistency point (§3.2). This copy and the spec's
  rehearsal both run on Docker's default bridge; the rehearsal also refuses a copy
  that did not replay to the WAL switch of its `pgbackrest check` (#3648).

Owner-private evidence (named only, never copied here): `outputs/2026-11-04-local-backup/report.json`
and `outputs/2026-11-04-backup-implementation-plan/plan.json` (BBM workspace),
`Backups/bbm/2026-11-04T02-39-06Z`; BBMP-272
`plane.bbm.academy/bbm/projects/e550afb5-ec05-4973-8456-49a74379ba2f/issues/5bfd979a-c108-4e68-9081-77929989da9a`.

## 2. Recovery bundle

The bundle of a box is the set of its `/etc/ds-platform/*.env` files, encrypted with
[`age`](https://age-encryption.org) to every recipient in
`infra/deploy/recovery/custodians.txt`: at least **two custodians** in different
locations, each holding one offline identity. Either identity alone opens the bundle,
so recovery survives the unavailability of any one person (not yet: both current keys
are the owner's and reachable from the owner's home, §2.1 «Current custody»). It is deliberately **not**
encrypted to the `breakglass` SSH key: losing or rotating the access key must not lose
recovery, and one compromised key must not open both.

### Automated custody (CI)

Actions `recovery-custody.yml` uses the prod read key (`ds-read-entrypoint` on
ds-api-prod, the same key and forced command as `prod-observe.yml`) and runs two verbs
(spec `apps/docs/content/specs/tech/2026-10-16-release-pipeline-off-workstation-en.md`
§5 «Prod read verbs.»), both executed on the boxes by `infra/deploy/bin/ds-recovery`:

- **`recovery-bundle`, weekly.** Each prod box streams its own `/etc/ds-platform/*.env`
  from `tar` into `age`, encrypted to the custodians' **public** recipients. A member
  gate refuses a bundle without `api.env` and `zitadel.env` (ds-api-prod) or
  `data.env` (ds-data-prod). ds-data-prod stores each box's files in the pgBackRest
  bucket, apart from the pgBackRest repository, under:
  - `recovery-bundle/<box>/<stamp>.tar.age` — the ciphertext (`<box>` is `api-prod`
    or `data-prod`, `<stamp>` the UTC time `YYYYMMDDTHHMMSSZ`);
  - `recovery-bundle/<box>/<stamp>.manifest.json` — the manifest: `members`, the
    sha256 of the custodians file, `bundle.object` / `bundle.bytes` /
    `bundle.sha256` of the ciphertext, and keyed (HMAC) fingerprints of every key,
    never a value or a plain hash of one;
  - `recovery-bundle/<box>/latest.json` — a copy of the newest manifest, written only
    after its bundle object is stored at the manifest's size.

  The same three objects also go to each offsite repo's bucket the box has turned on
  (repo2 IDrive e2, repo3 Onidel, #3670), written with that repo's own S3 key, so a
  restore without Timeweb starts from an offsite copy (§3.6). The copy is the same
  age ciphertext: without a custodian's identity it opens nothing, so its storage
  at a foreign provider keeps the 2026-11-04 condition, which is about the
  plaintext. repo1's copy failing stops the verb; an offsite copy failing is named
  (`the upload to the repo<N> bucket failed`), the other copies are still made, and
  the verb fails.

- **`recovery-check`, daily.** Each box compares its live fingerprints, its member
  list and the custodians file with its latest manifest and answers `MATCH`,
  `MISMATCH <what>`, `STALE <n>d` (older than 8 days) or `MISSING`. Any answer but
  `MATCH` on both boxes fails the job.

Nothing automated can decrypt a bundle: no box, no CI job and no agent holds an
identity. The log carries status lines only; the repository is public and no artifact
is uploaded. Nothing on the boxes deletes old bundles, and the box's S3 key cannot
(README → «The restricted pgBackRest S3 user»): the bucket's lifecycle rule
`recovery-bundle-keep-90d` expires objects under `recovery-bundle/` after 90 days.

**A bucket failure.** A failed bucket call fails the verb with one fixed reason,
`ds-recovery: the upload to the bucket failed (<why>)` or
`ds-recovery: the bucket read failed (<why>)`, where `<why>` is either `HTTP <code>`,
the bucket's own answer, or `curl exit <n>`,
curl's own exit status when no answer came back (for example 6 = host name not
resolved, 7 = no connection, 28 = time-out, 35 or 60 = TLS; the full list:
<https://curl.se/docs/manpage.html#EXIT>). The reason carries only that number:
curl's own message may name the endpoint, so it is discarded.

**No recipient line.** While `custodians.txt` holds no recipient line at all (only
comments and blank lines), a scheduled run ends green without contacting the boxes and
leaves the notice «custodian ceremony pending (#3662)» in the log and the job summary;
a dispatched run reaches the boxes, which refuse with «#3662 custodian ceremony
pending», and fails. Once any recipient line is present, valid or not, every scheduled
run reaches the boxes, so a broken file after the ceremony (a typo, a plugin
recipient, a removed custodian leaving fewer than two) fails red there. The box gate's
rule: two distinct native recipients, nothing but comments besides them.

**After a change.** Any change to a file under `/etc/ds-platform/` on either box — a
rotation, a new key, a reissue from §1.3 — makes the next daily check report
`MISMATCH`. A `data-secret.yml` `action=apply` (either box) re-bundles and checks in
its own run, after a successful apply (#4554). After any other change — a reissue from
§1.3, a release that changes a file, or a red or cancelled (grey) bundle/check job of an apply run —
dispatch `recovery-bundle`, then `recovery-check`, in the same session:

```bash
gh workflow run recovery-custody.yml --ref main -f verb=recovery-bundle
gh workflow run recovery-custody.yml --ref main -f verb=recovery-check
```

### 2.1 The custodian ceremony (the only human step of CI custody)

Runs once, and again only when a custodian changes or an identity is lost or exposed.

**Current custody (interim).** The first ceremony ran with two identities both held by
the owner: key 1 in the owner's password manager, key 2 as a passphrase-encrypted
identity file on the owner's home file server, reachable only on the home network and
not always powered on. `custodians.txt` records them as
`# role: owner — key 1 (password manager)` and
`# role: owner — key 2 (offline media, separate location)`; the key 2 label is
corrected together with the next `custodians.txt` change (#3953), because any edit
changes the file's sha256 and so needs a release plus `recovery-bundle` and
`recovery-check`, which a label alone does not justify. The box gate counts
distinct recipients only, so this satisfies it; the bus factor stays open until a
second custodian is added (below, #3953).

1. Each of the two custodians generates an `age` identity on their own offline
   machine. The identity is passphrase-encrypted before it touches disk, and its
   recipient is derived from it through a pipe only:

   ```bash
   set -o pipefail
   age-keygen | age -p -o <identity>.age
   age -d <identity>.age | age-keygen -y    # prints the public recipient age1…
   ```

   The custodian keeps `<identity>.age` and its passphrase apart (for example the file
   offline and the passphrase in their password manager) and a sealed paper copy of
   the identity in another place. The identity never touches a box, a repository, the
   provider's account or a chat.

2. Each custodian hands over only the public recipient (`age1…`, native X25519; the
   boxes carry no age plugin, so plugin recipients are refused).
3. A PR adds both recipients to `custodians.txt`, each under a `# role: <role>` line.
   Roles are recorded, never names.
4. After the merge and the next release (the boxes read `custodians.txt` from their
   deployed tree), dispatch `recovery-bundle` and then `recovery-check` (above). Each
   custodian test-decrypts the first bundle (§2.2) before the paper copy is sealed.

**Adding a custodian** (another person, another location; closes the bus factor;
tracked in #3953). The
new custodian runs step 1 on their own offline machine and hands over the recipient
(step 2). A PR adds it to `custodians.txt` under its own `# role: <role>` line (and,
if the new custodian replaces an owner key, removes that key's two lines; at least
two distinct recipients remain). After the merge and the next release, dispatch
`recovery-bundle` and then `recovery-check`; the new custodian test-decrypts the new
bundle (§2.2) and posts the status line on #3953. Bundles stored before the change
stay encrypted to the old recipients only.

### 2.2 Quarterly test decrypt (each custodian)

Every quarter, and once after the ceremony, each custodian fetches the latest bundle
of both boxes (§2.3, steps 1–2) and lists its members (§2.3, step 3) without
extracting anything. The result is posted on #3671 as status words only:
`custodian <role>: api-prod members <n> OK, data-prod members <n> OK`. A custodian
whose identity no longer opens the bundle reports `FAIL`, and the ceremony is rerun
for that custodian.

The owner's two interim keys (§2.1) are tested one at a time, each in Git Bash under
the rules of §2.3 «Shell», on the bundle fetched in §2.3 steps 1–2:

```bash
set -o pipefail
# Key 1 (password manager): paste the AGE-SECRET-KEY-1… line as the identity on
# stdin, then Ctrl-Z, Enter; the identity never touches disk.
age -d -i - "$BOX.tar.age" | tar -tf -
# Key 2 (home file server, on the home network): age asks for the identity file's passphrase.
age -d -i custodian-2.age "$BOX.tar.age" | tar -tf -
```

`age -i` accepts a passphrase-encrypted identity file and prompts for its passphrase
(age ≥ 1.1, README «Passphrase-protected key files»,
<https://github.com/FiloSottile/age#passphrase-protected-key-files>); `-i -` reads the
identity from standard input. Both lists must equal the manifest's `members`.

### 2.3 Recovery time: fetch and decrypt a bundle

After host loss the bundles are still in the bucket: they live there, not on a box.
Run in Git Bash on the custodian's workstation (Windows: `winget install
FiloSottile.age`); plaintext never lands on disk and only passes through pipes.

**Shell.** Every binary pipe runs in Git Bash, never in PowerShell 5.1: its pipes
re-encode the stream as text and corrupt `tar` and `age` data. `age -d` with a
passphrase identity reads the console directly, so it needs a real console: use Git
Bash inside Windows Terminal, or, in Git Bash's default mintty window, first start
`winpty bash` and run every block inside that shell. Each block starts with
`set -o pipefail`, so a failing left side of a pipe fails the whole command instead of
feeding `age` empty input.

**Bucket access** does not come from the bundle (the bundle holds `data.env`, which
holds the box's S3 keys): read the bucket with the provider account's own S3 keys
(`terraform output -raw …` from the owner-local tfstate, §1.1, or the provider
console). The bucket name and endpoint are `PGBACKREST_REPO1_S3_BUCKET` /
`PGBACKREST_REPO1_S3_ENDPOINT` of `data.env.example` / the Terraform outputs; that value
is `host`, `host:port` or `https://host[:port]`, and `<endpoint>` below is its
`host[:port]` alone; `<region>` is `PGBACKREST_REPO1_S3_REGION` (`ru-1`).

**Without Timeweb** (#3670) the same steps read an offsite copy: the bucket is the
`#repoN: repoN-s3-bucket=` line of `compose/data-prod/pgbackrest/pgbackrest.conf`, the
region its `repoN-s3-region=`, the endpoint that provider's S3 host, and the access a
key of that provider account, which the provider-side owner issues (README → «Adding
or rotating an offsite pgBackRest repo»). The bundle's own offsite key is inside the
bundle, so it cannot be the key that fetches it. IDrive e2 (repo2) refuses RU source
addresses: fetch repo2's copy from a machine outside RU (§3.6 «repo2 (IDrive e2)
reaches only through the tunnel from an RU address»).

1. **Fetch the latest manifest of the box** (any S3 client; the AWS CLI shown, the keys
   in its environment, never on the command line):

   ```bash
   set -o pipefail
   BOX=data-prod   # or api-prod
   S3="aws s3 --endpoint-url https://<endpoint> --region <region>"   # repo1: ru-1
   $S3 cp "s3://<bucket>/recovery-bundle/$BOX/latest.json" "latest-$BOX.json"
   grep -E '"(object|bytes|sha256)"' "latest-$BOX.json"   # bundle.object and its size and hash
   sed -n '/"members": \[/,/\]/p' "latest-$BOX.json"     # members: the file names step 3 checks
   ```

2. **Fetch the bundle it names and verify it.** `bundle.object` is
   `recovery-bundle/<box>/<stamp>.tar.age`; its size and `sha256` must equal the
   manifest's `bundle.bytes` and `bundle.sha256` (the other `sha256` is the custodians
   file's):

   ```bash
   $S3 cp "s3://<bucket>/recovery-bundle/$BOX/<stamp>.tar.age" "$BOX.tar.age"
   wc -c < "$BOX.tar.age"; sha256sum "$BOX.tar.age"
   ```

   A mismatch: fetch the previous `<stamp>.manifest.json` / `<stamp>.tar.age` pair of
   that box and repeat.

3. **Decrypt offline and verify the member list** against the manifest's `members`
   printed in step 1 (names only, nothing is extracted):

   ```bash
   set -o pipefail
   age -d -i <identity>.age "$BOX.tar.age" | tar -tf -
   ```

   `api-prod` holds at least `api.env` and `zitadel.env` (and `api-sign-in.env`,
   `internal.env` once a release wrote them), `data-prod` holds `data.env`.

4. **Feed a file to the rebuilt box** (§4 step 2), straight from the pipe into a
   root-only file; the owner's `breakglass` session carries it:

   ```bash
   set -o pipefail
   age -d -i <identity>.age "$BOX.tar.age" | tar -xOf - data.env \
     | ssh -J breakglass@ds-api-prod breakglass@192.168.0.10 \
       'sudo install -d -m 700 /etc/ds-platform && sudo sh -c "umask 077; cat > /etc/ds-platform/data.env"'
   ```

   For ds-api-prod: `ssh breakglass@ds-api-prod` and each of its members in turn.

When done, delete the fetched ciphertext and manifests from the workstation; they open
nothing without an identity, and their kept copies are the buckets' (repo1's and each
offsite repo's, §2 «Automated custody»).

## 3. Restore proof (ds-data-prod)

Proves that the bundle's `PGBACKREST_REPO1_CIPHER_PASS` opens the live repository by
completing a real restore into a throw-away cluster. An S3 listing or an object
checksum is not a proof. The run stays on ds-data-prod, so restored personal data
stays in RF and never reaches a workstation.

**Primary path: the automated drill plus the bundle-equals-live comparison.** The two
steps together are the restore proof with the bundle's passphrase; neither alone is.

1. **Automated isolated restore drill.** Actions `prod-observe.yml`, verb
   `rehearse-restore`, with the live 40-hex SHA (§1.1):

   ```bash
   gh workflow run prod-observe.yml --ref main -f verb=rehearse-restore -f sha=<live SHA>
   pnpm prod:read <run-id>
   ```

   It runs the #3648 throw-away restore mechanism on ds-data-prod
   (`infra/deploy/bin/rehearse-migration.py`): a restore of the latest backup onto a
   throw-away copy on Docker's default bridge, so archived WAL is replayed (§3.2
   «Network of the copy»). The harness forces a WAL segment with `check` and asserts
   that this segment was restored from the archive; no migration is applied, and the
   harness tears the copy down. The evidence is the report's `state` (`succeeded`),
   `backup.label` and `backup.stopAt` (the backup point), `recoveredTo` (the observed
   last replayed transaction time, `pg_last_xact_replay_timestamp()`, expected after
   `backup.stopAt`) and `headroom`; the harness's assertion is the replay of the
   segment its `check` forced. The drill reads the passphrase from the
   **live** `/etc/ds-platform/data.env`, so on its own it proves the live passphrase,
   not the bundle's.

2. **Bundle equals live (a custodian, the owner over breakglass).** On the day of the
   drill, with the daily `recovery-check` at `MATCH`, a custodian fetches and verifies
   the latest data-prod bundle (§2.3 steps 1–3) and compares two digests, bundle side
   against live side: of the whole `data.env` and of its
   `PGBACKREST_REPO1_CIPHER_PASS` value. Run in Git Bash under the rules of §2.3
   «Shell»; the digests stay in shell variables and only the verdict is printed. The
   bundle is decrypted twice, so the custodian supplies the identity (or its
   passphrase) twice:

   ```bash
   set -o pipefail
   P='s/^PGBACKREST_REPO1_CIPHER_PASS=//p'
   B_ENV=$(age -d -i <identity>.age data-prod.tar.age | tar -xOf - data.env | sha256sum) || echo "bundle FAIL"
   B_PASS=$(age -d -i <identity>.age data-prod.tar.age | tar -xOf - data.env | sed -n "$P" | sha256sum) || echo "bundle FAIL"
   LIVE=$(ssh -J breakglass@ds-api-prod breakglass@192.168.0.10 \
     "sudo sha256sum /etc/ds-platform/data.env; sudo sed -n '$P' /etc/ds-platform/data.env | sha256sum") || echo "live FAIL"
   L_ENV=$(printf '%s\n' "$LIVE" | sed -n '1s/ .*//p'); L_PASS=$(printf '%s\n' "$LIVE" | sed -n '2s/ .*//p')
   [ "${B_ENV%% *}" = "$L_ENV" ] && echo "data.env EQUAL" || echo "data.env DIFFERENT"
   [ "${B_PASS%% *}" = "$L_PASS" ] && echo "passphrase EQUAL" || echo "passphrase DIFFERENT"
   unset B_ENV B_PASS LIVE L_ENV L_PASS
   ```

   Both lines must read `EQUAL`. `DIFFERENT` means the bundle is stale or the live
   file changed: dispatch `recovery-bundle` and `recovery-check` (§2) and repeat. The
   result is posted as `EQUAL` / `DIFFERENT` only, never a digest, in the §3.5 report.

**Manual fallback (owner over breakglass, a custodian beside)**, when the drill cannot
run or its result has to be reproduced by hand. It feeds the restore the passphrase
taken from the CI-built bundle itself, so it needs no equality step. It reuses the
throw-away restore mechanics of the release-pipeline spec
(`apps/docs/content/specs/tech/2026-10-16-release-pipeline-off-workstation-en.md`,
«Headroom check» and «Restore target.») and the README «Rollback» restore command.
It never joins the prod compose project, never publishes a port and never archives
into the prod stanza; the prod cluster is only asked for the WAL switch of `check`.
Use the latest data-prod bundle while the daily `recovery-check` reports `MATCH`, so
its `data.env` equals the live one.

### 3.1 Stage the bundle's data.env on tmpfs

A custodian fetches and verifies the latest data-prod bundle (§2.3 steps 1–3) and
decrypts it with their identity. The passphrase comes **from the bundle**, not from
`/etc/ds-platform/data.env`:

```bash
set -o pipefail
age -d -i <identity>.age data-prod.tar.age | tar -xOf - data.env \
  | ssh -J breakglass@ds-api-prod breakglass@192.168.0.10 \
    'sudo install -d -m 700 /run/ds-recovery && sudo sh -c "umask 077; cat > /run/ds-recovery/restore.env"'
```

### 3.2 Restore (breakglass session on ds-data-prod)

```bash
ENVF=/run/ds-recovery/restore.env
CONF=/home/deploy/ds-platform/infra/deploy/compose/data-prod/pgbackrest/pgbackrest.conf
SCRATCH=/var/lib/ds-platform/recovery-proof/ds-recovery-$(date -u +%Y%m%dT%H%M%SZ)
# The recorded image IDs: the postgres and pgbackrest entries under `images`
# (read by eye; jq is not assumed on the host).
sudo cat /home/deploy/ds-platform-postgres-state.json
PG_IMAGE='<postgres image id from images>'
BR_IMAGE='<pgbackrest image id from images>'
# Exact volume names of the fixed compose project `ds-data-prod`, matched by label.
vol() { sudo docker volume ls -q --filter label=com.docker.compose.project=ds-data-prod \
  --filter "label=com.docker.compose.volume=$1"; }
PGDATA_VOL=$(vol pgdata); PGSOCK_VOL=$(vol pgsocket)
[ "$PGDATA_VOL" = ds-data-prod_pgdata ] && [ "$PGSOCK_VOL" = ds-data-prod_pgsocket ] \
  || echo "STOP: volumes are not exactly ds-data-prod_pgdata / ds-data-prod_pgsocket"
# The pgbackrest image's own entrypoint ignores its command (it runs stanza-create,
# check and then `exec cron -f`, a second backup scheduler). No container in this
# procedure may run that default entrypoint: every one-shot run overrides it and is --rm.
BR="sudo docker run --rm --memory 768m --memory-swap 768m --oom-score-adj 1000 --env-file $ENVF -v $CONF:/etc/pgbackrest/pgbackrest.conf:ro --user postgres --entrypoint pgbackrest"

# 1. Backup point: label, type, WAL range, database size (read with the bundle pass).
#    Note the timeline (first 8 hex digits of the archive max) and count the
#    timeline history files: both are compared again after teardown (§3.4).
$BR "$BR_IMAGE" --stanza=ds --log-level-file=off info
$BR "$BR_IMAGE" --stanza=ds --log-level-file=off repo-ls --recurse --filter='\.history$' archive/ds

# 2. Headroom: go on only if free >= 1.5 x the database size + 2 GiB
#    and MemAvailable >= 1 GiB (spec «Headroom check»)
sudo install -d -m 700 /var/lib/ds-platform/recovery-proof
df -h --output=avail /var/lib/ds-platform/recovery-proof
grep MemAvailable /proc/meminfo

# 3. check: forces a WAL switch (pg_switch_wal) on the live cluster and waits until
#    that segment is archived. Record the segment name it prints as SEG: it is newer
#    than the backup, so the copy can only reach it by replaying WAL from the archive.
$BR -v "$PGDATA_VOL":/var/lib/postgresql/data:ro -v "$PGSOCK_VOL":/var/run/postgresql \
  "$BR_IMAGE" --stanza=ds --log-level-file=off check 2>&1 | tee /dev/stderr \
  | grep -o 'WAL segment [0-9A-F]\{24\} successfully archived'
SEG='<the 24-hex segment from the line above>'

# 4. Restore into the scratch directory (uid 999 = postgres in both images)
sudo install -d -o 999 -g 999 -m 700 "$SCRATCH/pgdata"
$BR -v "$SCRATCH/pgdata":/var/lib/postgresql/data "$BR_IMAGE" \
  --stanza=ds --log-level-file=off --type=default --archive-mode=off restore

# 5. Start the isolated copy: socket only, no published port, never archives.
#    hot_standby=off: with it on, PostgreSQL refuses to recover with a max_connections
#    below the primary's 100. No --rm: a copy that stops keeps its log (§3.4 removes it).
sudo docker run -d --name ds-recovery-pg \
  --memory 768m --memory-swap 768m --oom-score-adj 1000 \
  --env-file "$ENVF" -v "$CONF":/etc/pgbackrest/pgbackrest.conf:ro \
  -v "$SCRATCH/pgdata":/var/lib/postgresql/data \
  "$PG_IMAGE" postgres -c listen_addresses='' -c archive_mode=off \
  -c hot_standby=off -c shared_buffers=128MB -c max_connections=10
```

**Network of the copy.** The copy replays archived WAL through the `restore_command`
that `pgbackrest restore` wrote (`pgbackrest archive-get` from the S3 repository),
which needs egress. The copy therefore runs on Docker's default bridge, not the
compose network, with no published port and `listen_addresses=''`. With
`--network none`, `archive-get` cannot reach the
repository and the recovery stops at the backup's own consistency point; record
that as PARTIAL.

### 3.3 Checks

```bash
PSQL="sudo docker exec ds-recovery-pg psql -U ds -d ds_prod -At"
sudo docker logs ds-recovery-pg 2>&1 | grep -E 'archive recovery complete|selected new timeline|ready to accept connections'
# WAL replay from the archive (and so WAL decryption): SEG from step 3 restored,
# and the LSN where redo ended.
sudo docker logs ds-recovery-pg 2>&1 | grep -F "restored log file \"$SEG\" from archive"
sudo docker logs ds-recovery-pg 2>&1 | grep -E 'redo done at [0-9A-F]+/[0-9A-F]+'
$PSQL -c 'select pg_is_in_recovery()'   # f = recovered and promoted
$PSQL -c 'select version()'
$PSQL -c 'select count(*), max(created_at) from drizzle.__drizzle_migrations'
$PSQL -c "select datname from pg_database where datname in ('ds_prod', 'zitadel')"
$PSQL -c '\dt'   # pick three core tables, then: select count(*) from <table>;  (counts only)
# Optional structural check on a small set; it writes only into the throw-away copy.
sudo docker exec ds-recovery-pg pg_amcheck -U ds -d ds_prod --install-missing -t 'drizzle.*'
```

PASS needs: restore exit 0; the log line `restored log file "<SEG>" from archive` for
the segment step 3 forced, which proves that WAL newer than the backup end was fetched
from the archive, decrypted and replayed (the recovery-complete line and
`pg_is_in_recovery()` = `f` alone also appear when `archive-get` fails and recovery
stops at the backup's own end); the recovery-complete log line; `pg_is_in_recovery()`
= `f`; the migration journal readable; both databases present and the three counts
non-zero. FAIL, with the reason: `check` did not complete or printed no SEG, the
restore exited non-zero, the prod stanza's timeline or `.history` files changed or
could not be read after teardown (§3.4), or the teardown left anything behind.
Anything else short of PASS is PARTIAL with the reason.

### 3.4 Teardown (always, PASS or not)

```bash
sudo docker stop ds-recovery-pg; sudo docker rm ds-recovery-pg
sudo docker ps -a --filter 'name=^/?ds-recovery-'   # expect no rows
sudo rm -rf "$SCRATCH"
```

Then confirm the copy left the prod stanza untouched, with the same `$BR` before the
env file is removed: the timeline (first 8 hex digits of the archive max) equals the
one noted in step 1, and the count of `.history` files is unchanged. A new timeline or
history file means the copy archived into the prod stanza: report it as a FAIL of the
procedure and open an Issue before the next run.

```bash
$BR "$BR_IMAGE" --stanza=ds --log-level-file=off info
$BR "$BR_IMAGE" --stanza=ds --log-level-file=off repo-ls --recurse --filter='\.history$' archive/ds
sudo rm -f /run/ds-recovery/restore.env && sudo rmdir /run/ds-recovery
```

### 3.5 Report template (sanitised, posted to #3671)

```text
Restore proof — <YYYY-MM-DD HH:MM UTC> — ds-data-prod — manual fallback over breakglass
Passphrase source: data-prod recovery bundle <stamp> (custodian <role>); recovery-check MATCH on that day: <yes|no>
Backup point: label <…>, type <full|incr>, WAL range <start>–<stop>
Versions: pgBackRest <x.y>; PostgreSQL <x.y>
Images: postgres <sha256:first 12>, pgbackrest <sha256:first 12>; equal to state file `images`: <yes|no>
Headroom: free <GiB> vs needed <GiB>; MemAvailable <GiB>
WAL proof: check segment SEG <24 hex>; restored from archive <yes|no>; redo done at <LSN>
Checks: check <ok>; restore exit <0>; recovery complete <yes>; pg_is_in_recovery <f>;
  drizzle migrations <count> / <max created_at>; databases ds_prod + zitadel <yes>;
  counts <table>=<n>, <table>=<n>, <table>=<n>; pg_amcheck <ok|skipped>
Teardown: container gone, scratch removed, /run env removed: <yes>
Prod stanza after teardown: timeline <before>/<after> equal <yes>; .history files <before>/<after> equal <yes>
Limitations: <e.g. recovery to backup end only; fresh-host drill not run>
Verdict: PASS | PARTIAL (<reason>) | FAIL (<reason>)
```

The automated drill uses this template:

```text
Restore proof — <YYYY-MM-DD HH:MM UTC> — ds-data-prod — automated isolated restore (prod-observe.yml rehearse-restore)
Passphrase source: live data.env, proven equal to data-prod recovery bundle <stamp> (custodian <role>); recovery-check MATCH on that day: <yes|no>
Equality proof: sha256 of the whole data.env and of PGBACKREST_REPO1_CIPHER_PASS, bundle vs live: <EQUAL|DIFFERENT> / <EQUAL|DIFFERENT>
Backup point: label <backup.label>, stop <backup.stopAt>
WAL proof: the harness's forced check segment restored from the archive; recovered to <recoveredTo>
Checks: state <state>; headroom free <GiB> vs needed <GiB>
Teardown: by the harness (throw-away copy)
Limitations: <e.g. the copy ran on the source host; fresh-host drill not run>
Verdict: PASS | PARTIAL (<reason>) | FAIL (<reason>)
```

Add the Actions run URL under the report. A `DIFFERENT` equality line makes the
verdict FAIL whatever the drill reported.

No key value, row content or personal data goes into the report.

### 3.6 Restoring from an offsite repo alone (repo2 / repo3, #3670)

**Automated drill, while the box runs (#4413).** The §3 drill reads one offsite repo
alone with `repo=N`, key-free:

```bash
gh workflow run prod-observe.yml --ref main -f verb=rehearse-restore -f sha=<live SHA> -f repo=2   # or 3
pnpm prod:read <run-id>
```

The harness takes the repo-N-only config the live sidecar already derived
(`/etc/pgbackrest/offsite/repoN/pgbackrest.conf`, the one its offsite backups and WAL
pusher run under), reads repo N's latest backup, forces a WAL switch and waits until
the pusher has carried that segment to repo N, then restores and starts the throw-away
copy under that config with the repo-N names of the live `data.env` only, so repo1 is
never read. For repo2 every one-shot container and the copy join the tunnel's network
`ds-data-prod_repo2-tunnel`, as on the manual path below. The run fails with a fixed
reason, nothing started, when repo N is off (the sidecar holds no derived config) or,
for repo2, when the tunnel container is not running. The report names `repo`, the
backup label and `wal` (`from` the backup's first archived segment `to` the forced
one: the range replayed from repo N). A run whose restore fails reads `the restore failed`
with `restoreExit` the restore's exit code, pgBackRest's error code as listed in the
pgbackrest repo's `build/error.yaml` (49 `host-connect`, 55 `file-missing`, 41
`file-open`, 42 `file-read`, 39 `protocol`); a copy that does not
start reads `the copy did not start`. The §3.5 automated template gains one line:

```text
Repository: repo<N> alone; WAL replayed <wal.from>–<wal.to>
```

Offsite backups are bundled from each repo's first full after #4489 (small files
packed into objects of up to 20 MiB, so a restore makes hundreds of requests, not
~15k); an older unbundled backup still restores, but slowly — a repo3 drill against
one outran the 600 s restore bound. Every restore runs with `process-max=4` from
`pgbackrest.conf`'s `[global:restore]`, on the drill and on the hand path below.

Like the repo1 drill it proves the live passphrase, so the bundle-equals-live
comparison of §3 step 2 still makes it a restore proof; it compares
`PGBACKREST_REPO<N>_CIPHER_PASS` in place of repo1's. The manual path below stays for a
box that is gone.

**Start from that repo's bundle copy.** With Timeweb gone, repo1's bucket holds no
bundle a restorer can reach: a custodian fetches `recovery-bundle/data-prod/latest.json`
and its bundle from repo N's own bucket, with a key of that provider account (§2.3
«Without Timeweb»), and decrypts it as in §2.3 and §3.1. While the box still runs,
`recovery-check N` (a data verb) compares the live keys with repo N's copy.

The same procedure as §3.2–§3.4 under a config that knows repo N alone, so a repo
whose provider is gone (Timeweb included) is never read: the image's own
`pgbackrest-offsite.sh` derives it from the committed `pgbackrest.conf` and the
bundle's `data.env` (which carries repo N's key pair, endpoint and box-generated
cipher pass, §1.2), exactly as the live sidecar derives the config its offsite
backups and its WAL pusher run under (§1.4).

```bash
N=2   # or 3
OFF=/run/ds-recovery/offsite
sudo install -d -o 999 -g 999 -m 700 "$OFF"
sudo docker run --rm --env-file "$ENVF" -v "$CONF":/etc/pgbackrest/pgbackrest.conf:ro \
  -v "$OFF":/out --user postgres --entrypoint pgbackrest-offsite.sh "$BR_IMAGE" \
  /etc/pgbackrest/pgbackrest.conf /out /tmp/spool
NCONF=$OFF/repo$N/pgbackrest.conf
grep -q "^repo$N-type=" "$NCONF" && ! grep -q '^repo1-' "$NCONF" \
  || echo "STOP: $NCONF is not a repo$N-only config (data.env lacks its names?)"
# Every one-shot run of §3.2 reads that config instead of pgbackrest.conf:
BR="${BR/$CONF:/$NCONF:}"
$BR "$BR_IMAGE" --stanza=ds --log-level-file=off info
```

Then §3.2 steps 1, 2 and 4 with this `$BR`, and step 5 with
`-v "$NCONF":/etc/pgbackrest/pgbackrest.conf:ro` in place of `$CONF`: the copy's
`restore_command` (`archive-get`) then knows repo N only, so every WAL segment it
replays comes from repo N. Skip step 3 (`check`): under this config it waits for the
live box's pusher to carry the switched segment to repo N, and with the box gone
there is nothing to check; take SEG from the last segment `info` lists for repo N
instead. Report which repo was read. The same path, from a `backup --repo=N` to a
PITR restore through a repo-N-only config, runs in `pgbackrest-offsite-proof.yml`.

#### repo2 (IDrive e2) reaches only through the tunnel from an RU address

IDrive e2 refuses RU source addresses, and every connection ds-data-prod makes leaves
through the RU `twc_router` NAT. On the box, repo2 is reached through the compose
service `repo2-tunnel` (infra/deploy/README.md → «repo2 through the tunnel»). That
service carries IDrive's name, `s3.ap-southeast-2.idrivee2.com`, as its alias on the
compose network `ds-data-prod_repo2-tunnel`. A one-shot container on Docker's default
bridge resolves that name to IDrive's own address, and its packets are dropped. The
bundle's `PGBACKREST_REPO2_S3_ENDPOINT` is that exact name, so pgBackRest needs no
other change on either path below. TLS stays verified on both: the certificate is
IDrive's either way.

**On ds-data-prod, through the tunnel.** The tunnel must be running:

```bash
sudo docker inspect -f '{{.State.Running}}' ds-data-prod-repo2-tunnel-1   # true
# Every one-shot run of §3.2 (with the repo2-only $BR above) and step 5's copy join
# the tunnel's network, which holds only the tunnel and the pgbackrest sidecar (never
# postgres): Docker DNS there resolves IDrive's name to the tunnel.
BR="$BR --network ds-data-prod_repo2-tunnel"
$BR "$BR_IMAGE" --stanza=ds --log-level-file=off info
```

Then add `--network ds-data-prod_repo2-tunnel` to step 5's `docker run` too: the
copy's `archive-get` replays WAL from repo2 through the tunnel. The copy still
publishes no port and listens on no address (`listen_addresses=''`). `false` or no
such container means the tunnel is down. `docker compose logs repo2-tunnel` names the
cause (a refused key, an unreachable relay). Use the path below instead. Whether the
tunnel survives a dropped ssh session is proven key-free by `prod-observe.yml`
`verb=repo2-tunnel-drill` (infra/deploy/README.md → «repo2 through the tunnel»).

**A rebuilt box (§4)** has no tunnel key: the key never leaves the box, so it is not
in the bundle. The tunnel has its own compose profile, so §4 step 3's `create` and
`up -d`, which name no service, leave it out and raise postgres, redis and the sidecar
without the key. After step 4 of §4 the operator dispatches `data-secret.yml`
`action=tunnel-key`, and the relay's owner replaces the key line with the new public
key (the NAT address stays `data_prod_egress_ip` unless Terraform recreated the
router's floating IP). The next `data-up` (a release) or data-secret apply then starts
the tunnel, or, on the box, `data-up`'s own command, which names the service and so
activates its profile, and recreates the container so it mounts the current tree's
`repo2-tunnel` directory:

```bash
cd ~/ds-platform/infra/deploy/compose/data-prod
sudo docker compose -f compose.yml -f .postgres-artifacts.json up -d --no-build --pull never --no-deps --force-recreate repo2-tunnel
```

Until then, restore from repo1, from repo3, or from repo2 on the path below.

**From a machine outside RU, without the tunnel.** When ds-data-prod or the relay is
unavailable, repo2 is read directly from any machine whose egress IDrive accepts.
That machine needs Docker, the committed tree at the live SHA, and the bundle's
`data.env`, which a custodian feeds onto tmpfs there (§2.3 step 4 into
`/run/ds-recovery/restore.env` on that machine). The restored cluster holds personal
data in plaintext outside RF. §3's restore proof stays on ds-data-prod for that
reason, so this path is a disaster restore on the owner's word only, never a drill.

```bash
ENVF=/run/ds-recovery/restore.env
CONF=$PWD/infra/deploy/compose/data-prod/pgbackrest/pgbackrest.conf
# The same pinned images the box runs, built from the committed Dockerfiles.
sudo docker build -q -t ds-recovery-pgbackrest infra/deploy/compose/data-prod/pgbackrest
sudo docker build -q -t ds-recovery-postgres infra/deploy/compose/data-prod/postgres
BR_IMAGE=ds-recovery-pgbackrest PG_IMAGE=ds-recovery-postgres
# Reachability first: IDrive answers this machine (any HTTP status), or stop here.
curl -sS -o /dev/null -w '%{http_code}\n' https://s3.ap-southeast-2.idrivee2.com/
```

Then define `BR` as in §3.2, derive the repo2-only config with `N=2` as above, and run
§3.2 steps 1, 2 and 4 and step 5 on Docker's default bridge, with
`SCRATCH=/var/lib/ds-recovery/$(date -u +%Y%m%dT%H%M%SZ)`. The default bridge
resolves IDrive's name through public DNS, so pgBackRest and the copy's `archive-get`
connect to IDrive directly. Skip step 3, as above. This copy lets the data be read
while no RU box can reach repo2. The rebuilt box restores from repo2 itself (§4
step 3) once the relay holds its new key. Tear down by §3.4 on that machine, including
the tmpfs `restore.env`.

### 3.7 User uploads (`ds-prod-uploads`, #4263)

The api keeps every user upload in the Timeweb bucket `ds-prod-uploads`
(`twc_s3_bucket.uploads`, `infra/deploy/terraform/s3.tf`): program PDFs of events,
material covers and images, learning media and Telegram link previews. The database
holds only their object keys (`files.storage_key` of program PDFs and pictures, the materials' and
learning media's object references). The bucket is not in pgBackRest and not in the
recovery bundle; its versioning is off, so a deleted or overwritten object has no
previous version in it; the offsite copy below holds them.

**The offsite copy.** BBM's offsite engine (`sidorovanthon/bbm`
`infra/backup-offsite`, `bbm-offsite ds-uploads`) runs on the BBM host
`hermes-prod-tw`, never on a DS box. Nightly at 22:50 UTC it makes an incremental
`rclone copy` of `ds-prod-uploads` into an rclone crypt remote over
`bbm-ds-uploads/uploads2` at two targets: IDrive e2 SG2 (bucket `bbm-ds-uploads`,
`s3.ap-southeast-2.idrivee2.com`, Object Lock `GOVERNANCE`, 30 days) and Onidel
Sydney (bucket `bbm-ds-uploads` in the Object Storage service `bbm-sydney`,
`s3.ap-southeast-2.onidel.cloud`, Object Lock
`COMPLIANCE`, 30 days). The Onidel bucket also carries an explicit-Deny bucket
policy: no version deletion and no change of lifecycle, lock, versioning or the
policy itself, irreversible through S3. BBM's `lock-refresh.py` on the same host
extends the locks daily, superseded versions included. The older prefix
`bbm-ds-uploads/uploads` holds superseded ciphertext under a rotated crypt password
that the current one does not decrypt; it is not a restore source and lifecycle
removes it once its lock ends. The engine reads the bucket with the DS read-only
key `bbm-offsite-ds-uploads-read`
(README → «The read-only uploads S3 user for BBM's offsite copy»). On the 1st of
each month at 01:50 UTC its restore-test compares every object older than 26 hours
in each target separately with the source, byte for byte (`rclone check --download`).
A failed copy or restore-test alerts in BBM's Mattermost group `backup-offsite`,
label `service="ds-uploads"`; the alert and its fix belong to the BBM repo. An upload
made after the last nightly run is not in the copy yet.

Proof of 2026-12-08, after the crypt password rotation: the copy under `uploads2` was
made at both targets, and the restore-test from **each target alone** passed with
48 objects equal to the source (`rclone check --download`, 0 differences).

**Custody of the crypt password.** The crypt password and its salt (`CRYPT_PASSWORD`,
`CRYPT_PASSWORD2`) were generated on the BBM host, where the engine keeps them
(root, 0600). The recovery copy is the owner's KeePass entry
`rclone-crypt — BBM ds-uploads`: Password = `CRYPT_PASSWORD`, field `password2` =
`CRYPT_PASSWORD2`. The owner verified both values against the host file on
2026-12-08 (both match, compared on the host without displaying them). IDrive and
Onidel hold ciphertext only, so without both values
the copy cannot be read. They are not in the recovery bundle, DS never holds them,
and during a restore they are typed at the prompts, never written into a file, an
Issue or a command line; the bus factor
is 1, as for the bundle (#3953).

**Putting the files back.**

1. **Target bucket.** The existing `ds-prod-uploads` when it survived (an accidental
   delete or overwrite); on host or account loss a new bucket from Terraform
   (`twc_s3_bucket.uploads`, README → «Wave-1 apply order» step 1), whose
   `terraform output -raw uploads_bucket_full_name` / `uploads_s3_hostname` /
   `uploads_s3_access_key` / `uploads_s3_secret_key` are the new `S3_*` values.
2. **Copy with the keys unchanged.** Every object goes back under exactly the key it
   had: the database holds these keys and the api resolves an upload by them, so a
   changed prefix, a stripped directory or a renamed file is an upload the app can no
   longer find. `rclone copy` from the crypt remote keeps the keys. On any Linux box
   with rclone ≥ 1.61, with a read key for `bbm-ds-uploads` at one target (BBM issues
   it), the two crypt values from KeePass and the bucket's own key from step 1, all
   typed at the prompts and never on the command line:

   ```bash
   # Source: one target. IDrive below; Onidel: PROVIDER=Ceph and
   # ENDPOINT=https://s3.ap-southeast-2.onidel.cloud, everything else the same.
   export RCLONE_CONFIG_OFF_TYPE=s3 RCLONE_CONFIG_OFF_PROVIDER=IDrive
   export RCLONE_CONFIG_OFF_ENDPOINT=https://s3.ap-southeast-2.idrivee2.com
   read -rsp 'access key: ' RCLONE_CONFIG_OFF_ACCESS_KEY_ID; echo
   read -rsp 'secret key: ' RCLONE_CONFIG_OFF_SECRET_ACCESS_KEY; echo
   export RCLONE_CONFIG_OFF_ACCESS_KEY_ID RCLONE_CONFIG_OFF_SECRET_ACCESS_KEY RCLONE_CONFIG_OFF_FORCE_PATH_STYLE=true
   # The crypt remote over it.
   export RCLONE_CONFIG_UP_TYPE=crypt RCLONE_CONFIG_UP_REMOTE=off:bbm-ds-uploads/uploads2
   read -rsp 'CRYPT_PASSWORD: '  p; RCLONE_CONFIG_UP_PASSWORD=$(printf '%s\n' "$p" | rclone obscure -); echo
   read -rsp 'CRYPT_PASSWORD2: ' p; RCLONE_CONFIG_UP_PASSWORD2=$(printf '%s\n' "$p" | rclone obscure -); echo
   export RCLONE_CONFIG_UP_PASSWORD RCLONE_CONFIG_UP_PASSWORD2; unset p
   # Destination: the Timeweb bucket of step 1, with its own (write) key.
   export RCLONE_CONFIG_TW_TYPE=s3 RCLONE_CONFIG_TW_PROVIDER=Other RCLONE_CONFIG_TW_REGION=ru-1
   export RCLONE_CONFIG_TW_ENDPOINT=https://<uploads_s3_hostname>
   read -rsp 'tw access key: ' RCLONE_CONFIG_TW_ACCESS_KEY_ID; echo
   read -rsp 'tw secret key: ' RCLONE_CONFIG_TW_SECRET_ACCESS_KEY; echo
   export RCLONE_CONFIG_TW_ACCESS_KEY_ID RCLONE_CONFIG_TW_SECRET_ACCESS_KEY RCLONE_CONFIG_TW_FORCE_PATH_STYLE=true

   rclone size up:                                       # objects and bytes in the copy
   rclone copy up: tw:<bucket full name>
   rclone size tw:<bucket full name>                     # a new bucket: equal to the line above
   rclone check up: tw:<bucket full name> --download     # 0 differences
   ```

   The byte-level verification is the `rclone check --download` step (the crypt
   remote exposes no hash, so `copy` compares size and modification time only). An
   object it still lists as different is copied again by its key:
   `rclone copyto up:<key> tw:<bucket full name>/<key> --ignore-times`, then the check is re-run.

   Into the surviving `ds-prod-uploads`, uploads made after the copy's last run stay
   in the bucket, so its size is larger and `rclone check` takes `--one-way`
   (every object of the copy is in the bucket and equal; 0 differences).

   **If the copy itself was attacked** (objects replaced or delete-marked at a
   target), the versions underneath stay locked for at least 30 days: first remove
   the delete markers with that target account owner's key (BBM
   `infra/backup-offsite/README.md` §8.1 p.9), then copy as above. The other target
   is an independent copy.

3. **Point the api at it** when the bucket changed. On a rebuilt box `api.env` is
   filled at README → «Apply order» step 6 with the new `S3_ENDPOINT`,
   `S3_BUCKET_UPLOADS`, `S3_ACCESS_KEY` and `S3_SECRET_KEY`; `S3_REGION` and
   `S3_FORCE_PATH_STYLE` of the six-key set stay as they are for a new Timeweb
   bucket. On a live box the lines change through README → «Changing an api.env or
   compose .env line», with no break-glass key (#4541): `pnpm prod:api-secret <live sha>`
   encrypts the new `S3_*` lines and `data-secret.yml` with `box=api`,
   `action=apply` sets them in `api.env` and recreates the api stack at the live SHA,
   on the owner's word.
4. **Verify.** Open a published event that has a program PDF on the site (or read
   its public event card from the API) and fetch its `programPdfUrl`: HTTP 200 and a
   PDF. The api serves that URL from the bucket and the stored key, so this checks
   the bucket, the keys and the api's `S3_*` together. Then open one material with a
   cover and one lesson with media: their images and media load from the same
   bucket.

### 3.8 The IdP database at a past moment (#4932)

For a Zitadel upgrade that must be undone (`compose/api-prod/zitadel-upgrade.md`). Both
boxes are alive; no break-glass key, all through Actions. The way back is a new database
`zitadel_r<N>` in the same cluster: `zitadel` and `ds_prod` are never written.

It covers one case: the state before the first start of 4.22.1. The source is always
`zitadel`, and a copy that holds a setup step of 4.22.1 is refused. A later upgrade, or a
second attempt after a recovery (Zitadel then runs on `zitadel_r<N>`), needs its own change
of `restore-zitadel.py`.

1. **What would be lost**, no owner's word needed:

   ```sh
   gh workflow run prod-observe.yml --ref main -f verb=observe -f name=idp-accounts-since \
     -f params='{"since":"<target>"}'
   pnpm prod:read <run-id>
   ```

   `created` and `changed` count accounts, `<10` when few; `noneCreated` and
   `noneChanged` tell none from few. It always reads `zitadel`, not a restored database.

2. **Restore**, on the owner's word:

   ```sh
   gh workflow run zitadel-restore.yml --ref main -f action=restore -f sha=<live sha> \
     -f number=<N> -f target=<2026-12-21T08:17:59.510Z> -f owner_quote="<the owner's words>"
   ```

   Green means that the copy stopped at the target, held no setup step of a newer Zitadel
   and equals the new database. The reason of a refusal is in the log. No release starts
   while it runs. The job closes its own attempt.

   A refusal over an attempt or a step that is still open:
   - **a release that died before its end**, of this SHA or another one: release that SHA
     again, which finishes and closes its attempt. `action=status` does not close it;
   - **an unfinished secret change**: finish that one;
   - **a restore whose job died**: step 3, with the SHA that restore was started with;
   - **a step that still runs**: wait, then repeat.

3. **When the restore job died** or gave up after an hour, `action=status` with the same
   `sha` follows the restore and closes it. Until then the release of another SHA is
   refused. It closes nothing but a restore.

4. **Remove a database** that is not needed (a rehearsal's, an unfinished one), on the
   owner's word: `action=drop` with `sha`, `number` and `owner_quote`. Refused for a
   database the restore did not make, one with a connection and the one Zitadel uses.
   Its number is then free again.

Rehearsed on production on 2026-12-22 [observed]: a restore into `zitadel_r1` in 2 min 11 s
with every check true, the read of step 1, and the drop. No Zitadel was started on the
restored database.

A restore holds up to 1.5 times the cluster, three times `zitadel` and 2 GiB of disk; the
copy is capped at 768 MB of memory and is the first the kernel kills. A run killed in the
instant between creating the database and marking it leaves an empty `zitadel_r<N>` that
`drop` refuses: take another number.

## 4. Full host-loss path

Each step is an existing section; this list only orders them.

1. **Recreate the boxes.** Terraform in `infra/deploy/terraform/` with the
   owner-local tfstate/tfvars (§1.1), then README → «Apply order» up to step 5
   (cloud-init, SSH access model, Docker Hub login, the tree).
2. **Secrets.** «Apply order» step 6, each file filled **from the recovery bundle**
   by a custodian (§2.3: fetch, verify, decrypt into a pipe to the new box). The keys of §1.2 must be the old values; reissue only what §1.3 allows.
3. **Data before the first postgres boot** (ds-data-prod lost). Build the data images
   («Apply order» step 7), then restore into the empty `pgdata` volume **before**
   `postgres` first starts: a first boot on an empty volume runs `initdb` and creates
   a new cluster the stanza does not match. `sudo docker compose create` makes the
   labelled volumes without starting anything; then run the README «Rollback» restore
   `docker run` (it overrides the sidecar entrypoint and needs no running postgres;
   skip its `compose stop`), then `sudo docker compose up -d` and
   `pgbackrest --stanza=ds info`. Both compose commands leave the repo2 tunnel out (its
   own profile; the box has no tunnel key yet, §3.6 «A rebuilt box» brings it up after
   step 4). The release guard records a new
   `ds-platform-postgres-state.json` on its first successful run
   (`tools/deploy/README.md`).
4. **App.** The live SHA from §1.1 through `deploy-prod.yml` (README → «Release»),
   then README → «Verify-on-box». The `ds` role keeps its restored password (§1.3).
5. **Uploads** (after the data and the app). When `ds-prod-uploads` was lost with
   the account, §3.7: a new bucket, the objects from BBM's copy with their keys
   unchanged, the new `S3_*` values in `api.env`, one program PDF downloaded.
6. **Afterwards.** Dispatch `recovery-bundle`, then `recovery-check` (§2): a rebuilt
   box has a new fingerprint key, so its first check after the rebuild reports
   `MISMATCH fingerprint-key` until it has bundled once. Record the drill outcome
   on #3671.

### 4.1 Restore after the repository was tampered with

When the repository's current objects were deleted or overwritten, a plain
`pgbackrest info` fails with `cipher header invalid` or `backup.info cannot be
opened`. The locked previous versions (§1.4 «repo1 is one bucket at one provider») stay readable for 8 days:
read the repository as it was at a time before the attack. `--repo-target-time`
needs `--repo=1`; without it pgBackRest refuses with
`option 'repo-target-time' not valid without option 'repo'`.

1. **Pick the target time** with a margin after the last good operation (the last
   backup, expire or archive-push before the attack). A backup expired seconds before
   the target still shows as a `verify` warning.
2. **Read the repository at that time** (the one-shot `docker run` of README →
   «Rollback», with these options in place of `restore`):

   ```bash
   pgbackrest --stanza=ds --repo=1 --repo-target-time="YYYY-MM-DD HH:MM:SS+00" info
   pgbackrest --stanza=ds --repo=1 --repo-target-time="YYYY-MM-DD HH:MM:SS+00" verify
   ```

3. **Restore** with the same two options, as README → «Rollback» (postgres stopped,
   `--delta`), or into an empty volume as in §4 step 3:

   ```bash
   pgbackrest --stanza=ds --repo=1 --repo-target-time="YYYY-MM-DD HH:MM:SS+00" --delta restore
   ```

   `restore` writes both options into `restore_command`, so WAL replay reads the
   archive at the same point in time.

4. **Repair the repository's info files** before postgres serves writes: until then
   the current `backup.info` / `archive.info` are the damaged ones, so
   `pgbackrest check` fails and the `archive_command` keeps failing while WAL piles up
   in `pg_wal`. On the operator's workstation with the account main key, make the
   last version before the target time current again for each of
   `pgbackrest/backup/ds/backup.info`, `pgbackrest/backup/ds/backup.info.copy`,
   `pgbackrest/archive/ds/archive.info` and `pgbackrest/archive/ds/archive.info.copy`:

   ```bash
   S3='--endpoint-url https://s3.twcstorage.ru --region ru-1'
   aws s3api list-object-versions --bucket ds-prod-pgbackrest $S3 --prefix <key>
   aws s3api copy-object --bucket ds-prod-pgbackrest $S3 --key <key> \
     --copy-source "ds-prod-pgbackrest/<key>?versionId=<id>"
   ```

   This step was not exercised in the pilot, which read the repository with
   `--repo-target-time` only.

5. **Afterwards.** Start postgres, confirm the data, then check that the box's S3 key
   is still the restricted one (README → «Rotating the box's pgBackRest S3 key»; swap
   it when it may have leaked) and run `pgbackrest --stanza=ds check`.

The procedure was proven on a throw-away bucket: every current object deleted and
`backup.info` overwritten, then a restore brought the cluster up with its data.

Related: `infra/deploy/README.md` («Apply order», «Rollback»),
`infra/deploy/compose/data-prod/README.md` («Secrets»),
`infra/deploy/compose/data-prod/pgbackrest/pgbackrest.conf`.
