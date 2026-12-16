---
"@ds/api": patch
---

ADR-0016 design §2.1, §2.20 (#4859, #4852): the old-platform import reads Bubble dates in the zone of the export, derived from the row ids, and refuses a file whose zone is not certain; the registration date takes the earlier date of the 2024 intake payload; a birth date is the day of the person's own midnight, and 1970-01-01 or an age under 16 at the registration is empty; records changed in one minute are ordered by completeness and source priority, where a patronymic does not decide between names. `old-platform:cleanse` runs with the statement limit of the two imports and reports the SQLSTATE of a database failure.
