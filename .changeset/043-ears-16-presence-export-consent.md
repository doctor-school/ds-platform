---
"@ds/api": minor
---

043 EARS-16 (#4374): the 006 sponsor presence export (`presence:export`) leaves out an account migrated from the old platform (an `old_platform_people` row) until it holds a `partner-data-sharing` consent row; accounts that were never migrated are exported unchanged.
