---
"@ds/db": minor
"@ds/api": minor
---

#4604 ADR-0016 design §2.1: `old_platform_people` holds the account, its consent source and the old registration date only. Contract migration 0092 drops `webuser_id`, `bubble_user_id`, `source_modified_at`, `first_imported_at` and `last_imported_at` with their unique constraints; the old ids, the source date and the run times live in `migration_crosswalk`, where 0089 carried every value. The `agent_ro.old_platform_people` view reads the three kept columns.
