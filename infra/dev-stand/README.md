# Local dev-stand

Local development environment for DS Platform — Postgres, Redis, MinIO, `idp`
(Zitadel core) with its `idp-login` (Login V2 UI) + `idp-proxy` (Caddy single-origin
front), Centrifugo, Cerbos, Mailpit and friends, run as a Docker Compose stack.

The platform contract (compose files, `.env.example`, DX wrappers) is portable and
lives in git. Each developer picks a **recipe** for _where_ Docker actually runs.
The reference recipe — "TrueNAS Hybrid" — runs app processes on the host and the
stateful containers on a LAN TrueNAS box reached over SSH.

On this recipe the TrueNAS box is **shared** with unrelated projects (home-budgeting,
media-index, RTMP, TrueNAS Apps). The dev-stand must stay isolated from them — see
[Container isolation](#container-isolation).

Docker on the box runs via `sudo docker` over the `truenas` SSH alias — the
established convention for this server (see `home-budgeting-system/ARCHITECTURE.md`
§11). The `pnpm dev:*` DX scripts (`tools/dev/run.mjs`, DSP-156) call
`sudo docker compose` over `ssh.exe`; the `DOCKER_HOST=ssh://` transport is **not**
used (it needs direct socket access — deferred, setup-design §11 OQ-1).

Full design: [`local-dev-environment-setup-design`][spec]. This directory holds
the Layer-A portable contract: the bootstrap checklist (DSP-152), the
portable-contract files (DSP-153), the `compose.core.yml` service definitions
(DSP-154) and the ZFS recipe (DSP-155). The `pnpm dev:*` DX scripts that drive
the stack live in `tools/dev/` (DSP-156) — see [DX commands](#dx-commands).

[spec]: ../../apps/docs/content/specs/tech/2026-05-18-local-dev-environment-setup-design-en.md

---

## Setup

The dev-stand is two layers (setup-design §2.1): the **portable contract** in git
(`compose.core.yml`, `.env.example`, this README) and a **personal recipe** kept
outside git (`.env.local`, `compose.override.yml`). Setup order:

1. **Prerequisites** — for the TrueNAS Hybrid recipe, complete the
   [Bootstrap checklist](#bootstrap-checklist) below first. Host-only recipes can
   skip it.
2. **Personal env** — copy the env template and fill in real values for your
   machine (`HOST`, `DOCKER_HOST`, passwords, data paths):

   ```powershell
   cp .env.example ~/.ds-platform/.env.local
   ```

   An existing `.env.local` needs the keys added to the template since it was
   copied: the `CONGRESS_SIGNUP_*` block (`EVENT_ID`, `CONSENT_VERSION`,
   `WINDOW_OPENS_AT`, `WINDOW_CLOSES_AT`, `EVENT_DAYS`) is required for the
   congress sign-up and the admin congress roster (the api boots without it;
   the sign-up then refuses every submission with a generic 422 and the roster
   answers 503). See [Congress intake](#congress-intake) for the event the
   `EVENT_ID` names.

3. **Personal override (optional)** — only if your recipe needs a non-default
   storage topology (bind mounts, cloud disks). Named volumes work without it:

   ```powershell
   cp compose.override.example.yml ~/.ds-platform/compose.override.yml
   ```

4. **Start the stack** — `pnpm dev:up` (see [DX commands](#dx-commands)).

`.env.local` and `compose.override.yml` are gitignored (see `.gitignore` in this
directory) — they hold per-machine secrets and must never be committed.

> **Save bootstrap secrets** (`POSTGRES_PASSWORD`, `MINIO_ROOT_PASSWORD`,
> `IDP_SECRET_KEY`, …) in a password manager. They are not covered by ZFS
> snapshots or host backups — on a wipe they are lost and must be rotated
> (setup-design §10).

---

## Cloud VM

The whole stand on a clean Linux VM (a Claude Code cloud session), unattended (#5044).
It is a throwaway stand of its own: random secrets, no access to any other stand.

```sh
corepack enable pnpm     # once per VM: the pinned pnpm, in a form that turbo can start
pnpm dev:cloud prepare   # dependencies, images, api build: files on disk only
pnpm dev:cloud start     # env file, containers, IdP, migrations, seeds
```

- `prepare` leaves no container, volume or secret behind, so it can run while the VM
  image is being prepared.
- `start` can be repeated: after a pause of the VM it brings the containers back and
  keeps the env file and the data. It starts `dockerd` itself when nothing else does.
- The env file is `~/.ds-platform/.env.local` (`DS_PLATFORM_ENV_FILE` overrides it),
  generated from `.env.example`. `start` stops with an error, before it starts anything,
  on a file it did not generate and on settings that name another machine: a
  `DEV_SSH_HOST`, or a service host other than `localhost`, in the file or in the shell.
- What the core file needs changed for such a VM is in [`cloud/compose.yml`](cloud/compose.yml),
  each line with its reason. All other `dev:*` commands work as usual.

The apps are not part of the stand. Build and start them with the same env file:

```sh
set -a; . ~/.ds-platform/.env.local; set +a
pnpm exec turbo run build --filter=@ds/portal --filter=@ds/doctor --filter=@ds/admin --filter=@ds/login
pnpm --filter @ds/api start                  # :3000, /v1/ready
PORT=3001 pnpm --filter @ds/portal start     # the Academy
PORT=3004 pnpm --filter @ds/doctor start     # the doctor storefront
PORT=3005 pnpm --filter @ds/login start      # the sign-in host of both storefronts
pnpm --filter @ds/admin start                # :3200, has its own sign-in form
```

Each `start` stays in the foreground; build and run only the apps the task needs.

**Storefronts.** Sign in as `golden.doctor.verified@example.test`; its password is
`DS_GOLDEN_PASSWORD_DOCTOR_VERIFIED` in the env file. A Playwright context needs a
`locale`: without one Chromium sends no `accept-language`, the session fingerprint
differs between the sign-in host and the storefront, and the sign-in is discarded.

**Admin.** Sign in as `golden.admin@example.test` with `DS_GOLDEN_PASSWORD_ADMIN`. The
admin app requires a second factor and a new stand has none enrolled: the first sign-in
shows a QR code and the same secret as text, and asks for a code made from it. Every
later sign-in asks for a code from that secret, so keep it for the life of the stand. A
Playwright script uses `signInAsAdmin` of `@ds/e2e/admin-events`, which goes through both
steps and returns the secret. Called without credentials it creates a new admin, which
also helps when the secret of the golden one is lost.

### Settings of the cloud environment

Made by hand, once, in the environment dialog:

- **Network access** — limited, with package managers allowed, plus these hosts:
  - `pkg-containers.githubusercontent.com` — the layers of the `ghcr.io` images (Zitadel,
    its Login UI, Cerbos);
  - `deb.debian.org` and `apt.postgresql.org` — the packages of the Postgres image.
- **Setup script** (optional; without it run `prepare` in the session):

  ```sh
  if [ -f ds-platform/tools/dev/cloud.mjs ]; then
    (cd ds-platform && corepack enable pnpm && pnpm dev:cloud prepare) || echo "dev:cloud prepare failed: run it again in the session"
  fi
  ```

- **Environment variables** — none. No secret belongs in the dialog.

---

## Data layer (Postgres image)

The `postgres` service runs a **repo-built** image (`postgres/Dockerfile`), not a
plain upstream tag: it extends `pgvector/pgvector:pg17-bookworm` with **`pg_partman`** so
the native monthly RANGE partitions on `audit_ledger` (#367) are auto-created
(ADR-0003 §3 / §6; #136). `vector` and `pg_partman` coexist — `init.sql` enables
both on a fresh cluster (`vector` in `public`, `pg_partman` in a dedicated
`partman` schema). Auto-creation runs **inside Postgres via the pg_partman
background worker**: `postgres/postgresql.conf.dev` sets
`shared_preload_libraries = 'pg_partman_bgw'` plus the `pg_partman_bgw.*` GUCs
(dbname `ds_dev`, role `ds`, hourly interval), so no external cron is needed. The
GUCs are per-env. (The 5y retention `DROP PARTITION` is the #383
follow-up — the drop-mask is disabled on v1, so no retention is configured.)

The worker in pg_partman 5.5.1 fixes a PostgreSQL 17.12 error that could occur after
partition creation (#5054). Starting the rebuilt image replaces the worker binary
without updating the SQL extension in existing databases.

Dev, stage and CI build `postgres/Dockerfile`. The `api-e2e` job uses this image
so migration `0004` can install the extension. Production has a
[separate certified image](../deploy/compose/data-prod/README.md).

`docker compose up` builds the image on first use when the tag is absent. After a
Dockerfile change, rebuild explicitly:

```powershell
ssh truenas "cd <stand-dir> && sudo docker compose -f compose.core.yml build postgres"
```

> **Existing volume?** `postgres/init.sql` enables `pg_partman` only on a **fresh**
> cluster. On a dev-stand whose Postgres volume already exists, enable it once after
> rolling out the new image (the package is now baked in, so this just creates the
> extension):
>
> ```powershell
> ssh truenas "sudo docker exec ds-platform-dev-postgres-1 psql -U ds -d ds_dev -c 'CREATE SCHEMA IF NOT EXISTS partman AUTHORIZATION ds; CREATE EXTENSION IF NOT EXISTS pg_partman SCHEMA partman;'"
> ```

---

## Identity provider Console (Zitadel, operator-only)

The Zitadel admin **Console** is browsable at
`http://<HOST>:9080/ui/console` (e.g. `http://truenas.local:9080/ui/console`),
logging in as `zitadel-admin@zitadel.<IDP_EXTERNAL_DOMAIN>` (e.g.
`zitadel-admin@zitadel.truenas.local`) with `IDP_BOOTSTRAP_ADMIN_PASSWORD` from
your `.env.local`. This is a **dev-operator convenience only** — the product auth
path (the api BFF) stays headless and never routes through this UI.

> **Browse via the `truenas.local` mDNS hostname, not the static-IP fallback** —
> Caddy host-matches `${IDP_EXTERNAL_DOMAIN}` and Zitadel resolves the instance by
> the same domain, so the Console only routes via the hostname (the same one the
> issuer requires). If mDNS is down (see [`dev-stand.md`](../../.claude/rules/dev-stand.md)
> failure table), fix mDNS / add a hosts entry rather than browsing by IP. Full detail,
> including the single-origin architecture and the PAT-mount step, is in
> [`idp/bootstrap.md` §6](idp/bootstrap.md).

Zitadel v4 splits the login UI out of the core binary, so three containers serve
the one `${IDP_PORT:-9080}` origin:

- **`idp`** (Zitadel core) — OIDC/JWT, Console, management/admin APIs. Now
  **in-network only** (`idp:8080`); it no longer publishes a host port.
- **`idp-login`** (`ghcr.io/zitadel/zitadel-login`, pinned to the core version) —
  the Login V2 Next.js UI, served under `/ui/v2/login`. Authenticates to core with
  the `ds-bootstrap` PAT (which already carries `IAM_LOGIN_CLIENT`), mounted
  read-only from `IDP_LOGIN_PAT_FILE` — a path **outside** the synced stand dir so
  `dev:up` never wipes it. Its cookie-signing secret is
  `IDP_LOGIN_SESSION_COOKIE_SECRET` (`openssl rand -base64 32`, `idp/bootstrap.md` §6).
- **`idp-proxy`** (Caddy, pinned) — publishes `${IDP_PORT:-9080}` and
  single-origin-routes `/ui/v2/login/*` → `idp-login:3000`, everything else →
  `idp:8080` over h2c. Because it fronts the same origin, the OIDC **issuer is
  unchanged** (`http://<HOST>:9080`) and the headless BFF path is untouched.

> The Login V2 `baseUri` (what makes the Console's interactive login render the
> v2 UI) is set idempotently by `idp/provision.sh` step 4 — no console click-path.

---

## Feature flags (Unleash)

[Unleash](https://www.getunleash.io/) self-hosted (#184) is the runtime
feature-flag service — operators toggle flags at runtime, with a UI, without
editing `.env.local` and restarting services. It is Postgres-backed (no named
volume; its tables live in a dedicated `unleash` schema inside the shared `ds_dev`
database, like `idp`) and published on `${UNLEASH_PORT:-4242}`. The connection
pins its search_path to that schema (`DATABASE_URL …?options=-c search_path=unleash`)
so Unleash's migrations don't collide with the api's `public.users` table —
`DATABASE_SCHEMA` alone is not enough on Unleash 8.x.

> **Existing volume?** `postgres/init.sql` creates the `unleash` schema only on a
> **fresh** cluster. On a dev-stand whose Postgres volume already exists, create it
> once before first boot:
>
> ```powershell
> ssh truenas "sudo docker exec ds-platform-dev-postgres-1 psql -U ds -d ds_dev -c 'CREATE SCHEMA IF NOT EXISTS unleash AUTHORIZATION ds;'"
> ```

- **Admin UI** — `http://<HOST>:4242` (e.g. `http://truenas.local:4242`).
  Operators create / toggle flags here.
- **Dev admin** — the built-in default account `admin` / `unleash4all`. This is
  **dev-only on the trusted LAN**, mirroring the Zitadel dev-admin precedent. For
  prod it is replaced with real auth (SSO / a rotated admin) behind Caddy — never
  expose the default credential off the dev-stand.
- **API tokens** — two tokens are seeded at boot from env (`INIT_*_API_TOKENS`):
  a **client/server** token the api SDK consumes and a **frontend** token the
  portal consumes (`UNLEASH_INIT_CLIENT_API_TOKEN` /
  `UNLEASH_INIT_FRONTEND_API_TOKEN`). Real values live ONLY in `.env.local` (dev) /
  Beget `~/.env` (prod) → Vault later — never committed. The api SDK reads its
  token from `UNLEASH_API_TOKEN` (mirror the seeded client token) and its base URL
  from `UNLEASH_URL` (note the `/api` suffix).

### Runtime flags the api reads (#185)

The api reads three **dev-stand-only** flags from Unleash. Create them once in the
`development` environment (default OFF) and toggle them in the admin UI — no
`.env.local` edit + restart:

| Flag                  | OFF (default)                   | ON                                         | How the api applies it                                                     |
| --------------------- | ------------------------------- | ------------------------------------------ | -------------------------------------------------------------------------- |
| `bot-protection`      | captcha gate open (dev)         | `@BotProtected` endpoints enforce captcha  | **per request** — the guard reads the flag live on every call              |
| `email-delivery-real` | email OTP → Mailpit (intercept) | email OTP → real SMTP sender               | **reconcile** — flag change → Zitadel `_activate` of the matching provider |
| `sms-delivery-real`   | SMS OTP → sms-sink (intercept)  | SMS OTP → SMS-Aero (real, **costs money**) | **reconcile** — flag change → Zitadel `_activate` of the matching provider |

**Precedence + fallback.** When Unleash is reachable its flag value wins. When it
is unreachable (or `UNLEASH_URL`/`UNLEASH_API_TOKEN` are unset, the shared-CI
default) every flag falls back to its **env bootstrap default**
(`BOT_PROTECTION_ENABLED` for `bot-protection`; `EMAIL_DELIVERY_MODE` /
`SMS_DELIVERY_MODE` `=== real` for the two delivery flags — the same knobs
`provision.sh` reads, so boot intent and the api fallback share one source). The
`bot-protection` fallback is **fail-closed** — an Unleash outage never silently
opens the gate. The env defaults also seed the boot-time state before the first
SDK poll.

**The delivery reconcile path.** The api does **not** send OTP email/SMS —
**Zitadel** does, via its currently **active** provider. So a delivery flag cannot
branch in our code; it must repoint Zitadel. `idp/provision.sh` pre-configures
**both** providers per channel (Mailpit + real SMTP; sms-sink + SMS-Aero), each
with a stable `description`. On a flag change the api's reconcile finds the
provider whose description matches the desired mode and calls the admin
`…/_activate` (it holds **no** SMTP/SMS secrets — it only flips which
pre-configured provider is active). It is idempotent (already-active ⇒ no-op) and
safe: if the desired provider is not provisioned (e.g. real SMTP with no
`IDP_SMTP_REAL_*` creds, so `provision.sh` skipped it) it leaves the active
provider unchanged and logs a clear note — it never activates the wrong provider.

**Dev-stand only.** In production the providers are always real and there is no
delivery toggle; these flags are a dev-stand affordance for testing the full
registration cycle against live vs intercepted email/SMS.

---

## DX commands

The stack is driven by `pnpm dev:*` scripts — a cross-platform Node launcher
(`tools/dev/run.mjs`) that reads your `.env.local`, picks the transport, and runs
`docker compose` against the dev-stand (setup-design §9).

| Command                      | Does                                                                                                                |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `pnpm dev:up`                | Start the stack (detached). On a shared stand first read «Zitadel version» below.                                   |
| `pnpm dev:down`              | Stop the stack; named volumes preserved.                                                                            |
| `pnpm dev:status`            | List dev-stand containers (`docker compose ps`).                                                                    |
| `pnpm dev:logs [service]`    | Follow logs — all services, or one (`pnpm dev:logs postgres`).                                                      |
| `pnpm dev:restart [service]` | Restart all services, or one.                                                                                       |
| `pnpm dev:psql [db]`         | Open a `psql` shell — the shared `ds_dev` by default, or a branch database.                                         |
| `pnpm dev:snapshot <desc>`   | Copy the one database `DATABASE_URL` names — recipe-specific (see «Database copies» below).                         |
| `pnpm dev:rollback <name>`   | Put that one database back to a copy — recipe-specific; every other database is left alone.                         |
| `pnpm dev:reset-db`          | Drop + recreate the database volume, then start.                                                                    |
| `pnpm dev:config`            | Validate compose + `${SECRET}` interpolation, without an `up`.                                                      |
| `pnpm dev:ports`             | Print the first free `(api, portal, doctor, login)` set — `3000/3001/3004/3005`, then `3100/…`. Never kills (#428). |
| `pnpm dev:db:branch <N>`     | Create + migrate the per-branch database `ds_dev_<n>`; prints the `DATABASE_URL` to export (#428).                  |
| `pnpm dev:db:drop <N>`       | Drop the `ds_dev_<n>` branch database. The shared `ds_dev` is structurally undroppable here.                        |

**Zitadel version.** `dev:up` starts the `idp` version that your checkout pins
(`compose.core.yml`), on the `zitadel` database that all sessions share. A newer version
migrates that database, and there is no way back without a copy. Before `dev:up` compare
your pin with the running image (`pnpm dev:status`):

- **Your pin is older: do not run `dev:up`.** It would put the old version on the migrated
  database, and nothing stops it. Rebase onto `main` first.
- **Your pin is newer: you are the one who migrates.** Tell the running sessions, export
  `DATABASE_URL` with `zitadel` as the database and run `pnpm dev:snapshot pre-idp-<version>`.
  After `dev:up` tell them again that older checkouts must rebase.

**Transport.** The launcher reads `DEV_SSH_HOST` / `DEV_DOCKER_SUDO` /
`DEV_REMOTE_DIR` from `.env.local` (see `.env.example`). With `DEV_SSH_HOST` set
it runs `sudo docker compose` on the box over `ssh.exe`; with it empty it uses
the local Docker daemon. `dev:up`, `dev:reset-db` and `dev:config` first sync
`infra/dev-stand/` to `DEV_REMOTE_DIR` on the box — staged into a temp dir and
swapped in only once fully transferred, so a failed transfer never disturbs a
running stack. The other commands run against that already-synced dir, so
`dev:up` is what keeps the box in step with the contract in git.

**Secrets.** `.env.local` is the single secret source for compose
interpolation (`POSTGRES_PASSWORD`, `MINIO_ROOT_PASSWORD`, `IDP_SECRET_KEY`, …).
The SSH recipe ships it verbatim to `DEV_REMOTE_DIR/.env` on every sync (compose
auto-loads it from the project dir); the host-only recipe passes the parsed
values through the `docker compose` subprocess environment. Either way the stack
comes up with real secrets from one local file — no manual `docker compose` on
the box, no secret committed to git.

**Before a migration.** `pnpm drizzle:migrate` runs `pnpm dev:snapshot
pre-mig-auto` first and stops if it fails; before a raw `drizzle-kit migrate` or
hand-written DDL run `pnpm dev:snapshot pre-mig-<desc>` yourself. The portable agent rules for the stand — snapshot-before-migrate,
never-edit-volumes, LAN-is-trusted — live in [`AGENTS.md` §9](../../AGENTS.md#9-stands).

**Recipe-specific commands.** `dev:snapshot` / `dev:rollback` carry no portable
implementation — their logic lives per recipe in
`tools/dev/recipes/<recipe>/*.sh` (setup-design §9.1). The TrueNAS Hybrid recipe
ships `tools/dev/recipes/truenas-hybrid/{common,snapshot,rollback}.sh`. On a
host-only recipe `dev:snapshot` warns and does nothing, `dev:rollback` is an error.

**Database copies (TrueNAS Hybrid).** Both commands act on the one database the
exported `DATABASE_URL` names; unset, or pointing at another server than the
`.env.local` one, it is an error before anything is copied or changed.

```bash
# Git Bash; in PowerShell: $env:DATABASE_URL = "postgres://…/ds_dev_<n>"
export DATABASE_URL=postgres://…/ds_dev_<n>
pnpm dev:snapshot pre-mig-my-change   # prints the copy's name
pnpm dev:rollback pre-mig-my-change-20261216T130551919Z
```

- **Copy.** `pg_dump -Fc` by the container's own tools while the database stays in
  use, stored on the box as `/mnt/dev-stand/postgres/copies/<database>/<name>.dump`,
  readable by root only. It is read back in full before success is printed; a
  copy that cannot be read or holds no rows is removed and the command fails. A
  database with no row in any table (one `dev:db:branch` has just created) has
  nothing to lose: the command says so, makes no copy and succeeds.
- **Retention.** After each copy, of that database stay the newest 20 automatic
  copies (`pre-mig-auto`, one per migration and per local `@ds/api` test run) and,
  counted separately, the newest 20 named ones (`KEEP_PER_DATABASE` in
  `snapshot.sh`): test runs never push out a copy you made by hand. Copies of a
  dropped database go 14 days after its last one. For scale: a copy of `ds_dev`
  is 10 MB and takes 2 s, one of a branch database 1–21 MB.
- **Rollback.** The copy is restored into a new database beside the target, which
  stays in use and unchanged until the restore is complete. Then, in one
  transaction, the connections to the target are closed and the restored database
  takes its name; applications reconnect to it. What was written after the copy is
  gone. A missing or unreadable copy, a copy of another database or a failed
  restore leaves the target as it was. A dropped database can be restored too.
  The container, the roles and the other databases are not touched.

**Not yet wired.** `dev:reset-db` recreates the volume and starts the stack, but
the schema-migrate + seed steps are added once `apps/api` exists (setup-design
§11 OQ-4).

**Parallel sessions (#428).** Two sessions on one box isolate at two seams:

1. **Ports** — `3000/3001/3004/3005` (api, portal, doctor storefront,
   `apps/login` sign-in host) is the single-session default; a parallel session
   runs `pnpm dev:ports` and boots the apps on the printed free set — every app
   consumes `PORT` (the printed boot lines carry the exact commands;
   `API_PORT`/`PORTAL_PORT`/`DOCTOR_PORT`/`LOGIN_PORT` are handoff labels).
   The IdP registers the sign-in host at `IDP_SIGN_IN_BASE_URI`
   (`http://localhost:3005` in `.env.example`). Never kill a listener you did
   not start.
2. **Database** — each branch worktree gets its own database inside the shared
   Postgres container: `pnpm dev:db:branch <issue-N>` creates `ds_dev_<n>` and
   migrates it (through the sanctioned wrapper); export the printed `DATABASE_URL` when booting that
   session's api — the override lives in the session env, never in
   `~/.ds-platform/.env.local`. A broken branch DB goes back to a copy by
   `dev:rollback`, or is made anew by `dev:db:drop` + `dev:db:branch`. Zitadel / Redis / MinIO stay shared.

`dev:rollback` of your own branch database concerns no other session. **On the
shared `ds_dev` or `zitadel` it is coordination-gated**: it discards what every
session wrote there since the copy, so announce on the board / task comments and
get an ack first, like any other stand-wide destructive op.
`dev:reset-db` stays global and stays forbidden to subagents.

### Congress intake

The public congress sign-up (044) registers every submitter for ONE event the
api learns from `CONGRESS_SIGNUP_EVENT_ID`, never from the request. On this
stand that key is the fixed id of the congress fixture
`pnpm --filter @ds/api seed:events` writes (`seed-044-congress`: published,
two months out, a «Конгресс» for doctors with a venue), so the template value
names a real event in every database the seed ran on:

- `ds_dev` — run the seed once; it is idempotent and re-running it refreshes
  the dates in place.
- a branch database — `dev:db:branch` only migrates, so seed it once after
  creating it, with the printed `DATABASE_URL` exported for the seed.

The rest of the block (`CONSENT_VERSION`, `WINDOW_OPENS_AT`/`WINDOW_CLOSES_AT`,
`EVENT_DAYS`) has working stand values in `.env.example`. Any of the five unset
⇒ the sign-up answers one generic 422 by design (the api log names the reason).
Two live specs, `apps/portal/e2e/auth-journeys.e2e.spec.ts` and
`apps/doctor/e2e/login-handoff-live.spec.ts`, read the same `.env.local` and
fail by the missing key's name instead. The `packages/e2e` BDD steps that sign
up through `lib/owned-congress-signup.ts` carry no such check (the stage runner
does not hold the api's keys), so locally they still see the 422.

---

## Bootstrap checklist

One-time prerequisites before the dev-stand can be brought up. Step 1–2 are
recipe-specific (TrueNAS Hybrid); steps 3–5 are host-side and apply to anyone
talking to a remote Docker host over SSH.

Re-run the **verification** command after each step. The stand is bootstrap-ready
when all five verifications pass.

### 1. SSH access to TrueNAS Docker

The dev-stand reaches Docker over the `truenas` SSH alias as user `claude`, which
is already provisioned on the box (key in `~/.ssh/authorized_keys`, passwordless
sudo). Docker commands run with `sudo docker` — `claude` is intentionally **not** in
the `docker` group, matching the existing server convention. No new user, no group
change is needed.

The host `~/.ssh/config` alias:

```
Host truenas
    HostName 192.168.1.115
    User claude
    IdentityFile ~/.ssh/truenas
```

**Verification** (from the host):

```powershell
ssh truenas "sudo docker version"
```

Must print both Client **and** Server sections.

### 2. DHCP reservation for TrueNAS

Pin TrueNAS to `192.168.1.115` so `truenas.local` and the static-IP fallback stay
stable across leases (setup-design §5.4).

- On the router: add a DHCP reservation binding the TrueNAS MAC to `192.168.1.115`.

**Verification:**

```powershell
ping truenas.local        # must resolve to 192.168.1.115
arp -a 192.168.1.115      # confirm the MAC matches TrueNAS
```

### 3. Windows network profile = Private

The Windows mDNS resolver answers `*.local` only on a **Private** profile. On a
fresh install or after a profile reset, `truenas.local` silently fails until
switched (setup-design §5.2, caveat 1).

- If the profile is `Public`, switch it:

  ```powershell
  Set-NetConnectionProfile -InterfaceIndex <N> -NetworkCategory Private
  ```

**Verification:**

```powershell
Get-NetConnectionProfile | Select-Object Name, InterfaceIndex, NetworkCategory
```

`NetworkCategory` must be `Private`.

### 4. OpenSSH client present

DX wrappers shell out to the native Windows `ssh.exe`. Windows 11 ships the
OpenSSH client by default.

**Verification:**

```powershell
where.exe ssh
ssh -V
```

If missing: Settings → System → Optional features → add **OpenSSH Client**.

### 5. mDNS resolution + SSH smoke test

End-to-end check that `truenas.local` resolves and Docker is reachable.

**Verification:**

```powershell
ping truenas.local
ssh truenas "sudo docker version"
```

Attach the `docker version` output to the DSP-152 Plane thread once it passes.

> **WSL2 caveat:** mDNS inside WSL2 default NAT mode does not work
> (microsoft/WSL#12354). Run DX scripts from native Windows `ssh.exe`, or fall back
> to the static IP `192.168.1.115` in WSL's `/etc/hosts`.

---

## Container isolation

The TrueNAS box co-hosts unrelated Docker workloads (`home-budgeting-system-*`,
`media-index-system`, `rtmp-server`) and TrueNAS Apps (`ix-jellyfin`, `ix-transmission`,
`ix-pihole`). The DSP dev-stand must not collide with any of them. Enforcement lands
with the compose stack in DSP-154; the rules are fixed here so DSP-154 implements them:

- **Project name** — the compose stack sets a fixed `name: ds-platform-dev`, so every
  container is `ds-platform-dev-<svc>-1` and never clashes with `home-budgeting-system-*`.
- **Network** — a dedicated bridge `ds-platform-dev_default`; no `network_mode: host`,
  no shared external networks.
- **Volumes** — named volumes are project-prefixed; ZFS bind-mounts live under the
  dev-stand-only datasets `Daily/dev-*` (setup-design §5.3).
- **Host ports** — the setup-design port list collides with ports already bound on
  TrueNAS. DSP-154 must remap these:

  | Service (spec port)                                                                                    | Status on TrueNAS                                             | Action for DSP-154                |
  | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------- | --------------------------------- |
  | Postgres `5432`                                                                                        | **in use** — `home-budgeting-system-db-1` (`5433` also taken) | remap host side, e.g. `5442:5432` |
  | `8000`                                                                                                 | **in use**                                                    | remap, e.g. `8100:8000`           |
  | `8001`                                                                                                 | **in use**                                                    | remap, e.g. `8101:8001`           |
  | `6379`, `9000`, `9001`, `9080`, `9443`, `3100`, `4000`, `1025`, `8025`, `8090`, `4242`, `3592`, `3593` | free                                                          | keep as-is                        |

  Prefer **not publishing** internal-only ports at all and reaching services over the
  Docker network / SSH tunnel; publish only what the host apps genuinely need.

  > **`9080` is now published by `idp-proxy` (Caddy), not `idp` directly** (#174):
  > the host port is unchanged, but `idp` (`:8080`), `idp-login` (`:3000`) and
  > Caddy's admin (`:2019`) are all in-network only. No new host ports are
  > published.

**Verification** — re-check for collisions before `compose up` (free ports print nothing):

```powershell
ssh truenas "sudo ss -tlnH | awk '{print \$4}' | sed 's/.*://' | sort -nu" |
  Select-String -Pattern '^(5432|8000|8001|6379|9000|9001|9080|9443|3100|4000|1025|8025|8090|3592|3593)$'
```

---

## Checklist status

| #   | Check                                 | Status                  |
| --- | ------------------------------------- | ----------------------- |
| 1   | SSH access — `claude` + `sudo docker` | ✅ verified 2026-05-22  |
| 2   | DHCP reservation `192.168.1.115`      | ✅ confirmed 2026-05-22 |
| 3   | Windows network profile = Private     | ✅ verified 2026-05-22  |
| 4   | OpenSSH client present                | ✅ verified 2026-05-22  |
| 5   | mDNS resolution + SSH smoke test      | ✅ verified 2026-05-22  |
