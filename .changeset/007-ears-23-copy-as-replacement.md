---
"@ds/api": minor
"@ds/schemas": minor
"@ds/admin": minor
---

007 EARS-23 (#4433): `CopyEvent` accepts `asReplacement: true` for a `cancelled` source. Under the source's `If-Match` (428 absent, 412 stale), the same transaction that creates the copy points the cancelled event's replacement at it (a later replacement copy re-points it) and appends one `event.replacement_marked` row on the cancelled event. A source that is not cancelled is refused with 409 `EVENT_NOT_CANCELLED` and nothing written.

On a cancelled event the admin «Копировать» form offers «Это замена отменённого мероприятия»; checked, the copy is marked as the replacement.
