---
"@ds/api": minor
---

043 EARS-2 (#4359): the old-platform import joins Directual `WebUser` rows to Bubble users by `bubble_id`, then by the normalised e-mail; per field `WebUser` wins when non-empty, two `WebUser` rows on one Bubble user fold into one person (counted as a merge); the dry-run report carries the join, union and merge counts.
