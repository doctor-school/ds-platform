# `integrations` — outbound providers the API calls and their ingress routes

One sub-directory per external provider whose channel ADR-0011 lists. Each
holds the provider's typed client (the only code that calls it), its config
from the env, a fake for tests, and the ingress routes the provider calls
back on, if any. The consumer of the provider (the feature module) imports the
provider module and owns the business logic.

## `kinescope/` — lesson video (024 slice 9, #4574) and live broadcasts (006, 007)

Spec: `apps/docs/content/specs/features/024-learning-module-path/024-design.md`
§10; decision: ADR-0017; channel: ADR-0011 #13.

- `kinescope.types.ts` — the `KinescopeApi` port (`KINESCOPE_API`) and the
  resolved `KinescopeConfig` (`KINESCOPE_CONFIG`, `null` = the integration is
  off). The port has exactly the channel-#13 operations: upload by URL, read /
  list-by-title / delete a video of the environment's project, the per-project
  DRM callback, and the account webhook (production only). There is no method
  for the workspace-wide DRM setting. The live calls (007 EARS-29…34) create,
  read, look up, end and delete an event of the environment's live project and
  set that project's DRM callback; `getLiveIngest` alone returns the server
  and the stream key.
- `kinescope-api.client.ts` — the typed HTTP client; the token and presigned
  URLs are redacted from every error, and a live answer is parsed by named
  fields only, because each one carries the stream key.
- `kinescope-api.fake.ts` — `FakeKinescopeApi`, an in-memory project for unit
  and API e2e tests (scripted upload and live-create outcomes, a late
  duplicate, a call log).
- `kinescope.config.ts` — `kinescopeConfigFromEnv` over the `KINESCOPE_*` env
  (024-design §10.5, 007-design «Environments»).
- `kinescope-settings.ts` — the boot apply: the DRM callback of the video project
  and of the live project where `KINESCOPE_DRM_CALLBACK_URL` is set; the account webhook only with
  `KINESCOPE_ACCOUNT_SETTINGS=apply` (production).
- `drm-token.ts` — `signDrmToken` / `verifyDrmToken` (HS256 only) for the
  `drmAuthToken` of the step read (EARS-50), and `basicCredentialsMatch`.
- `kinescope-live-state.ts` — `KinescopeLiveState`: whether an event in `live`
  has this Kinescope event as its stream (006 EARS-21); holds a «yes» for
  `KINESCOPE_LIVE_STATE_HOLD_MS`.
- `kinescope-ingress.controller.ts` — `POST /v1/integrations/kinescope/webhook`
  (EARS-48: Basic check, then the API re-read; the body never moves a handoff)
  and `POST /v1/integrations/kinescope/drm-auth` (EARS-51 for a lesson,
  006 EARS-21 for a broadcast: `200` / `403`, fail-closed). Mounted by `LearningModule`, the consumer.
- `record-first.ts` — what every record handed to Kinescope shares (024-design
  §10.2): the row lease, the passes run off the response path, and which of several
  objects with one creation id stays. Used by the lesson video handoffs and by the
  broadcasts of events.
- `reconcile-sweep.ts` — `KinescopeReconcileSweep`, the interval and the one-pass-at-a-time
  rule both sweeps extend.
- `kinescope.module.ts` — `KinescopeModule`: binds the config, the client and
  the boot apply.

The upload, the handoff machine and their sweep live with their consumer in
`apps/api/src/learning/video/`; the broadcast of an event and its sweep in
`apps/api/src/events/` (`kinescope-broadcast.*`).

An api that must not reach Kinescope runs over the HTTP double
`packages/e2e/doubles/kinescope-api.mjs`, as the admin journeys do in CI. A local api
counts as production unless `SENTRY_ENVIRONMENT` says otherwise, and production
creates no broadcast without the DRM callback and the signing key (007 EARS-34).
