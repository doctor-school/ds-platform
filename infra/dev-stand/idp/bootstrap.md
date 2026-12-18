# Zitadel — OIDC application bootstrap (reproducible, per recipe)

The `idp` service (Zitadel v4, single binary, DB-backed) comes up self-contained
from `compose.core.yml` and serves OIDC discovery at the root once healthy. This
file turns the _application-level_ setup — the OIDC client the api BFF logs in
through, plus the org-owner credential the provisioner needs — into a scripted,
re-runnable procedure. No console click-paths.

All commands assume the **TrueNAS Hybrid** recipe (`DEV_SSH_HOST=truenas`,
`sudo docker`, remote dir `~/ds-platform-dev-stand`). On a host-only recipe drop
the `ssh truenas` prefix and the `sudo`. Endpoints come from your `.env.local` —
substitute your own `HOST`/ports; the values shown are the reference recipe's.

> **HOST choice.** The issuer must be the address the api on your dev machine
> resolves _and_ the address Zitadel advertises in discovery — they must be
> byte-identical or every OIDC client rejects the issuer. The reference recipe
> uses `truenas.local` (mDNS resolves from Windows to `192.168.1.115`); fall back
> to the static IP only if mDNS fails. Use the SAME value for
> `IDP_EXTERNAL_DOMAIN` and `IDP_ISSUER` (bare origin, **no path**).
>
> **Redirect URI is NOT the HOST.** `IDP_REDIRECT_URI` (and the URIs
> `provision.sh` registers) point at the **api/portal callback**, and those
> processes run on your **dev machine**, not on the Zitadel host. So the redirect
> URI is `http://localhost:3000/auth/callback` (api BFF) / `:3100/auth/callback`
> (portal) regardless of where Zitadel runs — even on the TrueNAS recipe, where
> `IDP_ISSUER` is `truenas.local` but the api still binds locally. The value in
> `IDP_REDIRECT_URI` must byte-match a redirect URI registered on the OIDC app
> (`provision.sh` step 3); a `truenas.local` redirect URI is **not** registered
> and Zitadel's `/oauth/v2/authorize` returns `400 invalid_request` ("redirect_uri
> is missing in the client configuration"), failing every login (#159).

---

## 0. Snapshot first (destructive steps follow)

A re-init drops the `zitadel` database. **Snapshot before touching it**
(AGENTS.md §9.3):

```bash
# The .env.local DATABASE_URL with the database name replaced by `zitadel`:
export DATABASE_URL=postgres://…/zitadel
pnpm dev:snapshot pre-zitadel-reinit
# The way back, by the name printed above (do not leave this DATABASE_URL exported):
pnpm dev:rollback pre-zitadel-reinit-<timestamp>
```

Only the `zitadel` DB and the `idp` container are ever in scope. **Never** touch
`ds_dev` or any other service.

---

## 1. When do you need a re-init?

You need a re-init **only** to (re)create the bootstrap machine user, or to change
`IDP_EXTERNAL_DOMAIN`. If `curl http://<HOST>:9080/.well-known/openid-configuration`
already advertises the right `"issuer"` and a `ds-bootstrap` org-owner user
exists, skip to step 3 (provisioning).

Zitadel stores `ExternalDomain` in the DB at first init; the container env var
only seeds it on a _fresh_ init. Changing the env var on an already-initialised
instance does nothing — you must re-init.

---

## 2. Re-init with a declarative bootstrap machine user

`compose.core.yml` carries an opt-in FIRSTINSTANCE block, gated on `IDP_BOOTSTRAP`.
When set, the init step creates an IAM-owner machine user `ds-bootstrap`, a console
admin `zitadel-admin` with a known password, writes the machine user's PAT to a
readable file, and seeds the instance with the **Login V2** feature required.

> **Login V2 is selected per app; the instance flag is switched off.** The api BFF
> uses a headless Variant-B exchange (apps/api auth design §3, EARS-8): it links a
> server-checked session to a pending OIDC auth request via
> `POST /v2/oidc/auth_requests/{id}`, which only resolves an auth request **created
> under Login V2** (a v1 auth request 404s with `Auth Request does not exist`,
> #146). Each app therefore carries its own `loginVersion`: the headless API app
> (`provision.sh` step 3), Zitadel's Management Console (step 3.ter), the
> storefront clients (step 3.bis) and, on stage, the per-slot clients
> (`tools/staging/idp.mjs`, whose redirect converge also re-writes the headless
> app's loginVersion as desired state, so the stage flag-off run waits for that
> tooling on `main` — `infra/deploy/compose/stg-infra/README.md`). After those
> pins, step 4 switches the instance flag
> `loginV2.required` **off**: with it on, Zitadel overrides every client's own
> `base_uri` with the instance one (v4.17.3 `internal/query/oidc_client.go`
> `ActiveOIDCClientByID`) and the storefronts would sign in on the wrong host.
> The compose `ZITADEL_DEFAULTINSTANCE_FEATURES_LOGINV2_REQUIRED=true` only seeds
> a fresh instance; step 4 then turns it off. The `auth_requests` + token
> endpoints live in the core binary.

In your `.env.local` (synced to the remote `.env` on `dev:up`):

```ini
IDP_EXTERNAL_DOMAIN=truenas.local       # = your HOST
IDP_ISSUER=http://truenas.local:9080    # bare origin, no path
IDP_PORT=9080
IDP_BOOTSTRAP=1                          # ONLY during the re-init
IDP_BOOTSTRAP_ADMIN_PASSWORD=<pick one>  # dev-only; needs upper+lower+digit+symbol
```

Drop the `zitadel` DB and recreate the `idp` container so `start-from-init`
re-inits onto a fresh DB:

```bash
ssh truenas 'cd ~/ds-platform-dev-stand && \
  sudo docker compose -f compose.core.yml stop idp && \
  sudo docker compose -f compose.core.yml rm -f idp && \
  sudo docker exec ds-platform-dev-postgres-1 psql -U ds -d ds_dev -c \
    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname='"'"'zitadel'"'"' AND pid <> pg_backend_pid();" && \
  sudo docker exec ds-platform-dev-postgres-1 psql -U ds -d ds_dev -c "DROP DATABASE IF EXISTS zitadel;" && \
  sudo docker compose -f compose.core.yml up -d idp'
```

Wait for health, then verify the issuer:

```bash
curl -s http://truenas.local:9080/.well-known/openid-configuration | jq -r .issuer
# -> http://truenas.local:9080
```

### Obtaining the bootstrap PAT (fully scriptable — no console)

`ZITADEL_FIRSTINSTANCE_PATPATH` writes the machine user's PAT to `/pat/pat.txt`
on init. The earlier "the file is never written" claim was a **mount-ownership**
bug, not an init bug: the distroless image runs as the non-root `zitadel` user
(uid/gid 1000), and a default tmpfs / named volume is root-owned, so the process
couldn't create the file. `compose.core.yml` now mounts the PAT tmpfs owned by
uid/gid 1000 (`tmpfs: /pat:uid=1000,gid=1000,mode=0700`), so the file lands
readable. Copy it straight out of the container — no console, no devtools:

```bash
ssh truenas 'PID=$(sudo docker inspect ds-platform-dev-idp-1 --format "{{.State.Pid}}"); \
  sudo cat /proc/$PID/root/pat/pat.txt' > ~/.ds-platform/idp-bootstrap-pat.txt
# (distroless has no shell, so read the file through the host /proc view of the
# container rootfs rather than `docker exec cat`.)
```

The file is gitignored by living under `~/.ds-platform/` — **never** commit it.
Then flip `IDP_BOOTSTRAP=` back off (so normal boots don't re-trigger init).

> The deterministic `zitadel-admin` console user is still created (handy for
> interactive console work), but the PAT no longer needs it.

---

## 3. Provision the OIDC application (idempotent)

`idp/provision.sh` creates (or converges) the `ds-platform-dev` project, the
web/OIDC application (`authorization_code` + `refresh_token`, BASIC auth, dev-mode
http redirect URIs), the project-role assertion so
`urn:zitadel:iam:org:project:roles` is emitted in the token, and seeds the
`doctor_guest` and `platform_admin` project roles (#662). With the six storefront
URIs set (below) it **registers the two storefront OIDC clients** (003 EARS-60,
step 3.bis); with none set it skips them, and a partial set is refused. It
**selects Login V2 per app** — the headless client and Zitadel's Management
Console get the id host's login UI as their own `base_uri` — and only then sets
the **Login V2 instance feature** to `required: false` with the same `baseUri`
(ADR-0015 §4: with the flag on, Zitadel overrides every client's own `base_uri`).
It **grants `IAM_LOGIN_CLIENT`** to the `ds-bootstrap` machine user —
without it the EARS-8 session-link call returns `403 No matching permissions found`
(`IAM_OWNER` alone is not sufficient) — **configures + activates an SMTP
provider aimed at Mailpit** (`mailpit:1025`) so verification/reset codes (EARS-3)
are actually delivered (Zitadel ships with no SMTP provider, so `email/resend`
200s but mails nothing until this is set; the live email-verify test #148 depends
on it) — and **configures + activates a generic HTTP SMS provider aimed at the
`sms-sink` service** (`http://sms-sink:8090/`) so SMS-OTP login (EARS-7) and phone
verification (EARS-13) codes are delivered to the dev SMS catch-all (Zitadel ships
with no SMS provider either, so the `otpSms` challenge / `phone/resend` 200 but
deliver nothing until this is set; the live SMS-OTP test #170 depends on it). It
finally **localizes the notification language to Russian** (#177): it sets the
instance default language to `ru` **and** locks the allowed-languages restriction
to `[ru]`, so every Zitadel-rendered email/SMS (registration, email-verify,
password-reset, email/SMS OTP) renders from Zitadel's built-in Russian message
texts. Both levers are needed — the instance default alone is only a last-resort
fallback that loses to any request `Accept-Language`, so on its own the live
notifications resolved to random languages; the `[ru]` restriction is what makes
them deterministically Russian (the portal forms were already Russian via #181,
but those IdP-rendered bodies are out of next-intl's reach). Re-running converges
— it never duplicates.

```bash
# Runs on a box with bash + curl + jq (the TrueNAS box has all three).
# The six storefront URIs are the dev-stand values of .env.example:
ssh truenas 'cd ~/ds-platform-dev-stand/idp && \
  IDP_BASE_URL=http://truenas.local:9080 \
  IDP_SIGN_IN_BASE_URI=http://localhost:3005 \
  IDP_BACK_CHANNEL_LOGOUT_URI=http://localhost:3000/v1/auth/back-channel-logout \
  IDP_ACADEMY_REDIRECT_URI=http://localhost:3001/auth/callback \
  IDP_ACADEMY_POST_LOGOUT_URI=http://localhost:3001/ \
  IDP_DOCTOR_REDIRECT_URI=http://localhost:3004/auth/callback \
  IDP_DOCTOR_POST_LOGOUT_URI=http://localhost:3004/ \
  IDP_SECRET_ENV_FILE=$HOME/ds-platform-dev-stand/idp/storefront-secrets.env \
  ./provision.sh --pat-file /tmp/idp-pat.txt'
```

`IDP_SECRET_ENV_FILE` (step 3.bis.2) is where the storefront clients'
`private_key_jwt` keys (`IDP_ACADEMY_CLIENT_KEY`, `IDP_DOCTOR_CLIENT_KEY`) and
`INTERNAL_API_TOKEN` live: the script keeps each one while it is still valid (the
key's id still listed on its app; a token of ≥32 bytes), mints it otherwise, writes
the file `0600`, and prints only key ids — never a value. It is a path on the box
the script runs on: when that is your own machine, point it straight at
`~/.ds-platform/.env.local`; on the TrueNAS recipe above keep the file on the box
(so re-runs keep the keys) and carry its three lines into `.env.local` once, e.g.
`ssh truenas 'cat ~/ds-platform-dev-stand/idp/storefront-secrets.env' >> ~/.ds-platform/.env.local`
after removing the blank template lines of the same names.

Which file holds what, per environment (the client keys reach the api only; a
storefront server gets `INTERNAL_API_TOKEN` alone):

| Environment | Client keys + token (api only)                                                    | Token only (portal, doctor)                               |
| ----------- | --------------------------------------------------------------------------------- | --------------------------------------------------------- |
| dev stand   | `~/.ds-platform/.env.local` (one developer machine; every local process reads it) | the same `.env.local`                                     |
| stage slot  | `/etc/ds-platform/slots/<slot>.sign-in.env` (`tools/staging/slot.mjs`)            | `/etc/ds-platform/slots/<slot>.internal.env`              |
| prod        | `/etc/ds-platform/api-sign-in.env` (`IDP_SECRET_ENV_FILE`)                        | `/etc/ds-platform/internal.env` (`IDP_INTERNAL_ENV_FILE`) |

`IDP_INTERNAL_ENV_FILE` (optional, needs `IDP_SECRET_ENV_FILE`) makes step 3.bis.2 also
write that token-only file; the dev stand does not set it, because its local api,
portal and doctor all run from `.env.local` on the developer's own machine.

It prints `IDP_PROJECT_ID`, `IDP_CLIENT_ID`, and — **only on first creation** —
`IDP_CLIENT_SECRET`, each already prefixed with its `.env.local` key so the lines
append straight in. Capture them. (Re-runs do not re-emit the secret; rotate it
with the `_generate_client_secret` call the script prints if you lose it.) On every
run it also echoes (to stderr) the **redirect URIs it registered** and the
`IDP_REDIRECT_URI=` line to copy (the api BFF `:3000` callback), plus a reminder
that a full api boot additionally needs `AUDIT_IDENTIFIER_PEPPER` — so both #159
values are discoverable on each (re)provision.

Override defaults via env / flags: `IDP_REDIRECT_URIS`, `IDP_POST_LOGOUT_URIS`,
`IDP_SEED_ROLE`, `EMAIL_DELIVERY_MODE` (default `mailpit`; see §3.bis),
`SMS_DELIVERY_MODE` (default `sink`; see §3.bis), `IDP_SMTP_HOST` (default
`mailpit:1025`), `IDP_SMTP_SENDER_ADDRESS`, `IDP_SMTP_SENDER_NAME`,
`IDP_SMS_HTTP_ENDPOINT` (default `http://sms-sink:8090/` in `sink` mode,
`http://sms-aero-adapter:8091/` in `real` mode), `IDP_NOTIFICATION_LANGUAGE`
(default `ru`; the notification + login-UI locale), `IDP_RESTRICT_LANGUAGES`
(default enabled — unset locks the allowed languages to `[ru]`; truthy values
`1`/`true`/`yes`/`on` (case-insensitive) keep the lock, any other value e.g. `0`
leaves the instance multi-locale and relies on the default language + per-user
`preferredLanguage` instead of the `[ru]` lock),
`--project-name`, `--app-name`.
Defaults target the api BFF callback (`:3000/auth/callback`) and the portal
(`:3100/auth/callback`).

**Storefront clients (step 3.bis, 003 EARS-60, ADR-0015 §4).** Beside that
headless app the script converges two more confidential OIDC clients,
`ds-storefront-academy` and `ds-storefront-doctor` — `private_key_jwt`, exactly
one callback and one post-logout URI each, the sign-in host as their own Login V2
`base_uri`, the API's back-channel logout endpoint — and prints
`IDP_ACADEMY_CLIENT_ID` / `IDP_DOCTOR_CLIENT_ID` (ids only; no client key is
created here). Overrides: `IDP_ACADEMY_REDIRECT_URI` (default
`http://localhost:3001/auth/callback`), `IDP_ACADEMY_POST_LOGOUT_URI`
(`http://localhost:3001/`), `IDP_DOCTOR_REDIRECT_URI`
(`http://localhost:3004/auth/callback`), `IDP_DOCTOR_POST_LOGOUT_URI`
(`http://localhost:3004/`), `IDP_SIGN_IN_BASE_URI` (`http://localhost:3005`),
`IDP_BACK_CHANNEL_LOGOUT_URI`
(`http://localhost:3000/v1/auth/back-channel-logout`), `IDP_ACADEMY_APP_NAME`,
`IDP_DOCTOR_APP_NAME`. Each must be one exact `http(s)` URI — a value carrying
`*`, `?`, `[` or a comma list aborts the run (exit 4) before anything is written.
Dev mode is enabled on a storefront client only while one of its URIs is `http://`.
The production values are passed by `pnpm deploy:prod` (`tools/deploy/prod.mjs`)
and listed in `infra/deploy/README.md` step 9; stage slots get their own pair from
`tools/staging/idp.mjs`.

> **SMS on the dev-stand = a local catcher, never a real gateway.** The HTTP SMS
> provider points at the `sms-sink` service (compose.core.yml) — the SMS analogue
> of Mailpit. Zitadel POSTs every outbound SMS there as JSON; the sink stores it
> and exposes a tiny REST API (`GET /api/messages?to=<phone>&after=<iso>&event=
<eventType>`, `DELETE /api/messages`) so the live SMS-OTP e2e reads the
> delivered code back by recipient phone — exactly as the email e2e reads codes
> from Mailpit. **SMS-Aero** (smsaero.ru Gate API v2) is the **production** sender
> recorded in the specs (engineering-readiness §5.bis, identity-auth-rbac-design
> §5, ADR-0001 design); the dev-stand never reaches it, and real delivery to a
> real phone is out of scope. The provider URL uses the in-network service name
> (`sms-sink:8090`); the e2e reaches the sink on the published host port
> (`SMS_SINK_URL`, default `http://truenas.local:8090`). No OTP code is ever
> surfaced through an api/BFF response (that would make the EARS-8/16 ack a code
> oracle) — the sink side-channel is the only readback, mirroring Mailpit.

### 3.bis. Switching to REAL delivery (email + paid SMS) — #176

The dev sinks above are the **default**. Since #185 there are TWO ways to switch
to the **real** route, and you should prefer the first:

1. **Runtime, in the Unleash UI (preferred, #185).** `provision.sh` now ensures
   **BOTH** providers per channel EXIST in Zitadel (Mailpit + real SMTP; sms-sink +
   SMS-Aero), each with a stable `description`. The api's delivery reconcile reads
   the Unleash flags `email-delivery-real` / `sms-delivery-real` and `_activate`s
   the matching provider on a flag change — **no `.env.local` edit, no
   `provision.sh` re-run, no restart**. Toggle the flag in the admin UI
   (`http://<HOST>:4242`) and the next SMS OTP (Zitadel-sent) or BFF email goes real vs intercepted.
   Real mode requires the same explicit provider and complete `IDP_SMTP_REAL_*`
   configuration in both provisioning and the BFF environment. Missing or drifted
   real identity is an error; a flag cannot silently promote Mailpit to real delivery.

2. **Boot-time, via env (the original #176 mechanism).** `EMAIL_DELIVERY_MODE` /
   `SMS_DELIVERY_MODE` now select which of the two pre-configured providers
   `provision.sh` **activates at boot** (the bootstrap default the api reconcile
   then overrides when Unleash is reachable). Use this only to change the boot mode
   or on a stand with no running api. Steps 6/7 are idempotent — safe to re-run.

| Boot flag             | Default   | `real` value                                              |
| --------------------- | --------- | --------------------------------------------------------- |
| `EMAIL_DELIVERY_MODE` | `mailpit` | the real transactional sender (`IDP_SMTP_REAL_*`, TLS on) |
| `SMS_DELIVERY_MODE`   | `sink`    | `sms-aero-adapter` → SMS-Aero (smsaero.ru Gate API v2)    |

> **Real SMS costs money — that is why it is OFF by default.** `SMS_DELIVERY_MODE`
> stays `sink` (the free local catch-all) for all day-to-day work; flip it to
> `real` only for **one supervised paid SMS** to confirm the live route, then flip
> it back. When `real`, Zitadel POSTs each outbound SMS to the in-network
> `sms-aero-adapter:8091` service (compose.core.yml), which forwards it to SMS-Aero
> using **HTTP Basic** auth + a form-urlencoded body (it faithfully mirrors the
> production PHP client `bbm/dev-stand/server/lib/smsaero-client.php`). Zitadel
> never reaches SMS-Aero directly — the adapter holds the creds and does the
> egress, and **fails closed** (logs a structured `smsaero.*` event, returns a
> non-2xx, never crashes, never logs the OTP or creds) if the phone can't be
> parsed, the creds are missing, or SMS-Aero errors.
>
> **Where the creds come from — never the repo.** The SMS-Aero keys
> (`SMSAERO_EMAIL` / `SMSAERO_API_KEY` / `SMSAERO_SIGN`) live in **production**
> only in Beget `~/.env`. For the dev-stand paid test, copy them into your
> gitignored `.env.local` (synced to the remote compose `.env`), run the test,
> then remove them / set `SMS_DELIVERY_MODE=sink` again. They must **never** be
> committed — `.env.example` carries commented `CHANGE_ME` placeholders only.

To flip a flag (TrueNAS recipe — set the flag in `.env.local`, sync, re-run):

```bash
# in ~/.ds-platform/.env.local: EMAIL_DELIVERY_MODE=real (and IDP_SMTP_REAL_*),
#   and/or SMS_DELIVERY_MODE=real (and SMSAERO_* for the supervised paid test)
pnpm dev:up   # syncs .env.local -> remote .env so the adapter sees the creds
ssh truenas 'cd ~/ds-platform-dev-stand/idp && \
  IDP_BASE_URL=http://truenas.local:9080 \
  EMAIL_DELIVERY_MODE=real SMS_DELIVERY_MODE=real \
  ./provision.sh --pat-file /tmp/idp-pat.txt'
# provision.sh ensures BOTH providers per channel exist and ACTIVATES the `real`
# one as the boot default. Re-run with the defaults (or omit the vars) to activate
# the sinks again — both providers always exist, only the active one changes. At
# runtime, prefer toggling the Unleash flags (option 1 above) instead of re-running.
```

`EMAIL_DELIVERY_MODE=real` requires `IDP_SMTP_REAL_PROVIDER=postbox|mail.ru`,
matching host, port 465, nonblank username/password and a valid sender address.
Postbox uses `postbox.cloud.yandex.net:465` and API key ID/secret for SMTP auth;
deliberate compatibility uses `smtp.mail.ru:465`. Host may include `:465` or use
`IDP_SMTP_REAL_PORT=465`; contradictory ports abort. TLS certificate validation
remains enabled. Invalid real configuration aborts before any provisioning write.
In intercept mode, no explicit provider leaves real credentials inert; a complete
explicit provider can be provisioned in advance while Mailpit remains the boot choice.

The provisioner retains `real transactional sender` for mail.ru and uses a separate
`real transactional sender:postbox` identity. Existing real profiles are checked
without metadata/password PUT; a new profile is created inactive and read back
before boot selection. The
[profile contract](../../../apps/docs/content/specs/tech/2026-09-10-postbox-native-smtp-profile-design-en.md)
preserves the mail.ru ID and shared explicit provider selection. Runtime
reconcile verifies host/sender/username/TLS before activation and rejects drift,
even for an already-active identity. Real-email startup failures abort API boot;
later flag failures log loudly. The BFF cannot suppress independently queued IdP
emails: the previous active provider may still send until configuration is repaired.
Verified-account login OTP, like verify/reset, is Zitadel-generated but uses
`returnCode` and MailerModule (003 design, #2145); Zitadel sends no product email. `MAILER_FALLBACK_SMTP_ENABLED=false` and
`RESEND_ENABLED=false` are the defaults; enabling
the mail.ru reserve or Resend affects BFF sends only, as do BFF per-send deadlines.

Production selection/secret injection, readback, rollback and received-message proof
are release-blocker [#2116](https://github.com/doctor-school/ds-platform/issues/2116).
Use the [activation runbook](../../deploy/smtp-activation.md); ordinary test runs keep
intercept defaults and never toggle the shared stand's global provider.

> **DoD note (operator-verified live).** The two live checks — a real verification
> email actually arriving, and one supervised paid SMS arriving on a real handset —
> require the running stand (TrueNAS, not 24/7) and real creds, so they are
> confirmed by the operator after merge; the code + provisioning here is what makes
> them reachable.

---

## 4. Wire `.env.local`

```ini
IDP_ISSUER=http://truenas.local:9080          # bare origin
IDP_EXTERNAL_DOMAIN=truenas.local
IDP_PORT=9080
IDP_CLIENT_ID=<from provision.sh>             # the numeric Zitadel client id
IDP_CLIENT_SECRET=<from provision.sh>
IDP_PROJECT_ID=<from provision.sh>            # the IDP_PROJECT_ID= line the script
                                              # emits; the project owning the
                                              # doctor_guest + platform_admin roles.
                                              # Required to grant the project role per
                                              # user on register/reconcile (#157)
                                              # — the OIDC token's project-roles claim is
                                              # the authz source the guard reads; absent
                                              # it grantProjectRole fails closed and a
                                              # registered user 403s on protected routes.
IDP_REDIRECT_URI=http://localhost:3000/auth/callback  # api BFF callback — runs
                                              # on the dev machine, so it is
                                              # localhost even on the truenas.local
                                              # recipe. MUST byte-match a redirect
                                              # URI provision.sh registers (it
                                              # echoes them on completion); a
                                              # truenas.local value is not
                                              # registered -> authorize 400 (#159).
IDP_SERVICE_TOKEN=<the ds-bootstrap PAT>      # the api binds the real adapter on
                                              # IDP_ISSUER + IDP_SERVICE_TOKEN
```

> **`AUDIT_IDENTIFIER_PEPPER` (separate from the OIDC wiring).** A full `@ds/api`
> boot also needs `AUDIT_IDENTIFIER_PEPPER` in `.env.local` — the #141 audit-ledger
> HMAC gate is fail-closed, so an unset pepper makes `DrizzleAuthAuditLog` DI throw
> and `node dist/main.js` never finishes boot (surfaced live by #158). It is **not**
> a Zitadel artifact (`provision.sh` does not emit it). Generate one high-entropy
> value once and keep it stable across dev restarts — see the `.env.example`
> comment. Mint with `openssl rand -hex 32`.

> The api's `IdpModule` selects the real `ZitadelIdpClient` when **both**
> `IDP_ISSUER` and `IDP_SERVICE_TOKEN` are set; otherwise it falls back to the
> in-memory `FakeIdpClient`. The OIDC `client_id` / `client_secret` /
> `redirect_uri` are the confidential-client creds the BFF presents on the
> authorize→token-exchange leg (EARS-8) and the refresh-rotation leg (EARS-9), not
> for adapter selection.

To prove the live exchange end-to-end, run the integration spec with the OIDC env
exported (it `describe.skipIf`s without `IDP_ISSUER`/`IDP_CLIENT_ID`/
`IDP_SERVICE_TOKEN`/`IDP_REDIRECT_URI`):

```bash
# from apps/api, with the five IDP_* keys + DATABASE_URL exported from .env.local
npx vitest run test/auth/zitadel-token-exchange.e2e-spec.ts
# -> EARS-8 (session→token) + EARS-9 (refresh rotation) GREEN
```

---

## 5. Live wire-shape deltas (v4.15) — all resolved in the adapter

Running the real adapter against the live instance surfaced wire-shape deltas vs
the merged code. The EARS-8/9 token-exchange spec
(`apps/api/test/auth/zitadel-token-exchange.e2e-spec.ts`) now passes GREEN against
the dev-stand; the deltas it forced are fixed in `src/auth/idp/zitadel.idp.ts`:

- `POST /v2/users/human` **requires** a `profile` object (`givenName` /
  `familyName`) — fixed in `createUser` (#145, a placeholder profile the domain
  never reads).
- `POST /v2/sessions` does **not** echo `factors` in its response — the checked
  user's id is read via a follow-up `GET /v2/sessions/{id}` (#145).
- The authorize 302 redirects to `…?authRequest=V2_<id>` (lowercase `authRequest`,
  `V2_` prefix) under Login V2 — the adapter reads both `authRequestID` and
  `authRequest` (#122/#145).
- The **refresh** grant rejects the reserved `urn:zitadel:iam:org:project:roles`
  scope with `invalid_scope`; per RFC 6749 §6 a refresh may only narrow scope, so
  `refreshTokens` now sends **no** `scope` param (the roles claim still rides the
  rotated id_token via the app's role-assertion config). This was the EARS-9 fix.
- Duplicate-email create returns **409** (the adapter's enumeration hinge is
  correct); the happy path returns `{ userId, details }` (parsed correctly).
- The default password policy requires an upper-case character; live test
  fixtures use a mixed-case password accordingly.

Two instance-level prerequisites for the exchange (both applied by `provision.sh`,
documented in §2/§3): **Login V2 enabled**, and **`IAM_LOGIN_CLIENT`** on the
machine user the PAT belongs to.

The OTP-login legs (`requestEmailOtp` / `loginWith*Otp`) remain fail-closed seams
(tracked separately); they are not exercised by the token-exchange spec.

---

## 6. Browsable admin Console (Login V2 UI, operator-only) — #174

The Zitadel admin **Console** is browsable at `http://<HOST>:9080/ui/console`
(reference recipe: `http://truenas.local:9080/ui/console`), logging in as
`zitadel-admin@zitadel.<IDP_EXTERNAL_DOMAIN>`
(`zitadel-admin@zitadel.truenas.local`) with `IDP_BOOTSTRAP_ADMIN_PASSWORD` from
`.env.local`.

> **Use the `truenas.local` hostname, not the static-IP fallback.** Caddy's site
> address is host-matched to `${IDP_EXTERNAL_DOMAIN}` and Zitadel resolves the
> instance by the same `ExternalDomain`, so the Console only routes via the
> mDNS hostname (`truenas.local`) — the IP fallback used when mDNS fails (the
> `.claude/rules/dev-stand.md` failure table) won't reach it. This is the **same
> hostname the issuer already requires**; if mDNS is down, fix mDNS (or add a
> hosts-file entry) rather than browsing by IP.

> **Operator-only — NOT the product auth path.** This UI exists so an operator can
> inspect/manage the instance in a browser. The api BFF stays **headless**
> (Variant-B, §2): it never renders this UI and no `baseUri` is wired into the api
> auth path — the BFF drives the `auth_requests` + token endpoints on the core
> binary directly. The `baseUri` set below only steers the **interactive**
> (browser) authorize hop, which the Console uses and the BFF does not.

### Why three containers now serve one origin

Zitadel v4 split the v1 console-embedded login into a **separate Next.js
`zitadel-login` container**; the core binary no longer renders a login screen, so
the Console's interactive login `404`s (`/ui/v2/login/... → Not Found`) without
it. Single-origin serving is the crux — the browser must reach BOTH the core
(`/ui/console`, `/oauth`, `/v2`, `/.well-known`, gRPC) AND the Login V2 UI
(`/ui/v2/login`) under the one origin Zitadel advertises as its issuer. Zitadel
core does **not** proxy to the login container, so `compose.core.yml` adds two
services and moves core off the published port (the canonical Zitadel
self-hosting "disabled-TLS" pattern):

- **`idp`** (core) — now **in-network only** (`idp:8080`, `expose`, no published
  port).
- **`idp-login`** (`ghcr.io/zitadel/zitadel-login`, **pinned to the core version**,
  `IDP_LOGIN_IMAGE`) — the Login V2 UI under `/ui/v2/login`. Reaches core as
  `ZITADEL_API_URL=http://idp:8080`, pins `CUSTOM_REQUEST_HEADERS=Host:<external-domain>`
  so core resolves the instance, and authenticates with the **existing
  `ds-bootstrap` PAT** (the same machine user the provisioner uses — it already
  has `IAM_LOGIN_CLIENT`, the role the login client needs; §3 step 5).
- **`idp-proxy`** (Caddy, **pinned**, `idp/Caddyfile`) — publishes
  `${IDP_PORT:-9080}` and routes `/ui/v2/login/*` → `idp-login:3000`, everything
  else → `idp:8080` over **h2c** (core runs `ZITADEL_TLS_ENABLED=false`). Because
  it fronts the same origin, **the issuer is unchanged** (`http://<HOST>:9080`) and
  the headless BFF path is untouched.

### The PAT mount — placed once, outside the synced stand dir

The login container needs the `ds-bootstrap` PAT as a file. `pnpm dev:up`
**wipes and replaces** the entire remote stand dir (`DEV_REMOTE_DIR`) from a
tarball of git-tracked files on every sync, so the PAT must live **outside** that
dir (a committed PAT is forbidden). Place it once on the **Docker-daemon host**
(the TrueNAS box on the reference recipe) at the path `IDP_LOGIN_PAT_FILE` points
to (default `/var/lib/ds-platform/idp-login-client.pat`):

```bash
# reference recipe — write the bootstrap PAT to the daemon-host path once:
PAT=$(tr -d '\r\n' < ~/.ds-platform/idp-bootstrap-pat.txt)
printf '%s' "$PAT" | ssh truenas \
  'sudo mkdir -p /var/lib/ds-platform && \
   sudo tee /var/lib/ds-platform/idp-login-client.pat >/dev/null && \
   sudo chmod 0644 /var/lib/ds-platform/idp-login-client.pat'
```

Then set `IDP_LOGIN_PAT_FILE` in `.env.local`. If the file is absent the
`idp-login` container fails its healthcheck loudly (fail-closed) — it never
silently serves a broken login. On a host-only recipe this is a local path; the
default sits outside any synced dir, so it survives `dev:up`.

### The session cookie secret and the image override

`idp-login` signs its session cookies with `IDP_LOGIN_SESSION_COOKIE_SECRET`. Generate
it once into `.env.local`, replacing the empty line copied from `.env.example`:

```bash
sed -i '/^IDP_LOGIN_SESSION_COOKIE_SECRET=/d' ~/.ds-platform/.env.local
printf '\nIDP_LOGIN_SESSION_COOKIE_SECRET=%s\n' "$(openssl rand -base64 32)" >> ~/.ds-platform/.env.local
```

It is optional: without it the Login derives a key from its PAT and logs a warning. A
value under 32 characters is worse than none: every hosted login fails while the
healthcheck (`/ui/v2/login/healthy`) stays green, and only `/ui/v2/login/ready`
reports it.

`IDP_LOGIN_IMAGE` in `.env.local` overrides the compose pin. After a core upgrade set
it to the `.env.example` value, or the old Login keeps running against the new core.
The first `dev:up` on a newer core migrates the shared `zitadel` database, and an
older core must not run against it afterwards: run `dev:up` only from a checkout that
carries the new pin.

### `baseUri` is set idempotently by `provision.sh` (no console click-path)

`provision.sh` step 4 sets the Login V2 instance feature to the **`baseUri`**
(`${IDP_BASE_URL}/ui/v2/login`) with `required:false` — Login V2 is selected per
app, each client carrying its own `loginVersion` pinned by steps 3 / 3.bis / 3.ter
earlier in the same run (see the Login V2 note above). The PUT is idempotent, so a
re-run / `dev:up` converges with no duplicates. This is a **runtime API call** on
the running instance — it does **not** re-init and does **not** drop the `zitadel`
DB. No `IDP_BOOTSTRAP` / re-init is needed to make the Console browsable.

```bash
# already part of the normal provision (§3); baseUri rides along:
ssh truenas 'cd ~/ds-platform-dev-stand/idp && \
  IDP_BASE_URL=http://truenas.local:9080 ./provision.sh --pat-file /tmp/idp-pat.txt'
# verify it stuck:
curl -s -H "Authorization: Bearer <PAT>" \
  http://truenas.local:9080/v2/features/instance | jq '.loginV2'
#   -> { "required": false, "baseUri": "http://truenas.local:9080/ui/v2/login", ... }
```

### Verify the Console (browser) and that the BFF path survives

- **Console:** open `http://truenas.local:9080/ui/console` → it redirects to
  `/ui/v2/login/...` (the v2 UI now renders), log in as
  `zitadel-admin@zitadel.truenas.local` → it lands in the Console.
- **BFF unaffected:** re-run the headless token-exchange spec (§4) — EARS-8/9 stay
  GREEN, proving the issuer/origin and the `auth_requests` path are untouched by
  the proxy.
