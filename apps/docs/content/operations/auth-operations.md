---
title: "Auth operations runbook (account sync with Zitadel)"
description: "Operating the sync of the users mirror with Zitadel: the change pass over Zitadel's event log, the daily full sweep and its manual trigger, the bookmark in Redis, failure modes, and the EARS-18 audit trail."
lang: en
---

# Auth operations runbook

How to operate the account sync that keeps the domain user mirror (`users`
table, `doctor_guest` grant — 003-design §5) consistent with Zitadel: the
**change pass** every minute and the **full sweep** once a day.

Canon: [003 user-authentication design](../specs/features/003-user-authentication/003-design.md)
§5 (mirror), §11 (the mechanism and its limits); ADR-0001 design §3.2 (the
decision).

Roles referenced are **roles, not names** (AGENTS.md §7): the **Tech Lead** (the
single CODEOWNERS owner) owns the IdP/infra config in Phase 0.

## The two passes

| Pass        | Runs                                              | Role                                                        | EARS |
| ----------- | ------------------------------------------------- | ----------------------------------------------------------- | ---- |
| Change pass | Every minute                                      | **Primary** — follows Zitadel's event log from its bookmark | 19   |
| Full sweep  | Once a day after 03:00 Moscow, or by hand (below) | **Correctness check** — compares the whole directory        | 19   |

The API makes every request itself, with its service token (`IDP_SERVICE_TOKEN`);
Zitadel calls nothing, so there is no endpoint and no secret to configure.
Neither pass is a credential authority — Zitadel owns the credential, the BFF
owns only the downstream projection (003-design §2).

Both only pick users out of step with their mirror row or `doctor_guest` grant.
Such a user is read again at Zitadel and then written or soft-deleted by that
answer; a user already in step gets no write (#4757, #3330).

- **A failed re-read** leaves that user as is: the pass finishes the others and
  then fails with the count of users left.
- **A failed write** (mirror row, audit row or grant) is logged with the user's
  Zitadel id. The pass goes on and counts as finished; the passes of the next two
  minutes and the daily sweep try that user again.
  One thing is not repeated: an `auth.reconcile.divergence` row whose own write
  failed, because the mirror row is in step by then.
- **Five users in a row** failing either way mean that Zitadel or the database is
  down: the pass stops at once and fails.

### What a change pass reads

| Bound    | Value             | Why                                                                                                  |
| -------- | ----------------- | ---------------------------------------------------------------------------------------------------- |
| End      | 10 seconds ago    | A registration commits its own row, display name included, before the pass could insert a bare one   |
| Start    | bookmark − 2 min  | Zitadel's user search can trail its event log; those changes are read again, which costs no writes   |
| One read | at most 5 minutes | The cost of a wide window follows the history of the log: an hour takes seconds, a day takes minutes |

So a change made in Zitadel normally reaches the mirror within about a minute,
and at most two. The bookmark moves after each finished window and never back. A
failed pass leaves it, and the next tick reads the same changes again. After the
API was down, the pass catches up from the bookmark by itself.

### The bookmark

Redis (`REDIS_URL`) holds one sorted set, `ds:auth-reconcile`, with two members
scored in epoch milliseconds: `bookmark` and `sweptAt` (the end of the last
finished full sweep). Read it with `ZRANGE ds:auth-reconcile 0 -1 WITHSCORES`.
Without `REDIS_URL` (dev stand, CI) it lives in memory, and every start begins
with a full sweep. A lost bookmark needs no repair: the next tick runs a full
sweep, which sets a new one.

## Full sweep

`ReconcileService.sweep()` enumerates every Zitadel user, 1000 per page, and
returns `reconciled` — the active human identities the pass covered, written or
already in step — and `deactivated`, the rows it soft-deleted.

> **Machine/service accounts are skipped.** `listUsers()` enumerates _every_
> Zitadel user, including machine/service accounts (e.g. the BFF's own service
> user) that have neither email nor phone. The mirror models human doctor
> identities (003-design §5) and the DB enforces a `users_email_or_phone` CHECK
> constraint, so a row with neither identifier is not a `doctor_guest` candidate
> and is skipped — it is not counted in `reconciled` (#119, surfaced live the
> first time the sweep ran against real Zitadel).

The enumeration is whole or the sweep fails before any write: it reads as many
pages as Zitadel's reported total needs, with no population ceiling, and throws
when it ends short of that total (#4447). A partial list would soft-delete every
mirror row outside it.

### Schedule

`ReconcileScheduler` ticks at a **config-driven** period:

| Env var                    | Default         | Meaning                                                                                                                        |
| -------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `ACCOUNT_SYNC_INTERVAL_MS` | `60000` (1 min) | Period of the **tick**, in ms: each tick runs the change pass and checks whether the full sweep is due. `0` **disables** both. |

The variable is not the period of the full sweep. Leave it unset: no deployment
template sets it, and the stage environment does not either.

The full sweep is due when none has finished since the most recent **03:00
Europe/Moscow**, or when there is no bookmark. This is decided from the time kept
in Redis, so a restart or a release neither skips nor repeats it. A failed sweep
stays due and is tried again after 30 minutes. The change pass keeps running while
the sweep runs; each has its own overlap guard, so neither stacks on itself. Both
are **fail-soft**: a failure is logged and never crashes the process.

### Manual trigger

Ops can run a full sweep on demand. It is a **standalone-Nest CLI script**, not an
HTTP endpoint — the wave-1 admin session rides the shared 003 session without
mandatory `platform_admin` MFA (ADR-0004 staged model; hardening #718), so an
HTTP reconcile-trigger would open an under-authorized mirror-write surface. The
script boots an HTTP-less Nest application context, runs one `sweep()`, records
its finish like the daily one, prints `{ "reconciled": N, "deactivated": M }`, and
exits non-zero on failure:

```bash
# Inject the dev-stand env (no dotenv autoload) and run one sweep.
set -a; source ~/.ds-platform/.env.local; set +a
pnpm --filter @ds/api reconcile:sweep
# → {"reconciled":99,"deactivated":0}
```

It is safe to run repeatedly — every upsert and grant is idempotent. The script is
not shipped in the deployed api image.

### Reconciliation depth (current scope)

The account sync closes every divergence between Zitadel and the mirror (003-design §11):
it adds missing rows and grants, takes identity values that differ from Zitadel,
soft-deletes (`users.deactivated_at`) the row of a user who is inactive or deleted
there, and clears that mark when the user is active again. It never hard-deletes a
row.

## Audit trail (EARS-18)

The durable `audit_ledger` (append-only, PD masked to `identifier_hash` —
ADR-0001 §7, ADR-0003 §6) records the EARS-18 auth event taxonomy. The canonical
wire ids (`auth.<class>.<event>`, reconciled in
`apps/api/src/auth/session/auth-audit.ledger.ts`) currently emitted are:

| Event                                        | When                                                            |
| -------------------------------------------- | --------------------------------------------------------------- |
| `auth.register`                              | a registration completes                                        |
| `auth.account.verified`                      | an email/phone verification succeeds                            |
| `auth.login.success` / `.failure`            | a password/OTP login outcome                                    |
| `auth.token.rotated`                         | a refresh-token rotation                                        |
| `auth.token.theft_detected`                  | a refresh-token reuse (RFC-6819)                                |
| `auth.session.created`                       | an admin session is issued (011)                                |
| `auth.session.terminated`                    | logout / global revoke                                          |
| `auth.session.rejected`                      | an admin route refuses a request (011; cause in `reason`)       |
| `auth.password.reset_requested` / `.changed` | a reset is initiated / completed                                |
| `auth.mfa.enrolled`                          | a first TOTP factor is registered **and** confirmed (011)       |
| `auth.mfa.used`                              | a login's TOTP challenge is satisfied (011)                     |
| `auth.mfa.failure`                           | a TOTP verify is refused (011; `stage` = enrollment\|challenge) |
| `auth.reconcile.divergence`                  | the account sync changes an identity field of a mirror row      |
| `auth.lockout.triggered`                     | an account is soft-locked — see the two `reason`s below         |

**Admin-tier rows carry `tier: "admin"` in `metadata`.** The admin tier and the
doctor portal share the canonical `auth.session.*` / `auth.login.*` classes, so
that attribute — not a parallel class family — is what keeps an admin forensic
query from silently returning portal rows. Portal rows carry no `tier` at all.

**`auth.lockout.triggered` has one producer** — passwords are throttled, never
locked (003 EARS-15: the Zitadel password lockout is off). A throttled password
login is an `auth.login.failure` row with `reason: "throttled"`.

- `reason: "mfa_attempts"` — the **BFF-owned second-factor lockout** (011
  EARS-7): 10 failed TOTP verifies / 30 min, keyed by IdP subject, shared across
  the enrollment and challenge endpoints. The BFF owns it because Zitadel exposes
  no per-subject TOTP-attempt lock to read back. Exactly one row per lock (the
  attempt that crosses the threshold), never one per attempt while locked.

**Both passes write `auth.reconcile.divergence`** when they change an identity
field of an existing mirror row; `metadata.fields` names the changed columns,
never their values. New rows, grants, soft-deletes and reactivations write no
`auth.*` row: their effect is in the `users` table, and the scheduler logs the
`reconciled` and `deactivated` counts of each full sweep and of each change pass
that changed something (the CLI prints them).

**A failed pass logs no email or phone.** Of a database error the line carries
only its name, code (SQLSTATE) and constraint, because the message itself holds
the statement's parameters; look the rest up in the Postgres log. A failed read
at Zitadel keeps its message.

## Failure modes

| Symptom                                                       | Check / action                                                                                                                                                                                                                      |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Zitadel changes do not reach the mirror                       | Look for "change pass failed" in the API log, and compare the `bookmark` score in [Redis](#the-bookmark) with the clock: it should trail by a minute or so.                                                                         |
| Manual sweep fails on a DB CHECK error                        | A user with neither email nor phone reached the upsert. Expected machine accounts are skipped (#119); if a _human_ row fails, inspect the `users_email_or_phone` constraint and the offending `zitadel_sub`.                        |
| "change pass still running — skipping this tick"              | Normal while a pass catches up after downtime or a bulk import. If it repeats for long, check how fast Zitadel answers.                                                                                                             |
| Sweep fails with `… incomplete`                               | Zitadel answered fewer users or grants than its own total; nothing was written. The sweep is tried again in 30 minutes — if it repeats, compare the counts in the message with Zitadel.                                             |
| A pass fails with `… user(s) left as they were …`             | Zitadel refused or did not answer reads by id; the message gives the count and the last cause. Those users are untouched; the change pass reads them again next tick, the sweep in 30 minutes. Check Zitadel and the service token. |
| A pass fails with `stopped after 5 users in a row failed …`   | The last cause follows, with `read at the IdP` or `write`. Check Zitadel and the service token, or Postgres. The bookmark has not moved; the change pass tries again next tick, the sweep in 30 minutes.                            |
| "user `<sub>` not brought in step: …"                         | A write for this one user failed; the line gives the cause. The others are done. The change pass repeats it for about two minutes, then only the daily sweep tries again. Fix the cause and wait for the sweep.                     |
| "user `<sub>` left as is: another mirror row holds its email" | `users.email` is unique, and another row has this address. See [Email held by another mirror row](#email-held-by-another-mirror-row).                                                                                               |
| Account sync not running                                      | Confirm `ACCOUNT_SYNC_INTERVAL_MS` is not `0`; check the API boot log for "account sync scheduled".                                                                                                                                 |
| Admin cannot get into the admin panel                         | See [Admin locked out](#admin-locked-out-of-the-admin-panel) below — a refused TOTP code and a soft-lock look identical to the operator by design.                                                                                  |

Dev-stand pre-flight and recovery (the stand is power-cycled, not 24/7):
`.claude/rules/dev-stand.md`.

### Email held by another mirror row

The user named in the warning has no mirror row, or one with its old values.
Without a row, the API answers 401 to this person's requests that need it, even
after a valid sign-in. Find the holder by the address Zitadel shows for the user
(`prod:sql` refuses an address, so on production this needs database access):

```sql
SELECT id, zitadel_sub, deactivated_at FROM users WHERE email = '<address>';
```

- **The holder's account still exists in Zitadel** — two accounts share one
  address. Decide which one stays and correct the address of the other there. The
  change pass takes the corrected account; the one named in the warning follows
  at the next full sweep, or earlier if it changes too. The row of a deactivated
  account does not take a new address while the account is inactive.
- **The holder's account is gone from Zitadel** — it was removed there and
  created again, so the person has one account under a new id. The old row is
  soft-deleted and keeps the address, because the sync never deletes a row or
  clears its email, and no change in Zitadel reaches that row any more. **There
  is no supported way to resolve this yet**: no command or screen releases the
  address or attaches the old row, with its registrations and consents, to the
  new account. Escalate to the Tech Lead.

### Admin locked out of the admin panel

Giving a staff member admin access in the first place, or taking it away: [Grant and revoke staff access](./admin-onboarding.md).

The operator sees one message for every second-factor refusal (011 EARS-7), so
the screen tells you nothing — the ledger does. Ask three questions in order.

**What locked it?** Query the subject's recent rows:

```sql
SELECT created_at, event_type, reason, metadata
FROM audit_ledger
WHERE subject_id = '<zitadel_sub>' AND created_at > now() - interval '1 hour'
ORDER BY created_at;
```

- a run of `auth.mfa.failure` (`reason: "invalid"`) then one
  `auth.lockout.triggered` (`reason: "mfa_attempts"`) ⇒ the **BFF soft-lock**;
  every `auth.mfa.failure` after it carries `reason: "locked"` — the code was
  never checked, so a _correct_ code is refused too;
- `auth.login.failure` with `reason: "throttled"` ⇒ the EARS-13 per-user window
  refused their password login — they are failing the password, not the code;
- `auth.login.failure` with `reason: "not_permitted"` ⇒ the credentials are
  valid but the principal holds no `platform_admin` grant;
- `auth.login.failure` with `reason: "access_revoked"` ⇒ the person's admin access
  was ended (a password reset, a revoked staff role) while this sign-in was in
  progress — they start the sign-in again;
- a `429` with no ledger row at all ⇒ the ADR-0001 §7 rate limit, not a lock.

**What clears it?** The soft-lock expires **on its own, 30 minutes after the
window opened** — there is no unlock command and none is wanted: an operator
endpoint that lifts a lock is a bypass of the control. A satisfied factor also
clears the tally, which matters after the window rolls over. The native password
lockout is Zitadel's to clear, per its own policy. If the operator has genuinely
lost their authenticator, the lock is the wrong lever — the recovery path is
LD-2: the Tech Lead removes the registered factor, and the target's next login
re-enters forced enrollment. An **api restart also clears every live soft-lock**
(the counter is in-process, see `DEBT.md`), so a lock that vanished well before
its 30 minutes were up is explained by a deploy or restart, not by a bug.

**Was it an attack?** `auth.mfa.failure` rows with `sub = NULL`
(`reason: "no_pending"`) are attempts carrying no resolvable pending
authentication — noise, or someone replaying a stale reference. A burst of
`invalid` rows against one real subject from a live login is the case worth
escalating.

## Storefront session switch-over (#3175)

The last slice of [#3006](https://github.com/doctor-school/ds-platform/issues/3006)
([#3175](https://github.com/doctor-school/ds-platform/issues/3175)).

**What the release changes.** Every storefront session is one the storefront
callback minted from a live sign-in-host record (003 EARS-8). The API refuses
every other record on every read — the auth hook, refresh and logout: a record
with no Zitadel session id (minted before the storefronts moved to the sign-in
host) or no storefront client (minted by the retired storefront forms) resolves
to no subject (`GET /v1/auth/session` → `401`), its key is deleted with a
`SessionRevoked` (`reason: force`), and it is never refreshed. The refusal is
permanent, not a one-time step: there is no command to run at the release. A
person whose session is refused signs in once through the sign-in host; with a
live sign-in-host record that sign-in is silent (EARS-63). Admin sessions
(`ds:admin-session:*`, 011) and the sign-in-host records are not touched.

**Verification after the release.**

1. A stale cookie gets no subject: a browser that held a storefront session
   minted before the release calls `GET /v1/auth/session` → `401`, and the
   storefront shows it as a guest.
2. A fresh sign-in through the sign-in host works: from `academy.doctor.school`
   and from the doctor storefront, «Войти» → the sign-in host → back on the
   storefront signed in; `GET /v1/auth/session` → `200`.

If step 2 fails, that is a release incident: roll back through `deploy-prod.yml`
rollback mode (`tools/deploy/README.md` → Rollback mode) and follow
[prod incident response](./prod-incident-response.md).
