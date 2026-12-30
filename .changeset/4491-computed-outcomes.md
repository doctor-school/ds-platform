---
"@ds/api": major
"@ds/schemas": major
"@ds/db": minor
"@ds/learning": patch
---

#4491: when an event ends, every active registration of it gets a computed row in `participation_outcomes`: attended, whole minutes, completed (ADR-0016 design §2.19, rule version 1). A desk mark set or cleared after the end corrects `attended`. The attention points and the learning facts of the end are made from the outcomes, as before, except that a person without any registration gets none. A migration writes the outcomes of the events that ended before; it makes no points, facts or letters.

`presence:export` reads the outcomes: `EventPresence` lists those who attended with `minutes` (now whole, or `null`), `attended`, `completed` and `basis`, computed and migrated alike. Breaking: `intervalSeconds` is gone from the answer and from the command, an event that has not ended is refused, and `DoctorPresenceMinutesSchema` is replaced by `EventPresenceDoctorSchema`. The golden seed has outcomes for its events that are over.
