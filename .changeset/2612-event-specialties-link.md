---
"@ds/api": major
"@ds/db": minor
"@ds/schemas": minor
"@ds/api-client": minor
"@ds/admin": minor
---

#2612 (ADR-0016 design §2.17): an event of the audience `doctors` names its specialties by an ordered link to the closed Минздрав book, one of them primary, instead of typed text. Migration 0119 adds `event_specialties` and carries the texts of the events for doctors: by name or code, `Orthobiology` as «Травматология и ортопедия»; a text with no match stays in `events.specialties` and is reported by a WARNING with the event id. The doctor's feed, month grid and counts, «Идёт сейчас», the specialty feed and the split of the sign-ups take an event by this link or by its directions, so nothing visible before disappears. An event of the audience `experts` keeps its text labels, now «Для кого» in the form.

`specialtyLinks` is new in `CreateEventRequestSchema`, `UpdateEventRequestSchema`, `LegacyBroadcastCreateBodySchema` and `EventAdminDetailSchema`. `specialties` of the public reads keeps its shape.

**Breaking (`@ds/api`):** the admin event writes refuse a non-empty `specialties` on an event for `doctors` with a 400 on that field.
