---
"@ds/schemas": minor
"@ds/design-system": patch
"@ds/api": minor
"@ds/portal": minor
"@ds/doctor": minor
"@ds/login": minor
---

004 EARS-12 (#5311): every full date of an event carries its year, the current year included — the day headings and the cards of the lists, the day agenda of the month, «Мои события», the lists of an expert and a partner, the event card at the sign-in, the calendar leaf and the link name of an event in a course path, and the reschedule and cancellation letters. `formatEventTime` returns it as `fullDate` («16 июля 2026») and `dayLabel` («16 июля 2026, четверг»), without «г.». A month cell and a heading that already names the year do not change.
