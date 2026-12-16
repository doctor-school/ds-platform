# `observability` — error monitoring (GlitchTip)

Wires the api into **self-hosted GlitchTip** (Sentry-compatible) error monitoring
(DSO-125). GlitchTip is the 152-ФЗ-compliant, RF-zone replacement for Sentry SaaS
(ADR-0004 §15 / ADR-0005 §10): the prod api reports over the private VPC to a
GlitchTip collector on data-prod. The whole module is **inert unless `SENTRY_DSN`
is set** — unset on the dev-stand / CI (a no-op, exactly like the IdP / Redis /
Unleash fakes), set only in the prod deployment (`/etc/ds-platform/api.env`).

## The three pieces

| Piece                                                  | Role                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `initSentry` (`instrument.ts`)                         | Initialises `@sentry/node` from `SENTRY_DSN` (+ `SENTRY_ENVIRONMENT` / `SENTRY_TRACES_SAMPLE_RATE`). Called **first** in `main.ts` `bootstrap()`, before the Nest app is created, so the SDK's global handlers register ahead of app code. Returns `false` (no-op) when no DSN.                                                                                                                                           |
| `SentryExceptionFilter` (`sentry-exception.filter.ts`) | Global exception filter (bound via `APP_FILTER` in `observability.module.ts`). Reports **5xx / non-`HttpException`** errors to GlitchTip, then defers to Nest's `BaseExceptionFilter` so client-facing responses are unchanged. 4xx client errors (validation / auth / not-found) are NOT reported — expected control flow, not monitoring signal.                                                                        |
| `runBootstrap` (`run-bootstrap.ts`)                    | Wraps `main.ts` `bootstrap()`. A boot that rejects (`createApiApplication`, a module's `onModuleInit`, `listen`) is logged, reported via `Sentry.captureException`, `Sentry.flush` gets at most 2 s, and the process exits with code 1 so Docker's restart policy retries the boot (#3412). Needed because the SDK's unhandled-rejection integration (`warn` mode) otherwise keeps a process alive with no HTTP listener. |

## PII discipline (ADR-0011)

`initSentry` sets `sendDefaultPii: false`, disables breadcrumbs (`maxBreadcrumbs: 0`),
and a `beforeSend` strips the request (headers / cookies / query / body), the user
context, and the server name — an event carries the **exception + stack trace only**,
never a doctor's identifier, phone, or email. This is unit-asserted in
`instrument.spec.ts`; the filter's reporting policy in `sentry-exception.filter.spec.ts`.

A failed query and a refused Redis command carry the arguments of the call in the
error itself: drizzle its parameters, Postgres the row, ioredis `command.args`.
`submitted-data.ts` holds the reduction to the error class, its code, the
constraint and the stack frames. The code is the first system or driver code among
the error, its causes and the errors it aggregates (`23514`, `ECONNRESET`); without
one, the code a Redis reply opens with (`NOAUTH`, `MISCONF`) or a fixed label for a
known `pg` message (`POOL_TIMEOUT`, `CONNECT_TIMEOUT`, `CONNECTION_LOST`). The
message itself never leaves. The reduction is applied in four places:

- `SentryExceptionFilter`, for every failure that reaches the global filter: an error that carries such arguments,
  itself or in its cause chain, is reduced before the log and the report. Any
  other error keeps its message.
- `SubmittedDataFilter`, on a route that takes personal data: every failure is
  reduced, whatever its shape.
- `beforeSend`, for an error captured past the filters (a failed boot, an
  unhandled rejection): the event loses the same messages, its `extra` and every
  context the SDK does not fill itself.
- `loggableFailure`, the rule of `SentryExceptionFilter` as the text of a log line,
  for code that logs a failure itself: `SpecialtyProblemFilter`, the refusal store of
  `ApplicationAdminProblemFilter` and the congress submission reminder.

Other code that logs a caught error itself does not pass this reduction.
`TaxonomyProblemFilter` and the filters built on it reduce a failed query on their own
(`database/database-failure.ts`).

The HTTP answer is the same in all cases. Asserted on the real routes in
`test/observability/intake-failure.spec.ts`, for the lines logged past the filter in
`test/observability/logged-failure.spec.ts`, and with a failing Postgres in the e2e
suite of each intake.

## Exports

- `initSentry(env?)` — idempotent init guard; returns whether the SDK was enabled.
- `SentryExceptionFilter` — the global reporting filter.
- `SubmittedDataFilter` (`submitted-data.filter.ts`) — the same filter for a route that takes personal data (the investor, author, clinical-case and congress sign-up intakes), bound with `@UseFilters` on the handler: the log and GlitchTip get the error class, its code, the constraint and the stack frames, never the message, the `cause` or other properties.
- `runBootstrap(boot, { exit, flush, log, capture, flushTimeoutMs? })` — the boot-failure exit; asserted in `run-bootstrap.spec.ts`.
- `ObservabilityModule` — binds the filter as `APP_FILTER`; imported by `AppModule`.

## Deploy

The GlitchTip collector, its DB/role, the DSN, and the SSH-tunnel access recipe live
in [`infra/deploy/README.md` → GlitchTip error monitoring](../../../../infra/deploy/README.md).
