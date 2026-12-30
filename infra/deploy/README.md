# `infra/deploy/` — DS Platform pre-pilot deploy slice (DSO-100)

Applied Terraform topology + **apply-ready** on-box deploy payload for deploying the
built product verticals — auth (feature 003, epic #80) + webinars wave-1 (admin app,
Centrifugo room chat, program-PDF uploads; payload wiring shipped with #729, live
apply per [Wave-1 apply order](#wave-1-apply-order-729--dso-134)) — onto an
**always-on** Timeweb production environment with live SMS + Email.

> **Design (SSOT):** [`apps/docs/content/specs/tech/2026-07-02-ds-platform-prepilot-deploy-slice-design-en.md`](../../apps/docs/content/specs/tech/2026-07-02-ds-platform-prepilot-deploy-slice-design-en.md).
> Read it first — this README is the operational runbook, the spec is the decisions.

## What this is (and is not)

- **Is:** two Timeweb VPSes (`api-prod` public + `data-prod` private) joined by a
  private network (per ADR-0012), plus a pgbackrest S3 backup repo. Own Terraform
  harness, own state, own `TWC_TOKEN`, **project-scope `ds-platform`** (tenancy SSOT).
- **Is apply-ready (`compose/**`):** both `compose.yml` files, the Caddyfile, the
  Dockerfiles, the data-layer Postgres image, and the pgbackrest sidecar are
  resolved against the built 003 code — no `TODO(DSO-100)` stubs remain. Images
  build **on-box** (no registry; the box gets source via a read-only deploy-key
  `git clone`). What remains is **build-verify-on-box** (the workstation has no
  Docker) — see [Verify-on-box](#verify-on-box).
- **Is still preliminary elsewhere:** the `terraform/` harness provisions the
  hosts/network/S3 (attribute shapes verified against `timeweb-cloud/timeweb-cloud`
  v1.7.1 — `terraform validate` passes) but the region/zone reconcile is a
  fast-follow (DD-8, see `terraform.tfvars`); `cloud-init/*` is base hardening.
- **Is NOT:** the full pre-pilot. Cerbos, BullMQ workers, Unleash,
  cms/promo/mobile, WAF, HA, LB, CDN, preview-vps, the offsite pgBackRest repos
  (repo2/repo3, ADR-0003 §2.4) are all
  **out of slice** — deploying only what the built features actually run
  (spec §2.3, §8). The webinars wave-1 additions (admin app, Centrifugo,
  S3 `uploads` bucket) are **in-slice** (spec §2.1, §6.3); their compose/Caddy/
  Terraform wiring is in this payload (#729) — live apply is owner-gated, see
  [Wave-1 apply order](#wave-1-apply-order-729--dso-134).

## Layout

```
infra/deploy/
  .env.example        TWC_TOKEN (copy to .env — gitignored)
  terraform/          twc harness: providers, variables, network (vpc+firewall),
                      api-prod, data-prod, s3 (pgbackrest repo), outputs
  cloud-init/         first-boot base hardening (non-root deploy user, ufw, docker)
  api.env.example     /etc/ds-platform/api.env template (api + portal + admin +
                      centrifugo + sms-adapter + migrate)
  zitadel.env.example /etc/ds-platform/zitadel.env template (masterkey, DB, FIRSTINSTANCE)
  data.env.example    /etc/ds-platform/data.env template (POSTGRES_PASSWORD, pgbackrest S3)
  compose/
    api-prod/         Caddyfile + compose: caddy + api + portal + admin + doctor +
                      centrifugo +
                      zitadel + zitadel-login + sms-aero-adapter + a one-shot
                      `migrate` service, plus centrifugo/config.json (non-secret)
    data-prod/        compose: postgres + redis + pgbackrest, plus
                      postgres/  (Dockerfile pgvector+partman+pgbackrest, postgresql.conf, init.sql)
                      pgbackrest/(Dockerfile, pgbackrest.conf, crontab, entrypoint.sh, backup.sh,
                                  lock-extend.py)
    stg-infra/        STAGE stand shared services — see «Staging box» below
  stage.env.example   /etc/ds-platform/stage.env template (STAGE box; sinks and the
                      stand's own captcha keys only, never a production credential)
  RECOVERY.md         recovery after host loss: key manifest, CI-built recovery
                      bundle (age, custodians), restore proof, full host-loss path (#3662)
```

## Staging box (`stage-1`)

A **third** VPS, separate from this production plane and not part of any deploy path
described below. It runs the STAGE stand: one shared service project plus a live
preview slot per pull request. Nothing here deploys to it, and neither the
production release (`deploy-prod.yml`) nor the break-glass `pnpm deploy:prod`
touches it.

- Terraform: `terraform/stage-1.tf` — its **own** VPC (`twc_vpc.stage`), no peering
  and no route to `twc_vpc.ds`. That absent route, not a firewall rule, is what keeps
  a box running arbitrary PR code away from production Postgres and Redis (the
  Timeweb rule model is allow-only; see the header of `terraform/network.tf`).
- Bootstrap: `cloud-init/stage-1.yaml` — the `api-prod` hardening set plus `git`, and
  deliberately nothing more: the provider hard-resets a new box mid-first-boot (#2121),
  so anything longer than the prod set is killed part-way. No CI agent and no unit of
  the stand runs here (the one host unit of ours is the team chat desk's timer, #4726,
  `compose/stg-infra/README.md` → «Prerequisites» step 6): the box builds its own images from a tree the operator ships over SSH,
  and the regression suite runs on the operator's machine (`tools/staging/README.md`).
- Services, bring-up order, the Zitadel converge, the slot compose projects and the
  acceptance commands: **`compose/stg-infra/README.md`**.
- Env: `stage.env.example`. The box holds no production credential of any kind; that
  is an acceptance criterion, not an intention.
- Plan of record:
  `apps/docs/content/specs/tech/2026-09-08-staging-previews-and-regression-contour-en.md`.

## Runtime contract (discovered from the built 003 code)

| Service           | Port          | Key env (from `env_file`)                                                                                                               |
| ----------------- | ------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| api (NestJS)      | 3000 (`PORT`) | `DATABASE_URL` `REDIS_URL` `IDP_*` `AUDIT_IDENTIFIER_PEPPER` `*_DELIVERY_MODE` `IDP_SMTP_REAL_*`                                        |
| portal (Next.js)  | 3001          | `API_PROXY_TARGET=http://api-proxy:3000` (build-time); runtime `SMARTCAPTCHA_SITE_KEY` — wave-1 ON, `DOCTOR_PUBLIC_ORIGIN` (#3147)      |
| admin (Next.js)   | 3002          | `API_PROXY_TARGET=http://api-proxy:3000` (build-time, same routes-manifest bake as the portal); runtime `ACADEMY_PUBLIC_ORIGIN` (#2619) |
| doctor (Next.js)  | 3004          | `API_PROXY_TARGET=http://api-proxy:3000` (build-time); runtime `ACADEMY_PUBLIC_ORIGIN` (#3147)                                          |
| api-proxy (Caddy) | 3000          | none; `api-prod/api-proxy/Caddyfile`, see «Requests during a release»                                                                   |
| centrifugo        | 8000          | `CENTRIFUGO_HTTP_API_KEY` `CENTRIFUGO_CLIENT_TOKEN_HMAC_SECRET_KEY` (native names, from api.env)                                        |
| zitadel core      | 8080 (h2c)    | `ZITADEL_MASTERKEY` `ZITADEL_DATABASE_POSTGRES_*` `ZITADEL_EXTERNAL*`                                                                   |
| zitadel-login     | 3000          | `ZITADEL_API_URL` + the ds-bootstrap PAT file mount                                                                                     |
| sms-aero-adapter  | 8091          | `SMSAERO_EMAIL` `SMSAERO_API_KEY` `SMSAERO_SIGN` (from api.env)                                                                         |
| postgres          | 5432 (VPC)    | `POSTGRES_PASSWORD` `PGBACKREST_*`                                                                                                      |
| redis             | 6379 (VPC)    | — (AOF)                                                                                                                                 |

Health: `/v1/health` (api), `/v1/ready` (api — Postgres + pgvector + the cached object-storage probe; the deploy/rollback smoke gate, a 503 names the failing check).

**Mail links (api).** No mail the api sends carries a link: the code mails
(sign-in, verification, re-registration, reset) and the congress letters alike
(046 «Letters», #2634 — the congress letters name the congress site's domain as
plain text). The api therefore reads no mail-link origin; a leftover
`MAILER_DOCTOR_BASE_URL` line in `/etc/ds-platform/api.env` is ignored and may be
deleted.

Note: redis runs AOF with **no `maxmemory` / eviction policy set yet** — fine at
0 users (pre-pilot); tune per ADR-0003 §6 as a tracked follow-up, not an on-box edit.

## Workstation prerequisites (every apply/deploy session)

- **terraform binary** — not on PATH on this box; the working copy is bbm's
  vendored `bbm/infra/timeweb/terraform/.bin/terraform.exe` (1.15.5 — compatible
  with this harness's twc v1.7.1 lock). Run it from `infra/deploy/terraform/`
  with the token sourced: `set -a; . ../.env; set +a` (`TWC_TOKEN` lives in
  `infra/deploy/.env`, gitignored). Never ask the owner for Timeweb keys — they
  are already on the workstation.
- **SSH to api-prod takes port 22 from anywhere** (#3179, like stage-1 since #2984;
  see [SSH access model](#ssh-access-model-2984)): the release workflow's
  GitHub-hosted runners have no fixed range, so the workstation's dynamic egress IP
  no longer needs a `/32` in the firewall. An SSH **timeout** with a green
  `https://api.doctor.school/v1/health` is not a downed box: `terraform plan` shows
  whether `twc_firewall_rule.api_ssh` drifted from `0.0.0.0/0`. Runbook
  failure-mode: `run-prod-deploy` SKILL → Failure modes.

## SSH access model (#2984)

Tech spec `apps/docs/content/specs/tech/2026-10-16-release-pipeline-off-workstation-en.md`
§4, §8 step (c). Four kinds of key reach a box, and root reaches none:

| Key                               | User         | What it can do                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| --------------------------------- | ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Operator key                      | `deploy`     | ds-stage-1 only: an interactive shell with `NOPASSWD:ALL` sudo, for the agent-driven PR slots (`pnpm stage:slot`). Removed on ds-api-prod in step (f) (`harden-ssh.sh --role prod`): there `deploy` has no key but the CI keys and its one sudo rule.                                                                                                                                                                                                                                                                                                                                                    |
| CI keys (one per Environment)     | `deploy`     | only the forced command (`no-pty`, no forwarding): `/usr/local/bin/ds-deploy-entrypoint` on ds-stage-1; `sudo -n /usr/local/bin/ds-deploy-entrypoint` with `no-user-rc` on ds-api-prod, whose one sudo rule `/etc/sudoers.d/90-ds-deploy` allows exactly that. Verbs: `status <env> <sha>`, `release <env> <sha>`, on ds-api-prod `rollback prod <sha>` and `rollback-status prod <sha>`, on ds-stage-1 `upload-report <sha> <attempt>` and `observe <name>`. Anything else exits 2 and is logged (`journalctl -t ds-deploy-entrypoint`).                                                                |
| Prod read key (`production-read`) | `deploy`     | ds-api-prod only: the forced command `sudo -n /usr/local/bin/ds-read-entrypoint` (`restrict`), whose one sudo rule in `/etc/sudoers.d/90-ds-deploy` allows exactly that. Verbs: `capabilities` and `schema` (S1, #3646); every answer but `capabilities` leaves CMS-encrypted to `infra/deploy/keys/prod-read-recipient.pem`. Used only by `.github/workflows/prod-observe.yml`; the owner generates it with `pnpm prod:read-key`, and the release installs its line from `infra/deploy/keys/prod-read.pub` (absent: skipped). Anything else exits 2 and is logged (`journalctl -t ds-read-entrypoint`). |
| Break-glass key (owner, offline)  | `breakglass` | an interactive shell with full sudo, no forced command — the admin path once root login is off.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

Settings: `/etc/ssh/sshd_config.d/10-ds-hardening.conf` (`PermitRootLogin no`,
`PasswordAuthentication no`, `KbdInteractiveAuthentication no`, `MaxStartups 10:30:60`),
the image's `PermitRootLogin yes` in `/etc/ssh/sshd_config` commented out, root's
`authorized_keys` empty, fail2ban (`sshd` jail) and unattended-upgrades on,
`/etc/ds-platform/box-role` = `prod` / `stage` / `data`. ds-api-prod's port 22 is open to
the internet like stage-1's (GitHub-hosted runners have no fixed range; keys only, the CI
key reaches only its forced command); ds-data-prod stays VPC-only and holds no CI key.

`ds-deploy-entrypoint` is installed beside `ds-release` by every prod run (forward
deploy from the shipped tree, `--rollback` from the operator checkout) and, on stage-1,
only by the stage `main` converge of a SHA contained in `main` (#3125; PR slots and
hotfix-ref converges use what the box has — `tools/staging/README.md` → Box entrypoints).
Its `release` verb execs the box-side release driver
`/usr/local/lib/ds-platform/release-driver` (installed beside `ds-release` under the same
rule): on stage-1 it converges `stage-main` from the stdin `images-<sha>.json` in the
unit `ds-stage-main-<sha12>-driver` (tech spec §5 «Stage `main` release driver»); on
ds-api-prod (`box-role` `prod`) it releases `prod` in the unit `ds-prod-<sha12>-driver`,
which runs `tools/deploy/prod.mjs --local --images-file -` from the codeload tree of the
SHA (tech spec §5 «Prod release driver»; `tools/deploy/README.md` → Box-local release).
Each box refuses the other's env. The driver requires every recorded image in the
manifest and also accepts an image it does not know yet: it is installed from the tree a
release ships, so an image a newer tree adds would otherwise refuse every release past
the addition. Every image, known or not, must carry a strict image name and a `sha256`
digest reference of its own name, equal to the digest the registry serves for
`<image>:<sha>` in the release namespace; the shipped tree's `slot.mjs` / `prod.mjs`
judge the image set before they pull. `status` adds that unit's state as `driver`, with
`previousSha` — the SHA prod ran before, recorded by the prod unit — as the Deployment record's release-notes basis. Reports uploaded on stage-1 land in
`/var/lib/ds-platform/e2e-reports/<sha>/attempt-<N>-run-<id>[-<part>]/`, one dir per workflow
attempt and part of the suite (#5178; `upload-report <sha> <attempt>`; a stored attempt is refused, never
overwritten — #4250); root-only, a SHA dir pruned 14 days after its newest attempt; validated and
extracted with python3 `tarfile`, plain tar only; a stream over
512 MiB, an archive unpacking past 2 GiB or holding more than 20000 entries is refused).

**New box:** cloud-init (`cloud-init/*.yaml`) writes the same drop-in, sudoers file and
role marker and creates `breakglass` from the key at `var.prod_breakglass_ssh_pubkey_path`
/ `var.stage_1_breakglass_ssh_pubkey_path` (public halves only). CI keys are never baked in.
cloud-init runs on first boot only, so the `twc_server.*` resources ignore `cloud_init`
changes: an edit to `cloud-init/*.yaml` never shows in the plan for a running server and
reaches a box only when it is created (replace/rebuild).

**Running box:** converge it with `infra/deploy/bin/harden-ssh.sh` (idempotent; a second
run prints `nothing to change`). Keep a second session open on the box while it runs.

```bash
# copy the script and the PUBLIC keys over, then on the box:
sudo bash harden-ssh.sh --role stage --breakglass-pubkey breakglass-stage-1.pub \
  --ci-pubkey ci-stage.pub --dry-run          # read the plan
sudo bash harden-ssh.sh --role stage --breakglass-pubkey breakglass-stage-1.pub \
  --ci-pubkey ci-stage.pub
# prod: --role prod, from a breakglass session (below); data-prod: the release runs --role data --from-release (below)
```

It runs `sshd -t` before `systemctl reload ssh` and restores the sshd files without a
reload when the check fails, then proves the effective values with `sshd -T`. The existing
operator line of `deploy`'s `authorized_keys` stays byte-identical; a CI key is matched by
its key body, so re-running with the same key changes nothing.

**The box's own name (`--role prod` and `--role data`, `--from-release` included; #4152).**
`sudo` resolves the box's hostname on every call, and only an `/etc/hosts` line answers it
without the outside resolver. When no non-comment line of `/etc/hosts` names the hostname,
the converge appends `127.0.1.1 <fqdn> <short>` (the short form only when it differs) and
keeps every other byte, other tools' `# BEGIN …` / `# END …` blocks included; the write is
a same-directory temp file carrying the file's owner and mode, then a rename. `--dry-run`
prints `would write /etc/hosts (…)`. A hostname it cannot read refuses the run before any
change. A rebuilt box gets the same line from cloud-init `manage_etc_hosts: localhost`
(`api-prod.yaml`, `data-prod.yaml`). ds-stage-1 (`--role stage`) is left as it is.

**sudo on prod (ds-api-prod, `--role prod`; tech spec §4 «sudo on prod», step (f)):**
`deploy` holds one sudo right, `/etc/sudoers.d/90-ds-deploy` (the entrypoint as root, no
argument, `SSH_ORIGINAL_COMMAND` kept through sudo's env reset), and the CI keys carry
`command="sudo -n /usr/local/bin/ds-deploy-entrypoint",…,no-user-rc`. Once `breakglass` is proven in
place the converge also removes `deploy`'s rules from every other sudoers.d file (cloud-init's
`90-cloud-init-users`), takes `deploy` out of groups `sudo` and `docker`, and removes every
`deploy` key line not behind the prod forced command — the former operator key included; it refuses to unless it runs from a `breakglass` session
(`SUDO_USER=breakglass`). Run it from that session, in this order: (1) prove a
`breakglass` login on both prod boxes; (2) converge with `--role prod --ci-pubkey <prod CI
key>` (`--dry-run` first); (3) prove the Actions path with a `status` call and a
`rollback-status` read. ds-stage-1 (`--role stage`) keeps `deploy`'s sudo and operator key.

**sudo on data-prod (ds-data-prod, `--role data`; tech spec §4, §5 «Data-prod verbs.», #3313):**
the same narrowing, with `deploy`'s one key the hop line below. The converge refuses,
changing nothing, unless the installed `/usr/local/bin/ds-deploy-entrypoint` serves the data
verbs (any prod release after #3313 installs it) and `deploy`'s `authorized_keys` holds
exactly one hop line; it takes no `--ci-pubkey` (no CI key reaches the data box). It writes
`90-ds-deploy`, rewrites the hop line to
`command="sudo -n /usr/local/bin/ds-deploy-entrypoint",restrict,from="<api-prod VPC IP>" <key>`,
removes every other `deploy` key (the operator key included), `deploy`'s other sudoers
rules and its groups `sudo` and `docker`; the hop line goes first, so a run that stops
part-way leaves a box one of the two forms still serves, and the next release's
`converge` finishes it.

**The prod release runs it — no owner step (#3320).** Every Actions release calls the
data verb `converge <sha>` right after its data `install`: the entrypoint installs the box
entrypoints of the shipped tree (a root-owned `/usr/local/lib/ds-platform/harden-ssh.sh`
among them), then runs it `--role data --from-release`. It goes through the forced command
once converged and through `sudo -n` before; the run goes on only when the verb exited 0
and the forced command answers `capabilities`. The answering form is no proof: a converge
that stopped after the hop rewrite is finished by the next release's `converge`, and from
a release the script reloads ssh every run. A converged box prints `nothing to change`. `--from-release` writes nothing of `breakglass`'s and takes no
key; in place of the breakglass-session proof it checks box-side, before any change, that
the break-glass path is usable — user `breakglass` exists with a login shell and an
unexpired account, its `authorized_keys` holds a key, `91-ds-breakglass` passes `visudo -c`
and grants it NOPASSWD sudo, and `sshd -t` passes with the new config — and refuses,
changing nothing, when any check fails (the release then fails before any data-prod
state change). Every release log shows `↻ ds-data-prod: converge <sha12>: …
harden-ssh.sh --role data --from-release, through …`, the script's lines (`nothing to
change` once converged) and `✓ … converged: capabilities answers through the forced command`.

Break-glass only (a rebuilt box with no release yet, or a release refused by the checks
above): the same converge from a `breakglass` session on ds-data-prod, with the key:

```bash
# in a breakglass session (ssh -J breakglass@ds-api-prod breakglass@192.168.0.10):
sudo bash harden-ssh.sh --role data --breakglass-pubkey breakglass-prod.pub --dry-run   # read the plan
sudo bash harden-ssh.sh --role data --breakglass-pubkey breakglass-prod.pub
```

Prove the hop from ds-api-prod (the `capabilities` verb answers the data verb list,
anything else exits 2): `sudo -u deploy ssh -i /home/deploy/.ssh/data-prod-hop -o IdentitiesOnly=yes
-o BatchMode=yes deploy@192.168.0.10 capabilities`. A NEW data-prod box starts from
cloud-init with `deploy`'s sudo and gets the hop line below; its first release installs the
data verbs and converges it.

**Data-prod hop key (ds-api-prod → ds-data-prod, once, #3157):** the prod release
driver's unit runs on ds-api-prod and reaches ds-data-prod over the VPC as `deploy` with a
dedicated key. Generate it on ds-api-prod straight into `/home/deploy/.ssh/data-prod-hop`,
owned by `deploy`, mode 0600, beside `deploy`'s `known_hosts` (the driver names both on every hop;
the unit runs as root on ds-api-prod since step (f)); authorize its
public half on ds-data-prod restricted to ds-api-prod's VPC address
(`var.api_prod_private_ip`, default `192.168.0.20`), so the key works from nowhere else:

```bash
# on ds-api-prod
sudo -u deploy ssh-keygen -t ed25519 -N '' -C ds-api-prod-hop -f /home/deploy/.ssh/data-prod-hop
cat /home/deploy/.ssh/data-prod-hop.pub
# pin data-prod's host key for deploy (the driver uses StrictHostKeyChecking=yes);
# never trust on first use: the scanned fingerprint must equal the one read on data-prod
ssh-keyscan -t ed25519 192.168.0.10 > /tmp/data-prod.hostkey
ssh-keygen -lf /tmp/data-prod.hostkey   # compare with data-prod's own, below
# on ds-data-prod (operator's ssh session):
ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub
# back on ds-api-prod, only when both fingerprints are equal:
sudo -u deploy sh -c 'cat >> ~/.ssh/known_hosts' < /tmp/data-prod.hostkey; rm -f /tmp/data-prod.hostkey
# on a NEW ds-data-prod: the bootstrap line in ~deploy/.ssh/authorized_keys
restrict,from="192.168.0.20" ssh-ed25519 AAAA… ds-api-prod-hop
# its first release's converge rewrites it to the form the live box carries:
# command="sudo -n /usr/local/bin/ds-deploy-entrypoint",restrict,from="192.168.0.20" ssh-ed25519 AAAA… ds-api-prod-hop
```

`restrict` turns off pty, every forwarding and the user rc. Only on a new box, before its
first release's `--role data` converge above, does the bootstrap line carry no forced command
and reach `deploy`'s sudo; the converge puts it behind `sudo -n
/usr/local/bin/ds-deploy-entrypoint`, so it reaches only the data verbs. That forced command is not a privilege boundary against the key's holder: `ship`,
`install` and `data-up` put a tree, root entrypoints and a compose file of the holder's
choosing on ds-data-prod, so the key stays root-equivalent there — the accepted risk of tech
spec §4 (ds-api-prod already holds the database owner credentials). What it buys: no
interactive shell and no ad-hoc command, every call one allowlisted, logged verb, and
`deploy` without its general sudo for any other key. Prove it from ds-api-prod as shown above (`… deploy@192.168.0.10 capabilities`).

**Node on stage-1 and ds-api-prod (post-boot, once):** the release driver runs
`tools/staging/slot.mjs` on stage-1 and `tools/deploy/prod.mjs` on ds-api-prod, so each
carries one pinned Node runtime. `infra/deploy/bin/install-node.sh`
downloads the official `linux-x64.tar.xz` of the pinned Node 24 LTS release, refuses it
unless it matches the pinned sha256, installs it under `/usr/local/lib/nodejs/<version>`
and links `/usr/local/bin/node`; a second run prints `nothing to change`. It is a
provisioning step on the running box, next to `harden-ssh.sh`, never cloud-init `runcmd`
(Timeweb hard-resets a box whose first boot runs long, `cloud-init/stage-1.yaml`).

```bash
# copy the script over, then on the box:
sudo bash install-node.sh --dry-run
sudo bash install-node.sh
```

## Docker Hub login on every box (#2240)

Every box builds its images **on-box**, and every one of those builds pulls its base
images (`node:*`, `postgres:*`, `caddy:*`, …) from Docker Hub. Anonymous pulls are
rate-limited to **100 per hour keyed on the source IP** — and on Timeweb that key is
the hoster's **shared IPv6 /64** (`2a03:6f00:a::`), so the budget is spent by other
tenants, not by us. Observed 2026-09-15/16/17 as `429 Too Many Requests` mid-build on
both stage-1 and api-prod; the prod `release-2026.09.16-1` deploy failed closed on it.

The fix is a Docker Hub **account** login on the box, which moves the quota key from
the shared IP to the account (200/h):

```bash
ssh -t <box> 'sudo docker login -u bbmacademy'   # paste the PAT at the prompt
```

- The secret is a Docker Hub **Personal Access Token** of the project account
  `bbmacademy`, scope **Read-only**, no expiry. It is typed at the prompt by the owner
  and lives **only** in `/root/.docker/config.json` (0600 root:root) — never in this
  repo, never in an env file, never in chat. Docker runs through `sudo` on both boxes,
  so the login must belong to **root**; a login as the deploy user is not seen by the
  build.
- `-t` is required: `docker login` reads the token from a TTY.
- **Verify** — a base-image pull must succeed rather than answer 429:
  `ssh <box> 'sudo docker pull node:24-slim'`. On a registry token request made with
  the box's credentials the headers then read `ratelimit-limit: 200;w=3600` and
  `docker-ratelimit-source: bbmacademy`; anonymously they read `100;w=3600` with the
  shared IPv6 prefix as the source.
- **A box recreate loses it.** `terraform apply -replace`, a rebuild from
  `cloud-init/*.yaml` or any fresh box starts anonymous — repeat the login as part of
  provisioning, before the first `compose build`.

This login is for Docker Hub only. On api-prod the product images are still built on
the box from a shipped tree; ds-stage-1 builds no product image any more — its slots
pull them from the registry below — but it still pulls third-party images and builds
`stg-infra`'s `postgres`, so it keeps the login too.

## Container registry

Our own images are built once per commit in GitHub Actions and pushed to a private
Timeweb Cloud container registry (#2981, tech spec
`apps/docs/content/specs/tech/2026-10-16-release-pipeline-off-workstation-en.md` §3–§4).

**Publisher/retention exclusion (#3144).** `registry-retention.yml` and every
`runtime-images.yml` run except `pull_request` share the workflow-level concurrency
group `registry-images`, with `queue: max` and `cancel-in-progress: false`. The lock
covers the entire image build/publish/verify/manifest run and the entire retention
snapshot/plan/delete run. For a `main` commit `main-candidate.yml` calls
`runtime-images.yml` (#5127): the called workflow holds the lock until its own last job
ends, so a hotfix build and retention never wait for the CI and the stage suite of that
run. Matrix builds remain parallel inside one run. A digest
can be reused by a fresh tag, so a snapshot followed by another keep-set read is
insufficient while a publisher can still add aliases. These are the only workflows
whose jobs use `REGISTRY_PUSH_TOKEN` (`main-candidate.yml` only passes it on); any new writer that can re-tag an existing digest must
join the same lock — the one exception is the `pull_request` run below. The retention
runner must never be run standalone, and out-of-workflow registry writes are outside
this coordination boundary.

A `pull_request` run takes the per-PR group
`runtime-images-pr-<N>` with `cancel-in-progress: true` instead (#3561): a newer
head cancels the superseded build, and `main` never waits behind PR builds. It
pushes `pr/*` only while the PR carries the `stage-slot` label (below); otherwise it
builds and boots from a tar like a fork PR. It is safe outside the lock because its
images carry the label `org.opencontainers.image.revision=<head-sha>`, so a PR digest
belongs to one head and an image-neutral push never re-tags a digest retention may be
deleting (only the config differs; the layers are shared). `main` images carry no
such label, so with reproducible layers (below) an image whose inputs a commit does
not change keeps its digest across SHAs. A `labeled` event for any other label takes
a group of its own and builds nothing, so it cancels no build.
GitHub keeps up to 100 pending runs with `queue: max`; additional arrivals are
cancelled when full. Queue order follows when a run starts waiting, so dispatch
order is not guaranteed. See
[GitHub's concurrency contract](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency).
`pnpm release:lane` prints the Main candidate runs, the hotfix and PR image builds and
the deploy queue with the release candidate.

**Quota sizing (#3701).** The registry quota is 50 GB (preset 1945, 260 ₽/mo; a
preset can only grow, never shrink), and a DELETE frees
bytes only at the provider's nightly garbage collection. The binding rule is therefore
**unique bytes pushed in one day + the retention keep-set ≤ the quota** — retention
running more often does not raise it. Measured on 2026-11-04 before this rule was
enforced: 28 `main` pushes + ~49 internal-PR pushes ≈ 77 full sets of six images,
which filled the then 25 GB preset within the day, because no push was deduplicated: every
Dockerfile runs `COPY . .` before the install/build, so every commit rebuilds every
later layer, and BuildKit wrote fresh file mtimes into them — identical content, new
layer digest, stored again (aef63ad92 changed only `tools/deploy/`, yet all six
digests changed). Two mechanisms in `runtime-images.yml` hold the rule:

- **Reproducible layers.** The build job sets a constant `SOURCE_DATE_EPOCH=0` (never
  the commit time) and both exporters run with `rewrite-timestamp=true`, so a rebuilt
  layer with identical content gets the identical digest and the registry stores only
  the layers that actually changed. The API Dockerfile drops pnpm's
  `node_modules/.modules.yaml` from both `pnpm deploy` trees, the one file pnpm writes
  in a per-run order. What a build itself randomises still differs per build: every
  Next.js app (`portal`, `admin`, `doctor`, `login`) gets a fresh `BUILD_ID` and
  server-action ids/keys, so its `.next` layers are re-stored on every build
  (measured on PR #3704: 15 of portal's 96 MB); its base and dependency layers are
  shared.
- **PR images on demand.** An internal PR pushes its `pr/*` set only while it carries
  the `stage-slot` label — the only consumer is a `pr-<N>` stage slot
  (`tools/staging/README.md`); `pnpm stage:slot up pr-<N>` names the label when the
  head has no record.

**Activation boundary.** Runs using old workflow revisions (including reruns) retain
their old concurrency configuration. After this fix merges, observe existing old
publisher/retention runs draining naturally before starting a fresh dependent head
based on fixed `main`; do not rerun old image workflows or cancel foreign runs.
Confirm activation through normal automatic Actions runs and read-only run/group
observation. YAML tests prove the source contract, not live lock activation;
post-merge acceptance remains tracked by #3144 until that observation is recorded.

- **A manual one-off, not Terraform.** The registry was created through the Timeweb
  API on 2026-10-16; no Terraform resource models it, so `terraform plan` neither
  shows nor recreates it. Endpoint: `ds-platform.registry.twcstorage.ru`.
- **Three tokens, each scoped to the job that needs it.** Push and pull are registry
  tokens; read is a Timeweb API token, because the registry tokens cannot read usage
  and the account-wide `TWC_TOKEN` must never reach CI or a box.

  | Token | Scope                                                                                                                              | Lives in                                                                                                                       | Used by                                                                                                                                                                                                  |
  | ----- | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | push  | push + pull                                                                                                                        | GitHub Environment `build`, secret `REGISTRY_PUSH_TOKEN`                                                                       | `runtime-images.yml` `build` job only — for a pull request it runs nothing but buildx after login; on `main` and a hotfix it also boots the image it pushed (#5178)                                      |
  | pull  | pull only                                                                                                                          | GitHub Environment `build`, secret `REGISTRY_PULL_TOKEN`; each box, `/etc/ds-platform/registry-pull-token` (0600, `root:root`) | `runtime-images.yml` `verify` job (runs PR-head code; pull requests only); `deploy-prod.yml` `preflight` (the registry still serves the target's digests, #3654); the box's `docker login` before a pull |
  | read  | Timeweb API token, project `ds-platform` only: «Реестр контейнеров» — только просмотр, everything else none, sensitive data hidden | GitHub Environment `build`, secret `TWC_READ_TOKEN`                                                                            | `registry-retention.yml` «Plan and prune» step only — the registry's disk usage (#3724)                                                                                                                  |

  The push token is being removed from ds-stage-1 (`/etc/ds-platform/registry-push-token`)
  under #2981 now that the box only pulls; after that it lives only in Environment `build`.

  The registry has no per-repository scopes, so a `stage-slot`-labelled internal PR head (the only
  PR run that logs in with it) could still push outside `pr/` with the push token. Accepted: a release takes only the digests a `main`
  build recorded in its `images-<sha>.json`, never a tag. Fork PRs get neither token.

  Login: `docker login ds-platform.registry.twcstorage.ru -u ds-platform --password-stdin`
  with the token on stdin — the token authenticates; the username is not checked.
  No token is ever written into this repo, an env file or chat.

- **Image naming.** The Main candidate run of a `main` commit pushes
  `ds-platform.registry.twcstorage.ru/<image>:<sha>` (a commit replaced by a newer merge
  while its run waited has no images, #5127);
  an internal pull request carrying the `stage-slot` label pushes
  `ds-platform.registry.twcstorage.ru/pr/<image>:<head-sha>`; any other pull request
  (internal unlabelled or fork) builds and boots its images from a tar and never pushes.
  `<image>` ∈ `api`, `api-migrate`, `portal`, `admin`, `doctor`, `login`. The run's
  `images-<sha>.json` artifact (90 days) maps each image to its pushed `@sha256:` digest
  — a deploy pulls by digest, never by tag. The data-prod images (`ds-postgres`,
  `ds-pgbackrest`) are not in the registry.
- **Retention — the registry keeps production and its rollback targets only** (#3110).
  The registry has a fixed quota (50 GB, sized by the rule under «Quota sizing»);
  once full, every push fails. Workflow
  `registry-retention.yml` (Environment `build`, the push token) prunes it to:
  - per release repo (`<image>`): the target SHAs of the latest 3 `release-*`
    GitHub Releases (production + 2 rollback targets) ∪ the SHA of the latest
    successful production GitHub Deployment (a deploy whose release cut failed still
    keeps its images) ∪ the newest 3 first-parent `main` commits that have an image
    (stage `main`) ∪ the newest first-parent `main` commit whose `stage-suite` commit
    status is `success` (the release candidate — a release refuses any other, so it
    survives `main` moving past it with red suites) ∪ every newer first-parent `main`
    commit whose `stage-suite` is `pending` ∪ the commit of every waiting or running
    Main candidate run (its `head_sha`, so a run GitHub created but never started
    counts too, #4508; a waiting re-run counts whatever status its first attempt
    left) — so a candidate whose suite has yet to end keeps its images however far
    `main` moves (#3752, #5127) ∪ the target of every queued or running `deploy-prod.yml` run, read from its
    title (`run-name` ends with the target SHA), so a dispatched release, rollback or
    redeploy keeps its images (#3654) ∪ the heads of the open `hotfix/*`
    branches (a pending `pnpm deploy:prod --ref` candidate) ∪ the open PR heads;
  - per `pr/<image>` repo: the heads of the currently open pull requests;
  - everything else is deleted (`DELETE /v2/<repo>/manifests/<digest>`). Tags that are
    not 40-hex SHAs are left alone, and a digest any kept tag of the same repo resolves
    to is never deleted (identical rebuilds share a digest). If the releases, the
    production deployment, the hotfix branches, the open PRs or `main` cannot be
    listed, a release target is not a full SHA, or a tag listing cannot be proven
    complete (a Link-less page is confirmed by a `last=` probe), nothing is deleted
    and the run fails; a refused DELETE stops the run and fails it. The same holds
    when the release candidate is not found: a `stage-suite` status that cannot be
    read, or no green one among the newest 200 `main` commits
    (`STAGE_SUITE_WALK_DEPTH`, a cost bound on the status reads), deletes nothing and
    fails the run naming why — the candidate may lie further back, so no partial keep
    is safe. A queued or running Deploy prod run whose title names no target SHA (one
    started before `run-name`), or a Main candidate run with no readable `head_sha`,
    also deletes nothing until it completes.
    The release pre-flight re-checks the registry itself, so a target pruned anyway is
    refused before the box is touched.

  It runs daily and after every Main candidate run that started, green or red (a run
  that failed on a full registry is exactly when space is needed), and after a Runtime
  images run dispatched on `main`; both triggers delete. A cancelled run starts no
  prune: a commit replaced while it waited pushed nothing. By hand:
  `gh workflow run registry-retention.yml --ref main` prints the plan only
  (`dry_run` defaults to true); `-f dry_run=false` deletes. Each run writes the plan
  (kept SHAs, per-repo counts) to its step summary. The job runs only on `main`, so no
  branch's code holds the push token's delete right. A deleted manifest's layers are
  freed when the registry's garbage collection runs, not at the DELETE. Consequence:
  a rollback (`deploy-prod.yml` rollback mode, or the break-glass
  `pnpm deploy:prod --rollback <sha>`) can reach only the last 3 releases — an older
  SHA's recorded digests are gone, unless it is still the latest successful production
  deployment, the newest green-`stage-suite` `main` commit or among the newest 3
  `main` images. The job's token reads commit statuses (`statuses: read`). Policy and planner:
  `tools/deploy/lib/registry-retention.mjs`; runner: `tools/deploy/registry-retention.mjs`.

- **Usage signal** (#3724). A full registry otherwise shows only as a failed `main`
  push (`403 no_free_space_left_in_registry`), and space returns only at the nightly
  GC, so every retention run reads `disk_stats` (GB) from
  `GET https://api.timeweb.cloud/api/v1/container-registry/31207` with the read token
  and writes `registry disk: <used>/<size> GB (<pct>%)` to its step summary. At
  ≥ 70 % the run raises a warning; at ≥ 90 % it fails — after the prune has finished,
  never instead of it. A missing token or a failed or refused read is a warning; the
  read never blocks or alters the prune. Thresholds: `REGISTRY_DISK_WARN_RATIO` /
  `REGISTRY_DISK_FAIL_RATIO` in the planner.

- **Stage and production both consume it; neither box builds.** The shared mechanics
  live in `tools/deploy/lib/registry.mjs`: the commit's `images-<sha>.json` is resolved
  on the operator side, then the box logs in with its pull token, pulls each recorded
  digest and tags it `ds-<image>:<sha>`, then logs out again (the login shell's exit
  trap plus one unconditional `docker logout`), so the token file stays the only
  registry credential at rest on the box, and each tag's RepoDigests must carry its
  recorded digest.
  - **Stage** — every slot converge (`tools/staging/slot.mjs up|sync|reset`); a commit
    with no recorded images is not staged (`tools/staging/README.md` → «`slot.mjs` in
    one paragraph»).
  - **Production** — the release workflow's pre-flight (`release-runner.mjs
preflight`) and the break-glass `pnpm deploy:prod` pre-flight resolve the manifest
    and accept only a release build (`ref: "main"`, or `ref: "hotfix/<N>-<slug>"` for a
    break-glass `--ref` hotfix — `runtime-images.yml` also runs on `hotfix/**` pushes;
    six release-namespace digests, five for a target that predates `login`, never
    `pr/`; the exact release SHA); the workflow hands that `images-<sha>.json` to the
    box-side driver on stdin. The break-glass pre-flight also checks that
    `/etc/ds-platform/registry-pull-token` exists on ds-api-prod and refuses with this
    section as the pointer if not. The api-prod
    compose has no `build:` and tags every `ds-*` image `${DEPLOY_SHA:?}`; an app-only
    rollback whose target tags were pruned pulls that SHA's recorded release digests
    (`tools/deploy/README.md` → steps 1 and 5) — present in the registry for the last
    3 releases and the latest production deployment only (Retention, above).
  - **Provisioning the pull token on a box** is a once-per-box step by the lead: the
    read-only pull token goes to `/etc/ds-platform/registry-pull-token` as `root:root`
    `0600`, never through chat, an env file or this repo. Check without printing it:
    `ssh <box> 'sudo test -s /etc/ds-platform/registry-pull-token && echo ok'`.

## Release (`deploy-prod.yml`; break-glass `pnpm deploy:prod`)

A production release is one Actions `deploy-prod.yml` run, dispatched by the
`auto-deploy.yml` trigger, or on the owner's word while `AUTO_DEPLOY` is off; its rollback mode rolls a broken release off. The workflow runs the
gates, then `ssh deploy@<api-prod> "release prod <sha>"`: the prod release driver
(`infra/deploy/bin/release-driver`) runs `tools/deploy/prod.mjs --local` on
ds-api-prod from the released SHA's tree — the box steps 5–8 + 10 below, with
data-prod reached over the VPC hop. Nothing is hand-run on the box and nothing is
built on it: api-prod pulls the six recorded release images (five for a target
that predates `login`), data-prod runs its inspected images with `--no-build`.
Jobs, gates, the box steps and the rollback mode: `tools/deploy/README.md` →
«Release from Actions»; the pipeline steps themselves: same file, «Break-glass:
`pnpm deploy:prod`» (one pipeline, run box-local by the driver).

`pnpm deploy:prod` is **break-glass only** — a hotfix `--ref`, a workstation
`--rollback`, and the gate exceptions (`--skip-ci-check`, `--allow-live-broadcast`,
`--release-gate-exempt`) — run on the owner's word under the owner's offline
`breakglass` key (`tools/deploy/README.md` → «Break-glass: `pnpm deploy:prod`»).

The **deployed SHA is queryable over HTTP** (DSO-127): the api reports it at
`GET /v1/health` → `{"version":"<sha>", …}` (from the `DEPLOY_SHA` env; unset in
local dev). `curl -s https://api.doctor.school/v1/health | jq .version`.

### Runtime env refusal (#1468)

Before any production state change, every release and redeploy checks that
`/etc/ds-platform/api.env` on ds-api-prod sets each variable of the runtime-env
contract (`packages/schemas/src/runtime-env/runtime-env-contract.json` of the
released SHA; the REQUIRED lines of `api.env.example`). The api's production boot
refuses the same set, so a release that passed this check cannot crash-loop on a
missing one (2026-08-25: `LIFECYCLE_IMPACT_TOKEN_SECRET`, 250 restarts, API 502).
The refusal reads:

```text
✗ DEPLOY FAILED: /etc/ds-platform/api.env on api-prod lacks required runtime variable(s): LIFECYCLE_IMPACT_TOKEN_SECRET (absent). Nothing was changed. Add them on the box and re-dispatch …
```

- **What it means.** Each named variable is `absent`, `empty` or still a
  `placeholder` (`<…>` from the template) in its last assignment. Only names and
  states are printed; the probe never reads a value out. «could not read …» or
  «unrecognised … probe output» means the check itself could not prove the file —
  also fail-closed. The previous release keeps serving: nothing was backed up,
  shipped, pulled or swapped.
- **Recovery.** Add the variable through «Changing an api.env or compose .env
  line» below, at the SHA production still runs: a secret the box can generate goes
  as `NAME=<generate>` (e.g. `LIFECYCLE_IMPACT_TOKEN_SECRET=<generate>`), so its
  value exists only on the box, never in git, chat or on the workstation; any other
  value is encrypted on the workstation. The green `data-secret.yml` run is the
  evidence. Then re-dispatch the same `deploy-prod.yml` run (same SHA, same mode). A
  name the box does not accept yet joins its list in the PR that adds it to the
  contract.
- **A new required variable** goes into the contract in the PR that makes the
  code need it: tests fail when an api fail-closed throw names a variable the
  contract lacks, and when `api.env.example`'s REQUIRED marks differ from it.

**First-time provisioning** (Terraform §§1–3, DNS §4, out-of-band secrets §6, and
the **Zitadel first-boot bootstrap** §9) stays the manual runbook below — those are
one-time, not per-release. Run them once; from then on every release is a
`deploy-prod.yml` run.

### Changing an api.env or compose .env line (#4153)

A runtime secret or variable of ds-api-prod — a line of `/etc/ds-platform/api.env`
or of the compose `.env` beside `compose/api-prod/compose.yml` — changes without the
break-glass key and without a hand edit on the box (release pipeline spec §5
«Api-prod secret verbs.»). It is the data box's key rotation («Apply order» step 6
→ «Rotating the box's pgBackRest S3 key») on ds-api-prod's own files: the values are
encrypted on the workstation to ds-api-prod's intake certificate, only the box holds
the key that decrypts them, and they never enter GitHub (no input, secret or log
line).

The names the box accepts, each pinned to its file and value shape (`BOXES.api` in
`tools/deploy/data-secret.mjs`, equal to the entrypoint's `API_SECRETS`):

| File           | Names                                                                                                                                                                                                                                                                                                                                                                |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `api.env`      | `DATABASE_URL`, `AUDIT_IDENTIFIER_PEPPER`, `LIFECYCLE_IMPACT_TOKEN_SECRET`, `SIGN_IN_RECORD_KEY`, `ACADEMY_PUBLIC_ORIGIN`, `DOCTOR_PUBLIC_ORIGIN`                                                                                                                                                                                                                    |
| `api.env`      | `IDP_SERVICE_TOKEN`, `IDP_CLIENT_ID`, `IDP_CLIENT_SECRET`, `IDP_PROJECT_ID` (an IdP re-provision)                                                                                                                                                                                                                                                                    |
| `api.env`      | `BOT_PROTECTION_ENABLED`, `SMARTCAPTCHA_SERVER_KEY` (the captcha toggle; the key may be empty)                                                                                                                                                                                                                                                                       |
| `api.env`      | `TELEGRAM_BOT_TOKEN` (048's connector)                                                                                                                                                                                                                                                                                                                               |
| `api.env`      | `ACADEMY_LEADS_MATTERMOST_WEBHOOK_URL` (033's team channel; empty turns the notice off)                                                                                                                                                                                                                                                                              |
| `api.env`      | `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET_UPLOADS`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_FORCE_PATH_STYLE` (the uploads bucket, RECOVERY.md §3.7)                                                                                                                                                                                                                      |
| `api.env`      | `KINESCOPE_API_TOKEN`, `KINESCOPE_PROJECT_ID`, `KINESCOPE_LIVE_PROJECT_ID`, `KINESCOPE_WEBHOOK_LOGIN`, `KINESCOPE_WEBHOOK_PASSWORD`, `KINESCOPE_DRM_CALLBACK_URL`, `KINESCOPE_DRM_AUTH_LOGIN`, `KINESCOPE_DRM_AUTH_PASSWORD`, `KINESCOPE_DRM_JWT_KEY`, `KINESCOPE_ACCOUNT_SETTINGS` (024 lesson video, 024-design §10.5; live broadcasts, 007-design «Environments») |
| compose `.env` | `SMARTCAPTCHA_SITE_KEY` (may be empty)                                                                                                                                                                                                                                                                                                                               |

A name off this list is refused; it joins the list in the PR that needs it (both
tables and the test that pins them equal). The box checks against its installed
entrypoint, which a prod release replaces from its own tree: a name added to the list
is refused until a release that carries the change is live, and is set after it. Values
never carry whitespace or quotes: `api.env` is sourced by bash.

1. **Once per box: the intake certificate.** ds-api-prod's certificate is committed
   as `infra/deploy/keys/api-secret-recipient.pem` (SHA-256
   `98:9A:5D:E1:D4:2F:53:98:83:99:3D:01:41:60:00:C3:80:98:8D:E7:38:50:64:77:4B:02:56:DB:DD:8B:61:C1`,
   pinned in `tools/deploy/data-secret.test.mjs`); without it `pnpm prod:api-secret`
   refuses. `gh workflow run data-secret.yml --ref main -f box=api -f action=recipient`
   prints it: ds-api-prod generates its intake key pair on the first call (root 0600
   under `/etc/ds-platform/secret-intake/`, never printed, never leaves the box) and the
   run log prints the certificate and its SHA-256 fingerprint. A rebuilt box generates
   a new pair: dispatch it again and commit the new certificate and its fingerprint.
2. **Encrypt the lines** on the workstation, from a file that holds exactly the lines
   to set:

   ```bash
   pnpm prod:api-secret <live sha> < lines.txt   # e.g. TELEGRAM_BOT_TOKEN=… / LIFECYCLE_IMPACT_TOKEN_SECRET=<generate>
   ```

   `NAME=<generate>` has the box generate the value of a generatable name
   (`AUDIT_IDENTIFIER_PEPPER`, `LIFECYCLE_IMPACT_TOKEN_SECRET`, `SIGN_IN_RECORD_KEY`)
   that is absent or empty; the value is never printed. A
   name that already has a value is refused — to replace it, pass the new value. It
   prints one base64 line and the dispatch command; the line is good once, for that
   SHA, for 6 h, exactly as the data box's. Delete `lines.txt` afterwards.

3. **Apply it on the owner's word**, as for an env-change redeploy, with the live
   prod SHA:
   `gh workflow run data-secret.yml --ref main -f box=api -f action=apply -f sha=<live sha> -f owner_quote="<the owner's words>" -f ciphertext=<the line>`.
   Refused while any `ds-prod-*` unit runs (a release, a redeploy, a rollback, a
   rotation), ds-api-prod decrypts, checks the names and value shapes, and runs the
   durable unit `ds-prod-<sha12>-api-secret`: each changed file backed up, the lines
   replaced (an absent one appended; mode and owner kept), every container recreated
   on the live images as a redeploy does, then the api must answer `/v1/health` at
   the live SHA and `/v1/ready` with every check `ok` (Postgres, pgvector, object
   storage — the prod smoke's reading), so a broken `DATABASE_URL` is caught even
   though liveness stays green. A failed recreate, health or readiness check puts
   both files back and recreates again; the run ends red. The check proves the
   process, its SHA, and DB and storage reachability. It does not prove the IdP
   client credentials, the SMS and mail providers or a Telegram token: nothing
   exercises them at startup, so a wrong value surfaces on first use (a sign-in,
   a code delivery, a bot update) and is changed again through this path. The run log carries names and status lines
   only. No separate redeploy is needed: the unit recreated the stack.

   After a successful apply the same run re-bundles the recovery keys: its jobs
   `recovery-bundle` and then `recovery-check` call `recovery-custody.yml` (RECOVERY.md
   §2), so the bundle carries the new lines and both boxes read `MATCH` before the run
   ends. A red bundle or check turns the run red; a cancelled one (grey: a newer
   pending `prod-observe` run replaced it in that concurrency group) leaves the run
   cancelled. Neither rolls anything back — the applied values stay live; dispatch `recovery-custody.yml` `recovery-bundle`, then
   `recovery-check`, once the cause is fixed.

Evidence is the green run (apply, bundle and check jobs) and `/v1/health`, never a value.

## Apply order

> **Steps 5–8 + 10 are what the prod release driver runs** on every release
> (Actions `deploy-prod.yml`; `pnpm deploy:prod` is the break-glass path under
> `breakglass`) — they are documented here as the manual fallback + the record
> of what the pipeline does on the box. Steps 1–4, 6 (secrets), and 9 (Zitadel first-boot) are
> **first-time provisioning**, run once by hand.

1. **Prereqs:** `cp .env.example .env` and set `TWC_TOKEN` (an account-level Timeweb
   token; project-scoped tokens do not exist). Confirm/create the `ds-platform`
   Timeweb project and set `project_id`. Generate deploy SSH keypairs and set the
   `*_ssh_pubkey_path` + real pubkeys in `cloud-init/*.yaml`; the owner's break-glass
   public keys at `*_breakglass_ssh_pubkey_path` (#2984).
2. **Value-preflight (BEFORE `plan`/`apply`).** Attribute-shape `validate`-green
   does NOT cover value-level availability — enumerate these from the **live
   provider API** (not a repo mapping), else you learn them via failed applies:
   - **VPC region:** `twc_vpc.location` is only offered in `ru-1 / ru-3 / de-1 /
nl-1` — **NOT `ru-2`** (Novosibirsk has no private network). RF-only (152-ФЗ)
     ⇒ `ru-1` (SPb) or `ru-3` (Moscow). Cheapest RF VPC-capable 4/8/80 = `id2581`
     (ru-1, 1485₽); `id4803` (ru-3, 1800₽).
   - **Availability-zone code:** SPb = `spb-3` (NOT `spb-1`), Moscow = `msk-1`,
     Novosibirsk = `nsk-1`. A fixed RF preset also works with the AZ **omitted**
     (bbm's ru-1 host sets none). Query `GET /api/v1/presets/servers`.
   - **Free capacity:** a valid region/zone can still return `no_free_node` (409)
     at apply — check the account panel / retry / pick an available region before
     committing. (2026-07-02: ru-1/2581 hit `no_free_node`; MSK-1 was available.)
3. **Provision:** from `terraform/`: `set -a; . ../.env; set +a` then
   `terraform init && terraform validate && terraform plan`. Provider attribute
   shapes are resolved & `validate`-green against `timeweb-cloud` v1.7.1 (twc_vpc
   uses a region `location`; firewalls bind via `link {id,type="server"}`; servers
   join the VPC via a `local_network {id,ip,mode}` block — DSO-100 2026-07-02).
   Review the plan (region/preset/cost) before `apply`.
4. **DNS (manual, at Beget — the zone is NOT at Timeweb):** point A-records
   `api.` / `academy.` / `id.` / `admin.` / `new.` / `login.doctor.school` at the
   `api_prod_public_ip` output (`admin.` is the wave-1 addition — Wave-1 apply
   order step 2; `academy.` is the portal host per #1171; `new.` is the doctor
   storefront's temporary host, #1723 — owner-gated and deliberately LAST, see
   the roll-out section; `login.` is the sign-in host, #3171). Those six are the intended public
   record set — the pre-#1171 portal host is being retired in #1173 (its Caddy
   vhost is already gone from this tree; its A-record is deleted by hand, see the
   cutover section's retirement marker below).
   Root `doctor.school` A-record is untouched. Email records (MX/SPF/DKIM/DMARC)
   are already live (memory `reference_doctor_school_email_dns`).
5. **Get the committed `main` source onto both boxes.** (Since #2981 the api-prod
   images are not built from this tree — they are pulled from the registry, see
   «Container registry»; the tree carries compose files and configs.)

   > **DSO-100 on-box finding:** deploy keys are **disabled org-wide** for
   > `doctor-school` (GitHub Free org policy; no REST API to toggle, and enabling it
   > changes security posture for every repo in the org). So the deploy-key clone
   > below does **not** work as written. Instead, ship the committed `origin/main`
   > tree over the already-trusted SSH channel — no credential ever lands on a prod
   > box, and the build is identical (`.git`/`.github` are `.dockerignore`d, the
   > builds run no git command, so an archive == a shallow clone for build purposes):
   >
   > ```bash
   > # from the workstation (repo root), for EACH box (api-prod and data-prod):
   > git archive --format=tar.gz --prefix=ds-platform/ origin/main \
   >   | ssh <box> 'rm -rf ~/ds-platform && tar xzf - -C ~'
   > ```
   >
   > Original (blocked) deploy-key path, kept for when org deploy keys are enabled:
   > `ssh-keygen -t ed25519 -f ~/.ssh/ds-deploy -N ''` → `gh repo deploy-key add
~/.ssh/ds-deploy.pub --title ds-<box> --repo doctor-school/ds-platform` →
   > `GIT_SSH_COMMAND='ssh -i ~/.ssh/ds-deploy -o IdentitiesOnly=yes' git clone
--depth 1 git@github.com:doctor-school/ds-platform.git ~/ds-platform`.

   Both boxes need the tree: api-prod runs its compose and configs from it (the
   images are pulled in step 8);
   data-prod builds the Postgres + pgbackrest images from `infra/deploy/compose/data-prod/`
   (and the api-prod compose bind-mounts `infra/dev-stand/sms-aero-adapter/server.mjs`).

6. **Secrets (out-of-band).** Provision `/etc/ds-platform/{api,zitadel}.env` on
   api-prod and `/etc/ds-platform/data.env` on data-prod, root:root `0600`, from the
   templates (`infra/deploy/*.env.example`). App/runtime secrets are never committed
   and never produced by Terraform (spec §5.4). The **same `ds` DB password** goes in
   all three (`DATABASE_URL` / `ZITADEL_DATABASE_*_PASSWORD` / `POSTGRES_PASSWORD`).

   ```bash
   sudo install -d -m 700 /etc/ds-platform
   sudo install -m 600 ~/ds-platform/infra/deploy/api.env.example  /etc/ds-platform/api.env     # api-prod
   sudo install -m 600 ~/ds-platform/infra/deploy/zitadel.env.example /etc/ds-platform/zitadel.env  # api-prod
   sudo install -m 600 ~/ds-platform/infra/deploy/data.env.example /etc/ds-platform/data.env    # data-prod
   # …then edit each to fill REAL values (openssl rand -hex 32 for pepper / cipher pass;
   #    exactly 32 chars for ZITADEL_MASTERKEY: openssl rand -hex 16).
   ```

   **DD-6 — the pgBackRest bucket from Terraform.** On the workstation, in
   `infra/deploy/terraform/`:

   ```bash
   terraform output -raw pgbackrest_bucket_full_name   # → PGBACKREST_REPO1_S3_BUCKET
   terraform output -raw pgbackrest_s3_hostname        # → PGBACKREST_REPO1_S3_ENDPOINT
   ```

   The outputs `pgbackrest_s3_access_key` / `pgbackrest_s3_secret_key` (the one
   secret class in `tfstate`) are the **account's main S3 user**: every bucket of the
   account returns the same key, and it can delete versions, change the lock and
   delete buckets. It never goes on a box. It is used only to configure the bucket
   and to create the restricted user (both below), and to read the bucket after host
   loss ([`RECOVERY.md`](./RECOVERY.md) §2.3). Every call below runs on the
   workstation with the main key in the AWS CLI's environment
   (`AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY`), never on the command line.

   **The bucket lock (once, after the bucket exists and before data-prod first comes
   up).** Irreversible: versioning can never be suspended and the lock can never be
   removed, so it needs the owner's word. The `twc` Terraform provider has no
   resource for versioning, Object Lock, lifecycle or IAM, so these are S3 API calls,
   in this order (the lock before versioning fails with `InvalidBucketState`):

   ```bash
   B=<bucket-full-name>; S3='--endpoint-url https://s3.twcstorage.ru --region ru-1'
   aws s3api put-bucket-versioning --bucket "$B" $S3 \
     --versioning-configuration Status=Enabled
   aws s3api put-object-lock-configuration --bucket "$B" $S3 \
     --object-lock-configuration '{"ObjectLockEnabled":"Enabled","Rule":{"DefaultRetention":{"Mode":"COMPLIANCE","Days":8}}}'
   aws s3api put-bucket-lifecycle-configuration --bucket "$B" $S3 \
     --lifecycle-configuration file://lifecycle.json
   ```

   `lifecycle.json` carries **all three** rules, because a put replaces the whole
   set: dropping `abort-incomplete-multipart` fires BBM's `S3BackupLifecycleMissing-ds`
   (`sidorovanthon/bbm` `infra/monitoring/grafana/provisioning/alerting/rules.yaml`,
   group `s3-backups-ds`).

   ```json
   {
     "Rules": [
       {
         "ID": "abort-incomplete-multipart",
         "Prefix": "",
         "Status": "Enabled",
         "AbortIncompleteMultipartUpload": { "DaysAfterInitiation": 7 }
       },
       {
         "ID": "noncurrent-versions-2d",
         "Prefix": "",
         "Status": "Enabled",
         "NoncurrentVersionExpiration": { "NoncurrentDays": 2 },
         "Expiration": { "ExpiredObjectDeleteMarker": true }
       },
       {
         "ID": "recovery-bundle-keep-90d",
         "Prefix": "recovery-bundle/",
         "Status": "Enabled",
         "Expiration": { "Days": 90 }
       }
     ]
   }
   ```

   Why 8 days, the protection of pre-lock objects and the pgBackRest version floor:
   [`RECOVERY.md`](./RECOVERY.md) §1.4 «repo1 is one bucket at one provider». Both data-prod images
   (`compose/data-prod/postgres` and `pgbackrest`) pin pgBackRest 2.60.0.

   **The restricted pgBackRest S3 user.** The box's `PGBACKREST_REPO1_S3_KEY` /
   `PGBACKREST_REPO1_S3_KEY_SECRET` are the access key of an additional S3 user,
   `ds-data-prod-pgbackrest`, created with the IAM API on the S3 endpoint:

   ```bash
   E='--endpoint-url https://s3.twcstorage.ru'
   aws iam create-user --user-name ds-data-prod-pgbackrest $E
   aws iam create-access-key --user-name ds-data-prod-pgbackrest $E   # → data.env KEY / KEY_SECRET
   aws iam put-user-policy --user-name ds-data-prod-pgbackrest $E \
     --policy-name pgbackrest-repo-no-version-delete --policy-document file://policy.json
   ```

   `policy.json`:

   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       {
         "Sid": "List",
         "Effect": "Allow",
         "Action": ["s3:ListBucket", "s3:ListBucketVersions"],
         "Resource": "arn:aws:s3:::ds-prod-pgbackrest"
       },
       {
         "Sid": "Repo",
         "Effect": "Allow",
         "Action": [
           "s3:GetObject",
           "s3:GetObjectVersion",
           "s3:PutObject",
           "s3:DeleteObject"
         ],
         "Resource": "arn:aws:s3:::ds-prod-pgbackrest/pgbackrest/*"
       },
       {
         "Sid": "Bundles",
         "Effect": "Allow",
         "Action": ["s3:GetObject", "s3:GetObjectVersion", "s3:PutObject"],
         "Resource": "arn:aws:s3:::ds-prod-pgbackrest/recovery-bundle/*"
       }
     ]
   }
   ```

   The policy names the bucket itself: it is written per bucket by design, so a new
   bucket gets its own copy with its own name.

   On ds-data-prod this key is checked to list the repository and read `backup.info`
   and `recovery-bundle/<box>/latest.json`, and is refused (403) listing
   `ds-prod-uploads`, suspending versioning and deleting the lifecycle. In production
   it runs WAL archive-push, `pgbackrest check` and the `recovery-bundle` upload.
   Proven on the pilot user with the same policy: the full pgBackRest cycle
   (stanza-create, check, archive-push, backup, expire, point-in-time info/restore),
   and a 403 on deleting a version, writing outside the two prefixes, changing
   versioning, lifecycle, lock or bucket policy, deleting the bucket, touching any
   other bucket, and every IAM call.

   **The read-only uploads S3 user for BBM's offsite copy (#4263).** The offsite copy
   of `ds-prod-uploads` (the api's user uploads, `twc_s3_bucket.uploads`) is made by
   BBM's offsite engine (`sidorovanthon/bbm` `infra/backup-offsite`,
   `bbm-offsite ds-uploads`) on the BBM host `hermes-prod-tw`, never on a DS box
   (RECOVERY.md §3.7). That engine reads
   the bucket with the access key of an additional S3 user,
   `bbm-offsite-ds-uploads-read`, created with the same IAM API. IAM calls need
   `--region ru-1`; without it the CLI stops with «You must specify a region»:

   ```bash
   E='--endpoint-url https://s3.twcstorage.ru --region ru-1'
   aws iam create-user --user-name bbm-offsite-ds-uploads-read $E
   aws iam create-access-key --user-name bbm-offsite-ds-uploads-read $E   # → the handover file below
   aws iam put-user-policy --user-name bbm-offsite-ds-uploads-read $E \
     --policy-name ds-uploads-read-only --policy-document file://policy.json
   ```

   `policy.json`:

   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       {
         "Sid": "List",
         "Effect": "Allow",
         "Action": ["s3:ListBucket"],
         "Resource": "arn:aws:s3:::ds-prod-uploads"
       },
       {
         "Sid": "Read",
         "Effect": "Allow",
         "Action": ["s3:GetObject"],
         "Resource": "arn:aws:s3:::ds-prod-uploads/*"
       }
     ]
   }
   ```

   Checked on creation (2026-12-03): the key lists the bucket and reads its objects,
   and is refused (403 AccessDenied) `PutObject`, `DeleteObject` and
   `put-bucket-versioning` on `ds-prod-uploads`, listing the other bucket
   `ds-prod-pgbackrest`, and the IAM call `list-users`; the policy grants nothing
   else, so other buckets and IAM calls fall outside it too. A leaked key therefore
   exposes the uploads to reading but cannot change or delete them.

   The key is handed over on the owner's workstation only: the operator writes it to
   `~/.secrets/bbm-storage/ds-uploads-read.env` (mode 0600) as
   `DS_UPLOADS_S3_ENDPOINT`, `DS_UPLOADS_S3_REGION`, `DS_UPLOADS_S3_BUCKET`,
   `DS_UPLOADS_S3_KEY` and `DS_UPLOADS_S3_KEY_SECRET`, and BBM installs it from
   there on the BBM host that runs the copy (`/etc/bbm/offsite/ds-uploads.src.env`,
   root 0600); the engine reads only that host file. It never enters GitHub, a DS box or a
   committed file. The account's main
   S3 key (the Terraform `*_s3_access_key` outputs), which these IAM calls run under,
   never leaves the workstation either.

   **Rotating or revoking it.** `aws iam create-access-key` for the same user (as
   above), write the new pair into the handover file, let BBM pick it up and confirm a
   copy run with it, then delete the old one:

   ```bash
   aws iam delete-access-key --user-name bbm-offsite-ds-uploads-read --access-key-id <old id> $E
   ```

   To revoke the access
   altogether, delete its access keys and then the user (`aws iam delete-user-policy`,
   `aws iam delete-user`); the offsite copy then stops at its last run.

   **Rotating the box's pgBackRest S3 key** (release path, no break-glass key and no
   hand-run `docker compose` on data-prod — #4068; release pipeline spec §5
   «Data-prod verbs.» → `secret-apply`). A new key comes from `aws iam
create-access-key` on the operator's workstation, as above. The values never enter
   GitHub: the workstation encrypts them to ds-data-prod's intake certificate, and only
   the box holds the key that decrypts them.

   1. **Once per box: the intake certificate.** ds-data-prod's certificate is committed
      as `infra/deploy/keys/data-secret-recipient.pem` (SHA-256
      `D4:56:5D:BE:30:52:CE:88:3D:8E:1E:C0:B5:1A:61:94:2D:1A:45:DF:82:17:A8:9E:F8:20:58:79:AB:9F:D7:4C`,
      pinned in `tools/deploy/data-secret.test.mjs`); without it `pnpm prod:data-secret`
      refuses. `gh workflow run data-secret.yml --ref main -f action=recipient` prints
      it: ds-data-prod generates its intake key pair on the first call (root 0600 under
      `/etc/ds-platform/secret-intake/`, never printed, never leaves the box) and the run
      log prints the certificate and its SHA-256 fingerprint. A rebuilt box generates a
      new pair: dispatch it again and commit the new certificate and its fingerprint.
   2. **Encrypt the new values** on the workstation, from a file that holds exactly the
      lines to set (only the `BOXES.data` names of `tools/deploy/data-secret.mjs`):

      ```bash
      pnpm prod:data-secret <live sha> < new-key.txt   # PGBACKREST_REPO1_S3_KEY=… / PGBACKREST_REPO1_S3_KEY_SECRET=…
      ```

      It prints one base64 line and the dispatch command. The line is good once, for
      that SHA, for 6 h: the box refuses another SHA, and keeps the `createdAt` + nonce
      of the last rotation whose verdict stands (applied or rolled back), refusing any
      ciphertext not newer than it — a captured line cannot put a revoked key back.
      The stderr fingerprint must equal the one of step 1. Delete `new-key.txt`
      afterwards.

   3. **Apply it on the owner's word**, with the live prod SHA:
      `gh workflow run data-secret.yml --ref main -f action=apply -f sha=<live sha> -f owner_quote="<the owner's words>" -f ciphertext=<the line>`.
      In Environment `production` and a concurrency group of its own (never the
      release's, whose one pending run it could cancel), refused while any `ds-prod-*`
      unit runs, ds-data-prod decrypts, checks the names and value shapes, and runs the
      durable unit `ds-prod-<sha12>-data-secret`: `data.env` backed up, exactly those
      lines replaced or appended (root:root 0600), postgres + pgbackrest recreated with data-up's
      command on the recorded image overlay (`.postgres-artifacts.json`, so the guard
      reads the recorded images and the next release passes `postgres-verify`), then
      `repo-check.sh` (`stanza-create` + `check` on repo1 under the default config, and on each
      offsite repo it is given by number under that repo's own config, #4298). A failed check puts the backup back, recreates
      again and fails the run: the old key keeps working. The backup is removed either
      way. A run whose job died is re-dispatched with the same inputs once the unit has
      ended (while it runs, the apply is refused) and within the 6 h:
      the box answers «already applied» for the last applied line, starts nothing, and
      the run reads the unit's recorded verdict and closes the attempt.
   4. The same run then re-bundles: its jobs `recovery-bundle` and then
      `recovery-check` (`recovery-custody.yml`) store the new `data.env` in the bundle
      and read `MATCH` on both boxes. A red or cancelled (grey) bundle or check rolls
      nothing back — the
      new key stays live; dispatch `recovery-custody.yml` with `recovery-bundle`, then
      `recovery-check`, once the cause is fixed.

   Once the apply run is green (all three jobs), revoke the previous key on the
   operator's workstation with the account main key (never on the box):

   ```bash
   E='--endpoint-url https://s3.twcstorage.ru'
   aws iam list-access-keys --user-name ds-data-prod-pgbackrest $E
   aws iam delete-access-key --user-name ds-data-prod-pgbackrest $E --access-key-id <old>
   ```

   When the previous key was the account main key (the first move to the restricted
   user), there is no user key to revoke: removing it from the box ends its exposure
   there. Rotating the main key itself is a separate account-level action that affects
   every bucket, and is not part of this procedure.

   **Adding or rotating an offsite pgBackRest repo** (#3670: repo2 IDrive e2 SG2,
   repo3 Onidel bbm-sydney — the same release path as above). The buckets
   (`bbm-ds-pgbackrest`, versioning, noncurrent lifecycle 35 d; Object Lock 30 d, its
   mode per provider: IDrive e2 GOVERNANCE, Onidel COMPLIANCE) and
   their keys belong to the provider-side owner; this box only writes to them. A repo
   is on only while `data.env` holds all four of its names: until then the box runs
   repo1 alone, so a release may ship before the names exist.

   1. The provider-side owner writes the repo's lines to a file, the cipher pass as
      `<generate>` (a supplied pass is refused, so it never exists at the provider):

      ```text
      PGBACKREST_REPO2_S3_KEY=…
      PGBACKREST_REPO2_S3_KEY_SECRET=…
      PGBACKREST_REPO2_S3_ENDPOINT=s3.ap-southeast-2.idrivee2.com
      PGBACKREST_REPO2_CIPHER_PASS=<generate>
      ```

      repo2's endpoint is exactly `s3.ap-southeast-2.idrivee2.com`: the tunnel
      carries that name («repo2 through the tunnel» below). For repo3 the lines read
      `PGBACKREST_REPO3_…`, and its endpoint is the bare host[:port] its provider
      assigned.

      and pipes it into `pnpm prod:data-secret <live sha>` (step 2 above). For a key
      rotation only the key pair lines go in; `<generate>` over a held pass is refused.

   2. **Apply it on the owner's word** (step 3 above). The box appends the absent names
      and generates the pass (never printed). The pgbackrest
      sidecar derives each enabled repo's own config,
      `/etc/pgbackrest/offsite/repoN/pgbackrest.conf`, and its WAL spool from its env at
      start (`pgbackrest-offsite.sh`: `pgbackrest.conf` without repo1, plus the
      `#offsite:` and `#repoN:` lines). The repo never joins repo1's config: PostgreSQL
      archives to repo1 alone and spools each segment for the offsite repos, and the
      sidecar's pusher carries the spool to them (RECOVERY.md §1.4, #4298). The
      unit's verdict is `repo-check.sh <N>…`. It first waits (up to 600 s) for the
      sidecar's start-up to end: the recreated sidecar's entrypoint runs its own
      `stanza-create` on repo1 and on each offsite repo that is on, taking the same
      stanza lock. It writes two markers: `/tmp/ds-pgbackrest.repo1-started` once
      repo1's `stanza-create` and `check` are over, then `/tmp/ds-pgbackrest.started`
      once each offsite repo's `stanza-create` is over too, an offsite repo that failed
      included (`startup-wait.sh`, #4340, #4347; before it, the verdict lost that lock
      with `[050]` and rolled back a valid repo). The verdict and `backup.sh … offsite`
      (the unit's first offsite full) wait for the second marker. A repo1
      `backup.sh full|incr` (the release's backup step) takes repo1's lock alone, so
      it waits for the first only: an offsite `stanza-create` hanging on an
      unreachable provider never holds it back.
      Then the configs again, then `stanza-create`
      (a no-op on a valid stanza) and `check` on repo1, and on only the offsite repos
      whose names this rotation changes under their own configs (an offsite `check`
      waits up to its `archive-timeout` for the pusher), never an untouched one, so a
      repo1 key rotation never fails on an offsite outage. When the verdict stands for a repo
      the rotation turned on, the unit takes that repo's first full backup itself
      (`backup.sh full offsite <N>`, printed as `the first full backup to repo<N>`); if
      it fails, the unit says so and the 04:30 offsite job takes one (an incremental
      with no full is a full). A failed verdict puts the previous `data.env` back and
      the repo is off again.
   3. Read `docker compose exec -T -u postgres pgbackrest /usr/local/bin/pgbackrest-repo.sh <N> info`
      (ds-read): the new repo's stanza has status ok and one full backup.
   4. The apply run's jobs `recovery-bundle` and then `recovery-check` bundle the new
      pass, which until then exists only in `data.env`. From then on every bundle is
      also stored in each offsite repo's bucket (RECOVERY.md §2).

   **A failed first enable** keeps the generated pass. `stanza-create` may already have
   written that repo's info files under the new pass before the verdict failed, and
   Object Lock keeps them. So the rollback restores the previous `data.env` plus the
   generated `PGBACKREST_REPO<N>_CIPHER_PASS` line, without the key pair or endpoint:
   the repo stays off. **Retry** with the key pair and endpoint lines only. A
   `<generate>` line over the held pass is refused, and the retry's `stanza-create`
   finds the info files it can read. Bundle again (step 4) once the retry stands.
   **Last resort**, when the repo's files and the held pass still disagree (for
   example info files written under a pass lost outside this procedure): give the
   repo a new path, `repo<N>-path` in its `#repo<N>:` lines of `pgbackrest.conf`,
   through a normal PR and release, then retry with the key lines. `stanza-create`
   writes a new stanza there under the held pass, which no object at that path has
   seen. Never delete the locked objects at the old path: they expire under the
   bucket's own lock and lifecycle.

   The release gate reads repo1 only (`postgres-artifact-probe.py`: `info --repo=1`),
   and so does the migration rehearsal's archive check. An offsite repo's state is a
   stderr line of the probe (`offsite repo<N>: <status>`), never a refusal; the probe
   and the `backup-info` verb read each offsite repo that is on under its own config
   (`pgbackrest-repo.sh <N> info`), as repo1's config names repo1 alone. WAL reaches
   an offsite repo through its spool and the sidecar's pusher, never through the
   `archive_command` (RECOVERY.md §1.4, #4298): while an offsite repo is down repo1
   keeps every segment and `pg_wal` does not grow; that repo's spool grows up to its
   cap (`DS_OFFSITE_SPOOL_MAX`, 512 segments), past which the oldest are dropped,
   named in `offsite-spool/repo<N>.gap`, and that repo's PITR restarts at its next
   backup. A repo1 outage still grows `pg_wal` up to `archive-push-queue-max`
   (16 GiB), where pgBackRest drops the queue to keep PostgreSQL up, until the next
   full. Offsite backups run weekly full / daily incremental (`crontab`), 35-day
   retention, bundled (`repoN-bundle=y`, #4489: a far object store is bound by request
   count, so small files go into objects of up to 20 MiB from each repo's next full;
   repo1 stays unbundled). Every restore, any repo, runs with `process-max=4` from
   `pgbackrest.conf`'s `[global:restore]`; backups keep 2. Each backup takes only its own repo's lock (`--repo=1` / `--repo=<N>`),
   so an offsite backup still running at 06:00 never blocks repo1's incremental.
   The offsite buckets lock a version once, at upload, for 30 days: the sidecar's
   `lock-extend.py` (cron, daily 05:47 MSK) extends every current version of each
   offsite repo that is on back to 30 days once it has under 25 left, in the
   bucket's own mode, never shortening; it keeps locked every noncurrent version
   younger than `retention-full` + the full interval + 2 (44 days) too, and counts a
   delete marker or overwrite over a version younger than 35 days as an anomaly,
   except what pgBackRest itself rewrites in place or cleans up from a backup that
   never completed and BBM's key-onboarding self-test objects at the bucket root
   (`onboard-selftest-*`, `policy-selftest-*`; RECOVERY.md §1.4, #4281, #4586). Its `lock-extend: repo=N success=…`
   line per repo goes, flushed as that repo ends, to the container log only (Loki;
   `cron-log.sh`, #4646), read key-free in Loki (prod-incident-response.md §4 «Loki»).
   Alerting on per-repo backup age, archive failures and `pg_wal` growth is #3671.

   **repo2 through the tunnel** (#4287). IDrive e2 drops connections from RU source
   addresses, and every packet ds-data-prod sends leaves through the `twc_router` NAT
   (RU, «first-boot egress» below). So repo2's traffic leaves through an SSH local
   forward to the relay host, which is outside RU and belongs to the BBM side (the
   relay's owner): `94.198.221.20:22`, user `deploy`.
   - **The tunnel.** The compose service `repo2-tunnel` runs the certified pgbackrest
     image (its `openssh-client`) with `compose/data-prod/repo2-tunnel/tunnel.sh`:
     `ssh -N -L 0.0.0.0:443:s3.ap-southeast-2.idrivee2.com:443 deploy@94.198.221.20`,
     the relay's host key pinned in `repo2-tunnel/known_hosts` (`StrictHostKeyChecking=yes`,
     no trust on first use), keepalives every 15 s (a dead relay ends the session
     within 45 s), `ExitOnForwardFailure=yes`, and a loop that reconnects after 10 s,
     doubling to a 300 s cap, and from 10 s again once a session held 60 s. A relay
     that refuses the key (before its line is added, after a NAT address change, a
     revoked key) then sees one attempt per 5 minutes from the NAT address every VPC
     machine shares, not one per 10 s that a ban on the relay would answer for all of
     them. Docker's `unless-stopped` restarts a crashed container. Every bring-up (the
     release's `data-up` step and the data-secret unit) starts it with
     `--force-recreate` (#4390): the service bind-mounts the directory
     `compose/data-prod/repo2-tunnel`, a release deletes the previous tree, and a
     container compose left running would keep the deleted, empty directory, with no
     `known_hosts` and no `tunnel.sh`. The container holds no state, so recreating it
     loses nothing.
   - **The relay's host key.** `repo2-tunnel/known_hosts` pins the relay's ed25519 host
     key, `SHA256:9gxL0VpC5PAy/UJY56z6Do6D46BTEWRmGSzBmsh/UWo`
     (`ssh-keygen -lf infra/deploy/compose/data-prod/repo2-tunnel/known_hosts`). The
     pinned line was compared against the Tech Lead's own `known_hosts` entry for the
     relay host. On the relay, `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` prints
     the fingerprint to compare. A relay host-key change is a PR that replaces this line,
     plus a release. Until that release the tunnel fails closed: ssh refuses the relay
     (`Host key verification failed` in `docker compose logs repo2-tunnel`), and repo2's
     spool grows as in any tunnel outage.
   - **The name.** The service carries the network alias
     `s3.ap-southeast-2.idrivee2.com` on its own compose network
     (`ds-data-prod_repo2-tunnel`). The pgbackrest sidecar is the only other container
     on that network: it is the only container that talks to an offsite repo, because
     PostgreSQL archives to repo1 alone (#4298). The tunnel publishes no port and uses
     no host network, so nothing else on the VPC can reach the forward. The relay
     admits the NAT address, which every VPC machine shares. Inside the sidecar, Docker
     DNS resolves IDrive's name to the tunnel, so `PGBACKREST_REPO2_S3_ENDPOINT` stays
     `s3.ap-southeast-2.idrivee2.com` (exactly that, port 443). The TLS session (SNI,
     the certificate check at the default `repo2-storage-verify-tls=y`) and the S3
     signature stay IDrive's end to end. No `repo2-storage-host` is set: pgBackRest
     would use it for the connect, the SNI and the certificate check alike.
   - **The key.** `gh workflow run data-secret.yml --ref main -f box=data -f action=tunnel-key`
     prints the tunnel's public key and its SHA256 fingerprint. The data verb
     `repo2-tunnel-key` (relayed as `data-repo2-tunnel-key prod`) generates the ed25519
     pair on its first call: `/etc/ds-platform/repo2-tunnel/id_ed25519`, root 0600 in
     a root-only 0700 dir. The service mounts that dir read-only, and the private key
     never leaves the box. A later call prints the same pair; a lost or empty `.pub` is
     rebuilt from the private key (`ssh-keygen -y`), never replaced by a new pair the
     relay does not trust. The box cannot see its own egress address from inside: it
     is `terraform output -raw data_prod_egress_ip` (owner-local tfstate).
   - **The relay's key line** (the relay's owner adds it; this repo never configures
     the relay):
     `from="<data_prod_egress_ip>",restrict,port-forwarding,permitopen="s3.ap-southeast-2.idrivee2.com:443",command="/usr/sbin/nologin" ssh-ed25519 <public key> ds-data-prod-repo2`.
     `permitopen` is by name, so the forward's target is the name and the relay
     resolves it. The line limits only where the key's local forwards (`-L`) may
     connect. `port-forwarding` turns remote forwards (`-R`) back on as well, and
     `authorized_keys` has no `permitlisten` value that denies every listen (it takes
     `[host:]port` only, sshd(8)). So the relay's owner also confines the key's user in
     the relay's `sshd_config`:

     ```text
     Match User <the tunnel's user>
         AllowTcpForwarding local
         AllowStreamLocalForwarding no
         PermitListen none
         PermitTTY no
         X11Forwarding no
         AllowAgentForwarding no
     ```

     `AllowTcpForwarding local` refuses every `-R`, and `PermitListen none` refuses
     every listen request on top of it; the key line's `permitopen` still bounds the
     `-L` target (sshd_config(5)). The block applies to every key of that user, so a
     dedicated user is better than `deploy`. Moving to one is a PR that changes
     `relay=` in `tunnel.sh` (and this section), plus a release, before the key line
     moves to that user.

   - **When it runs.** `data-up` (every release) and the data-secret rotation unit
     start the tunnel only once its key exists (`repo2-tunnel: no key yet` otherwise).
     The service has its own compose profile, `repo2-tunnel`, so a compose command
     that names no service (`create`, `up -d`, «Apply order» step 7, RECOVERY.md §4)
     leaves it out, and a box without the key still raises postgres, redis and the
     sidecar; the tunnel's network is created with the sidecar. Both box paths name the
     service, which activates its profile:
     `docker compose -f compose.yml -f .postgres-artifacts.json up -d --no-build --pull never --no-deps --force-recreate repo2-tunnel`.
     A `down` that names no service leaves the running tunnel (and its network) in
     place: name it (`docker compose stop repo2-tunnel`) to stop it.
     The rotation unit starts it before its check, so a rotation that turns repo2 on
     checks it through the tunnel. Postgres and pgbackrest never depend on it. Nobody
     waits on it, and a tunnel Docker cannot start is a WARNING line, never a failed
     release or rotation. While the tunnel or the relay is down, repo2's spool grows
     (cap and gap marker above) and repo1 is unaffected.
   - **Order of turning repo2 on.** (1) A release ships this. (2) The operator
     dispatches `tunnel-key` and hands the relay's owner the public key, its
     fingerprint and `data_prod_egress_ip`. (3) The relay's owner adds the key line
     and the `Match` block.
     (4) The provider-side owner issues the IDrive key and pipes the repo2 lines
     (`PGBACKREST_REPO2_S3_ENDPOINT=s3.ap-southeast-2.idrivee2.com`) into
     `pnpm prod:data-secret`. Its apply on the owner's word starts the tunnel, and its
     verdict `repo-check.sh 2` runs `pgbackrest-repo.sh 2 check` through it.
   - **Reading it.** `pnpm prod:read` host-state prints
     `offsite repo2 s3.ap-southeast-2.idrivee2.com: <state> http=<code|->`. The host
     probe connects to the tunnel container's address on its network and keeps IDrive's
     name for TLS, so it takes pgBackRest's path. `tunnel-down` means the container
     is not running; then no direct probe is made. `docker compose logs repo2-tunnel`
     (ds-read) shows each reconnect. The recovery bundle's repo2 copy goes through the
     tunnel the same way (`ds-recovery offsite-via`). With the tunnel down, that copy
     fails by a fixed reason, never by a direct write; repo1's copy stands.
   - **The drop drill** (#4413). `gh workflow run prod-observe.yml --ref main -f verb=repo2-tunnel-drill`,
     then `pnpm prod:read <run-id>`, proves the reconnect loop key-free. Refused while
     a release step runs on either box, while a repo2 offsite backup runs in the
     sidecar (`a repo2 backup is running`: the cron's 04:30 MSK `backup.sh full|incr
offsite` or the rotation's first full reaches IDrive only through the tunnel, so
     a drop would fail it — on a Sunday, the week's repo2 full), and unless repo2's
     probe reads `reachable`, it
     sends `TERM` to the `ssh` child inside `ds-data-prod-repo2-tunnel-1` (never the
     container, never `tunnel.sh`), then probes every 2 s until repo2 leaves
     `reachable` and comes back, bounded at 480 s (the first reconnect is due after
     10 s). While the container runs with its ssh down nothing listens on its 443, so
     the drop reads `tcp-refused`, not `tunnel-down`. The answer is the timeline (drop,
     first unreachable state, `tunnel.sh`'s `ssh exited <rc>; reconnecting in <d> s`
     line, reachable again) and `pg_stat_archiver.failed_count` before and after;
     the verdict is `PASS` only when repo2 came back within the bound, the reconnect
     line was logged and the count did not grow (repo1's archive-push never noticed).
     `prod-observe` prints the verdict word only and fails on `FAIL`. With no
     backup in flight, a drop costs repo2's WAL pusher one retry from its spool; a restore from repo2 alone
     (`verb=rehearse-restore -f repo=2`, RECOVERY.md §3.6) then shows the archive whole.

   **Bundle the irreplaceable keys** before you leave this step: dispatch
   `recovery-custody.yml` with `recovery-bundle`, then `recovery-check`. A later change
   through `data-secret.yml` `action=apply` re-bundles in its own run; any other change
   to these files needs the same dispatch. `PGBACKREST_REPO1_CIPHER_PASS`, `ZITADEL_MASTERKEY`,
   `PGBACKREST_REPO2_CIPHER_PASS`, `PGBACKREST_REPO3_CIPHER_PASS`, `SIGN_IN_RECORD_KEY` and
   `AUDIT_IDENTIFIER_PEPPER` cannot be regenerated without
   losing the data they bind → [`RECOVERY.md`](./RECOVERY.md) §2.

7. **Bring up data-prod FIRST** (DB/Redis/backup). `VPC_IP` = data-prod's private
   address (`var.data_prod_private_ip`, default `192.168.0.10`) — the published
   ports bind to it, never `0.0.0.0`:

   > **DSO-100 on-box findings (both apply to every `docker compose` call below and
   > in steps 8–9):**
   >
   > - The `env_file`s are `root:root 0600`; the docker-compose **CLI reads them as
   >   the invoking user**, so the `deploy` user gets `permission denied`. Run every
   >   compose command as **`sudo docker compose …`** (the daemon already runs as
   >   root). `sudo` strips inline env vars, so pass `VPC_IP` via a **`.env` beside
   >   `compose.yml`**, not `VPC_IP=… sudo docker compose`.

   ```bash
   cd ~/ds-platform/infra/deploy/compose/data-prod
   echo "VPC_IP=192.168.0.10" > .env                     # interpolation var (NOT a secret); sudo strips inline vars
   # BUILDX_NO_DEFAULT_ATTESTATIONS=1 → reproducible image ID, so a re-run doesn't
   # recreate postgres (#486). `sudo VAR=val cmd` (var AFTER sudo) is honored; the
   # `.env` route above is only for compose *interpolation* vars, not the build env.
   sudo BUILDX_NO_DEFAULT_ATTESTATIONS=1 docker compose up -d --build   # pgvector+partman+pgbackrest, redis, pgbackrest sidecar
   sudo docker compose logs -f postgres                  # wait for "database system is ready"
   # pgbackrest sidecar auto-runs `stanza-create` + `check` on start; confirm:
   sudo docker compose logs pgbackrest                   # expect the stanza check to pass
   ```

   > **DSO-100 code defect (BLOCKS backups + WAL archiving):** neither
   > `compose/data-prod/postgres/Dockerfile` nor `compose/data-prod/pgbackrest/Dockerfile`
   > installs **`ca-certificates`**, so the containers have no TLS trust store and
   > pgbackrest's `stanza-create`/`check` **and** Postgres's `archive_command` both
   > fail against `s3.twcstorage.ru` with OpenSSL error 19 (`self-signed certificate
in certificate chain`) — even though the cert is a valid public GlobalSign cert
   > (the host `curl`s it fine). **Fixed:** both Dockerfiles now install
   > `ca-certificates`. On a box first deployed from the pre-fix images, rebuild
   > (`sudo BUILDX_NO_DEFAULT_ATTESTATIONS=1 docker compose up -d --build`) and confirm the pgbackrest stanza check
   > passes and `pg_stat_archiver` failures stop — until then the DB runs but is
   > **unbacked**.

8. **Migrate `ds_prod`, then bring up api-prod.** Migrations run from the one-shot
   `migrate` service (carries drizzle-kit; the runtime image does not), against the
   data-prod DB via `api.env`'s `DATABASE_URL`:

   > **DSO-100 on-box findings (all three fixed in the committed files):**
   >
   > - **`apps/api/Dockerfile` needs `--legacy`:** pnpm's `deploy` refuses a
   >   non-injected workspace (`ERR_PNPM_DEPLOY_NONINJECTED_WORKSPACE`); the deploy
   >   line is now `pnpm --filter=@ds/api deploy --prod --legacy /out`.
   > - **Portal `/v1/*` proxy is baked at BUILD time:** `apps/portal/next.config.ts`
   >   resolves the rewrite destination from `API_PROXY_TARGET` inside `rewrites()`,
   >   which Next evaluates at `next build` and freezes into
   >   `.next/routes-manifest.json` — built without the env, the
   >   `?? "http://localhost:3000"` fallback got frozen in and the portal proxied
   >   `/v1/*` to `127.0.0.1:3000` (ECONNREFUSED) despite a correct runtime env.
   >   Fixed: the portal Dockerfile takes `ARG API_PROXY_TARGET` before the build and
   >   the compose portal service passes `build.args: API_PROXY_TARGET:
http://api:3000`. A portal image built before this fix must be REBUILT.
   > - **`PORT` must not live in the shared `api.env`:** the portal shares `api.env`
   >   as its `env_file`, so a `PORT=3000` line (meant for the api) overrode the
   >   portal Dockerfile's `ENV PORT=3001` → portal bound 3000 → Caddy's
   >   `portal:3001` upstream failed. Fixed: the template carries no `PORT` line (the
   >   api defaults to 3000 in code) and the compose portal service pins `PORT: "3001"`
   >   via `environment:` (which outranks env_file). If a deployed `api.env` still
   >   carries `PORT=3000`, delete that line.

   **First pull the release images and pin `DEPLOY_SHA`** (#2981). The api-prod
   compose has no `build:` and names every `ds-*` image `ds-<image>:${DEPLOY_SHA:?}`,
   so every `docker compose` call below (and in step 9) refuses until the box `.env`
   names a SHA whose six recorded images (five for a SHA that predates `login`) are
   present. On a provisioned box every release (the release driver) does this itself,
   but on a fresh or rebuilt box it cannot run before this step and
   step 9, so do it by hand once. This is the same pull `tools/deploy/lib/registry.mjs`
   performs: the SHA step 5 shipped, the `main` manifest its `main-candidate.yml` run
   recorded, pulled by digest (a commit whose run skipped the images has none, #5178: re-run
   that whole run first). Prerequisite: the pull token is on the box («Container registry»).

   ```bash
   # Workstation, repo root, authenticated gh. SHA = the commit step 5 shipped.
   SHA=$(git rev-parse origin/main)
   # The run's own status also counts its CI and stage, so do not filter by it: the
   # artifact exists only when every image was built and booted.
   RUN=$(gh run list --workflow main-candidate.yml --commit "$SHA" \
     --json databaseId --jq '.[0].databaseId // empty')   # empty → a commit from before #5127: --workflow runtime-images.yml --status success
   gh run download "$RUN" -n "images-$SHA" -D "images-$SHA"   # no such artifact → no recorded images; stop
   # Refuse another commit's or a pr/ manifest; emit one pull-by-digest + tag line per image.
   node -e 'const m = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
     if (m.sha !== process.argv[2] || m.ref !== "main") throw new Error(`manifest ${m.sha} ref ${m.ref}: not the main record of this SHA`);
     for (const [name, ref] of Object.entries(m.images)) console.log(`docker pull ${ref} && docker tag ${ref} ds-${name}:${m.sha}`);' \
     "images-$SHA/images-$SHA.json" "$SHA" > "images-$SHA/pull.sh"
   cat "images-$SHA/pull.sh"   # five lines (api, api-migrate, portal, admin, doctor), each `…@sha256:<digest>`
   # ds-api-prod, as root: log in from the token file (never argv), pull + tag, log out on exit.
   ssh ds-api-prod "sudo sh -ec 'trap \"docker logout ds-platform.registry.twcstorage.ru >/dev/null 2>&1\" EXIT
     docker login ds-platform.registry.twcstorage.ru -u ds-platform --password-stdin < /etc/ds-platform/registry-pull-token >/dev/null
     sh -e'" < "images-$SHA/pull.sh"
   # Pin DEPLOY_SHA in the compose .env, keeping every other line (SMARTCAPTCHA_SITE_KEY, #729).
   ssh ds-api-prod "cd ~/ds-platform/infra/deploy/compose/api-prod && \
     { grep -v '^DEPLOY_SHA=' .env 2>/dev/null; echo DEPLOY_SHA=$SHA; } > .env.new && mv .env.new .env && \
     sudo docker image ls --filter 'reference=ds-*:$SHA'"   # five ds-<image>:<sha> rows
   rm -rf "images-$SHA"
   ```

   ```bash
   cd ~/ds-platform/infra/deploy/compose/api-prod
   # zitadel / zitadel-login / sms-aero-adapter / caddy / centrifugo are upstream images
   # and pull on first use; every ds-* image is the one pulled above.
   sudo docker compose --profile migrate run --rm migrate # applies apps/api/drizzle/*
   # NOTE: do NOT `up -d` the whole stack yet — Zitadel must first-boot ALONE with the
   # FIRSTINSTANCE block set, so the ds-bootstrap PAT exists before zitadel-login
   # (whose PAT bind-mount is fail-closed) and caddy start. See step 9.
   ```

9. **Zitadel bootstrap + OIDC provision (spec §6.1; mirrors `infra/dev-stand/idp/bootstrap.md`).**
   - **First boot only** — the `ZITADEL_FIRSTINSTANCE_*` block MUST be **uncommented
     before Zitadel's very first boot** (start-from-init writes the PAT only while the
     `zitadel` DB is empty; a later uncomment on an already-initialised instance never
     re-fires). So bring **zitadel up alone first**, capture the PAT, **re-comment**
     the block, then `up -d` the rest (DSO-100 ordering fix — the old flow uncommented
     only after a full `up`, missing the PAT window):

     ```bash
     # zitadel.env FIRSTINSTANCE_* uncommented at provisioning time (step 6):
     sudo docker compose up -d zitadel                      # first-init on the empty `zitadel` DB
     # wait until healthy:
     until [ "$(sudo docker inspect ds-api-prod-zitadel-1 --format '{{.State.Health.Status}}')" = healthy ]; do sleep 5; done
     PID=$(sudo docker inspect ds-api-prod-zitadel-1 --format '{{.State.Pid}}')
     sudo cat /proc/$PID/root/pat/pat.txt | sudo tee /etc/ds-platform/idp-bootstrap-pat.txt >/dev/null
     sudo chmod 600 /etc/ds-platform/idp-bootstrap-pat.txt
     # idp-login-client.pat perms are LOAD-BEARING (#866): zitadel-login runs as
     # uid 1001 (`nextjs`), so the copy MUST be owner uid 1001, mode 400. A
     # root:root 600 file bind-mounts fine but is unreadable in the container →
     # service token empty → EVERY cookie-less (cold) login 500s while sessions
     # with existing cookies keep working (9-day silent outage). The compose
     # healthcheck now fails closed on an unreadable PAT, and `pnpm deploy:smoke`
     # drives the cold login surface — but provision it right at the source:
     sudo install -m 400 -o 1001 /etc/ds-platform/idp-bootstrap-pat.txt /etc/ds-platform/idp-login-client.pat
     sudo stat -c '%a %u %n' /etc/ds-platform/idp-login-client.pat  # MUST print: 400 1001 /etc/ds-platform/idp-login-client.pat
     # (idp-bootstrap-pat.txt itself stays 600 root:root ON PURPOSE — its only
     # consumers are ops steps run via sudo, e.g. provision.sh --pat-file below;
     # no container mounts it.)
     sudo sed -i -E 's/^(ZITADEL_FIRSTINSTANCE_)/#\1/' /etc/ds-platform/zitadel.env   # re-comment so a restart never re-inits
     sudo docker compose up -d                              # now the rest: api + portal + sms-adapter + zitadel-login + caddy
     # put IDP_SERVICE_TOKEN=<that PAT> in api.env AFTER DNS + provision.sh (below);
     # pre-DNS, leave it unset so the api boots on its in-memory fake for local smoke.
     # On a live box a new token goes through «Changing an api.env or compose .env line».
     ```

   - **Provision the OIDC app + activate the real providers** (idempotent; SMTP creds
     come from `api.env`, so source it). This grants `IAM_LOGIN_CLIENT`, registers the
     prod redirect URI, and activates the explicitly selected SMTP relay + SMS-Aero
     as the boot providers. Before deploying the SMTP configuration revision, follow
     [Transactional SMTP configuration and controlled activation](./smtp-activation.md)
     for the required provider selection, native readback and rollback (#2116).

     ```bash
     # api.env is root:root 0600 — source it AS ROOT (sudo bash -c): a non-root `.`
     # fails (Permission denied) and silently yields an EMPTY env; provision.sh now
     # rejects real mode with absent creds fail-closed (#902 — the 2026-07-14 incident
     # silently activated Mailpit on prod instead of the real mail.ru relay).
     # Sourcing runs api.env through bash: values with spaces MUST be double-quoted
     # (e.g. SMSAERO_SIGN="SMS Aero"), or the var truncates at the first space and
     # the remainder errors as `command not found`.
     cd ~/ds-platform/infra/dev-stand/idp
     sudo bash -c 'set -a; . /etc/ds-platform/api.env; set +a; \
       IDP_BASE_URL=https://id.doctor.school \
       IDP_REDIRECT_URIS=https://api.doctor.school/auth/callback \
       IDP_POST_LOGOUT_URIS=https://academy.doctor.school,https://new.doctor.school \
       IDP_SIGN_IN_BASE_URI=https://login.doctor.school \
       IDP_BACK_CHANNEL_LOGOUT_URI=https://api.doctor.school/v1/auth/back-channel-logout \
       IDP_ACADEMY_REDIRECT_URI=https://academy.doctor.school/auth/callback \
       IDP_ACADEMY_POST_LOGOUT_URI=https://academy.doctor.school/ \
       IDP_DOCTOR_REDIRECT_URI=https://new.doctor.school/auth/callback \
       IDP_DOCTOR_POST_LOGOUT_URI=https://new.doctor.school/ \
       EMAIL_DELIVERY_MODE=real SMS_DELIVERY_MODE=real \
       ./provision.sh --pat-file /etc/ds-platform/idp-bootstrap-pat.txt'
     # The emitted IDP_CLIENT_ID / IDP_CLIENT_SECRET / IDP_PROJECT_ID go into api.env:
     # on a first build (no release has run yet) edit it as root, then
     # `docker compose up -d api`; on a live box (a re-provision) set them, and a new
     # IDP_SERVICE_TOKEN, with «Changing an api.env or compose .env line» (Release
     # section) on the owner's word — no hand edit, the unit recreates the stack.
     # Step 3.bis also converges the two storefront clients (003 EARS-60, ADR-0015 §4:
     # private_key_jwt, one exact callback + post-logout URI each, base_uri = the
     # sign-in host) and prints IDP_ACADEMY_CLIENT_ID / IDP_DOCTOR_CLIENT_ID — ids
     # only, no key. They stay unused until the storefront sign-in wiring ships (#3006).
     ```

   - **Every release runs this provision step for you (#1997)** — the release
     driver's `prod.mjs --local` run, and the break-glass `pnpm deploy:prod` the same
     way. The converge steps in that script are the managed owner of the prod IdP
     configuration too (login / notification / password-complexity policies, active
     providers, message texts), so the release pipeline owns the run: after `up -d` and before the
     truthful-success verify it executes exactly the command above on api-prod and
     then READS THE POLICY BACK from the instance (`GET
/admin/v1/policies/password/complexity` with the bootstrap PAT, on the box —
     the PAT never leaves it), comparing `minLength` against the `@ds/schemas`
     `PASSWORD_MIN_LENGTH` at the deployed SHA and requiring every character-class
     flag to be `false`. A failed converge or a rejected read-back FAILS the deploy.
     The script is idempotent read-before-write, so with **no `provision.sh` change
     since the last deploy the run is a no-op** — read the stderr converge log:
     exactly the drifted steps print «converged», everything else «already» /
     «ensured». Provisioning is **not** rolled back (`--rollback` re-tags and
     restarts only; converge steps are forward-only).
   - **The manual command above stays the recovery path** — for first-time
     provisioning, for an instance rebuild, and for repairing an IdP whose converge
     failed mid-deploy. Precedent #1994 (2026-09-07), the incident that moved the run
     into the pipeline: #1396 relaxed `@ds/schemas` and the portal hint to length-only
     (003 EARS-36) and added § 8.sexies; the code reached prod (a3ba0c4a) while the
     instance policy stayed the provider default (upper + lower + digit + symbol), so
     every registration with a plain password answered 422 behind «Проверьте
     введённые данные» for 18 days, until this step was re-run by hand.

10. **Verify (definition of done, spec §10).** Drive the auth vertical in the live
    UI (`https://academy.doctor.school`, Playwright): register → **real** verification
    email (mail.ru); email-OTP login; **one supervised paid** SMS-OTP login
    (SMS-Aero); `/me/*` behind a session; valid TLS on every routed hostname; a
    pgbackrest basebackup + WAL in S3 with a restore dry-run (RTO ≤ 2 h).

## IdP admin-access model & login-policy posture (#877)

**Who is admin.** Exactly two Zitadel administrator identities exist, both created
at first-instance init (Apply order step 9, `zitadel.env` FIRSTINSTANCE block):

- **`ds-bootstrap`** (machine user) — the org-owner machine user whose PAT
  (`/etc/ds-platform/idp-bootstrap-pat.txt`, root:root 0600) drives
  `provision.sh` and any ops Admin-API call; provision.sh step 5 additionally
  grants it `IAM_LOGIN_CLIENT`. Its uid-1001/0400 copy
  (`/etc/ds-platform/idp-login-client.pat`) is the zitadel-login service token
  (perms are load-bearing, #866 — see Apply order step 9).
- **`zitadel-admin`** (human) — the console org owner for interactive
  `/ui/console` administration (break-glass; day-to-day changes go through
  provision.sh so posture stays committed + re-runnable).

**Operator access to the product admin app is a PROJECT role, not a Zitadel
manager role.** `platform_admin` is a project role on the OIDC project (seeded
by provision.sh step 2); the admin surface authorizes on that role in the token
(spec §6.4). `event-registrar` (044 EARS-17) and `congress-program-committee`
(046 EARS-26) are further project roles, seeded by the same step and granted the
same way — the registrar authorizes the congress roster surface only, the
programme committee the congress submission registry/card/decision surface only.
`superadmin` and `broadcast_director` (049 EARS-1, EARS-2) are seeded by the same
step too. The registrar and the committee are additionally bound to their event(s) by an `event_role_grants` row
(runbooks in `apps/api/src/registration/README.md` and
`apps/api/src/congress/README.md`). Issue any of them to a user as a user grant,
via the bootstrap PAT (idempotent — re-granting an existing grant is rejected as
a no-change):

```bash
# on api-prod; USER_ID from user search, IDP_PROJECT_ID from provision.sh output
curl -sS -X POST "https://id.doctor.school/management/v1/users/$USER_ID/grants" \
  -H "Authorization: Bearer $(sudo cat /etc/ds-platform/idp-bootstrap-pat.txt)" \
  -H 'Content-Type: application/json' \
  -d "{\"projectId\":\"$IDP_PROJECT_ID\",\"roleKeys\":[\"platform_admin\"]}"
```

Staff access is granted and revoked in the admin section «Доступы»; the
[staff access runbook](../../apps/docs/content/operations/admin-onboarding.md)
covers it, the credential delivery, offboarding and the manual bootstrap of an
environment's first platform administrator.

**Product users must NEVER receive Zitadel manager roles** (`IAM_*`, `ORG_*`,
project-manager memberships): a manager role grants IdP-administration power;
everything a product operator needs rides the `platform_admin` project role.

**Login-policy posture: public self-registration is DISABLED** — encoded in
provision.sh step 8.quater (`allowRegister -> false` on the default login
policy; read-modify-write, idempotent, converges on every provision run) and
asserted by the prod smoke ("register closed" probe,
`tools/deploy/smoke-prod.mjs`). The zitadel-login container caches login
settings in-process — after the FIRST provision run that flips the policy,
`sudo docker compose restart zitadel-login`, or the register form keeps
rendering from the cached settings (verified live, #877). Account creation happens ONLY through the api
BFF (Management API `POST /v2/users/new` with the service PAT), which
`allowRegister` does not gate. Registration-adjacent doors (sweep verdicts the
step prints on every run, #877): `allowExternalIdp` is preserved but **no
external IdP is linked** (idps=0 ⇒ no auto-registration path);
`passwordlessType` authenticates existing users only (no signup path);
`allowDomainDiscovery` routes to register only when `allowRegister` is true;
`allowUsernamePassword` is a login method for existing users, not a creation
door.

## Wave-1 apply order (#729 / DSO-134)

The webinars wave-1 increment onto the already-live 003 stand: admin app
(`admin.doctor.school`), Centrifugo room chat, S3 `uploads` bucket, prod
SmartCaptcha (#186). The repo payload (compose/Caddy/Terraform/env templates) is
apply-ready; the steps below cover **initial provisioning or recovery** — after
them, every `deploy-prod.yml` release covers redeploys (it pulls every recorded
`ds-*` image, admin included, and the migrate step picks up the wave-1
events/rooms migrations like any other). Out-of-band provider resources and
on-box values still have to satisfy the invariants below before each affected
deploy.

> Steps marked **[OWNER-GATED]** are irreversible/paid provider actions or
> product-owner calls — they need an explicit owner "go" (AGENTS.md §6,
> live-infra pre-flight) and are run by / with the owner, never autonomously.

1. **[OWNER-GATED] Terraform S3 delta — `uploads` bucket.** From
   `infra/deploy/terraform/`: `terraform plan` must show exactly **one additive
   resource** (`twc_s3_bucket.uploads`) plus its four outputs — plus the known
   pending `twc_firewall_rule.glitchtip_ingest` (DSO-125, additive, see the
   GlitchTip section). Anything else in the plan = STOP and reconcile first.
   Then `terraform apply` (paid resource, ~79₽/mo at 10 GB base) and capture:

   ```bash
   terraform output -raw uploads_bucket_full_name   # → S3_BUCKET_UPLOADS
   terraform output -raw uploads_s3_hostname        # → S3_ENDPOINT (as https://<host>)
   terraform output -raw uploads_s3_access_key      # → S3_ACCESS_KEY
   terraform output -raw uploads_s3_secret_key      # → S3_SECRET_KEY
   ```

   DD-6 applies: these keys sit in the gitignored tfstate; they go into
   `api.env` by hand, never into a committed file.

2. **[OWNER-GATED] Beget DNS — `admin.doctor.school` A-record.** At Beget (the
   zone is NOT at Timeweb), add the A-record `admin.doctor.school` → the
   existing `api_prod_public_ip` output (same target as `api.`/`academy.`/`id.`).
   Caddy auto-issues the cert on first request once the record resolves — no
   manual cert step.

3. **SmartCaptcha production invariant (#186).** Use the dedicated Yandex Cloud
   resource `ds-platform-prod`; never reuse the localhost-only dev keypair.
   Keep domain validation **ON**. On 2026-09-09 the owner's Yandex Cloud
   console screenshot confirmed `academy.doctor.school` and `new.doctor.school`
   in the `ds-platform-prod` allowed-host list, with domain validation enabled;
   `login.doctor.school` (the sign-in host, #3171) joins that list before its
   release — see §"Sign-in host roll-out";
   `app.doctor.school` was absent. Evidence and verification follow-up:
   [#2117](https://github.com/doctor-school/ds-platform/issues/2117), following
   the September 8 decision to retain bot protection in
   [#1959](https://github.com/doctor-school/ds-platform/issues/1959).
   This confirms the console configuration; it does not by itself prove token
   issuance or successful protected registration/resend on either host. Record
   those live results separately on the linked task.

   A domain-list-only update needs **no rebuild or deploy when the existing
   site/server keys are unchanged**. Creating or replacing the provider resource
   is **[OWNER-GATED]**;
   capture its **site key** (public, runtime env) and **server key** (secret), but
   never print or copy the server key into a repo file, command transcript, or
   issue/PR.

   **Current prod state: bot protection is ON.** On box: `api.env` has
   `BOT_PROTECTION_ENABLED=true` with the `ysc2_` server key, and the compose
   `.env` beside `compose/api-prod/compose.yml` carries the matching `ysc1_`
   site key. One compose var (`SMARTCAPTCHA_SITE_KEY`) feeds both the portal and
   the doctor containers as runtime env, so the state is all-or-nothing across
   `academy.doctor.school` and `new.doctor.school` — it cannot be ON for the
   portal alone. Rate limits are independent of the flag and stay on either way.

   Before a deploy that activates or revalidates bot protection — the
   storefront containers read `SMARTCAPTCHA_SITE_KEY` as runtime env — confirm
   the on-box state without printing either value:

   ```bash
   test "$(sudo grep -c '^BOT_PROTECTION_ENABLED=true$' /etc/ds-platform/api.env)" -eq 1
   test "$(sudo grep -c '^SMARTCAPTCHA_SERVER_KEY=' /etc/ds-platform/api.env)" -eq 1
   test "$(sudo grep -c '^SMARTCAPTCHA_SERVER_KEY=ysc2_' /etc/ds-platform/api.env)" -eq 1
   test "$(grep -c '^SMARTCAPTCHA_SITE_KEY=' ~/ds-platform/infra/deploy/compose/api-prod/.env)" -eq 1
   test "$(grep -c '^SMARTCAPTCHA_SITE_KEY=ysc1_' ~/ds-platform/infra/deploy/compose/api-prod/.env)" -eq 1

   server_pair_id="$(sudo sed -n 's/^SMARTCAPTCHA_SERVER_KEY=ysc2_\([^[:space:]]\{20\}\).*/\1/p' /etc/ds-platform/api.env)"
   site_pair_id="$(sed -n 's/^SMARTCAPTCHA_SITE_KEY=ysc1_\([^[:space:]]\{20\}\).*/\1/p' ~/ds-platform/infra/deploy/compose/api-prod/.env)"
   test -n "$server_pair_id" && test "$server_pair_id" = "$site_pair_id"
   unset server_pair_id site_pair_id
   ```

   [Yandex defines](https://yandex.cloud/en/docs/smartcaptcha/concepts/keys)
   those 20 characters after the `ysc1_` / `ysc2_` prefixes as the shared
   keypair identifier; comparing only that identifier verifies the pair without
   printing the server key.

   The site key is RUNTIME env (#2981 — the images are environment-agnostic):
   the storefront server mounts read it per request, so a key change needs only a
   container recreate at the live SHA (a `deploy-prod.yml` redeploy, below), never a
   rebuild.

4. **Converge the on-box env (out-of-band, root:root 0600).** On api-prod,
   ensure `/etc/ds-platform/api.env` contains the wave-1 blocks from
   `api.env.example`:
   - the Centrifugo triple (`CENTRIFUGO_URL=https://api.doctor.school`,
     `CENTRIFUGO_API_KEY`, `CENTRIFUGO_TOKEN_HMAC_SECRET` — `openssl rand -hex 32`
     each) **plus** their Centrifugo-native duplicates
     (`CENTRIFUGO_HTTP_API_KEY`, `CENTRIFUGO_CLIENT_TOKEN_HMAC_SECRET_KEY` —
     byte-equal to their twins; the centrifugo container reads the same file);
   - the S3 six-key set from step 1 (**mandatory** — with `S3_ENDPOINT` unset
     the api silently fail-opens to in-memory `FakeObjectStorage`, spec §5.4);
   - `BOT_PROTECTION_ENABLED=true` + `SMARTCAPTCHA_SERVER_KEY` from step 3.

   And in the **non-secret** `.env` beside `compose/api-prod/compose.yml` (the
   `DEPLOY_SHA` interpolation file), ensure there is exactly one runtime site
   key entry (compose interpolates it into the portal and doctor `environment:`), preserving every other line:

   ```dotenv
   SMARTCAPTCHA_SITE_KEY=<site-key-from-step-3>
   ```

   **Flipping the toggle (either direction)** goes through «Changing an api.env or
   compose .env line» (Release section, #4153), on the owner's word, at the live
   SHA — no hand edit and no backup by hand: the unit backs both files up, recreates
   every container (the api and the storefronts that read the site key at runtime
   included) and puts both files back if `/v1/health` or `/v1/ready` fails.

   - **OFF** — encrypt `BOT_PROTECTION_ENABLED=false`, `SMARTCAPTCHA_SERVER_KEY=`
     and `SMARTCAPTCHA_SITE_KEY=` (both keys emptied, not commented out); the clients
     then submit tokenless and the api guard stays wired and no-ops (003 design
     §10.1 fallback).
   - **ON** — run the keypair-identifier checks in step 3 first, then encrypt
     `BOT_PROTECTION_ENABLED=true`, `SMARTCAPTCHA_SERVER_KEY=ysc2_…` and
     `SMARTCAPTCHA_SITE_KEY=ysc1_…`.

   ```bash
   pnpm prod:api-secret <live sha> < captcha.txt
   gh workflow run data-secret.yml --ref main -f box=api -f action=apply -f sha=<live sha> -f owner_quote="<owner word>" -f ciphertext=<the line>
   ```

   The live SHA is the one the latest successful production Deployment names
   (`/v1/health` `version` agrees). The path needs a live prod SHA whose box
   entrypoint serves the `api-secret-*` verbs (#4153) and the committed api-box
   certificate; before then, or after a rollback to an older SHA, the flip is a
   break-glass edit of both files followed by the Actions redeploy of the live SHA
   (`gh workflow run deploy-prod.yml --ref main -f mode=redeploy -f sha=<live sha> -f owner_quote="<owner word>"`,
   `tools/deploy/README.md` «Redeploy mode»).

5. **Ship source + pull images.** Ship the merged `origin/main` tree to the boxes
   (Apply order step 5 / a `deploy-prod.yml` release does this), then bring that SHA's
   recorded images (six; five for a SHA that predates `login`; admin included) onto api-prod and pin `DEPLOY_SHA` exactly as
   Apply order step 8 «First pull the release images and pin `DEPLOY_SHA`» does —
   api-prod builds nothing since #2981, and every compose call in steps 6–7 refuses
   without that `.env` line and those images. The captcha site key is runtime env
   (#2981 — no image bakes it); centrifugo is an upstream pull (`centrifugo/centrifugo:v6.10.6`).

6. **One-shot migrations.** The wave-1 events/rooms migrations are ordinary
   Drizzle migrations through the existing one-shot service — no new mechanism.
   (A pgbackrest pre-migrate checkpoint first, per DSO-129 — every release run
   does this automatically.)

   ```bash
   sudo docker compose --profile migrate run --rm migrate
   ```

7. **Bring up the extended stack.**

   ```bash
   sudo docker compose up -d    # adds admin + centrifugo; recreates api/portal on the new images
   sudo docker compose ps       # all healthy; admin :3002 and centrifugo :8000 in-network
   ```

8. **Provision `platform_admin` (spec §6.4).** The admin app's operator access
   rides the `platform_admin` role in prod Zitadel, seeded idempotently by the
   existing dev-stand converge script — the same one that activates the real
   SMTP/SMS providers (Apply order step 9):

   ```bash
   # Same root-sourced invocation as Apply order step 9 (api.env is root:root 0600;
   # a non-root source silently yields an empty env — #902), and the real delivery
   # modes MUST be passed: this converge script also activates the boot SMTP/SMS
   # providers, and the defaults (mailpit/sink) would deactivate the real ones.
   cd ~/ds-platform/infra/dev-stand/idp
   sudo bash -c 'set -a; . /etc/ds-platform/api.env; set +a; \
     IDP_BASE_URL=https://id.doctor.school \
     IDP_SEED_ROLE=platform_admin \
     EMAIL_DELIVERY_MODE=real SMS_DELIVERY_MODE=real \
     ./provision.sh --pat-file /etc/ds-platform/idp-bootstrap-pat.txt'
   # then grant the role to the operator's user (Zitadel console or the script's
   # grant path) — an account WITHOUT platform_admin must be rejected by the
   # admin surface (in-service role-based authz, spec §2.3).
   ```

> **Lead pre-flight before ANY owner smoke (every release, not just wave 1).**
> After deploy + scripted smoke go green, the lead first **drives the release's
> key affordances end-to-end** — everything drivable without owner-only inputs:
> every file-download link actually fetches (2xx, not a raw-S3 `AccessDenied`),
> a write→public-read path (create/publish in admin → appears on the public
> surface), a lifecycle transition → public render reflects it. A public-route
> curl/screenshot sweep + grants check alone is **NOT** a green pre-flight:
> on 2026-07-13 both drivable affordances the lead skipped broke in the owner's
> hands within minutes (#842 unsigned-S3 PDF link, #843 stale live surfaces).
> Only after this pass does the owner get the smoke checklist.
> The deploy and this pre-flight are **ONE atomic unit**: do not dispatch
> `deploy-prod.yml` (or run the break-glass `pnpm deploy:prod`) unless the session has context headroom left to run (or
> dispatch, paying only the ≤30-line verdict) the pre-flight tail in the SAME
> session — prod must never cross a session boundary deployed-but-unverified
> (2026-07-13, the #729 fix redeploy did exactly that).

9. **[OWNER-GATED] Wave-1 smoke (spec §10.7–10.8).** Drive the journey in the
   live UI: a `platform_admin` operator creates a test event (with a program
   PDF upload) via `https://admin.doctor.school` → a doctor registers for it
   from `https://academy.doctor.school` (SmartCaptcha widget live on registration)
   → enters the room → exchanges **live chat** messages (real Centrifugo path,
   wss on `api.doctor.school/connection/websocket`) → fetches the program PDF
   back through the portal. **Real-S3 assertion (mandatory, spec §10.8):**

   ```bash
   sudo docker compose exec api node -e "console.log(process.env.S3_ENDPOINT || 'FAKE-STORAGE!')"
   # must print the Timeweb S3 endpoint — the api fail-opens to FakeObjectStorage
   # when S3_ENDPOINT is unset, and a fake in prod is a silent failure mode.
   ```

   TLS valid on **all five** public hostnames — `api.` / `academy.` / `admin.` /
   `id.doctor.school` plus `new.doctor.school` (the doctor storefront, #1723;
   only after its A-record is live — see
   [Doctor storefront roll-out](#doctor-storefront-roll-out--newdoctorschool-1723)).

## Verify-on-box

The workstation has no Docker, so the following are **build/run-verify-only** on the
first `apply` (report, don't assume green):

- `apps/api/Dockerfile` — `pnpm deploy --prod --legacy /out` resolving the workspace graph,
  offline pnpm startup in the migration image and `node dist/main.js` boot.
- `apps/portal/Dockerfile` — the Next standalone COPY paths (the pinned
  `outputFileTracingRoot` should land the entry at `apps/portal/server.js`).
- `apps/admin/Dockerfile` (#729) — same standalone pattern, entry expected at
  `apps/admin/server.js`; NO `public/` COPY (the app has no public dir — brand
  assets ride the bundle). If a build adds `apps/admin/public/`, add the COPY.
- `compose/api-prod/centrifugo/config.json` (#729) — env-name overrides landing
  (`CENTRIFUGO_HTTP_API_KEY` / `CENTRIFUGO_CLIENT_TOKEN_HMAC_SECRET_KEY`), the
  `/health` check, and a real wss handshake through the Caddy route.
- `compose/data-prod/pgbackrest` — `stanza-create` + `check` succeeding against S3,
  the socket-based backup connection (local `trust`), and a real full/incr + restore.
- `apps/doctor/Dockerfile` (#1723) — same standalone pattern, entry expected at
  `apps/doctor/server.js`, serving on 3004; it DOES carry a `public/` COPY.
- Caddy ACME issuance for all six public hostnames (needs the Beget A-records
  live first — `new.doctor.school` included, #1723; `login.doctor.school`, #3171).

## Requests during a release (#5030)

A release stops an app container before its successor answers. A request that comes in
between waits; it is not refused.

- **The api ends at once.** On SIGTERM it finishes the requests in flight, then closes
  its background loops, database pool and Redis connections (`apps/api/src/api-shutdown.ts`).
- **The api is replaced first, alone**, until healthy (`API_UP` in `tools/deploy/prod.mjs`,
  the step `api up` of a slot), then the storefronts. Stopped together, a storefront would
  wait for reads that only the new api can answer, until Docker kills it after 10 s.
- **The edge waits** up to 30 s for `portal`, `doctor`, `login`, `admin` and `api`:
  `(waits_for_release)` in `api-prod/Caddyfile`, a copy in `stg-infra/Caddyfile`. Only a
  request that never left is repeated, whatever its method; one cut on the way is repeated
  only if it is a GET. A service that is really down answers 502 after the wait.
- **The storefront servers call the api through `api-proxy`**, the same service in
  `api-prod` and in `slot` on `api-prod/api-proxy/Caddyfile`, which waits up to 25 s. It is
  on the project network only, and a release does not touch it. After a change of its
  config put the file's new sha256 into the `ds.config-sha256` label of both compose
  files (`tools/deploy/api-proxy.test.mjs` prints it): the label is what recreates it.
- **A rollback** keeps the compose file on the box, `api-proxy` and its config included.
  An image from before it calls the api directly, as it did.

Limits. An api that is away for more than 10 s outlasts the event and partner pages' own
read timeout (020 EARS-19), and those show their error state. A release that changes a
Caddyfile restarts the edge, and a redeploy of the live SHA recreates every container:
both refuse connections for a moment. `tools/staging/release-probe.mjs` measures a switch.

## Rollback

Two independent failure classes, two independent reverts (DSO-127) — never
conflate them:

- **Bad APP build** (api/portal code regression, healthy DB) → **app-only
  rollback**, no rebuild — the release workflow's rollback mode
  (`tools/deploy/README.md` → «Rollback mode»), or its break-glass twin:

  ```bash
  gh workflow run deploy-prod.yml --ref main -f mode=rollback -f sha=<previous-sha> -f reason="<why>"
  pnpm deploy:prod --rollback <previous-sha>   # break-glass, under `breakglass`
  ```

  It `up -d`s the `ds-*:<sha>` images (kept by retention — the **last 3** SHAs;
  a pruned target is pulled again from its recorded `main`/`hotfix/*` manifest,
  and a target without one refuses), rewrites the `DEPLOY_SHA` `.env`, and
  re-smokes. It does **not** build, migrate, or touch the DB. Manual equivalent on
  the box, only while all recorded `ds-*:<sha>` tags of the target are present (six;
  five for a target that predates `login`)
  (`sudo docker image ls --filter 'reference=ds-*:<sha>'`; otherwise pull them first
  as in Apply order step 8): edit the `DEPLOY_SHA=` line
  in `~/ds-platform/infra/deploy/compose/api-prod/.env` (do NOT `printf … > .env`
  — the file also carries `SMARTCAPTCHA_SITE_KEY`, #729) then
  `sudo docker compose up -d`.

- **Bad MIGRATION** (schema/data corruption) → **pgbackrest restore** to the
  pre-migrate checkpoint (DSO-129 took one right before `migrate`; restore is
  ~23s, RTO ≤ 2h target). On data-prod, with postgres stopped:

  ```bash
  cd ~/ds-platform/infra/deploy/compose/data-prod
  sudo docker compose stop postgres
  sudo docker run --rm --env-file /etc/ds-platform/data.env \
    -v "$PWD/pgbackrest/pgbackrest.conf":/etc/pgbackrest/pgbackrest.conf:ro \
    -v ds-data-prod_pgdata:/var/lib/postgresql/data \
    --user postgres --entrypoint pgbackrest ds-pgbackrest:local \
    --stanza=ds --delta --type=default restore   # or --type=time --target='<pre-migrate ts>'
  sudo docker compose up -d postgres
  ```

  The `ds-pgbackrest` image's own entrypoint ignores its command (it runs
  `stanza-create`, `check` and then `exec cron -f`), so every one-shot pgBackRest call
  overrides it with `--entrypoint pgbackrest --user postgres` and is `--rm`; never run
  that image's default entrypoint for a one-shot command. The `pgbackrest` compose
  service is not used here either: it mounts `pgdata` read-only, and a restore writes
  it.

  A PITR `--type=time` target rewinds to just before the bad migration using the
  continuously-archived WAL. Confirm with `pgbackrest --stanza=ds info`.

Host loss (a box or its `/etc/ds-platform` gone), the CI key custody and the restore
proof: [`RECOVERY.md`](./RECOVERY.md).

## Prod migration rule — expand/contract

**All prod DB migrations MUST be backward-compatible (expand/contract).** A
migration may only **add** (nullable columns, new tables, new indexes
`CONCURRENTLY`), never **destructively rename/drop** in the same release as the
code that stops using the old shape. The reason is the rollback contract above:
an **app-only rollback** (`--rollback <sha>`) swaps the app image **without**
touching the DB, so the previous app build must still run against the
already-migrated schema. Sequence a removal across **two** deploys — expand
(add + dual-write/read) ships and beds in, then contract (drop the old) ships
only once no rolled-back app version can need it. This keeps app rollback a
one-command, no-DB-rollback operation and reserves the pgbackrest restore for
genuine data corruption, not routine reverts.

## Portal host cutover — `app.` → `academy.doctor.school` (#1171)

The portal's public host is `academy.doctor.school`. The cutover ran on
2026-08-03; retiring the legacy host entirely was approved on 2026-08-15 (#1173)
and lands in two halves. The repo half is merged — the Caddy vhost, the
Centrifugo origin, the legacy Zitadel post-logout URI and the smoke probe are
gone from this tree. The captcha list no longer includes `app.doctor.school`
(owner screenshot, 2026-09-09, #2117); the other live retirement steps are not
reverified by that evidence. The original manual, owner-gated sequence is:
delete the Beget `app` A-record → verify it no longer resolves → remove
`app.doctor.school` from the `ds-platform-prod` SmartCaptcha allowed-domains →
re-run the Zitadel `PUT` with the reduced URI set → the Caddy/Centrifugo edits
apply at the next `deploy:prod`. Full statement of both halves: the retirement
marker at the end of this section. What follows is the recorded procedure for
moving the portal host. Steps 1 and
2 are out-of-band console state (Beget DNS, Yandex Cloud SmartCaptcha) and MUST
land **before** the deploy that adds the vhost: pointing the new name at a host
that still answers as something else, or a captcha whose allowed-domain list omits
the new host, breaks registration for every user at once.

**Every signed-in user is logged out by a host cutover** — expected, not a fault.
The session cookie is `__Host-`-prefixed, therefore host-only: it does not travel
across a host change, so anyone signed in re-authenticates on the new host
(a user sitting in a live webinar room lands on `/login?returnTo=…`). Do **not**
cut over during a scheduled webinar.

**Precondition — step 1 (DNS) must be verified live BEFORE the deploy step runs.**
The Caddyfile vhost rides in whichever release happens first, for any
unrelated feature. Until the new name resolves to api-prod, that deploy silently
sends every portal user to whatever else answers on that name. Do not deploy on
an unverified step 1.

Order — steps run in sequence; **do not reorder 4 and 5** (the reason is in 5):

1. **[OWNER-GATED] Beget DNS — REPOINT, not an add.** `academy.doctor.school`
   is **not a free name**: it currently holds a `CNAME → cname.vercel-dns.com`
   serving the «OrtoBio School × Doctor.School» sponsorship landing on the
   owner's Vercel. A CNAME and an A-record cannot coexist at the same name, so
   this is a delete-then-add, and it **evicts that landing from this hostname**.

   Owner-approved (2026-08-03, decision recorded on
   [#1171](https://github.com/doctor-school/ds-platform/issues/1171)):
   «Лендинг остаётся только на тех. домене — там была временная презентация» —
   the landing keeps living on its own `*.vercel.app` technical domain (owner's
   Vercel account, outside this repo), and `academy.` is released to the portal.
   Nothing on the Vercel side needs deleting; only the DNS record here moves.

   There is **no Beget API access in our tooling** (`~/.ds-platform/.env.local`
   holds no Beget credentials) — these are manual owner-side console steps:

   1. Beget DNS console → zone `doctor.school` → **delete** the `academy`
      CNAME record (`cname.vercel-dns.com`).
   2. **Add** A-record `academy` → `77.233.220.222` (the `api_prod_public_ip`
      terraform output — re-read it rather than trusting this literal).

   Then **verify propagation before proceeding** — Caddy issues the cert on
   first request, so a deploy that runs while the old CNAME is still cached
   yields an ACME failure, not a working vhost:

   ```bash
   nslookup academy.doctor.school 8.8.8.8   # must return A 77.233.220.222,
   nslookup academy.doctor.school 1.1.1.1   # NOT a cname.vercel-dns.com alias
   ```

   Both resolvers must show the A-record before step 4. Beget's zone TTL governs
   how long the stale CNAME lingers; re-check rather than assuming.

2. **[OWNER-GATED] SmartCaptcha allowed domains.** Bot protection is **live on
   prod** (#186, completed 2026-08-06). This repo **mandates** domain validation
   **ON** for the `ds-platform-prod` resource — that is the wave-1 invariant
   recorded in the SmartCaptcha production invariant above. The owner's console
   screenshot confirmed it on 2026-09-09 (#2117); this is console evidence, not
   a successful protected-auth check. The allowed-domains list is load-bearing:
   a portal host missing
   from it fails every protected auth action — registration included — for every
   user at once. In the Yandex Cloud console, **add the new
   host before the deploy that adds its vhost**, and remove a host only once it is
   fully retired. Post-#1173 the list is `academy.doctor.school` (the legacy
   `app.doctor.school` entry is dropped as part of the retirement, after its DNS
   record is gone) plus, from #1723, `new.doctor.school` — the doctor storefront
   reads the same SmartCaptcha site key as runtime env. The site key is
   unchanged either way, so **no rebuild is needed** for this step alone.

3. **Zitadel URI set — re-pass EVERY URI, not just the new one.** `provision.sh`
   sends ONE full-object `PUT` on `oidc_config`: the payload it builds carries
   both `redirectUris` and `postLogoutRedirectUris`, so the PUT **replaces** both
   arrays — it is idempotent, not additive. Any URI you omit is deleted, and
   `IDP_REDIRECT_URIS` falls back to a `http://localhost` default that `devMode:true`
   happily accepts, so the run **reports success while prod's OIDC callback is
   gone** and every login fails with a redirect_uri mismatch. Sourcing `api.env`
   does not save you: it defines `IDP_REDIRECT_URI` (singular, the api's own
   callback), never the plural `IDP_REDIRECT_URIS` the script reads.

   Run exactly this — every variable spelled out, no partial invocation:

   ```bash
   cd ~/ds-platform/infra/dev-stand/idp
   sudo bash -c 'set -a; . /etc/ds-platform/api.env; set +a; \
     IDP_BASE_URL=https://id.doctor.school \
     IDP_REDIRECT_URIS=https://api.doctor.school/auth/callback \
     IDP_POST_LOGOUT_URIS=https://academy.doctor.school,https://new.doctor.school \
     EMAIL_DELIVERY_MODE=real SMS_DELIVERY_MODE=real \
     ./provision.sh --pat-file /etc/ds-platform/idp-bootstrap-pat.txt'
   ```

   Then **verify the callback survived** before moving on. The failure is silent,
   so read the set back **from Zitadel** — the api container's own
   `IDP_REDIRECT_URI` (from `api.env`) is NOT the registered set: `provision.sh`
   never reads or writes it, so it prints the expected string whether or not the
   `redirectUris` array was just clobbered. Query the management API with the same
   PAT the provision script uses:

   ```bash
   sudo bash -c 'set -a; . /etc/ds-platform/api.env; set +a; \
     PAT="$(cat /etc/ds-platform/idp-bootstrap-pat.txt)"; \
     APP_ID="$(curl -sS -X POST \
       "https://id.doctor.school/management/v1/projects/${IDP_PROJECT_ID}/apps/_search" \
       -H "Authorization: Bearer ${PAT}" -H "Content-Type: application/json" \
       -d "{\"queries\":[{\"nameQuery\":{\"name\":\"ds-platform-dev\",\"method\":\"TEXT_QUERY_METHOD_EQUALS\"}}]}" \
       | jq -r ".result[0].id")"; \
     curl -sS "https://id.doctor.school/management/v1/projects/${IDP_PROJECT_ID}/apps/${APP_ID}" \
       -H "Authorization: Bearer ${PAT}" \
       | jq ".app.oidcConfig | {redirectUris, postLogoutRedirectUris}"'
   ```

   `redirectUris` MUST contain `https://api.doctor.school/auth/callback`. If it
   shows `http://localhost:...` instead, the PUT clobbered it — re-run the command
   above with every variable present before going further. (App name = `IDP_APP_NAME`,
   default `ds-platform-dev`; adjust if the prod app was provisioned under another name.)

   Finally, **drive one real login through the host that is live right now** — not
   the new one: its vhost does not exist until step 4's deploy, so a login attempt
   there proves nothing about this step.

   What this step actually buys: registering the portal host in
   `postLogoutRedirectUris` is forward-looking hygiene — nothing in `apps/api` or
   `apps/portal` currently sends `post_logout_redirect_uri` or calls `end_session`. The **real** risk of
   the step is the redirect-URI clobber above, which is why the full command is
   spelled out rather than a one-flag delta.

4. **Deploy.** `pnpm deploy:prod` ships the Caddyfile (the portal vhost) and the
   Centrifugo origin allowlist, then compares both running single-file mounts
   with the shipped files. Only a stale consumer is restarted,
   and both mounts are verified afterward (#1175). No manual SSH restart is
   required. When the Centrifugo config changed, its restart drops open sockets;
   clients reconnect.

   Then confirm the new host actually serves over a valid cert:

   ```bash
   curl -sSI https://academy.doctor.school/ | head -1   # 200/3xx over valid TLS
   pnpm deploy:smoke                                    # PORTAL_HOST already academy.
   ```

5. **External blackbox probe — retarget it, in the `bbm` repo.** The portal's
   availability probe is **not** derived from this repository and no CI guard here
   can see it. Skipping this step is what left the probe on `app.doctor.school` for
   the twelve days after #1171 and turned the #1173 retirement into a firing
   `ExternalHttpProbeFailed` (`tenant=ds` → «DS Мониторинг»), 2026-08-15 10:02 UTC.

   Edit the **SSOT**, not the box: `sidorovanthon/bbm` →
   `infra/monitoring/prometheus/prometheus.yml`, the `tenant: ds` block — both the
   target URL and the `service:` label. `~/monitoring-deploy` on `mon-prod-tw` is a
   deployed copy (rsync + `scripts/02-deploy.sh`); an edit made there alone is lost
   on the next deploy and silently diverges from the SSOT in the meantime.

   Ships and verifies as:

   ```bash
   scp infra/monitoring/prometheus/prometheus.yml mon-prod-tw:~/monitoring-deploy/prometheus/prometheus.yml
   # validate with the version actually deployed there, not a pinned one
   ssh mon-prod-tw 'set -a; . ~/monitoring-deploy/.env; set +a
     docker run --rm -v ~/monitoring-deploy/prometheus/prometheus.yml:/tmp/p.yml:ro \
       --entrypoint promtool prom/prometheus:$PROMETHEUS_VERSION check config /tmp/p.yml'   # SUCCESS
   ssh mon-prod-tw 'cd ~/monitoring-deploy && docker compose restart prometheus'
   # read the new target back — 1 = serving; allow one scrape interval
   ssh mon-prod-tw 'curl -s http://127.0.0.1:9090/api/v1/query \
     --data-urlencode "query=probe_success{tenant=\"ds\"}"'
   ```

   `restart` is required, not cosmetic: Prometheus on `mon` runs **without**
   `--web.enable-lifecycle`, so `POST /-/reload` is unavailable. Expect the retired
   host's series to linger for up to 5 minutes after the restart — a restart emits
   no staleness markers, so the old series ages out of the lookback window rather
   than disappearing at once. Read the alert state from Grafana
   (`/api/alertmanager/grafana/api/v2/alerts`), **not** from Prometheus: its
   `rule_files` is empty, so `/api/v1/alerts` there is always empty.

   Ordering: after step 4. A probe retargeted before the deploy points at a host
   that has DNS but no Caddy site block yet — it goes red for the length of the
   gap and reports the cutover as broken while it is merely unfinished.

**Legacy-host retirement (#1173, approved 2026-08-15).** The old host was kept for
12 days as a path-preserving 301 so already-delivered verification/OTP e-mails
(which carry a real expiry clock, and which mail clients cache) kept resolving. The
owner then approved removing the domain **entirely**. Accepted consequence: a
bookmark or an old e-mail link on the legacy host becomes a dead name (DNS
failure), not a redirect.

> **Landing in two halves — the live half may still be pending.** The repo half is
> merged: the Caddy vhost, the Centrifugo origin, the legacy post-logout URI in the
> documented `provision.sh` command, and the `legacy portal 301` smoke probe are
> removed from this tree. The live half is manual and owner-gated, in this order:
> delete the Beget `app` A-record → verify it no longer resolves → remove
> `app.doctor.school` from the `ds-platform-prod` SmartCaptcha allowed-domains →
> re-run the Zitadel `PUT` with the reduced URI set → the Caddy/Centrifugo edits
> apply at the next `deploy:prod`. The owner's 2026-09-09 screenshot (#2117)
> confirms the captcha-list removal only; it does not reverify DNS, Zitadel or
> the deployed proxy configuration. Delete this marker once all are verified.

Retiring a portal host in future follows the same shape: repo config first, then
DNS, then the captcha domain list, then the Zitadel `PUT`, then the deploy — and
then the blackbox probe (step 5). The probe is last and easiest to forget, and it
is the one step whose omission is silent at the time and loud two weeks later: the
retired host keeps answering until DNS is actually removed, so a stale probe stays
green and the miss surfaces only when the name dies.

## Doctor storefront roll-out — `new.doctor.school` (#1723)

`apps/doctor` is the doctor-facing storefront of the two-storefront topology
(ADR-0015 §2–§4). It launches on the **temporary** host `new.doctor.school`; the
root `doctor.school` cut-over is a separate later step, gated on data migration
and the retirement of the old site (owner decision on epic #1430, 2026-08-26).
The root A-record is **not** touched here.

The repo half is merged with #1723: the `doctor` compose service (image
`ds-doctor:<sha>`, `PORT=3004` pinned explicitly per the DSO-100 portal incident,
`/`-healthcheck, `depends_on: api`, and `doctor` added to `caddy.depends_on`), the
Caddy vhost `new.doctor.school → doctor:3004`, `ds-doctor` as a first-class member
of `pnpm deploy:prod` (build, pre-swap boot probe, truthful-success verify,
retention, app-only rollback) and a `new.doctor.school` render + TLS probe in
`pnpm smoke:prod`.

**`new.doctor.school` is a free name** — this is an ADD, not a repoint like the
`academy.` cutover — but the ordering constraint is identical: Caddy issues its
certificate over ACME **HTTP-01**, so a vhost for a name that does not resolve to
`api-prod` fails issuance rather than producing a working site. Steps 1 and 2 are
out-of-band console state and MUST land **before** the deploy that adds the vhost.

**Until the step-1 A-record is live, the doctor smoke probes are switched OFF.**
`tools/deploy/smoke-prod.mjs` registers a `new.doctor.school` render probe and a
TLS probe; against a name that does not resolve both fail, `smoke:prod` exits 1
and `tools/deploy/prod.mjs` `die()`s at the smoke gate — which would turn every
**unrelated** `pnpm deploy:prod`, and every `--rollback`, RED for a DNS reason
during the window this section's step-5 sequencing deliberately creates. Set
`PROD_DOCTOR_HOST` **empty or to `skip`** and both probes print a loud `SKIP`
line instead:

```bash
PROD_DOCTOR_HOST=skip pnpm deploy:prod     # or --rollback, or pnpm smoke:prod
```

The switch is an operator flag, not a code default: with `PROD_DOCTOR_HOST`
unset the probes run against `new.doctor.school`, so once the A-record is live
nobody has to remember to turn them back on — they are on unless someone opts
out. Deliberately an explicit switch rather than a live DNS lookup: a lookup
would race ACME issuance and make «is prod healthy» non-deterministic.

No user is logged out by this roll-out: nothing about `academy.doctor.school`
changes, and the two hosts hold **separate** `__Host-ds_session` cookies by
specification (ADR-0001 §6) — one account across both is delivered by OIDC silent
re-auth against the single Zitadel identity, never by widening a cookie.

Order:

1. **[OWNER-GATED] Beget DNS — add the A-record.** In the `doctor.school` zone at
   Beget (the zone is not at Timeweb and this tooling holds no Beget credentials —
   §4), add `new` → `77.233.220.222` (`api_prod_public_ip`). Verify it is live
   from two resolvers **before** deploying:

   ```bash
   nslookup new.doctor.school 8.8.8.8   # must return A 77.233.220.222
   nslookup new.doctor.school 1.1.1.1
   ```

2. **[OWNER-GATED] Yandex Cloud SmartCaptcha — allowed domains.** Add
   `new.doctor.school` to the `ds-platform-prod` SmartCaptcha resource's
   allowed-domains list. **Completed by the owner, confirmed by the 2026-09-09
   console screenshot (#2117):** both `academy.doctor.school` and
   `new.doctor.school` are listed and domain validation is ON. No rebuild or
   deploy is needed for this domain-only change when the keys are unchanged.
   Successful live registration/resend remains a separate verification result.
   The doctor container reads the same PUBLIC
   site key as the portal (`SMARTCAPTCHA_SITE_KEY` in the `.env` beside
   `compose/api-prod/compose.yml`, runtime env since #2981), so a missing domain
   entry makes the registration widget inert while the page still renders green.

3. **Zitadel post-logout URI — re-pass EVERY URI.** `provision.sh` sends one
   full-object `PUT` that **replaces** both `redirectUris` and
   `postLogoutRedirectUris`; anything omitted is deleted. Run exactly this — the
   `IDP_REDIRECT_URIS` value is unchanged (the callback is the api's own and is
   host-independent) but MUST be re-passed in the same call:

   ```bash
   cd ~/ds-platform/infra/dev-stand/idp
   sudo bash -c 'set -a; . /etc/ds-platform/api.env; set +a; \
     IDP_BASE_URL=https://id.doctor.school \
     IDP_REDIRECT_URIS=https://api.doctor.school/auth/callback \
     IDP_POST_LOGOUT_URIS=https://academy.doctor.school,https://new.doctor.school \
     EMAIL_DELIVERY_MODE=real SMS_DELIVERY_MODE=real \
     ./provision.sh --pat-file /etc/ds-platform/idp-bootstrap-pat.txt'
   ```

   Then read the set back from Zitadel's management API (the api container's own
   `IDP_REDIRECT_URI` is NOT the registered set — see the Portal host cutover
   section's read-back snippet for the exact query).

4. **Deploy.** `pnpm deploy:prod` builds `ds-doctor:<sha>` alongside the other
   three, boot-probes it before the swap, and restarts Caddy because the
   bind-mounted `Caddyfile` is stale (#1175 — `RUNTIME_CONFIG_SERVICES` already
   covers `caddy`; no manual SSH restart). Then:

   Deploy with the doctor probes **still skipped** if step 1 has not been
   verified yet, then flip them on once the host is routed:

   ```bash
   PROD_DOCTOR_HOST=skip pnpm deploy:prod           # window before the DNS flip
   # …after step 1 is verified from two resolvers:
   pnpm deploy:prod                                 # probes on (default)
   curl -sSI https://new.doctor.school/ | head -1   # 200/3xx over valid TLS
   pnpm smoke:prod                                  # doctor / + TLS probes included
   ```

   **Mail links:** no api mail carries a link (runtime contract above), so
   nothing in them needs re-pointing.

5. **Release-gate sequencing.** Both `apps/doctor` routes are still `deferred` in
   `tools/lint/prod-surface-manifest.yaml` and #1440's "no public placeholder on
   prod" criterion binds: the compose/Caddy/tooling work above may land at any
   time, but the **DNS flip (step 1) happens only once the release-3 surfaces
   (017/019/020/021) are product-ready**. Gate #1704 sequences that.

## Sign-in host roll-out — `login.doctor.school` (#3171)

`apps/login` is the one sign-in host both storefront OIDC clients carry as their
Login V2 `base_uri` (ADR-0015 §4; 003 EARS-60..71). The repo half lands with
#3171: the `login` compose service (image `ds-login:<sha>`, `PORT=3005`,
`/healthz`-healthcheck, `depends_on: api`, in `caddy.depends_on`), the Caddy vhost
`login.doctor.school → login:3005`, `ds-login` as a first-class member of
`pnpm deploy:prod` (build, digest manifest, retention, rollback), the api's
sign-in-host env (`IDP_SIGN_IN_BASE_URI`, `SIGN_IN_{ACADEMY,DOCTOR}_LOGIN_URL` in
compose; `IDP_{ACADEMY,DOCTOR}_CLIENT_ID` written into the compose `.env` from the
pre-swap IdP converge's read-back) and a `/healthz` + TLS probe in `pnpm smoke:prod`.

Like `new.` this is an ADD of a free name, and the same HTTP-01 ordering applies:
the out-of-band steps below MUST be done **before** the release that carries the
vhost. They are tracked as that release's prerequisite Issue (`Release-requires:`
on #3171's PR). Unlike `new.`, the smoke has **no** operator opt-out to bridge a
missing record: `PROD_LOGIN_HOST=skip` is set by `prod.mjs` only for a deploy
target that ships no `ds-login` image (an older rollback target, #1896).

1. **[OWNER-GATED] Beget DNS — add the A-record** `login` → `77.233.220.222`
   (`api_prod_public_ip`). Verify from two resolvers before the release:

   ```bash
   nslookup login.doctor.school 8.8.8.8   # must return A 77.233.220.222
   nslookup login.doctor.school 1.1.1.1
   ```

2. **[OWNER-GATED] SmartCaptcha allowed host.** Add `login.doctor.school` to the
   `ds-platform-prod` resource's allowed-host list (domain validation stays ON; the
   site/server keys are unchanged, so no rebuild). The form's captcha is the same
   `SMARTCAPTCHA_SITE_KEY` the storefronts use.

3. **[OWNER-PLACED] `SIGN_IN_RECORD_KEY` in `/etc/ds-platform/api.env`** (root:root
   `0600`, template `api.env.example`): `openssl rand -base64 32`, generated on the
   box, never in git or chat. A release whose target ships `ds-login` refuses
   before any box change unless the line is set — the runtime-env check
   («Runtime env refusal» below, #1468) reports `SIGN_IN_RECORD_KEY (absent)` and
   never reads the value out.
   Evidence: that count, e.g.
   `ssh api-prod "sudo grep -c '^SIGN_IN_RECORD_KEY=' /etc/ds-platform/api.env"` → `1`.
   `IDP_ACADEMY_CLIENT_KEY`, `IDP_DOCTOR_CLIENT_KEY` and `INTERNAL_API_TOKEN` (003
   EARS-62) are **tool-written** — never by hand, never into `api.env` (the portal and
   doctor load the whole `api.env`; that wider exposure is #3258): the pre-swap IdP
   converge (provision.sh step 3.bis.2) keeps or mints them into the root-only
   `/etc/ds-platform/api-sign-in.env` (`IDP_SECRET_ENV_FILE`, loaded by the api alone)
   and writes the same `INTERNAL_API_TOKEN`, alone, into the root-only
   `/etc/ds-platform/internal.env` (`IDP_INTERNAL_ENV_FILE`, loaded by the portal and
   doctor, which call `INTERNAL_API_URL=http://api-proxy:3000`, compose.yml). It logs key ids
   only; before the swap the deploy counts the names per file, checks the token is equal
   in both and that `api.env` carries no client key — values never leave the box.

4. **Deploy.** `pnpm deploy:prod` — Caddy restarts on the stale bind-mounted
   `Caddyfile` (#1175), issues the `login.` certificate on first request, and the
   smoke probes `https://login.doctor.school/healthz` (200 `ok`) + TLS.

5. **Monitoring.** The mon-prod-tw blackbox targets live in the `bbm` repo
   (`infra/monitoring/`, see «Мониторинг» below), not here: add
   `login.doctor.school/healthz` (`probe_scope=app_health`) there after step 4.

The edge keeps every app cookie host-only (ADR-0015 §4 req 4): no vhost adds or
rewrites a `Set-Cookie` `Domain`. The storefronts' `ds-theme` preference cookie is
set by the storefront itself for the parent domain — a display preference, not an
auth cookie. The api's storefront-server-only prefix `/v1/internal` answers 404 on
every public vhost (ADR-0015 §4 req 2).

## Build-cache GC on `api-prod` (#1419)

**Since #2981 nothing is built on `api-prod`**: a release pulls the recorded
registry digests (see «Container registry»), so a deploy adds no BuildKit cache and
the post-deploy `buildx prune` step is gone from `tools/deploy/prod.mjs`. What
remains is the cache the on-box builds left behind, reclaimed once by hand
(`sudo docker buildx prune -af` on ds-api-prod after the first pulled release), and
the daemon-level cap below, which stays as a harmless backstop.

History: when `api-prod` built the `ds-api` / `ds-portal` / `ds-admin` / `ds-doctor`
images on the box, every deploy added 1–3 GB of BuildKit cache; it reached
**54.6 GB / 77% disk** before the 2026-08-21 manual cleanup dropped the box back to
28%. (SHA-tagged _images_ were already bounded — `prod.mjs` keeps the last 3 tags per
repo, DSO-127 — the _build cache_ was the unbounded half.)

| Layer                                                 | Where                     | Applies                                       |
| ----------------------------------------------------- | ------------------------- | --------------------------------------------- |
| Daemon GC — `builder.gc.defaultReservedSpace: "10GB"` | `/etc/docker/daemon.json` | continuously, in dockerd, deploy or no deploy |

The figure is kept equal to the stage box's cap (`BUILD_CACHE_RESERVED_SPACE` in
`tools/staging/slot.mjs`, which still prunes after a converge); YAML cannot import a
JS constant, so the cloud-init value is kept in sync by hand.

`defaultReservedSpace` is the modern (docker 28+) spelling, matching the
`--reserved-space` CLI flag. **Validated on `ds-api-prod`
(docker 29.6.1) on 2026-08-21: `sudo dockerd --validate --config-file …` returns
`configuration OK` for BOTH `defaultReservedSpace` and the legacy
`defaultKeepStorage`.** The modern key is chosen for forward-compatibility, not
because the legacy one is rejected.

**`cloud-init/api-prod.yaml` writes `daemon.json` only on box (re-)creation.** It
never retro-applies to a running box — the live `api-prod` was provisioned before
this policy existed, so its daemon still has no `builder.gc` block. With nothing
built on the box any more, that gap no longer grows; the one-time apply below is
optional.

**One-time apply on the EXISTING box.** Restarting dockerd restarts every
container — do it in a deploy window, not during traffic. Brief downtime of the
whole stack (api, portal, Caddy, Zitadel) is expected; there is no way to reload
`builder.gc` without a daemon restart.

`/etc/docker/daemon.json` is **absent** on the live box (verified 2026-08-21), so
this creates it — there is no existing daemon config to merge with. Stage the
candidate in `/tmp` and **validate it there first**: a malformed
`/etc/docker/daemon.json` stops dockerd from starting, so the file must never
land at its real path unvalidated.

```bash
ssh ds-api-prod
# 0. Confirm the premise still holds — expect "no daemon.json".
sudo test -f /etc/docker/daemon.json && sudo cat /etc/docker/daemon.json || echo "no daemon.json"
# 1. Stage the candidate in /tmp — NOT at /etc/docker/daemon.json yet.
cat >/tmp/daemon.json <<'JSON'
{
  "builder": {
    "gc": {
      "enabled": true,
      "defaultReservedSpace": "10GB"
    }
  }
}
JSON
# 2. Validate the CANDIDATE. `--validate` only parses the config; it does not
#    touch the running daemon. Go on to step 3 only on `configuration OK`.
sudo dockerd --validate --config-file /tmp/daemon.json
# 3. Only now install it at the real path.
sudo install -d -m 0755 /etc/docker
sudo install -m 0644 -o root -g root /tmp/daemon.json /etc/docker/daemon.json
# 4. Restart (deploy window) + verify the stack came back.
sudo systemctl restart docker
sudo docker ps --format '{{.Names}}\t{{.Status}}'
sudo docker system df
```

Then re-run `pnpm deploy:smoke` from the workstation to confirm the stack is
serving.

Cloud-init runs the same `dockerd --validate` on first boot (a `runcmd` step
after the Docker install). It is deliberately non-blocking — it logs a loud
`WARNING (#1419)` to `/var/log/cloud-init-output.log` rather than halting and
leaving a half-provisioned box.

**Trap — never use `docker builder prune --filter until=…` here.** This daemon
runs the **containerd snapshotter** (`driver=overlayfs`), where the `until=`
filter can report success while reclaiming **0 bytes**. Use
`docker buildx prune -f --reserved-space 10GB` (verified supported on-box:
docker 29.6.1), which is what `prod.mjs` runs.

Scope: `api-prod` only. `data-prod` builds nothing and needs no build-cache GC.

## Container log bound (#3386)

Every service in every compose file under `compose/` logs through `json-file` with `max-size: 50m` × `max-file: 3` — at most 150 MB of
log per container, except the stage `idp` (below) (a YAML `x-logging` anchor per file; the JSON `data-prod/compose.yml`
repeats the block per service). The default driver keeps a
log forever: on 2026-10-27 the stage Zitadel and Postgres logs reached 17.6 GB and
10.7 GB and pushed `ds-stage-1` under the release driver's 10 GB free-disk floor.
The bound is compose-level, not a `daemon.json` `log-opts` default, because
`daemon.json` is written only at box (re-)creation and a daemon default needs a
dockerd restart. A logging change only takes effect when Compose **recreates** the
container: on `api-prod` the release swap's `up -d`, on `data-prod` the `data-up`
step (`postgres`, `redis`, `pgbackrest`, GlitchTip), on stage every slot `up -d`; `stg-infra` is recreated by its own
`up -d` (stg-infra README). The release output proves it on data-prod: after
`data-up`, one `↳ ds-data-prod: log bound: /<container> log=json-file max-size=50m max-file=3`
line per container of both compose projects (evidence only: a docker error prints
`log bounds: unavailable — <reason>` and the release goes on).

`data-prod/compose.yml` is an input of the PostgreSQL source hash, but the hash
leaves `logging` out (v2, #3419: `tools/deploy/README.md` → PostgreSQL deployment
guard), so the bound of the persistence plane needs no artifact certification; a
changed hash is certified by `postgres-artifact.yml` and delivered by the Actions
release (`tools/deploy/README.md` → PostgreSQL deployment guard). Recreating
`postgres` for a logging change restarts the server once: the API reconnects to the
database during that release window. `tools/deploy/compose-logging.test.mjs` fails
on any service without the bound.

The stage `idp` (`compose/stg-infra/compose.yml`) keeps `max-file: 15` with
`compress: "true"`: 750 MB of log, about 120 MB on disk, because `upload-report` saves
the last 130 minutes of a stage suite (#4883). It is the one named entry in the test's
`LARGER_BOUNDS`. How to apply a change of it: `compose/stg-infra/README.md` → Day-to-day.

## Key gotchas

- **152-ФЗ region/zone:** keep both VPSes + the VPC in the same **RF** region. A
  **fixed RF preset** (e.g. `id2581` ru-1) lands in RF even with `availability_zone`
  **omitted** — bbm's ru-1 host sets none (the `ams-1` default risk is for
  location-agnostic ordering, not a pinned RF preset). If you DO pin an AZ, use a
  valid code (`spb-3` for ru-1, `msk-1` for ru-3 — NOT `spb-1`). See the
  value-preflight in Apply order §2.
- **Public IP is a separate paid resource** (+180₽/mo) — only `api-prod` gets one;
  `data-prod` stays private (no `twc_server_ip`).
- **Self-hosted PG, not Managed PG** — Managed PG has no pgvector + no superuser
  (spec §3). The Postgres image MUST carry pgvector.
- **Disk upgrade trigger:** `data-prod` starts on 80 GB; bump `data_prod_preset_id`
  when local disk >70% or on-box backup retention is needed (spec §4).
- **Terraform state has secrets** (S3 keys via outputs) — `*.tfstate` is gitignored;
  keep it out of any shared location. Vault migration is a tracked follow-up.
- **first-boot egress (data-prod):** data-prod has no public IP and its VPC port is
  `mode="no_nat"` (local-only) — there is **no per-server SNAT** on a Timeweb local
  network, and `mode="snat"` must never be requested (it 500s cosmetically, orphans
  the resource, and contaminates the VPC's port modes — spec §5.1). All egress comes
  from the **`twc_router` network NAT** (gateway `var.vpc_router_gateway_ip`, NAT
  source = the router's floating IP). Because the host has zero egress until its
  default route exists, `cloud-init/data-prod.yaml` is **route-first**: a netplan
  drop-in (`write_files`) + `netplan apply` as the first `runcmd`, with packages
  installed from `runcmd` (NOT the cloud-init `packages` module, which runs earlier
  and would hang against unreachable mirrors). Do **not** attach a temporary
  floating IP to data-prod as an egress workaround — that puts a public IP on the
  IP-less data plane; if first-boot egress fails, verify the router gateway var
  (DD-8 in the spec) and the netplan drop-in instead. The NAT source is an RU
  address, which IDrive e2 refuses: repo2 leaves through the relay host instead
  («repo2 through the tunnel», #4287).
- **VPC region vs server AZ:** `twc_vpc.location` takes a **region** code
  (`ru-1`/`ru-3`, NOT `ru-2` — no VPC there), while `twc_server.availability_zone`
  takes an **AZ** (`spb-3`/`msk-1`). Keep them co-located (single-AZ, ADR-0012).
  The `variables.tf` defaults are `msk-1` (AZ) / `ru-3` (VPC region) — as-built.
  Caution that stays true: a **preset is pinned to its zone**, so a preset↔zone
  mismatch fails apply with a misleading `location_zone not valid` / `no_free_node`
  (no availability API to pre-check) — validate on `apply` (Apply order §2).

## GlitchTip error monitoring (DSO-125)

Self-hosted [GlitchTip](https://glitchtip.com) (Sentry-compatible) for api error
monitoring. Sentry SaaS is rejected by 152-ФЗ (ADR-0004 §15 / ADR-0005 §10), so the
collector runs in-RF on **data-prod** — the persistence box has the headroom (only
the Postgres stack runs there) and GlitchTip's storage colocates with Postgres. The
UI is **not** internet-published; api-prod ships events over the VPC and the owner
reaches the UI via an SSH tunnel.

- **Stack:** `compose/data-prod/glitchtip/compose.yml` (name `ds-glitchtip`) — a
  GlitchTip v6 `all_in_one` `web` container (web + worker + beat + auto-migrate) plus
  a **dedicated** `valkey` broker. Separate from the core data plane (`../compose.yml`)
  so it never destabilises postgres / redis / pgbackrest.
- **Database:** a NEW `glitchtip` database + least-priv role in the EXISTING Postgres
  17 — created by hand (NEVER touch the `ds` role or `ds_prod`):

  ```bash
  # on data-prod, via the running postgres container (no volume edits):
  GTPW=$(openssl rand -hex 24)   # keep this — it goes in glitchtip.env's DATABASE_URL
  sudo docker exec -i ds-data-prod-postgres-1 psql -U ds -d ds_prod <<SQL
  CREATE ROLE glitchtip LOGIN PASSWORD '$GTPW';
  CREATE DATABASE glitchtip OWNER glitchtip;
  SQL
  ```

  pgbackrest backs the whole cluster, so the new database is captured automatically —
  no pgbackrest config change.

- **Secrets:** `/etc/ds-platform/glitchtip.env` (root:root 0600) from
  `infra/deploy/glitchtip.env.example` — `SECRET_KEY` (`openssl rand -hex 32`),
  `DATABASE_URL` (the glitchtip role's password + `192.168.0.10:5432/glitchtip`),
  `GLITCHTIP_DOMAIN`. It lives outside the shipped tree, so every release's `ship`
  keeps it; the release's `data-up` requires it.
- **Firewall:** the web port binds `192.168.0.10:8000` (VPC, never `0.0.0.0`).
  `twc_firewall_rule.glitchtip_ingest` (network.tf) declares tcp `8000` from
  `var.vpc_cidr` for consistency with the `data_pg` / `data_redis` rules, but the
  Timeweb cloud firewall does **not** filter data-prod's private VPC interface (no
  public NIC), so api-prod already reaches `:8000` over the VPC without it (verified
  `curl → HTTP 200`, DSO-125). The rule was therefore **not** applied to live state
  on deploy — it materialises on the next planned `terraform apply` (one additive
  resource). No public exposure either way.
- **Bring up — the release does it.** Every forward release's `data-up` step raises
  GlitchTip from the shipped tree right after postgres + pgbackrest + redis:
  `docker compose -f glitchtip/compose.yml --env-file .env up -d --no-build --pull missing --wait --wait-timeout 300`
  in `compose/data-prod/`, with the `.env` the release's `data-env` writes (`VPC_IP`);
  a changed `glitchtip/compose.yml` recreates `web` + `valkey` (the `uploads` /
  `valkey-data` volumes stay). The 300 s wait covers `web`'s whole health window
  (start_period 90 s + 5 × 30 s retries; a version bump migrates before the port
  opens). A redeploy does not touch data-prod, so it never recreates GlitchTip; a
  `glitchtip.env` change alone is not a compose change either — recreate `web` by
  hand (`sudo docker compose -f glitchtip/compose.yml --env-file .env up -d --force-recreate web`
  in `compose/data-prod/`). **First install / DR:** create the database and
  `/etc/ds-platform/glitchtip.env` (above) before the next release — `data-up`
  refuses before any `up` while that file is absent or unreadable, naming it.

- **Create the project + DSN:** open the UI over an SSH tunnel and register the first
  user, then create org `ds-platform` + project `api` (platform: Node.js) and copy the
  DSN. Rewrite the DSN host to the VPC endpoint (`192.168.0.10:8000`) and put it in
  `api.env` as `SENTRY_DSN` (README §api.env), then recreate the api
  (`cd ~/ds-platform/infra/deploy/compose/api-prod && sudo docker compose up -d api`).

  ```bash
  # from the workstation — tunnel to the private UI through the api-prod bastion:
  ssh -L 8000:192.168.0.10:8000 ds-data-prod    # then open http://localhost:8000
  ```

- **api integration:** `apps/api` initialises `@sentry/node` only when `SENTRY_DSN`
  is set (a no-op on the dev-stand / CI) and a global exception filter reports 5xx /
  unexpected errors; PII is stripped from every event (ADR-0011). See
  `apps/api/src/observability/`.
- **Alert email (DSO-132, live):** `EMAIL_URL` in `glitchtip.env` is wired to the
  mail.ru relay (`smtp+ssl://…@smtp.mail.ru:465`, `DEFAULT_FROM_EMAIL=noreply@doctor.school`
  — same relay as Zitadel/BFF; see `glitchtip.env.example` for the scheme gotcha) and the
  `api` project carries an email alert rule (fires on new issues). Live-verified: test
  event → alert notification `sent=True`; delivery to the owner's mailbox awaits owner
  confirmation. Grafana infra-alert email is a **separate** channel (bbm mon, below).
- **Gotcha — no team ⇒ alert emails silently not sent (DSO-132).** GlitchTip resolves
  alert recipients through user → org → **team** → project → alert, and sets
  `is_sent=True` unconditionally (processed ≠ sent) — an org/project with no team
  produces zero recipients and zero emails, with nothing in the logs. After onboarding,
  always: create a team, add the user to it, attach the project. Verify the resolution:

  ```bash
  sudo docker compose exec -T web ./manage.py shell -c "from django.apps import apps; from django.contrib.auth import get_user_model; n = apps.get_model('alerts','Notification').objects.order_by('-id').first(); print(list(get_user_model().objects.alert_notification_recipients(n).values_list('email', flat=True)))"
  # non-empty list of emails = recipients resolve; [] = alerts go nowhere
  ```

## Мониторинг (внешний, через bbm mon-prod-tw, tenant=ds)

As-built (OBS-трек, живьём верифицировано):

- **Стек:** mon.bbm.academy (Grafana/Prometheus/Loki), фолдер «Doctor.School»,
  дашборд uid `ds-host-overview`.
- **Push-агенты:** Alloy на api-prod и data-prod (node-метрики + journald + docker →
  mon; `instance=api-prod`/`data-prod`, `tenant=ds`). Конфиг: `/etc/alloy/config.alloy`;
  креды push — `~/alloy.env` (chmod 600). Read-only docker-socket-proxy на
  `127.0.0.1:2375`. Alloy на ds-stage-1 (`instance=ds-stage-1`, `tenant=ds`):
  node-метрики + journald, без docker-логов. Поставлен тем же штатным установщиком
  bbm, что и на проде (`infra/monitoring/scripts/install-alloy-host.sh` +
  `host-config.alloy.tpl`), а не через converge/cloud-init; креды push — тот же
  общий `~/alloy.env` (chmod 600) — ограниченное исключение из «no production
  credential» (`compose/stg-infra/README.md`, #3778). Пересборка бокса Alloy не возвращает: его ставит
  заново шаг провижининга на живом боксе —
  `compose/stg-infra/README.md` → «Prerequisites (owner, once)», шаг 5.
- **Egress data-prod** к mon идёт через router-NAT, source-IP `72.56.14.72`
  (в `mon-push-allow.conf` на mon). Egress ds-stage-1 — `200.169.178.154`
  (`DS_STAGE_IP` в `.env` mon, там же в `mon-push-allow.conf`; bbm #189).
- **Алерты** `tenant=ds` → канал «DS Мониторинг» (Mattermost; Telegram временно
  недоступен — bbm-side egress-блокер): `S3BackupStale-ds` (pgbackrest
  `ds-prod-pgbackrest` >26ч), `ExternalHttpProbeFailed` (пробы `probe_scope=user_path`)
  и `ApplicationHealthProbeFailed` (`probe_scope=app_health`), `CertExpirySoon-warning`
  /`-critical`, `HostTelemetryStale-api-prod`/`-data-prod`, `DiskFillHigh` (>85/92%;
  покрывает и ds-stage-1), `HostTelemetryStale-ds-stage-1` (warning, «стейдж, не
  прод»: пропуск шага провижининга после пересборки или упавший Alloy даёт алерт, а
  не тишину; bbm uid `host-stale-ds-stage`, #3767). Правило уже живое на mon, но в
  bbm `main` попадает только с sidorovanthon/bbm#190.
  Правила — Grafana-managed (`grafana/provisioning/alerting/rules.yaml`), не
  Prometheus-rule-файлы: у Prometheus на mon `rule_files` пуст, поэтому
  `/api/v1/alerts` там всегда пустой — состояние алертов читается из Grafana
  (`/api/alertmanager/grafana/api/v2/alerts`).
- **Blackbox-эндпоинты** (`tenant=ds`, 4 цели): `api.doctor.school/v1/health`
  (`app_health`), `academy.doctor.school/` (`user_path`), `id.doctor.school/`
  (`user_path`), `id.doctor.school/debug/healthz` (`app_health`).
- **SSOT конфига мониторинга — репозиторий `bbm`, `infra/monitoring/`**, а не сам
  бокс: `~/monitoring-deploy` на mon-prod-tw — это выкаченная копия (`rsync` +
  `scripts/02-deploy.sh`). Менять цели только там и выкатывать; правка на боксе
  расходится с SSOT и теряется при следующем выкате. Прометей запущен без
  `--web.enable-lifecycle`, поэтому конфиг перечитывается через
  `docker compose restart prometheus`, а не POST `/-/reload`.
- **При смене публичного хоста портала пробу нужно перенацелить руками** — она
  не выводится из этого репозитория. Ретайр `app.doctor.school` (#1173) этого шага
  не включал: проба осталась на мёртвом хосте и подняла `ExternalHttpProbeFailed`
  в канал. Исправлено 2026-08-15 в рамках #1273 (bbm: `chore(monitoring):
перенацелить blackbox-пробу портала`).
