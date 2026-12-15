---
"@ds/db": minor
"@ds/api": minor
---

ADR-0016 design §2.1 (#4607): the table `doctor_workplaces` — a doctor's workplaces, each linked to a medical organisation of the FRMO book or kept as the old platform's string, with the position, the main flag and the period (expand migration 0097, an `agent_ro` view, the workplace and the position masked in the audit ledger). `old-platform:cleanse` now matches the old workplace strings to the open FRMO organisations by short or full name, the legal form included: one organisation of that name is applied; several, none, or a string too generic to mean one stay queued with the source string.
