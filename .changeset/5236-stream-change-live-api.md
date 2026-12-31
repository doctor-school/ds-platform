---
"@ds/schemas": minor
"@ds/api": minor
"@ds/api-client": minor
"@ds/db": minor
---

006 EARS-25 and 007 EARS-32 (#5236), server part: `PUT /v1/admin/events/:id/stream` also works while the event is `live`; `ended`, `hidden`, `cancelled` and a `legacy` event stay refused. Every applied save raises the new `stream_config.version`. On a `live` event the room channel then gets `stream-changed` with the version alone, and the room read and the heartbeat answer carry `streamVersion`. A failed publication does not fail the save.
