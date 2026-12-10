---
"@ds/db": major
"@ds/schemas": major
"@ds/api": major
---

ADR-0016 design §2.20 (#4604): the old-platform migration's provenance tables — `migration_crosswalk` (one row per source record, unique by source system, entity and id), `merge_log` (reversible merges of two person or expert rows, made by a migration run or a reviewer) and `value_crosswalk` (old reference-field strings matched to the reference books, with a review status), migration 0089. Expand step of `old_platform_people`: the shipped old ids, source date and run times are copied into `migration_crosswalk`, and the 043 import now writes and reads them there (every Bubble user and `WebUser` record of a person, each with its own last change); the old columns stay, unread and unwritten, until a following release drops them. Breaking: the consent source values are renamed in place to the evidence kinds — `form-registrant` → `form-checkbox`, `bulk-2023` → `no-evidence` — in the `old_platform_consent_source` enum and in the import report's `consentSource` counts.
