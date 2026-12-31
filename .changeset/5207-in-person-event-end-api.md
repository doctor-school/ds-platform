---
"@ds/api": minor
"@ds/schemas": minor
---

007 EARS-27 (#5207): `CreateEvent` and `UpdateEvent` take `startsAtLocal` with `endsAtLocal` for an in-person event and store the length in minutes, up to 14 days; `durationMin` belongs to online and hybrid events and to an архивный эфир, and the pair of the other format is refused with 400. A switch of a longer event to online or hybrid is refused at the length. A copy of an event over several days carries its length. New in `@ds/schemas`: `eventDayCount` (004 EARS-22), `minutesToTypedEnd`, `wallClockOfEnd` and `EVENT_LENGTH_MAX_MINUTES`.
