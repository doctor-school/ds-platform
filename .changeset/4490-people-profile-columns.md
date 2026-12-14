---
"@ds/db": minor
"@ds/api": patch
---

People model for the old-platform migration (ADR-0016 design §2.1, #4490): `users` gains the nullable profile columns `surname`, `first_name`, `patronymic`, `gender`, `settlement_id` (→ `settlements`), `settlement_source_text` and `social_links`; the new table `user_contacts` holds a person's additional e-mails and phones, never a sign-in identifier; `doctor_specialty_role` gains `additional`. The new personal-data columns and `users.birth_date` are masked in the audit ledger.
