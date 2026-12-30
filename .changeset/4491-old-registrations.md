---
"@ds/api": minor
"@ds/db": minor
---

#4491: the table `participation_outcomes` — what came of a registration, one row for each — and `old-platform:registrations`, an operator command of the old-platform migration. It writes the old registrations into `registrations` and the old platform's attendance and minutes into `participation_outcomes` with the basis «migrated». Several old registrations of one person for one event become one, dated by the earliest, with the outcome of all. No points, learning facts or letters come from it. It runs after `old-platform:people` and `old-platform:events`, takes `--dry-run` and `--raw-prefix`, prints one JSON report and writes nothing on a second run. No screen reads the new table yet.
