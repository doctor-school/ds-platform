---
"@ds/api": minor
"@ds/schemas": minor
"@ds/api-client": minor
"@ds/admin": minor
---

024 EARS-3, EARS-63 (#4198): attendance of an event becomes a learning fact. A `present` mark (044) and the end of an event with the doctor's share of room presence (006) write `event-attended` for any event and `club-attended` for every module whose club the event is, so a module's club can count toward its completion; clearing the last mark takes the credit back, and points already accrued stay. Setting a module's club to an event already attended credits its participants. The new setting `club.onlinePresenceShare` (70 % on the platform, set at a course or a module) is compared at evaluation and shown in the admin rules editor as «Участие онлайн засчитывается от». Migration `0101_4198_event_attendance_facts` seeds the setting and writes the facts of attendance recorded earlier.
