# `integrations` — outbound providers the API calls and their ingress routes

One sub-directory per external provider whose channel ADR-0011 lists. Each
holds the provider's typed client (the only code that calls it), its config
from the env, a fake for tests, and the ingress routes the provider calls
back on, if any. The consumer of the provider (the feature module) imports the
provider module and owns the business logic.

## `kinescope/` — lesson video hosting (024 slice 9, #4574)

Spec: `apps/docs/content/specs/features/024-learning-module-path/024-design.md`
§10; decision: ADR-0017; channel: ADR-0011 #13.

- `kinescope.types.ts` — the `KinescopeApi` port (`KINESCOPE_API`) and the
  resolved `KinescopeConfig` (`KINESCOPE_CONFIG`, `null` = the integration is
  off). The port has exactly the channel-#13 operations: upload by URL, read /
  list-by-title / delete a video of the environment's project, the per-project
  DRM callback, and the account webhook (production only). There is no method
  for the workspace-wide DRM setting.
- `kinescope-api.client.ts` — the typed HTTP client; the token and presigned
  URLs are redacted from every error.
- `kinescope-api.fake.ts` — `FakeKinescopeApi`, an in-memory project for unit
  and API e2e tests (scripted upload outcomes, a call log).
- `kinescope.config.ts` — `kinescopeConfigFromEnv` over the `KINESCOPE_*` env
  (024-design §10.5).
- `kinescope-settings.ts` — the boot apply: the project's DRM callback where
  `KINESCOPE_DRM_CALLBACK_URL` is set; the account webhook only with
  `KINESCOPE_ACCOUNT_SETTINGS=apply` (production).
- `drm-token.ts` — `signDrmToken` / `verifyDrmToken` (HS256 only) for the
  `drmAuthToken` of the step read (EARS-50), and `basicCredentialsMatch`.
- `kinescope-ingress.controller.ts` — `POST /v1/integrations/kinescope/webhook`
  (EARS-48: Basic check, then the API re-read; the body never moves a handoff)
  and `POST /v1/integrations/kinescope/drm-auth` (EARS-51: `200` / `403`,
  fail-closed). Mounted by `LearningModule`, the consumer.
- `kinescope.module.ts` — `KinescopeModule`: binds the config, the client and
  the boot apply.

The upload, the handoff machine and the reconciliation sweep live with their
consumer in `apps/api/src/learning/video/`.
