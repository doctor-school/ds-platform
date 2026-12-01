---
"@ds/events-storefront": minor
"@ds/portal": patch
"@ds/doctor": patch
---

017 EARS-9 / 029 EARS-7 (#4411): when no event is upcoming, the home's nearest-events block (Academy home and doctor home) shows the latest ended events of the same feed read in the past tense, newest first and capped to the host's limit, under the host's past-tense heading — «Последние эфиры» on the Academy home, «Последние события» on the doctor home. The empty state remains only when neither read finds an event; a failed read shows the error state with «Повторить», which re-runs the same reads and renames the heading by what it then shows.
