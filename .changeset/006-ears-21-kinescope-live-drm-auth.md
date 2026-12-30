---
"@ds/api": minor
"@ds/db": minor
---

006 EARS-21, 007 EARS-34 (#5231): `POST /v1/integrations/kinescope/drm-auth` decides from the request alone only for `type: vod`. Every other `type`, or none, also needs an event in `live` whose stream is that Kinescope event; the state is held for at most 5 seconds from the start of its read, and a failed or slow read answers 403. New optional settings: `KINESCOPE_LIVE_PROJECT_ID` (unset: no live call, every question about a broadcast is refused), `KINESCOPE_LIVE_DRM_TOKEN_TTL_SEC`, `KINESCOPE_LIVE_STATE_HOLD_MS`. At boot the DRM callback also goes to the live project. The Kinescope client gains the calls of a live event, not used by any route yet. A migration adds an index on `stream_config.embed_ref`.
