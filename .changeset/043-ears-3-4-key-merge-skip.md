---
"@ds/api": minor
---

043 EARS-3/4 (#4360, #4361): `old-platform:import` skips a person with no primary e-mail (`skipped.no-email`) or one the 003 e-mail schema refuses (`skipped.invalid-email`) — a phone never stands in — and folds the remaining people sharing one trimmed lower-cased e-mail into one person, latest `Modified Date` first, the others filling only empty fields, counted in `merged.byKey`. Still writes nothing in either mode.
