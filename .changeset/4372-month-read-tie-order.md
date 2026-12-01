---
"@ds/api": patch
---

004 EARS-15 (#4372): the public month read (`GET /v1/public/events?month=`) orders events that start at the same instant by id, so the month calendar shows them in one order on every read.
