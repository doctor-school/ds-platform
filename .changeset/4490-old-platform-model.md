---
"@ds/db": minor
"@ds/schemas": patch
"@ds/api": patch
---

Old-platform migration model (#4490, #4491, #4500): `users` gains the profile fields `patronymic`, `gender` (`user_gender`), `city`, `positions`, `associations`, `social_links`, `avatar_key`; new tables `user_workplaces` (title, kind, position), `user_contacts` (email / phone contact data, never a sign-in identifier) and `nmo_codes` (the old platform's НМО codes, holder and event nullable, code unique); `doctor_specialty_role` gains `additional`; `registrations` gains `legacy_attendance_status` and `legacy_watched_min`; `old_platform_people` gains `intake_table` / `intake_row_id` and the consent source `intake-2024`. The new profile columns, contact values and workplace titles are masked in the audit ledger. The 043 import report counts the `intake-2024` consent source.
