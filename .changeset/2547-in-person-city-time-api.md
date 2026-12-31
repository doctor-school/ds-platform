---
"@ds/api": minor
"@ds/db": minor
"@ds/schemas": minor
"@ds/api-client": minor
"@ds/e2e": patch
---

007 EARS-26, EARS-28, 004 EARS-12, 044 EARS-34 (#2547): `events` stores `settlement_id`, `venue_city` and `venue_time_zone` (one additive migration, no back-fill). `CreateEvent`, `UpdateEvent` and `CopyEvent` take `startsAtLocal` for an in-person event, read by the clock of its city, and `startsAtMsk` (`startsAt` for a copy) for the other formats. A new in-person event needs a city. New read `GET /v1/admin/events/time-zones`, each zone with Russian search words; the settlement search answers the zones of each region. The day, the month and the order of the public reads, the admin list and the attendance days follow the time shown. The reschedule, cancellation and congress letters print the start with its zone label, and the reschedule letter names both cities when the city changed; the letter goes out only when the moment changes.
