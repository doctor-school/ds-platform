---
"@ds/api": minor
"@ds/db": minor
---

043 EARS-7 (#4364): `old_platform_people` gains `consent_source` (enum `old_platform_consent_source`, NOT NULL) and `old_registered_at` (migration 0083). A person whose every parsed Bubble `Creation Date` falls on 2023-08-13/14 Europe/Moscow (at least one present) came with no consent evidence; everyone else registered through the form with the consent checkbox, `WebUser`-only people included. `old_registered_at` is the earliest creation date over the person's old records. A later run never changes a recorded source and fills the date only while empty; no consent row is written.
