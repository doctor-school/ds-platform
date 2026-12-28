---
title: "Prod incident response runbook (read-only diagnosis, live-SHA redeploy)"
description: "Diagnosing a production incident without box access: the monitoring box as the read path, alert state, triage order, the Prometheus/Loki/netconsole/provider query catalogue, recovery verbs with their authorization, provider escalation, and the 2026-10-28 incident as the worked example."
lang: en
---

# Prod incident response runbook

How to diagnose and recover a production incident on ds-api-prod / ds-data-prod
when nobody holds an operator shell on those boxes. Diagnosis is read-only and
runs from the monitoring box; recovery runs through the release workflow
`deploy-prod.yml`. Release mechanics themselves live in the
[release pipeline spec](../specs/tech/2026-10-16-release-pipeline-off-workstation-en.md)
and the [`run-prod-deploy` skill](../skills/run-prod-deploy/SKILL.md).

## 1. Access model

- **No standing operator ssh to the prod boxes** (release pipeline spec §4).
  The CI key's forced-command entrypoint (`infra/deploy/bin/ds-deploy-entrypoint`)
  serves only the release-driver verbs `status` / `release` / `rollback` /
  `rollback-status` / `redeploy` (prod box), `upload-report` / `observe` (stage
  box) and the data-box hop verbs — no logs, no shell.
- **The prod read key** reaches only `ds-read-entrypoint` on ds-api-prod
  (release pipeline spec §5 «Prod read verbs.»). The lead dispatches
  `gh workflow run prod-observe.yml --ref main -f verb=schema` (Environment
  `production-read`, no owner word); the run uploads its answer only as CMS
  ciphertext and logs status lines only. `pnpm prod:read <run-id>` decrypts it
  on the workstation into `~/.ds-platform/prod-read/<run-id>.json`, and
  `pnpm prod:schema-drift <run-id>` prints the drift of prod's migrations and
  catalogue against the checked-out tree. One person's technical trail for a
  support case (a failed sign-in, an undelivered code, a missing account) is
  `pnpm prod:case <name>` (the email, phone or id on its prompt) — the `case` verb, identifiers masked
  box-side, the reference encrypted end to end, every read journaled on the box
  (release pipeline spec §5 «Prod read verbs.» `case`; ADR-0011 channel #12).
  A figure or a row from a decrypted answer never goes into a commit, Issue, PR
  or other public place. A free read-only `SELECT` over the `agent_ro` schema
  is `pnpm prod:sql` (§4 «Free read-only query»; release pipeline spec amendment
  A1; ADR-0011 A1); it is active on prod while the shipped tree carries the
  activation flag (§4 «Free read-only query», «Activation and rollback»).
- **Break-glass keys** (user `breakglass`) are held offline by the owner. A
  break-glass session is the owner's action, never the lead agent's.
- **The read path is the monitoring box `mon-prod-tw`** (operator ssh alias
  `mon-prod-tw`; its config SSOT is `infra/monitoring/` in the `sidorovanthon/bbm`
  repo). Alloy on both prod boxes ships metrics, container logs and the host
  journal to it, so every question below is answered there.

## 2. Detection

Alerts are **Grafana-managed** rules; Prometheus `rule_files` is empty, so read
alert state from Grafana, not Prometheus:

```bash
curl -s --netrc-file <netrc built from the deploy .env> http://localhost:3000/api/alertmanager/grafana/api/v2/alerts
```

(admin credentials are in the monitoring box's deploy `.env`; never print them
or pass them as `-u` on the command line, where shell history and the process
list keep them).

| Rule                                 | Severity | Probe / target                                                 | `for` |
| ------------------------------------ | -------- | -------------------------------------------------------------- | ----- |
| `ApplicationHealthProbeFailed`       | critical | `probe_scope=app_health`: `api…/v1/ready`, `id…/debug/healthz` | 2m    |
| `ProcessLivenessProbeFailed`         | critical | `api…/v1/health`                                               | 2m    |
| `ExternalHttpProbeFailed`            | warning  | `user_path`: `academy…/`, `id…/`                               | 2m    |
| `DSDataHealthProbeFailed` / `…Stale` | —        | data-prod health                                               | 5m    |
| cert-expiry rules                    | —        | TLS certificates                                               | —     |

They route by `tenant=ds` to receiver `ds` (email, Mattermost, Telegram).
Blackbox targets (tenant `ds`): `https://api.doctor.school/v1/health`,
`https://api.doctor.school/v1/ready`, `https://academy.doctor.school/`,
`https://id.doctor.school/`, `https://id.doctor.school/debug/healthz`.

## 3. Triage order

Answer these in order; each answer narrows the next query.

1. **Which probe is red, and since when?** `probe_success{tenant="ds"}` now, then
   a `query_range` (step 300) to find the outage start.
2. **Which box, which container?** `up{tenant="ds"}` for the node targets; a red
   `/v1/health` with a green node points at the api container, a red node at the
   box itself. Caddy's log tells a refusal (`connection refused` — nothing
   listening) from a timeout (upstream alive but stuck).
3. **Boot failure or runtime failure?** Find the last
   `successfully started` line of the api container. No such line after the
   latest boot ⇒ the boot failed; read the non-noise lines from the boot time.
4. **Did the host reboot, and who did it?** `node_boot_time_seconds` jumps on a
   reboot; the host journal says whether it was the provider
   (`qemu-guest-agent … guest-shutdown called, mode: powerdown`), unattended
   upgrades, or a kernel panic (netconsole).

## 4. Query catalogue

### Prometheus

Run inside container `monitoring-deploy-prometheus-1`:
`docker exec monitoring-deploy-prometheus-1 wget -qO- 'http://localhost:9090/api/v1/query?query=<expr>'`
(`/api/v1/query_range?query=…&start=…&end=…&step=300` for history).

| Expression                                                                      | Answers                                |
| ------------------------------------------------------------------------------- | -------------------------------------- |
| `probe_success{tenant="ds"}`                                                    | which public probe is red now          |
| `probe_success{tenant="ds"}` via `query_range`, step 300                        | when the outage started                |
| `up{tenant="ds"}` (job `integrations/unix`, `instance="api-prod"\|"data-prod"`) | is the box's agent reporting at all    |
| `node_boot_time_seconds{instance="api-prod"}` (and `data-prod`)                 | did the box reboot, and when           |
| `node_load5`, `node_memory_MemAvailable_bytes`                                  | load / memory pressure                 |
| `node_filesystem_avail_bytes{mountpoint="/"}`                                   | disk full                              |
| `rate(node_cpu_seconds_total{mode="steal"}[5m])`                                | a noisy neighbour on the provider host |

### Loki

On `mon-prod-tw` (host network, no tenant header):

```bash
curl -sG localhost:3100/loki/api/v1/query_range \
  --data-urlencode 'query=<logql>' \
  --data-urlencode start=<ns> --data-urlencode end=<ns> \
  --data-urlencode limit=200 --data-urlencode direction=forward
```

Timestamps are in nanoseconds. Both api refusal lines (`evt=api.refusal`) and the Caddy access log carry the client network masked to `/24` (IPv6 `/48`), never the full IP; the same `ip24` is on every `auth.*` row of `audit_ledger`, so a refused request in Loki and its ledger row join on it. Labels: `host` (`api-prod` / `data-prod`),
`container` (`ds-api-prod-api-1`, `ds-api-prod-caddy-1`, `ds-api-prod-zitadel-1`,
`ds-data-prod-postgres-1`, `ds-data-prod-redis-1`, `ds-data-prod-pgbackrest-1`),
`unit` (systemd units; host journal lines carry `container=""`).

Every prod log line reaches Loki: a process on a prod box logs to its container's stdout/stderr or to the journal, never only to a file — a file-only log is a bug. The `prod-file-logs` guard test (`tools/lint/guard-tests/prod-file-logs.spec.ts`) fails on a prod crontab or box script that redirects output to a file under `/var/log`; its two named exceptions are the offsite WAL spool (data the pusher reads back, not a log) and `/var/log/cloud-init-output.log` (first boot, before Docker and Alloy exist). The pgbackrest sidecar's cron jobs run through `cron-log.sh`, which writes each job's stdout and stderr to the container's own, every line prefixed with the job name (`pgbackrest-backup:`, `offsite-push:`, `lock-extend:`). pgBackRest also keeps its own file log in the `pgbackrest_log` volume as a second copy, except for the async archive-push process, which pgBackRest starts with no console: its `ds-archive-push-async.log` is file-only. A failed async push still reaches Loki, because the next `archive_command` run reports the async error in the postgres container log.

| LogQL                                                                                                                                                  | Answers                                                                                              |
| ------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| `{container="ds-api-prod-api-1"} \|~ "successfully started"`                                                                                           | the last good api boot                                                                               |
| `{container="ds-api-prod-api-1"} !~ "InstanceLoader\|RoutesResolver\|RouterExplorer"` from the boot time                                               | the boot error, without Nest's route-registration noise                                              |
| `{container="ds-api-prod-caddy-1"} \|~ "dial\|502"`                                                                                                    | upstream refused vs timed out                                                                        |
| `sum by (status, reason) (count_over_time({container="ds-api-prod-api-1"} \|= "api.refusal" \| json [1h]))`                                            | API refusals (401/403/429) by status and reason — a spike of one reason                              |
| `{container="ds-api-prod-api-1"} \|= "api.refusal" \| json \| ip24="<a.b.c.0/24>"`                                                                     | every refusal one network got (route template, reason, `requestId`)                                  |
| `{container="ds-api-prod-api-1"} \|= "evt=auth.code_send_failed"`                                                                                      | a one-time code Zitadel or a store kept from going out: `flow`, `step`, `class`                      |
| `sum by (vhost, status) (count_over_time({container="ds-api-prod-caddy-1"} \|= "http.log.access" \| json vhost="request.host", status="status" [5m]))` | Caddy access by vhost and status (client IP masked to /24, no headers, no query)                     |
| `{container="ds-data-prod-postgres-1"}`                                                                                                                | database start, recovery, connection errors                                                          |
| `{container="ds-data-prod-pgbackrest-1"} \|~ "^pgbackrest-backup: "`                                                                                   | the scheduled backups (repo1 full/incr, offsite full/incr): start, pgBackRest's progress and result  |
| `{container="ds-data-prod-pgbackrest-1"} \|~ "^offsite-push: "`                                                                                        | the offsite WAL pusher: one line per repo per minute it pushed or failed, nothing when idle          |
| `{container="ds-data-prod-pgbackrest-1"} \|~ "^lock-extend: "`                                                                                         | the daily Object Lock extension: one `lock-extend: repo=N …` summary per repo and any `PROBLEM` line |
| `{container="ds-data-prod-postgres-1"} \|~ "archive-push\|archive_command"`                                                                            | WAL archiving errors, the async archive-push's failures included                                     |
| `{host=~"api-prod\|data-prod", container=""} \|~ "(?i)guest-shutdown\|power key\|unattended\|Powering off\|Rebooting"`                                 | who shut the VM down (provider powerdown, upgrade reboot, power key)                                 |

### netconsole

Container `monitoring-deploy-netconsole-rx-1` on `mon-prod-tw` receives the prod
kernels' console: `docker logs --since <ts> --until <ts> monitoring-deploy-netconsole-rx-1`
shows kernel panics and OOM kills that never reach the journal.

### Support case

One person's masked technical trail for one support case (release pipeline spec
§5 «Prod read verbs.» `case`; ADR-0011 channel #12). The reference is the email,
the E.164 phone or the user id the person or support sent:

```sh
pnpm prod:case person-auth-trail   # prompts for the reference
```

`pnpm prod:case <name>` reads the reference from its prompt or stdin, never
argv (it stays out of the shell history), lower-cases and checks it, encrypts
`{"ref"}` to `infra/deploy/keys/prod-case-box.pem`, dispatches
`prod-observe.yml -f verb=case`, waits for the run that dispatch answers and
prints the decrypted answer (`pnpm prod:read <run-id>` prints it again later). The reference never
appears in a workflow input, log or artifact; ds-api-prod and ds-data-prod each
check it again and mask every identifier in the entry's SQL.

| Entry                  | Answers                                                                                     |
| ---------------------- | ------------------------------------------------------------------------------------------- |
| `person-exists`        | whether the person has an account, since when, email verified — a typo vs a missing import  |
| `person-auth-trail`    | the `auth.*` audit rows of the last 30 days, including pre-identity sign-in and code events |
| `person-idp-state`     | the Zitadel user state: verified, password set, locked, last successful login, MFA          |
| `person-code-delivery` | code sends and code refusals of the last 30 days (not inbox delivery — #4337)               |

A reference that matches nobody answers `found: false` (exit 0). Exit 2 is a
refused reference or entry name, exit 3 a missing case key.

- **Bootstrap, once per key.** The release that installs `case` generates the
  key pair on ds-api-prod (`/etc/ds-platform/prod-case/`, never leaves the box).
  Then `gh workflow run prod-observe.yml --ref main -f verb=case-recipient`;
  that run's job log prints the certificate (it uploads no artifact, so
  `pnpm prod:read` has nothing to read), and the lead commits it as
  `infra/deploy/keys/prod-case-box.pem`. Until that file is in the tree
  `pnpm prod:case` refuses with that instruction.
- **Accounting.** Every case read writes one root-owned journal line on
  ds-api-prod (`run`, `entry`, `identifier_hash` or `ref_hash`, `rows`, `exit`;
  never the reference), shipped to Loki as
  `run=<id> entry=<name> identifier_hash=… rows=<n> exit=<rc>`. The journal tag
  `ds-read-case` is not a Loki label and not in the line text, so the query
  matches the line itself:
  `{host="api-prod", source="journald"} |~ "^run=[0-9]+ entry="`.
- **Real persons.** Prod registration is behind Yandex SmartCaptcha, so no
  synthetic prod account exists: `case` was verified on 2026-12-03 on real
  accounts picked by internal id through `prod:sql` (#4342). Real persons are read on the owner's decision of 2026-12-03 (chat): «Окей,
  уведомление сделаем, пусть тебя это не останавливает». The operator's RKN
  cross-border notification follows on #4336 and gates no read.

### Free read-only query

One `SELECT` of the lead's over the views of the schema `agent_ro` of `ds_prod`
(release pipeline spec amendment A1; ADR-0011 A1 channel #12), run on
ds-data-prod as the role `agent_ro`. The views carry internal ids, enums,
timestamps, numbers, masked networks, text shapes and CHECK-restricted text
vocabularies only (`packages/db/src/agent-ro/manifest.ts`); a person is reached
by internal user id, which `pnpm prod:case person-exists` resolves from an
email or a phone.

- **Coverage.** Every table of `public` has a view of the same name in
  `agent_ro`, carrying every column the boundary allows, or is named with its
  reason in `AGENT_RO_EXCLUDED_TABLES` (the api e2e fails a table with neither).
  A new table joins `agent_ro` in the PR that creates it. A refusal `42501` on a
  table, or a column the question needs that the boundary allows but no view
  carries, is a bug to fix by a PR to the views and the manifest — never a
  missing access to report.
- **Derived views.** Every migrate drops the views and re-creates them after the
  pending migrations from `packages/db/src/agent-ro/views.sql`; during a
  release's migrate step a query may meet `42P01` for a few seconds — retry.

```sh
pnpm prod:sql query.sql            # or: the query on its prompt / stdin, ended by EOF
```

`pnpm prod:sql [<file>]` reads the query from the file, the prompt or stdin,
never argv, encrypts `{"query"}` to `infra/deploy/keys/prod-case-box.pem` (the
case certificate), dispatches `prod-observe.yml -f verb=sql`, waits for that
run and prints the decrypted answer — a header, the `name:type` column line and
one tab-separated line per row (`pnpm prod:read <run-id>` prints it again). The
answer holds at most 1000 rows and 1 MiB of rows; a cut answer says
`TRUNCATED`. The statement runs read-only with a 10 s statement timeout, inside
a 20 s wall clock.

Exit 2 is an input refusal with one fixed reason: an email-, phone- or
code-shaped literal in the query (`'+7…'`, `'123456'`; checked on both boxes
before any connection — resolve a contact with `case` instead) or a query over
4 KiB. A database-side outcome is printed from the decrypted answer only, never
in the job log, and `pnpm prod:sql` exits 1 on it: `refused — the database
refused the query (SQLSTATE <code>)` — `42501` a relation outside `agent_ro` or a row lock,
`42601` a syntax error, a second statement or a psql meta-command (there is no
psql on this path), `0A000` a data-modifying CTE, `25006` / `25001` a write in
the read-only transaction; `timed-out — the read timed out` (the statement
timeout or the wall clock); `failed — the read failed (SQLSTATE <code>)`. The
server's message is never returned (it may echo a value): fix the query from the
SQLSTATE. Exit 3 `the agent_ro read is not active on this box` means
ds-data-prod has no activation marker `/etc/ds-platform/agent-ro-active`: the
released tree carries no `infra/deploy/compose/data-prod/pg-boundary/agent-ro-active`,
or the release that ships it has not converged the box yet (A1 «Activation
order»).

- **Accounting.** Every read that passed the shape checks writes one root-owned
  journal line on ds-api-prod under the tag `ds-read-sql`:
  `run=<id> rows=<n> truncated=<bool> outcome=<answered|refused|timed-out|failed> exit=<rc> query="<the query, JSON-quoted>"`,
  shipped to Loki; Postgres names the connection `agent_ro:<run-id>`
  (`application_name`). Query:
  `{host="api-prod", source="journald"} |~ "^run=[0-9]+ rows="`.
- **Activation and rollback.** Both are one tree change shipped by a release:
  the committed flag `infra/deploy/compose/data-prod/pg-boundary/agent-ro-active`
  makes every data-box converge install the marker and set `agent_ro` `LOGIN`;
  deleting the flag makes the next release's converge remove the marker and set
  `NOLOGIN`, after which `sql` refuses with exit 3 (A1 «Rollback»). The converge
  log names the marker state (`agent_ro marker installed|removed|kept|absent`).
  `data-up` only reads the marker. Activated by the owner's decision of
  2026-12-03 (#4402); the operator's RKN notice follows on #4336. The dev stand
  runs the data verb `read-sql` against its own database.

### Provider log

The Timeweb API keeps a per-server action log:

```bash
curl -s -H "Authorization: Bearer $TWC_TOKEN" \
  "https://api.timeweb.cloud/api/v1/servers/<id>/logs?limit=15&order=desc"
```

`TWC_TOKEN` comes from `infra/deploy/.env` (never print it); `<id>` is the server
id from terraform state. A provider-side action shows `user_id: null`
(2026-09-20). Not every provider action is logged: the 2026-10-28 powerdown was
absent from this log — the guest journal (`qemu-guest-agent`) is then the only
evidence.

## 5. Recovery verbs and their authorization

In order of preference:

1. **Redeploy of the live SHA** — recreates every api-compose container at the
   SHA production already runs, with the box's current env: no build, no
   migration, no release cut. The live SHA is the latest `production`
   Deployment record:

   ```bash
   gh api "repos/{owner}/{repo}/deployments?environment=production&per_page=1" --jq '.[0].sha'
   gh workflow run deploy-prod.yml --ref main -f mode=redeploy -f sha=<live sha> -f owner_quote="redeploy разрешаю (standing authorization 2026-10-28) — incident: <probe> red since <UTC>"
   ```

   **Authorization:** the owner's standing authorization (chat 2026-10-28:
   «redeploy разрешаю», Issue #3428) covers a redeploy of the live SHA when a
   prod health probe is red — no fresh owner word is needed. `owner_quote` is
   still required and takes exactly the text above, with only `<probe>` and
   `<UTC>` filled in; the owner is told afterwards with the cause. A redeploy for any other reason (an
   env change on the box) still needs the owner's word.

   **First compare the Zitadel pin of that SHA with the version production's database was migrated to:**

   ```bash
   git fetch origin
   git show <sha>:infra/deploy/compose/api-prod/compose.yml | grep -E 'image: ghcr.io/zitadel|POSTGRES_DATABASE:'
   ```

   Whether 4.22.1 has started there: #4898, or Loki `{container="ds-api-prod-zitadel-1"} |= "version=v4.22.1"` with `start` at the beginning of the upgrade release. An empty answer means unknown, not «no». Once it has started, or while that is unknown, never redeploy a SHA that pins 4.17.3, the live one included; after a recovery, never one that pins 4.22.1 or names another Zitadel database. What to do instead: `infra/deploy/compose/api-prod/zitadel-upgrade.md`.

2. **Rollback** — `mode=rollback` with a required `reason`, under the existing
   rules (a release that visibly broke production; target among the latest 3
   releases). See the `run-prod-deploy` skill.
3. **A new release** — the fix ships through the normal release path. While
   `AUTO_DEPLOY` is on, a green `main` ships by itself; after a rollback the agent
   releases the fix by hand, without an owner word. While it is off, every release
   needs the owner's word. Steps and holds: the
   [`run-prod-deploy` skill](../skills/run-prod-deploy/SKILL.md).
4. **Break-glass** — the owner only.

**Verify afterwards:** `/v1/health` (its `version` equals the live SHA),
`/v1/ready`, and every user-facing endpoint that was failing (on 2026-10-28:
`/v1/storefront/doctor/events` and `/v1/storefront/doctor/events/live`); then
watch `probe_success{tenant="ds"}` return to 1 and the alert resolve.

## 6. Provider escalation

When the host journal shows a provider powerdown, the owner opens a support
ticket from the owner's provider account. It names the server ids (from
terraform state) and the UTC times, states «powerdown via qemu-guest-agent, not
in the server log», and asks for the cause and for maintenance notices in
future. The lead agent drafts the ticket text; it does not contact the provider.

## 7. What the read path cannot show

- **Columns past the boundary.** Names, contacts, free-text bodies, `jsonb`
  payloads, professional identifying fields, tokens and secrets are in no
  `agent_ro` view (§4 «Free read-only query»); one person's masked trail for a
  support case is read through the named `case` entries (`pnpm prod:case`, §1).
- **Container state directly.** There is no `docker ps`; state is inferred. A red
  `/v1/health` + Caddy `connection refused` + recent api log lines = a live
  process with no listener (the container is up, the server never bound).
- **The release driver's journal detail** — the workflow prints status lines
  only; `status prod <sha>` is the read verb.

## 8. Worked example — 2026-10-28

Record: Issue [#3412](https://github.com/doctor-school/ds-platform/issues/3412)
(body + the reboot-cause comment), fix PR
[#3417](https://github.com/doctor-school/ds-platform/pull/3417), recovery run
[40649147779](https://github.com/doctor-school/ds-platform/actions/runs/40649147779).

| UTC           | Event                                                                                           | How it was read                                                                                  |
| ------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| 04:03 / 04:05 | The provider powered down both VMs via qemu-guest-agent                                         | Loki host-journal query (`guest-shutdown called, mode: powerdown`); absent from the provider log |
| 04:06         | `ApplicationHealthProbeFailed` fired                                                            | Grafana alert state                                                                              |
| 04:24 / 04:25 | Both boxes back up                                                                              | `node_boot_time_seconds`                                                                         |
| —             | The api booted before data-prod was ready; the failed boot left a live process with no listener | api log from boot time (no `successfully started`) + Caddy `connection refused`                  |
| ~07:10        | Noticed                                                                                         | —                                                                                                |
| ~07:15        | Diagnosed, ~5 min, from monitoring alone                                                        | the queries above                                                                                |
| 07:17–07:20   | Redeploy of the live SHA (~3 min)                                                               | run 40649147779; `/v1/health`, `/v1/ready`, the storefront events endpoints green                |

The boot-order defect itself is fixed under #3412 (PR #3417); a bounded connect at boot is
tracked separately as #3421. The lesson for this runbook: the outage lasted
three hours because nobody read the alert, not because diagnosis was hard —
diagnosis took five minutes and recovery three.
