---
"@ds/api": minor
"@ds/schemas": minor
"@ds/room": minor
"@ds/room-page": minor
"@ds/doctor": minor
"@ds/portal": minor
---

006 EARS-20, EARS-22…EARS-24, EARS-26 (#5233): the live room of both storefronts plays a Kinescope broadcast. `GET /v1/events/:idOrSlug/room` carries `stream.viewerToken` (`{ value, expiresInSec }`) for `kinescope` and `null` for every other provider or without a signing key; only a registered doctor in a `live` event gets it. Before the studio's signal and after a long loss of it the room shows a waiting state and brings the picture up by itself, with no reload; a failure keeps its two automatic retries and «Перезапустить плеер», and a minute of playback gives the retries back. The end of a stream, which the Kinescope player reports only as a pause, is read from its HLS playlist. A recording at the same link is never shown. A broadcast longer than its token goes on: the room reads its grant again before the next player. Attendance minutes and the other four providers are unchanged. Before the scheduled start the phone eyebrow «Эфир не начался» is muted.
