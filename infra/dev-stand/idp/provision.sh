#!/usr/bin/env bash
# DS Platform — Zitadel OIDC application provisioner (idempotent, scriptable)
#
# Creates everything the api BFF needs to complete the OIDC login dance against
# the dev-stand Zitadel: a project, a web/OIDC application (authorization_code +
# refresh_token), redirect URIs for the api and portal, and the project-role
# claim assertion so `urn:zitadel:iam:org:project:roles` is emitted in the token
# (003 F2 parses it). It also seeds the `doctor_guest` and `platform_admin`
# project roles, and hardens the default login policy — public self-registration
# on the hosted login UI is disabled (step 8.quater, #877).
#
# This replaces console click-paths with a committed, re-runnable script. Every
# step is idempotent: re-running it converges, it does not duplicate.
#
# Auth: a bootstrap **PAT** for a machine user with org-owner scope, created
# declaratively at instance init via ZITADEL_FIRSTINSTANCE_* (see bootstrap.md).
# Pass it via PAT (env) or --pat-file. The PAT is a secret — never commit it.
#
# Usage:
#   IDP_BASE_URL=http://truenas.local:9080 PAT="$(cat pat.txt)" ./provision.sh
#   ./provision.sh --base-url http://truenas.local:9080 --pat-file ./idp-pat.txt
#
# Requires: bash, curl, jq. Run it on Linux/macOS (the prod box, CI, a
# container) — NOT from a Windows-native jq: Windows argv conversion mangles
# the non-ASCII message texts in steps 8.bis/8.quinquies (Cyrillic -> `?`, em-dash ->
# an invalid-UTF-8 byte), and Zitadel stores the mangled copy without complaint
# (#877 verifysmsotp/ru, #3595 passwordreset/ru). Request bodies therefore reach
# curl on stdin (api()), a shell whose jq mangles non-ASCII arguments is refused
# by the non-ASCII pre-flight before any write (exit 4), and every message-text
# write is read back and compared with its source (put_message_text).
#
# Regression note (#897): an empty Caddy vhost on the IdP origin answers EVERY
# path 200-with-an-empty-body, which made each api_idempotent step report
# «ensured» while doing nothing (PR #894). Step 0 below therefore requires a
# Zitadel-shaped instance identity from the Admin API before the first mutation.
# Regression note (#902): EMAIL_DELIVERY_MODE=real with IDP_SMTP_REAL_* absent
# used to WARN and activate Mailpit as the boot default — on prod this silently
# deactivated the real mail.ru relay (2026-07-14 incident; root cause was a
# non-root `source` of the 0600 root:root /etc/ds-platform/api.env yielding an
# empty env). Real mode with absent creds is now a hard abort (pre-flight below).
#
# Outputs (stdout, machine-parseable):
#   IDP_CLIENT_ID=<oidc client id>
#   IDP_CLIENT_SECRET=<oidc client secret>   # printed ONCE on creation only
#   IDP_PROJECT_ID=<project id>
#   IDP_ACADEMY_CLIENT_ID=<Academy storefront client id>   # step 3.bis, when configured
#   IDP_DOCTOR_CLIENT_ID=<doctor storefront client id>     # step 3.bis, when configured
# The storefront secrets are NEVER printed: with IDP_SECRET_ENV_FILE set, step
# 3.bis.2 writes IDP_{ACADEMY,DOCTOR}_CLIENT_KEY + INTERNAL_API_TOKEN straight into
# that env file (kept while still valid, minted otherwise) and logs only key ids;
# with IDP_INTERNAL_ENV_FILE also set, it writes that file with ONLY the same
# INTERNAL_API_TOKEN (the storefront servers' slice — no client key ever).
set -euo pipefail

# ── args / env ───────────────────────────────────────────────────────────────
BASE_URL="${IDP_BASE_URL:-}"
PAT_VALUE="${PAT:-}"
PAT_FILE=""
PROJECT_NAME="${IDP_PROJECT_NAME:-ds-platform-dev}"
APP_NAME="${IDP_APP_NAME:-ds-platform-dev}"
# Redirect URIs: api BFF callback + portal. Ports are the recipe defaults; the
# api callback path mirrors the BFF OIDC callback route. Override via env.
REDIRECT_URIS="${IDP_REDIRECT_URIS:-http://localhost:3000/auth/callback,http://localhost:3100/auth/callback}"
POST_LOGOUT_URIS="${IDP_POST_LOGOUT_URIS:-http://localhost:3000,http://localhost:3100}"
# Project roles to seed, comma-separated (the live BFF test asserts the roles
# claim is parsed). `doctor_guest` is the default registrant role; `platform_admin`
# is the admin role the 007 admin surface + admin E2E depend on (#662);
# `event-registrar` is the 044 congress registrar role (044 EARS-17) the roster
# route authorizes on; `congress-program-committee` is the 046 programme
# committee role (046 EARS-26) the submission registry/card/status routes
# authorize on; `superadmin` (the superadministrator, always held beside
# `platform_admin`) and `broadcast_director` (the global broadcast director) are
# the 049 staff roles (049 EARS-1, EARS-2); `learning_rules_editor` is the 024
# rules editor (024 EARS-30). Seeding the KEY costs nothing until a
# user is granted it.
SEED_ROLE="${IDP_SEED_ROLE:-doctor_guest,platform_admin,event-registrar,congress-program-committee,superadmin,broadcast_director,learning_rules_editor}"

# Delivery-mode flags (#176) — switch Zitadel's email/SMS providers between the
# free dev sinks (default) and the REAL providers, the env-flag precedent of
# apps/api's BOT_PROTECTION_ENABLED. Steps 6/7 CONVERGE the active provider to
# the selected mode on every run.
#   EMAIL_DELIVERY_MODE = mailpit | real   (default mailpit)
#   SMS_DELIVERY_MODE   = sink    | real   (default sink)
# `real` SMS COSTS MONEY, so it is opt-in and OFF by default (see bootstrap.md).
EMAIL_DELIVERY_MODE="${EMAIL_DELIVERY_MODE:-mailpit}"
SMS_DELIVERY_MODE="${SMS_DELIVERY_MODE:-sink}"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --base-url) BASE_URL="$2"; shift 2 ;;
    --pat) PAT_VALUE="$2"; shift 2 ;;
    --pat-file) PAT_FILE="$2"; shift 2 ;;
    --project-name) PROJECT_NAME="$2"; shift 2 ;;
    --app-name) APP_NAME="$2"; shift 2 ;;
    *) echo "unknown arg: $1" >&2; exit 2 ;;
  esac
done

[[ -n "$PAT_FILE" ]] && PAT_VALUE="$(tr -d '\r\n' < "$PAT_FILE")"
: "${BASE_URL:?set IDP_BASE_URL or --base-url (e.g. http://truenas.local:9080)}"
: "${PAT_VALUE:?set PAT or --pat-file (the FIRSTINSTANCE bootstrap PAT)}"
BASE_URL="${BASE_URL%/}"

for bin in curl jq; do
  command -v "$bin" >/dev/null || { echo "missing dependency: $bin" >&2; exit 3; }
done

# ── pre-flight: non-ASCII round-trip (#3595, fail-closed) ────────────────────
# The message texts (steps 8.bis/8.quinquies) are Cyrillic with em-dashes and
# reach the API through `jq --arg`. A shell that converts argv to a legacy code
# page (Windows-native jq) turns them into `?` and Zitadel stores that silently
# (#877, #3595). Round-trip a sample through the same path and refuse to run on
# any byte difference — before the first Admin API call, so nothing is written.
_NONASCII_SAMPLE='Здравствуйте — код для входа'
_nonascii_json="$(jq -njc --arg t "$_NONASCII_SAMPLE" '{text:$t}' 2>/dev/null || true)"
_nonascii_back="$(jq -j '.text' <<< "$_nonascii_json" 2>/dev/null || true)"
if [[ "$_nonascii_json" != "{\"text\":\"${_NONASCII_SAMPLE}\"}" || "$_nonascii_back" != "$_NONASCII_SAMPLE" ]]; then
  echo "FATAL: this shell mangles non-ASCII text on its way through jq (sample" >&2
  echo "  '${_NONASCII_SAMPLE}' came back as '${_nonascii_back}'); the message texts" >&2
  echo "  would be stored corrupted (#877, #3595). Run provision.sh from Linux/macOS" >&2
  echo "  (the prod box, CI, a container, WSL) — not with a Windows-native jq." >&2
  exit 4
fi

# ── pre-flight: delivery-mode ↔ creds coherence (#902, fail-closed) ──────────
# Validated BEFORE any provisioning step so a misconfigured real mode aborts
# with zero partial state. `real` email with absent creds is never downgraded
# to Mailpit — that fallback silently deactivated the real mail.ru relay on
# prod (2026-07-14 incident; see the regression note in the header).
case "$EMAIL_DELIVERY_MODE" in
  mailpit|real) ;;
  *) echo "ERROR: EMAIL_DELIVERY_MODE='${EMAIL_DELIVERY_MODE}' is not one of: mailpit | real" >&2; exit 4 ;;
esac
case "$SMS_DELIVERY_MODE" in
  sink|real) ;;
  *) echo "ERROR: SMS_DELIVERY_MODE='${SMS_DELIVERY_MODE}' is not one of: sink | real" >&2; exit 4 ;;
esac
# Shared provider contract (003 EARS-31): credentials never select a provider.
# In intercept mode, an absent selector keeps real credentials inert.
SMTP_REAL_HOST_PORT=""
if [[ "$EMAIL_DELIVERY_MODE" == "real" || -n "${IDP_SMTP_REAL_PROVIDER:-}" ]]; then
  _smtp_invalid() { echo "ERROR: Invalid real SMTP configuration; refusing to provision" >&2; exit 4; }
  case "${IDP_SMTP_REAL_PROVIDER:-}" in
    postbox) _smtp_expected_host="postbox.cloud.yandex.net" ;;
    mail.ru) _smtp_expected_host="smtp.mail.ru" ;;
    *) _smtp_invalid ;;
  esac
  _smtp_host="${IDP_SMTP_REAL_HOST:-}"
  _smtp_port="${IDP_SMTP_REAL_PORT:-}"
  if [[ "$_smtp_host" == *:* ]]; then
    _smtp_embedded_port="${_smtp_host#*:}"
    [[ -z "$_smtp_port" || "$_smtp_port" == "$_smtp_embedded_port" ]] || _smtp_invalid
    _smtp_port="$_smtp_embedded_port"
    _smtp_host="${_smtp_host%%:*}"
  fi
  [[ "$_smtp_host" == "$_smtp_expected_host" && "$_smtp_port" == "465" ]] || _smtp_invalid
  [[ "${IDP_SMTP_REAL_USER:-}" =~ [^[:space:]] && "${IDP_SMTP_REAL_PASSWORD:-}" =~ [^[:space:]] ]] || _smtp_invalid
  [[ "${IDP_SMTP_REAL_SENDER_ADDRESS:-}" =~ ^[^[:space:]@\<\>]+@[^[:space:]@\<\>]+\.[^[:space:]@\<\>]+$ ]] || _smtp_invalid
  SMTP_REAL_HOST_PORT="${_smtp_host}:${_smtp_port}"
fi
# SMS carries no creds env here (the sms-aero-adapter holds the SMS-Aero creds
# and does the egress), so the SMS_DELIVERY_MODE=real fail-closed gate lives at
# the step-7 activation: an empty provider id hard-aborts, never sink-falls-back.

# ── storefront clients: inputs (003 EARS-60, ADR-0015 §4 req. 1 + 7) ────────
# One confidential OIDC client per storefront per environment (step 3.bis). Each
# registers EXACTLY ONE redirect_uri (the storefront's fixed `/auth/callback`)
# and ONE post_logout_redirect_uri; Zitadel matches them exactly, so a foreign or
# look-alike redirect_uri never gets a code (req. 1). There are NO defaults: the
# step runs only when the URIs are configured explicitly — the dev stand from its
# env file (`infra/dev-stand/.env.example`: portal :3001, doctor :3004, sign-in
# host :3005, api :3000), the api-e2e CI job from its env block, prod from
# tools/deploy/prod.mjs. With none of them set (stage — whose per-slot clients
# `tools/staging/idp.mjs` owns — and admin-e2e) step 3.bis is skipped, so a
# localhost dev-mode client never lands on a shared instance; a PARTIAL set is
# refused. Validated BEFORE any mutation: a wildcard / query / list is refused.
SIGN_IN_BASE_URI="${IDP_SIGN_IN_BASE_URI:-}"
BACK_CHANNEL_LOGOUT_URI="${IDP_BACK_CHANNEL_LOGOUT_URI:-}"
ACADEMY_APP_NAME="${IDP_ACADEMY_APP_NAME:-ds-storefront-academy}"
ACADEMY_REDIRECT_URI="${IDP_ACADEMY_REDIRECT_URI:-}"
ACADEMY_POST_LOGOUT_URI="${IDP_ACADEMY_POST_LOGOUT_URI:-}"
DOCTOR_APP_NAME="${IDP_DOCTOR_APP_NAME:-ds-storefront-doctor}"
DOCTOR_REDIRECT_URI="${IDP_DOCTOR_REDIRECT_URI:-}"
DOCTOR_POST_LOGOUT_URI="${IDP_DOCTOR_POST_LOGOUT_URI:-}"

# storefront_uri_ok <name> <uri> — one absolute http(s) URI, no wildcard, query,
# glob bracket, list separator or whitespace; exit 4 otherwise (fail-closed).
storefront_uri_ok() {
  local name="$1" uri="$2"
  if [[ ! "$uri" =~ ^https?://[^/[:space:]]+(/[^[:space:]]*)?$ \
        || "$uri" == *'*'* || "$uri" == *'?'* || "$uri" == *'['* || "$uri" == *','* ]]; then
    echo "ERROR: ${name}='${uri}' is not one exact http(s) URI (no *, ?, [, list); refusing to provision" >&2
    exit 4
  fi
}
STOREFRONT_URI_VARS=(IDP_SIGN_IN_BASE_URI IDP_BACK_CHANNEL_LOGOUT_URI
  IDP_ACADEMY_REDIRECT_URI IDP_ACADEMY_POST_LOGOUT_URI
  IDP_DOCTOR_REDIRECT_URI IDP_DOCTOR_POST_LOGOUT_URI)
STOREFRONT_SET=()
STOREFRONT_UNSET=()
for _v in "${STOREFRONT_URI_VARS[@]}"; do
  if [[ -n "${!_v:-}" ]]; then STOREFRONT_SET+=("$_v"); else STOREFRONT_UNSET+=("$_v"); fi
done
if (( ${#STOREFRONT_SET[@]} == 0 )); then
  STOREFRONT_CLIENTS=skip
elif (( ${#STOREFRONT_UNSET[@]} > 0 )); then
  echo "ERROR: storefront client URIs are partially configured; missing: ${STOREFRONT_UNSET[*]}; refusing to provision" >&2
  exit 4
else
  STOREFRONT_CLIENTS=ensure
  for _v in "${STOREFRONT_URI_VARS[@]}"; do storefront_uri_ok "$_v" "${!_v}"; done
fi
# The env file step 3.bis.2 keeps the storefront secrets in (003 EARS-62): a file
# only the api reads — prod `/etc/ds-platform/api-sign-in.env` (tools/deploy/prod.mjs),
# the dev stand's `.env.local` (idp/bootstrap.md). IDP_INTERNAL_ENV_FILE (optional,
# needs IDP_SECRET_ENV_FILE) is the storefront servers' token-only file — prod
# `/etc/ds-platform/internal.env`. Unset ⇒ no secret is touched. Set without the
# storefront clients, or in a directory that does not exist ⇒ refused here, before
# any mutation.
SECRET_ENV_FILE="${IDP_SECRET_ENV_FILE:-}"
INTERNAL_ENV_FILE="${IDP_INTERNAL_ENV_FILE:-}"
if [[ -n "$INTERNAL_ENV_FILE" && -z "$SECRET_ENV_FILE" ]]; then
  echo "ERROR: IDP_INTERNAL_ENV_FILE is set but IDP_SECRET_ENV_FILE is not; refusing to provision" >&2
  exit 4
fi
if [[ -n "$SECRET_ENV_FILE" ]]; then
  if [[ "$STOREFRONT_CLIENTS" != ensure ]]; then
    echo "ERROR: IDP_SECRET_ENV_FILE is set but the storefront client URIs are not; refusing to provision" >&2
    exit 4
  fi
  for _f in "$SECRET_ENV_FILE" "$INTERNAL_ENV_FILE"; do
    if [[ -n "$_f" && ! -d "$(dirname -- "$_f")" ]]; then
      echo "ERROR: storefront secret file '${_f}' is not in an existing directory; refusing to provision" >&2
      exit 4
    fi
  done
fi

# storefront_client_payload <name> <redirect> <post-logout> — the AddOIDCApp body.
# Confidential web client authenticating with private_key_jwt (ADR-0015 §4; its
# JSON key is minted by step 3.bis.2 into IDP_SECRET_ENV_FILE), code + refresh,
# JWT access tokens, its OWN Login V2 base_uri (the sign-in host; the headless
# app and the Console carry the id host's login UI, steps 3 and 3.ter) and the API's
# back-channel logout endpoint. devMode only when a URI is plain http (dev).
storefront_client_payload() {
  local dev=false
  [[ "$2" == http://* || "$3" == http://* || "$SIGN_IN_BASE_URI" == http://* \
     || "$BACK_CHANNEL_LOGOUT_URI" == http://* ]] && dev=true
  jq -nc \
    --arg n "$1" --arg r "$2" --arg l "$3" \
    --arg base "$SIGN_IN_BASE_URI" --arg bcl "$BACK_CHANNEL_LOGOUT_URI" \
    --argjson dev "$dev" \
    '{
       name:$n,
       redirectUris:[$r],
       postLogoutRedirectUris:[$l],
       responseTypes:["OIDC_RESPONSE_TYPE_CODE"],
       grantTypes:["OIDC_GRANT_TYPE_AUTHORIZATION_CODE","OIDC_GRANT_TYPE_REFRESH_TOKEN"],
       appType:"OIDC_APP_TYPE_WEB",
       authMethodType:"OIDC_AUTH_METHOD_TYPE_PRIVATE_KEY_JWT",
       version:"OIDC_VERSION_1_0",
       devMode:$dev,
       accessTokenType:"OIDC_TOKEN_TYPE_JWT",
       accessTokenRoleAssertion:true,
       idTokenRoleAssertion:true,
       idTokenUserinfoAssertion:true,
       backChannelLogoutUri:$bcl,
       loginVersion:{loginV2:{baseUri:$base}}
     }'
}

# ── http helper ──────────────────────────────────────────────────────────────
# api <METHOD> <PATH> [json-body]  ->  prints response body, fails on non-2xx
# The body goes to curl on stdin, never as an argument: a native Windows curl
# receives its argv through the ANSI code page, which turned every Cyrillic
# character of a message text into `?` before it left the machine (#3595).
api() {
  local method="$1" path="$2" body="${3:-}" resp code grpc_code
  local timeout_args=() data_args=()
  if [[ -n "${SMTP_DEADLINE:-}" ]]; then
    local remaining=$((SMTP_DEADLINE - SECONDS))
    (( remaining > 0 )) || return 1
    (( remaining > 5 )) && remaining=5
    timeout_args=(--max-time "$remaining")
  fi
  [[ -n "$body" ]] && data_args=(--data-binary @-)
  resp="$(printf '%s' "$body" | curl -sS "${timeout_args[@]}" -w $'\n%{http_code}' -X "$method" "${BASE_URL}${path}" \
    -H "Authorization: Bearer ${PAT_VALUE}" \
    -H "Content-Type: application/json" \
    "${data_args[@]}")" || return 1
  code="${resp##*$'\n'}"
  body="${resp%$'\n'*}"
  if [[ "$code" -lt 200 || "$code" -ge 300 ]]; then
    if [[ "${SMTP_REDACT_ERRORS:-false}" == "true" ]]; then
      grpc_code="$(jq -r '.code | select(type == "number")' <<< "$body" 2>/dev/null || true)"
      echo "API ${method} ${path} -> HTTP ${code}: {\"code\":${grpc_code:-null}} (SMTP response redacted)" >&2
    else
      echo "API ${method} ${path} -> HTTP ${code}: ${body}" >&2
    fi
    return 1
  fi
  printf '%s' "$body"
}

# Locale-independent "converged precondition" detector. Zitadel localizes its
# error MESSAGES to the instance default language, so once step 8 flips that
# default to `ru` the "No changes"/"already active" preconditions come back in
# Russian ("Изменений не обнаружено", "Экземпляр не изменён", "уже активна") and
# any English-literal grep silently misses them — re-aborting an otherwise
# converged re-run under `set -euo pipefail`. The language-PROOF signals are the
# gRPC status `"code": 9` (FAILED_PRECONDITION — what EVERY no-change/already-
# active rejection is) and the stable error IDs in the `(CODE-xxxxx)` suffix,
# which Zitadel NEVER translates. We match those first, then keep the EN/RU text
# phrases as a readable fallback. Scoped to the idempotent converge helpers, where
# a precondition rejection IS the desired converged state. Reads /tmp/.idperr, the
# captured `API ... -> HTTP ...: {json}` line from api().
_is_converged_precondition() {
  grep -qE '"code"[[:space:]]*:[[:space:]]*9' /tmp/.idperr 2>/dev/null && return 0
  grep -qiE "no changes|already active|изменений не обнаружено|не изменён|уже активн" \
    /tmp/.idperr 2>/dev/null && return 0
  return 1
}

# Like api(), but treats Zitadel's "No changes" precondition as success — an
# idempotent update that finds nothing to change is the desired converged state,
# not a fail (locale-independent via _is_converged_precondition).
api_idempotent() {
  local out
  if out="$(api "$@" 2>/tmp/.idperr)"; then
    printf '%s' "$out"
    return 0
  fi
  if _is_converged_precondition; then
    echo "(already converged — no changes)" >&2
    return 0
  fi
  cat /tmp/.idperr >&2
  return 1
}

# Like api(), but for a POST that creates one thing: Zitadel answers a duplicate
# with gRPC code 6 (ALREADY_EXISTS), which is the desired converged state when the
# read before the write was stale. Only that code is absorbed — matched on the
# code, because Zitadel localizes the message.
api_create() {
  local out
  if out="$(api "$@" 2>/tmp/.idperr)"; then
    printf '%s' "$out"
    return 0
  fi
  if grep -qE '"code"[[:space:]]*:[[:space:]]*6([^0-9]|$)' /tmp/.idperr; then
    echo "(already exists — no changes)" >&2
    return 0
  fi
  cat /tmp/.idperr >&2
  return 1
}

# Like api(), but for the SMTP/SMS provider `_activate` calls in the converge
# branches (steps 6/7). A freshly converged provider must be (re)activated, but
# on a SAME-MODE re-run the provider is ALREADY ACTIVE, and Zitadel rejects a
# redundant activation with a precondition error (gRPC code 9) whose wording is
# both version- AND locale-dependent (an "already active"-class message, NOT the
# literal "No changes"). One supervised same-mode re-run must converge to a no-op,
# not abort under `set -euo pipefail`, so this helper treats the no-change AND the
# already-active precondition as success via the shared locale-independent
# _is_converged_precondition (code-9 + stable ids, EN/RU text fallback). Scoped to
# the activate calls ONLY — the strict api_idempotent stays on the project/app/
# member PUTs so genuine errors there are never masked.
api_activate() {
  local out
  if out="$(api "$@" 2>/tmp/.idperr)"; then
    printf '%s' "$out"
    return 0
  fi
  if _is_converged_precondition; then
    echo "(provider already active — no changes)" >&2
    return 0
  fi
  cat /tmp/.idperr >&2
  return 1
}

# put_message_text <type> <lang> <label> <field> <value> [<field> <value>...]
# The one write path of the custom message texts (steps 8.bis/8.quinquies).
# Zitadel stores whatever bytes arrive — a mangled run (#877, #3595) was
# reported «ensured» while the stored copy read `?`. So every write is read
# back and each field it sets is compared, in bash, with the source string;
# a difference fails the run. The read-back re-reads while the asynchronous
# read model still serves the previous row (as in 8.octies), then fails closed.
put_message_text() {
  local type="$1" lang="$2" label="$3" path body live got f v i deadline mismatch
  path="/admin/v1/text/message/${type}/${lang}"
  shift 3
  local -a fields=("$@")
  body='{}'
  for (( i = 0; i < ${#fields[@]}; i += 2 )); do
    body="$(jq -c --arg k "${fields[i]}" --arg v "${fields[i+1]}" '. + {($k): $v}' <<< "$body")"
  done
  api_idempotent PUT "$path" "$body" >/dev/null
  deadline=$((SECONDS + 30))
  while :; do
    live="$(api GET "$path")"
    mismatch=""
    for (( i = 0; i < ${#fields[@]}; i += 2 )); do
      f="${fields[i]}" v="${fields[i+1]}"
      got="$(jq -j --arg k "$f" '.customText[$k] // ""' <<< "$live")"
      [[ "$got" == "$v" ]] || mismatch+=" ${f}"
    done
    [[ -z "$mismatch" ]] && break
    if (( SECONDS >= deadline )); then
      echo "FATAL: message text ${type}/${lang} read-back differs from the source after 30s in field(s):${mismatch} — the stored copy is not what provision.sh sent (#3595); restore it from a Linux/macOS shell" >&2
      exit 1
    fi
    sleep 1
  done
  echo "ensured ${type}/${lang} ${label} (read-back ok)" >&2
}

echo "Provisioning Zitadel OIDC at ${BASE_URL}" >&2

# ── 0. instance-identity pre-flight (#897) ───────────────────────────────────
# An empty vhost on the IdP origin (e.g. a Caddy catch-all with no zitadel
# upstream) answers EVERY path 200-with-an-empty-body, which makes each
# api_idempotent step below report «ensured» while doing nothing (PR #894).
# Require a Zitadel-shaped identity from the Admin API BEFORE the first
# mutation: a real Zitadel returns {"instance":{"id":...}} here; an empty or
# non-JSON body aborts. (api() already aborts on non-2xx with its own message.)
INSTANCE_ID="$(api GET /admin/v1/instances/me | jq -r '.instance.id // empty' 2>/dev/null || true)"
if [[ -z "$INSTANCE_ID" ]]; then
  echo "ERROR: ${BASE_URL}/admin/v1/instances/me returned no Zitadel instance identity" >&2
  echo "  (empty or non-JSON body). If the HTTP status was 200, the vhost answered 200" >&2
  echo "  with an empty body — wrong host? Point BASE_URL at the real Zitadel origin," >&2
  echo "  not an empty/catch-all vhost (#897; PR #894 incident: every step reported" >&2
  echo "  «ensured» against a no-op vhost)." >&2
  exit 6
fi
echo "instance identity OK (instance ${INSTANCE_ID})" >&2

# ── 1. ensure project ────────────────────────────────────────────────────────
# Search by name; create if absent. The project-role assertion flag makes
# Zitadel emit `urn:zitadel:iam:org:project:roles` in the userinfo/token.
PROJECT_ID="$(api POST /management/v1/projects/_search \
  "$(jq -nc --arg n "$PROJECT_NAME" '{queries:[{nameQuery:{name:$n,method:"TEXT_QUERY_METHOD_EQUALS"}}]}')" \
  | jq -r --arg n "$PROJECT_NAME" '.result[]? | select(.name==$n) | .id' | head -n1)"

if [[ -z "$PROJECT_ID" || "$PROJECT_ID" == "null" ]]; then
  PROJECT_ID="$(api POST /management/v1/projects \
    "$(jq -nc --arg n "$PROJECT_NAME" \
       '{name:$n, projectRoleAssertion:true, projectRoleCheck:false, hasProjectCheck:false}')" \
    | jq -r '.id')"
  echo "created project ${PROJECT_ID}" >&2
else
  # Converge the assertion flag on an existing project (idempotent update).
  api_idempotent PUT "/management/v1/projects/${PROJECT_ID}" \
    "$(jq -nc --arg n "$PROJECT_NAME" \
       '{name:$n, projectRoleAssertion:true, projectRoleCheck:false, hasProjectCheck:false}')" \
    >/dev/null
  echo "reusing project ${PROJECT_ID}" >&2
fi

# ── 2. ensure seed project roles ─────────────────────────────────────────────
# Seeds ALL roles in the SEED_ROLE CSV (see its default above) — each is
# search-by-key/create-if-absent, so this loop is idempotent per role.
IFS=',' read -r -a _roles <<< "$SEED_ROLE"
for role in "${_roles[@]}"; do
  role="$(echo "$role" | tr -d ' ')"
  [[ -z "$role" ]] && continue
  EXISTING_ROLE_KEYS="$(api POST "/management/v1/projects/${PROJECT_ID}/roles/_search" '{}' \
    | jq -c '[.result[]?.key]')" || {
    echo "FATAL: could not read the project roles to check the role ${role} (see the API error above)" >&2
    exit 1
  }
  if jq -e --arg k "$role" 'index($k) != null' <<< "$EXISTING_ROLE_KEYS" >/dev/null; then
    echo "role ${role} exists" >&2
  else
    api_create POST "/management/v1/projects/${PROJECT_ID}/roles" \
      "$(jq -nc --arg k "$role" '{roleKey:$k, displayName:$k, group:""}')" >/dev/null || {
      echo "FATAL: Zitadel refused to create the role ${role} (see the API error above)" >&2
      exit 1
    }
    echo "created role ${role}" >&2
  fi
done

# ── 3. ensure OIDC web application ───────────────────────────────────────────
# Login V2 is selected PER APP (ADR-0015 §4): step 4 keeps the instance flag
# `loginV2.required` false, because with it true Zitadel overwrites every
# client's own base_uri with the instance one (v4 `internal/query/oidc_client.go`
# ActiveOIDCClientByID) and the storefront clients of step 3.bis would land on
# the wrong host. So this headless app carries its OWN loginVersion — the id
# host's login UI, the value the instance setting held — which keeps its
# authorize hop filing a V2 auth request (`internal/api/oidc/auth_request.go`
# CreateAuthRequest → createAuthRequestLoginClient) that
# POST /v2/oidc/auth_requests/{id} can resolve (EARS-8). Override via
# IDP_LOGIN_BASE_URI. The v1 management update replaces an omitted loginVersion
# with «unspecified» (= Login V1), so every converge must send it.
LOGIN_BASE_URI="${IDP_LOGIN_BASE_URI:-${BASE_URL}/ui/v2/login}"
storefront_uri_ok IDP_LOGIN_BASE_URI "$LOGIN_BASE_URI"
# Build the redirect / post-logout arrays from the CSV inputs.
REDIRECT_JSON="$(jq -nc --arg s "$REDIRECT_URIS" '$s | split(",") | map(gsub("^\\s+|\\s+$";""))')"
LOGOUT_JSON="$(jq -nc --arg s "$POST_LOGOUT_URIS" '$s | split(",") | map(gsub("^\\s+|\\s+$";""))')"

EXISTING_APP="$(api POST "/management/v1/projects/${PROJECT_ID}/apps/_search" \
  "$(jq -nc --arg n "$APP_NAME" '{queries:[{nameQuery:{name:$n,method:"TEXT_QUERY_METHOD_EQUALS"}}]}')" \
  | jq -r --arg n "$APP_NAME" '.result[]? | select(.name==$n) | .id' | head -n1 || true)"

# OIDC app payload: web app type, authorization_code grant + refresh_token,
# BASIC client auth (a confidential web/BFF client gets a client_secret),
# dev mode on (allows http:// redirect URIs on the dev-stand).
APP_PAYLOAD="$(jq -nc \
  --arg n "$APP_NAME" \
  --argjson redirect "$REDIRECT_JSON" \
  --argjson logout "$LOGOUT_JSON" \
  --arg login "$LOGIN_BASE_URI" \
  '{
     name:$n,
     redirectUris:$redirect,
     postLogoutRedirectUris:$logout,
     responseTypes:["OIDC_RESPONSE_TYPE_CODE"],
     grantTypes:["OIDC_GRANT_TYPE_AUTHORIZATION_CODE","OIDC_GRANT_TYPE_REFRESH_TOKEN"],
     appType:"OIDC_APP_TYPE_WEB",
     authMethodType:"OIDC_AUTH_METHOD_TYPE_BASIC",
     version:"OIDC_VERSION_1_0",
     devMode:true,
     accessTokenType:"OIDC_TOKEN_TYPE_JWT",
     accessTokenRoleAssertion:true,
     idTokenRoleAssertion:true,
     idTokenUserinfoAssertion:true,
     loginVersion:{loginV2:{baseUri:$login}}
   }')"

if [[ -n "$EXISTING_APP" && "$EXISTING_APP" != "null" ]]; then
  # Update config (idempotent). client_id stays; secret is NOT re-emitted on
  # update — regenerate explicitly via _generate_client_secret if it was lost.
  api_idempotent PUT "/management/v1/projects/${PROJECT_ID}/apps/${EXISTING_APP}/oidc_config" \
    "$(echo "$APP_PAYLOAD" | jq 'del(.name)')" >/dev/null
  APP_DETAIL="$(api GET "/management/v1/projects/${PROJECT_ID}/apps/${EXISTING_APP}")"
  CLIENT_ID="$(echo "$APP_DETAIL" | jq -r '.app.oidcConfig.clientId')"
  echo "reused app ${EXISTING_APP} (client secret not re-emitted on update;" >&2
  echo " run _generate_client_secret to rotate)" >&2
  CLIENT_SECRET=""
else
  CREATED="$(api POST "/management/v1/projects/${PROJECT_ID}/apps/oidc" "$APP_PAYLOAD")"
  CLIENT_ID="$(echo "$CREATED" | jq -r '.clientId')"
  CLIENT_SECRET="$(echo "$CREATED" | jq -r '.clientSecret // ""')"
  echo "created OIDC app (appId $(echo "$CREATED" | jq -r '.appId'))" >&2
fi

# ── 3.bis. ensure the two storefront OIDC clients (003 EARS-60, ADR-0015 §4) ──
# Added BESIDE the app of step 3, which stays the API's headless-exchange client
# untouched. Read-before-write: an existing client gets its whole oidc_config
# converged (exact URIs, base_uri, back-channel), an absent one is created. Only
# the client ids are emitted on stdout; the clients' private_key_jwt keys are
# step 3.bis.2's, and never printed.
# ensure_storefront_client <name> <redirect> <post-logout>  ->  prints client id
ensure_storefront_client() {
  # Every hop is checked explicitly: this runs inside $(...), where errexit
  # does not propagate, so a failed write must fail the function, never fall
  # through to printing a client id.
  local name="$1" payload search app_id detail created
  payload="$(storefront_client_payload "$1" "$2" "$3")" || return 1
  search="$(api POST "/management/v1/projects/${PROJECT_ID}/apps/_search" \
    "$(jq -nc --arg n "$name" '{queries:[{nameQuery:{name:$n,method:"TEXT_QUERY_METHOD_EQUALS"}}]}')")" || return 1
  app_id="$(jq -r --arg n "$name" '[.result[]? | select(.name==$n) | .id][0] // empty' <<< "$search")"
  if [[ -n "$app_id" ]]; then
    api_idempotent PUT "/management/v1/projects/${PROJECT_ID}/apps/${app_id}/oidc_config" \
      "$(jq -c 'del(.name)' <<< "$payload")" >/dev/null || return 1
    detail="$(api GET "/management/v1/projects/${PROJECT_ID}/apps/${app_id}")" || return 1
    echo "storefront client ${name} converged (appId ${app_id})" >&2
    jq -r '.app.oidcConfig.clientId // empty' <<< "$detail"
  else
    created="$(api POST "/management/v1/projects/${PROJECT_ID}/apps/oidc" "$payload")" || return 1
    echo "storefront client ${name} created (appId $(jq -r '.appId' <<< "$created"))" >&2
    jq -r '.clientId // empty' <<< "$created"
  fi
}
ACADEMY_CLIENT_ID=""
DOCTOR_CLIENT_ID=""
if [[ "$STOREFRONT_CLIENTS" == ensure ]]; then
  ACADEMY_CLIENT_ID="$(ensure_storefront_client "$ACADEMY_APP_NAME" "$ACADEMY_REDIRECT_URI" "$ACADEMY_POST_LOGOUT_URI")"
  DOCTOR_CLIENT_ID="$(ensure_storefront_client "$DOCTOR_APP_NAME" "$DOCTOR_REDIRECT_URI" "$DOCTOR_POST_LOGOUT_URI")"
  [[ -n "$ACADEMY_CLIENT_ID" && -n "$DOCTOR_CLIENT_ID" ]] \
    || { echo "ERROR: a storefront client id did not read back" >&2; exit 1; }
else
  echo "storefront client URIs not configured here; step 3.bis skipped" >&2
fi

# ── 3.bis.2. storefront secrets into the api's secret env (003 EARS-62) ──────
# The api authenticates each storefront client to Zitadel's token endpoint with
# private_key_jwt (ADR-0015 §4): it needs that client's JSON application key
# (AddAppKey `{"type":"KEY_TYPE_JSON"}` → `keyDetails`, base64 of
# `{type:"application",keyId,key,appId,clientId}` — the exact value the api env
# schema accepts). The storefront Next servers and the api share
# INTERNAL_API_TOKEN, the bearer of every `/v1/internal/*` route. All three live in
# IDP_SECRET_ENV_FILE (read by the api alone); IDP_INTERNAL_ENV_FILE gets the token
# ONLY, the same value, so a storefront server never holds a client key. Values
# pass from the API response through shell variables into the files, never to
# stdout/stderr — the log carries key ids and kept/minted verdicts only.
# Idempotent: a stored key is kept while its keyId is still listed on ITS app (a
# revoked key or a re-created app ⇒ a fresh key); a stored token of ≥32 bytes is
# kept. Each file is rewritten (0600, atomic rename) only when its content changed.
# Any failed hop before the first write refuses with both files untouched; a failed
# internal write after it leaves a secret file whose token the re-run keeps.

# env_file_value <file> <NAME>  ->  the last NAME= value in file (empty if none)
env_file_value() {
  [[ -f "$1" ]] || return 0
  { grep -E "^[[:space:]]*(export[[:space:]]+)?$2=" "$1" || true; } | tail -n 1 \
    | sed -E "s/^[[:space:]]*(export[[:space:]]+)?$2=//" | tr -d '\r'
}

# ensure_storefront_client_key <app-name> <stored-key>  ->  prints the key to keep
# (captured by the caller into a variable; never echoed)
ensure_storefront_client_key() {
  local name="$1" stored="$2" search app_id listed stored_id minted key_id
  search="$(api POST "/management/v1/projects/${PROJECT_ID}/apps/_search" \
    "$(jq -nc --arg n "$name" '{queries:[{nameQuery:{name:$n,method:"TEXT_QUERY_METHOD_EQUALS"}}]}')")" || return 1
  app_id="$(jq -r --arg n "$name" '[.result[]? | select(.name==$n) | .id][0] // empty' <<< "$search")"
  [[ -n "$app_id" ]] || { echo "ERROR: storefront client ${name} not found for its key" >&2; return 1; }
  listed="$(api POST "/management/v1/projects/${PROJECT_ID}/apps/${app_id}/keys/_search" '{}')" || return 1
  if [[ -n "$stored" ]]; then
    stored_id="$(jq -Rr --arg a "$app_id" \
      'try (@base64d | fromjson | select(.type=="application" and .appId==$a and (.key|type)=="string") | .keyId) // empty' \
      <<< "$stored" 2>/dev/null || true)"
    if [[ -n "$stored_id" ]] \
       && jq -e --arg k "$stored_id" '[.result[]?.id] | index($k) != null' <<< "$listed" >/dev/null; then
      echo "storefront client ${name}: key ${stored_id} kept" >&2
      printf '%s' "$stored"
      return 0
    fi
  fi
  minted="$(api POST "/management/v1/projects/${PROJECT_ID}/apps/${app_id}/keys" '{"type":"KEY_TYPE_JSON"}' \
    | jq -r '.keyDetails // empty')" || return 1
  key_id="$(jq -Rr --arg a "$app_id" \
    'try (@base64d | fromjson | select(.type=="application" and .appId==$a and (.key|type)=="string") | .keyId) // empty' \
    <<< "$minted" 2>/dev/null || true)"
  [[ -n "$key_id" ]] || { echo "ERROR: Zitadel returned no usable JSON key for ${name}" >&2; return 1; }
  echo "storefront client ${name}: key ${key_id} minted" >&2
  printf '%s' "$minted"
}

# internal_api_token <stored>  ->  the stored token when ≥32 bytes, else a fresh one
internal_api_token() {
  if (( ${#1} >= 32 )); then
    echo "INTERNAL_API_TOKEN kept" >&2
    printf '%s' "$1"
    return 0
  fi
  local fresh
  fresh="$(head -c 32 /dev/urandom | base64 | tr -d '\n')" || return 1
  (( ${#fresh} >= 32 )) || return 1
  echo "INTERNAL_API_TOKEN minted" >&2
  printf '%s' "$fresh"
}

# write_secret_env <file> NAME=VALUE...  ->  replaces those names, keeps every other line
write_secret_env() {
  local file="$1" names="" pair tmp
  shift
  for pair in "$@"; do names+="${names:+|}${pair%%=*}"; done
  tmp="$(mktemp "${file}.XXXXXX")" || return 1
  if ! { if [[ -f "$file" ]]; then
           grep -vE "^[[:space:]]*(export[[:space:]]+)?(${names})=" "$file" || true
         fi
         printf '%s\n' "$@"; } > "$tmp" \
     || ! chmod 600 "$tmp" || ! mv -f "$tmp" "$file"; then
    rm -f "$tmp"
    return 1
  fi
}

# write_internal_env <file> <token>  ->  the file holds ONLY that token
write_internal_env() {
  local file="$1" wanted tmp
  wanted="# written by provision.sh step 3.bis.2: the storefront servers' INTERNAL_API_TOKEN only
INTERNAL_API_TOKEN=$2"
  if [[ -f "$file" && "$(cat -- "$file")" == "$wanted" ]]; then
    echo "INTERNAL_API_TOKEN in ${file}: unchanged" >&2
    return 0
  fi
  tmp="$(mktemp "${file}.XXXXXX")" || return 1
  if ! printf '%s\n' "$wanted" > "$tmp" || ! chmod 600 "$tmp" || ! mv -f "$tmp" "$file"; then
    rm -f "$tmp"
    return 1
  fi
  echo "INTERNAL_API_TOKEN written to ${file} (token only)" >&2
}

# ensure_storefront_secrets <file> [internal-file]
ensure_storefront_secrets() {
  local file="$1" internal="${2:-}" academy doctor token old_academy old_doctor old_token
  old_academy="$(env_file_value "$file" IDP_ACADEMY_CLIENT_KEY)"
  old_doctor="$(env_file_value "$file" IDP_DOCTOR_CLIENT_KEY)"
  old_token="$(env_file_value "$file" INTERNAL_API_TOKEN)"
  academy="$(ensure_storefront_client_key "$ACADEMY_APP_NAME" "$old_academy")" || return 1
  doctor="$(ensure_storefront_client_key "$DOCTOR_APP_NAME" "$old_doctor")" || return 1
  token="$(internal_api_token "$old_token")" || return 1
  [[ -n "$academy" && -n "$doctor" && -n "$token" ]] || return 1
  if [[ "$academy" == "$old_academy" && "$doctor" == "$old_doctor" && "$token" == "$old_token" ]]; then
    echo "storefront secrets in ${file}: unchanged" >&2
  else
    write_secret_env "$file" \
      "IDP_ACADEMY_CLIENT_KEY=${academy}" "IDP_DOCTOR_CLIENT_KEY=${doctor}" "INTERNAL_API_TOKEN=${token}" \
      || return 1
    echo "storefront secrets written to ${file} (IDP_ACADEMY_CLIENT_KEY, IDP_DOCTOR_CLIENT_KEY, INTERNAL_API_TOKEN)" >&2
  fi
  if [[ -n "$internal" ]]; then
    write_internal_env "$internal" "$token" || return 1
  fi
}

if [[ -n "$SECRET_ENV_FILE" ]]; then
  ensure_storefront_secrets "$SECRET_ENV_FILE" "${INTERNAL_ENV_FILE:-}" \
    || { echo "ERROR: the storefront secrets could not be produced; ${SECRET_ENV_FILE} left as it was" >&2; exit 1; }
elif [[ "$STOREFRONT_CLIENTS" == ensure ]]; then
  echo "IDP_SECRET_ENV_FILE not set; step 3.bis.2 (storefront client keys, INTERNAL_API_TOKEN) skipped" >&2
fi

# ── 3.ter. pin the Zitadel Management Console to Login V2 per app ────────────
# The Console (project «ZITADEL», app «Management Console», created by Zitadel at
# instance setup with an UNSPECIFIED login version) followed the instance flag;
# with step 4 turning that flag off it would fall back to Login V1, which the v4
# core no longer renders (compose.core.yml, idp-login). So it gets the same
# per-app loginVersion as the headless app BEFORE step 4 runs. Read-modify-write:
# the v1 management update replaces every scalar it is not sent, so the current
# config is echoed back whole with only loginVersion changed.
# console_login_v2_body <oidcConfig json>  ->  UpdateOIDCAppConfig body
console_login_v2_body() {
  jq -c --arg u "$LOGIN_BASE_URI" '
    {redirectUris, responseTypes, grantTypes, appType, authMethodType,
     postLogoutRedirectUris, devMode, accessTokenType, accessTokenRoleAssertion,
     idTokenRoleAssertion, idTokenUserinfoAssertion, clockSkew, additionalOrigins,
     skipNativeAppSuccessPage, backChannelLogoutUri}
    | with_entries(select(.value != null))
    + {loginVersion:{loginV2:{baseUri:$u}}}' <<< "$1"
}
# ensure_console_login_v2  ->  fails when the Console cannot be found or written
ensure_console_login_v2() {
  local search project_id app_id current
  search="$(api POST /management/v1/projects/_search \
    '{"queries":[{"nameQuery":{"name":"ZITADEL","method":"TEXT_QUERY_METHOD_EQUALS"}}]}')" || return 1
  project_id="$(jq -r '[.result[]? | select(.name=="ZITADEL") | .id][0] // empty' <<< "$search")"
  [[ -n "$project_id" ]] \
    || { echo "ERROR: project ZITADEL not found; refusing to turn the instance Login V2 flag off" >&2; return 1; }
  search="$(api POST "/management/v1/projects/${project_id}/apps/_search" \
    '{"queries":[{"nameQuery":{"name":"Management Console","method":"TEXT_QUERY_METHOD_EQUALS"}}]}')" || return 1
  app_id="$(jq -r '[.result[]? | select(.name=="Management Console") | .id][0] // empty' <<< "$search")"
  [[ -n "$app_id" ]] \
    || { echo "ERROR: app «Management Console» not found; refusing to turn the instance Login V2 flag off" >&2; return 1; }
  current="$(api GET "/management/v1/projects/${project_id}/apps/${app_id}")" || return 1
  current="$(jq -c '.app.oidcConfig // {}' <<< "$current")" || return 1
  if [[ "$(jq -r '.loginVersion.loginV2.baseUri // empty' <<< "$current")" == "$LOGIN_BASE_URI" ]]; then
    echo "console already on Login V2 (${LOGIN_BASE_URI})" >&2
    return 0
  fi
  api_idempotent PUT "/management/v1/projects/${project_id}/apps/${app_id}/oidc_config" \
    "$(console_login_v2_body "$current")" >/dev/null || return 1
  echo "console login version ensured (Login V2, ${LOGIN_BASE_URI})" >&2
}
ensure_console_login_v2

# ── 4. ensure the Login V2 instance feature: baseUri set, NOT required (#174) ──
# Login V2 is selected per app (ADR-0015 §4): every client this script owns, and
# the Console, carries its own loginVersion (steps 3, 3.bis, 3.ter, which run
# FIRST in this same run). `required` stays false, because with it true Zitadel
# overwrites each client's own base_uri with the instance one (v4
# `internal/query/oidc_client.go` ActiveOIDCClientByID) — the storefront clients
# would send the browser to the id host instead of the sign-in host. The
# instance-init default (ZITADEL_DEFAULTINSTANCE_FEATURES_LOGINV2_REQUIRED in
# compose/CI) only matters until this step converges it.
#
# baseUri stays the id host's login UI (`idp-login` under /ui/v2/login, fronted by
# the idp-proxy Caddy) — the same LOGIN_BASE_URI step 3 pins on the headless app,
# derived from BASE_URL (override IDP_LOGIN_BASE_URI).
#
# Idempotency: a same-value PUT returns Zitadel's code-9 "no changes" precondition,
# which api_idempotent absorbs (locale-independent), so a re-run / dev:up converges.
api_idempotent PUT /v2/features/instance \
  "$(jq -nc --arg u "$LOGIN_BASE_URI" '{loginV2:{required:false, baseUri:$u}}')" >/dev/null || {
  echo "FATAL: Zitadel refused the loginV2 feature (baseUri=${LOGIN_BASE_URI}) (see the API error above)" >&2
  exit 1
}
echo "loginV2 feature ensured (per app, not required; baseUri=${LOGIN_BASE_URI})" >&2

# ── 5. grant IAM_LOGIN_CLIENT to the bootstrap machine user ───────────────────
# Calling /v2/oidc/auth_requests/{id} needs the dedicated IAM_LOGIN_CLIENT role —
# IAM_OWNER alone is NOT sufficient (Zitadel returns 403 "No matching permissions
# found", AUTH-AWfge). Grant it to the machine user this PAT belongs to (the
# FIRSTINSTANCE `ds-bootstrap`, override via IDP_BOOTSTRAP_USERNAME) on top of its
# existing roles. Idempotent: re-running yields "No changes".
BOOTSTRAP_USERNAME="${IDP_BOOTSTRAP_USERNAME:-ds-bootstrap}"
BOOTSTRAP_UID="$(api POST /v2/users \
  "$(jq -nc --arg u "$BOOTSTRAP_USERNAME" '{queries:[{userNameQuery:{userName:$u,method:"TEXT_QUERY_METHOD_EQUALS"}}]}')" \
  | jq -r '.result[0].userId // empty')"
if [[ -n "$BOOTSTRAP_UID" ]]; then
  EXISTING_ROLES="$(api POST /admin/v1/members/_search '{}' \
    | jq -r --arg u "$BOOTSTRAP_UID" '.result[]? | select(.userId==$u) | .roles[]' 2>/dev/null | sort -u)"
  if grep -qx "IAM_LOGIN_CLIENT" <<< "$EXISTING_ROLES"; then
    echo "IAM_LOGIN_CLIENT already granted to ${BOOTSTRAP_USERNAME}" >&2
  else
    ROLES_JSON="$(printf '%s\nIAM_LOGIN_CLIENT\n' "$EXISTING_ROLES" \
      | grep -v '^$' | sort -u | jq -R . | jq -sc .)"
    api_idempotent PUT "/admin/v1/members/${BOOTSTRAP_UID}" \
      "$(jq -nc --argjson r "$ROLES_JSON" '{roles:$r}')" >/dev/null || {
      echo "FATAL: Zitadel refused to grant IAM_LOGIN_CLIENT to ${BOOTSTRAP_USERNAME} (see the API error above)" >&2
      exit 1
    }
    echo "granted IAM_LOGIN_CLIENT to ${BOOTSTRAP_USERNAME}" >&2
  fi
else
  echo "WARN: machine user ${BOOTSTRAP_USERNAME} not found; cannot grant" >&2
  echo "      IAM_LOGIN_CLIENT — the EARS-8 session-link will 403 until it is" >&2
  echo "      granted (set IDP_BOOTSTRAP_USERNAME if the PAT user differs)." >&2
fi

# ── 6. ensure BOTH SMTP providers → Mailpit (intercept) + real sender ────────
# No product email is Zitadel-sent: login OTP, verify and reset use returnCode +
# MailerModule (003 design, #2145). The providers retain their stable
# descriptions across Postbox activation and deliberate mail.ru rollback.
# Only validated explicit real configuration provisions the real identity.
# TLS=true on port 465 preserves implicit TLS with certificate verification;
# no insecure TLS option is introduced. BFF deadlines/Resend do not cover the
# residual native sends (dormant types only).
# Runtime reconcile validates public SMTP metadata before selecting this identity.
# Provisioning converges the selected boot provider even without a running BFF.
#
# ensure_smtp_provider <description> <host:port> <senderAddr> <senderName> <user> <pw> <tls-bool>
#   echoes the provider id on stdout.
ensure_smtp_provider() {
  local desc="$1" host="$2" addr="$3" name="$4" user="$5" pw="$6" tls="$7" payload id
  # Bash locals are visible to called helpers. Do not persist or print a server
  # error body that could echo the SMTP password, including /tmp/.idperr.
  local SMTP_REDACT_ERRORS=true
  local SMTP_DEADLINE=$((SECONDS + 120))
  payload="$(jq -nc --arg d "$desc" --arg h "$host" --arg a "$addr" \
    --arg n "$name" --arg u "$user" --arg p "$pw" --argjson tls "$tls" \
    '{description:$d, senderAddress:$a, senderName:$n, tls:$tls, host:$h, user:$u, password:$p}')" || return 1
  # Search must succeed and the stable identity must be unique before any write.
  local matches='[]' page offset=0 count total created=false
  while (( SECONDS < SMTP_DEADLINE )); do
    page="$(api POST /admin/v1/smtp/_search "{\"query\":{\"offset\":\"$offset\",\"limit\":100,\"asc\":true}}")" || return 1
    jq -e '(has("code") | not) and (if has("result") then (.result | type == "array") else (.details.totalResult == "0" or .details.totalResult == 0 or (.details.viewTimestamp | type == "string")) end)' <<< "$page" >/dev/null || return 1
    matches="$(jq -nc --argjson previous "$matches" --argjson page "$page" --arg d "$desc" '$previous + [($page.result // [])[] | select(.description == $d)]')" || return 1
    count="$(jq '(.result // []) | length' <<< "$page")"
    total="$(jq -r '.details.totalResult // empty' <<< "$page")"
    offset=$((offset + count))
    if [[ -n "$total" ]]; then
      [[ "$total" =~ ^[0-9]+$ ]] || return 1
      (( offset >= total )) && break
      (( count > 0 )) || return 1
    else
      (( count < 100 )) && break
    fi
  done
  (( SECONDS < SMTP_DEADLINE )) || return 1
  if [[ "$(jq 'length' <<< "$matches")" -gt 1 ]]; then
    echo "ERROR: Duplicate SMTP provider identity; refusing to provision" >&2
    return 1
  fi
  id="$(jq -r '.[0].id // empty' <<< "$matches")"
  if [[ "$(jq 'length' <<< "$matches")" -gt 0 && -z "$id" ]]; then
    echo "ERROR: SMTP provider identity has no id; refusing to provision" >&2
    return 1
  fi
  if [[ -n "$id" && "$id" != "null" ]]; then
    # This function runs inside $(...). Bash does NOT inherit errexit there:
    # without an explicit return, a failed PUT is hidden by the final printf.
    # Real provider identities are immutable: never rewrite retained mail.ru or
    # an existing Postbox profile. Intercept keeps its established update behavior.
    if [[ "$desc" == "dev-stand mailpit" ]]; then
      api_idempotent PUT "/admin/v1/smtp/${id}" "$payload" >/dev/null || return 1
    fi
  else
    id="$(api POST /admin/v1/smtp "$payload" | jq -er '.id | select(type == "string" and length > 0)')" || return 1
    created=true
  fi
  # A successful HTTP response alone is not convergence. Compare every public
  # SMTP field with the requested profile; never print credentials or raw JSON.
  local actual
  while (( SECONDS < SMTP_DEADLINE )); do
    actual="$(api GET "/admin/v1/smtp/${id}")" || actual='{}'
    if jq -e --arg id "$id" --argjson expected "$payload" --argjson created "$created" '
    .smtpConfig | .id == $id and .description == $expected.description
    and .host == $expected.host and (.tls // false) == $expected.tls
    and .senderAddress == $expected.senderAddress
    and (.senderName // "") == $expected.senderName
    and (.user // "") == $expected.user
    and (if $created then (.state == "SMTP_CONFIG_INACTIVE" or .state == 3 or .state == "3") else true end)
    ' <<< "$actual" >/dev/null 2>&1; then
      echo "ensured SMTP provider ${id} (${desc}); public metadata read back" >&2
      printf '%s' "$id"
      return 0
    fi
    sleep 1
  done
  echo "ERROR: SMTP provider readback does not match requested profile; refusing convergence" >&2
  return 1
}

# Mailpit (intercept) — always ensured.
SMTP_MAILPIT_ID="$(ensure_smtp_provider \
  "dev-stand mailpit" \
  "${IDP_SMTP_HOST:-mailpit:1025}" \
  "${IDP_SMTP_SENDER_ADDRESS:-no-reply@ds.test}" \
  "${IDP_SMTP_SENDER_NAME:-DS Platform Dev}" \
  "" "" false)"

# Only a validated explicit selection provisions the stable real identity.
SMTP_REAL_ID=""
if [[ -n "$SMTP_REAL_HOST_PORT" ]]; then
  SMTP_REAL_DESCRIPTION="real transactional sender"
  [[ "$IDP_SMTP_REAL_PROVIDER" == "postbox" ]] && SMTP_REAL_DESCRIPTION="real transactional sender:postbox"
  SMTP_REAL_ID="$(ensure_smtp_provider \
    "$SMTP_REAL_DESCRIPTION" \
    "$SMTP_REAL_HOST_PORT" \
    "${IDP_SMTP_REAL_SENDER_ADDRESS}" \
    "${IDP_SMTP_REAL_SENDER_NAME:-DS Platform}" \
    "${IDP_SMTP_REAL_USER}" \
    "${IDP_SMTP_REAL_PASSWORD}" \
    true)"
else
  echo "No explicit real SMTP provider selected; intercept only. A runtime real selection will fail." >&2
fi

# Activate the boot-time default (EMAIL_DELIVERY_MODE) so a stand has a working
# active SMTP provider even before the api reconcile runs. FAIL-CLOSED (#902):
# `real` with no real provider id is a hard abort — never fall back to Mailpit
# (that fallback silently deactivated the real mail.ru relay on prod,
# 2026-07-14). The pre-flight already rejects real-mode-without-creds, so an
# empty id here means the ensure step itself failed.
SMTP_DEADLINE=$((SECONDS + 120))
SMTP_REDACT_ERRORS=true
if [[ "$EMAIL_DELIVERY_MODE" == "real" ]]; then
  if [[ -z "$SMTP_REAL_ID" || "$SMTP_REAL_ID" == "null" ]]; then
    echo "ERROR: EMAIL_DELIVERY_MODE=real but the real SMTP provider has no id —" >&2
    echo "       refusing to activate a fallback provider (fail-closed, #902)." >&2
    exit 5
  fi
  api_activate POST "/admin/v1/smtp/${SMTP_REAL_ID}/_activate" '{}' >/dev/null
  echo "activated SMTP provider ${SMTP_REAL_ID} (real transactional sender) [boot default]" >&2
else
  api_activate POST "/admin/v1/smtp/${SMTP_MAILPIT_ID}/_activate" '{}' >/dev/null
  echo "activated SMTP provider ${SMTP_MAILPIT_ID} (dev-stand mailpit) [boot default]" >&2
fi

# Activation may also return an apparently idempotent response while a different
# provider is active. Validate the selected identity before allowing app startup.
SMTP_EXPECTED_ACTIVE="$SMTP_MAILPIT_ID"
[[ "$EMAIL_DELIVERY_MODE" == "real" ]] && SMTP_EXPECTED_ACTIVE="$SMTP_REAL_ID"
SMTP_ACTIVE_OK=false
while (( SECONDS < SMTP_DEADLINE )); do
  SMTP_ACTIVE="$(api GET /admin/v1/smtp)" || SMTP_ACTIVE='{}'
  if jq -e --arg id "$SMTP_EXPECTED_ACTIVE" '.smtpConfig.id == $id and (.smtpConfig.state == "SMTP_CONFIG_ACTIVE" or .smtpConfig.state == 2 or .smtpConfig.state == "2")' <<< "$SMTP_ACTIVE" >/dev/null 2>&1; then
    SMTP_ACTIVE_OK=true
    break
  fi
  sleep 1
done
unset SMTP_DEADLINE SMTP_REDACT_ERRORS
if [[ "$SMTP_ACTIVE_OK" != true ]]; then
  echo "ERROR: SMTP active-provider readback failed; refusing convergence" >&2
  exit 5
fi

# ── 7. ensure BOTH HTTP SMS providers → sms-sink (intercept) + sms-aero (real) ─
# SMS-OTP login (EARS-7) and phone verification (EARS-13) deliver their codes via
# Zitadel's SMS notifier — and Zitadel ships with NO SMS provider, so the
# `otpSms` session challenge / `phone/resend` accept (200) yet nothing is
# delivered until a generic HTTP SMS provider is configured + activated (the live
# SMS-OTP round-trip #170, zitadel-otp-login.e2e-spec EARS-7 + the portal sms-OTP
# browser journey depend on it).
#
# #185 (runtime delivery toggle): both SMS providers are HTTP providers with
# STATIC in-network endpoints, so this step ensures BOTH EXIST (no creds gate —
# unlike SMTP, neither endpoint needs a secret here; the sms-aero-adapter holds
# the SMS-Aero creds and does the egress), each stamped with a STABLE description:
#   "dev-stand sms-sink"      → `http://sms-sink:8090/` — the dev SMS catch-all
#                               (the SMS analogue of Mailpit, compose.core.yml).
#                               The sink stores each webhook body so the live e2e
#                               reads the delivered code back by recipient phone
#                               (no `returnCode` leak, no test backdoor — AGENTS.md §6).
#   "real sms-aero-adapter"   → `http://sms-aero-adapter:8091/` — the adapter that
#                               forwards to SMS-Aero (smsaero.ru Gate API v2), the
#                               PRODUCTION sender. Real SMS COSTS MONEY — opt-in.
# Activation is left to runtime: the api's delivery reconcile reads the Unleash
# `sms-delivery-real` flag and `_activate`s the matching provider by description.
# At boot we activate the one selected by SMS_DELIVERY_MODE (the bootstrap default).
#
# ensure_sms_provider <description> <endpoint> — echoes the provider id.
ensure_sms_provider() {
  local desc="$1" endpoint="$2" payload id
  payload="$(jq -nc --arg e "$endpoint" --arg d "$desc" '{endpoint:$e, description:$d}')"
  # The id lives on the provider root; the description may sit on the root or
  # nested under `.http` (Zitadel returns the HTTP provider object there). Match
  # on either, then read the sibling root `.id` (the #185 description contract).
  id="$(api POST /admin/v1/sms/_search '{}' \
    | jq -r --arg d "$desc" '.result[]? | select((.http.description // .description)==$d) | .id' \
    | head -n1 || true)"
  if [[ -n "$id" && "$id" != "null" ]]; then
    # Update verb is `PUT /admin/v1/sms/http/{id}` (id AFTER `http`); the
    # `/admin/v1/sms/{id}/http` spelling 404s on Zitadel v4 (proven live, #185).
    api_idempotent PUT "/admin/v1/sms/http/${id}" "$payload" >/dev/null
    echo "ensured HTTP SMS provider ${id} (${desc})" >&2
  else
    id="$(api POST /admin/v1/sms/http "$payload" | jq -r '.id // .details.id // empty')"
    echo "created HTTP SMS provider ${id} (${desc})" >&2
  fi
  printf '%s' "$id"
}

SMS_SINK_ID="$(ensure_sms_provider "dev-stand sms-sink" \
  "${IDP_SMS_SINK_ENDPOINT:-http://sms-sink:8090/}")"
SMS_AERO_ID="$(ensure_sms_provider "real sms-aero-adapter" \
  "${IDP_SMS_AERO_ENDPOINT:-http://sms-aero-adapter:8091/}")"

# Activate the boot-time default (SMS_DELIVERY_MODE) so a stand has a working
# active SMS provider even before the api reconcile runs. FAIL-CLOSED (#902):
# `real` with no sms-aero provider id is a hard abort — never fall back to the
# sink (the SMS analogue of the 2026-07-14 email incident).
if [[ "$SMS_DELIVERY_MODE" == "real" ]]; then
  if [[ -z "$SMS_AERO_ID" || "$SMS_AERO_ID" == "null" ]]; then
    echo "ERROR: SMS_DELIVERY_MODE=real but the sms-aero provider has no id —" >&2
    echo "       refusing to activate the sink as a fallback (fail-closed, #902)." >&2
    exit 5
  fi
  api_activate POST "/admin/v1/sms/${SMS_AERO_ID}/_activate" '{}' >/dev/null
  echo "activated HTTP SMS provider ${SMS_AERO_ID} (real sms-aero-adapter) [boot default]" >&2
elif [[ -n "$SMS_SINK_ID" && "$SMS_SINK_ID" != "null" ]]; then
  api_activate POST "/admin/v1/sms/${SMS_SINK_ID}/_activate" '{}' >/dev/null
  echo "activated HTTP SMS provider ${SMS_SINK_ID} (dev-stand sms-sink) [boot default]" >&2
else
  echo "WARN: no HTTP SMS provider id to activate; SMS-OTP (EARS-7) will not deliver." >&2
fi

# ── 8. ensure notification language → ru (default + allowed-language lock, #177) ─
# Zitadel renders every notification (registration InitCode, email-verify,
# password-reset, and the email/SMS OTP texts) from its message-text templates,
# choosing the language by this precedence: the user's `preferredLanguage` →
# the triggering request's `Accept-Language` → the INSTANCE DEFAULT. The portal
# forms were already localized in #181, but these IdP-rendered bodies are out of
# next-intl's reach and arrived in English/other languages live — this step fixes
# that Zitadel-side, reproducibly.
#
# Zitadel ships built-in Russian translations for these message types (verified
# live: init/verifyemail/passwordreset/verifyphone/verifyemailotp all return
# grammatical `ru` copy with the right {{.Code}}/{{.OTP}} placeholders), so this
# step only makes Zitadel SELECT Russian. The bundled copy itself is then
# reworked per-type where it is inadequate for a user-facing channel:
# `verifysmsotp` (#226, step 8.bis — jargon/domain/expiry leaks), `verifyemailotp`
# + the neutral greetings of the dormant types (#878, step 8.quinquies — the
# computed «<local-part> guest» display name leaked into {{.DisplayName}}
# greetings). (Converge mechanism for all of them:
# PUT /admin/v1/text/message/{type}/ru —
# init|verifyphone|verifyemailotp|verifysmsotp|password_change.)
#
# `verifyemail` carries NO live override, and `passwordreset` no EMAIL
# override (#910/#1045, EARS-29): those mails ride the `returnCode` oneof —
# Zitadel generates and verifies the code but sends NOTHING; the BFF mailer
# composes and dispatches the branded, Russian, code-only, link-free artifacts
# (apps/api/src/mailer/code-emails.ts is the copy SSOT). The former overrides
# (steps 8.ter/#869 and 8.sexies/#880) are retired with that switch. The
# `passwordreset` SMS `text` (003 EARS-53, below) is the one exception: the
# reset by a confirmed phone is texted by Zitadel itself.
#
# TWO levers, because the instance default alone is NOT sufficient (proven live):
#   (a) Default language → ru. The documented fallback. Necessary, but registrants
#       created by the BFF carry no `preferredLanguage`, and the default is only a
#       LAST resort — when a request carries any other resolvable language the
#       default loses, and on this stand the pure-default path resolved to random
#       languages (Polish/Turkish/Hungarian across identical requests), NOT ru.
#   (b) Allowed-languages restriction → [ru]. The DETERMINISTIC lever. Zitadel
#       renders notification (and login-UI) texts ONLY in allowed languages, so
#       restricting the instance to `ru` collapses every non-ru negotiation onto
#       Russian. Verified live: three pure-default-path registrations all rendered
#       Russian once `allowedLanguages=[ru]`. This is the product reality for a
#       Russian-only audience — and it keeps the fix entirely Zitadel-side (no BFF
#       per-user `preferredLanguage` plumbing required). A restricted instance also
#       means the default MUST be in the allowed set, which is why (a) precedes (b):
#       setting the default to `ru` first guarantees `ru` is a valid default before
#       (b) locks the allowed set to `[ru]`.
#       NOTE ON ORDERING: (a)'s `PUT default/ru` only succeeds when the instance's
#       CURRENT allowed set already includes `ru`. That holds for a fresh/unrestricted
#       instance, and for one already including `ru` in its allowed set (which this
#       script guarantees on every prior run, since (b) locks to `[ru]`). It does NOT
#       hold for an instance pre-restricted out-of-band to a `ru`-less set (e.g.
#       `[en]`): there (a) is rejected and the run fails. provision.sh never creates
#       that state itself — the ordering converges from a fresh/unrestricted instance
#       or one that already allows `ru`, not from any state.
#
# A change here either takes effect or fails the run: with the languages left
# unlocked, users get built-in texts in other languages (003 EARS-53).
#   - A refused (a) is FATAL.
#   - Right after (a), Zitadel can still check (b) against the old default and
#     refuse it with COMMAND-L0m2u. (b) is retried on exactly that refusal, once a
#     second. The match is on the id, because Zitadel localizes the message, and
#     not on gRPC code 9 (api_idempotent), which would take the refusal for a
#     converged state. Any other error is FATAL at once.
#   - The accepted lock is then re-read until the read model serves exactly
#     `[ru]`. Retries and re-reads share one 30 s bound; running out is FATAL.
#
# Override the locale via IDP_NOTIFICATION_LANGUAGE. Lever (b) is ON by default
# (unset → locked to [ru]); a truthy IDP_RESTRICT_LANGUAGES (1/true/yes/on, case-
# insensitive) keeps it on, any other value (e.g. 0/false) skips lever (b) for a
# multi-locale instance and relies on the default + the BFF stamping
# `preferredLanguage` instead.
#
# Idempotency: re-setting the SAME default / restriction returns a precondition
# 400 ("Instance not changed" INST-DS3rq) which — once the default IS ru — Zitadel
# LOCALIZES to Russian, defeating any English-literal "No changes" grep. We
# therefore read-before-write (the step-2/5 precedent): GET current state and PUT
# only on a real delta. A second run finds ru already set/allowed and no-ops.
NOTIF_LANG="${IDP_NOTIFICATION_LANGUAGE:-ru}"
# Lock allowed languages to [ru] by default (unset → enabled). Accept common truthy
# spellings (1/true/yes/on, case-insensitive) as "enable the lock"; any other value
# is an explicit opt-out. The default stays enabled.
RESTRICT_LANGS="${IDP_RESTRICT_LANGUAGES:-1}"
case "$(printf '%s' "$RESTRICT_LANGS" | tr '[:upper:]' '[:lower:]')" in
  1|true|yes|on) RESTRICT_LANGS=1 ;;
  *)             RESTRICT_LANGS=0 ;;
esac
SUPPORTED_LANGS="$(api GET /admin/v1/languages | jq -r '.languages[]?' 2>/dev/null)"
if ! grep -qx "$NOTIF_LANG" <<< "$SUPPORTED_LANGS"; then
  echo "WARN: '${NOTIF_LANG}' is not a Zitadel-supported language; skipping notification-" >&2
  echo "      language convergence. Notifications stay in the current language." >&2
else
  # (a) default language
  CURRENT_DEFAULT_LANG="$(api GET /admin/v1/languages/default | jq -r '.language // empty')"
  if [[ "$CURRENT_DEFAULT_LANG" == "$NOTIF_LANG" ]]; then
    echo "instance default language already ${NOTIF_LANG}" >&2
  else
    api PUT "/admin/v1/languages/default/${NOTIF_LANG}" '{}' >/dev/null || {
      echo "FATAL: Zitadel refused to change the instance default language ${CURRENT_DEFAULT_LANG:-<unset>} -> ${NOTIF_LANG} (see the API error above)" >&2
      exit 1
    }
    echo "set instance default language ${CURRENT_DEFAULT_LANG:-<unset>} -> ${NOTIF_LANG}" >&2
  fi
  # (b) allowed-languages restriction (the deterministic lock)
  if [[ "$RESTRICT_LANGS" == "1" ]]; then
    CURRENT_ALLOWED="$(api GET /admin/v1/restrictions | jq -rc '.allowedLanguages // [] | sort')"
    TARGET_ALLOWED="$(jq -nc --arg l "$NOTIF_LANG" '[$l]')"
    if [[ "$CURRENT_ALLOWED" == "$TARGET_ALLOWED" ]]; then
      echo "allowed languages already locked to [${NOTIF_LANG}]" >&2
    else
      LOCK_BODY="$(jq -nc --arg l "$NOTIF_LANG" '{allowedLanguages:{list:[$l]}}')"
      LOCK_STARTED=$SECONDS
      LOCK_DEADLINE=$((LOCK_STARTED + 30))
      until LOCK_ERROR="$(api PUT /admin/v1/restrictions "$LOCK_BODY" 2>&1 >/dev/null)"; do
        if [[ "$LOCK_ERROR" != *COMMAND-L0m2u* ]]; then
          echo "FATAL: locking the allowed languages to [${NOTIF_LANG}] failed: ${LOCK_ERROR}" >&2
          exit 1
        fi
        if (( SECONDS >= LOCK_DEADLINE )); then
          echo "FATAL: Zitadel still refuses to lock the allowed languages to [${NOTIF_LANG}] after 30s — the new default language has not taken effect (COMMAND-L0m2u)" >&2
          exit 1
        fi
        sleep 1
      done
      while :; do
        CURRENT_ALLOWED="$(api GET /admin/v1/restrictions | jq -rc '.allowedLanguages // [] | sort')" || {
          echo "FATAL: could not read the allowed languages back after locking them to [${NOTIF_LANG}]" >&2
          exit 1
        }
        [[ "$CURRENT_ALLOWED" == "$TARGET_ALLOWED" ]] && break
        if (( SECONDS >= LOCK_DEADLINE )); then
          echo "FATAL: allowed languages read back as ${CURRENT_ALLOWED:-<empty>} instead of ${TARGET_ALLOWED} 30s after the lock step started" >&2
          exit 1
        fi
        sleep 1
      done
      if (( SECONDS > LOCK_STARTED )); then
        echo "waited $((SECONDS - LOCK_STARTED))s for the allowed-languages lock to take effect" >&2
      fi
      echo "locked allowed languages -> [${NOTIF_LANG}] (notifications deterministic, read-back ok)" >&2
    fi
  else
    echo "IDP_RESTRICT_LANGUAGES=0 — leaving allowed languages unrestricted (default-only)" >&2
  fi
fi

# ── 8.bis. brand the SMS OTP message text (verifysmsotp ru+en) ───────────────
# Branded SMS OTP copy (#226): the bundled verifysmsotp default leaks OTP-jargon,
# the dev domain, the raw {{.Expiry}}, and a WebOTP autofill line. {{.OTP}} is the
# Zitadel code variable for this type (verified live). Placed AFTER step 8 so the
# language lock is already set. Idempotent: a same-text re-run returns a code-9
# "No changes" precondition, which api_idempotent absorbs.
#
# ONLY `text` is customizable for verifysmsotp: per Zitadel source
# `internal/notification/static/i18n/{ru,en}.yaml`, the i18n bundle defines just the
# `Text` field for VerifySMSOTP in EVERY language — the other fields are email-only.
# The message-text API persists ONLY `text` for this SMS type; a PUT of
# title/subject/etc. is silently dropped (GET returns them null). Keep {{.OTP}} —
# do NOT "fix" it to {{.Code}} (some docs cite {{.Code}}; it is wrong for this type).
#
# KNOWN BENIGN: each SMS OTP send logs 6 warnings
#   `VerifySMSOTP.<field> not found in language "ru"`
# for Title/PreHeader/Subject/Greeting/ButtonText/Footer (email-template label fields
# that don't exist for the SMS type). They are NOT ru-specific (en warns identically),
# NOT caused by this branding (the bundled default warns the same), and NOT removable
# via the message-text API (the SMS type persists only `text`). Upstream Zitadel bug
# https://github.com/zitadel/zitadel/issues/9636 — in v2.71.4 the missing translation
# BLOCKED the SMS send (login broken); closed/Done by downgrading it to a non-blocking
# warning. On our v4.15.0 the SMS sends fine; this is cosmetic log noise only.
# Optional log-cleanup tracked in #230.
RU_SMS_OTP_TEXT='Doctor.School: код для входа - {{.OTP}}, никому его не сообщайте'
EN_SMS_OTP_TEXT='Doctor.School: your sign-in code is {{.OTP}}, do not share it with anyone'
put_message_text verifysmsotp ru "branded SMS OTP text" text "$RU_SMS_OTP_TEXT"
put_message_text verifysmsotp en "branded SMS OTP text" text "$EN_SMS_OTP_TEXT"

# ── 8.quater. disable PUBLIC self-registration on the default login policy (#877) ─
# Product registration is HEADLESS: the api BFF creates users via the Management
# API (POST /v2/users/new, service-user PAT) and never touches the hosted
# register UI. Zitadel's default login policy nevertheless ships with
# `allowRegister: true`, which renders a public "register" affordance on the
# hosted login (<issuer>/ui/v2/login) — an account-creation door that bypasses
# the whole product funnel (bot protection, RU copy, doctor_guest role, audit).
# Converge `allowRegister -> false` on the DEFAULT (instance) login policy.
# `allowRegister` gates ONLY the hosted register surface; Management-API user
# creation is unaffected, so BFF registration keeps working (confirmed live on
# the dev stand, #877). The prod smoke asserts the posture stays closed
# (tools/deploy/smoke-prod.mjs "register closed").
#
# READ-MODIFY-WRITE — never clobber: `PUT /admin/v1/policies/login` is a proto3
# full-message update, NOT a patch. An OMITTED boolean/duration is not
# "unchanged", it is false/zero — a partial body would silently reset every
# other flag (forceMfa off, check-lifetimes zeroed, …). So GET the effective
# policy first and echo every updatable field back verbatim, flipping ONLY
# allowRegister. (secondFactors/multiFactors/idps are not part of this update
# message — they ride their own add/remove endpoints and are untouched here.)
# Duration fields are copied only when present: Zitadel's protojson omits
# zero-valued fields, and an omitted duration in the PUT writes the same zero.
#
# Idempotency: read-before-write (the step-8 precedent) — allowRegister already
# false skips the PUT entirely; api_idempotent additionally absorbs the code-9
# "no changes" precondition if a concurrent converge raced this one.
#
# TAKES EFFECT AFTER A zitadel-login RESTART (verified live, #877): the login
# container caches login settings in-process, so the register form keeps
# rendering until the cache turns over. After the FIRST run that flips the
# policy, restart the login container (`pnpm dev:restart idp-login` on the dev
# stand; `sudo docker compose restart zitadel-login` on prod) before verifying.
LOGIN_POLICY="$(api GET /admin/v1/policies/login | jq '.policy')"
if [[ "$(jq -r '.allowRegister // false' <<< "$LOGIN_POLICY")" == "false" ]]; then
  echo "login policy: public self-registration already disabled" >&2
else
  LOGIN_POLICY_UPDATE="$(jq -c '
    {
      allowUsernamePassword: (.allowUsernamePassword // false),
      allowRegister: false,
      allowExternalIdp: (.allowExternalIdp // false),
      forceMfa: (.forceMfa // false),
      forceMfaLocalOnly: (.forceMfaLocalOnly // false),
      passwordlessType: (.passwordlessType // "PASSWORDLESS_TYPE_NOT_ALLOWED"),
      hidePasswordReset: (.hidePasswordReset // false),
      ignoreUnknownUsernames: (.ignoreUnknownUsernames // false),
      defaultRedirectUri: (.defaultRedirectUri // ""),
      allowDomainDiscovery: (.allowDomainDiscovery // false),
      disableLoginWithEmail: (.disableLoginWithEmail // false),
      disableLoginWithPhone: (.disableLoginWithPhone // false)
    }
    + ({
        passwordCheckLifetime,
        externalLoginCheckLifetime,
        mfaInitSkipLifetime,
        secondFactorCheckLifetime,
        multiFactorCheckLifetime
      } | with_entries(select(.value != null)))
  ' <<< "$LOGIN_POLICY")"
  api_idempotent PUT /admin/v1/policies/login "$LOGIN_POLICY_UPDATE" >/dev/null || {
    echo "FATAL: Zitadel refused to disable public self-registration in the login policy (see the API error above)" >&2
    exit 1
  }
  echo "login policy: disabled public self-registration (allowRegister -> false)" >&2
fi

# Registration-adjacent door sweep — one verdict line per flag that could open
# an account-creation path, from the CONVERGED policy (operator visibility;
# the #877 PR + infra/deploy/README.md carry the reference verdicts).
api GET /admin/v1/policies/login | jq -r '.policy |
  "login-policy sweep: allowRegister=\(.allowRegister // false) — hosted register door (closed by 8.quater)",
  "login-policy sweep: allowExternalIdp=\(.allowExternalIdp // false), idps configured=\((.idps // []) | length) — external-IdP login can auto-create users only via a linked IdP (0 linked = door closed)",
  "login-policy sweep: passwordlessType=\(.passwordlessType // "PASSWORDLESS_TYPE_NOT_ALLOWED") — passkeys authenticate EXISTING users; no signup path",
  "login-policy sweep: allowDomainDiscovery=\(.allowDomainDiscovery // false) — discovery routes to register only when allowRegister is true",
  "login-policy sweep: allowUsernamePassword=\(.allowUsernamePassword // false) — login method for existing users, not an account-creation door"
' >&2

# ── 8.quinquies. neutral greetings everywhere a user sees one (#878) ────────────
# The BFF creates registrants with a REQUIRED placeholder profile (givenName =
# email local-part, familyName = "guest"); without an explicit displayName
# Zitadel computes «<local-part> guest» and its bundled templates greet with
# {{.DisplayName}} — the placeholder leaked user-facing («Привет, a guest!»).
# Two-sided fix: the BFF now sends displayName = the registration email (#878,
# apps/api zitadel.idp.ts), AND every user-facing greeting drops the name
# variable — the neutral «Здравствуйте!» technique proven live on #869.
# `verifyemail` is NOT touched here: it is BFF-sent (returnCode, #910/#1045)
# and carries no live override at all; `passwordreset` gets only its SMS
# `text` (below), never a greeting or other mail field.
#
# (a) verifyemailotp — the native email-OTP login template. Never rendered: the
# EARS-6 login code rides returnCode + the BFF mailer (#2145); the override is
# kept so a stray native send would still be branded and code-only. Fully branded,
# code-only, matching the #869 copy style: neutral greeting, enlarged
# letter-spaced one-token {{.OTP}} (the code variable for OTP types — NOT
# {{.Code}}), explicit expiry (the instance's OTP_EMAIL secret-generator
# lifetime is 300s — admin API `secretgenerators`, verified live), and an
# "if you didn't request this" line. The subject leads with the code
# (inbox-preview UX, #869 precedent). The e2e specs select this mail by the
# STABLE subject tail — `NOTIFICATION_SUBJECTS.verifyEmailOtp` in
# apps/{api,portal} e2e support matches by substring — so a copy change here
# must keep that tail (or update both constants in the same PR; #878 did).
# The bundled CTA button cannot be suppressed (an empty buttonText falls
# through to the bundled default label — proven live on v4.15.0, #869), so
# its label is demoted to a subordinate navigation aid; the code the user
# TYPES on the portal /login screen is the primary path.
RU_LOGIN_OTP_SUBJECT='{{.OTP}} — код для входа в Doctor.School'
RU_LOGIN_OTP_TITLE='Вход в Doctor.School'
RU_LOGIN_OTP_PREHEADER='Введите код на странице входа Doctor.School'
RU_LOGIN_OTP_GREETING='Здравствуйте!'
RU_LOGIN_OTP_TEXT='Ваш код для входа в Doctor.School:<br><br><span style="font-size:28px;letter-spacing:3px"><strong>{{.OTP}}</strong></span><br><br>Введите его на странице входа, с которой вы запрашивали код. Код действует 5 минут.<br><br>Если вы не запрашивали вход — проигнорируйте это письмо.'
RU_LOGIN_OTP_BUTTON='Открыть страницу входа'
EN_LOGIN_OTP_SUBJECT='{{.OTP}} — Doctor.School sign-in code'
EN_LOGIN_OTP_TITLE='Sign in to Doctor.School'
EN_LOGIN_OTP_PREHEADER='Enter the code on the Doctor.School sign-in page'
EN_LOGIN_OTP_GREETING='Hello!'
EN_LOGIN_OTP_TEXT='Your Doctor.School sign-in code:<br><br><span style="font-size:28px;letter-spacing:3px"><strong>{{.OTP}}</strong></span><br><br>Enter it on the sign-in page you requested the code from. The code is valid for 5 minutes.<br><br>If you did not request a sign-in, please ignore this email.'
EN_LOGIN_OTP_BUTTON='Open the sign-in page'
put_message_text verifyemailotp ru "code-only branded login-OTP email" \
  subject "$RU_LOGIN_OTP_SUBJECT" title "$RU_LOGIN_OTP_TITLE" \
  preHeader "$RU_LOGIN_OTP_PREHEADER" greeting "$RU_LOGIN_OTP_GREETING" \
  text "$RU_LOGIN_OTP_TEXT" buttonText "$RU_LOGIN_OTP_BUTTON"
put_message_text verifyemailotp en "code-only branded login-OTP email" \
  subject "$EN_LOGIN_OTP_SUBJECT" title "$EN_LOGIN_OTP_TITLE" \
  preHeader "$EN_LOGIN_OTP_PREHEADER" greeting "$EN_LOGIN_OTP_GREETING" \
  text "$EN_LOGIN_OTP_TEXT" buttonText "$EN_LOGIN_OTP_BUTTON"

# (b) the dormant `init` type — MINIMAL override: only the greeting is
# neutralized (the bundled ru/en bodies carry no {{.DisplayName}} — verified
# live via GET /admin/v1/text/default/message/{type}/{lang} on v4.15.0);
# everything else keeps the bundled default. A PUT with only `greeting` leaves
# the unset fields falling through to the bundled defaults (the #869-proven
# empty-field semantics). (`password_change` is NOT in this loop — its whole
# notice is suppressed at the notification-policy level in (c) below.)
#
# `verifyphone` is live since 003 EARS-47 (#2449): the `/account` phone
# confirmation SMS. Branded like `verifysmsotp` (step 8.bis): the code only
# (`{{.Code}}`, this type's variable — 003-design → Provisioning), no link,
# no button, no lifetime (Zitadel passes no expiry to this type). The text
# carries the greeting-free SMS body, so the greeting override is not needed.
RU_VERIFY_PHONE_TEXT='Doctor.School: код подтверждения номера - {{.Code}}, никому его не сообщайте'
EN_VERIFY_PHONE_TEXT='Doctor.School: your phone confirmation code is {{.Code}}, do not share it with anyone'
put_message_text verifyphone ru "branded phone confirmation text" text "$RU_VERIFY_PHONE_TEXT"
put_message_text verifyphone en "branded phone confirmation text" text "$EN_VERIFY_PHONE_TEXT"
# `passwordreset` SMS text — 003 EARS-53 (#2449): a reset requested with a
# confirmed phone is sent by Zitadel's notifier (`sendLink` with
# NOTIFICATION_TYPE_SMS) and the SMS carries this type's `text`. Branded like
# `verifyphone`: the code only (`{{.Code}}`), no link, no button, no lifetime
# (Zitadel passes no expiry to this type). Only `text` is set: the reset MAIL
# never renders this type (it rides `returnCode` + the BFF mailer), so the
# override touches no email; a future switch back to Zitadel-sent reset mail
# must revisit it (003-design → Provisioning).
RU_PASSWORD_RESET_SMS_TEXT='Doctor.School: код для сброса пароля - {{.Code}}, никому его не сообщайте'
EN_PASSWORD_RESET_SMS_TEXT='Doctor.School: your password reset code is {{.Code}}, do not share it with anyone'
put_message_text passwordreset ru "branded reset SMS text" text "$RU_PASSWORD_RESET_SMS_TEXT"
put_message_text passwordreset en "branded reset SMS text" text "$EN_PASSWORD_RESET_SMS_TEXT"
for _mt in init; do
  put_message_text "$_mt" ru "neutral greeting" greeting 'Здравствуйте!'
  put_message_text "$_mt" en "neutral greeting" greeting 'Hello!'
done

# (c) password-change notice — SUPPRESS at the notification-policy level, not via
# message text. Zitadel's bundled `password_change` NOTICE email (sent after
# every completed reset/change) renders a CTA button whose href is the hosted
# console: {{.URL}} -> <issuer>/ui/console?login_hint=<email>. That URL is NOT a
# message-text field, and the button itself cannot be dropped (an empty
# buttonText falls through to the bundled default label — proven live on
# v4.15.0, #869), so the no-IdP-link invariant (003 §8.1) is UNREACHABLE through
# the message-text override alone (#896). The notice is redundant besides: the
# user-facing password-reset confirmation is owned by the BFF mailer channel
# (#894), never the IdP surface. So disable the IdP notice entirely via the
# notification policy's `passwordChange` flag (the policy's only field).
# READ-BEFORE-WRITE for idempotency (the step-8/login-policy precedent): already
# false skips the PUT; api_idempotent absorbs a raced code-9 "no changes".
NOTIFICATION_POLICY="$(api GET /admin/v1/policies/notification | jq '.policy')"
if [[ "$(jq -r '.passwordChange // false' <<< "$NOTIFICATION_POLICY")" == "false" ]]; then
  echo "notification policy: password-change notice already disabled" >&2
else
  api_idempotent PUT /admin/v1/policies/notification '{"passwordChange":false}' >/dev/null || {
    echo "FATAL: Zitadel refused to disable the password-change notice in the notification policy (see the API error above)" >&2
    exit 1
  }
  echo "notification policy: disabled password-change notice (passwordChange -> false)" >&2
fi

# ── 8.sexies. creation-password policy → length-only (003 EARS-36, #1331) ────
# Spec: apps/docs/content/specs/features/003-user-authentication/003-requirements-en.md
# (EARS-36) + 003-design.md §15.2. The IdP instance password-complexity policy is
# the CREDENTIAL AUTHORITY for what a new password must look like; `@ds/schemas`
# (PASSWORD_MIN_LENGTH) only mirrors it. Until now the policy was an INHERITED
# PROVIDER DEFAULT (min 8 + upper + lower + digit + symbol) that provisioning never
# touched — so it was neither versioned nor safe from a silent drift back on an
# instance rebuild. This step makes provisioning its managed owner.
#
# The product decision (2026-08-20) drops every character class and keeps length:
# NIST SP 800-63B recommends AGAINST composition rules (they buy little entropy and
# raise abandonment — design §15.1). Ordering matters: the IdP converges FIRST,
# because a relaxed schema in front of a still-strict instance does not fail loudly
# — it surfaces as the generic enumeration-safe 422 residual (design §15.3/§9).
#
# Nothing here touches EXISTING credentials: Zitadel applies the complexity policy
# at password CREATION/CHANGE only, so no stored password is invalidated, rotated,
# or re-validated (EARS-36) — the login guard stays permissive in the same spirit.
#
# READ-BEFORE-WRITE for idempotency (the step-8/login-policy precedent): a policy
# already at the target values skips the PUT entirely, so a re-run leaves the policy
# unchanged; api_idempotent absorbs a raced code-9 "no changes".
PASSWORD_POLICY_MIN_LENGTH=8
COMPLEXITY_POLICY="$(api GET /admin/v1/policies/password/complexity | jq '.policy')"
if [[ "$(jq -r --argjson min "$PASSWORD_POLICY_MIN_LENGTH" '
      (((.minLength // "0") | tonumber) == $min)
      and ((.hasUppercase // false) == false)
      and ((.hasLowercase // false) == false)
      and ((.hasNumber // false) == false)
      and ((.hasSymbol // false) == false)
    ' <<< "$COMPLEXITY_POLICY")" == "true" ]]; then
  echo "password complexity policy: already length-only (minLength=${PASSWORD_POLICY_MIN_LENGTH}, no character classes)" >&2
else
  COMPLEXITY_POLICY_UPDATE="$(jq -nc --argjson min "$PASSWORD_POLICY_MIN_LENGTH" '
    {
      minLength: ($min | tostring),
      hasUppercase: false,
      hasLowercase: false,
      hasNumber: false,
      hasSymbol: false
    }
  ')"
  api_idempotent PUT /admin/v1/policies/password/complexity "$COMPLEXITY_POLICY_UPDATE" >/dev/null || {
    echo "FATAL: Zitadel refused to change the password complexity policy to length-only (minLength=${PASSWORD_POLICY_MIN_LENGTH}) (see the API error above)" >&2
    exit 1
  }
  echo "password complexity policy: converged to length-only (minLength=${PASSWORD_POLICY_MIN_LENGTH}; hasUppercase/hasLowercase/hasNumber/hasSymbol -> false)" >&2
fi

# Verdict line from the CONVERGED policy — operator visibility that the mirrored
# `@ds/schemas` PASSWORD_MIN_LENGTH constant and the live instance agree.
api GET /admin/v1/policies/password/complexity | jq -r '.policy |
  "password-policy sweep: minLength=\(.minLength // "0") hasUppercase=\(.hasUppercase // false) hasLowercase=\(.hasLowercase // false) hasNumber=\(.hasNumber // false) hasSymbol=\(.hasSymbol // false) — length-only creation policy (003 EARS-36)"
' >&2

# ── 8.septies. emailed/SMS code format = six digits (#2636, epic #2552) ─────
# Owner decision (#2636): every code a user receives — verify-email, password
# reset, login OTP email, login OTP SMS — is exactly 6 digits (003 EARS-27/-28/
# -31/-41, 003-design → code format). Zitadel ships VERIFY_EMAIL_CODE and
# PASSWORD_RESET_CODE as 6 upper-alnum and the OTP pair as 8 digits; this step
# makes provisioning the managed owner of those four generators and of
# VERIFY_PHONE_CODE, the `/account` phone confirmation code (003 EARS-47/48,
# #2449). The deploy reads this list from the target commit.
#
# Only the character shape and length converge. Each lifetime is read and
# written back unchanged: the mail copy (step 8.quinquies) promises «Код
# действует 5 минут» against the live expiry, so a run must never move it.
# Admin API (v4 admin.proto): GET/PUT /admin/v1/secretgenerators/{generator_type};
# the PUT body carries length + expiry + the four include* flags.
#
# READ-BEFORE-WRITE for idempotency (the 8.sexies precedent): a generator already
# at the target shape skips the PUT; api_idempotent absorbs a raced code-9. A
# PUT that still fails is FATAL (an `cmd && echo` list would swallow it under
# `set -e`), and the step ends with a READ-BACK of every generator against the
# target shape AND the expiry read before the write: a write Zitadel accepted
# but did not apply exits non-zero here instead of shipping green.
#
# The read-back is FENCED on the write's sequence (#2752). Zitadel is CQRS: the
# PUT appends an event and answers with its instance `details.sequence`, while
# the GET serves an asynchronously updated projection whose row carries the
# sequence of the last event it applied — and the admin API offers no
# read-your-writes option for this read. A GET right after the PUT can still
# return the pre-write row (two CI runs read 8 digits ~60 ms after «ensured 6
# digits»; on the dev stand every such read had a sequence below the PUT's).
# So the shape is judged only on a row at or past the fence; a row behind it is
# not yet evidence and is re-read until a deadline, which fails as STALE —
# distinct from a converged row that has the wrong shape (did NOT converge).
# `tools/deploy/idp-policy.mjs` parses EMAILED_CODE_LENGTH from this file at the
# deployed SHA and re-reads the generators EMAILED_CODE_GENERATORS lists on the box.
EMAILED_CODE_LENGTH=6
EMAILED_CODE_GENERATORS=(SECRET_GENERATOR_TYPE_VERIFY_EMAIL_CODE SECRET_GENERATOR_TYPE_PASSWORD_RESET_CODE SECRET_GENERATOR_TYPE_OTP_EMAIL SECRET_GENERATOR_TYPE_OTP_SMS SECRET_GENERATOR_TYPE_VERIFY_PHONE_CODE)
# Each generator keeps its existing expiry (read below and written back unchanged):
# the lifetime is not this step's to set. The deploy read-back pins the emailed
# ones to the lifetimes apps/api/src/mailer/code-emails.ts states (#2814).
EMAILED_CODE_EXPIRIES=()
# Per generator: the instance sequence the read-back row must reach — the PUT's
# sequence, or the row's own when nothing was written.
EMAILED_CODE_FENCES=()
EMAILED_CODE_READBACK_BUDGET_S=60

# Prints the numeric `details.sequence` of the JSON on stdin; fails when absent.
emailed_code_sequence() {
  jq -er '.details.sequence | select(type == "string" or type == "number") | tostring | select(test("^[0-9]+$"))'
}

# Prints `true` when the generator JSON on stdin is at the target shape: length 6,
# digits only. Zitadel drops proto3 defaults from the body, so an absent
# include* flag reads as `false`.
emailed_code_generator_on_target() {
  jq -r --argjson len "$EMAILED_CODE_LENGTH" '
    ((.length // 0) == $len)
    and ((.includeDigits // false) == true)
    and ((.includeUpperLetters // false) == false)
    and ((.includeLowerLetters // false) == false)
    and ((.includeSymbols // false) == false)
  '
}

for CODE_GENERATOR in "${EMAILED_CODE_GENERATORS[@]}"; do
  CODE_GENERATOR_CURRENT="$(api GET "/admin/v1/secretgenerators/${CODE_GENERATOR}" | jq '.secretGenerator')"
  CODE_GENERATOR_EXPIRY="$(jq -r '.expiry // empty' <<< "$CODE_GENERATOR_CURRENT")"
  [[ -n "$CODE_GENERATOR_EXPIRY" ]] || {
    echo "FATAL: ${CODE_GENERATOR} read back without an expiry — refusing to write a generator whose lifetime is unknown" >&2
    exit 1
  }
  EMAILED_CODE_EXPIRIES+=("$CODE_GENERATOR_EXPIRY")
  CODE_GENERATOR_FENCE="$(emailed_code_sequence <<< "$CODE_GENERATOR_CURRENT")" || {
    echo "FATAL: ${CODE_GENERATOR} read back without a numeric details.sequence — the read-back cannot be fenced" >&2
    exit 1
  }
  if [[ "$(emailed_code_generator_on_target <<< "$CODE_GENERATOR_CURRENT")" == "true" ]]; then
    EMAILED_CODE_FENCES+=("$CODE_GENERATOR_FENCE")
    echo "${CODE_GENERATOR}: already ${EMAILED_CODE_LENGTH} digits (expiry ${CODE_GENERATOR_EXPIRY})" >&2
    continue
  fi
  if ! CODE_GENERATOR_WRITE="$(api_idempotent PUT "/admin/v1/secretgenerators/${CODE_GENERATOR}" \
    "$(jq -nc --argjson len "$EMAILED_CODE_LENGTH" --arg exp "$CODE_GENERATOR_EXPIRY" '
      {
        length: $len,
        expiry: $exp,
        includeLowerLetters: false,
        includeUpperLetters: false,
        includeDigits: true,
        includeSymbols: false
      }
    ')")"; then
    echo "FATAL: ${CODE_GENERATOR}: the PUT converging it to ${EMAILED_CODE_LENGTH} digits was rejected (see the API line above)" >&2
    exit 1
  fi
  # An empty body is api_idempotent's absorbed code-9 (a racing writer already
  # made the change): there is no write of ours to fence on, and the shape check
  # below judges the row as it stands.
  if [[ -n "$CODE_GENERATOR_WRITE" ]]; then
    CODE_GENERATOR_FENCE="$(emailed_code_sequence <<< "$CODE_GENERATOR_WRITE")" || {
      echo "FATAL: ${CODE_GENERATOR}: the PUT was accepted without a numeric details.sequence — the read-back cannot be fenced" >&2
      exit 1
    }
  fi
  EMAILED_CODE_FENCES+=("$CODE_GENERATOR_FENCE")
  echo "${CODE_GENERATOR}: ensured ${EMAILED_CODE_LENGTH} digits (expiry ${CODE_GENERATOR_EXPIRY} kept)" >&2
done

# Read-back: the instance, not the PUT exit code, is the evidence.
EMAILED_CODE_READBACK_DEADLINE=$((SECONDS + EMAILED_CODE_READBACK_BUDGET_S))
for i in "${!EMAILED_CODE_GENERATORS[@]}"; do
  CODE_GENERATOR="${EMAILED_CODE_GENERATORS[$i]}"
  CODE_GENERATOR_EXPIRY="${EMAILED_CODE_EXPIRIES[$i]}"
  CODE_GENERATOR_FENCE="${EMAILED_CODE_FENCES[$i]}"
  while :; do
    CODE_GENERATOR_LIVE="$(api GET "/admin/v1/secretgenerators/${CODE_GENERATOR}" | jq -c '.secretGenerator')"
    CODE_GENERATOR_LIVE_SEQUENCE="$(emailed_code_sequence <<< "$CODE_GENERATOR_LIVE")" || {
      echo "FATAL: ${CODE_GENERATOR} read back without a numeric details.sequence; live: ${CODE_GENERATOR_LIVE}" >&2
      exit 1
    }
    (( CODE_GENERATOR_LIVE_SEQUENCE >= CODE_GENERATOR_FENCE )) && break
    if (( SECONDS >= EMAILED_CODE_READBACK_DEADLINE )); then
      echo "FATAL: ${CODE_GENERATOR} read-back is STALE — the IdP read model still serves sequence ${CODE_GENERATOR_LIVE_SEQUENCE}, behind the write at ${CODE_GENERATOR_FENCE}, after ${EMAILED_CODE_READBACK_BUDGET_S}s (projection lag, not a shape mismatch); live: ${CODE_GENERATOR_LIVE}" >&2
      exit 1
    fi
    sleep 1
  done
  CODE_GENERATOR_LIVE_EXPIRY="$(jq -r '.expiry // empty' <<< "$CODE_GENERATOR_LIVE")"
  if [[ "$(emailed_code_generator_on_target <<< "$CODE_GENERATOR_LIVE")" != "true" \
        || "$CODE_GENERATOR_LIVE_EXPIRY" != "$CODE_GENERATOR_EXPIRY" ]]; then
    echo "FATAL: ${CODE_GENERATOR} read-back did NOT converge at sequence ${CODE_GENERATOR_LIVE_SEQUENCE} (write fence ${CODE_GENERATOR_FENCE}) — expected length ${EMAILED_CODE_LENGTH}, digits only, expiry ${CODE_GENERATOR_EXPIRY}; live: ${CODE_GENERATOR_LIVE}" >&2
    exit 1
  fi
  echo "${CODE_GENERATOR}: read-back ok (${EMAILED_CODE_LENGTH} digits, expiry ${CODE_GENERATOR_LIVE_EXPIRY})" >&2
done

# ── 8.octies. password lockout OFF — maxPasswordAttempts = 0 (003 EARS-15, #3539) ─
# A tripped Zitadel lockout appends `user.locked`, which deletes every session
# of the person and refuses their refresh: anyone who knows the address could
# sign them out everywhere with ten wrong guesses (OWASP WSTG weak lock out).
# Guessing is bounded by the EARS-13 windows and captcha (EARS-17) instead, so
# the instance lockout policy carries no password threshold. Unconditional on
# purpose: this script is the converge path of the dev stand, stage and prod.
#
# Admin API: GET/PUT /admin/v1/policies/lockout. The PUT is a proto3 full
# message, so the OTP threshold is written back as read (not this step's
# decision). proto3 JSON omits a zero uint, and a uint64 arrives as a string.
# READ-BEFORE-WRITE like 8.sexies; the read-back re-reads while the
# asynchronous read model still serves the pre-write row, then fails closed.
LOCKOUT_POLICY="$(api GET /admin/v1/policies/lockout | jq '.policy')"
lockout_password_attempts() { jq -r '(.maxPasswordAttempts // "0") | tonumber'; }
if [[ "$(lockout_password_attempts <<< "$LOCKOUT_POLICY")" == "0" ]]; then
  echo "lockout policy: already off (maxPasswordAttempts=0)" >&2
else
  LOCKOUT_POLICY_UPDATE="$(jq -c '{
      maxPasswordAttempts: 0,
      maxOtpAttempts: ((.maxOtpAttempts // "0") | tonumber)
    }' <<< "$LOCKOUT_POLICY")"
  api_idempotent PUT /admin/v1/policies/lockout "$LOCKOUT_POLICY_UPDATE" >/dev/null \
    && echo "lockout policy: converged to maxPasswordAttempts=0" >&2
fi
LOCKOUT_READBACK_DEADLINE=$((SECONDS + 30))
while :; do
  LOCKOUT_LIVE="$(api GET /admin/v1/policies/lockout | jq -c '.policy')"
  [[ "$(lockout_password_attempts <<< "$LOCKOUT_LIVE")" == "0" ]] && break
  if (( SECONDS >= LOCKOUT_READBACK_DEADLINE )); then
    echo "FATAL: lockout policy read-back still shows a password lockout after 30s — expected maxPasswordAttempts=0 (003 EARS-15); live: ${LOCKOUT_LIVE}" >&2
    exit 1
  fi
  sleep 1
done
echo "lockout policy: read-back ok (maxPasswordAttempts=0)" >&2

# ── 9. MFA capability on the default login policy (011 EARS-8) ───────────────
# Spec: apps/docs/content/specs/features/011-admin-session-2fa/011-requirements-en.md
# (EARS-8). TOTP for `platform_admin` is mandatory (ADR-0001 §4). Zitadel supplies
# the CAPABILITY here; the MANDATE is our backend's `role -> mfa_required` policy
# (EARS-3). That split is load-bearing: Zitadel login policies are
# ORGANISATION-scoped, not role-scoped, so the org-wide `forceMfa` switch would
# impose TOTP on every `doctor_guest`. `forceMfa` is therefore NEVER set here —
# step 8.quater's read-modify-write echoes it back as-is, and the EARS-8 e2e
# (apps/api/test/auth/idp-mfa-config.e2e-spec.ts) asserts it stays off.
#
# Two converged things, so a freshly provisioned stand is MFA-capable with no
# console step:
#   (a) OTP (TOTP) registered as an ALLOWED second factor on the login policy.
#       Zitadel ships OTP+U2F enabled by default, but "happens to be a vendor
#       default" is not provisioned configuration — a future instance default or
#       an operator's console edit would silently remove the capability the admin
#       tier depends on. This step converges it explicitly and additively (U2F and
#       anything else already registered are untouched).
#   (b) The three MFA lifetimes. The Zitadel defaults are 30 d skip / 18 h second-
#       factor check / 12 h multi-factor check — i.e. a satisfied factor check
#       SURVIVES across logins and an MFA-setup skip survives a month, both of
#       which EARS-8 forbids.
MFA_INIT_SKIP_LIFETIME="60s"        # a skip cannot carry into the next login
MFA_SECOND_FACTOR_CHECK_LIFETIME="300s"  # completes one flow, survives no gap
MFA_MULTI_FACTOR_CHECK_LIFETIME="300s"
# `mfaInitSkipLifetime` is deliberately NOT `0s`: in Zitadel's auth-request logic
# a ZERO skip-lifetime means "never prompt for MFA setup at all" (the skip is
# treated as permanently satisfied), which is the exact opposite of "enrollment
# cannot be skipped". A short non-zero value expires the skip almost immediately,
# so the prompt returns on the next login.
#
# (a) second factor — list-then-add. The list endpoint is a POST `_search`
# (a GET on the collection answers 405); the add is a plain POST. Idempotent by
# read-before-write, with api_create absorbing a raced code-6 "already exists".
SECOND_FACTORS="$(api POST /admin/v1/policies/login/second_factors/_search '{}' | jq -c '.result // []')"
if [[ "$(jq -r 'index("SECOND_FACTOR_TYPE_OTP") != null' <<< "$SECOND_FACTORS")" == "true" ]]; then
  echo "login policy: TOTP (SECOND_FACTOR_TYPE_OTP) already an allowed second factor" >&2
else
  api_create POST /admin/v1/policies/login/second_factors \
    '{"type":"SECOND_FACTOR_TYPE_OTP"}' >/dev/null || {
    echo "FATAL: Zitadel refused to register TOTP (SECOND_FACTOR_TYPE_OTP) as an allowed second factor (see the API error above)" >&2
    exit 1
  }
  echo "login policy: registered TOTP (SECOND_FACTOR_TYPE_OTP) as an allowed second factor" >&2
fi

# (b) lifetimes — READ-MODIFY-WRITE, same contract as step 8.quater: `PUT
# /admin/v1/policies/login` is a proto3 FULL-MESSAGE update, so every updatable
# field is echoed back verbatim and only the three MFA durations are replaced.
# Omitting a boolean would reset it (allowRegister would silently reopen, #877);
# omitting a duration would zero it. `secondFactors`/`multiFactors`/`idps` are not
# part of this update message — they ride their own endpoints, so (a) above is not
# undone by this PUT.
LOGIN_POLICY="$(api GET /admin/v1/policies/login | jq '.policy')"
if [[ "$(jq -r --arg s "$MFA_INIT_SKIP_LIFETIME" --arg sf "$MFA_SECOND_FACTOR_CHECK_LIFETIME" \
          --arg mf "$MFA_MULTI_FACTOR_CHECK_LIFETIME" \
          '(.mfaInitSkipLifetime == $s) and (.secondFactorCheckLifetime == $sf) and (.multiFactorCheckLifetime == $mf)' \
          <<< "$LOGIN_POLICY")" == "true" ]]; then
  echo "login policy: MFA lifetimes already converged (skip=${MFA_INIT_SKIP_LIFETIME}, 2FA=${MFA_SECOND_FACTOR_CHECK_LIFETIME}, MFA=${MFA_MULTI_FACTOR_CHECK_LIFETIME})" >&2
else
  MFA_POLICY_UPDATE="$(jq -c \
    --arg s "$MFA_INIT_SKIP_LIFETIME" --arg sf "$MFA_SECOND_FACTOR_CHECK_LIFETIME" \
    --arg mf "$MFA_MULTI_FACTOR_CHECK_LIFETIME" '
    {
      allowUsernamePassword: (.allowUsernamePassword // false),
      allowRegister: (.allowRegister // false),
      allowExternalIdp: (.allowExternalIdp // false),
      forceMfa: (.forceMfa // false),
      forceMfaLocalOnly: (.forceMfaLocalOnly // false),
      passwordlessType: (.passwordlessType // "PASSWORDLESS_TYPE_NOT_ALLOWED"),
      hidePasswordReset: (.hidePasswordReset // false),
      ignoreUnknownUsernames: (.ignoreUnknownUsernames // false),
      defaultRedirectUri: (.defaultRedirectUri // ""),
      allowDomainDiscovery: (.allowDomainDiscovery // false),
      disableLoginWithEmail: (.disableLoginWithEmail // false),
      disableLoginWithPhone: (.disableLoginWithPhone // false),
      mfaInitSkipLifetime: $s,
      secondFactorCheckLifetime: $sf,
      multiFactorCheckLifetime: $mf
    }
    + ({ passwordCheckLifetime, externalLoginCheckLifetime }
       | with_entries(select(.value != null)))
  ' <<< "$LOGIN_POLICY")"
  api_idempotent PUT /admin/v1/policies/login "$MFA_POLICY_UPDATE" >/dev/null || {
    echo "FATAL: Zitadel refused to change the MFA lifetimes in the login policy (see the API error above)" >&2
    exit 1
  }
  echo "login policy: converged MFA lifetimes (mfaInitSkip=${MFA_INIT_SKIP_LIFETIME}, secondFactorCheck=${MFA_SECOND_FACTOR_CHECK_LIFETIME}, multiFactorCheck=${MFA_MULTI_FACTOR_CHECK_LIFETIME})" >&2
fi

# Converged MFA posture — one verdict line per EARS-8 knob (operator visibility,
# the 8.quater sweep precedent). `forceMfa=false` is the assertion that matters
# most: it is what keeps every `doctor_guest` out of an MFA step.
api GET /admin/v1/policies/login | jq -r '.policy |
  "mfa sweep: forceMfa=\(.forceMfa // false), forceMfaLocalOnly=\(.forceMfaLocalOnly // false) — org-wide mandate stays OFF; the role mandate is ours (011 EARS-3)",
  "mfa sweep: mfaInitSkipLifetime=\(.mfaInitSkipLifetime // "0s") — an MFA-setup skip cannot carry into the next login",
  "mfa sweep: secondFactorCheckLifetime=\(.secondFactorCheckLifetime // "0s"), multiFactorCheckLifetime=\(.multiFactorCheckLifetime // "0s") — a factor check does not survive across logins"
' >&2
api POST /admin/v1/policies/login/second_factors/_search '{}' | jq -r \
  '"mfa sweep: allowed second factors=\((.result // []) | join(","))"' >&2

# ── output (machine-parseable; secret only when freshly created) ─────────────
echo "IDP_PROJECT_ID=${PROJECT_ID}"
echo "IDP_CLIENT_ID=${CLIENT_ID}"
if [[ -n "$ACADEMY_CLIENT_ID" ]]; then
  echo "IDP_ACADEMY_CLIENT_ID=${ACADEMY_CLIENT_ID}"
  echo "IDP_DOCTOR_CLIENT_ID=${DOCTOR_CLIENT_ID}"
fi
if [[ -n "$CLIENT_SECRET" ]]; then
  echo "IDP_CLIENT_SECRET=${CLIENT_SECRET}"
else
  echo "# IDP_CLIENT_SECRET not re-emitted (app already existed); rotate via:" >&2
  echo "#   POST /management/v1/projects/${PROJECT_ID}/apps/${EXISTING_APP:-<appId>}/oidc_config/_generate_client_secret" >&2
fi

# Echo the redirect URIs actually registered on the app so IDP_REDIRECT_URI is
# discoverable on every (re)provision — the BFF must echo a byte-matching value at
# the token exchange or Zitadel's authorize returns 400 (#159). The api/portal run
# on the dev machine, so these are localhost callbacks regardless of where Zitadel
# itself runs (the IDP_ISSUER HOST). The api BFF callback (:3000) is the canonical
# IDP_REDIRECT_URI; the portal (:3100) uses its own.
echo "# registered redirect URIs (set IDP_REDIRECT_URI to the api BFF :3000 callback):" >&2
echo "$REDIRECT_JSON" | jq -r '.[]' | while IFS= read -r _uri; do
  echo "#   ${_uri}" >&2
done
echo "# IDP_REDIRECT_URI=$(echo "$REDIRECT_JSON" | jq -r '.[0]')" >&2
echo "# NOTE: a full @ds/api boot also needs AUDIT_IDENTIFIER_PEPPER in .env.local" >&2
echo "#   (fail-closed #141 gate; NOT a Zitadel artifact). Generate once + keep" >&2
echo "#   stable: openssl rand -hex 32. See .env.example / idp/bootstrap.md §4." >&2
