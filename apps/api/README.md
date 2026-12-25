# `@ds/api`

The DS Platform **backend API** — the BFF that fronts every product surface.
**NestJS 11 + Fastify**, Zod-validated REST, generated openapi-typescript SDK
(ADR-0002). Deployed as `api.doctor.school` alongside the portal; the 003 auth
vertical (registration + passwordless email/SMS-OTP login) is the live scope.

## Public surface

HTTP routes, grouped by NestJS feature module under `src/` — each module owns its
controllers, providers, and a per-module `README.md` (the `module-readme` guard):

```
src/
├── main.ts            # Fastify bootstrap
├── api-application.ts # shared full-AppModule application configuration
├── app.module.ts      # root module wiring
├── auth/              # sessions, OIDC, OTP login
├── authz/             # Cerbos policy enforcement
├── registration/      # new-account registration
├── bot-protection/    # abuse / rate limiting
├── feature-flags/     # Unleash-backed flags
├── mailer/            # transactional-email channel (distinct from Zitadel emails)
├── delivery-reconcile/# email/SMS delivery reconciliation
├── events/ · room/    # webinar events + rooms
├── storage/           # S3/MinIO objects
├── health/ · readiness/ · observability/
```

The wire contract is the Zod SSOT in `@ds/schemas`; the data layer is `@ds/db`
(Drizzle). Auth-related endpoints are `endpoint-authz`-guarded (BLOCK guard).

## Build / test

```bash
pnpm --filter @ds/api dev              # nest start --watch
pnpm --filter @ds/api build            # nest build → dist/
pnpm --filter @ds/api start            # node dist/main.js
pnpm --filter @ds/api test             # vitest run (api e2e uses real Postgres)
pnpm --filter @ds/api typecheck        # tsc --noEmit
pnpm generate:api-client               # OpenAPI snapshot + typed client
pnpm generate:api-client:check         # fail on stale output, write nothing
pnpm --filter @ds/api drizzle:generate # drizzle-kit generate (schema in @ds/db)
pnpm --filter @ds/api drizzle:migrate  # database copy (dev:snapshot) + packages/db/scripts/migrate.mjs (drizzle-kit migrate between dropping and re-creating the agent_ro views)
```

`@ds/api` tests run only in the `api-e2e` CI job, not the shared unit job — see
the CI test topology. That job stands up **both** dependencies the suites gate
on: the pgvector/pg_partman Postgres image and a real **Zitadel IdP** (the same
recipe and bootstrap env as `admin-e2e` and the dev stand, on the runner's host
network at `http://localhost:9080`, provisioned by
`infra/dev-stand/idp/provision.sh`). Before #1595 the job exported only
`DATABASE_URL`, so every
`describe.skipIf(!process.env.DATABASE_URL || !process.env.IDP_ISSUER)` suite —
taxonomy, room, registration, recordings, me, admin — skipped and the check-run
went green having executed none of them.

The job runs the tier in parts (#5085, `tools/ci/test-parts.mjs`): the leg `auth`
holds the timing measurements, the golden seed and the `agent_ro` suite in one
process, the leg `rest` runs the originals and then the other files in three parallel
processes, each on a database of its own. The
parts are computed from vitest's own file listing and the measured seconds in
`tools/ci/test-part-seconds.json`, so a new file needs no edit; a leg fails when a file
is in no part or in two, and when a part executed no test. A test that measures a
≤50 ms spread, comes near its own time limit or changes something cluster-wide belongs in the `auth` part: the pins
are in the same file. `node tools/ci/test-parts.mjs plan api` prints the plan.

Under `pnpm test` the environment reaches vitest through `turbo.json` →
`test.passThroughEnv` (turbo's env mode is strict: an undeclared variable is invisible
to the task); the CI parts start vitest directly. Each part's run is closed by
`pnpm ci:assert-e2e-ran` (`tools/ci/assert-no-skipped-e2e.ts`,
harness `tools/lint/guard-tests/assert-no-skipped-e2e.spec.ts`). That guard reads
the part's vitest JSON report and fails the job when a required `IDP_*`/`DATABASE_URL`
variable is missing, when no api e2e test executed at all, or when an e2e test
skipped for any reason other than a service this tier deliberately does not
provision (object storage, Centrifugo, the mail/SMS sinks) — the exemption is
read from the spec's own `skipIf` conditions, never from a file allowlist, and it
is scoped to the individual TEST: each skipped test is attributed to its own
`it.skipIf` plus the `describe.skipIf` blocks enclosing it. A mixed-gate file —
the common shape here, a file-level `!DATABASE_URL || !IDP_ISSUER` describe with
an inner `it.skipIf(!CENTRIFUGO_URL)` — therefore cannot let the inner
unprovisioned gate excuse the outer, IDP-gated tests. So a future missing
variable can no longer skip its way to a green gate.

API generation builds the production compiler output, creates the same full
Fastify `AppModule` configured by `api-application.ts`, and scans it without
`app.init()` or `listen()`. The generator supplies non-routable generation-only
database/config values, so it neither connects to Postgres nor starts lifecycle
hooks. Both the committed OpenAPI snapshot and `@ds/api-client` are compared in
memory by the blocking `generated-artifacts` CI job.

On an email-OTP integration failure, the assertion includes test-only HTTP
status/route categories and mailbox freshness, subject-match and code-extraction
counts. It never includes recipient addresses, subjects, codes or tokens. The
failed `api-e2e` leg also uploads `api-e2e-diagnostics-<leg>` for seven days: fixed
category counters from bounded Zitadel/Mailpit logs, produced by
`tools/scripts/api-e2e-diagnostics.mjs`. Raw provider logs are not uploaded.
These diagnostics preserve the adapter's enumeration-safe acknowledgement and
the existing delivery deadline; a green run alone does not explain an earlier
missing message.

For #2085 recurrence evidence, after the diagnostic workflow change is on main,
run `gh workflow run CI --ref main -f otp_diagnostic=true`. This opt-in adds
20 sequential fresh-account executions of the real EARS-6 email test to the
provisioned API job, stopping on the first failing case or incomplete cleanup.
Each case retains its original 15-second mailbox poll and 45-second test limit;
the existing token-exchange convergence loop is unchanged. It deletes the
created identity after each case, including failures. Ordinary CI has no extra
cases. The runner refuses execution outside the provisioned GitHub Actions job.

The seven-day `otp-delivery-diagnostic` artifact retains allowlisted provider
status/lookup counts and mailbox counters for successes and the first failure.
An empty user search points to lookup/readiness; a rejected factor or session
points to challenge setup; an accepted challenge with zero messages points to
notifier/delivery; subject matches with no fresh mail point to the timestamp
boundary; eligible mail without an extracted code points to the parser/template.
Setup failures and incomplete cleanup also fail closed. No raw test output,
provider logs, addresses, subjects, codes or tokens are uploaded. Twenty green
cases narrow recurrence evidence; they do not establish a root-cause fix or
close the release blocker #2085.

Running the e2e suites locally against the dev stand needs two env facts beyond
the endpoints in `~/.ds-platform/.env.local`:

- `BOT_PROTECTION_ENABLED=false` in the **vitest process env**. With it on,
  `POST /v1/auth/register` answers 403 and every suite that registers a
  principal (all the admin/auth e2e) fails inside its `adminSession()` helper —
  the 403 surfaces as an unrelated-looking assertion, not as a captcha error.
- A per-branch database rather than the shared `ds_dev`:
  `pnpm dev:db:branch <issue-N>` creates and migrates one, and prints the
  `DATABASE_URL` to export for that session.

Suites that drive the IdP **bind** their `FakeIdpClient` with
`.overrideProvider(IDP_CLIENT).useValue(fake)`; they never read it back off the
container. `IdpModule` selects the real `ZitadelIdpClient` whenever `IDP_ISSUER`
and `IDP_SERVICE_TOKEN` are configured — the normal state of a dev stand, and
now of the `api-e2e` job too — so a suite that reads `IDP_CLIENT` back off the
container gets the real adapter, not its own fake, everywhere the suites
actually run. `test/auth/idp-fake-seam.spec.ts` pins both that rule and the
fake↔real port parity.

## Recordings backfill (014 EARS-29)

`pnpm --filter @ds/api recordings:backfill` attaches and publishes the missing
recordings of **platform-born** эфиры in bulk. It is a driver over the ordinary
014 commands (`AttachRecording` + `PublishRecording`) — no second write path, no
direct row insert — so the slot guard and the feature-010 audit rows are exactly
the ones the «Записи» admin tab produces.

The manifest is a JSON array, one entry per event, each carrying an `edited`
and/or a `raw` source:

```json
[
  {
    "event": "kardiologiya-2026-04-12",
    "edited": {
      "provider": "rutube",
      "embed_ref": "0123…"
    },
    "raw": {
      "provider": "rutube",
      "embed_ref": "fedc…",
      "poster": "posters/kardio.jpg"
    }
  },
  {
    "event": "3f1c…-uuid",
    "edited": { "provider": "rutube", "embed_ref": "89ab…" }
  }
]
```

`event` is the event **id or slug**; `poster` is optional. There is no duration
field: per 014-design §7 a recording's duration is derived from provider
metadata and never operator-authored, so a backfilled recording carries no
duration until EARS-20 ([#1611](https://github.com/doctor-school/ds-platform/issues/1611))
derives it.
The whole manifest is validated before the first write, so a typo in row 40
never leaves rows 1–39 committed.

Run it with the target environment injected (there is no dotenv autoload):

```bash
set -a; source ~/.ds-platform/.env.local; set +a
# 1. dry run — prints the verdict of every row, writes nothing
pnpm --filter @ds/api recordings:backfill -- --manifest ./backfill.json --actor <zitadel-sub> --dry-run
# 2. the real run
pnpm --filter @ds/api recordings:backfill -- --manifest ./backfill.json --actor <zitadel-sub>
```

`--actor` is the Zitadel `sub` of the operator running it and is **required**:
every committed row is attributed to them in the audit ledger, through the door
`system:recordings-backfill`. Stdout is one JSON object per manifest row plus a
final summary line.

Reading the per-row `outcome`:

| Outcome              | Meaning                                                                                      |
| -------------------- | -------------------------------------------------------------------------------------------- |
| `attached+published` | The kind slot was free; a draft was attached and published (two audit rows).                 |
| `published`          | The kind already held a non-retired **draft**; only the publish ran.                         |
| `skipped`            | The kind already carries a published recording. Nothing was written — re-runs are safe.      |
| `would-attach`       | Dry-run only: this row would be written. `detail` says whether that is an attach or publish. |
| `refused`            | The row was rejected and the run continued; `code` carries the refusal.                      |

The refusal codes are the ones the commands themselves raise:
`EVENT_NOT_FINISHED` (a platform event that is not `ended`, a passed `published`
one included — moving it is [#1814](https://github.com/doctor-school/ds-platform/issues/1814), not this tool),
`INVALID_TRANSITION` (a `legacy` event — the old-platform import is
[#1879](https://github.com/doctor-school/ds-platform/issues/1879)) and
`RESOURCE_NOT_FOUND` (no event with that id or slug). The backfill never writes
`live_at`, `starts_at`, `state` or `origin`.

Running it against **production** is a separate, owner-gated operation — the
manifest is reviewed and the dry-run output accepted before the real run.

## Owning ADRs

- **ADR-0002** — backend core stack (NestJS + Zod + REST + SDK).
- **ADR-0003** — data layer (Postgres 17 + Drizzle + pgvector), via `@ds/db`.
- Feature specs live in `apps/docs/content/specs/features/` (003 auth, webinars).
