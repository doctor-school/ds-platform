---
"@ds/api": minor
"@ds/db": minor
"@ds/schemas": minor
"@ds/api-client": minor
---

007 EARS-17 (#4427): a `platform` event in `draft` or `published` can be cancelled through `POST /v1/admin/events/:id/cancel` (`If-Match` + `Idempotency-Key`, body `{ reason: moved | partner | speaker | other, publicText? }`, the text trimmed, at most 1000 characters, a blank one stored as none). The event moves to the new terminal lifecycle state `cancelled`; the left state, the category and the text are stored on the event (migration 0084: enum value `cancelled`, enum `event_cancellation_reason`, columns `cancelled_from`, `cancellation_reason`, `cancellation_public_text`, `replacement_event_id`, with CHECKs tying them to the state) and one `event.cancelled` ledger row carries the left state and the category. Any other state and every `legacy` event are refused 409 `INVALID_TRANSITION`; a cancelled event takes no further command, and the generic transition route no longer accepts `cancelled` as a target. `EventAdminDetail` gains `cancellation`, and `validTransitions` lists `cancelled` on a draft or published `platform` event.
