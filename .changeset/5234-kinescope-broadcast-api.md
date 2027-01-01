---
"@ds/schemas": minor
"@ds/api": minor
"@ds/db": minor
---

007 EARS-29…EARS-34 (#5234), server part: `POST /v1/admin/events/:id/kinescope-broadcast` creates one recurring, protected Kinescope event for a `draft`, `published` or `live` event; the record is committed before the call, an unanswered creation is looked up before it is repeated, and the stream of a `draft` or `published` event becomes Kinescope when it is ready. `PUT …/stream` takes `{ provider: "kinescope" }` with no reference. `POST …/ingest` reads the server and the stream key from Kinescope with `no-store` and one audit row; they are stored nowhere. The close and the cancellation end the stream and delete the event in Kinescope, off the response path. New table `event_kinescope_broadcasts`.
