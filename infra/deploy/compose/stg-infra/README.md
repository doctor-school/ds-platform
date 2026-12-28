# `stg-infra` — the shared service set of the STAGE stand

The one long-lived compose project on `stage-1`. It carries Postgres, Redis, MinIO,
Cerbos, Mailpit, the SMS sinks, Zitadel (+ its Login V2 UI) and the box's Caddy;
every preview slot (`main`, `pr-<N>`) is a _separate_ compose project that joins the
`stg-infra` network with its `api` container only.

Plan of record: `apps/docs/content/specs/tech/2026-09-08-staging-previews-and-regression-contour-en.md`
(§3 topology, §8 steps 1-2, §9 recovery). Delivery follows production's shape: an operator
ships a committed SHA over SSH, the box pulls the images CI recorded for it (#2981), and
the edge is one host regexp — no slot registry, no generated include, no host Node. Phase A (this directory) is
#2061 and the edge is #2062 («Edge (#2062)» below); Phase B — the owner's `terraform apply`,
the first bring-up and the live acceptance below — is tracked in **#2095**, and the live slot
run in **#2064**.

Everything here is Phase B: nothing in this file runs on a developer machine.

## What is deliberately absent

| Absent                    | Why                                                                                                                                       |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| pgbackrest / WAL archive  | The box holds no unique state. `terraform apply` recreates it; `stg-infra` and `ds_golden` rebuild from the repo (spec §9 «Box down»).    |
| Centrifugo                | It is part of the `api-prod` service set and runs inside every slot (spec §3).                                                            |
| Unleash                   | A second stateful admin service is a §2 non-goal; staging reads flags from env, as production does today.                                 |
| Any production credential | `stage.env` carries sinks, the stand's own captcha keys and secrets generated on this box — see AC4 below. Two bounded exceptions, below. |

**Bounded exception 1 — the shared mon push credential (#3778).** A credential that is
not the box's own: BBM's shared mon push credential (`MON_PUSH_USER` /
`MON_PUSH_PASSWORD`, the same one the prod hosts use; step 5). It is write-only to
mon's Prometheus remote_write and Loki push, not a DS application or data credential,
and reads nothing. It lives only in `~deploy/alloy.env` (`0600`) and in the
`/etc/alloy/config.alloy` the installer renders from it (`0640 root:alloy`). Both are
outside `/etc/ds-platform`, so the AC4 Half A grep over `/etc/ds-platform/*.env` does
not see it, by construction. AC4 carries a separate line that asserts it is ONLY in
those two files. What a compromise of the box (which runs PR code) exposes: forged
series pushed under any `instance` label. For example, it could keep
`node_boot_time_seconds{instance="api-prod"}` alive and mask
`HostTelemetryStale-api-prod`. It cannot read data. Removal path: a stage-only push
credential from BBM, with mon binding `instance` to it (#3778; a separate user alone
does not stop label forging).

**Bounded exception 2 — the team chat desk's dispatch token (#4726).** The box runs one
host timer of ours, `ds-team-desk-dispatch.timer`: every hour its unprivileged oneshot
service starts the desk workflow of the private repository `doctor-school/ds-team-desk`
(step 6). It uses one fine-grained GitHub token limited to that repository with the
Actions write permission only. The token lives only in
`/etc/ds-platform/team-desk-dispatch.token` (`0600 root:root`); systemd hands the service
its copy for the length of a run. No container mounts the file or gets the value, so slot
code cannot read it; root on the box, and so anyone who controls the Docker daemon, can.
It is not a `*.env` file, so the AC4 Half A grep does not cover it; AC4 carries a line of
its own. What a compromise exposes: starting, cancelling or disabling the desk workflow
(with collection stopped past 24 hours, Telegram drops the messages) and reading its logs,
which hold counts and ids only. It cannot read the chat inbox or touch this repository.
Removal: `tools/team-chat/README.md` → «The hourly timer».

## Prerequisites (owner, once)

1. `terraform apply` in `infra/deploy/terraform/` creates `stage-1` (own VPC, no
   route to `twc_vpc.ds`). Provider write actions are owner-gated — AGENTS.md §6.
2. `ssh deploy@$(terraform output -raw stage_1_public_ip)` works and the bootstrap
   finished. The provider reboots a fresh server once during its first minutes
   (#2121); that is expected and harmless now that `cloud-init/stage-1.yaml` is
   prod-length — it completes inside the window. Reconnect after the reset and
   assert:

   ```bash
   cloud-init status --wait          # expected: status: done
   docker --version                  # expected: a version line, not "command not found"
   systemctl is-active docker        # expected: active
   ```

3. The repo is checked out on the box at `/srv/ds-platform`. The box runs the
   stg-infra project from its compose dir, `/srv/ds-platform/infra/deploy/compose/stg-infra`,
   and nothing refreshes that checkout as a whole — slots run from their own shipped
   trees (`$HOME/ds-platform.slots/<slot>`), and the `infra/dev-stand/*` files the
   compose mounts by `../` paths stay as they were checked out. The edge's file the
   compose mounts from its OWN dir (`./Caddyfile` → caddy) is owned by the stage `main`
   converge: see [Edge config apply](#edge-config-apply); `./postgres/postgresql.conf`
   is not (still the hand copy). The SHA it last installed is
   in `/srv/ds-platform/infra/deploy/compose/stg-infra/.ds-edge-config`.
4. `/etc/ds-platform/stage.env` written from `infra/deploy/stage.env.example`, mode
   `0600`, owner `root:root`. Any value containing `$` — above all
   `STAGE_BASIC_AUTH_HASH` — MUST be single-quoted: the box sources the file with
   `set -a; . stage.env`, which expands `$2a`/`$14` and silently truncates a bcrypt
   hash (see the comment above that key in `infra/deploy/stage.env.example`).
5. Alloy pushes the box's node metrics and journald to BBM's mon (`instance=ds-stage-1`,
   `tenant=ds`). It is a provisioning step on the running box, not cloud-init: the push
   credential cannot exist at first boot and the download would break the #2121 window.
   A box rebuild loses it; repeat this step, or `HostTelemetryStale-ds-stage-1` fires
   (warning, stage only). The installer's source of truth is the `bbm` repo at
   `origin/main`; from a checkout of it:

   ```bash
   cd infra/monitoring
   scp alloy/host-config.alloy.tpl scripts/install-alloy-host.sh ds-stage-1:~/
   ```

   On the box, write `~/alloy.env` (mode `0600`) with the keys the installer's header
   names: `ALLOY_INSTANCE=ds-stage-1`, `ALLOY_TENANT=ds`, `ALLOY_VERSION=v1.19.2`,
   `MON_PUSH_URL_PROM` / `MON_PUSH_URL_LOKI`, `ALLOW_MON_PUSH_CREDENTIAL_CHANGE=0` and
   the shared `MON_PUSH_USER` / `MON_PUSH_PASSWORD`, the bounded exception above (#3778).
   The operator types the credential on the box — never in chat, a repo or this file. Then:

   ```bash
   sudo bash ~/install-alloy-host.sh ~/host-config.alloy.tpl ~/alloy.env
   systemctl is-active alloy        # expected: active
   ```

   Then confirm the series on mon: `node_boot_time_seconds{instance="ds-stage-1"}` is
   present in Grafana Explore, and `HostTelemetryStale-ds-stage-1` is Normal. The mon
   push allowlist already holds this box's egress IP (`200.169.178.154`, bbm #189); a
   rebuild that changes the IP needs that allowlist updated in bbm too (push gets `403`).

6. The team chat desk's hourly timer (bounded exception 2 above). Like Alloy it is a
   provisioning step on the running box, not cloud-init, and a box rebuild loses both the
   units and the token. Repeat it from a checkout of `main` on the operator's machine, or
   `pnpm bootstrap` warns that the last desk run is stale:

   ```bash
   pnpm team-chat:timer --token-file ~/.ds-platform/team-desk-dispatch.token
   ```

   The token file is deleted after an install, so a rebuild needs a new token; revoke the
   old one. How to create it: `tools/team-chat/README.md` → «The hourly timer».

## Bring-up order

The order matters twice: Zitadel refuses to boot before Postgres is healthy, and the
converge refuses to run before Zitadel is ready.

```bash
cd /srv/ds-platform/infra/deploy/compose/stg-infra

# HOW COMPOSE IS INVOKED ON THIS BOX. Compose *interpolation*
# (${POSTGRES_PASSWORD:?}, ${IDP_SECRET_KEY:?}, ${IDP_BOOTSTRAP:+...}) resolves from the
# invoking SHELL or a `.env` beside the compose file — never from `env_file:`, which
# only populates the container. `sudo` also drops the caller's environment. So every
# compose command on this box sources the box env first, exactly as production does
# (`infra/deploy/README.md` step 9, `tools/deploy/prod.mjs`):
#
#     sudo bash -c 'set -a; . /etc/ds-platform/stage.env; set +a; docker compose ...'
#
# A plain `sudo docker compose up -d` aborts with "required variable
# POSTGRES_PASSWORD is missing"; and had it started, ${IDP_BOOTSTRAP:+...} would have
# resolved EMPTY, the first init would never create `ds-bootstrap`, and the converge
# chain below (and AC5) would be unreachable.

# 0. A /etc/ds-platform/stage.env generated from an EARLIER copy of
#    infra/deploy/stage.env.example carries EMAIL_DELIVERY_MODE=sink, which is not a
#    value provision.sh or the api env schema accepts (mailpit | real — Mailpit IS the
#    email sink) and which aborts the converge. Edit it to EMAIL_DELIVERY_MODE=mailpit
#    before the converge; SMS_DELIVERY_MODE=sink is unchanged.
#
# 1. FIRST bring-up ONLY: set IDP_BOOTSTRAP=1 in /etc/ds-platform/stage.env BEFORE
#    this step — the FIRSTINSTANCE_* block is read only on a fresh init — and unset
#    it again in step 3.
sudo bash -c 'set -a; . /etc/ds-platform/stage.env; set +a; \
  docker compose up -d --build postgres redis minio cerbos mailpit sms-sink sms-aero-adapter'
sudo bash -c 'set -a; . /etc/ds-platform/stage.env; set +a; docker compose ps'  # all healthy first

sudo bash -c 'set -a; . /etc/ds-platform/stage.env; set +a; docker compose up -d idp'
sudo bash -c 'set -a; . /etc/ds-platform/stage.env; set +a; docker compose logs -f idp'  # init migrations

# 2. Copy the bootstrap PAT out of the container tmpfs to a root-only file, and place
#    the login client's PAT where idp-login expects it (both OUTSIDE the repo
#    checkout, so a slot sync never wipes them).
#
#    The Zitadel image is DISTROLESS — no shell, no coreutils — so
#    `docker compose exec -T idp cat /pat/pat.txt` fails with
#    `exec: "cat": executable file not found`. Read the file through the HOST view of
#    the container rootfs, as both existing recipes do
#    (`infra/dev-stand/idp/bootstrap.md`, `infra/deploy/README.md` step 9).
PID=$(sudo docker inspect stg-infra-idp-1 --format '{{.State.Pid}}')
sudo cat /proc/$PID/root/pat/pat.txt | sudo tee /etc/ds-platform/idp-bootstrap-pat.txt >/dev/null
sudo chmod 600 /etc/ds-platform/idp-bootstrap-pat.txt

#    idp-login-client.pat permissions are LOAD-BEARING (#866): zitadel-login runs as
#    uid 1001 (`nextjs`), so the copy MUST be owner uid 1001, mode 400. A root:root
#    0600 file bind-mounts fine but is unreadable inside the container -> empty
#    service token -> EVERY cookie-less (cold) login 500s while sessions with existing
#    cookies keep working; that was a 9-day silent production outage, #866
#    (`infra/deploy/README.md`). idp-bootstrap-pat.txt itself stays 600 root:root ON
#    PURPOSE — its only consumers are sudo ops steps; no container mounts it.
sudo install -m 400 -o 1001 /etc/ds-platform/idp-bootstrap-pat.txt /etc/ds-platform/idp-login-client.pat
sudo stat -c '%a %u %n' /etc/ds-platform/idp-login-client.pat
# MUST print: 400 1001 /etc/ds-platform/idp-login-client.pat

#    Give the Login its own cookie-signing secret (once per box; the value stays here).
#    Too short is worse than absent — infra/deploy/stage.env.example says why.
sudo sed -i '/^IDP_LOGIN_SESSION_COOKIE_SECRET=/d' /etc/ds-platform/stage.env
printf '\nIDP_LOGIN_SESSION_COOKIE_SECRET=%s\n' "$(openssl rand -base64 32)" | sudo tee -a /etc/ds-platform/stage.env >/dev/null
#    /healthy does not test the secret, /ready does — once step 3 has started idp-login:
#      sudo docker exec stg-infra-idp-login-1 node -e \
#        "fetch('http://localhost:3000/ui/v2/login/ready').then(r=>console.log(r.status))"   # 200

# 3. Unset IDP_BOOTSTRAP in /etc/ds-platform/stage.env (so a restart never re-inits),
#    then start the rest.
#
#    Removing IDP_BOOTSTRAP changes the INTERPOLATED env of `postgres` and `idp`
#    (${IDP_BOOTSTRAP:+...} now resolves empty), so this `up -d` RECREATES both of
#    them even though only idp-login and caddy are named. That is expected and not a
#    data loss: `pgdata` is a named volume and survives the replacement. WAIT for
#    `idp` to report healthy again (~10 s) before running the converge below.
sudo bash -c 'set -a; . /etc/ds-platform/stage.env; set +a; docker compose up -d idp-login caddy'
sudo bash -c 'set -a; . /etc/ds-platform/stage.env; set +a; docker compose -p stg-infra ps idp'
# expected: `running (healthy)` before continuing to the converge.
```

## Edge (#2062)

`Caddyfile` is the whole C2 deliverable: one wildcard site `*.stage.doctor.school`
behind the owner-managed wildcard A record (added in the Beget zone 2026-09-10,
→ `200.169.178.154`).

- **On-demand TLS.** No certificate is pre-issued. Caddy asks
  `http://127.0.0.1:2020/ask` before every ACME order, and the answer comes from the
  host-name convention alone: the `@stage_ask` matcher answers 200 for the shared `id`
  host and for every well-formed `<app>-<slot>.<base domain>` name, 404 for everything
  else. There is no registry and no generated include, so `ask` does **not** know which
  slots are live — any regexp-shaped name, `api-pr-4242` with nothing behind it
  included, passes the check, gets a REAL Let's Encrypt certificate and then a 502. A
  malformed name is refused before any ACME order starts. The bound that protects the
  zone is therefore the issuance quota, not an allow list: see «Certificates cost
  quota» below. The site is bound to `127.0.0.1:2020`, not `:2020`: this container is
  attached to every slot network, so an unbound listener would expose the responder to
  code running inside a preview.
- **noindex.** The `(staging_guard)` snippet sets `X-Robots-Tag: noindex, nofollow`
  on the wildcard site, so it rides every response — 200, 401, 404 alike.
- **Basic auth.** ONE pair for the whole stand, `STAGE_BASIC_AUTH_USER` +
  `STAGE_BASIC_AUTH_HASH` (bcrypt, `caddy hash-password`). The values come from
  `/etc/ds-platform/stage.env` and are handed to the container by the `environment:`
  block of the `caddy` service in `compose.yml` — `env_file:` alone would not reach
  Caddy's `{$VAR}` placeholders in a way the config reload keeps stable. The
  cleartext pair the operator types lives beside it in
  `/etc/ds-platform/stage-basic-auth.txt`, **`0600 root:root`**, the same mode and
  owner as `stage.env`: it is a live credential, not a note.
- **One prompt per browser, then a stand-wide gate cookie (#2210).** Browsers cache
  basic-auth per HOST and every slot is a new set of hosts, so without this the owner
  was challenged on every preview. On a basic-auth success the slot handler appends
  `Set-Cookie: ds_stage_gate=<STAGE_GATE_TOKEN>; Domain=<STAGE_BASE_DOMAIN>; Path=/;
Max-Age=31536000; Secure; HttpOnly; SameSite=Lax`; a request carrying that cookie
  (matched by `header_regexp` on the full token between cookie separators) skips
  `basic_auth` on every current and future slot host. The `Set-Cookie` sits inside a
  `route` block AFTER `basic_auth` — outside one Caddy orders `header` before
  `basic_auth` and the token would ride the 401 out to strangers. `STAGE_GATE_TOKEN`
  is generated on the box (`openssl rand -hex 32`, hex so it is regexp-inert), lives
  in `stage.env` next to the basic-auth pair and holds the same trust level as the
  password. Rotate it by writing a new value and `srv up -d --no-deps caddy` (an
  environment change needs a recreate; a reload keeps the old value), then RE-ATTACH
  the live slot networks — a recreated container comes back on `stg-infra` only, and
  every slot answers 502 until `docker network connect slot-<slot> stg-infra-caddy-1`
  is repeated for each live slot (see «Operating» below) — after which every browser
  is asked once more. Non-browser callers (`pnpm stage:slot up`'s `/v1/health` leg, `pnpm e2e:stage`,
  curl) keep basic-auth and never receive the cookie unless they authenticate. The
  `id` vhost, the Centrifugo paths and the back-channel logout POST are untouched (no
  challenge, no cookie); the unknown-host 404 stays a plain challenge.
- **Base domain.** The site address `*.{$STAGE_BASE_DOMAIN}`, the `id` vhost and the
  `@stage_ask` matcher all read `STAGE_BASE_DOMAIN` from `stage.env` via the `caddy`
  service's `environment:` block. `tools/staging/slot.mjs` reads the SAME variable to
  derive the literal hosts it asserts against after a converge — one variable, two
  consumers, one value. Change it in `stage.env` and both sides follow.
- **One regexp, every slot host.** `@stage_slot` matches
  `^(academy|doctor|admin|api)-(main|pr-[1-9][0-9]{0,9})[.]` on `Host`, and a `map`
  table turns the `<app>` label into the slot's compose service and port — four vhosts
  per slot (`academy-`, `doctor-`, `admin-`, `api-<slot>`) with nothing typed and
  nothing generated. A slot coming up or going down never reloads Caddy. The slot
  alternation is the same one `SLOT_NAME_RE` in `tools/staging/slot.mjs` spells, and
  `tools/staging/stage-edge.test.mjs` derives its expectation FROM that constant: a
  name the edge admitted but the tool could not create would mint a certificate for a
  slot that can never exist.
- **`id` vhost.** The shared Zitadel: `/ui/v2/login/*` → `idp-login:3000`, everything
  else → `h2c://idp:8080`, the production shape of `id.doctor.school`.
- **`mailpit` and `sms-sink` vhosts.** The shared mail and SMS sinks, both behind the
  `staging_gate` cookie/basic-auth gate and admitted by `@stage_ask` as single fixed
  labels. `sms-sink` (#2878) publishes only its read API — `GET /api/messages` and
  `GET /healthz` → `sms-sink:8090`; any other method or path answers 405 before the
  gate, so the IdP webhook `POST /` that stores a message stays reachable only from
  inside the box. The stage e2e run reads delivered SMS codes through it
  (`E2E_SMS_SINK_URL`, `tools/staging/README.md` → Reading SMS codes).
- **Access log (#4779).** One JSON line per request to any staging host, in production's
  masked format: client network, host, path, status, `duration` in seconds; no query
  string, no headers. It lives only in the container's json log (150 MB, the oldest lines
  rotate out; not shipped to Loki). One host, one window (UTC):

  ```bash
  sudo docker logs --since 2026-12-14T18:59:00Z --until 2026-12-14T19:01:00Z \
    stg-infra-caddy-1 2>&1 | grep '"host":"doctor-main.stage.doctor.school"'
  ```

  A line is written when the request **ends**, so end the window later than the wait you
  are chasing. `status: 0` is a client that left before an answer. No line means that no
  HTTP request for that host ended in the window.

**Alias contract — satisfied since #2064 part 1.** The slot handler proxies to the
container names `<slot>-portal:3001`, `<slot>-doctor:3004`, `<slot>-admin:3002`,
`<slot>-api:3000`, `<slot>-centrifugo:8000`. `infra/deploy/compose/slot/compose.yml`
publishes exactly those as `container_name: ${SLOT}-<service>` on the slot's own
network `slot-<slot>`, which `slot up` attaches this Caddy container to; the same five
names are derived and unit-tested as `containerAliases()` in `tools/staging/slot.mjs`.
Changing either side alone silently 502s the whole slot.

**The four basic-auth exemptions** — and only four, all because the caller carries no
browser credentials and authenticates by its own mechanism:

1. the two Centrifugo path families on `api-<slot>` (`/connection/websocket` and
   `/api/*`), guarded by Centrifugo's HMAC token and its API key, exactly as in
   production (`infra/deploy/compose/api-prod/Caddyfile`);
2. `POST /v1/auth/back-channel-logout` on `api-<slot>` — that method and that exact path
   only (`@stage_back_channel_logout`; a GET or any other path stays gated). Zitadel
   posts the OIDC back-channel logout (003 EARS-65) to the public slot api the slot's
   storefront clients are provisioned with (`tools/staging/idp.mjs`), and the Zitadel
   container resolves that public name like any client, so a challenge there drops
   every IdP-side session end (console, «sign out on all devices») before it reaches
   the slot. The endpoint verifies the signed logout token and is rate-limited
   (ADR-0015 §4 req. 9), and production has no gate in front of `api.` at all, so the
   exemption exposes nothing prod does not;
3. the whole shared IdP host `id.stage.doctor.school`. Every slot api reaches the IdP
   machine-to-machine through the PUBLIC issuer origin (`IDP_ISSUER` is the public URL
   in production too, `infra/deploy/api.env.example`), and converge form (b) does the
   same. A challenge there breaks OIDC discovery and token exchange while protecting
   nothing — Zitadel authenticates every caller on its own. `noindex` still applies to
   `id`;
4. the shared object-storage host `s3.stage.doctor.school` (#2223), routed to MinIO's
   S3 port only: a presigned SigV4 GET is its own authorization and an `<img src>` sends
   no basic-auth credentials.

**Certificates cost quota — a probe is an issuance, not a refusal.** Any name matching
the `<app>-<slot>.<base domain>` convention is admitted by `ask` whether or not a slot
is live, so a `curl --resolve` or an `openssl s_client` against one makes Caddy order a
REAL certificate. Let's Encrypt counts issuance per REGISTERED domain, which is
`doctor.school` — the same bucket production's `academy.`, `api.` and `id.` certificates
renew from, not a staging-only one (and a retry additionally spends the
duplicate-certificate limit). A name that does not resolve additionally fails validation, which counts against
the failed-validation limit. So: probe only hosts of slots that are actually up, and never
invent a name to test the edge — a malformed name (refused by `ask` before any ACME order)
is the only free probe there is.

### Acceptance (observed 2026-09-10, from an external client unless noted)

```bash
curl -sI https://academy-main.stage.doctor.school/
# observed: 401, Www-Authenticate: Basic realm="restricted",
#           X-Robots-Tag: noindex, nofollow
# doctor-main, admin-main -> 401; api-main /v1/health -> 401
# api-main /connection/websocket unauthenticated -> 502 (reaches the Centrifugo
#   route, NOT a Caddy 401 — the slot is not up yet, #2065)

curl -sI https://id.stage.doctor.school/.well-known/openid-configuration
# observed: 200 with X-Robots-Tag: noindex, nofollow and NO basic auth (exemption 3)

openssl s_client -connect academy-main.stage.doctor.school:443 \
  -servername academy-main.stage.doctor.school </dev/null 2>/dev/null | \
  openssl x509 -noout -issuer -subject -dates
# observed: issuer C=US, O=Let's Encrypt, CN=YE1
#           subject CN=academy-main.stage.doctor.school
#           notBefore 2026-09-10 02:21:32 GMT, notAfter 2026-12-09
```

Gate cookie (#2210, observed 2026-09-15 from an external client, slots `main`,
`pr-2198`, `pr-2205` live): no cookie and no credentials → 401 on `academy-pr-2205`,
`doctor-main`, `api-pr-2198`, `admin-pr-2205`, none of the 401s carrying a
`Set-Cookie`; basic-auth success on `academy-pr-2205` → 200 with
`Set-Cookie: ds_stage_gate=<64 hex>; Domain=stage.doctor.school; Path=/;
Max-Age=31536000; Secure; HttpOnly; SameSite=Lax`; that cookie alone → 200 on
`doctor-main`, `api-pr-2198/v1/health`, `admin-pr-2205`; a wrong token, the token with
a suffix, or another cookie carrying the same value → 401; a wrong basic-auth password
→ 401 with no cookie; basic-auth alone on `api-pr-2205/v1/health` → 200 (the health
leg of `slot up` is unchanged); `id` and `/connection/websocket` untouched.

On the box, with the pair from `/etc/ds-platform/stage-basic-auth.txt`: `academy-main`
→ 502 and `api-main /v1/health` → 502 (authenticated, no slot upstream yet), a wrong
password → 401. The pair was rotated 2026-09-10. The `ask` responder answered 200 for
`id`, `academy-main` and `api-main`; `/healthz` by IP → 200; `Host: academy-main…` on
`:80` → 308 to https; `Host: foo.example` → 404.

The current `Caddyfile` is re-verified on the box at the start of the owner-gated live
run tracked by **#2064** — `docker exec stg-infra-caddy-1 caddy validate --config
/etc/caddy/Caddyfile` and `docker compose -f infra/deploy/compose/stg-infra/compose.yml
config` before any `slot up` (spec §8 step 4).

Object storage per slot (#2223, observed 2026-09-15 with slots `main`, `pr-2205`,
`pr-2216` live and `pr-2216` converged on `15a5655`):

```bash
sudo docker exec stg-infra-minio-1 sh -c \
  'mc alias set local http://127.0.0.1:9000 "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD" >/dev/null && mc ls local'
# observed: [2026-09-15 12:27:33 UTC]     0B ds-pr-2216/

sudo docker inspect pr-2216-api --format '{{json .Config.Env}}'
# observed keys: S3_ACCESS_KEY S3_BUCKET_UPLOADS S3_ENDPOINT S3_FORCE_PATH_STYLE
#                S3_REGION S3_SECRET_KEY
# /etc/ds-platform/slots/pr-2216.env carries only the four non-secret ones —
# S3_SECRET_KEY reaches api/migrate by compose interpolation of MINIO_ROOT_PASSWORD

curl -sI https://s3.stage.doctor.school/
# observed: HTTP/2 400, server: MinIO, via: 1.1 Caddy,
#           x-robots-tag: noindex, nofollow — and NO 401, i.e. no gate (exemption 4)
```

Round trip from an operator machine against the slot bucket, using the api's own
adapter: `apps/api/test/taxonomy/media-real-storage.e2e-spec.ts` with
`S3_ENDPOINT=https://s3.stage.doctor.school` → **3/3 pass** (the three EARS-21 refusal

- recovery cases); a presigned GET produced by `S3ObjectStorage.urlFor` → `200`,
  `server: MinIO`, body intact, while the same object unsigned → `403`.

## Edge config apply

Every stage `main` converge of a SHA on `main` (`slot.mjs up main` / `reset main` — the
stage release driver's run on a push to `main`, or the operator's) runs the step
«install the stg-infra edge config» right after it ships the tree
(`tools/staging/edge-config.mjs`, the runtime-config mechanism prod uses,
`tools/deploy/lib/runtime-config.mjs`):

1. the inventory: the edge's bind mount of the shipped `compose.yml` — `./Caddyfile` →
   caddy, and nothing else;
2. a backup of the bytes the running caddy serves, root-only in
   `/var/lib/ds-platform/stg-infra-edge-config/previous` (kept on a re-run of the same SHA);
3. the Caddyfile copied from the shipped tree into this compose dir;
4. `caddy validate` of the new Caddyfile inside the running `stg-infra-caddy-1`, on
   stand-in values for every `{$VAR}` / `{env.VAR}` it reads (never the real stage.env
   values); the log gets the verdict and the validator's error lines only;
5. a `docker exec cat` comparison, a `docker restart` of caddy only if it is stale
   (waited until healthy) and the comparison again;
6. the marker `.ds-edge-config` (`sha=` / `installed=`) and its converge-log line
   `stage-edge-config=installed <sha> at <time> (<marker path>)`.

Any failure puts the previous Caddyfile back (and restarts caddy onto it only if this run
restarted it) and fails the converge — a red stage-suite. A PR slot, or a `main`
converge of a hotfix ref not on `main`, never runs the step. A restart is not a
recreate: the container keeps every slot network `slot up` connected it to.
`postgres/postgresql.conf` on the box is NOT managed by the converge: it is still the
hand-copied file in `/srv/ds-platform`, and postgres is never restarted by it.

Why a restart and not `caddy reload`: a single-file bind mount does not survive the
replacement of the host file — the running container keeps the old inode and
`caddy reload` re-reads the stale content (seen 2026-09-15). Break-glass only, when no
`main` converge can run: re-run `ds-slot up main --ref <sha>` from an operator machine;
never edit the files on the box by hand (the next converge replaces them).

## Zitadel converge

The same idempotent read-before-write converge the dev stand and production use
(`infra/dev-stand/idp/provision.sh` + `idp-policy.mjs`, #1997) — no staging-specific
script exists or should. Run it after every bring-up and after any PR that changes
provisioning.

`provision.sh` REQUIRES a base URL — `IDP_BASE_URL` or `--base-url`; without one it
aborts with `set IDP_BASE_URL or --base-url`. `stage.env` carries no `IDP_BASE_URL`,
so every invocation below passes it explicitly. Which value is correct depends on
whether the edge (#2062) exists yet, so there are two forms.

**(a) Before #2062 — no `id.stage` vhost and no public DNS yet.** Zitadel answers only
for its own configured external domain: from inside the `stg-infra` network the same
management request returns 404 with `Host: idp:8080` and 200 with
`Host: id.stage.doctor.school` (or `id.stage.doctor.school:8080`). The `idp` service
also publishes no host port. So the converge runs in a throwaway container ON that
network, with the external domain pointed at the `idp` container by `--add-host`:

```bash
# stage.env is root:root 0600 and carries values with spaces (IDP_SMTP_SENDER_NAME),
# so source it AS ROOT with `set -a` — the invocation production uses for
# provision.sh (`infra/deploy/README.md` step 9). `env $(grep ... | xargs)` word-splits
# those values and silently passes a truncated env.
sudo bash -c 'set -a; . /etc/ds-platform/stage.env; set +a; \
  IDP_IP="$(docker inspect stg-infra-idp-1 \
    --format "{{(index .NetworkSettings.Networks \"stg-infra\").IPAddress}}")" && \
  docker run --rm --network stg-infra \
    --add-host "id.stage.doctor.school:$IDP_IP" \
    -e IDP_BASE_URL=http://id.stage.doctor.school:8080 \
    -e EMAIL_DELIVERY_MODE -e SMS_DELIVERY_MODE \
    -e IDP_PROJECT_NAME -e IDP_APP_NAME -e IDP_SEED_ROLE \
    -e IDP_BOOTSTRAP_USERNAME -e IDP_LOGIN_BASE_URI \
    -e IDP_REDIRECT_URIS -e IDP_POST_LOGOUT_URIS \
    -e IDP_NOTIFICATION_LANGUAGE -e IDP_RESTRICT_LANGUAGES \
    -e IDP_SMTP_HOST -e IDP_SMTP_SENDER_ADDRESS -e IDP_SMTP_SENDER_NAME \
    -e IDP_SMTP_REAL_PROVIDER -e IDP_SMTP_REAL_HOST -e IDP_SMTP_REAL_PORT \
    -e IDP_SMTP_REAL_USER -e IDP_SMTP_REAL_PASSWORD \
    -e IDP_SMTP_REAL_SENDER_ADDRESS -e IDP_SMTP_REAL_SENDER_NAME \
    -e IDP_SMS_SINK_ENDPOINT -e IDP_SMS_AERO_ENDPOINT \
    -e IDP_SIGN_IN_BASE_URI -e IDP_BACK_CHANNEL_LOGOUT_URI \
    -e IDP_ACADEMY_APP_NAME -e IDP_ACADEMY_REDIRECT_URI -e IDP_ACADEMY_POST_LOGOUT_URI \
    -e IDP_DOCTOR_APP_NAME -e IDP_DOCTOR_REDIRECT_URI -e IDP_DOCTOR_POST_LOGOUT_URI \
    -v /srv/ds-platform/infra/dev-stand/idp:/idp:ro \
    -v /etc/ds-platform/idp-bootstrap-pat.txt:/pat.txt:ro \
    -w /idp alpine:3.20 \
    sh -c "apk add --no-cache bash curl jq >/dev/null && \
      ./provision.sh --pat-file /pat.txt"'
```

`alpine:3.20` plus `apk add bash curl jq` is used because no one-shot image carrying
that trio is vendored anywhere under `infra/`, and bash + curl + jq are exactly what
`provision.sh` declares it needs.

The `-e` list is not a selection: the container inherits NOTHING from the sourced
shell, so it mirrors `provision.sh`'s whole env contract, re-derivable with

```bash
grep -oE '\$\{(IDP_[A-Z0-9_]+|EMAIL_DELIVERY_MODE|SMS_DELIVERY_MODE|PAT)[:}]' \
  infra/dev-stand/idp/provision.sh | sort -u
```

minus `IDP_BASE_URL` (set explicitly above) and `PAT` (supplied by `--pat-file`). Each
is passed BARE, so it takes the value `stage.env` exports and an unset one falls
through to the script's own default — exactly as it does on the host in form (b). Keep
the list in step with that grep whenever `provision.sh` gains a variable: a name left
out is not a no-op, it silently converges the script's DEV default onto the shared
stage instance (`IDP_PROJECT_NAME`/`IDP_APP_NAME` fall back to `ds-platform-dev`, and
both objects are looked up BY NAME — an omission creates a second project and a second
OIDC app rather than converging the stage pair).

The six storefront URIs (`IDP_SIGN_IN_BASE_URI`, `IDP_BACK_CHANNEL_LOGOUT_URI`,
`IDP_{ACADEMY,DOCTOR}_{REDIRECT,POST_LOGOUT}_URI`) are deliberately absent from
`stage.env`: `provision.sh` has no default for them and skips its storefront-client
step when none is set, because on stage the per-slot storefront clients belong to
`tools/staging/idp.mjs` (`ds-storefront-{academy,doctor}-<slot>`, created on
`up`/`sync`, removed on `down` — the `-main` pair is the live `main` slot's). They stay
in the `-e` list so the list keeps matching the grep. The same run moves Login V2 to
per app (ADR-0015 §4): it pins the headless app and the Management Console to
`IDP_LOGIN_BASE_URI` and only then turns the instance flag `loginV2.required` off. Every
`stage:slot` redirect converge rewrites that headless app too, and only tooling that carries
its loginVersion as desired state (#3169) keeps it on Login V2 — older tooling resets it to
Login V1 and the api's headless sign-in 500s. So the order on stage is: the #3169 tooling merges to
`main` → the stage `main` redeploy picks up the new tooling → this provision run (flag off) →
`pnpm stage:slot sync main`; never the flag-off run before that merge. After it, every
`stage:slot` command runs from a checkout that contains #3169 (rebase a worktree onto
`main` first): the tooling is the checkout's own, so a stale worktree still writes Login V1.

Because both forms therefore read the same values, they converge the same project, the
same app, the same providers — and, as observed on the box on 2026-09-10, the same
login URI. Switching to form (b) after #2062 re-converged nothing: form (b) was run
twice from the host and BOTH runs printed only `already ...` lines, the login URI step
included, with no `converged` write on the first one. AC5's «only `already ...`»
idempotency therefore holds across the form switch as well as across two consecutive
runs of one form.

**(b) After #2062 — the `id.stage` vhost exists.** Then the production shape applies
(`infra/deploy/README.md` step 9): run it straight on the host against the public base
URL, no container and no `--add-host`.

```bash
sudo bash -c 'set -a; . /etc/ds-platform/stage.env; set +a; \
  cd /srv/ds-platform/infra/dev-stand/idp && \
  IDP_BASE_URL=https://id.stage.doctor.school \
  ./provision.sh --pat-file /etc/ds-platform/idp-bootstrap-pat.txt'
```

**Then hand the api its credentials (#2226).** The converge registers the OIDC app, but
nothing writes the API-side keys: a slot's `api` binds the real Zitadel adapter only when
`IDP_ISSUER` (rendered per slot by `slot.mjs`) AND `IDP_SERVICE_TOKEN` are both set
(`apps/api/src/auth/idp/idp.module.ts`); otherwise it boots the in-memory
`FakeIdpClient` with no error — registration and login "work", the accounts live in
that container's memory and vanish on the next `sync`, and the golden accounts
`reset-identities` writes into Zitadel are refused (401) at the sign-in host's password step
(`POST /v1/sign-in-host/login`). That is how
the stand ran from its bring-up until 2026-09-15. Fill the four keys in
`/etc/ds-platform/stage.env` exactly as `api.env` on prod (`stage.env.example` → «API-side
IdP credentials»: the bootstrap PAT as the service token, client id / project id from
the `IDP_CLIENT_ID=` / `IDP_PROJECT_ID=` lines provision.sh prints on stdout — never
the `reused app <id>` stderr line, that is the app id — the client secret from the
`IDP_CLIENT_SECRET=` line on creation or from `_generate_client_secret`), then recreate
the api of every live slot. `/etc/ds-platform` is `0700 root`, so the slot list MUST be
read under `sudo` — a bare `ls` from the `deploy` shell expands to nothing and the loop
silently recreates zero containers (the 2026-09-15 fix named the slots explicitly:
`for S in main pr-2205 pr-2216`):

```bash
for S in $(sudo ls /etc/ds-platform/slots | sed 's/\.env$//'); do
  sudo docker compose --env-file /etc/ds-platform/stage.env --env-file /etc/ds-platform/slots/$S.env \
    -p slot-$S -f /home/deploy/ds-platform.slots/$S/infra/deploy/compose/slot/compose.yml \
    up -d --no-deps --force-recreate api
done
# proof: golden.doctor.verified@example.test + DS_GOLDEN_PASSWORD_DOCTOR_VERIFIED →
# sign in at https://<slot storefront>/login → the sign-in host (id-<slot>.<base>) password step
# answers 200 and the storefront callback lands signed in (the only credential path, #3565)
```

Two standing rules come with the shared instance (spec §3 «Identity»):

- A PR that changes `provision.sh` or `idp-policy.mjs` is **serialized repo-wide like
  a migration** — one in flight; its preview converges the shared IdP and every other
  slot sees the change. The PR body says so.
- **Re-pass every redirect / post-logout URI**, never just the new one: the converge
  sends the URI set as a whole, so a partial list silently drops the others. This has
  bitten production twice (`infra/deploy/README.md`).

## Slots (#2064)

A **slot** is one deployed copy of the platform: `main` (the persistent staging copy
of `origin/main`) or `pr-<N>` (a preview of one open PR). Its compose project is
`infra/deploy/compose/slot/compose.yml`, one file for every slot, driven only by
`tools/staging/slot.mjs` — which runs on the **operator's machine**, out of a worktree,
and reaches the box over SSH. The box carries no workspace checkout, no Node of ours and
no script of the stand: it runs containers, and that is all (spec §3 «Host runtime», §8
step 4). The one host unit of ours, the desk timer, is not part of the stand (bounded
exception 2 above).

```bash
pnpm stage:slot up   main    --ref <sha>   # first bring-up / converge
pnpm stage:slot sync pr-2064 --ref <sha>   # re-converge to a new SHA
pnpm stage:slot down pr-2064               # tear down, drop the database
pnpm stage:slot status                     # live slots + the IdP redirect set
pnpm stage:slot gc                         # reclaim disk
pnpm stage:slot reset main --yes --ref <sha>   # re-clone ds_main, then converge again
pnpm stage:slot reset-identities main      # re-converge the golden accounts only
```

`--ref` takes the FULL 40-character commit SHA and there is no second spelling: a bare
positional SHA is refused, because two spellings is how a workflow edit ships the wrong
ref silently. `DS_STAGE_SSH` (default `ds-stage-1`) picks the SSH destination, and
`STAGE_BASIC_AUTH_PASS` must be exported on the operator machine — the box stores only
the bcrypt hash, so without the plaintext the post-converge health assertion cannot
authenticate past Caddy's 401.

`reset main --yes --ref <sha>` is the escape hatch for a poisoned staging database: it
drops `ds_main`, re-clones it from `ds_golden` and re-runs the ordinary converge on that
SHA. `main` is the only resettable slot (a preview's database is re-cloned by its every
converge, so `sync` already is its reset), `--yes` is mandatory, `ds_golden` is never
touched, and every run appends one audit line to `/var/log/ds-platform/slot.log`
**before** it drops anything.

**The sign-in host per slot (#3171, ADR-0015 §4).** Every slot serves its sign-in host
at `login-<slot>.<base>` (the `login` container, port 3005), the Login V2 base URI its
`ds-storefront-{academy,doctor}-<slot>` clients carry. Before `up -d`, the converge step
«converge the slot's sign-in host clients and env» converges those two clients, reads
their client ids and writes the root-only `/etc/ds-platform/slots/<slot>.sign-in.env`
(0600): `IDP_{ACADEMY,DOCTOR}_CLIENT_ID`, the two clients' `private_key_jwt` keys
`IDP_{ACADEMY,DOCTOR}_CLIENT_KEY` (Zitadel JSON application keys, kept while their key id
is still listed on the app, re-minted when revoked), plus a per-slot `SIGN_IN_RECORD_KEY`
and `INTERNAL_API_TOKEN`, minted by the tool on the first converge (32 random bytes each)
and kept on every later one; only key ids and «kept»/«minted» are logged. Only the api
mounts it. The portal and doctor containers mount the root-only `<slot>.internal.env`
instead — `INTERNAL_API_TOKEN` alone, the api's value from the same converge — and call
the slot api at `INTERNAL_API_URL=http://api-proxy:3000` (003 EARS-62/71). The non-secret half (`IDP_SIGN_IN_BASE_URI`, the storefront
`/login` URLs) is in `<slot>.env`. So the api's sign-in-host module is ON in every slot.
`down` of a preview removes both files; `main` keeps its key. Nothing here is in `stage.env`.

The sign-in host only renders once the stage instance runs Login V2 **per app**: the
instance flag `loginV2.required` must be `false`, or Zitadel sends every app to the
shared Login V2 UI and never to `login-<slot>`. That flag is a ONE-OFF instance setting,
not per-slot state: it is flipped by the `provision.sh` run described in «Zitadel
converge» (the Login V2 per app paragraph), in that order, once — the slot converge does
not touch it. Before the first slot routes `login-<slot>`, confirm the stage instance
answers `loginV2.required: false` (Console → Instance → Features, or `GET
/v2/features/instance`); if it is still `true`, run that provision step first.

**No registry, no rendered includes.** Nothing on the box records which slots exist:
`docker ps` and its compose-project labels are the single authority, and `status` reads
them live. The edge no longer mounts anything generated — see «The edge is static» below —
so `/var/lib/ds-platform/slots.json` and `/etc/ds-platform/caddy` are gone, together with
the `slot render` subcommand that used to write them.

**The edge is static.** `Caddyfile` derives the upstream from the matched host name with
ONE regexp over the `<app>-<slot>.<base domain>` convention (`academy` → the slot's
`portal`, `doctor`, `admin`, `api`, plus the two Centrifugo path families and the
back-channel logout POST on `api-<slot>`),
so a slot coming up or going down **never reloads Caddy**. The on-demand-TLS `ask`
responder answers 200 from that same regexp plus the shared IdP host and 404 for
everything else: a well-formed name with nothing behind it gets a certificate and then a
502, while a malformed name is refused before any ACME order starts.
`tools/staging/stage-edge.test.mjs` asserts the two copies of the regexp agree and that
nothing generated is imported or mounted.

**The ask site is plain HTTP on loopback, by design.** Its address is
`http://127.0.0.1:2020` — the scheme is load-bearing. `on_demand_tls { ask … }` dials
it over the container loopback in plain HTTP, while a bare `127.0.0.1:2020` address
would activate automatic HTTPS (Caddy does that for an IP host exactly as for a
domain) and answer TLS on that port; every ask would then fail and **no** host under
the wildcard site could ever get a certificate. The loopback bind still stands: this
container is attached to every slot network, so the responder must not be reachable
from inside a preview.

**What a converge does, in order.** Ship the committed tree at `--ref` into
`$HOME/ds-platform.slots/<slot>` over SSH → write the per-slot env file → **pull the
recorded digests and tag them** `ds-<image>:<sha>` (global per commit, so two slots on one
commit share images) → clone the database from `ds_golden` (never for
`main`, which is persistent and forward-migrated) → migrate and seed through the
containerized `migrate` one-shot → `up -d` → attach this Caddy to the slot network →
converge the golden identities and the whole redirect-URI set at the shared Zitadel →
assert `/v1/health` reports the deployed SHA. Nothing pulls an image and nothing writes a
registry file.

**Teardown is total, and never silent.** `down` re-renders
`/etc/ds-platform/slots/<slot>.env` before it calls compose (compose aborts on a
missing `--env-file`, so a deleted file would otherwise make the slot un-tearable),
then detaches Caddy, `compose down -v`, and finally makes the `slot-<slot>` network and
the slot's images **absent**: each is probed (`docker network inspect` / `docker image
inspect`) and removed only if it is still there. Compose owns that network and normally
takes it with `down -v`, so «already gone» is the expected success and removes nothing;
a resource that survives and then refuses to be removed is a hard failure.

**No step is allowed to fail.** Every command — `up`, `sync`, `down`, `gc` — aborts on
the first failure and exits non-zero, and no step's failure is merely printed. The two
commands that are not idempotent on their own, `docker network connect` and `docker
network disconnect`, are expressed as the membership fact instead: the tool asks
`docker network inspect slot-<slot> --format '{{json .Containers}}'` whether Caddy is
already on the network and issues the `connect`/`disconnect` only when the answer says it
must. So a `sync` (or a second `up`) of a live slot re-converges and exits **0** — it
never re-attaches — and a `down` of a slot whose `up` never reached the attach tears down
cleanly.

**Status output.** `pnpm stage:slot status` prints the live slots as `docker ps` reports
them, then the whole redirect-URI set the shared Zitadel app must hold (rendered when
`STAGE_BASE_DOMAIN` is in the box env), then the free space on `/var/lib/docker`.

**Redirect URIs and golden identities are converged, not owed.** The shared Zitadel app
accepts only registered redirect URIs, and that registration is a **whole-set** write, so
a per-slot write would silently drop the other slots: `up`, `sync`, `down` and `reset`
each write the full ordered set for every LIVE slot as their last step, ensure-present
(the current `oidc_config` is read first and the `PUT` is skipped when the sets already
match). `reset-identities` converges the golden accounts, writes the tool-owned
`DS_GOLDEN_SUB_*` file and flushes the slot's Redis logical database; it is **folded into
every `up`/`sync`** and is idempotent, and it also stands as a subcommand for an
identities-only re-run. Detail:
[`tools/staging/README.md`](../../../../tools/staging/README.md).

**Secrets stay in one file.** `/etc/ds-platform/slots/<slot>.env` is generated and
carries only non-secret values (`SLOT`, `SLOT_SHA7`, `SLOT_DB`, `DEPLOY_SHA`,
`REDIS_URL`, the public URLs, `IDP_ISSUER`, `MAILER_SMTP_FROM`). `DATABASE_URL` is
**not** written there: the slot compose assembles it from `stage.env`'s
`POSTGRES_PASSWORD` and the slot's `SLOT_DB`, so `POSTGRES_PASSWORD` exists in exactly
one file on the box.

**Sizing.** `main` plus at most **3** previews (`up` refuses the fourth). Redis
databases are exclusive: `main` owns 0, a preview starts at `1 + (N % 15)` and linear-
probes to the next free database — two slots never share one, and a collision moves the
newcomer instead of dead-ending its converge.

Allocation is capped at Redis database **15**, not 63: `compose.yml` raises the server
to `--databases 64` only to leave headroom for the shared infra, while a preview cap of
3 means 15 logical databases are already five times what a full box needs. The narrow
range keeps the deterministic start (`1 + (N % 15)`) short and its collisions rare;
raising the cap would be a one-constant change (`REDIS_DB_MAX` in `tools/staging/slot.mjs`)
if the box ever grows past three previews.

**Images.** The box builds no product image (#2981). `pnpm stage:slot up|sync` resolves the
digests `runtime-images.yml` recorded for the commit and the box pulls exactly those
(`tools/staging/README.md` → «`slot.mjs` in one paragraph»). The image bakes no
SmartCaptcha SITE key (#2981): the portal and doctor slot containers load the box env
`/etc/ds-platform/stage.env` as `env_file`, and the `@ds/auth-flow` server mounts read its
`SMARTCAPTCHA_SITE_KEY` per request (empty renders the inactive placeholder). It is one half of a
coherent trio — `stage.env.example` → «Bot protection», enforced by `up|sync` (#2207) — and a key
placed or changed after a slot is up reaches it on a container recreate, never a new image.

**Disk.** Every slot pull leaves two references per image: the local `ds-<image>:<sha>` tag
and the registry digest record (`<registry>/<image>@sha256:…`, `<registry>/pr/<image>@…`
for a PR build) with the same image ID. Removing the tag alone keeps the layers alive, so
the converge's retention (`prune images and build cache`) and `gc` both drop every registry
digest record no kept `ds-*` tag shares an image ID with — production's retention block;
`rmi` without `-f`, so a running container's image is refused and kept.

The box holds a **10 GB** free-space floor on `/var/lib/docker`, measured on the box. Every
`up`/`sync` checks it FIRST, before anything is shipped or pulled: below it, the box removes
the `ds-*:<sha>` images no container's bundle uses — except the newest four of each repo
(`main` + the three-preview cap), so another slot's fresh pull survives the window before its
`up -d` — and the orphaned registry digest records, then runs the dangling-image prune
`docker image prune -f --filter until=24h` (no `-a`: it would delete the kept tags too), and
measures again. A converge still
below the floor refuses with the free space in its message rather than pull onto a disk it
would fill — a full disk takes the shared `postgres` down (`postmaster.pid: No space left
on device`), and every slot's sign-in with it. Above the floor nothing extra runs, so the
BuildKit cache survives. `pnpm stage:slot gc` is the **operator subcommand** (not a timer:
no unit on the box runs it) that additionally removes slot-tagged images whose slot is not
live and holds the same floor; still below it after reclaiming, `gc` warns and exits 0. A
full-disk prune runs for tens of minutes: it prints a line whenever free space moves, under
a 15-minute no-output budget, so a working reclaim never reads as `STALLED` while one that
frees nothing for 15 minutes still does. The 10 GB is the same figure
as `BUILD_CACHE_RESERVED_SPACE` (`tools/staging/slot.mjs`) and api-prod's daemon
`builder.gc` cap, by a **different mechanism**: there it is a BuildKit cache cap
(`buildx prune --reserved-space`), here a free-disk floor. `gc` never calls `buildx`.

## Trust boundary

No CI agent runs on this box and no job of this public repository may ever execute here
(spec §5). Nothing pushes into the box either: an **operator** pulls the work in, from
their own machine, over their own SSH key — the same direction and the same shape
`tools/deploy/prod.mjs` uses for production.

What is in reach here: the box env (`/etc/ds-platform/stage.env`, the sinks and test
keys) and the box's Docker daemon. What can put code inside that reach: only a commit an
operator names with `--ref`, shipped from a worktree they control — a fork PR reaches the
box only if an operator deliberately converges it. What is out of reach: production
Postgres and Redis (no route — separate VPC) and every repository secret — nothing of
this stand runs in GitHub Actions, so none is ever needed. The box holds **no GitHub credential of
this repository**: with the registry gone the stand has nothing to authenticate to (the desk
timer's token reaches only `ds-team-desk`, bounded exception 2 above), so `STAGE_GH_READ_TOKEN` is no
longer a variable of this stand — an owner who minted one should revoke it and delete the
line from `/etc/ds-platform/stage.env`.

The PR-job side of the contract — dispatching a converge from a workflow and running the
regression suite against the slot — is step 6 (#2066).

## Day-to-day

```bash
# Same rule as the bring-up: source the box env, or interpolation aborts the command.
srv() { sudo bash -c "set -a; . /etc/ds-platform/stage.env; set +a; docker compose $*"; }

srv ps                       # health of the shared set
srv logs -f idp              # the usual suspect
srv restart caddy            # a wedged edge; a Caddyfile change arrives with the `main` converge (Edge config apply)
srv up -d --no-deps caddy    # after a stage.env change Caddy reads (STAGE_GATE_TOKEN rotation);
                             # the recreate drops the slot networks — put them back:
for n in $(sudo docker network ls --format '{{.Name}}' | grep '^slot-'); do
  sudo docker network connect "$n" stg-infra-caddy-1
done
srv up -d --build postgres   # after a postgres/Dockerfile change
srv up -d --no-deps idp      # after an `idp` change in compose.yml; between suites
```

A merged `compose.yml` change does not reach the box by itself: the `main` converge
installs only the Caddyfile. Copy the file into this compose dir first. `--no-deps` keeps
`up` from recreating the shared postgres as well. Recreating `idp` stops every sign-in on
the stand until it is healthy and deletes its docker log: save the log first if it is
needed.

`stg-infra` is never brought down to recycle a slot; slot lifecycle is
`tools/staging/slot.mjs` (step 4, #2064).

## Phase B acceptance (#2095)

The C1 acceptance criteria of spec §8 step 1, with the exact command for each. Run on
the box after `terraform apply` and the bring-up above; the output is pasted into
#2095 and cross-linked from the Phase A PR.

**AC1 — every shared service healthy.**

```bash
sudo bash -c 'set -a; . /etc/ds-platform/stage.env; set +a; docker compose -p stg-infra ps --format "{{.Service}}\t{{.State}}\t{{.Status}}"'
# expected: every row `running` and `(healthy)`; no `restarting`, no `unhealthy`
```

**AC2 — production Postgres is UNROUTABLE from the box.** The box's own VPC
(`twc_vpc.stage`, `stage-1.tf` L19-40) is `192.168.10.0/24` and is NOT peered with the
production VPC `192.168.0.0/24`. The isolation signal is therefore the ABSENCE of any
route into `192.168.0.0/24`: the box still holds a default route, so a packet addressed
to `192.168.0.10` leaves on the public path and is simply never answered.

```bash
ip -4 route show | grep -c '192\.168\.0\.'   # expected: 0 — no route into the prod VPC
ip -4 -br addr show eth1                     # expected: only 192.168.10.20/24 (own VPC)
timeout 5 bash -c 'cat < /dev/null > /dev/tcp/192.168.0.10/5432' ; echo "exit=$?"
# expected: exit=124 — the probe runs out its timeout unanswered. `exit=0` is red.
```

Negative check — what a WRONGLY peered box would print instead: a `192.168.0.0/24 dev
ethN` route (so the first command prints 1 or more), a second private address on the
interface facing production, and a TCP probe that returns promptly rather than running
out the 5-second timeout (`exit=0` when Postgres answers).

**AC3 — no CI agent on the box, and the bootstrap completed.**

```bash
cloud-init status --wait                     # expected: status: done
systemctl is-active docker                   # expected: active
ls /opt | grep -i runner ; echo "exit=$?"    # expected: no output, exit=1
systemctl list-units --all --no-legend | grep -i runner ; echo "exit=$?"   # same
# expected: nothing named like a CI agent, on disk or in systemd — slots are converged
# by an OPERATOR from their own machine over SSH (`pnpm stage:slot`), and CI never
# executes here. The box runs no unit of the stand (the desk timer, step 6, is the one
# host unit of ours) and no Node of ours:
#   command -v node ; command -v pnpm            # expected: both empty
#   systemctl list-units --all --no-legend | grep -i ds-slot ; echo "exit=$?"  # exit=1
```

**AC4 — no production credential on the box.** Two halves, defined in
`infra/deploy/stage.env.example` → «C1 ACCEPTANCE»: names that may only ever be
asserted POSITIVELY — a single must-be-empty grep red-lights on a correctly
provisioned box (staging legitimately sets its own secrets, and since 2026-09-17 its own dedicated
captcha pair — bot protection is ON on this box),
and blanking those to make it pass would silently stop exercising what they protect.

```bash
# HALF A — production-only names: absent or empty everywhere on the box.
# The `*.env` glob MUST expand inside the sudo shell: /etc/ds-platform is 0700 root, so
# the caller's own shell cannot expand it and a bare
# `sudo grep ... /etc/ds-platform/*.env` only prints `No such file or directory` — a
# non-check that reads like a pass.
sudo bash -c "grep -nE '^(RESEND_API_KEY|MAILER_FALLBACK_SMTP_USER|MAILER_FALLBACK_SMTP_PASSWORD|SMSAERO_EMAIL|SMSAERO_API_KEY|SMSAERO_SIGN|PGBACKREST_REPO1_S3_KEY|PGBACKREST_REPO1_S3_KEY_SECRET|PGBACKREST_REPO1_CIPHER_PASS|IDP_SMTP_REAL_HOST|IDP_SMTP_REAL_USER|IDP_SMTP_REAL_PASSWORD|IDP_SMTP_REAL_SENDER_ADDRESS|IDP_SMTP_REAL_SENDER_NAME)=.+' /etc/ds-platform/*.env" ; echo "exit=$?"
# expected: NO output and exit=1 — grep matching nothing IS the pass here.

# HALF B — this box's own values: set, and never still a template placeholder.
sudo grep -nE '^(POSTGRES_PASSWORD|MINIO_ROOT_PASSWORD|IDP_SECRET_KEY|IDP_BOOTSTRAP_ADMIN_PASSWORD|AUDIT_IDENTIFIER_PEPPER|LIFECYCLE_IMPACT_TOKEN_SECRET|CENTRIFUGO_API_KEY|CENTRIFUGO_TOKEN_HMAC_SECRET|STAGE_BASIC_AUTH_HASH|IDP_SERVICE_TOKEN|IDP_CLIENT_ID|IDP_CLIENT_SECRET|IDP_PROJECT_ID)=(CHANGE_ME|$)' /etc/ds-platform/stage.env
# expected: NO output — each is set and none is still a `CHANGE_ME_` placeholder. The
# four IDP_* API-side keys are the #2226 class: empty, they do not fail anything — every
# slot's api just boots the in-memory FakeIdpClient.

# HALF B — the sinks are what is actually selected.
sudo grep -E '^(EMAIL_DELIVERY_MODE|SMS_DELIVERY_MODE|IDP_SMTP_HOST|IDP_SMS_SINK_ENDPOINT)=' /etc/ds-platform/stage.env
# expected exactly: mailpit / sink / mailpit:1025 / http://sms-sink:8090/sms
# (`mailpit` IS the email sink — the only values provision.sh and the api env schema
# accept are `mailpit` and `real`; `EMAIL_DELIVERY_MODE=sink` aborts the converge.)

# HALF B — the captcha trio is COHERENT (#2207): OFF with an empty site key, or ON with
# BOTH halves of the stand's own captcha (Yandex Cloud console, never the production
# pair). Half a pair is the one state that passes every other check
# and still fails every sign-in with 403. `pnpm stage:slot up|sync` refuse it by name
# (`assertCaptchaCoherent` in tools/staging/slot.mjs); this is the same rule by hand.
sudo grep -E '^(BOT_PROTECTION_ENABLED|SMARTCAPTCHA_SERVER_KEY|SMARTCAPTCHA_SITE_KEY)=' /etc/ds-platform/stage.env
# expected OFF:  BOT_PROTECTION_ENABLED=false / SMARTCAPTCHA_SITE_KEY= (server key ignored)
# expected ON:   BOT_PROTECTION_ENABLED=true / SMARTCAPTCHA_SERVER_KEY=ysc2_… / SMARTCAPTCHA_SITE_KEY=ysc1_…
# When ON, the box holds no copy of the production key and no route to it, so print the
# pair id for the owner to compare against api-prod's — the same 20-char comparison
# `infra/deploy/README.md` step 3 uses. The comparison is recorded in #2095.
sudo sed -n 's/^SMARTCAPTCHA_SERVER_KEY=ysc2_\([^[:space:]]\{20\}\).*/stage captcha pair id: \1/p' /etc/ds-platform/stage.env
# expected when ON: exactly one line, and that pair id is NOT the production one.

# EXCEPTION (bounded, #3778) — the shared BBM mon push credential is ONLY in the two
# Alloy files, nowhere else on the box (and never under /etc/ds-platform). It matches
# by value. The value is read from stdin, so it never reaches argv or the output.
sed -n 's/^MON_PUSH_PASSWORD=//p' ~/alloy.env | sed -e "s/^[\"']//" -e "s/[\"']$//" | sudo grep -rlIF -f /dev/stdin /etc /home /srv /root 2>/dev/null | sort
# expected exactly: /etc/alloy/config.alloy and /home/deploy/alloy.env

# EXCEPTION (bounded, #4726) — the desk dispatch token is ONLY in its own file. By value,
# through stdin, as above.
sudo cat /etc/ds-platform/team-desk-dispatch.token | sudo grep -rlIF -f /dev/stdin /etc /home /srv /root 2>/dev/null | sort
# expected exactly: /etc/ds-platform/team-desk-dispatch.token
```

**AC5 — the Zitadel converge is idempotent** (it will be re-run by every preview that
touches provisioning).

Run the converge TWICE, using the form from «Zitadel converge» above that matches the
current state of the edge: form (a) (throwaway container on the `stg-infra` network,
`--add-host`, `IDP_BASE_URL=http://id.stage.doctor.school:8080`) before #2062, form (b)
(`IDP_BASE_URL=https://id.stage.doctor.school` from the host) after it. Either way
`IDP_BASE_URL` is mandatory — `provision.sh` aborts without it.

```text
# expected on the SECOND run: only "already ..." lines, no converge writes
```
