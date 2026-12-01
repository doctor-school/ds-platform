---
"@ds/api": minor
"@ds/db": minor
---

043 EARS-7 (#4364): `old_platform_people` gains `consent_source` (enum `old_platform_consent_source`: `form-registrant` | `bulk-2023`, NOT NULL) and `old_registered_at` (migration 0083). `old-platform:import` records `bulk-2023` for a person whose every parsed Bubble `Creation Date` falls on 2023-08-13/14 Europe/Moscow (at least one present) and `form-registrant` for everyone else, `WebUser`-only people included; `old_registered_at` is the earliest creation date over the person's Bubble and `WebUser` rows. A later run never changes a recorded source and fills the date only while empty; no consent row is written. `report.consentSource` counts the sources: the source already recorded on an account's `old_platform_people` row, and the one computed from the export only where no row exists, so the dry run and the real run report the same counts.
