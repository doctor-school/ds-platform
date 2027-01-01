---
"@ds/doctor": patch
"@ds/portal": patch
"@ds/event-page": minor
"@ds/learning": minor
---

004 EARS-6, 023 EARS-4 (#4550): the address of an event or a school that does not exist, or is not public, answers HTTP 404 instead of 200 on both storefronts, with the same not-found page as before. `EventPageGate` and `SchoolPageGate` answer it from the route's `layout.tsx`, above `loading.tsx`, so a real page keeps its skeleton.
