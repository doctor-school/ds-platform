---
"@ds/api": minor
"@ds/schemas": minor
"@ds/api-client": minor
"@ds/admin": minor
---

007 EARS-22 (#4432): `POST /v1/admin/events/:id/copy` (`Idempotency-Key`) copies an event in any state of either machine into a new `platform` `draft` with the start the operator entered: the authored fields, classification, display flags, the active expert / project / direction links, the program-committee grants and the program PDF under a new key are copied; registrations, recordings, stream config, seats, the readiness date, the cancellation and the event-registrar grant are not. A retired kind refuses the copy with nothing written; one `event.copied` audit row names the source.

The admin event page gets «Копировать» beside the state badge: an inline form asks for the copy's date and time (МСК), refuses an empty start, and on success opens the new draft.
