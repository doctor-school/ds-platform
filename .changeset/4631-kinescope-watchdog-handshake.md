---
"@ds/event-page": patch
---

The Kinescope arm of the recording player's failure boundary (014 EARS-7, 024 EARS-52) clears its load watchdog on the IFrame API handshake (`create` resolving) instead of the player's `Loaded`, which under strict DRM arrives only after the licence round trip, and runs on its own `KINESCOPE_PLAYER_LOAD_TIMEOUT_MS` budget (30 s, the IFrame API's own handshake budget) because a slow first handshake was measured past the shared 12 s. A doctor no longer sees «Видео временно недоступно» over a healthy DRM video that is still starting. A player `Error`, a rejected `create` and a frame that never answers stay the failure state.
